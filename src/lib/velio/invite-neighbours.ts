export const INVITE_TEXT = "Jag använder VELIO för hjälp med städning, trädgård och ärenden i grannskapet. Testa du också! 🏡";
export const INVITE_STORAGE_KEY = "velio-ref";

export function inviteUrl(accountId: string | null): string {
  const code = accountId && !accountId.includes("@") ? accountId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8) : "";
  return code ? `https://velio.nu/?ref=${code}` : "https://velio.nu/";
}

export function captureInviteRef(): void {
  try {
    const ref = new URLSearchParams(window.location.search).get("ref");
    if (ref && /^[A-Za-z0-9_-]{1,32}$/.test(ref)) {
      window.localStorage.setItem(INVITE_STORAGE_KEY, ref);
    }
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

async function copyLink(url: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      return true;
    }
  } catch {
    // Try the legacy copy method below.
  }
  const previous = document.activeElement as HTMLElement | null;
  const area = document.createElement("textarea");
  try {
    area.value = url;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "0";
    area.style.opacity = "0";
    area.style.fontSize = "16px";
    document.body.appendChild(area);
    area.focus({ preventScroll: true });
    area.select();
    area.setSelectionRange(0, url.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
    previous?.focus({ preventScroll: true });
  }
}

export type InviteResult = "shared" | "cancelled" | "copied" | "failed";

export async function shareInvite(accountId: string | null): Promise<InviteResult> {
  const url = inviteUrl(accountId);
  if (typeof navigator.share === "function") {
    try {
      // Call directly from the tap so iOS keeps the user gesture.
      await navigator.share({ text: INVITE_TEXT, url });
      return "shared";
    } catch (error) {
      if (error && typeof error === "object" && "name" in error) {
        if (error.name === "AbortError") return "cancelled";
        // A share sheet is already open.
        if (error.name === "InvalidStateError") return "cancelled";
      }
    }
  }
  return (await copyLink(url)) ? "copied" : "failed";
}
