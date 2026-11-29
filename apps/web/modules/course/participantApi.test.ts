import superjson from "superjson";
import { afterEach, describe, expect, it, vi } from "vitest";

import { callParticipant, ParticipantApiError } from "./participantApi";

const TOKEN = "tok_fixture_not_real";

afterEach(() => vi.unstubAllGlobals());

describe("participant portal client", () => {
  it("sends the token only as a Bearer header over POST, no-store, never in URL or body", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ result: { data: superjson.serialize({ ok: 1, at: new Date(0) }) } }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await callParticipant<{ ok: number; at: Date }>("setEmail", TOKEN, { email: "a@example.test" });
    expect(out.at).toBeInstanceOf(Date);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/course-participant/setEmail");
    expect(url).not.toContain(TOKEN);
    expect(init.method).toBe("POST");
    expect(init.cache).toBe("no-store");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(String(init.body)).not.toContain(TOKEN);
    expect(JSON.parse(String(init.body))).toEqual({ json: { email: "a@example.test" } });
  });

  it("maps a server error to an error carrying data.code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { json: { message: "x", data: { code: "CONFLICT" } } } }), { status: 409 }))
    );
    const e = (await callParticipant("confirmEmail", TOKEN, {}).catch((x) => x)) as ParticipantApiError;
    expect(e).toBeInstanceOf(ParticipantApiError);
    expect(e.data.code).toBe("CONFLICT");
  });

  it("treats a non-JSON failure as an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 502 })));
    await expect(callParticipant("dashboard", TOKEN, {})).rejects.toBeInstanceOf(ParticipantApiError);
  });
});
