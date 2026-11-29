import { generateParticipantOpenApi } from "@calcom/trpc/server/agentApi/participantOpenApi";

// GET /course/participant-openapi.json - the generated participant agent
// contract. Public and token-free: the token is a Bearer credential and is
// removed from every input schema.
export async function GET() {
  return new Response(JSON.stringify(generateParticipantOpenApi(), null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
