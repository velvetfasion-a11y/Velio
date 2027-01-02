import {
  GoogleAuthProvider,
  OAuthProvider,
  signInWithCredential,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  getRedirectResult,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import { firebaseAuth } from "@/lib/firebase/client";
import { safeError } from "@/lib/velio/safe-error";
import { redirectFallbackIsReliable } from "@/lib/firebase/redirect-fallback";

let persistenceReady: Promise<void> | null = null;
let pendingSignupName = "";
const REDIRECT_FLAG = "velio_google_redirect";

export function authReady() {
  if (!persistenceReady) {
    persistenceReady = setPersistence(firebaseAuth(), browserLocalPersistence).then(() => undefined);
  }
  return persistenceReady;
}

/** Remember the name typed on Skapa konto before Auth creates the user. */
export function rememberSignupName(name: string) {
  // Only the first name is kept. The public name comes from the verified ID, never from what is typed here.
  pendingSignupName = name.trim().split(/\s+/)[0]?.slice(0, 40) ?? "";
}

export function takeSignupName() {
  const name = pendingSignupName;
  pendingSignupName = "";
  return name;
}

const ADULT_CONFIRMATION = "velio_signup_adult_confirmed";
let adultConfirmed = false;

/** One-time declaration entered at signup, including across a Google redirect. */
export function rememberSignupAdultConfirmation(confirmed: boolean) {
  adultConfirmed = confirmed;
  try {
    if (confirmed) sessionStorage.setItem(ADULT_CONFIRMATION, String(Date.now()));
    else sessionStorage.removeItem(ADULT_CONFIRMATION);
  } catch {
    /* In-memory confirmation still works. */
  }
}

export function hasSignupAdultConfirmation() {
  if (adultConfirmed) return true;
  try {
    const at = Number(sessionStorage.getItem(ADULT_CONFIRMATION) || 0);
    return at > 0 && Date.now() - at < 30 * 60 * 1000;
  } catch {
    return false;
  }
}

export async function signUpWithEmail(email: string, password: string, name: string) {
  if (!hasSignupAdultConfirmation()) throw new Error("Bekräfta att du har fyllt 18 år.");
  rememberSignupName(name);
  await authReady();
  const cred = await createUserWithEmailAndPassword(firebaseAuth(), email.trim(), password);
  const displayName = name.trim().split(/\s+/)[0]?.slice(0, 40) ?? "";
  if (displayName) await updateProfile(cred.user, { displayName });
  return cred.user;
}

/** Standalone BankID login: velio-api mints a Firebase custom token once BankID completes. */
export async function signInWithBankIdToken(customToken: string) {
  await authReady();
  const cred = await signInWithCustomToken(firebaseAuth(), customToken);
  return cred.user;
}

export async function signInWithEmail(email: string, password: string) {
  await authReady();
  const cred = await signInWithEmailAndPassword(firebaseAuth(), email.trim(), password);
  return cred.user;
}

/**
 * Start loading Firebase Auth and its sign-in helper iframe before the person taps
 * Google or Apple. On iPhone Safari the popup is only allowed while the tap is still
 * "fresh" (well under a second). signInWithPopup waits for that iframe first, so if the
 * iframe is still downloading when the button is tapped, Safari blocks the popup.
 */
export function warmAuthPopup() {
  if (typeof window === "undefined") return;
  try {
    void authReady().catch(() => undefined);
    firebaseAuth();
  } catch {
    /* Auth is unavailable in this browser. The sign-in button will report it. */
  }
}

function canFallBackToRedirect() {
  if (typeof window === "undefined") return false;
  return redirectFallbackIsReliable(firebaseAuth().config.authDomain || "", window.location.hostname);
}

/**
 * Start Google sign-in. Call this directly from the click handler, with no
 * await before it: Safari only allows the popup in that same tap.
 * Redirect is the fallback when the popup is blocked, but only when that
 * redirect can actually sign the person in (same-site auth helper).
 */
export function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const auth = firebaseAuth();
  return signInWithPopup(auth, provider).then(
    (cred) => cred.user,
    async (error: unknown) => {
      const code = errorCode(error);
      if ((code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") && canFallBackToRedirect()) {
        try {
          sessionStorage.setItem(REDIRECT_FLAG, "1");
        } catch {
          /* Private mode can block storage. Redirect may still be attempted. */
        }
        await signInWithRedirect(auth, provider);
        return null;
      }
      throw error;
    },
  );
}

/** True when a redirect came back without a signed-in user. Clears the flag. */

type NativeAppleAuthResult = {
  idToken: string;
  rawNonce: string;
  fullName?: string;
  givenName?: string;
  familyName?: string;
  email?: string;
};

type NativeAppleAuthPlugin = {
  signIn: () => Promise<NativeAppleAuthResult>;
};

/**
 * "Fortsätt med Apple" is offered only inside the native iOS app.
 * The web flow (Firebase OAuthProvider popup/redirect) needs an Apple Services ID and a
 * Sign in with Apple key configured in Firebase; without them Firebase answers
 * auth/operation-not-allowed ("Code flow is not enabled for Apple"). The native app uses
 * ASAuthorizationController and signs in with the Apple ID token instead, which works.
 * Flip APPLE_WEB_SIGN_IN_ENABLED to true once the web Apple credentials are in Firebase.
 */
export const APPLE_WEB_SIGN_IN_ENABLED = false;

export function appleSignInAvailable() {
  if (isNativeApp()) return true;
  return APPLE_WEB_SIGN_IN_ENABLED;
}

function isNativeApp() {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

function nativeApplePlugin(): NativeAppleAuthPlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> } }).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  const plugin = cap.Plugins?.VelioAppleAuth as NativeAppleAuthPlugin | undefined;
  return plugin && typeof plugin.signIn === "function" ? plugin : null;
}

