import type { RuntimeTransport } from "./transport";

export type Credits = { name: string; description: string; creator: string; source: string; license: string };
export type Asset = Credits & { id: string; content: {
  sha256: string; width: number; height: number; mime: string; byte_length: number;
} };
export type Crop = { left: number; top: number; right: number; bottom: number };
export type Binding = {
  node_id: string; stage_id: string | null; asset_id: string; order: number;
  role: string; primary: boolean; crop: Crop;
};
export type Catalog = { revision: number; library: {
  project_id: string; assets: Asset[]; bindings: Binding[];
} };
export type ImageEdit =
  | { action: "import"; credits: Pick<Credits, "name"> }
  | { action: "credits"; asset_id: string; credits: Credits }
  | { action: "replace" | "delete"; asset_id: string; previous_digest: string; reviewed: Binding[] }
  | { action: "gallery"; node_id: string; stage_id: string | null; bindings: Binding[] };

export const imageTypes = "image/png,image/jpeg,image/webp";

// File names supply editable titles only. The runtime validates actual bytes.
async function encoded(file: File): Promise<string> {
  if (!file.size || file.size > 20 * 1024 * 1024) throw new Error("image_length");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const payload = String(reader.result).split(",")[1];
      if (payload) resolve(payload);
      else reject(new Error("image_invalid"));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function createImageClient(transport: RuntimeTransport) {
  return {
    // A preview is not an asset until the author accepts the ordinary import.
    async generateImage(prompt: string, previous: File | undefined, signal: AbortSignal) {
      const blob = await transport.requestJson<Blob>("/images/generate", {
        method: "POST", signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, previous: previous ? await encoded(previous) : undefined })
      });
      return new File([blob], "Generated-" + Date.now() + ".png", { type: "image/png" });
    },
    loadImages: () => transport.getJson<Catalog>("/images"),
    async editImages(revision: number, edit: ImageEdit, file?: File) {
      return transport.sendJson<Catalog>("POST", "/images/commands", {
        command: { ...edit, revision }, data: file ? await encoded(file) : undefined
      });
    },
    readImage(id: string, original: boolean, signal: AbortSignal, binding?: Binding) {
      const query = new URLSearchParams({ original: String(original) });
      if (binding) query.set("node_id", binding.node_id);
      if (binding?.stage_id) query.set("stage_id", binding.stage_id);
      return transport.requestJson<Blob>(`/images/${encodeURIComponent(id)}?${query}`, { signal });
    }
  };
}
export type ImageClient = ReturnType<typeof createImageClient>;
