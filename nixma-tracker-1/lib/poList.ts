import type { BomItem } from "./types";

// Reads procurement's own Excel: one sheet lists every part (ordered,
// received, outstanding), the other lists every PO (status, requestor,
// remarks). Pure functions on plain rows, so they can be tested without a file.

export type PoStatus = "pending" | "check_balance" | "delivered";
export interface PoDelivery {
  po_number: string; po_date: string | null; supplier: string; requestor: string | null;
  status: PoStatus; eta: string | null; received_date: string | null; remark: string | null; list_date?: string;
}
export interface PoLine {
  po_number: string; code: string; qty: number; uom: string | null; qty_received: number; qty_open: number;
  received_date: string | null; eta: string | null;
}
export interface PoList { pos: PoDelivery[]; lines: PoLine[]; warnings: string[] }

type Row = unknown[];
const text = (v: unknown) => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();
const key = (v: unknown) => text(v).toLowerCase().replace(/[^a-z0-9]/g, "");
const num = (v: unknown) => (typeof v === "number" ? v : Number(text(v).replace(/,/g, "")) || 0);
const PO_RE = /^PO\d{4}-\d+/i;

function isoDate(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  const m = text(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  return m ? toIso(m[1], m[2], m[3]) : null;
}
function toIso(d: string, m: string, y: string): string | null {
  const year = y.length === 2 ? `20${y}` : y;
  const iso = `${year}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const t = new Date(iso + "T00:00:00Z");
  return !isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Full dates written in a remark, in order: "(07/01/2027) ETA & … (30/12/2026)". "24/12:" is when it was written, not an ETA. */
function datesIn(s: string): { iso: string; at: number }[] {
  return Array.from(s.matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4})/g)).flatMap((m) => {
    const iso = toIso(m[1], m[2], m[3]);
    return iso ? [{ iso, at: m.index ?? 0 }] : [];
  });
}

function findSheet(sheets: { name: string; rows: Row[] }[], wanted: string[]) {
  for (const s of sheets) {
    const at = s.rows.slice(0, 15).findIndex((r) => wanted.every((w) => (r ?? []).some((c) => key(c) === w)));
    if (at >= 0) return { rows: s.rows, at, head: s.rows[at].map(key) };
  }
  return null;
}

export function readPoList(sheets: { name: string; rows: Row[] }[]): PoList {
  const warnings: string[] = [];
  const parts = findSheet(sheets, ["stockcode", "qty"]);
  const list = findSheet(sheets, ["ponumber", "suppliername", "status"]);
  if (!list) throw new Error("Couldn't find the PO sheet. It needs the columns PO Number, Supplier Name and Status.");
  if (!parts) throw new Error("Couldn't find the parts sheet. It needs the columns Stock Code and Qty.");

  // Parts sheet: Qty appears three times: ordered, received, outstanding.
  const lines: PoLine[] = [];
  const at = (name: string, from = 0) => parts.head.indexOf(name, from);
  const cCode = at("stockcode"), cQty = at("qty", cCode), cUom = at("uom", cQty), cRec = at("qty", cQty + 1), cRecDate = at("date", cRec + 1), cOut = at("qty", cRec + 1);
  if (cRec < 0 || cOut < 0) throw new Error("The parts sheet needs three Qty columns: ordered, received and outstanding.");
  let last: PoLine | null = null;
  for (const r of parts.rows.slice(parts.at + 1)) {
    if (!r) continue;
    const po = r.slice(0, cCode).map(text).find((c) => PO_RE.test(c));
    if (po && text(r[cCode])) {
      last = {
        po_number: po.toUpperCase(), code: text(r[cCode]), qty: num(r[cQty]), uom: text(r[cUom]) || null,
        qty_received: num(r[cRec]), qty_open: num(r[cOut]), received_date: isoDate(r[cRecDate]), eta: null,
      };
      lines.push(last);
    } else if (last && !text(r[cQty]) && !text(r[cCode]) && num(r[cRec]) > 0 && isoDate(r[cRecDate])) {
      // A further delivery of the line above.
      last.qty_received += num(r[cRec]);
      last.received_date = isoDate(r[cRecDate]);
    } else last = null;
  }

  const col = (name: string) => list.head.findIndex((h) => h === name || h.startsWith(name));
  const c = { po: col("ponumber"), date: col("podate"), sup: col("suppliername"), rec: col("receiveddate"), st: col("status"), req: col("requestor"), rem: col("remarks") };
  const pos = new Map<string, PoDelivery>();
  for (const r of list.rows.slice(list.at + 1)) {
    const po = text(r?.[c.po]).toUpperCase();
    if (!PO_RE.test(po)) continue;
    const mine = lines.filter((l) => l.po_number === po);
    const open = mine.filter((l) => l.qty_open > 0);
    const delivered = /deliver|receiv/i.test(text(r[c.st]));
    const remark = text(r[c.rem]) || null;
    const status: PoStatus = open.length ? (delivered || mine.some((l) => l.qty_received > 0) ? "check_balance" : "pending") : delivered ? "delivered" : "pending";
    const dates = status === "delivered" || !remark ? [] : datesIn(remark);
    for (const l of open) {
      const pos0 = remark ? remark.indexOf(l.code) : -1;
      const named = lines.some((o) => o.po_number === po && remark?.includes(o.code));
      l.eta = pos0 >= 0 ? dates.find((d) => d.at > pos0)?.iso ?? (dates.length === 1 ? dates[0].iso : null) : !named && open.length === 1 && dates.length ? dates[0].iso : null;
    }
    if (pos.has(po)) warnings.push(`${po} is listed twice; the last one was used`);
    if (!mine.length) warnings.push(`${po} has no parts listed`);
    pos.set(po, {
      po_number: po, po_date: isoDate(r[c.date]), supplier: text(r[c.sup]) || "Unknown", requestor: text(r[c.req]) || null, status,
      eta: dates.map((d) => d.iso).sort().pop() ?? null,
      received_date: isoDate(r[c.rec]) ?? (status === "delivered" ? mine.map((l) => l.received_date ?? "").sort().pop() || null : null), remark,
    });
  }
  for (const po of Array.from(new Set(lines.map((l) => l.po_number)))) if (!pos.has(po)) {
    const mine = lines.filter((l) => l.po_number === po);
    warnings.push(`${po} is in the parts sheet but not the PO sheet`);
    pos.set(po, { po_number: po, po_date: null, supplier: "Unknown", requestor: null, status: mine.some((l) => l.qty_open > 0) ? "pending" : "delivered", eta: null, received_date: null, remark: null });
  }
  for (const l of lines) if (l.qty_open <= 0 && l.qty_received > 0 && l.qty_received < l.qty) {
    warnings.push(`${l.po_number} ${l.code}: ${l.qty_received} of ${l.qty} received, but nothing outstanding`);
  }
  if (!pos.size) throw new Error("No POs found in this file.");
  return { pos: Array.from(pos.values()), lines, warnings };
}

/** "HZ & Aiman" → ["HZ", "AIMAN"]. */
export function requestorsOf(raw: string | null): string[] {
  return (raw ?? "").split(/[&,/]/).map((s) => s.trim().toUpperCase()).filter(Boolean);
}

// ─── BOM + PO status together ─────────────────────────────────────────

export type PartState = "arrived" | "partly" | "coming" | "not_ordered";
export interface PartRow {
  key: string; part_no: string | null; description: string; sub_assembly: string | null;
  needed: number; received: number; state: PartState; eta: string | null; pos: string[];
}
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** The number to match on. CAD notes in brackets are dropped ("CJ2B16-75Z(0_0)"); many BOM rows carry the drawing number only in the description. */
const partId = (b: Pick<BomItem, "part_no" | "drawing_no" | "description">): string | null =>
  (b.part_no?.trim() || b.drawing_no?.trim() || b.description?.match(/\b[A-Z]{2}\d{3}-\d{3}-\d{3}(?:-\d{2})?\b/)?.[0] || "").replace(/\s*\([^)]*\)\s*$/, "") || null;

/** PO lines for a part. Codes carry a supplier prefix at times ("SCH-TM310…" for "TM310…"). */
function indexLines(lines: PoLine[]) {
  const exact = new Map<string, PoLine[]>();
  for (const l of lines) { const k = norm(l.code); exact.set(k, [...(exact.get(k) ?? []), l]); }
  const codes = Array.from(exact.keys());
  return (part: string): PoLine[] => {
    const k = norm(part);
    if (!k) return [];
    const hit = exact.get(k);
    if (hit) return hit;
    if (k.length < 7) return [];
    const ends = codes.filter((c) => c.endsWith(k) && c.length - k.length <= 5);
    return ends.length === 1 ? exact.get(ends[0])! : [];
  };
}

/** One row per part number (summed over the places it is used). What the PO list says wins; the BOM's own status fills in the rest. */
export function partRows(bom: Pick<BomItem, "id" | "part_no" | "drawing_no" | "description" | "sub_assembly" | "total_qty" | "qty" | "status" | "eta" | "po_no">[], lines: PoLine[]): PartRow[] {
  const find = indexLines(lines);
  const groups = new Map<string, typeof bom>();
  for (const b of bom) {
    if (b.status === "cancelled") continue;
    const id = partId(b);
    const k = id ? norm(id) : `row${b.id}`;
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  return Array.from(groups, ([k, rows]) => {
    const b = rows[0], id = partId(b);
    const hits = id ? find(id) : [];
    const needed = rows.reduce((n, r) => n + Number(r.total_qty ?? r.qty ?? 0), 0);
    let received = hits.reduce((n, l) => n + l.qty_received, 0);
    let state: PartState;
    if (hits.length) {
      const open = hits.some((l) => l.qty_open > 0);
      // Nothing outstanding on any PO = it is in, even where the received cell was left blank.
      state = open ? (received > 0 ? (needed > 0 && received >= needed ? "arrived" : "partly") : "coming") : "arrived";
      if (state === "arrived" && !received) received = hits.reduce((n, l) => n + l.qty, 0);
    } else {
      const s = rows.map((r) => r.status);
      state = s.every((x) => x === "received") ? "arrived" : s.some((x) => x === "purchased" || x === "nsw_purchased" || x === "received") ? "coming" : "not_ordered";
    }
    const etas = [...hits.filter((l) => l.qty_open > 0).map((l) => l.eta), ...(hits.length ? [] : rows.map((r) => r.eta))].filter(Boolean) as string[];
    return {
      key: k, part_no: id, description: b.description, sub_assembly: Array.from(new Set(rows.map((r) => r.sub_assembly).filter(Boolean))).join(", ") || null,
      needed, received, state, eta: state === "arrived" ? null : etas.sort().pop() ?? null,
      pos: Array.from(new Set(hits.length ? hits.map((l) => l.po_number) : rows.map((r) => r.po_no).filter(Boolean) as string[])),
    };
  });
}
