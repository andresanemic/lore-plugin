// Estado del Lore de un árbol, por contenido — Lore Plugin.
//
// El único piso común que tienen los dos hosts y todos los usuarios es el sistema
// de archivos. No `git` (no es requisito del kit, y hay árboles de Lore sin él),
// no el transcript (invisible a las escrituras por script), no lo que el agente
// diga haber corrido (una frase no es un hecho).
//
// Se usa desde la guardia de Codex y desde los subcomandos locales de `lore-plugin mycelium`.

import { createHash, randomInt, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync, realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";

// El Lore de un árbol: los `.md` de su `lore/` y su `canon/`, con subcarpetas, y los nombres
// distintivos de criterio sueltos en la raíz. FASES/PHASES es estado y nunca entra.
const LORE_DIRS = /^(lore|canon)$/i;
export const PROJECT_DIRS = /^(proyectos|projects)$/i;
export const LORE_FILE = /^(principios|principles|identidad|identity|enrutamiento|routing)\.md$/i;
export const PHASE_FILE = /^(FASES|PHASES)\.md$/i;

// Una copia de un Lore no es el Lore del árbol que la contiene: por eso no se recorre el árbol
// entero, y un clon o una carpeta de operaciones no entra, se llame como se llame. Dentro de lo
// que sí se recorre se saltan los directorios de dependencias, artefactos, datos de prueba y respaldos.
const SKIP = new Set([
  "node_modules", ".git", ".venv", "venv", "dist", "build", "coverage",
  ".next", "__pycache__",
  "fixtures", "__fixtures__", "test-fixtures",
  "_backup", "backup", "backups", ".backup",
]);

const MAX_DEPTH = 6;
const MAX_BYTES = 2_000_000;

export const RECEIPT = ".lore-mycelium";

// El receipt distingue entre escaneo estructural (bodies/federated) y escaneo completo
// (cada pista con su paso). El cierre de MYCELIUM no se da por hecho tras correr solo
// los escaneos estructurales: el receipt registra qué tipo de escaneo se hizo.
// `bootstrap` es el recibo que deja la apertura de una sesión en un árbol sin recibo: nadie barrió. Solo lo escriben los hooks.
export const SWEEP_TYPES = ["bootstrap", "structural", "full"];
export const SWEEP_TYPE_DEFAULT = "structural";

// Quién aprobó el estado: `asked`, el host le hizo la pregunta a la persona y el comando corrió; `none`, nadie. Ninguna bandera
// del comando produce `asked`.

// Cambia cuando cambia qué archivos cuentan: una base de sesión de otro alcance no se compara con esta.
export const LORE_SCOPE = 2;

/** El Lore de `root`; si es un área, también el de cada carpeta directa de `proyectos/` o `projects/`. */
export function loreFiles(root, { maxDepth = MAX_DEPTH } = {}) {
  const found = [];
  const leer = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const carpeta = (e) => e.isDirectory() && !SKIP.has(e.name);
  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    for (const e of leer(dir)) {
      if (carpeta(e)) walk(join(dir, e.name), depth + 1);
      else if (e.isFile() && /\.md$/i.test(e.name) && !PHASE_FILE.test(e.name)) found.push(join(dir, e.name));
    }
  };
  const propio = (dir, entries) => {
    for (const e of entries) {
      if (carpeta(e) && LORE_DIRS.test(e.name)) walk(join(dir, e.name), 1);
      else if (e.isFile() && LORE_FILE.test(e.name)) found.push(join(dir, e.name));
    }
  };
  const entries = leer(root);
  propio(root, entries);
  for (const area of entries.filter((e) => carpeta(e) && PROJECT_DIRS.test(e.name))) {
    for (const proyecto of leer(join(root, area.name)).filter(carpeta)) propio(join(root, area.name, proyecto.name), leer(join(root, area.name, proyecto.name)));
  }
  return found.sort();
}

function normalizedBody(file) {
  return readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

function loreBodies(files) {
  const bodies = new Map();
  for (const file of files) {
    try {
      if (statSync(file).size <= MAX_BYTES) bodies.set(file, normalizedBody(file));
    } catch {}
  }
  return bodies;
}

function digestBodies(root, files, bodies) {
  const h = createHash("sha256");
  for (const file of files) {
    const body = bodies.get(file);
    if (body === undefined) continue;
    h.update(relative(root, file).split(sep).join("/"));
    h.update("\0");
    h.update(createHash("sha256").update(body).digest("hex"));
    h.update("\n");
  }
  return h.digest("hex");
}

// Digest por CONTENIDO, no por mtime: tocar un archivo sin cambiarlo no cuenta,
// y el mismo árbol da el mismo digest en otra máquina.
export function digest(root) {
  const files = loreFiles(root);
  return digestBodies(root, files, loreBodies(files));
}

const CONTRACTS = ["CLAUDE.md", "AGENTS.md"];
const BLOCK = /<!--\s*lore:always-on\s*-->([\s\S]*?)<!--\s*\/lore:always-on\s*-->/;

function contractText(root, name) {
  try { return readFileSync(join(root, name), "utf8").replace(/^\uFEFF/, ""); } catch { return null; }
}

/**
 * El contrato del árbol: `contract` es el archivo que el host carga y `source` el archivo del que se lee el bloque.
 * Difieren cuando el contrato es un puntero: una sola línea, sin bloque, que nombra el otro contrato de su carpeta.
 * `both`: hay dos contratos completos; un contrato con su puntero al lado no son dos.
 */
export function resolveContract(root) {
  const present = CONTRACTS.filter((name) => existsSync(join(root, name)));
  if (!present.length) return null;
  const pointsTo = (name) => {
    const text = contractText(root, name)?.trim() ?? "";
    const other = CONTRACTS.find((item) => item !== name);
    return text && !text.includes("\n") && !BLOCK.test(text) && text.includes(other) ? other : null;
  };
  const [contract] = present;
  const target = pointsTo(contract);
  return {
    contract,
    source: target && present.includes(target) ? target : contract,
    pointer: target !== null,
    both: present.length === 2 && present.every((name) => pointsTo(name) === null),
  };
}

function alwaysOnFiles(root) {
  const contrato = resolveContract(root);
  if (!contrato) return [];

  const scope = BLOCK.exec(contractText(root, contrato.source) ?? "")?.[1];
  if (!scope) return [];

  const found = new Set();
  for (const match of scope.matchAll(/`([^`]+)`/g)) {
    const pointer = match[1].trim();
    const segments = pointer.split(/[/\\]+/);
    if (isAbsolute(pointer)
      || !pointer.toLowerCase().endsWith(".md")
      || !segments.some((part) => /^(lore|canon)$/i.test(part))
      || /^(FASES|PHASES)\.md$/i.test(basename(pointer))) continue;

    const file = resolve(root, pointer);
    try {
      if (statSync(file).isFile()) found.add(file);
    } catch {}
  }
  return [...found];
}

export function snapshot(root) {
  const files = loreFiles(root);
  const bodies = loreBodies(files);
  return {
    digest: digestBodies(root, files, bodies),
    fileCount: files.length,
    alwaysOnBytes: alwaysOnFiles(root).reduce((sum, file) =>
      sum + Buffer.byteLength(bodies.get(file) ?? normalizedBody(file)), 0),
  };
}

export function readReceipt(root) {
  try {
    const raw = readFileSync(join(root, RECEIPT), "utf8").trim();
    if (/^[0-9a-f]{64}$/.test(raw)) {
      return { version: 1, digest: raw, alwaysOnBytes: null };
    }
    const receipt = JSON.parse(raw);
    if (receipt?.version !== 2
      || !/^[0-9a-f]{64}$/.test(receipt.digest)
      || !Number.isInteger(receipt.alwaysOnBytes)
      || receipt.alwaysOnBytes < 0) return null;

    const state = {
      version: 2,
      digest: receipt.digest,
      alwaysOnBytes: receipt.alwaysOnBytes,
      sweepType: SWEEP_TYPES.includes(receipt.sweepType) ? receipt.sweepType : SWEEP_TYPE_DEFAULT,
      approval: receipt.approval === "asked" ? "asked" : "none",
    };
    // El pool solo aparece si está: un recibo sin Anuncio y uno con el pool en
    // cero no son el mismo hecho, y la clave ausente es la que dice «nunca hubo».
    const announce = readAnnounce(receipt.announce);
    if (announce) state.announce = announce;
    return state;
  } catch {
    return null;
  }
}

export function writeReceipt(root, state = snapshot(root)) {
  if (!state
    || !/^[0-9a-f]{64}$/.test(state.digest)
    || !Number.isInteger(state.alwaysOnBytes)
    || state.alwaysOnBytes < 0) {
    throw new TypeError("Invalid Lore snapshot");
  }

  const sweepType = SWEEP_TYPES.includes(state.sweepType) ? state.sweepType : SWEEP_TYPE_DEFAULT;

  const receipt = {
    version: 2,
    digest: state.digest,
    alwaysOnBytes: state.alwaysOnBytes,
    sweepType,
    approval: state.approval === "asked" ? "asked" : "none",
  };
  // El pool del Anuncio sobrevive al barrido. Sin esto se borraría en cada
  // recibo, que es lo mismo que no llevar estado: el pool nunca se agotaría.
  // Un barrido completo sobre un Lore que cambió sí lo repone: es la única vuelta, y sin ella tres anuncios eran para siempre.
  const previous = readReceipt(root);
  const refills = sweepType === "full" && previous !== null && (previous.announce?.since ?? previous.digest) !== state.digest;
  const carried = state.announce ?? (refills ? undefined : previous?.announce);
  if (carried) receipt.announce = carried;
  const target = join(root, RECEIPT);
  const temporary = join(root, `${RECEIPT}.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, `${JSON.stringify(receipt)}\n`, { flag: "wx" });
    renameSync(temporary, target);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
  return receipt;
}

