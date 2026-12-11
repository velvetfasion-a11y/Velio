export const dynamic = "force-dynamic";

const noStore = { "cache-control": "private, no-store" };

/** Retired. BankID collect is TIC Identity via stripe-api `/api/identity/bankid/collect`. */
export async function POST() {
  return Response.json(
    { error: "bankid_moved", message: "BankID kontrolleras i appen via TIC Identity." },
    { status: 410, headers: noStore },
  );
}
