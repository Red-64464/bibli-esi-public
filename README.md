# Bibl’ESI · Catalogue étudiant

Le site affiche les livres, leurs exemplaires, leurs emplacements et les horaires. La recherche et les tris se font dans le navigateur. Le catalogue ne requiert ni compte ni clé.

## Développement

Utiliser Node.js 22 et le fichier de verrouillage du projet. Le serveur local écoute sur `127.0.0.1`. Par défaut, le relais de développement lit les informations publiques déjà publiées. Pour travailler hors réseau, utiliser une instance de test du service de catalogue.

```sh
npm ci
npm run dev
```

## Vérification

```sh
npm run lint
node --test tests/*.mjs image-service/*.test.mjs
npm run build
```

Le navigateur utilise une requête anonyme vers `/api/v1/catalogue`. Une notification sur `/api/v1/events` annonce un changement. Sans connexion, les informations précédemment enregistrées restent visibles avec une indication de leur état.

Les [instructions de déploiement](deploy/README.md) décrivent la liaison au relais privé du dépôt administrateur, la durée de conservation des images et le contrôle des miniatures.
