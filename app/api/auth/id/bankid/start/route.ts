export const dynamic = "force-dynamic";

const noStore = { "cache-control": "private, no-store" };

/** Retired. Identity verification is TIC Identity via stripe-api `/api/identity/bankid/start`. */
export async function POST() {
  return Response.json(
    { error: "bankid_moved", message: "BankID startas i appen via TIC Identity.", verified: false },
    { status: 410, headers: noStore },
  );
}
