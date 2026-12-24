/**
 * server/routes/auth.ts — compte : inscription, connexion, adresse, mot de passe, RGPD
 *
 *   - POST   /api/auth/register            (signupLimiter)
 *   - POST   /api/auth/verify-email/:token (verifyEmailLimiter)
 *   - POST   /api/auth/resend-verification (authLimiter)
 *   - POST   /api/auth/forgot-password     (authLimiter)
 *   - POST   /api/auth/reset-password      (authLimiter)
 *   - POST   /api/auth/change-email        (requireAuth) ; DELETE annule la demande en cours
 *   - POST   /api/auth/change-password     (requireAuth)
 *   - POST   /api/auth/onboarding          (requireAuth)
 *   - POST   /api/auth/login               (loginLimiter, loginIpLimiter)
 *   - POST   /api/auth/logout
 *   - GET    /api/auth/me
 *   - GET    /api/auth/me/export           (requireAuth, RGPD)
 *   - DELETE /api/auth/me                  (requireAuth, RGPD)
 *
 * ⚠️ Les routes OAuth /api/auth/google* vivent dans server/routes/google.ts (étape 10).
 * `ctx` fournit les limiteurs (anti-brute-force, voir ./limiters).
 */

import type { Express } from "express";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { storage } from "../storage";
import {
  requireAuth, hashPassword, checkPassword, createSessionFor,
  setSessionCookie, clearSessionCookie, readSessionToken, isProtectedEmail,
  type AuthedRequest,
} from "../auth";
import {
  sendEmail, getSystemEmailConfig,
  renderWelcomeVerifyEmail, renderPasswordResetEmail, renderEmailChangeEmail,
} from "../email";
import { slugify, publicUser, sessionUser } from "./helpers/tokens";
import { writeAccountExport } from "./helpers/account-export";
import { stopSubscription } from "../subscription";
import { passwordConfirmed } from "./two-factor";
import { recordEvent } from "../analytics";
import { background } from "../background";
import { errorSummary, isDuplicateKeyError } from "../errors";
import { signChallenge } from "../totp";
import { TRIAL_DAYS } from "@shared/plan-access";
import { MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, EXAMPLE_SERVICES, EXAMPLE_HOURS, isExampleService } from "@shared/account";
import type { RouteContext } from "./_context";
import { zodMessage } from "../zod-message";
import { appUrl } from "../app-url";

const VERIFY_LINK_MS = 24 * 60 * 60 * 1000;
const EMAIL_NOT_SENT = "L'e-mail n'a pas pu partir. Réessayez dans quelques minutes.";
const EMAIL_TAKEN = "Un compte existe déjà avec cette adresse e-mail.";

const verifyUrl = (token: string) => `${appUrl()}/#/verify-email/${token}`;
const firstName = (name: string) => name.split(" ")[0] || name;

/** E-mail de compte. `sendEmail` ne lève pas : un échec se lit dans sa réponse, et se note sans l'adresse. */
async function sendAccountEmail(what: string, userId: number, to: string, mail: { subject: string; html: string; text: string }): Promise<boolean> {
  const cfg = getSystemEmailConfig();
  if (!cfg) {
    console.warn(`[${what}] user=${userId} : aucun service d'envoi configuré, e-mail non envoyé`);
    return false;
  }
  try {
    const r = await sendEmail(cfg, to, mail.subject, mail.html, mail.text);
    if (r.ok) return true;
    console.error(`[${what}] user=${userId} : ${r.error.replace(/[^\s"'<>]+@[^\s"'<>]+/g, "<adresse>")}`);
  } catch (e) {
    console.error(`[${what}] user=${userId} :`, errorSummary(e));
  }
  return false;
}

const LABELS: Record<string, string> = {
  email: "Adresse e-mail", password: "Mot de passe", name: "Nom", newPassword: "Nouveau mot de passe",
  currentPassword: "Mot de passe actuel", bio: "Présentation", phone: "Téléphone", city: "Ville", address: "Adresse",
  specialties: "Spécialités", firstCategory: "Prestation",
};
const invalid = (error: z.ZodError) => zodMessage(error, LABELS);

const newPassword = z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH);
const emailAddress = z.string().trim().max(255).email();

