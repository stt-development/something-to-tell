import type { ComponentProps } from "react";
import { tr } from "../../localization/i18n";
import type { Draft, Locale } from "./draft";

export function Tool({ label, ...props }: ComponentProps<"button"> & { label: string }) {
  return <button type="button" className="icon-button shrink-0 disabled:opacity-40"
    aria-label={label} title={label} {...props} />;
}

export function Input({ label, error, value, change, numeric }: {
  label: string; error?: string; value: string; change(value: string): void; numeric?: boolean;
}) {
  return <label className="block min-w-0 text-xs font-semibold text-slate-600">
    {label}
    <input type="text" inputMode={numeric ? "numeric" : "text"} value={value}
      aria-label={label} aria-invalid={!!error} onChange={event => change(event.target.value)}
      className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm font-normal text-slate-900 aria-invalid:border-red-500" />
    {error && <span className="mt-1 block font-normal text-red-700">{error}</span>}
  </label>;
}

export function Names({ name, languages, change, error }: {
  name: Draft["name"]; languages: Locale[]; change(value: Draft["name"]): void; error?: string;
}) {
  return <div className={languages.length > 1 ? "grid gap-3 sm:grid-cols-2" : ""}>{languages.map(lang =>
    <Input key={lang} label={tr(`builder.${lang}`)} value={name[lang]}
      error={lang === languages[0] ? error : undefined} change={value => change({ ...name, [lang]: value })} />
  )}</div>;
}
