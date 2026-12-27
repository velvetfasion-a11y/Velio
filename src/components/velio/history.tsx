import { useEffect, useRef, useState } from "react";
import { kr, serviceById, services, type ServiceId } from "@/lib/velio/data";
import { useVelio, bookingStatusLabel, type Booking, type VelioInvoice } from "@/lib/velio/store";
import { downloadInvoicePdf } from "@/lib/invoices";
import { AppHeader } from "@/components/velio/header";
import { cn } from "@/lib/cn";
import { safeError } from "@/lib/velio/safe-error";

const again = services.filter((service) => ["el", "stad", "trad", "rep", "sak"].includes(service.id)).map((service) => ({
  id: service.id as ServiceId,
  label: service.name,
  image: service.imageThumb,
}));

export function HistoryScreen() {
  const bookings = useVelio((state) => state.bookings);
  const invoices = useVelio((state) => state.invoices);
  const openReceipt = useVelio((state) => state.openReceipt);
  const rebook = useVelio((state) => state.rebook);
  const openService = useVelio((state) => state.openService);
  const scroller = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState({ left: 0, width: 0.42 });

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const width = el.scrollWidth ? Math.min(1, el.clientWidth / el.scrollWidth) : 1;
    const left = max > 0 ? (el.scrollLeft / max) * (1 - width) : 0;
    setThumb({ left, width });
  };

  useEffect(() => {
    onScroll();
  }, []);

  return (
    <div className="bg-cream">
      <AppHeader />
      <div className="px-4 pt-5">
        <h1 className="font-serif text-[2.1rem] leading-none font-medium">Historik</h1>
        {invoices.length ? (
          <div className="mt-4 space-y-3">
            <h2 className="text-[1rem] font-semibold text-muted">Kvitton</h2>
            {invoices.map((invoice) => (
              <InvoiceRow key={invoice.id} invoice={invoice} />
            ))}
          </div>
        ) : null}
        <div className="mt-4 space-y-3">
          {bookings.length === 0 ? <p className="text-[1rem] text-muted">Inga bokningar ännu.</p> : null}
          {bookings.map((booking) => (
            <HistoryCard key={booking.id} booking={booking} onOpen={() => openReceipt(booking.id)} onRebook={() => rebook(booking.id)} />
          ))}
        </div>

        <h2 className="mt-8 font-serif text-[1.75rem] leading-none font-medium">Boka igen</h2>
        <div ref={scroller} onScroll={onScroll} className="mt-4 flex gap-3 overflow-x-auto pb-1">
          {again.map((item) => (
              <button key={item.id} type="button" onClick={() => openService(item.id)} className="w-[4.6rem] shrink-0 text-center">
                <span className="relative block overflow-hidden rounded-2xl">
                  <img src={item.image} alt="" className="aspect-square w-full object-cover" />
                </span>
                <span className="mt-1.5 block text-[0.8125rem] leading-tight font-medium">{item.label}</span>
              </button>
            ))}
        </div>
        <div className="relative mt-3 mb-6 h-0.5 rounded-full bg-line">
          <span className="absolute top-0 h-0.5 rounded-full bg-bronze" style={{ left: `${thumb.left * 100}%`, width: `${thumb.width * 100}%` }} />
        </div>
      </div>
    </div>
  );
}

function InvoiceRow({ invoice }: { invoice: VelioInvoice }) {
  const showToast = useVelio((state) => state.showToast);
  return (
    <article className="flex items-center gap-3 rounded-[1.25rem] border border-line bg-paper p-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{invoice.number || "Kvitto"}</p>
        <p className="text-[0.8125rem] text-muted">{invoice.title}</p>
        <p className="text-[0.8125rem] text-muted">{kr(invoice.totalSek)} · Betald</p>
      </div>
      <button
        type="button"
        onClick={() => void downloadInvoicePdf(invoice.id, `${invoice.number || "kvitto"}.pdf`).catch((reason: unknown) => showToast(safeError(reason, "Kvittot kunde inte hämtas")))}
        className="shrink-0 rounded-full bg-[#1A1A1A] px-3 py-2 text-[0.8125rem] font-semibold text-white"
      >
        Ladda ner kvitto
      </button>
    </article>
  );
}

export function HistoryCard({ booking, onOpen, onRebook }: { booking: Booking; onOpen: () => void; onRebook: () => void }) {
  const service = serviceById(booking.serviceId);
  const status = bookingStatusLabel(booking.status);
  const photo = service?.imageThumb;
  return (
    <article className="overflow-hidden rounded-[1.25rem] border border-line bg-paper/75 p-3 backdrop-blur-xl">
      <div className="flex items-start gap-3">
        <button type="button" onClick={onOpen} className="shrink-0" aria-label="Kvitto">
          {photo ? (
            <img src={photo} alt="" className="size-14 rounded-xl object-cover" />
          ) : (
            <span className="grid size-14 place-items-center rounded-xl bg-sand font-serif text-xl">{service?.name.slice(0, 1)}</span>
          )}
        </button>
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
          <span className="block text-[1rem] leading-snug font-semibold break-words">{service?.name}</span>
          <span className="mt-0.5 block text-[0.8125rem] leading-snug text-muted">
            {booking.whenLabel} · {kr(booking.cost)}
          </span>
          <span className={cn("mt-1 inline-block text-[0.8125rem] font-medium", booking.status === "done" ? "text-ok" : "text-ink")}>{status}</span>
        </button>
      </div>
      <div className="mt-3 flex items-center justify-end gap-2 border-t border-line pt-2.5">
        <button type="button" onClick={onOpen} className="min-h-10 shrink-0 rounded-full px-3 text-[0.9375rem] font-semibold text-ink">
          Kvitto
        </button>
        <button type="button" onClick={onRebook} className="min-h-10 shrink-0 rounded-full bg-bronze px-4 text-[0.9375rem] font-semibold text-white">
          Boka om
        </button>
      </div>
    </article>
  );
}
