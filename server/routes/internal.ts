/**
 * server/routes/internal.ts — déclencheur externe des tâches périodiques
 *
 * `POST /api/internal/run-crons`, appelé par le serveur toutes les heures, en secours des tâches
 * internes (server/routes/cron.ts) : même code, même verrou, donc aucun envoi en double.
 *
 * Jeton attendu dans l'en-tête `X-Internal-Token` seulement : dans l'adresse, il finissait dans les
 * journaux du serveur et du proxy.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { errorSummary } from "../errors";
import { importGoogleForAll, runEmailCrons } from "./cron";
import { reconcilierPaiementsStripe } from "./helpers/stripe-booking";

/** Comparaison en temps constant ; les empreintes ont la même longueur quel que soit le jeton reçu. */
function jetonValide(recu: unknown, attendu: string): boolean {
  const empreinte = (v: string) => createHash("sha256").update(v).digest();
  return typeof recu === "string" && timingSafeEqual(empreinte(recu), empreinte(attendu));
}

function checkInternalToken(req: Request, res: Response): boolean {
  const attendu = process.env.INTERNAL_CRON_TOKEN;
  if (!attendu) {
    res.status(500).json({ message: "INTERNAL_CRON_TOKEN non configuré côté serveur" });
    return false;
  }
  if (!jetonValide(req.headers["x-internal-token"], attendu)) {
    res.status(401).json({ message: "Unauthorized" });
    return false;
  }
  return true;
}

const TASKS: Record<string, () => Promise<unknown>> = {
  emails: runEmailCrons,
  google: importGoogleForAll,
  stripe: reconcilierPaiementsStripe,
};

export function registerInternalRoutes(app: Express, tasks = TASKS): void {
  app.post("/api/internal/run-crons", async (req, res) => {
    if (!checkInternalToken(req, res)) return;
    const report: Record<string, unknown> = {};
    let ok = true;
    for (const [name, run] of Object.entries(tasks)) {
      try {
        report[name] = (await run()) ?? "fait";
      } catch (e) {
        ok = false;
        report[name] = "en échec";
        console.error(`[run-crons][${name}]`, errorSummary(e));
      }
    }
    // Le serveur ne garde que le statut de la réponse : une tâche en échec doit s'y voir.
    res.status(ok ? 200 : 500).json({ ok, ...report });
  });
}
