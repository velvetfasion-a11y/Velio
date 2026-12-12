"use client";

import { useEffect, useState, type ReactNode } from "react";
import { paymentsApiBase } from "@/lib/stripe/config";
import { firebaseAuth } from "@/lib/firebase/client";
import { useVelio } from "@/lib/velio/store";
import { useBankIdStatus } from "@/lib/velio/bankid-gate";
import { identityPrimaryButtonClass, identitySecondaryButtonClass } from "@/components/velio/ui";

/** Verified 2026-12-11 against BankID's official developer site and the App Store lookup API. */
const BANKID_TEST_GUIDE_URL = "https://developers.bankid.com/test-portal/bankid-for-test";
const BANKID_TEST_PORTAL_URL = "https://developers.bankid.com/test-portal/testing";
const BANKID_APP_STORE_URL = "https://apps.apple.com/se/app/bankid-s%C3%A4kerhetsapp/id433151512";

function TestLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline decoration-[#F7C948] decoration-2 underline-offset-2">
      {children}
    </a>
  );
}

/** Shown only while the Idura broker is a test tenant: the normal BankID app rejects test orders. */
export function BankIdTestModePanel() {
  return (
    <div data-testid="bankid-test-mode" className="rounded-2xl border border-[#F7C948]/70 bg-[#FFF8E1] p-4 text-[13px] leading-relaxed text-ink">
      <div className="flex items-center gap-2">
        <span className="rounded-full bg-[#F7C948] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[#1a1a1a]">Testläge</span>
        <p className="text-sm font-semibold">VELIO använder BankID-testläge</p>
      </div>
      <p className="mt-2">
        Inloggningen går via Idura Verify mot BankID:s testmiljö. Din vanliga BankID-app visar då{" "}
        <span className="font-semibold">”Något gick fel”</span> – den tar bara emot riktiga BankID-ordrar. Använd en BankID-app som är inställd för test:
      </p>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5">
        <li>
          Avinstallera BankID och installera om den från <TestLink href={BANKID_APP_STORE_URL}>App Store</TestLink>. Helst på en extra telefon – appen kan bara vara i test eller i riktigt läge.
        </li>
        <li>
          Öppna iPhone-appen <span className="font-semibold">Inställningar → BankID → Developer → Server</span> och skriv{" "}
          <span className="font-mono text-[12px]">cavainternal.test.bankid.com</span>. I BankID under Inställningar → Support ska det stå <span className="font-semibold">CUST</span> vid versionen.
        </li>
        <li>
          Skaffa ett test-BankID på <TestLink href={BANKID_TEST_PORTAL_URL}>BankID:s testsida (f.d. demo.bankid.com)</TestLink>. Där anger du namn och ett svenskt testpersonnummer – VELIO frågar aldrig efter personnumret, det läses från test-BankID:t.
        </li>
      </ol>
      <p className="mt-2 text-xs text-muted">
        Hela guiden: <TestLink href={BANKID_TEST_GUIDE_URL}>Så konfigurerar du ett test-BankID</TestLink>. Installera om BankID för att använda ditt riktiga BankID igen.
      </p>
    </div>
  );
}

type Start = {
  configured?: boolean;
  reason?: string;
  message?: string;
  autoStartUrl?: string;
  qrImage?: string;
  qrStartToken?: string;
  qrStartSecret?: string;
  qrAgeMs?: number;
  hint?: string;
  error?: string;
};

type Collect = Start & {
  status?: "pending" | "verified" | "failed" | "expired" | "unavailable";
  name?: string;
  ageBand?: string;
};

type QrLive = { token: string; secret: string; ageMs: number; receivedAt: number };

function qrOrderFrom(result: Start, previous: QrLive | null): QrLive | null {
  if (!result.qrStartToken || !result.qrStartSecret) return previous;
  if (previous && previous.token === result.qrStartToken && previous.secret === result.qrStartSecret) return previous;
  return { token: result.qrStartToken, secret: result.qrStartSecret, ageMs: result.qrAgeMs || 0, receivedAt: Date.now() };
}

async function bankIdQrData(token: string, secret: string, seconds: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(seconds)));
  const hex = [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `bankid.${token}.${seconds}.${hex}`;
}

