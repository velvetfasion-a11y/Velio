export const dynamic = "force-dynamic";

const noStore = { "cache-control": "private, no-store" };

/** Retired. BankID collect is the direct RP API via stripe-api `/api/identity/bankid/collect`. */
export async function POST() {
  return Response.json(
    { error: "bankid_moved", message: "BankID kontrolleras i appen." },
    { status: 410, headers: noStore },
  );
}
