import { zodToJsonSchema } from "zod-to-json-schema";

import { coursePublicRouter } from "../routers/publicViewer/course/_router";
import { resultEnvelope } from "./courseOpenApi";
import { PARTICIPANT_MUTATION_OPS, PARTICIPANT_QUERY_OPS } from "./participantCall";

type AnyProc = { _def: { type: "query" | "mutation" | "subscription"; inputs?: unknown[] } };

export function listParticipantProcedures() {
  const procs = (coursePublicRouter as unknown as { _def: { procedures: Record<string, AnyProc> } })._def.procedures;
  return Object.keys(procs)
    .sort()
    .map((path) => ({ path, type: procs[path]._def.type, input: procs[path]._def.inputs?.[0] }));
}

// OpenAPI 3.0 for the participant entry, GENERATED from the public
// course router. The `token` field is removed from every input schema
// because it travels as the Bearer credential, never in the body.
export function generateParticipantOpenApi() {
  const paths: Record<string, unknown> = {};
  for (const p of listParticipantProcedures()) {
    const raw = p.input
      ? (zodToJsonSchema(p.input as never, { target: "openApi3", $refStrategy: "none" }) as {
          properties?: Record<string, unknown>;
          required?: string[];
        })
      : { properties: {} as Record<string, unknown>, required: [] as string[] };
    const { token: _token, ...rest } = raw.properties ?? {};
    const inner: Record<string, unknown> = {
      ...raw,
      properties: rest,
      required: (raw.required ?? []).filter((r) => r !== "token"),
    };
    if ((inner.required as string[]).length === 0) delete inner.required;
    const schema = { type: "object", required: ["json"], properties: { json: inner } };
    paths[`/api/course-participant/${p.path}`] = {
      post: {
        operationId: p.path,
        security: [{ participantToken: [] }],
        requestBody: { required: true, content: { "application/json": { schema } } },
        responses: {
          "200": {
            description: "Result envelope; the output is under result.data.json.",
            content: { "application/json": { schema: resultEnvelope } },
          },
          "400": { description: "Invalid input, or the token was sent in the body" },
          "401": { description: "Missing, unknown, revoked or expired participant token" },
          "405": { description: "Any method other than POST" },
        },
      },
    };
  }
  return {
    openapi: "3.0.3",
    info: {
      title: "Course participant agent API",
      version: "1",
      description:
        "What a participant can do through their personal link, for an agent acting for that participant. Auth: Authorization: Bearer <participant link token>. The token is never accepted in a URL or body. Every operation is POST with the body { json: <input> }; results are under result.data.json. Responses are sent with Cache-Control: no-store. Instructor API keys are not accepted here. This API has no operation that sends email.",
    },
    components: { securitySchemes: { participantToken: { type: "http", scheme: "bearer" } } },
    paths,
    "x-operations": { queries: PARTICIPANT_QUERY_OPS, mutations: PARTICIPANT_MUTATION_OPS },
  };
}
