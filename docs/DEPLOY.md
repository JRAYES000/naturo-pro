# Procédure de déploiement — Naturo Pro

> **Périmé depuis le 28/11/2026.** L'app a quitté l'hébergement Node.js mutualisé décrit ici et tourne
> en Docker sur le VPS. Mise en ligne actuelle : `docs/claude-details.md`, « État de la production ».

L'app tournait en production sur un hébergement Node.js mutualisé (Hostinger Cloud Professional).

> **Règle absolue** : ne **jamais** déployer sans validation explicite. Toujours backup avant.

---

## Variables d'environnement attendues

Les **vraies valeurs** ne sont jamais dans ce repo. Stocke-les dans un fichier `.env` local (gitignored) ou dans un gestionnaire de secrets.

Voir `.env.example` à la racine pour la liste complète et leur format.

| Variable | Source |
|---|---|
| `DB_*` | Panneau hébergeur (création DB MySQL) |
| `SESSION_SECRET` | Générer une fois : `openssl rand -hex 32` |
| `EMAILIT_API_KEY` | Emailit → API keys (clé « sending » verrouillée sur ecole-naturo.fr) ; `MAIL_FROM` / `MAIL_FROM_NAME` = expéditeur système |
| `GOOGLE_*` | Console Google Cloud → APIs & Services → Credentials |
| `PUBLIC_URL` | URL réelle de l'app (ex: `https://app.example.com`) |

---

## Build local

```bash
# Node 24 recommandé (matche la version prod)
npm install
npm run build
```

Produit :
- `dist/index.cjs` — bundle backend (Express + dépendances) ~3-5 MB
- `dist/public/index.html` + `dist/public/assets/*.{js,css}` — frontend buildé

**Vérification avant déploiement** :
```bash
md5sum dist/index.cjs
ls -la dist/public/assets/
```

---

## Architecture de la prod

```
/home/<user>/domains/<your-domain>/nodejs/
├── dist/
│   ├── index.cjs               ← bundle Node (à remplacer)
│   ├── index.cjs.bak.<tag>     ← backups (toujours créer avant upload)
│   └── public/
│       ├── index.html
│       └── assets/             ← hashs Vite, ne pas écraser à la main
├── .env                         ← variables prod (NE JAMAIS commit)
├── package.json
├── package-lock.json
├── migrations/                  ← SQL manuel à exécuter sur la DB
└── tmp/
    └── restart.txt              ← touch ce fichier pour reload Passenger
```

L'hébergeur utilise **Phusion Passenger** : touchant `tmp/restart.txt`, le worker Node est relancé sans downtime.

---

## Procédure de déploiement standard

### 1. Backup du bundle actuel

```bash
ssh <user>@<host> "cp <APP_PATH>/dist/index.cjs <APP_PATH>/dist/index.cjs.bak.before-<phase-name>"
ssh <user>@<host> "md5sum <APP_PATH>/dist/index.cjs.bak.before-<phase-name>"
```

Note le md5 du backup pour pouvoir rollback.

### 2. Upload du nouveau bundle backend

```bash
scp dist/index.cjs <user>@<host>:<APP_PATH>/dist/index.cjs
```

### 3. Si le frontend a changé : upload des assets

Vérifie d'abord si les hashs Vite ont changé :
```bash
ssh <user>@<host> "ls <APP_PATH>/dist/public/assets/"
ls dist/public/assets/
```

Si différent :
```bash
scp dist/public/index.html <user>@<host>:<APP_PATH>/dist/public/
scp -q -r dist/public/assets/* <user>@<host>:<APP_PATH>/dist/public/assets/
```

⚠️ **Envoyer tout `assets/`, pas seulement `index-*`.** Vite découpe le frontend en ~70 chunks
(`Dashboard-*.js`, `Agenda-*.js`, `vendor-react-*.js`…). Toucher une seule page en re-hashe
plusieurs : n'uploader que `index-*.js` livre un `index.html` qui réclame des chunks absents,
donc des écrans blancs sur les routes concernées.

**Les anciens fichiers `index-XXXX.js` restent en place** (utiles si un client a un onglet ouvert avec une vieille version pendant le déploiement). Tu peux faire un cleanup périodique en supprimant les très anciens.

### 4. Restart Passenger

```bash
ssh <user>@<host> "cd <APP_PATH> && touch tmp/restart.txt && md5sum dist/index.cjs"
```

