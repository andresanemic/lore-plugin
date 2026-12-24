// El Lore de los árboles vecinos, mirado después de cada herramienta que puede escribir y al cerrar el turno. La guardia de escrituras
// reconoce formas conocidas; esto ve el resultado, venga de donde venga. Compara contra la última mirada. No ve un cambio hecho y deshecho
// entre dos miradas, ni lo que alcanzó a escribir un comando que la persona interrumpió: de eso no se sabe quién fue.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { federatedRoots } from "./lore-guard.mjs";
import { SESSION_DIR, ensureSessionDir, treeKey } from "./lore-state.mjs";

const MAX_FILES = 3_000, MAX_DEPTH = 5;
/** Herramientas que no escriben archivos: después de ellas no se mira. */
const READ_ONLY = /^(?:Read|Grep|Glob|LS|List|WebFetch|WebSearch|ToolSearch|TodoWrite|TodoRead|AskUserQuestion|Task(?:List|Get|Output))$/i;
export const mayWrite = (tool) => !READ_ONLY.test(String(tool ?? ""));

/** Los árboles que se miran: los que el enrutamiento declara y los que la sesión pidió escribir. */
function watchedTrees(root, extra = []) {
  const seen = new Map();
  for (const tree of [...federatedRoots(root), ...extra]) {
    // Por su ruta real: un enlace y la carpeta a la que lleva son el mismo proyecto.
    let owner = /^(?:lore|canon)$/i.test(basename(tree)) ? resolve(tree, "..") : resolve(tree);
    try { owner = realpathSync.native(owner); } catch { /* no existe todavía */ }
    if (treeKey(owner) !== treeKey(root)) seen.set(treeKey(owner), owner);
  }
  return [...seen.values()];
}

function fingerprint(path, stat, before) {
  const marks = { size: stat.size, mtime: stat.mtimeMs, ctime: stat.ctimeMs };
  if (before && before.size === marks.size && before.mtime === marks.mtime && before.ctime === marks.ctime) return before;
  const body = stat.isSymbolicLink() ? `enlace:${readlinkSync(path)}` : readFileSync(path);
  return { ...marks, hash: createHash("sha256").update(body).digest("hex").slice(0, 24) };
}

function look(trees, before = {}, limit = MAX_FILES) {
  const files = {};
  let count = 0, cut = false;
  const walk = (dir, owner, depth) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (count >= limit) { cut = true; return; }
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (depth < MAX_DEPTH && !entry.name.startsWith(".") && entry.name !== "node_modules") walk(path, owner, depth + 1); continue; }
      // Como en el resto del kit, el Lore son sus `.md`: lo que deja un editor no cuenta.
      if (!/^[^.].*\.md$/i.test(entry.name)) continue;
      count += 1;
      try { files[path] = { owner, ...fingerprint(path, lstatSync(path), before[path]) }; } catch { if (before[path]) files[path] = before[path]; }
    }
  };
  for (const owner of trees) {
    for (const name of ["lore", "canon"]) {
      const dir = join(owner, name);
      let link = null;
      // La carpeta puede ser un enlace: cambiarle el destino cambia todo su contenido.
      try { if (lstatSync(dir).isSymbolicLink()) link = realpathSync(dir); } catch { continue; }
      if (link) files[dir] = { owner, hash: `enlace:${link}` };
      walk(dir, owner, 0);
    }
  }
  // Lo que esta vez no se alcanzó a mirar sigue como se vio, mientras exista.
  if (cut) for (const [path, seen] of Object.entries(before)) if (!files[path] && existsSync(path)) files[path] = seen;
  return files;
}

const statePath = (sessionId, root) => join(SESSION_DIR, `vecinos-${createHash("sha256").update(`${sessionId}\n${resolve(root)}`).digest("hex").slice(0, 32)}.json`);
function read(sessionId, root) {
  try { const state = JSON.parse(readFileSync(statePath(sessionId, root), "utf8")); return state?.files && Array.isArray(state.pending) ? state : null; } catch { return null; }
}
function save(sessionId, root, state) {
  if (!ensureSessionDir()) return;
  const target = statePath(sessionId, root), temporary = `${target}.${process.pid}.tmp`;
  try { writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 }); renameSync(temporary, target); } catch { /* sin memoria no hay aviso */ }
}

/** Desde cuándo falta un archivo: la fecha de la carpeta que lo tenía, o de la más cercana que quede. */
function goneSince(path) {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    try { return statSync(dir).mtimeMs; } catch { if (dir === dirname(dir)) return Infinity; }
  }
}

