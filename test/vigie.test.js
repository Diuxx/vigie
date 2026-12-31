import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vigie-'));
const work = path.join(tmp, 'work'), bare = path.join(tmp, 'app.git'), repo = `file://${bare}`;
const PORT = 4499, base = `http://localhost:${PORT}`;
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
const push = (txt) => {
  fs.writeFileSync(path.join(work, 'v.txt'), txt);
  git(work, 'add', '.'); git(work, 'commit', '-m', txt); git(work, 'push', '-f', 'origin', 'develop');
  return git(work, 'rev-parse', 'HEAD');
};
let srv;
const start = () => new Promise((ok) => {
  srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, INTERVAL: '1', DATA_DIR: path.join(tmp, 'data') } });
  srv.stderr.pipe(process.stderr);
  srv.stdout.on('data', (d) => String(d).includes('http://') && ok());
});
const stop = () => new Promise((ok) => { srv.on('exit', ok); srv.kill(); });
const api = async (method, url = '', data) => {
  const r = await fetch(`${base}/api/projects${url}`, { method, headers: method === 'GET' ? {} : { 'content-type': 'application/json', origin: base }, body: method === 'GET' ? undefined : JSON.stringify(data ?? {}) });
  return { code: r.status, ...(await r.json()) };
};
const get = async (id) => (await api('GET')).projects.find((p) => p.id === id);
const until = async (id, fn) => {
  for (let i = 0; i < 100; i++) { const p = await get(id); if (!p.busy && fn(p)) return p; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail('délai dépassé : ' + JSON.stringify(await get(id)));
};
const add = (name, command = 'true', extra = {}) => api('POST', '', { name, repo, dir: path.join(tmp, name), command, ...extra });

before(async () => {
  git(tmp, 'init', '--bare', '-b', 'develop', bare);
  git(tmp, 'init', '-b', 'develop', work);
  git(work, 'remote', 'add', 'origin', repo);
  push('v1');
  await start();
});
after(async () => { await stop(); fs.rmSync(tmp, { recursive: true }); });

test('clone, déploie, puis redéploie à chaque nouveau commit en gardant .env', async () => {
  const { id } = await add('a', 'cat v.txt >> ../a.out; echo sha=$DEPLOY_SHA');
  await until(id, (p) => p.deployedSha);
  fs.writeFileSync(path.join(tmp, 'a/.env'), 'secret');
  const sha = push('v2');
  const p = await until(id, (x) => x.deployedSha === sha);
  assert.equal(fs.readFileSync(path.join(tmp, 'a.out'), 'utf8'), 'v1v2');
  assert.equal(fs.readFileSync(path.join(tmp, 'a/.env'), 'utf8'), 'secret');
  assert.match((await api('GET', `/${id}/logs/${p.history[0].id}`)).log, new RegExp(`sha=${sha}`));
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal((await get(id)).history.length, 2, 'pas de déploiement sans nouveau commit');
});

test("un échec n'est pas relancé en boucle, même après redémarrage", async () => {
  const { id } = await add('b', 'exit 3');
  await until(id, (p) => p.history[0]?.status === 'failed');
  await stop(); await start();
  await new Promise((r) => setTimeout(r, 2500));
  const p = await get(id);
  assert.equal(p.history.length, 1);
  assert.equal(p.deployedSha, null);
  push('v3');
  await until(id, (x) => x.history.length === 2);
});

test('un clone existant et à jour sert de version en place', async () => {
  git(tmp, 'clone', '-b', 'develop', repo, path.join(tmp, 'c'));
  const { id } = await add('c');
  const p = await until(id, (x) => x.deployedSha);
  assert.equal(p.history.length, 0);
});

test('refuse un dossier occupé, un fichier modifié et un push forcé, sans rien écraser', async () => {
  fs.mkdirSync(path.join(tmp, 'd')); fs.writeFileSync(path.join(tmp, 'd/x'), 'à moi');
  const d = await add('d');
  await until(d.id, (p) => p.history[0]?.status === 'failed');
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'd')), ['x']);

  const e = await add('e'), f = await add('f');
  await until(e.id, (p) => p.deployedSha); await until(f.id, (p) => p.deployedSha);
  fs.writeFileSync(path.join(tmp, 'e/v.txt'), 'local');
  git(work, 'reset', '--hard', 'HEAD~1'); push('réécrit');
  await until(e.id, (p) => p.history[0].status === 'failed');
  const pf = await until(f.id, (p) => p.history[0].status === 'failed');
  assert.equal(fs.readFileSync(path.join(tmp, 'e/v.txt'), 'utf8'), 'local');
  assert.match((await api('GET', `/${f.id}/logs/${pf.history[0].id}`)).log, /divergé/);
});

