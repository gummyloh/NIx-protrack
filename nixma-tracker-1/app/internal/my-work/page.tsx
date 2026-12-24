"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { BomItem, PunchSeverity, StationRow, Task } from "@/lib/types";
import { useInternalAuth } from "@/lib/internalAuth";
import { useProjectId, withProject } from "@/lib/useProjectId";
import { ImageUploadError, prepareImageForUpload } from "@/lib/imageUpload";
import {
  daysUntil, notFinalisedBySubAssembly, openPos, openTasksFor, PoDelivery, requestorsOf, Team, TEAMS, teamForRole, todayMYT,
} from "@/lib/myWork";

type Part = Pick<BomItem, "id" | "description" | "part_no" | "sub_assembly" | "discipline" | "status" | "eta" | "received_date" | "po_no">;
interface Problem { id: number; description: string; severity: PunchSeverity; station_id: number }

const STEPS = [0, 25, 50, 75, 100];
const PAGE = 6;
const SEVERITY: { id: PunchSeverity; label: string }[] = [
  { id: "blocker", label: "Stops work" }, { id: "minor", label: "Needs fixing" }, { id: "cosmetic", label: "Cosmetic" },
];

// Light per-device memory for the filters; safe if storage is blocked.
const recall = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* not essential */ } };

const shortDate = (iso: string) =>
  new Date(iso.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric", month: "short", timeZone: "UTC",
    year: iso.slice(0, 4) === todayMYT().slice(0, 4) ? undefined : "numeric",
  });

function DueChip({ date, today, prefix }: { date: string | null; today: string; prefix: string }) {
  if (!date) return <span className="text-xs text-[var(--ink)]/60">No date</span>;
  const d = daysUntil(date, today);
  const [text, cls] =
    d < 0 ? [`${-d} day${d === -1 ? "" : "s"} late`, "bg-red-100 text-red-800"]
    : d === 0 ? [`${prefix} today`, "bg-[#fdecc8] text-[#6b4300]"]
    : [`${prefix} ${shortDate(date)}`, d <= 3 ? "bg-[#fdecc8] text-[#6b4300]" : "bg-slate-100 text-slate-700"];
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{text}</span>;
}

