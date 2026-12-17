import { SERVICE_IDS } from "@/lib/velio/data";
import { getAccountBySession } from "@/lib/velio/session";
import { createJob, listJobs } from "@/lib/velio/sync-db";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "private, no-store" };

/** Street and house number stay off the list. The city (or the last part of the address) is enough. */
function publicArea(address: string) {
  const parts = address.split(",").map((part) => part.trim()).filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  const city = last.replace(/^\d{3}\s?\d{2}\s*/, "").trim();
  return city || "Område anges i uppdraget";
}

export async function GET(request: Request) {
  const account = await getAccountBySession(request);
  if (!account) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }
  const jobs = (await listJobs()).map((job) => ({
    ...job,
    address: publicArea(job.address),
    ownerName: job.ownerName.split(" ")[0] || "Kund",
  }));
  return Response.json({ jobs }, { headers: noStore });
}

export async function POST(request: Request) {
  const account = await getAccountBySession(request);
  if (!account) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }

  let body: {
    serviceId?: string;
    text?: string;
    when?: string;
    address?: string;
    rate?: "hour" | "fixed";
    price?: number;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400, headers: noStore });
  }

  const text = body.text?.trim() ?? "";
  const when = body.when?.trim() ?? "";
  const address = body.address?.trim() ?? "";
  const serviceId = body.serviceId?.trim() ?? "";
  if (text.length < 8 || when.length < 2 || address.length < 3 || !serviceId) {
    return Response.json({ error: "invalid_job" }, { status: 400, headers: noStore });
  }

  const price = body.price == null ? 0 : body.price;
  if (typeof price !== "number" || !Number.isFinite(price) || price < 0 || price > 1_000_000) {
    return Response.json({ error: "invalid_price" }, { status: 400, headers: noStore });
  }
  if (!(SERVICE_IDS as readonly string[]).includes(serviceId)) {
    return Response.json({ error: "invalid_job" }, { status: 400, headers: noStore });
  }

  const id = await createJob({
    ownerId: account.id,
    serviceId,
    text,
    when,
    address,
    rate: body.rate === "fixed" ? "fixed" : "hour",
    price,
  });

  const jobs = (await listJobs()).map((job) => ({
    ...job,
    address: job.ownerId === account.id ? job.address : publicArea(job.address),
    ownerName: job.ownerName.split(" ")[0] || "Kund",
  }));
  return Response.json({ id, jobs }, { headers: noStore });
}
