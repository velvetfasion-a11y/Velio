import type { ReactNode } from "react";
import { ArrowLeft, Bell, CheckCircle2, CircleX, ClipboardList, Info } from "lucide-react";
import { ownBusiness, useVelio, type AppNotification } from "@/lib/velio/store";
import { openJobAlertSettings } from "@/lib/velio/job-alert-prefs";
import { PlaceLink } from "@/components/velio/header";
import { cn } from "@/lib/cn";
import { Btn } from "@/components/velio/ui";
import { StaleMissionNotificationAction } from "@/components/velio/refresh-mission";
import { resolveNotification } from "@/lib/velio/notification-route";
import { openNotification } from "@/lib/velio/notification-nav";
import { isTaxNoteId } from "@/lib/velio/tax-notice";
import { openTaxGuide } from "@/components/velio/tax-notice";

function iconFor(kind: AppNotification["kind"]) {
  if (kind === "booking_accepted") return CheckCircle2;
  if (kind === "booking_declined") return CircleX;
  if (kind === "booking_requested" || kind === "booking_done") return ClipboardList;
  return Info;
}

function toneFor(kind: AppNotification["kind"]) {
  if (kind === "booking_accepted") return "text-ok";
  if (kind === "booking_declined") return "text-red-800";
  return "text-bronze";
}

function NotificationContent({ onOpen, children }: { onOpen: (() => void) | null; children: ReactNode }) {
  return onOpen ? (
    <div
      role="button"
      tabIndex={0}
      className="cursor-pointer"
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      {children}
    </div>
  ) : <>{children}</>;
}

function timeLabel(iso: string) {
  try {
    return new Date(iso).toLocaleString("sv-SE", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function NotificationsScreen() {
  const goBack = useVelio((state) => state.goBack);
  const notes = useVelio((state) => state.appNotifications);
  const markNotificationRead = useVelio((state) => state.markNotificationRead);
  const openBookingFromNotification = useVelio((state) => state.openBookingFromNotification);
  const helper = useVelio((state) => Boolean(state.loggedIn && ownBusiness({ accountId: state.accountId, directory: state.directory, loggedIn: state.loggedIn })));

  const sorted = [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="bg-cream">
      <div className="px-4 pt-3">
        <PlaceLink />
        <div className="mt-1 flex items-center gap-2">
        <button type="button" aria-label="Tillbaka" onClick={goBack} className="grid size-10 place-items-center">
          <ArrowLeft className="size-5" />
        </button>
        <h1 className="flex-1 text-center font-serif text-[1.7rem] leading-none font-medium tracking-[0.08em]">
          Notiser{notes.some((note) => !note.read) ? <span className="ml-2 align-middle font-sans text-[0.9rem] tracking-normal text-muted">{notes.filter((note) => !note.read).length} olästa</span> : null}
        </h1>
        <span className="grid size-10 place-items-center" aria-hidden="true">
          <Bell className="size-5 text-muted" />
        </span>
        </div>
      </div>

      <div className="px-4 pt-2 pb-8">
        {helper ? (
          <button
            type="button"
            onClick={() => openJobAlertSettings()}
            className="mb-3 flex w-full items-center justify-between rounded-[1.35rem] border border-line bg-paper px-4 py-3.5 text-left"
          >
            <span>
              <span className="block text-[1rem] font-semibold">Notisinställningar</span>
              <span className="mt-0.5 block text-[0.9rem] text-muted">Välj vilka uppdragsnotiser du får.</span>
            </span>
            <span className="text-[1rem] font-semibold">Ändra</span>
          </button>
        ) : null}
        {sorted.length === 0 ? <p className="text-[1rem] text-muted">Inga notiser ännu.</p> : null}
        <div className="space-y-3">
          {sorted.map((note) => {
            const Icon = iconFor(note.kind);
            const destination = resolveNotification(note);
            const accountId = useVelio.getState().accountId;
            const taxNote = isTaxNoteId(note.id);
            const openNote = taxNote
              ? () => {
                  markNotificationRead(note.id);
                  openTaxGuide(Number(note.id.slice("tax-notice-".length)) || undefined);
                }
              : destination && accountId && !note.bookingId
              ? () => {
                  markNotificationRead(note.id);
                  openNotification(accountId, note, note.id);
                }
              : null;
            return (
              <article
                key={note.id}
                className={cn(
                  "rounded-[1.35rem] border border-line px-4 py-3.5",
                  note.read ? "bg-paper/40" : "bg-paper",
                )}
              >
                <div className="flex items-start gap-3">
                  <span className={cn("mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-sand", toneFor(note.kind))}>
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <NotificationContent onOpen={openNote}>
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="font-semibold leading-snug">{note.title}</h2>
                      {!note.read ? <span className="mt-1 size-2 shrink-0 rounded-full bg-gold" aria-label="Oläst" /> : null}
                    </div>
                    <p className="mt-1 text-[1rem] leading-relaxed text-muted">{note.body}</p>
                    <p className="mt-1.5 text-[0.8125rem] text-muted">{timeLabel(note.createdAt)}</p>
                    </NotificationContent>
                    {taxNote ? (
                      <button
                        type="button"
                        onClick={openNote ?? undefined}
                        className="mt-3 inline-flex min-h-10 items-center rounded-full border-2 border-[#1F3D2B] px-4 text-[0.9375rem] leading-[1.3] font-bold text-[#1F3D2B]"
                      >
                        Visa hur jag deklarerar
                      </button>
                    ) : null}
                    {note.id.startsWith("mission-stale-") && note.jobId ? (
                      <StaleMissionNotificationAction jobId={note.jobId} onDone={() => markNotificationRead(note.id)} />
                    ) : null}
                    {openNote && !taxNote ? (
                      <button type="button" onClick={openNote} className="mt-3 mr-4 text-[1rem] font-semibold">
                        {destination?.type === "mission" ? "Visa uppdrag" : "Öppna"}
                      </button>
                    ) : null}
                    {note.bookingId ? (
                      <Btn
                        className="mt-3 py-2.5 text-[1rem]"
                        onClick={() => {
                          markNotificationRead(note.id);
                          openBookingFromNotification(note.bookingId!);
                        }}
                      >
                        Gå till bokningen
                      </Btn>
                    ) : (
                      <button
                        type="button"
                        className="mt-3 text-[1rem] font-semibold"
                        onClick={() => markNotificationRead(note.id)}
                      >
                        Markera som läst
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
