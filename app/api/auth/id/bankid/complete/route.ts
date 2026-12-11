export const dynamic = "force-dynamic";

const noStore = { "cache-control": "private, no-store" };

/** Retired. A completed TIC Identity poll is what marks the account verified. */
export async function POST() {
  return Response.json(
    { error: "bankid_moved", message: "BankID verifieras i appen via TIC Identity.", verified: false },
    { status: 410, headers: noStore },
  );
}
