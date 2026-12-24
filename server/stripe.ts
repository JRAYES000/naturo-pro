/**
 * server/stripe.ts — intégration Stripe via API REST (fetch natif Node), SANS dépendance npm.
 *
 * Modèle : clé secrète PERSO par praticien (stockée sur users.stripe_secret_key).
 * Usage : acompte à la réservation en ligne via Stripe Checkout (mode payment).
 * La clé secrète ne sort jamais du serveur.
 *
 * Pas de webhook : chaque praticien ayant SA propre clé, un webhook exigerait que
 * chacun crée un endpoint et copie un secret de signature depuis son tableau de bord
 * Stripe — trop de configuration pour la cible. On confirme donc le paiement en
 * récupérant la session au retour (success_url), COMPLÉTÉ par un rattrapage
 * périodique (listRecentPaidSessions + reconcilierPaiementsStripe) : si le client
 * paie puis ferme son onglet avant la redirection, son rendez-vous était perdu alors
 * que l'argent avait été prélevé.
 */

const STRIPE_API = "https://api.stripe.com/v1";

/** Encodage form (application/x-www-form-urlencoded) avec notation crochets (objets/arrays imbriqués). */
function formEncode(obj: Record<string, any>, prefix = ""): string[] {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item && typeof item === "object") parts.push(...formEncode(item, `${key}[${i}]`));
        else parts.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (v && typeof v === "object") {
      parts.push(...formEncode(v, key));
    } else {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts;
}

export interface CheckoutSessionInput {
  amountCents: number;
  productName: string;
  successUrl: string;
  cancelUrl: string;
  currency?: string;
  customerEmail?: string | null;
  metadata?: Record<string, string>;
  /** Fin de validité de la page de paiement (ms). Stripe exige 30 minutes au moins ; 24 h sans réglage. */
  expiresAt?: number;
}

/** Crée une Stripe Checkout Session. Retourne {id,url} ou {error}. */
export async function createCheckoutSession(
  secretKey: string,
  input: CheckoutSessionInput,
): Promise<{ id: string; url: string } | { error: string }> {
  const body: Record<string, any> = {
    mode: "payment",
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: input.currency || "eur",
          unit_amount: input.amountCents,
          product_data: { name: input.productName },
        },
      },
    ],
  };
  if (input.customerEmail) body.customer_email = input.customerEmail;
  if (input.metadata) body.metadata = input.metadata;
  if (input.expiresAt) body.expires_at = Math.floor(input.expiresAt / 1000);
  try {
    const res = await fetch(`${STRIPE_API}/checkout/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: formEncode(body).join("&"),
      // `fetch` (Node) n'a aucun timeout par défaut : un Stripe qui pend bloquerait
      // la réservation du client sans jamais rendre la main.
      signal: AbortSignal.timeout(20_000),
    });
    const data: any = await res.json();
    if (!res.ok) return { error: data?.error?.message || `Stripe HTTP ${res.status}` };
    if (!data?.url) return { error: "Réponse Stripe sans URL de paiement" };
    return { id: data.id, url: data.url };
  } catch (e: any) {
    return { error: e?.message || "Échec requête Stripe" };
  }
}

/** Cent ventes par page : de quoi couvrir mille paiements en 48 h, sans boucle sans fin. */
const MAX_SESSION_PAGES = 10;

/**
 * Liste les Checkout Sessions PAYÉES créées depuis `sinceMs`.
 *
 * Sert au rattrapage : une session payée dont aucun rendez-vous ne porte le
 * stripe_session_id est un paiement encaissé sans réservation créée.
 * Une erreur interrompt la lecture et se journalise (une clé révoquée arrêtait le rattrapage
 * sans laisser de trace) ; ce qui est déjà lu est rendu, le rattrapage n'est jamais bloquant.
 */
export async function listRecentPaidSessions(secretKey: string, sinceMs: number): Promise<any[]> {
  const since = Math.floor(sinceMs / 1000);
  const sessions: any[] = [];
  try {
    for (let page = 0; page < MAX_SESSION_PAGES; page++) {
      const after = sessions.length ? `&starting_after=${encodeURIComponent(sessions[sessions.length - 1].id)}` : "";
      const res = await fetch(
        `${STRIPE_API}/checkout/sessions?limit=100&created[gte]=${since}${after}`,
        {
          headers: { Authorization: `Bearer ${secretKey}` },
          signal: AbortSignal.timeout(20_000),
        },
      );
      if (!res.ok) {
        console.error(`[stripe] lecture des paiements récents refusée : HTTP ${res.status}`);
        break;
      }
      const data: any = await res.json();
      const batch: any[] = Array.isArray(data?.data) ? data.data : [];
      sessions.push(...batch);
      if (!data?.has_more || !batch.length) break;
    }
  } catch (e: any) {
    console.error("[stripe] lecture des paiements récents :", e?.message || e);
  }
  return sessions.filter((s) => s?.payment_status === "paid");
}

/** Récupère une Checkout Session (pour confirmer le paiement). Null si erreur. */
export async function retrieveCheckoutSession(secretKey: string, sessionId: string): Promise<any | null> {
  try {
    const res = await fetch(`${STRIPE_API}/checkout/sessions/${encodeURIComponent(sessionId)}`, {
      headers: { Authorization: `Bearer ${secretKey}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
