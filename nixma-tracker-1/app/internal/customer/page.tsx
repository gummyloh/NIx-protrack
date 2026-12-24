"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useInternalAuth } from "@/lib/internalAuth";
import { useProjectId, withProject } from "@/lib/useProjectId";
import { daysUntil, shortDate, todayMYT } from "@/lib/dates";
import { Task } from "@/lib/types";
import { overallProgress } from "@/lib/schedule";
import { ClientSnapshot } from "@/lib/clientSnapshot";
import { clientTasks, publishClientUpdate } from "@/lib/publishClientUpdate";
import { Empty, inputCls, Message, Section, Toast } from "../ui";

interface Fat { id: string; title: string; status: string; planned_date: string | null; target_pcs: number | null; run_hours: number | null; max_defects: number | null; customer_rep: string | null }
interface Check { id: string; category: string; item: string; status: "pending" | "ok" | "pass" | "fail" | "na"; sort_order: number }
interface Update { published_at: string; note: string | null; snapshot: ClientSnapshot }
const CHECKS: { id: Check["status"]; label: string }[] = [{ id: "pending", label: "Not yet" }, { id: "ok", label: "OK" }, { id: "fail", label: "Fail" }, { id: "na", label: "N/A" }];

export default function CustomerPage() {
  const projectId = useProjectId();
  const { isAdmin } = useInternalAuth();
  const [customer, setCustomer] = useState("The customer");
  const [fats, setFats] = useState<Fat[]>([]);
  const [checks, setChecks] = useState<Check[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [update, setUpdate] = useState<Update | null>(null);
  const [fatItems, setFatItems] = useState(0);
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<Message>(null);
  const today = todayMYT();

  // The next FAT that is not finished, else the latest one.
  const fat = useMemo(() => fats.find((f) => !["passed", "failed"].includes(f.status)) ?? fats[fats.length - 1] ?? null, [fats]);

  const load = useCallback(async () => {
    const [p, f, t, u, o] = await Promise.all([
      supabase.from("projects").select("customer").eq("id", projectId).single(),
      supabase.from("fat_records").select("*").eq("project_id", projectId).order("planned_date", { ascending: true }),
      supabase.from("tasks").select("*").eq("project_id", projectId),
      supabase.from("client_updates").select("published_at, note, snapshot").eq("project_id", projectId).order("published_at", { ascending: false }).limit(1),
      supabase.from("open_items").select("id").eq("project_id", projectId).eq("needed_for", "fat").neq("status", "done"),
    ]);
    const failed = [p, f, t, u, o].find((r) => r.error);
    if (failed?.error) setMessage({ ok: false, text: `Some of this page could not load: ${failed.error.message}` });
    setCustomer((p.data as { customer: string } | null)?.customer || "The customer");
    setFats((f.data as Fat[]) ?? []);
    setTasks((t.data as Task[]) ?? []);
    setUpdate(((u.data as Update[]) ?? [])[0] ?? null);
    setFatItems(o.data?.length ?? 0);
    setLoading(false);
  }, [projectId]);
  useEffect(() => { setLoading(true); load(); }, [load]);
  useEffect(() => {
    if (!fat?.id) { setChecks([]); return; }
    supabase.from("fat_checklist_items").select("*").eq("fat_id", fat.id).order("sort_order").then(({ data, error }) => {
      if (error) setMessage({ ok: false, text: `The checklist could not load: ${error.message}` });
      setChecks((data as Check[]) ?? []);
    });
  }, [fat?.id]);

  async function saveFat(patch: Partial<Fat>) {
    if (!fat) return;
    const before = fat;
    setFats((all) => all.map((f) => (f.id === fat.id ? { ...f, ...patch } : f)));
    const { data, error } = await supabase.from("fat_records").update(patch).eq("id", fat.id).select("id");
    if (error || !data?.length) {
      setFats((all) => all.map((f) => (f.id === before.id ? before : f)));
      setMessage({ ok: false, text: `Not saved: ${error?.message ?? "you may not have access"}` });
    } else setMessage({ ok: true, text: "FAT details saved" });
  }
  async function setCheck(c: Check, status: Check["status"]) {
    setChecks((all) => all.map((x) => (x.id === c.id ? { ...x, status } : x)));
    const { data, error } = await supabase.from("fat_checklist_items").update({ status }).eq("id", c.id).select("id");
    if (error || !data?.length) {
      setChecks((all) => all.map((x) => (x.id === c.id ? c : x)));
      setMessage({ ok: false, text: `Not saved: ${error?.message ?? "you may not have access"}` });
    }
  }
  async function publish() {
    setSaving(true);
    const err = await publishClientUpdate(projectId, tasks, note, new Date());
    setSaving(false);
    setAsking(false);
    if (err) { setMessage({ ok: false, text: `Not sent: ${err}` }); return; }
    setNote("");
    setMessage({ ok: true, text: `${customer} now sees this update` });
    load();
  }

  if (loading) return <main className="p-6 text-sm text-[var(--ink)]/60">Loading…</main>;

  const visible = clientTasks(tasks);
  const now = overallProgress(visible).weightedPercent;
  const passed = checks.filter((c) => c.status === "ok" || c.status === "pass").length;
  const counted = checks.filter((c) => c.status !== "na").length;
  const days = fat?.planned_date ? daysUntil(fat.planned_date, today) : null;
  const field = (label: string, key: "target_pcs" | "run_hours" | "max_defects" | "customer_rep" | "planned_date", type: string) => (
    <label key={`${fat!.id}-${key}-${fat![key] ?? ""}`} className="text-sm">{label}
      <input type={type} min={type === "number" ? 0 : undefined} defaultValue={fat![key] ?? ""} disabled={!isAdmin} className={inputCls}
        onBlur={(e) => { const v = e.target.value.trim() === "" ? null : type === "number" ? Number(e.target.value) : e.target.value.trim(); if (v !== fat![key]) saveFat({ [key]: v }); }} />
    </label>
  );

  return (
    <main className="max-w-3xl mx-auto px-4 md:px-8 py-6 pb-28 space-y-9">
      <h1 className="text-2xl font-semibold">Customer</h1>

      <Section title={fat ? fat.title : "FAT"} note={fat && days !== null ? (days > 0 ? `${shortDate(fat.planned_date!)}, in ${days} day${days === 1 ? "" : "s"}` : days === 0 ? "Today" : `Planned for ${shortDate(fat.planned_date!)}`) : undefined}>
        {!fat ? <Empty>No FAT yet. <Link className="underline" href={withProject("/internal/fat", projectId)}>Create one</Link></Empty> : (
          <div className="panel p-4 space-y-5">
            {fatItems > 0 && (
              <p className="text-sm">
                <Link className="font-medium underline underline-offset-4" href={withProject("/internal/open-list?view=fat", projectId)}>{fatItems} open action{fatItems === 1 ? "" : "s"}</Link> still needed for the FAT
              </p>
            )}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {field("FAT date", "planned_date", "date")}
              {field("Target quantity", "target_pcs", "number")}
              {field("Run hours", "run_hours", "number")}
              {field("Maximum defects", "max_defects", "number")}
              {field(`${customer} representative`, "customer_rep", "text")}
            </div>
            <div>
              <p className="text-sm font-medium">Checklist <span className="font-normal text-[var(--ink)]/60">{passed} of {counted} OK</span></p>
              <ul className="mt-2 divide-y divide-[var(--line)]">
                {checks.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="text-sm break-words min-w-0">{c.item}</span>
                    <select aria-label={c.item} value={c.status === "pass" ? "ok" : c.status} onChange={(e) => setCheck(c, e.target.value as Check["status"])}
                      className={`shrink-0 min-h-[40px] rounded-lg px-2 text-base md:text-sm font-medium ${c.status === "ok" || c.status === "pass" ? "bg-green-100 text-green-900" : c.status === "fail" ? "bg-red-100 text-red-900" : "bg-slate-100 text-slate-800"}`}>
                      {CHECKS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </div>
            <Link href={withProject("/internal/fat", projectId)} className="inline-flex min-h-[44px] items-center text-sm font-medium underline underline-offset-4">Record the FAT results</Link>
          </div>
        )}
      </Section>

      <Section title={`What ${customer} sees`} note={update ? `Last sent ${shortDate(todayMYT(new Date(update.published_at)))}` : "Nothing sent yet"}>
        <div className="panel p-4 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div><p className="text-sm text-[var(--ink)]/70">On their page</p><p className="text-3xl font-semibold font-mono-num">{update ? `${update.snapshot.overallPercent}%` : "–"}</p>
              {update && <p className="text-sm text-[var(--ink)]/70">{update.snapshot.overallStatus}</p>}</div>
            <div><p className="text-sm text-[var(--ink)]/70">If you send today</p><p className="text-3xl font-semibold font-mono-num">{visible.length ? `${now}%` : "–"}</p>
              <p className="text-sm text-[var(--ink)]/70">{visible.length} task{visible.length === 1 ? "" : "s"} shared</p></div>
          </div>
          {isAdmin && (
            <>
              <label className="block text-sm">Message to {customer} (optional)
                <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="field mt-1 w-full p-3 text-base md:text-sm" />
              </label>
              {asking ? (
                <div className="rounded-lg bg-[#fdecc8] p-3 text-sm space-y-3">
                  <p>{customer} will see {now}% and {visible.length} tasks straight away. Is the schedule up to date?</p>
                  <div className="flex gap-2">
                    <button onClick={() => setAsking(false)} className="btn-secondary min-h-[44px] px-4">Not yet</button>
                    <button disabled={saving} onClick={publish} className="btn-primary min-h-[44px] px-4 !bg-[var(--sidebar-active)]">{saving ? "Sending…" : `Send to ${customer}`}</button>
                  </div>
                </div>
              ) : (
                <button disabled={!visible.length} onClick={() => setAsking(true)} className="btn-secondary min-h-[44px] px-4 text-sm">Send an update</button>
              )}
            </>
          )}
        </div>
        <p className="mt-3 flex flex-wrap gap-x-5 text-sm">
          {[["Photos", "/internal/photos"], ["Meeting notes", "/internal/meetings"], ["Choose which tasks they see", "/internal/tasks"]].map(([t, p]) => (
            <Link key={p} href={withProject(p, projectId)} className="inline-flex min-h-[44px] items-center font-medium underline underline-offset-4">{t}</Link>
          ))}
        </p>
      </Section>
      <Toast message={message} onClose={() => setMessage(null)} />
    </main>
  );
}
