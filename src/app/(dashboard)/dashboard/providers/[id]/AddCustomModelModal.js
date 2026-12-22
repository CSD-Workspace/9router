"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Button, Modal, Select, Toggle } from "@/shared/components";
import { CAPACITY_META, STT_TRANSPORT_META, STT_TRANSPORTS } from "@/shared/constants/models";

const defaultCaps = () => Object.fromEntries(Object.keys(CAPACITY_META).map((key) => [key, false]));

function AddCustomModelForm({
  providerAlias,
  providerDisplayAlias,
  initialModel,
  hideTypeSelect,
  onSave,
  onClose,
}) {
  const isEditing = !!initialModel?.id;
  const [modelId, setModelId] = useState(() => initialModel?.id || "");
  const [caps, setCaps] = useState(() => (
    initialModel?.id ? { ...defaultCaps(), ...(initialModel.caps || {}) } : defaultCaps()
  ));
  const [modelType, setModelType] = useState(() => (
    initialModel?.id && !hideTypeSelect ? (initialModel.type || "llm") : "llm"
  ));
  const [testStatus, setTestStatus] = useState(null); // null | "testing" | "ok" | "error"
  const [testError, setTestError] = useState("");
  const [saving, setSaving] = useState(false);
  // Realtime dispatch marker for the transport select; "" = provider default REST.
  const [transport, setTransport] = useState(() => initialModel?.transport || "");

  // Strip provider's own alias or custom display prefix (e.g. "cc/model" or "my-prefix/model" -> "model")
  const stripAlias = (id) => {
    const aliasPrefix = `${providerAlias}/`;
    if (id.startsWith(aliasPrefix)) return id.slice(aliasPrefix.length);
    if (providerDisplayAlias && providerDisplayAlias !== providerAlias) {
      const displayPrefix = `${providerDisplayAlias}/`;
      if (id.startsWith(displayPrefix)) return id.slice(displayPrefix.length);
    }
    return id;
  };

  const handleTest = async () => {
    const cleanId = stripAlias(modelId.trim());
    if (!cleanId) return;
    setTestStatus("testing");
    setTestError("");
    try {
      const res = await fetch("/api/models/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${providerAlias}/${cleanId}`, kind: modelType }),
      });
      const data = await res.json();
      setTestStatus(data.ok ? "ok" : "error");
      setTestError(data.error || "");
    } catch (err) {
      setTestStatus("error");
      setTestError(err.message);
    }
  };

  const handleSave = async () => {
    const cleanId = stripAlias(modelId.trim());
    if (!cleanId || saving) return;
    setSaving(true);
    try {
      await onSave(cleanId, modelType, modelType === "llm" ? caps : undefined, modelType === "stt" ? transport : null);
    } finally {
      setSaving(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter") handleTest();
  };

  return (
    <div className="flex flex-col gap-4">
      {!hideTypeSelect && (
        <Select
          label="Model type"
          value={modelType}
          options={[
            { value: "llm", label: "Chat / LLM" },
            { value: "stt", label: "Speech to text (STT)" },
          ]}
          onChange={(e) => {
            setModelType(e.target.value);
            setCaps(defaultCaps());
            setTransport("");
            setTestStatus(null);
            setTestError("");
          }}
          disabled={saving || testStatus === "testing" || isEditing}
          hint={modelType === "llm"
            ? "Chat models appear in this provider's Available Models."
            : "Audio transcription models use /v1/audio/transcriptions."}
        />
      )}
      <div>
        <label className="text-sm font-medium mb-1.5 block">Model ID</label>
        <div className="flex gap-2">
          <input
            type="text"
            value={modelId}
            onChange={(e) => { setModelId(e.target.value); setTestStatus(null); setTestError(""); }}
            onKeyDown={handleKeyDown}
            placeholder="e.g. claude-opus-4-5"
            disabled={isEditing}
            className="flex-1 px-3 py-2 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-primary disabled:opacity-60"
            autoFocus={!isEditing}
          />
          <Button
            variant="secondary"
            icon="science"
            loading={testStatus === "testing"}
            onClick={handleTest}
            disabled={!modelId.trim() || testStatus === "testing"}
          >
            {testStatus === "testing" ? "Testing..." : "Test"}
          </Button>
        </div>
        <p className="text-xs text-text-muted mt-1">
          Sent to provider as: <code className="font-mono bg-sidebar px-1 rounded">{stripAlias(modelId.trim()) || "model-id"}</code>
        </p>
      </div>

      {modelType === "llm" && (
        <div>
          <label className="text-sm font-medium mb-1.5 block">Capabilities</label>
          <div className="flex flex-wrap gap-4">
            {Object.entries(CAPACITY_META).map(([key, meta]) => (
              <Toggle
                key={key}
                checked={!!caps[key]}
                onChange={(v) => setCaps((prev) => ({ ...prev, [key]: v }))}
                label={meta.label}
                description={meta.desc}
                size="sm"
              />
            ))}
          </div>
        </div>
      )}

      {modelType === "stt" && (
        <Select
          label="Transport"
          value={transport}
          onChange={(e) => setTransport(e.target.value)}
          placeholder="Provider default (REST)"
          options={STT_TRANSPORTS.map((t) => ({ value: t, label: STT_TRANSPORT_META[t].label }))}
          hint="Realtime transport marker for the STT dispatcher. Empty keeps the provider's REST format."
        />
      )}

      {/* Test result */}
      {testStatus === "ok" && (
        <div className="flex items-center gap-2 text-sm text-green-600">
          <span className="material-symbols-outlined text-base">check_circle</span>
          Model is reachable
        </div>
      )}
      {testStatus === "error" && (
        <div className="flex items-start gap-2 text-sm text-red-500">
          <span className="material-symbols-outlined text-base shrink-0">cancel</span>
          <span>{testError || "Model not reachable"}</span>
        </div>
      )}

      <div className="flex gap-2 pt-1">
        <Button onClick={onClose} variant="ghost" fullWidth size="sm">Cancel</Button>
        <Button
          onClick={handleSave}
          fullWidth
          size="sm"
          disabled={!modelId.trim() || saving}
        >
          {saving ? (isEditing ? "Saving..." : "Adding...") : (isEditing ? "Save Changes" : "Add Model")}
        </Button>
      </div>
    </div>
  );
}

AddCustomModelForm.propTypes = {
  providerAlias: PropTypes.string.isRequired,
  providerDisplayAlias: PropTypes.string.isRequired,
  initialModel: PropTypes.shape({
    id: PropTypes.string,
    type: PropTypes.string,
    caps: PropTypes.object,
    transport: PropTypes.string,
  }),
  hideTypeSelect: PropTypes.bool,
  onSave: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};

export default function AddCustomModelModal({
  isOpen,
  providerAlias,
  providerDisplayAlias,
  initialModel = null,
  hideTypeSelect = false,
  onSave,
  onClose,
}) {
  const isEditing = !!initialModel?.id;
  const formKey = `${isOpen ? "open" : "closed"}-${initialModel?.id || "new"}-${hideTypeSelect ? "llm" : "all"}`;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={isEditing ? "Edit Model Capabilities" : "Add Custom Model"}>
      {isOpen && (
        <AddCustomModelForm
          key={formKey}
          providerAlias={providerAlias}
          providerDisplayAlias={providerDisplayAlias}
          initialModel={initialModel}
          hideTypeSelect={hideTypeSelect}
          onSave={onSave}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

AddCustomModelModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  providerAlias: PropTypes.string.isRequired,
  providerDisplayAlias: PropTypes.string.isRequired,
  initialModel: PropTypes.shape({
    id: PropTypes.string,
    type: PropTypes.string,
    caps: PropTypes.object,
    transport: PropTypes.string,
  }),
  hideTypeSelect: PropTypes.bool,
  onSave: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};
