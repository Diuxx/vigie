// Interface de Vigie. Les vues sont choisies par l'adresse (#/projet/<id>/journal…).
import { createOffice } from '/office.js';

const $ = (s, root = document) => root.querySelector(s);
const page = $('#page');

function el(tag, props = {}, ...children) {
  const { data, ...rest } = props;
  const n = Object.assign(document.createElement(tag), rest);
  Object.assign(n.dataset, data);
  n.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return n;
}
// Icônes du design system, sauf mention contraire en 20 px.
function icon(name, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="nz-icon ${cls}" aria-hidden="true"><use href="/nicolabz/icons.svg#${name}"></use></svg>`;
  return t.content.firstChild;
}
function round(label, name, onclick, tag = 'button') {
  const b = el(tag, { className: 'nz-round-button nz-round-button-soft', title: label, ...(tag === 'a' ? { href: onclick } : { type: 'button', onclick }) }, icon(name));
  b.setAttribute('aria-label', label);
  return b;
}
const button = (kind, textContent, onclick, props = {}) => el('button', { type: 'button', className: `nz-button nz-button-${kind}`, textContent, onclick, ...props });
const linkButton = (kind, textContent, href, props = {}) => el('a', { className: `nz-button nz-button-${kind}`, textContent, href, ...props });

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

// Un même message n'est pas remontré tant qu'il n'a pas été effacé, même si l'utilisateur l'a fermé.
let shown = '', dismiss = null;
function toast(text, variant = 'error') {
  if (text === shown) return;
  dismiss?.(true);
  shown = text;
  dismiss = text ? window.nicolabzComponents.showToast($('#toasts'), text, { variant, dismissLabel: 'Fermer', duration: variant === 'success' ? 4000 : 0 }) : null;
}
async function attempt(fn) {
  toast('');
  try { await fn(); await refresh(); } catch (e) { toast(e.message); }
}

// Demande confirmation avant une action qui supprime. Renvoie vrai si elle est acceptée.
function confirmRemoval(title, text, label) {
  return new Promise((resolve) => {
    const close = (value) => () => dialog.close(value);
    const dialog = el('dialog', { className: 'nz-dialog nz-dialog-small', ariaLabel: title, onclose: () => { dialog.remove(); resolve(dialog.returnValue === 'yes'); } },
      el('h2', { textContent: title }), el('p', { textContent: text }),
      el('div', { className: 'nz-dialog-actions' }, button('secondary', 'Annuler', close('')), button('danger', label, close('yes'))));
    document.body.append(dialog);
    dialog.showModal();
  });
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
  if (last?.status === 'running') return { key: 'running', label: 'En cours', tone: 'info' };
  if (p.busy) return { key: 'running', label: 'En attente', tone: 'info' };
  if (p.checkError) return { key: 'unreachable', label: 'Inaccessible', tone: 'error' };
  if (p.remoteSha && p.remoteSha !== p.deployedSha && p.remoteSha === p.attemptedSha)
    return { key: 'failed', label: last?.status === 'interrupted' ? 'Interrompu' : 'Échec', tone: 'error' };
  if (!p.enabled) return { key: 'paused', label: 'En pause', tone: '' };
  if (p.deployedSha && p.deployedSha === p.remoteSha) return { key: 'ok', label: 'À jour', tone: 'success' };
  return { key: 'running', label: 'Vérification', tone: 'info' };
}
const badge = (text, tone, cls = '') => el('span', { className: `nz-badge ${tone && `nz-badge-${tone}`} ${cls}`, textContent: text });
const LEVEL = { ok: 'positive', failed: 'negative', unreachable: 'negative' }; // couleur du point, toujours doublée d'un texte
const RANK = { failed: 0, unreachable: 0, running: 1, ok: 2, paused: 3 };
const sorted = () => [...projects].sort((a, b) =>
  RANK[state(a).key] - RANK[state(b).key] || (b.history[0]?.startedAt ?? 0) - (a.history[0]?.startedAt ?? 0));

function notes(p) {
  const out = [];
  const changes = p.history[0]?.localChanges ?? [];
  const rights = changes.filter((f) => f.endsWith(' (droits seulement)')).map((f) => f.replace(' (droits seulement)', ''));
  const content = changes.filter((f) => !f.endsWith(' (droits seulement)'));
  // La ligne reste courte : la liste complète est dans l'infobulle et dans le journal.
  const files = (list, one, many) => list.length && out.push({ text: list.length > 1 ? `${list.length} ${many}` : `${list[0]} ${one}`, title: list.join(', ') });
  files(content, 'modifié sur le serveur', 'fichiers modifiés sur le serveur');
  files(rights, ': droits changés sur le serveur', 'fichiers aux droits changés sur le serveur');
  if (p.envMissing) out.push({ text: 'Pas encore de fichier .env', title: '' });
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

// Créé une seule fois : theme.js du design system suit ce bouton et l'actualise.
const themeButton = el('button', { type: 'button', className: 'nz-round-button nz-round-button-soft', data: { themeLightLabel: 'Passer en mode clair', themeDarkLabel: 'Passer en mode sombre' } });
for (const [name, key] of [['moon', 'themeMoon'], ['sun', 'themeSun']]) { const i = icon(name); i.dataset[key] = ''; themeButton.append(i); }
window.nicolabzTheme.initializeToggle(themeButton);

// Page encadrée du design system : marque à gauche, commandes en haut à droite, contenu centré.
function mountPage({ narrow = false, cls = '', controls = [] }, ...content) {
  const settings = round('Réglages', 'sliders-horizontal', '#/reglages', 'a');
  if (route.view === 'settings') settings.setAttribute('aria-current', 'page');
  mount(el('a', { className: 'brand', href: '#/', textContent: 'Vigie' }),
    el('div', { className: 'nz-workspace-controls' }, controls, themeButton,
      updateAvailable && route.view === 'home' ? el('a', { className: 'nz-button nz-button-primary', href: '#/reglages' }, icon('download'), 'Mettre à jour') : settings),
    el('main', { className: `nz-workspace-page-content ${narrow ? 'nz-workspace-page-narrow' : ''} ${cls}` }, content));
}
const pageTitle = (title, ...actions) => el('header', { className: 'nz-workspace-heading page-title' },
  round('Retour aux projets', 'arrow-left', '#/', 'a'), el('div', { className: 'grow' }, title), actions);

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
  return { owl: 'veille', title: 'Tout est à jour', text: ['Prochaine vérification dans ', el('strong', {}, count)], check: true };
}
const checkAll = () => attempt(() => Promise.all(projects.filter((p) => p.enabled).map((p) => api('POST', `/${p.id}/check`))));
const setPaused = (value) => attempt(() => call('PUT', '/api/settings', { paused: value }));

function projectTime(p, s) {
  const last = p.history[0];
  return el('span', { className: 'nz-row-meta' }, !last ? '' : last.status === 'running' ? live('since', last.startedAt)
    : s.key === 'failed' ? live('ago', last.endedAt ?? last.startedAt) : when(last.startedAt));
}
const projectNotes = (p) => {
  const list = notes(p).map(({ text, title }) => { const b = badge(text, 'warning', 'note'); b.title = title; return b; });
  return list.length > 0 && el('span', { className: 'notes' }, list);
};
const projectMessage = (p) => p.history[0]?.message || `Branche ${p.branch}`;

// « À jour » reste discret, pour que l'œil aille d'abord aux projets qui bougent.
function projectRow(p) {
  const s = state(p);
  const row = el('a', { className: 'nz-button nz-list-row nz-list-row-detail', href: `#/projet/${p.id}/journal` },
    el('span', { className: 'nz-dot', data: { level: LEVEL[s.key] ?? 'neutral' } }),
    el('span', { className: 'nz-row-copy' }, el('span', { className: 'name', textContent: p.name }),
      el('small', { textContent: projectMessage(p), title: projectMessage(p) }), projectNotes(p)),
    s.key === 'ok' ? el('span', { className: 'state', textContent: s.label }) : badge(s.label, s.tone, 'state'),
    projectTime(p, s), icon('chevron-right', 'nz-icon-sm'));
  return el('li', {}, row);
}