function useAnimatedQr(order: QrLive | null, fallback: string) {
  const [src, setSrc] = useState(fallback);
  useEffect(() => {
    if (!order) {
      setSrc(fallback);
      return;
    }
    let stopped = false;
    const paint = async () => {
      try {
        const seconds = Math.max(0, Math.floor((order.ageMs + (Date.now() - order.receivedAt)) / 1000));
        const data = await bankIdQrData(order.token, order.secret, seconds);
        const mod = (await import("qrcode")) as { toDataURL?: (text: string, opts?: object) => Promise<string>; default?: { toDataURL: (text: string, opts?: object) => Promise<string> } };
        const toDataURL = mod.toDataURL || mod.default?.toDataURL;
        if (!toDataURL) return;
        const url = await toDataURL(data, { margin: 1, width: 280, errorCorrectionLevel: "M" });
        if (!stopped) setSrc(url);
      } catch {
        if (!stopped && fallback) setSrc(fallback);
      }
    };
    void paint();
    const timer = window.setInterval(() => void paint(), 1000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [fallback, order]);
  return src || fallback;
}

async function postIdentity<T>(path: string, body?: Record<string, string | boolean>): Promise<T> {
  const base = paymentsApiBase();
  if (!base) throw new Error("BankID kommer snart");
  const token = await firebaseAuth().currentUser?.getIdToken();
  if (!token) throw new Error("Logga in igen");
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (response.status === 404) throw new Error("BankID kommer snart");
  if (!response.ok) throw new Error(data.error || "BankID kunde inte startas");
  return data;
}

export function BankIdVerify({
  onVerified,
  compact = false,
  emphasis = "secondary",
}: {
  onVerified?: (name: string) => void;
  compact?: boolean;
  /** "primary" restores the yellow Starta BankID button. Secondary while ID-handling is the main option. */
  emphasis?: "primary" | "secondary";
}) {
  const buttonClass = emphasis === "primary" ? identityPrimaryButtonClass : identitySecondaryButtonClass;
  const loggedIn = useVelio((state) => state.loggedIn);
  const startBankId = useVelio((state) => state.startBankId);
  const idVerified = useVelio((state) => state.idVerified);
  const idMethod = useVelio((state) => state.idMethod);
  const idStatus = useVelio((state) => state.idStatus);
  const verifiedName = useVelio((state) => state.verifiedName);
  const bankIdVerified = idVerified && idMethod !== "stripe_identity" && idMethod !== "demo";
  const bankIdStatus = useBankIdStatus();
  const testMode = bankIdStatus?.isTestMode === true;
  const [phase, setPhase] = useState<"idle" | "wait" | "soon" | "done" | "failed">("idle");
  const [autoStartUrl, setAutoStartUrl] = useState("");
  const [qrImage, setQrImage] = useState("");
  const [qrOrder, setQrOrder] = useState<QrLive | null>(null);
  const animatedQr = useAnimatedQr(qrOrder, qrImage);
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (idVerified && idMethod !== "stripe_identity" && idMethod !== "demo" && idStatus !== "pending") setPhase("done");
  }, [idMethod, idStatus, idVerified]);

  useEffect(() => {
    if (phase !== "wait") return;
    let stopped = false;
    const tick = async () => {
      try {
        const result = await postIdentity<Collect>("/api/identity/bankid/collect");
        if (stopped) return;
        if (result.qrImage) setQrImage(result.qrImage);
        if (result.autoStartUrl) setAutoStartUrl(result.autoStartUrl);
        setQrOrder((current) => qrOrderFrom(result, current));
        if (result.hint) setHint(result.hint);
        if (result.status === "verified") {
          setPhase("done");
          onVerified?.(result.name || "");
        } else if (result.status === "failed" || result.status === "expired" || result.status === "unavailable") {
          setPhase(result.status === "unavailable" ? "soon" : "failed");
          setError(result.message || "BankID avbröts.");
        }
      } catch (reason) {
        if (!stopped) {
          setPhase("failed");
          setError(reason instanceof Error ? reason.message : "BankID kunde inte kontrolleras");
        }
      }
    };
    const timer = window.setInterval(() => void tick(), 2000);
    void tick();
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [onVerified, phase]);

  const start = async () => {
    setError("");
    try {
      const started = await postIdentity<Start>("/api/identity/bankid/start");
      if (!started.configured) {
        setPhase("soon");
        return;
      }
      if (started.error) throw new Error(started.error);
      setAutoStartUrl(started.autoStartUrl || "");
      setQrImage(started.qrImage || "");
      setQrOrder(qrOrderFrom(started, null));
      setHint(started.hint || "Starta BankID-appen.");
      setPhase("wait");
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "BankID kunde inte startas";
      if (/kommer snart|failed to fetch|networkerror|load failed/i.test(message)) {
        setPhase("soon");
        return;
      }
      setPhase("failed");
      setError(message);
    }
  };

  if (!loggedIn) {
    return (
      <div className="mt-4 space-y-3">
        <button type="button" onClick={startBankId} className={buttonClass}>
          Logga in och verifiera med BankID
        </button>
        <p className="text-xs leading-snug text-muted">Logga in med Google eller e-post först. BankID öppnas direkt efter.</p>
      </div>
    );
  }

  const statusLabel = bankIdVerified ? "Verifierad" : idStatus === "pending" || phase === "wait" ? "Väntar" : "";

  return (
    <div className="mt-4 space-y-3">
      {statusLabel ? (
        <p className="text-sm font-semibold">{statusLabel}{verifiedName && idVerified ? ` · ${verifiedName}` : ""}</p>
      ) : null}
      {testMode && !idVerified && phase !== "done" && phase !== "soon" ? <BankIdTestModePanel /> : null}
      {phase === "soon" ? (
        <p className="rounded-2xl bg-sand px-3 py-3 text-sm leading-relaxed">
          BankID aktiveras så snart Idura-nycklarna är inlagda. Ingen verifiering görs innan dess, och kontot visas som inte verifierat.
        </p>
      ) : null}
      {phase === "wait" ? (
        <div className="rounded-2xl border border-line bg-paper p-4">
          <p className="text-sm">{hint || "Öppna BankID på den här enheten, eller skanna koden med en annan."}</p>
          {testMode ? <p className="mt-1 text-xs text-muted">Testläge: använd BankID-appen som är inställd för test (CUST).</p> : null}
          {autoStartUrl ? (
            <a href={autoStartUrl} className="mt-3 flex h-12 items-center justify-center rounded-full bg-brown text-sm font-semibold text-paper">
              Öppna BankID
            </a>
          ) : null}
          {animatedQr ? <img src={animatedQr} alt="BankID QR-kod" className="mx-auto mt-4 size-52 rounded-xl bg-white p-2" /> : null}
          <button type="button" onClick={() => void postIdentity("/api/identity/bankid/collect", { cancel: true }).finally(() => setPhase("idle"))} className="mt-3 w-full text-center text-sm font-semibold text-muted">
            Avbryt
          </button>
        </div>
      ) : null}
      {phase === "done" || bankIdVerified ? (
        <p className="rounded-2xl bg-sand px-3 py-3 text-sm">BankID är klart. Identiteten är verifierad.</p>
      ) : phase === "idle" || phase === "failed" ? (
        <button type="button" onClick={() => void start()} className={buttonClass}>
          {phase === "failed" ? "Försök igen" : "Starta BankID"}
        </button>
      ) : null}
      {error ? <p className="text-sm text-red-800">{error}</p> : null}
      {compact ? null : (
        <p className="text-xs leading-snug text-muted">
          Personnumret sparas krypterat på servern och visas aldrig för andra.
          {emphasis === "primary" ? " Har du inte BankID kan du i stället använda ID-handling och selfie." : null}
        </p>
      )}
    </div>
  );
}

type LoginStart = Start & { sessionId?: string; mode?: string };
type LoginCollect = Collect & { customToken?: string; created?: boolean };

async function postLogin<T>(path: string, body: Record<string, string>): Promise<T> {
  const base = paymentsApiBase();
  if (!base) throw new Error("BankID kommer snart");
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "login", ...body }),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (response.status === 404) throw new Error("BankID kommer snart");
  if (!response.ok) throw new Error(data.error || "BankID kunde inte startas");
  return data;
}

