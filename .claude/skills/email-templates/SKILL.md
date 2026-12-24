---
name: email-templates
description: >
  Fonctionnement des templates e-mail de Naturo Pro (confirmation, rappel J-1, annulation,
  relance) : kinds, helper renderUserTemplate, variables disponibles. À charger quand la
  tâche touche server/email-templates/, la page /app/email-templates ou l'envoi d'e-mails
  aux clients et praticiens.
---

# Modèles d'e-mails

La praticienne modifie quatre e-mails depuis `/app/email-templates`. La liste fait foi dans le
type `EmailKind` (`server/email-templates/defaults.ts`) :
- `confirmation` : rendez-vous confirmé, avec le fichier agenda ;
- `reminder_d1` : rappel de la veille, automatique ou envoyé à la main (`buildReminder`) ;
- `cancellation` : rendez-vous annulé, envoyé à la cliente avec le retrait du fichier agenda. L'avis
  à la praticienne est écrit en dur (`renderClientCancellationEmail`), elle ne le modifie pas ;
- `relance` : `RELANCE_DAYS` jours après le dernier rendez-vous. Allumée par l'interrupteur
  (`users.followupEnabled` ; `null` = compte d'avant l'interrupteur, actif s'il a un modèle).
  Enregistrer le texte ne l'allume pas.

**Rendu** : `renderUserTemplate(userId, kind, vars, options)` lit le modèle enregistré, sinon celui
d'origine (aussi quand la base ne répond pas), et rend toujours `{ subject, html, text }`.

**Variables** : `TEMPLATE_VAR_NAMES` (`render.ts`), remplies par `appointmentVars`
(`appointment-vars.ts`) pour l'envoi comme pour l'aperçu. Une nouvelle variable s'ajoute aux deux et
à `client/src/lib/template-vars.ts` : un test compare les listes. L'ajouter aussi à `FULL` dans
`scripts/verifier-defauts.ts`.
- Connue mais vide : la ligne « Libellé : » ou le bouton disparaît. Inconnue : elle reste visible.
- `{{appointment.date}}` contient l'heure, sauf à côté de `{{appointment.time}}`.
- `{{#if x}}…{{/if}}` n'est plus lu que pour les anciens modèles enregistrés.
- Un modèle enregistré qui dit « demain » en dur ne sert que la veille.

**Habillage** : `emailShell(titre, corps, options)` pour tout e-mail, `emailButtons` pour les
boutons. Le corps est inséré tel quel : échapper les données avant.

**Qui envoie** (`server/routes/helpers/email-sending.ts`) :
- à une cliente : `getClientEmailConfig`, clé de la praticienne sinon envoi système à son nom ;
- à la praticienne : `getEmailConfigOrSystem` ;
- rappels automatiques, avis, relance et récapitulatif : clé de la praticienne seulement
  (`getEmailConfigForUser`), pour ne pas ouvrir d'un coup ces envois à tous les comptes.

Ajouter un modèle : `EmailKind`, `DEFAULT_TEMPLATES` et `VALID_KINDS`
(`server/routes/email-templates.ts`), puis `KINDS` dans la page.

**Après modification** : `npm test` (`render.test.ts` rend les quatre modèles), puis, depuis la racine
du dépôt, `npx tsx .claude/skills/email-templates/scripts/verifier-defauts.ts` : le script rend chaque
modèle d'origine, variables remplies puis vides, sans base ni envoi. Terminé quand il sort en code 0,
c'est-à-dire sans aucun `{{…}}` restant.
