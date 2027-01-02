import { applyCors } from "../lib/cors.js";
import { offerPayoutReadiness, preparePaymentIntent } from "../lib/checkout.js";
import { prepareExtraChargePayment } from "../lib/extra-charges.js";
import { prepareTipPayment } from "../lib/tips.js";
import { adminDb, userFromRequest } from "../lib/firebase.js";
import { stripeClient } from "../lib/stripe.js";
import { clientError } from "../lib/api-errors.js";

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const user = await userFromRequest(req);
    const db = adminDb();
    const account = await db.collection("users").doc(user.uid).get();
    if (account.exists && (account.data().status === "suspended" || account.data().status === "blocked")) {
      return res.status(403).json({ error: "Kontot är pausat" });
    }
    // action "payout_ready": read-only check for the customer UI, { offers: { [offerId]: boolean } }. Creates nothing.
    if (req.body?.action === "payout_ready") {
      const ready = await offerPayoutReadiness({ db, stripe: stripeClient(), uid: user.uid, offerIds: req.body?.offerIds });
      return res.status(200).json(ready);
    }
    if (req.body?.action === "saldo_quote" || req.body?.action === "saldo_pay") {
      const { saldoQuote, payWithSaldo } = await import("../lib/saldo-pay.js");
      const args = { db, stripe: stripeClient(), uid: user.uid, offerId: String(req.body?.offerId || "") };
      const result = req.body.action === "saldo_quote"
        ? await saldoQuote(args)
        : await payWithSaldo({ ...args, consent: req.body?.consent === true, expectedOre: req.body?.expectedOre });
      return res.status(200).json(result);
    }
    const platform = req.body?.platform === "ios" ? "ios" : "web";
    // action "extra_pay": the customer approves a Tilläggsbelopp and pays it (same endpoint, 12-function limit).
    if (req.body?.action === "extra_pay") {
      const extra = await prepareExtraChargePayment({
        db,
        stripe: stripeClient(),
        uid: user.uid,
        jobId: String(req.body?.jobId || ""),
        extraId: String(req.body?.extraId || ""),
        platform,
      });
      return res.status(200).json(extra);
    }
    // action "tip_pay": the customer tips the helper after an approved job (own PaymentIntent, helper gets the tip minus the card fee).
    if (req.body?.action === "tip_pay") {
      const tip = await prepareTipPayment({
        db,
        stripe: stripeClient(),
        uid: user.uid,
        jobId: String(req.body?.jobId || ""),
        amountSek: Number(req.body?.amountSek),
        requestId: String(req.body?.requestId || ""),
        platform,
      });
      return res.status(200).json(tip);
    }
    const result = await preparePaymentIntent({
      db,
      stripe: stripeClient(),
      uid: user.uid,
      offerId: String(req.body?.offerId || ""),
      platform,
    });
    return res.status(200).json(result);
  } catch (error) {
    const failure = clientError(error, "Betalningen kunde inte startas. Försök igen.", { where: "create-payment-intent", status: 500 });
    const status = failure.status;
    const body = { error: failure.message };
    if (error.code && typeof error.code === "string" && status < 500) body.code = error.code;
    if (error.reason) body.reason = error.reason;
    return res.status(status).json(body);
  }
}
