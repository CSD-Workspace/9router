import { NextResponse } from "next/server";
import { checkPresetUpdates, getPresets, isBuiltinPreset, savePresets } from "@/lib/providers/headerPresets";

export const dynamic = "force-dynamic";

// POST /api/header-presets/[id]/check-updates — built-in presets only
export async function POST(request, { params }) {
  try {
    const { id } = await params;
    if (!isBuiltinPreset(id)) {
      return NextResponse.json({ error: "Update check is only available for built-in presets" }, { status: 400 });
    }
    const presets = await getPresets();
    const index = presets.findIndex((p) => p.id === id);
    if (index === -1) return NextResponse.json({ error: "Preset not found" }, { status: 404 });

    const preset = presets[index];
    const result = await checkPresetUpdates(preset);

    const updated = {
      ...preset,
      latestVersion: result.latest || preset.latestVersion || null,
      lastCheckedAt: result.checkedAt,
      availableVersions: result.versions || [],
    };
    const next = presets.map((p, i) => (i === index ? updated : p));
    await savePresets(next);

    return NextResponse.json({
      preset: updated,
      latestVersion: result.latest,
      availableVersions: result.versions || [],
      checkedAt: result.checkedAt,
      error: result.error,
    });
  } catch (error) {
    console.log("Error checking header preset updates:", error);
    return NextResponse.json({ error: "Failed to check for updates" }, { status: 500 });
  }
}