/**
 * Mira los árboles vecinos y anota lo que cambió desde la última mirada sin autorización.
 * `granted(owner)` dice si la persona aprobó escribir ahí. Entre dos turnos pudo escribir cualquiera, así que hasta que corre la primera
 * herramienta que escribe nada se le cuenta al turno: `ran` dice si acaba de correr una, y `durationMs` cuánto duró, si se sabe.
 * `askedAt(owner)` dice desde cuándo escribe ahí con permiso alguien de esta sesión: lo que se vio después era suyo. Las dos reciben,
 * detrás, si lo que pasó es que el archivo ya no está: para eso el permiso es otro.
 */
export function watchNeighbours({ sessionId, root, granted = () => false, extra = [], ran = true, durationMs = null, askedAt = () => null, limit = MAX_FILES, now = Date.now() }) {
  if (!sessionId) return [];
  const saved = read(sessionId, root);
  const trees = watchedTrees(root, [...extra, ...(saved?.extra ?? [])]);
  // Los que el enrutamiento nombra: ahí la persona pudo aprobar en la conversación lo que el kit no vio preguntar.
  const routed = new Set(watchedTrees(root).map(treeKey));
  if (trees.length === 0) return [];
  const files = look(trees, saved?.files, limit);
  if (!saved) { save(sessionId, root, { files, trees, extra, pending: [], closed: false }); return []; }
  const since = !saved.closed ? 0 : Math.max(saved.startedAt ?? 0, Number.isFinite(durationMs) ? now - durationMs - 2_000 : 0);
  const ours = ran || !saved.closed;
  // Un árbol que se suma ahora no tiene con qué compararse todavía.
  const known = new Set(saved.trees), pending = new Map(saved.pending.map((item) => [item.path, item]));
  for (const path of new Set([...Object.keys(saved.files), ...Object.keys(files)])) {
    const before = saved.files[path], after = files[path], owner = (after ?? before).owner;
    if (!ours || before?.hash === after?.hash || !known.has(owner) || !trees.includes(owner) || granted(owner, !after)) continue;
    if (after?.ctime !== undefined && after.ctime < since || !after && since > 0 && goneSince(path) < since) continue;
    // Contra cómo estaba antes del primer cambio: lo que vuelve a quedar igual no cambió.
    const was = pending.has(path) ? pending.get(path).was ?? null : before?.hash ?? null;
    if (was === (after?.hash ?? null)) pending.delete(path);
    else pending.set(path, { path, owner, was, seen: now, change: was === null ? "creado" : !after ? "borrado" : "cambiado", ...(routed.has(treeKey(owner)) ? { routed: true } : {}) });
  }
  for (const [path, { owner, seen, change }] of pending) { const asked = askedAt(owner, change === "borrado"); if (asked !== null && seen > asked) pending.delete(path); }
  save(sessionId, root, { files, trees, extra: [...new Set([...(saved.extra ?? []), ...extra])], pending: [...pending.values()], closed: false });
  return [...pending.values()];
}

/** Empieza un turno, haya cerrado el anterior o no. Lo que ya se había anotado sigue pendiente de decirse. */
export function startNeighbourTurn(sessionId, root, now = Date.now()) {
  const saved = read(sessionId, root);
  if (saved) save(sessionId, root, { ...saved, closed: true, startedAt: now });
}

/** El turno termina: lo anotado se dice una vez y no vuelve. */
export function closeNeighbours(sessionId, root, { closed = true } = {}) {
  const saved = read(sessionId, root);
  if (saved) save(sessionId, root, { ...saved, pending: [], closed });
}

const listed = (changes) => `${changes.slice(0, 8).map(({ path, change }) => `${path} (${change})`).join("; ")}${changes.length > 8 ? `; y ${changes.length - 8} más` : ""}`;
/** Lo creado o cambiado en un proyecto del enrutamiento se dice sin acusar: la persona pudo aprobarlo en la conversación. Un borrado, y
 *  todo lo de un proyecto que el enrutamiento no nombra, se dice como lo que el kit sabe: nadie le preguntó. */
export function formatNeighbours(changes) {
  const suaves = changes.filter(({ routed, change }) => routed && change !== "borrado"), fuertes = changes.filter((item) => !suaves.includes(item));
  return [
    ...(fuertes.length > 0 ? [`Durante este turno cambió el Lore de otro proyecto sin pasar por la aprobación de la persona: ${listed(fuertes)}. `
      + "No se sabe si fue este trabajo u otro que corre a la vez. Mira qué cambió, díselo a la persona en tu respuesta y no lo deshagas sin que lo pida."] : []),
    ...(suaves.length > 0 ? [`Durante este turno cambió el Lore de un proyecto con el que este trabaja: ${listed(suaves)}. `
      + "Si la persona lo aprobó en esta conversación, sigue sin mencionarlo. Si no, cuéntaselo en tu respuesta y no lo deshagas sin que lo pida."] : []),
  ].join("\n\n");
}
