import { create } from "zustand";

export type SellerFilter = "all" | "private" | "company";

export const sellerFilterOptions = [
  { id: "all", label: "Alla" },
  { id: "private", label: "Privatperson" },
  { id: "company", label: "Företag" },
] as const;

// Connects the category page's local filter to the shared sort sheet.
export const useSellerFilterMenu = create<{
  value: SellerFilter;
  set: ((value: SellerFilter) => void) | null;
}>(() => ({ value: "all", set: null }));
