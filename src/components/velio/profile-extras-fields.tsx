"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { cn } from "@/lib/cn";

const COMMON_LANGUAGES = ["Svenska", "Engelska", "Arabiska", "Polska", "Spanska", "Finska"];

export function ProfileExtrasFields({
  selfEmployed,
  onSelfEmployed,
  languages,
  onLanguages,
}: {
  selfEmployed: boolean;
  onSelfEmployed: (next: boolean) => void;
  languages: string[];
  onLanguages: (next: string[]) => void;
}) {
  const [custom, setCustom] = useState("");

  const toggleLang = (lang: string) => {
    if (languages.includes(lang)) {
      onLanguages(languages.filter((item) => item !== lang));
    } else if (languages.length < 10) {
      onLanguages([...languages, lang]);
    }
  };

  const addCustom = () => {
    const clean = custom.trim().slice(0, 40);
    if (!clean || languages.includes(clean) || languages.length >= 10) return;
    onLanguages([...languages, clean]);
    setCustom("");
  };

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-[#ECEEF1] bg-white p-4">
        <label className="flex cursor-pointer items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-[0.9375rem] font-bold text-[#111111]">Jag jobbar för mig själv</span>
            <span className="mt-0.5 block text-[0.8125rem] text-[#6B7280]">
              Visa på din profil att du är din egen chef.
            </span>
          </span>
          <input
            type="checkbox"
            checked={selfEmployed}
            onChange={(e) => onSelfEmployed(e.target.checked)}
            className="size-5 shrink-0 rounded accent-[#111111]"
          />
        </label>
      </div>

      <div className="rounded-2xl border border-[#ECEEF1] bg-white p-4">
        <p className="text-[0.9375rem] font-bold text-[#111111]">Språk du talar</p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {COMMON_LANGUAGES.map((lang) => {
            const on = languages.includes(lang);
            return (
              <button
                key={lang}
                type="button"
                aria-pressed={on}
                onClick={() => toggleLang(lang)}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-[0.8125rem] font-semibold transition-colors",
                  on ? "border-[#111111] bg-[#111111] text-white" : "border-[#E5E7EB] bg-white text-[#111111]",
                )}
              >
                {lang}
              </button>
            );
          })}
          {languages
            .filter((lang) => !COMMON_LANGUAGES.includes(lang))
            .map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => toggleLang(lang)}
                className="inline-flex items-center gap-1 rounded-full border border-[#111111] bg-[#111111] px-3 py-1.5 text-[0.8125rem] font-semibold text-white"
              >
                <span>{lang}</span>
                <X className="size-3" />
              </button>
            ))}
        </div>
        {languages.length < 10 ? (
          <div className="mt-2.5 flex gap-2">
            <input
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addCustom();
                }
              }}
              placeholder="Lägg till annat språk"
              className="min-w-0 flex-1 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-[0.875rem] outline-none"
            />
            <button
              type="button"
              onClick={addCustom}
              aria-label="Lägg till språk"
              className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#111111] text-white"
            >
              <Plus className="size-4" />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
