# Détails du CLAUDE.md — naturo-pro

Annexe du `CLAUDE.md`, lue à la demande. Ne jamais l'importer par `@` : elle serait chargée à
chaque session. Le `CLAUDE.md` garde chaque règle en une ligne, marquée ↗. Chaque section
ci-dessous porte le même intitulé et reprend le texte d'origine complet, déplacé le 2026-10-08 :
incident, raison, dates, procédure.

## Déploiement prod autonome

Règle 1 du `CLAUDE.md`, texte d'origine :

**Déploiement prod : autonomie autorisée (2026-06-06).** Je peux committer, pousser et
déployer en prod de ma propre initiative, sans demander. Garde-fous de **qualité**, pas de
permission : `npm run check` **et** `npm test` doivent passer avant d'expédier. **PRÉVENIR**
avant toute opération destructrice sur la base prod (DROP/wipe, suppression de données
réelles).

## Auth maison + bcrypt

Règle 5 du `CLAUDE.md` : **l'auth reste maison + bcrypt** — pas de Supabase Auth, NextAuth,
Clerk, ni `express-session`.

Auth : **sessions maison** — `crypto.randomBytes` + table `sessions` + cookie httpOnly
(`server/auth.ts`), mots de passe en bcrypt. `@types/express-session` traîne en devDependency
**sans le paquet runtime** : c'est un résidu mort, ne pas « réparer » l'auth en l'installant.

Trois accès s'y ajoutent (octobre 2026), tous maison et sans dépendance :

- **Double authentification** (`server/totp.ts`, `server/routes/two-factor.ts`) : TOTP RFC 6238
  et 10 codes de secours hachés. Pour un compte protégé, `/api/auth/login` ne crée **pas** de
  session : il renvoie un défi signé (10 min) échangé sur `/api/auth/2fa/verify`. Toute
  nouvelle façon de créer une session doit passer par ce contrôle. Secret chiffré par
  `token-crypto` (purpose `totp-secrets`, clé dérivée de `SESSION_SECRET`) : changer ce secret
  rend les secrets illisibles, seuls les codes de secours restent valables. Désactiver la 2FA
  d'une praticienne bloquée : vider `totp_*` sur sa ligne `users` (SSH + mysql).
- **Espace cliente** (`server/routes/portal.ts`) : lien magique à usage unique → session de
  30 jours, cookie `naturo_portal` distinct de celui des praticiennes, jetons stockés hachés
  (`client_portal_tokens`). N'y exposer aucun champ santé de la fiche.
- **Liens publics de documents** (`/api/public/doc/:jeton`, `server/routes/public-documents.ts`) :
  devis acceptés en ligne, factures réglées par Stripe Checkout (clé de la praticienne) ; le
  rattrapage Stripe du cron traite aussi ces sessions (`metadata.kind = "invoice"`).

Clés de services tiers de la praticienne (Brevo, Stripe, Resend) : chiffrées avec `token-crypto` et
un `purpose` propre ; ne jamais les renvoyer au front (`publicUser` les retire). Pour Stripe et
Resend, `storage` chiffre à l'écriture et déchiffre à la lecture (`server/user-keys.ts`) : le reste
du code voit la clé en clair. Changer `SESSION_SECRET` les rend illisibles, chaque praticienne
devrait alors les recoller.

## État de la production

**Depuis le 28/11/2026, l'app tourne en Docker sur le VPS, et rien ne part tout seul.** Mise en
ligne, une fois la CI verte sur `main`, sur le VPS :

```bash
/opt/naturo-pro/dump-quotidien.sh                          # sauvegarde fraîche, puis sa copie à part :
cp -p /opt/naturo-pro/dumps/auto-$(date +%Y%m%d).sql.gz /opt/naturo-pro/dumps/avant-$(date +%F-%H%M).sql.gz
docker tag naturo-pro:local naturo-pro:avant-$(date +%F)   # retour arrière
git -C /opt/naturo-pro/src pull --ff-only origin main
cd /opt/naturo-pro && docker compose build naturo-pro && docker compose up -d --no-deps naturo-pro
docker logs --since 2m naturo-pro                          # « migrations MySQL à jour », puis « serving »
```

Environ 15 s de coupure. Les migrations de `migrations-mysql/` se jouent au démarrage. Retour
arrière : `docker tag naturo-pro:avant-<date> naturo-pro:local`, puis la même ligne `up -d`. **Vers
une image d'avant la migration `0017`, préparer d'abord la base** :