test('en pause : rien ne part ; reprise : ça déploie', async () => {
  const { id } = await add('g');
  await until(id, (p) => p.deployedSha);
  await api('PUT', `/${id}`, { enabled: false });
  const sha = push('v5');
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal((await get(id)).history.length, 1);
  await api('PUT', `/${id}`, { enabled: true });
  await until(id, (p) => p.deployedSha === sha);
});

test('surveillance arrêtée : aucune vérification, même après redémarrage ; reprise : ça rattrape', async () => {
  const setPaused = async (paused) => (await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ paused }) })).status;
  const { id } = await add('stop');
  await until(id, (p) => p.deployedSha);
  assert.equal(await setPaused('oui'), 400);
  assert.equal(await setPaused(true), 200);
  await new Promise((r) => setTimeout(r, 500)); // laisse finir une vérification déjà partie
  const { checkedAt } = await get(id);
  const sha = push('v6');
  await new Promise((r) => setTimeout(r, 2000));
  await stop(); await start();
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal((await get(id)).checkedAt, checkedAt);
  const { paused, nextCheckIn } = await api('GET');
  assert.deepEqual([paused, nextCheckIn], [true, null]);
  assert.equal(await setPaused(false), 200);
  await until(id, (p) => p.deployedSha === sha);
});

test('pause de nuit : calcul de la fin, passage de minuit compris', async () => {
  const { Settings } = await import('../settings.js');
  const s = new Settings(path.join(tmp, 'data-nuit'));
  const at = (d, h, m = 0) => new Date(2026, 5, d, h, m).getTime();
  assert.equal(s.nightEnd(at(10, 3)), null, 'désactivée par défaut');
  s.values = s.check({ nightFrom: '23:00', nightTo: '08:00' });
  assert.deepEqual([at(10, 22, 59), at(10, 23), at(11, 3), at(11, 8)].map((t) => s.nightEnd(t)), [null, at(11, 8), at(11, 8), null]);
  s.values = s.check({ nightFrom: '01:00', nightTo: '07:30' });
  assert.deepEqual([at(10, 0, 59), at(10, 1), at(10, 7, 30), at(10, 23)].map((t) => s.nightEnd(t)), [null, at(10, 7, 30), null, null]);
  for (const bad of [{ nightFrom: '24:00' }, { nightTo: '' }, { nightFrom: '07:30' }]) assert.throws(() => s.check(bad), { status: 400 });
});

test('pause de nuit : rien ne part, même après redémarrage ; « Reprendre » la lève', async () => {
  const put = async (data) => assert.equal((await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(data) })).status, 200);
  const hour = (shift) => new Date(Date.now() + shift * 3600_000).toTimeString().slice(0, 5);
  const { id } = await add('nuit');
  await until(id, (p) => p.deployedSha);
  await put({ nightFrom: hour(-1), nightTo: hour(1) });
  await new Promise((r) => setTimeout(r, 500)); // laisse finir une vérification déjà partie
  const { checkedAt } = await get(id);
  const sha = push('v7');
  await stop(); await start();
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal((await get(id)).checkedAt, checkedAt);
  const { nightUntil, nextCheckIn } = await api('GET');
  assert.ok(nightUntil > Date.now() && nextCheckIn > 3000_000, `reprise à la fin de la nuit : ${nextCheckIn}`);
  await put({ paused: false });
  await until(id, (p) => p.deployedSha === sha);
  const sha2 = push('v8');
  await until(id, (p) => p.deployedSha === sha2); // la surveillance continue, pas une seule vérification
  assert.equal((await api('GET')).nightUntil, null);
  await put({ nightFrom: '', nightTo: '' });
});

