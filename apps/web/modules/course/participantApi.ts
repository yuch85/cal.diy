"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import superjson from "superjson";

import type { coursePublicRouter } from "@calcom/trpc/server/routers/publicViewer/course/_router";
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";

// Portal calls to the participant agent route. The personal link token
// travels ONLY as an Authorization header, over POST, to a route that
// answers no-store. It is never put in a request URL or query string, so
// it cannot land in access logs, browser history, or shared cache keys.
// The root AppRouter only mounts `viewer`, so the participant surface is typed
// from its own router rather than RouterInputs["public"].
type Course = inferRouterInputs<typeof coursePublicRouter>;
type CourseOut = inferRouterOutputs<typeof coursePublicRouter>;
type WithoutToken<T> = Omit<T, "token">;

export class ParticipantApiError extends Error {
  data: { code?: string; httpStatus?: number };
  constructor(message: string, data: { code?: string; httpStatus?: number }) {
    super(message);
    this.data = data;
  }
}

export async function callParticipant<T>(op: string, token: string, input: unknown): Promise<T> {
  const res = await fetch(`/api/course-participant/${op}`, {
    method: "POST",
    cache: "no-store",
    credentials: "omit",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ json: input ?? {} }),
  });
  let payload: any = null;
  try {
    payload = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok || payload?.error || !payload?.result) {
    const e = payload?.error?.json ?? {};
    throw new ParticipantApiError(e.message ?? `Request failed (${res.status})`, {
      code: e.data?.code,
      httpStatus: res.status,
    });
  }
  return superjson.deserialize<T>(payload.result.data);
}

export function useParticipantApi(token: string) {
  const dashboard = useQuery<CourseOut["dashboard"]>({
    queryKey: ["course-participant", "dashboard", token],
    queryFn: () => callParticipant("dashboard", token, {}),
    retry: false,
    gcTime: 0,
  });
  const wrap = <I,>(op: string) => {
    return useMutation({ mutationFn: (input: I) => callParticipant(op, token, input) });
  };
  return {
    dashboard,
    setAvailability: wrap<WithoutToken<Course["setAvailability"]>>("setAvailability"),
    respondToProposal: wrap<WithoutToken<Course["respondToProposal"]>>("respondToProposal"),
    setEmail: wrap<WithoutToken<Course["setEmail"]>>("setEmail"),
    confirmEmail: wrap<WithoutToken<Course["confirmEmail"]>>("confirmEmail"),
  };
}
