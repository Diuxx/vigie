// Surveillance des dépôts et déploiement. Un seul déploiement à la fois.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const run = promisify(execFile);

export async function git(args, cwd) {
  try {
    const { stdout } = await run('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024 });
    return stdout.trim();
  } catch (e) {
    throw new Error((e.stderr || e.message).trim());
  }
}

// Une fusion GitHub s'appelle « Merge pull request #12 from… » : le titre de la PR, plus parlant, est la première ligne du corps.
async function commitTitle(dir) {
  const [subject, ...body] = (await git(['log', '-1', '--format=%s%n%b'], dir)).split('\n');
  const pr = subject.match(/^Merge pull request (#\d+) from /)?.[1];
  const title = body.find((l) => l.trim())?.trim();
  return pr && title ? `${title} (${pr})` : subject;
}

// git@github.com:moi/app.git et https://github.com/moi/app désignent le même dépôt.
const sameRepo = (a, b) => {
  const norm = (u) => u.replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '').replace(':', '/')
    .replace(/\/+$/, '').replace(/\.git$/, '').toLowerCase();
  return norm(a) === norm(b);
};

export function validate(input, others) {
  const p = {
    name: String(input.name ?? '').trim(),
    repo: String(input.repo ?? '').trim(),
    branch: String(input.branch ?? '').trim() || 'develop',
    dir: String(input.dir ?? '').trim(),
    command: String(input.command ?? '').trim(),
    timeoutMin: Number(input.timeoutMin ?? 30),
    enabled: input.enabled !== false,
  };
  const fail = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
  if (!p.name) fail('Donne un nom au projet.');
  if (!/^(https:\/\/|ssh:\/\/|file:\/\/|[\w.-]+@[\w.-]+:)\S+$/.test(p.repo))
    fail('Adresse du dépôt invalide (attendu : git@github.com:moi/projet.git ou https://…).');
  if (/^https:\/\/[^/]*@/.test(p.repo))
    fail("Ne mets pas de jeton dans l'adresse : utilise une clé SSH.");
  if (!/^[\w][\w./-]*$/.test(p.branch) || p.branch.includes('..')) fail('Nom de branche invalide.');
  if (!path.isAbsolute(p.dir)) fail('Le répertoire doit être un chemin absolu, par exemple /srv/budget.');
  p.dir = path.resolve(p.dir);
  if (p.dir === '/') fail('Ce répertoire ne peut pas être utilisé.');
  if (others.some((o) => o.dir === p.dir)) fail('Un autre projet utilise déjà ce répertoire.');
  if (!p.command) fail('Indique la commande à exécuter.');
  if (!(p.timeoutMin >= 1 && p.timeoutMin <= 720)) fail('La durée maximale doit être entre 1 et 720 minutes.');
  return p;
}

export class Deployer {
  constructor(dataDir, settings) {
    this.settings = settings;
    this.file = path.join(dataDir, 'projects.json');
    this.logDir = path.join(dataDir, 'logs');
    fs.mkdirSync(this.logDir, { recursive: true, mode: 0o700 });
    this.projects = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [];
    this.queue = Promise.resolve();
    this.pending = new Set();
    this.hold = false; // vrai pendant la mise à jour de Vigie : aucun déploiement ne démarre
    for (const p of this.projects) {
      const last = p.history[0];
      if (last?.status === 'running') Object.assign(last, { status: 'interrupted', endedAt: Date.now() });
    }
    this.save();
  }

  save() {
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.projects, null, 2), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
  }

  get(id) {
    const p = this.projects.find((x) => x.id === id);
    if (!p) throw Object.assign(new Error('Projet introuvable.'), { status: 404 });
    return p;
  }

  assertIdle(id) {
    if (this.pending.has(id)) throw Object.assign(new Error('Un déploiement est en cours ou en attente.'), { status: 409 });
  }

  add(input) {
    const p = { id: randomUUID(), ...validate(input, this.projects), deployedSha: null, remoteSha: null, attemptedSha: null, checkedAt: null, checkError: null, history: [] };
    this.projects.push(p);
    this.save();
    return p;
  }

  update(id, input) {
    this.assertIdle(id);
    const p = this.get(id);
    const next = validate({ ...p, ...input }, this.projects.filter((x) => x !== p));
    // Autre source ou autre dossier : la version connue ne veut plus rien dire.
    if (next.repo !== p.repo || next.branch !== p.branch || next.dir !== p.dir)
      Object.assign(p, { deployedSha: null, remoteSha: null, attemptedSha: null });
    Object.assign(p, next);
    this.save();
    return p;
  }

  // Retire le projet de la surveillance. Le répertoire déployé n'est pas touché.
  remove(id) {
    this.assertIdle(id);
    const p = this.get(id);
    fs.rmSync(this.envBackup(id), { force: true });
    for (const h of p.history) fs.rmSync(this.logPath(h.id), { force: true });
    this.projects = this.projects.filter((x) => x !== p);
    this.save();
  }

  // Dernière version remplacée du .env, hors du dépôt pour ne jamais être commitée.
  envBackup(id) { return path.join(path.dirname(this.file), 'env', `${id}.bak`); }

  logPath(deployId) { return path.join(this.logDir, `${deployId}.log`); }

  readLog(id, deployId) {
    if (!this.get(id).history.some((h) => h.id === deployId))
      throw Object.assign(new Error('Journal introuvable.'), { status: 404 });
    const file = this.logPath(deployId);
    if (!fs.existsSync(file)) return '';
    const size = fs.statSync(file).size;
    const len = Math.min(size, 200_000);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, size - len); } finally { fs.closeSync(fd); }
    return (size > len ? '[… début du journal tronqué]\n' : '') + buf.toString('utf8');
  }

  // Compare la branche distante à la version en place, et déploie si elles diffèrent.
  async check(id) {
    const p = this.get(id);
    if (this.pending.has(id)) return;
    const { repo, branch, dir } = p;
    let remote = null, local = null, error = null;
    try {
      const out = await git(['ls-remote', '--', repo, `refs/heads/${branch}`]);
      remote = out.split(/\s/)[0] || null;
      if (!remote) error = `La branche « ${branch} » n'existe pas sur le dépôt.`;
      // Dossier déjà cloné à la main : sa version actuelle sert de point de départ.
      if (!p.deployedSha && fs.existsSync(path.join(dir, '.git')))
        local = await git(['rev-parse', 'HEAD'], dir).catch(() => null);
    } catch (e) { error = e.message; }

    // Le projet a pu être modifié ou retiré pendant l'appel réseau.
    if (!this.projects.includes(p) || p.repo !== repo || p.branch !== branch || p.dir !== dir) return;
    p.checkedAt = Date.now();
    p.checkError = error;
    if (remote) p.remoteSha = remote;
    if (!p.deployedSha && !p.attemptedSha && local) p.deployedSha = local;
    this.save();
    // attemptedSha évite de relancer en boucle un commit dont le déploiement a échoué.
    if (!error && !this.hold && p.enabled && remote !== p.deployedSha && remote !== p.attemptedSha) this.deploy(id, 'auto');
  }

  async checkAll() {
    await Promise.all(this.projects.filter((p) => p.enabled).map((p) => this.check(p.id)));
  }

  deploy(id, trigger) {
    if (this.hold) throw Object.assign(new Error('Vigie se met à jour. Réessaie dans un instant.'), { status: 409 });
    this.assertIdle(id);
    const p = this.get(id);
    this.pending.add(id);
    const job = this.queue.then(() => this.#deploy(p, trigger))
      .catch((e) => console.error(`[${p.name}]`, e))
      .finally(() => this.pending.delete(id));
    this.queue = job;
    return job;
  }

  // Déploiement fait à la main : Vigie ne peut pas le deviner, elle vérifie seulement le code en place.
  async markDeployed(id) {
    this.assertIdle(id);
    const p = this.get(id);
    this.pending.add(id);
    try {
      const head = await git(['rev-parse', 'HEAD'], p.dir).catch(() => null);
      if (!head || head !== p.remoteSha)
        throw Object.assign(new Error(`Le répertoire ${p.dir} n'est pas à la version de GitHub (${p.remoteSha?.slice(0, 7) ?? 'inconnue'}). Fais d'abord un git pull, ou clique sur « Déployer ».`), { status: 409 });
      const now = Date.now();
      const d = { id: randomUUID(), trigger: 'mark', status: 'manual', sha: head, message: await commitTitle(p.dir), startedAt: now, endedAt: now };
      fs.writeFileSync(this.logPath(d.id), 'Déploiement fait à la main : aucune commande lancée par Vigie.\n', { mode: 0o600 });
      this.#record(p, d);
      p.deployedSha = p.attemptedSha = head;
      this.save();
    } finally { this.pending.delete(id); }
  }

  #record(p, d) {
    p.history.unshift(d);
    for (const old of p.history.splice(this.settings.values.historySize)) fs.rmSync(this.logPath(old.id), { force: true });
  }

  async #deploy(p, trigger) {
    const d = { id: randomUUID(), trigger, status: 'running', sha: p.remoteSha, message: '', startedAt: Date.now(), endedAt: null };
    this.#record(p, d);
    p.attemptedSha = p.remoteSha;
    this.save();
    const fd = fs.openSync(this.logPath(d.id), 'a', 0o600);
    const log = (s) => fs.writeSync(fd, s + '\n');
    try {
      d.sha = await this.#sync(p, d, log);
      p.attemptedSha = p.remoteSha = d.sha;
      d.message = await commitTitle(p.dir);
      this.save();
      log(`→ Version ${d.sha.slice(0, 7)} : ${d.message}\n\n$ ${p.command}`);
      await this.#command(p, d, fd);
      p.deployedSha = d.sha;
      d.status = 'success';
      log('\n✔ Déploiement réussi');
    } catch (e) {
      d.status = 'failed';
      d.error = e.message.split('\n')[0];
      log(`\n✖ ${e.message}`);
    } finally {
      d.endedAt = Date.now();
      fs.closeSync(fd);
      this.save();
      console.log(`[${p.name}] ${d.status} ${d.sha?.slice(0, 7) ?? ''}`);
    }
  }

  async #sync(p, d, log) {
    const { dir, repo, branch } = p;
    const exists = fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
    if (!exists) {
      log(`→ Clonage de ${repo} (${branch}) dans ${dir}`);
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      await git(['clone', '--branch', branch, '--', repo, dir]);
      return git(['rev-parse', 'HEAD'], dir);
    }
    if (!fs.existsSync(path.join(dir, '.git')))
      throw new Error(`${dir} contient déjà des fichiers et n'est pas un dépôt Git. Rien n'a été modifié.`);
    const origin = await git(['remote', 'get-url', 'origin'], dir);
    if (!sameRepo(origin, repo))
      throw new Error(`${dir} est un clone d'un autre dépôt (${origin}). Rien n'a été modifié.`);
    // Comme git pull : signalé, mais bloquant seulement si GitHub change les mêmes fichiers.
    const diff = async (...opts) => (await git([...opts, '-c', 'core.quotePath=false', 'diff', '--name-only', 'HEAD'], dir)).split('\n').filter(Boolean);
    const content = await diff('-c', 'core.fileMode=false');
    d.localChanges = (await diff()).map((f) => content.includes(f) ? f : `${f} (droits seulement)`);
    if (d.localChanges.length) log(`⚠ Fichiers modifiés sur le serveur, conservés :\n  ${d.localChanges.join('\n  ')}`);

    log(`→ Mise à jour de ${dir} (${branch})`);
    await git(['fetch', '--', repo, `refs/heads/${branch}`], dir);
    const sha = await git(['rev-parse', 'FETCH_HEAD'], dir);
    const known = await git(['show-ref', '--verify', `refs/heads/${branch}`], dir).then(() => true, () => false);
    if (!known) await git(['checkout', '-b', branch, sha], dir);
    else {
      await git(['checkout', branch, '--'], dir);
      await git(['merge', '--ff-only', sha], dir).catch(async (e) => {
        const ancestor = await git(['merge-base', '--is-ancestor', 'HEAD', sha], dir).then(() => true, () => false);
        if (ancestor) throw new Error(`Des fichiers du serveur seraient écrasés par la nouvelle version. Rien n'a été modifié.\n${e.message}`);
        throw new Error(`Avance rapide impossible : l'historique de « ${branch} » a divergé (push forcé ou commit fait sur le serveur ?).\n${e.message}`);
      });
    }
    // Un commit local en avance passerait le merge sans être la version distante.
    const head = await git(['rev-parse', 'HEAD'], dir);
    if (head !== sha) throw new Error(`Le dépôt du serveur contient des commits absents de GitHub (${head.slice(0, 7)}).`);
    return sha;
  }

  #command(p, d, fd) {
    return new Promise((resolve, reject) => {
      const child = spawn('bash', ['-c', p.command], {
        cwd: p.dir,
        detached: true, // groupe de processus à part, pour tout arrêter au timeout
        stdio: ['ignore', fd, fd],
        env: { ...process.env, DEPLOY_SHA: d.sha, DEPLOY_BRANCH: p.branch },
      });
      let timedOut = false;
      const signal = (s) => { try { process.kill(-child.pid, s); } catch { /* déjà terminé */ } };
      let hard;
      const timer = setTimeout(() => {
        timedOut = true;
        signal('SIGTERM');
        hard = setTimeout(() => signal('SIGKILL'), 10_000);
      }, p.timeoutMin * 60_000);
      const done = (fn) => { clearTimeout(timer); clearTimeout(hard); fn(); };
      child.on('error', (e) => done(() => reject(e)));
      child.on('exit', (code, sig) => done(() => {
        if (timedOut) reject(new Error(`Commande arrêtée après ${p.timeoutMin} min. Elle doit se terminer d'elle-même (ex. docker compose up -d).`));
        else if (code === 0) resolve();
        else reject(new Error(`La commande a échoué (${sig ? `signal ${sig}` : `code ${code}`}).`));
      }));
    });
  }
}
