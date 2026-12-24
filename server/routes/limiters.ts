/**
 * server/routes/limiters.ts — rate limiters partagés (Phase 4.0)
 *
 * Source unique des limiters express-rate-limit, jusqu'ici définis inline dans
 * server/routes.ts. Exportés comme singletons module-level : une seule instance
 * par limiter, partagée entre routes.ts (app.use + routes auth) et le contexte
 * (_context.ts → createContext).
 */

import type { Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";

/** Adresse IP et compte visé. Sans adresse e-mail lisible, l'IP seule. */
function loginKey(req: Request): string {
  const email = req.body?.email;
  const ip = ipKeyGenerator(req.ip ?? "");
  return typeof email === "string" ? `${ip} ${email.trim().toLowerCase().slice(0, 255)}` : ip;
}

// Connexion : seuls les échecs comptent. Un cabinet partagé ou une salle de cours sort sur
// Internet par une seule adresse : dix erreurs ferment un compte, pas toute la salle.
const loginFailures = {
  windowMs: 15 * 60 * 1000,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de tentatives, réessayez dans quelques minutes." },
};
export const loginLimiter = rateLimit({ ...loginFailures, max: 10, keyGenerator: loginKey });
/** À placer après `loginLimiter` : un compte déjà bloqué n'use pas le plafond de la salle. */
export const loginIpLimiter = rateLimit({ ...loginFailures, max: 60 });
// Inscription : une promotion entière s'inscrit depuis la même salle.
export const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop d'inscriptions depuis cette adresse, réessayez dans une heure." },
});
// Lien de confirmation reçu par e-mail, ouvert par la même promotion au même moment.
export const verifyEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de confirmations depuis cette adresse, réessayez dans une heure." },
});
// Mot de passe oublié, réinitialisation, renvoi du lien : chaque appel peut envoyer un e-mail.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de tentatives, réessayez dans quelques minutes." },
});
// Lot 2c — second facteur (code à 6 chiffres) : budget distinct de la connexion par
// mot de passe, doublé d'une limite par compte dans routes/two-factor.ts.
export const twoFactorLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de tentatives, réessayez dans quelques minutes." },
});
export const bookingLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de réservations depuis cette adresse." },
});

// ── Phase 3 Lot 5 — Rate limiting global renforcé ────────────────────────
// apiLimiter : limite générale pour endpoints API authentifiés (anti-abus).
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 200,            // 200 req/min/IP — confortable pour un user actif
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de requêtes, ralentissez un peu." },
  skip: (req) => req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS",
});
// publicLimiter : protection des endpoints publics contre l'énumération de slugs.
export const publicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60, // 60 req/min/IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de requêtes publiques." },
});
// adminLimiter : strict, protection en profondeur.
export const adminLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de requêtes admin." },
});
