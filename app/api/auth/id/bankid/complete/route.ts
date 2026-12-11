export const dynamic = "force-dynamic";

const noStore = { "cache-control": "private, no-store" };

/** Retired. A completed BankID collect is what marks the account verified. */
export async function POST() {
  return Response.json(
    { error: "bankid_moved", message: "BankID verifieras i appen.", verified: false },
    { status: 410, headers: noStore },
  );
}
