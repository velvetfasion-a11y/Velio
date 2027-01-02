/** Shared handoff from the website and marketing pages into the app's helper entry. */
export const HELPER_ENTRY_PATH =
  (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/+$/, "") + "/app/?hjalpare=1";

export function openWebsiteHelper() {
  window.location.assign(HELPER_ENTRY_PATH);
}
