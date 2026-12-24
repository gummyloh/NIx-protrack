import { UserRole } from "./internalAuth";

export type OpenStatus = "open" | "in_progress" | "waiting" | "done";
export type NeededFor = "fat" | "after_fat" | "not_sure";
export type Area = "mechanical" | "software" | "testing" | "purchasing" | "customer";

export interface OpenItem {
  id: number;
  project_id: string;
  item_no: number;
  action: string;
  owner: string | null;
  promised_date: string | null;
  needed_by: string | null;
  status: OpenStatus;
  needed_for: NeededFor;
  area: Area | null;
  latest_update: string | null;
  raised_on: string;
  done_on: string | null;
}

export const STATUSES: { id: OpenStatus; label: string }[] = [
  { id: "open", label: "Open" }, { id: "in_progress", label: "In progress" }, { id: "waiting", label: "Waiting" }, { id: "done", label: "Done" },
];
export const NEEDED_FOR: { id: NeededFor; label: string }[] = [
  { id: "fat", label: "FAT" }, { id: "after_fat", label: "After FAT" }, { id: "not_sure", label: "Not sure" },
];
export const AREAS: { id: Area; label: string }[] = [
  { id: "mechanical", label: "Mechanical" }, { id: "software", label: "Software" }, { id: "testing", label: "Testing" },
  { id: "purchasing", label: "Purchasing" }, { id: "customer", label: "Customer" },
];

/** Roles that open on My Work rather than the Open list. */
export function isFieldRole(role: UserRole): boolean {
  return !["admin", "finance", "procurement"].includes(role);
}

export function areaForRole(role: UserRole): Area | null {
  if (role === "mechanical" || role === "assembly") return "mechanical";
  if (role === "software" || role === "electrical" || role === "wiring") return "software";
  if (role === "procurement") return "purchasing";
  return null;
}

/** Same person however it is typed: "HZ", "hz ". */
export const personKey = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();

/** late: the promised date has passed. too_late: promised after the project needs it. */
export function dateFlag(i: Pick<OpenItem, "status" | "promised_date" | "needed_by">, today: string): "late" | "too_late" | "no_date" | null {
  if (i.status === "done") return null;
  if (!i.promised_date) return i.needed_by && i.needed_by < today ? "late" : "no_date";
  if (i.promised_date < today) return "late";
  if (i.needed_by && i.promised_date > i.needed_by) return "too_late";
  return null;
}

/** Late or due within 3 days, then what the FAT needs, then the rest; each by date, undated by number. Done goes last. */
export function sortItems(items: OpenItem[], today: string): OpenItem[] {
  const due = (i: OpenItem) => i.promised_date ?? i.needed_by ?? "9999";
  const soon = new Date(Date.parse(today) + 3 * 86_400_000).toISOString().slice(0, 10);
  const rank = (i: OpenItem) => (due(i) <= soon ? 0 : i.needed_for === "fat" ? 1 : 2);
  return [...items].sort((a, b) => {
    const da = a.status === "done", db = b.status === "done";
    if (da !== db) return da ? 1 : -1;
    if (da && db) return (b.done_on ?? "").localeCompare(a.done_on ?? "") || b.item_no - a.item_no;
    return rank(a) - rank(b) || due(a).localeCompare(due(b)) || a.item_no - b.item_no;
  });
}

export function countItems(items: OpenItem[], today: string) {
  const open = items.filter((i) => i.status !== "done");
  return {
    open: open.length,
    late: open.filter((i) => dateFlag(i, today) === "late").length,
    noDate: open.filter((i) => !i.promised_date).length,
    noOwner: open.filter((i) => !i.owner).length,
    fat: open.filter((i) => i.needed_for === "fat").length,
  };
}
