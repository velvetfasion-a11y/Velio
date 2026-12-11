"use client";

import { useEffect, useState } from "react";
import { Phone } from "lucide-react";
import { CallActionSheet, CallOverlay, MissedCallCard, useCall } from "@/components/velio/call-screen";
import { callEngine } from "@/lib/calls/engine";
import { bridgeSignaling, demoCallId, firestoreSignaling, localBridge } from "@/lib/calls/signal";
import { asset } from "@/lib/velio/asset";

/**
 * Real calls start from a confirmed booking inside the app (CallHost). The two-sided demo room is a
 * local development tool only: the GitHub Pages build (NEXT_PUBLIC_STATIC=1) never ships it.
 */
const demoAllowed = process.env.NEXT_PUBLIC_STATIC !== "1";

export default function SamtalPage() {
  if (!demoAllowed) return <CallsLiveInApp />;
  return <DemoRoom />;
}

function CallsLiveInApp() {
  return (
    <main className="grid min-h-dvh place-items-center bg-white px-6 text-center text-ink">
      <div className="max-w-sm">
        <p className="font-serif text-2xl tracking-[0.22em]">VELIO</p>
        <h1 className="mt-4 text-[26px] font-semibold tracking-[-0.02em]">Samtal startas i appen</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          Du kan ringa din kund eller hjälpare från en bekräftad bokning när du är inloggad. Öppna Velio och gå till ditt uppdrag.
        </p>
        <a href={asset("/?app=1")} className="mt-6 inline-flex h-11 items-center rounded-full bg-ink px-5 text-[14px] font-semibold text-white">
          Öppna Velio
        </a>
      </div>
    </main>
  );
}

type Role = "kund" | "utforare";

function roleFromLocation(): Role {
  if (typeof window === "undefined") return "kund";
  return new URLSearchParams(window.location.search).get("roll") === "utforare" ? "utforare" : "kund";
}

function roomFromLocation() {
  if (typeof window === "undefined") return "";
  const value = new URLSearchParams(window.location.search).get("rum") || "";
  return /^[A-Za-z0-9]{4,24}$/.test(value) ? value : "";
}

function DemoRoom() {
  const view = useCall();
  const [role, setRole] = useState<Role>("kund");
  const [room, setRoom] = useState("");
  const [bridge, setBridge] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const nextRole = roleFromLocation();
    const nextRoom = roomFromLocation() || Math.random().toString(36).slice(2, 8);
    const nextBridge = localBridge();
    setRole(nextRole);
    setRoom(nextRoom);
    setBridge(nextBridge);
    const signal = nextBridge ? bridgeSignaling(nextBridge) : firestoreSignaling();
    const selfId = nextRole === "kund" ? "demo-customer" : "demo-worker";
    const selfName = nextRole === "kund" ? "Demo-kund" : "Demo-utförare";
    const stop = callEngine.watchDemo({ room: nextRoom, selfId, selfName, signal });
    setReady(true);
    return stop;
  }, []);

  const peerName = role === "kund" ? "Demo-utförare" : "Demo-kund";
  const selfName = role === "kund" ? "Demo-kund" : "Demo-utförare";
  const otherRole = role === "kund" ? "utforare" : "kund";
  const otherHref = room ? `?roll=${otherRole}&rum=${room}${bridge ? `&bridge=${encodeURIComponent(bridge)}` : ""}` : "";

  return (
    <div className="relative flex min-h-dvh justify-center bg-[#E8E2DA] md:items-center md:p-8">
      <div className="relative flex min-h-dvh w-full max-w-[420px] flex-col bg-[#FAF8F5] md:min-h-[760px] md:rounded-[2rem] md:shadow-2xl">
        <p className="pt-8 text-center font-serif text-[1.4rem] tracking-[0.28em]">VELIO</p>
        <div className="px-5 pt-6">
          <p className="text-[13px] text-[#8A8178]">Du är</p>
          <h1 className="mt-1 text-[28px] font-semibold tracking-[-0.03em]">{selfName}</h1>
          <p className="mt-4 text-[13px] text-[#8A8178]">Rum</p>
          <p className="mt-1 text-[20px] font-semibold tracking-[0.08em]">{room || "····"}</p>
          {otherHref ? (
            <a href={otherHref} className="mt-2 block text-[13px] text-[#6B4226]">
              Öppna den andra sidan
            </a>
          ) : null}
          <div className="mt-8 flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-full bg-[#1A1A1A] text-sm font-semibold text-white">
              {peerName.split("-").map((part) => part[0]).join("").slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[16px] font-semibold">{peerName}</p>
              <p className="text-[13px] text-[#8A8178]">Demo</p>
            </div>
            <button type="button" aria-label="Ring" disabled={!ready} onClick={() => setSheet(true)} className="grid size-11 place-items-center rounded-full bg-white active:scale-[0.96]">
              <Phone className="size-5" />
            </button>
          </div>
          {view.phase === "missed" ? (
            <div className="mt-6">
              <MissedCallCard />
            </div>
          ) : null}
        </div>
        {sheet && view.phase === "idle" ? (
          <CallActionSheet
            name={peerName}
            masked={false}
            proxyNumber=""
            error=""
            onClose={() => setSheet(false)}
            onPhone={() => undefined}
            onApp={() => {
              setSheet(false);
              void callEngine.placeCall({
                selfId: role === "kund" ? "demo-customer" : "demo-worker",
                selfName,
                peerId: role === "kund" ? "demo-worker" : "demo-customer",
                peerName,
                demo: true,
                room,
                signal: bridge ? bridgeSignaling(bridge) : firestoreSignaling(),
              });
            }}
          />
        ) : null}
        <CallOverlay contained />
        <p className="sr-only">{demoCallId(room || "x")}</p>
      </div>
    </div>
  );
}
