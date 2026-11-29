import { afterEach, describe, expect, it, vi } from "vitest";

const findValidApiKey = vi.fn();
vi.mock("@calcom/features/api-keys-legacy/api-keys/lib/findValidApiKey", () => ({ default: findValidApiKey }));

describe("resolveAgentSession", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });
  const load = async () => (await import("./resolveAgentSession")).resolveAgentSession;

  it("refuses a missing or malformed header without touching the key store", async () => {
    const r = await load();
    expect(await r(undefined)).toBeNull();
    expect(await r("")).toBeNull();
    expect(await r("Basic abc")).toBeNull();
    expect(await r("Bearer")).toBeNull();
    expect(await r("Bearer a b")).toBeNull();
    expect(findValidApiKey).not.toHaveBeenCalled();
  });

  it("refuses an unknown, expired or revoked key (lookup returns null)", async () => {
    findValidApiKey.mockResolvedValue(null);
    expect(await (await load())("Bearer nope")).toBeNull();
  });

  it("refuses team-scoped and app-scoped keys", async () => {
    findValidApiKey.mockResolvedValue({ userId: 7, teamId: 3, appId: null });
    expect(await (await load())("Bearer k")).toBeNull();
    findValidApiKey.mockResolvedValue({ userId: 7, teamId: null, appId: "zapier" });
    expect(await (await load())("Bearer k")).toBeNull();
  });

  it("accepts a plain personal key and carries only the owner's user id", async () => {
    findValidApiKey.mockResolvedValue({ userId: 7, teamId: null, appId: null });
    const s = await (await load())("bearer  k");
    expect(s?.user?.id).toBe(7);
    expect(findValidApiKey).toHaveBeenCalledWith("k");
  });
});
