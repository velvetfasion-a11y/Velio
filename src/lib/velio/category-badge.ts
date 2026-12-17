/** Visual-only category badges for the Business surface: emoji + saturated circular fill. */
export const categoryBadge: Record<string, { emoji: string; bg: string; short: string }> = {
  handla: { emoji: "🛍️", bg: "#F59E0B", short: "Handla och hjälp" },
  stad: { emoji: "🧹", bg: "#38BDF8", short: "Städning" },
  trad: { emoji: "🌿", bg: "#22C55E", short: "Trädgård" },
  flytt: { emoji: "🚚", bg: "#F97316", short: "Flytt" },
  mon: { emoji: "🪛", bg: "#A855F7", short: "Montering" },
  rep: { emoji: "🔧", bg: "#64748B", short: "Reparation" },
  el: { emoji: "⚡", bg: "#EAB308", short: "El" },
  vvs: { emoji: "🚿", bg: "#0EA5E9", short: "VVS" },
  ren: { emoji: "🔨", bg: "#EF4444", short: "Bygg" },
  sak: { emoji: "🔒", bg: "#334155", short: "Säkerhet" },
  oms: { emoji: "🐾", bg: "#EC4899", short: "Omsorg" },
  til: { emoji: "🏠", bg: "#14B8A6", short: "Tillsyn" },
  it: { emoji: "💻", bg: "#6366F1", short: "IT" },
  per: { emoji: "🎉", bg: "#F43F5E", short: "Event" },
  eko: { emoji: "🧾", bg: "#10B981", short: "Ekonomi" },
  annat: { emoji: "✨", bg: "#2563EB", short: "Annat" },
};

export function badgeFor(id: string | null | undefined) {
  return categoryBadge[id ?? ""] ?? categoryBadge.annat;
}

/** Business card price: variable jobs read "från X kr" (a floor), never a range. */
export function bizPrice(label: string) {
  return label.replace(/^Fr\s/, "från ");
}
