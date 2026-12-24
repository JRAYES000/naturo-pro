/**
 * server/routes/two-factor.ts — double authentification (lot 2c, parité naturooo).
 *
 * GET  /api/auth/2fa               état (activée, codes de secours restants)
 * POST /api/auth/2fa/setup         { password } nouveau secret en attente → URI otpauth (QR côté client)
 * POST /api/auth/2fa/enable        { code } confirme le secret, renvoie les codes de secours
 * POST /api/auth/2fa/backup-codes  { code } régénère les codes de secours
 * POST /api/auth/2fa/disable       { password, code } désactive
 * POST /api/auth/2fa/verify        { challenge, code } seconde étape de la connexion
 *
 * La connexion par mot de passe (routes/auth.ts) ne crée pas de session pour un
 * compte protégé : elle renvoie un défi signé, échangé ici contre la session.
 */
import type { Express, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, checkPassword, createSessionFor, setSessionCookie, type AuthedRequest } from "../auth";
import { sealToken, openToken } from "../einvoicing/token-crypto";
import {
  generateTotpSecret, verifyTotp, otpauthUri, formatSecret, generateBackupCodes, hashBackupCode,
  consumeBackupCode, verifyChallenge,
} from "../totp";
import { sessionUser } from "./helpers/tokens";
import { twoFactorLimiter } from "./limiters";

const PURPOSE = "totp-secrets";

// Échecs par compte (en plus du limiteur par IP) : 5 essais par fenêtre de 15 min.
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const failures = new Map<number, { count: number; since: number }>();

export function tooManyFailures(userId: number, now = Date.now()): boolean {
  const f = failures.get(userId);
  if (!f || now - f.since > FAILURE_WINDOW_MS) return false;
  return f.count >= MAX_FAILURES;
}
export function recordFailure(userId: number, now = Date.now()): void {
  const f = failures.get(userId);
  if (!f || now - f.since > FAILURE_WINDOW_MS) failures.set(userId, { count: 1, since: now });
  else f.count++;
}
export function clearFailures(userId: number): void {
  failures.delete(userId);
}

const TOO_MANY = "Trop d'essais. Réessayez dans quelques minutes.";

/**
 * Mot de passe redemandé avant un geste sensible (adresse, mot de passe, double authentification,
 * suppression). Refuse elle-même la requête, et compte les échecs par compte : une session volée ne
 * suffit pas à le deviner. Un succès n'efface pas les échecs : la suite peut demander un code.
 */
export function passwordConfirmed(res: Response, u: { id: number; passwordHash: string | null }, password: string): boolean {
  if (tooManyFailures(u.id)) {
    res.status(429).json({ message: TOO_MANY });
    return false;
  }
  if (checkPassword(password, u)) return true;
  recordFailure(u.id);
  res.status(403).json({ message: "Mot de passe incorrect", field: "password" });
  return false;
}

/** Même garde pour un code : cinq essais par compte et par quart d'heure. */
async function codeConfirmed(res: Response, u: any, code: string): Promise<boolean> {
  if (tooManyFailures(u.id)) {
    res.status(429).json({ message: TOO_MANY });
    return false;
  }
  if ((await checkSecondFactor(u, code)).ok) {
    clearFailures(u.id);
    return true;
  }
  recordFailure(u.id);
  res.status(400).json({ message: "Code incorrect." });
  return false;
}

