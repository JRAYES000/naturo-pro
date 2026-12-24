import { apiRequest } from "./queryClient";

export interface PublicCategory {
  id: number;
  name: string;
  durationMinutes: number;
  priceCents: number;
  location: string | null;
  description: string | null;
  color: string;
  /** Acompte demandé à la réservation, 0 sinon. */
  depositCents: number;
}

export interface PublicData {
  naturo: {
    name: string; slug: string; bio: string | null; photoUrl: string | null;
    /** Photo importée, pas encore chargée (données posées dans la page par le serveur). */
    photoPending?: boolean;
    city: string | null; address: string | null; specialties: string[];
    primaryColor: string | null; accentColor: string | null;
    instagram: string | null; facebook: string | null; websiteUrl: string | null;
    requiresApproval: boolean; newClientsAllowed: boolean; maxDaysAhead: number | null;
  };
  categories: PublicCategory[];
}

/** Fiche posée dans la page par le serveur (server/static.ts), si c'est bien celle demandée. Sur un sous-domaine, il n'y en a qu'une. */
function embeddedData(slug: string): PublicData | undefined {
  try {
    const data: PublicData = JSON.parse(document.getElementById("public-data")?.textContent ?? "null");
    return data && (slug === "_self" || data.naturo.slug === slug) ? data : undefined;
  } catch {
    return undefined;
  }
}

/** Deux nouveaux essais pour une coupure ou une panne ; une page dépubliée ne revient pas en réessayant. */
export const retryTransient = (count: number, error: Error & { status?: number }) =>
  count < 2 && (error.status === undefined || error.status >= 500);

/** Fiche publique d'une praticienne ; `_self` sur son sous-domaine. */
export const publicQuery = (slug: string) => ({
  queryKey: ["/api/public", slug],
  queryFn: async (): Promise<PublicData> => (await apiRequest("GET", `/api/public/${encodeURIComponent(slug)}`)).json(),
  retry: retryTransient,
  placeholderData: () => embeddedData(slug),
});
