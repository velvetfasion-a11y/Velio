import start from "./_start.js";
import collect from "./_collect.js";
import status from "./_status.js";
import sync from "./_sync.js";
// "poll" is an alias of "collect".
const routes = { start, collect, poll: collect, status, sync };
export default async function handler(req, res) {
  const fn = routes[req.query.action];
  if (!fn) return res.status(404).json({ error: "Not found" });
  return fn(req, res);
}
