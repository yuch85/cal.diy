import { buildParticipantCall } from "@calcom/trpc/server/agentApi/participantCall";
import { createContext } from "@calcom/trpc/server/createContext";
import { onErrorHandler } from "@calcom/trpc/server/onErrorHandler";
import { coursePublicRouter } from "@calcom/trpc/server/routers/publicViewer/course/_router";

import { createNextApiHandler } from "@trpc/server/adapters/next";
import type { NextApiRequest, NextApiResponse } from "next";

// Participant entry for agents: the same public participant router the
// portal uses, with the participant token carried as a Bearer header
// (never in a URL), POST only, and no-store on every response.
const handler = createNextApiHandler({
  router: coursePublicRouter,
  createContext: (opts) => createContext(opts),
  onError: onErrorHandler,
});

export default function courseParticipantRoute(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  const call = buildParticipantCall({
    method: req.method,
    authorization: req.headers.authorization,
    path: String(req.query.trpc ?? ""),
    body: req.body,
  });
  if (!call.ok) {
    res.status(call.status).json({
      error: { json: { message: call.message, code: -32600, data: { code: call.code, httpStatus: call.status } } },
    });
    return;
  }
  // The portal's own router expects the token in its input; merge it
  // here so the token travels only in the header on the wire.
  req.method = call.method;
  if (call.method === "GET") req.query = { ...req.query, input: call.input };
  else req.body = call.body;
  return handler(req, res);
}
