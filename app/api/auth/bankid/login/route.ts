export const dynamic = "force-dynamic";

const noStore = { "cache-control": "private, no-store" };

/**
 * Retired. This route used to mint a verified session from a personnummer in the JSON body,
 * without a BankID order. Login now happens only after Idura collect returns a verified token
 * (`stripe-api` `/api/identity/bankid/collect`).
 */
export async function POST() {
  return Response.json(
    {
      error: "bankid_login_retired",
      message: "Logga in med BankID i appen. Ett personnummer i anropet räcker inte.",
    },
    { status: 410, headers: noStore },
  );
}
