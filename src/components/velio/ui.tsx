import { useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { ArrowLeft, Building2, Camera, Lock, Pencil, Plus, ShieldCheck, Star, UserRound } from "lucide-react";
import { cn } from "@/lib/cn";
import { initialsOf, publicDisplayName, ratingLabel } from "@/lib/velio/data";
import { useVelio } from "@/lib/velio/store";
import { AvatarCropModal } from "@/components/velio/avatar-crop-modal";

export function Btn({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "bank" }) {
  return (
    <button
      type={type}
      className={cn(
        "velio-tap flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-4 py-3.5 text-[1.0625rem] font-semibold disabled:opacity-40",
        variant === "primary" && "bg-brown text-paper shadow-soft",
        variant === "secondary" && "border border-line bg-paper text-ink",
        variant === "bank" && "bg-bank text-paper",
        className,
      )}
      {...props}
    />
  );
}

export function SellerBadge({ sellerKind, className }: { sellerKind?: "company" | "private"; className?: string }) {
  const isCompany = sellerKind === "company";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[0.75rem] leading-tight font-semibold",
        isCompany ? "bg-[#111111] text-white" : "bg-[#F3F4F6] text-[#374151]",
        className,
      )}
    >
      {isCompany ? <Building2 className="size-3 shrink-0" aria-hidden="true" /> : <UserRound className="size-3 shrink-0" aria-hidden="true" />}
      {isCompany ? "Företag" : "Privatperson"}
    </span>
  );
}

/** Solid warm-yellow pill. This is the exact "Starta BankID" button. */
export const identityPrimaryButtonClass = "h-12 w-full rounded-full bg-[#F7C948] text-[1rem] font-semibold text-[#1a1a1a]";

/** White bordered pill, so a screen has only one yellow identity action. */
export const identitySecondaryButtonClass = "h-12 w-full rounded-full border border-line bg-white text-[1rem] font-semibold text-[#1a1a1a]";

export function Avatar({ text, large = false }: { text: string; large?: boolean }) {
  return (
    <div
      className={cn(
        "grid shrink-0 place-items-center bg-soft font-semibold text-ink",
        large ? "size-20 rounded-3xl text-2xl" : "size-12 rounded-xl text-[1rem]",
      )}
    >
      {text}
    </div>
  );
}

export function ProfilePhoto({ large = false, prompt = false }: { large?: boolean; prompt?: boolean }) {
  const profile = useVelio((state) => state.profile);
  const setAvatar = useVelio((state) => state.setAvatar);
  const inputRef = useRef<HTMLInputElement>(null);
  // The picked file waits here until the cropper saves or cancels.
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);
  const initials = initialsOf(publicDisplayName(profile.name) || "V") || "V";
  const hasPhoto = Boolean(profile.avatar);

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-label={hasPhoto ? "Byt profilbild" : "Lägg upp profilbild"}
        onClick={() => inputRef.current?.click()}
        className={cn(
          "grid place-items-center overflow-hidden rounded-full bg-[#111111] font-sans font-bold text-white",
          large ? "size-[6.6rem] text-3xl ring-[3px] ring-white" : "size-14 text-lg",
        )}
      >
        {profile.avatar ? <img src={profile.avatar} alt="" className="h-full w-full object-cover" /> : prompt ? <Camera className={large ? "size-8" : "size-5"} /> : initials}
      </button>
      <span className="pointer-events-none absolute right-0 bottom-0 grid size-7 place-items-center rounded-full bg-white shadow">
        {prompt && !hasPhoto ? <Plus className="size-3.5" /> : <Pencil className="size-3.5" />}
      </span>
      <input
        ref={inputRef}
        data-profile-photo-input=""
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setPendingPhoto(file);
        }}
      />
      {pendingPhoto ? (
        <AvatarCropModal
          file={pendingPhoto}
          onCancel={() => {
            setPendingPhoto(null);
            if (inputRef.current) inputRef.current.value = "";
          }}
          onSave={(avatar) => {
            setPendingPhoto(null);
            if (inputRef.current) inputRef.current.value = "";
            setAvatar(avatar);
          }}
        />
      ) : null}
    </div>
  );
}

