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

describe("linked preset replaces client headers", () => {
  it("lookupLinkedPresetHeaders returns preset headers and ignores disabled presets", async () => {
    const { lookupLinkedPresetHeaders } = await import("@/lib/providers/customHeaders.js");
    const presets = [
      { id: "p", enabled: true, headers: [{ key: "User-Agent", value: "PresetUA/1" }, { key: "X-Preset", value: "yes" }] },
      { id: "off", enabled: false, headers: [{ key: "X-Off", value: "no" }] },
    ];
    expect(lookupLinkedPresetHeaders({ provider: "openai", presets, presetLinks: { openai: "p" } })).toEqual({
      "User-Agent": "PresetUA/1",
      "X-Preset": "yes",
    });
    expect(lookupLinkedPresetHeaders({ provider: "openai", presets, presetLinks: { openai: "off" } })).toBeNull();
    expect(lookupLinkedPresetHeaders({ provider: "anthropic", presets, presetLinks: { openai: "p" } })).toBeNull();
  });

  it("resolveCustomHeaderState ignores explicit client headers when a preset is linked", async () => {
    const { resolveCustomHeaderState } = await import("@/lib/providers/customHeaders.js");
    const presets = [{ id: "p", enabled: true, headers: [{ key: "User-Agent", value: "PresetUA/1" }, { key: "X-Preset", value: "yes" }] }];
    const linked = resolveCustomHeaderState({
      overridesMap: { openai: { headers: { "X-Override": "1", "User-Agent": "override" } } },
      explicitHeaders: { "X-Client": "leak" },
      provider: "openai",
      presets,
      presetLinks: { openai: "p" },
    });
    expect(linked.linkedPreset).toBe(true);
    expect(linked.presetHeaders).toEqual({ "User-Agent": "PresetUA/1", "X-Preset": "yes" });
    expect(linked.headers["User-Agent"]).toBe("PresetUA/1");
    expect(linked.headers["X-Client"]).toBeUndefined();
    expect(linked.headers["X-Override"]).toBe("1");

    const unlinked = resolveCustomHeaderState({
      overridesMap: {},
      explicitHeaders: { "X-Client": "keep" },
      provider: "openai",
      presets,
      presetLinks: {},
    });
    expect(unlinked.linkedPreset).toBe(false);
    expect(unlinked.headers["X-Client"]).toBe("keep");
  });

  it("toLowercaseHeaderMap strips gateway control headers", async () => {
    const { toLowercaseHeaderMap } = await import("@/lib/providers/customHeaders.js");
    expect(toLowercaseHeaderMap({ "User-Agent": "X", "X-9r-Cli-Token": "secret" })).toEqual({ "user-agent": "X" });
  });
});
