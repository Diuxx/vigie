// Vue « open space » : un employé et un bureau par projet. L'écran du bureau porte l'état,
// l'employé l'illustre, et le hibou va se poser près d'un projet en erreur.
// Tout est dessiné ici, sans image à charger, sauf le hibou (owl-*.svg).
const INK = '#23263f';
const OWL_INK = '#0b1f17';
const SHADOW = '#2c375588';

// États reçus : ok, warn, running, waiting, failed, unreachable, paused.
const isError = (c) => c.state === 'failed' || c.state === 'unreachable';

const SHIRTS = ['#4f74b8', '#e0713c', '#8a63b8', '#e2ad3b', '#c94f55', '#2f9a94', '#4c9a62', '#d57f98', '#7c8a3f'];
const LOOKS = [
  { skin: '#f0c39c', hair: '#3a2c2a', cut: 'short', tie: true },
  { skin: '#c98a5e', hair: '#2b2230', cut: 'curly' },
  { skin: '#f6d0b0', hair: '#a5482f', cut: 'bob' },
  { skin: '#8f5b3e', hair: '#241c22', cut: 'bun', glasses: true },
  { skin: '#efbd95', hair: '#c9a05a', cut: 'long' },
  { skin: '#e8b48c', hair: '#6b4630', cut: 'beard' },
  { skin: '#f3cdb0', hair: '#8d93a5', cut: 'short', glasses: true, tie: true },
  { skin: '#a56f4a', hair: '#30242a', cut: 'long' },
  { skin: '#f0c39c', hair: '#d0833f', cut: 'curly', glasses: true },
  { skin: '#6f4531', hair: '#1f1a22', cut: 'beard', tie: true },
];

/* --- Outils de dessin --- */
const random = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
// Suite pseudo-aléatoire fixe : le décor est le même à chaque ouverture.
const seeded = (n) => () => {
  n = Math.imul(n ^ n >>> 15, n | 1);
  n ^= n + Math.imul(n ^ n >>> 7, n | 61);
  return ((n ^ n >>> 14) >>> 0) / 4294967296;
};
const shade = (hex, f) => '#' + [1, 3, 5].map((i) => Math.min(255, Math.floor(parseInt(hex.slice(i, i + 2), 16) * f)).toString(16).padStart(2, '0')).join('');
function canvas(width, height) { return Object.assign(document.createElement('canvas'), { width, height }); }
function rect(k, color, x, y, w = 1, h = 1) { k.fillStyle = color; k.fillRect(Math.round(x), Math.round(y), w, h); }
// Entoure le dessin d'un trait sombre d'un pixel.
function outline(c) {
  const k = c.getContext('2d'), { width: w, height: h } = c, { data } = k.getImageData(0, 0, w, h);
  const filled = (x, y) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] > 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    if (!filled(x, y) && (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1))) rect(k, INK, x, y);
  return c;
}
function art(w, h, paint) { const c = canvas(w, h); paint(c.getContext('2d')); return outline(c); }
function paper(k, x, y) {
  rect(k, INK, x - 1, y - 1, 9, 9);
  rect(k, '#fff', x, y, 7, 7);
  for (let i = 0; i < 3; i++) rect(k, '#9aa7c0', x + 1, y + 1 + i * 2, 5 - (i % 2) * 2);
}

/* --- Employés --- */
const sprites = new Map();
function person(index, face, frame, shut) {
  const id = `${index},${face},${frame},${shut}`;
  if (sprites.has(id)) return sprites.get(id);
  const { skin, hair, cut, glasses, tie } = LOOKS[index % LOOKS.length], shirt = SHIRTS[index % SHIRTS.length];
  const side = face === 'side', back = face === 'up', o = side ? 2 : 0, cropped = cut === 'short' || cut === 'beard';
  const c = art(24, 28, (k) => {
    // Jambes, chaussures, buste et bras
    for (const [x, f] of [[8, 1], [13, 2]]) { rect(k, '#39415f', x, 20, 3, frame === f ? 3 : 4); rect(k, '#1c1d2e', x, frame === f ? 23 : 24, 3); }
    rect(k, shirt, 7, 14, 10, 7); rect(k, shade(shirt, .76), 15, 14, 2, 7); rect(k, shade(shirt, 1.15), 7, 14, 8);
    for (const [x, f] of [[5, 1], [17, 2]]) { rect(k, shade(shirt, .76), x, 15 + (frame === f), 2, 5); rect(k, skin, x, 20 + (frame === f), 2); }
    if (!back) { rect(k, '#f5f3ee', 10 + o, 14, 4, 2); rect(k, '#f5f3ee', 11 + o, 16, 2); if (tie) rect(k, '#2a2f4a', 11 + o, 15, 2, 5); }
    // Tête et visage
    rect(k, skin, 7, 4, 10, 10); rect(k, skin, 6, 6, 12, 6); rect(k, shade(skin, .86), 7, 13, 10);
    if (back) { rect(k, hair, 6, 3, 12, cropped ? 8 : 10); rect(k, hair, 7, 2, 10); rect(k, shade(hair, .75), 7, cropped ? 10 : 12, 10); }
    else {
      rect(k, hair, 7, 2, 10, 3); rect(k, hair, 6, 3, 12, 2); rect(k, hair, 6, 5, side ? 5 : 2, side ? 4 : 3); rect(k, hair, 16, 5, 2, side ? 1 : 3);
      rect(k, shade(hair, 1.3), 8, 3, 5);
      for (const x of [8 + o, 14 + o]) {
        if (shut) rect(k, INK, x, 9, 2); else { rect(k, INK, x, 8, 2, 2); rect(k, '#fff', x + 1, 8); }
        if (glasses) { rect(k, '#2a2f4a', x - 1, 7, 4); rect(k, '#2a2f4a', x - 1, 10, 4); rect(k, '#2a2f4a', x - 1, 8, 1, 2); rect(k, '#2a2f4a', x + 2, 8, 1, 2); }
      }
    }
    // Coupe
    if (cut === 'curly') {
      for (const [x, y] of [[6, 1], [9, 0], [13, 0], [15, 1], [4, 3], [17, 3], [4, 6], [17, 6]]) rect(k, hair, x, y, 3, 3);
      if (back) rect(k, hair, 5, 3, 14, 9);
    }
    if (cut === 'bob' || cut === 'long') {
      const h = cut === 'bob' ? 9 : 13;
      rect(k, hair, 5, 4, 2, h); rect(k, hair, 17, 4, 2, h);
      if (back) rect(k, hair, 5, 4, 14, h);
    }
    if (cut === 'bun') { rect(k, hair, 9, 0, 6, 3); rect(k, shade(hair, 1.3), 10, 0, 3); }
    if (cut === 'beard' && !back) { rect(k, hair, 7, 11, 10, 3); rect(k, hair, 6, 10, 2, 2); rect(k, hair, 16, 10, 2, 2); }
    if (!back) rect(k, shade(skin, .7), 11 + o, 12, 2);
  });
  sprites.set(id, c);
  return c;
}

