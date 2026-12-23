"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Card, Badge } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";

// Mirrors the server-side gate in /api/providers/[id]/overrides — client check is UX only
const BLOCKED_HEADERS = ["host", "content-length", "content-type", "connection", "transfer-encoding", "authorization", "cookie"];
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;

export default function CustomConfigCard({ providerId }) {
  const notify = useNotificationStore();
  const [expanded, setExpanded] = useState(false);
  const [rows, setRows] = useState([{ name: "", value: "" }]);
  const [builtin, setBuiltin] = useState({});
  const [hasOverride, setHasOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [presets, setPresets] = useState([]);
  const [presetId, setPresetId] = useState("");
  const [savingLink, setSavingLink] = useState(false);
  const ovHeadersRef = useRef({});

  const applyRows = useCallback((preset, overrideHeaders, builtinHeaders) => {
    const presetRows = preset && preset.enabled !== false
      ? (preset.headers || []).map((r) => ({ name: r.key, value: r.value }))
      : [];
    const overrideRows = Object.entries(overrideHeaders || {}).map(([name, value]) => ({ name, value }));
    const presetKeys = new Set(presetRows.map((r) => String(r.name).toLowerCase()));
    const merged = [
      ...overrideRows.filter((r) => !presetKeys.has(String(r.name).toLowerCase())),
      ...presetRows,
    ];
    if (merged.length) {
      setRows(merged);
      return;
    }
    const builtinRows = Object.entries(builtinHeaders || {}).map(([name, value]) => ({ name, value }));
    setRows(builtinRows.length ? builtinRows : [{ name: "", value: "" }]);
  }, []);

  // Load overrides + presets + link together so the editor shows what will actually be sent.
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch(`/api/providers/${providerId}/overrides`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/header-presets", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/header-presets/links?provider=${encodeURIComponent(providerId)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ]).then(([ov, list, link]) => {
      if (cancelled) return;
      const builtinHeaders = ov?.builtinHeaders || {};
      const savedHeaders = ov?.headers || {};
      const listPresets = list?.presets || [];
      const linkedId = link?.presetId || "";
      setBuiltin(builtinHeaders);
      setPresets(listPresets);
      setPresetId(linkedId);
      setHasOverride(Object.keys(savedHeaders).length > 0);
      ovHeadersRef.current = savedHeaders;
      const preset = listPresets.find((p) => p.id === linkedId);
      applyRows(preset, savedHeaders, builtinHeaders);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [providerId, applyRows]);

  const savePresetLink = useCallback(async (nextId) => {
    const prev = presetId;
    setPresetId(nextId);
    setSavingLink(true);
    try {
      const res = await fetch("/api/header-presets/links", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerId, presetId: nextId || null }),
      });
      if (!res.ok) {
        setPresetId(prev);
        notify.error("Failed to update linked preset");
        return;
      }
      const listRes = await fetch("/api/header-presets", { cache: "no-store" });
      const list = listRes.ok ? await listRes.json() : { presets };
      const nextPresets = list.presets || presets;
      setPresets(nextPresets);
      applyRows(nextPresets.find((p) => p.id === (nextId || "")), ovHeadersRef.current, builtin);
      notify.success(nextId ? "Preset linked" : "Preset unlinked");
    } catch {
      setPresetId(prev);
      notify.error("Failed to update linked preset");
    } finally {
      setSavingLink(false);
    }
  }, [presetId, providerId, notify, presets, builtin, applyRows]);

  const setRow = (i, field, value) => {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)));
  };

  const save = useCallback(async () => {
    const preset = presets.find((p) => p.id === presetId);
    const presetKeys = new Set(
      (preset && preset.enabled !== false ? preset.headers || [] : []).map((r) => String(r.key).toLowerCase())
    );
    const collected = {};
    const seenLower = new Set();
    for (const r of rows.filter((r) => r.name.trim())) {
      if (presetKeys.has(r.name.trim().toLowerCase())) continue;
      const name = r.name.trim();
      if (!HEADER_NAME_RE.test(name)) {
        notify.error(`Invalid header name: ${name}`);
        return;
      }
      if (BLOCKED_HEADERS.includes(name.toLowerCase())) {
        notify.error(`Header ${name} cannot be overridden`);
        return;
      }
      if (seenLower.has(name.toLowerCase())) {
        notify.error(`Duplicate header name: ${name}`);
        return;
      }
      seenLower.add(name.toLowerCase());
      collected[name] = r.value;
    }

    // If the saved set matches registry defaults exactly, clear overrides so registry bumps still apply.
    const builtinEntries = Object.entries(builtin);
    const collectedEntries = Object.entries(collected);
    const matchesBuiltin =
      collectedEntries.length === builtinEntries.length &&
      collectedEntries.every(([k, v]) => k in builtin && builtin[k] === v);
    const headers = matchesBuiltin ? {} : collected;

    setSaving(true);
    try {
      const res = await fetch(`/api/providers/${providerId}/overrides`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ headers }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notify.error(err.error || "Failed to save");
        return;
      }
      setHasOverride(Object.keys(headers).length > 0);
      notify.success("Custom headers saved");
    } finally {
      setSaving(false);
    }
  }, [rows, builtin, providerId, notify, presets, presetId]);

  const resetToBuiltin = () => {
    const preset = presets.find((p) => p.id === presetId);
    applyRows(preset, {}, builtin);
  };

  const isCompatible =
    typeof providerId === "string" &&
    (providerId.startsWith("openai-compatible-") || providerId.startsWith("anthropic-compatible-"));

  // Disabled presets are hidden; keep the currently linked one visible so it can be unlinked.
  const visiblePresets = presets.filter((p) => p.enabled !== false || p.id === presetId);

  // Only render when there is something to customize: registry headers, existing overrides, or compatible providers
  if (Object.keys(builtin).length === 0 && !hasOverride && !isCompatible && visiblePresets.length === 0) return null;

  return (
    <Card padding="xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between text-left"
      >
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-primary text-[20px]">tune</span>
          <span className="text-sm font-semibold">Custom Headers</span>
          {presetId && (
            <Badge variant="info" size="sm">Preset</Badge>
          )}
          {hasOverride && (
            <Badge variant="success" size="sm">Active</Badge>
          )}
        </div>
        <span className="material-symbols-outlined text-text-muted">
          {expanded ? "expand_less" : "expand_more"}
        </span>
      </button>

      {expanded && (
        <div className="mt-3 border-t border-border pt-3">
          <div className="mb-3 flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-text-muted">bookmark</span>
              <span className="text-xs text-text-muted">Linked preset:</span>
              <select
                value={presetId}
                disabled={savingLink || visiblePresets.length === 0}
                onChange={(e) => savePresetLink(e.target.value)}
                className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-xs text-text-main focus:border-primary focus:outline-none disabled:opacity-50"
              >
                <option value="">{visiblePresets.length === 0 ? "No presets yet" : "None"}</option>
                {visiblePresets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}{p.enabled === false ? " (disabled)" : ""} — v{p.upstreamVersion}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-[11px] text-text-muted">
              Preset headers are sent together with the provider headers below. Linked preset wins on conflict.
            </p>
          </div>

          {presetId && (
            <div className="mb-2 flex items-center gap-2 rounded-md border border-border bg-surface-2/60 px-3 py-2 text-[11px] text-text-muted">
              <span className="material-symbols-outlined text-[16px]">lock</span>
              Headers are controlled by the linked preset. Unlink it to edit provider headers manually.
            </div>
          )}

          <div className="flex flex-col gap-2">
            {rows.map((row, i) => {
              const overridden = row.name.trim() in builtin && row.value !== builtin[row.name.trim()];
              return (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={row.name}
                    readOnly={Boolean(presetId)}
                    disabled={Boolean(presetId)}
                    onChange={(e) => setRow(i, "name", e.target.value)}
                    placeholder="Header-Name"
                    spellCheck={false}
                    className="w-44 rounded-md border border-border bg-background px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <input
                    value={row.value}
                    readOnly={Boolean(presetId)}
                    disabled={Boolean(presetId)}
                    onChange={(e) => setRow(i, "value", e.target.value)}
                    placeholder="Value"
                    spellCheck={false}
                    title={overridden ? "Overridden" : row.name.trim() in builtin ? "Registry default" : ""}
                    className={`min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 ${
                      overridden ? "border-amber-400/60" : "border-border"
                    }`}
                  />
                  {!presetId && (
                    <button
                      type="button"
                      title="Remove header"
                      onClick={() => setRows((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== i) : [{ name: "", value: "" }]))}
                      className="shrink-0 text-text-muted hover:text-red-500"
                    >
                      <span className="material-symbols-outlined text-[18px]">delete</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {!presetId && (
            <div className="mt-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setRows((prev) => [...prev, { name: "", value: "" }])}
                className="flex items-center gap-1 text-xs text-primary hover:underline"
              >
                <span className="material-symbols-outlined text-[16px]">add</span>
                Add header
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={resetToBuiltin}
                  className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-black/[0.03] dark:hover:bg-white/[0.03] disabled:opacity-50"
                >
                  Reset
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={save}
                  className="rounded-full bg-[#e56a4a] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#c24a2f] disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

CustomConfigCard.propTypes = {
  providerId: PropTypes.string.isRequired,
};