Le md5 affiché doit matcher celui que tu viens d'uploader. ✅

### 5. Smoke tests post-deploy

```bash
curl -s -o /dev/null -w "HTTP %{http_code}\n" https://<your-domain>/
curl -s -o /dev/null -w "HTTP %{http_code}\n" https://<your-domain>/api/auth/me
```

Attendu : 200 sur `/`, 401 sur `/api/auth/me` (sans cookie).

### 6. Test fonctionnel rapide

Ouvre l'app, login avec un compte de test, vérifie que l'agenda charge et que la page éditée fonctionne.

---

## Migrations DB

Depuis le 28/07/2026, les migrations sont **versionnées et automatiques**. Il n'y a plus
rien à exécuter à la main.

### Ajouter une colonne ou une table

1. Déclarez-la dans `shared/schema.ts` **et** `shared/schema-mysql.ts`
   (plus `shared/schema-active.ts` pour une nouvelle table).
2. `npm run db:generate:mysql` — produit un fichier dans `migrations-mysql/`.
3. **Relisez le SQL généré**, puis committez-le avec le reste.
4. Déployez : le fichier `migrations-mysql/` doit partir avec le bundle (voir ci-dessous).
   La migration s'applique au redémarrage et s'inscrit dans `__drizzle_migrations`.

En développement (SQLite) rien à faire : `npm run dev` et `npm test` appliquent le schéma
via `drizzle-kit push` avant de démarrer.

### Ce qui change au déploiement

Le dossier `migrations-mysql/` fait partie du livrable, au même titre que `dist/` :

```bash
scp -r migrations-mysql <user>@<host>:<APP_PATH>/
```

### En cas d'échec

Une migration qui échoue **arrête le démarrage**, volontairement — une application qui
tourne sur un schéma à moitié migré corrompt des données. Le journal Passenger porte
l'erreur exacte. Corrigez la migration, redéployez.

### Toujours faire un dump avant

```bash
mysqldump --single-transaction -u <DB_USER> -p<DB_PASSWORD> -h <DB_HOST> <DB_NAME> > backup-$(date +%Y%m%d-%H%M).sql
```

Les fichiers de `migrations/` (sans suffixe) sont **historiques** et ne doivent plus être
rejoués — cf. `migrations/README.md`.

## Rollback

Si quelque chose casse après déploiement :

```bash
ssh <user>@<host>
cd <APP_PATH>
cp dist/index.cjs.bak.before-<phase-name> dist/index.cjs
touch tmp/restart.txt
md5sum dist/index.cjs   # doit matcher le md5 noté avant deploy
```

Smoke test pour confirmer que ça remarche.

Si la DB a aussi été modifiée :
```bash
mysql -u <DB_USER> -p<DB_PASSWORD> -h <DB_HOST> <DB_NAME> < backup-<timestamp>.sql
```

---

## Connexion SSH

Setup SSH config local (`~/.ssh/config`) :

```ssh-config
Host naturo-prod
  HostName <ton-ip-ou-hostname>
  Port <port>
  User <ton-user>
  IdentityFile ~/.ssh/<ta-clé-deploy>
```

Puis simplement `ssh naturo-prod` pour te connecter.

La clé SSH n'est **jamais** dans le repo (voir `.gitignore`). Elle vit en local sur ta machine de dev, ou dans un gestionnaire de secrets type 1Password.

---

## Checklist pré-déploiement

- [ ] Build local OK (`npm run build` sans erreur)
- [ ] `npm run check` : pas d'erreur TypeScript
- [ ] Test manuel local : flow critique ne casse pas
- [ ] Backup du bundle actuel créé sur le serveur
- [ ] Backup DB si migration SQL à passer
- [ ] Validation explicite de l'utilisateur final (Julien)
- [ ] Upload bundle
- [ ] (Si nécessaire) Upload assets frontend
- [ ] Restart Passenger
- [ ] Smoke tests HTTP OK
- [ ] Test fonctionnel manuel rapide
- [ ] md5 du bundle déployé noté quelque part

---

## CI/CD (futur)

Aujourd'hui le déploiement est manuel. Un GitHub Action pourrait automatiser :
1. Sur push `main` → run tests + build
2. Si OK → demande approval manuel (environment protection rule)
3. Si approuvé → SCP du bundle + restart

Cf. `.github/workflows/deploy.yml` (à créer).
