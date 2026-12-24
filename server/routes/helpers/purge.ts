/**
 * server/routes/helpers/purge.ts — purge des comptes gratuits inactifs (Lot 1, action 11)
 *
 * Découle de la décision 6 : on ne stocke pas indéfiniment des données de santé
 * sans revenu associé. Un compte SANS accès complet (ni abonné, ni essai en cours)
 * et sans connexion depuis 12 mois est supprimé avec toutes ses données. Deux gardes :
 *   - il a des rendez-vous à venir ou récents : il sert encore, on n'y touche pas ;
 *   - il a émis des factures : elles restent (pièces à conserver 10 ans), le reste s'efface.
 */

import { storage } from "../../storage";
import { isProtectedEmail } from "../../auth";
import { stopSubscription } from "../../subscription";
import { hasFullAccess } from "@shared/plan-access";

export const PURGE_INACTIVITY_MS = 365 * 24 * 60 * 60 * 1000; // 12 mois

type Candidate = { plan: string | null; trialEndsAt: number | null; lastLoginAt: number | null; createdAt: number; email: string };

/**
 * Début de l'inactivité : dernière connexion, ou fin de l'accès complet si elle est plus récente.
 * Une abonnée absente depuis un an garde ainsi 12 mois après la fin de son abonnement.
 */
const inactiveSince = (u: Candidate): number => Math.max(u.lastLoginAt ?? u.createdAt, u.trialEndsAt ?? 0);

/** Prédicat pur : pas d'accès complet, inactif depuis 12 mois, adresse non protégée. */
export function isPurgeable(u: Candidate, now = Date.now()): boolean {
  if (isProtectedEmail(u.email.toLowerCase())) return false;
  if (hasFullAccess(u, now)) return false;
  return now - inactiveSince(u) >= PURGE_INACTIVITY_MS;
}

/** Exécute la purge. Retourne {purged, ids} — utilisé par le cron quotidien. */
export async function purgeInactiveFreeAccounts(now = Date.now()): Promise<{ purged: number; ids: number[] }> {
  const cutoff = now - PURGE_INACTIVITY_MS;
  const ids: number[] = [];
  for (const u of await storage.listPurgeCandidates(cutoff)) {
    if (!isPurgeable(u, now)) continue;
    if (await storage.hasRecentOrFutureAppointments(u.id, cutoff, now)) continue;
    const keepInvoices = await storage.hasIssuedInvoices(u.id);
    if (keepInvoices) {
      const [last] = (await storage.listUserAnalyticsEvents(u.id, "health_data_erased")).slice(-1);
      if (last && last.createdAt > inactiveSince(u)) continue; // déjà fait depuis sa dernière visite
    }
    if (!(await stopSubscription(u))) continue; // réessayé demain
    console.log(`[purge-inactifs] user=${u.id} inactif depuis ${new Date(inactiveSince(u)).toISOString()}${keepInvoices ? ", factures conservées" : ""}`);
    if (keepInvoices) {
      await storage.eraseHealthData(u.id);
      await storage.createAnalyticsEvent(u.id, "health_data_erased");
    } else {
      await storage.deleteUserCascade(u.id);
    }
    ids.push(u.id);
  }
  return { purged: ids.length, ids };
}
