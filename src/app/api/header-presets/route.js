import { NextResponse } from "next/server";
import { getSettings } from "@/lib/localDb";
import {
  getPresets,
  makePresetId,
  savePresets,
  validatePresetInput,
} from "@/lib/providers/headerPresets";

export const dynamic = "force-dynamic";

// GET /api/header-presets — all presets + provider links
export async function GET() {
  try {
    const presets = await getPresets();
    const settings = await getSettings();
    return NextResponse.json({
      presets,
      links: settings.providerPresetLinks || {},
    });
  } catch (error) {
    console.log("Error loading header presets:", error);
    return NextResponse.json({ error: "Failed to load header presets" }, { status: 500 });
  }
}

// POST /api/header-presets — create a new preset
export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { preset, error } = validatePresetInput(body);
    if (error) return NextResponse.json({ error }, { status: 400 });

    const existing = await getPresets();
    const ids = new Set(existing.map((p) => p.id));
    const id = makePresetId(body.id || preset.name, ids);

    const headers = preset.headers || [];

    const created = {
      id,
      name: preset.name,
      description: preset.description,
      tool: preset.tool,
      enabled: preset.enabled,
      upstreamVersion: preset.upstreamVersion,
      headers,
    };
    const next = [...existing, created];
    await savePresets(next);
    return NextResponse.json({ preset: created, presets: next }, { status: 201 });
  } catch (error) {
    console.log("Error creating header preset:", error);
    return NextResponse.json({ error: "Failed to create header preset" }, { status: 500 });
  }
}
