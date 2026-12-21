import type { Binding, Catalog, Crop } from "../../runtime/imageClient";

export const roles: Record<string, string> = {
  Character:"portrait", Item:"icon", Faction:"emblem", Lore:"illustration",
  Event:"illustration", Scene:"cover", Location:"cover", Quest:"cover"
};
export const fullCrop: Crop = {left:0, top:0, right:1, bottom:1};

/** Changing order does not change primary. Unlinking the primary promotes the first. */
export function ordered(items: Binding[], primary = items.find(item => item.primary)?.asset_id ?? items[0]?.asset_id) {
  return items.map((item, order) => ({...item, order, primary:item.asset_id === primary}));
}

export function gallery(catalog: Catalog, node: string, stage: string | null) {
  return catalog.library.bindings.filter(item => item.node_id === node && item.stage_id === stage)
    .sort((a,b) => a.order - b.order);
}

/** Match a repeated upload to the runtime's existing project-local original. */
export async function fileDigest(file: File) {
  if (file.size < 1 || file.size > 20 * 1024 * 1024) throw new Error("image_length");
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
}
