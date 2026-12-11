import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function newAuthenticator() {
  const key = randomBytes(20);
  let buffer = 0;
  let bits = 0;
  let base32 = "";
  for (const byte of key) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      base32 += alphabet[(buffer >>> bits) & 31];
    }
  }
  return { hex: key.toString("hex"), base32 };
}

export function authenticatorCode(hex: string, step: number, digits = 6): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", Buffer.from(hex, "hex")).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

export function matchingStep(secret: string, code: string, lastStep: number | null, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 30000);
  for (const step of [current, current - 1, current + 1]) {
    if (step > (lastStep ?? -1) && timingSafeEqual(Buffer.from(authenticatorCode(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}