function troubleLog(p, s) {
  const log = el('pre', { className: 'nz-log', textContent: p.checkError ?? '' });
  if (s.key === 'failed') {
    log.hidden = true;
    getLog(p, p.history[0]).then((t) => { log.textContent = excerpt(t); log.hidden = !log.textContent; }, () => {});
  }
  return log;
}
const deployButton = (p, kind, label) => button(kind, label, () => attempt(() => api('POST', `/${p.id}/deploy`)));
const markButton = (p) => button('ghost', 'Déployé à la main', () => attempt(() => api('POST', `/${p.id}/mark`)));
const checkButton = (p) => button('primary', 'Vérifier', () => attempt(() => api('POST', `/${p.id}/check`)));

function troubleCard(p) {
  const s = state(p), href = `#/projet/${p.id}/journal`;
  return el('article', { className: 'nz-panel trouble' },
    el('div', { className: 'top' },
      el('div', { className: 'grow' }, el('h2', {}, el('a', { href, textContent: p.name })), el('div', { className: 'secondary', textContent: projectMessage(p) })),
      badge(s.label, s.tone), projectTime(p, s)),
    projectNotes(p),
    troubleLog(p, s),
    el('div', { className: 'actions' }, s.key === 'failed' ? [
      deployButton(p, 'primary', 'Relancer'),
      linkButton('secondary', 'Voir le journal', href),
      markButton(p),
    ] : [
      checkButton(p),
      linkButton('secondary', 'Voir les réglages', `#/projet/${p.id}/reglages`),
    ]));
}

