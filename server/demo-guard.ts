/**
 * server/demo-guard.ts — compte de démonstration en production
 *
 * Ses identifiants ont été publics : n'importe qui peut s'y connecter. Il garde l'agenda, les
 * clientes et les notes, mais ne peut ni changer ce qui se voit en ligne, ni envoyer de message,
 * ni consommer d'IA (refusé par `takeAiCredit`, à l'endroit où un appel se paie). Inactif hors
 * production : les tests et la démo locale s'en servent.
 */
import type { NextFunction, Response } from "express";
import type { AuthedRequest } from "./auth";

/** Compte de démonstration, en production. Aussi vérifié là où un geste de l'agenda écrirait à une cliente. */
export const isLockedDemoUser = (user: { isDemo?: boolean | null; email?: string | null } | null | undefined): boolean =>
  process.env.NODE_ENV === "production" && !!user && (!!user.isDemo || user.email === "marie@demo.fr");

export const DEMO_REFUSAL = { message: "Compte de démonstration : modification désactivée.", code: "DEMO_ACCOUNT" };

const LOCKED = [
  // Page publique et compte
  /^\/api\/(profile|categories|auth\/(2fa|me|change-email|change-password|onboarding))(\/|$)/i,
  // Envois aux clientes
  /^\/api\/(broadcasts|integrations|email-templates)(\/|$)/i,
  /\/(send|send-email|send-reminder|portal-invite|envoyer|share-link)\/?$/i,
];

/** L'aperçu d'un modèle d'e-mail passe par POST, mais n'enregistre et n'envoie rien. */
const PREVIEW = /^\/api\/email-templates\/[^/]+\/preview\/?$/i;

export const isLockedForDemo = (method: string, path: string): boolean =>
  !["GET", "HEAD", "OPTIONS"].includes(method) && !PREVIEW.test(path) && LOCKED.some((re) => re.test(path));

export function demoGuard(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!isLockedDemoUser(req.user) || !isLockedForDemo(req.method, req.path)) return next();
  res.status(403).json(DEMO_REFUSAL);
}
