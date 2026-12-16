# MemeForensic — See beyond the chart

Investigation blockchain des memecoins sur Solana. On colle un CA de token, une adresse de wallet ou une signature de transaction, on clique **Analyze**, et l'application lit la blockchain pour montrer le créateur, les wallets liés, les autres tokens créés, les flux vers les exchanges et les chemins de fonds — chaque relation avec la transaction qui la prouve.

En ligne : déployé par Vercel depuis la branche `main`.

## Lancer le projet

### En local

```bash
cp .env.example .env      # puis renseigner HELIUS_API_KEY (recommandé)
npm run dev               # → http://localhost:3000 (présentation), /app, /docs
npm test                  # tests du décodeur de transactions
```

Node 18 ou plus. Aucune dépendance à installer : le serveur et l'interface n'utilisent que la bibliothèque standard.

### Sur Vercel

Le dépôt est déjà configuré (`vercel.json`) : le dossier `memeforensic/` est servi comme site statique, et `api/[op].js` est une fonction serveur (60 s max).
Ajoutez les clés dans **Vercel → Project → Settings → Environment Variables**, puis redéployez.

## Clés API

| Variable | Obligatoire | Où l'obtenir | Ce qu'elle débloque |
|---|---|---|---|
| `HELIUS_API_KEY` | Fortement recommandée | https://dashboard.helius.dev → API Keys (offre gratuite) | Historique complet (au lieu d'environ 1,5 jour), liste des holders, tokens détenus fiables, métadonnées DAS, analyses plus rapides |
| `SOLANA_RPC_URL` | Non | Tout RPC Solana mainnet (QuickNode, Triton, Alchemy…) | Fournisseur alternatif, utilisé après Helius |
| `JUPITER_API_KEY` | Non | https://portal.jup.ag | Limites plus hautes sur les noms de tokens (sans clé : API publique) |
| `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` | Non | https://console.upstash.com → Redis → REST API | Index persistant des transactions déjà lues (sinon : cache mémoire) |

Les clés restent côté serveur : le navigateur ne les voit jamais. `/api/status` indique seulement quels fournisseurs sont actifs.

**Sans clé**, l'application fonctionne avec des RPC publics gratuits (PublicNode, puis le RPC officiel), avec deux limites qu'elle affiche clairement :
- historique limité aux transactions récentes (environ 1,5 jour sur PublicNode) : pour une adresse plus ancienne, la création ou le premier financement sont annoncés comme « non visibles », jamais devinés ;
- pas de liste des holders ni de tokens détenus quand le RPC public les refuse.

## Ce que fait l'application

