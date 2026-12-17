# velio-api (stripe-api)

Vercel project **velio-api**. Serverless functions for payments, Connect payouts, identity, calls and support.
Run the tests with `npm test` (Node test runner, no network, no keys).

## Hidden Connect onboarding (VE-24)

Helpers can register for payouts in a Swedish form inside Velio instead of Stripe's Express onboarding.
velio-api creates a connected account with `dashboard: "none"` (Accounts v2, same recipient
configuration and `fees_collector`/`losses_collector: application` as the Express flow), submits the
terms acceptance (date, IP, user agent) server-side and sends the bank account (IBAN) straight to Stripe.

- Flag: `CONNECT_HIDDEN_ONBOARDING`. Only `on` (or 1/true/yes) enables it. Unset or `off` = the existing Express flow, unchanged.
  Production is `off`; Preview (Stripe sandbox) is `on`.
- Only for individuals / enskild firma. Companies (aktiebolag etc.) keep the Express flow.
- Code: `lib/hidden-onboarding.js`, `lib/se-bank-account.js` (clearing + account number -> SE IBAN, per Bankinfrastruktur i Sverige),
  actions `hidden_prefill`, `hidden_submit`, `hidden_bank`, `hidden_requirements` in `api/connect/account.js`,
  app form `src/components/velio/payout-onboarding-form.tsx`.
- Firestore: `payoutAccounts/{uid}` (server only, default-deny rules): account id, `onboardingMode: "hidden"`, bank last 4,
  terms timestamp and version. No IBAN, account number or date of birth is stored by Velio.
- `business_profile.url` (v2 `defaults.profile.business_url`) is `https://velio.nu` for every helper, with a product description.
- Existing Express accounts keep working ("Ändra" opens the Express dashboard). An unfinished Express account is replaced
  by a hidden one when the helper fills in the form.

### Personnummer and ID document (VE-36)

- The form asks for **personnummer** (ÅÅÅÅMMDD-XXXX, Luhn-checked; samordningsnummer accepted). The date of birth is taken
  from it. It is sent to Stripe as identity.individual.id_numbers [{ type: "se_pin", value: YYMMDDXXXX }] (Stripe refuses
  the 12-digit form with id_number_invalid) and is never stored by Velio: payoutAccounts/{uid} only gets idNumberProvided: true
  and ageBand. An older app version that still sends dob without personnummer is accepted (no id number sent).
- Age: 18+ only. 16-17 needs YOUTH_PAYOUTS_ENABLED=on and a guardian approval on users/{uid}
  (guardianApproval.status = "approved" or guardianApprovedAt). Under 16 is refused. Checked before any Stripe call.
- **ID document** (pass, nationellt ID-kort, körkort): action hidden_document with JPEG/PNG/PDF data URLs (front, back for
  ID card and driving licence). velio-api uploads them with the Files API (purpose identity_document) on the helper's
  connected account and sets identity.individual.documents.primary_verification (front_back). Images are never stored by
  Velio; payoutAccounts/{uid} gets idDocumentType and idDocumentSubmittedAt. Sandbox only: frontToken/backToken accept
  Stripe's magic file_identity_document_* tokens (refused in live mode).
- The app shows the ID step when Stripe asks for individual.verification.document (right after the form, or later via
  "Komplettera"). Status for the helper (verificationSummary): verifying = "Verifieras", ready = "Klar för utbetalning"
  (transfers active and payouts_enabled), needs_info = "Behöver komplettering" (currently_due/past_due or requirements.errors,
  with Swedish reasons), rejected = "Stoppat".
- Sandbox run 2026-12-17 (preview deployment, flag on): personnummer + address + IBAN + terms gave transfers active and
  payouts_enabled at once; a real JPEG ID (front + back) and the magic token both uploaded and attached
  (individual.verification.status verified, id_number_provided true). Stripe did not ask for a document up front for SE
  individuals (requirements endpoint and sandbox agree); it asks only when automatic checks need it.

### TODO: six-month requirements review (Stripe requirement for API onboarding)

Stripe requires platforms that build their own onboarding to track requirement changes and collect updated
information **at least once every six months** (https://docs.stripe.com/connect/api-onboarding).
Next review: **2027-06-16**.

1. On a Preview deployment (Stripe sandbox, flag on), sign in as a test helper and call
   `POST /api/connect/account {"action":"hidden_requirements","probe":"1"}` (refused in live mode).
2. Compare `probe.currently_due` / `eventually_due` with the form fields. Last result (2026-12-16, SE individual,
   recipient + stripe_transfers): business_profile.url, external_account, individual.address.city/line1/postal_code,
   individual.dob.day/month/year, individual.first_name/last_name, tos_acceptance.date/ip. Contact email is also required
   to create the account. Nationality and phone were not required. 2026-12-17 (docs requirements endpoint, SE platform,
   SE individual, dashboard none, transfers): name, dob, address, phone, nationality, business_profile.url, tos_acceptance,
   external_account up front; identity verification (id number / document) when Stripe's checks need it.
3. Update `lib/hidden-onboarding.js`, the app form and this section, and move the review date.
