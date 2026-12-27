#!/usr/bin/env bash
# Installe Vigie dans /opt/vigie avec un service systemd, ou la met à jour.
# Usage : ./install.sh          (sans sudo : il est demandé quand il le faut)
#         PORT=4500 INTERVAL=120 ./install.sh
set -euo pipefail

APP=/opt/vigie
UNIT=/etc/systemd/system/vigie.service

die() { echo -e "✖ $*" >&2; exit 1; }
step() { echo "→ $*"; }

main() {
  local src node user group port interval owner f ok
  src=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
  user=$(id -un)
  group=$(id -gn)

  [ "$(id -u)" -ne 0 ] || die "Lance ce script avec ton utilisateur habituel, sans sudo : c'est lui qui exécutera les déploiements."
  for f in node git ssh sudo systemctl; do
    command -v "$f" >/dev/null || die "« $f » est introuvable."
  done
  node=$(node -p process.execPath)
  [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || die "Node 20 ou plus est requis (version trouvée : $(node -v))."
  [ ! -e "$HOME/.config/systemd/user/vigie.service" ] ||
    die "Un service utilisateur Vigie existe déjà. Retire-le d'abord :
  systemctl --user disable --now vigie; rm ~/.config/systemd/user/vigie.service"

  port=${PORT:-} interval=${INTERVAL:-}
  if [ -f "$UNIT" ]; then
    owner=$(sed -n 's/^User=//p' "$UNIT")
    [ "$owner" = "$user" ] || [ "$owner" = CHANGE_MOI ] ||
      die "Vigie est installée pour l'utilisateur « $owner ». Relance avec lui, ou désinstalle-la d'abord."
    # Anciennes versions : ces réglages étaient dans le service.
    if [ ! -f "$APP/data/settings.json" ]; then
      port=${port:-$(sed -n 's/.*\bPORT=\([0-9]*\).*/\1/p' "$UNIT")}
      interval=${interval:-$(sed -n 's/.*\bINTERVAL=\([0-9]*\).*/\1/p' "$UNIT")}
    fi
  fi
  [ -z "$port" ] || { [[ $port =~ ^[1-9][0-9]{3,4}$ ]] && [ "$port" -ge 1024 ] && [ "$port" -le 65535 ]; } ||
    die "Port invalide : $port (attendu : 1024 à 65535)."
  [ -z "$interval" ] || { [[ $interval =~ ^[1-9][0-9]{1,4}$ ]] && [ "$interval" -le 86400 ]; } ||
    die "Intervalle invalide : $interval (attendu : 10 à 86400 secondes)."

  if systemctl is-active --quiet vigie; then
    ! grep -qs '"status": "running"' "$APP/data/projects.json" ||
      die "Un déploiement est en cours. Relance le script quand il sera terminé."
    step "Arrêt de la version en place"
    sudo systemctl stop vigie
  fi

  step "Copie des fichiers dans $APP"
  sudo install -d -o "$user" -g "$group" "$APP"
  if [ "$src" != "$APP" ]; then
    # L'ancienne version reste dans previous/, pour rollback.sh.
    if [ -f "$APP/release.json" ]; then
      rm -rf /opt/vigie/previous
      mkdir /opt/vigie/previous
      cp -a "$APP"/*.js "$APP"/*.sh "$APP"/*.json "$APP/README.md" "$APP/public" /opt/vigie/previous/
    fi
    for f in server.js deployer.js settings.js env.js updater.js package.json README.md; do
      sudo install -m 644 -o "$user" -g "$group" "$src/$f" "$APP/$f"
    done
    sudo rm -rf /opt/vigie/public
    sudo cp -r "$src/public" /opt/vigie/public
    sudo chown -R "$user:$group" /opt/vigie/public
    for f in install.sh uninstall.sh rollback.sh; do
      sudo install -m 755 -o "$user" -g "$group" "$src/$f" "$APP/$f"
    done
    # Version et origine, pour le bouton « Mettre à jour Vigie ».
    if git -C "$src" rev-parse HEAD >/dev/null 2>&1 && git -C "$src" remote get-url origin >/dev/null 2>&1; then
      node -e '
        const [file, sha, repo, branch] = process.argv.slice(1);
        require("fs").writeFileSync(file, JSON.stringify({ repo, branch, sha }, null, 2));' \
        "$APP/release.json" "$(git -C "$src" rev-parse HEAD)" "$(git -C "$src" remote get-url origin)" \
        "$(git -C "$src" symbolic-ref --short -q HEAD || echo develop)"
    else
      rm -f /opt/vigie/release.json
    fi
  fi

  # PORT et INTERVAL, s'ils sont donnés, remplacent les réglages enregistrés par l'application.
  port=$(cd "$APP" && PORT=$port INTERVAL=$interval node --input-type=module -e '
    import fs from "node:fs";
    const file = "data/settings.json", { PORT, INTERVAL } = process.env;
    fs.mkdirSync("data", { recursive: true, mode: 0o700 });
    const s = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { port: 4400, interval: 60 };
    if (PORT) s.port = Number(PORT);
    if (INTERVAL) s.interval = Number(INTERVAL);
    fs.writeFileSync(file, JSON.stringify(s, null, 2), { mode: 0o600 });
    console.log(s.port);')

  step "Création du service pour l'utilisateur $user"
  # PATH est repris tel quel pour que node, npm… soient trouvés, même avec nvm.
  sudo tee "$UNIT" >/dev/null <<UNIT_FILE
[Unit]
Description=Vigie, déploiement automatique depuis Git
After=network-online.target
Wants=network-online.target

[Service]
User=$user
WorkingDirectory=$APP
ExecStart="${node//%/%%}" server.js
Environment="PATH=${PATH//%/%%}"
Restart=on-failure
RestartSec=5
KillMode=process

[Install]
WantedBy=multi-user.target
UNIT_FILE
  sudo systemctl daemon-reload
  sudo systemctl enable --quiet vigie
  sudo systemctl restart vigie

  step "Vérification du démarrage"
  ok=
  for _ in {1..20}; do
    sleep 0.5
    if systemctl is-active --quiet vigie && node -e '
      fetch(`http://127.0.0.1:${process.argv[1]}/api/projects`).then((r) => r.json())
        .then((d) => process.exit(Array.isArray(d.projects) ? 0 : 1), () => process.exit(1))' "$port"; then ok=1; break; fi
  done
  [ -n "$ok" ] || die "Vigie ne répond pas. Regarde : sudo journalctl -u vigie -n 30
  Si le port $port est déjà pris, relance avec PORT=un_autre_port."

  node -e '
    const base = `http://127.0.0.1:${process.argv[1]}`;
    fetch(`${base}/api/settings/test`, { method: "POST", headers: { "content-type": "application/json", origin: base } })
      .then((r) => r.json()).then((r) => r.ok ? console.log(`→ ${r.message}`)
        : console.log(`⚠ GitHub refuse la connexion SSH : ${r.message ?? r.error}\n  Pour la configurer : bouton « Réglages » de Vigie.`))' "$port" || true

  echo "✔ Vigie tourne sur http://localhost:$port"
  echo "  Depuis ton ordinateur : ssh -L $port:localhost:$port $user@$(uname -n)"
}

main "$@"
