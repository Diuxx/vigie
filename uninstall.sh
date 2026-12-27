#!/usr/bin/env bash
# Retire Vigie. Les projets déployés ne sont jamais touchés.
# Usage : ./uninstall.sh           garde les projets, les réglages et les journaux
#         ./uninstall.sh --purge   les supprime aussi
set -euo pipefail

die() { echo "✖ $*" >&2; exit 1; }
step() { echo "→ $*"; }

# Chemins écrits en toutes lettres : aucune variable vide ne peut élargir une suppression.
# Tout est dans une fonction : bash a déjà tout lu quand le script s'efface lui-même.
main() {
  local purge=
  case "${1:-}" in
    '') ;;
    --purge) purge=1 ;;
    *) die "Option inconnue : $1 (seule --purge existe)." ;;
  esac
  [ -e /etc/systemd/system/vigie.service ] || [ -d /opt/vigie ] || die "Vigie n'est pas installée."

  if systemctl is-active --quiet vigie && sudo grep -qs '"status": "running"' /opt/vigie/data/projects.json; then
    die "Un déploiement est en cours. Relance le script quand il sera terminé."
  fi

  if [ -e /etc/systemd/system/vigie.service ]; then
    step "Arrêt et suppression du service"
    sudo systemctl disable --now --quiet vigie
    sudo rm -f /etc/systemd/system/vigie.service
    sudo systemctl daemon-reload
  fi

  # Seulement les fichiers de Vigie : un projet a pu être placé dans ce dossier.
  step "Suppression des fichiers de Vigie"
  cd /
  sudo rm -f /opt/vigie/server.js /opt/vigie/deployer.js /opt/vigie/settings.js /opt/vigie/env.js /opt/vigie/updater.js /opt/vigie/rollback.sh /opt/vigie/release.json /opt/vigie/package.json /opt/vigie/README.md \
    /opt/vigie/install.sh /opt/vigie/uninstall.sh /opt/vigie/vigie.service /opt/vigie/.gitignore \
    /opt/vigie/public/index.html /opt/vigie/test/vigie.test.js
  sudo rm -rf /opt/vigie/previous /opt/vigie/data/update
  if [ -n "$purge" ]; then
    sudo rm -f /opt/vigie/data/projects.json /opt/vigie/data/projects.json.tmp \
      /opt/vigie/data/settings.json /opt/vigie/data/settings.json.tmp \
      /opt/vigie/data/ssh/id_ed25519 /opt/vigie/data/ssh/id_ed25519.pub
    sudo find /opt/vigie/data/logs -maxdepth 1 -type f -name '*.log' -delete 2>/dev/null || true
    sudo find /opt/vigie/data/env -maxdepth 1 -type f -name '*.bak' -delete 2>/dev/null || true
  fi
  for d in /opt/vigie/public /opt/vigie/test /opt/vigie/data/logs /opt/vigie/data/ssh /opt/vigie/data/env /opt/vigie/data /opt/vigie; do
    [ ! -d "$d" ] || sudo rmdir --ignore-fail-on-non-empty "$d"
  done

  echo "✔ Vigie est désinstallée. Tes projets déployés sont intacts."
  if [ -e /opt/vigie/data ]; then
    echo "  Projets, réglages, journaux et clé SSH gardés dans /opt/vigie/data : une réinstallation les reprendra."
  elif [ -d /opt/vigie ]; then
    echo "  /opt/vigie contient d'autres fichiers que ceux de Vigie, il reste en place."
  fi
}

main "$@"