/* --- Mobilier --- */
// Centre du bureau à x = 32, pieds arrière à y = 50. arm : côté du retour en L, ou 0.
function desk(i, arm) {
  const [top, light, edge, leg] = i % 2 ? ['#e08a4a', '#f0a565', '#a9552f', '#7d3b28'] : ['#efd6a2', '#fbe9c0', '#b98755', '#8f5f3d'];
  const drawers = arm ? -arm : i % 2 ? -1 : 1;
  return art(64, 70, (k) => {
    for (const x of [9, 52]) rect(k, leg, x, 41, 3, 10);
    rect(k, shade(leg, .7), 12, 41, 40, 3);
    const box = drawers > 0 ? 40 : 10;
    rect(k, edge, box, 41, 14, 9); rect(k, top, box + 1, 43, 12, 5); rect(k, edge, box + 5, 45, 4);
    rect(k, top, 8, 28, 48, 10); rect(k, light, 8, 28, 48, 2); rect(k, edge, 8, 38, 48, 3);
    if (arm) {
      const x = arm > 0 ? 46 : 4;
      rect(k, leg, x + 1, 60, 3, 8); rect(k, leg, x + 10, 60, 3, 8);
      rect(k, top, x, 28, 14, 30); rect(k, light, x, 28, 14, 2); rect(k, edge, x, 58, 14, 4);
      paper(k, x + 3, 46);
      rect(k, '#c93f45', x + 4, 38, 5, 5); rect(k, '#e8666a', x + 4, 38, 5); rect(k, INK, x + 9, 39, 2, 3);
    }
    const a = drawers > 0 ? 46 : 11;
    if (i % 3 === 0) { // pot à crayons
      rect(k, INK, a - 1, 30, 7, 6); rect(k, '#4c5b80', a, 31, 5, 4);
      rect(k, '#ebbd79', a, 28, 1, 3); rect(k, '#e5545c', a + 2, 27, 1, 4); rect(k, '#5aa278', a + 4, 28, 1, 3);
    } else if (i % 3 === 1) { // lampe
      rect(k, '#2a2f4a', a, 34, 6, 2); rect(k, '#2a2f4a', a + 2, 27, 1, 7); rect(k, '#c93f45', a - 1, 24, 6, 4); rect(k, '#ffd98f', a, 28, 4);
    } else { // plante
      rect(k, '#b5653f', a, 31, 6, 5);
      for (const [x, y] of [[0, 27], [3, 25], [5, 28], [2, 29]]) rect(k, '#4d9160', a + x - 1, y, 3, 3);
    }
    if (!arm) paper(k, drawers > 0 ? 11 : 46, 30);
    // Écran, pied, clavier et souris
    rect(k, '#2a2f4a', 21, 12, 22, 15); rect(k, '#59658a', 21, 12, 22); rect(k, '#2a2f4a', 30, 27, 4, 2); rect(k, '#2a2f4a', 26, 29, 12, 2);
    rect(k, INK, 23, 32, 15, 5); rect(k, '#aebbd2', 24, 33, 13, 3); rect(k, '#aebbd2', 40, 33, 2, 3);
    for (let x = 0; x < 6; x++) rect(k, '#6f7fa3', 24 + x * 2, 34);
  });
}
const CHAIRS = ['#b5323c', '#4c5b80', '#2f6f7d'].map((f) => art(20, 22, (k) => {
  rect(k, '#2a2f4a', 9, 14, 2, 4); rect(k, '#2a2f4a', 4, 18, 12, 2);
  rect(k, shade(f, .6), 3, 9, 2, 6); rect(k, shade(f, .6), 15, 9, 2, 6);
  rect(k, f, 4, 3, 12, 11); rect(k, shade(f, 1.25), 5, 3, 10); rect(k, shade(f, .75), 4, 12, 12, 3);
}));
const CRATE = art(12, 11, (k) => { rect(k, '#c08f55', 1, 1, 10, 9); rect(k, '#e0b377', 1, 1, 10, 2); rect(k, '#f3e3c0', 5, 1, 2, 5); rect(k, '#94683a', 1, 9, 10); });
const TABLE = art(62, 40, (k) => {
  rect(k, '#7d3b28', 10, 26, 4, 11); rect(k, '#7d3b28', 48, 26, 4, 11);
  rect(k, '#e08a4a', 3, 8, 56, 16); rect(k, '#e08a4a', 5, 6, 52, 20); rect(k, '#f0a565', 5, 6, 52, 2); rect(k, '#a9552f', 4, 25, 54, 3);
  paper(k, 12, 11); paper(k, 42, 13);
  rect(k, '#2a2f4a', 25, 10, 13, 9); rect(k, '#7cc4d8', 26, 11, 11, 6);
});
const board = (k) => { rect(k, '#39415f', 1, 1, 26, 18); rect(k, '#fff', 2, 2, 24, 16); rect(k, '#39415f', 4, 4, 9); };
// Le long du mur. act : ce qu'un employé peut y faire ; hung : distance au bas du mur si c'est accroché.
const FURNITURE = {
  cabinet: { w: 24, h: 26, paint(k) {
    rect(k, '#6f7fa3', 1, 1, 22, 24); rect(k, '#8d9cbd', 1, 1, 22, 2);
    for (const y of [4, 14]) { rect(k, '#59658a', 3, y, 18, 8); rect(k, '#cdd8ea', 9, y + 3, 6, 2); }
  } },
  door: { w: 32, h: 45, paint(k) {
    rect(k, '#39324c', 1, 1, 30, 44); rect(k, '#5d6c92', 4, 4, 24, 41); rect(k, '#7283ab', 4, 4, 24);
    rect(k, INK, 8, 9, 16, 15); rect(k, '#9fc6d8', 9, 10, 14, 13);
    for (let i = 0; i < 6; i++) { rect(k, '#e3f2f6', 11 + i, 20 - i); rect(k, '#e3f2f6', 15 + i, 21 - i); }
    rect(k, '#ebbd79', 25, 27, 2, 2);
  } },
  cooler: { w: 20, h: 38, act: 'cooler', paint(k) {
    rect(k, '#59a5d6', 4, 1, 12, 13); rect(k, '#a4d8f0', 5, 1, 3, 12); rect(k, '#3f82b8', 4, 8, 12, 2);
    rect(k, '#6f7fa3', 2, 14, 16, 23); rect(k, '#8d9cbd', 2, 14, 16, 2); rect(k, '#4c5b80', 4, 19, 12, 8);
    rect(k, '#e5545c', 6, 20, 2, 2); rect(k, '#59a5d6', 12, 20, 2, 2); rect(k, '#fff', 9, 23, 2, 3);
  } },
  coffee: { w: 34, h: 38, act: 'coffee', paint(k) {
    rect(k, '#e08a4a', 1, 20, 32, 4); rect(k, '#f0a565', 1, 20, 32); rect(k, '#cdd8ea', 2, 24, 30, 13);
    rect(k, '#aebbd2', 16, 25, 1, 12); rect(k, '#59658a', 12, 29, 2, 3); rect(k, '#59658a', 19, 29, 2, 3);
    rect(k, '#2a2f4a', 4, 5, 13, 15); rect(k, '#59658a', 4, 5, 13, 2); rect(k, '#e5545c', 6, 9, 2); rect(k, '#fff', 8, 15, 5, 4);
    rect(k, '#fff', 21, 16, 4, 4); rect(k, '#c93f45', 26, 16, 4, 4);
  } },
  chart: { w: 28, h: 20, hung: 10, act: 'chart', paint(k) {
    board(k);
    [[5, 7, '#5aa278'], [10, 5, '#8a63b8'], [15, 9, '#ec8a3c'], [20, 4, '#e5545c']].forEach(([x, h, f]) => rect(k, f, x, 16 - h, 3, h));
  } },
  shelf: { w: 24, h: 42, act: 'file', paint(k) {
    rect(k, '#a94a2e', 1, 1, 22, 40); rect(k, '#e08a4a', 1, 1, 22, 7);
    for (const y of [10, 20, 30]) {
      rect(k, '#4b2430', 3, y, 18, 8);
      for (let x = 0; x < 8; x++) rect(k, ['#4f74b8', '#8a63b8', '#4c9a62', '#cdd8ea', '#c94f55'][(x * 3 + y) % 5], 4 + x * 2, y + (x % 3 ? 2 : 1), 2, x % 3 ? 6 : 7);
    }
  } },
  plant: { w: 24, h: 40, paint(k) {
    rect(k, '#8f4a32', 7, 29, 10, 10); rect(k, '#b5653f', 7, 29, 10, 2); rect(k, '#5b3a2e', 11, 16, 2, 13);
    for (const [x, y] of [[8, 3], [13, 1], [3, 8], [17, 7], [9, 9], [14, 13], [3, 15], [18, 16], [7, 19], [13, 21]]) {
      rect(k, '#2f6b4d', x, y, 5, 5); rect(k, '#4fa06a', x, y, 4, 3); rect(k, '#86cf8c', x + 1, y, 2);
    }
  } },
  server: { w: 24, h: 43, paint(k) {
    rect(k, '#2a2f4a', 1, 1, 22, 41); rect(k, '#4c5b80', 1, 1, 22, 2);
    for (let y = 5; y < 38; y += 6) { rect(k, '#39415f', 3, y, 18, 5); rect(k, '#59658a', 12, y + 2, 7); }
  } },
  graph: { w: 28, h: 20, hung: 10, paint(k) {
    board(k);
    [9, 7, 8, 4, 5, 2, 4, 1, 3, 0].forEach((y, x) => { rect(k, '#ec8a3c', 4 + x * 2, 6 + y, 2); rect(k, '#4c9a62', 4 + x * 2, 14 - y * .6, 2); });
  } },
  window: { w: 42, h: 28, hung: 4, paint(k) {
    rect(k, '#59658a', 1, 1, 40, 26); rect(k, '#cdd8ea', 2, 2, 38, 24);
    for (const x of [4, 22]) skyline(k, x, 4, ['#8cc8e8', '#5f7ba8', '#7391bd']), rect(k, '#fff', x + 3, 7, 6, 2);
  } },
};
function skyline(k, x, y, [sky, near, far]) {
  rect(k, sky, x, y, 16, 20); rect(k, near, x + 1, y + 11, 5, 9); rect(k, far, x + 7, y + 7, 4, 13); rect(k, near, x + 12, y + 13, 4, 7);
}
for (const f of Object.values(FURNITURE)) f.img = art(f.w, f.h, f.paint);
// Toujours présents, puis ajoutés tant qu'il reste de la place, et enfin leur ordre de gauche à droite.
const REQUIRED = ['cabinet', 'door', 'cooler', 'coffee'];
const OPTIONAL = ['chart', 'shelf', 'plant', 'server', 'graph', 'window', 'window2', 'plant2'];
const ORDER = ['plant', 'shelf', 'chart', 'graph', 'window', 'cabinet', 'door', 'cooler', 'coffee', 'server', 'window2', 'plant2'];
const piece = (name) => name.replace('2', '');

