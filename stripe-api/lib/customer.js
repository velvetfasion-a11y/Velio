import { FieldValue } from "firebase-admin/firestore";

/**
 * Stripe Customer + CustomerSession helpers for Velio's in-app PaymentSheet.
 *
 * - Keeps one Stripe Customer per Firebase user (stored on users/{uid}.stripeCustomerId,
 *   completely separate from helper Connect accounts in users/{uid}.stripeAccountId).
 * - Creates a CustomerSession with PaymentElement saved-card features enabled so customers
 *   can save, view, reuse and remove Visa/Mastercard cards smoothly without setting top-level
 *   setup_future_usage on the PaymentIntent (which would hide Klarna in SEK).
 */

export const PAYMENT_ELEMENT_CUSTOMER_SESSION_COMPONENTS = {
  payment_element: {
    enabled: true,
    features: {
      payment_method_redisplay: "enabled",
      payment_method_save: "enabled",
      payment_method_save_usage: "on_session",
      payment_method_remove: "enabled",
      payment_method_allow_redisplay_filters: ["always", "limited", "unspecified"],
    },
  },
};

export const MOBILE_PAYMENT_ELEMENT_CUSTOMER_SESSION_COMPONENTS = {
  mobile_payment_element: {
    enabled: true,
    features: {
      payment_method_redisplay: "enabled",
      payment_method_save: "enabled",
      payment_method_remove: "enabled",
      payment_method_allow_redisplay_filters: ["always", "limited", "unspecified"],
    },
  },
};

const CUSTOMER_ATTACHABLE_STATUSES = new Set(["requires_payment_method", "requires_confirmation"]);

function customerProfileFromUser(user) {
  if (!user || typeof user !== "object") return {};
  const email = typeof user.email === "string" && user.email.includes("@") ? user.email.trim() : "";
  const fullName =
    typeof user.name === "string" && user.name.trim()
      ? user.name.trim()
      : [user.firstName, user.lastName].filter((part) => typeof part === "string" && part.trim()).map((part) => part.trim()).join(" ");
  return {
    ...(email ? { email } : {}),
    ...(fullName ? { name: fullName } : {}),
  };
}

function isMissingResourceError(error) {
  if (!error || typeof error !== "object") return false;
  return error.code === "resource_missing" || error.statusCode === 404;
}

async function createCustomerForUser({ db, stripe, uid, user, forceFresh = false }) {
  const profile = customerProfileFromUser(user);
  const opts = forceFresh ? undefined : { idempotencyKey: `cus:${uid}` };
  const customer = await stripe.customers.create(
    {
      ...profile,
      metadata: { firebaseUid: uid },
    },
    opts,
  );
  await db.collection("users").doc(uid).set(
    {
      stripeCustomerId: customer.id,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return customer.id;
}

/**
 * Ensures the Firebase user has a Stripe Customer and returns a fresh CustomerSession
 * client_secret for PaymentElement. Gracefully returns empty strings if the provided
 * stripe double does not implement customers/customerSessions.
 */
export async function ensureCustomerAndSession({ db, stripe, uid, platform = "web" }) {
  if (!uid || !stripe?.customers?.create) {
    return { customerId: "", customerSessionClientSecret: "" };
  }
  const userSnap = await db.collection("users").doc(uid).get();
  const user = userSnap.exists ? userSnap.data() : null;
  let customerId = typeof user?.stripeCustomerId === "string" ? user.stripeCustomerId.trim() : "";

  if (!customerId) {
    customerId = await createCustomerForUser({ db, stripe, uid, user, forceFresh: false });
  }

  if (!stripe?.customerSessions?.create) {
    return { customerId, customerSessionClientSecret: "" };
  }

  try {
    const session = await stripe.customerSessions.create({
      customer: customerId,
      components: platform === "ios" ? MOBILE_PAYMENT_ELEMENT_CUSTOMER_SESSION_COMPONENTS : PAYMENT_ELEMENT_CUSTOMER_SESSION_COMPONENTS,
    });
    return {
      customerId,
      customerSessionClientSecret: session?.client_secret || "",
    };
  } catch (error) {
    // If the stored stripeCustomerId was deleted or came from another Stripe mode, recreate once.
    if (!isMissingResourceError(error)) throw error;
    customerId = await createCustomerForUser({ db, stripe, uid, user, forceFresh: true });
    const session = await stripe.customerSessions.create({
      customer: customerId,
      components: platform === "ios" ? MOBILE_PAYMENT_ELEMENT_CUSTOMER_SESSION_COMPONENTS : PAYMENT_ELEMENT_CUSTOMER_SESSION_COMPONENTS,
    });
    return {
      customerId,
      customerSessionClientSecret: session?.client_secret || "",
    };
  }
}

/**
 * When reusing an unpaid PaymentIntent created before CustomerSession support,
 * attach the customer so PaymentElement can display and save cards for it.
 */
export async function attachCustomerToReusableIntent({ stripe, intent, customerId }) {
  if (!customerId || !intent || intent.customer || !CUSTOMER_ATTACHABLE_STATUSES.has(intent.status)) {
    return intent;
  }
  if (!stripe?.paymentIntents?.update) return intent;
  return stripe.paymentIntents.update(intent.id, { customer: customerId });
}
