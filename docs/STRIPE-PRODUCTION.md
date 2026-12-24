# Bascule de l'abonnement Stripe en production

> Lot 1, action 8 — le passage en production se réduit au remplacement de
> **trois variables d'environnement**, dans l'ordre ci-dessous. Aucun
> changement de code. Document destiné à Julien : les clés de production ne
> font pas partie de la mission du collaborateur (décision 2 du 04/08/2026).

## Ce que couvrent ces clés — et ce qu'elles ne couvrent pas

- **Couvert** : l'abonnement du praticien à Naturo Pro (19 €/mois, palier
  unique). Routes : `POST /api/billing/create-checkout-session`,
  `POST /api/billing/portal`, `POST /api/billing/webhook`.
- **Portail « Carte et factures »** (Paramètres → Abonnement) : rien à préparer. Au premier clic,
  l'application crée dans Stripe une configuration limitée au changement de carte et aux factures ;
  un réglage enregistré dans Stripe → Settings → Billing → Customer portal passe devant.
- **Non couvert** : les acomptes encaissés par chaque praticien à la
  réservation. Chaque praticien garde SA clé Stripe personnelle en base
  (`users.stripe_secret_key`, page Paramètres) — rien à changer de ce côté.

## Les trois variables, dans l'ordre

| Ordre | Variable | Où obtenir la valeur de production |
|---|---|---|
| 1 | `STRIPE_SUBSCRIPTION_SECRET_KEY` | Dashboard Stripe (mode **Live**) → Developers → API keys → *Secret key* (`sk_live_…`) |
| 2 | `STRIPE_PRICE_ID_19` | Dashboard Stripe (mode Live) → Product catalog → créer/ouvrir le produit « Abonnement Naturo Pro » → prix récurrent **19,00 € / mois** → copier l'identifiant (`price_…`) |
| 3 | `STRIPE_WEBHOOK_SECRET` | Dashboard Stripe (mode Live) → Developers → Webhooks → *Add endpoint* → URL `https://app.ecole-naturo.fr/api/billing/webhook`, les cinq événements listés dessous → copier le *Signing secret* (`whsec_…`) |

Événements à cocher sur le webhook :

- `checkout.session.completed` : l'abonnement vient d'être souscrit ;
- `customer.subscription.updated` : résiliation programmée, reprise, impayé, retour à la normale ;
- `customer.subscription.deleted` : l'abonnement est terminé, le compte repasse en gratuit ;
- `invoice.paid` : premier prélèvement encaissé (déclenche le mois offert du parrainage) ;
- `invoice.payment_failed` : prélèvement refusé (bandeau dans l'application, accès conservé pendant les relances de Stripe).

À chaque événement, le serveur relit l'abonnement chez Stripe : un événement rejoué ou arrivé en
retard ne change donc rien à tort.

L'ordre compte : le Price (2) doit exister avant de tester un checkout, et le
webhook (3) doit pointer vers l'URL de production avant la première vraie
souscription, sinon le compte payé ne serait pas débloqué automatiquement.

## Procédure

1. Sur le VPS, ajouter les trois variables et leurs valeurs Live à la fin de
   `/opt/naturo-pro/.env`. Le 24/12/2026, aucune des trois n'y était : personne
   ne pouvait s'abonner.
2. `cd /opt/naturo-pro && docker compose up -d --no-deps naturo-pro` : le conteneur
   repart avec ces valeurs. Un simple `docker restart` garde les anciennes.
3. Vérifier, dans cet ordre :
   - `POST /api/billing/create-checkout-session` avec un compte gratuit ne
     répond plus `501` mais `{ url: "https://checkout.stripe.com/…" }` ;
   - une souscription test réelle (carte réelle, puis remboursement) passe le
     compte en `plan = active` — les 6 routes payantes passent de 402 à 200 ;
   - une résiliation depuis le Dashboard Stripe repasse le compte en
     `plan = free` (402 sur les routes payantes, compte gratuit conservé) ;
   - dans Paramètres → Abonnement, « Résilier » annonce la date de fin d'accès, « Reprendre » l'annule ;
   - supprimer un compte abonné arrête son abonnement chez Stripe (si Stripe ne répond pas, rien n'est supprimé).
4. Les événements `subscription_started` / `subscription_canceled`
   apparaissent dans Admin → Conversion (`/#/admin/analytics`).

## En cas de retour arrière

Retirer les trois variables, ou y mettre les valeurs `sk_test_…` / `price_…` (test) /
`whsec_…` (test), puis relancer la commande de l'étape 2 :
le mode test et le mode production ne partagent ni clients ni abonnements.
