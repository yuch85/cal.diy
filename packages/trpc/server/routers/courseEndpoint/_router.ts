import { mergeRouters, router } from "../../trpc";
import { coursePublicProcedures } from "../publicViewer/course/_router";
import { courseRouter } from "../viewer/course/_router";

// HTTP endpoint router for the course scheduling feature.
//
// Why this exists: the web client's resolveEndpoint maps a call path's
// SECOND segment to an /api/trpc/<endpoint> handler dir. Our course call
// paths are nested one level deeper than upstream's flat namespaces:
//   trpc.viewer.course.cohorts.myDashboard -> /api/trpc/course/cohorts.myDashboard
//   trpc.public.course.dashboard           -> /api/trpc/course/dashboard
// so both surfaces resolve to this single "course" endpoint. It merges
// the authed viewer course router (cohorts/lessons/availability/links/
// rounds, session required per procedure) with the token-authed public
// participant procedures (dashboard/setAvailability/respondToProposal).
// The key sets do not overlap; authed vs public is enforced by each
// procedure itself, not by the mount point.
export const courseEndpointRouter = mergeRouters(courseRouter, router(coursePublicProcedures));
