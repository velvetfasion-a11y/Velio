export const dynamic = "force-dynamic";

const noStore = { "cache-control": "private, no-store" };

/** Retired. Identity verification is the direct RP API via stripe-api `/api/identity/bankid/start`. */
export async function POST() {
  return Response.json(
    { error: "bankid_moved", message: "BankID startas i appen.", verified: false },
    { status: 410, headers: noStore },
  );
}