function Section({ title, count, note, children }: { title: string; count?: number; note?: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-base font-semibold">
        {title}{count !== undefined && <span className="ml-2 font-normal text-[var(--ink)]/60">{count}</span>}
      </h2>
      {note && <p className="text-xs text-[var(--ink)]/60 mt-0.5">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-[var(--ink)]/60">{children}</p>;

export default function MyWorkPage() {
  const projectId = useProjectId();
  const { role } = useInternalAuth();
  const ownTeam = teamForRole(role);
  const [team, setTeam] = useState<Team>(ownTeam ?? "mechanical");
  const [who, setWho] = useState<string | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [linked, setLinked] = useState<Set<number>>(new Set());
  const [parts, setParts] = useState<Part[]>([]);
  const [pos, setPos] = useState<PoDelivery[]>([]);
  const [stations, setStations] = useState<StationRow[]>([]);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const [busyTask, setBusyTask] = useState<number | null>(null);
  const [reporting, setReporting] = useState<{ about: string } | null>(null);
  const today = todayMYT();

  useEffect(() => {
    const t = recall("mywork.team");
    if (!ownTeam && TEAMS.some((x) => x.id === t)) setTeam(t as Team);
    setWho(recall("mywork.who") || null);
  }, [ownTeam]);

  const load = useCallback(async () => {
    const [t, b, p, s, i] = await Promise.all([
      supabase.from("tasks").select("*").eq("project_id", projectId).eq("is_summary", false),
      supabase.from("bom_items").select("id, description, part_no, sub_assembly, discipline, status, eta, received_date, po_no")
        .eq("project_id", projectId).neq("status", "cancelled").order("id").limit(5000),
      supabase.from("po_deliveries").select("*").eq("project_id", projectId),
      supabase.from("stations").select("*").eq("project_id", projectId).order("id"),
      supabase.from("punch_items").select("id, description, severity, station_id, linked_task_id, status").eq("project_id", projectId),
    ]);
    const failed = [t, b, p, s, i].find((r) => r.error);
    if (failed?.error) setMessage({ ok: false, text: `Some of this page could not load: ${failed.error.message}` });
    setTasks((t.data as Task[]) ?? []);
    setParts((b.data as Part[]) ?? []);
    setPos((p.data as PoDelivery[]) ?? []);
    setStations((s.data as StationRow[]) ?? []);
    const rows = (i.data ?? []) as (Problem & { linked_task_id: number | null; status: string })[];
    setLinked(new Set(rows.flatMap((r) => (r.linked_task_id ? [r.linked_task_id] : []))));
    setProblems(rows.filter((r) => r.status === "open").sort((a, z) => z.id - a.id));
    setLoading(false);
  }, [projectId]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  async function setProgress(task: Task, percent: number) {
    if (percent === task.percent_complete) return;
    const before = task.percent_complete;
    const apply = (v: number) => setTasks((all) => all.map((t) => (t.id === task.id ? { ...t, percent_complete: v } : t)));
    apply(percent);
    // .select() so a save the database quietly refuses (0 rows) shows as a failure.
    const { data, error } = await supabase.from("tasks").update({ percent_complete: percent }).eq("id", task.id).select("id");
    if (error || !data?.length) {
      apply(before);
      setMessage({ ok: false, text: `Not saved: ${error?.message ?? "you may not have access to this project"}` });
      return;
    }
    setMessage({ ok: true, text: percent === 100 ? `Done: ${task.description}` : `Saved ${percent}%: ${task.description}` });
  }

  async function addPhoto(task: Task, raw: File) {
    setBusyTask(task.id);
    try {
      const file = await prepareImageForUpload(raw);
      const ext = file.name.split(".").pop() || "jpg";
      const path = `${projectId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const up = await supabase.storage.from("project-photos").upload(path, file);
      if (up.error) throw up.error;
      const { data } = await supabase.auth.getSession();
      const { error } = await supabase.from("photos").insert({
        project_id: projectId, task_id: task.id, storage_path: path, caption: task.description,
        taken_by: data.session?.user.email ?? "Unknown", taken_date: today,
      });
      if (error) throw error;
      setMessage({ ok: true, text: `Photo added: ${task.description}` });
    } catch (e) {
      const text = e instanceof ImageUploadError || e instanceof Error ? e.message : (e as { message?: string })?.message;
      setMessage({ ok: false, text: `Photo not saved: ${text ?? "please try again"}` });
    }
    setBusyTask(null);
  }

  const myTasks = useMemo(() => openTasksFor(team, tasks), [team, tasks]);
  const people = useMemo(
    () => Array.from(new Set(pos.filter((p) => p.status !== "delivered").flatMap((p) => requestorsOf(p.requestor)))).sort(), [pos]);
  const activeWho = who && people.includes(who) ? who : null;
  const waiting = useMemo(() => openPos(pos, activeWho), [pos, activeWho]);
  const listDate = pos.reduce((m, p) => (p.list_date > m ? p.list_date : m), "");
  const toFinalise = useMemo(
    () => notFinalisedBySubAssembly(parts.filter((p) => p.discipline === "mechanical" || p.discipline === "pneumatic")), [parts]);
  const arrived = useMemo(
    () => parts.filter((p) => p.received_date).sort((a, b) => b.received_date!.localeCompare(a.received_date!)), [parts]);
  const lateParts = useMemo(
    () => parts.filter((p) => p.status === "purchased" && p.eta && p.eta < today).sort((a, b) => a.eta!.localeCompare(b.eta!)), [parts, today]);

  const stationName = (id: number) => stations.find((s) => s.id === id)?.name ?? "";
  const cut = <T,>(key: string, rows: T[]) => (showAll[key] ? rows : rows.slice(0, PAGE));
  const more = (key: string, n: number) => n > PAGE && (
    <button onClick={() => setShowAll((s) => ({ ...s, [key]: !s[key] }))} className="mt-2 min-h-[44px] text-sm font-medium underline underline-offset-4">
      {showAll[key] ? "Show fewer" : `Show all ${n}`}
    </button>
  );
  const partRow = (p: Part, right: React.ReactNode) => (
    <li key={p.id} className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium break-words">{p.part_no || p.description}</p>
        <p className="text-xs text-[var(--ink)]/60 break-words">{[p.part_no ? p.description : null, p.sub_assembly, p.po_no].filter(Boolean).join(" · ")}</p>
      </div>
      {right}
    </li>
  );

  if (loading) return <main className="p-6 text-sm text-[var(--ink)]/60">Loading your work…</main>;

  return (
    <main className="max-w-2xl mx-auto px-4 py-6 pb-28 space-y-9">
      <header className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">My Work</h1>
          <button onClick={() => setReporting({ about: "" })} className="btn-secondary min-h-[44px] px-4 text-sm">Report a problem</button>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 p-1" role="group" aria-label="Team">
          {TEAMS.map((t) => (
            <button key={t.id} aria-pressed={team === t.id} onClick={() => { setTeam(t.id); remember("mywork.team", t.id); }}
              className={`min-h-[44px] rounded-lg text-sm ${team === t.id ? "bg-white font-semibold shadow-sm" : "text-[var(--ink)]/70"}`}>
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <Section title="Tasks" count={myTasks.length}>
        {myTasks.length === 0 ? <Empty>No open tasks for this team.</Empty> : (
          <ul className="space-y-3">
            {cut("tasks", myTasks).map((t) => (
              <TaskCard key={t.id} task={t} today={today} auto={linked.has(t.id)} busy={busyTask === t.id}
                onProgress={(v) => setProgress(t, v)} onPhoto={(f) => addPhoto(t, f)} onProblem={() => setReporting({ about: t.description })} />
            ))}
          </ul>
        )}
        {more("tasks", myTasks.length)}
      </Section>

      <Section title="POs still coming" count={waiting.length}
        note={listDate ? `From procurement's list of ${shortDate(listDate)}` : undefined}>
        {pos.length === 0 ? <Empty>Procurement&apos;s list has not been added yet.</Empty> : (
          <>
            {people.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-3" role="group" aria-label="Requested by">
                {[null, ...people].map((p) => (
                  <button key={p ?? "all"} aria-pressed={activeWho === p} onClick={() => { setWho(p); remember("mywork.who", p ?? ""); }}
                    className={`min-h-[40px] rounded-full border px-4 text-sm ${activeWho === p ? "bg-[var(--ink)] text-white border-[var(--ink)]" : "bg-white border-[var(--line)]"}`}>
                    {p ?? "Everyone"}
                  </button>
                ))}
              </div>
            )}
            {waiting.length === 0 ? <Empty>Nothing outstanding.</Empty> : (
              <ul className="panel divide-y divide-[var(--line)]">
                {cut("pos", waiting).map((p) => (
                  <li key={p.po_number} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-medium">{p.supplier} <span className="font-normal text-[var(--ink)]/60">{p.po_number}</span></p>
                      {p.status === "check_balance"
                        ? <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Check balance</span>
                        : <DueChip date={p.eta} today={today} prefix="ETA" />}
                    </div>
                    {p.remark && <p className="text-sm text-[var(--ink)]/75 mt-1 break-words">{p.remark}</p>}
                    {!activeWho && p.requestor && <p className="text-xs text-[var(--ink)]/60 mt-1">For {p.requestor.toUpperCase()}</p>}
                  </li>
                ))}
              </ul>
            )}
            {more("pos", waiting.length)}
          </>
        )}
      </Section>

      {team === "mechanical" && (
        <Section title="Parts to finalise" count={toFinalise.reduce((n, x) => n + x.count, 0)} note="By sub-assembly">
          {toFinalise.length === 0 ? <Empty>Every part is finalised.</Empty> : (
            <ul className="panel divide-y divide-[var(--line)]">
              {cut("fin", toFinalise).map((x) => (
                <li key={x.name} className="flex justify-between px-4 py-3 text-sm"><span>{x.name}</span><span className="font-mono-num font-medium">{x.count}</span></li>
              ))}
            </ul>
          )}
          {more("fin", toFinalise.length)}
          <Link href={withProject("/internal/bom", projectId)} className="mt-2 flex min-h-[44px] items-center text-sm font-medium underline underline-offset-4">Open the BOM list</Link>
        </Section>
      )}

      {team === "assembly" && (
        <>
          <Section title="Late parts" count={lateParts.length}>
            {lateParts.length === 0 ? <Empty>No parts are past their ETA.</Empty> : (
              <ul className="panel divide-y divide-[var(--line)]">{cut("late", lateParts).map((p) => partRow(p, <DueChip date={p.eta} today={today} prefix="ETA" />))}</ul>
            )}
            {more("late", lateParts.length)}
          </Section>
          <Section title="Latest arrivals" count={arrived.length}>
            {arrived.length === 0 ? <Empty>No received dates recorded yet.</Empty> : (
              <ul className="panel divide-y divide-[var(--line)]">
                {cut("in", arrived).map((p) => partRow(p, <span className="shrink-0 text-xs text-[var(--ink)]/60">{shortDate(p.received_date!)}</span>))}
              </ul>
            )}
            {more("in", arrived.length)}
          </Section>
        </>
      )}

      {team !== "mechanical" && (
        <Section title="Open problems" count={problems.length} note="Newest first">
          {problems.length === 0 ? <Empty>No open problems.</Empty> : (
            <ul className="panel divide-y divide-[var(--line)]">
              {cut("prob", problems).map((p) => (
                <li key={p.id} className="px-4 py-3">
                  <p className="text-sm font-medium break-words">{p.description}</p>
                  <p className="text-xs text-[var(--ink)]/60 mt-0.5">{SEVERITY.find((s) => s.id === p.severity)?.label} · {stationName(p.station_id)}</p>
                </li>
              ))}
            </ul>
          )}
          {more("prob", problems.length)}
        </Section>
      )}

      {message && (
        <div role={message.ok ? "status" : "alert"}
          className={`fixed inset-x-4 bottom-4 md:left-auto md:right-6 md:w-96 z-50 flex items-start justify-between gap-3 rounded-lg px-4 py-3 text-sm text-white shadow-lg ${message.ok ? "bg-[var(--ink)]" : "bg-red-700"}`}>
          <span className="break-words min-w-0">{message.text}</span>
          <button onClick={() => setMessage(null)} className="shrink-0 underline">Close</button>
        </div>
      )}

      {reporting && (
        <ProblemForm about={reporting.about} stations={stations} projectId={projectId} onClose={() => setReporting(null)}
          onSaved={() => { setReporting(null); setMessage({ ok: true, text: "Problem reported" }); load(); }} />
      )}
    </main>
  );
}

function TaskCard({ task, today, auto, busy, onProgress, onPhoto, onProblem }: {
  task: Task; today: string; auto: boolean; busy: boolean;
  onProgress: (v: number) => void; onPhoto: (f: File) => void; onProblem: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <li className="panel p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium break-words min-w-0">{task.description}</p>
        <DueChip date={task.scheduled_finish} today={today} prefix="Due" />
      </div>
      <p className="mt-1 text-xs text-[var(--ink)]/60">{[`${task.percent_complete}% done`, task.assignee].filter(Boolean).join(" · ")}</p>
      {auto ? (
        <p className="mt-3 text-xs text-[var(--ink)]/70">Progress follows this task&apos;s punch items. Close those to move it.</p>
      ) : (
        <div className="mt-3 grid grid-cols-5 gap-1.5" role="group" aria-label={`Progress for ${task.description}`}>
          {STEPS.map((s) => (
            <button key={s} aria-pressed={task.percent_complete === s} onClick={() => onProgress(s)}
              className={`min-h-[44px] rounded-lg border text-sm font-mono-num ${task.percent_complete === s ? "bg-[var(--sidebar-active)] border-[var(--sidebar-active)] text-white font-semibold" : "bg-white border-[var(--line)]"}`}>
              {s === 100 ? "Done" : `${s}%`}
            </button>
          ))}
        </div>
      )}
      <div className="mt-2 flex gap-5">
        <button disabled={busy} onClick={() => fileRef.current?.click()} className="min-h-[44px] text-sm font-medium underline underline-offset-4 disabled:opacity-50">
          {busy ? "Uploading…" : "Add photo"}
        </button>
        <button onClick={onProblem} className="min-h-[44px] text-sm font-medium underline underline-offset-4">Report a problem</button>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" aria-label={`Photo for ${task.description}`}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPhoto(f); }} />
      </div>
    </li>
  );
}

function ProblemForm({ about, stations, projectId, onClose, onSaved }: {
  about: string; stations: StationRow[]; projectId: string; onClose: () => void; onSaved: () => void;
}) {
  const [text, setText] = useState(about ? `${about}: ` : "");
  const [station, setStation] = useState("");
  const [severity, setSeverity] = useState<PunchSeverity>("minor");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typed = about ? text.trim() !== `${about}:` && text.trim() !== "" : text.trim() !== "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const { data } = await supabase.auth.getSession();
    // Not linked to the task: a linked punch item takes over that task's percentage.
    const { error: err } = await supabase.from("punch_items").insert({
      project_id: projectId, station_id: Number(station), description: text.trim(), severity, created_by: data.session?.user.id ?? null,
    });
    setSaving(false);
    if (err) setError(`Not saved: ${err.message}`);
    else onSaved();
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40" onClick={onClose}
      onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <form onSubmit={save} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Report a problem"
        className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto">
        <h2 className="text-lg font-semibold">Report a problem</h2>
        <label className="block text-sm">What&apos;s wrong?
          <textarea autoFocus required rows={3} value={text} onChange={(e) => setText(e.target.value)} className="field mt-1 w-full p-3 text-base" />
        </label>
        <label className="block text-sm">Where on the machine?
          <select required value={station} onChange={(e) => setStation(e.target.value)} className="field mt-1 w-full min-h-[44px] px-3 text-base">
            <option value="">Choose a station</option>
            {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <div className="text-sm">How serious?
          <div className="mt-1 grid grid-cols-3 gap-1.5" role="group" aria-label="How serious">
            {SEVERITY.map((s) => (
              <button type="button" key={s.id} aria-pressed={severity === s.id} onClick={() => setSeverity(s.id)}
                className={`min-h-[44px] rounded-lg border text-sm ${severity === s.id ? "bg-[var(--sidebar-active)] border-[var(--sidebar-active)] text-white font-semibold" : "border-[var(--line)]"}`}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="btn-secondary min-h-[44px] flex-1 text-sm">Cancel</button>
          <button disabled={saving || !typed || !station} className="btn-primary min-h-[44px] flex-1 text-sm !bg-[var(--sidebar-active)]">{saving ? "Saving…" : "Report problem"}</button>
        </div>
      </form>
    </div>
  );
}
