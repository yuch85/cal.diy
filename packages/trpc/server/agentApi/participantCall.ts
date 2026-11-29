// Agent entry for the PARTICIPANT surface (the token-authed course
// operations). The participant link token is the credential, exactly as
// in the web portal, but here it travels in `Authorization: Bearer
// <token>` and never in a URL or query string, so it cannot land in
// proxy or access logs. Every operation is a POST with a JSON body; the
// token is merged into the input server-side before the same public
// router the portal uses runs. An instructor API key is NOT a participant
// token and is not accepted here (it simply fails the token lookup).
export const PARTICIPANT_QUERY_OPS = ["dashboard"] as const;
export const PARTICIPANT_MUTATION_OPS = ["setAvailability", "respondToProposal", "setEmail", "confirmEmail"] as const;

export type ParticipantCall =
  | { ok: false; status: 400 | 401 | 404 | 405; code: string; message: string }
  | { ok: true; method: "GET" | "POST"; input?: string; body?: unknown };

export function buildParticipantCall(args: {
  method: string | undefined;
  authorization: string | undefined;
  path: string;
  body: unknown;
}): ParticipantCall {
  const isQuery = (PARTICIPANT_QUERY_OPS as readonly string[]).includes(args.path);
  const isMutation = (PARTICIPANT_MUTATION_OPS as readonly string[]).includes(args.path);
  if (!isQuery && !isMutation) return { ok: false, status: 404, code: "NOT_FOUND", message: "Unknown operation" };
  if (args.method !== "POST") {
    return { ok: false, status: 405, code: "METHOD_NOT_SUPPORTED", message: "Use POST; the token must not be in a URL" };
  }
  const match = /^Bearer\s+(\S+)$/i.exec((args.authorization ?? "").trim());
  if (!match) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "Participant token required as a Bearer token" };
  }
  const token = match[1];
  let input: Record<string, unknown> = {};
  if (args.body !== undefined && args.body !== null && args.body !== "") {
    const wrapped = args.body as { json?: unknown };
    if (typeof wrapped !== "object" || wrapped.json === undefined) {
      return { ok: false, status: 400, code: "BAD_REQUEST", message: 'Body must be {"json": <input>}' };
    }
    if (typeof wrapped.json !== "object" || wrapped.json === null || Array.isArray(wrapped.json)) {
      return { ok: false, status: 400, code: "BAD_REQUEST", message: "Input must be an object" };
    }
    input = wrapped.json as Record<string, unknown>;
  }
  if ("token" in input) {
    return { ok: false, status: 400, code: "BAD_REQUEST", message: "Do not send the token in the body; use the Authorization header" };
  }
  const merged = { ...input, token };
  return isQuery
    ? { ok: true, method: "GET", input: JSON.stringify({ json: merged }) }
    : { ok: true, method: "POST", body: { json: merged } };
}
