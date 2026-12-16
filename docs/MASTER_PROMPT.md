# MEMEFORENSIC — MASTER TECHNICAL DEVELOPMENT PROMPT

## 1. PRÉSENTATION DU PROJET

Tu vas participer au développement de MEMEFORENSIC, une infrastructure d'intelligence et d'investigation blockchain spécialisée dans les memecoins.

L'objectif est de créer un système capable de récupérer, indexer, analyser et retracer les transactions blockchain pour identifier les relations entre wallets, retrouver les anciens tokens créés par des wallets associés et reconstituer les flux financiers.

La première blockchain ciblée est Solana.

L'architecture devra ensuite pouvoir intégrer :
- Ethereum.
- Base.
- BNB Chain.
- D'autres blockchains pertinentes.

La mission principale est de développer un véritable moteur propriétaire d'investigation blockchain, et non un simple outil qui affiche des données provenant d'autres plateformes.

## 2. RÉCUPÉRATION ET INDEXATION DES TRANSACTIONS

Construire un indexeur blockchain capable de récupérer les transactions historiques et les nouveaux événements en continu.

Technologies et sources à étudier :
- Solana RPC.
- Helius API.
- Yellowstone Geyser.
- Solana WebSocket.
- Solscan API en complément.
- Jupiter API pour identifier les opérations de swap lorsque nécessaire.

Données à récupérer :
- Signatures des transactions.
- Transactions historiques.
- Transferts SOL.
- Transferts SPL Tokens.
- Token-2022.
- Instructions principales.
- Inner instructions.
- Wallets impliqués.
- Programmes utilisés.
- Créations de tokens.
- Modifications des autorités.
- Horodatages.
- Montants.
- Frais de transaction.
- Statuts de confirmation.

L'indexeur doit conserver les données dans notre propre infrastructure.

Ne pas dépendre exclusivement des recherches effectuées à la demande de l'utilisateur.

Prévoir :
- Synchronisation continue.
- Indexation historique.
- Pagination.
- Gestion des erreurs.
- Déduplication.
- Reprise après interruption.
- Gestion des quotas API.
- Réconciliation des données après confirmation des transactions.

## 3. DEEP TRACE ENGINE

C'est l'un des composants les plus importants du projet.

Créer un moteur capable de retrouver les relations financières entre plusieurs wallets, même lorsqu'ils ne se sont jamais directement transféré de fonds.

Exemple :

Wallet A → Wallet B → Wallet C → Wallet D → Wallet E.

Le moteur doit pouvoir reconstruire ce chemin à partir des transactions vérifiées.

Fonctionnalités :
- Traçage multi-hop.
- Identification des wallets intermédiaires.
- Sources de financement communes.
- Transferts successifs.
- Transferts fractionnés.
- Regroupements de fonds.
- Flux circulaires.
- Analyse chronologique.
- Comparaison des montants.
- Identification des relations récurrentes.

Permettre une exploration sur plusieurs niveaux avec une profondeur configurable.

Pour chaque relation, conserver :
- Les adresses concernées.
- Les signatures de transactions.
- Les montants.
- Les dates.
- Le nombre d'intermédiaires.
- Le type de relation.
- Les preuves associées.

Ne pas confondre circulation de fonds et identité commune des propriétaires.

## 4. TOKEN ORIGIN & CREATOR TRACKER

Cette fonctionnalité doit permettre de retrouver les autres tokens créés par les wallets associés à un token principal.

Scénario :

Un utilisateur colle le Mint Address d'un memecoin.

Le système :
1. Identifie le token.
2. Récupère son historique de transactions.
3. Identifie son initialisateur.
4. Identifie ses autorités de mint.
5. Identifie les wallets impliqués dans son lancement.
6. Analyse leurs historiques.
7. Recherche les autres tokens créés par ces wallets.
8. Explore les wallets impliqués dans ces nouveaux tokens.
9. Continue l'investigation en cascade selon la profondeur définie.

Pour chaque token découvert, récupérer :
- Nom.
- Symbole.
- Mint Address.
- Date de création.
- Initialisateur identifiable.
- Autorité initiale.
- Autorité actuelle.
- Premiers acheteurs.
- Historique des transactions.
- Wallets associés.
- Performance historique observable.

Créer un index historique des créations de tokens.

IMPORTANT :

Distinguer :
- L'initialisateur du mint.
- Le payeur des frais.
- Le mint authority.
- Le freeze authority.
- Les premiers acheteurs.
- Les wallets ayant participé au lancement.

Ne jamais présenter un acheteur ou un payeur comme le véritable créateur sans preuve.

