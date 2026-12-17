import { ArrowLeft, Bell } from "lucide-react";
import { cn } from "@/lib/cn";
import { useVelio } from "@/lib/velio/store";

export function PlaceLink({ tone = "cream" }: { tone?: "cream" | "glass" }) {
  const locationOn = useVelio((state) => state.locationOn);
  const locationBusy = useVelio((state) => state.locationBusy);
  const userLocation = useVelio((state) => state.userLocation);
  const addresses = useVelio((state) => state.addresses);
  const activeAddressId = useVelio((state) => state.activeAddressId);
  const glass = tone === "glass";
  const active = addresses.find((item) => item.id === activeAddressId);
  const street = active?.line.split(",")[0]?.trim();
  const placeLabel = locationBusy
    ? "Hämtar…"
    : active
      ? `${active.label} · ${street || active.line}`
      : locationOn
        ? userLocation?.label || "Plats delad"
        : "Välj adress";

  const openSheet = useVelio((state) => state.sheet);
  const sheetParked = useVelio((state) => state.sheetParked);
  // A parked sheet is hidden behind the addresses screen, so the header behaves as if no sheet is open.
  const sheet = sheetParked ? null : openSheet;
  const openAddressSheet = useVelio((state) => state.openAddressSheet);
  if (sheet === "onboard" || sheet === "job") return null;

  const onPlaceClick = () => {
    openAddressSheet();
  };

  return (
    <button
      type="button"
      aria-label={placeLabel}
      onClick={onPlaceClick}
      className={cn(
        "inline-flex min-h-11 max-w-[18rem] items-center truncate rounded-full border border-[#B8AEA4] px-3.5 text-left text-[1rem] leading-none font-medium",
        glass ? "glass-dark text-paper" : "bg-white text-ink",
        locationOn && (glass ? "text-[#d7f5df]" : "text-ok"),
      )}
    >
      {placeLabel}
    </button>
  );
}

export function AppHeader({ tone = "cream", onBack }: { tone?: "cream" | "glass"; onBack?: () => void }) {
  const go = useVelio((state) => state.go);
  const goBack = useVelio((state) => state.goBack);
  const closeSheet = useVelio((state) => state.closeSheet);
  const openSheet = useVelio((state) => state.sheet);
  const sheetParked = useVelio((state) => state.sheetParked);
  // A parked sheet is hidden behind the addresses screen, so the header behaves as if no sheet is open.
  const sheet = sheetParked ? null : openSheet;
  const unread = useVelio((state) => state.appNotifications.some((item) => !item.read));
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
    <div className="px-4 pt-3 pb-1">
      {hidePlace ? null : <PlaceLink tone={tone} />}
      <div className="mt-1 grid grid-cols-[2.75rem_1fr_2.75rem] items-center">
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

        <button
          type="button"
          onClick={() => {
            if (sheet === "onboard" || sheet === "job") return;
            go("home");
          }}
          className={cn(
            "justify-self-center text-center font-serif text-[1.7rem] leading-none font-medium tracking-[0.28em]",
            glass && "text-paper",
          )}
        >
          VELIO
        </button>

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
          {unread ? <span className="absolute top-1 right-1 size-1.5 rounded-full bg-gold" /> : null}
        </button>
      </div>
    </div>
  );
}