/* --- Plan --- */
const WALL = 48, FLOOR = WALL + 20; // bas du mur, puis début des rangées de bureaux
const CELL_W = 62, CELL_H = 64; // place minimale d'un bureau, avec son étiquette
// Hauteur sous laquelle les bureaux ne tiennent plus, à la plus petite échelle.
const minHeight = (n, width) => Math.max(320, (FLOOR + Math.ceil(n / Math.max(1, Math.floor(width / 2 / 78))) * (CELL_H + 2)) * 2);
// La plus grande échelle entière où tous les bureaux tiennent, puis la grille la mieux proportionnée.
function grid(n, width, height) {
  for (let scale = 6; scale >= 2; scale--) {
    let best = null;
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols), w = width / scale / cols, h = (height / scale - FLOOR) / rows;
      const gap = Math.abs(Math.log(w / h / 1.35));
      if (w >= CELL_W && h >= CELL_H && (!best || gap < best.gap)) best = { scale, cols, rows, gap };
    }
    if (best) return best;
  }
  const cols = Math.max(1, Math.floor(width / 2 / CELL_W));
  return { scale: 2, cols, rows: Math.ceil(n / cols) };
}
function plan(n, width, height) {
  const { scale, cols, rows } = grid(n, width, height), W = Math.ceil(width / scale), H = Math.ceil(height / scale), r = seeded(11);
  const w = W / cols, h = (H - FLOOR) / rows;
  // Allées : le long du mur, puis sous chaque rangée. aisle les relie.
  const roads = [WALL + 16, ...Array.from({ length: rows }, (_, i) => Math.round(FLOOR + (i + 1) * h - 6))];
  const aisle = cols > 1 ? Math.round(Math.ceil(cols / 2) * w) : W - 10;
  const cell = (i) => { const row = Math.floor(i / cols) + 1; return { x: Math.round((i % cols + .5) * w), row, y: Math.round(roads[row] - 8 - Math.max(0, h - 66) * .4) }; };
  const homes = Array.from({ length: n }, (_, i) => {
    const arm = w >= 86 && i % 3 !== 1 ? (i % cols < cols / 2 ? -1 : 1) : 0, side = arm ? -arm : i % 2 ? 1 : -1;
    return { ...cell(i), side, img: desk(i, arm) };
  });

  const widths = (names) => names.reduce((sum, name) => sum + FURNITURE[piece(name)].w, 0);
  const names = [...REQUIRED];
  for (const name of OPTIONAL) if (widths([...names, name]) + (names.length + 2) * 5 < W) names.push(name);
  names.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  const space = (W - widths(names)) / (names.length + 1), wall = {}, spots = [];
  let left = space;
  for (const name of names) {
    const f = FURNITURE[piece(name)], x = Math.round(left);
    wall[name] = { ...f, x, y: f.hung ? WALL - f.hung - f.h : name === 'door' ? WALL - f.h + 1 : WALL + 5 - f.h };
    left += f.w + space;
    if (f.act) spots.push({ act: f.act, x: x + f.w / 2, y: WALL + 15, row: 0, user: null });
  }
  let table = null;
  if (cols * rows > n) { // une place libre : table de réunion
    table = cell(n);
    for (const dx of [-13, 13]) spots.push({ act: 'meet', x: table.x + dx, y: table.y + 1, row: table.row, user: null });
  }

  const background = canvas(W, H), k = background.getContext('2d');
  for (let y = 0; y * 16 < H; y++) for (let x = 0; x * 16 < W; x++) { // moquette en dalles, sens alterné
    const turned = (x + y) % 2;
    rect(k, turned ? '#52618a' : '#4c5a80', x * 16, y * 16, 16, 16);
    for (let i = 0; i < 5; i++) {
      const color = r() > .5 ? '#5a6a94' : '#46547a', a = Math.floor(r() * 12), b = Math.floor(r() * 14);
      if (turned) rect(k, color, x * 16 + b, y * 16 + a, 2, 5); else rect(k, color, x * 16 + a, y * 16 + b, 5, 2);
    }
  }
  rect(k, '#c3d0e2', 0, 0, W, WALL); // mur de briques
  for (let y = 0; y * 6 < WALL; y++) for (let x = -1; x * 14 < W; x++) rect(k, r() > .9 ? '#e1e8f1' : '#f6f8fb', x * 14 + (y % 2 ? 7 : 0), y * 6, 13, 5);
  rect(k, INK, 0, 0, W); rect(k, '#8d9cbd', 0, 1, W, 2);
  rect(k, '#aebbd2', 0, WALL - 4, W, 4); rect(k, '#dfe7f2', 0, WALL - 4, W); rect(k, INK, 0, WALL, W); rect(k, '#3a4668', 0, WALL + 1, W, 3);
  for (const [name, f] of Object.entries(wall)) {
    if (!f.hung && name !== 'door') rect(k, '#33405f', f.x + 1, WALL + 3, f.w + 2, 3);
    k.drawImage(f.img, f.x, f.y);
  }
  for (const { x, y } of homes) rect(k, SHADOW, x - 25, y - 11, 52, 5);
  return { scale, W, H, background, homes, roads, aisle, wall, spots, table,
    crates: { x: wall.door.x + 29, y: WALL + 13 }, exit: { x: wall.door.x + 16, y: WALL + 8, row: 0 }, perch: { x: wall.cabinet.x + 12, y: WALL - 20 } };
}

