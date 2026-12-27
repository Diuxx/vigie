#!/usr/bin/env bash
# Remet la version de Vigie qui précédait la dernière mise à jour. Les données ne changent pas.
set -euo pipefail

main() {
  [ -f /opt/vigie/previous/server.js ] || { echo "✖ Aucune version précédente n'est gardée." >&2; exit 1; }
  cp -a /opt/vigie/previous/. /opt/vigie/
  sudo systemctl reset-failed vigie 2>/dev/null || true
  sudo systemctl restart vigie
  echo "✔ Version précédente remise en place."
}

main "$@"
