# MEMEFORENSIC — BUILD A FULLY FUNCTIONAL PRODUCT

Tu dois maintenant transformer MEMEFORENSIC en une véritable application fonctionnelle, prête à être utilisée.

Je ne veux plus simplement une maquette, une démonstration ou un dashboard avec des données fictives.

Je veux un véritable produit connecté aux blockchains, capable de rechercher des adresses, récupérer les transactions, effectuer des investigations et afficher des résultats réels.

Tu dois travailler directement sur le projet existant, conserver les fonctionnalités déjà développées lorsqu'elles fonctionnent et améliorer l'ensemble.

# 1. OBJECTIF PRINCIPAL

MEMEFORENSIC est une plateforme d'investigation blockchain spécialisée dans les memecoins.

L'utilisateur doit pouvoir simplement :

1. Ouvrir le site.
2. Coller une adresse ou un CA.
3. Lancer une recherche.
4. Laisser le système analyser automatiquement les données.
5. Obtenir les résultats de l'investigation.

L'application doit être simple à comprendre, même pour quelqu'un qui ne connaît pas parfaitement la blockchain.

La priorité est la facilité d'utilisation et le fonctionnement réel.

# 2. RECHERCHE INTELLIGENTE ET AUTOMATIQUE

Créer un système de recherche universel.

L'utilisateur doit pouvoir coller directement :

- Un CA de token Solana (Mint Address).
- Une adresse de wallet.
- Une signature de transaction.
- Une adresse de contrat.
- Une adresse appartenant à un exchange connu.

Le système doit détecter automatiquement le type d'adresse.

Ne pas obliger l'utilisateur à sélectionner manuellement le type de recherche.

Exemple :

L'utilisateur colle une adresse.

MEMEFORENSIC :
- Vérifie le format.
- Identifie le réseau lorsque possible.
- Détermine le type d'adresse.
- Lance automatiquement la bonne analyse.
- Récupère les données disponibles.
- Affiche les résultats progressivement.

Ajouter une détection des erreurs :
- Adresse invalide.
- Réseau non pris en charge.
- Token introuvable.
- Wallet sans historique disponible.
- API indisponible.
- Recherche trop volumineuse.

Afficher des messages simples et compréhensibles.

# 3. INTERFACE DE RECHERCHE

La recherche doit être extrêmement facile.

Créer une zone de recherche centrale avec :

Placeholder :

"Paste token CA, wallet address or transaction signature..."

Ajouter :
- Un bouton Analyze.
- Un bouton permettant de coller directement depuis le presse-papiers.
- Un bouton pour effacer la recherche.
- Un sélecteur de réseau si nécessaire.
- Un historique des dernières recherches.

La recherche doit être accessible immédiatement sans devoir naviguer dans plusieurs menus.

Lorsqu'une adresse est collée, afficher automatiquement :
- Le type détecté.
- Le réseau identifié.
- Une indication de validité.
- Le nom du token si disponible.

# 4. INVESTIGATION AUTOMATIQUE

Lorsqu'un utilisateur lance une recherche, exécuter automatiquement les modules pertinents.

## A. TOKEN ANALYSIS

Récupérer :
- Nom du token.
- Symbole.
- Mint Address.
- Date de création si disponible.
- Initialisateur identifiable.
- Autorité de mint.
- Autorité de freeze.
- Nombre de holders.
- Distribution des tokens.
- Principales transactions.
- Historique disponible.

## B. TRANSACTION HISTORY

Récupérer les transactions historiques disponibles.

Afficher :
- Date.
- Heure.
- Adresse source.
- Adresse destination.
- Montant.
- Actif.
- Frais.
- Type de transaction.
- Signature.

Prévoir une pagination pour les gros historiques.

Chaque transaction doit pouvoir être ouverte sur un explorateur blockchain.

## C. WALLET DISCOVERY

Identifier les wallets associés à l'adresse recherchée.

Rechercher :
- Wallets directement connectés.
- Wallets ayant financé l'adresse.
- Wallets financés par cette adresse.
- Wallets intermédiaires.
- Sources de financement communes.
- Relations indirectes.

Permettre de copier chaque adresse en un clic.

## D. TOKEN CREATOR TRACKER

