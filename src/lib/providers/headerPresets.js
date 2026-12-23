import { getSettings, updateSettings } from "@/lib/localDb";
import {
  CLIENT_TOOLS,
  DEFAULT_HEADER_PRESETS,
  getTool,
  headersToRows,
  rowsToHeaders,
} from "@/shared/constants/headerPresetTools";

export { headersToRows, rowsToHeaders };

export const BLOCKED_HEADERS = new Set([
  "host",
  "content-length",
  "content-type",
  "connection",
  "transfer-encoding",
  "authorization",
  "cookie",
]);
export const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;
const MAX_HEADERS = 40;
const MAX_HEADER_VALUE_LENGTH = 8192;
const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+\-]{0,39}$/;

export function validateHeaders(rows) {
  if (!Array.isArray(rows)) return { error: "headers must be an array" };
  if (rows.length > MAX_HEADERS) return { error: `Too many headers (max ${MAX_HEADERS})` };
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== "object") return { error: "Invalid header row" };
    const key = typeof row.key === "string" ? row.key.trim() : "";
    const value = row.value == null ? "" : String(row.value);
    if (!key) return { error: "Header key is required" };
    if (!HEADER_NAME_RE.test(key)) return { error: `Invalid header name: ${key}` };
    if (BLOCKED_HEADERS.has(key.toLowerCase())) return { error: `Header ${key} cannot be overridden` };
    if (/[\r\n]/.test(value)) return { error: `Invalid value for header ${key}` };
    if (value.length > MAX_HEADER_VALUE_LENGTH) {
      return { error: `Header ${key} value too long (max ${MAX_HEADER_VALUE_LENGTH})` };
    }
    const lower = key.toLowerCase();
    if (seen.has(lower)) return { error: `Duplicate header name: ${key}` };
    seen.add(lower);
  }
  return { rows: rows.map((r) => ({ key: String(r.key).trim(), value: r.value == null ? "" : String(r.value) })) };
}

export function validatePresetInput(body, { partial = false } = {}) {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return { error: "Preset name is required" };
    if (name.length > 80) return { error: "Preset name too long (max 80)" };
    out.name = name;
  }
  if (!partial || body.description !== undefined) {
    out.description = typeof body.description === "string" ? body.description.trim().slice(0, 300) : "";
  }
  if (!partial || body.tool !== undefined) {
    const tool = typeof body.tool === "string" ? body.tool : "";
    if (!CLIENT_TOOLS[tool]) return { error: `Unknown tool: ${tool || "(empty)"}` };
    out.tool = tool;
  }
  if (!partial || body.enabled !== undefined) {
    out.enabled = body.enabled !== false;
  }
  if (!partial || body.upstreamVersion !== undefined) {
    const version = typeof body.upstreamVersion === "string" ? body.upstreamVersion.trim() : "";
    if (!version) return { error: "Upstream version is required" };
    if (!VERSION_RE.test(version)) return { error: "Invalid version format" };
    out.upstreamVersion = version;
  }
  if (!partial || body.headers !== undefined) {
    const raw = Array.isArray(body.headers) ? body.headers : headersToRows(body.headers);
    const { rows, error } = validateHeaders(raw);
    if (error) return { error };
    out.headers = rows;
  }
  return { preset: out };
}

export function makePresetId(name, existingIds) {
  const base = String(name || "preset")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 40) || "preset";
  let id = base;
  let n = 2;
  while (existingIds.has(id)) id = `${base}-${n++}`;
  return id;
}

/**
 * Built-in defaults are merged in on every read so they can never be
 * deleted or lost; user presets come from settings.
 */
export async function getPresets() {
  const settings = await getSettings();
  const stored = Array.isArray(settings.customHeaderPresets) ? settings.customHeaderPresets : [];
  const byId = new Map(stored.map((p) => [p.id, p]));
  const merged = DEFAULT_HEADER_PRESETS.map((builtin) => {
    const saved = byId.get(builtin.id);
    if (!saved) return { ...builtin };
    // Backfill headers added to the built-in definition later; saved values win.
    const savedRows = Array.isArray(saved.headers) ? saved.headers : [];
    const savedKeys = new Set(savedRows.map((r) => String(r.key || "").toLowerCase()));
    const rows = [
      ...savedRows,
      ...builtin.headers.filter((r) => !savedKeys.has(r.key.toLowerCase())),
    ];
    return { ...builtin, ...saved, builtin: true, headers: rows };
  });
  const builtinIds = new Set(DEFAULT_HEADER_PRESETS.map((p) => p.id));
  for (const p of stored) {
    if (!builtinIds.has(p.id)) merged.push({ ...p, builtin: false });
  }
  return merged;
}

export async function savePresets(presets) {
  const persisted = presets.map(({ builtin, ...rest }) => rest);
  await updateSettings({ customHeaderPresets: persisted });
  return presets;
}