// --- pool del «Anuncio de proceso» (2.4.8) ----------------------------------
//
// El Anuncio es prosa que el agente emite, y el kit no lo escribe ni lo dispara:
// lo único que aporta acá es la ECUALIZACIÓN, para que la orientación no se
// vuelva ceremonia. Estado: un entero y un timestamp, dentro del recibo que ya
// existe. Ningún artefacto nuevo, y `mycelium bodies` sigue siendo de solo lectura.
//
// Tres límites, declarados en vez de insinuados — que es la propiedad de 2.4.8:
//
//   1. El pool se agota **por árbol**, no por sesión. «Nunca dos por sesión» no
//      es mecánico acá: el CLI no tiene `sessionId` —solo lo tiene el hook de
//      `SessionStart`— así que esa mitad vive como instrucción escrita en
//      `use-lore` y nada la verifica.
//   2. Sin recibo v2 no hay reclamo. Escribir uno desde este camino metería en el
//      árbol un digest que ningún barrido aceptó: exactamente la evidencia falsa
//      que esta versión vino a sacar. Un árbol sin barrido registrado no ecualiza.
//   3. El timestamp se guarda y no se lee. Es dato para juzgar su uso —¿tres
//      anuncios en un día o en un mes?—, no una ventana que caduque sola.

export const ANNOUNCE_POOL = 3;

function readAnnounce(value) {
  return Number.isInteger(value?.used) && value.used >= 0
    && Number.isInteger(value?.last) && value.last >= 0
    ? { used: value.used, last: value.last, ...(/^[0-9a-f]{64}$/.test(value.since) ? { since: value.since } : {}) }
    : null;
}

export function claimAnnounce(root, { pool = ANNOUNCE_POOL, now = Date.now() } = {}) {
  const receipt = readReceipt(root);
  if (!receipt) return { granted: false, reason: "no-receipt", used: null, pool };

  if (receipt.sweepType === "bootstrap") return { granted: false, reason: "no-sweep", used: null, pool };

  const used = receipt.announce?.used ?? 0;
  if (used >= pool) return { granted: false, reason: "exhausted", used, pool };

  // `since`: el Lore sobre el que empezó este presupuesto. Un barrido estructural anotado entre medio no borra que cambió.
  writeReceipt(root, { ...receipt, announce: { used: used + 1, last: now, since: receipt.announce ? receipt.announce.since ?? receipt.digest : receipt.digest } });
  return { granted: true, reason: "claimed", used: used + 1, pool };
}

// --- base de sesión: el guard no evalúa hasta que el Lore cambia EN la sesión -
//
// El recibo `.lore-mycelium` dice qué estado de Lore quedó aceptado la última vez.
// Compararlo contra el árbol en el arranque hace que una sesión recién abierta
// intervenga por deuda que no es de ella: nadie revisa si algo está roto en el
// primer segundo, se empieza a trabajar. La base de sesión corrige eso —
// `SessionStart` la fija en silencio, y el guard solo evalúa cuando el digest
// actual se aparta de ella, es decir cuando ESTA sesión tocó el Lore.
//
// Vive en el tmp del sistema, no en el árbol: es efímera por sesión y no debe
// ensuciar el repo ni viajar en `git add`. Falla abierta en todo — si el tmp no
// está disponible, el guard trata la sesión como sin base y arma en el próximo
// cambio, nunca en el arranque.

export const SESSION_DIR = join(tmpdir(), "lore-plugin-sessions");

// La memoria de sesión vive en el tmp del sistema, y `mkdirSync(..., { mode })` solo(mode) en el
// momento de crear: un directorio plantado antes conservaba su modo, y uno que fuera un enlace
// se seguía como si fuera el del kit. Aquí se comprueba el directorio cada vez que se va a
// escribir: si es un enlace no se sigue, y si el modo abre el grupo o el resto se corrige.
// Devuelve el directorio, o `null` cuando no se puede usar (el callers ya falla abierto).
export const ensureSessionDir = () => sesionPrivada();
function sesionPrivada() {
  try {
    mkdirSync(SESSION_DIR, { recursive: true, mode: 0o700 });
  } catch {
    return null;
  }
  try {
    const st = lstatSync(SESSION_DIR);
    if (st.isSymbolicLink()) return null;
    if ((st.mode & 0o077) !== 0) chmodSync(SESSION_DIR, 0o700);
    return SESSION_DIR;
  } catch {
    return null;
  }
}

function sessionBaselinePath(sessionId, root) {
  const key = createHash("sha256")
    .update(`${sessionId ?? "no-session"}\0${resolve(root)}`)
    .digest("hex");
  return join(SESSION_DIR, `${key}.json`);
}

// La base guarda la firma completa del Lore al abrir la sesión —digest de
// contenido y `alwaysOnBytes`—, porque el guard evalúa las dos cosas: un cambio
// de contenido y una expansión material del bloque siempre-activo. Una expansión
// se hace editando el contrato (`CLAUDE.md`), que no es archivo de Lore y no
// mueve el digest; sin `alwaysOnBytes` en la base, esa expansión quedaría muda.

export function readSessionBaseline(sessionId, root) {
  try {
    const raw = readFileSync(sessionBaselinePath(sessionId, root), "utf8");
    const parsed = JSON.parse(raw);
    return parsed?.scope === LORE_SCOPE && /^[0-9a-f]{64}$/.test(parsed.digest)
      && Number.isInteger(parsed?.alwaysOnBytes) && parsed.alwaysOnBytes >= 0
      ? { digest: parsed.digest, alwaysOnBytes: parsed.alwaysOnBytes }
      : null;
  } catch {
    return null;
  }
}

export function writeSessionBaseline(sessionId, root, state) {
  if (!state
    || !/^[0-9a-f]{64}$/.test(state.digest)
    || !Number.isInteger(state.alwaysOnBytes)
    || state.alwaysOnBytes < 0) return;
  try {
    if (!sesionPrivada()) return;
    const target = sessionBaselinePath(sessionId, root);
    const temporary = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporary,
      `${JSON.stringify({ digest: state.digest, alwaysOnBytes: state.alwaysOnBytes, scope: LORE_SCOPE })}\n`,
      { mode: 0o600, flag: "wx" });
    renameSync(temporary, target);
  } catch {
    /* tmp no disponible: el guard arma en el próximo cambio, no en el arranque */
  }
}

