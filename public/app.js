// Interface de Vigie. Les vues sont choisies par l'adresse (#/projet/<id>/journal…).
const $ = (s, root = document) => root.querySelector(s);
const page = $('#page');

function el(tag, props = {}, ...children) {
  const { data, ...rest } = props;
  const n = Object.assign(document.createElement(tag), rest);
  Object.assign(n.dataset, data);
  n.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return n;
}
// Dessins Lucide, constants : aucune donnée n'y est insérée.
const ICONS = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  settings: '<path d="M10 5H3M12 19H3M14 3v4M16 17v4M21 12h-9M21 19h-5M21 5h-7M8 10v4M8 12H3"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  back: '<path d="m12 19-7-7 7-7M19 12H5"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  play: '<path d="M7 4v16l13-8Z"/>',
};
function icon(name) {
  const t = document.createElement('template');
  t.innerHTML = `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return t.content.firstChild;
}
function circle(label, name, onclick, extra = '') {
  const b = el('button', { type: 'button', className: `circle ${extra}`, title: label, onclick }, icon(name));
  b.setAttribute('aria-label', label);
  return b;
}

/* --- Serveur --- */
async function call(method, url, data, signal) {
  const res = await fetch(url, {
    method,
    signal,
    headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(data ?? {}),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}
const api = (method, url = '', data) => call(method, '/api/projects' + url, data);

const toast = (text) => { $('#toast').textContent = text; };
async function attempt(fn) {
  toast('');
  try { await fn(); await refresh(); } catch (e) { toast(e.message); }
}

/* --- Dates et durées --- */
let skew = 0; // écart entre l'horloge du serveur et celle du navigateur
const now = () => Date.now() + skew;
const seconds = (s) => s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${Math.floor(s / 3600)} h ${String(Math.floor(s / 60) % 60).padStart(2, '0')} min`;
const elapsed = (from, to = now()) => seconds(Math.max(0, Math.round((to - from) / 1000)));
function when(t) {
  const d = new Date(t), today = new Date(now()), yesterday = new Date(now());
  yesterday.setDate(today.getDate() - 1);
  const hour = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `aujourd'hui, ${hour}`;
  if (d.toDateString() === yesterday.toDateString()) return `hier, ${hour}`;
  const year = d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' };
  return `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...year })}, ${hour}`;
}
function ago(t) {
  const min = Math.floor((now() - t) / 60_000);
  return min < 1 ? "à l'instant" : min < 60 ? `il y a ${min} min` : when(t);
}
const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const short = (sha) => sha ? sha.slice(0, 7) : 'inconnue';

// Textes qui avancent seuls, sans redessiner la page.
const live = (kind, value) => el('span', { className: 'time', data: { live: kind, value }, textContent: liveText(kind, value) });
function liveText(kind, value) {
  if (kind === 'since') return `depuis ${elapsed(Number(value))}`;
  if (kind === 'ago') return ago(Number(value));
  const left = nextCheckAt === null ? 0 : Math.ceil((nextCheckAt - Date.now()) / 1000);
  return left > 0 ? seconds(left) : 'un instant';
}
setInterval(() => {
  for (const n of document.querySelectorAll('[data-live]')) {
    const text = liveText(n.dataset.live, n.dataset.value);
    if (n.textContent !== text) n.textContent = text;
  }
}, 1000);

/* --- État d'un projet --- */
let projects = [], nextCheckAt = null, updateAvailable = false, paused = false, nightUntil = null, loaded = false, failures = 0, moved = false;

function state(p) {
  const last = p.history[0];
  if (last?.status === 'running') return { key: 'running', label: 'Déploiement en cours', short: 'En cours', cls: 'warning' };
  if (p.busy) return { key: 'running', label: 'En attente', short: 'En attente', cls: 'warning' };
  if (p.checkError) return { key: 'unreachable', label: 'Inaccessible', short: 'Inaccessible', cls: 'error' };
  if (p.remoteSha && p.remoteSha !== p.deployedSha && p.remoteSha === p.attemptedSha) {
    const label = last?.status === 'interrupted' ? 'Interrompu' : 'Échec';
    return { key: 'failed', label, short: label, cls: 'error' };
  }
  if (!p.enabled) return { key: 'paused', label: 'En pause', short: 'En pause', cls: 'secondary' };
  if (p.deployedSha && p.deployedSha === p.remoteSha) return { key: 'ok', label: 'À jour', short: 'À jour', cls: 'success' };
  return { key: 'running', label: 'Vérification', short: 'Vérification', cls: 'warning' };
}
const RANK = { failed: 0, unreachable: 0, running: 1, ok: 2, paused: 3 };
const sorted = () => [...projects].sort((a, b) =>
  RANK[state(a).key] - RANK[state(b).key] || (b.history[0]?.startedAt ?? 0) - (a.history[0]?.startedAt ?? 0));

function notes(p) {
  const out = [];
  const changes = p.history[0]?.localChanges ?? [];
  const rights = changes.filter((f) => f.endsWith(' (droits seulement)')).map((f) => f.replace(' (droits seulement)', ''));
  const content = changes.filter((f) => !f.endsWith(' (droits seulement)'));
  if (content.length) out.push(content.length > 1 ? `${content.join(', ')} sont modifiés sur le serveur` : `${content[0]} est modifié sur le serveur`);
  if (rights.length) out.push(`Les droits de ${rights.join(', ')} ont changé sur le serveur`);
  if (p.envMissing) out.push('Pas encore de fichier .env');
  return out;
}

/* --- Journaux --- */
const logs = new Map(); // journaux terminés, qui ne changeront plus
async function getLog(p, d) {
  if (logs.has(d.id)) return logs.get(d.id);
  const { log } = await api('GET', `/${p.id}/logs/${d.id}`);
  if (d.status !== 'running') logs.set(d.id, log);
  return log;
}
// La dernière ligne de la commande, puis la raison de l'échec.
function excerpt(log) {
  const lines = log.split('\n').filter((l) => l.trim());
  const at = lines.findLastIndex((l) => l.startsWith('✖ '));
  if (at < 0) return lines.slice(-2).join('\n');
  return lines.slice(Math.max(0, at - 1), at + 5).filter((l, i) => i > 0 || !/^[→$⚠]/.test(l)).join('\n').replace(/^✖ /m, '');
}
function parseLog(log) {
  const end = log.match(/\n?([✔✖]) ([^✔✖]*)$/);
  const body = end ? log.slice(0, end.index) : log;
  const version = body.match(/^→ Version \w+ : .*\n\n/m);
  return {
    before: version ? body.slice(0, version.index).trim() : '',
    command: version ? body.slice(version.index + version[0].length).trimEnd() : null,
    raw: body.trim(),
    result: end ? { ok: end[1] === '✔', text: end[2].trim() } : null,
  };
}

/* --- Vues --- */
let route = {}, drawn = {};
const mount = (...nodes) => page.replaceChildren(...nodes);
// Redessine un morceau seulement si ses données ont changé, pour garder focus et défilement.
function once(name, key, draw) {
  const k = JSON.stringify(key);
  if (drawn[name] === k) return;
  drawn[name] = k;
  draw();
}

const themeButton = (extra) => {
  const dark = document.documentElement.dataset.theme === 'dark';
  return circle(dark ? 'Passer en mode clair' : 'Passer en mode sombre', dark ? 'sun' : 'moon', (e) => {
    window.toggleTheme();
    const next = themeButton(extra);
    e.currentTarget.replaceWith(next);
    next.focus();
  }, extra);
};
const go = (hash) => { location.hash = hash; };

const stopped = () => paused || !!nightUntil;
function heroText(list) {
  const by = (key) => list.filter((p) => state(p).key === key);
  const failed = by('failed'), unreachable = by('unreachable'), running = by('running');
  if (!list.length) return { owl: 'veille', title: 'Rien à surveiller', text: ['Ajoute ton premier projet : il sera cloné et déployé tout de suite.'] };
  if (failed.length) return {
    owl: 'fail',
    title: failed.length > 1 ? `${failed.length} projets ont échoué` : `${failed[0].name} a échoué`,
    text: [stopped() ? 'La surveillance est arrêtée.' : 'Vigie réessaiera au prochain commit.'],
  };
  if (unreachable.length) return {
    owl: 'fail',
    title: unreachable.length > 1 ? `${unreachable.length} projets sont inaccessibles` : `${unreachable[0].name} est inaccessible`,
    text: [stopped() ? 'La surveillance est arrêtée.' : 'Vigie réessaie à chaque vérification.'],
  };
  const deploying = running.filter((p) => p.history[0]?.status === 'running');
  if (deploying.length) return { owl: 'run', title: `${deploying[0].name} se déploie`, text: [live('since', deploying[0].history[0].startedAt)] };
  if (paused) return { owl: 'pause', title: 'Surveillance arrêtée', text: ['Aucune requête automatique vers GitHub.'], resume: true };
  if (nightUntil) return { owl: 'pause', title: 'Pause de nuit', text: [`Reprise à ${new Date(nightUntil).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.`], resume: true };
  if (running.length) return { owl: 'run', title: 'Vérification en cours', text: ['Vigie interroge GitHub.'] };
  if (list.every((p) => !p.enabled)) return { owl: 'pause', title: 'Tout est en pause', text: ['Aucune vérification automatique.'] };
  const count = live('next', '');
  count.classList.add('strong');
  return { owl: 'veille', title: 'Tout est à jour', text: ['Prochaine vérification dans ', count], check: true };
}
const checkAll = () => attempt(() => Promise.all(projects.filter((p) => p.enabled).map((p) => api('POST', `/${p.id}/check`))));
const setPaused = (value) => attempt(() => call('PUT', '/api/settings', { paused: value }));

function projectState(p, s) {
  const last = p.history[0];
  const time = !last ? null : last.status === 'running' ? live('since', last.startedAt)
    : s.key === 'failed' ? live('ago', last.endedAt ?? last.startedAt) : when(last.startedAt);
  return el('div', { className: `state ${s.cls}` },
    el('span', { className: 'long', textContent: s.label }), el('span', { className: 'short', textContent: s.short }),
    time && el('small', {}, time));
}

function projectRow(p) {
  const s = state(p), last = p.history[0], href = `#/projet/${p.id}/journal`;
  const text = el('div', { className: 'grow' },
    el(s.cls === 'error' ? 'h2' : 'div', { className: 'name' }, s.cls === 'error' ? el('a', { href, textContent: p.name }) : p.name),
    el('div', { className: 'message', textContent: last?.message || `Branche ${p.branch}` }),
    notes(p).map((n) => el('div', { className: 'note', textContent: n })));
  if (s.cls !== 'error') return el('a', { className: 'row', href }, text, projectState(p, s), icon('chevron'));

  const log = el('pre', { className: 'log', textContent: p.checkError ?? '' });
  if (s.key === 'failed') {
    log.hidden = true;
    getLog(p, last).then((t) => { log.textContent = excerpt(t); log.hidden = !log.textContent; }, () => {});
  }
  return el('article', { className: 'trouble' },
    el('div', { className: 'top' }, text, projectState(p, s)),
    log,
    el('div', { className: 'actions' }, s.key === 'failed' ? [
      el('button', { className: 'pill primary', textContent: 'Relancer', onclick: () => attempt(() => api('POST', `/${p.id}/deploy`)) }),
      el('a', { className: 'pill', href, textContent: 'Voir le journal' }),
      el('button', { className: 'pill quiet', textContent: 'Déployé à la main', onclick: () => attempt(() => api('POST', `/${p.id}/mark`)) }),
    ] : [
      el('button', { className: 'pill primary', textContent: 'Vérifier', onclick: () => attempt(() => api('POST', `/${p.id}/check`)) }),
      el('a', { className: 'pill', href: `#/projet/${p.id}/reglages`, textContent: 'Voir les réglages' }),
    ]));
}

function drawHome() {
  const key = projects.map(({ checkedAt, ...p }) => p);
  once('home', [key, updateAvailable, paused, nightUntil, new Date(now()).toDateString()], () => {
    const list = sorted(), hero = heroText(list);
    const settings = updateAvailable
      ? el('a', { className: 'pill with-icon news', href: '#/reglages' }, icon('settings'), 'Nouvelle version')
      : circle('Réglages', 'settings', () => go('#/reglages'));
    mount(
      el('header', { className: 'header' }, el('div', { className: 'brand', textContent: 'Vigie' }),
        el('div', { className: 'header-actions' }, themeButton('wide-only'), circle('Ajouter un projet', 'plus', () => go('#/ajouter'), 'phone-only'),
          list.length > 0 && circle(stopped() ? 'Reprendre la surveillance' : 'Arrêter la surveillance', stopped() ? 'play' : 'pause', () => setPaused(!stopped())), settings)),
      el('main', { className: 'home' },
        el('section', { className: `hero ${hero.resume ? 'away' : ''}` },
          el('img', { src: `/owl-${hero.owl}.svg`, alt: '' }),
          el('div', {}, el('h1', { textContent: hero.title }), el('p', {}, hero.text)),
          hero.check && el('button', { className: 'pill', textContent: 'Vérifier maintenant', onclick: checkAll }),
          hero.resume && el('button', { className: 'pill', textContent: 'Reprendre', onclick: () => setPaused(false) })),
        el('section', { className: 'list', ariaLabel: 'Projets' },
          list.map(projectRow),
          el('a', { className: 'pill quiet with-icon add', href: '#/ajouter' }, icon('plus'), 'Ajouter un projet'),
          list.length > 0 && !stopped() && el('button', { className: 'pill check-phone', textContent: 'Vérifier maintenant', onclick: checkAll }))));
  });
}

function subHeader(middle, ...right) {
  return el('header', { className: 'header sub' },
    el('a', { className: 'back', href: '#/' }, el('span', { className: 'circle' }, icon('back')), 'Projets'),
    middle, el('div', { className: 'header-actions' }, right));
}

const TABS = { journal: 'Journal', variables: 'Variables', reglages: 'Réglages' };
function drawProject() {
  const p = projects.find((x) => x.id === route.id);
  if (!p) return go('#/');
  const s = state(p);
  once('project', [route.id, route.tab], () => {
    const nav = el('nav', { className: 'tabs', ariaLabel: p.name }, Object.entries(TABS).map(([tab, label]) => {
      const a = el('a', { href: `#/projet/${p.id}/${tab}`, textContent: label });
      if (tab === route.tab) a.setAttribute('aria-current', 'page');
      return a;
    }));
    mount(subHeader(nav, el('span', { id: 'project-actions', className: 'header-actions' })),
      el('main', { className: 'content' }, el('div', { className: 'title', id: 'title' }), el('div', { id: 'tab' })));
    if (route.tab === 'reglages') $('#tab').append(projectSettings(p));
    if (route.tab === 'variables') openEnv(p);
  });
  once('project-head', [p.name, p.branch, p.deployedSha, p.remoteSha, p.enabled, p.busy, s], () => {
    $('#title').replaceChildren(el('h1', { textContent: p.name }), el('b', { className: s.cls, textContent: s.label }),
      el('span', { className: 'secondary', textContent: `${p.branch}, version ${short(p.deployedSha)}` }));
    $('#project-actions').replaceChildren(
      circle(p.enabled ? 'Mettre en pause' : 'Reprendre', p.enabled ? 'pause' : 'play', () => attempt(() => api('PUT', `/${p.id}`, { enabled: !p.enabled }))),
      el('button', { className: 'pill', disabled: p.busy, textContent: s.key === 'failed' ? 'Relancer' : p.deployedSha ? 'Redéployer' : 'Déployer', onclick: () => attempt(async () => { route.deploy = null; await api('POST', `/${p.id}/deploy`); }) }));
    $('#project-actions').firstChild.disabled = p.busy;
  });
  if (route.tab === 'journal') return drawJournal(p);
}

function historyLine(d) {
  if (d.status === 'running') return ['warning', 'En cours'];
  if (d.status === 'success') return ['success', `Réussi, ${short(d.sha)}`];
  if (d.status === 'manual') return ['secondary', `Fait à la main, ${short(d.sha)}`];
  if (d.status === 'interrupted') return ['error', `Interrompu, ${short(d.sha)}`];
  return ['error', `Échec, ${d.error ? d.error.replace(/^(La|Le|Les|Des) /, (w) => w.toLowerCase()).replace(/[.:]$/, '') : short(d.sha)}`];
}
async function drawJournal(p) {
  if (!p.history.length) {
    return once('journal', 'vide', () => $('#tab').replaceChildren(el('p', { className: 'secondary', textContent: 'Aucun déploiement pour le moment.' })));
  }
  const d = p.history.find((h) => h.id === route.deploy) ?? p.history[0];
  const log = await getLog(p, d);
  if (route.id !== p.id || route.tab !== 'journal') return; // la page a changé entre-temps
  once('journal', [p.history, d, log], () => {
    const old = $('.steps .log');
    const follow = !old || drawn.shown !== d.id || old.scrollHeight - old.scrollTop - old.clientHeight < 40;
    const top = old?.scrollTop ?? 0;
    drawn.shown = d.id;
    $('#tab').replaceChildren(el('div', { className: 'columns' },
      el('section', { className: 'journal', ariaLabel: 'Journal du déploiement' },
        el('div', { className: 'top' }, el('h2', { textContent: upper(when(d.startedAt)) }),
          el('button', { className: 'pill quiet', textContent: 'Copier', onclick: async (e) => {
            const b = e.currentTarget;
            try { await navigator.clipboard.writeText(log); b.textContent = 'Copié'; } catch { b.textContent = 'Copie impossible'; }
          } })),
        logSteps(d, log)),
      el('section', { className: 'history', ariaLabel: 'Déploiements précédents' }, el('h2', { textContent: 'Historique' }),
        el('div', {}, p.history.map((h) => {
          const [cls, text] = historyLine(h);
          const b = el('button', { onclick: () => { route.deploy = h.id; attempt(() => {}); } }, el('b', { textContent: upper(when(h.startedAt)) }), el('span', { className: cls, textContent: text }));
          if (h === d) b.setAttribute('aria-current', 'true');
          return b;
        })))));
    const box = $('.steps .log');
    if (box) box.scrollTop = follow ? box.scrollHeight : top;
  });
}
function logSteps(d, log) {
  const { before, command, raw, result } = parseLog(log);
  const step = (title, cls, ...rest) => el('li', {}, el('b', { className: cls, textContent: title }), rest);
  const text = (t) => el('div', { className: 'secondary', textContent: t });
  const items = [];
  if (d.status === 'manual') items.push(step('Déploiement fait à la main', '', text('Aucune commande lancée par Vigie.')));
  else if (command === null) { if (raw) items.push(step('Récupération du code', '', text(raw))); }
  else {
    items.push(step('Code récupéré', '', text(d.message)));
    const warning = before.match(/^⚠ (.*)\n((?: {2}.*\n?)+)/m);
    if (warning) items.push(step('Fichiers modifiés sur le serveur, conservés', 'warning', text(warning[2].split('\n').map((l) => l.trim()).filter(Boolean).join('\n'))));
    items.push(step('Commande exécutée', '', el('pre', { className: 'log', tabIndex: 0, textContent: command })));
  }
  if (d.status === 'running') items.push(el('li', {}, el('b', { className: 'warning', textContent: 'En cours' }), el('div', { className: 'secondary' }, live('since', d.startedAt))));
  else if (d.status === 'interrupted') items.push(step('Déploiement interrompu', 'error', text('Vigie a redémarré pendant ce déploiement.')));
  else if (result) items.push(step(result.ok ? 'Déploiement réussi' : 'Échec', result.ok ? 'success' : 'error', text(result.ok ? `en ${elapsed(d.startedAt, d.endedAt)}` : result.text)));
  return el('ol', { className: 'steps' }, items);
}

/* --- Formulaires --- */
function field(label, name, value, props = {}, hint) {
  const { area, ...rest } = props;
  const input = el(area ? 'textarea' : 'input', { name, value: value ?? '', required: true, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', ...rest });
  return el('label', { className: 'field' }, label, input, hint && el('small', { textContent: hint }));
}
const number = (label, name, value, min, max, hint) => field(label, name, value, { type: 'number', min, max }, hint);

// onsave renvoie le texte à afficher, ou rien si la page change.
function form(children, onsave, extra) {
  const status = el('p', { className: 'status' });
  status.setAttribute('role', 'status');
  const save = el('button', { className: 'pill primary', textContent: 'Enregistrer' });
  const show = (text, bad) => { status.textContent = text ?? ''; status.className = `status ${bad ? 'error' : 'secondary'}`; };
  return el('form', { className: 'panel stack', oninput: () => show(''), onsubmit: async (e) => {
    e.preventDefault();
    save.disabled = true;
    try { show(await onsave(Object.fromEntries(new FormData(e.target)))); } catch (err) { show(err.message, true); }
    save.disabled = false;
  } }, children, el('div', { className: 'between' }, save, extra), status);
}
const pair = (...f) => el('div', { className: 'pair' }, f);

function projectSettings(p) {
  return form([
    field('Dépôt', 'repo', p.repo),
    pair(field('Branche', 'branch', p.branch), number('Durée maximale (minutes)', 'timeoutMin', p.timeoutMin, 1, 720)),
    field('Répertoire sur le serveur', 'dir', p.dir),
    field('Commande', 'command', p.command, { area: true, rows: 4 }),
  ], async (data) => { await api('PUT', `/${p.id}`, data); await refresh(); return 'Enregistré.'; },
  el('button', { type: 'button', className: 'pill danger', textContent: 'Retirer de Vigie', onclick: async () => {
    if (!confirm(`Ne plus surveiller ${p.name} ? Le répertoire ${p.dir} reste en place.`)) return;
    try { await api('DELETE', `/${p.id}`); await refresh(); go('#/'); } catch (e) { toast(e.message); }
  } }));
}

async function drawAdd() {
  if (drawn.add) return;
  drawn.add = '1';
  const s = await call('GET', '/api/settings');
  if (route.view !== 'add') return;
  mount(subHeader(null), el('main', { className: 'content' }, el('div', { className: 'title' }, el('h1', { textContent: 'Ajouter un projet' })),
    form([
      field('Nom', 'name', '', { placeholder: 'Budget', autocapitalize: 'on' }),
      field('Dépôt', 'repo', '', { placeholder: 'git@github.com:moi/budget.git' }),
      pair(field('Branche', 'branch', s.branch), number('Durée maximale (minutes)', 'timeoutMin', s.timeoutMin, 1, 720)),
      field('Répertoire sur le serveur', 'dir', '', { placeholder: '/srv/budget' }, "Cloné s'il est vide, mis à jour s'il contient déjà ce dépôt."),
      field('Commande', 'command', '', { area: true, rows: 4, placeholder: 'docker compose up -d --build' }, "Lancée dans le répertoire. Elle doit se terminer d'elle-même."),
    ], async (data) => { const p = await api('POST', '', data); await refresh(); go(`#/projet/${p.id}/journal`); })));
}

/* --- Variables --- */
// Seules les lignes changées sont réécrites : commentaires, ordre et guillemets restent tels quels.
const LINE = /^([ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=)(.*?)(\r?)$/;
function parseEnv(content) {
  const lines = content.split('\n'), vars = [];
  let quote = null;
  lines.forEach((line, i) => {
    if (quote) { if (line.includes(quote)) quote = null; return; }
    const m = line.match(LINE);
    if (!m) return;
    const open = m[3].trim().match(/^(["'`])/)?.[1];
    if (open && !m[3].trim().slice(1).includes(open)) quote = open;
    vars.push({ i, prefix: m[1], name: m[2], value: m[3], eol: m[4], multiline: !!quote });
  });
  return { lines, vars };
}

async function openEnv(p) {
  const box = $('#tab');
  let env;
  try { env = await api('GET', `/${p.id}/env`); } catch (e) { box.replaceChildren(el('p', { className: 'error', textContent: e.message })); return; }
  let content = null, mode = 'masked'; // masked, shown, text
  const load = async () => {
    if (content !== null) return;
    const full = await api('GET', `/${p.id}/env/values`);
    ({ content } = full);
    env = full;
  };
  const collect = () => {
    if (mode === 'text') return $('textarea', box).value;
    const { lines, vars } = parseEnv(content);
    const inputs = [...box.querySelectorAll('.vars input')];
    vars.forEach((v, n) => { if (!v.multiline && inputs[n].value !== v.value) lines[v.i] = v.prefix + inputs[n].value + v.eol; });
    return lines.join('\n');
  };
  const draw = (message, bad) => {
    const known = content === null ? env.names.map((name) => ({ name, value: '••••••••', multiline: false })) : parseEnv(content).vars;
    const status = el('p', { className: `status ${bad ? 'error' : 'secondary'}`, textContent: message ?? '' });
    status.setAttribute('role', 'status');
    const guard = (fn) => async () => { try { await fn(); } catch (e) { status.textContent = e.message; status.className = 'status error'; } };

    if (!env.exists && content === null) {
      box.replaceChildren(el('section', { className: 'panel stack', ariaLabel: 'Variables' },
        el('div', {}, el('h2', { textContent: 'Fichier .env' }), el('div', { className: 'secondary', textContent: env.template ? `Ce projet n'en a pas encore. Son dépôt fournit un modèle, ${env.template}.` : "Ce projet n'en a pas, et son dépôt ne fournit pas de modèle." })),
        el('div', { className: 'actions' }, el('button', { className: 'pill primary', textContent: env.template ? `Créer depuis ${env.template}` : 'Créer un .env', onclick: guard(async () => { await load(); mode = env.template ? 'shown' : 'text'; draw(); }) })), status));
      return;
    }
    const warnings = [
      env.missing.length && `${env.missing.join(', ')} ${env.missing.length > 1 ? 'sont' : 'est'} dans ${env.template}, mais pas ici.`,
      !env.ignored && "Git n'ignore pas .env dans ce dépôt : ajoute-le à .gitignore pour ne pas publier tes secrets.",
    ].filter(Boolean).join('\n');
    const reveal = async (index) => { await load(); draw(); const input = box.querySelectorAll('.vars input')[index]; input?.focus(); };
    const input = (v, n) => el('input', {
      type: mode === 'shown' ? 'text' : 'password', value: v.value, autocomplete: 'off', spellcheck: false,
      readOnly: content === null || v.multiline, title: v.multiline ? 'Valeur sur plusieurs lignes : utilise « Modifier en texte »' : '',
      onfocus: content === null ? guard(() => reveal(n)) : null,
    });
    const keep = (next) => guard(async () => { await load(); if (drawn.envReady) content = collect(); mode = next; draw(); });
    box.replaceChildren(el('form', { className: 'panel', ariaLabel: 'Variables', autocomplete: 'off', onsubmit: async (e) => {
      e.preventDefault();
      if (content === null) return;
      try {
        const next = collect();
        env = await api('PUT', `/${p.id}/env`, { content: next, version: env.version });
        content = null; mode = 'masked';
        draw('Enregistré. Clique sur « Redéployer » pour en tenir compte.');
      } catch (err) { status.textContent = err.message; status.className = 'status error'; }
    } },
    el('div', { className: 'env-top' },
      el('div', {}, el('h2', { textContent: 'Fichier .env' }), el('div', { className: 'secondary', textContent: 'Pris en compte au prochain déploiement.' })),
      mode !== 'text' && el('button', { type: 'button', className: 'pill on-panel', textContent: mode === 'shown' ? 'Masquer les valeurs' : 'Afficher les valeurs', onclick: keep(mode === 'shown' ? 'masked' : 'shown') })),
    mode === 'text'
      ? el('textarea', { rows: 16, value: content, spellcheck: false, autocomplete: 'off', ariaLabel: 'Contenu du .env' })
      : el('div', { className: 'vars' }, known.map((v, n) => el('label', {}, el('span', { textContent: v.name }), input(v, n)))),
    el('p', { className: 'env-note warning status', textContent: warnings }),
    el('div', { className: 'actions' }, el('button', { className: 'pill primary', textContent: 'Enregistrer' }),
      el('button', { type: 'button', className: 'pill quiet', textContent: mode === 'text' ? 'Revenir aux champs' : 'Modifier en texte', onclick: keep(mode === 'text' ? 'shown' : 'text') })),
    status));
    drawn.envReady = content !== null;
  };
  if (route.id === p.id && route.tab === 'variables') { drawn.envReady = false; draw(); }
}

/* --- Réglages de Vigie --- */
async function drawSettings() {
  if (drawn.settings) return;
  drawn.settings = '1';
  let s = await call('GET', '/api/settings');
  if (route.view !== 'settings') return;

  const version = el('section', { className: 'panel stack' });
  const github = el('section', { className: 'panel stack' });
  const general = form([
    pair(number('Vérifier GitHub toutes les (secondes)', 'interval', s.interval, 10, 86400), number("Port de l'interface", 'port', s.port, 1024, 65535)),
    pair(field('Pause de nuit, début', 'nightFrom', s.nightFrom, { type: 'time', required: false }, `Heure du serveur : ${s.serverTime}. Laisse les deux vides pour surveiller en continu.`),
      field('Pause de nuit, fin', 'nightTo', s.nightTo, { type: 'time', required: false })),
    pair(field('Branche proposée par défaut', 'branch', s.branch), number('Durée maximale par défaut (minutes)', 'timeoutMin', s.timeoutMin, 1, 720)),
    number('Déploiements gardés par projet', 'historySize', s.historySize, 1, 200, 'Les journaux plus anciens sont supprimés au déploiement suivant.'),
  ], async (data) => {
    const before = s.port;
    s = { ...s, ...await call('PUT', '/api/settings', data) };
    if (s.port === before) return 'Enregistré.';
    moved = true;
    const url = `http://localhost:${s.port}`;
    page.replaceChildren(el('main', { className: 'content' }, el('div', { className: 'title' }, el('h1', { textContent: `Vigie est passée sur le port ${s.port}` })),
      el('section', { className: 'panel stack' }, el('p', { textContent: 'Avec un tunnel SSH, ferme-le puis rouvre-le ainsi :' }),
        el('pre', { className: 'log', textContent: `ssh -L ${s.port}:localhost:${s.port} utilisateur@serveur` }), el('a', { className: 'link', href: url, textContent: `Ouvrir ${url}` }))));
  });

  const drawGithub = (text, bad) => {
    const status = el('p', { className: `status ${bad ? 'error' : 'secondary'}`, textContent: text ?? '' });
    status.setAttribute('role', 'status');
    const act = (label, cls, fn) => el('button', { className: `pill ${cls}`, textContent: label, onclick: async () => {
      status.textContent = 'Un instant…'; status.className = 'status secondary';
      try { const [t, b] = await fn() ?? []; drawGithub(t, b); } catch (e) { drawGithub(e.message, true); }
    } });
    github.replaceChildren(
      el('div', {}, el('h2', { textContent: 'Accès à GitHub' }), el('div', { className: 'secondary', textContent: s.publicKey
        ? 'Ajoute cette clé publique dans GitHub : Settings, SSH and GPG keys, New SSH key. Puis teste la connexion.'
        : "Vigie utilise la clé SSH de l'utilisateur du serveur. Si le test échoue, crée une clé réservée à Vigie." })),
      s.publicKey ? el('pre', { className: 'log key', textContent: s.publicKey }) : '',
      el('div', { className: 'actions' },
        act('Tester la connexion', 'on-panel', async () => { const r = await call('POST', '/api/settings/test'); return [r.message, !r.ok]; }),
        s.publicKey ? [
          act('Copier la clé', 'on-panel', async () => { await navigator.clipboard.writeText(s.publicKey); return ['Clé copiée.']; }),
          act('Supprimer la clé', 'danger', async () => {
            if (!confirm("Supprimer la clé de Vigie ? Elle reprendra la clé SSH de l'utilisateur du serveur. Pense à retirer aussi la clé dans GitHub.")) return;
            s = await call('DELETE', '/api/settings/key');
          }),
        ] : act('Créer une clé', 'on-panel', async () => { s = await call('POST', '/api/settings/key'); })),
      status);
  };
  drawGithub();
  drawVersion(version);

  mount(subHeader(null, themeButton('')), el('main', { className: 'content' },
    el('div', { className: 'title' }, el('h1', { textContent: 'Réglages' })), el('div', { className: 'panels' }, version, general, github)));
}

async function drawVersion(box) {
  const head = (text) => el('div', {}, el('h2', { textContent: 'Version de Vigie' }), el('div', { className: 'secondary', textContent: text }));
  box.replaceChildren(head("Recherche d'une nouvelle version…"));
  let v;
  try { v = await call('GET', '/api/settings/update'); } catch (e) { v = { supported: true, error: e.message }; }
  if (!v.supported) return box.replaceChildren(head('Mise à jour possible seulement sur une Vigie installée avec install.sh. Ici, utilise git pull.'));
  const status = el('p', { className: 'status error', textContent: v.error ?? '' });
  status.setAttribute('role', 'alert');
  const button = el('button', { className: 'pill primary', textContent: 'Mettre à jour Vigie', onclick: async () => {
    button.disabled = true;
    button.textContent = 'Vérification de la nouvelle version…';
    status.textContent = '';
    try {
      const { sha } = await call('POST', '/api/settings/update');
      moved = true; // arrête l'actualisation pendant le redémarrage
      button.textContent = 'Redémarrage de Vigie…';
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const next = await call('GET', '/api/settings/update').catch(() => null);
        if (next?.sha === sha) return location.reload();
      }
      throw new Error("Vigie n'a pas redémarré. Sur le serveur, reviens en arrière avec : bash /opt/vigie/previous/rollback.sh");
    } catch (e) { status.textContent = e.message; }
    button.disabled = false;
    button.textContent = 'Mettre à jour Vigie';
  } });
  box.replaceChildren(
    head(v.sha ? `Version installée : ${short(v.sha)}. ${v.available ? `Nouvelle version sur ${v.branch} : ${short(v.latest)}.` : v.error ? '' : 'Elle est à jour.'}` : ''),
    v.available ? el('div', { className: 'actions' }, button, v.changes && el('a', { className: 'pill on-panel', href: v.changes, target: '_blank', rel: 'noreferrer', textContent: 'Voir les changements' })) : '',
    status);
}

/* --- Navigation et actualisation --- */
function readRoute() {
  const [view, id, tab] = location.hash.replace(/^#\/?/, '').split('/');
  if (view === 'projet' && id) return { view: 'project', id, tab: TABS[tab] ? tab : 'journal', deploy: null };
  return { view: { ajouter: 'add', reglages: 'settings' }[view] ?? 'home' };
}
function draw() {
  if (moved) return;
  page.classList.toggle('is-home', route.view === 'home');
  const p = projects.find((x) => x.id === route.id);
  document.title = route.view === 'project' && p ? `${p.name}, Vigie` : route.view === 'home' && projects.length ? `${heroText(projects).title}, Vigie` : 'Vigie';
  $('#favicon').href = projects.length ? `/owl-${heroText(projects).owl}.svg` : '/vigie.svg';
  return { home: drawHome, project: drawProject, add: drawAdd, settings: drawSettings }[route.view]();
}
async function refresh() {
  const out = await call('GET', '/api/projects', undefined, AbortSignal.timeout(10_000));
  if (moved) return;
  projects = out.projects;
  skew = out.now - Date.now();
  nextCheckAt = out.nextCheckIn === null ? null : Date.now() + out.nextCheckIn;
  updateAvailable = !!out.updateAvailable;
  paused = !!out.paused;
  nightUntil = out.nightUntil ?? null;
  if (failures) { failures = 0; toast(''); if (route.view === 'home') drawn = {}; }
  loaded = true;
  await draw();
}
window.addEventListener('hashchange', () => {
  route = readRoute();
  drawn = {};
  toast('');
  scrollTo(0, 0);
  if (loaded) Promise.resolve(draw()).catch((e) => toast(e.message));
});
async function tick() {
  if (moved) return;
  try { await refresh(); } catch { if (!moved) unreachable(); }
  setTimeout(tick, 2000);
}
// L'accueil ne doit pas continuer à dire que tout va bien. Ailleurs, un message suffit : une saisie peut être en cours.
function unreachable() {
  failures += 1;
  nextCheckAt = null;
  if (failures < 2) return; // une seule requête perdue n'est pas une panne
  if (route.view !== 'home') return toast('Vigie est injoignable. Reconnexion automatique…');
  document.title = 'Vigie est injoignable';
  $('#favicon').href = '/owl-pause.svg';
  once('away', failures > 1, () => {
    delete drawn.home;
    page.classList.add('is-home');
    mount(el('header', { className: 'header' }, el('div', { className: 'brand', textContent: 'Vigie' })),
      el('main', { className: 'home' }, el('section', { className: 'hero away' },
        el('img', { src: '/owl-pause.svg', alt: '' }),
        el('div', {}, el('h1', { textContent: 'Vigie est injoignable' }),
          el('p', {}, 'Rouvre ton tunnel SSH vers le port ', el('span', { className: 'strong', textContent: location.port || '80' }), '.', el('br'), 'La reconnexion est automatique.')),
        el('button', { className: 'pill', textContent: 'Réessayer', onclick: () => refresh().catch(() => {}) }))));
  });
}
navigator.serviceWorker?.register('/sw.js').catch(() => {}); // seulement pour l'écran « injoignable »
route = readRoute();
tick();
