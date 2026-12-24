import { describe, expect, it } from "vitest";
import { partRows, readPoList, requestorsOf } from "./poList";

const D = (s: string) => new Date(s + "T00:00:00Z");
const parts = [
  ["Purchases Order", null, null, null, null, null, null, "Received", null, null, null, "Outstanding"],
  ["No.", null, "Date", "Stock Code", "Qty", "UOM", null, "Qty", "UOM", "No.", "Date", "Qty", "UOM", "REMARK"],
  ["-", "Creditor Name : HEXMATIC"],
  [null, "PO2610-038", D("2026-10-21"), "SCH-TM310MM25ECT16U", 1, "UNIT", null, null, null, null, null, 1, "UNIT"],
  [null, "PO2610-038", D("2026-10-21"), "SVL-EPM16DN", 3, "UNIT", null, 1, "UNIT", "IV1", D("2026-10-26"), 0, "UNIT"],
  [null, null, null, null, null, null, null, 2, "UNIT", "IV2", D("2026-11-11")],
  [null, null, null, null, 4, null, null, null, null, null, null, 1],
  [null, "PO2612-095", D("2026-12-23"), "RBSMA5-20", 1, "PC", null, null, null, null, null, 1, "PC"],
  [null, "PO2612-095", D("2026-12-23"), "RBAMA5-20", 1, "PC", null, null, null, null, null, 1, "PC"],
  [null, "PO2612-040", D("2026-12-08"), "AN05-M5", 20, "PCS", null, 6, "PCS", null, D("2026-12-23"), 0, "PCS"],
];
const list = [
  ["Project\n Code", "PO Date", "PO Number", "Supplier Name", "Received\n Date", "Status", "Requestor", "Remarks/Status"],
  ["MH063", D("2026-10-21"), "PO2610-038", "HEXMATIC", null, "pending", "FIRDAUS", "7/12: controller 11/01/2027 & tower light 8/12"],
  ["MH063", D("2026-12-23"), "PO2612-095", "MISUMI", null, "pending", null, "24/12 : RBSMA5-20 - (07/01/2027) ETA & RBAMA5-20 - (30/12/2026) ETA"],
  ["MH063", D("2026-12-08"), "PO2612-040", "VERSANT", null, "delivered", "HZ & Aiman", null],
  ["MH063", D("2026-11-27"), "PO2611-175", "VERTECT", null, "delivered", null, null],
];
const read = () => readPoList([{ name: "MH063 REMARK", rows: parts }, { name: "LUGA", rows: list }]);

describe("procurement's Excel", () => {
  it("reads lines, further deliveries and what is outstanding", () => {
    const r = read();
    expect(r.lines).toHaveLength(5);
    expect(r.lines[1]).toMatchObject({ code: "SVL-EPM16DN", qty: 3, qty_received: 3, qty_open: 0, received_date: "2026-11-11" });
  });
  it("gives each part its own ETA from the remark", () => {
    const eta = Object.fromEntries(read().lines.map((l) => [l.code, l.eta]));
    expect(eta).toMatchObject({ "RBSMA5-20": "2027-01-07", "RBAMA5-20": "2026-12-30", "SCH-TM310MM25ECT16U": "2027-01-11" });
  });
  it("sets PO status from the lines, and lists what looks wrong", () => {
    const r = read();
    expect(r.pos.map((p) => p.status)).toEqual(["check_balance", "pending", "delivered", "delivered"]);
    expect(r.warnings).toEqual(["PO2611-175 has no parts listed", "PO2612-040 AN05-M5: 6 of 20 received, but nothing outstanding"]);
  });
  it("explains a file it can't use", () => {
    expect(() => readPoList([{ name: "x", rows: [["a"]] }])).toThrow(/PO sheet/);
  });
  it("splits requestors", () => expect(requestorsOf("HZ & Aiman")).toEqual(["HZ", "AIMAN"]));
});

describe("BOM with PO status", () => {
  const b = (o: object) => ({ id: 1, part_no: null, drawing_no: null, description: "d", sub_assembly: "120", total_qty: 1, qty: 1, status: "not_finalized", eta: null, po_no: null, ...o }) as never;
  it("matches codes with a supplier prefix and sums a part used twice", () => {
    const r = partRows([b({ id: 1, part_no: "TM310MM25ECT16U" }), b({ id: 2, part_no: "EPM16DN", total_qty: 2 }), b({ id: 3, part_no: "EPM16DN", sub_assembly: "130" }), b({ id: 4, part_no: "MH063-120-999" }), b({ id: 5, part_no: "Z", status: "cancelled" })], read().lines);
    expect(r.map((p) => [p.part_no, p.state, p.needed])).toEqual([["TM310MM25ECT16U", "coming", 1], ["EPM16DN", "arrived", 3], ["MH063-120-999", "not_ordered", 1]]);
    expect(r[0].eta).toBe("2027-01-11");
  });
  it("finds the drawing number in the description, and ignores CAD notes", () => {
    const line = { po_number: "P", uom: null, qty: 1, qty_received: 1, qty_open: 0, received_date: null, eta: null };
    const r = partRows([b({ id: 1, description: "MH063-110-001 STRUCTURE" }), b({ id: 2, part_no: "CJ2B16-75Z(0_0)" }), b({ id: 3, description: "Lock" })], [{ ...line, code: "MH063-110-001" }, { ...line, code: "CJ2B16-75Z" }]);
    expect(r.map((p) => p.state)).toEqual(["arrived", "arrived", "not_ordered"]);
  });
  it("falls back to the BOM's own status when no PO matches", () => {
    expect(partRows([b({ part_no: "Q1", status: "received" })], [])[0].state).toBe("arrived");
    expect(partRows([b({ part_no: "Q2", status: "purchased", eta: "2026-12-30" })], [])[0]).toMatchObject({ state: "coming", eta: "2026-12-30" });
  });
});
