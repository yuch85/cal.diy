import { createHash, randomBytes } from "crypto";

// Participant links are bearer capabilities. Only the SHA-256 hash is
// stored; the raw token is shown to the instructor exactly once, at issue.
export function generateParticipantToken(): { token: string; tokenHash: string } {
  const token = randomBytes(24).toString("base64url");
  return { token, tokenHash: hashParticipantToken(token) };
}

export function hashParticipantToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
