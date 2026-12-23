import { NextResponse } from "next/server";
import { getSettings, updateSettings } from "@/lib/localDb";
import { getPresets, isBuiltinPreset, savePresets, syncHeadersWithVersion, validatePresetInput } from "@/lib/providers/headerPresets";

export const dynamic = "force-dynamic";

// GET /api/header-presets/[id]
export async function GET(request, { params }) {
  const { id } = await params;
  const presets = await getPresets();
  const preset = presets.find((p) => p.id === id);
  if (!preset) return NextResponse.json({ error: "Preset not found" }, { status: 404 });
  return NextResponse.json({ preset });
}

// PUT /api/header-presets/[id] — update preset (also bumps version and syncs headers)
export async function PUT(request, { params }) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const presets = await getPresets();
    const index = presets.findIndex((p) => p.id === id);
    if (index === -1) return NextResponse.json({ error: "Preset not found" }, { status: 404 });

    const { preset: patch, error } = validatePresetInput(body, { partial: true });
    if (error) return NextResponse.json({ error }, { status: 400 });

    const current = presets[index];
    if (current.builtin) delete patch.tool;
    const updated = { ...current, ...patch };

    // Version changes sync only the tool-owned headers; custom headers stay as-is
    if (patch.upstreamVersion !== undefined && patch.upstreamVersion !== current.upstreamVersion && patch.headers === undefined) {
      updated.headers = syncHeadersWithVersion(updated, updated.upstreamVersion).rows;
    }
    if (patch.headers !== undefined && patch.upstreamVersion === undefined) {
      // Explicit header edit — keep user rows verbatim
      updated.headers = patch.headers;
    }

    const next = presets.map((p, i) => (i === index ? updated : p));
    await savePresets(next);
    return NextResponse.json({ preset: updated, presets: next });
  } catch (error) {
    console.log("Error updating header preset:", error);
    return NextResponse.json({ error: "Failed to update header preset" }, { status: 500 });
  }
}

// DELETE /api/header-presets/[id] — remove preset and unlink providers
export async function DELETE(request, { params }) {
  try {
    const { id } = await params;
    if (isBuiltinPreset(id)) {
      return NextResponse.json({ error: "Built-in presets cannot be deleted" }, { status: 400 });
    }
    const presets = await getPresets();
    if (!presets.some((p) => p.id === id)) {
      return NextResponse.json({ error: "Preset not found" }, { status: 404 });
    }
    const next = presets.filter((p) => p.id !== id);
    await savePresets(next);

    const settings = await getSettings();
    const links = { ...(settings.providerPresetLinks || {}) };
    let changed = false;
    for (const [key, presetId] of Object.entries(links)) {
      if (presetId === id) { delete links[key]; changed = true; }
    }
    if (changed) await updateSettings({ providerPresetLinks: links });

    return NextResponse.json({ presets: next, links });
  } catch (error) {
    console.log("Error deleting header preset:", error);
    return NextResponse.json({ error: "Failed to delete header preset" }, { status: 500 });
  }
}
