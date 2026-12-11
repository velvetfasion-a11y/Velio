import { applyCors } from "../../../lib/cors.js";
import { userFromRequest } from "../../../lib/firebase.js";
import { syncVerifiedBadge } from "../../../lib/identity-store.js";

// Signed-in owner only. Refreshes businesses/{uid}.idVerified from the server-side users/{uid}.idVerified.
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const user = await userFromRequest(req);
    const idVerified = await syncVerifiedBadge(user.uid);
    return res.status(200).json({ idVerified });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || "Kunde inte uppdatera" });
  }
}
