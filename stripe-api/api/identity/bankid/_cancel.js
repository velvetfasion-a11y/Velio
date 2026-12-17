import collect from "./_collect.js";

// POST /api/identity/bankid/cancel. Same session rules as collect. Drops the Idura session so a later token is ignored.
export default function handler(req, res) {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  req.body = { ...body, cancel: true };
  return collect(req, res);
}