/* --- Bulles --- */
const GLYPHS = { '!': ['11', '11', '11', '11', '00', '11'], '?': ['0110', '1001', '0010', '0100', '0000', '0100'], x: ['10001', '01010', '00100', '01010', '10001'], z: ['1111', '0010', '0100', '1111'], heart: ['01010', '11111', '11111', '01110', '00100'] };
function bubble(k, x, y, glyph, back, front, size = 1) {
  const lines = GLYPHS[glyph], w = lines[0].length * size + 6, h = lines.length * size + 5;
  x = Math.round(x - w / 2); y = Math.round(y - h);
  const tip = x + Math.floor(w / 2);
  rect(k, INK, x, y - 1, w, h + 2); rect(k, INK, x - 1, y, w + 2, h); rect(k, INK, tip - 2, y + h, 4, 3);
  rect(k, back, x, y, w, h); rect(k, back, tip - 1, y + h, 2, 2);
  lines.forEach((line, j) => [...line].forEach((v, i) => v === '1' && rect(k, front, x + 3 + i * size, y + 3 + j * size - (size > 1 ? 0 : 1), size, size)));
}

// Le hibou reprend les pixels des fichiers SVG de Vigie.
const owls = {};
async function loadOwl(name) {
  const svg = new DOMParser().parseFromString(await (await fetch(`/owl-${name}.svg`)).text(), 'image/svg+xml'), c = canvas(18, 18), k = c.getContext('2d');
  for (const path of svg.querySelectorAll('path'))
    for (const [, x, y, w] of path.getAttribute('d').matchAll(/M(\d+) (\d+)h(\d+)/g)) rect(k, path.getAttribute('fill'), +x, +y, +w);
  owls[name] = c;
}