// «Ya intervine por este estado del Lore en esta sesión»: lo comparten la intervención tras la herramienta y la del cierre del turno.
function interventionPath(sessionId, root, state) {
  const key = createHash("sha256").update(`intervencion\0${sessionId ?? "no-session"}\0${resolve(root)}\0${state.digest}\0${state.alwaysOnBytes}`).digest("hex");
  return join(SESSION_DIR, `${key}.dicho`);
}

export function wasIntervened(sessionId, root, state) { return existsSync(interventionPath(sessionId, root, state)); }

/** Deja la marca. Devuelve falso si no se pudo: quien fuera a bloquear no bloquea, porque lo repetiría en cada turno. */
export function markIntervened(sessionId, root, state) {
  try {
    if (!sesionPrivada()) return false;
    writeFileSync(interventionPath(sessionId, root, state), "", { mode: 0o600 });
    return true;
  } catch { return false; }
}

// Raíz donde abrió la sesión, indexada solo por session_id: la jurisdicción se ancla
// ahí y no en el cwd, que en Claude Code sigue al `cd` del shell (NC-A-1, 2026-09-20).
// La persona aprueba una vez por turno y por proyecto. Haber preguntado no es un sí: el permiso empieza cuando la escritura que el host
// consultó se ejecutó, y termina con el turno. Cada subagente tiene el suyo, y ninguno pasa al mensaje siguiente de la persona, haya
// cerrado el turno o lo haya interrumpido.
const GRANT_MS = 30 * 60 * 1000;
const turnStartPath = (sessionId) => join(SESSION_DIR, `turno-${createHash("sha256").update(sessionId).digest("hex").slice(0, 32)}.json`);
export function noteTurnStart(sessionId, now = Date.now()) {
  if (!sessionId || !sesionPrivada()) return;
  try { writeFileSync(turnStartPath(sessionId), JSON.stringify({ at: now }), { mode: 0o600 }); } catch { /* queda el tope de tiempo */ }
}
function turnStart(sessionId) {
  try { const { at } = JSON.parse(readFileSync(turnStartPath(sessionId), "utf8")); return Number.isFinite(at) ? at : 0; } catch { return 0; }
}
function writeGrantPath(sessionId, agentId) {
  const key = createHash("sha256").update(`${sessionId}\n${agentId ?? ""}`).digest("hex").slice(0, 32);
  return join(SESSION_DIR, `escribe-${key}.json`);
}
function readGrants(sessionId, agentId, now) {
  try {
    const { pending = [], granted = [] } = JSON.parse(readFileSync(writeGrantPath(sessionId, agentId), "utf8"));
    const desde = turnStart(sessionId), vigente = ({ at }) => Number.isFinite(at) && at >= desde && now - at >= 0 && now - at < GRANT_MS;
    // Lo preguntado espera a que su llamada termine aunque entretanto llegue otro mensaje: el sí ya se dio.
    return { pending: pending.filter(({ at }) => Number.isFinite(at) && now - at >= 0 && now - at < GRANT_MS), granted: granted.filter(vigente) };
  } catch { return { pending: [], granted: [] }; }
}
function saveGrants(sessionId, agentId, grants) {
  if (!sesionPrivada()) return;
  try { writeFileSync(writeGrantPath(sessionId, agentId), JSON.stringify(grants), { mode: 0o600 }); } catch { /* sin marca se vuelve a preguntar */ }
}
/** Dos rutas del mismo árbol dan la misma clave, aunque una pase por un enlace o cambie mayúsculas en Windows. */
export function treeKey(path) {
  let real = resolve(path);
  try { real = realpathSync.native(real); } catch { /* no existe todavía */ }
  return process.platform === "win32" ? real.toLowerCase() : real;
}
// Dos llamadas que el agente hace a la vez llegan con menos de esto entre una y otra.
const SAME_MOMENT_MS = 1_000;
// Lo aprobado a cualquiera de la sesión. No da permiso a nadie más: sirve para no contarlo como una escritura sin aprobar.
const ANYONE = "*";
/** El host va a preguntar por esta llamada, que escribe en el Lore de estos árboles. */
/** `owners`: lo que se pregunta. `gives`: lo que concede un sí, cuando es más que lo preguntado (el de borrar también deja guardar). */
export function noteWriteAsked({ sessionId, agentId = null, toolUseId, owners, gives = owners, now = Date.now() }) {
  if (!sessionId || !toolUseId) return;
  const grants = readGrants(sessionId, agentId, now);
  saveGrants(sessionId, agentId, { ...grants, pending: [...grants.pending, { toolUseId, owners, gives, at: now }].slice(-20) });
}
/** La llamada se ejecutó: si era una de las consultadas, la persona dijo que sí. Devuelve los árboles de un sí que venía del turno anterior. */
export function confirmWriteAsked({ sessionId, agentId = null, toolUseId, now = Date.now(), asked: since = null }) {
  if (!sessionId || !toolUseId || !existsSync(writeGrantPath(sessionId, agentId))) return [];
  const grants = readGrants(sessionId, agentId, now), asked = grants.pending.find((item) => item.toolUseId === toolUseId);
  // Un sí del turno anterior cubre esa llamada, no lo que venga después.
  const current = asked && asked.at >= turnStart(sessionId);
  // Un sí de ahora aclara lo que quedó en duda antes sobre ese mismo permiso, árbol por árbol. Lo preguntado a la vez no: pudo ser un no.
  const da = asked?.gives ?? asked?.owners ?? [], claros = new Set(da.map(treeKey));
  const quedan = !asked ? [] : grants.pending.flatMap((item) => { if (item === asked) return []; if (asked.at - item.at <= SAME_MOMENT_MS) return [item]; const owners = item.owners.filter((owner) => !claros.has(treeKey(owner))); return owners.length ? [{ ...item, owners }] : []; });
  if (asked) saveGrants(sessionId, agentId, { pending: quedan, granted: [...grants.granted, ...(current ? da.map((owner) => ({ owner, at: now })) : [])] });
  if (asked && !current) return da;
  if (asked) { const all = readGrants(sessionId, ANYONE, now); saveGrants(sessionId, ANYONE, { pending: [], granted: [...all.granted, ...da.map((owner) => ({ owner, at: now, asked: since ?? asked.at }))].slice(-50) }); }
  return [];
}
/** La marca fija de la regla: vale en cualquier idioma, porque las marcas no se traducen. */
export const TRIPLET_MARK = "<!-- lore:triplet -->";
/** ¿El bloque que se carga siempre manda abrir los tres cuerpos de cada árbol vecino? Lo dice la marca, puesta en la línea de la regla, o
 *  la regla con sus palabras en español o inglés. Nunca pide cuerpos literales: un bot empaquetado sin `canon/` es legítimo. */
export function declaresTripletRule(block) {
  const text = String(block ?? "");
  if (text.split(/\r?\n/).some((line) => line.includes(TRIPLET_MARK) && /\p{L}{3}/u.test(line.replaceAll(TRIPLET_MARK, "")))) return true;
  return /tripl[eé]t/i.test(text) && /hermano|sibling|no (?:son )?ancestro|not (?:its |your )?ancestors?|no los? inyecta|never injects?|does not inject/i.test(text);
}

/** Qué dice el contrato de un bot que federa árboles vecinos sobre la regla del triplete. Sigue el puntero de una línea entre contratos.
 *  `rule`: null si no hay contrato o no es un bot federado; si no, si la declara. */
export function federatedRule(root) {
  const contrato = resolveContract(root), source = contrato && join(root, contrato.source);
  if (!contrato || !existsSync(join(root, "lore", "enrutamiento.md"))) return { source, rule: null };
  return { source, rule: declaresTripletRule(BLOCK.exec(contractText(root, contrato.source) ?? "")?.[1]) };
}

