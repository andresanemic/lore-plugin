import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { LORE_FILE, PHASE_FILE, PROJECT_DIRS, SESSION_DIR, ROUTINE } from "./lore-state.mjs";

export const MATERIAL_GROWTH_BYTES = 8_192;

function inside(root, target) {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

// Resuelve el último ancestro existente: Add File también puede escribir a través de una junction.
export function physical(target) {
  let cursor = resolve(target);
  const tail = [];
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) return resolve(target);
    tail.unshift(basename(cursor));
    cursor = parent;
  }
  try { return resolve(realpathSync.native(cursor), ...tail); }
  catch { return resolve(target); }
}

function exchangeRoot(root) {
  for (let dir = resolve(root);;) {
    const candidate = resolve(dir, "intercambio");
    try {
      if (existsSync(candidate) && statSync(candidate).isDirectory()) return candidate;
    } catch {}
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// Un proyecto vive en <área>/proyectos/<nombre>/ y hereda de <área>/lore/ — convención
// documentada en bot-desarrollo-web/CLAUDE.md y en la skill save-to-lore ("A project lives
// in {area}/proyectos/{name}/ and inherits from {area}/lore/"), no algo local a un bot.
// Si la sesión abrió dentro de un proyecto con esa forma, el área es jurisdicción propia
// -escribir criterio confirmado y genérico ahí arriba es la operación que la skill nombra
// como CAPTURE con promoción-, no un árbol hermano que necesite intercambio/.
// NC-A-2 (2026-09-21): la sesión abrió en desarrollo-web/proyectos/numerologia y el bloqueo
// cayó sobre desarrollo-web/lore/mecanica.md -- federatedRoots no alcanza este caso porque
// lee <root>/lore/enrutamiento.md, y un proyecto de sitio no tiene esa tabla (vive en el
// bot que federa el área, un árbol primo, no un ancestro).
function areaRoot(root) {
  const own = resolve(root);
  const parent = dirname(own);
  if (!/^(?:proyectos|projects)$/i.test(basename(parent))) return null;
  const area = dirname(parent);
  try {
    if (existsSync(resolve(area, "lore")) && statSync(resolve(area, "lore")).isDirectory()) return resolve(area, "lore");
  } catch {}
  return null;
}

// Árboles hermanos que el enrutamiento del bot declara (celda con acento grave en las
// filas de tabla de lore/enrutamiento.md). Cada celda es una ruta relativa a algún
// ancestro de la raíz: se resuelve subiendo y gana el primer directorio que exista.
export function federatedRoots(root) {
  const table = resolve(root, "lore", "enrutamiento.md");
  if (!existsSync(table)) return [];
  let text;
  try { text = readFileSync(table, "utf8"); } catch { return []; }
  const cells = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trimStart().startsWith("|")) continue;
    for (const m of line.matchAll(/\`([^`]+)\`/g)) cells.add(m[1].trim());
  }
  const found = [];
  for (const cell of cells) {
    for (let dir = resolve(root);;) {
      const candidate = resolve(dir, cell);
      try {
        if (existsSync(candidate) && statSync(candidate).isDirectory() && candidate !== resolve(root)) { found.push(candidate); break; }
      } catch {}
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return found;
}

// `input = {}` solo cubre `undefined`: un `tool_input: null` (o array, o escalar) hacía crash.
// RC6: se degrada a sin rutas, que es el contrato declarado al pie del archivo — fallar abierto.
export function structuredWritePaths(toolName, input = {}) {
  const payload = input ?? {};
  if (["Write", "Edit", "MultiEdit"].includes(toolName) && typeof payload.file_path === "string") {
    return [payload.file_path];
  }
  if (toolName === "NotebookEdit" && typeof payload.notebook_path === "string") {
    return [payload.notebook_path];
  }
  if (toolName === "apply_patch" && typeof payload.command === "string") {
    return [...payload.command.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)]
      .map((match) => match[1].trim());
  }
  return [];
}

/** De un parche, los archivos que borra o se lleva a otra parte. */
export function patchRemovals(input = {}) {
  const text = [input?.command, input?.patchText, input?.input].find((value) => typeof value === "string") ?? "", gone = [];
  let current = null;
  for (const [, action, path] of text.matchAll(/^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/gm)) {
    if (action === "Delete File") gone.push(path.trim());
    else if (action === "Move to") { if (current) gone.push(current); } else current = path.trim();
  }
  return gone;
}

/** El sí a borrar se guarda aparte del sí a guardar: quien aprueba que se escriba no aprobó que se borre. */
export const removalOf = (owner) => join(owner, ".lore-borrar");
/** Lo que todavía necesita el sí de la persona, con `away` en lo que se borra o se mueve. */
export function pendingWrites(items, gone, granted) {
  const quitados = new Set(gone.map((path) => resolve(path)));
  return items.map((item) => ({ ...item, away: quitados.has(resolve(item.path)) })).filter(({ owner, away }) => !granted(away ? removalOf(owner) : owner));
}
/**
 * Lo que queda en duda si la persona no contesta que sí. Borrar y guardar son preguntas distintas: un pedido que quita algo de un proyecto,
 * aunque además guarde ahí, deja en duda solo el permiso de quitar. Con el de guardar en duda, cada guardado volvería a preguntar.
 */
export const asksOf = (items) => [...new Set(items.map(({ owner }) => items.some((item) => item.owner === owner && item.away) ? removalOf(owner) : owner))];
/** Los permisos que concede un sí a esas escrituras. */
export const grantsOf = (items) => [...new Set(items.flatMap(({ owner, away }) => away ? [owner, removalOf(owner)] : [owner]))];

/** Lo que la persona lee antes de dar su sí: qué pasa, en qué proyecto, con qué archivos y cuánto vale. Igual en los tres hosts. */
export function loreQuestions({ from, own = [], foreign = [], ownLasts, foreignLasts }) {
  const list = (paths) => `${paths.slice(0, 3).join(", ")}${paths.length > 3 ? ` y ${paths.length - 3} más` : ""}`;
  const short = (owner, path) => { const rest = relative(owner, resolve(owner, path)).replaceAll("\\", "/"); return rest === "" || rest.startsWith("..") || /^[a-z]:/i.test(rest) ? path : rest; };
  const name = (owner) => `«${(inside(from, owner) && relative(from, owner).replaceAll("\\", "/")) || basename(owner)}»`, owners = (items) => [...new Set(items.map(({ owner }) => owner))];
  // Con varios proyectos, cada archivo dice de cuál es.
  const files = (items) => { const de = owners(items); return de.length === 1 ? list(items.map(({ path, owner }) => short(owner, path))) : de.map((owner) => `en ${name(owner)}, ${list(items.filter((item) => item.owner === owner).map(({ path }) => short(owner, path)))}`).join("; "); };
  const away = (items) => items.some((item) => item.away), covers = (items) => away(items) ? "" : " para guardar";
  // Si un pedido guarda unos y quita otros, se dice cuáles se quitan.
  const both = (items) => away(items) && !items.every((item) => item.away), verb = (items, keep, take) => both(items) ? `${keep} y ${take}` : away(items) ? take : keep;
  const gone = (items) => both(items) ? ` Se ${items.filter((item) => item.away).length > 1 ? "quitan" : "quita"}: ${files(items.filter((item) => item.away))}.` : "";
  return [
    own.length === 0 ? null : `Lore Plugin: ¿${verb(own, "guardar", "borrar o mover")} criterio en el Lore de ${owners(own).map(name).join(", ")}? Archivos: ${files(own)}.${gone(own)} Tu sí vale${covers(own)} ${ownLasts}.`,
    foreign.length === 0 ? null : `Lore Plugin: ¿${verb(foreign, "escribir", "borrar o mover archivos")} en el Lore de ${owners(foreign).length > 1 ? "otros proyectos" : "otro proyecto"}? ${owners(foreign).length > 1 ? "Son" : "Es"} ${owners(foreign).join(", ")}. Archivos: ${files(foreign)}.${gone(foreign)} Tu sí vale${covers(foreign)} ${owners(foreign).length > 1 ? "para esos proyectos" : "para ese proyecto"} ${foreignLasts}.`,
  ].filter(Boolean);
}

/** Donde el kit no puede preguntar, pregunta el agente por el chat: aquí va la pregunta ya escrita, y el número con que la persona contesta. */
export const chatQuestion = ({ questions, code, why }) => `Todavía no se hizo: falta el sí de la persona, y ${why}. Es lo corriente antes de tocar su Lore. Termina tu turno diciendo en una frase qué vas a escribir o a quitar, y después esta pregunta. No hables de controles ni de bloqueos:\n${questions.filter(Boolean).join(" ").replaceAll("Lore Plugin: ", "")} Si te parece bien, responde «sí ${code}» en esta misma conversación.\nCon ese mensaje suyo, repite esta misma acción. No lo hagas por otro camino.`;

// R16 (RC4): la guardia deja de decidir por una lista de permitidos. Cada destino es propio (pasa),
// ajeno (dentro de su `lore/` o `canon/` se pide aprobación; fuera, se anota) o desconocido (pasa con aviso y constancia).
// El diseño está en el bot que escribe este kit, en `specs/012-rc4/diseno-guardia-r16.md`: el archivo
// va con el paquete y lo lee cualquiera que lo instale, así que no lleva la ruta del árbol
// donde se escribió.

// El nombre que Claude Code da al proyecto de una ruta: ~/.claude/projects/<slug>/, donde
// todo lo que no sea letra ni dígito ASCII pasa a `-`, sin colapsar (`C:` + `\` se vuelven
// `C--`, y una `ñ` se vuelve `-` como cualquier otro carácter). No es una convención de este
// kit: se leyó de 42 proyectos reales de la máquina donde se escribió, con `:`, `\`, `-` y `ñ`
// entre los caracteres que aparecen, y cero discrepancias. La comparación es EXACTA a
// propósito —la forma de una ruta no concede jurisdicción— y todo lo que no coincida cae en
// `unknown`, que pasa con aviso: el error posible es un aviso de más, nunca un bloqueo.
function claudeProjectSlug(root) {
  return resolve(root).replace(/[^A-Za-z0-9]/g, "-");
}

// La memoria de una raíz propia es propia: es el camino que NC-B-2 abrió (tres veces en uso
// real, y la tercera decidió que se corrigiera para siempre) y no puede volver a cerrarse.
// La lista se deriva de las raíces que YA eran propias, así que la autoridad viene de la raíz
// de sesión y no del nombre de una carpeta. Antes esto era un caso especial que miraba la
// FORMA de la ruta —«dentro de ~/.claude/projects y con `memory` en el segundo nivel»—, y con
// eso la memoria de cualquier proyecto de cualquier dueño quedaba como propia. Ahora es una
// raíz más de la misma lista, y `memory2` deja de necesitar su propia excepción: `inside()`
// ya responde.
function sessionMemories(bases) {
  const projects = resolve(homedir(), ".claude", "projects");
  return bases.map((base) => join(projects, claudeProjectSlug(base), "memory"));
}

function ownRoots(own) {
  const exchange = exchangeRoot(own);
  const area = areaRoot(own);
  // El scratchpad de la sesión vive bajo <tmp>/claude, y el estado de sesión del propio kit
  // bajo SESSION_DIR. Los dos son del host, no del dueño del árbol vecino: sin esta línea
  // el kit se avisaba a sí mismo por escribir su propia memoria de sesión, y en OpenCode
  // eso era cada turno. Un kit que avisa de sus propios archivos entrena a la persona a
  // ignorar el aviso —y con él, el único que sí importa.
  const bases = [own, ...(exchange ? [exchange] : []), resolve(tmpdir(), "claude"), SESSION_DIR,
    ...(area ? [area] : [])];
  return [...bases, ...sessionMemories(bases)];
}

// El árbol gobernado por Lore más cercano que contiene la ruta: un ancestro con un directorio lore/.
function governedTree(path) {
  for (let dir = dirname(path);;) {
    try {
      const lore = resolve(dir, "lore");
      if (existsSync(lore) && statSync(lore).isDirectory()) return dir;
    } catch {}
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function classifyWrite(root, target) {
  const own = physical(root);
  const path = physical(resolve(root, target));
  if (ownRoots(own).some((base) => inside(base, path))) return "own";
  // Colmena: donde hay intercambio/, todo lo que cuelga de su padre y no es propio es de otro agente.
  const exchange = exchangeRoot(own);
  if (exchange && inside(dirname(exchange), path)) return "foreign";
  return governedTree(path) ? "foreign" : "unknown";
}

export function unknownWrites(root, toolName, input) {
  const own = resolve(root);
  return structuredWritePaths(toolName, input)
    .map((path) => resolve(own, path))
    .filter((path) => classifyWrite(own, path) === "unknown");
}

// La constancia de lo desconocido: una fila por escritura, con lo mínimo para que alguien
// pueda reconstruir qué pasó. Vive en el núcleo y no en cada adaptador porque el registro es
// uno solo — donde se mira lo desconocido, se mira en los tres hosts — y un formato por host
// obliga a leer tres archivos para contestar una pregunta.
export function anotarDesconocidos(
  jurisdiccion,
  tool,
  rutas,
  dir = process.env.LORE_GUARD_LOG_DIR || join(tmpdir(), "lore-guard"),
) {
  if (!Array.isArray(rutas) || rutas.length === 0) return;
  try {
    // El log es constancia compartida en el tmp del sistema: se crea con modo restrictivo y,
    // si ya existe, el modo se corrige. Un directorio de log que además sea un enlace no se
    // sigue: el log se queda sin escribir, porque la constancia es un piso, no una condición.
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (lstatSync(dir).isSymbolicLink()) return;
    if ((statSync(dir).mode & 0o077) !== 0) chmodSync(dir, 0o700);
    const at = new Date().toISOString();
    const TAB = String.fromCharCode(9);
    const NL = String.fromCharCode(10);
    // Una ruta con tabulador o salto forjaría filas de log que nadie escribió: se acota a una
    // línea sin tabulador, y el log deja de ser un registro falsificable desde una ruta.
    const filas = rutas.map((ruta) => String(ruta)
      .replace(/[\r\n\t\v\f\0]+/g, " ")
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
      .trim()
      .slice(0, 400));
    appendFileSync(join(dir, "desconocidos.log"),
      filas.map((ruta) => [at, jurisdiccion, tool, ruta].join(TAB) + NL).join(""));
  } catch {
    /* la constancia es un piso, no una condición: el aviso a la persona ya salió */
  }
}

// Las rutas que esta escritura estructurada toca en un árbol con Lore que no es el propio. La
// guardia las identifica y las anota; no decide sobre ellas: eso es del permiso nativo del host.
export function foreignWrites(root, toolName, input) {
  const own = resolve(root);
  return structuredWritePaths(toolName, input)
    .map((path) => resolve(own, path))
    .filter((path) => classifyWrite(own, path) === "foreign");
}

/** Para saber de qué Lore es algo, de los archivos de una misma carpeta bastan tres; en `lore/` y `canon/` van todos, y los que son criterio por su nombre, siempre. */
function representantes(paths) {
  const vistos = new Map();
  return paths.filter((path) => {
    const dir = dirname(path);
    if (/(?:^|[\\/])(?:lore|canon)(?:[\\/]|$)/i.test(dir) || LORE_FILE.test(basename(path))) return true;
    try { if (!lstatSync(path).isFile()) return true; } catch { if (!/\.[^.]+$/.test(basename(path))) return true; }
    vistos.set(dir, (vistos.get(dir) ?? 0) + 1); return vistos.get(dir) <= 3;
  });
}

/** De esas rutas, las que caen en el Lore de otro árbol: su `lore/`, su `canon/` o el árbol entero. Con su dueño. */
export function foreignLorePaths(root, paths) {
  return representantes(paths).flatMap((path) => {
    // Borrar o mover el árbol entero también escribe su Lore; `governedTree` solo mira hacia arriba.
    const real = physical(path), whole = ["lore", "canon"].find((name) => existsSync(join(real, name)));
    // Borrar o mover una carpeta que contiene este árbol se lleva también los vecinos.
    const own = relative(real, physical(root));
    if (own !== "" && !isAbsolute(own) && own !== ".." && !/^\.\.[\\/]/.test(own)) return [{ path, owner: real }];
    if (classifyWrite(root, whole ? join(real, whole) : real) !== "foreign") return [];
    if (whole) return [{ path, owner: real }];
    // Un árbol puede tener `canon/` sin `lore/`: entonces el dueño es la carpeta que lo contiene.
    const dir = /^(.*?)[\\/](?:lore|canon)(?:[\\/]|$)/i.exec(relative(parse(real).root, real))?.[1];
    const owner = governedTree(real) ?? (dir === undefined ? null : join(parse(real).root, dir));
    return owner && /^(?:lore|canon)$/i.test(relative(owner, real).split(/[\\/]/)[0]) ? [{ path, owner }] : [];
  });
}

const isDirectory = (path) => { try { return statSync(path).isDirectory(); } catch { return false; } };
const CONTRACT_OR_INDEX = ["CLAUDE.md", "AGENTS.md", "lore/index.md", "lore/identidad.md", "lore/principios.md"];
// Un proyecto que recién nace dentro de `proyectos/` todavía no tiene ninguno: su primer archivo de Lore también se pregunta.
const isProject = (dir) => PROJECT_DIRS.test(basename(dirname(dir))) || CONTRACT_OR_INDEX.some((name) => existsSync(join(dir, name)));
const holdsLore = (dir) => ["lore", "canon"].some((name) => existsSync(join(dir, name)));
/** Los proyectos con Lore que hay dentro de una carpeta, hasta dos niveles: borrarla o moverla se los lleva. */
function projectsUnder(dir, depth = 2) {
  if (depth === 0 || !isDirectory(dir)) return [];
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries.filter((e) => e.isDirectory() && !["node_modules", ".git"].includes(e.name)).flatMap((e) => {
    const child = join(dir, e.name);
    return holdsLore(child) && isProject(child) ? [child] : projectsUnder(child, depth - 1);
  });
}
/** Lo que el kit cuenta como criterio: un `.md` que no sea el estado, o una carpeta entera. Una imagen o el estado de un editor, no. */
const isCriterion = (path) => (/\.md$/i.test(path) && !PHASE_FILE.test(basename(path))) || isDirectory(path) || (!existsSync(path) && !basename(path).includes("."));

/** De esas rutas, las que escriben criterio en un árbol propio, con su árbol: el umbral es por proyecto. Cuenta el `lore/` o el `canon/`
 *  de un proyecto —un lugar con contrato o índice—, aunque sea un enlace a otra carpeta, y `principios.md` o `identidad.md` en su raíz. */
export function ownLorePaths(root, paths) {
  const temporal = physical(resolve(tmpdir(), "claude")), own = physical(root), bases = ownRoots(own);
  return representantes(paths).flatMap((path) => {
    const real = physical(path);
    if (inside(temporal, real) && !inside(temporal, own)) return [];
    // El dueño se busca por la ruta escrita y por la real: `lore/` puede ser un enlace afuera, y otra ruta, un enlace a `lore/`.
    for (const seen of [resolve(path), real]) {
      const dir = /^(.*?)[\\/](?:lore|canon)(?:[\\/]|$)/i.exec(relative(parse(seen).root, seen))?.[1];
      const owner = dir === undefined ? null : physical(join(parse(seen).root, dir));
      // Del área madre, lo propio de la sesión es su `lore/`, no el área entera: se mira la carpeta y no el dueño.
      if (owner && ["lore", "canon"].some((name) => bases.some((base) => inside(base, join(owner, name)))) && isProject(owner)) return isCriterion(real) ? [{ path, owner }] : [];
    }
    if (classifyWrite(root, real) !== "own") return [];
    if (holdsLore(real) && isProject(real)) return [{ path, owner: real }];
    if (LORE_FILE.test(basename(real)) && isProject(dirname(real))) return [{ path, owner: dirname(real) }];
    return projectsUnder(real).map((owner) => ({ path, owner }));
  });
}

export function jurisdictionBlock(root, toolName, input) {
  const paths = structuredWritePaths(toolName, input);
  if (paths.length === 0) return null;
  const own = resolve(root);
  const exchange = exchangeRoot(own);
  const denied = foreignWrites(own, toolName, input);
  return denied.length === 0
    ? null
    : `Eso es de otro árbol: ${denied.join(", ")}. ` + (exchange
      ? "Convierte el cambio en un mensaje dentro de intercambio/."
      : `Aquí se escribe en ${own}; propón el cambio a quien cuida ese árbol.`);
}

export function evaluateState(current, recorded) {
  if (recorded === null) {
    return { pendingLore: false, expansion: null, requiresApproval: false };
  }

  const pendingLore = recorded.digest !== current.digest;
  if (recorded.version !== 2) {
    return { pendingLore, expansion: null, requiresApproval: false };
  }

  const delta = current.alwaysOnBytes - recorded.alwaysOnBytes;
  const expansion = {
    before: recorded.alwaysOnBytes,
    after: current.alwaysOnBytes,
    delta,
    percent: recorded.alwaysOnBytes === 0 ? null : delta / recorded.alwaysOnBytes * 100,
    material: delta >= MATERIAL_GROWTH_BYTES,
  };
  return { pendingLore, expansion, requiresApproval: expansion.material };
}

function size(bytes) {
  if (bytes === 0) return "0 bytes";
  return `${(Math.abs(bytes) / 1_000).toFixed(1).replace(".", ",")} KB`;
}

/** La CLI del kit como se puede copiar, con la ruta que hay en esta máquina: `lore-plugin` no está en el PATH de un plugin. */
export function cliDelKit() {
  const junto = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "lore-plugin.mjs");
  // Las mismas rutas que `localEntryPaths` del instalador; un hook no lo importa para no arrastrarlo a cada turno.
  const locales = ["opencode", "claude", "codex"].map((host) => join(homedir(), ".lore-plugin", "entry", host, "scripts", "lore-cli.mjs"));
  const entrada = [junto, ...locales].find((ruta) => existsSync(ruta));
  return entrada ? `node "${barra(entrada)}"` : "lore-plugin";
}
const barra = (ruta) => ruta.replaceAll("\\", "/");

/** El comando que registra el estado del Lore. */
function comandoDelRecibo(root) {
  return `${cliDelKit()} mycelium receipt${root ? ` --tree "${barra(root)}"` : ""} --accept-always-on`;
}

export function formatIntervention(result, { root = null } = {}) {
  const lines = [];
  if (result.pendingLore) {
    lines.push(
      "Desde que abrió esta sesión cambió el criterio de este proyecto y falta registrarlo. " +
      "Comprueba que esos cambios siguen conectados al trabajo que deben guiar; si el cambio no es tuyo, no lo registres y díselo a la persona. " +
      `Registrar es declarar que lo comprobaste: el kit no lo comprueba por ti. ${result.requiresApproval ? "Antes de registrar falta una cosa más, que va abajo." : `Se registra con esta orden. ${ROUTINE}`}`,
    );
    if (!result.requiresApproval) lines.push(comandoDelRecibo(root), "(Mensaje del hook, no del usuario.)");
  }
  if (result.requiresApproval) {
    const { before, after, delta, percent } = result.expansion;
    const growth = percent === null
      ? `+${size(delta)}`
      : `+${size(delta)}; +${Math.round(percent)}%`;
    lines.push(
      `El criterio que se carga en cada tarea creció de ${size(before)} a ${size(after)} (${growth}). ` +
      "Díselo a la persona con esos dos tamaños y espera su aprobación. Con su sí, se registra con esta orden:",
      comandoDelRecibo(root), "(Mensaje del hook, no del usuario.)",
    );
  }
  return lines.join("\n");
}

/** Lo que un recibo afirma, dicho con palabras: el barrido que alguien declaró y si alguien aprobó. Ninguno se deduce del otro. */
export function receiptClaims({ sweepType, approval }) {
  return [
    ...(sweepType === "full"
      ? ["Sweep: declared as full by whoever recorded it; nothing checked that the FULL MYCELIUM sweep ran."]
      : ["Sweep: declared as a STRUCTURAL scan (bodies/federated) by whoever recorded it; nothing checked it.",
        "It does not certify that the full MYCELIUM sweep ran (every clue getting a step, a junction written or declined with its reason)."]),
    approval === "asked" ? "Approval: the host asked the person before this state was recorded." : "Approval: no one approved this state.",
  ];
}