## 5. WALLET DISCOVERY ENGINE

Pour chaque wallet découvert, analyser son historique complet disponible.

Identifier :
- Première transaction observée.
- Première source de financement identifiable.
- Derniers mouvements.
- Transferts entrants.
- Transferts sortants.
- Tokens détenus.
- Tokens précédemment détenus lorsque les données le permettent.
- Interactions avec des exchanges.
- Interactions avec des bridges.
- Autres wallets associés.
- Tokens créés ou initialisés.
- Relations directes et indirectes.

Permettre d'ouvrir une nouvelle investigation à partir de chaque adresse découverte.

Prévoir une exploration récursive avec :
- Profondeur configurable.
- Nombre maximal de wallets.
- Limitation des doublons.
- Gestion des boucles.
- Historique des explorations.

## 6. EXCHANGE FORENSICS ENGINE

Développer une expertise spécifique dans l'analyse des flux passant par les exchanges.

Construire une base de données des adresses publiques identifiées des principaux exchanges :

- Binance.
- Coinbase.
- Kraken.
- OKX.
- Bybit.
- Autres exchanges pertinents.

Pour chaque adresse :
- Exchange.
- Blockchain.
- Type de wallet.
- Rôle identifié.
- Source de vérification.
- Première observation.
- Dernière vérification.
- Niveau de confiance.

Analyser :
- Dépôts.
- Retraits.
- Montants.
- Horodatages.
- Adresses sources.
- Adresses destinations.
- Frais.
- Transactions associées.
- Historique des mouvements.

### Temporal & Amount Correlation

Développer un moteur de corrélation capable de comparer les mouvements financiers observables.

Exemples :
- Un wallet envoie 10 SOL vers une adresse d'exchange.
- Un retrait de montant proche apparaît ultérieurement.
- Plusieurs transactions présentent des correspondances temporelles.
- Plusieurs wallets présentent des habitudes de dépôt similaires.

Analyser :
- Montants identiques ou proches.
- Fenêtres temporelles.
- Frais.
- Fractionnement.
- Regroupement.
- Fréquence.
- Récurrence des comportements.

Chaque correspondance doit être présentée comme une hypothèse avec des preuves et un niveau de confiance justifié.

Ne jamais affirmer que des fonds sont identiques uniquement parce que les montants et les horaires correspondent.

Ne pas prétendre avoir accès aux registres internes privés des exchanges.

Lorsqu'un flux devient impossible à suivre, enregistrer clairement le point de rupture de traçabilité.

## 7. BRIDGE & CROSS-CHAIN TRACKING

Développer un module permettant de suivre les transferts entre blockchains.

Analyser :
- Transactions de départ.
- Protocoles utilisés.
- Montants transférés.
- Frais.
- Horodatages.
- Transactions de destination.
- Identifiants de messages lorsque disponibles.
- Correspondances entre les deux réseaux.

Construire une base de données des bridges connus et de leurs mécanismes.

Distinguer les correspondances confirmées des simples similitudes de montants ou de temps.

## 8. WALLET CLUSTER ENGINE

Créer un moteur de regroupement des wallets.

Identifier les groupes présentant des relations observables.

Critères :
- Financements communs.
- Transferts récurrents.
- Intermédiaires communs.
- Achats coordonnés.
- Activités similaires.
- Interactions communes avec des programmes.
- Participation à plusieurs lancements.
- Relations historiques.

Pour chaque cluster, enregistrer :
- Nombre de wallets.
- Wallets principaux.
- Wallets intermédiaires.
- Première activité.
- Dernière activité.
- Relations identifiées.
- Transactions justificatives.
- Niveau de confiance.

Un cluster représente un ensemble d'adresses liées par des indices observables, pas nécessairement une seule personne.

## 9. REAL-TIME MONITORING

Créer un système de surveillance continue.

Fonctionnement :
1. Écouter les nouvelles transactions.
2. Récupérer les données.
3. Décoder les instructions.
4. Actualiser les index.
5. Rechercher de nouvelles relations.
6. Actualiser les clusters.
7. Déclencher des alertes.

Utiliser :
- Yellowstone Geyser lorsque pertinent.
- WebSockets.
- Solana RPC.
- Workers asynchrones.

Afficher et enregistrer :
- Heure de dernière synchronisation.
- Latence.
- État des fournisseurs.
- Transactions en attente.
- Transactions confirmées.
- Erreurs de synchronisation.

## 10. PRECISION & EVIDENCE ENGINE

La fiabilité est une priorité absolue.

Chaque résultat doit être accompagné de ses preuves.

