import start from "./_start.js";
import complete from "./_complete.js";
import cancel from "./_cancel.js";

const routes = { start, complete, status: complete, cancel };
export default async function handler(req, res) {
  const fn = routes[req.query.action];
  if (!fn) return res.status(404).json({ error: "Not found" });
  return fn(req, res);
}
