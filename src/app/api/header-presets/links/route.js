import { NextResponse } from "next/server";
import { getSettings, updateSettings } from "@/lib/localDb";
import { getPresets } from "@/lib/providers/headerPresets";
import { resolveProviderAlias } from "open-sse/services/model.js";

export const dynamic = "force-dynamic";

async function readLinks() {
  const settings = await getSettings();
  return settings.providerPresetLinks || {};
}

// GET /api/header-presets/links?provider=<id> — link for a provider (or all links)
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const provider = searchParams.get("provider");
  const links = await readLinks();
  if (!provider) return NextResponse.json({ links });
  const canonical = resolveProviderAlias(provider) || provider;
  return NextResponse.json({ presetId: links[canonical] || links[provider] || null });
}

// PUT /api/header-presets/links — body: { provider, presetId } (null removes)
export async function PUT(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const provider = typeof body.provider === "string" ? body.provider.trim() : "";
    if (!provider) return NextResponse.json({ error: "provider is required" }, { status: 400 });

    const canonical = resolveProviderAlias(provider) || provider;
    const presetId = body.presetId ? String(body.presetId) : null;

    if (presetId) {
      const presets = await getPresets();
      if (!presets.some((p) => p.id === presetId)) {
        return NextResponse.json({ error: "Preset not found" }, { status: 400 });
      }
    }

    const links = { ...(await readLinks()) };
    if (presetId) links[canonical] = presetId;
    else delete links[canonical];

    await updateSettings({ providerPresetLinks: links });
    return NextResponse.json({ links, presetId });
  } catch (error) {
    console.log("Error saving preset link:", error);
    return NextResponse.json({ error: "Failed to save preset link" }, { status: 500 });
  }
}