export function registerAuthRoutes(app: Express, ctx: RouteContext): void {
  const { authLimiter, loginLimiter, loginIpLimiter, signupLimiter, verifyEmailLimiter } = ctx;

  // ---------- AUTH ----------
  const registerSchema = z.object({
    email: emailAddress,
    password: newPassword,
    name: z.string().trim().min(2).max(255),
    // Lot 3c — lien de parrainage d'une consœur (facultatif, ignoré s'il est inconnu).
    referralCode: z.string().trim().max(32).optional(),
  });

  app.post("/api/auth/register", signupLimiter, async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(invalid(parsed.error));
    const { email, password, name, referralCode } = parsed.data;
    const marraine = referralCode ? await storage.getUserByReferralCode(referralCode) : undefined;
    const existing = await storage.getUserByEmail(email);
    if (existing) return res.status(409).json({ message: EMAIL_TAKEN, code: "EMAIL_TAKEN" });

    let baseSlug = slugify(name);
    let slug = baseSlug;
    let n = 1;
    while (await storage.getUserBySlug(slug)) { slug = `${baseSlug}-${n++}`; }

    const now = Date.now();
    const trialEndsAt = now + TRIAL_DAYS * 24 * 60 * 60 * 1000;
    const verifyToken = randomBytes(32).toString("hex");

    const created = storage.createUser({
      email,
      passwordHash: hashPassword(password),
      googleId: null,
      name, slug,
      bio: "",
      photoUrl: null,
      phone: null,
      specialties: "[]",
      address: null,
      city: null,
      googleCalendarToken: null,
      googleCalendarEmail: null,
      emailRemindersEnabled: true,
      publicPageEnabled: true,
      primaryColor: "#186749",
      accentColor: "#17EC9B",
      // Apparence — thème clair par défaut (l'utilisateur peut basculer en sombre).
      themePreference: "light",
      createdAt: now,
      // Phase 3 Lot 1 — trial 30 j + verification email
      plan: "trial",
      trialEndsAt,
      emailVerifyToken: verifyToken,
      emailVerifyExpiresAt: now + VERIFY_LINK_MS,
      referredByUserId: marraine && marraine.email.toLowerCase() !== email.toLowerCase() ? marraine.id : null,
    } as any);
    // Double-clic sur « Créer mon compte » : la seconde demande trouve l'adresse déjà prise.
    const user = await created.catch((e) => { if (isDuplicateKeyError(e)) return null; throw e; });
    if (!user) return res.status(409).json({ message: EMAIL_TAKEN, code: "EMAIL_TAKEN" });
    if (marraine) recordEvent(user.id, "signup_referral", { referrerId: marraine.id });

    // Pré-remplit 3 prestations par défaut pour démarrer rapidement (best effort :
    // un échec ne bloque pas l'inscription). Durée 1 h, tarif 50 €, lieu au défaut.
    try {
      for (const service of EXAMPLE_SERVICES) await storage.createCategory({ userId: user.id, ...service });
      // Horaires par défaut : lundi→vendredi, 9h-12h et 14h-18h.
      //
      // Sans plage de disponibilité, la page publique est EN LIGNE mais ne propose
      // aucun créneau : la cliente tombe sur une page de réservation vide. C'est ce
      // qui est arrivé aux 8 praticiennes inscrites en production — aucune n'avait
      // saisi d'horaires, et l'assistant de configuration ne le demande pas.
      // On pré-remplit donc les horaires comme on pré-remplit déjà les 3 prestations ;
      // la praticienne les ajuste dans « Disponibilités ».
      await storage.replaceAvailability(user.id, EXAMPLE_HOURS.map((h) => ({ userId: user.id, ...h })) as any);
    } catch (e) {
      console.error(`[register] user=${user.id} exemples non créés :`, errorSummary(e));
    }

    // Un e-mail non parti ne bloque pas l'inscription : le bandeau propose de renvoyer le lien.
    await sendAccountEmail("register", user.id, email,
      renderWelcomeVerifyEmail({ firstName: firstName(name), verifyUrl: verifyUrl(verifyToken), appUrl: appUrl() }));

    // Lot 1 — analytics (action 9) + horodatage d'activité pour la purge (action 11).
    recordEvent(user.id, "signup");
    await storage.updateUser(user.id, { lastLoginAt: now } as any);

    setSessionCookie(res, await createSessionFor(user.id));
    res.json({ user: publicUser(user) });
  });

  // ---------- PHASE 3 LOT 1 — EMAIL VERIFICATION & PASSWORD RESET ----------
  app.post("/api/auth/verify-email/:token", verifyEmailLimiter, async (req, res) => {
    const tk = String(req.params.token || "");
    if (!tk || tk.length < 16) return res.status(400).json({ message: "Ce lien n'est pas valable ou a expiré." });
    const u = await storage.getUserByEmailVerifyToken(tk);
    if (!u) return res.status(404).json({ message: "Lien invalide ou remplacé par un lien plus récent." });
    // Le jeton reste en place après usage : rouvrir l'e-mail confirme, au lieu d'annoncer un lien invalide.
    if (u.emailVerifiedAt && !u.pendingEmail) return res.json({ ok: true, alreadyVerified: true });
    if (u.emailVerifyExpiresAt && u.emailVerifyExpiresAt < Date.now()) {
      return res.status(410).json({ message: "Lien expiré. Demandez un nouveau lien depuis votre compte." });
    }
    const patch: Record<string, unknown> = { emailVerifiedAt: Date.now() };
    if (u.pendingEmail) {
      const owner = await storage.getUserByEmail(u.pendingEmail);
      if (owner && owner.id !== u.id) return res.status(409).json({ message: EMAIL_TAKEN });
      // Un lien « mot de passe oublié » parti à l'ancienne adresse ne doit plus ouvrir le compte.
      Object.assign(patch, { email: u.pendingEmail, pendingEmail: null, passwordResetToken: null, passwordResetExpiresAt: null });
    }
    await storage.updateUser(u.id, patch as any);
    res.json({ ok: true, email: u.pendingEmail || u.email });
  });

  /** Nouveau lien de confirmation, vers `pendingEmail` s'il y en a une, enregistrée avec lui. Remplace le précédent. */
  async function sendVerifyLink(what: string, u: { id: number; name: string; email: string; pendingEmail: string | null }): Promise<boolean> {
    const token = randomBytes(32).toString("hex");
    await storage.updateUser(u.id, {
      pendingEmail: u.pendingEmail, emailVerifyToken: token, emailVerifyExpiresAt: Date.now() + VERIFY_LINK_MS,
    });
    const opts = { firstName: firstName(u.name), verifyUrl: verifyUrl(token) };
    return sendAccountEmail(what, u.id, u.pendingEmail || u.email,
      u.pendingEmail ? renderEmailChangeEmail(opts) : renderWelcomeVerifyEmail({ ...opts, appUrl: appUrl() }));
  }

  app.post("/api/auth/resend-verification", authLimiter, async (req: AuthedRequest, res) => {
    if (!req.userId) return res.status(401).json({ message: "Non authentifié" });
    const u = await storage.getUserById(req.userId);
    if (!u) return res.status(404).json({ message: "Introuvable" });
    if (u.emailVerifiedAt && !u.pendingEmail) return res.json({ ok: true, alreadyVerified: true });
    if (!(await sendVerifyLink("resend-verification", u))) return res.status(502).json({ message: EMAIL_NOT_SENT });
    res.json({ ok: true });
  });

  // Changer l'adresse de connexion : l'ancienne reste valable jusqu'au clic sur le lien reçu
  // à la nouvelle. Une faute de frappe ne coupe donc jamais l'accès au compte.
  const changeEmailSchema = z.object({ email: emailAddress, password: z.string().min(1).max(MAX_PASSWORD_LENGTH) });
  app.post("/api/auth/change-email", requireAuth, authLimiter, async (req: AuthedRequest, res) => {
    const parsed = changeEmailSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(invalid(parsed.error));
    const u = await storage.getUserById(req.userId!);
    if (!u) return res.status(401).json({ message: "Non authentifié" });
    const email = parsed.data.email.toLowerCase();
    if (email === u.email) return res.status(400).json({ message: "C'est déjà votre adresse.", field: "email" });
    if (!passwordConfirmed(res, u, parsed.data.password)) return;
    // Les droits d'administration suivent l'adresse : ces comptes ne la changent pas ici.
    if (isProtectedEmail(u.email)) return res.status(403).json({ message: "Ce compte est protégé : son adresse ne change pas ici." });
    if (await storage.getUserByEmail(email)) return res.status(409).json({ message: EMAIL_TAKEN, field: "email" });

    if (!(await sendVerifyLink("change-email", { ...u, pendingEmail: email }))) {
      await cancelPendingEmail(u.id);
      return res.status(502).json({ message: EMAIL_NOT_SENT });
    }
    res.json({ ok: true, pendingEmail: email });
  });

  /** Le lien déjà parti part avec la demande : il confirmerait sinon l'ancienne adresse. */
  const cancelPendingEmail = (userId: number) =>
    storage.updateUser(userId, { pendingEmail: null, emailVerifyToken: null, emailVerifyExpiresAt: null } as any);

  app.delete("/api/auth/change-email", requireAuth, async (req: AuthedRequest, res) => {
    if (req.user?.pendingEmail) await cancelPendingEmail(req.userId!);
    res.json({ ok: true });
  });

  const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(MAX_PASSWORD_LENGTH), newPassword });
  app.post("/api/auth/change-password", requireAuth, authLimiter, async (req: AuthedRequest, res) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(invalid(parsed.error));
    const u = await storage.getUserById(req.userId!);
    if (!u) return res.status(401).json({ message: "Non authentifié" });
    if (!passwordConfirmed(res, u, parsed.data.currentPassword)) return;
    await storage.updateUser(u.id, {
      passwordHash: hashPassword(parsed.data.newPassword), passwordResetToken: null, passwordResetExpiresAt: null,
    } as any);
    // Les autres appareils sont déconnectés ; celui-ci garde sa place avec une session neuve.
    await storage.deleteSessionsForUser(u.id);
    setSessionCookie(res, await createSessionFor(u.id));
    res.json({ ok: true });
  });

  const forgotSchema = z.object({ email: emailAddress });
  app.post("/api/auth/forgot-password", authLimiter, async (req, res) => {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(invalid(parsed.error));
    const u = await storage.getUserByEmail(parsed.data.email);
    // Anti-énumération : on répond toujours OK même si email inconnu
    if (u) {
      const resetToken = randomBytes(32).toString("hex");
      const resetExpiresAt = Date.now() + 60 * 60 * 1000; // 1 h
      await storage.updateUser(u.id, {
        passwordResetToken: resetToken,
        passwordResetExpiresAt: resetExpiresAt,
      } as any);
      // Sans attendre l'envoi : la durée de la réponse dirait sinon que l'adresse a un compte.
      background("forgot-password", sendAccountEmail("forgot-password", u.id, u.email,
        renderPasswordResetEmail({ firstName: firstName(u.name), resetUrl: `${appUrl()}/#/reset-password/${resetToken}` })));
    }
    res.json({ ok: true });
  });

  const resetSchema = z.object({
    token: z.string().min(16, "Ce lien est incomplet. Demandez-en un nouveau."),
    password: newPassword,
  });
  app.post("/api/auth/reset-password", authLimiter, async (req, res) => {
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(invalid(parsed.error));
    const u = await storage.getUserByPasswordResetToken(parsed.data.token);
    if (!u) return res.status(404).json({ message: "Lien invalide ou déjà utilisé" });
    if (u.passwordResetExpiresAt && u.passwordResetExpiresAt < Date.now()) {
      return res.status(410).json({ message: "Lien expiré. Demandez un nouveau lien." });
    }
    await storage.updateUser(u.id, {
      passwordHash: hashPassword(parsed.data.password),
      passwordResetToken: null,
      passwordResetExpiresAt: null,
    } as any);
    // Révoque les sessions existantes : sans ça, « je change mon mot de passe » ne
    // coupait pas l'accès de quelqu'un déjà connecté sur le compte.
    await storage.deleteSessionsForUser(u.id);
    res.json({ ok: true });
  });

  // Onboarding wizard — first login
  const onboardingSchema = z.object({
    bio: z.string().max(2000).optional(),
    phone: z.string().max(50).optional(),
    city: z.string().max(255).optional(),
    address: z.string().max(500).optional(),
    specialties: z.array(z.string().max(100)).max(20).optional(),
    firstCategory: z.object({
      name: z.string().min(1).max(255),
      durationMinutes: z.number().int().positive().max(24 * 60),
      priceCents: z.number().int().min(0).max(100_000_00),
      color: z.string().max(20).optional(),
    }).optional(),
  }).strict();
  app.post("/api/auth/onboarding", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = onboardingSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(invalid(parsed.error));
    const u = await storage.getUserById(req.userId!);
    if (!u) return res.status(404).json({ message: "Introuvable" });
    const patch: any = { onboardingCompletedAt: Date.now() };
    if (parsed.data.bio !== undefined) patch.bio = parsed.data.bio;
    if (parsed.data.phone !== undefined) patch.phone = parsed.data.phone;
    if (parsed.data.city !== undefined) patch.city = parsed.data.city;
    if (parsed.data.address !== undefined) patch.address = parsed.data.address;
    if (parsed.data.specialties !== undefined) patch.specialties = JSON.stringify(parsed.data.specialties);
    const updated = await storage.updateUser(u.id, patch);
    if (parsed.data.firstCategory) {
      try {
        // Elle remplace la première prestation d'exemple encore intacte : la page n'en gagne pas une de plus.
        const { color = "#186749", ...service } = parsed.data.firstCategory;
        const example = (await storage.listCategories(u.id)).find(isExampleService);
        if (example) await storage.updateCategory(example.id, { ...service, color });
        else await storage.createCategory({ userId: u.id, ...service, color, isActive: true } as any);
      } catch (e) {
        console.error(`[onboarding] user=${u.id} prestation :`, errorSummary(e));
      }
    }
    res.json({ ok: true, user: publicUser(updated) });
  });

  // Ni format d'adresse ni longueur minimale ici : un ancien compte doit toujours s'ouvrir.
  const loginSchema = z.object({ email: z.string().trim().min(1).max(255), password: z.string().min(1).max(1000) });
  app.post("/api/auth/login", loginLimiter, loginIpLimiter, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Adresse e-mail et mot de passe requis" });
    const user = await storage.getUserByEmail(parsed.data.email);
    if (!checkPassword(parsed.data.password, user) || !user) {
      return res.status(401).json({ message: "Adresse e-mail ou mot de passe incorrect. Vérifiez les deux, ou choisissez un nouveau mot de passe." });
    }
    // Lot 2c — compte protégé par la double authentification : aucune session avant
    // le second facteur. Le défi signé (10 min) s'échange sur /api/auth/2fa/verify.
    if ((user as any).totpEnabledAt) {
      return res.json({ twoFactorRequired: true, challenge: signChallenge(user.id) });
    }
    // Horodatage d'activité — alimente la purge des comptes gratuits inactifs
    // 12 mois (action 11, décision 6).
    await storage.updateUser(user.id, { lastLoginAt: Date.now() } as any);
    setSessionCookie(res, await createSessionFor(user.id));
    res.json({ user: sessionUser(user) });
  });

  app.post("/api/auth/logout", async (req: AuthedRequest, res) => {
    const token = readSessionToken(req);
    if (token) await storage.deleteSession(token);
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get("/api/auth/me", async (req: AuthedRequest, res) => {
    if (!req.userId) return res.status(401).json({ message: "Non authentifié" });
    const user = await storage.getUserById(req.userId);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    res.json({ user: sessionUser(user) });
  });

  // ---------- PHASE 3 LOT 5 — GDPR (export + suppression compte) ----------
  // Export complet des données du user authentifié (droit d'accès RGPD).
  app.get("/api/auth/me/export", requireAuth, async (req: AuthedRequest, res) => {
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="naturo-pro-export-${user.slug}-${Date.now()}.json"`);
    try {
      await writeAccountExport(res, user);
      res.end();
    } catch (e) {
      // Un fichier coupé se voit (téléchargement en échec) ; un fichier incomplet passerait pour une sauvegarde.
      console.error(`[export] user=${user.id} :`, errorSummary(e));
      res.destroy();
    }
  });

  // Suppression définitive du compte (droit à l'effacement RGPD).
  // Confirmation par mot de passe + flag `confirm: true` requis.
  const deleteMeSchema = z.object({
    password: z.string().min(1),
    confirm: z.literal(true),
  });
  app.delete("/api/auth/me", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = deleteMeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Confirmation invalide", errors: parsed.error.errors });
    const user = await storage.getUserById(req.userId!);
    if (!user) return res.status(401).json({ message: "Non authentifié" });
    // bcrypt tire un sel aléatoire à chaque hash : comparer hashPassword(x) au hash
    // stocké renvoyait TOUJOURS false → la suppression de compte répondait 403 même
    // avec le bon mot de passe. Il faut passer par bcrypt.compare (verifyPassword).
    if (!passwordConfirmed(res, user, parsed.data.password)) return;
    // Bloquer la suppression du compte demo et du compte owner pour sécurité.
    if (isProtectedEmail(user.email)) {
      return res.status(403).json({ message: "Ce compte est protégé et ne peut pas être supprimé." });
    }
    // L'abonnement d'abord : une fois le compte effacé, plus rien ne permettrait de l'arrêter.
    if (!(await stopSubscription(user))) {
      return res.status(502).json({
        message: "Votre abonnement n'a pas pu être arrêté : rien n'a été supprimé. Réessayez dans quelques minutes.",
      });
    }
    console.log(`[gdpr-delete] user=${user.id}`);
    await storage.deleteUserCascade(user.id);
    // Passe par le helper : le nom du cookie dépend de COOKIE_NAME (naturo_sid en
    // prod). Le nom en dur "naturo_session" ne supprimait rien en production.
    clearSessionCookie(res);
    res.json({ ok: true, message: "Votre compte et toutes vos données ont été supprimés." });
  });
}
