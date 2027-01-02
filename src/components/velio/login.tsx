import { friendlyFailure } from "@/lib/velio/error-dialog";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";
import { appleSignInAvailable, authErrorSv, sendReset, signInWithApple, signInWithEmail, signInWithGoogle, signUpWithEmail, rememberSignupAdultConfirmation, warmAuthPopup } from "@/lib/firebase/auth";
import { useVelio } from "@/lib/velio/store";
import { firstNameOf } from "@/lib/velio/identity";
import { isProductionHost, useBankIdConfigured } from "@/lib/velio/bankid-gate";
import { BankIdLogin } from "@/components/velio/bankid-verify";
import { openLegal } from "@/components/velio/legal-sheet";
import {
  IN_APP_GOOGLE_NOTICE,
  IN_APP_GOOGLE_NOTICE_ANDROID,
  androidExternalBrowserUrl,
  currentBrowserEnv,
  isInAppBrowser,
} from "@/lib/velio/in-app-browser";

type Step = "methods" | "email" | "signup" | "bankid";

export function LoginScreen({ start = "methods", onClose }: { start?: Step; onClose?: () => void } = {}) {
  const authError = useVelio((state) => state.authError);
  const setAuthError = useVelio((state) => state.setAuthError);
  const bankIdAfterLogin = useVelio((state) => state.bankIdAfterLogin);
  const bankIdConfigured = useBankIdConfigured();
  // Stripe Identity is the live ID check. BankID stays hidden until velio-api reports it ready:
  // set BANKID_ENABLED=true (plus the Idura keys) on velio-api. No app change needed.
  const sandboxHost = typeof window !== "undefined" && !isProductionHost();
  const showBankId = bankIdConfigured === true;
  const bankIdSandbox = sandboxHost && bankIdConfigured !== true && showBankId;
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step>(start);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  // Embedded browsers (Instagram, TikTok, Grok, ...) block Google sign-in. Detected after mount so the
  // static HTML and the first client render match.
  const [inAppBrowser, setInAppBrowser] = useState(false);
  // Apple sign-in only works in the native iOS app until web Apple sign-in is configured in Firebase.
  // Detected after mount so the static HTML and the first client render match (hidden on web).
  const [showApple, setShowApple] = useState(false);
  const [inAppTaps, setInAppTaps] = useState(0);
  useEffect(() => {
    setInAppBrowser(isInAppBrowser());
    setShowApple(appleSignInAvailable());
    // Load the Google/Apple helper iframe now, so the first tap can open the popup
    // while Safari still treats it as part of that tap.
    warmAuthPopup();
  }, []);

  const back = () => {
    setLocalError(null);
    setHint(null);
    setStep("methods");
  };


  const onApple = () => {
    if (busy) return;
    setLocalError(null);
    setAuthError(null);
    if (step === "signup" && !adultConfirmed) {
      setLocalError("Bekräfta att du har fyllt 18 år.");
      return;
    }
    rememberSignupAdultConfirmation(step === "signup" && adultConfirmed);
    const pending = signInWithApple();
    setBusy(true);
    void pending
      .catch((error: unknown) => setLocalError(loginError(error)))
      .finally(() => setBusy(false));
  };

  const onGoogle = () => {
    if (busy) return;
    if (inAppBrowser) {
      // Never start the Google popup here: it fails with auth/network-request-failed. Point to the notice instead.
      setLocalError(null);
      setAuthError(null);
      setInAppTaps((n) => n + 1);
      return;
    }
    setLocalError(null);
    setAuthError(null);
    if (step === "signup" && !adultConfirmed) {
      setLocalError("Bekräfta att du har fyllt 18 år.");
      return;
    }
    rememberSignupAdultConfirmation(step === "signup" && adultConfirmed);
    // Popup must start before any await. Safari otherwise sends the person
    // through a full-page redirect and drops them back on this screen.
    const pending = signInWithGoogle();
    setBusy(true);
    void pending
      .catch((error: unknown) => setLocalError(loginError(error)))
      .finally(() => setBusy(false));
  };

  const onEmail = async (mode: "in" | "up" | "reset") => {
    if (busy) return;
    const chosen = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(chosen)) return setLocalError("Skriv en giltig e-postadress");
    if (mode !== "reset" && password.length < 6) return setLocalError("Lösenordet behöver minst 6 tecken");
    setBusy(true);
    setLocalError(null);
    setAuthError(null);
    setHint(null);
    try {
      if (mode === "reset") {
        await sendReset(chosen);
        setHint("Vi skickar en länk om adressen finns hos oss.");
        return;
      }
      if (mode === "up" && !firstNameOf(name)) {
        setLocalError("Skriv ditt förnamn.");
        return;
      }
      if (mode === "up") {
        if (!adultConfirmed) {
          setLocalError("Bekräfta att du har fyllt 18 år.");
          return;
        }
        rememberSignupAdultConfirmation(true);
      } else if (mode === "in") {
        rememberSignupAdultConfirmation(false);
      }
      // Keep this as one if/else on one line each: scripts/patch-google-auth.mjs in the iOS wrapper matches the bundled shape.
      if (mode === "up") await signUpWithEmail(chosen, password, name);
      else await signInWithEmail(chosen, password);
    } catch (error) {
      setLocalError(loginError(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-white">
      <div className="pointer-events-none absolute -top-20 -left-16 size-64 rounded-full bg-wheat blur-3xl" />
      <div className="pointer-events-none absolute top-1/3 -right-20 size-72 rounded-full bg-sand blur-3xl" />
      <div className="pointer-events-none absolute bottom-0 left-8 size-48 rounded-full bg-cream blur-3xl" />

      <div className="relative flex flex-1 flex-col justify-center overflow-y-auto px-6 py-8">
        {onClose ? (
          <button type="button" aria-label="Stäng" onClick={onClose} className="absolute top-3 right-3 z-10 grid size-10 place-items-center rounded-full text-ink">
            <X className="size-5" />
          </button>
        ) : null}
        {step !== "methods" ? (
          <button type="button" aria-label="Tillbaka" onClick={back} className="mb-2 grid size-11 place-items-center self-start">
            <ArrowLeft className="size-5 text-ink" />
          </button>
        ) : null}

        <p className="text-center font-serif text-[1.55rem] tracking-[0.32em] text-ink">VELIO</p>

        {step === "methods" ? (
          <>
            <h1 className="mt-8 text-center font-serif text-[2.7rem] leading-none font-medium text-ink">Logga in</h1>
            <p className="mx-auto mt-3 max-w-[19rem] text-center text-[1rem] leading-snug text-[#4A4038]">
              {showBankId ? "Har du redan ett konto? Logga in." : showApple ? "Har du redan ett konto? Logga in med Apple, Google eller e-post." : "Har du redan ett konto? Logga in med Google eller e-post."}
            </p>
            {bankIdAfterLogin && bankIdConfigured !== true ? (
              <p className="mx-auto mt-3 max-w-[19rem] rounded-2xl bg-sand px-3 py-2.5 text-center text-[1rem] leading-snug">
                Välj Google eller e-post.
              </p>
            ) : null}
            <div className="mt-8 rounded-[1.7rem] border border-white/80 bg-paper/60 p-3 shadow-[0_18px_50px_rgba(70,50,20,0.08)] backdrop-blur-xl">
              <div className="space-y-2.5">
                {showBankId ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setLocalError(null);
                      setAuthError(null);
                      rememberSignupAdultConfirmation(false);
                      if (bankIdConfigured === true) {
                        // Standalone BankID login: straight to QR / Öppna BankID, no Google/e-post first.
                        useVelio.setState({ bankIdAfterLogin: false });
                        setStep("bankid");
                        return;
                      }
                      useVelio.setState({ bankIdAfterLogin: true });
                    }}
                    className="flex h-[3.4rem] w-full items-center justify-center gap-3 rounded-full bg-[#183E4F] px-5 text-[1rem] font-semibold text-white disabled:opacity-60"
                  >
                    <BankIdMark />
                    <span>Fortsätt med BankID</span>
                    {bankIdSandbox ? <span className="rounded-full bg-white/20 px-2 py-0.5 text-[0.8125rem] font-semibold">Sandbox</span> : null}
                  </button>
                ) : null}
                {showApple ? <AppleButton label="Fortsätt med Apple" onClick={() => void onApple()} disabled={busy} /> : null}
                <Method label="Fortsätt med Google" onClick={() => void onGoogle()} icon={<GoogleMark />} disabled={busy} />
                {inAppBrowser ? <InAppGoogleNotice attention={inAppTaps} /> : null}
                <Method label="Logga in med e-post" onClick={() => { setLocalError(null); setStep("email"); }} icon={<MailMark />} disabled={busy} />
              </div>
            </div>
            <Consent />
            <div className="mt-6 rounded-[1.4rem] border border-line bg-white/80 p-4 text-center">
              <p className="text-[1rem] text-ink">Ny på VELIO?</p>
              <button type="button" onClick={() => { setLocalError(null); setStep("signup"); }} className="mt-2 h-12 w-full rounded-full bg-brown text-[1rem] font-semibold text-white">
                Skapa konto
              </button>
            </div>
            {onClose ? (
              <button type="button" onClick={onClose} className="mt-4 h-11 w-full text-center text-[1rem] font-semibold text-brown">
                Fortsätt utan att logga in
              </button>
            ) : null}
          </>
        ) : null}

        {step === "email" ? (
          <>
            <h1 className="mt-4 text-center font-serif text-[2.2rem] leading-none font-medium text-ink">Logga in</h1>
            <p className="mx-auto mt-3 max-w-[19rem] text-center text-[1rem] leading-snug text-[#4A4038]">
              Samma uppgifter som när du skapade kontot.
            </p>
            <div className="mt-5 space-y-3">
              <Field label="E-post" value={email} onChange={setEmail} placeholder="namn@exempel.se" type="email" autoComplete="email" />
              <Field label="Lösenord" value={password} onChange={setPassword} placeholder="Ditt lösenord" type="password" autoComplete="current-password" />
            </div>
            {hint ? <p className="mt-3 text-center text-[1rem] text-[#4A4038]">{hint}</p> : null}
            <button type="button" disabled={busy} onClick={() => void onEmail("in")} className="mt-5 h-12 w-full rounded-full bg-brown text-[1rem] font-semibold text-white disabled:opacity-60">
              {busy ? "Vänta…" : "Logga in"}
            </button>
            <button type="button" disabled={busy} onClick={() => void onEmail("reset")} className="mt-3 h-11 w-full text-center text-[1rem] font-semibold text-brown">
              Glömt lösenordet?
            </button>
            <button type="button" onClick={() => { setLocalError(null); setHint(null); setStep("signup"); }} className="mt-1 h-11 w-full text-center text-[1rem] font-semibold text-ink underline">
              Ny på VELIO? Skapa konto
            </button>
          </>
        ) : null}

        {step === "signup" ? (
          <>
            <h1 className="mt-4 text-center font-serif text-[2.2rem] leading-none font-medium text-ink">Skapa konto</h1>
            <p className="mx-auto mt-3 max-w-[19rem] text-center text-[1rem] leading-snug text-[#4A4038]">
              Det är gratis.
            </p>
            <div className="mt-5 space-y-3">
              <label className="flex min-h-11 items-center gap-3 text-[1rem] text-ink">
                <input
                  type="checkbox"
                  required
                  checked={adultConfirmed}
                  onChange={(event) => {
                    setAdultConfirmed(event.target.checked);
                    rememberSignupAdultConfirmation(event.target.checked);
                    setLocalError(null);
                  }}
                  className="size-5 shrink-0 accent-[#111111]"
                />
                <span>Jag har fyllt 18 år</span>
              </label>
              {showApple ? <AppleButton label="Fortsätt med Apple" onClick={() => void onApple()} disabled={busy || !adultConfirmed} /> : null}
              <Method label="Skapa konto med Google" onClick={() => void onGoogle()} icon={<GoogleMark />} disabled={busy || !adultConfirmed} />
              {inAppBrowser ? <InAppGoogleNotice attention={inAppTaps} /> : null}
              <p className="text-center text-[1rem] text-[#4A4038]">eller med e-post</p>
              <Field label="Förnamn" value={name} onChange={setName} placeholder="Ditt förnamn" autoComplete="given-name" />
              <Field label="E-post" value={email} onChange={setEmail} placeholder="namn@exempel.se" type="email" autoComplete="email" />
              <Field label="Välj ett lösenord" value={password} onChange={setPassword} placeholder="Minst 6 tecken" type="password" autoComplete="new-password" />
            </div>
            <button type="button" disabled={busy || !adultConfirmed} onClick={() => void onEmail("up")} className="mt-5 h-12 w-full rounded-full bg-brown text-[1rem] font-semibold text-white disabled:opacity-60">
              {busy ? "Vänta…" : "Skapa konto"}
            </button>
            <Consent />
            <button type="button" onClick={() => { setLocalError(null); setStep("email"); }} className="mt-3 h-11 w-full text-center text-[1rem] font-semibold text-ink underline">
              Har du redan ett konto? Logga in
            </button>
          </>
        ) : null}

        {step === "bankid" ? (
          <>
            <h1 className="mt-4 text-center font-serif text-[2.2rem] leading-none font-medium text-ink">BankID</h1>
            <p className="mx-auto mt-3 max-w-[18rem] text-center text-[1rem] leading-snug text-muted">
              Logga in med BankID.
            </p>
            <BankIdLogin onSignedIn={onClose} />
          </>
        ) : null}

        {localError || authError ? <p role="alert" className="mt-4 text-center text-[1rem] font-medium text-red-700">{localError || authError}</p> : null}
      </div>
    </div>
  );
}

