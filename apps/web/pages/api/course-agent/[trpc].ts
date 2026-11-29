import { createContext } from "@calcom/trpc/server/createContext";
import { onErrorHandler } from "@calcom/trpc/server/onErrorHandler";
import { resolveAgentSession } from "@calcom/trpc/server/agentApi/resolveAgentSession";
import { courseRouter } from "@calcom/trpc/server/routers/viewer/course/_router";

import { createNextApiHandler } from "@trpc/server/adapters/next";
import type { NextApiRequest, NextApiResponse } from "next";

// Agent entry for the course API: the instructor procedures (the same
// router the console uses) with bearer API-key authentication instead
// of a browser session. Participant-token procedures are deliberately
// NOT mounted here: a participant's link is a personal bearer secret and
// an instructor's agent must not act as a participant. A request with no
// valid key has no session and every procedure answers UNAUTHORIZED.
const handler = createNextApiHandler({
  router: courseRouter,
  createContext: (opts) =>
    createContext(opts, async () => resolveAgentSession(opts.req.headers.authorization)),
  onError: onErrorHandler,
});

// Bearer-authenticated responses (and the participant tokens that
// links.issue returns) must never be stored by a browser, proxy or CDN,
// so the route sets this itself instead of relying on proxy defaults.
export default function courseAgentRoute(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  return handler(req, res);
}
