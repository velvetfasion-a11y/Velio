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

### TODO: six-month requirements review (Stripe requirement for API onboarding)

Stripe requires platforms that build their own onboarding to track requirement changes and collect updated
information **at least once every six months** (https://docs.stripe.com/connect/api-onboarding).
Next review: **2027-06-16**.

1. On a Preview deployment (Stripe sandbox, flag on), sign in as a test helper and call
   `POST /api/connect/account {"action":"hidden_requirements","probe":"1"}` (refused in live mode).
2. Compare `probe.currently_due` / `eventually_due` with the form fields. Last result (2026-12-16, SE individual,
   recipient + stripe_transfers): business_profile.url, external_account, individual.address.city/line1/postal_code,
   individual.dob.day/month/year, individual.first_name/last_name, tos_acceptance.date/ip. Contact email is also required
   to create the account. Nationality and phone were not required.
3. Update `lib/hidden-onboarding.js`, the app form and this section, and move the review date.
