import { cn } from "@/lib/cn";
import { servicePriceType, type ServicePriceType } from "@/lib/velio/price";

const options: { id: ServicePriceType; label: string }[] = [
  { id: "fixed", label: "Fastpris" },
  { id: "hourly", label: "Timpris" },
];

/** Compact Fastpris | Timpris pill. No caption — the unit next to the price says the rest. */
export function PriceModelToggle({
  value,
  onChange,
  name,
}: {
  value: ServicePriceType | undefined;
  onChange: (next: ServicePriceType) => void;
  name: string;
}) {
  const selected = servicePriceType(value);
  return (
    <div role="radiogroup" aria-label={`Pris för ${name}`} className="grid shrink-0 grid-cols-2 rounded-full bg-[#F3F4F6] p-0.5">
      {options.map((option) => {
        const on = selected === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(option.id)}
            className={cn(
              "h-7 rounded-full px-2 text-[0.8125rem] leading-none font-semibold whitespace-nowrap transition-colors",
              on ? "bg-[#111111] text-white" : "text-[#6B7280]",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
