/**
 * server/routes/google.ts — domaine Google (OAuth + sync manuel)
 *
 * Extrait de server/routes.ts (Phase 4.0 — split par domaine). Handlers verbatim,
 * comportement strictement identique.
 *   - GET  /api/auth/google           (initiation OAuth, redirect)
 *   - GET  /api/auth/google/callback  (échange code → tokens, redirect)
 *   - GET  /api/google/status         (configuré + connecté pour le user)
 *   - POST /api/google/disconnect     (efface les tokens)
 *   - POST /api/google/sync-import    (déclencheur manuel d'import depuis l'UI)
 */

import type { Express } from "express";
import { storage } from "../storage";
import { requireAuth, type AuthedRequest } from "../auth";
import {
  isGoogleConfigured, getAuthUrl, getTokensFromCode, decodeIdTokenEmail,
  signState, verifyState, jetonGoogleActif, revoquerAcces,
} from "../google";
import { importFromGoogleForUser, detacherAncienAgenda } from "./helpers/google-sync";
import { background } from "../background";
import { errorSummary } from "../errors";

export function registerGoogleRoutes(app: Express): void {
  // Initiate OAuth — must be authenticated so we can attach tokens to the right user.
  app.get("/api/auth/google", async (req: AuthedRequest, res) => {
    if (!isGoogleConfigured()) {
      return res.status(503).json({ message: "Connexion Google non configurée. Définissez GOOGLE_CLIENT_ID." });
    }
    if (!req.userId) {
      return res.redirect("/?error=not_authenticated#/login");
    }
    const state = signState({ userId: req.userId });
    if (!state) {
      // Cette route est atteinte par window.location.href depuis Settings : un JSON
      // brut s'afficherait en plein écran et sortirait l'utilisateur de la SPA. On
      // reprend le motif de redirection déjà utilisé par le callback ci-dessous.
      // Settings affiche `reason` tel quel dans un toast → message lisible en français,
      // comme le fait déjà le callback pour les erreurs remontées par Google.
      console.error("[google] SESSION_SECRET absent — connexion refusée (state OAuth non signable)");
      return res.redirect(
        "/?google=error&reason=" +
          encodeURIComponent("SESSION_SECRET n'est pas configuré sur le serveur") +
          "#/app/settings",
      );
    }
    const url = getAuthUrl(state);
    res.redirect(url!);
  });

  app.get("/api/auth/google/callback", async (req: AuthedRequest, res) => {
    if (!isGoogleConfigured()) return res.redirect("/?google=error&reason=not_configured#/app/settings");
    try {
      if (req.query.error) {
        return res.redirect("/?google=error&reason=" + encodeURIComponent(String(req.query.error)) + "#/app/settings");
      }
      const code = String(req.query.code || "");
      const stateRaw = String(req.query.state || "");
      const state = verifyState(stateRaw);
      if (!state || !state.userId) {
        return res.redirect("/?google=error&reason=invalid_state#/app/settings");
      }
      // Le lien de retour ne vaut que pour la session qui l'a demandé : ouvert par une autre praticienne,
      // il reliait son agenda au compte de l'expéditeur.
      if (req.userId !== state.userId) {
        return res.redirect("/?google=error&reason=" +
          encodeURIComponent("Votre session a changé pendant la connexion à Google. Reconnectez-vous, puis recommencez.") + "#/app/settings");
      }
      const tokens = await getTokensFromCode(code);
      if (!tokens) return res.redirect("/?google=error&reason=no_tokens#/app/settings");
      const email = decodeIdTokenEmail(tokens.id_token);
      const ancien = (await storage.getUserById(state.userId))?.googleCalendarEmail;
      if (ancien && email && ancien.toLowerCase() !== email.toLowerCase()) await detacherAncienAgenda(state.userId);
      await storage.updateUser(state.userId, {
        googleCalendarToken: JSON.stringify(tokens),
        googleCalendarEmail: email,
      });
      console.log("[google] tokens stored for user", state.userId, "email lu :", !!email);
      res.redirect("/?google=ok#/app/settings");
    } catch (e) {
      console.error("[google] callback error:", errorSummary(e));
      // Jamais le message de l'erreur : celui de la base recopie les jetons Google dans l'adresse.
      res.redirect("/?google=error&reason=unknown#/app/settings");
    }
  });

  // Status: configured server-side + connected for current user.
  app.get("/api/google/status", async (req: AuthedRequest, res) => {
    const configured = isGoogleConfigured();
    let connected = false;
    let email: string | null = null;
    if (req.userId) {
      const u = await storage.getUserById(req.userId);
      connected = !!jetonGoogleActif(u?.googleCalendarToken);
      // L'adresse reste en base après une déconnexion (reconnaître un changement de compte), pas à l'écran.
      email = u?.googleCalendarToken ? u.googleCalendarEmail || null : null;
    }
    res.json({ configured, connected, email });
  });

  // Déconnexion : le jeton est effacé ici et révoqué chez Google. Les créneaux bloqués importés à venir
  // partent avec, sinon ils fermeraient la réservation en ligne sans que rien puisse les rouvrir.
  app.post("/api/google/disconnect", requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.userId!;
    const u = await storage.getUserById(userId);
    const tokens = jetonGoogleActif(u?.googleCalendarToken);
    await storage.updateUser(userId, { googleCalendarToken: null });
    const removedBlocks = await storage.deleteFutureGoogleBlocks(userId, Date.now());
    if (tokens) {
      // Google révoque l'accès pour toute l'adresse : pas si un autre compte s'en sert aussi.
      const partage = (await storage.listUsersWithGoogleToken())
        .some((x) => x.id !== userId && x.googleCalendarEmail === u?.googleCalendarEmail);
      if (!partage) background("google", revoquerAcces(tokens));
    }
    res.json({ ok: true, removedBlocks });
  });

  // ---------- Manual sync trigger (UI button) ----------
  app.post("/api/google/sync-import", requireAuth, async (req: AuthedRequest, res) => {
    if (!isGoogleConfigured()) return res.status(400).json({ message: "Google non configuré" });
    const u = await storage.getUserById(req.userId!);
    if (!jetonGoogleActif(u?.googleCalendarToken)) return res.status(409).json({ message: "Reconnectez votre compte Google : l'accès a expiré ou a été retiré." });
    const stats = await importFromGoogleForUser(req.userId!);
    if (stats.status === "acces_refuse") return res.status(409).json({ message: "Reconnectez votre compte Google : l'accès a expiré ou a été retiré." });
    if (stats.status === "indisponible") return res.status(502).json({ message: "Google n'a pas répondu. Réessayez dans quelques minutes." });
    res.json({ ok: true, ...stats });
  });
}