Catégories :
- VERIFIED TRANSACTION.
- DIRECT CONNECTION.
- INDIRECT CONNECTION.
- SHARED FUNDING.
- BEHAVIORAL SIMILARITY.
- POSSIBLE ASSOCIATION.
- UNCONFIRMED.

Pour chaque détection :
- Expliquer pourquoi elle existe.
- Fournir les signatures des transactions.
- Fournir les adresses.
- Fournir les dates et montants.
- Indiquer les limites de l'analyse.

Ne jamais inventer un score de confiance.

Créer un système de calibration basé sur des données historiques annotées.

Mesurer :
- Précision.
- Faux positifs.
- Faux négatifs.
- Couverture historique.
- Transactions correctement décodées.
- Latence d'indexation.

Ne jamais annoncer une précision de 99 % ou 100 % sans tests reproductibles.

## 11. BASE DE DONNÉES ET INFRASTRUCTURE

Technologies privilégiées :

Backend :
- Python.
- FastAPI.
- API REST.
- WebSockets.

Données :
- PostgreSQL.
- Redis.
- Index de transactions.
- Index de wallets.
- Index de créations de tokens.
- Index d'adresses d'exchanges.
- Historique des relations.

Infrastructure :
- Workers asynchrones.
- Files de tâches.
- Cache.
- Monitoring.
- Logs.
- Gestion des erreurs.
- Système de reprise après interruption.

Construire une architecture modulaire et évolutive.

Éviter de refaire les mêmes recherches historiques à chaque demande utilisateur.

## 12. SÉCURITÉ

- Ne jamais demander de seed phrase.
- Ne jamais demander de clé privée.
- Ne jamais stocker de clés privées.
- Utiliser uniquement des données publiques et des sources autorisées.
- Protéger les clés API.
- Sécuriser les endpoints.
- Ajouter des limites de requêtes.
- Protéger les données des utilisateurs.
- Documenter les accès aux données.

## 13. STRATÉGIE DE DÉVELOPPEMENT

Développer par étapes.

PHASE 1 — FONDATIONS :
- Indexeur Solana.
- Récupération historique.
- Recherche de tokens.
- Recherche de wallets.
- Stockage des transactions.

PHASE 2 — INVESTIGATION :
- Deep Trace Engine.
- Wallet Discovery.
- Token Creator Tracker.
- Recherche des anciens tokens.
- Wallet Cluster Engine.

PHASE 3 — EXCHANGE INTELLIGENCE :
- Base d'adresses d'exchanges.
- Analyse des dépôts.
- Analyse des retraits.
- Corrélations temporelles.
- Bridge tracking.

PHASE 4 — TEMPS RÉEL :
- Indexation continue.
- Surveillance.
- Détection des nouvelles relations.
- Alertes.

PHASE 5 — EXPANSION :
- Ethereum.
- Base.
- BNB Chain.
- API commerciale.
- Infrastructure multichain.

## 14. TA MISSION IMMÉDIATE

Commence par examiner le projet et les fichiers existants.

Ne reconstruis pas inutilement ce qui fonctionne déjà.

Avant de développer :
1. Audite l'architecture.
2. Identifie les fonctionnalités déjà implémentées.
3. Identifie les API nécessaires.
4. Vérifie leur disponibilité et leurs limites.
5. Propose l'architecture backend.
6. Identifie les difficultés techniques.

Ensuite, développe progressivement le système.

Commence par un indexeur Solana fonctionnel et un premier moteur d'investigation capable de retrouver les transactions et les relations entre wallets.

Teste chaque fonctionnalité avec de véritables transactions vérifiables.

Ne simule jamais une fonctionnalité en prétendant qu'elle fonctionne réellement.

Si une API nécessite une clé, explique comment la configurer dans un fichier d'environnement sécurisé.

Ne bloque pas inutilement le développement : prends des décisions techniques raisonnables et documente-les.

## OBJECTIF FINAL

Faire de MEMEFORENSIC une infrastructure d'investigation blockchain spécialisée dans :

- La récupération exhaustive des transactions disponibles.
- Le traçage des flux financiers.
- La découverte des wallets intermédiaires.
- L'identification des relations entre wallets.
- La découverte des anciens tokens créés.
- L'analyse des exchanges.
- La corrélation temporelle et financière.
- Le suivi des bridges.
- L'analyse multichain.

La priorité est de construire un moteur propriétaire, fiable, vérifiable, capable d'évoluer à grande échelle.

MEMEFORENSIC doit devenir une référence dans l'intelligence et l'investigation blockchain.