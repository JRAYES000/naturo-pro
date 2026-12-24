/**
 * server/demo-guard.ts — compte de démonstration en production
 *
 * Ses identifiants ont été publics : n'importe qui peut s'y connecter. Il garde l'agenda, les
 * clientes et les notes, mais ne peut ni changer ce qui se voit en ligne, ni envoyer de message,
 * ni consommer d'IA. Inactif hors production : les tests et la démo locale s'en servent.
 */
import type { NextFunction, Response } from "express";
import type { AuthedRequest } from "./auth";

const LOCKED = [
  // Page publique et compte
  /^\/api\/(profile|categories|auth\/(2fa|me|change-email|change-password|onboarding))(\/|$)/i,
  // Envois aux clientes
  /^\/api\/(broadcasts|integrations|email-templates)(\/|$)/i,
  /\/(send|send-email|send-reminder|portal-invite|envoyer|share-link)\/?$/i,
  // Intelligence artificielle
  /^\/api\/content\/(generate|slides|suggest)\/?$/i,
  /^\/api\/discussions\/[^/]+\/(messages|create-programme)\/?$/i,
  /\/(generate-programme|import-notes)\/?$/i,
];

export const isLockedForDemo = (method: string, path: string): boolean =>
  !["GET", "HEAD", "OPTIONS"].includes(method) && LOCKED.some((re) => re.test(path));

export function demoGuard(req: AuthedRequest, res: Response, next: NextFunction) {
  const demo = req.user && (req.user.isDemo || req.user.email === "marie@demo.fr");
  if (process.env.NODE_ENV !== "production" || !demo || !isLockedForDemo(req.method, req.path)) return next();
  res.status(403).json({ message: "Compte de démonstration : modification désactivée.", code: "DEMO_ACCOUNT" });
}