function backupHashes(u: any): string[] {
  try {
    const v = JSON.parse(u?.totpBackupCodes || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Vérifie un code d'application (6 chiffres) ou un code de secours d'un compte
 * protégé, et consigne l'usage (pas TOTP accepté, code de secours consommé).
 */
export async function checkSecondFactor(u: any, code: string, now = Date.now()): Promise<{ ok: boolean; usedBackup?: boolean }> {
  const clean = String(code || "").trim();
  if (/^\d{6}$/.test(clean.replace(/\s/g, ""))) {
    const secret = openToken(u.totpSecret, PURPOSE);
    if (!secret) return { ok: false };
    const counter = verifyTotp(secret, clean, now, u.totpLastCounter ?? null);
    if (counter == null) return { ok: false };
    await storage.updateUser(u.id, { totpLastCounter: counter } as any);
    return { ok: true };
  }
  const rest = consumeBackupCode(backupHashes(u), clean);
  if (!rest) return { ok: false };
  await storage.updateUser(u.id, { totpBackupCodes: JSON.stringify(rest) } as any);
  return { ok: true, usedBackup: true };
}

export function registerTwoFactorRoutes(app: Express): void {
  app.get("/api/auth/2fa", requireAuth, async (req: AuthedRequest, res) => {
    const u = await storage.getUserById(req.userId!);
    if (!u) return res.status(401).json({ message: "Non authentifié" });
    res.json({
      enabled: !!(u as any).totpEnabledAt,
      enabledAt: (u as any).totpEnabledAt ?? null,
      backupCodesLeft: (u as any).totpEnabledAt ? backupHashes(u).length : 0,
    });
  });

  app.post("/api/auth/2fa/setup", requireAuth, twoFactorLimiter, async (req: AuthedRequest, res) => {
    const parsed = z.object({ password: z.string().min(1).max(1000) }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: "Mot de passe requis", field: "password" });
    const u = await storage.getUserById(req.userId!);
    if (!u) return res.status(401).json({ message: "Non authentifié" });
    if ((u as any).totpEnabledAt) return res.status(409).json({ message: "La double authentification est déjà activée." });
    if (!passwordConfirmed(res, u, parsed.data.password)) return;
    const secret = generateTotpSecret();
    await storage.updateUser(u.id, { totpSecret: sealToken(secret, PURPOSE), totpLastCounter: null } as any);
    res.json({ secret: formatSecret(secret), otpauthUri: otpauthUri({ secret, account: u.email }) });
  });

  app.post("/api/auth/2fa/enable", requireAuth, twoFactorLimiter, async (req: AuthedRequest, res) => {
    const parsed = z.object({ code: z.string().min(6).max(12) }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: "Code à 6 chiffres attendu" });
    const u = await storage.getUserById(req.userId!);
    if (!u) return res.status(401).json({ message: "Non authentifié" });
    if ((u as any).totpEnabledAt) return res.status(409).json({ message: "La double authentification est déjà activée." });
    const secret = openToken((u as any).totpSecret, PURPOSE);
    if (!secret) return res.status(400).json({ message: "Recommencez l'activation : aucun secret en attente." });
    const counter = verifyTotp(secret, parsed.data.code);
    if (counter == null) return res.status(400).json({ message: "Code incorrect. Vérifiez l'heure de votre téléphone et réessayez." });
    const codes = generateBackupCodes();
    await storage.updateUser(u.id, {
      totpEnabledAt: Date.now(), totpLastCounter: counter, totpBackupCodes: JSON.stringify(codes.map(hashBackupCode)),
    } as any);
    // Les sessions ouvertes sans second facteur se ferment ; cet appareil en reçoit une neuve.
    await storage.deleteSessionsForUser(u.id);
    setSessionCookie(res, await createSessionFor(u.id));
    res.json({ ok: true, backupCodes: codes });
  });

  app.post("/api/auth/2fa/backup-codes", requireAuth, twoFactorLimiter, async (req: AuthedRequest, res) => {
    const parsed = z.object({ code: z.string().min(6).max(12) }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: "Code à 6 chiffres attendu" });
    const u = await storage.getUserById(req.userId!);
    if (!u || !(u as any).totpEnabledAt) return res.status(409).json({ message: "La double authentification n'est pas activée." });
    if (!(await codeConfirmed(res, u, parsed.data.code))) return;
    const codes = generateBackupCodes();
    await storage.updateUser(u.id, { totpBackupCodes: JSON.stringify(codes.map(hashBackupCode)) } as any);
    res.json({ ok: true, backupCodes: codes });
  });

  app.post("/api/auth/2fa/disable", requireAuth, twoFactorLimiter, async (req: AuthedRequest, res) => {
    const parsed = z.object({ password: z.string().min(1), code: z.string().min(6).max(12) }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: "Mot de passe et code requis" });
    const u = await storage.getUserById(req.userId!);
    if (!u || !(u as any).totpEnabledAt) return res.status(409).json({ message: "La double authentification n'est pas activée." });
    if (!passwordConfirmed(res, u, parsed.data.password)) return;
    if (!(await codeConfirmed(res, u, parsed.data.code))) return;
    await storage.updateUser(u.id, { totpSecret: null, totpEnabledAt: null, totpLastCounter: null, totpBackupCodes: null } as any);
    res.json({ ok: true });
  });

  // Seconde étape de la connexion : défi signé (10 min) + code → session.
  app.post("/api/auth/2fa/verify", twoFactorLimiter, async (req, res) => {
    const parsed = z.object({ challenge: z.string().min(10).max(500), code: z.string().min(6).max(12) }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: "Code requis" });
    const userId = verifyChallenge(parsed.data.challenge);
    if (!userId) return res.status(401).json({ message: "Délai dépassé : reconnectez-vous avec votre mot de passe." });
    if (tooManyFailures(userId)) return res.status(429).json({ message: TOO_MANY });
    const u = await storage.getUserById(userId);
    if (!u || !(u as any).totpEnabledAt) return res.status(401).json({ message: "Reconnectez-vous avec votre mot de passe." });
    const r = await checkSecondFactor(u, parsed.data.code);
    if (!r.ok) {
      recordFailure(userId);
      return res.status(401).json({ message: "Code incorrect." });
    }
    clearFailures(userId);
    await storage.updateUser(u.id, { lastLoginAt: Date.now() } as any);
    setSessionCookie(res, await createSessionFor(u.id));
    const fresh = await storage.getUserById(u.id);
    res.json({ user: sessionUser(fresh), usedBackupCode: !!r.usedBackup, backupCodesLeft: backupHashes(fresh).length });
  });
}
