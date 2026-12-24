"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useInternalAuth } from "@/lib/internalAuth";
import { useProjectId } from "@/lib/useProjectId";
import { ImageUploadError, prepareImageForUpload } from "@/lib/imageUpload";
import { shortDate, todayMYT } from "@/lib/dates";
import { areaForRole, OpenItem, personKey, sortItems, STATUSES } from "@/lib/openItems";
import { PoDelivery, PoLine, requestorsOf } from "@/lib/poList";
import OpenItemForm, { Draft } from "../OpenItemForm";
import { Capped, DateChip, Empty, Message, recall, remember, Section, Toast } from "../ui";

export default function MyWorkPage() {
  const projectId = useProjectId();
  const { role } = useInternalAuth();
  const area = areaForRole(role);
  const [me, setMe] = useState("");
  const [items, setItems] = useState<OpenItem[]>([]);
  const [pos, setPos] = useState<PoDelivery[]>([]);
  const [lines, setLines] = useState<PoLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<Message>(null);
  const [editing, setEditing] = useState<{ title: string; draft: Draft } | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const today = todayMYT();

  useEffect(() => { setMe(recall("mywork.me") ?? ""); }, []);
  const choose = (p: string) => { setMe(p); remember("mywork.me", p); };

  const load = useCallback(async () => {
    const [i, p, l] = await Promise.all([
      supabase.from("open_items").select("*").eq("project_id", projectId).order("item_no"),
      supabase.from("po_deliveries").select("*").eq("project_id", projectId).neq("status", "delivered"),
      supabase.from("po_lines").select("*").eq("project_id", projectId).gt("qty_open", 0),
    ]);
    const failed = [i, p, l].find((r) => r.error);
    if (failed?.error) setMessage({ ok: false, text: `Some of this page could not load: ${failed.error.message}` });
    setItems((i.data as OpenItem[]) ?? []);
    setPos((p.data as PoDelivery[]) ?? []);
    setLines((l.data as PoLine[]) ?? []);
    setLoading(false);
  }, [projectId]);
  useEffect(() => { setLoading(true); load(); }, [load]);

  async function save(item: OpenItem, patch: Partial<OpenItem>, text: string) {
    setItems((all) => all.map((i) => (i.id === item.id ? { ...i, ...patch } : i)));
    const { data, error } = await supabase.from("open_items").update(patch).eq("id", item.id).select("id");
    if (error || !data?.length) {
      setItems((all) => all.map((i) => (i.id === item.id ? item : i)));
      setMessage({ ok: false, text: `Not saved: ${error?.message ?? "you may not have access to this project"}` });
    } else setMessage({ ok: true, text });
  }

  async function addPhoto(item: OpenItem, raw: File) {
    setUploading(item.id);
    try {
      const file = await prepareImageForUpload(raw);
      const path = `${projectId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${file.name.split(".").pop() || "jpg"}`;
      const up = await supabase.storage.from("project-photos").upload(path, file);
      if (up.error) throw up.error;
      const { data } = await supabase.auth.getSession();
      const { error } = await supabase.from("photos").insert({
        project_id: projectId, storage_path: path, caption: `No. ${item.item_no}: ${item.action}`,
        taken_by: me || data.session?.user.email || "Unknown", taken_date: today,
      });
      if (error) throw error;
      setMessage({ ok: true, text: `Photo added to Photos, for no. ${item.item_no}` });
    } catch (e) {
      const text = e instanceof ImageUploadError || e instanceof Error ? e.message : (e as { message?: string })?.message;
      setMessage({ ok: false, text: `Photo not saved: ${text ?? "please try again"}` });
    }
    setUploading(null);
  }

  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of items) if (i.owner && !m.has(personKey(i.owner))) m.set(personKey(i.owner), i.owner);
    for (const p of pos) for (const r of requestorsOf(p.requestor)) if (!m.has(r)) m.set(r, r.length <= 3 ? r : r[0] + r.slice(1).toLowerCase());
    return Array.from(m.values()).sort((a, b) => a.localeCompare(b));
  }, [items, pos]);
  const open = useMemo(() => sortItems(items, today).filter((i) => i.status !== "done"), [items, today]);
  const mine = open.filter((i) => me && personKey(i.owner) === personKey(me));
  const free = open.filter((i) => !i.owner && (!area || !i.area || i.area === area || i.area === "testing"));
  const waiting = useMemo(() => pos
    .filter((p) => !me || requestorsOf(p.requestor).includes(personKey(me)) || !p.requestor)
    .sort((a, b) => (a.eta ?? "9999").localeCompare(b.eta ?? "9999") || a.po_number.localeCompare(b.po_number)), [pos, me]);
  const listDate = pos.reduce((m, p) => ((p.list_date ?? "") > m ? p.list_date! : m), "");

  if (loading) return <main className="p-6 text-sm text-[var(--ink)]/60">Loading your work…</main>;

  return (
    <main className="max-w-2xl mx-auto px-4 py-6 pb-28 space-y-9">
      <header className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">My Work</h1>
          <button onClick={() => setEditing({ title: "Report a problem", draft: { area } })} className="btn-secondary min-h-[44px] px-4 text-sm">Report a problem</button>
        </div>
        <label className="flex items-center gap-3 text-sm">I am
          <select value={me} onChange={(e) => choose(e.target.value)} className="field min-h-[44px] px-3 text-base md:text-sm flex-1">
            <option value="">Choose your name</option>
            {people.map((p) => <option key={p}>{p}</option>)}
            {me && !people.includes(me) && <option>{me}</option>}
          </select>
        </label>
      </header>

      {me && (
        <Section title="To do" count={mine.length}>
          {mine.length === 0 ? <Empty>Nothing on the list for {me}.</Empty> : (
            <ul className="space-y-3">
              {mine.map((i) => (
                <WorkCard key={i.id} item={i} today={today} busy={uploading === i.id}
                  onStatus={(status) => save(i, { status }, status === "done" ? `Done: ${i.action}` : `Saved no. ${i.item_no}`)}
                  onEdit={() => setEditing({ title: `No. ${i.item_no}`, draft: i })} onPhoto={(f) => addPhoto(i, f)} />
              ))}
            </ul>
          )}
        </Section>
      )}

      <Section title="Needs an owner" count={free.length}>
        {free.length === 0 ? <Empty>Every action has an owner.</Empty> : (
          <Capped rows={free} first={4} render={(i) => (
            <li key={i.id} className="flex items-start justify-between gap-3 px-4 py-3">
              <button onClick={() => setEditing({ title: `No. ${i.item_no}`, draft: i })} className="min-w-0 text-left">
                <span className="text-sm font-medium break-words">{i.action}</span>
                {i.latest_update && <span className="block text-sm text-[var(--ink)]/70 break-words">{i.latest_update}</span>}
              </button>
              {me && <button onClick={() => save(i, { owner: me }, `No. ${i.item_no} is yours`)} className="btn-secondary shrink-0 min-h-[40px] px-3 text-sm">Take it</button>}
            </li>
          )} />
        )}
      </Section>

      <Section title={me ? "Parts you may be waiting for" : "Parts still coming"} count={waiting.length}
        note={listDate ? `From procurement's list of ${shortDate(listDate)}${me ? ". Includes orders with no name on them" : ""}` : undefined}>
        {waiting.length === 0 ? <Empty>Nothing outstanding.</Empty> : (
          <Capped rows={waiting} first={6} render={(p) => {
            const parts = lines.filter((l) => l.po_number === p.po_number);
            return (
              <li key={p.po_number} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-medium break-words min-w-0">{parts.map((l) => `${l.code} × ${l.qty_open}`).join(", ") || p.supplier}</p>
                  <DateChip date={p.eta} today={today} prefix="ETA" />
                </div>
                <p className="text-xs text-[var(--ink)]/60 mt-0.5">{[p.supplier, p.po_number, p.requestor?.toUpperCase()].filter(Boolean).join(" · ")}</p>
                {p.remark && <p className="text-sm text-[var(--ink)]/75 mt-1 break-words">{p.remark}</p>}
              </li>
            );
          }} />
        )}
      </Section>

      {editing && <OpenItemForm {...editing} projectId={projectId} people={people} onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); setMessage({ ok: true, text }); load(); }} />}
      <Toast message={message} onClose={() => setMessage(null)} />
    </main>
  );
}

