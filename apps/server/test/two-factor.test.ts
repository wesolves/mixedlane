import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { DB, type Db } from "../src/core/database/database";
import { mfaChallenges, sessions, users } from "../src/core/database/schema";
import { authenticatorCode } from "../src/modules/auth/two-factor";
import { decrypt } from "../src/modules/github/crypto";
import { PASSWORD, bootApp, connectSocket, invite, signIn, signUp, type TestApp, type TestUser } from "./harness";

let app: TestApp, db: Db;
beforeAll(async () => { app = await bootApp(); db = app.app.get(DB); });
afterAll(async () => { await app?.app.close(); });

async function enroll(user: TestUser) {
  const setup = (await user.post("/api/auth/two-factor/setup").send({ password: PASSWORD }).expect(201)).body;
  const [row] = await db.select().from(mfaChallenges).where(eq(mfaChallenges.userId, user.id));
  const code = authenticatorCode(decrypt(row.pendingSecretEnc!), Math.floor(Date.now() / 30000));
  const confirmed = (await user.post("/api/auth/two-factor/confirm").send({ challenge: setup.challenge, code }).expect(201)).body;
  return { code, codes: confirmed.recoveryCodes as string[] };
}

it("matches the RFC 6238 SHA-1 reference vector", () => {
  expect(authenticatorCode(Buffer.from("12345678901234567890").toString("hex"), 1, 8)).toBe("94287082");
});

it("requires the second factor before cookies, revokes old sessions, and consumes recovery codes once", async () => {
  const { user } = await signUp(app);
  const old = await signIn(app, user.email);
  const { code, codes } = await enroll(user);
  expect(codes).toHaveLength(10);
  await old.get("/api/auth/me").expect(401);
  const [stored] = await db.select().from(users).where(eq(users.id, user.id));
  expect(stored.recoveryCodeHashes).not.toContain(codes[0]);
  const challenge = async () => app.http().post("/api/auth/login").send({ email: user.email, password: PASSWORD }).expect(200);
  const first = await challenge();
  expect(first.body.accessToken).toBeUndefined();
  expect(first.headers["set-cookie"]).toBeUndefined();
  const verify = (token: string, value: string) => app.http().post("/api/auth/login/verify").send({ challenge: token, code: value });
  await verify(first.body.challenge, code).expect(401);
  const verified = await verify(first.body.challenge, codes[0]).expect(200);
  expect(verified.body.user).toMatchObject({ twoFactorEnabled: true, twoFactorVerified: true });
  await verify(first.body.challenge, codes[1]).expect(401);
  await verify((await challenge()).body.challenge, codes[0]).expect(401);
});

it("enforces policy on organization API, file and socket access and on agent delegators", async () => {
  const { user, org } = await signUp(app);
  const owner = user.api(org);
  const member = await invite(app, user, org, "security-admin@test.dev", "admin");
  const admin = member.api(org);
  const project = (await owner.post("/api/projects").send({ key: "MFA", name: "Security" }).expect(201)).body;
  const agent = (await admin.post("/api/agents").send({ name: "Security test agent", projectId: project.id }).expect(201)).body;
  const secret = agent.key.secret;
  expect(typeof secret).toBe("string");
  const file = (await admin.post("/api/uploads").attach("file", Buffer.from("image"), { filename: "security.png", contentType: "image/png" }).expect(201)).body;
  const login = await app.http().post("/api/auth/login").send({ email: member.email, password: PASSWORD }).expect(200);
  const cookies = Array.from(login.headers["set-cookie"] as unknown as string[]);
  const fileCookie = cookies.find((item) => item.startsWith("ml_file="))!.split(";")[0];
  await ctxAgent(secret, org).get("/api/projects").expect(200);
  const openSocket = await connectSocket(app, member, org);
  try {
    await owner.patch("/api/org/security").send({ required: true }).expect(409);
    const enrollment = await enroll(user);
    await owner.patch("/api/org/security").send({ required: true }).expect(200);
    expect((await admin.get("/api/projects").expect(403)).body.code).toBe("org_two_factor_required");
    await member.get("/api/auth/me").expect(200);
    await app.http().get(file.url).set("cookie", fileCookie).expect(404);
    await ctxAgent(secret, org).get("/api/projects").expect(401);
    await expect(connectSocket(app, member, org)).rejects.toThrow("org_two_factor_required");
    await user.post("/api/auth/two-factor/disable").send({ password: PASSWORD, code: enrollment.codes[0] }).expect(409);
    await db.update(sessions).set({ reauthenticatedAt: new Date(0) }).where(eq(sessions.userId, user.id));
    expect((await owner.post("/api/agents").send({ name: "Requires proof", projectId: project.id }).expect(403)).body.code).toBe("reauthentication_required");
    await user.post("/api/auth/reauthenticate").send({ password: PASSWORD, code: enrollment.codes[0] }).expect(204);
    await owner.post("/api/agents").send({ name: "Verified owner", projectId: project.id }).expect(201);
  } finally {
    openSocket.socket.disconnect();
  }
});

function ctxAgent(secret: string, org: string) {
  return { get: (path: string) => app.http().get(path).set("authorization", `Bearer ${secret}`).set("x-org", org) };
}
