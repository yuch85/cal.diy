import { describe, expect, it } from "vitest";

import { publicOrigin } from "./publicOrigin";

const REQ = "http://192.168.8.200:3010/course/join/x/agent.md";

describe("publicOrigin", () => {
  it("uses the configured public URL, not the internal request origin", () => {
    expect(publicOrigin(REQ, "https://calendar.example.test")).toBe(
      "https://calendar.example.test"
    );
  });
  it("drops a path and adds https when the scheme is missing", () => {
    expect(publicOrigin(REQ, "calendar.example.test/app")).toBe(
      "https://calendar.example.test"
    );
  });
  it("is not influenced by a Host-style request URL when configured", () => {
    expect(
      publicOrigin(
        "http://evil.example/course/join/x/agent.md",
        "https://calendar.example.test"
      )
    ).toBe("https://calendar.example.test");
  });
  it("falls back to the request origin when nothing usable is configured", () => {
    expect(publicOrigin(REQ, "   ")).toBe("http://192.168.8.200:3010");
    expect(publicOrigin(REQ, "")).toBe("http://192.168.8.200:3010");
    expect(publicOrigin(REQ, "javascript:alert(1)")).toBe(
      "http://192.168.8.200:3010"
    );
  });
});