Rechercher les autres tokens initialisés par les wallets découverts.

Pour chaque token :
- Nom.
- Symbole.
- Mint Address.
- Date de création.
- Initialisateur.
- Wallet associé.
- Historique disponible.

Permettre de cliquer sur un token pour lancer une nouvelle investigation.

## E. DEEP TRACE ENGINE

Reconstituer les chemins de transactions entre plusieurs wallets.

Exemple :

Wallet A → Wallet B → Wallet C → Wallet D.

Afficher :
- Le chemin.
- Les montants.
- Les dates.
- Les transactions.
- Les wallets intermédiaires.

L'utilisateur doit pouvoir approfondir l'enquête.

## F. EXCHANGE FORENSICS

Identifier les adresses publiques connues des exchanges.

Analyser :
- Dépôts.
- Retraits.
- Montants.
- Dates.
- Horaires.
- Adresses sources.
- Adresses destinations.
- Correspondances financières et temporelles.

Essayer de retrouver des correspondances entre les flux entrants et sortants, sans présenter une simple ressemblance de montants comme une preuve de traçabilité.

Identifier clairement les points où la blockchain ne permet plus de suivre les fonds.

## G. REAL-TIME MONITORING

Prévoir la possibilité d'ajouter un wallet ou un token à une liste de surveillance.

Surveiller :
- Nouvelles transactions.
- Achats.
- Ventes.
- Transferts importants.
- Nouvelles connexions.
- Activités inhabituelles.

Les alertes doivent être basées sur des événements réellement détectés.

# 5. CONNEXION AUX VRAIES DONNÉES

C'est une priorité absolue.

Connecter réellement les services nécessaires.

Sources à intégrer :
- Solana RPC.
- Helius API.
- Yellowstone Geyser lorsque pertinent.
- Solscan API en complément.
- Jupiter API lorsque nécessaire.

Créer une architecture permettant de changer de fournisseur facilement.

Prévoir un système de récupération historique et une indexation persistante.

Ne pas simplement afficher des informations statiques.

Si une API nécessite une clé :
- Créer les variables d'environnement nécessaires.
- Fournir un fichier .env.example.
- Expliquer où obtenir chaque clé.
- Expliquer comment la configurer.
- Ne jamais exposer les clés API dans le frontend.

Si certaines API ne sont pas configurées, afficher clairement les fonctionnalités indisponibles.

Ne jamais prétendre qu'une analyse a réussi si elle n'a pas réellement été effectuée.

# 6. NOUVELLE IDENTITÉ VISUELLE

Je veux maintenant une interface plus simple, plus propre et plus agréable.

Direction artistique :

- Couleur principale : orange.
- Fond sombre, noir ou gris très foncé.
- Orange pour les actions importantes et les éléments actifs.
- Gris pour les informations secondaires.
- Texte blanc pour les informations principales.
- Police classique, simple et moderne, similaire à Inter ou Arial.
- Pas de police futuriste ou trop stylisée.
- Pas d'effets visuels excessifs.
- Pas de couleurs inutiles.
- Pas de surcharge d'informations.

Je veux une interface professionnelle, minimaliste et facile à utiliser.

Inspiration générale : une plateforme d'analyse financière moderne, avec une navigation simple.

# 7. SIMPLIFICATION DES INFORMATIONS

Ne pas afficher toutes les données techniques immédiatement.

Présenter d'abord les informations essentielles.

Exemple pour une enquête :

- Token identifié.
- Créateur identifié.
- Nombre de wallets associés.
- Nombre de transactions analysées.
- Nombre d'autres tokens découverts.
- Exchanges identifiés.
- Principaux risques observés.

L'utilisateur doit pouvoir ouvrir chaque section pour obtenir davantage de détails.

Utiliser des explications simples.

Exemple :

Au lieu de simplement afficher "Indirect Funding Relationship", expliquer :

"Ce wallet a reçu des fonds provenant d'une adresse connectée au wallet initial."

Toujours distinguer les faits des hypothèses.

# 8. ORGANISATION DES RÉSULTATS

Après une recherche, organiser les résultats en sections simples :