/** Consent line at account creation and sign-in. Both texts open in the app's own legal viewer. */
function Consent() {
  const link = "inline min-h-0 font-semibold text-ink underline";
  return (
    <p className="mt-4 text-center text-[1rem] leading-snug text-[#4A4038]">
      Genom att fortsätta godkänner du våra{" "}
      <button type="button" onClick={() => openLegal("terms")} className={link}>Användarvillkor</button>
      {" "}och{" "}
      <button type="button" onClick={() => openLegal("privacy")} className={link}>Integritetspolicy</button>
    </p>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  autoComplete?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[1rem] font-medium text-[#4A4038]">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        autoCapitalize={type === "email" ? "off" : undefined}
        autoCorrect={type === "email" ? "off" : undefined}
        inputMode={type === "email" ? "email" : type === "password" ? "text" : undefined}
        onChange={(event) => onChange(event.target.value)}
        className="h-12 w-full rounded-full border border-[#B8AEA4] bg-paper/80 px-4 text-[1rem] outline-none backdrop-blur-xl"
      />
    </label>
  );
}

/**
 * Shown under the Google button inside in-app browsers, where Google blocks its sign-in.
 * Email/password and Apple stay available; "Kopiera länk" lets the person open velio.nu in Safari/Chrome.
 */
function InAppGoogleNotice({ attention }: { attention: number }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [externalUrl, setExternalUrl] = useState<string | null>(null);
  const [android, setAndroid] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const env = currentBrowserEnv();
    setAndroid(/Android/i.test(env.userAgent));
    setExternalUrl(androidExternalBrowserUrl(window.location.href, env.userAgent));
  }, []);

  useEffect(() => {
    if (attention > 0) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [attention]);

  const link = () => (typeof window !== "undefined" ? window.location.href : "https://velio.nu/app/");

  const copy = async () => {
    const text = link();
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
        area.remove();
      } catch {
        ok = false;
      }
    }
    setCopied(ok);
    setCopyFailed(!ok);
    if (ok) window.setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div
      ref={ref}
      role="note"
      data-testid="inapp-google-notice"
      className={
        "rounded-[1.2rem] border bg-white/85 px-4 py-3 text-left transition-colors " +
        (attention > 0 ? "border-ink" : "border-line")
      }
    >
      <p className="text-[0.9375rem] leading-snug text-ink">{android ? IN_APP_GOOGLE_NOTICE_ANDROID : IN_APP_GOOGLE_NOTICE}</p>
      <p className="mt-1 text-[0.875rem] leading-snug text-[#4A4038]">Du kan också logga in med e-post här.</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void copy()}
          className="h-10 rounded-full bg-[#000000] px-4 text-[0.9375rem] font-semibold text-white active:scale-[0.99]"
        >
          {copied ? "Kopierad" : "Kopiera länk"}
        </button>
        {externalUrl ? (
          <a
            href={externalUrl}
            className="inline-flex h-10 items-center rounded-full border border-ink px-4 text-[0.9375rem] font-semibold text-ink"
          >
            Öppna i webbläsaren
          </a>
        ) : null}
        <span aria-live="polite" className="sr-only">
          {copied ? "Länken är kopierad" : ""}
        </span>
      </div>
      {copyFailed ? (
        <p className="mt-2 text-[0.875rem] leading-snug text-[#4A4038]">Kopiera adressen velio.nu och klistra in den i Safari.</p>
      ) : null}
    </div>
  );
}