function heroSection({ owl, title, text }, action) {
  return el('section', { className: 'hero' }, owl && el('img', { src: `/owl-${owl}.svg`, alt: '' }),
    el('div', {}, el('h1', { textContent: title }), el('p', {}, text)), action);
}

/* --- Accueil : open space par défaut, ou liste --- */
const VIEW_KEY = 'vigie-accueil';
let homeView = 'office';
try { if (localStorage.getItem(VIEW_KEY) === 'list') homeView = 'list'; } catch { /* stockage refusé : vue par défaut */ }
function switchView() {
  homeView = homeView === 'office' ? 'list' : 'office';
  try { localStorage.setItem(VIEW_KEY, homeView); } catch { /* le choix vaudra pour cette page */ }
  drawHome();
  $('#view').focus();
}

let selected = null, lastCheck = 0; // projet dont la fiche est ouverte, dernière vérification vue
const office = createOffice(select);
const detail = el('aside', { hidden: true });
office.root.append(detail);
office.root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && selected) select(null); });
function select(id) {
  const before = selected;
  selected = id;
  drawHome();
  if (id) $('.close', detail).focus({ preventScroll: true });
  else if (before) office.focus(before);
}
function deskOf(p) {
  const s = state(p);
  const key = s.key === 'running' && p.history[0]?.status !== 'running' ? 'waiting' : s.key === 'ok' && notes(p).length ? 'warn' : s.key;
  return { id: p.id, name: p.name, state: key, label: { ok: '', warn: 'Avertissement', running: 'Déploiement' }[key] ?? s.label };
}
// Fiche d'un projet, avec l'accès à ses trois onglets.
function drawDetail() {
  const p = projects.find((x) => x.id === selected);
  if (!p) selected = null;
  detail.hidden = !p;
  if (!p) { delete drawn.detail; return; }
  const { checkedAt, ...key } = p;
  once('detail', key, () => {
    const s = state(p), focused = detail.contains(document.activeElement);
    const close = round('Fermer', 'x', () => select(null));
    close.classList.add('close');
    const actions = p.busy ? [] : { failed: [deployButton(p, 'primary', 'Relancer'), markButton(p)], unreachable: [checkButton(p)],
      paused: [button('primary', 'Reprendre', () => attempt(() => api('PUT', `/${p.id}`, { enabled: true })))] }[s.key] ?? [deployButton(p, 'secondary', 'Redéployer')];
    detail.className = `office-detail nz-panel ${office.side(p.id)}`;
    detail.ariaLabel = p.name;
    detail.replaceChildren(
      el('div', { className: 'top' }, el('div', { className: 'grow' }, el('h2', { textContent: p.name }), badge(s.label, s.tone)), close),
      el('div', {}, el('div', { textContent: projectMessage(p) }), projectTime(p, s)),
      projectNotes(p) || '', s.tone === 'error' ? troubleLog(p, s) : '',
      actions.length ? el('div', { className: 'actions' }, actions) : '',
      el('nav', { className: 'links', ariaLabel: `Pages de ${p.name}` }, Object.entries(TABS).map(([tab, label]) => linkButton('ghost', label, `#/projet/${p.id}/${tab}`))));
    if (focused) close.focus({ preventScroll: true });
  });
}

