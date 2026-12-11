import start from "./_start.js";
import collect from "./_collect.js";
import cancel from "./_cancel.js";
import status from "./_status.js";
import sync from "./_sync.js";
// "poll" is an alias of "collect". "cancel" ends the same session.
const routes = { start, collect, poll: collect, cancel, status, sync };
export default async function handler(req, res) {
  const fn = routes[req.query.action];
  if (!fn) return res.status(404).json({ error: "Not found" });
  return fn(req, res);
}
