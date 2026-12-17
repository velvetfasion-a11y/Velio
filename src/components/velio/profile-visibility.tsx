import { useId } from "react";
import { cn } from "@/lib/cn";

export type ProfileVisibility = "public" | "private";

const options: { id: ProfileVisibility; label: string; caption: string }[] = [
  {
    id: "public",
    label: "Offentlig",
    caption: "Syns för kunder och kan ta uppdrag.",
  },
  {
    id: "private",
    label: "Privat",
    caption: "Dold i sök — du väljer själv uppdrag.",
  },
];

export function ProfileVisibilityChoice({
  value,
  onChange,
  disabled = false,
}: {
  value: ProfileVisibility;
  onChange: (value: ProfileVisibility) => void;
  disabled?: boolean;
}) {
  const labelId = useId();
  const active = options.find((option) => option.id === value) ?? options[0];
  return (
    <div>
      <div className="flex items-center gap-3">
        <span id={labelId} className="shrink-0 text-[0.8125rem] font-semibold text-[#374151]">
          Synlighet
        </span>
        <div role="radiogroup" aria-labelledby={labelId} className="grid min-w-0 flex-1 grid-cols-2 rounded-full bg-[#F3F4F6] p-0.5">
          {options.map((option) => {
            const selected = value === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => onChange(option.id)}
                className={cn(
                  "h-8 rounded-full text-[0.8125rem] font-semibold transition-colors disabled:opacity-60",
                  selected ? "bg-white text-[#111111] shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-[#6B7280]",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
      <p className="mt-1.5 text-[0.8125rem] leading-snug text-[#6B7280]">{active.caption}</p>
    </div>
  );
}