1. Overview : résumé général.
2. Transactions : historique des mouvements.
3. Wallets : adresses découvertes.
4. Related Tokens : anciens tokens identifiés.
5. Connections : relations entre wallets.
6. Exchanges : dépôts et retraits identifiés.
7. Deep Trace : chemins de transactions.
8. Evidence : preuves des relations.

Chaque section doit fonctionner réellement.

Ajouter la possibilité de :
- Copier les adresses.
- Copier les signatures.
- Ouvrir les explorateurs blockchain.
- Télécharger les résultats en CSV.
- Relancer une investigation.

# 9. EXPÉRIENCE UTILISATEUR

Le site doit être utilisable immédiatement.

Ne pas demander à l'utilisateur de comprendre les API ou les mécanismes techniques.

Il doit simplement coller une adresse et lancer une enquête.

Pendant une recherche :
- Afficher la progression.
- Indiquer les étapes en cours.
- Signaler les données récupérées.
- Afficher les éventuelles erreurs.
- Permettre de consulter les premiers résultats sans attendre la fin de toute l'investigation.

Prévoir un système de recherche asynchrone pour les analyses longues.

Ne jamais afficher une progression artificielle qui prétend représenter un travail réellement effectué.

# 10. FIABILITÉ DES RÉSULTATS

La précision est prioritaire.

Toutes les informations doivent provenir de données réellement récupérées.

Chaque relation doit avoir une preuve consultable.

Distinguer :
- Transaction vérifiée.
- Relation directe.
- Relation indirecte.
- Financement commun.
- Correspondance probable.
- Hypothèse.
- Information inconnue.

Ne jamais inventer des wallets, des transactions, des tokens ou des connexions.

Ne jamais affirmer que deux wallets appartiennent à la même personne sans preuve suffisante.

Si une information est inaccessible, le signaler clairement.

# 11. TESTS ET FONCTIONNEMENT

Avant de considérer le projet terminé :

- Tester la recherche d'un vrai token Solana.
- Tester la recherche d'un vrai wallet.
- Tester une signature de transaction.
- Vérifier la récupération de l'historique.
- Vérifier la détection des autres tokens créés.
- Vérifier les connexions entre wallets.
- Tester les erreurs API.
- Tester les recherches longues.
- Vérifier que les résultats sont exacts.
- Vérifier le fonctionnement sur plusieurs tailles d'écran.

Corriger les bugs détectés.

Ne pas déclarer une fonctionnalité terminée sans l'avoir testée.

# 12. PRIORITÉS DE DÉVELOPPEMENT

Développer dans cet ordre :

PRIORITÉ 1 :
- Recherche universelle.
- Détection automatique des adresses.
- Connexion réelle aux API Solana.
- Récupération des transactions.
- Historique des wallets et tokens.

PRIORITÉ 2 :
- Wallet Discovery.
- Token Creator Tracker.
- Deep Trace Engine.
- Relations entre wallets.

PRIORITÉ 3 :
- Exchange Forensics.
- Bridge Tracking.
- Monitoring en temps réel.
- Alertes.

PRIORITÉ 4 :
- Optimisation.
- Tests.
- Performance.
- Préparation au déploiement.

# 13. CONSIGNES FINALES

Travaille directement sur les fichiers du projet existant.

Ne repars pas de zéro sans raison.

Ne crée pas une simple démonstration.

Ne remplace pas les fonctionnalités réelles par des données fictives.

Ne laisse pas de boutons sans action.

Ne laisse pas de sections qui affichent uniquement des exemples statiques.

Ne masque pas les erreurs.

Prends les décisions techniques nécessaires pour rendre le produit fonctionnel.

Si une fonctionnalité nécessite une clé API ou une configuration externe, indique précisément ce qui manque.

À la fin, fournis :
1. Les fonctionnalités réellement terminées.
2. Les fonctionnalités encore incomplètes.
3. Les API connectées.
4. Les clés API à configurer.
5. Les instructions pour lancer le projet.
6. Les résultats des tests effectués.

OBJECTIF FINAL :

Je veux pouvoir ouvrir MEMEFORENSIC, coller un CA ou une adresse de wallet, cliquer sur Analyze et obtenir une véritable investigation blockchain avec des données réelles.

Le produit doit être simple à utiliser, rapide, fiable et évolutif.

MEMEFORENSIC — SEE BEYOND THE CHART.