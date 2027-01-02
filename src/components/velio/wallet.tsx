"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, CircleHelp, Eye, EyeOff, Globe, History, Landmark, Lock, UserRound } from "lucide-react";
import { INSTANT_FEE_LABEL, WITHDRAW_LOCK_NOTE, normalizeWallet, payoutFee, unlockInLabel, type PayoutSpeed } from "@/lib/velio/wallet";
import { refreshWalletBalance } from "@/lib/velio/wallet-sync";
import { useVelio } from "@/lib/velio/store";
import { PayoutAccountCard } from "@/components/velio/payout-account";
import { openSupportChat } from "@/components/velio/support-sheet";
import { paymentsMode } from "@/lib/stripe/config";
import { BANK_ERRORS, normalizeBankAccount } from "@/lib/velio/se-bank-account";
import { cn } from "@/lib/cn";
import { safeError } from "@/lib/velio/safe-error";

/**
 * "Ta ut pengar" (helper withdrawal), redesigned after Julia's mockup.
 * Same withdrawal call, fees and history as before. Bank details are entered in a collapsed section,
 * sent to Stripe through velio-api when the helper chooses "Spara bankuppgifter", and only shown masked afterwards.
 */

const GREEN = "#1F3D2B";

function kr(value: number) {
  return `${value.toLocaleString("sv-SE")} kr`;
}

const SPEEDS: { id: PayoutSpeed; title: string; note: string; price: string }[] = [
  { id: "standard", title: "Standard", note: "Minst 3 bankdagar + bankens tid", price: "Gratis" },
  { id: "instant", title: "Direkt", note: "", price: INSTANT_FEE_LABEL },
];

type Done = { amount: number; fee: number; net: number; speed: PayoutSpeed };
type BankKind = "clearing" | "iban";
type SavedBank = { last4: string; bankName: string; kind: "bank" | "card" | "" };

function digitsOf(value: string) {
  return value.replace(/\D/g, "");
}

