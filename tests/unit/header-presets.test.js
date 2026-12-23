import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const originalDataDir = process.env.DATA_DIR;
let tempDir;
let db;

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-header-presets-test-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  db = await import("@/lib/db/index.js");
  await db.initDb();
});

afterAll(() => {
  if (tempDir) {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("Header presets library", () => {
  it("validates blocked and invalid headers", async () => {
    const { validatePresetInput } = await import("@/lib/providers/headerPresets.js");
    expect(validatePresetInput({ name: "x", tool: "claude-code", upstreamVersion: "1.0.0", headers: [{ key: "Authorization", value: "a" }] }).error).toBeTruthy();
    expect(validatePresetInput({ name: "x", tool: "claude-code", upstreamVersion: "1.0.0", headers: [{ key: "Bad Header", value: "a" }] }).error).toBeTruthy();
    expect(validatePresetInput({ name: "x", tool: "claude-code", upstreamVersion: "bad version!" }).error).toBeTruthy();
    expect(validatePresetInput({ name: "x", tool: "claude-code", upstreamVersion: "1.2.3", headers: [{ key: "X-Test", value: "1" }] }).preset.name).toBe("x");
  });

  it("syncs only version-owned headers and keeps custom ones", async () => {
    const { syncHeadersWithVersion } = await import("@/lib/providers/headerPresets.js");
    const preset = {
      tool: "claude-code",
      upstreamVersion: "1.0.0",
      headers: [
        { key: "User-Agent", value: "claude-cli/1.0.0 (external, sdk-cli)" },
        { key: "X-Custom", value: "keep" },
        { key: "X-App", value: "cli" },
      ],
    };
    const { rows } = syncHeadersWithVersion(preset, "9.9.9");
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    expect(map["User-Agent"]).toBe("claude-cli/9.9.9 (external, sdk-cli)");
    expect(map["X-Custom"]).toBe("keep");
    expect(map["X-App"]).toBe("cli");
    // full tool header set is restored on version bump
    expect(map["Anthropic-Beta"]).toContain("claude-code-20250219");
    expect(map["X-Stainless-Runtime"]).toBe("node");
  });

  it("merges preset headers with provider override precedence", async () => {
    const { lookupCustomHeaders } = await import("@/lib/providers/customHeaders.js");
    const presets = [{ id: "p1", enabled: true, headers: [{ key: "User-Agent", value: "preset-UA" }, { key: "X-Preset", value: "1" }] }];
    const links = { openai: "p1" };
    const overrides = { openai: { headers: { "user-agent": "override-UA", "X-Override": "1" } } };
    const merged = lookupCustomHeaders(overrides, { provider: "openai", presets, presetLinks: links });
    const ua = Object.entries(merged).find(([k]) => k.toLowerCase() === "user-agent")?.[1];
    expect(ua).toBe("preset-UA");
    expect(merged["X-Preset"]).toBe("1");
    expect(merged["X-Override"]).toBe("1");

    // Unlinked provider gets nothing
    const other = lookupCustomHeaders(overrides, { provider: "anthropic", presets, presetLinks: links });
    expect(other["X-Preset"]).toBeUndefined();

    // Disabled preset not applied
    const disabled = lookupCustomHeaders(overrides, { provider: "openai", presets: [{ ...presets[0], enabled: false }], presetLinks: links });
    expect(disabled["X-Preset"]).toBeUndefined();
  });

  it("CRUD API roundtrip", async () => {
    const listRoute = await import("@/app/api/header-presets/route.js");
    const idRoute = await import("@/app/api/header-presets/[id]/route.js");
    const linksRoute = await import("@/app/api/header-presets/links/route.js");

    const listRes = await listRoute.GET();
    const list = await listRes.json();
    expect(Array.isArray(list.presets)).toBe(true);
    expect(list.presets.length).toBe(5);

    const createRes = await listRoute.POST(new Request("http://localhost/api/header-presets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Test Preset",
        tool: "claude-code",
        upstreamVersion: "1.2.3",
        headers: [{ key: "User-Agent", value: "claude-cli/1.2.3 (external, sdk-cli)" }],
      }),
    }));
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    const id = created.preset.id;

    const putRes = await idRoute.PUT(new Request("http://localhost/api/header-presets/" + id, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upstreamVersion: "2.0.0" }),
    }), { params: Promise.resolve({ id }) });
    const updated = await putRes.json();
    expect(updated.preset.upstreamVersion).toBe("2.0.0");
    expect(updated.preset.headers[0].value).toBe("claude-cli/2.0.0 (external, sdk-cli)");

    const linkRes = await linksRoute.PUT(new Request("http://localhost/api/header-presets/links", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "openai", presetId: id }),
    }));
    expect(linkRes.status).toBe(200);

    const delRes = await idRoute.DELETE(new Request("http://localhost/api/header-presets/" + id), { params: Promise.resolve({ id }) });
    const afterDelete = await delRes.json();
    expect(afterDelete.presets.some((p) => p.id === id)).toBe(false);
    expect(afterDelete.links.openai).toBeUndefined();

    // custom preset has no update check
    const checkRoute = await import("@/app/api/header-presets/[id]/check-updates/route.js");
    const checkCustom = await checkRoute.POST(new Request("http://localhost/x"), { params: Promise.resolve({ id }) });
    expect(checkCustom.status).toBe(400);

    // built-in preset cannot be deleted
    const delBuiltin = await idRoute.DELETE(new Request("http://localhost/api/header-presets/claude-code"), { params: Promise.resolve({ id: "claude-code" }) });
    expect(delBuiltin.status).toBe(400);
  });
});
