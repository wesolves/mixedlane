import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { DB, type Db } from "../src/core/database/database";
import { whatsappDrafts, whatsappEvents } from "../src/core/database/schema";
import { WhatsappService } from "../src/modules/whatsapp/whatsapp.service";
import { bootApp, signUp, type TestApp } from "./harness";

let app: TestApp, db: Db;
beforeAll(async () => { app = await bootApp(); db = app.app.get(DB); });
afterAll(async () => { vi.unstubAllGlobals(); await app?.app.close(); });

it("links and pairs Evolution beside OpenWA, authenticates inbound reports, and creates a ticket once", async () => {
  const { user, org } = await signUp(app);
  const api = user.api(org);
  const project = (await api.post("/api/projects").send({ key: "EVO", name: "Evolution", itemTypes: ["task"] }).expect(201)).body;
  const hooks = new Map<string, { enabled: boolean; url: string; headers?: Record<string, string> }>([["other-app", { url: "https://another-app.test/hook", enabled: true }]]);
  const instances = new Map([["support", "open"], ["other-app", "open"]]);
  const sent: string[] = [];
  const openwaId = randomUUID();
  const phone = "919876543210";
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const { hostname, pathname } = new URL(url);
    const name = pathname.split("/").at(-1)!;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (hostname === "gateway.test") {
      if (pathname === "/api/sessions") return Response.json(init?.method === "POST" ? { id: openwaId, name: body.name } : []);
      if (pathname.endsWith("/webhooks")) return Response.json({ id: "openwa-webhook" });
      return Response.json({ id: openwaId, name: "OpenWA", status: "ready", engineLoaded: true });
    }
    if (hostname === "ollama.com") {
      return Response.json({ message: { content: JSON.stringify({ type: "task", title: "Evolution report", description: "### Report\nA delivered report.\n\n- [ ] Confirm receipt", priority: "medium", category: "issue", parentId: null, duplicateId: null, reason: "Actionable report" }) } });
    }
    if (hostname !== "evolution.test" || new Headers(init?.headers).get("apikey") !== "test-evolution-key") return new Response("", { status: 401 });
    if (pathname === "/instance/fetchInstances") return Response.json([...instances].map(([name, connectionStatus]) => ({ name, connectionStatus, integration: "WHATSAPP-BAILEYS" })));
    if (pathname === "/instance/create") { instances.set(body.instanceName, "connecting"); return Response.json({ instance: { instanceName: body.instanceName } }); }
    if (pathname.startsWith("/instance/connectionState/")) return Response.json({ instance: { state: instances.get(name) } });
    if (pathname.startsWith("/instance/connect/")) return Response.json({ base64: "data:image/png;base64,iVBORw0KGgoAAA==" });
    if (pathname.startsWith("/webhook/find/")) return hooks.has(name) ? Response.json(hooks.get(name)) : new Response("", { status: 404 });
    if (pathname.startsWith("/webhook/set/")) { hooks.set(name, body.webhook); return Response.json(body.webhook); }
    if (pathname.startsWith("/instance/delete/")) { instances.delete(name); return Response.json({ ok: true }); }
    if (pathname.startsWith("/message/sendText/")) { sent.push(body.text); return Response.json({ key: { id: "outbound" } }); }
    return new Response("", { status: 404 });
  }));
  const prefix = "/api/whatsapp/evolution";
  const input = { baseUrl: "https://evolution.test", apiKey: "test-evolution-key", callbackUrl: "https://mixedlane.test" };
  await api.post(prefix + "/test").send(input).expect(200);
  await api.put(prefix + "/settings").send(input).expect(200);
  const shared = { defaultProjectId: project.id, providers: { ollama: { model: "fixture", apiKey: "test-key" }, gemini: {}, grok: {} } };
  await api.put("/api/whatsapp/settings").send({ ...shared, baseUrl: "", callbackUrl: "https://mixedlane.test" }).expect(200);
  await api.post(prefix + "/link").send({ name: "other-app" }).expect(409);
  const linked = (await api.post(prefix + "/link").send({ name: "support" }).expect(201)).body;
  const created = (await api.post(prefix + "/accounts").send({ name: "pairing" }).expect(201)).body;
  expect((await api.get(`${prefix}/accounts/${created.id}/qr`).expect(200)).body.qrCode).toMatch(/^data:image\/png;base64,/);
  await api.put("/api/whatsapp/settings").send({ ...shared, baseUrl: "https://gateway.test", apiKey: "openwa-key", callbackUrl: "https://mixedlane.test" }).expect(200);
  await api.post("/api/whatsapp/sessions").send({ name: "openwa" }).expect(201);
  expect((await api.get("/api/whatsapp/sessions").expect(200)).body.map((account: { id: string }) => account.id)).toEqual([openwaId]);
  expect((await api.get(prefix + "/accounts").expect(200)).body).toEqual(expect.arrayContaining([expect.objectContaining({ id: linked.id, status: "ready" })]));
  await api.put("/api/whatsapp/contacts").send({ phone, userId: user.id }).expect(200);

  const hook = hooks.get("support")!;
  const path = new URL(hook.url).pathname;
  const event = { event: "messages.upsert", instance: "support", data: { key: { id: "remote-report", fromMe: false, remoteJid: `${phone}@s.whatsapp.net` }, message: { conversation: "Please create a report" } } };
  const secret = hook.headers!["x-mixedlane-evolution-secret"];
  await app.http().post(path).send(event).expect(401);
  await app.http().post(path).set("x-mixedlane-evolution-secret", secret).send({ ...event, instance: "other-app" }).expect(400);
  for (let repeat = 0; repeat < 2; repeat++) await app.http().post(path).set("x-mixedlane-evolution-secret", secret).send(event).expect(202);
  const queued = await db.select().from(whatsappEvents).where(eq(whatsappEvents.sessionId, linked.id));
  expect(queued).toHaveLength(1);
  const wa = app.app.get(WhatsappService);
  await wa.processEvent(queued[0].id);
  const [draft] = await db.select().from(whatsappDrafts).where(eq(whatsappDrafts.sessionId, linked.id));
  await wa.generate(draft.orgId, draft.id);
  await wa.notify(draft.orgId, draft.id);
  expect(sent[0]).toContain("approve ");
  await api.post(`/api/whatsapp/drafts/${draft.id}/review`).send({ action: "approve" }).expect(201);
  const tree = (await api.get("/api/projects/EVO/tree").expect(200)).body;
  expect(tree).toEqual([expect.objectContaining({ title: "Evolution report" })]);
  await api.delete(`${prefix}/accounts/${linked.id}`).expect(200);
  expect(instances.has("support")).toBe(true);
  expect(hooks.get("support")?.enabled).toBe(false);
  await api.post(prefix + "/link").send({ name: "support" }).expect(201);
});
