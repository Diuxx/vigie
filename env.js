// Fichier .env d'un projet : lecture masquée par défaut, création depuis un modèle, écriture prudente.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const run = promisify(execFile);
const TEMPLATES = ['.env.example', '.env.exemple', '.env.sample', '.env.dist'];
const MAX = 64 * 1024;
const fail = (status, m) => { throw Object.assign(new Error(m), { status }); };

const names = (text) => [...new Set([...text.matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=/gm)].map((m) => m[1]))];
const template = (dir) => TEMPLATES.find((f) => fs.existsSync(path.join(dir, f))) ?? null;

// L'empreinte repère un .env modifié sur le serveur pendant qu'on l'édite ici.
const hash = (text) => text === null ? null : createHash('sha256').update(text).digest('hex');

function read(file) {
  if (!fs.existsSync(file)) return null;
  if (fs.statSync(file).size > MAX) fail(413, `${path.basename(file)} est trop gros pour être ouvert ici.`);
  return fs.readFileSync(file, 'utf8');
}

export const envMissing = (dir) => fs.existsSync(path.join(dir, '.git')) && !fs.existsSync(path.join(dir, '.env')) && !!template(dir);

export async function readEnv(dir, reveal) {
  if (!fs.existsSync(path.join(dir, '.git'))) fail(409, `${dir} n'est pas encore cloné. Lance d'abord un déploiement.`);
  const current = read(path.join(dir, '.env'));
  const model = template(dir);
  const modelText = model && read(path.join(dir, model));
  const have = names(current ?? '');
  return {
    exists: current !== null,
    version: hash(current),
    names: have,
    template: model,
    missing: current === null || !model ? [] : names(modelText).filter((n) => !have.includes(n)),
    ignored: await run('git', ['check-ignore', '-q', '.env'], { cwd: dir }).then(() => true, () => false),
    // Les valeurs ne partent que sur demande. Le modèle est déjà public dans le dépôt.
    ...(reveal ? { content: current ?? modelText ?? '' } : {}),
  };
}

export function writeEnv(dir, input, backup) {
  if (!fs.existsSync(path.join(dir, '.git'))) fail(409, `${dir} n'est pas encore cloné. Lance d'abord un déploiement.`);
  if (typeof input.content !== 'string' || input.content.includes('\0')) fail(400, 'Contenu invalide.');
  if (Buffer.byteLength(input.content) > MAX) fail(413, 'Le fichier est trop gros.');
  const link = path.join(dir, '.env');
  const file = fs.existsSync(link) ? fs.realpathSync(link) : link;
  const current = read(file);
  if (hash(current) !== (input.version ?? null))
    fail(409, "Le .env a changé sur le serveur depuis son ouverture. Rien n'a été enregistré : ferme cette fenêtre et rouvre-la.");
  let mode = 0o600;
  if (current !== null) {
    mode = fs.statSync(file).mode & 0o777;
    fs.mkdirSync(path.dirname(backup), { recursive: true, mode: 0o700 });
    fs.writeFileSync(backup, current, { mode: 0o600 });
  }
  const text = input.content === '' || input.content.endsWith('\n') ? input.content : input.content + '\n';
  const tmp = `${file}.vigie-tmp`;
  try {
    fs.writeFileSync(tmp, text, { mode, flag: 'wx' });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, file);
  } catch (e) {
    if (e.code !== 'EEXIST') fs.rmSync(tmp, { force: true });
    fail(500, `Écriture du .env impossible (${e.code}).`);
  }
}
