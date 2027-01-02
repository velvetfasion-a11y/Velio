export type PriceType = "quote" | "budget" | "fixed" | "hourly";

export type JobPrice = {
  priceType?: string | null;
  price?: number | null;
  rate?: string | null;
  estHours?: number | null;
};

/** Swedish kronor with a space as the thousands separator, for example 1 500 kr. */
export function formatKr(value: number) {
  const amount = Math.round(Number(value) || 0);
  return `${new Intl.NumberFormat("sv-SE").format(Math.abs(amount))} kr`;
}

export function normalizeJobPrice(job: JobPrice): { priceType: PriceType; price: number; estHours?: number } {
  const raw = Number(job.price);
  const price = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
  const hours = Number(job.estHours);
  const estHours = Number.isFinite(hours) && hours > 0 ? hours : undefined;
  if (job.priceType === "quote") return { priceType: "quote", price: 0, estHours };
  if (job.priceType === "budget") return { priceType: price > 0 ? "budget" : "quote", price, estHours };
  if (job.priceType === "hourly") return { priceType: price > 0 ? "hourly" : "quote", price, estHours };
  if (job.priceType === "fixed") return { priceType: price > 0 ? "fixed" : "quote", price, estHours };
  if (price > 0) return { priceType: job.rate === "hour" ? "hourly" : "fixed", price, estHours };
  return { priceType: "quote", price: 0, estHours };
}

export function overBudget(amount: number, job: JobPrice) {
  const next = normalizeJobPrice(job);
  return next.priceType === "budget" && amount > next.price;
}

/** Card pill. Never returns "0 kr". */
export function jobPriceCard(job: JobPrice) {
  const next = normalizeJobPrice(job);
  if (next.priceType === "hourly") return `${formatKr(next.price).replace(/ kr$/, "")} kr/tim`;
  if (next.priceType === "fixed") return formatKr(next.price);
  if (next.priceType === "budget") return `Max ${formatKr(next.price)}`;
  return "Pris enligt offert";
}

/**
 * Amount a worker's offer gets when they take the job as posted, or 0 when the worker must name a price
 * (quote jobs, and hourly jobs without estimated hours).
 */
export function jobOfferAmount(job: JobPrice) {
  const next = normalizeJobPrice(job);
  if (next.priceType === "hourly") return next.estHours ? Math.round(next.price * next.estHours) : 0;
  if (next.priceType === "fixed" || next.priceType === "budget") return next.price;
  return 0;
}

/** Detail line. Never returns "0 kr". */
export function jobPriceDetail(job: JobPrice) {
  const next = normalizeJobPrice(job);
  if (next.priceType === "hourly") {
    const hours = next.estHours ? ` · ca ${String(next.estHours).replace(".", ",")} tim` : "";
    return `${formatKr(next.price).replace(/ kr$/, "")} kr/tim${hours}`;
  }
  if (next.priceType === "fixed") return formatKr(next.price);
  if (next.priceType === "budget") return `Budget: max ${formatKr(next.price)}`;
  return "Pris enligt offert";
}

/** A money amount in chat. Zero is an offer, not 0 kr. */
export function priceOrQuote(amount: number) {
  return amount > 0 ? formatKr(amount) : "Pris enligt offert";
}

/** How a business service is priced. Missing values stay fixed so older profiles keep "från X kr". */
export type ServicePriceType = "fixed" | "hourly";

export type ServiceOffer = {
  name: string;
  hours: string;
  price: number;
  priceType?: ServicePriceType;
};

export function servicePriceType(value: unknown): ServicePriceType {
  return value === "hourly" || value === "hour" || value === "tim" || value === "kr/tim" ? "hourly" : "fixed";
}

export function servicePriceUnit(value: unknown): "kr" | "kr/tim" {
  return servicePriceType(value) === "hourly" ? "kr/tim" : "kr";
}

function sekAmount(value: number) {
  return new Intl.NumberFormat("sv-SE").format(Math.round(Number(value) || 0));
}

/**
 * Unit for a provider's floor price.
 * When that amount matches a service, use that service's model.
 * Otherwise kr/tim only if every service is hourly. Legacy profiles stay kr.
 */
export function listingPriceUnit(
  offers: { price?: number; priceType?: unknown }[] | null | undefined,
  price?: number,
): "kr" | "kr/tim" {
  if (!offers?.length) return "kr";
  if (typeof price === "number" && Number.isFinite(price)) {
    const match = offers.filter((offer) => offer.price === price);
    if (match.length) return match.every((offer) => servicePriceType(offer.priceType) === "hourly") ? "kr/tim" : "kr";
  }
  return offers.every((offer) => servicePriceType(offer.priceType) === "hourly") ? "kr/tim" : "kr";
}

export function formatPriceWithUnit(price: number, offers?: { price?: number; priceType?: unknown }[] | null) {
  return `${sekAmount(price)} ${listingPriceUnit(offers, price)}`;
}

/** Public floor for a provider card or profile header. */
export function formatListingFromPrice(price: number, offers?: { priceType?: unknown }[] | null) {
  return `från ${formatPriceWithUnit(price, offers)}`;
}

/** One service row. Fastpris is "från 450 kr". Timpris is "från 450 kr/tim". */
export function formatServiceOfferPrice(price: number, priceType?: unknown) {
  return `från ${sekAmount(price)} ${servicePriceUnit(priceType)}`;
}

/**
 * Mirrors firestore.rules jobPriceIsLocked(): after payment (or once payment is in flight,
 * paid out, or the job is no longer open/assigned) the agreed price can't be edited.
 */
export function jobPriceIsLocked(data: Record<string, unknown>): boolean {
  const status = typeof data.status === "string" && data.status ? data.status : "open";
  const payment = typeof data.paymentStatus === "string" ? data.paymentStatus : "";
  const payout = typeof data.payoutStatus === "string" ? data.payoutStatus : "";
  const transfer = typeof data.transferId === "string" ? data.transferId : "";
  if (status !== "open" && status !== "assigned") return true;
  if (payout && payout !== "none") return true;
  if (transfer) return true;
  if ("paidAt" in data && data.paidAt != null) return true;
  return Boolean(payment) && !["requires_payment", "failed", "canceled"].includes(payment);
}
