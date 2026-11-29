import { router } from "../../../trpc";

import { availabilityRouter } from "./availability/_router";
import { cohortsRouter } from "./cohorts/_router";
import { lessonsRouter } from "./lessons/_router";
import { linksRouter } from "./links/_router";
import { roundsRouter } from "./rounds/_router";

// Course scheduling (course fork feature): cohorts of named participants
// agree on lesson dates. Availability here is date-based and entered
// manually per lesson - no calendar sync in v1.
export const courseRouter = router({
  cohorts: cohortsRouter,
  lessons: lessonsRouter,
  availability: availabilityRouter,
  links: linksRouter,
  rounds: roundsRouter,
});
