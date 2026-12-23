import { describe, it, expect } from "vitest";
import { lookupCustomHeaders, sanitizeHeaderMap } from "@/lib/providers/customHeaders.js";
import { DEFAULT_HEADER_PRESETS } from "@/shared/constants/headerPresetTools.js";

describe("custom header preset resolution", () => {
  it("applies a linked built-in preset when settings have no stored preset list", () => {
    const preset = DEFAULT_HEADER_PRESETS.find((entry) => entry.id === "claude-code");
    const headers = lookupCustomHeaders({}, {
      provider: "openai",
      presets: null,
      presetLinks: { openai: preset.id },
    });

    expect(headers["User-Agent"]).toBe("claude-cli/2.1.337 (external, sdk-cli)");
    expect(headers["Anthropic-Beta"]).toContain("claude-code-20250219");
  });

  it("resolves legacy alias links through the canonical provider", () => {
    const headers = lookupCustomHeaders({}, {
      provider: "claude",
      presets: [{ id: "custom", enabled: true, headers: [{ key: "X-Alias", value: "ok" }] }],
      presetLinks: { cc: "custom" },
    });

    expect(headers["X-Alias"]).toBe("ok");
  });

  it("lets a connection override win over a provider override regardless of insertion order", () => {
    const headers = lookupCustomHeaders({
      conn1: { headers: { "X-Test": "connection" } },
      openai: { headers: { "X-Test": "provider" } },
    }, { provider: "openai", connectionId: "conn1" });

    expect(headers["X-Test"]).toBe("connection");
  });

  it("drops unsafe stored preset headers before forwarding them", () => {
    const headers = lookupCustomHeaders({}, {
      provider: "openai",
      presets: [{ id: "unsafe", enabled: true, headers: [
        { key: "Authorization", value: "Bearer leaked" },
        { key: "X-Safe", value: "ok" },
        { key: "X-Newline", value: "bad\nvalue" },
      ] }],
      presetLinks: { openai: "unsafe" },
    });

    expect(headers).toEqual({ "X-Safe": "ok" });
  });

  it("filters blocked and malformed explicit headers", () => {
    expect(sanitizeHeaderMap({
      Authorization: "Bearer leaked",
      "X-Safe": "ok",
      "X-Newline": "bad\nvalue",
    })).toEqual({ "X-Safe": "ok" });
  });
});