/** Desde cuándo alguien de esta sesión escribe en ese árbol con permiso, o null. */
export function writeAskedAt({ sessionId, owner, now = Date.now() }) {
  const times = sessionId ? readGrants(sessionId, ANYONE, now).granted.filter((item) => treeKey(item.owner) === treeKey(owner)).map(({ asked }) => asked) : [];
  return times.length ? Math.min(...times) : null;
}
/** El permiso vale mientras no quede sin resolver otra pregunta sobre ese árbol: si la persona dijo no a una escritura hecha a la vez, se vuelve a preguntar. */
export function writeGranted({ sessionId, agentId = null, owner, now = Date.now() }) {
  if (!sessionId) return false;
  const { pending, granted } = readGrants(sessionId, agentId, now), es = (item) => treeKey(item) === treeKey(owner);
  return granted.some((item) => es(item.owner)) && !pending.some((item) => item.at >= turnStart(sessionId) && item.owners.some(es));
}
export function endWriteGrants(sessionId, agentId = null) { for (const who of agentId === null ? [null, ANYONE] : [agentId]) try { unlinkSync(writeGrantPath(sessionId, who)); } catch { /* no había */ } }

// La constancia de que el host le preguntó a la persona antes de registrar este estado: la deja el hook, la gasta el comando, y vale diez minutos o hasta que la persona vuelve a escribir.
const RECEIPT_ASK_MS = 10 * 60 * 1000;
const receiptAskPath = (root, digest) => join(SESSION_DIR, `recibo-${createHash("sha256").update(`${resolve(root)}\n${digest}`).digest("hex").slice(0, 32)}.json`);
export function noteApprovalAsked(root, digest, now = Date.now(), sessionId = null) {
  if (!sesionPrivada()) return;
  try { writeFileSync(receiptAskPath(root, digest), JSON.stringify({ at: now, sessionId }), { mode: 0o600 }); } catch { /* sin constancia el recibo dirá que nadie aprobó */ }
}
export function takeApprovalAsked(root, digest, { now = Date.now() } = {}) {
  const path = receiptAskPath(root, digest);
  try {
    const { at, sessionId } = JSON.parse(readFileSync(path, "utf8"));
    unlinkSync(path);
    return Number.isFinite(at) && (!sessionId || at >= turnStart(sessionId)) && now - at >= 0 && now - at < RECEIPT_ASK_MS;
  } catch { return false; }
}
/** Lo que el recibo puede afirmar de este estado. La aprobación es del estado: volver a registrarlo la conserva. */
export function approvalOf(root, state) {
  const asked = takeApprovalAsked(root, state.digest), saved = readReceipt(root);
  return asked || (saved?.approval === "asked" && saved.digest === state.digest) ? "asked" : "none";
}

/** La persona ya aprobó registrar este estado y nadie lo ha gastado. */
export function approvalNoted(root, digest, now = Date.now()) {
  try {
    const { at, sessionId } = JSON.parse(readFileSync(receiptAskPath(root, digest), "utf8"));
    return Number.isFinite(at) && (!sessionId || at >= turnStart(sessionId)) && now - at >= 0 && now - at < RECEIPT_ASK_MS;
  } catch { return false; }
}

