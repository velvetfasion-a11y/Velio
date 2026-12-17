import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { absolute: "Sidan hittades inte · VELIO" },
  robots: { index: false },
};

const base = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");

const chips = [
  { emoji: "🧹", label: "Städning", bg: "#E0F2FE" },
  { emoji: "🌿", label: "Trädgård", bg: "#DCFCE7" },
  { emoji: "🛒", label: "Ärenden", bg: "#FEF9C3" },
  { emoji: "🚗", label: "Körning", bg: "#EDE9FE" },
];

export default function NotFound() {
  return (
    <main className="velio-safe-pad flex min-h-dvh items-center justify-center bg-white px-6 py-12 text-[#111111]">
      <div className="velio-screen-in w-full max-w-sm text-center">
        <p className="font-serif text-[1.4rem] tracking-[0.28em]">VELIO</p>
        <div className="mx-auto mt-8 flex w-fit gap-2" aria-hidden>
          {chips.map((chip, index) => (
            <span
              key={chip.label}
              className="velio-float grid size-12 place-items-center rounded-full text-2xl"
              style={{ background: chip.bg, ["--stagger" as string]: index }}
            >
              {chip.emoji}
            </span>
          ))}
        </div>
        <p className="mt-8 text-[0.8125rem] font-bold tracking-[0.18em] text-[#2563EB]">404</p>
        <h1 className="mt-1 text-[2rem] leading-tight font-extrabold tracking-[-0.03em]">Sidan hittades inte</h1>
        <p className="mt-2 text-[1rem] leading-relaxed text-[#6B7280]">
          Länken kan vara gammal eller felstavad. Hitta hjälp nära dig direkt från startsidan.
        </p>
        <a
          href={`${base}/`}
          className="velio-tap mt-6 flex h-12 w-full items-center justify-center rounded-full bg-[#111111] text-[1rem] font-bold text-white"
        >
          Tillbaka till startsidan
        </a>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {chips.map((chip, index) => (
            <a
              key={chip.label}
              href={`${base}/`}
              style={{ ["--stagger" as string]: index + 2 }}
              className="velio-card-in velio-tap inline-flex h-9 items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-4 text-[0.8125rem] font-semibold"
            >
              <span aria-hidden>{chip.emoji}</span> {chip.label}
            </a>
          ))}
        </div>
      </div>
    </main>
  );
}
