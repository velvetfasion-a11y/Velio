"use client";

import { useEffect, useState } from "react";

type Row = {
  id: string; name: string; total: number; preregistered: number; full: number;
  customers: number; helpers: number; both: number; last7Days: number; last30Days: number;
};
type Data = { total: number; counties: Row[]; unknown: Row };
const columns: { key: keyof Omit<Row, "id" | "name">; label: string }[] = [
  { key: "total", label: "Totalt" },
  { key: "preregistered", label: "Föranmälda" },
  { key: "full", label: "Övriga konton" },
  { key: "customers", label: "Kunder" },
  { key: "helpers", label: "Hjälpare" },
  { key: "both", label: "Båda" },
  { key: "last7Days", label: "7 dagar" },
  { key: "last30Days", label: "30 dagar" },
];

export function CountyRegistrations({ load }: { load: () => Promise<Response> }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    load().then(async (res) => {
      if (!res.ok) throw new Error("Unavailable");
      const value = await res.json();
      if (!value || !Array.isArray(value.counties) || !value.unknown) throw new Error("Invalid data");
      if (alive) setData(value as Data);
    }).catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
    // Load when the users tab opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = data ? [...data.counties, data.unknown].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "sv")) : [];
  return (
    <section className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
      <h2 className="text-base font-semibold text-[#111111]">Registreringar per län{data ? " · " + data.total.toLocaleString("sv-SE") + " totalt" : ""}</h2>
      {error ? <p className="mt-2 text-sm text-[#B91C1C]">Statistiken kunde inte hämtas.</p> :
        !data ? <p className="mt-2 text-sm text-[#6B7280]">Laddar…</p> :
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs text-[#374151]">
            <thead className="border-b border-[#E5E7EB] text-[#6B7280]">
              <tr><th className="py-2 pr-3 font-medium">Län</th>{columns.map((c) => <th key={c.key} className="px-2 py-2 text-right font-medium">{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={"border-b border-[#F3F4F6] " + (r.total ? "font-medium" : "text-[#9CA3AF]")}>
                  <th scope="row" className="py-2 pr-3 font-medium">{r.name}</th>
                  {columns.map((c) => <td key={c.key} className="px-2 py-2 text-right tabular-nums">{r[c.key].toLocaleString("sv-SE")}</td>)}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold text-[#111111]">
                <th scope="row" className="py-2 pr-3">Totalt</th>
                {columns.map((c) => <td key={c.key} className="px-2 py-2 text-right tabular-nums">{rows.reduce((sum, r) => sum + r[c.key], 0).toLocaleString("sv-SE")}</td>)}
              </tr>
            </tfoot>
          </table>
        </div>}
    </section>
  );
}
