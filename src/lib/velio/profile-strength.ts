export type ProfileStrengthInput = {
  about?: string;
  serviceOffersCount: number;
  photoCount: number;
  hasAvatar: boolean;
  languagesCount: number;
  serviceArea?: string;
  hasCv: boolean;
  selfEmployed?: boolean;
  isGold: boolean;
};

export type ProfileTip = {
  id: string;
  label: string;
  action: "profile" | "photos" | "cv" | "gold";
};

export function computeProfileStrength(input: ProfileStrengthInput): { percent: number; tips: ProfileTip[] } {
  let score = 0;
  const tips: ProfileTip[] = [];

  if (input.hasAvatar) score += 20;
  else tips.push({ id: "avatar", label: "Lägg till en profilbild för mer förtroende", action: "profile" });

  if ((input.about ?? "").trim().length >= 30) score += 20;
  else tips.push({ id: "about", label: "Skriv en kort presentation om vad du gör", action: "profile" });

  if (input.serviceOffersCount > 0) score += 20;
  else tips.push({ id: "offers", label: "Lägg till tjänster med tydliga priser", action: "profile" });

  if (input.photoCount > 0) score += 15;
  else tips.push({ id: "photos", label: "Lägg till bilder för fler kunder", action: "photos" });

  if (input.languagesCount > 0) score += 10;
  else tips.push({ id: "languages", label: "Ange vilka språk du talar", action: "profile" });

  if ((input.serviceArea ?? "").trim().length > 0) score += 10;
  else tips.push({ id: "area", label: "Välj ditt arbetsområde", action: "profile" });

  if (input.hasCv) score += 5;
  else tips.push({ id: "cv", label: "Ladda upp ditt CV (privat) för bättre matchning", action: "cv" });

  if (!input.isGold) {
    tips.push({ id: "gold", label: "Syns först i listan med Guldram (79 kr/vecka)", action: "gold" });
  }

  return { percent: Math.min(100, score), tips: tips.slice(0, 3) };
}