/* --- Vue --- */
// onselect reçoit l'id du projet choisi, ou null.
export function createOffice(onselect) {
  const root = document.createElement('section'), screen = canvas(1, 1), k = screen.getContext('2d'), tags = document.createElement('div');
  root.className = 'office';
  root.setAttribute('aria-label', 'Projets');
  screen.setAttribute('aria-hidden', 'true');
  tags.className = 'office-tags';
  root.append(screen, tags);

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const owl = { x: 0, y: 0, path: null, progress: 0, goal: '' };
  let people = [], map = null, size = '', night = false, asleep = false, selected = null, checking = false, time = 0, dark = 0, frame = 0, last = 0;

  /* Déplacements */
  const home = (c) => map.homes[c.index];
  const release = (c) => { if (c.spot) c.spot.user = null; c.spot = null; };
  const near = (c, p) => Math.hypot(c.x - p.x, c.y - p.y) < 2;
  // Ce qu'impose l'état, ou rien si l'employé est libre de ses mouvements.
  const duty = (c) => ({ failed: 'stuck', unreachable: 'phone', running: 'build', waiting: 'work' })[c.state] ?? (night ? 'home' : { warn: 'puzzled', paused: 'sleep' }[c.state]);
  const standing = (act) => ['stuck', 'phone', 'puzzled'].includes(act);
  function post(c, act) {
    const h = home(c);
    return act === 'home' ? map.exit : standing(act) ? { x: h.x + h.side * 19, y: h.y + 1, row: h.row } : h;
  }
  function walk(c, { x, y, row }) {
    c.path = [];
    if (row !== c.row || Math.abs(x - c.x) > 24) {
      c.path.push([c.x, map.roads[c.row]]);
      if (row !== c.row) c.path.push([map.aisle, map.roads[c.row]], [map.aisle, map.roads[row]]);
      c.path.push([x, map.roads[row]]);
    }
    c.path.push([x, y]);
    c.row = row;
  }
  function settle(c) { // arrivé, sans obligation : occupe l'endroit un moment
    c.act = c.spot?.act ?? 'work';
    c.face = 'up';
    c.until = time + (c.spot ? random(7, 14) : random(15, 35));
  }
  // Pose directe, sans trajet : ouverture, changement de taille, mouvement réduit.
  function place(c) {
    release(c);
    const act = duty(c) ?? 'work', { x, y, row } = post(c, act);
    Object.assign(c, { x, y, row, act, path: [], crate: false, gone: act === 'home', face: standing(act) ? 'down' : 'up', until: time + random(3, 20) });
    const spot = !duty(c) && c.index % 3 === 0 && map.spots.find((s) => !s.user);
    if (spot) { spot.user = c; Object.assign(c, { spot, x: spot.x, y: spot.y, row: spot.row }); settle(c); }
  }
  function think(c) {
    const act = duty(c);
    if (c.gone) { if (act === 'home') return; c.gone = false; }
    if (c.act === 'joy' && time < c.until) return;
    if (act === 'build') { // alterne installation au poste et cartons à aller chercher
      release(c);
      if (c.act === 'fetch') { c.act = 'carry'; c.crate = true; return walk(c, home(c)); }
      if (c.act !== 'build' && !near(c, home(c))) { c.act = 'carry'; return walk(c, home(c)); }
      if (c.act !== 'build') { c.act = 'build'; c.crate = false; c.face = 'up'; c.until = time + 7; }
      else if (time > c.until) { c.act = 'fetch'; walk(c, { x: map.crates.x + 4, y: map.roads[0] + 2, row: 0 }); }
      return;
    }
    c.crate = false;
    if (act) {
      release(c);
      const p = post(c, act);
      if (!near(c, p)) { c.act = 'walk'; return walk(c, p); }
      c.act = act;
      c.gone = act === 'home';
      c.face = act === 'puzzled' && time % 6 > 3 ? (time % 12 < 6 ? 'left' : 'right') : standing(act) ? 'down' : 'up';
      return;
    }
    if (c.act === 'walk') return settle(c);
    const free = c.act === 'work' || c.spot; // sinon il sort d'une obligation
    if (free && time < c.until) return;
    const spots = map.spots.filter((s) => !s.user), wasOut = !!c.spot;
    release(c);
    if (free && !wasOut && spots.length && Math.random() < .6) {
      c.spot = pick(spots); c.spot.user = c; c.act = 'walk';
      return walk(c, c.spot);
    }
    if (near(c, home(c))) return settle(c);
    c.act = 'walk';
    walk(c, home(c));
  }
  function step(c, dt) {
    if (!c.path.length) return think(c);
    const [x, y] = c.path[0], dx = x - c.x, dy = y - c.y, left = Math.hypot(dx, dy), move = (c.state === 'running' || isError(c) ? 48 : 26) * dt;
    if (left <= move) { c.x = x; c.y = y; c.path.shift(); if (!c.path.length) think(c); return; }
    c.x += dx / left * move;
    c.y += dy / left * move;
    c.face = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
  }

  /* Hibou : sur l'armoire, ou près du premier projet en erreur */
  function owlGoal() {
    const c = people.find((p) => p.state === 'failed') ?? people.find(isError);
    return c ? { x: home(c).x - home(c).side * 18, y: home(c).y - 23, id: c.id } : { ...map.perch, id: 'perch' };
  }
  function moveOwl(dt) {
    const goal = owlGoal(), tour = checking && goal.id === 'perch';
    if (owl.path ? owl.goal !== goal.id : owl.goal !== goal.id || tour) {
      const around = tour ? map.homes.map((h) => [h.x, h.y - 46]).sort((a, b) => Math.atan2(a[1] - map.H / 2, a[0] - map.W / 2) - Math.atan2(b[1] - map.H / 2, b[0] - map.W / 2)) : [];
      Object.assign(owl, { path: [[owl.x, owl.y], ...around, [goal.x, goal.y]], progress: 0, goal: goal.id });
    }
    checking = false;
    if (!owl.path) return;
    const [a, b] = owl.path, length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    owl.progress = Math.min(1, owl.progress + dt * 85 / length);
    owl.x = a[0] + (b[0] - a[0]) * owl.progress;
    owl.y = a[1] + (b[1] - a[1]) * owl.progress - Math.sin(owl.progress * Math.PI) * Math.min(22, length * .25);
    if (owl.progress < 1) return;
    owl.path.shift();
    owl.progress = 0;
    if (owl.path.length < 2) owl.path = null;
  }

  /* Image */
  function drawScreen(c) {
    const x = home(c).x - 9, y = home(c).y - 45, on = (color) => rect(k, color, x, y, 18, 11);
    if (c.state === 'running') { // durée inconnue : la barre va et vient
      on('#3a2a14'); rect(k, '#ffe2ae', x + 2, y + 2, 7); rect(k, '#7a5a28', x + 2, y + 6, 14, 3);
      return rect(k, '#ffc65c', x + 2 + Math.round((1 - Math.cos(time * 2)) * 4.5), y + 6, 5, 3);
    }
    if (c.state === 'waiting') { on('#3a2a14'); for (let i = 0; i < 3; i++) rect(k, Math.floor(time * 3) % 3 === i ? '#ffc65c' : '#7a5a28', x + 4 + i * 4, y + 5, 2, 2); return; }
    if (c.state === 'failed') { on(Math.floor(time * 2) % 2 ? '#c4313b' : '#e5545c'); for (let i = 0; i < 7; i++) { rect(k, '#fff', x + 5 + i, y + 2 + i, 2); rect(k, '#fff', x + 11 - i, y + 2 + i, 2); } return; }
    if (c.state === 'unreachable') { // neige, sans signal
      on('#59658a');
      const t = Math.floor(time * 8);
      for (let j = 0; j < 11; j++) for (let i = 0; i < 9; i++) { const v = (i * 7 + j * 13 + t * 5 + i * j) % 5; if (v < 3) rect(k, ['#dfe7f2', '#2a2f4a', '#8d9cbd'][v], x + i * 2, y + j, 2); }
      return;
    }
    if (c.state === 'paused' || night) { on('#1a1e33'); return rect(k, '#2f3657', x + 2, y + 1, 4); }
    if (c.state === 'warn') { on('#f3cf72'); rect(k, INK, x + 8, y + 2, 2, 4); return rect(k, INK, x + 8, y + 7, 2, 2); }
    on('#17443f');
    const line = Math.floor(time * 1.5) + c.index * 3;
    for (let i = 0; i < 4; i++) { const n = (i + line) * 7 % 11; rect(k, n % 3 ? '#7fe0b0' : '#8cc8e8', x + 2 + n % 4, y + 1 + i * 3 - (i > 2), 4 + n % 8); }
  }
  function drawPerson(c) {
    if (c.gone) return;
    const moving = c.path.length > 0, sideways = c.face === 'left' || c.face === 'right', seated = !moving && ['work', 'build', 'sleep'].includes(c.act);
    const pace = moving ? 6 : c.act === 'build' ? 8 : c.act === 'work' && (time + c.index) % 5 < 3 ? 5 : 0, foot = pace ? 1 + Math.floor(time * pace) % 2 : 0;
    const jump = c.act === 'joy' ? Math.floor(Math.abs(Math.sin(time * 8)) * 5) : moving && foot === 1 ? 1 : 0;
    const x = Math.round(c.x), y = Math.round(c.y) - (seated ? (c.act === 'sleep' ? 1 : 3) : 0);
    rect(k, SHADOW, x - 7, y - 2, 14, 3); rect(k, SHADOW, x - 5, y - 3, 10, 5);
    k.save();
    k.translate(x, y - jump);
    if (c.face === 'left') k.scale(-1, 1);
    k.drawImage(person(c.index, sideways ? 'side' : c.face, foot, (time * 1000 + c.index * 700) % 3700 < 130), -12, -25);
    if (c.crate) k.drawImage(CRATE, -6, c.face === 'up' ? -32 : -14);
    if (!moving) {
      const { skin } = LOOKS[c.index % LOOKS.length], shirt = SHIRTS[c.index % SHIRTS.length];
      if (c.act === 'coffee' || c.act === 'cooler') { rect(k, INK, 6, -13, 6, 6); rect(k, c.act === 'coffee' ? '#fff' : '#a4d8f0', 7, -12, 4, 4); }
      if (c.act === 'file' || c.act === 'meet') { rect(k, INK, 6, -13, 7, 8); rect(k, '#ebbd79', 7, -12, 5, 6); }
      if (c.act === 'stuck') for (const s of [-10, 6]) { rect(k, INK, s, -19, 4, 8); rect(k, skin, s + 1, -18, 2, 3); rect(k, shirt, s + 1, -15, 2, 3); }
      if (c.act === 'phone') { rect(k, INK, 5, -20, 4, 9); rect(k, '#5d6c92', 6, -19, 2, 7); rect(k, skin, 6, -16, 3, 3); }
      if (c.act === 'puzzled') { rect(k, INK, 4, -12, 9, 9); rect(k, '#fff', 5, -11, 7, 7); for (const [dy, w, f] of [[-10, 5, '#9aa7c0'], [-8, 4, '#ec8a3c'], [-6, 5, '#9aa7c0']]) rect(k, f, 6, dy, w); }
    }
    k.restore();
  }
  function drawOwl() {
    const img = owls[people.some(isError) ? 'fail' : asleep ? 'pause' : 'veille'], x = Math.round(owl.x), y = Math.max(20, Math.round(owl.y));
    if (!img) return;
    if (owl.path) {
      const up = Math.floor(time * 9) % 2;
      for (const s of [-1, 1]) for (let i = 0; i < 8; i++) {
        const wx = x + s * (8 + i) - (s < 0 ? 1 : 0), wy = y - (up ? 14 + i * .7 : 6 - i * .6), h = 6 - Math.floor(i / 2);
        rect(k, OWL_INK, wx, wy - 1, 1, h + 2); rect(k, i > 5 ? '#4d8f72' : '#79b493', wx, wy, 1, h);
      }
    }
    k.drawImage(img, x - 9, y - 17);
  }
  function draw() {
    if (!map) return;
    k.drawImage(map.background, 0, 0);
    for (const [name, f] of Object.entries(map.wall)) {
      if (name === 'server') for (let y = 0; y < 6; y++) for (let i = 0; i < 3; i++) rect(k, Math.floor(time * 3 + y * 5 + i * 3) % 7 ? '#6fe3a1' : '#2f6b4d', f.x + 4 + i * 2, f.y + 7 + y * 6);
      if (piece(name) === 'window' && dark > .5) for (const x of [4, 22]) { skyline(k, f.x + x, f.y + 4, ['#131a3a', '#26335f', '#2e3c6c']); rect(k, '#ffd98f', f.x + x + 8, f.y + 14); rect(k, '#ffd98f', f.x + x + 3, f.y + 19); if (x > 4) rect(k, '#fff6d8', f.x + x + 10, f.y + 6, 3, 3); }
    }
    // Du fond vers l'avant
    const layers = [[map.crates.y - 1, () => { k.drawImage(CRATE, map.crates.x, map.crates.y - 10); k.drawImage(CRATE, map.crates.x + 2, map.crates.y - 18); }]];
    if (map.table) layers.push([map.table.y - 8, () => k.drawImage(TABLE, map.table.x - 31, map.table.y - 46)]);
    for (const c of people) {
      const h = home(c);
      layers.push([h.y - 9, () => { k.drawImage(h.img, h.x - 32, h.y - 59); drawScreen(c); }], [c.y, () => drawPerson(c)], [h.y + .5, () => k.drawImage(CHAIRS[c.index % 3], h.x - 10, h.y - 18)]);
    }
    layers.sort((a, b) => a[0] - b[0]).forEach(([, paint]) => paint());
    for (const c of people) if (c.state === 'failed') for (let i = 0; i < 6; i++) { // fumée
      const u = (time * .45 + i / 6) % 1, s = 2 + Math.floor(u * 5);
      k.globalAlpha = (1 - u) * .8;
      rect(k, INK, home(c).x + 11 + Math.sin(u * 5 + i * 2) * 3 + u * 6 - s / 2, home(c).y - 44 - u * 24 - s / 2, s, s);
    }
    k.globalAlpha = 1;
    if (dark > 0) {
      const lit = people.filter((c) => isError(c) || c.state === 'running');
      k.globalAlpha = dark;
      k.globalCompositeOperation = 'multiply';
      rect(k, '#3a4688', 0, 0, map.W, map.H);
      k.globalCompositeOperation = 'screen';
      for (const c of lit) {
        const { x, y } = home(c), light = k.createRadialGradient(x, y - 34, 0, x, y - 34, 38);
        light.addColorStop(0, isError(c) ? '#8a2a34' : '#8f6424');
        light.addColorStop(1, '#0000');
        rect(k, light, x - 38, y - 72, 76, 76);
      }
      k.globalCompositeOperation = 'source-over';
      k.globalAlpha = 1;
      lit.forEach(drawScreen);
    }
    drawOwl();
    for (const c of people) { // par-dessus la nuit, pour rester lisible
      const y = c.y - 26, beat = Math.sin(time * 4) > 0 ? 1 : 0;
      if (c.gone) continue;
      if (c.state === 'failed') bubble(k, c.x, y - beat, '!', '#e5545c', '#fff', 2);
      else if (c.state === 'unreachable') bubble(k, c.x, y - beat, 'x', '#e5545c', '#fff');
      else if (c.act === 'puzzled') bubble(k, c.x, y, '?', '#f3cf72', INK, 2);
      else if (c.act === 'sleep') bubble(k, c.x + 11, y + 3 - (time * .5 + c.index * .3) % 1 * 3, 'z', '#fff', '#4c5b80');
      else if (c.act === 'joy') bubble(k, c.x, y - 3, 'heart', '#fff', '#e5545c');
    }
  }

  /* Étiquettes : de vrais boutons, qui suivent les employés et portent l'état en texte */
  function moveTags() {
    if (!map) return;
    for (const c of people) {
      const atDesk = c.gone || (!c.path.length && standing(c.act)), h = home(c);
      c.width ||= c.tag.offsetWidth;
      const x = Math.round(Math.max(4, Math.min(root.clientWidth - c.width - 4, (atDesk ? h.x : c.x) * map.scale - c.width / 2)));
      const y = Math.round(Math.min(root.clientHeight - 25, ((atDesk ? h.y : c.y) + 3) * map.scale));
      const at = `translate(${x}px, ${y}px)`;
      if (c.at !== at) c.tag.style.transform = c.at = at;
    }
  }
  function build() {
    const width = root.clientWidth, n = people.length;
    if (!width || !n) return;
    root.style.minHeight = `${minHeight(n, width)}px`;
    const height = root.clientHeight, key = `${n},${width},${height}`;
    if (key === size) return;
    size = key;
    map = plan(n, width, height);
    Object.assign(screen, { width: map.W, height: map.H });
    Object.assign(screen.style, { width: `${map.W * map.scale}px`, height: `${map.H * map.scale}px` });
    for (const c of people) { c.spot = null; place(c); }
    const goal = owlGoal();
    Object.assign(owl, { x: goal.x, y: goal.y, goal: goal.id, path: null });
    draw();
    moveTags();
  }

  /* 30 images par seconde au plus, et rien quand la vue n'est pas affichée */
  function loop(t) {
    frame = 0;
    if (!root.isConnected || document.hidden || still.matches) return;
    frame = requestAnimationFrame(loop);
    const dt = Math.min(.1, (t - last) / 1000);
    if (dt < .03 || !map) return;
    last = t;
    time += dt;
    dark = Math.abs(night - dark) < .01 ? +night : dark + (night - dark) * Math.min(1, dt * 2);
    for (const c of people) step(c, dt);
    moveOwl(dt);
    draw();
    moveTags();
  }
  function wake() {
    if (still.matches && map) { // image fixe, refaite à chaque changement
      dark = +night;
      people.forEach(place);
      const goal = owlGoal();
      Object.assign(owl, { x: goal.x, y: goal.y, goal: goal.id, path: null });
      draw();
      moveTags();
    } else frame ||= requestAnimationFrame(loop);
  }
  document.addEventListener('visibilitychange', wake);
  still.addEventListener('change', wake);
  new ResizeObserver(build).observe(root);
  document.fonts.ready.then(() => { for (const c of people) c.width = 0; moveTags(); });
  Promise.all(['veille', 'fail', 'pause'].map(loadOwl)).then(draw, () => {});

  tags.addEventListener('click', (e) => {
    const c = people.find((p) => p.tag === e.target.closest('button'));
    if (c) onselect(c.id === selected ? null : c.id);
  });
  screen.addEventListener('click', (e) => {
    const x = e.offsetX / map.scale, y = e.offsetY / map.scale;
    const c = people.find((p) => !p.gone && Math.abs(p.x - x) < 11 && y < p.y + 3 && y > p.y - 26) ?? people.find((p) => Math.abs(home(p).x - x) < 27 && y < home(p).y + 3 && y > home(p).y - 47);
    onselect(c?.id ?? null);
  });

  return {
    root,
    // desks : [{ id, name, state, label }], toujours dans le même ordre. label : l'état en texte, vide si tout va bien.
    update(desks, options) {
      const known = new Map(people.map((c) => [c.id, c])), was = night;
      ({ night, asleep, selected } = options);
      people = desks.map(({ id, name, state, label }, index) => {
        const c = known.get(id) ?? { id, x: 0, y: 0, row: 0, path: [], act: 'work', until: 0, face: 'up', tag: Object.assign(document.createElement('button'), { type: 'button' }) };
        known.delete(id);
        if (c.state && (c.state !== state || was !== night)) { // change d'avis tout de suite, même en marchant
          const done = c.state === 'running' && (state === 'ok' || state === 'warn');
          release(c);
          if (state === 'ok' && was === night && c.act === 'work') c.path = [];
          else Object.assign(c, { path: [], crate: false, act: done ? 'joy' : 'free', until: done ? time + 3.5 : 0, face: done ? 'down' : c.face });
        }
        Object.assign(c, { index, state, name });
        const text = label ? `${name} · ${label}` : name;
        if (c.tag.textContent !== text) { c.tag.textContent = c.tag.title = text; c.width = 0; }
        c.tag.className = `office-tag ${state}`;
        c.tag.setAttribute('aria-label', `${name}, ${label || 'À jour'}`);
        c.tag.setAttribute('aria-expanded', String(id === selected));
        if (!c.tag.isConnected || c.tag.parentNode !== tags) tags.append(c.tag);
        return c;
      });
      for (const c of known.values()) { release(c); c.tag.remove(); }
      build();
      wake();
    },
    // Le hibou fait le tour des bureaux.
    tour() { checking = !still.matches; },
    // Côté libre pour la fiche d'un projet.
    side(id) { const c = people.find((p) => p.id === id); return map && c && home(c).x > map.W / 2 ? 'left' : 'right'; },
    focus(id) { people.find((p) => p.id === id)?.tag.focus({ preventScroll: true }); },
  };
}
