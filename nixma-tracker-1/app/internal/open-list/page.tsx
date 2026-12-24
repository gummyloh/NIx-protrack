"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useProjectId } from "@/lib/useProjectId";
import { todayMYT } from "@/lib/dates";
import { AREAS, countItems, dateFlag, NEEDED_FOR, OpenItem, personKey, sortItems, STATUSES } from "@/lib/openItems";
import OpenItemForm, { Draft } from "../OpenItemForm";
import { DateChip, Empty, Message, Pills, Toast } from "../ui";

type View = "open" | "late" | "nodate" | "noowner" | "fat" | "done";
const VIEWS: View[] = ["open", "late", "nodate", "noowner", "fat", "done"];
const label = <T extends string>(list: { id: T; label: string }[], id: T | null) => list.find((x) => x.id === id)?.label ?? "";
const STATUS_CLS: Record<OpenItem["status"], string> = {
  open: "bg-slate-100 text-slate-800", in_progress: "bg-blue-100 text-blue-900", waiting: "bg-orange-100 text-orange-900", done: "bg-green-100 text-green-900",
};

export default function OpenListPage() {
  const projectId = useProjectId();
  const asked = useSearchParams().get("view") as View | null;
  const [items, setItems] = useState<OpenItem[]>([]);
  const [view, setView] = useState<View>(asked && VIEWS.includes(asked) ? asked : "open");
  const [who, setWho] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<Message>(null);
  const [editing, setEditing] = useState<{ title: string; draft: Draft } | null>(null);
  const today = todayMYT();

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("open_items").select("*").eq("project_id", projectId).order("item_no");
    if (error) setMessage({ ok: false, text: `The list could not load: ${error.message}` });
    else setItems((data as OpenItem[]) ?? []);
    setLoading(false);
  }, [projectId]);
  useEffect(() => { setLoading(true); load(); }, [load]);

  async function setField(item: OpenItem, patch: Partial<OpenItem>) {
    setItems((all) => all.map((i) => (i.id === item.id ? { ...i, ...patch } : i)));
    const { data, error } = await supabase.from("open_items").update(patch).eq("id", item.id).select("*");
    if (error || !data?.length) {
      setItems((all) => all.map((i) => (i.id === item.id ? item : i)));
      setMessage({ ok: false, text: `Not saved: ${error?.message ?? "you may not have access to this project"}` });
    } else {
      setItems((all) => all.map((i) => (i.id === item.id ? (data[0] as OpenItem) : i)));
      setMessage({ ok: true, text: `Saved no. ${item.item_no}` });
    }
  }

  const counts = useMemo(() => countItems(items, today), [items, today]);
  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of items) if (i.owner && !m.has(personKey(i.owner))) m.set(personKey(i.owner), i.owner);
    return Array.from(m.values()).sort((a, b) => a.localeCompare(b));
  }, [items]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortItems(items, today).filter((i) => {
      if (view === "done" ? i.status !== "done" : i.status === "done") return false;
      if (view === "late" && dateFlag(i, today) !== "late") return false;
      if (view === "nodate" && i.promised_date) return false;
      if (view === "noowner" && i.owner) return false;
      if (view === "fat" && i.needed_for !== "fat") return false;
      if (who && personKey(i.owner) !== personKey(who)) return false;
      return !q || `${i.item_no} ${i.action} ${i.latest_update ?? ""} ${i.owner ?? ""}`.toLowerCase().includes(q);
    });
  }, [items, view, who, search, today]);

  if (loading) return <main className="p-6 text-sm text-[var(--ink)]/60">Loading the open list…</main>;

  return (
    <main className="max-w-6xl mx-auto px-4 md:px-8 py-6 pb-28 space-y-5">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Open List</h1>
        <button onClick={() => setEditing({ title: "Add an action", draft: { owner: who || null } })} className="btn-primary min-h-[44px] px-4 text-sm !bg-[var(--sidebar-active)]">Add an action</button>
      </header>
      <Pills label="Show" value={view} onChange={setView} options={[
        { id: "open", label: "All open", count: counts.open }, { id: "fat", label: "For the FAT", count: counts.fat }, { id: "late", label: "Late", count: counts.late },
        { id: "nodate", label: "No date", count: counts.noDate }, { id: "noowner", label: "No owner", count: counts.noOwner }, { id: "done", label: "Done", count: items.length - counts.open },
      ]} />
      <div className="flex flex-wrap gap-3">
        <input type="search" placeholder="Search" aria-label="Search the list" value={search} onChange={(e) => setSearch(e.target.value)} className="field min-h-[44px] px-3 text-base md:text-sm flex-1 min-w-[160px]" />
        <select aria-label="Owner" value={who} onChange={(e) => setWho(e.target.value)} className="field min-h-[44px] px-3 text-base md:text-sm">
          <option value="">Every owner</option>
          {people.map((p) => <option key={p}>{p}</option>)}
        </select>
      </div>

      {shown.length === 0 ? <Empty>{items.length ? "Nothing here." : "The list is empty. Add the first action."}</Empty> : (
        <ul className="panel divide-y divide-[var(--line)]">
          <li aria-hidden className="hidden md:grid grid-cols-[2.5rem_1fr_7rem_9.5rem_8.5rem] gap-4 px-4 py-2 text-xs text-[var(--ink)]/60">
            <span>No.</span><span>Action</span><span>Owner</span><span>Promised date</span><span>Status</span>
          </li>
          {shown.map((i) => {
            const flag = dateFlag(i, today);
            return (
              <li key={i.id} className="px-4 py-3 md:grid md:grid-cols-[2.5rem_1fr_7rem_9.5rem_8.5rem] md:gap-4 md:items-start">
                <span className="hidden md:block text-sm text-[var(--ink)]/60 font-mono-num">{i.item_no}</span>
                <button onClick={() => setEditing({ title: `No. ${i.item_no}`, draft: i })} className="block w-full text-left min-w-0">
                  <span className="text-sm font-medium break-words underline-offset-4 hover:underline"><span className="md:hidden text-[var(--ink)]/60 font-normal">{i.item_no}. </span>{i.action}</span>
                  {i.latest_update && <span className="block mt-0.5 text-sm text-[var(--ink)]/70 break-words">{i.latest_update}</span>}
                  <span className="block mt-1 text-xs text-[var(--ink)]/60">
                    {[i.needed_for !== "not_sure" && label(NEEDED_FOR, i.needed_for), label(AREAS, i.area)].filter(Boolean).join(" · ")}
                  </span>
                </button>
                <span className={`mt-2 md:mt-0 inline-block text-sm ${i.owner ? "" : "text-[#8a5a00] font-medium"}`}>{i.owner ?? "No owner"}</span>
                <span className="mt-2 md:mt-0 ml-3 md:ml-0 inline-block">
                  <DateChip date={i.promised_date} today={today} done={i.status === "done"} />
                  {flag === "too_late" && <span className="block mt-1 text-xs text-[#8a5a00]">After it&apos;s needed</span>}
                </span>
                <select aria-label={`Status of no. ${i.item_no}`} value={i.status} onChange={(e) => setField(i, { status: e.target.value as OpenItem["status"] })}
                  className={`mt-2 md:mt-0 block w-full max-w-[10rem] min-h-[40px] rounded-lg px-2 text-base md:text-sm font-medium ${STATUS_CLS[i.status]}`}>
                  {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <OpenItemForm {...editing} projectId={projectId} people={people} onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); setMessage({ ok: true, text }); load(); }} />}
      <Toast message={message} onClose={() => setMessage(null)} />
    </main>
  );
}