function drawHome() {
  const key = projects.map(({ checkedAt, ...p }) => p), inOffice = homeView === 'office' && projects.length > 0;
  once('home', [inOffice, key, updateAvailable, paused, nightUntil, new Date(now()).toDateString()], () => {
    const list = sorted(), hero = heroText(list), off = stopped();
    const inTrouble = (p) => RANK[state(p).key] === 0;
    const rows = list.filter((p) => !inTrouble(p));
    const add = el('a', { className: `nz-button ${list.length ? 'nz-button-ghost' : 'nz-button-primary'}`, href: '#/ajouter' }, icon('plus', 'nz-icon-sm'), 'Ajouter un projet');
    const action = hero.check ? button('secondary', 'Vérifier maintenant', checkAll) : hero.resume ? button('primary', 'Reprendre', () => setPaused(false)) : null;
    const view = round(inOffice ? 'Afficher la liste' : "Afficher l'open space", inOffice ? 'text-align-start' : 'building-2', switchView);
    view.id = 'view';
    const controls = list.length > 0 && [view, round(off ? 'Reprendre la surveillance' : 'Arrêter la surveillance', off ? 'play' : 'pause', () => setPaused(!off))];
    if (inOffice) {
      const focused = document.activeElement;
      mountPage({ cls: 'office-page', controls }, heroSection({ ...hero, owl: null }, el('div', { className: 'actions' }, add, action)), office.root);
      if (office.root.contains(focused)) focused.focus({ preventScroll: true }); // la vue est déplacée, pas recréée
      return;
    }
    mountPage({ narrow: true, controls },
      heroSection(hero, action ?? (list.length ? null : add)),
      list.length > 0 && el('section', { className: 'nz-workspace-stack', ariaLabel: 'Projets' },
        el('div', { className: 'section-title' }, el('h2', { textContent: 'Projets' }), el('span', { className: 'nz-count', textContent: list.length }), add),
        list.filter(inTrouble).map(troubleCard),
        rows.length > 0 && el('div', { className: 'nz-panel projects' }, el('ul', { className: 'nz-row-list' }, rows.map(projectRow)))));
  });
  if (!inOffice) return;
  drawDetail();
  const checked = Math.max(...projects.map((p) => p.checkedAt ?? 0));
  if (lastCheck && checked > lastCheck) office.tour();
  lastCheck = checked;
  office.update(projects.map(deskOf), { night: !!nightUntil, asleep: stopped() || projects.every((p) => !p.enabled), selected });
}

const TABS = { journal: 'Journal', variables: 'Variables', reglages: 'Réglages' };
function drawProject() {
  const p = projects.find((x) => x.id === route.id);
  if (!p) return go('#/');
  const s = state(p);
  once('project', [route.id, route.tab], () => {
    const focused = document.activeElement?.getAttribute('role') === 'tab';
    const tabs = el('nav', { className: 'nz-tab-list', role: 'tablist', ariaLabel: p.name, onkeydown: (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], names = Object.keys(TABS);
      if (step) go(`#/projet/${p.id}/${names[(names.indexOf(route.tab) + step + names.length) % names.length]}`);
    } }, Object.entries(TABS).map(([tab, label]) => {
      const selected = tab === route.tab;
      return el('a', { className: 'nz-tab', id: `tab-${tab}`, role: 'tab', ariaSelected: String(selected), tabIndex: selected ? 0 : -1, href: `#/projet/${p.id}/${tab}`, textContent: label });
    }));
    const panel = el('div', { id: 'tab', className: 'tab', role: 'tabpanel' });
    panel.setAttribute('aria-labelledby', `tab-${route.tab}`);
    mountPage({}, el('div', { id: 'title' }), tabs, panel);
    if (focused) $(`#tab-${route.tab}`).focus();
    if (route.tab === 'reglages') panel.append(projectSettings(p));
    if (route.tab === 'variables') openEnv(p);
  });
  once('project-head', [p.name, p.branch, p.deployedSha, p.remoteSha, p.enabled, p.busy, s], () => {
    const deploy = button('primary', s.key === 'failed' ? 'Relancer' : p.deployedSha ? 'Redéployer' : 'Déployer', () => attempt(async () => { route.deploy = null; await api('POST', `/${p.id}/deploy`); }), { disabled: p.busy });
    const pause = round(p.enabled ? 'Mettre en pause' : 'Reprendre', p.enabled ? 'pause' : 'play', () => attempt(() => api('PUT', `/${p.id}`, { enabled: !p.enabled })));
    pause.disabled = p.busy;
    $('#title').replaceChildren(pageTitle([el('h1', { textContent: p.name }), badge(s.label, s.tone),
      el('p', { className: 'secondary', textContent: `${p.branch}, version ${short(p.deployedSha)}` })], pause, deploy));
  });
  if (route.tab === 'journal') return drawJournal(p);
}

