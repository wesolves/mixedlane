import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { EvolutionSettingsInput, WhatsappSession } from "@mixedlane/shared";
import { config } from "../../core/config";
import type { RequestContext } from "../../core/context";
import { DB, type Db } from "../../core/database/database";
import { whatsappConnections, whatsappEvolutionConnections as connections, whatsappSessions as sessions } from "../../core/database/schema";
import { AppError } from "../../core/http";
import { requireOrg } from "../access/access.service";
import { decrypt, encrypt, randomSecret } from "../github/crypto";
import { EvolutionClient, evolutionMessage } from "./evolution-client";
import { whatsappBootstrap } from "./bootstrap";

type Account = typeof sessions.$inferSelect;
type Connection = typeof connections.$inferSelect;
const url = (value: string) => new URL(value).href.replace(/\/+$/, "");
const hash = (value: string) => createHash("sha256").update(value).digest();

@Injectable()
export class EvolutionService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async connection(orgId: string) {
    const [connection] = await this.db.select().from(connections).where(eq(connections.orgId, orgId));
    return connection;
  }

  private client(connection: Connection) {
    return new EvolutionClient(connection.baseUrl, decrypt(connection.apiKeyEnc));
  }

  private async configured(orgId: string) {
    const connection = await this.connection(orgId);
    if (!connection) throw new AppError(400, "Configure Evolution API first.");
    return connection;
  }

  private accountScope(orgId: string, id?: string) {
    return and(eq(sessions.orgId, orgId), eq(sessions.gateway, "evolution"), id ? eq(sessions.id, id) : undefined);
  }

  private async account(orgId: string, id: string) {
    const [account] = await this.db.select().from(sessions).where(this.accountScope(orgId, id));
    if (!account?.remoteName || !account.webhookSecretEnc) throw new AppError(404, "Evolution account not found.");
    return { ...account, remoteName: account.remoteName, webhookSecretEnc: account.webhookSecretEnc };
  }

  async settings(ctx: RequestContext) {
    requireOrg(ctx, "integration.manage");
    const row = await this.connection(ctx.orgId);
    return { configured: !!row, baseUrl: row?.baseUrl ?? "", callbackUrl: row?.callbackUrl ?? config().PUBLIC_URL ?? config().APP_URL };
  }

  private async credentials(ctx: RequestContext, input: EvolutionSettingsInput) {
    requireOrg(ctx, "integration.manage");
    const previous = await this.connection(ctx.orgId);
    const baseUrl = url(input.baseUrl);
    const callbackUrl = url(input.callbackUrl);
    const apiKey = input.apiKey || (previous?.baseUrl === baseUrl ? decrypt(previous.apiKeyEnc) : "");
    if (!apiKey) throw new AppError(400, "Enter the Evolution API key for this gateway.");
    return { baseUrl, callbackUrl, apiKey, previous };
  }

  async test(ctx: RequestContext, input: EvolutionSettingsInput) {
    const { baseUrl, apiKey } = await this.credentials(ctx, input);
    const instances = await new EvolutionClient(baseUrl, apiKey).instances();
    return { count: instances.length };
  }

  async save(ctx: RequestContext, input: EvolutionSettingsInput) {
    const { baseUrl, callbackUrl, apiKey, previous } = await this.credentials(ctx, input);
    await new EvolutionClient(baseUrl, apiKey).instances();
    const values = { baseUrl, callbackUrl, apiKeyEnc: encrypt(apiKey) };
    await this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(connections).where(eq(connections.orgId, ctx.orgId)).for("update");
      if (current?.apiKeyEnc !== previous?.apiKeyEnc) throw new AppError(409, "Evolution settings changed. Reload and try again.");
      if (current && (current.baseUrl !== baseUrl || current.callbackUrl !== callbackUrl)) {
        const [linked] = await tx.select({ id: sessions.id }).from(sessions).where(this.accountScope(ctx.orgId)).limit(1);
        if (linked) throw new AppError(409, "Disconnect Evolution accounts before changing the gateway or callback URL.");
      }
      if (current) await tx.update(connections).set(values).where(eq(connections.orgId, ctx.orgId));
      else {
        const [saved] = await tx.insert(connections).values({ orgId: ctx.orgId, ...values }).onConflictDoNothing().returning();
        if (!saved) throw new AppError(409, "Evolution settings changed. Reload and try again.");
      }
      await tx.insert(whatsappConnections).values({
        orgId: ctx.orgId, baseUrl: "", apiKeyEnc: encrypt(""), callbackUrl,
        providersEnc: encrypt(JSON.stringify(whatsappBootstrap()?.providers ?? {})), webhookSecret: randomSecret(),
      }).onConflictDoNothing();
    });
    return this.settings(ctx);
  }

  async list(ctx: RequestContext): Promise<WhatsappSession[]> {
    requireOrg(ctx, "integration.manage");
    const [connection, accounts] = await Promise.all([this.configured(ctx.orgId), this.db.select().from(sessions).where(this.accountScope(ctx.orgId))]);
    if (!accounts.length) return [];
    const result = await this.client(connection).instances().catch((error: unknown) => error);
    return accounts.map((account) => {
      const instance = Array.isArray(result) ? result.find((entry) => entry.name === account.remoteName) : undefined;
      return { id: account.id, name: account.name, status: !account.webhookId ? "setup needed" : instance?.status === "open" ? "ready" : instance?.status ?? "unavailable",
        phone: instance?.phone, defaultProjectId: account.defaultProjectId, lastError: result instanceof AppError ? result.message : undefined };
    });
  }

  async available(ctx: RequestContext) {
    requireOrg(ctx, "integration.manage");
    const connection = await this.configured(ctx.orgId);
    const linked = await this.db.select({ name: sessions.remoteName }).from(sessions)
      .where(and(eq(sessions.gateway, "evolution"), eq(sessions.gatewayHost, connection.baseUrl)));
    const names = new Set(linked.map((account) => account.name));
    return (await this.client(connection).instances()).filter((instance) => !names.has(instance.name));
  }

  private callback(connection: Connection, account: Account) {
    return `${connection.callbackUrl}/api/whatsapp/evolution/webhook/${account.orgId}/${account.id}`;
  }

  private hasForeignHook(connection: Connection, orgId: string, hook: Record<string, unknown>, ownUrl?: string) {
    if (!hook.url || hook.url === ownUrl) return false;
    // Unlinking a Mixedlane account left this inactive callback in Evolution.
    const prefix = `${connection.callbackUrl}/api/whatsapp/evolution/webhook/${orgId}/`;
    return !(hook.enabled === false && typeof hook.url === "string" && hook.url.startsWith(prefix)
      && /^[0-9a-f-]{36}$/i.test(hook.url.slice(prefix.length)));
  }

  async add(ctx: RequestContext, name: string, managed: boolean) {
    requireOrg(ctx, "integration.manage");
    const id = randomUUID();
    const remoteName = managed ? `ml-${id}-${name}` : name;
    const connection = await this.configured(ctx.orgId);
    if (!managed) {
      const client = this.client(connection);
      if (!(await client.instances()).some((instance) => instance.name === remoteName)) throw new AppError(404, "Evolution instance not found.");
      const hook = await client.webhook(remoteName);
      if (this.hasForeignHook(connection, ctx.orgId, hook)) throw new AppError(409, "This Evolution instance already has a webhook. Choose another instance or remove its existing webhook in Evolution.");
    }
    await this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(connections).where(eq(connections.orgId, ctx.orgId)).for("update");
      if (current?.baseUrl !== connection.baseUrl || current?.callbackUrl !== connection.callbackUrl) throw new AppError(409, "Evolution settings changed. Reload and try again.");
      const [saved] = await tx.insert(sessions).values({
        id, name, orgId: ctx.orgId, gateway: "evolution", remoteName, gatewayHost: connection.baseUrl, managed, webhookSecretEnc: encrypt(randomSecret()),
      }).onConflictDoNothing().returning();
      if (!saved) throw new AppError(409, "This Evolution instance is already linked.");
    });
    await this.start(ctx, id);
    return { id };
  }

  async start(ctx: RequestContext, id: string) {
    requireOrg(ctx, "integration.manage");
    const account = await this.account(ctx.orgId, id);
    const connection = await this.configured(ctx.orgId);
    const client = this.client(connection);
    if (!(await client.instances()).some((instance) => instance.name === account.remoteName)) {
      if (!account.managed) throw new AppError(404, "Evolution instance not found.");
      await client.request("/instance/create", "POST", { instanceName: account.remoteName, integration: "WHATSAPP-BAILEYS", qrcode: true });
    }
    const callback = this.callback(connection, account);
    const hook = await client.webhook(account.remoteName);
    if (this.hasForeignHook(connection, ctx.orgId, hook, callback)) throw new AppError(409, "This instance already has a webhook configured in Evolution.");
    const secret = decrypt(account.webhookSecretEnc);
    await client.setWebhook(account.remoteName, callback, secret, true);
    const saved = await client.webhook(account.remoteName);
    const headers = saved.headers ?? saved.webhookHeaders;
    if (saved.url !== callback || !headers || typeof headers !== "object"
      || (headers as Record<string, unknown>)["x-mixedlane-evolution-secret"] !== secret) {
      throw new AppError(502, "Evolution API did not retain the authenticated webhook. Use a v2 release with custom webhook header support.");
    }
    await this.db.update(sessions).set({ webhookId: "evolution" }).where(this.accountScope(ctx.orgId, id));
    return { status: await client.state(account.remoteName) };
  }

  async qr(ctx: RequestContext, id: string) {
    requireOrg(ctx, "integration.manage");
    const account = await this.account(ctx.orgId, id);
    if (!account.webhookId) throw new AppError(409, "Finish Evolution account setup before pairing.");
    return this.client(await this.configured(ctx.orgId)).qr(account.remoteName);
  }

  async remove(ctx: RequestContext, id: string) {
    requireOrg(ctx, "integration.manage");
    const account = await this.account(ctx.orgId, id);
    const connection = await this.configured(ctx.orgId);
    const client = this.client(connection);
    const hook = await client.webhook(account.remoteName);
    const callback = this.callback(connection, account);
    if (hook.url === callback) await client.setWebhook(account.remoteName, callback, "", false);
    if (account.managed && (!hook.url || hook.url === callback)) await client.request(`/instance/delete/${encodeURIComponent(account.remoteName)}`, "DELETE", undefined, true);
    await this.db.delete(sessions).where(this.accountScope(ctx.orgId, id));
    return { ok: true };
  }

  async messenger(account: Account) {
    if (!account.remoteName) throw new AppError(409, "Evolution account has no instance.");
    return this.client(await this.configured(account.orgId)).messenger(account.remoteName);
  }

  async verify(orgId: string, id: string, secret: string | undefined, body: unknown) {
    const account = await this.account(orgId, id);
    if (!account.webhookId || !secret || !timingSafeEqual(hash(secret), hash(decrypt(account.webhookSecretEnc)))) {
      throw new AppError(401, "Invalid Evolution API webhook credential.");
    }
    return evolutionMessage(body, account.remoteName);
  }
}
