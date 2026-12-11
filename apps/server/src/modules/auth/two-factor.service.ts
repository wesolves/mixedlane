import { Inject, Injectable } from "@nestjs/common";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, lt, ne, or } from "drizzle-orm";
import type { FactorChallenge, FactorProof } from "@mixedlane/shared";
import type { AuthInfo, RequestContext } from "../../core/context";
import { DB, type Db, type Tx } from "../../core/database/database";
import { mfaChallenges, orgMembers, orgs, sessions, users } from "../../core/database/schema";
import { EventBus } from "../../core/events";
import { AppError } from "../../core/http";
import { decrypt, encrypt } from "../github/crypto";
import { randomToken, sha256, verifyPassword } from "./crypto";
import { matchingStep, newAuthenticator } from "./two-factor";

type User = typeof users.$inferSelect;
const ELEVATION_MS = 10 * 60_000;
const LOCK_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const factorError = () => new AppError(401, "The security code is invalid, already used, or expired. Try the next code or a recovery code.");
const locked = () => new AppError(429, "Too many security code attempts. Wait five minutes and try again.");

export function requireFreshVerification(auth: AuthInfo | undefined) {
  if (!auth) throw new AppError(403, "Sign in to manage agent access");
  if (!auth.reauthenticatedAt || Date.now() - auth.reauthenticatedAt.getTime() >= ELEVATION_MS
    || (auth.mfaEnabled && (!auth.mfaVerifiedAt || Date.now() - auth.mfaVerifiedAt.getTime() >= ELEVATION_MS))) {
    throw new AppError(403, "Confirm your identity to continue.", "reauthentication_required");
  }
}

export const orgAllowsSession = (required: boolean, auth: Pick<AuthInfo, "mfaEnabled" | "mfaVerifiedAt">) =>
  !required || (auth.mfaEnabled && !!auth.mfaVerifiedAt);

function recoveryCodes() {
  return Array.from({ length: 10 }, () => randomBytes(12).toString("hex").toUpperCase().match(/.{4}/g)!.join("-"));
}
const recoveryHash = (code: string) => sha256(code.toUpperCase().replaceAll("-", ""));

@Injectable()
export class TwoFactorService {
  constructor(@Inject(DB) private readonly db: Db, private readonly events: EventBus) {}

  async newChallenge(tx: Tx, userId: string, purpose: "login" | "setup", setup?: { familyId: string; pendingSecretEnc: string }) {
    const token = randomToken();
    const expiresAt = new Date(Date.now() + (purpose === "login" ? 5 : 10) * 60_000);
    await tx.delete(mfaChallenges).where(and(eq(mfaChallenges.userId, userId),
      or(eq(mfaChallenges.purpose, purpose), lt(mfaChallenges.expiresAt, new Date()))));
    await tx.insert(mfaChallenges).values({ tokenHash: sha256(token), userId, purpose, expiresAt, ...setup });
    return token;
  }

  private challenge(tx: Tx, token: string, purpose: "login" | "setup") {
    return tx.select().from(mfaChallenges).where(and(eq(mfaChallenges.tokenHash, sha256(token)),
      eq(mfaChallenges.purpose, purpose), gt(mfaChallenges.expiresAt, new Date()))).then(([row]) => row);
  }

  private async user(tx: Tx, id: string) {
    const [user] = await tx.select().from(users).where(eq(users.id, id)).for("update");
    if (!user) throw new AppError(401, "Sign in again.");
    if (user.mfaLockedUntil && user.mfaLockedUntil.getTime() > Date.now()) throw locked();
    return user;
  }

