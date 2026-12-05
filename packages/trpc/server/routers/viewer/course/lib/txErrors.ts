import { TRPCError } from "@trpc/server";

// A Serializable transaction that loses a write conflict or deadlock is
// reported by Prisma as P2034, or, through the pg driver adapter, as a
// DriverAdapterError whose cause carries kind "TransactionWriteConflict"
// (Postgres 40001 serialization failure / 40P01 deadlock). For the course scheduling flow that means
// "someone else changed the round while you reviewed": surface it as the
// same CONFLICT the explicit compare-and-swap guards use, so the client
// shows "review and retry" instead of an internal error.
function isSerializationConflict(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  if ((e as { code?: unknown }).code === "P2034") return true;
  const cause = (e as { cause?: { kind?: unknown; originalCode?: unknown } }).cause;
  return (
    cause?.kind === "TransactionWriteConflict" || cause?.originalCode === "40001" || cause?.originalCode === "40P01"
  );
}

export async function mapSerializationConflict<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (isSerializationConflict(e)) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "The schedule changed concurrently (another update landed); review and retry",
      });
    }
    throw e;
  }
}
