import { resolveProviderAlias } from "../../../open-sse/services/model.js";
import { applyCaseInsensitiveHeaders } from "../../../open-sse/providers/compatibleHeaders.js";

export { applyCaseInsensitiveHeaders };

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
 * @returns {object} Merged custom headers (preset headers first, provider override headers win)
 */
export function lookupCustomHeaders(overridesMap, { provider, model, connectionId, providerNodes = [], presets = [], presetLinks = {} } = {}) {
  const map = overridesMap && typeof overridesMap === "object" ? overridesMap : {};
  const result = {};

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

  // 1) Provider custom override headers
  for (const [key, entry] of Object.entries(map)) {
    if (!entry || typeof entry !== "object") continue;
    const lowerKey = key.toLowerCase();
    if (candidateKeys.has(lowerKey)) {
      if (entry.headers && typeof entry.headers === "object") {
        applyCaseInsensitiveHeaders(result, entry.headers);
      }
    }
  }

  // 2) Linked enabled preset headers win on conflict with provider overrides.
  // Provider headers not managed by the preset are kept.
  if (Array.isArray(presets) && presets.length > 0 && presetLinks && typeof presetLinks === "object") {
    const linkedIds = new Set();
    for (const [linkKey, presetId] of Object.entries(presetLinks)) {
      if (presetId && candidateKeys.has(String(linkKey).toLowerCase())) linkedIds.add(presetId);
    }
    for (const preset of presets) {
      if (!preset || preset.enabled === false || !linkedIds.has(preset.id)) continue;
      const rows = Array.isArray(preset.headers) ? preset.headers : [];
      for (const row of rows) {
        if (!row || !row.key) continue;
        applyCaseInsensitiveHeaders(result, { [String(row.key).trim()]: row.value == null ? "" : String(row.value) });
      }
    }
  }

  return result;
}
