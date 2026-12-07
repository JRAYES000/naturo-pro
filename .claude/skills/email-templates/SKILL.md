---
name: email-templates
description: >
  Fonctionnement des templates e-mail de Naturo Pro (confirmation, rappel J-1, annulation,
  relance) : kinds, helper renderUserTemplate, variables disponibles. À charger quand la
  tâche touche server/email-templates/, la page /app/email-templates ou l'envoi d'e-mails
  aux clients et praticiens.
---

# Templates email

Les templates email sont **éditables en DB par l'utilisateur** depuis `/app/email-templates`.
La liste des kinds fait foi dans le type `EmailKind` (`server/email-templates/defaults.ts`) ;
aujourd'hui quatre :
- `confirmation` : envoyé au client après booking
- `reminder_d1` : rappel automatique J-1
- `cancellation` : confirmation d'annulation envoyée au client quand il annule via
  `/manage/:token` (`server/routes/public.ts`). La notification au praticien, elle, est codée
  en dur et non éditable (`renderClientCancellationEmail`).
- `relance` : envoyé au client `RELANCE_DAYS` jours après son dernier RDV s'il n'en a pas de
  nouveau planifié (`server/routes/helpers/reminders.ts`). Opt-in : la séquence ne s'active
  que si la praticienne a enregistré ce template depuis `/app/email-templates`. Variable
  propre : `bookingLink` (lien de prise de RDV de la page publique).

Le helper `renderUserTemplate(userId, kind, vars)` (dans `server/email-templates/render-user.ts`) :
1. Cherche un template personnalisé en DB
2. Sinon utilise `getDefaultTemplate(kind)` de `defaults.ts`
3. Interpole les variables `{{x.y}}` et les blocs conditionnels `{{#if x.y}}...{{/if}}`
4. Retourne `null` en cas d'erreur DB : `confirmation` et `reminder_d1` partent alors avec le
   rendu codé en dur, `cancellation` et `relance` ne partent pas

Le `bodyHtml` par défaut est un fragment : `renderTemplate` l'emballe dans `emailShell`
(styles, carte, pied de page). Un template enregistré qui contient `<html>` ou `<!doctype>`
(ancien format) est envoyé tel quel. Les valeurs interpolées sont échappées en HTML : une
variable ne peut pas porter de balises.

**Variables disponibles** : la liste fait foi dans l'interface `TemplateVars`
(`server/email-templates/render.ts`) : `client.name`, `client.email`, `appointment.date`,
`appointment.time`, `appointment.duration`, `appointment.category`, `appointment.address`,
`appointment.meetLink`, `practitioner.name`, `practitioner.email`, `cancelLink`,
`bookingLink`. Une variable absente du contexte reste telle quelle (`{{x.y}}`) dans l'e-mail.

Ajouter un kind : le type `EmailKind`, `DEFAULT_TEMPLATES` (`defaults.ts`), `VALID_KINDS`
(`server/routes/email-templates.ts`) et la page `client/src/pages/EmailTemplates.tsx`, qui
duplique le type et attend le kind dans `KIND_LABELS`, `KIND_DESCRIPTIONS`, les états par kind
et la liste des onglets.

Ajouter une variable : `TemplateVars`, chaque appelant de `renderUserTemplate` qui doit la
fournir, les deux jeux de données de l'aperçu (`server/routes/email-templates.ts`) et `FULL`
dans `scripts/verifier-defauts.ts`.

**Après modification** : `npm test`, puis, depuis la racine du dépôt,
`npx tsx .claude/skills/email-templates/scripts/verifier-defauts.ts`. Le script rend chaque
kind par défaut (variables remplies, puis vides) sans base ni envoi ; terminé quand il sort en
code 0, c'est-à-dire sans aucun `{{…}}` restant dans le sujet ou le HTML.
