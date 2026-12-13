import { cn } from "@/lib/cn";

export type ProfileVisibility = "public" | "private";

const options: { id: ProfileVisibility; title: string; body: string }[] = [
  {
    id: "public",
    title: "Offentlig profil",
    body: "Synlig i sök och på kartan så kunder kan hitta och boka dig, och du kan även ta uppdrag.",
  },
  {
    id: "private",
    title: "Privat profil",
    body: "Dold från sök och kundlistor. Du bläddrar och ansöker själv till uppdrag.",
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
  return (
    <div className="space-y-2" role="radiogroup" aria-label="Profilsynlighet">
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
              "w-full rounded-2xl border px-4 py-3 text-left disabled:opacity-60",
              selected ? "border-[#111111] bg-white ring-2 ring-[#111111]" : "border-[#ECEEF1] bg-white",
            )}
          >
            <span className="block text-[15px] font-semibold">{option.title}</span>
            <span className="mt-1 block text-sm leading-snug text-muted">{option.body}</span>
          </button>
        );
      })}
    </div>
  );
}
