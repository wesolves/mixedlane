import { AppError } from "../../core/http";

type GatewayObject = Record<string, unknown>;
const object = (value: unknown): GatewayObject => value && typeof value === "object" && !Array.isArray(value) ? value as GatewayObject : {};
const string = (value: unknown) => typeof value === "string" ? value : undefined;
const direct = /^\d{6,20}@(c\.us|s\.whatsapp\.net)$/;

export function evolutionMessage(payload: unknown, instance: string) {
  const envelope = object(payload);
  if (envelope.instance !== instance) throw new AppError(400, "Evolution instance mismatch");
  if (typeof envelope.event !== "string" || envelope.event.toLowerCase().replaceAll("_", ".") !== "messages.upsert") return null;
  const data = object(envelope.data);
  const key = object(data.key);
  if (key.fromMe !== false) return null;
  const jid = string(key.remoteJid);
  const alt = string(key.remoteJidAlt);
  const sender = jid && direct.test(jid) ? jid : jid?.endsWith("@lid") && alt && direct.test(alt) ? alt : undefined;
  if (!sender) return null;
  const chatId = sender.split("@")[0] + "@s.whatsapp.net";
  const message = object(data.message);
  const extended = object(message.extendedTextMessage);
  const image = object(message.imageMessage);
  const context = object(extended.contextInfo ?? image.contextInfo);
  const body = string(message.conversation ?? extended.text ?? image.caption);
  if (!body?.trim()) return null;
  const messageId = string(key.id);
  if (!messageId || messageId.length > 500) throw new AppError(400, "Missing message ID");
  const quotedId = string(context.stanzaId);
  return { chatId, messageId, body: body.slice(0, 12000), ...(quotedId ? { quotedMessage: { id: quotedId } } : {}) };
}

export class EvolutionClient {
  constructor(private readonly baseUrl: string, private readonly apiKey: string) {}

  async request(path: string, method = "GET", body?: unknown, missingAllowed = false): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(this.baseUrl + path, {
        method, redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { apikey: this.apiKey, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new AppError(502, "Could not reach Evolution API. Check its URL and connectivity from the Mixedlane server.");
    }
    if (response.status === 404 && missingAllowed) return null;
    if (!response.ok) throw new AppError(502, `Evolution API request failed (${response.status}). Check the API key, instance, and gateway version.`);
    if (response.status === 204) return null;
    return response.json().catch(() => { throw new AppError(502, "Evolution API returned an invalid response."); });
  }

  async instances() {
    const value = await this.request("/instance/fetchInstances");
    if (!Array.isArray(value)) throw new AppError(502, "Evolution API did not return a list of instances.");
    return value.flatMap((entry) => {
      const row = object(entry);
      const instance = object(row.instance);
      const name = string(row.name ?? instance.instanceName);
      if (!name || !/^[a-zA-Z0-9_.-]{1,120}$/.test(name) || name === "." || name === "..") return [];
      const integration = string(row.integration ?? instance.integration);
      if (integration && integration !== "WHATSAPP-BAILEYS") return [];
      return [{ name, status: string(row.connectionStatus ?? instance.status) ?? "unknown", phone: string(row.ownerJid ?? instance.owner)?.split("@")[0] }];
    });
  }

  async webhook(instance: string) {
    const result = object(await this.request(`/webhook/find/${encodeURIComponent(instance)}`, "GET", undefined, true));
    return object(result.webhook ?? result);
  }

  setWebhook(instance: string, url: string, secret: string, enabled: boolean) {
    return this.request(`/webhook/set/${encodeURIComponent(instance)}`, "POST", {
      webhook: { enabled, url, byEvents: false, base64: false, events: ["MESSAGES_UPSERT"], headers: { "x-mixedlane-evolution-secret": secret } },
    });
  }

  async state(instance: string) {
    const result = object(await this.request(`/instance/connectionState/${encodeURIComponent(instance)}`));
    const state = string(object(result.instance).state ?? result.state);
    return state === "open" ? "ready" : state ?? "unknown";
  }

  async qr(instance: string) {
    const response = object(await this.request(`/instance/connect/${encodeURIComponent(instance)}`));
    const data = string(response.base64 ?? object(response.qrcode).base64) ?? "";
    const png = /^(?:data:image\/png;base64,)?iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(data) ? data.replace(/^data:image\/png;base64,/, "") : "";
    return { qrCode: png ? "data:image/png;base64," + png : "", status: string(object(response.instance).state) ?? "connecting" };
  }

  messenger(instance: string) {
    const text = async (_session: string, chatId: string, body: string, _idempotencyKey: string, quote?: string) => {
      const response = object(await this.request(`/message/sendText/${encodeURIComponent(instance)}`, "POST", {
        number: chatId.split("@")[0], text: body.slice(0, 4096),
        ...(quote ? { quoted: { key: { remoteJid: chatId, id: quote } } } : {}),
      }));
      return { messageId: string(object(response.key).id) };
    };
    return {
      text,
      interactive: (session: string, _route: "send-list" | "send-buttons", body: Record<string, unknown>, fallback: string, key: string, quote?: string) =>
        text(session, String(body.chatId), fallback, key, quote),
      whileTyping: <T>(_session: string, _chatId: string, work: () => Promise<T>) => work(),
    };
  }
}
