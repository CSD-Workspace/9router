import { resolveProviderAlias } from "../../../open-sse/services/model.js";
import { PROVIDER_ID_TO_ALIAS } from "../../../open-sse/config/providerModels.js";
import { applyCaseInsensitiveHeaders } from "../../../open-sse/providers/compatibleHeaders.js";
import { DEFAULT_HEADER_PRESETS } from "../../shared/constants/headerPresetTools.js";

const BLOCKED_HEADERS = new Set([
  "host",
  "content-length",
  "content-type",
  "connection",
  "transfer-encoding",
  "authorization",
  "cookie",
]);
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;

export function sanitizeHeaderMap(headers) {
  const result = {};
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) return result;
  for (const [rawKey, rawValue] of Object.entries(headers)) {
    const key = typeof rawKey === "string" ? rawKey.trim() : "";
    const value = rawValue == null ? "" : String(rawValue);
    if (!key || !HEADER_NAME_RE.test(key) || BLOCKED_HEADERS.has(key.toLowerCase()) || /[\r\n]/.test(value)) continue;
    applyCaseInsensitiveHeaders(result, { [key]: value });
  }
  return result;
}

export { applyCaseInsensitiveHeaders };

export function mergeHeaderPresets(storedPresets) {
  const stored = Array.isArray(storedPresets) ? storedPresets : [];
  const byId = new Map(stored.map((preset) => [preset?.id, preset]));
  const merged = DEFAULT_HEADER_PRESETS.map((builtin) => {
    const saved = byId.get(builtin.id);
    if (!saved) return { ...builtin };
    const savedRows = Array.isArray(saved.headers) ? saved.headers : [];
    const savedKeys = new Set(savedRows.map((row) => String(row.key || "").toLowerCase()));
    return {
      ...builtin,
      ...saved,
      builtin: true,
      headers: [
        ...savedRows,
        ...builtin.headers.filter((row) => !savedKeys.has(row.key.toLowerCase())),
      ],
    };
  });
  const builtinIds = new Set(DEFAULT_HEADER_PRESETS.map((preset) => preset.id));
  for (const preset of stored) {
    if (preset?.id && !builtinIds.has(preset.id)) merged.push({ ...preset, builtin: false });
  }
  return merged;
}

/**
 * Look up custom headers from settings.providerOverrides by trying all candidate keys:
 * - connectionId
 * - raw provider string
 * - canonical provider alias
 * - provider node id
 * - provider node prefix
 * - provider node name
 * - model prefix (e.g. from "xingchiapi2/gpt-6.1-sol")
 *
 * @param {object} overridesMap - settings.providerOverrides object
 * @param {object} options
 * @param {string} [options.provider]
 * @param {string} [options.model]
 * @param {string} [options.connectionId]
 * @param {Array} [options.providerNodes]
 * @param {Array} [options.presets] - settings.customHeaderPresets
 * @param {object} [options.presetLinks] - settings.providerPresetLinks
 * @returns {object} Merged custom headers (provider overrides first, linked preset headers win on conflict)
 */
export function lookupCustomHeaders(overridesMap, { provider, model, connectionId, providerNodes = [], presets = [], presetLinks = {} } = {}) {
  const map = overridesMap && typeof overridesMap === "object" ? overridesMap : {};
  const result = {};
  const resolvedPresets = mergeHeaderPresets(presets);

  const candidateKeys = new Set();
  if (connectionId) candidateKeys.add(String(connectionId).toLowerCase());

  const addCandidate = (val) => {
    if (!val || typeof val !== "string") return;
    const clean = val.trim();
    if (!clean) return;
    candidateKeys.add(clean.toLowerCase());
    try {
      const alias = resolveProviderAlias(clean);
      if (alias) candidateKeys.add(alias.toLowerCase());
    } catch {}
  };

  addCandidate(provider);

  // Model prefix (e.g. "xingchiapi2/gpt-6.1-sol" -> "xingchiapi2")
  if (model && typeof model === "string" && model.includes("/")) {
    addCandidate(model.split("/")[0]);
  }

  // Match against provider nodes
  if (Array.isArray(providerNodes) && providerNodes.length > 0) {
    for (const node of providerNodes) {
      if (!node) continue;
      let nodePrefix = node.prefix;
      if (!nodePrefix && node.data) {
        try {
          const parsed = typeof node.data === "string" ? JSON.parse(node.data) : node.data;
          nodePrefix = parsed?.prefix;
        } catch {}
      }

      const nodeCandidates = [node.id, nodePrefix, node.name].filter(Boolean).map((s) => String(s).toLowerCase());
      const hasMatch = nodeCandidates.some((c) => candidateKeys.has(c));
      if (hasMatch) {
        for (const c of nodeCandidates) {
          candidateKeys.add(c);
        }
      }
    }
  }

  const linkCandidates = new Set(candidateKeys);
  for (const [providerId, alias] of Object.entries(PROVIDER_ID_TO_ALIAS)) {
    if (candidateKeys.has(providerId.toLowerCase())) linkCandidates.add(alias.toLowerCase());
    if (candidateKeys.has(alias.toLowerCase())) linkCandidates.add(providerId.toLowerCase());
  }
  const matchingEntries = Object.entries(map)
    .filter(([key, entry]) => entry && typeof entry === "object" && candidateKeys.has(key.toLowerCase()))
    .sort(([a], [b]) => {
      const rank = (key) => {
        const lower = key.toLowerCase();
        if (connectionId && lower === String(connectionId).toLowerCase()) return 3;
        if (provider && lower === String(provider).toLowerCase()) return 2;
        return 1;
      };
      return rank(a) - rank(b);
    });
  for (const [, entry] of matchingEntries) {
    if (entry.headers && typeof entry.headers === "object") {
      applyCaseInsensitiveHeaders(result, sanitizeHeaderMap(entry.headers));
    }
  }

  // 2) Linked enabled preset headers win on conflict with provider overrides.
  // Provider headers not managed by the preset are kept.
  if (presetLinks && typeof presetLinks === "object") {
    const linkedIds = new Set();
    for (const [linkKey, presetId] of Object.entries(presetLinks)) {
      if (presetId && linkCandidates.has(String(linkKey).toLowerCase())) linkedIds.add(presetId);
    }
  const applyPresetHeaders = (preset) => {
    if (!preset || preset.enabled === false || !linkedIds.has(preset.id)) return;
    const rows = Array.isArray(preset.headers) ? preset.headers : [];
    for (const row of rows) {
      const key = typeof row?.key === "string" ? row.key.trim() : "";
      const value = row?.value == null ? "" : String(row.value);
      if (!key || !HEADER_NAME_RE.test(key) || BLOCKED_HEADERS.has(key.toLowerCase()) || /[\r\n]/.test(value)) continue;
      applyCaseInsensitiveHeaders(result, { [key]: value });
    }
  };
  for (const preset of resolvedPresets) applyPresetHeaders(preset);
  }

  return result;
}
