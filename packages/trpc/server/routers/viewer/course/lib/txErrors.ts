import { TRPCError } from "@trpc/server";

// A Serializable transaction that loses a write conflict or deadlock is
// reported by Prisma as P2034. For the course scheduling flow that means
// "someone else changed the round while you reviewed": surface it as the
// same CONFLICT the explicit compare-and-swap guards use, so the client
// shows "review and retry" instead of an internal error.
export async function mapSerializationConflict<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2034") {
      throw new TRPCError({
        code: "CONFLICT",
        message: "The schedule changed while confirming (concurrent update); review and retry",
      });
    }
    throw e;
  }
}
