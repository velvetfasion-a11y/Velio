import type { ReactNode } from "react";
import { ArrowLeft, Bell, ChevronDown, MapPin } from "lucide-react";
import { cn } from "@/lib/cn";
import { useVelio } from "@/lib/velio/store";
import { shortPlaceLabel } from "@/lib/velio/geo";

export function PlaceLink({ tone = "cream", compact = false }: { tone?: "cream" | "glass" | "home"; compact?: boolean }) {
  const locationOn = useVelio((state) => state.locationOn);
  const locationBusy = useVelio((state) => state.locationBusy);
  const userLocation = useVelio((state) => state.userLocation);
  const addresses = useVelio((state) => state.addresses);
  const activeAddressId = useVelio((state) => state.activeAddressId);
  const placeChoice = useVelio((state) => state.placeChoice);
  const glass = tone === "glass";
  const gps = placeChoice === "gps" || (placeChoice == null && userLocation?.accuracy != null);
  const active = addresses.find((item) => item.id === activeAddressId);
  const street = active?.line.split(",")[0]?.trim();
  const placeLabel = locationBusy
    ? "Hämtar…"
    : active
      ? active.label?.trim() || street || active.line
      : locationOn
        ? shortPlaceLabel(userLocation?.label, gps) || "Plats delad"
        : "Lägg till plats";

  const openSheet = useVelio((state) => state.sheet);
  const sheetParked = useVelio((state) => state.sheetParked);
  // A parked sheet is hidden behind the addresses screen, so the header behaves as if no sheet is open.
  const sheet = sheetParked ? null : openSheet;
  const openAddressSheet = useVelio((state) => state.openAddressSheet);
  if (sheet === "onboard" || sheet === "helper-status" || sheet === "job") return null;

  const onPlaceClick = () => {
    openAddressSheet();
  };

  if (tone === "home") {
    return (
      <button type="button" aria-label={placeLabel} onClick={onPlaceClick} className="velio-tap vh-home-place max-w-full whitespace-nowrap">
        <MapPin className="vh-home-pin" strokeWidth={1.7} aria-hidden="true" />
        <span className="velio-clip-safe velio-place-oneline truncate">{placeLabel}</span>
        <ChevronDown className="vh-home-chevron" strokeWidth={1.8} aria-hidden="true" />
      </button>
    );
  }

  return (
    <button
      type="button"
      aria-label={placeLabel}
      onClick={onPlaceClick}
      className={cn(
        compact
          ? "velio-tap inline-flex h-10 max-w-[calc(100%-0.375rem)] items-center gap-1 rounded-full px-1.5 py-1 text-left text-[0.6875rem] leading-[1.35] font-medium"
          : "inline-flex min-h-11 max-w-[min(18rem,100%)] items-center truncate rounded-full border border-[#B8AEA4] px-3.5 py-1 text-left text-[1rem] leading-[1.35] font-medium",
        compact ? (glass ? "glass-dark text-paper" : "bg-white text-ink shadow-[0_1px_2px_rgba(17,17,17,0.06)]") : glass ? "glass-dark text-paper" : "bg-white text-ink",
        !compact && locationOn && (glass ? "text-ok-inverse" : "text-ok"),
      )}
    >
      {compact ? <MapPin className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" /> : null}
      <span className="velio-clip-safe velio-place-oneline truncate">{placeLabel}</span>
    </button>
  );
}

/**
 * The one VELIO wordmark, identical to the customer Hem wordmark (spaced Cormorant Garamond serif,
 * 1.6rem, 0.2em tracking, deep green). Every header that shows VELIO uses this component.
 */
export function VelioWordmark({ onClick, onDark = false, className }: { onClick?: () => void; onDark?: boolean; className?: string }) {
  const cls = cn("velio-wordmark", onDark && "velio-wordmark-on-dark", className);
  if (!onClick) return <span className={cls}>VELIO</span>;
  return (
    <button type="button" onClick={onClick} className={cls}>
      VELIO
    </button>
  );
}

export function AppHeader({ tone = "cream", onBack, leftSlot }: { tone?: "cream" | "glass" | "home"; onBack?: () => void; leftSlot?: ReactNode }) {
  const go = useVelio((state) => state.go);
  const goBack = useVelio((state) => state.goBack);
  const closeSheet = useVelio((state) => state.closeSheet);
  const openSheet = useVelio((state) => state.sheet);
  const sheetParked = useVelio((state) => state.sheetParked);
  // A parked sheet is hidden behind the addresses screen, so the header behaves as if no sheet is open.
  const sheet = sheetParked ? null : openSheet;
  const unread = useVelio((state) => state.appNotifications.reduce((count, item) => count + (item.read ? 0 : 1), 0));
  const screen = useVelio((state) => state.screen);
  const accountMode = useVelio((state) => state.accountMode);
  // Main tabs (Hem, Meddelanden, Profil) never show a back arrow: there is nowhere to go back to.
  const atRoot = (screen === "home" || screen === "inbox" || screen === "profile") && !sheet && !onBack;
  const glass = tone === "glass";
  // The place chip belongs on the home and search screens; on account pages it just floats above the title.
  // The address chip only where an address matters: finding help as a customer.
  const hidePlace = accountMode === "business" || Boolean(onBack) || !["home", "search", "service"].includes(screen);

  const back = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (sheet) {
      closeSheet();
      return;
    }
    goBack();
  };

  return (
    <div className={tone === "home" ? "px-4 pt-3 pb-1 vh-home-header" : "px-4 pt-3 pb-1"}>
      {hidePlace || atRoot ? null : <PlaceLink tone={tone} />}
      <div className={cn("relative grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center", hidePlace || atRoot ? "" : "mt-1")}>
        {atRoot && leftSlot ? (
          <div className="velio-header-place-slot w-full min-w-0 justify-self-start">
            {leftSlot}
          </div>
        ) : atRoot && !hidePlace ? (
          <div className="velio-header-place-slot w-full min-w-0 justify-self-start">
            <PlaceLink tone={tone} compact />
          </div>
        ) : (
        <button
          type="button"
          aria-label="Tillbaka"
          aria-hidden={atRoot || undefined}
          tabIndex={atRoot ? -1 : undefined}
          onClick={back}
          className={cn(
            "grid size-11 place-items-center justify-self-start rounded-full",
            atRoot && "invisible",
            glass ? "glass-dark text-paper" : "text-ink",
          )}
        >
          <ArrowLeft className="size-5" strokeWidth={1.8} />
        </button>
        )}

        <VelioWordmark
          onClick={() => {
            if (sheet === "onboard" || sheet === "helper-status" || sheet === "job") return;
            go("home");
          }}
          onDark={glass}
          className="justify-self-center"
        />

        <button
          type="button"
          aria-label="Notiser"
          onClick={() => go("notifications")}
          className={cn(
            "relative grid size-11 place-items-center justify-self-end rounded-full",
            glass ? "glass-dark text-paper" : "text-ink",
          )}
        >
          <Bell className="size-[1.15rem]" strokeWidth={1.8} />
          {unread > 0 ? (
            <span
              aria-label={`${unread} olästa notiser`}
              className="absolute -top-0.5 -right-0.5 grid h-[1.15rem] min-w-[1.15rem] place-items-center rounded-full bg-[#0052FF] px-1 text-[0.6875rem] leading-none font-bold text-white ring-2 ring-white/80"
            >
              {unread > 99 ? "99+" : unread}
            </span>
          ) : null}
        </button>
      </div>
    </div>
  );
}