test('retirer un projet laisse le répertoire', async () => {
  const { id } = await add('h');
  await until(id, (p) => p.deployedSha);
  assert.equal((await api('DELETE', `/${id}`)).code, 200);
  assert.ok(fs.existsSync(path.join(tmp, 'h/v.txt')));
});

test('saisies invalides et requêtes étrangères refusées', async () => {
  for (const bad of [{ repo: '--upload-pack=x' }, { repo: 'https://tok@github.com/a/b' }, { dir: 'relatif' }, { dir: '/' }, { branch: '-x' }, { command: '' }])
    assert.equal((await add('z', 'true', bad)).code, 400, JSON.stringify(bad));
  const evil = await fetch(`${base}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.test' }, body: '{}' });
  assert.equal(evil.status, 403);
  const code = await new Promise((ok) => http.get({ port: PORT, host: '127.0.0.1', path: '/api/projects', headers: { host: 'evil.test' } }, (r) => { r.resume(); ok(r.statusCode); }));
  assert.equal(code, 403);
});

test('une commande qui ne se termine pas est arrêtée, enfants compris', async () => {
  const { Deployer } = await import('../deployer.js');
  const d = new Deployer(path.join(tmp, 'data2'), { values: { historySize: 20 } });
  const p = d.add({ name: 'i', repo, dir: path.join(tmp, 'i'), command: 'sleep 98765 & wait' });
  p.timeoutMin = 0.02;
  await d.deploy(p.id, 'manual');
  assert.equal(p.history[0].status, 'failed');
  assert.match(d.readLog(p.id, p.history[0].id), /arrêtée après/);
  assert.throws(() => execFileSync('pgrep', ['-fx', 'sleep 98765']));
});

test('réglages : port changé à chaud, valeurs refusées, conservation au redémarrage', async () => {
  const { Settings } = await import('../settings.js');
  const dir = path.join(tmp, 'data3');
  const run = (extra = {}) => new Promise((ok) => {
    const c = spawn('node', ['server.js'], { env: { ...process.env, PORT: '4497', DATA_DIR: dir, ...extra } });
    c.stderr.pipe(process.stderr);
    c.stdout.on('data', (d) => String(d).includes('http://') && ok(c));
  });
  const req = async (port, method, url, data) => {
    const b = `http://localhost:${port}`;
    const r = await fetch(`${b}/api/settings${url}`, { method, headers: method === 'GET' ? {} : { 'content-type': 'application/json', origin: b }, body: data && JSON.stringify(data) });
    return { code: r.status, ...(await r.json()) };
  };
  let c = await run();
  try {
    for (const bad of [{ interval: 5 }, { port: 80 }, { historySize: 1.5 }, { branch: '-x' }, { timeoutMin: 'x' }])
      assert.equal((await req(4497, 'PUT', '', bad)).code, 400, JSON.stringify(bad));
    assert.equal((await req(4497, 'PUT', '', { port: PORT, interval: 99 })).code, 409, 'port pris');
    assert.equal((await req(4497, 'GET', '')).interval, 60, 'rien enregistré si le port est pris');
    assert.equal((await req(4497, 'PUT', '', { port: 4498, interval: 120, branch: 'main' })).port, 4498);
    await new Promise((r) => setTimeout(r, 800));
    await assert.rejects(fetch('http://localhost:4497/'));
    const { nextCheckIn } = await (await fetch('http://localhost:4498/api/projects')).json();
    assert.ok(nextCheckIn > 110_000 && nextCheckIn <= 120_000, `compte à rebours recalé : ${nextCheckIn}`);

    const k = await req(4498, 'POST', '/key');
    assert.match(k.publicKey, /^ssh-ed25519 /);
    assert.ok(!JSON.stringify(k).includes('PRIVATE'));
    assert.equal(fs.statSync(path.join(dir, 'ssh/id_ed25519')).mode & 0o777, 0o600);
    assert.equal((await req(4498, 'POST', '/key')).code, 409);

    await new Promise((ok) => { c.on('exit', ok); c.kill(); });
    c = await run();
    const s = await req(4498, 'GET', '');
    assert.deepEqual([s.port, s.interval, s.branch, s.publicKey], [4498, 120, 'main', k.publicKey]);
    assert.equal((await req(4498, 'DELETE', '/key')).publicKey, null);
  } finally { c.kill(); }

  const before = process.env.GIT_SSH_COMMAND;
  const st = new Settings(path.join(tmp, "l'autre"));
  await st.createKey();
  assert.match(execFileSync('sh', ['-c', process.env.GIT_SSH_COMMAND.replace(/^ssh/, 'printf "%s\\n"')], { encoding: 'utf8' }), /l'autre\/ssh\/id_ed25519\n/);
  st.removeKey();
  if (before === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = before;
});

test('fichiers modifiés sur le serveur : signalés, bloquants seulement en cas de conflit', async () => {
  fs.writeFileSync(path.join(work, 'été.sh'), 'echo 1'); fs.writeFileSync(path.join(work, 'b.txt'), 'b');
  push('v6');
  const { id } = await add('j');
  await until(id, (p) => p.deployedSha);
  const at = (f) => path.join(tmp, 'j', f);
  fs.chmodSync(at('été.sh'), 0o755); fs.writeFileSync(at('b.txt'), 'local');
  const sha = push('v7');
  const p = await until(id, (x) => x.deployedSha === sha);
  assert.deepEqual(p.history[0].localChanges, ['b.txt', 'été.sh (droits seulement)']);
  assert.equal(fs.readFileSync(at('b.txt'), 'utf8'), 'local');
  assert.equal(fs.readFileSync(at('v.txt'), 'utf8'), 'v7');

  fs.writeFileSync(path.join(work, 'b.txt'), 'distant');
  push('v8');
  const q = await until(id, (x) => x.history[0].status === 'failed');
  assert.equal(q.deployedSha, sha);
  assert.equal(fs.readFileSync(at('b.txt'), 'utf8'), 'local');
  assert.equal(fs.readFileSync(at('v.txt'), 'utf8'), 'v7');
  assert.match((await api('GET', `/${id}/logs/${q.history[0].id}`)).log, /seraient écrasés[^]*b\.txt/);
});

test('déployé à la main : accepté si le code en place est celui de GitHub', async () => {
  const { id } = await add('k', 'exit 1');
  await until(id, (p) => p.history[0]?.status === 'failed');
  git(path.join(tmp, 'k'), 'reset', '--hard', 'HEAD~1');
  assert.equal((await api('POST', `/${id}/mark`)).code, 409);
  assert.equal((await get(id)).deployedSha, null);
  git(path.join(tmp, 'k'), 'pull', '--ff-only');
  assert.equal((await api('POST', `/${id}/mark`)).code, 200);
  await new Promise((r) => setTimeout(r, 2000));
  const p = await get(id);
  assert.equal(p.deployedSha, p.remoteSha);
  assert.deepEqual(p.history.map((h) => h.status), ['manual', 'failed']);
  const sha = push('v9');
  await until(id, (x) => x.history[0].sha === sha && x.history[0].status === 'failed');
});

test("une fusion GitHub porte le titre de sa PR", async () => {
  const { id } = await add('fusion');
  await until(id, (p) => p.deployedSha);
  git(work, 'commit', '--allow-empty', '-m', 'Merge pull request #12 from moi/branche', '-m', 'Ajoute la recherche');
  git(work, 'push', 'origin', 'develop');
  const sha = git(work, 'rev-parse', 'HEAD');
  assert.equal((await until(id, (p) => p.deployedSha === sha)).history[0].message, 'Ajoute la recherche (#12)');
});

test('variables : modèle, valeurs masquées, conflit et sauvegarde', async () => {
  fs.writeFileSync(path.join(work, '.env.example'), '# modèle\nPORT=3000\nSECRET=CHANGE_ME\n');
  fs.writeFileSync(path.join(work, '.gitignore'), '.env\n');
  push('v10');
  const { id } = await add('l');
  await until(id, (p) => p.deployedSha);
  const file = path.join(tmp, 'l/.env');
  assert.equal((await get(id)).envMissing, true);
  const first = await api('GET', `/${id}/env/values`);
  assert.deepEqual([first.exists, first.template, first.ignored, first.content], [false, '.env.example', true, '# modèle\nPORT=3000\nSECRET=CHANGE_ME\n']);
  assert.equal((await api('PUT', `/${id}/env`, { content: '# à moi\nSECRET="a b=c"', version: first.version })).code, 200);
  assert.equal(fs.readFileSync(file, 'utf8'), '# à moi\nSECRET="a b=c"\n');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  const masked = await api('GET', `/${id}/env`);
  assert.deepEqual([masked.names, masked.missing], [['SECRET'], ['PORT']]);
  assert.ok(!JSON.stringify([masked, await api('GET')]).includes('a b=c'), 'aucune valeur sans demande');

  fs.writeFileSync(file, 'SECRET=serveur\n'); fs.chmodSync(file, 0o640);
  assert.equal((await api('PUT', `/${id}/env`, { content: 'X=1', version: masked.version })).code, 409);
  assert.equal(fs.readFileSync(file, 'utf8'), 'SECRET=serveur\n');
  const { version } = await api('GET', `/${id}/env`);
  assert.equal((await api('PUT', `/${id}/env`, { content: 'X=1', version })).code, 200);
  assert.equal(fs.statSync(file).mode & 0o777, 0o640);
  const backup = path.join(tmp, 'data/env', `${id}.bak`);
  assert.equal(fs.readFileSync(backup, 'utf8'), 'SECRET=serveur\n');
  await api('DELETE', `/${id}`);
  assert.ok(!fs.existsSync(backup));
  assert.equal(fs.readFileSync(file, 'utf8'), 'X=1\n');
});

test('mise à jour de Vigie : essai, remplacement, version précédente gardée', async () => {
  const src = path.join(tmp, 'vsrc'), app = path.join(tmp, 'vapp'), data = path.join(app, 'data'), port = 4496, b = `http://localhost:${port}`;
  const files = fs.readdirSync('.').filter((f) => !['.git', 'data', 'node_modules', 'release.json', 'previous'].includes(f));
  for (const dir of [src, app]) for (const f of files) fs.cpSync(f, path.join(dir, f), { recursive: true });
  git(src, 'init', '-b', 'develop');
  const commit = () => { git(src, 'add', '.'); git(src, 'commit', '-m', 'x'); return git(src, 'rev-parse', 'HEAD'); };
  const v1 = commit();
  fs.writeFileSync(path.join(app, 'release.json'), JSON.stringify({ repo: `file://${src}`, branch: 'develop', sha: v1 }));
  const run = () => new Promise((ok) => {
    const c = spawn('node', ['server.js'], { cwd: app, env: { ...process.env, PORT: port, INTERVAL: '1', DATA_DIR: data, INVOCATION_ID: 'test' } });
    c.stdout.on('data', (d) => String(d).includes('http://') && ok(c));
  });
  const req = async (method, url, body) => {
    const r = await fetch(b + url, { method, headers: { 'content-type': 'application/json', origin: b }, body: body && JSON.stringify(body) });
    return { code: r.status, ...(await r.json()) };
  };
  const server1 = () => fs.readFileSync(path.join(app, 'server.js'), 'utf8');
  let c = await run();
  try {
    assert.equal((await req('GET', '/api/settings/update')).available, false);
    await req('POST', '/api/projects', { name: 'x', repo, dir: path.join(tmp, 'vx'), command: 'echo 1 >> ../vx.out; sleep 2' });
    await new Promise((r) => setTimeout(r, 1000));
    assert.equal((await req('POST', '/api/settings/update')).code, 409, 'refusée pendant un déploiement');
    await new Promise((r) => setTimeout(r, 3000));

    const good = server1();
    fs.writeFileSync(path.join(src, 'server.js'), 'import "./absent.js";\n');
    commit();
    assert.equal((await req('GET', '/api/settings/update')).available, true);
    const bad = await req('POST', '/api/settings/update');
    assert.equal(bad.code, 422);
    assert.match(bad.error, /absent\.js/);
    assert.equal(server1(), good, 'rien remplacé');
    assert.ok(!fs.existsSync(path.join(data, 'update')));

    fs.writeFileSync(path.join(src, 'server.js'), good + '// v3\n');
    fs.writeFileSync(path.join(src, 'nouveau.js'), '');
    const v3 = commit();
    const exit = new Promise((ok) => c.on('exit', ok));
    assert.equal((await req('POST', '/api/settings/update')).sha, v3);
    assert.equal(await exit, 75, 'sortie en erreur pour que systemd relance');
    c = await run();
    const v = await req('GET', '/api/settings/update');
    assert.deepEqual([v.sha, v.available], [v3, false]);
    assert.ok(server1().endsWith('// v3\n') && fs.existsSync(path.join(app, 'nouveau.js')));
    assert.equal(fs.readFileSync(path.join(app, 'previous/server.js'), 'utf8'), good);
    assert.equal(JSON.parse(fs.readFileSync(path.join(app, 'previous/release.json'))).sha, v1);
    const { projects } = await req('GET', '/api/projects');
    assert.deepEqual([projects.length, projects[0].enabled], [1, true]);
    assert.equal(fs.readFileSync(path.join(tmp, 'vx.out'), 'utf8'), '1\n', "l'essai n'a rien déployé");
  } finally { c.kill(); }
});

test('chaque fichier livré est connu des scripts', () => {
  const files = git('.', 'ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter((f) => !/^(test|public)\//.test(f) && f !== '.gitignore');
  const [inst, un] = ['install.sh', 'uninstall.sh'].map((f) => fs.readFileSync(f, 'utf8'));
  for (const f of files) {
    assert.ok(inst.includes(` ${f}`), `install.sh : ${f}`);
    assert.ok(un.includes(`/opt/vigie/${f}`), `uninstall.sh : ${f}`);
  }
});

test("l'interface sert ses fichiers, et rien d'autre", async () => {
  for (const [f, type] of [['/', 'text/html'], ['/app.js', 'text/javascript'], ['/office.js', 'text/javascript'], ['/style.css', 'text/css'], ['/nicolabz/components.css', 'text/css'], ['/nicolabz/icons.svg', 'image/svg'], ['/owl-fail.svg', 'image/svg'], ['/sw.js', 'text/javascript'], ['/offline.html', 'text/html'], ['/fonts/hanken-grotesk-latin-wght-normal.woff2', 'font/woff2']]) {
    const r = await fetch(base + f);
    assert.equal(r.status, 200, f);
    assert.ok(r.headers.get('content-type').startsWith(type), f);
  }
  for (const f of ['/server.js', '/..%2fserver.js', '/data/projects.json', '/fonts/'])
    assert.equal((await fetch(base + f)).status, 404, f);
});