  private async fail(tx: Tx, user: User) {
    const failures = user.mfaLockedUntil ? 1 : user.mfaFailures + 1;
    await tx.update(users).set({ mfaFailures: failures, mfaLockedUntil: failures >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MS) : null }).where(eq(users.id, user.id));
    return failures >= MAX_ATTEMPTS ? locked() : factorError();
  }

  private async verify(tx: Tx, user: User, code: string | undefined) {
    if (!user.totpSecretEnc) return { verified: false };
    const step = code ? matchingStep(decrypt(user.totpSecretEnc), code, user.totpLastStep) : null;
    const hash = code ? recoveryHash(code) : "";
    const match = step === null && hash ? user.recoveryCodeHashes.findIndex((saved) => timingSafeEqual(Buffer.from(saved), Buffer.from(hash))) : -1;
    if (step === null && match < 0) return { verified: false, error: await this.fail(tx, user) };
    await tx.update(users).set({
      totpLastStep: step ?? user.totpLastStep, recoveryCodeHashes: user.recoveryCodeHashes.filter((_, index) => index !== match),
      mfaFailures: 0, mfaLockedUntil: null,
    }).where(eq(users.id, user.id));
    return { verified: true };
  }

  async finishLogin(tx: Tx, input: FactorChallenge) {
    const initial = await this.challenge(tx, input.challenge, "login");
    if (!initial) return { error: factorError() };
    const user = await this.user(tx, initial.userId);
    if (!(await this.challenge(tx, input.challenge, "login")) || !user.totpSecretEnc) return { error: factorError() };
    const proof = await this.verify(tx, user, input.code);
    if (!proof.verified) return { error: proof.error ?? factorError() };
    await tx.delete(mfaChallenges).where(eq(mfaChallenges.tokenHash, initial.tokenHash));
    return { user };
  }

  private async session(tx: Tx, auth: AuthInfo) {
    const [session] = await tx.select().from(sessions).where(and(eq(sessions.id, auth.sessionId), eq(sessions.userId, auth.userId), gt(sessions.expiresAt, new Date())));
    if (!session) throw new AppError(401, "Sign in again.");
    return session;
  }

  private async prove(tx: Tx, user: User, input: FactorProof) {
    if (!await verifyPassword(input.password, user.passwordHash)) return new AppError(401, "The current password is incorrect.");
    if (!user.totpSecretEnc) return null;
    const proof = await this.verify(tx, user, input.code);
    return proof.error ?? null;
  }

  private async revokeOthers(tx: Tx, auth: AuthInfo, familyId: string, factor: boolean) {
    const now = new Date();
    await tx.delete(sessions).where(and(eq(sessions.userId, auth.userId), ne(sessions.familyId, familyId)));
    await tx.update(sessions).set({ mfaVerifiedAt: factor ? now : null, reauthenticatedAt: now }).where(eq(sessions.familyId, familyId));
    await tx.delete(mfaChallenges).where(eq(mfaChallenges.userId, auth.userId));
  }

  async beginSetup(auth: AuthInfo, input: FactorProof) {
    const result = await this.db.transaction(async (tx) => {
      const user = await this.user(tx, auth.userId);
      const session = await this.session(tx, auth);
      const error = await this.prove(tx, user, input);
      if (error) return { error };
      const { hex, base32 } = newAuthenticator();
      const challenge = await this.newChallenge(tx, auth.userId, "setup", { familyId: session.familyId, pendingSecretEnc: encrypt(hex) });
      return { challenge, secret: base32 };
    });
    if (result.error) throw result.error;
    return { challenge: result.challenge!, secret: result.secret! };
  }

  async confirmSetup(auth: AuthInfo, input: FactorChallenge) {
    const result = await this.db.transaction(async (tx) => {
      const user = await this.user(tx, auth.userId);
      const session = await this.session(tx, auth);
      const challenge = await this.challenge(tx, input.challenge, "setup");
      if (!challenge?.pendingSecretEnc || challenge.userId !== user.id || challenge.familyId !== session.familyId) return { error: factorError() };
      const step = matchingStep(decrypt(challenge.pendingSecretEnc), input.code, null);
      if (step === null) return { error: await this.fail(tx, user) };
      const codes = recoveryCodes();
      await tx.update(users).set({
        totpSecretEnc: challenge.pendingSecretEnc, totpLastStep: step, recoveryCodeHashes: codes.map(recoveryHash), mfaFailures: 0, mfaLockedUntil: null,
      }).where(eq(users.id, user.id));
      await this.revokeOthers(tx, auth, session.familyId, true);
      return { codes };
    });
    if (result.error) throw result.error;
    return { recoveryCodes: result.codes! };
  }

  async reauthenticate(auth: AuthInfo, input: FactorProof) {
    const error = await this.db.transaction(async (tx) => {
      const user = await this.user(tx, auth.userId);
      const session = await this.session(tx, auth);
      const error = await this.prove(tx, user, input);
      if (error) return error;
      const now = new Date();
      await tx.update(sessions).set({ reauthenticatedAt: now, mfaVerifiedAt: user.totpSecretEnc ? now : null }).where(eq(sessions.familyId, session.familyId));
      return null;
    });
    if (error) throw error;
  }

  async changeRecovery(auth: AuthInfo, input: FactorProof, action: "disable" | "regenerate") {
    const result = await this.db.transaction(async (tx) => {
      const user = await this.user(tx, auth.userId);
      const session = await this.session(tx, auth);
      if (!user.totpSecretEnc) return { error: new AppError(409, "Two-factor authentication is already off.") };
      if (action === "disable") {
        const [required] = await tx.select({ id: orgs.id }).from(orgMembers).innerJoin(orgs, eq(orgs.id, orgMembers.orgId))
          .where(and(eq(orgMembers.userId, user.id), eq(orgs.requireTwoFactor, true))).limit(1);
        if (required) return { error: new AppError(409, "One of your organizations requires two-factor authentication. You can replace your authenticator instead.") };
      }
      const error = await this.prove(tx, user, input);
      if (error) return { error };
      const codes = action === "regenerate" ? recoveryCodes() : [];
      await tx.update(users).set({
        recoveryCodeHashes: codes.map(recoveryHash), ...(action === "disable" ? { totpSecretEnc: null, totpLastStep: null } : {}),
      }).where(eq(users.id, user.id));
      if (action === "disable") await this.revokeOthers(tx, auth, session.familyId, false);
      return { codes };
    });
    if (result.error) throw result.error;
    return { recoveryCodes: result.codes! };
  }

  async setPolicy(ctx: RequestContext, required: boolean) {
    if (ctx.orgRole !== "owner" || !ctx.auth) throw new AppError(403, "Only organization owners can change this policy.");
    if (required && !ctx.auth.mfaEnabled) throw new AppError(409, "Set up two-factor authentication on your account before requiring it.");
    requireFreshVerification(ctx.auth);
    await this.db.transaction(async (tx) => {
      const user = await this.user(tx, ctx.auth!.userId);
      await this.session(tx, ctx.auth!);
      if (required && !user.totpSecretEnc) throw new AppError(409, "Set up two-factor authentication on your account before requiring it.");
      await tx.update(orgs).set({ requireTwoFactor: required, updatedAt: new Date() }).where(eq(orgs.id, ctx.orgId));
    });
    this.events.emit("memberAccess", { orgId: ctx.orgId });
    return { required };
  }
}
