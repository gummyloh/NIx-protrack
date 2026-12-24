import { BomItem, Task } from "./types";
import { UserRole } from "./internalAuth";

export type Team = "mechanical" | "assembly" | "software";

export const TEAMS: { id: Team; label: string; departments: string[] }[] = [
  { id: "mechanical", label: "Mechanical", departments: ["Mechanical"] },
  { id: "assembly", label: "Assembly", departments: ["Assembly", "Installation"] },
  { id: "software", label: "Software", departments: ["Software/Controls", "Debug & Test"] },
];

export interface PoDelivery {
  project_id: string;
  po_number: string;
  po_date: string | null;
  supplier: string;
  requestor: string | null;
  status: "pending" | "check_balance" | "delivered";
  eta: string | null;
  received_date: string | null;
  remark: string | null;
  list_date: string;
}

/** Roles that open on My Work and get the short menu. */
export function isFieldRole(role: UserRole): boolean {
  return !["admin", "finance", "procurement"].includes(role);
}

/** The team a role belongs to, or null when the person has to pick one. */
export function teamForRole(role: UserRole): Team | null {
  if (role === "mechanical" || role === "assembly" || role === "software") return role;
  if (role === "wiring") return "assembly";
  return null;
}

/** Today's date in Malaysia as YYYY-MM-DD, whatever the device's time zone. */
export function todayMYT(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** Whole days from `today` to `date`. Negative = in the past. */
export function daysUntil(date: string, today: string): number {
  return Math.round((Date.parse(date.slice(0, 10)) - Date.parse(today)) / 86_400_000);
}

export function openTasksFor(team: Team, tasks: Task[]): Task[] {
  const depts = TEAMS.find((t) => t.id === team)!.departments;
  return tasks
    .filter((t) => !t.is_summary && t.is_active !== false && t.percent_complete < 100 && depts.includes(t.department))
    .sort((a, b) => (a.scheduled_finish ?? "9999").localeCompare(b.scheduled_finish ?? "9999") || a.id - b.id);
}

/** "HZ & Aiman" → ["HZ", "AIMAN"]: the sheet mixes case and lists two people in one cell. */
export function requestorsOf(raw: string | null): string[] {
  return (raw ?? "").split(/[&,/]/).map((s) => s.trim().toUpperCase()).filter(Boolean);
}

/** POs not fully in: late first, then by ETA, then the ones with no date. */
export function openPos(pos: PoDelivery[], requestor: string | null): PoDelivery[] {
  return pos
    .filter((p) => p.status !== "delivered" && (!requestor || requestorsOf(p.requestor).includes(requestor)))
    .sort((a, b) =>
      Number(a.status === "check_balance") - Number(b.status === "check_balance") ||
      (a.eta ?? "9999").localeCompare(b.eta ?? "9999") || a.po_number.localeCompare(b.po_number));
}

type Part = Pick<BomItem, "sub_assembly" | "status">;

/** Parts per sub-assembly still to be finalised by engineering, most first. */
export function notFinalisedBySubAssembly(parts: Part[]): { name: string; count: number }[] {
  const m = new Map<string, number>();
  for (const p of parts) if (p.status === "not_finalized") {
    const k = p.sub_assembly || "No sub-assembly";
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return Array.from(m, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