function Method({
  label,
  icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-12 w-full items-center rounded-full border border-[#D8CFC6] bg-paper/80 px-4 text-[1rem] font-medium text-ink backdrop-blur-xl disabled:opacity-60"
    >
      <span className="grid size-6 shrink-0 place-items-center">{icon}</span>
      <span className="-ml-6 flex-1 text-center">{label}</span>
    </button>
  );
}

function BankIdMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="6" fill="#F7C948" />
      <path d="M8 12.2c1.2-2.4 2.2-3.6 4-3.6 1.6 0 2.4 1 2.4 2.3 0 2.6-6.2 1.2-6.2 4.2 0 1 .8 1.7 2 1.7 1.5 0 2.6-1 3.6-2.6" fill="none" stroke="#1a1a1a" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
      <path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z" />
      <path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.5l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z" />
      <path fill="#FBBC05" d="M6.4 13.9A6 6 0 0 1 6.1 12c0-.7.1-1.3.3-1.9V7.5H3.1A10 10 0 0 0 2 12c0 1.6.4 3.1 1.1 4.5l3.3-2.6z" />
      <path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.8-2.8A10 10 0 0 0 3.1 7.5l3.3 2.6C7.2 7.8 9.4 6 12 6z" />
    </svg>
  );
}

function MailMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="#2a211c" strokeWidth="1.6" />
      <path d="M4 7l8 6 8-6" fill="none" stroke="#2a211c" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** Login problems the user can fix stay inline; unexpected failures open the friendly popup. */
function loginError(error: unknown) {
  return friendlyFailure(error, authErrorSv(error), { source: "login" });
}


function AppleButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-12 w-full items-center justify-center gap-2.5 velio-keep-black rounded-full bg-[#000000] px-4 text-[1rem] font-semibold text-white active:scale-[0.99] disabled:opacity-50"
    >
      <svg viewBox="0 0 18 22" className="h-[17px] w-auto fill-current" aria-hidden="true">
        <path d="M14.7 11.6c0-2.1 1.7-3.2 1.8-3.3-1-1.5-2.5-1.7-3.1-1.7-1.3-.1-2.6.8-3.2.8-.7 0-1.7-.8-2.8-.8-1.4 0-2.8.8-3.5 2.1-1.5 2.6-.4 6.5 1.1 8.6.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7 1.3 0 1.7.7 2.8.7 1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.3 1.2-2.4-.1 0-2.4-.9-2.4-3.3zM12.5 5.1c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .1 1.9-.5 2.5-1.2z" />
      </svg>
      <span>{label}</span>
    </button>
  );
}