// Donde el host no deja que el kit pregunte (Codex), la acción se niega con un número, el agente pregunta en el chat y solo un mensaje
// de la persona que diga sí con ese número la habilita. El host entrega ese mensaje aparte de lo que escribe el agente.
const chatAskPath = (sessionId) => join(SESSION_DIR, `pregunta-${createHash("sha256").update(sessionId).digest("hex").slice(0, 32)}.json`);
function chatAsks(sessionId, now) {
  try { return JSON.parse(readFileSync(chatAskPath(sessionId), "utf8")).filter(({ at }) => Number.isFinite(at) && now - at >= 0 && now - at < GRANT_MS); } catch { return []; }
}
function saveChatAsks(sessionId, asks) {
  if (!sesionPrivada()) return false;
  try { writeFileSync(chatAskPath(sessionId), JSON.stringify(asks), { mode: 0o600 }); return true; } catch { return false; }
}
/** ¿Este proceso se abrió desde la terminal de un agente? Lo dicen las variables que ponen los tres hosts. */
export const fromAgentTerminal = (env = process.env) => Boolean(env.CLAUDECODE || env.CODEX_TOOL_CALL_ID || env.OPENCODE_SESSION_ID);
const helperPath = (sessionId) => join(SESSION_DIR, `ayudante-${createHash("sha256").update(sessionId).digest("hex").slice(0, 32)}.json`);
export function noteHelper(sessionId) { if (sessionId && sesionPrivada()) try { writeFileSync(helperPath(sessionId), "{}", { mode: 0o600 }); } catch { /* queda la memoria del proceso */ } }
export const isHelper = (sessionId) => Boolean(sessionId) && existsSync(helperPath(sessionId));
/** Anota lo que hay que preguntarle a la persona y devuelve su número; null si no se pudo anotar. Lo mismo pedido otra vez conserva el suyo. */
export function noteChatAsk(sessionId, { owners = [], receipt = null }, now = Date.now()) {
  if (!sessionId) return null;
  const asks = chatAsks(sessionId, now), key = JSON.stringify([owners.map(treeKey).sort(), receipt]);
  const same = asks.find((item) => item.key === key);
  // Pedirlo otra vez lo renueva: la persona puede estar leyendo recién ahora la segunda pregunta.
  if (same) return saveChatAsks(sessionId, asks.map((item) => item === same ? { ...item, at: now } : item)) ? same.code : null;
  let code;
  do { code = String(randomInt(1000, 10_000)); } while (asks.some((item) => item.code === code));
  return saveChatAsks(sessionId, [...asks, { code, key, owners, receipt, at: now }].slice(-10)) ? code : null;
}
// Aprueba el mensaje entero que solo dice el sí y el número, con cortesías. Cualquier otra cosa escrita ahí, en la misma línea o en otra
// («pero primero muéstrame el texto», una pregunta, lo que dijo el agente pegado), es lo que se escribe cuando se duda, y en duda no se escribe.
// Se lee palabra por palabra: una expresión que probara combinaciones tardaría segundos con una lista de números.
const words = (text) => new Set(text.split(" "));
// Lo que se agrega tras el número sin decir nada más. «Está» suelto no: «el 4821 ya está listo» no aprueba nada.
const CODA = /(?:^| )(?:me parece bien|(?:está|esta) bien|de acuerdo|listo|adelante|gracias)$/;
const YES = words("sí si yes apruebo approve approved"), LINK = words("el al la a los las dos tres ambos ambas número numero number n nº n° y and to both");
const BEFORE = words("adelante dale ok okay ya listo vale claro que perfecto bueno me parece está esta bien de acuerdo gracias por favor porfa please sure");
const AFTER = words("dale ok okay vale claro perfecto bueno muchas gracias por favor porfa please thanks thank you adelante hazlo go ahead sure");
const APPROVAL_MAX = 300, NOISE = /[\s,.:;!«»"'`*_()•–—\-👍👌✅✔☑🙌🙏👏💯😊🙂\u{FE0F}\u{1F3FB}-\u{1F3FF}]+/u;
/** Los números que el mensaje aprueba, o ninguno si dice algo más. */
export function approvedCodes(prompt) {
  if (prompt.length > APPROVAL_MAX) return [];
  const said = prompt.normalize("NFC").toLowerCase().split(NOISE).filter(Boolean), isCode = (word) => /^\d{4}$/.test(word);
  const first = said.findIndex((word, at) => isCode(word) || (YES.has(word) && said.slice(at + 1).some((next) => YES.has(next) || isCode(next)))), last = said.findLastIndex((word) => isCode(word) || YES.has(word));
  if (first === -1) return [];
  const body = said.slice(first, last + 1), codes = body.filter(isCode), between = new Set(["dale", "claro", "ok", "okay"]);
  let coda = said.slice(last + 1).join(" "); for (let i = 0; i < 3 && CODA.test(coda); i += 1) coda = coda.replace(CODA, "");
  // «Si el 4821 está bien», sin tilde y con el número detrás del artículo, es una condición a medias.
  if (body[0] === "si" && ["el", "al", "la"].includes(body[1]) && /(?:est[aá]|parece) bien/.test(said.slice(last + 1).join(" "))) return [];
  const clean = said.slice(0, first).every((word) => BEFORE.has(word) || LINK.has(word)) && body.every((word) => isCode(word) || YES.has(word) || LINK.has(word) || between.has(word)) && coda.split(" ").filter(Boolean).every((word) => AFTER.has(word));
  return clean && body.some((word) => YES.has(word)) ? codes : [];
}
/** ¿El texto lleva un número que la persona todavía no contestó? Un comando del agente que lo lleva se estaría contestando solo. */
export function namesChatAsk(sessionId, text, now = Date.now()) {
  if (!sessionId || typeof text !== "string" || !existsSync(chatAskPath(sessionId))) return false;
  return chatAsks(sessionId, now).some(({ code }) => new RegExp(`(?<!\\d)${code}(?!\\d)`).test(text) && /(?<![\p{L}])(?:sí|si|yes|apruebo|approved?)(?![\p{L}])/iu.test(text));
}
/** El mensaje de la persona: lo que apruebe por su número queda permitido en el turno que empieza, y el número se gasta. */
export function answerChatAsks(sessionId, prompt, now = Date.now()) {
  if (!sessionId || typeof prompt !== "string" || !existsSync(chatAskPath(sessionId))) return;
  const approved = new Set(approvedCodes(prompt));
  const asks = chatAsks(sessionId, now), said = asks.filter(({ code }) => approved.has(code));
  if (said.length === 0) return;
  saveChatAsks(sessionId, asks.filter((item) => !said.includes(item)));
  for (const { code, owners, receipt, at } of said) {
    if (owners.length) { noteWriteAsked({ sessionId, toolUseId: `chat-${code}`, owners, now }); confirmWriteAsked({ sessionId, toolUseId: `chat-${code}`, now, asked: at }); }
    if (receipt) noteApprovalAsked(receipt.root, receipt.digest, now, sessionId);
  }
}

function sessionRootPath(sessionId) {
  const key = createHash("sha256").update(`root\0${sessionId ?? "no-session"}`).digest("hex");
  return join(SESSION_DIR, `${key}.root.json`);
}

export function writeSessionRoot(sessionId, root) {
  if (!sessionId || !root) return;
  try {
    if (!sesionPrivada()) return;
    const target = sessionRootPath(sessionId);
    const temporary = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ root: resolve(root) })}\n`, { mode: 0o600, flag: "wx" });
    renameSync(temporary, target);
  } catch {
    /* tmp no disponible: la jurisdicción cae al cwd */
  }
}

export function readSessionRoot(sessionId) {
  if (!sessionId) return null;
  try {
    const parsed = JSON.parse(readFileSync(sessionRootPath(sessionId), "utf8"));
    return typeof parsed?.root === "string" && parsed.root ? parsed.root : null;
  } catch {
    return null;
  }
}

// --- el conteo de turnos de esta sesión (R28) ---------------------------------
//
// El recordatorio por turno dice en qué turno va la sesión, y para que ese número
// signifique algo tiene que contar de verdad: si se calculara a mano, dos sesiones
// abiertas a la vez dirían las dos "turno 1" y el número mentiría.
//
// Vive en el mismo tmp que la base de sesión, por session_id y raiz, y es lo unico
// que se escribe ahi sin venir a revisar el Lore. Un archivo roto o ausente vale
// turno 1: el recordatorio tiene que llegar igual, y un contador que se traba
// convertiria una marca util en un turno que no avanza.

function sessionTurnPath(sessionId, root) {
  const key = createHash("sha256")
    .update(`turno\0${sessionId ?? "no-session"}\0${resolve(root)}`)
    .digest("hex");
  return join(SESSION_DIR, `${key}.turno.json`);
}

export function nextTurn(sessionId, root) {
  const target = sessionTurnPath(sessionId, root);
  let n = 0;
  try {
    const parsed = JSON.parse(readFileSync(target, "utf8"));
    if (Number.isInteger(parsed?.n) && parsed.n >= 0) n = parsed.n;
  } catch {
    /* sin archivo o ilegible: la sesion arranca en su primer turno */
  }
  const siguiente = n + 1;
  try {
    if (sesionPrivada()) {
      const temporal = `${target}.${randomUUID()}.tmp`;
      writeFileSync(temporal, `${JSON.stringify({ n: siguiente })}\n`, { mode: 0o600, flag: "wx" });
      renameSync(temporal, target);
    }
  } catch {
    /* tmp no disponible: el numero no avanza, y el recordatorio sigue llegando */
  }
  return siguiente;
}

// --- la marca de compactación (2.4.9) ------------------------------------------
//
// El 2026-10-04 el coordinador de una sesión se autocompactó y hubo que reconstruir el contexto
// leyendo archivos. El contrato del bot ya ordenaba cargar el triplete al ABRIR; nada le
// recordaba hacerlo DESPUÉS de compactar.
//
// La marca ancla la raíz en el tmp de la sesión. `PreCompact` la escribe sin salida;
// `SessionStart` la consume sin aviso visible. El contexto de apertura entrega las rutas.
//
// El triplete es el trio que el kit ya nombraba: el contrato que eligió el host, el cuerpo que
// enruta el Lore de este árbol, y el estado. Se registra lo que EXISTE, no lo que debería: una
// lista de tres rutas donde una no está es una afirmación falsa sobre el árbol, y la marca se
// lee para volver a cargar, no para presumir de estructura.

export const COMPACT_MARK = "compactacion";

// Un `session_id` es un UUID en Claude Code y en Codex. Se sanea igual: un identificador hostil
// no puede convertir el nombre del archivo en una ruta que salga del directorio de sesión. Sin
// identificador no hay sesión a la que volver, y por lo tanto no hay marca: `String(null)` es
// `"null"`, que escribiría una marca de una sesión que nunca existió.
function safeSessionName(sessionId) {
  if (typeof sessionId !== "string") return null;
  const limpio = sessionId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 96);
  if (limpio === "" || limpio === "." || limpio === ".." || limpio.startsWith("..")) return null;
  return limpio;
}

function compactMarkPath(sessionId) {
  const nombre = safeSessionName(sessionId);
  return nombre === null ? null : join(SESSION_DIR, `${COMPACT_MARK}-${nombre}.json`);
}

export function readCompactMark(sessionId) {
  const target = compactMarkPath(sessionId);
  if (!target) return null;
  try {
    const marca = JSON.parse(readFileSync(target, "utf8"));
    if (marca?.version !== 1 || typeof marca.at !== "string"
      || typeof marca.cwd !== "string" || typeof marca.raiz !== "string") return null;
    return marca;
  } catch {
    return null;
  }
}

/** Escribe la marca y devuelve su contenido, o `null` si no se pudo. Nunca lanza.
 *  Falla abierto en toda línea: un `PreCompact` que no puede marcar deja pasar la compactación,
 *  que es lo único razonable — la marca es una ayuda, no una condición. */
export function writeCompactMark(sessionId, { cwd, raiz, trigger, now = Date.now() } = {}) {
  const target = compactMarkPath(sessionId);
  if (!target || typeof raiz !== "string" || !raiz) return null;
  const marca = {
    version: 1,
    session: safeSessionName(sessionId),
    at: new Date(now).toISOString(),
    cwd: typeof cwd === "string" && cwd ? cwd : raiz,
    raiz,
    trigger: typeof trigger === "string" && trigger ? trigger : null,
  };
  try {
    if (!sesionPrivada()) return;
    const temporal = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporal, `${JSON.stringify(marca)}\n`, { mode: 0o600, flag: "wx" });
    renameSync(temporal, target);
  } catch {
    /* tmp no disponible o la marca no se puede escribir: la compactación no se bloquea */
    return null;
  }
  return marca;
}

// --- la operación que la sesión sirve (2.6.2, enmiendas 2 y 3 de la spec) ------
//
// La CLI de operaciones anota aquí «esta sesión modificó esta operación» cuando un comando que
// cambia la operación termina bien y encuentra en su entorno el identificador de sesión del host
// (enmienda 3, punto 1). La reapertura tras compactar lee esta marca antes de mirar el registro de
// la sesión. No es una certeza: la escribe cualquier proceso que herede la sesión, un subagente
// incluido, y por eso el aviso dice de dónde salió en vez de afirmar cuál sirve la sesión.
//
// Vive en la misma carpeta que las demás marcas de sesión y con el mismo cuidado: el identificador
// se sanea igual que el de la marca de compactación, y la raíz no entra al nombre sino su huella.
// Una marca es de una sesión Y de un árbol: una sesión que corre la CLI contra otro árbol (una
// suite de pruebas, por ejemplo) no pisa la marca del árbol que coordina.
//
// Dos sesiones distintas nunca comparten marca: el identificador se guarda dentro tal como llegó y
// se compara al leer, y si sanearlo o cortarlo lo cambió, el nombre del archivo lleva además su
// huella, de modo que `a/b` y `a_b` tampoco se pisan.
//
// Limpieza: una marca vence a los treinta días (`SERVED_MAX_AGE_MS`) y desde entonces no se lee.
// Cada escritura de una marca, de cualquier sesión, borra las marcas vencidas y los temporales
// abandonados de la carpeta; cerrar una operación borra la marca que la nombra. No hay otro
// momento: una máquina donde nadie vuelve a correr la CLI conserva sus marcas vencidas, que ya no
// valen.

// Las variables con que un host le dice su sesión a los procesos que lanza. Claude Code 2.1.356
// (comprobado el 2026-12-22) y OpenCode 2.1.4 (medido el 2026-12-23: su shell trae OPENCODE=1 y
// OPENCODE_SESSION_ID, el mismo identificador que recibe el plugin en cada evento). Codex no
// expone la suya, que se sepa: ahí no hay marca.
export const SESSION_ENV = ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID"];
export const SERVED_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SERVED_PREFIX = "sirve-";

// Dentro de OpenCode (OPENCODE=1) la sesión es la de OpenCode y ninguna otra: un OpenCode lanzado
// desde Claude Code hereda CLAUDE_CODE_SESSION_ID, y tomarla movería la marca de la sesión que lo
// lanzó. Si ahí falta OPENCODE_SESSION_ID no hay sesión, y no se escribe marca. Lo que no se
// distingue: un Claude Code lanzado desde la shell de OpenCode hereda OPENCODE=1 y se toma por
// OpenCode.
export function sessionIdFromEnv(env = process.env) {
  for (const name of env?.OPENCODE === "1" ? ["OPENCODE_SESSION_ID"] : SESSION_ENV) {
    const value = env?.[name];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
}

const OPERATION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const sameRoot = (root) => (process.platform === "win32" ? resolve(root).toLowerCase() : resolve(root));
const huellaDe = (text, largo) => createHash("sha256").update(text).digest("hex").slice(0, largo);

function servedOperationPath(sessionId, root) {
  const limpio = safeSessionName(sessionId);
  if (limpio === null || typeof root !== "string" || !root) return null;
  // Si sanear o cortar el identificador lo cambió, dos sesiones podrían caer en el mismo nombre: ahí el nombre lleva su huella.
  const nombre = limpio === sessionId ? limpio : `${limpio.slice(0, 80)}-${huellaDe(sessionId, 12)}`;
  return join(SESSION_DIR, `${SERVED_PREFIX}${nombre}-${huellaDe(sameRoot(root), 16)}.json`);
}

const DISCO = { writeFileSync, renameSync, unlinkSync };

// Escribe en un temporal y lo renombra sobre el destino: quien lee nunca ve una marca a medias. Si
// algo falla, el temporal se borra antes de volver a lanzar: no queda huérfano.
function escribeYRenombra(target, text, io = DISCO) {
  const temporal = `${target}.${randomUUID()}.tmp`;
  try {
    io.writeFileSync(temporal, text, { mode: 0o600, flag: "wx" });
    io.renameSync(temporal, target);
  } catch (error) {
    try { io.unlinkSync(temporal); } catch { /* no llegó a existir */ }
    throw error;
  }
}

// Borra de la carpeta de sesión las marcas de operación servida y sus temporales que llevan más de
// `SERVED_MAX_AGE_MS` sin tocarse. Nunca lanza: limpiar es una cortesía.
function barreMarcasVencidas(now) {
  try {
    for (const nombre of readdirSync(SESSION_DIR)) {
      if (!nombre.startsWith(SERVED_PREFIX) || !/\.(?:json|tmp)$/.test(nombre)) continue;
      const ruta = join(SESSION_DIR, nombre);
      try { if (now - statSync(ruta).mtimeMs > SERVED_MAX_AGE_MS) unlinkSync(ruta); } catch { /* otra sesión la borró antes */ }
    }
  } catch { /* la carpeta no se puede listar */ }
}

/** Anota la operación y devuelve la marca, o `null` si no se pudo o no había sesión. Nunca lanza:
 *  la marca es una ayuda para la reapertura, y un comando de la CLI no falla por ella.
 *  `io` deja sustituir la escritura en una prueba. */
export function writeServedOperation(sessionId, root, operation, { now = Date.now(), io = DISCO } = {}) {
  const target = servedOperationPath(sessionId, root);
  if (!target || typeof operation !== "string" || !OPERATION_ID.test(operation)) return null;
  const marca = { version: 1, session: sessionId, root: resolve(root), operation, at: new Date(now).toISOString() };
  try {
    if (!sesionPrivada()) return null;
    escribeYRenombra(target, `${JSON.stringify(marca)}\n`, io);
  } catch {
    return null;
  }
  barreMarcasVencidas(now);
  return marca;
}

/** La última operación que esta sesión modificó en este árbol, o `null`. La marca vale solo si es
 *  de esta sesión y de esta raíz, y si no venció: un archivo con el nombre correcto y otro
 *  contenido no cuenta. Que la operación siga abierta lo comprueba quien la usa. */
export function readServedOperation(sessionId, root, { now = Date.now() } = {}) {
  const target = servedOperationPath(sessionId, root);
  if (!target) return null;
  try {
    const marca = JSON.parse(readFileSync(target, "utf8"));
    if (marca?.version !== 1 || marca.session !== sessionId
      || typeof marca.root !== "string" || sameRoot(marca.root) !== sameRoot(root)
      || typeof marca.operation !== "string" || !OPERATION_ID.test(marca.operation)) return null;
    const escrita = Date.parse(marca.at);
    if (!Number.isFinite(escrita) || now - escrita > SERVED_MAX_AGE_MS) return null;
    return marca.operation;
  } catch {
    return null;
  }
}

/** Quita la marca de esta sesión en este árbol; con `operation`, solo si nombra esa operación.
 *  Nunca lanza. */
export function clearServedOperation(sessionId, root, operation = null) {
  const target = servedOperationPath(sessionId, root);
  if (!target) return;
  try {
    if (operation !== null && readServedOperation(sessionId, root) !== operation) return;
    unlinkSync(target);
  } catch { /* no había marca */ }
}

// --- lo que el aviso de reapertura pidió leer (2.6.2, enmienda 3, punto 5) -----
//
// Al compactar, el hook de apertura guarda lo que su aviso pidió leer, con el identificador del
// límite de compactación; el guardia del cierre del turno exige eso mismo y no vuelve a calcular.
// Así los dos no pueden pedir cosas distintas aunque entre un momento y otro cambie la marca de la
// sesión, crezca el marcador de la hoja o se edite un criterio.
//
// Se guarda dos veces: bajo el último límite que el registro de la sesión trae cuando corre el
// hook, y bajo la sesión, con cuántos límites había en ese momento. La segunda copia es para un
// host que escriba el límite después de lanzar el hook (no está comprobado cuál de las dos cosas
// pasa primero en ningún host).
//
// Un pedido vale solo para su compactación (revisión 4, hallazgo 5). La copia bajo el límite es de
// ese límite. La copia bajo la sesión el guardia la acepta solo si no hay copia bajo su límite, si
// la cuenta guardada es la de los límites anteriores al suyo y, cuando el límite trae hora, si el
// aviso se guardó a menos de diez minutos de ella y más cerca de ella que de la hora del límite
// anterior: un aviso guardado justo después del límite anterior es de la compactación anterior.
// Al aceptarla, la deja bajo su límite y la quita de la sesión; y cuando encuentra la copia bajo
// su límite, quita la de la sesión si es la misma: ninguna copia queda suelta para la compactación
// siguiente. Con un límite sin hora (Codex) queda un caso sin cerrar: si el hook guardó con el
// límite ya escrito, el guardia no corrió hasta la compactación siguiente y en esa el hook no
// guardó, la copia de la sesión se toma por buena.
//
// Cada copia lleva un sello: la huella de su contenido y de la clave bajo la que se guardó. Un
// pedido sin sello, con el sello de otro contenido o copiado bajo otra clave se trata como pedido
// que falta, y el guardia recalcula y lo dice. Así un pedido vaciado a mano no deja pasar sin leer,
// y un pedido vacío con su sello dice que el aviso lo entregó todo. El sello no es un secreto: lo
// puede rehacer quien lea este archivo. Cierra el descuido y el atajo, no a quien quiera saltarlo.
//
// Viven en la carpeta de los marcadores del guardia. Cada escritura borra los pedidos de más de
// treinta días.

export const REOPEN_DIR = join(tmpdir(), "lore-plugin-reopen");
const ASK_PREFIX = "pedido-";
const ASK_VERSION = 2;
const ASK_NEAR_MS = 10 * 60 * 1000;
const isLimit = (entry) => (entry?.type === "system" && entry.subtype === "compact_boundary") || entry?.type === "compacted";
const normalPath = (text) => { const slashes = String(text).replace(/\\+/g, "/").replace(/\/+/g, "/"); return process.platform === "win32" ? slashes.toLowerCase() : slashes; };

/** El último límite de compactación de un registro: su posición, cuántos límites hay con él, la
 *  identidad con que se guarda todo lo que es «de esta compactación», su hora y la del límite
 *  anterior (`null` si no la traen o no hay anterior). `null` si no hay ninguno.
 *  La identidad es el `uuid` del límite; uno sin `uuid` (Codex) se distingue por la ruta de su
 *  registro y su marca de tiempo o su posición. */
export function compactLimitOf(entries, transcriptPath) {
  const list = Array.isArray(entries) ? entries : [];
  const index = list.findLastIndex(isLimit);
  if (index < 0) return null;
  const limit = list[index];
  const before = list.slice(0, index).findLast(isLimit);
  const identity = typeof limit.uuid === "string" && limit.uuid ? `limite\0${limit.uuid}`
    : `registro\0${normalPath(resolve(String(transcriptPath)))}\0${limit.timestamp ?? index}`;
  return { index, count: list.filter(isLimit).length, identity, timestamp: typeof limit.timestamp === "string" ? limit.timestamp : null, previous: typeof before?.timestamp === "string" ? before.timestamp : null };
}

const askPath = (key) => join(REOPEN_DIR, `${ASK_PREFIX}${createHash("sha256").update(key).digest("hex")}.json`);
const validAsk = (piece) => piece && typeof piece === "object" && typeof piece.file === "string" && typeof piece.kind === "string"
  && Number.isInteger(piece.startLine) && Number.isInteger(piece.endLine) && piece.startLine >= 1 && piece.endLine >= piece.startLine;
// El sello de un pedido: la huella de su contenido, tal como se escribe, y de la clave bajo la que se guarda.
const sealOf = (key, body) => createHash("sha256").update(`${key}\0${JSON.stringify(body)}`).digest("hex");
const sealed = (key, body) => `${JSON.stringify({ ...body, sello: sealOf(key, body) })}\n`;

/** Guarda lo que el aviso pidió leer. `limit` es lo que devolvió `compactLimitOf` sobre el
 *  registro que el hook vio (o `null`). Devuelve cuántas copias escribió. Nunca lanza. */
export function writeReopenAsk({ sessionId = null, limit = null, limits = 0, require = [], operation = null, servedBy = null, now = Date.now() } = {}) {
  const pedido = { version: ASK_VERSION, at: new Date(now).toISOString(), limits, operation, servedBy, require: require.filter(validAsk).map(({ file, kind, startLine, endLine, pointer }) => ({ file, kind, startLine, endLine, ...(typeof pointer === "string" ? { pointer } : {}) })) };
  const claves = [];
  if (limit?.identity) claves.push(limit.identity);
  if (safeSessionName(sessionId) !== null) claves.push(`sesion\0${sessionId}`);
  let escritas = 0;
  try {
    mkdirSync(REOPEN_DIR, { recursive: true });
    for (const clave of claves) {
      try { escribeYRenombra(askPath(clave), sealed(clave, pedido)); escritas += 1; } catch { /* esta copia no se pudo escribir */ }
    }
    for (const nombre of readdirSync(REOPEN_DIR)) {
      if (!nombre.startsWith(ASK_PREFIX)) continue;
      const ruta = join(REOPEN_DIR, nombre);
      try { if (now - statSync(ruta).mtimeMs > SERVED_MAX_AGE_MS) unlinkSync(ruta); } catch { /* otra sesión lo borró antes */ }
    }
  } catch { /* sin carpeta temporal no se guarda: el guardia recalcula y lo dice */ }
  return escritas;
}

/** Lo que el aviso de esta compactación pidió leer, o `null` si no se guardó, si lo guardado no
 *  trae su sello o si es de otra compactación. `limit` es lo que devuelve `compactLimitOf` sobre el
 *  registro que ve el guardia. Deja el pedido bajo su límite y quita la copia de la sesión cuando
 *  ya no hace falta: por eso no es una lectura pura. Nunca lanza. */
export function readReopenAsk({ sessionId = null, limit = null } = {}) {
  const leer = (clave) => {
    try {
      const { sello, ...pedido } = JSON.parse(readFileSync(askPath(clave), "utf8"));
      return pedido?.version === ASK_VERSION && typeof sello === "string" && sello === sealOf(clave, pedido)
        && Array.isArray(pedido.require) && pedido.require.every(validAsk) ? pedido : null;
    } catch { return null; }
  };
  const quitar = (clave) => { try { unlinkSync(askPath(clave)); } catch { /* ya no estaba */ } };
  if (!limit?.identity) return null;
  const deLaSesion = safeSessionName(sessionId) === null ? null : `sesion\0${sessionId}`;
  const porLimite = leer(limit.identity);
  if (porLimite) {
    // La copia de la sesión que salió de la misma escritura ya cumplió: no queda para la compactación siguiente.
    if (deLaSesion !== null && leer(deLaSesion)?.at === porLimite.at) quitar(deLaSesion);
    return porLimite;
  }
  if (deLaSesion === null) return null;
  const porSesion = leer(deLaSesion);
  if (!porSesion || porSesion.limits !== limit.count - 1) return null;
  const [guardado, delLimite, delAnterior] = [Date.parse(porSesion.at), Date.parse(limit.timestamp ?? ""), Date.parse(limit.previous ?? "")];
  if (Number.isFinite(delLimite)) {
    const lejos = Math.abs(guardado - delLimite);
    if (lejos > ASK_NEAR_MS || (Number.isFinite(delAnterior) && Math.abs(guardado - delAnterior) <= lejos)) return null;
  }
  // Es de esta compactación: queda bajo su límite, y la copia de la sesión se quita.
  try { escribeYRenombra(askPath(limit.identity), sealed(limit.identity, porSesion)); quitar(deLaSesion); } catch { /* sin poder moverla, vale igual para este cierre */ }
  return porSesion;
}

/** Consume la marca. Devolver el contenido ANTES de borrarla es lo que permite al `SessionStart`
 *  decir algo sin volver a leer el disco, y `null` cuando no había nada que decir. */
export function takeCompactMark(sessionId) {
  const marca = readCompactMark(sessionId);
  if (!marca) return null;
  const target = compactMarkPath(sessionId);
  try {
    unlinkSync(target);
  } catch {
    /* la marca ya se leyó; una limpieza fallida no bloquea la sesión */
  }
  return marca;
}

// ¿la firma de Lore de esta sesión se apartó de la base?
/** Lo que acompaña a un paso que el agente resuelve solo: que lo haga, sin contarle a la persona la mecánica del kit. */
export const ROUTINE = "Es un paso corriente: hazlo y sigue, sin comentarlo. Tu respuesta final vale sola: repite lo entregado, con sus enlaces, y lo pendiente.";

export function loreDeparted(baseline, state) {
  return baseline.digest !== state.digest
    || baseline.alwaysOnBytes !== state.alwaysOnBytes;
}

// --- ¿el cuerpo de criterio de este árbol se carga? --------------------------
//
// MYCELIUM pregunta, por cada Pista, qué paso obliga a correrla. Nunca preguntaba si
// el CUERPO que la contiene se carga. Un `lore/` sin loader no es una Pista huérfana:
// es un archivo que el barrido abre para leer sus Pistas sin notar que la sesión real
// nunca lo abre — y así quedan inertes nueve módulos de una vez, sin que ninguna Pista
// aparezca desconectada.
//
// La cadena tiene dos eslabones y se preguntan los dos, porque romper cualquiera deja
// el mismo resultado:
//
//   contrato → índice → módulo temático
//
// Y el universo del primer eslabón son **solo las piezas núcleo** (identidad,
// principios, índice). Un módulo temático que no está en el bloque siempre-activo no
// es un defecto: por diseño se abre por tarea desde el índice. Pedir que estén todos
// convertiría este chequeo en ruido sobre cualquier árbol sano — y un chequeo que
// molesta se apaga, y uno apagado no protege nada.
//
// Devuelve DATOS, nunca un veredicto. Un cuerpo no nombrado admite dos reparaciones
// opuestas —conectarlo, o declararlo explícitamente fuera del universo— y cuál
// corresponde no lo sabe un recorrido de archivos.

const CORE = [
  ["identidad.md", "identity.md"],
  ["principios.md", "principles.md"],
  ["index.md"],
];

function loreDirFiles(root) {
  try {
    return readdirSync(join(root, "lore"), { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".md"))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

const ROOT_FILES = /^(?:CLAUDE|AGENTS|FASES|PHASES)\.md$/i;
const samePath = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

// Las rutas que un texto trae: destino de un enlace, texto entre comillas invertidas, `@ruta`, o un campo entero de una línea
// de lista («- lore/index.md», «rutas · al enrutar · enrutamiento.md»). Un nombre dentro de una frase no es una ruta.
// `text` es lo escrito; `file`, el archivo o carpeta al que resuelve desde `from`.
function routesOf(text, from) {
  const found = [];
  const add = (raw, link) => {
    let route = raw.trim().replace(/#.*$/, "");
    if (link) { try { route = decodeURI(route); } catch { /* se toma como está escrita */ } }
    if (!/(?:\.md|[\\/])$/i.test(route) || /[<>{}*|\n]|^[a-z][a-z\d+.-]+:/i.test(route)) return;
    found.push({ text: route, link, file: resolve(from, route.replace(/^~(?=[\\/])/, homedir())) });
  };
  for (const [, target] of text.matchAll(/\]\(<?([^)>\n]+?)>?\)/g)) add(target, true);
  for (const [, code] of text.matchAll(/`([^`\n]+)`/g)) add(code, false);
  for (const [, path] of text.matchAll(/(?:^|\s)@(\S+\.md)/g)) add(path, true);
  for (const line of text.split(/\r?\n/)) for (const field of line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").split(/[·|]/)) if (!/[`\]]/.test(field)) add(field, false);
  return found;
}