/**
 * Sign in with Apple:
 * - Native iOS app: calls VelioAppleAuth (ASAuthorizationController) and exchanges idToken + rawNonce via signInWithCredential.
 * - Web: uses Firebase OAuthProvider("apple.com") popup with redirect fallback.
 * Handles Hide My Email relay addresses and name-only-on-first-login.
 */
export function signInWithApple() {
  const auth = firebaseAuth();
  const native = nativeApplePlugin();
  if (!native && !APPLE_WEB_SIGN_IN_ENABLED) {
    // Never start the web Apple popup while it cannot succeed.
    const unavailable = new Error("Apple-inloggning fungerar i VELIO-appen. Logga in med Google eller e-post här.");
    (unavailable as { code?: string }).code = "auth/apple-web-unavailable";
    return Promise.reject(unavailable);
  }
  if (native) {
    return native
      .signIn()
      .catch((error: unknown) => {
        const code = (error as { code?: string })?.code;
        if (code === "CANCELLED") {
          const cancelled = new Error("Inloggningen avbröts");
          (cancelled as { code?: string }).code = "auth/popup-closed-by-user";
          throw cancelled;
        }
        throw error;
      })
      .then(async (res) => {
        const first = (res.givenName || res.fullName || "").trim();
        if (first) rememberSignupName(first);
        const provider = new OAuthProvider("apple.com");
        const credential = provider.credential({ idToken: res.idToken, rawNonce: res.rawNonce });
        const cred = await signInWithCredential(auth, credential);
        const display = (res.fullName || res.givenName || "").trim();
        if (display && !cred.user.displayName) {
          await updateProfile(cred.user, { displayName: display }).catch(() => undefined);
        }
        return cred.user;
      });
  }
  const provider = new OAuthProvider("apple.com");
  provider.addScope("email");
  provider.addScope("name");
  return signInWithPopup(auth, provider).then(
    (cred) => cred.user,
    async (error: unknown) => {
      const code = errorCode(error);
      if ((code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") && canFallBackToRedirect()) {
        try {
          sessionStorage.setItem(REDIRECT_FLAG, "1");
        } catch {
          /* ignore */
        }
        await signInWithRedirect(auth, provider);
        return null;
      }
      throw error;
    },
  );
}

export const redirectMissMessage =
  "Google-inloggningen kom tillbaka utan att du blev inloggad. Tryck på Fortsätt med Google igen, så öppnas ett fönster ovanpå sidan.";

export function takeRedirectMiss() {
  if (typeof sessionStorage === "undefined") return false;
  try {
    const missed = sessionStorage.getItem(REDIRECT_FLAG) === "1";
    if (missed) sessionStorage.removeItem(REDIRECT_FLAG);
    return missed;
  } catch {
    return false;
  }
}

export async function sendReset(email: string) {
  await authReady();
  await sendPasswordResetEmail(firebaseAuth(), email.trim());
}

export async function signOutFirebase() {
  await authReady();
  await signOut(firebaseAuth());
}

export async function deleteSignedInUser() {
  const user = firebaseAuth().currentUser;
  if (!user) return;
  await deleteUser(user);
}

export async function consumeRedirect(): Promise<User | null> {
  await authReady();
  try {
    const cred = await getRedirectResult(firebaseAuth());
    if (cred?.user) {
      try {
        sessionStorage.removeItem(REDIRECT_FLAG);
      } catch {
        /* Ignore storage failures. The user is signed in. */
      }
    }
    return cred?.user ?? null;
  } catch (error) {
    try {
      sessionStorage.removeItem(REDIRECT_FLAG);
    } catch {
      /* Ignore. */
    }
    throw error;
  }
}

export function watchAuth(onUser: (user: User | null) => void) {
  return onAuthStateChanged(firebaseAuth(), onUser);
}

export function errorCode(error: unknown) {
  if (typeof error === "object" && error && "code" in error) return String((error as { code: string }).code);
  return "";
}

export function authErrorSv(error: unknown) {
  const code = errorCode(error);
  if (code === "auth/email-already-in-use") return "Det finns redan ett konto med den e-postadressen. Logga in i stället.";
  if (code === "auth/invalid-email") return "E-postadressen ser inte giltig ut.";
  if (code === "auth/weak-password") return "Lösenordet behöver minst 6 tecken.";
  if (code === "auth/wrong-password" || code === "auth/invalid-credential" || code === "auth/user-not-found") {
    return "Fel e-post eller lösenord.";
  }
  if (code === "auth/too-many-requests") return "För många försök. Vänta en stund och prova igen.";
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Google-fönstret stängdes innan inloggningen var klar.";
  }
  if (code === "auth/popup-blocked") {
    return "Webbläsaren blockerade Google-fönstret. Tillåt popup-fönster för den här sidan och försök igen.";
  }
  if (code === "auth/network-request-failed") {
    return "Google-inloggningen nådde inte fram. I appar som Instagram eller TikTok, öppna velio.nu i Safari och logga in där, eller logga in med e-post.";
  }
  if (code === "auth/operation-not-supported-in-this-environment") {
    return "Den här webbläsaren stöder inte Google-inloggning. Öppna velio.nu i Safari och logga in där, eller logga in med e-post.";
  }
  if (code === "auth/apple-web-unavailable" || code === "auth/operation-not-allowed") {
    return "Apple-inloggning fungerar i VELIO-appen. Logga in med Google eller e-post här.";
  }
  if (code === "auth/unauthorized-domain") return "Den här adressen är inte godkänd för inloggning i Firebase.";
  if (code === "auth/web-storage-unsupported") {
    return "Webbläsaren blockerar lagringen som Google-inloggningen behöver. Stäng privat läge eller tillåt lagring för sidan.";
  }
  const message = error instanceof Error ? error.message : "";
  if (/missing initial state|sessionStorage/i.test(message)) {
    return "Google-inloggningen kom tillbaka utan att kunna slutföras i Safari. Tryck på Fortsätt med Google igen, så öppnas ett fönster ovanpå sidan.";
  }
  if (code === "auth/requires-recent-login") return "Logga in igen och prova att radera kontot direkt efteråt.";
  return safeError(error, "Inloggningen misslyckades.");
}

// Importing this module (login sheet, or the early login preload) starts the helper iframe.
if (typeof window !== "undefined") warmAuthPopup();