export function Stars({ value }: { value: number }) {
  const filled = Math.round(value);
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} av 5`}>
      {Array.from({ length: 5 }, (_, index) => (
        <Star
          key={index}
          className={cn("size-3.5 text-gold", index < filled ? "fill-gold" : "fill-transparent")}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

export function Field({
  label,
  ...props
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="mb-4 block">
      <span className="mb-1.5 block text-[1rem] font-medium">{label}</span>
      <input
        className="w-full rounded-2xl border border-line bg-paper px-3.5 py-3 text-[1.0625rem] outline-none focus:border-brown"
        {...props}
      />
    </label>
  );
}

export function BackButton({ onClick, label = "Tillbaka" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="velio-tap grid size-10 place-items-center rounded-full text-ink active:bg-soft"
    >
      <ArrowLeft className="size-5" />
    </button>
  );
}

export function ScreenHeader({ title, onBack }: { title: string; onBack?: () => void }) {
  return (
    <div className="mb-5 flex items-center gap-2">
      {onBack ? <BackButton onClick={onBack} /> : null}
      <h2 className="ios-section text-xl">{title}</h2>
    </div>
  );
}

export function FullScreen({
  title,
  onBack,
  children,
  footer,
}: {
  title?: string;
  onBack: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="velio-screen-in absolute inset-0 z-30 flex flex-col bg-cream">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <BackButton onClick={onBack} />
        {title ? <h2 className="font-display text-lg font-semibold">{title}</h2> : <span className="sr-only">Stäng</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {footer ? <div className="border-t border-line px-5 py-4">{footer}</div> : null}
    </div>
  );
}

export function BottomSheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="velio-backdrop-in absolute inset-0 z-40 flex flex-col justify-end bg-ink/35 backdrop-blur-[2px]" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="velio-sheet-up max-h-[86%] overflow-y-auto rounded-t-[1.75rem] bg-paper px-5 pt-3 pb-8 shadow-soft lg:mx-auto lg:mb-6 lg:w-full lg:max-w-lg lg:rounded-[1.75rem]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-line" />
        <h2 className="ios-section mb-4 text-xl">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Toast() {
  const toast = useVelio((state) => state.toast);
  if (!toast) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[calc(var(--velio-safe-top)+0.75rem)] z-50 flex justify-center px-6">
      <div
        role="status"
        aria-live="polite"
        className="toast-in max-w-full rounded-full bg-ink px-4 py-2.5 text-center text-[1rem] text-paper shadow-soft"
      >
        {toast}
      </div>
    </div>
  );
}

export function TrustNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-2 rounded-2xl bg-sand px-3 py-3 text-[1rem] leading-snug text-ink">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brown" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

export function SecurePayNote() {
  return (
    <p className="flex items-center gap-2 text-[0.8125rem] leading-snug text-muted">
      <Lock className="size-3.5 shrink-0 text-brown" aria-hidden="true" />
      Säker betalning via Stripe.
    </p>
  );
}

export function StepProgress({ step, total, label }: { step: number; total: number; label: string }) {
  const width = `${Math.max(8, Math.round((step / total) * 100))}%`;
  return (
    <div className="mb-4">
      <div className="mb-2 flex items-center justify-between text-[0.8125rem] font-medium text-muted">
        <span>
          Steg {step} av {total}
        </span>
        <span>{label}</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <div className="velio-progress h-full rounded-full bg-brown" style={{ width }} />
      </div>
    </div>
  );
}

export function MenuRow({
  icon,
  label,
  hint,
  onClick,
  danger = false,
}: {
  icon: ReactNode;
  label: ReactNode;
  hint?: ReactNode;
  onClick?: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "velio-tap flex w-full items-center gap-3 border-b border-line px-1 py-4 text-left text-[1.0625rem] last:border-b-0",
        danger && "text-ink",
      )}
    >
      <span className="grid w-6 place-items-center text-ink">{icon}</span>
      <span className="min-w-0 flex-1">{label}</span>
      {hint ?? <span className="text-[1rem] text-muted">›</span>}
    </button>
  );
}

/** Rating, or a clean "Ny" pill for helpers who have no reviews yet (never "0,0 (0)"). */
export function RatingOrNew({ rating, reviews, className, showCount = true }: { rating: number; reviews: number; className?: string; showCount?: boolean }) {
  if (!reviews || !rating) {
    return <span className={cn("inline-flex items-center rounded-full bg-[#EDF2FF] px-2 py-0.5 text-[0.8125rem] font-bold text-[#0052FF]", className)}>Ny</span>;
  }
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <Star className="size-3.5 fill-gold text-gold" aria-hidden="true" />
      {ratingLabel(rating)}
      {showCount ? <span className="text-muted">({reviews})</span> : null}
    </span>
  );
}


export const GOLD_CARD_CLASS =
  "ring-2 ring-[#D4AF37] shadow-[0_0_0_1px_rgba(212,175,55,0.22),0_4px_14px_rgba(212,175,55,0.18)]";

export const HIRING_COMPANY_CARD_CLASS =
  "border-[#FACC15] bg-[#FEFCE8]";

export function GoldBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full bg-gradient-to-r from-[#9A6B13] via-[#D4AF37] to-[#9A6B13] font-bold text-white shadow-xs",
        compact ? "px-2 py-0.5 text-[0.6875rem]" : "px-2.5 py-0.5 text-[0.75rem]",
      )}
    >
      <span aria-hidden="true">★</span>
      <span>Guldram</span>
    </span>
  );
}

export function HiringCompanyBadge({ label = "Företag", compact = false }: { label?: string; compact?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border border-[#FACC15] bg-[#FEF08A] font-semibold text-[#713F12]",
        compact ? "px-2 py-0.5 text-[0.6875rem]" : "px-2.5 py-0.5 text-[0.75rem]",
      )}
    >
      <span>{label}</span>
    </span>
  );
}

export function SelfEmployedBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border border-[#E5E7EB] bg-[#F8FAFC] font-medium text-[#334155]",
        compact ? "px-2 py-0.5 text-[0.6875rem]" : "px-2.5 py-0.5 text-[0.75rem]",
      )}
    >
      <span>Jag jobbar för mig själv</span>
    </span>
  );
}

export function ActiveMark({ label, recent = true }: { label: string | null; recent?: boolean }) {
  if (!label) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-[0.75rem] font-medium text-[#4B5563]">
      <span
        className={cn("size-2 shrink-0 rounded-full", recent ? "bg-emerald-500" : "bg-neutral-300")}
        aria-hidden="true"
      />
      <span>{label}</span>
    </span>
  );
}