- **Recherche universelle** : détection automatique (token, wallet, signature, programme, compte de programme, compte de token, adresse d'exchange connue, adresse EVM ou Bitcoin non prise en charge), indication en direct sous le champ, coller depuis le presse-papiers, effacer, historique des recherches, choix de profondeur (Rapide / Standard / Approfondie).
- **Progression réelle** : chaque étape affichée correspond à une requête réellement exécutée ; les résultats s'affichent au fur et à mesure.
- **Overview** : token, créateur, wallets associés, transactions analysées, autres tokens, exchanges, principaux constats, couverture et limites.
- **Transactions** : date, heure, type (achat, vente, création, transfert…), source, destination, montant, actif, frais, signature ; pagination ; détail de chaque transaction ; lien Solscan.
- **Wallets** : adresses découvertes et raison de leur présence (créateur, financeur, premier acheteur, top holder, contrepartie, relation indirecte, financement commun) ; pools et bonding curves écartés.
- **Related Tokens** : tokens initialisés par les wallets analysés, avec date, initialisateur, plateforme et bouton « Investiguer ».
- **Connections** : graphe et tableau des transferts directs, avec preuves.
- **Exchanges** : dépôts et retraits vers des adresses d'exchanges connues, points de rupture de traçabilité, correspondances montant/horaire présentées comme hypothèses.
- **Deep Trace** : remonter l'origine des fonds saut par saut, suivre les sorties, chercher un chemin vers une autre adresse.
- **Evidence** : toutes les relations classées (transaction vérifiée, relation directe, financement commun, relation indirecte, correspondance probable, hypothèse, information non concluante), avec leurs signatures.
- **Détections** : poussière ignorée (spam), adresses imitées (empoisonnement d'adresse), même montant envoyé à plusieurs wallets, autorités de mint/freeze actives, concentration des holders, ventes du créateur.
- **Premier financement** : avec Helius, lecture chronologique de l'historique (`getTransactionsForAddress`, `sortOrder: asc`) depuis la toute première transaction, quelle que soit la taille du wallet ; première entrée de SOL ou de token, date, montant, expéditeur, type ; vérification qu'il n'existe rien de plus ancien ; ~10 crédits par wallet, puis cache. Sans Helius : ancienne méthode, limites affichées.
- **Dashboard des tokens** (`/dashboard`) : nouveaux tokens et tendances lus chez Jupiter (0 crédit Helius), filtrés (âge, liquidité, holders, traders), notés sur 100 avec le détail par critère ; un critère sans donnée est exclu du calcul et indiqué. Données de marché marquées « estimées ».
- **Groupe du créateur et alerte « possible rug »** : chaîne de financement, wallets financés par le créateur, holders dont le premier financement vient du groupe ; part du token détenue par le groupe ; alerte rouge à partir de 20 %. Les autres tokens créés par ces wallets sont recherchés dans leur historique.
- **Smart Wallets** (`/wallets`) : candidats, performances vérifiées sur 90 jours, score, classement, pré-filtre des bots.
- **Live Tracking** (`/live`) : webhook Helius (`POST /api/hook`), alertes d'achat / vente / transfert / achats groupés, favoris, liste noire, filtres, notifications. `ADMIN_TOKEN` (optionnel) protège les modifications.
- **Crédits Helius** : chaque appel est compté côté serveur selon les tarifs publiés, par fonctionnalité et par jour (Redis) ; page `/usage`. Historique lu par lots (10 crédits pour 100 transactions au lieu de 100) ; création des tokens lue dans l'ordre chronologique.
- **Watchlist** : surveillance toutes les 30 s tant que la page est ouverte ; alertes achat, vente, nouveau token, transfert important, nouvelle connexion, activité inhabituelle — uniquement sur des transactions réellement détectées.
- **Export CSV** de chaque onglet, copie des adresses et signatures, liens explorateur.

## Architecture

```
api/[op].js          fonction Vercel unique : /api/<op>
lib/rpc.js           fournisseurs (Helius → RPC perso → RPC publics), relances, erreurs claires
lib/core.js          opérations : detect, token, wallet, history, origin, first, firstfund, usage, parse, tokens, kinds, watch, status
lib/parse.js         décodeur de transactions (transferts, wSOL, créations de tokens, autorités, variations de soldes)
lib/cache.js         cache des transactions (mémoire, ou Upstash Redis si configuré)
lib/constants.js     programmes, exchanges et bridges connus (avec source du libellé)
memeforensic/        site : index.html (présentation, réseau 3D), app.html (/app), docs.html (/docs)
                     css/base.css (charte commune), site.css, app.css · polices Geist Sans / Geist Mono
scripts/dev.mjs      serveur local
test/                tests du décodeur sur la structure d'une vraie transaction
docs/                cahiers des charges d'origine
```

## Limites connues

- Solana uniquement. Ethereum, Base et BNB Chain sont reconnus mais pas encore analysés.
- Bridges : le départ vers Wormhole / deBridge est détecté ; la transaction d'arrivée sur l'autre réseau n'est pas reliée.
- Surveillance : fonctionne tant que la page est ouverte. Une surveillance permanente côté serveur demande une base de données et des webhooks (Helius) — non incluse.
- Pas d'indexation continue de toute la blockchain : les données sont lues à la demande (et mises en cache).
- Liste d'exchanges : 12 adresses publiques de hot wallets, non exhaustive. Vérifiée le 16/12/2026 : Coinbase (3), Bybit, MEXC, KuCoin et Bitget sont très actives ; Binance (2), Kraken, OKX et Gate n'ont presque plus d'activité (Binance a remplacé ses portefeuilles après le piratage du 29 octobre 2026). À compléter dans `lib/constants.js` avec les nouvelles adresses dès qu'elles sont publiées.
- Les relations sont des faits on-chain ou des hypothèses signalées comme telles ; aucune n'établit à elle seule l'identité d'un propriétaire.
