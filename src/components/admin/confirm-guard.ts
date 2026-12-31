// Runtime protection: sensitive admin actions run only inside ConfirmSheet.
let active = 0;
let token = 0;
let capturedMessage = "";
let dac7Approved = false;

export function isAdminActionConfirmed(): boolean {
  return active > 0;
}

export function assertAdminConfirmed(): void {
  if (active <= 0) throw new Error("Bekräfta åtgärden först");
}

export function captureAdminMessage(message: string): boolean {
  if (active <= 0) return false;
  capturedMessage = message;
  return true;
}

export async function runConfirmedAdminAction<T>(fn: () => Promise<T> | T): Promise<{ value: T; message: string }> {
  if (active > 0) throw new Error("En annan åtgärd pågår");
  active++;
  const current = ++token;
  capturedMessage = "";
  try {
    const value = await fn();
    return { value, message: current === token ? capturedMessage : "" };
  } finally {
    active--;
  }
}

export function approveDac7Reveal(approved: boolean): void {
  if (approved) assertAdminConfirmed();
  dac7Approved = approved;
}

export function assertAdminRequest(path: string, init?: RequestInit): void {
  const method = (init?.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    assertAdminConfirmed();
    return;
  }
  if (/[?&]reveal=1(?:&|$)/.test(path)) {
    if (/^dac7\?/.test(path) && /[?&]format=csv(?:&|$)/.test(path)) {
      assertAdminConfirmed();
      return;
    }
    if (/^dac7\?/.test(path)) {
      if (!dac7Approved) throw new Error("Bekräfta åtgärden först");
      return;
    }
    assertAdminConfirmed();
    return;
  }
  if (/^users\/[^/?]+\/export(?:\?|$)/.test(path) || /^dac7\?.*(?:^|[?&])format=/.test(path) ||
      /^chats\/[^/?]+\/messages(?:\?|$)/.test(path) || /^jobs\/[^/?]+\/chat(?:\?|$)/.test(path)) {
    assertAdminConfirmed();
  }
}
