import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { storage } from "./storage";

export interface AuthedRequest extends Request {
  userId?: number;
  /** Utilisateur résolu par attachUser — évite un getUserById par middleware/handler. */
  user?: any;
  // Phase 3 Lot 2 — sous-domaines personnels
  tenantUserId?: number;
  tenantSlug?: string;
  tenantNotFound?: boolean;
}

/**
 * Cookie name strategy
 *
 * pplx.app sandbox (preview):
 *   The reverse-proxy enforces __Host- cookies, so NODE_ENV=production AND
 *   no COOKIE_NAME override → we keep __Host-naturo_session to stay compatible
 *   with the existing preview deployment.
 *
 * Hostinger production (app.ecole-naturo.fr):
 *   Set  COOKIE_NAME=naturo_sid  in .env (no __Host- prefix needed).
 *   __Host- requires the cookie to have no Domain attribute, which is fine,
 *   but Hostinger's proxy may not strip it; the plain name is simpler and more
 *   portable.
 *
 * Default resolution order:
 *   1. COOKIE_NAME env var  (explicit override — recommended for Hostinger)
 *   2. __Host-naturo_session when NODE_ENV=production (pplx.app compat)
 *   3. naturo_session in dev
 */
export const SESSION_COOKIE: string =
  process.env.COOKIE_NAME ??
  (process.env.NODE_ENV === "production" ? "__Host-naturo_session" : "naturo_session");

export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

export function hashPassword(plain: string) {
  return bcrypt.hashSync(plain, 10);
}
export function verifyPassword(plain: string, hash: string) {
  try { return bcrypt.compareSync(plain, hash); } catch { return false; }
}

let decoyHash: string | undefined;
/**
 * Mot de passe d'un compte, inconnu compris : sans compte, la comparaison se fait contre une
 * empreinte factice. Le temps de réponse ne dit donc pas si l'adresse existe.
 */
export function checkPassword(plain: string, user: { passwordHash: string | null } | undefined): boolean {
  if (user?.passwordHash) return verifyPassword(plain, user.passwordHash);
  verifyPassword(plain, (decoyHash ??= hashPassword(newToken())));
  return false;
}
export function newToken() {
  return crypto.randomBytes(32).toString("hex");
}

export async function createSessionFor(userId: number, ttlMs = SESSION_TTL_MS) {
  const token = newToken();
  await storage.createSession(userId, token, Date.now() + ttlMs);
  return token;
}

/** Format exact de newToken() : rien d'autre n'atteint la base. */
const SESSION_TOKEN = /^[a-f0-9]{64}$/;

/**
 * Jeton de session de la requête, ou `null`. Le cookie est contrôlé ici, en un seul endroit :
 * cookie-parser ne garantit pas de rendre un texte.
 */
export function readSessionToken(req: Request): string | null {
  const cookieToken: unknown = (req as AuthedRequest).cookies?.[SESSION_COOKIE];
  const auth = req.header("authorization");
  const token = cookieToken || (auth?.startsWith("Bearer ") ? auth.slice(7) : null);
  return typeof token === "string" && SESSION_TOKEN.test(token) ? token : null;
}

export async function attachUser(req: AuthedRequest, _res: Response, next: NextFunction) {
  const token = readSessionToken(req);
  if (!token) return next();
  const session = await storage.getSessionByToken(token);
  if (!session) return next();
  if (session.expiresAt < Date.now()) {
    await storage.deleteSession(token);
    return next();
  }
  req.userId = session.userId;
  // Chargé une fois ici : le trial-guard et requireAdmin le relisaient chacun en base,
  // soit deux requêtes supplémentaires sur chaque mutation. Sans photo ni logo.
  req.user = await storage.getSessionUser(session.userId);
  next();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.userId) return res.status(401).json({ message: "Non authentifié" });
  next();
}

// Phase 3 Lot 4 — admin guard
function adminEmailsList(): string[] {
  const raw = process.env.ADMIN_EMAILS;
  if (!raw) return ["jrayes000@gmail.com"];
  return raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** Comptes que l'application ne supprime jamais : démonstration et administration. */
export const isProtectedEmail = (email?: string | null): boolean => email === "marie@demo.fr" || isAdminEmail(email);

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return adminEmailsList().includes(email.toLowerCase());
}

/** Droits d'administration : l'adresse de la liste, et la preuve qu'elle appartient à la personne. */
export const isAdminUser = (u?: { email?: string | null; emailVerifiedAt?: number | null } | null): boolean =>
  !!u?.emailVerifiedAt && isAdminEmail(u.email);

export async function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.userId) return res.status(401).json({ message: "Non authentifié" });
  const user = req.user ?? (await storage.getUserById(req.userId));
  if (!isAdminUser(user)) {
    return res.status(403).json({ message: "Accès refusé" });
  }
  next();
}

export function setSessionCookie(res: Response, token: string, ttlMs = SESSION_TTL_MS) {
  const isProd = process.env.NODE_ENV === "production";
  const cookieName = SESSION_COOKIE;

  // __Host- prefix requires: Secure=true, Path=/, no Domain attribute.
  // Plain names work with or without Domain.
  const hasHostPrefix = cookieName.startsWith("__Host-");

  res.cookie(cookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd || hasHostPrefix, // always secure when __Host- prefix is used
    maxAge: ttlMs,
    path: "/",
    // Do NOT set domain when using __Host- prefix (browser will reject the cookie)
    ...(hasHostPrefix ? {} : { domain: undefined }),
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}
