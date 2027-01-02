"use client";

import { useEffect } from "react";
import { captureInviteRef } from "@/lib/velio/invite-neighbours";

export function InviteRefCapture() {
  useEffect(() => {
    captureInviteRef();
  }, []);
  return null;
}
