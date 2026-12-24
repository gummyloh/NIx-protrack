import { describe, expect, it } from "vitest";
import { daysUntil, isFieldRole, notFinalisedBySubAssembly, openPos, openTasksFor, PoDelivery, requestorsOf, teamForRole, todayMYT } from "./myWork";
import { Task } from "./types";

const task = (o: Partial<Task>) => ({ id: 1, department: "Mechanical", percent_complete: 0, is_active: true, is_summary: false, scheduled_finish: "2026-12-20", ...o }) as Task;
const po = (o: Partial<PoDelivery>) => ({ po_number: "PO1", supplier: "S", requestor: null, status: "pending", eta: null, ...o }) as PoDelivery;

describe("my work", () => {
  it("uses the Malaysian date", () => {
    expect(todayMYT(new Date("2026-12-23T17:00:00Z"))).toBe("2026-12-24");
    expect(daysUntil("2026-12-29", "2026-12-24")).toBe(5);
    expect(daysUntil("2026-12-20", "2026-12-24")).toBe(-4);
  });
  it("shows a team only its open tasks, earliest due first", () => {
    const r = openTasksFor("software", [
      task({ id: 1 }), task({ id: 2, department: "Debug & Test", scheduled_finish: "2026-12-28" }),
      task({ id: 3, department: "Software/Controls" }), task({ id: 4, department: "Software/Controls", percent_complete: 100 }),
      task({ id: 5, department: "Software/Controls", is_active: false }),
    ]);
    expect(r.map((t) => t.id)).toEqual([3, 2]);
  });
  it("reads requestors however they are typed", () => {
    expect(requestorsOf("HZ & Aiman")).toEqual(["HZ", "AIMAN"]);
    expect(requestorsOf(null)).toEqual([]);
  });
  it("lists open POs by requestor, dated first, balance checks last", () => {
    const all = [po({ po_number: "A", requestor: "hz" }), po({ po_number: "B", requestor: "HZ & Aiman", eta: "2027-03-01" }),
      po({ po_number: "C", requestor: "HZ", status: "delivered" }), po({ po_number: "D", requestor: "HZ", status: "check_balance" }), po({ po_number: "E" })];
    expect(openPos(all, "HZ").map((p) => p.po_number)).toEqual(["B", "A", "D"]);
    expect(openPos(all, null)).toHaveLength(4);
  });
  it("counts unfinished parts and maps roles", () => {
    expect(notFinalisedBySubAssembly([{ sub_assembly: "1", status: "not_finalized" }, { sub_assembly: "2", status: "received" }, { sub_assembly: null, status: "not_finalized" }]))
      .toEqual([{ name: "1", count: 1 }, { name: "No sub-assembly", count: 1 }]);
    expect(teamForRole("wiring")).toBe("assembly");
    expect(teamForRole("electrical")).toBeNull();
    expect(isFieldRole("admin")).toBe(false);
    expect(isFieldRole("software")).toBe(true);
  });
});