function historyLine(d) {
  if (d.status === 'running') return ['', 'En cours'];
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
    const old = $('.nz-thread .nz-log');
    const follow = !old || drawn.shown !== d.id || old.scrollHeight - old.scrollTop - old.clientHeight < 40;
    const top = old?.scrollTop ?? 0;
    drawn.shown = d.id;
    $('#tab').replaceChildren(el('div', { className: 'columns' },
      el('section', { className: 'nz-panel', ariaLabel: 'Journal du déploiement' },
        el('div', { className: 'top' }, el('h2', { textContent: upper(when(d.startedAt)) }),
          button('ghost', 'Copier', async (e) => {
            const b = e.currentTarget;
            try { await navigator.clipboard.writeText(log); b.textContent = 'Copié'; } catch { b.textContent = 'Copie impossible'; }
          })),
        logSteps(d, log)),
      el('section', { className: 'history', ariaLabel: 'Déploiements précédents' }, el('h2', { textContent: 'Historique' }),
        el('ul', { className: 'nz-nav-list' }, p.history.map((h) => {
          const [cls, text] = historyLine(h);
          const b = el('button', { onclick: () => { route.deploy = h.id; attempt(() => {}); } }, el('span', {}, upper(when(h.startedAt)), el('small', { className: cls, textContent: text })));
          if (h === d) b.setAttribute('aria-current', 'true');
          return el('li', {}, b);
        })))));
    const box = $('.nz-thread .nz-log');
    if (box) box.scrollTop = follow ? box.scrollHeight : top;
  });
}
function logSteps(d, log) {
  const { before, command, raw, result } = parseLog(log);
  const step = (title, cls, ...rest) => el('li', { className: 'nz-thread-step' }, el('h3', { className: cls, textContent: title }), rest);
  const text = (t) => el('p', { className: 'secondary', textContent: t });
  const items = [];
  if (d.status === 'manual') items.push(step('Déploiement fait à la main', '', text('Aucune commande lancée par Vigie.')));
  else if (command === null) { if (raw) items.push(step('Récupération du code', '', text(raw))); }
  else {
    items.push(step('Code récupéré', '', text(d.message)));
    const warning = before.match(/^⚠ (.*)\n((?: {2}.*\n?)+)/m);
    if (warning) items.push(step('Fichiers du serveur conservés', '', el('div', { className: 'nz-alert nz-alert-warning' },
      el('strong', { className: 'nz-alert-title', textContent: 'Modifiés sur le serveur' }), el('p', { className: 'nz-alert-description', textContent: warning[2].split('\n').map((l) => l.trim()).filter(Boolean).join(', ') }))));
    items.push(step('Commande exécutée', '', el('pre', { className: 'nz-log', tabIndex: 0, textContent: command })));
  }
  if (d.status === 'running') items.push(step('En cours', '', el('p', { className: 'secondary' }, live('since', d.startedAt))));
  else if (d.status === 'interrupted') items.push(step('Déploiement interrompu', 'error', text('Vigie a redémarré pendant ce déploiement.')));
  else if (result) items.push(step(result.ok ? 'Déploiement réussi' : 'Échec', result.ok ? 'success' : 'error', text(result.ok ? `en ${elapsed(d.startedAt, d.endedAt)}` : result.text)));
  return el('ol', { className: 'nz-thread' }, items);
}

