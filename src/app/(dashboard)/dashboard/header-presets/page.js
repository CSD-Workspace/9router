"use client";

import { useEffect, useState } from "react";
import { Badge, Button, Card, CardSkeleton, ConfirmModal, Input, Modal, Select, Toggle } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";
import { CLIENT_TOOLS, getTool, headersToRows } from "@/shared/constants/headerPresetTools";

const BLOCKED_HEADERS = ["host", "content-length", "content-type", "connection", "transfer-encoding", "authorization", "cookie"];
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;

function formatTime(value) {
  if (!value) return "Never";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "Never" : d.toLocaleString();
}

const emptyForm = () => {
  const toolId = Object.keys(CLIENT_TOOLS)[0];
  const tool = getTool(toolId);
  return {
    name: "",
    description: "",
    tool: toolId,
    enabled: true,
    upstreamVersion: tool.defaultVersion,
    headers: [{ key: "", value: "" }],
  };
};

export default function HeaderPresetsPage() {
  const notify = useNotificationStore();
  const [presets, setPresets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingBuiltin, setEditingBuiltin] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [versionInput, setVersionInput] = useState({});
  const [applyingId, setApplyingId] = useState(null);
  const [checkingId, setCheckingId] = useState(null);
  const [checkResult, setCheckResult] = useState({});
  const [versionChoice, setVersionChoice] = useState({});

  useEffect(() => {
    let cancelled = false;
    async function fetchPresets() {
      try {
        const res = await fetch("/api/header-presets", { cache: "no-store" });
        const data = await res.json();
        if (cancelled) return;
        if (res.ok) setPresets(data.presets || []);
        setLoading(false);
      } catch {
        if (!cancelled) setLoading(false);
      }
    }
    fetchPresets();
    return () => { cancelled = true; };
  }, []);

  const openCreate = () => {
    setEditingId(null);
    setEditingBuiltin(false);
    setForm(emptyForm());
    setModalOpen(true);
  };

  const openEdit = (preset) => {
    setEditingId(preset.id);
    setEditingBuiltin(!!preset.builtin);
    setForm({
      name: preset.name,
      description: preset.description || "",
      tool: preset.tool || Object.keys(CLIENT_TOOLS)[0],
      enabled: preset.enabled !== false,
      upstreamVersion: preset.upstreamVersion || "",
      headers: (preset.headers || []).map((r) => ({ key: r.key, value: r.value })),
    });
    setModalOpen(true);
  };

  const setHeaderRow = (i, field, value) => {
    setForm((f) => ({ ...f, headers: f.headers.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)) }));
  };

  const onToolChange = (toolId) => {
    const tool = getTool(toolId);
    setForm((f) => ({
      ...f,
      tool: toolId,
      upstreamVersion: tool.defaultVersion,
      headers: headersToRows(tool.defaultHeaders(tool.defaultVersion)),
    }));
  };

  const save = async () => {
    const name = form.name.trim();
    if (!name) return notify.error("Preset name is required");
    const version = form.upstreamVersion.trim();
    if (!version) return notify.error("Upstream version is required");

    const rows = form.headers.filter((r) => r.key.trim());
    const seen = new Set();
    for (const r of rows) {
      const key = r.key.trim();
      if (!HEADER_NAME_RE.test(key)) return notify.error(`Invalid header name: ${key}`);
      if (BLOCKED_HEADERS.includes(key.toLowerCase())) return notify.error(`Header ${key} cannot be overridden`);
      if (/[\r\n]/.test(r.value)) return notify.error(`Invalid value for header ${key}`);
      if (seen.has(key.toLowerCase())) return notify.error(`Duplicate header name: ${key}`);
      seen.add(key.toLowerCase());
    }

    const payload = {
      name,
      description: form.description.trim(),
      ...(editingBuiltin ? {} : { tool: form.tool }),
      enabled: form.enabled,
      upstreamVersion: version,
      headers: rows.map((r) => ({ key: r.key.trim(), value: r.value })),
    };

    setSaving(true);
    try {
      const url = editingId ? `/api/header-presets/${editingId}` : "/api/header-presets";
      const res = await fetch(url, {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return notify.error(data.error || "Failed to save preset");
      setPresets(data.presets || []);
      setModalOpen(false);
      notify.success(editingId ? "Preset updated" : "Preset created");
    } catch {
      notify.error("Failed to save preset");
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (preset, enabled) => {
    const res = await fetch(`/api/header-presets/${preset.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return notify.error(data.error || "Failed to update preset");
    setPresets(data.presets || []);
  };

  const duplicate = async (preset) => {
    const res = await fetch(`/api/header-presets/${preset.id}/duplicate`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return notify.error(data.error || "Failed to duplicate preset");
    setPresets(data.presets || []);
    notify.success(`Duplicated: ${data.preset?.name}`);
  };

  const remove = async () => {
    const preset = confirmDelete;
    if (!preset) return;
    const res = await fetch(`/api/header-presets/${preset.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return notify.error(data.error || "Failed to delete preset");
    setPresets(data.presets || []);
    setConfirmDelete(null);
    notify.success("Preset deleted");
  };

  const checkUpdates = async (preset) => {
    setCheckingId(preset.id);
    try {
      const res = await fetch(`/api/header-presets/${preset.id}/check-updates`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return notify.error(data.error || "Failed to check for updates");
      if (data.error) notify.error(data.error);
      else notify.success(data.latestVersion ? `Latest: v${data.latestVersion}` : "No versions found");
      setPresets((prev) => prev.map((p) => (p.id === preset.id ? { ...p, ...(data.preset || {}) } : p)));
      setCheckResult((prev) => ({ ...prev, [preset.id]: data }));
      if (data.latestVersion) setVersionChoice((prev) => ({ ...prev, [preset.id]: prev[preset.id] || data.latestVersion }));
    } catch {
      notify.error("Failed to check for updates");
    } finally {
      setCheckingId(null);
    }
  };

  const applyVersion = async (preset, explicit) => {
    const version = String(explicit ?? versionInput[preset.id] ?? "").trim();
    if (!version) return notify.error("Enter a version first");
    setApplyingId(preset.id);
    try {
      const res = await fetch(`/api/header-presets/${preset.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upstreamVersion: version }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return notify.error(data.error || "Failed to update version");
      setPresets(data.presets || []);
      setVersionInput((prev) => ({ ...prev, [preset.id]: "" }));
      setVersionChoice((prev) => ({ ...prev, [preset.id]: "" }));
      notify.success(`Upstream version set to ${version}`);
    } catch {
      notify.error("Failed to update version");
    } finally {
      setApplyingId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-text-muted">
          Reusable upstream header sets with manually simulated CLI/Extension versions. Link a preset to a provider in its Custom Headers card.
        </p>
        <Button icon="add" onClick={openCreate}>New Preset</Button>
      </div>

      {presets.map((preset) => {
        const tool = getTool(preset.tool);
        const draft = versionInput[preset.id] ?? "";
        const result = checkResult[preset.id] || {};
        const available = result.availableVersions || preset.availableVersions || [];
        const latest = result.latestVersion || preset.latestVersion;
        const chosen = versionChoice[preset.id] || "";
        return (
          <Card key={preset.id} padding="sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-text-main">{preset.name}</h3>
                  <Badge size="sm" variant="info">{tool.label}</Badge>
                  {preset.builtin && <Badge size="sm" variant="warning">Built-in</Badge>}
                  <Badge size="sm" variant={preset.enabled !== false ? "success" : "default"}>
                    {preset.enabled !== false ? "Enabled" : "Disabled"}
                  </Badge>
                  <code className="text-[11px] text-text-muted">{preset.id}</code>
                </div>
                {preset.description && <p className="mt-1 text-xs text-text-muted">{preset.description}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
                  <span>Upstream: <strong className="text-text-main">v{preset.upstreamVersion}</strong></span>
                  <span>Headers: {(preset.headers || []).length}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Toggle size="sm" checked={preset.enabled !== false} onChange={(v) => toggleEnabled(preset, v)} label={`Toggle ${preset.name}`} />
                <Button size="sm" variant="ghost" icon="edit" onClick={() => openEdit(preset)}>Edit</Button>
                {!preset.builtin && (
                  <>
                    <Button size="sm" variant="ghost" icon="content_copy" onClick={() => duplicate(preset)}>Duplicate</Button>
                    <Button size="sm" variant="ghost" icon="delete" onClick={() => setConfirmDelete(preset)}>
                      <span className="sr-only">Delete</span>
                    </Button>
                  </>
                )}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <span className="text-xs text-text-muted">Upstream version:</span>
              {preset.builtin ? (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="refresh"
                    loading={checkingId === preset.id}
                    onClick={() => checkUpdates(preset)}
                  >
                    Check for Updates
                  </Button>
                  {latest && (
                    <span className="text-xs text-text-muted">
                      Latest: <strong className="text-text-main">v{latest}</strong>
                    </span>
                  )}
                  {preset.lastCheckedAt && (
                    <span className="text-[11px] text-text-muted">Checked: {formatTime(preset.lastCheckedAt)}</span>
                  )}
                  {available.length > 0 ? (
                    <select
                      value={chosen || preset.upstreamVersion}
                      onChange={(e) => setVersionChoice((prev) => ({ ...prev, [preset.id]: e.target.value }))}
                      className="rounded-md border border-border bg-background px-2 py-1.5 text-xs text-text-main focus:border-primary focus:outline-none"
                    >
                      {!available.includes(preset.upstreamVersion) && (
                        <option value={preset.upstreamVersion}>{preset.upstreamVersion} (current)</option>
                      )}
                      {available.map((v) => (
                        <option key={v} value={v}>{v}{v === latest ? " (latest)" : ""}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={draft}
                      onChange={(e) => setVersionInput((prev) => ({ ...prev, [preset.id]: e.target.value }))}
                      placeholder={preset.upstreamVersion}
                      spellCheck={false}
                      className="w-32 rounded-md border border-border bg-background px-2 py-1.5 text-xs text-text-main focus:border-primary focus:outline-none"
                    />
                  )}
                  <Button
                    size="sm"
                    variant="primary"
                    loading={applyingId === preset.id}
                    disabled={available.length > 0 ? (!chosen || chosen === preset.upstreamVersion) : (!draft || draft === preset.upstreamVersion)}
                    onClick={() => applyVersion(preset, available.length > 0 ? chosen : draft)}
                  >
                    Update
                  </Button>
                  {result.error && <span className="text-xs text-red-500">{result.error}</span>}
                </>
              ) : (
                <>
                  <input
                    value={draft}
                    onChange={(e) => setVersionInput((prev) => ({ ...prev, [preset.id]: e.target.value }))}
                    placeholder={preset.upstreamVersion}
                    spellCheck={false}
                    className="w-32 rounded-md border border-border bg-background px-2 py-1.5 text-xs text-text-main focus:border-primary focus:outline-none"
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    loading={applyingId === preset.id}
                    disabled={!draft || draft === preset.upstreamVersion}
                    onClick={() => applyVersion(preset)}
                  >
                    Update
                  </Button>
                  <span className="text-[11px] text-text-muted">Custom preset — edit version manually.</span>
                </>
              )}
            </div>
          </Card>
        );
      })}

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? "Edit Header Preset" : "New Header Preset"}
        size="xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)} disabled={saving}>Cancel</Button>
            <Button variant="primary" onClick={save} loading={saving}>{editingId ? "Save Changes" : "Create Preset"}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Input label="Name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Claude Code - Desktop" required />
          <Input label="Description" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="Optional description" />
          {editingId && !editingBuiltin && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select
                label="Client / CLI / Extension"
                value={form.tool}
                onChange={(e) => onToolChange(e.target.value)}
                options={Object.entries(CLIENT_TOOLS).map(([id, t]) => ({ value: id, label: t.label }))}
              />
              <Input
                label="Upstream Version"
                value={form.upstreamVersion}
                onChange={(e) => setForm((f) => ({ ...f, upstreamVersion: e.target.value }))}
                placeholder="1.2.3"
                hint="Simulated client version — updates the matching User-Agent header."
              />
            </div>
          )}
          <Toggle
            label="Enabled"
            description="Disabled presets are not applied to linked providers."
            checked={form.enabled}
            onChange={(v) => setForm((f) => ({ ...f, enabled: v }))}
          />

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-text-main">Headers</span>
              <Button size="sm" variant="ghost" icon="add" onClick={() => setForm((f) => ({ ...f, headers: [...f.headers, { key: "", value: "" }] }))}>
                Add header
              </Button>
            </div>
            <div className="flex flex-col gap-2">
              {form.headers.map((row, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={row.key}
                    onChange={(e) => setHeaderRow(i, "key", e.target.value)}
                    placeholder="Header-Name"
                    spellCheck={false}
                    className="w-48 rounded-md border border-border bg-background px-2 py-1.5 text-sm text-text-main focus:border-primary focus:outline-none"
                  />
                  <input
                    value={row.value}
                    onChange={(e) => setHeaderRow(i, "value", e.target.value)}
                    placeholder="Value"
                    spellCheck={false}
                    className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm text-text-main focus:border-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    title="Remove header"
                    onClick={() => setForm((f) => ({ ...f, headers: f.headers.filter((_, idx) => idx !== i) }))}
                    className="shrink-0 text-text-muted hover:text-red-500"
                  >
                    <span className="material-symbols-outlined text-[18px]">delete</span>
                  </button>
                </div>
              ))}
              {form.headers.length === 0 && <p className="text-xs text-text-muted">No headers yet. Add one above.</p>}
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={remove}
        title="Delete Preset"
        message={`Delete "${confirmDelete?.name}"? Providers linked to it will be unlinked. Provider custom headers are not affected.`}
        confirmText="Delete"
      />
    </div>
  );
}