export function unnamedBodies(root) {
  const { contract, source, pointer, both } = resolveContract(root) ?? { contract: null, source: null, pointer: false, both: false };
  const own = loreDirFiles(root);
  const text = contract ? contractText(root, source) : null;
  const empty = { contract, source, both, hasBlock: false, unnamed: [], unindexed: [], dead: [] };
  if (text === null) return empty;

  const match = BLOCK.exec(text);
  const hasBlock = Boolean(match);
  // El bloque siempre-activo es lo que se carga siempre. Sin bloque, la pregunta cae
  // sobre el contrato entero: más generoso, y esa es la dirección correcta del error —
  // este chequeo prefiere callar antes que gritar.
  const scope = hasBlock ? match[1] : text;
  const routes = routesOf(scope, root);

  // Las rutas del bloque que no resuelven, archivo o carpeta, con su texto. Un nombre suelto entre comillas
  // («el `identidad.md` del área») habla de una pieza y no es una ruta, salvo los archivos de la raíz.
  const dead = [...new Set([
    ...(pointer && source === contract ? CONTRACTS.filter((name) => name !== contract) : []),
    ...(hasBlock ? routes.filter((r) => (r.link || /[\\/]/.test(r.text) || ROOT_FILES.test(r.text)) && !existsSync(r.file)).map((r) => r.text) : []),
  ])];
  if (own.length === 0) return { ...empty, hasBlock, dead };

  const lore = join(root, "lore");
  // En el contrato también vale una ruta escrita en una frase, sin comillas: es más generoso, por lo mismo de arriba.
  const bare = [...scope.matchAll(/[^\s`()[\]<>"'«»,;]+\.md/gi)].map(([path]) => ({ file: resolve(root, path) }));
  const names = (list, name) => list.some((r) => samePath(r.file, join(lore, name)));
  const inContract = (name) => names(routes, name) || names(bare, name);

  // Eslabón 1 — las piezas núcleo que el árbol tiene y que ni el contrato ni el índice que el contrato nombra enlazan.
  const indexNamed = own.includes("index.md") && inContract("index.md");
  let indexed = [];
  if (indexNamed) {
    try { indexed = routesOf(readFileSync(join(lore, "index.md"), "utf8"), lore); } catch { /* un índice ilegible no enlaza nada */ }
  }
  const unnamed = CORE.map((variants) => variants.find((n) => own.includes(n)))
    .filter((name) => name && !inContract(name) && !names(indexed, name))
    .map((name) => `lore/${name}`);

  // Eslabón 2 — módulos temáticos que el índice del árbol no enlaza. Solo se pregunta
  // si el índice existe y está cargado: si el contrato no lo nombra, el eslabón que
  // falta es el primero y este sería ruido encima.
  const core = new Set(CORE.flat());
  const unindexed = indexNamed ? own.filter((n) => !core.has(n) && !names(indexed, n)).map((n) => `lore/${n}`) : [];

  return { contract, source, both, hasBlock, unnamed, unindexed, dead };
}

/** Lo que imprime `mycelium bodies`, igual en las dos entradas. Datos, no un veredicto. */
export function formatBodies(r, tree) {
  if (!r.contract) return `No CLAUDE.md or AGENTS.md at ${tree} - nothing to compare the bodies against.`;
  const name = r.source === r.contract ? r.contract : `${r.contract} -> ${r.source}`;
  const lines = r.both ? [`CLAUDE.md and AGENTS.md both carry a full contract; this read ${r.contract}.`, ""] : [];
  if (r.unnamed.length + r.unindexed.length + r.dead.length === 0) {
    lines.push(`${name}: every core piece is named${r.hasBlock ? " in the always-on block or in the index it names" : ""}, every route in the block resolves, and the index reaches every module.`);
  } else {
    lines.push(...r.unnamed.map((f) => `  not named by ${name}: ${f}`), ...r.unindexed.map((f) => `  not linked by lore/index.md: ${f}`), ...r.dead.map((f) => `  named by ${name}, and nothing is there: ${f}`), "");
    if (r.unnamed.length + r.unindexed.length) lines.push("Two repairs are possible and they are opposite: name it so it loads, or", "declare it out of the universe in writing, with its reason. Decide each one.");
    if (r.dead.length) lines.push("A route with nothing there is repaired by correcting it, creating what it names, or taking it out.");
  }
  // Cobertura declarada: la frase de arriba es verdadera y más estrecha de lo que se lee. Dice qué clase
  // de objeto quedó fuera del universo, y ningún veredicto sobre él.
  lines.push("", "Coverage: this walked contract -> index -> module and nothing else, resolving each route from the", "file that names it. It did not ask what step runs any clue, and validity boundaries were never in its universe.",
    "", "This scan does not close the sweep: closing needs the full MYCELIUM pass (every clue gets a step, a junction written or declined with its reason) and then `mycelium receipt`.");
  return lines.join("\n");
}
