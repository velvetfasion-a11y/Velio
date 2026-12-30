export type AgeBand = "adult" | "under_18" | null;
export const ADULT_ONLY_MESSAGE = "Du behöver vara 18 år för att använda VELIO";

export function ageBandOf(value: unknown): AgeBand {
  if (value === "adult") return "adult";
  if (["under_18", "youth_16_17", "minor_13_15", "under_13"].includes(String(value || ""))) return "under_18";
  return null;
}
