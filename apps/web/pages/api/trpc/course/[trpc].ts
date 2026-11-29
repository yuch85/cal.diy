import { createNextApiHandler } from "@calcom/trpc/server/createNextApiHandler";
import { courseEndpointRouter } from "@calcom/trpc/server/routers/courseEndpoint/_router";

export default createNextApiHandler(courseEndpointRouter);
