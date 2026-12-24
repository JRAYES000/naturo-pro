---
name: email-templates
description: >
  Templates e-mail de Naturo Pro : à charger quand la tâche touche server/email-templates/,
  la page /app/email-templates ou l'envoi d'e-mails aux clients et praticiens. Confirmation,
  rappel J-1, annulation, relance : kinds, helper renderUserTemplate, variables disponibles,
  règles de contenu, script de contrôle.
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
Modifier `defaults.ts` ne change rien pour une praticienne qui a déjà enregistré ce modèle : ce que
chaque envoi doit porter s'ajoute dans le code d'envoi, pas dans le modèle d'origine. Un ancien
modèle enregistré en page complète (`<html>` ou `<!doctype>`) garde sa présentation.

**Variables** : `TEMPLATE_VAR_NAMES` (`render.ts`), remplies par `appointmentVars`
(`appointment-vars.ts`) pour l'envoi comme pour l'aperçu. Une nouvelle variable s'ajoute aux deux et
à `client/src/lib/template-vars.ts` : un test compare les listes. L'ajouter aussi à `FULL` dans
`scripts/verifier-defauts.ts`.
- Connue mais vide : la ligne « Libellé : » ou le bouton disparaît. Inconnue : elle reste visible.
- `{{appointment.date}}` contient l'heure, sauf à côté de `{{appointment.time}}`.
- `{{#if x}}…{{/if}}` n'est plus lu que pour les anciens modèles enregistrés.
- Un modèle enregistré qui dit « demain » en dur ne sert que la veille.

**Contenu** : pas d'offre ni de promotion dans `confirmation`, `reminder_d1` et `cancellation` :
l'e-mail pourrait être requalifié en prospection (CNIL, 10/06/2026). `relance` pousse à reprendre
rendez-vous, donc elle est traitée comme de la prospection : elle saute les fiches qui ont
`emailOptOutAt` et porte un lien de désinscription (`unsubscribeUrl`), comme `runBroadcast`
(`server/routes/broadcasts.ts`).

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
c'est-à-dire sans aucun `{{…}}` restant. Une ligne `ATTENTION` nomme une variable absente de l'éditeur
(`TEMPLATE_VARS`), sans changer le code de sortie.