function WorkCard({ item, today, busy, onStatus, onEdit, onPhoto }: {
  item: OpenItem; today: string; busy: boolean; onStatus: (s: OpenItem["status"]) => void; onEdit: () => void; onPhoto: (f: File) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <li className="panel p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium break-words min-w-0">{item.action}</p>
        <DateChip date={item.promised_date} today={today} prefix="Due" />
      </div>
      {item.latest_update && <p className="mt-1 text-sm text-[var(--ink)]/75 break-words">{item.latest_update}</p>}
      <div className="mt-3 grid grid-cols-4 gap-1.5" role="group" aria-label={`Status of ${item.action}`}>
        {STATUSES.map((s) => (
          <button key={s.id} aria-pressed={item.status === s.id} onClick={() => item.status !== s.id && onStatus(s.id)}
            className={`min-h-[44px] rounded-lg border text-[13px] leading-tight px-1 ${item.status === s.id ? "bg-[var(--sidebar-active)] border-[var(--sidebar-active)] text-white font-semibold" : "bg-white border-[var(--line)]"}`}>
            {s.label}
          </button>
        ))}
      </div>
      <div className="mt-2 flex gap-5">
        <button onClick={onEdit} className="min-h-[44px] text-sm font-medium underline underline-offset-4">Update or set a date</button>
        <button disabled={busy} onClick={() => fileRef.current?.click()} className="min-h-[44px] text-sm font-medium underline underline-offset-4 disabled:opacity-50">{busy ? "Uploading…" : "Add photo"}</button>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" aria-label={`Photo for ${item.action}`}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPhoto(f); }} />
      </div>
    </li>
  );
}