/** Swedish IBAN display mask: "SE•• •••• 1234". */
export function WalletScreen() {
  const go = useVelio((state) => state.go);
  const goBack = useVelio((state) => state.goBack);
  const stored = useVelio((state) => state.wallet);
  const profile = useVelio((state) => state.profile);
  const verifiedName = useVelio((state) => state.verifiedName);
  const showToast = useVelio((state) => state.showToast);
  const wallet = normalizeWallet(stored);
  const [speed, setSpeed] = useState<PayoutSpeed>("standard");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [hideBalance, setHideBalance] = useState(false);
  const requestId = useRef("");

  // Bank details: kept in component state only, never written to Firestore, localStorage or the store.
  const [bankOpen, setBankOpen] = useState(false);
  const [bankKind, setBankKind] = useState<BankKind>("clearing");
  const [clearing, setClearing] = useState("");
  const [account, setAccount] = useState("");
  const [iban, setIban] = useState("");
  const [bankTouched, setBankTouched] = useState(false);
  const [changing, setChanging] = useState(false);
  const [justSaved, setJustSaved] = useState<SavedBank | null>(null);
  const [saveWanted, setSaveWanted] = useState(false);
  const [saveSheet, setSaveSheet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [review, setReview] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void refreshWalletBalance();
  }, []);

  const connected = wallet.account.state === "connected";
  const savedBank: SavedBank | null =
    justSaved ??
    (connected && wallet.account.last4
      ? { last4: wallet.account.last4, bankName: wallet.account.bankName || "", kind: wallet.account.kind }
      : null);
  const hasSaved = Boolean(savedBank) && !changing;

  const numeric = Number(amount) || 0;
  const fee = payoutFee(speed, numeric);
  const net = Math.max(0, numeric - fee);
  const tooHigh = numeric > wallet.available;
  const tooLow = speed === "instant" && numeric > 0 && numeric <= fee;
  const unlockIn = wallet.locked > 0 ? unlockInLabel(wallet.lockedUntil) : "";

  // Validate the typed bank details with the same rules as velio-api.
  const bankEntered = bankKind === "iban" ? iban.trim().length > 0 : clearing.trim().length > 0 || account.trim().length > 0;
  let bankCheck: { ok: boolean; last4: string; message: string } = { ok: false, last4: "", message: "" };
  if (bankEntered) {
    try {
      if (bankKind === "iban") {
        const result = normalizeBankAccount({ iban });
        bankCheck = { ok: true, last4: result.last4, message: "" };
      } else {
        if (!clearing.trim() || !account.trim()) throw new Error("");
        const result = normalizeBankAccount({ clearing, account });
        bankCheck = { ok: true, last4: result.last4, message: "" };
      }
    } catch (reason) {
      const message = reason instanceof Error && reason.message ? reason.message : "Fyll i både clearingnummer och kontonummer.";
      bankCheck = { ok: false, last4: "", message };
    }
  }
  const bankComplete = bankKind === "iban" ? iban.replace(/\s/g, "").length >= 24 : digitsOf(clearing).length >= 4 && digitsOf(account).length >= 6;
  const showBankError = bankEntered && !bankCheck.ok && (bankTouched || bankComplete);

  const canReview = connected && !busy && numeric > 0 && !tooHigh && !tooLow && accepted && !changing;
  const destinationOk = connected && !changing;

  const personName = (verifiedName || profile.name || "").trim();

  const confirm = async () => {
    if (!canReview || !destinationOk) return;
    setBusy(true);
    // One id per attempt, so a retry after a network error cannot pay out twice.
    if (!requestId.current) requestId.current = crypto.randomUUID();
    try {
      const { withdraw } = await import("@/lib/stripe/api");
      const result = await withdraw(numeric, speed, requestId.current);
      requestId.current = "";
      setReview(false);
      setDone({ amount: result.amount, fee: result.fee, net: result.net, speed });
      setAmount("");
      setAccepted(false);
      await refreshWalletBalance();
    } catch (reason) {
      showToast(safeError(reason, "Uttaget gick inte att genomföra", "payout"));
    } finally {
      setBusy(false);
    }
  };

  const clearBankInputs = () => {
    setClearing("");
    setAccount("");
    setIban("");
    setBankTouched(false);
  };

  const onSaveToggle = () => {
    setSaveError("");
    if (saveWanted) {
      setSaveWanted(false);
      return;
    }
    if (hasSaved && !bankEntered) {
      // Already saved: nothing new to save.
      return;
    }
    if (!bankCheck.ok) {
      setBankOpen(true);
      setBankTouched(true);
      setSaveError(bankEntered ? bankCheck.message : "Fyll i ditt bankkonto först.");
      return;
    }
    setSaveSheet(true);
  };

  const saveBank = async () => {
    if (!bankCheck.ok || saving) return;
    setSaving(true);
    setSaveError("");
    const payload = bankKind === "iban" ? { iban: iban.replace(/\s/g, "").toUpperCase() } : { clearing: digitsOf(clearing), account: digitsOf(account) };
    const last4 = bankCheck.last4;
    try {
      let bankName = "";
      if (paymentsMode() !== "demo") {
        const { savePayoutBank } = await import("@/lib/stripe/api");
        const result = await savePayoutBank(payload);
        bankName = result.bankName || "";
        await refreshWalletBalance();
        setJustSaved({ last4: result.bankLast4 || last4, bankName, kind: "bank" });
      } else {
        setJustSaved({ last4, bankName: "", kind: "bank" });
      }
      clearBankInputs();
      setChanging(false);
      setBankOpen(false);
      setSaveWanted(true);
      setSaveSheet(false);
      setSetupNeeded(false);
    } catch (reason) {
      const code = (reason as { code?: string })?.code || "";
      if (code === "payout_setup_required" || code === "bank_change_external") setSetupNeeded(true);
      setSaveError(safeError(reason, "Bankkontot kunde inte sparas. Försök igen.", "payout"));
      setSaveSheet(false);
    } finally {
      setSaving(false);
    }
  };

  const maskedLabel = savedBank
    ? savedBank.kind === "card"
      ? `Kort •••• ${savedBank.last4}`
      : `${savedBank.bankName ? savedBank.bankName + " " : ""}•••• ${savedBank.last4}`
    : "";

  const sheetMask = bankCheck.last4 || savedBank?.last4 || "";

  return (
    <div className="overflow-x-hidden bg-white px-5 pt-2 pb-[calc(2rem+env(safe-area-inset-bottom))] text-[#111111]" data-payout-page>
      {/* Header: back · VELIO · help */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center pt-1">
        <button type="button" aria-label="Tillbaka" onClick={() => goBack()} className="grid size-11 place-items-center justify-self-start rounded-full">
          <ArrowLeft className="size-6" strokeWidth={1.8} />
        </button>
        <button type="button" onClick={() => go("home")} className="justify-self-center font-serif text-[1.7rem] leading-none font-medium tracking-[0.28em]">
          VELIO
        </button>
        <button
          type="button"
          aria-label="Hjälp"
          onClick={() => openSupportChat({ entry: "wallet" })}
          className="grid size-11 place-items-center justify-self-end rounded-full"
        >
          <CircleHelp className="size-7" strokeWidth={1.6} />
        </button>
      </div>

      <h1 className="mt-3 text-[2.35rem] leading-tight font-extrabold tracking-[-0.03em]">Ta ut pengar</h1>

      {/* Balance card */}
      <section className="relative mt-4 overflow-hidden rounded-[1.25rem] px-5 pt-5 pb-6 text-white" style={{ background: GREEN }} aria-label="Tillgängligt saldo">
        <svg aria-hidden className="pointer-events-none absolute inset-y-0 right-0 h-full w-[62%]" viewBox="0 0 240 130" preserveAspectRatio="none" fill="none">
          {Array.from({ length: 14 }).map((_, i) => (
            <path
              key={i}
              d={`M${-10 + i * 3} ${120 - i * 2} C ${70 + i * 2} ${130 - i * 6}, ${120 + i * 2} ${20 + i * 5}, ${250} ${10 + i * 7}`}
              stroke="#7FD1A0"
              strokeOpacity={0.16 + (i % 4) * 0.05}
              strokeWidth="1"
            />
          ))}
          {Array.from({ length: 10 }).map((_, i) => (
            <path
              key={`b${i}`}
              d={`M${60 + i * 4} 140 C ${120 + i * 3} ${90 - i * 4}, ${170} ${110 - i * 3}, ${250} ${60 + i * 6}`}
              stroke="#9BE3B8"
              strokeOpacity={0.14 + (i % 3) * 0.06}
              strokeWidth="1"
            />
          ))}
        </svg>
        <div className="relative">
          <div className="flex items-center gap-2">
            <p className="text-[1rem] font-medium text-white/90">Tillgängligt saldo</p>
            <button
              type="button"
              aria-label={hideBalance ? "Visa saldo" : "Dölj saldo"}
              aria-pressed={hideBalance}
              onClick={() => setHideBalance((v) => !v)}
              className="grid size-8 place-items-center rounded-full text-white/90"
            >
              {hideBalance ? <EyeOff className="size-5" strokeWidth={1.8} /> : <Eye className="size-5" strokeWidth={1.8} />}
            </button>
          </div>
          <p className="mt-1 text-[2.9rem] leading-none font-extrabold tracking-[-0.02em] tabular-nums" data-payout-balance>
            {hideBalance ? "•••• kr" : kr(wallet.available)}
          </p>
          {wallet.locked > 0 ? (
            <p className="mt-3 text-[0.8125rem] font-medium text-white/75 tabular-nums">
              {kr(wallet.locked)} · {WITHDRAW_LOCK_NOTE}
              {unlockIn ? " · " + unlockIn : ""}
            </p>
          ) : null}
        </div>
      </section>

      {/* Personal details */}
      <section className="mt-4 flex items-center gap-3 rounded-[1.1rem] bg-[#F5F6F5] px-4 py-3" aria-label="Personuppgifter">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[#E3F1E6]" style={{ color: GREEN }}>
          <UserRound className="size-6" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[1.0625rem] font-bold">Personuppgifter</p>
          <p className="truncate text-[0.9375rem] text-[#5B6168]">{personName ? personName : "Hämtade från din profil"}</p>
          {personName ? <p className="text-[0.8125rem] text-[#5B6168]">Hämtade från din profil</p> : null}
        </div>
        <button type="button" onClick={() => go("edit")} className="shrink-0 px-1 text-[1rem] font-semibold" style={{ color: GREEN }}>
          Ändra
        </button>
      </section>

      <Divider />

      {/* Payout account: collapsed by default */}
      <section aria-label="Utbetalningskonto">
        <h2 className="text-[1.5rem] font-extrabold tracking-[-0.02em]">Utbetalningskonto</h2>
        <div className="mt-3 overflow-hidden rounded-[1rem] border border-[#E3E5E4] bg-white">
          <button
            type="button"
            aria-expanded={bankOpen}
            aria-controls="payout-bank-panel"
            onClick={() => setBankOpen((v) => !v)}
            className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left"
            data-payout-bank-toggle
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#E3F1E6]" style={{ color: GREEN }}>
              <Landmark className="size-5" strokeWidth={1.8} />
            </span>
            <span className="min-w-0 flex-1">
              {hasSaved && savedBank ? (
                <>
                  <span className="block truncate text-[1.0625rem] font-bold tabular-nums" data-payout-masked>
                    {maskedLabel}
                  </span>
                  <span className="block text-[0.875rem] text-[#5B6168]">
                    Sparat för uttag
                  </span>
                </>
              ) : (
                <>
                  <span className="block text-[1.0625rem] font-bold">{changing ? "Nytt bankkonto" : "Bankkonto eller IBAN"}</span>
                  <span className="flex items-center gap-1 text-[0.875rem] text-[#5B6168]">
                    <Lock className="size-3.5" /> {bankCheck.ok ? `Ifyllt •••• ${bankCheck.last4}` : "Tryck för att fylla i"}
                  </span>
                </>
              )}
            </span>
            {hasSaved ? (
              <span className="shrink-0 text-[1rem] font-semibold" style={{ color: GREEN }}>
                Ändra
              </span>
            ) : null}
            <ChevronDown className={cn("size-5 shrink-0 text-[#5B6168] transition-transform duration-300", bankOpen && "rotate-180")} />
          </button>

          <div
            id="payout-bank-panel"
            className={cn("grid transition-[grid-template-rows] duration-300 ease-out", bankOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}
            aria-hidden={!bankOpen}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="border-t border-[#ECEEED] px-4 pt-3 pb-4">
                {hasSaved && savedBank ? (
                  <div className="flex items-center gap-3">
                    <p className="min-w-0 flex-1 text-[1rem] tabular-nums">
                      <span className="font-semibold">{maskedLabel}</span>
                      <span className="block text-[0.875rem] text-[#5B6168]">Kontonumret visas inte igen.</span>
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setChanging(true);
                        setSaveWanted(false);
                        setJustSaved(null);
                      }}
                      className="h-10 shrink-0 rounded-full border border-[#D9DCDA] px-4 text-[0.9375rem] font-semibold"
                    >
                      Byt konto
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-1 rounded-[0.9rem] bg-[#F1F2F2] p-1" role="tablist" aria-label="Kontotyp">
                      {(["clearing", "iban"] as const).map((kind) => {
                        const active = bankKind === kind;
                        const Icon = kind === "clearing" ? Landmark : Globe;
                        return (
                          <button
                            key={kind}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            tabIndex={bankOpen ? 0 : -1}
                            onClick={() => {
                              setBankKind(kind);
                              setBankTouched(false);
                              setSaveError("");
                            }}
                            className={cn(
                              "flex h-12 items-center justify-center gap-2 rounded-[0.7rem] text-[1rem] font-semibold transition",
                              active ? "bg-white shadow-[0_1px_4px_rgba(17,17,17,0.10)]" : "text-[#4B5563]",
                            )}
                            style={active ? { color: GREEN } : undefined}
                          >
                            <Icon className="size-5" strokeWidth={1.8} />
                            {kind === "clearing" ? "Bankkonto" : "IBAN"}
                          </button>
                        );
                      })}
                    </div>
                    {bankKind === "clearing" ? (
                      <div className="mt-4 grid grid-cols-2 gap-3">
                        <Field label="Clearingnummer">
                          <input
                            value={clearing}
                            inputMode="numeric"
                            autoComplete="off"
                            placeholder="XXXX"
                            aria-label="Clearingnummer"
                            tabIndex={bankOpen ? 0 : -1}
                            onChange={(e) => setClearing(e.target.value.replace(/[^\d\-\s]/g, "").slice(0, 6))}
                            onBlur={() => setBankTouched(true)}
                            className="h-14 w-full rounded-[0.8rem] border border-[#D9DCDA] px-4 text-[1.0625rem] tracking-[0.04em] tabular-nums outline-none focus:border-[#1F3D2B]"
                          />
                        </Field>
                        <Field label="Kontonummer">
                          <input
                            value={account}
                            inputMode="numeric"
                            autoComplete="off"
                            placeholder="XXX XXX XXXX"
                            aria-label="Kontonummer"
                            tabIndex={bankOpen ? 0 : -1}
                            onChange={(e) => setAccount(e.target.value.replace(/[^\d\-\s]/g, "").slice(0, 17))}
                            onBlur={() => setBankTouched(true)}
                            className="h-14 w-full rounded-[0.8rem] border border-[#D9DCDA] px-4 text-[1.0625rem] tracking-[0.04em] tabular-nums outline-none focus:border-[#1F3D2B]"
                          />
                        </Field>
                      </div>
                    ) : (
                      <div className="mt-4">
                        <Field label="IBAN">
                          <input
                            value={iban}
                            autoCapitalize="characters"
                            autoComplete="off"
                            placeholder="SEXX XXXX XXXX XXXX XXXX XXXX"
                            aria-label="IBAN"
                            tabIndex={bankOpen ? 0 : -1}
                            onChange={(e) => setIban(e.target.value.replace(/[^a-zA-Z0-9\s]/g, "").toUpperCase().slice(0, 29))}
                            onBlur={() => setBankTouched(true)}
                            className="h-14 w-full rounded-[0.8rem] border border-[#D9DCDA] px-4 text-[1.0625rem] tracking-[0.04em] tabular-nums outline-none focus:border-[#1F3D2B]"
                          />
                        </Field>
                      </div>
                    )}
                    <p className="mt-2 text-[0.875rem] text-[#6B7280]">Kontot ska stå i ditt namn.</p>
                    {showBankError ? (
                      <p className="mt-1 text-[0.875rem] text-[#9B2C2C]" role="alert">
                        {bankCheck.message || BANK_ERRORS.account}
                      </p>
                    ) : null}
                    {changing ? (
                      <button
                        type="button"
                        onClick={() => {
                          setChanging(false);
                          clearBankInputs();
                        }}
                        className="mt-2 text-[0.9375rem] font-semibold text-[#5B6168]"
                      >
                        Behåll sparat konto
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
        {!connected || setupNeeded ? (
          setupOpen || setupNeeded ? (
            <div className="mt-3">
              <PayoutAccountCard account={wallet.account} />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSetupOpen(true)}
              className="mt-3 flex min-h-12 w-full items-center gap-3 rounded-[1rem] bg-[#F5F6F5] px-4 py-2.5 text-left"
              data-payout-setup
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#E3F1E6]" style={{ color: GREEN }}>
                <Landmark className="size-[1.1rem]" strokeWidth={1.9} />
              </span>
              <span className="min-w-0 flex-1 text-[0.9375rem] font-semibold">
                {wallet.account.state === "pending" ? "Slutför utbetalningsregistreringen" : "Registrering saknas"}
              </span>
              <span className="shrink-0 text-[0.9375rem] font-semibold" style={{ color: GREEN }}>
                {wallet.account.state === "pending" ? "Fortsätt" : "Kom igång"} ›
              </span>
            </button>
          )
        ) : null}
      </section>

      {/* Save bank details: directly above Belopp */}
      <button
        type="button"
        role="switch"
        aria-checked={saveWanted || (hasSaved && !bankEntered)}
        onClick={onSaveToggle}
        className="mt-4 flex min-h-14 w-full items-center gap-3 rounded-[1rem] border border-[#E3E5E4] bg-white px-4 py-2.5 text-left"
        data-payout-save-toggle
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#E3F1E6]" style={{ color: GREEN }}>
          <Lock className="size-[1.1rem]" strokeWidth={1.9} />
        </span>
        <span className="min-w-0 flex-1 text-[1rem] font-semibold">
          {hasSaved && !bankEntered ? "Bankuppgifter sparade" : "Spara bankuppgifter"}
          {hasSaved && savedBank && !bankEntered ? <span className="block text-[0.875rem] font-normal text-[#5B6168] tabular-nums">{maskedLabel}</span> : null}
        </span>
        <span
          aria-hidden
          className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200", saveWanted || (hasSaved && !bankEntered) ? "" : "bg-[#D1D5DB]")}
          style={saveWanted || (hasSaved && !bankEntered) ? { background: GREEN } : undefined}
        >
          <span
            className={cn(
              "absolute top-0.5 left-0.5 size-6 rounded-full bg-white shadow transition-transform duration-200",
              saveWanted || (hasSaved && !bankEntered) ? "translate-x-5" : "translate-x-0",
            )}
          />
        </span>
      </button>
      {saveError ? (
        <p className="mt-2 text-[0.875rem] text-[#9B2C2C]" role="alert">
          {saveError}
        </p>
      ) : null}

      <Divider />

      {done ? (
        <section className="rounded-[1.1rem] border border-[#E3E5E4] p-4" data-payout-done>
          <p className="flex items-center gap-2 font-semibold">
            <span className="grid size-6 place-items-center rounded-full bg-[#E3F1E6]" style={{ color: GREEN }}>
              <Check className="size-4" />
            </span>
            Uttaget är på väg
          </p>
          <dl className="mt-3 space-y-2 text-[1rem]">
            <Row label="Belopp" value={kr(done.amount)} />
            <Row label="Avgift" value={kr(done.fee)} />
            <Row label="Du får" value={kr(done.net)} strong />
            <Row label="Tid" value={done.speed === "instant" ? "Direkt" : "Standard"} />
          </dl>
          <button type="button" onClick={() => setDone(null)} className="mt-4 h-12 w-full rounded-full border border-[#D9DCDA] font-semibold">
            Klart
          </button>
        </section>
      ) : (
        <>
          {/* Amount */}
          <section aria-label="Belopp">
            <h2 className="text-[1.5rem] font-extrabold tracking-[-0.02em]">Belopp</h2>
            <div className="mt-3 flex h-16 items-center gap-2 rounded-[0.9rem] border border-[#D9DCDA] pr-2 pl-4">
              <input
                id="payout-amount"
                value={amount ? Number(amount).toLocaleString("sv-SE") : ""}
                inputMode="numeric"
                placeholder="0"
                aria-label="Belopp att ta ut"
                onChange={(event) => {
                  setAmount(event.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 7));
                  requestId.current = "";
                }}
                className="min-w-0 flex-1 bg-transparent text-[1.5rem] font-bold tabular-nums outline-none"
              />
              <span className="text-[1.5rem] font-bold">kr</span>
              <button
                type="button"
                disabled={wallet.available <= 0}
                onClick={() => {
                  setAmount(String(Math.floor(wallet.available)));
                  requestId.current = "";
                }}
                className="ml-2 h-11 shrink-0 rounded-[0.7rem] bg-[#E3F1E6] px-4 text-[1rem] font-semibold disabled:opacity-40"
                style={{ color: GREEN }}
              >
                Ta ut allt
              </button>
            </div>
            {tooHigh ? <p className="mt-2 text-[0.9375rem] text-[#9B2C2C]">Högre än tillgängligt belopp.</p> : null}
            {tooLow ? <p className="mt-2 text-[0.9375rem] text-[#9B2C2C]">Beloppet måste vara högre än avgiften.</p> : null}
          </section>

          <Divider />

          {/* Speed */}
          <section aria-label="Utbetalning">
            <h2 className="text-[1.5rem] font-extrabold tracking-[-0.02em]">Utbetalning</h2>
            <div className="mt-2 divide-y divide-[#ECEEED]" role="radiogroup" aria-label="Utbetalningstid">
              {SPEEDS.map((option) => {
                const active = speed === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setSpeed(option.id);
                      requestId.current = "";
                    }}
                    className="flex w-full items-center gap-3 py-3 text-left"
                  >
                    <span className={cn("grid size-6 shrink-0 place-items-center rounded-full border-2", active ? "" : "border-[#C9CCCA]")} style={active ? { borderColor: GREEN } : undefined}>
                      {active ? <span className="size-3 rounded-full" style={{ background: GREEN }} /> : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1.0625rem] font-bold">{option.title}</span>
                      {option.note ? <span className="block text-[0.9375rem] text-[#5B6168]">{option.note}</span> : null}
                    </span>
                    <span className={cn("shrink-0 text-[1rem] font-semibold", option.id === "standard" ? "" : "text-[#111111]")} style={option.id === "standard" ? { color: GREEN } : undefined}>
                      {option.price}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between border-t border-[#ECEEED] pt-3 text-[1.125rem]">
              <span className="font-bold">Du får</span>
              <span className="text-[1.25rem] font-extrabold tabular-nums" data-payout-net>
                {kr(net)}
              </span>
            </div>
            {fee > 0 ? <p className="mt-1 text-right text-[0.875rem] text-[#5B6168] tabular-nums">Avgift {kr(fee)}</p> : null}
          </section>

          {/* Terms */}
          <label className="mt-5 flex items-start gap-3">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 size-6 shrink-0 rounded border-[#C9CCCA] accent-[#1F3D2B]"
              data-payout-terms
            />
            <span className="text-[0.9375rem] leading-snug">
              Jag godkänner{" "}
              <a href="/terms" target="_blank" rel="noreferrer" className="underline">
                Velios villkor
              </a>{" "}
              och{" "}
              <a href="https://stripe.com/legal/connect-account" target="_blank" rel="noreferrer" className="underline">
                betalpartnerns avtal
              </a>
              .
            </span>
          </label>

          <button
            type="button"
            disabled={!canReview || !destinationOk}
            onClick={() => setReview(true)}
            className="mt-4 flex h-14 w-full items-center justify-center gap-3 rounded-[0.9rem] text-[1.125rem] font-bold text-white transition active:scale-[0.99] disabled:opacity-60"
            style={{ background: GREEN }}
            data-payout-review
          >
            Granska uttag <ArrowRight className="size-5" />
          </button>
          {!connected ? <p className="mt-2 text-center text-[0.9375rem] text-[#5B6168]">Lägg till ett utbetalningskonto för att ta ut pengar.</p> : null}
          {connected && changing ? <p className="mt-2 text-center text-[0.9375rem] text-[#5B6168]">Spara det nya bankkontot för att ta ut pengar.</p> : null}
        </>
      )}

      <button
        type="button"
        onClick={() => {
          setShowHistory((v) => !v);
          if (!showHistory) setTimeout(() => historyRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
        }}
        aria-expanded={showHistory}
        className="mx-auto mt-5 flex items-center gap-2 text-[1rem] font-medium underline underline-offset-4"
      >
        <History className="size-5" strokeWidth={1.8} /> Utbetalningshistorik
      </button>

      <div ref={historyRef}>
        {showHistory ? (
          <ul className="mt-3 divide-y divide-[#ECEEED] overflow-hidden rounded-[1.1rem] border border-[#E3E5E4] bg-white" data-payout-history>
            {wallet.txs.length ? (
              wallet.txs.map((tx) => (
                <li key={tx.id} className="px-4 py-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="font-semibold">{tx.title}</p>
                    <p className={cn("font-semibold tabular-nums", tx.amount < 0 ? "text-[#111111]" : "")} style={tx.amount < 0 ? undefined : { color: GREEN }}>
                      {tx.amount > 0 ? "+" : ""}
                      {kr(tx.amount)}
                    </p>
                  </div>
                  <p className="text-[0.8125rem] text-[#5B6168]">
                    {tx.at}
                    {tx.note ? ` · ${tx.note}` : ""}
                  </p>
                </li>
              ))
            ) : (
              <li className="px-4 py-4 text-[1rem] text-[#5B6168]">Inga utbetalningar ännu.</li>
            )}
          </ul>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => openSupportChat({ entry: "wallet" })}
        className="mt-4 flex min-h-14 w-full items-center gap-3 rounded-[1.1rem] border border-[#E3E5E4] bg-white px-4 py-3 text-left"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#FEF3C7] text-[1.25rem]">💸</span>
        <span className="min-w-0 flex-1 text-[1rem] font-semibold">Saknar du en betalning?</span>
        <span aria-hidden className="text-[#5B6168]">›</span>
      </button>

      {/* Confirm saving bank details */}
      {saveSheet ? (
        <Sheet onClose={() => (saving ? undefined : setSaveSheet(false))} label="Spara bankuppgifter">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-[#E3F1E6]" style={{ color: GREEN }}>
            <Landmark className="size-7" strokeWidth={1.8} />
          </span>
          <p className="mt-3 text-center text-[1.25rem] font-bold tabular-nums" data-payout-save-question>
            Spara kontot •••• {sheetMask} för framtida uttag?
          </p>
          <p className="mt-1 flex items-center justify-center gap-1.5 text-center text-[0.875rem] text-[#5B6168]">
            <Lock className="size-3.5" /> Skickas krypterat till vår betalpartner.
          </p>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <button type="button" disabled={saving} onClick={() => setSaveSheet(false)} className="h-13 min-h-12 rounded-full border border-[#D9DCDA] text-[1rem] font-semibold">
              Avbryt
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveBank()}
              className="min-h-12 rounded-full text-[1rem] font-semibold text-white disabled:opacity-50"
              style={{ background: GREEN }}
              data-payout-save-confirm
            >
              {saving ? "Sparar…" : "Spara"}
            </button>
          </div>
        </Sheet>
      ) : null}

      {/* Review withdrawal */}
      {review ? (
        <Sheet onClose={() => (busy ? undefined : setReview(false))} label="Granska uttag">
          <p className="text-center text-[1.25rem] font-bold">Granska uttag</p>
          <dl className="mt-4 space-y-2.5 text-[1rem]">
            <Row label="Belopp" value={kr(numeric)} />
            <Row label="Avgift" value={fee > 0 ? kr(fee) : "Gratis"} />
            <Row label="Du får" value={kr(net)} strong />
            <Row label="Tid" value={speed === "instant" ? "Direkt" : "Standard · minst 3 bankdagar"} />
            {savedBank ? <Row label="Till" value={maskedLabel} /> : null}
          </dl>
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirm()}
            className="mt-5 flex h-14 w-full items-center justify-center gap-2 rounded-[0.9rem] text-[1.0625rem] font-bold text-white disabled:opacity-50"
            style={{ background: GREEN }}
            data-payout-confirm
          >
            {busy ? "Skickar…" : "Bekräfta uttag"}
          </button>
          <button type="button" disabled={busy} onClick={() => setReview(false)} className="mt-2 h-12 w-full rounded-full text-[1rem] font-semibold text-[#5B6168]">
            Avbryt
          </button>
        </Sheet>
      ) : null}
    </div>
  );
}

function Divider() {
  return <div className="my-5 h-px bg-[#ECEEED]" />;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-[0.9375rem] font-semibold">{label}</span>
      {children}
    </label>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className={strong ? "font-semibold" : "text-[#5B6168]"}>{label}</dt>
      <dd className={cn("tabular-nums", strong && "font-semibold")}>{value}</dd>
    </div>
  );
}

function Sheet({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={label}>
      <button type="button" aria-label="Stäng" onClick={onClose} className="absolute inset-0 bg-black/40" />
      <div className="velio-card-in relative w-full max-w-phone rounded-t-[1.5rem] bg-white px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(17,17,17,0.18)]">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D9DCDA]" />
        {children}
      </div>
    </div>
  );
}
