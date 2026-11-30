import { participantAgentGuide } from "~/course/participantAgentGuide";
import { publicOrigin } from "~/course/publicOrigin";

// GET /course/join/<token>/agent.md - instructions for an agent that was
// given this link. The text is the same for every token and never contains
// it, so this route confirms nothing about the link's validity.
export async function GET(req: Request) {
  const origin = publicOrigin(req.url);
  return new Response(participantAgentGuide(origin), {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
