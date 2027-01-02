import { LoaderCircle, WandSparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../../localization/i18n";
import type { ImageClient } from "../../runtime/imageClient";
import { RuntimeApiError } from "../../runtime/transport";

type Props = { api: Pick<ImageClient, "generateImage">; accept: (file: File) => void; button: string };

export function GenerateImage(props: Props) {
  const [open, show] = useState(false);
  return <>
    <button className={props.button} type="button" onClick={() => show(true)}>
      <WandSparkles size={16}/>{tr("images.generate")}
    </button>
    {open && createPortal(<Preview {...props} close={() => show(false)}/>, document.body)}
  </>;
}

function Preview({ api, accept, button, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [prompt, describe] = useState("");
  const [preview, setPreview] = useState<File>();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => { pending.current?.abort(); modal.close(); };
  }, []);
  useEffect(() => {
    if (!preview) return;
    const source = URL.createObjectURL(preview);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [preview]);

  async function generate() {
    if (pending.current || !prompt.trim()) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    fail("");
    try {
      // Only replace the visible draft once its correction has succeeded.
      const file = await api.generateImage(prompt.trim(), preview, controller.signal);
      if (!controller.signal.aborted) {
        setPreview(file);
        describe("");
      }
    } catch (reason) {
      if (controller.signal.aborted) return;
      const code = reason instanceof RuntimeApiError ? reason.code : "";
      fail(code === "imageSetup" || code === "imageLimit" || code === "imageAuth" || code === "imageRejected"
        ? tr(`images.${code}`) : tr("images.generationFailed"));
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-label={tr("agents.image_generator.name")}
    className="m-auto max-h-[92vh] w-[640px] max-w-[95vw] space-y-3 overflow-auto rounded-md border bg-white p-5 text-slate-900 backdrop:bg-slate-950/30"
    onKeyDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
    onPaste={event => event.stopPropagation()} onDrop={event => {event.preventDefault(); event.stopPropagation();}}
    onCancel={event => {event.preventDefault(); event.stopPropagation(); close();}}>
    <h2 className="text-lg font-semibold">{tr("agents.image_generator.name")}</h2>
    {url && <img className="mx-auto max-h-[44vh] max-w-full rounded object-contain" src={url} alt={tr("images.previewArt")}/>}
    <label className="block text-sm font-semibold">
      {tr(preview ? "images.correct" : "images.prompt")}
      <textarea className="mt-1 block w-full rounded-md border border-slate-300 p-2 font-normal"
        autoFocus rows={3} maxLength={4000} readOnly={busy} value={prompt} onChange={event => describe(event.target.value)}/>
    </label>
    <p className="text-xs text-slate-600">{tr("images.disclosure")}</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className={button} onClick={close}>{tr("common.cancel")}</button>
      <button type="button" className={button} disabled={busy || !prompt.trim()} onClick={() => void generate()}>
        {busy ? <LoaderCircle className="animate-spin" size={16}/> : <WandSparkles size={16}/>}
        {tr(busy ? "images.generating" : preview ? "images.refine" : "images.generate")}
      </button>
      {preview && <button type="button" className="inline-flex h-9 items-center rounded-md bg-slate-900 px-3 text-sm font-semibold text-white disabled:opacity-50"
        disabled={busy} onClick={() => { accept(preview); close(); }}>{tr("images.use")}</button>}
    </div>
  </dialog>;
}
