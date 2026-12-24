"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { AREAS, NEEDED_FOR, OpenItem, STATUSES } from "@/lib/openItems";
import { inputCls } from "./ui";

export type Draft = Partial<OpenItem>;

/** Add or edit one item on the Open list. */
export default function OpenItemForm({ draft, projectId, people, title, onClose, onSaved }: {
  draft: Draft; projectId: string; people: string[]; title: string; onClose: () => void; onSaved: (text: string) => void;
}) {
  const [d, setD] = useState<Draft>({ status: "open", needed_for: "not_sure", ...draft });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Draft) => setD((x) => ({ ...x, ...p }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const row = {
      action: d.action!.trim(), owner: d.owner?.trim() || null, promised_date: d.promised_date || null, needed_by: d.needed_by || null,
      status: d.status, needed_for: d.needed_for, area: d.area || null, latest_update: d.latest_update?.trim() || null,
    };
    const { data, error: err } = d.id
      ? await supabase.from("open_items").update(row).eq("id", d.id).select("item_no")
      : await supabase.from("open_items").insert({ ...row, project_id: projectId }).select("item_no");
    setSaving(false);
    if (err || !data?.length) setError(`Not saved: ${err?.message ?? "you may not have access to this project"}`);
    else onSaved(d.id ? `Saved no. ${data[0].item_no}` : `Added as no. ${data[0].item_no}`);
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40" onClick={onClose} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <form onSubmit={save} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}
        className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[92vh] overflow-y-auto">
        <h2 className="text-lg font-semibold">{title}</h2>
        <label className="block text-sm">What needs to be done?
          <textarea autoFocus required rows={2} value={d.action ?? ""} onChange={(e) => set({ action: e.target.value })} className="field mt-1 w-full p-3 text-base md:text-sm" />
        </label>
        <label className="block text-sm">Latest update
          <textarea rows={2} value={d.latest_update ?? ""} onChange={(e) => set({ latest_update: e.target.value })} className="field mt-1 w-full p-3 text-base md:text-sm" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm">Owner
            <input list="people" value={d.owner ?? ""} onChange={(e) => set({ owner: e.target.value })} className={inputCls} />
            <datalist id="people">{people.map((p) => <option key={p} value={p} />)}</datalist>
          </label>
          <label className="text-sm">Status
            <select value={d.status} onChange={(e) => set({ status: e.target.value as OpenItem["status"] })} className={inputCls}>
              {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <label className="text-sm">Promised date
            <input type="date" value={d.promised_date ?? ""} onChange={(e) => set({ promised_date: e.target.value })} className={inputCls} />
          </label>
          <label className="text-sm">Needed by
            <input type="date" value={d.needed_by ?? ""} onChange={(e) => set({ needed_by: e.target.value })} className={inputCls} />
          </label>
          <label className="text-sm">Needed for
            <select value={d.needed_for} onChange={(e) => set({ needed_for: e.target.value as OpenItem["needed_for"] })} className={inputCls}>
              {NEEDED_FOR.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <label className="text-sm">Area
            <select value={d.area ?? ""} onChange={(e) => set({ area: (e.target.value || null) as OpenItem["area"] })} className={inputCls}>
              <option value="">Not set</option>
              {AREAS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="btn-secondary min-h-[44px] flex-1 text-sm">Cancel</button>
          <button disabled={saving || !d.action?.trim()} className="btn-primary min-h-[44px] flex-1 text-sm !bg-[var(--sidebar-active)]">{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </div>
  );
}
