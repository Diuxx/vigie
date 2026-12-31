# Vigie

Surveille des dépôts Git. Quand la branche suivie (`develop` par défaut) bouge, Vigie met à jour le répertoire du projet et y lance ta commande.

Node 20 ou plus, Git et Bash. Aucune dépendance npm.

## Installer sur le serveur

Depuis ce dossier, avec ton utilisateur habituel (le script demande `sudo` quand il le faut) :

```bash
bash install.sh
```

Vigie est copiée dans `/opt/vigie` et démarre avec le serveur. Les déploiements s'exécutent avec les droits de l'utilisateur qui a lancé le script. S'il doit lancer Docker, il doit être dans le groupe `docker`.

Journal du service : `journalctl -u vigie -f`

## Mettre à jour

Dans « Réglages », « Mettre à jour Vigie » installe la dernière version de la branche d'où elle a été installée. Vigie la démarre d'abord à côté, sur une copie de ses données où tous les projets sont en pause. Si elle ne répond pas, rien n'est remplacé. Aucun déploiement ne part pendant ce temps.

Si la nouvelle version pose quand même problème, remets la précédente depuis le serveur :

```bash
bash /opt/vigie/previous/rollback.sh
```

Tu peux aussi relancer `bash install.sh` depuis un clone à jour. C'est nécessaire si le service systemd change, ou si tu changes de version de Node avec nvm : le service garde le chemin de celle utilisée à l'installation. Dans tous les cas, projets, réglages, journaux et clé SSH sont conservés.

## Désinstaller

```bash
bash /opt/vigie/uninstall.sh           # garde les projets, les réglages et les journaux
bash /opt/vigie/uninstall.sh --purge   # les supprime aussi
```

Les répertoires de tes projets et leurs conteneurs ne sont jamais touchés.

## Ouvrir l'interface

Vigie n'écoute que sur `127.0.0.1`, car son interface permet d'exécuter des commandes sur le serveur. Passe par un tunnel SSH, puis ouvre http://localhost:4400 :

```bash
ssh -L 4400:localhost:4400 utilisateur@serveur
```

Ne la publie pas derrière un reverse proxy sans authentification.

Chrome et Edge peuvent installer Vigie comme une application (PWA) depuis cette adresse. Le tunnel reste nécessaire : sans lui, elle affiche « Vigie est injoignable » et se reconnecte dès qu'il est rouvert.

## Donner l'accès à GitHub

Dans « Réglages », « Tester la connexion » vérifie la clé SSH de l'utilisateur du serveur. Si elle ne marche pas, « Créer une clé » en crée une réservée à Vigie, à coller dans GitHub (Settings, SSH and GPG keys).

Cette clé donne accès **en lecture et en écriture** à tous les dépôts de ton compte. Elle est stockée sans phrase secrète dans `data/ssh`, lisible par ton seul utilisateur.

## Variables d'un projet (`.env`)

L'onglet « Variables » d'un projet crée son `.env` à partir de `.env.example` (ou `.env.exemple`, `.env.sample`, `.env.dist`), ou modifie celui qui existe. Les valeurs restent masquées, et ne quittent le serveur que si tu les affiches ou en modifies une. Seules les lignes changées sont réécrites : commentaires et ordre sont conservés. « Modifier en texte » permet d'ajouter ou de retirer des variables. Celles du modèle absentes du `.env` sont signalées.

Vigie écrit seulement le fichier : c'est l'application, ou Compose, qui le lit au déploiement suivant. La version remplacée est gardée en clair dans `data/env/<id du projet>.bak`, lisible par ton seul utilisateur.

## Arrêter la surveillance

Le bouton pause de l'accueil arrête toute vérification automatique, y compris la recherche d'une nouvelle version de Vigie. L'arrêt est conservé au redémarrage. Un déploiement en cours se termine, et les actions manuelles (« Déployer », ajout d'un projet…) restent possibles. À la reprise, Vigie vérifie tout de suite tous les projets actifs.

« Réglages » permet aussi une pause de nuit automatique, par exemple de 23:00 à 08:00, à l'heure du serveur. « Reprendre » l'interrompt jusqu'à la nuit suivante, ou jusqu'au redémarrage de Vigie.

## Ce qu'il faut savoir

- **La commande doit se terminer.** `docker compose up -d --build` convient, `npm start` non. Un processus lancé avec `&` ne serait plus suivi.
- **Un échec n'est pas relancé en boucle.** Vigie attend le commit suivant, ou un clic sur « Déployer ». Si tu as déployé toi-même entre-temps, clique sur « Déployé à la main » : le projet repasse « À jour » sans rien lancer.
- **Aucun retour arrière automatique.** Après un échec, le code du répertoire est déjà celui du nouveau commit.
- **Les fichiers non suivis (`.env`, données) sont conservés.** Un fichier suivi modifié sur le serveur est signalé sur l'accueil et dans le journal, et le déploiement continue avec lui. Si la nouvelle version change ce même fichier, ou après un push forcé, Vigie s'arrête sans rien écraser.
- **Un déploiement à la fois**, les autres attendent.
- **N'ajoute pas Vigie à la liste des projets** : son redémarrage couperait le déploiement. Utilise le bouton de « Réglages ».
- Tout push sur la branche suivie s'exécute sur le serveur, avec les droits de l'utilisateur du service.

## Réglages

Tout se règle dans l'application : port, intervalle, pause de nuit, branche et durée par défaut, historique, clé SSH. Si le port choisi empêche Vigie de redémarrer, change-le depuis le serveur :

```bash
PORT=4500 bash /opt/vigie/install.sh
```

La commande de déploiement reçoit `DEPLOY_SHA` et `DEPLOY_BRANCH`. Tests : `npm test`.

## Interface

L'accueil montre un open space : un bureau et un employé par projet. L'écran du bureau donne l'état, et un clic ouvre la fiche du projet, avec ses actions et l'accès à « Journal », « Variables » et « Réglages ». Le bouton en haut à droite passe à la liste ; le choix est gardé dans le navigateur. La scène est dessinée par `public/office.js`, sans image ni dépendance.

L'interface utilise [nicolabz-design-system](https://github.com/Diuxx/nicolabz-design-system), thème Cortex. Ses fichiers sont copiés tels quels dans `public/nicolabz`, pour rester sans dépendance npm : ne les modifie pas ici. `public/style.css` contient seulement ce qui est propre à Vigie. Pour passer à une autre version, depuis ce dossier, avec un clone du design system à côté :

```bash
DS=../nicolabz-design-system/src
cp $DS/styles/{theme,fonts,typography,components,tables,icons,workspace}.css $DS/{theme,components}.js $DS/icons/icons.svg public/nicolabz/
cp $DS/fonts/*.woff2 public/fonts/
```

Note ensuite la version et le commit dans `public/nicolabz/VERSION`.
