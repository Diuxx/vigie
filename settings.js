// Réglages modifiables depuis l'interface, et clé SSH propre à Vigie.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const run = promisify(execFile);
const RULES = {
  port: ['Le port', 1024, 65535],
  interval: ["L'intervalle (secondes)", 10, 86400],
  timeoutMin: ['La durée maximale (minutes)', 1, 720],
  historySize: ["Le nombre de déploiements gardés", 1, 200],
};
const fail = (status, m) => { throw Object.assign(new Error(m), { status }); };

export class Settings {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'settings.json');
    this.key = path.resolve(dataDir, 'ssh', 'id_ed25519');
    fs.mkdirSync(path.dirname(this.key), { recursive: true, mode: 0o700 });
    // PORT et INTERVAL ne servent que tant que rien n'a été enregistré.
    this.values = {
      port: Number(process.env.PORT ?? 4400),
      interval: Number(process.env.INTERVAL ?? 60) || 60,
      branch: 'develop',
      timeoutMin: 30,
      historySize: 20,
      paused: false, // surveillance arrêtée : plus aucune vérification automatique
      ...(fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {}),
    };
    this.initialSsh = process.env.GIT_SSH_COMMAND;
    this.applySsh();
  }

  check(input) {
    const next = { ...this.values };
    for (const [k, [label, min, max]] of Object.entries(RULES)) {
      if (input[k] === undefined) continue;
      const n = Number(input[k]);
      if (!Number.isInteger(n) || n < min || n > max) fail(400, `${label} doit être un nombre entier entre ${min} et ${max}.`);
      next[k] = n;
    }
    if (input.branch !== undefined) {
      next.branch = String(input.branch).trim();
      if (!/^\w[\w./-]*$/.test(next.branch) || next.branch.includes('..')) fail(400, 'Nom de branche invalide.');
    }
    if (input.paused !== undefined) {
      if (typeof input.paused !== 'boolean') fail(400, 'La surveillance doit être arrêtée ou active.');
      next.paused = input.paused;
    }
    return next;
  }

  save(values) {
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(values, null, 2), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
    this.values = values;
  }

  // Jamais de question interactive : sans accès au dépôt, ssh doit échouer tout de suite.
  // Les commandes de déploiement héritent aussi de cette variable.
  applySsh() {
    const base = 'ssh -o BatchMode=yes -o ConnectTimeout=15 -o StrictHostKeyChecking=accept-new';
    process.env.GIT_SSH_COMMAND = fs.existsSync(this.key)
      ? `${base} -i '${this.key.replaceAll("'", "'\\''")}'`
      : this.initialSsh ?? base;
  }

  publicKey() {
    return fs.existsSync(this.key + '.pub') ? fs.readFileSync(this.key + '.pub', 'utf8').trim() : null;
  }

  async createKey() {
    if (fs.existsSync(this.key)) fail(409, 'Vigie a déjà une clé.');
    await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `vigie@${os.hostname()}`, '-f', this.key]);
    this.applySsh();
  }

  removeKey() {
    fs.rmSync(this.key, { force: true });
    fs.rmSync(this.key + '.pub', { force: true });
    this.applySsh();
  }

  // GitHub répond toujours par un code d'erreur : seul le texte dit si la clé est acceptée.
  async testGithub() {
    const out = await run('sh', ['-c', `${process.env.GIT_SSH_COMMAND} -T git@github.com`], { timeout: 30_000 })
      .then((r) => r.stdout + r.stderr, (e) => e.stderr || e.message);
    const ok = out.includes('successfully authenticated');
    return { ok, message: ok ? `Connecté à GitHub : ${out.match(/Hi ([^!]+)!/)?.[1] ?? 'accès accepté'}.` : out.trim().split('\n').pop() };
  }

  view() { return { ...this.values, publicKey: this.publicKey() }; }
}
