export function isLiveIdentityMethod(idMethod: string | null | undefined) {
  return idMethod === "bankid" || idMethod === "stripe_identity";
}

export function hasLiveIdentity(idVerified: boolean, idMethod: string | null | undefined) {
  return idVerified && isLiveIdentityMethod(idMethod);
}

/** BankID, or Stripe Identity (ID document + live selfie). */
export function liveIdentityLabel(idMethod: string | null | undefined) {
  return idMethod === "stripe_identity" ? "Verifierad med ID-handling" : "Verifierad med BankID";
}

export function liveIdentityPublishToast(idMethod: string | null | undefined) {
  return idMethod === "stripe_identity"
    ? "Profilen är publicerad och verifierad med ID-handling."
    : "Profilen är publicerad och verifierad med BankID.";
}
