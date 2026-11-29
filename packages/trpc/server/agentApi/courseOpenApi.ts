import { zodToJsonSchema } from "zod-to-json-schema";

import { courseRouter } from "../routers/viewer/course/_router";

// OpenAPI 3.0 document for the agent entry, GENERATED from the actual
// course router so it cannot describe something that does not exist.
// Queries are GET /api/course-agent/<path>?input=<urlencoded json>;
// mutations are POST /api/course-agent/<path> with the input body.
// The router uses the superjson transformer, so every input is wrapped as
// { "json": <input> } and every result comes back as
// { "result": { "data": { "json": <output> } } } (tRPC's HTTP wire
// format, single call, no batching).
type AnyProc = {
  _def: { type: "query" | "mutation" | "subscription"; inputs?: unknown[] };
};

export function listCourseProcedures(): { path: string; type: "query" | "mutation"; input: unknown }[] {
  const procs = (courseRouter as unknown as { _def: { procedures: Record<string, AnyProc> } })._def.procedures;
  return Object.keys(procs)
    .sort()
    .map((path) => {
      const def = procs[path]._def;
      if (def.type === "subscription") throw new Error(`subscription not supported: ${path}`);
      return { path, type: def.type, input: def.inputs?.[0] };
    });
}

export const resultEnvelope = {
  type: "object",
  properties: {
    result: {
      type: "object",
      properties: {
        data: {
          type: "object",
          properties: { json: {}, meta: { type: "object", description: "superjson type hints (Dates etc.), optional" } },
        },
      },
    },
  },
};

export function generateCourseOpenApi() {
  const paths: Record<string, unknown> = {};
  for (const p of listCourseProcedures()) {
    const inner = p.input
      ? zodToJsonSchema(p.input as never, { target: "openApi3", $refStrategy: "none" })
      : { type: "object", properties: {} };
    // superjson envelope: the input travels under "json".
    const schema = { type: "object", required: p.input ? ["json"] : [], properties: { json: inner } };
    const body = { content: { "application/json": { schema } } };
    const common = {
      operationId: p.path,
      security: [{ bearerApiKey: [] }],
      responses: {
        "200": {
          description: "Result envelope; the procedure output is under result.data.json.",
          content: { "application/json": { schema: resultEnvelope } },
        },
        "401": { description: "Missing, malformed, unknown, expired or revoked API key" },
        "403": { description: "Authenticated, but not an instructor of that cohort" },
      },
    };
    paths[`/api/course-agent/${p.path}`] =
      p.type === "query"
        ? { get: { ...common, parameters: [{ name: "input", in: "query", required: !!p.input, content: { "application/json": { schema } } }] } }
        : { post: { ...common, requestBody: { required: !!p.input, ...body } } };
  }
  return {
    openapi: "3.0.3",
    info: {
      title: "Course scheduling agent API",
      version: "1",
      description:
        "Instructor actions for the course scheduling feature, same procedures as the console. Auth: Authorization: Bearer <Cal API key> (personal keys only). Request bodies and the input query parameter are wrapped as { json: <input> }; results are under result.data.json. Responses are sent with Cache-Control: no-store. Participant-link procedures are not part of this API. This API has no operation that sends email.",
    },
    components: { securitySchemes: { bearerApiKey: { type: "http", scheme: "bearer" } } },
    paths,
  };
}
