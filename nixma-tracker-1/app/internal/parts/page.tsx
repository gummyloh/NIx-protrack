"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useInternalAuth } from "@/lib/internalAuth";
import { useProjectId } from "@/lib/useProjectId";
import { shortDate, todayMYT } from "@/lib/dates";
import { BomItem } from "@/lib/types";
import { PartRow, partRows, PoDelivery, PoLine, PoList, readPoList } from "@/lib/poList";
import { readWorkbook } from "@/lib/bomExcel";
import { DateChip, Empty, Message, Pills, Section, Toast } from "../ui";

type View = "coming" | "not_ordered" | "arrived" | "all";
const STATE: Record<PartRow["state"], { label: string; cls: string }> = {
  arrived: { label: "Arrived", cls: "bg-green-100 text-green-900" }, partly: { label: "Partly arrived", cls: "bg-[#fdecc8] text-[#6b4300]" },
  coming: { label: "Coming", cls: "bg-blue-100 text-blue-900" }, not_ordered: { label: "No order found", cls: "bg-slate-100 text-slate-700" },
};
const PAGE = 50;

/** Supabase returns at most 1,000 rows a time. */
async function all<T>(table: string, cols: string, projectId: string): Promise<{ rows: T[]; error: string | null }> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(cols).eq("project_id", projectId).order(table === "po_deliveries" ? "po_number" : "id").range(from, from + 999);
    if (error) return { rows, error: error.message };
    rows.push(...((data ?? []) as T[]));
    if ((data?.length ?? 0) < 1000) return { rows, error: null };
  }
}

