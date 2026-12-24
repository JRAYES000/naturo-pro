# Design

## Visual Theme
Wellness premium éditorial, registre « apothicaire moderne » : crème chaleureux + vert sapin profond, ponctué d'un vert menthe lumineux en accent rare. Ambiance calme, soignée, crédible. Thème clair (la page est consultée de jour, en phase de décision ; le crème évoque le papier, le naturel, la confiance). L'audace vient de la typographie (serif de titre) et de la composition éditoriale, pas de la couleur criarde ni de l'animation. Une section immersive en vert profond crée un contraste de rythme.

## Colors
Neutres teintés vers le vert, jamais de #000 / #fff purs.
- Surface / fond : crème `#FAF8F4` (hsl 36 38% 97%)
- Surface alternée (sections) : crème plus sombre `#F3EFE8` (token muted)
- Vert primaire (marque) : `#186749` — texte de marque, boutons, liens
- Vert profond : `#1b4332` (titres) ; very-dark `#013F27` (sections immersives, dégradé CTA)
- Accent menthe : `#17EC9B` — réservé aux détails (≤ 10 % de surface) : coches, filets, focus, petits signaux
- Texte : gris-vert foncé `#33373d` ; secondaire vert-gris `#526f5d` (au moins 4,5:1 sur crème, carte et fond atténué ; ne jamais l'éclaircir avec une opacité)
- Bordures : vert pâle (hsl 138 56% 85%)

Stratégie : Restrained sur le crème (neutres teintés + accent menthe rare), avec une section Committed en vert profond pour le contraste (CTA finale).

## Typography
- Titres (display) : **Spectral** (serif humaniste, calme et raffiné), poids 500–600, tracking légèrement serré. Réservé à la landing (art direction de marque). Apporte le premium / éditorial et casse le « tout-sans » des SaaS.
- Corps et UI : **Nunito** (humaniste arrondie, chaleureuse) — déjà la police de l'app, assure la continuité.
- Échelle modulaire fluide, contraste de taille marqué (h1 ~ clamp 2.5 → 4rem). Longueur de ligne du corps ≤ 70ch.

## Components
- Boutons : `btn-primary-naturo` (vert plein, coins 10px, assombrissement au survol — pas de lévitation) pour l'action primaire ; bouton fantôme bordé vert pour le secondaire.
- Pas de grille de cartes pour les fonctionnalités : présentation éditoriale en groupes thématiques (colonne label + liste), icônes en ligne discrètes (pas de tuiles arrondies icône-au-dessus-du-titre).
- FAQ : liste à filets (border-b), pas de cartes individuelles.
- Vidéo : cadre premium (filet fin), ratio 16:9.
- Élévation : filet 1px OU ombre, jamais les deux. Les cartes se posent au filet ; l'ombre (`--shadow-overlay`) est réservée aux menus, dialogues, popovers et toasts.
- Icônes : lucide exclusivement. Aucun emoji ni glyphe unicode en guise d'icône.

## Layout
- Rythme vertical compact mais respirant (sections ~ py-16/20), avec variation des espacements (pas d'uniformité mécanique).
- Compositions éditoriales : colonnes label / contenu, filets de séparation, alignements à gauche dans les blocs structurés (le hero peut rester centré et affirmé).
- Largeur de contenu max-w-6xl ; texte long ≤ 65–70ch.
- Motion minimale et utilitaire (hover, accordéon). prefers-reduced-motion respecté. Pas de chorégraphie au scroll.

## Application (espace privé et pages publiques)
Tout vient de `tailwind.config.ts`, `client/src/index.css` et `components/ui/` : corriger là, pas dans la page.
- **Gabarit** : `AppLayout` pose la largeur (max-w-6xl, `wide` pour l'agenda et la discussion). Aucune page n'ajoute son propre `max-w-*` d'enveloppe, sinon titre et onglets se déplacent d'une page à l'autre. À l'intérieur : texte ≤ 75ch, formulaire ≤ max-w-3xl, deux colonnes à partir de `lg` plutôt qu'une colonne étroite et du vide.
- **En-tête** : `PageHeader` (un seul h1 par page, actions qui se replient). Titres de carte en `h2` `text-lg`.
- **Boutons** : un seul bouton plein par zone ; le reste en `outline` ou `ghost`. Suppression en `ghost` rouge ou dans un menu « Plus d'actions », toujours confirmée par `useConfirm`. Ni taille, ni gras, ni rayon ajoutés à la main ; `size="lg"` pour l'action principale d'une page publique. Les icônes d'un `Button` ne portent ni marge ni taille.
- **Sous le doigt** : 44 px au moins, variante Tailwind `tactile:` (écran tactile seulement).
- **Champs** : `Field` relie libellé, aide et erreur. Une erreur nomme le champ et la façon de corriger. Un champ facultatif le dit (`Field optional`) ; pas d'astérisque sur les autres.
- **Message dans la page** : `Notice` (`info`, `success`, `warning`, `danger`), avec son action. Jamais d'encart coloré écrit à la main.
- **Filtres au-dessus d'une liste** : `FilterChip`, dans un `role="group"` nommé. Allumé = vert plein, éteint = filet.
- **Fenêtre de saisie** : `DialogFooter` avec « Annuler » (`outline`) puis l'action ; pied collé en bas quand la fenêtre est longue.
- **Quatre états par écran** : chargement (`Loading`), panne (`LoadError`, testée avant l'état vide), vide (`EmptyState` avec une action), contenu. Page vide : le bouton est dans le message, pas une seconde fois dans l'en-tête.
- **Saisie en cours** : `useUnsavedGuard(dirty)` ; page longue : `SaveBar`.
- **Statuts** : `StatusBadge` et `lib/status.ts`, seule source des libellés et des couleurs.
- **Pages publiques à message unique** (lien expiré, introuvable, merci) : `PublicMessage`, toujours avec une issue. Lien mort : « Ce lien n'est plus valable » et « Revenir à l'accueil ».
- **Mode sombre** : l'espace de la praticienne seulement. Une couleur posée hors jeton porte sa variante `dark:` ; les tons de statut sont exportés par `lib/status.ts`. Un aperçu de page publique reste clair (`.theme-clair`).
- **Ce qui flotte** : `surface-overlay` (ombre seule, sans filet).
- **Dates, durées, prix, lieu** : `shared/format.ts` et `shared/appointment-place.ts`, à l'écran, dans les e-mails et sur les pages du serveur. Trois formes de date : `formatJourCabinet` pour un rendez-vous, `formatDateCabinet` pour une création ou une modification, `formatDateCourteCabinet` (« 24 déc. 2026 ») dans un tableau ou une ligne serrée. Durée puis prix, séparés par « · ».

## Vocabulaire
- **cliente(s)** pour les personnes suivies ; « client » seulement dans les mentions comptables et légales.
- **praticienne** dans l'application ; côté cliente, le nom de la praticienne ou « votre naturopathe ». Jamais « certifiée » d'office.
- **rendez-vous** en toutes lettres pour la cliente ; « RDV » toléré dans l'espace privé quand la place manque.
- **Mon espace cliente**, **Paramètres**, **Google Agenda**, **Modèles d'e-mails**, **e-mail** (jamais « email », « mail » ni « Réglages »).
- **compte gratuit** (jamais « socle gratuit »), **essai gratuit**.
- **Nouveau X** ou **Nouvelle X** pour ouvrir une fenêtre, **Créer** pour la valider.
- Vouvoiement partout.