/**
 * Standalone "Fortsätt med BankID": starts BankID straight away (no Google/e-post first),
 * shows "Öppna BankID" + live QR, and signs in with the Firebase custom token velio-api returns.
 */
export function BankIdLogin({ onSignedIn }: { onSignedIn?: () => void }) {
  const bankIdStatus = useBankIdStatus();
  const testMode = bankIdStatus?.isTestMode === true;
  const [phase, setPhase] = useState<"starting" | "wait" | "signing" | "failed" | "soon">("starting");
  const [sessionId, setSessionId] = useState("");
  const [autoStartUrl, setAutoStartUrl] = useState("");
  const [qrImage, setQrImage] = useState("");
  const [qrOrder, setQrOrder] = useState<QrLive | null>(null);
  const animatedQr = useAnimatedQr(qrOrder, qrImage);
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setPhase("starting");
    setError("");
    void postLogin<LoginStart>("/api/identity/bankid/start", {})
      .then((started) => {
        if (!alive) return;
        if (!started.configured) {
          setPhase("soon");
          return;
        }
        if (!started.sessionId) throw new Error(started.error || "BankID kunde inte startas");
        setSessionId(started.sessionId);
        setAutoStartUrl(started.autoStartUrl || "");
        setQrImage(started.qrImage || "");
        setQrOrder(qrOrderFrom(started, null));
        setHint(started.hint || "Starta BankID-appen.");
        setPhase("wait");
      })
      .catch((reason: unknown) => {
        if (!alive) return;
        const message = reason instanceof Error ? reason.message : "BankID kunde inte startas";
        setPhase(/kommer snart/i.test(message) ? "soon" : "failed");
        setError(message);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (phase !== "wait" || !sessionId) return;
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await postLogin<LoginCollect>("/api/identity/bankid/collect", { sessionId });
        if (stopped) return;
        if (result.qrImage) setQrImage(result.qrImage);
        if (result.autoStartUrl) setAutoStartUrl(result.autoStartUrl);
        setQrOrder((current) => qrOrderFrom(result, current));
        if (result.hint) setHint(result.hint);
        if (result.status === "verified" && result.customToken) {
          stopped = true;
          setPhase("signing");
          const { signInWithBankIdToken } = await import("@/lib/firebase/auth");
          await signInWithBankIdToken(result.customToken);
          onSignedIn?.();
        } else if (result.status === "failed" || result.status === "expired" || result.status === "unavailable") {
          stopped = true;
          setPhase(result.status === "unavailable" ? "soon" : "failed");
          setError(result.message || "BankID avbröts.");
        }
      } catch (reason) {
        stopped = true;
        setPhase("failed");
        setError(reason instanceof Error ? reason.message : "BankID kunde inte kontrolleras");
      } finally {
        busy = false;
      }
    };
    const timer = window.setInterval(() => void tick(), 2000);
    void tick();
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [onSignedIn, phase, sessionId]);

  return (
    <div data-testid="bankid-login" className="mt-5 space-y-3">
      {testMode && phase !== "soon" ? <BankIdTestModePanel /> : null}
      {phase === "starting" ? <p className="rounded-2xl bg-sand px-4 py-3 text-center text-sm">Startar BankID…</p> : null}
      {phase === "signing" ? <p className="rounded-2xl bg-sand px-4 py-3 text-center text-sm font-semibold">BankID klart – loggar in…</p> : null}
      {phase === "soon" ? (
        <p className="rounded-2xl bg-sand px-4 py-3 text-center text-sm">BankID-inloggning aktiveras snart. Logga in med Google eller e-post så länge.</p>
      ) : null}
      {phase === "wait" ? (
        <div className="rounded-2xl border border-line bg-paper p-4">
          <p className="text-center text-sm">{hint || "Öppna BankID på den här enheten, eller skanna koden med en annan."}</p>
          {autoStartUrl ? (
            <a href={autoStartUrl} className="mt-3 flex h-12 items-center justify-center rounded-full bg-[#183E4F] text-[15px] font-semibold text-white">
              Öppna BankID
            </a>
          ) : null}
          {animatedQr ? <img src={animatedQr} alt="BankID QR-kod" className="mx-auto mt-4 size-52 rounded-xl bg-white p-2" /> : null}
          <button
            type="button"
            onClick={() => {
              if (sessionId) void postLogin("/api/identity/bankid/collect", { sessionId, cancel: "1" });
              setPhase("failed");
              setError("BankID avbröts.");
            }}
            className="mt-3 w-full text-center text-sm font-semibold text-muted"
          >
            Avbryt
          </button>
          <p className="mt-2 text-center text-xs text-muted">
            Skanna QR-koden med BankID-appen på en annan enhet.{testMode ? " Testläge: använd BankID-appen som är inställd för test (CUST)." : ""}
          </p>
        </div>
      ) : null}
      {phase === "failed" ? (
        <button type="button" onClick={() => setAttempt((value) => value + 1)} className="h-12 w-full rounded-full bg-[#183E4F] text-[15px] font-semibold text-white">
          Försök igen
        </button>
      ) : null}
      {error ? <p className="text-center text-sm text-red-700">{error}</p> : null}
      <p className="text-center text-xs leading-snug text-muted">
        BankID loggar in dig och verifierar kontot i ett steg. Personnumret sparas krypterat och visas aldrig för andra.
      </p>
    </div>
  );
}