export default function PartsPage() {
  const projectId = useProjectId();
  const { canViewProcurement } = useInternalAuth();
  const [bom, setBom] = useState<BomItem[]>([]);
  const [pos, setPos] = useState<PoDelivery[]>([]);
  const [lines, setLines] = useState<PoLine[]>([]);
  const [view, setView] = useState<View>("coming");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<Message>(null);
  const [plan, setPlan] = useState<{ list: PoList; name: string; date: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const today = todayMYT();

  const load = useCallback(async () => {
    const [b, p, l] = await Promise.all([
      all<BomItem>("bom_items", "id, part_no, drawing_no, description, sub_assembly, total_qty, qty, status, eta, po_no", projectId),
      all<PoDelivery>("po_deliveries", "*", projectId), all<PoLine>("po_lines", "*", projectId),
    ]);
    const failed = b.error ?? p.error ?? l.error;
    if (failed) setMessage({ ok: false, text: `Some of this page could not load: ${failed}` });
    setBom(b.rows); setPos(p.rows); setLines(l.rows); setLoading(false);
  }, [projectId]);
  useEffect(() => { setLoading(true); load(); }, [load]);

  async function readFile(file: File) {
    try {
      const list = readPoList(await readWorkbook(file));
      setPlan({ list, name: file.name, date: today });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Couldn't read this file." });
    }
  }
  async function savePlan() {
    if (!plan) return;
    setSaving(true);
    const { error } = await supabase.rpc("replace_po_list", { p_project_id: projectId, p_list_date: plan.date, p_pos: plan.list.pos, p_lines: plan.list.lines });
    setSaving(false);
    if (error) { setMessage({ ok: false, text: `Not saved: ${error.message}` }); return; }
    setMessage({ ok: true, text: `PO list updated: ${plan.list.pos.length} POs` });
    setPlan(null);
    load();
  }

  const listDate = pos[0]?.list_date ?? null;
  const parts = useMemo(() => partRows(bom, lines), [bom, lines]);
  const count = (s: PartRow["state"][]) => parts.filter((p) => s.includes(p.state)).length;
  const q = search.trim().toLowerCase();
  const matches = (s: string) => !q || s.toLowerCase().includes(q);
  const openPos = useMemo(() => pos.filter((p) => p.status !== "delivered").sort((a, b) => (a.eta ?? "9999").localeCompare(b.eta ?? "9999") || a.po_number.localeCompare(b.po_number)), [pos]);
  const openPosShown = openPos.filter((p) => matches(`${p.po_number} ${p.supplier} ${p.requestor ?? ""} ${p.remark ?? ""} ${lines.filter((l) => l.po_number === p.po_number).map((l) => l.code).join(" ")}`));
  const rows = useMemo(() => parts
    .filter((p) => (view === "all" || (view === "coming" ? p.state === "coming" || p.state === "partly" : p.state === view)) && matches(`${p.part_no ?? ""} ${p.description} ${p.sub_assembly ?? ""} ${p.pos.join(" ")}`))
    .sort((a, b) => (a.eta ?? "9999").localeCompare(b.eta ?? "9999") || (a.sub_assembly ?? "~").localeCompare(b.sub_assembly ?? "~") || (a.part_no ?? "").localeCompare(b.part_no ?? "")),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [parts, view, q]);

  if (loading) return <main className="p-6 text-sm text-[var(--ink)]/60">Loading parts…</main>;

  const changed = plan ? {
    arrived: plan.list.pos.filter((n) => n.status === "delivered" && pos.some((o) => o.po_number === n.po_number && o.status !== "delivered")),
    added: plan.list.pos.filter((n) => !pos.some((o) => o.po_number === n.po_number)),
    gone: pos.filter((o) => !plan.list.pos.some((n) => n.po_number === o.po_number)),
  } : null;

  return (
    <main className="max-w-5xl mx-auto px-4 md:px-8 py-6 pb-28 space-y-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Parts</h1>
          <p className="text-sm text-[var(--ink)]/60">{listDate ? `Procurement's list of ${shortDate(listDate)}` : "Procurement's list has not been added yet"}</p>
        </div>
        {canViewProcurement && (
          <>
            <button onClick={() => fileRef.current?.click()} className="btn-primary min-h-[44px] px-4 text-sm !bg-[var(--sidebar-active)]">Upload the PO list</button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" aria-label="Procurement's Excel file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) readFile(f); }} />
          </>
        )}
      </header>

      <input type="search" placeholder="Search part, PO or supplier" aria-label="Search parts" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} className="field w-full min-h-[44px] px-3 text-base md:text-sm" />

      {pos.length > 0 && (
        <Section title="Orders still open" count={openPosShown.length}>
          {openPosShown.length === 0 ? <Empty>{q ? "No open order matches." : "Everything ordered has arrived."}</Empty> : (
            <ul className="panel divide-y divide-[var(--line)]">
              {openPosShown.map((p) => (
                <li key={p.po_number} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-medium">{p.supplier} <span className="font-normal text-[var(--ink)]/60">{p.po_number}</span></p>
                    {!lines.some((l) => l.po_number === p.po_number && l.qty_open > 0 && l.eta) && <DateChip date={p.eta} today={today} prefix="ETA" />}
                  </div>
                  <ul className="mt-1 space-y-1">
                    {lines.filter((l) => l.po_number === p.po_number && l.qty_open > 0).map((l, n) => (
                      <li key={n} className="flex items-start justify-between gap-3 text-sm">
                        <span className="break-words min-w-0">{l.code} <span className="text-[var(--ink)]/60">{l.qty_open} of {l.qty} to come</span></span>
                        {l.eta && <DateChip date={l.eta} today={today} prefix="ETA" />}
                      </li>
                    ))}
                  </ul>
                  {p.remark && <p className="mt-1 text-sm text-[var(--ink)]/70 break-words">{p.remark}</p>}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <Section title="Parts on the BOM" count={parts.length} note="One line per part number">
        <Pills label="Show" value={view} onChange={(v) => { setView(v); setShown(PAGE); }} options={[
          { id: "coming", label: "Still coming", count: count(["coming", "partly"]) }, { id: "not_ordered", label: "No order found", count: count(["not_ordered"]) },
          { id: "arrived", label: "Arrived", count: count(["arrived"]) }, { id: "all", label: "All", count: parts.length },
        ]} />
        <div className="mt-3">
          {rows.length === 0 ? <Empty>No parts here.</Empty> : (
            <ul className="panel divide-y divide-[var(--line)]">
              {rows.slice(0, shown).map((p) => (
                <li key={p.key} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium break-words">{p.part_no ?? p.description}</p>
                    <p className="text-xs text-[var(--ink)]/60 break-words">{[p.part_no && p.description !== p.part_no ? p.description : null, p.sub_assembly, p.pos.join(", ")].filter(Boolean).join(" · ")}</p>
                  </div>
                  <div className="shrink-0 text-right space-y-1">
                    <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATE[p.state].cls}`}>{STATE[p.state].label}</span>
                    <p className="text-xs text-[var(--ink)]/60 font-mono-num">{p.state === "partly" ? `${p.received} of ${p.needed}` : `Need ${p.needed}`}</p>
                    {p.eta && <DateChip date={p.eta} today={today} prefix="ETA" />}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {rows.length > shown && <button onClick={() => setShown(shown + PAGE)} className="mt-2 min-h-[44px] text-sm font-medium underline underline-offset-4">Show {Math.min(PAGE, rows.length - shown)} more of {rows.length}</button>}
        </div>
      </Section>

      {plan && changed && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40" onKeyDown={(e) => e.key === "Escape" && setPlan(null)}>
          <div role="dialog" aria-modal="true" aria-label="Check the PO list" className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[92vh] overflow-y-auto">
            <h2 className="text-lg font-semibold">Check before saving</h2>
            <p className="text-sm text-[var(--ink)]/70 break-words">{plan.name}</p>
            <ul className="text-sm space-y-1">
              <li>{plan.list.pos.length} POs with {plan.list.lines.length} part lines; {plan.list.lines.filter((l) => l.qty_open > 0).length} lines still open</li>
              {pos.length > 0 && <li>{changed.arrived.length} POs arrived since the last list, {changed.added.length} new</li>}
              {changed.gone.length > 0 && <li className="text-red-800">{changed.gone.length} POs in the tracker are not in this file and will be removed: {changed.gone.slice(0, 5).map((p) => p.po_number).join(", ")}{changed.gone.length > 5 ? "…" : ""}</li>}
            </ul>
            {plan.list.warnings.length > 0 && (
              <div className="text-sm"><p className="font-medium">Ask procurement about</p>
                <ul className="list-disc pl-5 text-[var(--ink)]/75">{plan.list.warnings.slice(0, 8).map((w) => <li key={w}>{w}</li>)}</ul>
                {plan.list.warnings.length > 8 && <p>and {plan.list.warnings.length - 8} more</p>}
              </div>
            )}
            <label className="block text-sm">Date of this list
              <input type="date" value={plan.date} max={today} onChange={(e) => setPlan({ ...plan, date: e.target.value })} className="field mt-1 w-full min-h-[44px] px-3 text-base md:text-sm" />
            </label>
            <div className="flex gap-2">
              <button onClick={() => setPlan(null)} className="btn-secondary min-h-[44px] flex-1 text-sm">Cancel</button>
              <button autoFocus disabled={saving || !plan.date} onClick={savePlan} className="btn-primary min-h-[44px] flex-1 text-sm !bg-[var(--sidebar-active)]">{saving ? "Saving…" : pos.length ? "Replace the list" : "Save the list"}</button>
            </div>
          </div>
        </div>
      )}
      <Toast message={message} onClose={() => setMessage(null)} />
    </main>
  );
}
