// Mise à jour de Vigie par elle-même : essai de la nouvelle version, remplacement, redémarrage par systemd.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { git } from './deployer.js';

const CHECK_EVERY = 10 * 60_000;
const START_TIMEOUT = 20_000;
const NOT_CODE = new Set(['.git', '.gitignore', 'test', 'data', 'previous', 'release.json']);
const fail = (status, m) => { throw Object.assign(new Error(m), { status }); };

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

export class Updater {
  constructor(root, dataDir, deployer) {
    this.root = root;
    this.dataDir = path.resolve(dataDir);
    this.deployer = deployer;
    // Écrit par install.sh. Absent si Vigie est lancée à la main depuis un clone.
    const file = path.join(root, 'release.json');
    this.release = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    this.supported = !!this.release && !!process.env.INVOCATION_ID; // variable posée par systemd
    this.latest = null;
    this.error = null;
    this.checkedAt = 0;
  }

  get available() { return !!this.latest && this.latest !== this.release?.sha; }

  async check(force) {
    if (!this.supported || (!force && Date.now() - this.checkedAt < CHECK_EVERY)) return;
    this.checkedAt = Date.now();
    try {
      const out = await git(['ls-remote', '--', this.release.repo, `refs/heads/${this.release.branch}`]);
      this.latest = out.split(/\s/)[0] || null;
      this.error = this.latest ? null : `La branche « ${this.release.branch} » n'existe pas.`;
    } catch (e) { this.error = e.message; }
  }

  view() {
    if (!this.supported) return { supported: false };
    const { sha, repo, branch } = this.release;
    const name = repo.match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1];
    return {
      supported: true, sha, branch, latest: this.latest, available: this.available, error: this.error,
      changes: name && this.available ? `https://github.com/${name}/compare/${sha}...${this.latest}` : null,
    };
  }

  async update() {
    if (!this.supported) fail(409, "Cette copie de Vigie n'a pas été installée avec install.sh.");
    if (this.deployer.hold) fail(409, 'Une mise à jour est déjà en cours.');
    if (this.deployer.pending.size) fail(409, 'Un déploiement est en cours. Réessaie quand il sera terminé.');
    this.deployer.hold = true;
    const work = path.join(this.dataDir, 'update');
    const next = path.join(work, 'code');
    try {
      fs.rmSync(work, { recursive: true, force: true });
      fs.mkdirSync(work, { recursive: true, mode: 0o700 });
      const { repo, branch } = this.release;
      await git(['clone', '--quiet', '--depth', '1', '--branch', branch, '--', repo, next])
        .catch((e) => fail(502, `Téléchargement impossible.\n${e.message}`));
      const sha = await git(['rev-parse', 'HEAD'], next);
      await this.#tryOut(next, path.join(work, 'data'));
      this.#replace(next, { repo, branch, sha });
      console.log(`Vigie passe à la version ${sha.slice(0, 7)}`);
      return { sha };
    } catch (e) {
      this.deployer.hold = false;
      throw e;
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  // Démarre la nouvelle version à côté, sur une copie des données où tout est en pause.
  async #tryOut(code, data) {
    const port = await freePort();
    const copy = (name, change) => {
      const from = path.join(this.dataDir, name);
      const value = fs.existsSync(from) ? JSON.parse(fs.readFileSync(from, 'utf8')) : null;
      if (value) fs.writeFileSync(path.join(data, name), JSON.stringify(change(value)), { mode: 0o600 });
    };
    fs.mkdirSync(data, { mode: 0o700 });
    copy('projects.json', (list) => list.map((p) => ({ ...p, enabled: false })));
    copy('settings.json', (s) => ({ ...s, port }));

    const env = { ...process.env, PORT: port, DATA_DIR: data };
    delete env.INVOCATION_ID;
    const child = spawn(process.execPath, ['server.js'], { cwd: code, env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '', ended = false;
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    const exit = new Promise((r) => { child.on('exit', r); child.on('error', r); }).then(() => { ended = true; });
    const base = `http://127.0.0.1:${port}`;
    const answers = async () => {
      const page = await fetch(base, { signal: AbortSignal.timeout(2000) });
      const list = await (await fetch(`${base}/api/projects`, { signal: AbortSignal.timeout(2000) })).json();
      return page.ok && list.projects.length === this.deployer.projects.length;
    };
    try {
      for (const end = Date.now() + START_TIMEOUT; Date.now() < end && !ended;) {
        if (await answers().catch(() => false)) return;
        await new Promise((r) => setTimeout(r, 300));
      }
      fail(422, `La nouvelle version ne démarre pas. Rien n'a été remplacé.\n${stderr.trim()}`);
    } finally {
      if (!ended) child.kill('SIGKILL');
      await exit;
    }
  }

  #replace(next, release) {
    const previous = path.join(this.root, 'previous');
    const copyCode = (from, to) => {
      for (const name of fs.readdirSync(from))
        if (!NOT_CODE.has(name)) fs.cpSync(path.join(from, name), path.join(to, name), { recursive: true });
    };
    const releaseFile = path.join(this.root, 'release.json');
    fs.rmSync(previous, { recursive: true, force: true });
    fs.mkdirSync(previous);
    copyCode(this.root, previous);
    fs.copyFileSync(releaseFile, path.join(previous, 'release.json'));
    try {
      copyCode(next, this.root);
      fs.writeFileSync(releaseFile, JSON.stringify(release, null, 2));
    } catch (e) {
      copyCode(previous, this.root);
      fs.copyFileSync(path.join(previous, 'release.json'), releaseFile);
      fail(500, `Remplacement impossible (${e.code}). L'ancienne version a été remise.`);
    }
  }
}
