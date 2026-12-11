import { afterAll, beforeAll, expect, it } from "vitest";
import { bootApp, invite, signUp, type TestApp } from "./harness";

let app: TestApp;
beforeAll(async () => { app = await bootApp(); });
afterAll(async () => { await app?.app.close(); });

it("starts one sprint, rolls unfinished items forward, and retains released tickets", async () => {
  const { user, org } = await signUp(app);
  const api = user.api(org);
  const project = (await api.post("/api/projects").send({
    key: "SPR", name: "Sprint project", itemTypes: ["task"],
    statuses: [{ id: "open", name: "Open", color: "#808080", category: "todo" }, { id: "ship", name: "Released", color: "#00aa00", category: "done" }],
  }).expect(201)).body;
  const prefix = "/api/projects/SPR/sprints";
  const sprint = async (name: string, startDate: string) => (await api.post(prefix).send({ name, goal: "", startDate, endDate: "2026-12-31" }).expect(201)).body;
  const current = await sprint("Sprint one", "2026-12-01");
  const next = await sprint("Sprint two", "2026-12-12");
  const started = await Promise.all([current, next].map((s) => api.post(`${prefix}/${s.id}/start`).send({})));
  expect(started.map((result) => result.status).sort()).toEqual([201, 409]);
  const active = (await api.get(prefix).expect(200)).body.find((row: { state: string }) => row.state === "active");
  const planned = active.id === current.id ? next : current;
  const ticket = async (title: string, status: string) => (await api.post("/api/items").send({ projectId: project.id, type: "task", title, status, sprintId: active.id }).expect(201)).body;
  const done = await ticket("Released work", "ship");
  const open = await ticket("Remaining work", "open");
  const contributor = await invite(app, user, org, "sprint-member@test.dev", "member");
  await contributor.api(org).post(`${prefix}/${active.id}/close`).send({ destinationId: null }).expect(403);
  await api.post(`${prefix}/${active.id}/close`).send({ destinationId: planned.id }).expect(201);
  expect((await api.get(`/api/items/${done.id}`).expect(200)).body.sprintId).toBe(active.id);
  expect((await api.get(`/api/items/${open.id}`).expect(200)).body.sprintId).toBe(planned.id);
  await api.patch(`${prefix}/items/${open.id}`).send({ sprintId: active.id }).expect(409);
  await api.post(`${prefix}/${planned.id}/start`).send({}).expect(201);
  await api.post(`${prefix}/${planned.id}/close`).send({ destinationId: null }).expect(201);
  expect((await api.get(`/api/items/${open.id}`).expect(200)).body.sprintId).toBeNull();
});

it("ranks against hidden cards and rejects a stale neighbor", async () => {
  const { user, org } = await signUp(app);
  const api = user.api(org);
  const project = (await api.post("/api/projects").send({ key: "ORD", name: "Ordering", itemTypes: ["task"] }).expect(201)).body;
  const create = async (title: string) => (await api.post("/api/items").send({ projectId: project.id, type: "task", title }).expect(201)).body;
  const first = await create("First");
  const hidden = await create("Hidden by filter");
  const anchor = await create("Visible anchor");
  const moved = await create("Moved by drag");
  const move = {
    status: anchor.status, expectedUpdatedAt: moved.updatedAt,
    placement: { position: "before", anchorId: anchor.id, anchorUpdatedAt: anchor.updatedAt },
  };
  await api.patch(`/api/items/${moved.id}/move`).send(move).expect(200);
  const tree = (await api.get("/api/projects/ORD/tree").expect(200)).body;
  expect(tree.map((ticket: { id: string }) => ticket.id)).toEqual([first.id, hidden.id, moved.id, anchor.id]);
  await api.patch(`/api/items/${anchor.id}`).send({ title: "Changed visible anchor" }).expect(200);
  await api.patch(`/api/items/${first.id}/move`).send({ ...move, expectedUpdatedAt: first.updatedAt }).expect(409);
});
