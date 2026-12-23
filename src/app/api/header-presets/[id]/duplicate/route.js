import { NextResponse } from "next/server";
import { getPresets, isBuiltinPreset, makePresetId, savePresets } from "@/lib/providers/headerPresets";

export const dynamic = "force-dynamic";

// POST /api/header-presets/[id]/duplicate — copy a preset under a new id/name
export async function POST(request, { params }) {
  try {
    const { id } = await params;
    if (isBuiltinPreset(id)) {
      return NextResponse.json({ error: "Built-in presets cannot be duplicated" }, { status: 400 });
    }
    const presets = await getPresets();
    const source = presets.find((p) => p.id === id);
    if (!source) return NextResponse.json({ error: "Preset not found" }, { status: 404 });

    const body = await request.json().catch(() => ({}));
    const name = typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 80)
      : `${source.name} Copy`;

    const newId = makePresetId(`${source.id}-copy`, new Set(presets.map((p) => p.id)));
    const copy = {
      ...source,
      id: newId,
      name,
      enabled: false,
      headers: (source.headers || []).map((r) => ({ key: r.key, value: r.value })),
    };
    const next = [...presets, copy];
    await savePresets(next);
    return NextResponse.json({ preset: copy, presets: next }, { status: 201 });
  } catch (error) {
    console.log("Error duplicating header preset:", error);
    return NextResponse.json({ error: "Failed to duplicate header preset" }, { status: 500 });
  }
}
