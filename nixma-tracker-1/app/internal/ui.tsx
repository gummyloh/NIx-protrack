"use client";

import { ReactNode, useEffect, useRef, useState } from "react";
import { daysUntil, shortDate } from "@/lib/dates";

/** Light per-device memory for filters; safe if storage is blocked. */
export const recall = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
export const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* not essential */ } };

export type Message = { ok: boolean; text: string } | null;

export function Toast({ message, onClose }: { message: Message; onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  // A confirmation goes away by itself; an error stays until it's closed.
  useEffect(() => {
    if (!message?.ok) return;
    const t = setTimeout(() => close.current(), 4000);
    return () => clearTimeout(t);
  }, [message]);
  if (!message) return null;
  return (
    <div role={message.ok ? "status" : "alert"}
      className={`fixed inset-x-4 bottom-4 md:left-auto md:right-6 md:w-96 z-50 flex items-start justify-between gap-3 rounded-lg px-4 py-3 text-sm text-white shadow-lg ${message.ok ? "bg-[var(--ink)]" : "bg-red-700"}`}>
      <span className="break-words min-w-0">{message.text}</span>
      <button onClick={onClose} className="shrink-0 underline">Close</button>
    </div>
  );
}

export function DateChip({ date, today, prefix = "", done = false }: { date: string | null; today: string; prefix?: string; done?: boolean }) {
  if (!date) return <span className="shrink-0 whitespace-nowrap text-xs text-[var(--ink)]/60">No date</span>;
  const d = daysUntil(date, today);
  const label = prefix ? `${prefix} ` : "";
  const [text, cls] =
    done ? [shortDate(date), "bg-slate-100 text-slate-700"]
    : d < 0 ? [`${-d} day${d === -1 ? "" : "s"} late`, "bg-red-100 text-red-800"]
    : d === 0 ? [`${label}today`, "bg-[#fdecc8] text-[#6b4300]"]
    : [`${label}${shortDate(date)}`, d <= 3 ? "bg-[#fdecc8] text-[#6b4300]" : "bg-slate-100 text-slate-700"];
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{text}</span>;
}

export function Section({ title, count, note, children }: { title: string; count?: number; note?: ReactNode; children: ReactNode }) {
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

export const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--ink)]/60">{children}</p>;

/** A row of filter buttons where one is on. */
export function Pills<T extends string>({ label, options, value, onChange }: {
  label: string; options: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} aria-pressed={value === o.id} onClick={() => onChange(o.id)}
          className={`min-h-[40px] rounded-full border px-4 text-sm ${value === o.id ? "bg-[var(--ink)] text-white border-[var(--ink)]" : "bg-white border-[var(--line)]"}`}>
          {o.label}{o.count !== undefined && <span className="ml-1.5 opacity-70 font-mono-num">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Shows the first few rows, with a button for the rest. */
export function Capped<T>({ rows, first, render }: { rows: T[]; first: number; render: (r: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="panel divide-y divide-[var(--line)]">{(all ? rows : rows.slice(0, first)).map(render)}</ul>
      {rows.length > first && (
        <button onClick={() => setAll(!all)} className="mt-2 min-h-[44px] text-sm font-medium underline underline-offset-4">
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </>
  );
}

export const inputCls = "field mt-1 w-full min-h-[44px] px-3 text-base md:text-sm";
