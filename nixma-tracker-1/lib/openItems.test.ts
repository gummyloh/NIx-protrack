import { describe, expect, it } from "vitest";
import { countItems, dateFlag, OpenItem, personKey, sortItems } from "./openItems";
import { daysUntil, todayMYT } from "./dates";

const item = (o: Partial<OpenItem>) => ({ id: 1, item_no: 1, action: "x", owner: null, promised_date: null, needed_by: null, status: "open", needed_for: "not_sure", done_on: null, ...o }) as OpenItem;
const T = "2026-12-24";

describe("open list", () => {
  it("uses the Malaysian date", () => {
    expect(todayMYT(new Date("2026-12-23T17:00:00Z"))).toBe(T);
    expect(daysUntil("2026-12-29", T)).toBe(5);
  });
  it("flags dates", () => {
    expect(dateFlag(item({ promised_date: "2026-12-23" }), T)).toBe("late");
    expect(dateFlag(item({ promised_date: T }), T)).toBeNull();
    expect(dateFlag(item({ promised_date: "2026-12-30", needed_by: "2026-12-28" }), T)).toBe("too_late");
    expect(dateFlag(item({ needed_by: "2026-12-20" }), T)).toBe("late");
    expect(dateFlag(item({}), T)).toBe("no_date");
    expect(dateFlag(item({ promised_date: "2026-12-01", status: "done" }), T)).toBeNull();
  });
  it("puts the nearest date first and done last", () => {
    const r = sortItems([item({ id: 1, item_no: 1 }), item({ id: 2, item_no: 2, status: "done", promised_date: "2026-01-01" }), item({ id: 3, item_no: 3, promised_date: "2026-12-30" }), item({ id: 4, item_no: 4, promised_date: "2026-12-20" })], T);
    expect(r.map((i) => i.id)).toEqual([4, 3, 1, 2]);
  });
  it("puts undated FAT work above parts due much later", () => {
    const r = sortItems([item({ id: 1, item_no: 1, promised_date: "2027-01-11" }), item({ id: 2, item_no: 2, needed_for: "fat" }), item({ id: 3, item_no: 3, promised_date: T })], T);
    expect(r.map((i) => i.id)).toEqual([3, 2, 1]);
  });
  it("counts open items only", () => {
    expect(countItems([item({ needed_for: "fat", owner: "HZ" }), item({ promised_date: "2026-12-20" }), item({ status: "done" })], T)).toEqual({ open: 2, late: 1, noDate: 1, noOwner: 1, fat: 1 });
    expect(personKey(" hz ")).toBe("HZ");
  });
});
