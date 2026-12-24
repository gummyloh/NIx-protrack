"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { ProjectRow } from "@/lib/types";
import { withProject } from "@/lib/useProjectId";
import { useInternalAuth } from "@/lib/internalAuth";
import { isFieldRole } from "@/lib/openItems";

interface DeletedProjectRow {
  id: string;
  name: string;
  customer: string;
  project_code: string | null;
  deleted_at: string;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso + "T12:00:00Z");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// "Restorable until 3:45 PM" reads better on a page you might revisit than
// a ticking countdown would, and doesn't need a timer re-rendering this
// page every second for something with a 5-hour window.
function restorableUntil(deletedAtIso: string): string {
  const expires = new Date(deletedAtIso).getTime() + 5 * 60 * 60 * 1000;
  return new Date(expires).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default function ProjectsPage() {
  const { isAdmin, role } = useInternalAuth();
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [creating, setCreating] = useState(false);

  const [name, setName] = useState("");
  const [customer, setCustomer] = useState("");
  const [projectCode, setProjectCode] = useState("");
  const [kickoffDate, setKickoffDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newProjectPin, setNewProjectPin] = useState<{ project_id: string; customer_pin: string } | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [revealedPins, setRevealedPins] = useState<Record<string, string>>({});
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<Record<string, string>>({});
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [recentlyDeleted, setRecentlyDeleted] = useState<DeletedProjectRow[]>([]);

  const [checkingFit, setCheckingFit] = useState(false);
  const [fitCheckError, setFitCheckError] = useState<string | null>(null);
  const [flaggedTasks, setFlaggedTasks] = useState<
    { task_id: number; task_label: string; reason: string }[] | null
  >(null);
  const [fitCheckUsage, setFitCheckUsage] = useState<{
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number | null;
  } | null>(null);
  const [selectedToDeactivate, setSelectedToDeactivate] = useState<Set<number>>(new Set());
  const [deactivating, setDeactivating] = useState(false);
  const [deactivated, setDeactivated] = useState(false);

  async function loadProjects() {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase.rpc("list_projects");
    if (err) setError(err.message);
    else setProjects((data as ProjectRow[]) || []);
    setLoading(false);
  }

  async function loadRecentlyDeleted() {
    const { data, error: err } = await supabase.rpc("list_recently_deleted_projects");
    if (!err) setRecentlyDeleted((data as DeletedProjectRow[]) || []);
  }

  useEffect(() => {
    loadProjects();
  }, []);

  useEffect(() => {
    // list_recently_deleted_projects is admin-only server-side -- don't
    // fire it for a non-admin who lands on this route.
    if (isAdmin) loadRecentlyDeleted();
  }, [isAdmin]);

  async function handleCreate() {
    if (!name.trim() || !customer.trim()) {
      setError("Project name and customer are required.");
      return;
    }
    const newId = slugify(name);
    if (!newId) {
      setError("Couldn't generate a valid project id from that name -- try adding a letter or two.");
      return;
    }
    setCreating(true);
    setError(null);
    // p_source_project_id deliberately omitted -- the RPC's own default
    // (the standalone master-template project) is what should be cloned,
    // not any particular live customer project.
    const { data, error: err } = await supabase.rpc("create_project_from_template", {
      p_new_project_id: newId,
      p_name: name.trim(),
      p_customer: customer.trim(),
      p_project_code: projectCode.trim() || null,
      p_kickoff_date: kickoffDate,
    });
    setCreating(false);
    if (err) {
      setError(err.message);
      return;
    }
    const row = (data as { project_id: string; customer_pin: string }[] | null)?.[0] ?? null;
    setName("");
    setCustomer("");
    setProjectCode("");
    setShowForm(false);
    setNewProjectPin(row);
    await loadProjects();
    if (row) {
      await supabase.schema("nixma").from("procurement_budget").insert([
        { project_id: row.project_id, category: "Mechanical",  budgeted_amount: 0, currency: "MYR" },
        { project_id: row.project_id, category: "Electrical",  budgeted_amount: 0, currency: "MYR" },
        { project_id: row.project_id, category: "Fabrication", budgeted_amount: 0, currency: "MYR" },
        { project_id: row.project_id, category: "Software",    budgeted_amount: 0, currency: "MYR" },
        { project_id: row.project_id, category: "Labour",      budgeted_amount: 0, currency: "MYR" },
        { project_id: row.project_id, category: "Misc",        budgeted_amount: 0, currency: "MYR" },
      ]);
      checkTemplateFit(row.project_id);
    }
  }

  // Runs once, automatically, right after a new project is created --
  // catches the exact H090 failure mode (a cloned task that doesn't
  // actually fit this project) at creation time instead of discovering it
  // later on a live dashboard. Never auto-applies anything; see the
  // review UI below.
  async function checkTemplateFit(projectId: string) {
    setCheckingFit(true);
    setFitCheckError(null);
    setFlaggedTasks(null);
    setDeactivated(false);
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) {
      setFitCheckError("Your session expired -- please sign in again.");
      setCheckingFit(false);
      return;
    }
    try {
      const res = await fetch("/api/ai/check-template-fit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ project_id: projectId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFitCheckError(data.error || "Couldn't run the template-fit check.");
      } else {
        const flagged = data.flagged as { task_id: number; task_label: string; reason: string }[];
        setFlaggedTasks(flagged);
        setSelectedToDeactivate(new Set(flagged.map((f) => f.task_id)));
        setFitCheckUsage({
          inputTokens: data.input_tokens,
          outputTokens: data.output_tokens,
          estimatedCostUsd: data.estimated_cost_usd,
        });
      }
    } catch {
      setFitCheckError("Couldn't reach the server -- check your connection and try again.");
    }
    setCheckingFit(false);
  }

  async function handleDeactivateFlagged() {
    if (selectedToDeactivate.size === 0) return;
    setDeactivating(true);
    setFitCheckError(null);
    const { error: err } = await supabase
      .from("tasks")
      .update({ is_active: false })
      .in("id", Array.from(selectedToDeactivate));
    setDeactivating(false);
    if (err) {
      setFitCheckError(err.message);
      return;
    }
    setDeactivated(true);
  }

  async function handleResetPin(projectId: string) {
    if (!confirm("Reset this project's customer PIN? The old PIN will stop working immediately.")) {
      return;
    }
    setResettingId(projectId);
    setError(null);
    const { data, error: err } = await supabase.rpc("reset_customer_pin", {
      p_project_id: projectId,
    });
    setResettingId(null);
    if (err) {
      setError(err.message);
      return;
    }
    setRevealedPins((prev) => ({ ...prev, [projectId]: data as string }));
  }

  async function copyLink(projectId: string, token: string) {
    const link = `${window.location.origin}/customer/access/${token}`;
    try {
      await navigator.clipboard.writeText(link);
      setLinkError((prev) => {
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      setCopiedId(projectId);
      setTimeout(() => setCopiedId((id) => (id === projectId ? null : id)), 2000);
    } catch {
      // Clipboard access can fail (permissions, non-secure context, etc.) --
      // fall back to just showing the link so it can be copied by hand.
      setLinkError((prev) => ({ ...prev, [projectId]: link }));
    }
  }

  // Customer join link: never expires, doesn't need the PIN at all, and can
  // be copied as many times as needed for recurring customer meetings --
  // this is the "get or create" half, safe to click repeatedly.
  async function handleCopyLink(projectId: string) {
    setCopyingId(projectId);
    setError(null);
    const { data, error: err } = await supabase.rpc("ensure_project_access_token", {
      p_project_id: projectId,
    });
    setCopyingId(null);
    if (err) {
      setError(err.message);
      return;
    }
    await copyLink(projectId, data as string);
  }

  // Regenerating invalidates the old link immediately, same tradeoff as
  // Reset PIN -- only needed if a link was shared somewhere it shouldn't
  // have been.
  async function handleRegenerateLink(projectId: string) {
    if (
      !confirm(
        "Regenerate this project's customer link? The old link will stop working immediately."
      )
    ) {
      return;
    }
    setRegeneratingId(projectId);
    setError(null);
    const { data, error: err } = await supabase.rpc("regenerate_project_access_token", {
      p_project_id: projectId,
    });
    setRegeneratingId(null);
    if (err) {
      setError(err.message);
      return;
    }
    await copyLink(projectId, data as string);
  }

  // Soft delete: the project drops off every list immediately, but the row
  // (and everything under it) stays in the database for 5 hours in case
  // this was a mistake -- see "Recently deleted" below. Past that window
  // it's gone for good; list_recently_deleted_projects purges it for real
  // the next time anyone loads this page.
  async function handleDeleteProject(p: ProjectRow) {
    const confirmed = window.confirm(
      `Delete ${p.name}?\n\n` +
        `It'll disappear from the project list right away, but you'll have ` +
        `5 hours to restore it from "Recently deleted" below if this was a mistake. ` +
        `After that it's gone for good, including its tasks, meeting notes, and photos.`
    );
    if (!confirmed) return;

    setDeletingId(p.id);
    setError(null);
    const { error: err } = await supabase.rpc("delete_project", { p_project_id: p.id });
    setDeletingId(null);
    if (err) {
      setError(err.message);
      return;
    }
    setProjects((prev) => prev.filter((row) => row.id !== p.id));
    await loadRecentlyDeleted();
  }

  async function handleRestoreProject(id: string) {
    setRestoringId(id);
    setError(null);
    const { error: err } = await supabase.rpc("restore_project", { p_project_id: id });
    setRestoringId(null);
    if (err) {
      setError(err.message);
      return;
    }
    setRecentlyDeleted((prev) => prev.filter((row) => row.id !== id));
    await loadProjects();
  }

  return (
    <main className="p-6 md:p-10 max-w-4xl mx-auto">
      <div className="flex items-start justify-between mb-6 flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Projects</h1>
          <p className="text-sm text-[var(--ink)]/60">
            {isAdmin
              ? "Every new project starts as a full copy of the master template's 74-task structure, with dates shifted to your new kickoff date. Switch which tasks apply in that project's Task Table afterward."
              : "Projects you've been added to."}
          </p>
        </div>
        {isAdmin && (
          <button
            onClick={() => setShowForm((s) => !s)}
            className="text-sm bg-[var(--accent)] text-white rounded px-3 py-1.5 font-medium h-fit"
          >
            {showForm ? "Cancel" : "+ New project"}
          </button>
        )}
      </div>

      {error && (
        <div className="mb-4 text-sm text-[var(--rust)] bg-[var(--rust)]/10 border border-[var(--rust)]/30 rounded px-3 py-2">
          {error}
        </div>
      )}

      {newProjectPin && (
        <div className="mb-4 flex items-center justify-between gap-3 text-sm bg-[var(--accent)]/10 border border-[var(--accent)]/30 rounded px-3 py-2">
          <span>
            Customer PIN for <span className="font-medium">{newProjectPin.project_id}</span>:{" "}
            <span className="font-mono-num font-semibold">{newProjectPin.customer_pin}</span> — share
            this with the customer now, it won&apos;t be shown again.
          </span>
          <button
            onClick={() => setNewProjectPin(null)}
            className="text-[var(--ink)]/40 hover:text-[var(--ink)]/70 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {newProjectPin && (checkingFit || fitCheckError || flaggedTasks !== null) && (
        <div className="panel p-4 mb-4">
          <p className="text-xs font-mono uppercase tracking-wide text-[var(--ink)]/50 mb-2">
            Template fit check &mdash; {newProjectPin.project_id}
          </p>
          {checkingFit && (
            <p className="text-sm text-[var(--ink)]/50">
              Checking the cloned tasks against this project's name and customer…
            </p>
          )}
          {fitCheckError && (
            <p className="text-sm text-[var(--rust)]">{fitCheckError}</p>
          )}
          {!checkingFit && !fitCheckError && flaggedTasks !== null && (
            deactivated ? (
              <p className="text-sm text-[var(--accent)]">
                Deactivated {selectedToDeactivate.size} task{selectedToDeactivate.size === 1 ? "" : "s"} --
                switch them back on anytime in this project's Task Table if that was wrong.
              </p>
            ) : flaggedTasks.length === 0 ? (
              <p className="text-sm text-[var(--ink)]/50">
                Nothing flagged -- the cloned tasks look like a clean fit for this project.
              </p>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-[var(--ink)]/60">
                  These cloned tasks look like they might belong to a different kind of build.
                  Unchecked ones stay as-is -- review before deactivating.
                </p>
                <div className="space-y-2">
                  {flaggedTasks.map((f) => (
                    <label key={f.task_id} className="flex items-start gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        checked={selectedToDeactivate.has(f.task_id)}
                        onChange={(e) =>
                          setSelectedToDeactivate((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(f.task_id);
                            else next.delete(f.task_id);
                            return next;
                          })
                        }
                        className="mt-1 shrink-0"
                      />
                      <span>
                        <span className="font-medium">{f.task_label}</span>
                        <span className="block text-xs text-[var(--ink)]/50">{f.reason}</span>
                      </span>
                    </label>
                  ))}
                </div>
                <button
                  onClick={handleDeactivateFlagged}
                  disabled={deactivating || selectedToDeactivate.size === 0}
                  className="text-xs btn-primary px-3 py-1.5 font-medium disabled:opacity-50"
                >
                  {deactivating
                    ? "Deactivating…"
                    : `Deactivate selected (${selectedToDeactivate.size})`}
                </button>
              </div>
            )
          )}
          {fitCheckUsage && !checkingFit && (
            <p className="text-[10px] text-[var(--ink)]/30 font-mono-num mt-3 pt-2 border-t border-[var(--line)]">
              {(fitCheckUsage.inputTokens + fitCheckUsage.outputTokens).toLocaleString()} tokens
              {fitCheckUsage.estimatedCostUsd != null &&
                ` · ~$${fitCheckUsage.estimatedCostUsd < 0.01 ? fitCheckUsage.estimatedCostUsd.toFixed(4) : fitCheckUsage.estimatedCostUsd.toFixed(2)}`}
            </p>
          )}
        </div>
      )}

      {showForm && (
        <div className="panel p-5 mb-6 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-mono uppercase tracking-wide text-[var(--ink)]/50 block mb-1">
                Project name
              </label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Acme Bottle Capper"
                className="field px-2 py-1.5 text-sm w-full"
              />
              {name && (
                <p className="text-xs text-[var(--ink)]/40 mt-1">
                  URL id: <span className="font-mono">{slugify(name) || "(needs a letter)"}</span>
                </p>
              )}
            </div>
            <div>
              <label className="text-xs font-mono uppercase tracking-wide text-[var(--ink)]/50 block mb-1">
                Customer
              </label>
              <input
                value={customer}
                onChange={(e) => setCustomer(e.target.value)}
                placeholder="e.g. Acme Corp, Penang"
                className="field px-2 py-1.5 text-sm w-full"
              />
            </div>
            <div>
              <label className="text-xs font-mono uppercase tracking-wide text-[var(--ink)]/50 block mb-1">
                Project code (optional)
              </label>
              <input
                value={projectCode}
                onChange={(e) => setProjectCode(e.target.value)}
                placeholder="e.g. MH070"
                className="field px-2 py-1.5 text-sm w-full"
              />
            </div>
            <div>
              <label className="text-xs font-mono uppercase tracking-wide text-[var(--ink)]/50 block mb-1">
                Kick-off date
              </label>
              <input
                type="date"
                value={kickoffDate}
                onChange={(e) => setKickoffDate(e.target.value)}
                className="field px-2 py-1.5 text-sm w-full"
              />
            </div>
          </div>
          <button
            onClick={handleCreate}
            disabled={creating}
            className="text-sm btn-primary px-4 py-1.5 font-medium disabled:opacity-50"
          >
            {creating ? "Creating…" : "Create project"}
          </button>
          <p className="text-xs text-[var(--ink)]/40">
            A 6-digit access PIN is generated automatically when you create
            the project -- it&apos;ll be shown once, right here, so you can
            pass it on to the customer for the login page at /customer/login.
            You can generate a new one anytime from "Reset PIN" below. For
            recurring meetings, "Copy customer link" gives you a link that
            logs the customer straight in without a PIN, and keeps working
            until you regenerate it.
          </p>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-[var(--ink)]/50">Loading…</p>
      ) : (
        <div className="space-y-3">
          {projects.map((p) => (
            <div
              key={p.id}
              className="panel p-4 hover:border-[var(--accent)] transition-colors"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <Link
                  href={withProject(isFieldRole(role) ? "/internal/my-work" : "/internal/open-list", p.id)}
                  className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-4"
                >
                  <div className="min-w-0">
                    <p className="font-medium">{p.name}</p>
                    <p className="text-xs text-[var(--ink)]/50">
                      {p.customer}
                      {p.project_code ? ` · ${p.project_code}` : ""}
                    </p>
                  </div>
                  <p className="text-xs text-[var(--ink)]/40 font-mono-num shrink-0">
                    Kickoff {fmtDate(p.kickoff_date)}
                  </p>
                </Link>
                {isAdmin && (
                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    <button
                      onClick={() => handleCopyLink(p.id)}
                      disabled={copyingId === p.id}
                      className="text-xs font-mono uppercase tracking-wide text-[var(--ink)]/50 border border-[var(--line)] rounded px-2 py-1 hover:text-[var(--accent)] hover:border-[var(--accent)] disabled:opacity-50"
                    >
                      {copyingId === p.id ? "…" : copiedId === p.id ? "Copied!" : "Copy customer link"}
                    </button>
                    <button
                      onClick={() => handleResetPin(p.id)}
                      disabled={resettingId === p.id}
                      className="text-xs font-mono uppercase tracking-wide text-[var(--ink)]/50 border border-[var(--line)] rounded px-2 py-1 hover:text-[var(--accent)] hover:border-[var(--accent)] disabled:opacity-50"
                    >
                      {resettingId === p.id ? "…" : "Reset PIN"}
                    </button>
                  </div>
                )}
              </div>
              {isAdmin && (
                <div className="mt-1 flex items-center justify-end gap-3">
                  <button
                    onClick={() => handleRegenerateLink(p.id)}
                    disabled={regeneratingId === p.id}
                    className="text-[10px] font-mono uppercase tracking-wide text-[var(--ink)]/30 hover:text-[var(--rust)] disabled:opacity-50"
                  >
                    {regeneratingId === p.id ? "Regenerating…" : "Regenerate link"}
                  </button>
                  <button
                    onClick={() => handleDeleteProject(p)}
                    disabled={deletingId === p.id}
                    className="text-[10px] font-mono uppercase tracking-wide text-[var(--ink)]/30 hover:text-[var(--rust)] disabled:opacity-50"
                  >
                    {deletingId === p.id ? "Deleting…" : "Delete"}
                  </button>
                </div>
              )}
              {revealedPins[p.id] && (
                <p className="text-xs mt-2 bg-[var(--accent)]/10 border border-[var(--accent)]/30 rounded px-2 py-1.5 font-mono-num">
                  New PIN for {p.customer}:{" "}
                  <span className="font-semibold">{revealedPins[p.id]}</span> — share this with
                  them now, it won&apos;t be shown again.
                </p>
              )}
              {linkError[p.id] && (
                <p className="text-xs mt-2 bg-[var(--accent)]/10 border border-[var(--accent)]/30 rounded px-2 py-1.5 break-all">
                  Couldn&apos;t copy automatically — here&apos;s the customer link:{" "}
                  <span className="font-mono">{linkError[p.id]}</span>
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {isAdmin && recentlyDeleted.length > 0 && (
        <div className="mt-10">
          <h2 className="text-xs font-mono uppercase tracking-wide text-[var(--rust)]/70 mb-3">
            Recently deleted ({recentlyDeleted.length})
          </h2>
          <div className="border border-[var(--rust)]/20 rounded-lg bg-[var(--rust)]/[0.03] divide-y divide-[var(--rust)]/10">
            {recentlyDeleted.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="font-medium truncate">{p.name}</p>
                  <p className="text-xs text-[var(--ink)]/50 truncate">
                    {p.customer}
                    {p.project_code ? ` · ${p.project_code}` : ""} — restorable until{" "}
                    {restorableUntil(p.deleted_at)}
                  </p>
                </div>
                <button
                  onClick={() => handleRestoreProject(p.id)}
                  disabled={restoringId === p.id}
                  className="text-xs bg-[var(--accent)] text-white rounded px-3 py-1.5 font-medium disabled:opacity-50 shrink-0"
                >
                  {restoringId === p.id ? "Restoring…" : "Restore"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}
