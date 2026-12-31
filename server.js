import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Deployer } from './deployer.js';
import { Settings } from './settings.js';
import { Updater } from './updater.js';
import { envMissing, readEnv, writeEnv } from './env.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DATA_DIR ?? path.join(root, 'data');
const settings = new Settings(dataDir);
const deployer = new Deployer(dataDir, settings);
const updater = new Updater(root, dataDir, deployer);

// Fichiers de l'interface, lus une fois : seuls ceux-ci peuvent être servis.
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
const publicDir = path.join(root, 'public');
const assets = new Map(fs.readdirSync(publicDir, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && TYPES[f.name.split('.').pop()])
  .map((f) => path.join(f.parentPath, f.name))
  .map((file) => [`/${path.relative(publicDir, file).split(path.sep).join('/')}`, { type: TYPES[file.split('.').pop()], body: fs.readFileSync(file) }]));
assets.set('/', assets.get('/index.html'));

// Cette interface exécute des commandes sur le serveur : elle n'écoute que sur
// 127.0.0.1, et refuse les requêtes qu'un autre site ferait envoyer au navigateur.
function trusted(req) {
  const host = req.headers.host ?? '';
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return false;
  if (req.method === 'GET') return true;
  return req.headers.origin === `http://${host}` && req.headers['content-type'] === 'application/json';
}

async function body(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw Object.assign(new Error('Requête trop longue.'), { status: 413 });
  }
  try { return JSON.parse(raw || '{}') ?? {}; }
  catch { throw Object.assign(new Error('JSON invalide.'), { status: 400 }); }
}

const view = (p) => ({ ...p, busy: deployer.pending.has(p.id), envMissing: envMissing(p.dir) });

async function api(req, parts) {
  const [, , id, action, deployId] = parts;
  const route = `${req.method} ${id ? ':id' : ''}${action ? `/${action}` : ''}`;
  switch (route) {
    case 'GET ': return { now: Date.now(), nextCheckIn: nextCheckAt && Math.max(0, nextCheckAt - Date.now()), paused: settings.values.paused, nightUntil: nightUntil(), updateAvailable: updater.available, projects: deployer.projects.map(view) };
    case 'POST ': {
      const p = deployer.add(await body(req));
      deployer.check(p.id);
      return view(p);
    }
    case 'PUT :id': {
      const p = deployer.update(id, await body(req));
      if (p.enabled) deployer.check(id);
      return view(p);
    }
    case 'DELETE :id': deployer.remove(id); return {};
    case 'POST :id/check': await deployer.check(id); return view(deployer.get(id));
    case 'POST :id/deploy': deployer.deploy(id, 'manual'); return view(deployer.get(id));
    case 'POST :id/mark': await deployer.markDeployed(id); return view(deployer.get(id));
    case 'GET :id/env': return readEnv(deployer.get(id).dir, deployId === 'values');
    case 'PUT :id/env': {
      const input = await body(req);
      deployer.assertIdle(id);
      const { dir } = deployer.get(id);
      writeEnv(dir, input, deployer.envBackup(id));
      return readEnv(dir, false);
    }
    case 'GET :id/logs': return { log: deployer.readLog(id, deployId) };
    default: throw Object.assign(new Error('Route inconnue.'), { status: 404 });
  }
}

async function settingsApi(req, action) {
  switch (`${req.method} ${action ?? ''}`) {
    case 'GET ': return settings.view();
    case 'PUT ': {
      const input = await body(req);
      const next = settings.check(input);
      const { port, interval, paused, nightFrom, nightTo } = settings.values;
      // Le nouveau port est ouvert avant de fermer l'ancien : s'il est pris, rien ne change.
      if (next.port !== port) {
        const old = server;
        server = await listen(next.port);
        setTimeout(() => { old.close(); old.closeAllConnections(); }, 500);
      }
      settings.save(next);
      const nightChanged = next.nightFrom !== nightFrom || next.nightTo !== nightTo;
      if (nightChanged) awakeUntil = 0;
      if (input.paused === false && (paused || nightUntil())) {
        // Reprise demandée : on rattrape tout de suite les commits manqués, même pendant la pause de nuit.
        awakeUntil = settings.nightEnd() ?? 0;
        loop();
      } else if (next.interval !== interval || next.paused !== paused || nightChanged) schedule();
      return settings.view();
    }
    case 'POST key': await settings.createKey(); return settings.view();
    case 'DELETE key': settings.removeKey(); return settings.view();
    case 'GET update': await updater.check(true); return updater.view();
    case 'POST update': {
      const done = await updater.update();
      // Sortie en erreur volontaire : le service a Restart=on-failure, systemd relance la nouvelle version.
      setTimeout(() => process.exit(75), 500);
      return done;
    }
    case 'POST test': return settings.testGithub();
    default: throw Object.assign(new Error('Route inconnue.'), { status: 404 });
  }
}

async function handle(req, res) {
  const json = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  try {
    if (!trusted(req)) return json(403, { error: 'Requête refusée.' });
    const { pathname } = new URL(req.url, 'http://localhost');
    const parts = pathname.split('/').filter(Boolean);
    if (parts[0] === 'api' && parts[1] === 'projects') return json(200, await api(req, parts));
    if (parts[0] === 'api' && parts[1] === 'settings') return json(200, await settingsApi(req, parts[2]));
    const asset = req.method === 'GET' && assets.get(pathname);
    if (!asset) return json(404, { error: 'Page introuvable.' });
    res.writeHead(200, {
      'content-type': asset.type,
      'cache-control': 'no-cache',
      // data: pour les icônes des alertes, dessinées dans la feuille de style du design system.
      'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    });
    res.end(asset.body);
  } catch (e) {
    if (!e.status) console.error(e);
    json(e.status ?? 500, { error: e.status ? e.message : 'Erreur interne, voir les journaux du service.' });
  }
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const s = http.createServer(handle);
    s.once('error', (e) => reject(e.code === 'EADDRINUSE'
      ? Object.assign(new Error(`Le port ${port} est déjà utilisé.`), { status: 409 }) : e));
    s.listen(port, '127.0.0.1', () => {
      console.log(`Vigie : http://localhost:${port}`);
      resolve(s);
    });
  });
}

let timer;
let nextCheckAt = null; // null pendant une vérification, ou si la surveillance est arrêtée
let awakeUntil = 0; // fin de la pause de nuit que l'utilisateur a interrompue
function nightUntil(t = Date.now()) {
  const end = settings.nightEnd(t);
  return end > awakeUntil ? end : null;
}
function schedule() {
  clearTimeout(timer);
  nextCheckAt = null;
  if (settings.values.paused) return;
  const next = Date.now() + settings.values.interval * 1000;
  nextCheckAt = nightUntil() ?? nightUntil(next) ?? next;
  timer = setTimeout(wake, nextCheckAt - Date.now());
}
const wake = () => settings.values.paused || nightUntil() ? schedule() : loop();
async function loop() {
  nextCheckAt = null;
  await Promise.all([deployer.checkAll(), updater.check()]).catch((e) => console.error(e));
  schedule();
}

let server = await listen(settings.values.port);
wake();
