# Exploitation du catalogue public

## Préparer les deux dépôts

Le fichier principal Docker Compose est dans `deploy/` du dépôt administrateur. Sa surcharge est le fichier `compose.covers.yml` de ce dépôt. Sur le VPS, le lien `docker-compose.override.yml` de l’admin doit toujours cibler cette surcharge. La variable serveur `BIBLIESI_PUBLIC_CONTEXT` désigne la racine du dépôt public.

Vérifier sur une copie les migrations du dépôt administrateur, en particulier `20261227170000_public_catalogue_version.sql`, le relais privé de lecture sur le port 8180 et les règles de lecture des vues. Sauvegarder la base, les fichiers et les versions actives avant publication. Contrôler la configuration sans afficher ses variables.

```sh
docker compose -p bibliesi config --quiet
docker compose -p bibliesi config --services
```

Les services publics sont `public` et `cover-service`. Ils nécessitent `api-proxy` sur le réseau `covers`. Utiliser la configuration complète pour la construction et le déploiement. Le proxy est aussi utilisé par d’autres applications. Vérifier leurs routes sans toucher à leur stockage. Aucun port interne de lecture ne doit être publié sur l’hôte.

## Données et fraîcheur

Le service prend un instantané des livres et de trois paramètres publics. Les requêtes simultanées partagent une lecture. Les pages sont ordonnées par identifiant, par lots de 500 au plus. Une modification de version pendant la lecture provoque une nouvelle tentative. Les limites actuelles sont 10 000 titres et 12 Mio de réponses cumulées. Revoir la pagination avant d’atteindre ces seuils.

Une révision est vérifiée toutes les deux secondes pendant la consultation, avec renouvellement complet au bout d’une minute. Le service admet jusqu’à 750 flux d’événements. Vérifier les réponses conditionnelles HTTP 304, la reprise après une coupure et la mise à jour des exemplaires par un prêt fictif en environnement privé.

## Couvertures

Le service autorise seulement les images présentes dans l’instantané, via des chemins reconnus. Une transformation est limitée à 8 Mio et 25 mégapixels en entrée, puis 480 × 720 au maximum en WebP. Les traitements concurrents sont limités à quatre et la file à 32 images distinctes. Le volume persistant est élagué à 128 Mio. Un lien introuvable est revérifié au plus tard après dix minutes lors de la prochaine demande. Une panne temporaire suit un délai de reprise distinct.

Un remplacement d’image doit avoir un nouveau chemin. Le navigateur conserve jusqu’à 300 images pendant 30 jours. Les lectures du catalogue et les flux de mise à jour sont exclus du cache des images.

Les commandes ci-dessous contactent le site public. La première contrôle huit images au plus. La seconde parcourt les chemins distincts avec trois lectures simultanées maximum. Le résultat distingue les fiches sans image et les miniatures qui échouent.

```sh
node scripts/benchmark-covers.mjs --sample
node scripts/benchmark-covers.mjs
```

Les tests de charge et de limitation du débit nécessitent une instance isolée et des données fictives.