```bash
docker exec -i naturo-pro node - < /opt/naturo-pro/src/script/retour-arriere.cjs
```

Ce script remet en clair les clés Stripe et Resend (sans quoi paiements et e-mails des praticiennes
s'arrêtent), adapte les modèles d'e-mail enregistrés depuis, met de côté celui des relances éteintes et
liste les factures dont l'ancienne page publique redemanderait l'acompte. De retour sur la version
récente : `UPDATE email_templates SET kind = 'relance' WHERE kind = 'relance_coupee';`.

L'image gardée disparaît la nuit suivante (nettoyage du VPS) ; ensuite, revenir au commit voulu dans
`src` et reconstruire.

Passage horaire : la crontab du VPS (minute 5) appelle `POST /api/internal/run-crons`, seule adresse
interne, en-tête `X-Internal-Token`. Elle répond 500 si une tâche échoue, et rejoue les mêmes tâches
que l'application, sous le même verrou : aucun envoi en double.

Le workflow `Déploiement` (`deploy.yml`) visait l'ancien hébergeur et échouait à chaque push
depuis la migration : désactivé le 24/12/2026 (`gh workflow enable "Déploiement"` pour le remettre).

Précédent : du 15/08 au 29/09/2026, la CI est restée rouge et **aucun** déploiement n'est parti
(prod figée au 12/08). Cause : `test:e2e` appelait des routes d'anamnèse inexistantes, masquées
tant que toute URL inconnue répondait 200. **Avant de mettre en ligne, vérifier que `CI` est en
`success`** — `gh run list --limit 6` dit l'état réel.

## Contexte business

- **Utilisateur** : Julien Rayes, entrepreneur français basé à Sofia, formateur en naturopathie
  éligible CPF.
- **Cible** : praticiennes en naturopathie / thérapeutes — agenda + booking + facturation simple.
- **Prod** : `app.ecole-naturo.fr`. **Multi-tenant** : chaque praticienne a un sous-domaine
  `{slug}.app.ecole-naturo.fr` (détection dans `server/routes/index.ts` d'après `BASE_DOMAIN`,
  injecte `req.tenantUserId` / `req.tenantSlug`).
- **Monétisation** : Stripe, **deux modèles distincts**. (a) Encaissement de rendez-vous avec la
  clé **de chaque praticienne** (`users.stripe_secret_key`, `server/stripe.ts` +
  `routes/helpers/stripe-booking.ts`) — API REST par `fetch`, sans dépendance npm ni webhook,
  rattrapage périodique. (b) Abonnement système (`server/stripe-subscription.ts`,
  `routes/billing.ts`, `STRIPE_WEBHOOK_SECRET`). Ne pas confondre les deux.
- `users.plan` (défaut `trial`) + `trialEndsAt`. Le garde de `server/routes/index.ts` renvoie un
  402 (`PLAN_UPGRADE_REQUIRED`) sur les fonctions payantes ; `shared/plan-access.ts` porte le
  gating par plan. Traiter la prod comme un service payant : régression = cliente bloquée.

## Email

Email : **Emailit** pour la config système (`EMAILIT_API_KEY`), **Resend** pour les clés des praticiennes (`server/email.ts`), API HTTP. Une clé **par praticienne**
(`users.resendApiKey`, configurée dans `server/routes/profile.ts`), `RESEND_API_KEY` système en
repli. **Il n'y a plus aucun Mailjet dans le code.** Une adresse Gmail/Orange ne se vérifie
pas chez Resend : sur « domain is not verified », `sendEmail` renvoie par la clé système, au
nom de la praticienne et avec son adresse en reply-to (`unverifiedDomainFallback`).

## IA

IA : **OpenRouter uniquement**. `server/mistral.ts` garde son nom historique mais route vers
OpenRouter (`deepseek/deepseek-v4-flash`) ; `server/rag.ts` y route aussi les embeddings
`mistralai/mistral-embed-2312`. « Mistral » n'est qu'un nom de fichier et un nom de modèle.

## Emails clients

Emails clients : `server/email-templates/` (`defaults.ts`, `render.ts`, `render-user.ts`),
route `server/routes/email-templates.ts`, page `client/src/pages/EmailTemplates.tsx`.

## Base de données — pièges

- **`migrations/` est mort.** 17 `.sql` d'avant le 28/07/2026, joués à la main à l'époque ;
  `migrations/README.md` interdit de les rejouer. Le livrable réel est **`migrations-mysql/`**.
- **`drizzle.config.ts` pointe vers `./migrations-sqlite`, dossier qui n'existe pas.** Un
  `drizzle-kit generate` sans `--config` créerait un dossier fantôme. Pour la prod, toujours
  `npm run db:generate:mysql`.
- **Une migration doit pouvoir se rejouer.** MariaDB valide chaque ligne aussitôt : coupée en route, une
  migration sans `IF NOT EXISTS` échoue au démarrage suivant et l'application ne revient pas. drizzle-kit ne
  l'écrit pas : l'ajouter à la main (`CREATE TABLE`, `ADD COLUMN`, `CREATE INDEX`). Contrôlé depuis `0017`
  par `shared/schema-drift.test.ts`.
- **`npm run db:push` est `drizzle-kit push --force`** et tourne **automatiquement** en `predev`
  et en `pretest`. Le `--force` supprime sans demander les colonnes retirées du schéma : lancer
  `npm run dev` après un changement de schéma peut faire perdre des données locales.

`data.db` est en mode WAL : `data.db-wal` peut peser plus que la base elle-même. **Lire ou
copier `data.db` seul donne un état partiel** — passer par `sqlite3 data.db`.

## Selon le changement

Étape 3 du workflow, texte d'origine :

- `npm run smoke` — routes **critiques** (après touche au routing). **Exige `npm run dev`
  déjà lancé sur :3000.**
- `npm run test:e2e` — parcours fonctionnel. **Exige aussi un serveur lancé** (la CI le
  démarre elle-même). Une URL d'API inconnue répond 404 : un test qui vise une route
  inexistante échoue, et bloque le déploiement.
- `npm run test:ui` — Playwright (démarre son propre serveur, SQLite jetable, 3 projets).
- `npm run routes:inventory` — régénère `docs/routes-inventory.txt`.
- `npm run seo:check` — rejoue les contrôles SEO sur la prod.

## `docs/DEPLOY.md` est périmé

`docs/DEPLOY.md` — déploiement prod sur l'ancien hébergeur, quitté le 28/11/2026. ⚠️ Il pose aussi
une « règle absolue : ne jamais déployer sans validation », qui contredit la règle 1 du
`CLAUDE.md`. **C'est `CLAUDE.md` qui fait foi.**

## WordPress `ecole-naturo.fr`

**Depuis le 28/11/2026, ce WordPress n'est plus le site en ligne** : il reste en secours sur
l'ancien hébergement, et le site public vient du dépôt `ecole-naturo-site`. Accès (alias `naturo-prod`) :
`domains/ecole-naturo.fr/public_html`, avec `wp-cli` en `/usr/local/bin/wp`. Pas besoin d'une
seconde clé — celle du déploiement suffit. Utile dès qu'une action SEO demande de toucher au
site principal (maillage interne, redirections).

## Action admin en prod sans session navigateur

**Action admin en prod sans session navigateur** (créer un compte, activer un plan) : mes
identifiants admin Naturo Pro ne sont ni dans `secrets.md` ni dans le Chrome piloté. Passer par
SSH sur le VPS, puis `docker exec -it naturo-pro-db mariadb` avec les variables `MARIADB_*` du
conteneur. Le hash bcrypt se génère en local avec `bcryptjs`.
Fait le 2026-09-06 pour le compte 37.

## Docs du dépôt

- **`docs/SEO-TRACKING.md` — état du SEO, action par action. À lire AVANT tout nouvel audit SEO :
  `npm run seo:check` rejoue les tests sur la prod et dit ce qui tient. Ne relancer une analyse
  complète que sur ce qui échoue.** Audit d'origine : `docs/AUDIT-SEO-2026-08-15.md`.
- `docs/routes-inventory.txt` — inventaire généré de toutes les routes (`npm run routes:inventory`).
- `docs/RECETTE.md`, `docs/STRIPE-PRODUCTION.md`, `docs/NOTE-MODELE-IA.md`,
  `docs/DESIGN-CONFORMITE-2026-08-16.md` — les plus récents.
- `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/HISTORY.md`, `docs/AUDIT-2026-07-28.md`,
  `docs/superpowers/` — **archives de juin-juillet 2026**. `ARCHITECTURE.md` décrit encore
  `email.ts (Mailjet)` ; `README.md` décrit un `server/routes.ts` supprimé et un script
  `db:push:mysql` qui n'existe pas. Ne pas s'y fier sans recouper avec le code.