export function isBuiltinPreset(preset) {
  return DEFAULT_HEADER_PRESETS.some((p) => p.id === preset?.id || p.id === preset);
}

/**
 * Merge a version bump into preset header rows: every header owned by the tool's
 * header template is rewritten for the new version; user-added headers stay untouched.
 */
export function syncHeadersWithVersion(preset, version) {
  const tool = getTool(preset.tool);
  const rows = Array.isArray(preset.headers) ? [...preset.headers] : [];
  const template = { ...(tool.defaultHeaders ? tool.defaultHeaders(version) : {}) };
  if (tool.versionHeaders) {
    for (const [key, value] of Object.entries(tool.versionHeaders(version))) {
      if (!(key in template)) template[key] = value;
    }
  }
  const ownedKeys = new Set();
  if (tool.defaultHeaders) {
    for (const key of Object.keys(tool.defaultHeaders(tool.defaultVersion))) ownedKeys.add(key.toLowerCase());
  }
  if (tool.versionHeaders) {
    for (const key of Object.keys(tool.versionHeaders(tool.defaultVersion))) ownedKeys.add(key.toLowerCase());
  }
  const templateByLower = new Map(Object.entries(template).map(([k, v]) => [k.toLowerCase(), [k, v]]));
  if (templateByLower.size === 0) return { rows, managed: false };

  const next = [];
  const seen = new Set();
  for (const row of rows) {
    const lower = String(row.key || "").toLowerCase();
    if (templateByLower.has(lower)) {
      if (!seen.has(lower)) {
        const [key, value] = templateByLower.get(lower);
        next.push({ key, value });
        seen.add(lower);
      }
    } else if (ownedKeys.has(lower)) {
      // Tool-owned header that the new version no longer sends — drop it.
    } else {
      next.push(row);
    }
  }
  for (const [lower, [key, value]] of templateByLower) {
    if (!seen.has(lower)) next.push({ key, value });
  }
  return { rows: next, managed: true };
}

// ---- remote version check (built-in presets only) with in-process cache ----

const CACHE_TTL_MS = 60 * 60 * 1000;
const cache = (globalThis.__headerPresetVersionCache ??= new Map());
const REMOTE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+\-]{0,39}$/;

const cmpSemver = (a, b) => {
  const pa = String(a).split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] !== pb[i]) return pb[i] - pa[i];
  }
  return 0;
};

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: { "User-Agent": "9router-version-check", ...headers },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (res.status === 403 || res.status === 429) throw new Error("Rate limited by source");
  if (!res.ok) throw new Error(`Source returned HTTP ${res.status}`);
  return res.json();
}

async function fetchVersionsFromSource(source) {
  if (!source) return { versions: [], latest: null };
  if (source.type === "npm") {
    const pkg = encodeURIComponent(source.package).replace(/^%40/, "@");
    const [latestDoc, doc] = await Promise.all([
      fetchJson(`https://registry.npmjs.org/${pkg}/latest`),
      fetchJson(`https://registry.npmjs.org/${pkg}`, { Accept: "application/vnd.npm.install-v1+json" }).catch(() => null),
    ]);
    const versions = Object.keys(doc?.versions || {})
      .filter((v) => REMOTE_VERSION_RE.test(v) && !v.includes("-"))
      .sort(cmpSemver)
      .slice(0, 20);
    if (latestDoc?.version && !versions.includes(latestDoc.version)) versions.unshift(latestDoc.version);
    return { versions, latest: latestDoc?.version || versions[0] || null };
  }
  if (source.type === "github") {
    const releases = await fetchJson(`https://api.github.com/repos/${source.repo}/releases?per_page=30`, {
      Accept: "application/vnd.github+json",
    });
    const versions = [];
    for (const rel of Array.isArray(releases) ? releases : []) {
      if (rel?.draft || rel?.prerelease) continue;
      const m = String(rel?.tag_name || "").match(/(\d+\.\d+\.\d+)/);
      if (m && !versions.includes(m[1])) versions.push(m[1]);
    }
    versions.sort(cmpSemver);
    return { versions: versions.slice(0, 20), latest: versions[0] || null };
  }
  return { versions: [], latest: null };
}

export async function checkPresetUpdates(preset) {
  const tool = getTool(preset.tool);
  if (!isBuiltinPreset(preset) || !tool.source) {
    return { versions: [], latest: null, checkedAt: new Date().toISOString(), error: "Update check is only available for built-in presets" };
  }
  const cacheKey = JSON.stringify(tool.source);
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

  try {
    const value = await fetchVersionsFromSource(tool.source);
    const result = { ...value, checkedAt: new Date().toISOString(), error: null };
    cache.set(cacheKey, { at: Date.now(), value: result });
    return result;
  } catch (error) {
    const result = { versions: [], latest: null, checkedAt: new Date().toISOString(), error: error.message || "Update check failed" };
    cache.set(cacheKey, { at: Date.now(), value: result });
    return result;
  }
}