/* --- Formulaires --- */
function field(label, name, value, props = {}, hint) {
  const { area, ...rest } = props;
  // defaultValue : « Annuler » y revient.
  const input = el(area ? 'textarea' : 'input', { name, defaultValue: value ?? '', required: true, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', ...rest });
  return el('label', {}, el('span', { className: 'nz-field-label', textContent: label }), input, hint && el('small', { className: 'nz-setting-hint', textContent: hint }));
}
const number = (label, name, value, min, max, hint) => field(label, name, value, { type: 'number', min, max }, hint);

// Sans « create », la barre d'enregistrement n'apparaît qu'avec une modification.
// onsave renvoie le texte à afficher, ou rien si la page change.
function form(children, onsave, create) {
  const status = el('p', { className: 'status' });
  status.setAttribute('role', 'status');
  const save = button('primary', create ?? 'Enregistrer', null, { type: 'submit' });
  const show = (text, bad) => { status.textContent = text; status.className = `status ${bad ? 'error' : 'secondary'}`; };
  const cancel = !create && button('ghost', 'Annuler', null, { type: 'reset' });
  const bar = el('div', { className: create ? 'stack' : 'nz-save-bar', hidden: !create }, status, el('div', { className: 'nz-save-bar-actions' }, cancel, save));
  return el('form', { className: 'form stack',
    oninput: () => { show(create ? '' : 'Modifications non enregistrées'); bar.hidden = false; },
    onreset: () => { bar.hidden = !create; },
    onsubmit: async (e) => {
      e.preventDefault();
      const fields = [...e.target.querySelectorAll('input, textarea')];
      save.disabled = true;
      save.ariaBusy = 'true';
      try {
        const done = await onsave(Object.fromEntries(new FormData(e.target)));
        for (const f of fields) f.defaultValue = f.value;
        bar.hidden = !create;
        if (done) { toast(''); toast(done, 'success'); }
      } catch (err) { show(err.message, true); }
      save.disabled = false;
      save.ariaBusy = null;
    } }, el('div', { className: 'nz-panel nz-form-panel form stack' }, children), bar);
}
const pair = (...f) => el('div', { className: 'pair' }, f);

function projectSettings(p) {
  const remove = button('danger', 'Retirer', async () => {
    if (!await confirmRemoval(`Retirer ${p.name} ?`, `Vigie ne surveillera plus ce projet. Le répertoire ${p.dir} reste en place.`, 'Retirer')) return;
    try { await api('DELETE', `/${p.id}`); await refresh(); go('#/'); } catch (e) { toast(e.message); }
  });
  return el('div', { className: 'form stack' }, form([
    field('Dépôt', 'repo', p.repo),
    pair(field('Branche', 'branch', p.branch), number('Durée maximale (minutes)', 'timeoutMin', p.timeoutMin, 1, 720)),
    field('Répertoire sur le serveur', 'dir', p.dir),
    field('Commande', 'command', p.command, { area: true, rows: 4 }),
  ], async (data) => { await api('PUT', `/${p.id}`, data); await refresh(); return 'Enregistré.'; }), el('section', { className: 'nz-setting-card', ariaLabel: 'Retirer le projet' }, el('div', { className: 'nz-setting-row' },
    el('span', { className: 'nz-setting-label' }, 'Retirer de Vigie', el('small', { textContent: 'Le répertoire et ses conteneurs restent en place.' })), remove)));
}

async function drawAdd() {
  if (drawn.add) return;
  drawn.add = '1';
  const s = await call('GET', '/api/settings');
  if (route.view !== 'add') return;
  mountPage({ narrow: true }, pageTitle(el('h1', { textContent: 'Ajouter un projet' })),
    form([
      field('Nom', 'name', '', { placeholder: 'Budget', autocapitalize: 'on' }),
      field('Dépôt', 'repo', '', { placeholder: 'git@github.com:moi/budget.git' }),
      pair(field('Branche', 'branch', s.branch), number('Durée maximale (minutes)', 'timeoutMin', s.timeoutMin, 1, 720)),
      field('Répertoire sur le serveur', 'dir', '', { placeholder: '/srv/budget' }, "Cloné s'il est vide, mis à jour s'il contient déjà ce dépôt."),
      field('Commande', 'command', '', { area: true, rows: 4, placeholder: 'docker compose up -d --build' }, "Lancée dans le répertoire. Elle doit se terminer d'elle-même."),
    ], async (data) => { const p = await api('POST', '', data); await refresh(); go(`#/projet/${p.id}/journal`); }, 'Ajouter le projet'));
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
      box.replaceChildren(el('section', { className: 'nz-panel form stack', ariaLabel: 'Variables' },
        el('div', {}, el('h2', { textContent: 'Fichier .env' }), el('div', { className: 'secondary', textContent: env.template ? `Ce projet n'en a pas encore. Son dépôt fournit un modèle, ${env.template}.` : "Ce projet n'en a pas, et son dépôt ne fournit pas de modèle." })),
        el('div', { className: 'actions' }, button('primary', env.template ? `Créer depuis ${env.template}` : 'Créer un .env', guard(async () => { await load(); mode = env.template ? 'shown' : 'text'; draw(); }))), status));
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
    box.replaceChildren(el('form', { className: `form ${mode === 'text' ? 'nz-panel nz-form-panel stack' : 'nz-setting-card'}`, ariaLabel: 'Variables', autocomplete: 'off', onsubmit: async (e) => {
      e.preventDefault();
      if (content === null) return;
      try {
        const next = collect();
        env = await api('PUT', `/${p.id}/env`, { content: next, version: env.version });
        content = null; mode = 'masked';
        draw('Enregistré. Clique sur « Redéployer » pour en tenir compte.');
      } catch (err) { status.textContent = err.message; status.className = 'status error'; }
    } },
    el('div', { className: 'nz-setting-row' },
      el('div', { className: 'nz-setting-label' }, el('h2', { textContent: 'Fichier .env' }), el('small', { textContent: 'Pris en compte au prochain déploiement.' })),
      mode !== 'text' && el('button', { type: 'button', className: 'nz-button nz-button-secondary', onclick: keep(mode === 'shown' ? 'masked' : 'shown') }, icon(mode === 'shown' ? 'eye-off' : 'eye', 'nz-icon-sm'), mode === 'shown' ? 'Masquer' : 'Afficher')),
    mode === 'text'
      ? el('textarea', { rows: 16, value: content, spellcheck: false, autocomplete: 'off', ariaLabel: 'Contenu du .env' })
      : el('div', { className: 'vars' }, known.map((v, n) => el('label', { className: 'nz-setting-row' }, el('span', { textContent: v.name }), input(v, n)))),
    warnings && el('p', { className: 'nz-alert nz-alert-warning status', textContent: warnings }),
    el('div', { className: 'actions' }, button('primary', 'Enregistrer', null, { type: 'submit' }),
      button('ghost', mode === 'text' ? 'Revenir aux champs' : 'Modifier en texte', keep(mode === 'text' ? 'shown' : 'text'))),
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

  const version = el('section', { className: 'nz-panel stack' });
  const github = el('section', { className: 'nz-panel stack' });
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
    mountPage({ narrow: true }, el('header', { className: 'nz-workspace-heading' }, el('h1', { textContent: `Vigie est passée sur le port ${s.port}` })),
      el('section', { className: 'nz-panel stack' }, el('p', { textContent: 'Avec un tunnel SSH, ferme-le puis rouvre-le ainsi :' }),
        el('pre', { className: 'nz-log', textContent: `ssh -L ${s.port}:localhost:${s.port} utilisateur@serveur` }), el('a', { className: 'link', href: url, textContent: `Ouvrir ${url}` })));
  });

  const drawGithub = (text, bad) => {
    const status = el('p', { className: `status ${bad ? 'error' : 'secondary'}`, textContent: text ?? '' });
    status.setAttribute('role', 'status');
    const act = (label, kind, fn) => button(kind, label, async () => {
      status.textContent = 'Un instant…'; status.className = 'status secondary';
      try { const [t, b] = await fn() ?? []; drawGithub(t, b); } catch (e) { drawGithub(e.message, true); }
    });
    github.replaceChildren(
      el('div', {}, el('h2', { textContent: 'Accès à GitHub' }), el('div', { className: 'secondary', textContent: s.publicKey
        ? 'Ajoute cette clé publique dans GitHub : Settings, SSH and GPG keys, New SSH key. Puis teste la connexion.'
        : "Vigie utilise la clé SSH de l'utilisateur du serveur. Si le test échoue, crée une clé réservée à Vigie." })),
      s.publicKey ? el('pre', { className: 'nz-log', textContent: s.publicKey }) : '',
      el('div', { className: 'actions' },
        act('Tester la connexion', 'secondary', async () => { const r = await call('POST', '/api/settings/test'); return [r.message, !r.ok]; }),
        s.publicKey ? [
          act('Copier la clé', 'secondary', async () => { await navigator.clipboard.writeText(s.publicKey); return ['Clé copiée.']; }),
          act('Supprimer la clé', 'danger', async () => {
            if (!await confirmRemoval('Supprimer la clé de Vigie ?', "Vigie reprendra la clé SSH de l'utilisateur du serveur. Pense à retirer aussi la clé dans GitHub.", 'Supprimer')) return [''];
            s = await call('DELETE', '/api/settings/key');
          }),
        ] : act('Créer une clé', 'secondary', async () => { s = await call('POST', '/api/settings/key'); })),
      status);
  };
  drawGithub();
  drawVersion(version);

  mountPage({ narrow: true }, pageTitle(el('h1', { textContent: 'Réglages' })), el('div', { className: 'nz-workspace-stack' }, version, general, github));
}

async function drawVersion(box) {
  const head = (text) => el('div', {}, el('h2', { textContent: 'Version de Vigie' }), el('div', { className: 'secondary', textContent: text }));
  box.replaceChildren(head("Recherche d'une nouvelle version…"));
  let v;
  try { v = await call('GET', '/api/settings/update'); } catch (e) { v = { supported: true, error: e.message }; }
  if (!v.supported) return box.replaceChildren(head('Mise à jour possible seulement sur une Vigie installée avec install.sh. Ici, utilise git pull.'));
  const status = el('p', { className: 'status error', textContent: v.error ?? '' });
  status.setAttribute('role', 'alert');
  const install = button('primary', 'Mettre à jour Vigie', async () => {
    install.disabled = true;
    install.textContent = 'Vérification de la nouvelle version…';
    status.textContent = '';
    try {
      const { sha } = await call('POST', '/api/settings/update');
      moved = true; // arrête l'actualisation pendant le redémarrage
      install.textContent = 'Redémarrage de Vigie…';
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const next = await call('GET', '/api/settings/update').catch(() => null);
        if (next?.sha === sha) return location.reload();
      }
      throw new Error("Vigie n'a pas redémarré. Sur le serveur, reviens en arrière avec : bash /opt/vigie/previous/rollback.sh");
    } catch (e) { status.textContent = e.message; }
    install.disabled = false;
    install.textContent = 'Mettre à jour Vigie';
  });
  box.replaceChildren(
    head(v.sha ? `Version installée : ${short(v.sha)}. ${v.available ? `Nouvelle version sur ${v.branch} : ${short(v.latest)}.` : v.error ? '' : 'Elle est à jour.'}` : ''),
    v.available ? el('div', { className: 'actions' }, install, v.changes && linkButton('secondary', 'Voir les changements', v.changes, { target: '_blank', rel: 'noreferrer' })) : '',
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
  selected = null;
  drawn = {};
  toast('');
  page.scrollTo(0, 0);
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
    mountPage({ narrow: true }, heroSection({ owl: 'pause', title: 'Vigie est injoignable',
      text: ['Rouvre ton tunnel SSH vers le port ', el('strong', { textContent: location.port || '80' }), '.', el('br'), 'La reconnexion est automatique.'] },
    button('secondary', 'Réessayer', () => refresh().catch(() => {}))));
  });
}
navigator.serviceWorker?.register('/sw.js').catch(() => {}); // seulement pour l'écran « injoignable »
route = readRoute();
tick();
