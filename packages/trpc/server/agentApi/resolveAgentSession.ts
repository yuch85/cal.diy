import type { Session } from "next-auth";

import findValidApiKey from "@calcom/features/api-keys-legacy/api-keys/lib/findValidApiKey";

// Agent entry for the course API. An agent authenticates with an
// existing Cal API key sent as `Authorization: Bearer <key>`. The key
// is checked by the SAME lookup the rest of Cal uses (hashed match,
// expiry honoured, deleting the key revokes it). It is accepted only
// when it is a plain personal key: team-scoped and app-scoped keys are
// refused so a key issued for something else can never act here.
//
// This returns a session carrying only the user id. The normal authed
// path (isAuthed -> getUserSession) then loads the real user from the
// database and refuses locked accounts, and every course handler still
// runs requireInstructor / cohort scoping. The agent therefore has
// exactly its owner's rights in each cohort and nothing more.
export async function resolveAgentSession(authorization: string | undefined): Promise<Session | null> {
  if (!authorization) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  if (!match) return null;
  const key = await findValidApiKey(match[1]);
  if (!key || key.teamId !== null || key.appId !== null || !key.userId) return null;
  return {
    user: { id: key.userId },
    expires: new Date(Date.now() + 60_000).toISOString(),
    hasValidLicense: true,
    profileId: null,
    upId: `usr-${key.userId}`,
  } as unknown as Session;
}
