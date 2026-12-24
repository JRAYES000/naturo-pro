---
name: email-templates
description: >
  Templates e-mail de Naturo Pro : à charger quand la tâche touche server/email-templates/,
  la page /app/email-templates ou l'envoi d'e-mails aux clients et praticiens. Confirmation,
  rappel J-1, annulation, relance : kinds, helper renderUserTemplate, variables fournies par
  chaque envoi, pièges du code, script de contrôle.
---

# Templates email

Les templates email sont **éditables en DB par l'utilisateur** depuis `/app/email-templates`.
La liste des kinds fait foi dans le type `EmailKind` (`server/email-templates/defaults.ts`) ;
aujourd'hui quatre :
- `confirmation` : envoyé au client après booking, demande acceptée ou report
- `reminder_d1` : rappel automatique J-1. Le rappel manuel
  (`POST /api/appointments/:id/send-reminder`) ignore ce template : il envoie toujours
  `renderReminderEmail` (`server/email.ts`), codé en dur.
- `cancellation` : confirmation d'annulation envoyée au client quand il annule via
  `/manage/:token` (`server/routes/public.ts`). La notification au praticien, elle, est codée
  en dur et non éditable (`renderClientCancellationEmail`).
- `relance` : envoyé au client `RELANCE_DAYS` jours après son dernier RDV s'il n'en a pas de
  nouveau planifié (`server/routes/helpers/reminders.ts`). Opt-in : la séquence ne s'active
  que si la praticienne a enregistré ce template depuis `/app/email-templates`.

**Expéditeur** : `confirmation` et `cancellation` passent par la clé système si la praticienne
n'a pas la sienne ; `reminder_d1` et `relance` ne partent pas sans sa clé Resend et son adresse.

`renderUserTemplate(userId, kind, vars)` (`server/email-templates/render-user.ts`) prend le
template en DB, sinon celui de `defaults.ts`. Il retourne `null` en cas d'erreur DB :
`confirmation` et `reminder_d1` partent alors avec le rendu codé en dur, `cancellation` et
`relance` ne partent pas. Les blocs `{{#if x.y}}...{{/if}}` ne s'imbriquent pas.

Modifier `defaults.ts` ne change rien pour une praticienne qui a déjà enregistré ce kind : son
texte est copié en DB. C'est toujours le cas de `relance`, qui ne part que d'un template
enregistré : ce que chaque envoi doit porter s'ajoute dans le code d'envoi, pas dans le défaut.

Le `bodyHtml` par défaut est un fragment : `renderTemplate` l'emballe dans `emailShell`
(styles, carte, pied de page). Un template enregistré qui contient `<html>` ou `<!doctype>`
(ancien format) est envoyé tel quel. Les valeurs interpolées sont échappées en HTML : une
variable ne peut pas porter de balises.

**Variables** : la liste fait foi dans l'interface `TemplateVars`
(`server/email-templates/render.ts`). Une variable que l'envoi ne fournit pas reste telle quelle
(`{{x.y}}`) dans l'e-mail, alors que l'aperçu les remplit toutes :
- `client.name`, `client.email`, `practitioner.name`, `practitioner.email` : partout
- `appointment.date`, `appointment.time`, `appointment.duration`, `appointment.category`,
  `appointment.address`, `appointment.meetLink`, `cancelLink` : tous sauf `relance` ; pour
  `cancellation`, pas de `appointment.meetLink`, et `cancelLink` est vide
- `bookingLink` (lien de prise de RDV de la page publique) : `relance` seulement

Ajouter un kind : le type `EmailKind`, `DEFAULT_TEMPLATES` (`defaults.ts`), `VALID_KINDS`
(`server/routes/email-templates.ts`) et la page `client/src/pages/EmailTemplates.tsx`, qui
duplique le type et attend le kind dans `KIND_LABELS`, `KIND_DESCRIPTIONS`, les états par kind
et la liste des onglets.

Ajouter une variable : `TemplateVars`, chaque appelant de `renderUserTemplate` qui doit la
fournir, les deux jeux de données de l'aperçu (`server/routes/email-templates.ts`),
`TEMPLATE_VARS` (`client/src/lib/template-vars.ts` : étiquettes de l'éditeur et alerte
« Variable(s) non reconnue(s) » ; son en-tête l'interdit aux « autres agents », consigne d'une phase
close) et `FULL` dans `scripts/verifier-defauts.ts`.

**Contenu** : pas d'offre ni de promotion dans `confirmation`, `reminder_d1` et `cancellation` :
l'e-mail pourrait être requalifié en prospection (CNIL, 10/06/2026). `relance` pousse à reprendre
rendez-vous, donc la traiter comme de la prospection : un moyen de s'opposer dans chaque envoi.
Au 24/12/2026 elle n'a pas de lien de désinscription et ne lit pas `emailOptOutAt`. Modèle à
suivre : `runBroadcast` (`server/routes/broadcasts.ts`) et `server/broadcast.ts`.

**Pièges du code** (constatés le 24/12/2026 ; relire le code avant de s'y fier) :
- `appointment.date` contient déjà l'heure à l'envoi (« vendredi 8 mai 2026 à 14h30 »), pas dans
  l'aperçu ; `appointment.time` part en « 14:30 », l'aperçu montre « 14h30 ».
- Le sujet est échappé comme du HTML : une apostrophe dans une variable y devient `&#39;`.
- La version texte ne suit pas le template : codée en dur pour `confirmation` et `reminder_d1`,
  absente pour `cancellation` et `relance`.
- Le rappel par défaut demande de confirmer sa présence sans lien pour le faire : `confirmUrl`
  n'existe que dans `renderReminderEmail`.
- L'alerte de l'éditeur signale à tort `{{#if …}}`, `{{/if}}` et `{{bookingLink}}`.

**Après modification** : `npm test`, puis, depuis la racine du dépôt,
`npx tsx .claude/skills/email-templates/scripts/verifier-defauts.ts`. Le script rend chaque
kind par défaut (variables remplies, puis vides) sans base ni envoi ; terminé quand il sort en
code 0, c'est-à-dire sans aucun `{{…}}` restant dans le sujet ou le HTML. Une ligne `ATTENTION`
nomme une variable absente de `TEMPLATE_VARS`, sans changer le code de sortie.
