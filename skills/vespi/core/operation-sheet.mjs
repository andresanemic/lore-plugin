// La hoja de la operación. Lo que hace falta para seguir una operación tras compactar son unos pocos KB —la meta, quién juega, dónde
// vive cada cosa, el criterio que rige y el paso en curso—, y el archivo de operaciones pesa cientos. La hoja es un archivo de texto
// junto a ese archivo, con encabezados fijos, que escribe quien coordina con `operation sheet`.
//
// Tres reglas sostienen el resto:
// 1. El marcador no se guarda. Se arma al rendir la hoja, desde el estado de la operación, y por eso no puede quedar viejo.
// 2. Nada se trunca. Una hoja que rendida, con su marcador, excede el tope de escritura (el tope menos la reserva del marcador), o
//    un puntero que no resuelve o es ambiguo, se rechazan al escribir, nombrando qué y cuánto. Un criterio pesado no se rechaza
//    (enmienda 1 de la spec, 2026-12-22): se acepta, y el comando dice cuánto pesa cada sección y en cuántas lecturas se exigiría.
//    Una hoja editada por fuera con algo que el comando rechazaría, o cuyos campos guardados exceden el tope, se informa como dañada
//    al leer; nunca se entrega a medias. Una hoja no se daña sola (enmienda 2): si lo que creció fue el marcador, se rinde entera.
// 3. Los bytes se miden sobre el texto sin BOM y con finales de línea LF: una hoja guardada desde Windows mide lo mismo.
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ARCHIVE_DIRECTORY } from "./operation-archive.mjs";
import { listOperationIds, loadOperationStateSync, nextLegitimateAction, operationStatePath } from "./operation-state.mjs";

export const SHEET_LIMIT_BYTES = 6144;
// Lo que se le reserva al marcador al escribir: la hoja rendida con el marcador de hoy no pasa de SHEET_LIMIT_BYTES menos esta reserva,
// de modo que una hoja aceptada no se pase del tope sola cuando la operación avanza y su marcador crece (enmienda 2 de la spec).
export const MARKER_RESERVE_BYTES = 512;
// Lo que cabe en una lectura exigida: una sección más larga se exige por tramos de líneas enteras de este tamaño.
export const READ_LIMIT_BYTES = 6144;

const SECTIONS = [
  ["meta", "## Meta"],
  ["quienJuega", "## Quién juega"],
  ["donde", "## Dónde"],
  ["criterio", "## Criterio"],
  ["pasoEnCurso", "## Paso en curso"],
];
const PLACES = ["acuerdo", "spec", "plan", "carpeta"];
const FIELDS = SECTIONS.map(([key]) => key);

const bytesOf = (text) => Buffer.byteLength(text, "utf8");
// Sin BOM y con LF: la forma en que se lee y se mide todo archivo de texto de este módulo.
const normalized = (text) => text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
// Para comparar encabezados: sin tildes ni mayúsculas, y con la misma forma Unicode venga como venga escrito el archivo.
const folded = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

// El comando de la hoja como se puede copiar, escrito como la skill enseña la CLI (`node scripts/operation-cli.mjs <comando> --root
// <dir> --id <op>`), con la ruta de la CLI de este kit para que corra desde cualquier carpeta y con la raíz del árbol puesta. OpenCode
// instala las skills sin `scripts/` al lado: ahí la orden usa la entrada local de ese host, que tiene los mismos subcomandos.
const CLI_FILE = fileURLToPath(new URL("../../../scripts/operation-cli.mjs", import.meta.url));
const conBarras = (ruta) => ruta.replaceAll("\\", "/");
const cliDeOperaciones = () => existsSync(CLI_FILE) ? `node "${conBarras(CLI_FILE)}"` : `node "${conBarras(join(homedir(), ".lore-plugin", "entry", "opencode", "scripts", "lore-cli.mjs"))}" operation`;
export const sheetCommand = (root) => `${cliDeOperaciones()} sheet --root "${resolve(root).replaceAll("\\", "/")}"`;

export function sheetPath(root, id) {
  return join(dirname(operationStatePath(root, id).file), `HOJA-${id}.md`);
}

// Un puntero es `ruta/relativa/al/arbol.md#Texto con que empieza el encabezado`. La ruta es relativa y termina en .md; puede salir
// de la raíz, porque el uso principal es una ley del área madre (`../../lore/principios.md#49`). Una ruta absoluta no se admite: la hoja
// vive en el repositorio. El texto tiene que terminar en un límite de palabra, de modo que `#4` no alcance a la 49; y un número no
// sigue en un punto o una coma con más dígitos, de modo que `#49` no alcance a un subtítulo «49.1». Si un encabezado coincide entero,
// gana sobre los que solo empiezan igual. Si todos los demás candidatos están dentro de la sección del primero (son sus subtítulos),
// gana el de afuera. Dos candidatos que no se contienen son una ambigüedad y se rechazan aquí, al declarar el puntero, y no al
// compactar. Los mensajes dan números de línea y nunca copian texto del archivo señalado. Los errores llevan `code`: "AMBIGUOUS"
// si hay más de un candidato y "UNRESOLVED" si no hay ninguno o el archivo no se lee.
function pointerParts(pointer) {
  const text = typeof pointer === "string" ? pointer.trim() : "";
  const cut = text.indexOf("#");
  const wanted = cut === -1 ? "" : folded(text.slice(cut + 1));
  const path = cut === -1 ? text : text.slice(0, cut).trim();
  if (cut <= 0 || wanted === "" || path === "") throw new Error(`el puntero de criterio «${String(pointer)}» no tiene la forma ruta/relativa.md#Encabezado`);
  if (/^(?:[A-Za-z]:|[\\/])/.test(path)) throw new Error(`el puntero de criterio «${text}» lleva una ruta absoluta: tiene que ser relativa al árbol (puede empezar con ../)`);
  if (!/\.md$/i.test(path)) throw new Error(`el puntero de criterio «${text}» no señala un archivo .md`);
  return { text, path, wanted };
}

// Los tramos en que se lee una sección: líneas enteras, cada tramo dentro de READ_LIMIT_BYTES contando el salto de cada línea. Una
// línea que sola excede queda en un tramo propio, que pesa más que el tope: quien exige la lectura lo avisa.
function readsOf(lines, from, to) {
  const reads = [];
  let start = from;
  let used = 0;
  for (let at = from; at < to; at += 1) {
    const weight = bytesOf(lines[at]) + 1;
    if (used > 0 && used + weight > READ_LIMIT_BYTES) {
      reads.push({ startLine: start + 1, endLine: at, bytes: used });
      start = at;
      used = 0;
    }
    used += weight;
  }
  if (to > from) reads.push({ startLine: start + 1, endLine: to, bytes: used });
  return reads;
}

export function resolveCriterion(root, pointer) {
  const { text, path, wanted } = pointerParts(pointer);
  // Una hoja escrita en Windows puede llevar `\`; se lee igual en los otros sistemas.
  const file = resolve(root, path.replaceAll("\\", "/"));
  let source;
  try {
    source = readFileSync(file, "utf8");
  } catch (error) {
    throw Object.assign(new Error(`el puntero de criterio «${text}» no resuelve: no se pudo leer ${file} (${error?.code ?? "ilegible"})`), { code: "UNRESOLVED" });
  }
  const lines = normalized(source).split("\n");
  // Un archivo que termina en salto de línea no tiene una línea más: sin esto la última sección terminaría en una línea que no existe.
  if (lines.at(-1) === "") lines.pop();
  const headings = [];
  // Una cerca se cierra con otra del mismo carácter, igual o más larga y sin texto detrás; cualquier otra línea queda dentro. Una
  // línea que empieza con acentos graves y trae más acentos después no abre una cerca: es prosa con código en línea.
  let fence = null;
  lines.forEach((line, index) => {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      if (mark && mark[1][0] === fence.char && mark[1].length >= fence.size && mark[2].trim() === "") fence = null;
      return;
    }
    if (mark && !(mark[1][0] === "`" && mark[2].includes("`"))) {
      fence = { char: mark[1][0], size: mark[1].length };
      return;
    }
    const match = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (match) headings.push({ index, level: match[1].length, heading: match[2] });
  });
  const starts = headings.filter(({ heading }) => {
    const candidate = folded(heading);
    const rest = candidate.slice(wanted.length);
    return candidate.startsWith(wanted) && !/^[\p{L}\p{N}]/u.test(rest) && !(/\p{N}$/u.test(wanted) && /^[.,]\p{N}/u.test(rest));
  });
  const exact = starts.filter(({ heading }) => folded(heading) === wanted);
  const found = exact.length > 0 ? exact : starts;
  if (found.length === 0) throw Object.assign(new Error(`el puntero de criterio «${text}» no resuelve: ningún encabezado de ${file} empieza así`), { code: "UNRESOLVED" });
  const endOf = (from) => headings.find((other) => other.index > from.index && other.level <= from.level)?.index ?? lines.length;
  // Los subtítulos del primer candidato no compiten con él.
  if (found.length > 1 && !found.slice(1).every((other) => other.level > found[0].level && other.index < endOf(found[0]))) {
    throw Object.assign(new Error(`el puntero de criterio «${text}» es ambiguo: ${found.length} encabezados de ${file} coinciden (líneas ${found.map(({ index }) => index + 1).join(", ")}). Escribe más texto del encabezado o cambia uno de los dos`), { code: "AMBIGUOUS" });
  }
  const [{ index, heading }] = found;
  const end = endOf(found[0]);
  return {
    pointer: text, file, heading, startLine: index + 1, endLine: end,
    bytes: bytesOf(lines.slice(index, end).join("\n")),
    reads: readsOf(lines, index, end),
    subheadings: headings.filter((other) => other.index > index && other.index < end).length,
  };
}

function oneLine(value, name) {
  if (typeof value !== "string") throw new Error(`la hoja pide ${name} como texto`);
  const text = value.trim();
  if (/[\r\n]/.test(text)) throw new Error(`la hoja pide ${name} en una sola línea`);
  return text;
}

function noHeading(text, name) {
  if (/^#{1,6}\s/m.test(text)) throw new Error(`${name} no puede llevar una línea que empiece como encabezado (#): la hoja se lee por sus encabezados fijos`);
  return text;
}

function block(value, name) {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") throw new Error(`la hoja pide ${name} como texto`);
  const text = normalized(value).trim();
  if (text === "") throw new Error(`la hoja pide ${name}: no puede quedar vacío`);
  return noHeading(text, name);
}

// Lo que envejece de la hoja es el paso en curso. El kit le agrega, en su misma línea, cuándo se escribió: así el módulo de una versión
// anterior la sigue leyendo como texto. Al minuto, en UTC.
const STAMP = / \(escrito el (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z)\)$/;
const stamped = (paso, now) => `${paso} (escrito el ${now.toISOString().slice(0, 19)}Z)`;
// Al segundo: lo que cambia justo después de escribir la hoja también cuenta. Una fecha al minuto, de una hoja anterior, vale por su primer segundo.
const instant = (text) => (text.length === 17 ? `${text.slice(0, 16)}:00Z` : text.slice(0, 19) + "Z");
const unstamped = (paso) => { const found = STAMP.exec(paso ?? ""); return found ? { paso: paso.slice(0, found.index), written: found[1] } : { paso: paso ?? "", written: null }; };

/** Qué cambió en la operación desde que se escribió el paso: tareas con cambio posterior, las que no llevan fecha, la última y las entregas por revisar. */
export function sheetStaleness(artifact, written) {
  const tasks = artifact?.tasks ?? [], when = (task) => task.moved_at ?? task.planned_at ?? null;
  const dated = tasks.filter((task) => when(task) !== null);
  const last = dated.reduce((best, task) => (best === null || when(task) > when(best) ? task : best), null);
  return {
    written,
    moved: written === null ? 0 : dated.filter((task) => instant(when(task)) > instant(written)).length,
    undated: tasks.length - dated.length,
    last: last ? { id: last.id, state: last.state } : null,
    waiting: tasks.filter((task) => task.state === "received").length,
  };
}

function validFields(fields) {
  if (fields === null || typeof fields !== "object" || Array.isArray(fields)) throw new Error("la hoja pide un objeto con meta, quienJuega, donde, criterio y pasoEnCurso");
  const unknown = Object.keys(fields).filter((key) => !FIELDS.includes(key));
  if (unknown.length > 0) throw new Error(`campo desconocido en la hoja: ${unknown.join(", ")}. Los campos son ${FIELDS.join(", ")}`);
  const donde = fields.donde ?? {};
  if (typeof donde !== "object" || Array.isArray(donde)) throw new Error("la hoja pide donde como objeto con acuerdo, spec, plan y carpeta");
  const strange = Object.keys(donde).filter((key) => !PLACES.includes(key));
  if (strange.length > 0) throw new Error(`entrada desconocida en donde: ${strange.join(", ")}. Las entradas son ${PLACES.join(", ")}`);
  const criterio = fields.criterio ?? [];
  if (!Array.isArray(criterio)) throw new Error("la hoja pide criterio como lista de punteros ruta.md#Encabezado");
  const places = {};
  for (const key of PLACES) {
    const value = donde[key] === undefined || donde[key] === null ? "" : oneLine(donde[key], `donde.${key}`);
    if (value !== "") places[key] = value;
  }
  // El paso en curso es una línea libre: va como un ítem del marcador, y con dos líneas rompería esa lista.
  const paso = fields.pasoEnCurso === undefined || fields.pasoEnCurso === null ? "" : noHeading(oneLine(fields.pasoEnCurso, "pasoEnCurso"), "pasoEnCurso");
  return {
    meta: block(fields.meta, "meta"),
    quienJuega: block(fields.quienJuega, "quienJuega"),
    donde: places,
    criterio: criterio.map((pointer) => pointerParts(oneLine(pointer, "cada puntero de criterio")).text),
    ...(paso === "" ? {} : { pasoEnCurso: paso }),
  };
}

function serialize(id, fields) {
  const body = {
    meta: fields.meta,
    quienJuega: fields.quienJuega,
    donde: PLACES.map((key) => `- ${key}:${fields.donde[key] ? ` ${fields.donde[key]}` : ""}`).join("\n"),
    criterio: fields.criterio.map((pointer) => `- ${pointer}`).join("\n"),
    pasoEnCurso: fields.pasoEnCurso ?? "",
  };
  return [`# Hoja de la operación ${id}`, ...SECTIONS.flatMap(([key, heading]) => ["", heading, "", ...(body[key] === "" ? [] : [body[key]])]), ""].join("\n");
}

// Lee el texto ya normalizado. El título nombra la operación, y los cinco encabezados fijos tienen que estar, una vez cada uno y en
// orden; lo que falte se nombra. Los motivos dan el lugar y nunca copian texto de la hoja: pueden terminar en un aviso.
function parse(text, id) {
  const lines = text.split("\n");
  if (lines[0].trimEnd() !== `# Hoja de la operación ${id}`) throw new Error(`el título de la hoja no nombra la operación ${id}`);
  const at = [];
  for (const [, heading] of SECTIONS) {
    const where = lines.reduce((all, line, index) => (line.trimEnd() === heading ? [...all, index] : all), []);
    if (where.length !== 1) throw new Error(`el encabezado «${heading}» aparece ${where.length} veces y tiene que aparecer una`);
    if (at.length > 0 && where[0] < at.at(-1)) throw new Error(`el encabezado «${heading}» está fuera de orden`);
    at.push(where[0]);
  }
  if (lines.slice(1, at[0]).some((line) => line.trim() !== "")) throw new Error(`hay texto antes de «${SECTIONS[0][1]}»`);
  const raw = {};
  SECTIONS.forEach(([key], order) => {
    raw[key] = lines.slice(at[order] + 1, order + 1 < at.length ? at[order + 1] : lines.length).join("\n").trim();
  });
  const items = (body, name) => (body === "" ? [] : body.split("\n").map((line, order) => {
    if (!line.startsWith("- ")) throw new Error(`en «${name}», la línea ${order + 1} de la sección no es un ítem de lista`);
    return line.slice(2).trim();
  }));
  const donde = {};
  for (const [order, item] of items(raw.donde, "## Dónde").entries()) {
    const colon = item.indexOf(":");
    const key = colon === -1 ? item : item.slice(0, colon).trim();
    if (!PLACES.includes(key)) throw new Error(`en «## Dónde», el ítem ${order + 1} no es una de las entradas ${PLACES.join(", ")}`);
    const value = colon === -1 ? "" : item.slice(colon + 1).trim();
    if (value !== "") donde[key] = value;
  }
  return {
    meta: raw.meta,
    quienJuega: raw.quienJuega,
    donde,
    criterio: items(raw.criterio, "## Criterio"),
    ...(raw.pasoEnCurso === "" ? {} : { pasoEnCurso: raw.pasoEnCurso }),
  };
}

// Los campos escritos más el marcador, que se deriva del estado que llega.
function rendered(id, fields, artifact, written = null) {
  const stored = serialize(id, { ...fields, pasoEnCurso: undefined }).split("\n");
  const cut = stored.indexOf(SECTIONS.at(-1)[1]);
  return [...stored.slice(0, cut), ...marker(artifact, fields.pasoEnCurso, written), ""].join("\n");
}

// `artifact` es el estado de la operación, si quien llama ya lo leyó; si no, se lee aquí. Hace falta para medir la hoja como se entrega.
export function writeSheet(root, id, fields, { artifact, now = new Date() } = {}) {
  const path = sheetPath(root, id);
  if (!listOperationIds(root).includes(id)) throw new Error(`no hay una operación ${id} bajo ${resolve(root)}: la hoja es de una operación que existe`);
  const state = artifact ?? loadOperationStateSync(root, id);
  if (["closed", "cancelled"].includes(state?.state)) throw new Error(`la operación ${id} está ${state.state === "closed" ? "cerrada" : "cancelada"}: la hoja es de una operación abierta`);
  // Con una hoja ya escrita basta mandar lo que cambia: lo demás se conserva, y `donde` se mezcla por entrada. Una carga que trae
  // meta y quienJuega es la hoja entera y reemplaza, como siempre: así se puede quitar una entrada.
  const before = readSheet(root, id), given = fields !== null && typeof fields === "object" && !Array.isArray(fields) ? fields : null;
  const kept = before && !before.damaged && given && !(Object.hasOwn(given, "meta") && Object.hasOwn(given, "quienJuega")) ? before : null;
  const merged = kept ? { ...kept.fields, ...given, ...(given.donde && typeof given.donde === "object" && !Array.isArray(given.donde) ? { donde: { ...kept.fields.donde, ...given.donde } } : {}) } : fields;
  const plain = validFields(merged);
  // El paso lleva la fecha de cuando se escribió: la de ahora si llega en esta escritura, y la que tenía si no se tocó.
  const touched = !kept || Object.hasOwn(given, "pasoEnCurso");
  const clean = plain.pasoEnCurso === undefined ? plain
    : { ...plain, pasoEnCurso: touched || kept.written === null ? (touched ? stamped(plain.pasoEnCurso, now) : plain.pasoEnCurso) : `${plain.pasoEnCurso} (escrito el ${kept.written})` };
  const notes = [];
  const criterion = clean.criterio.map((pointer) => {
    const { bytes, startLine, endLine, reads, subheadings } = resolveCriterion(root, pointer);
    if (reads.length > 1) {
      notes.push(`«${pointer}» pesa ${bytes} bytes y no cabe en una lectura (${READ_LIMIT_BYTES}): donde no se pueda entregar se va a exigir en ${reads.length} tramos. ${subheadings > 0 ? `Tiene ${subheadings} subtítulo${subheadings === 1 ? "" : "s"}: si te alcanza uno, apunta a él (ruta.md#Subtítulo)` : "Si te alcanza una parte, apunta a una sección más chica"}.`);
    }
    return { pointer, bytes, startLine, endLine, reads };
  });
  const text = serialize(id, clean);
  // El tope es de la hoja como se entrega: rendida, con el marcador de hoy, y dejando la reserva para lo que el marcador crezca.
  const limit = SHEET_LIMIT_BYTES - MARKER_RESERVE_BYTES;
  const renderedBytes = bytesOf(rendered(id, plain, state, unstamped(clean.pasoEnCurso).written));
  if (renderedBytes > limit) throw new Error(`la hoja rendida, con su marcador, pesa ${renderedBytes} bytes y excede el tope de escritura de ${limit} (${SHEET_LIMIT_BYTES} menos ${MARKER_RESERVE_BYTES} reservados al marcador, que crece con las tareas). Acórtala: nada se trunca`);
  const marginBytes = limit - renderedBytes;
  // Lo escrito tiene que volver a leerse igual; si no, se rechaza antes de tocar el disco.
  if (JSON.stringify(parse(text, id)) !== JSON.stringify(clean)) throw new Error("la hoja no se volvería a leer igual a como se escribió; revisa que ningún campo repita un encabezado fijo");
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, text);
    renameSync(temporary, path);
  } catch (error) {
    // Si la hoja no se pudo pisar, el temporal no queda huérfano junto al archivo de operaciones.
    try { unlinkSync(temporary); } catch { /* no llegó a existir */ }
    throw error;
  }
  return {
    path, bytes: bytesOf(text), renderedBytes, marginBytes,
    margin: `Quedan ${marginBytes} bytes hasta el tope de escritura de ${limit} (${SHEET_LIMIT_BYTES} menos ${MARKER_RESERVE_BYTES} reservados al marcador, que crece con las tareas).`,
    criterion, notes,
  };
}

// Lo que writeSheet rechazaría se informa aquí como dañado, salvo dos cosas que dependen de otros archivos: que los punteros
// resuelvan hoy, que se mira al reabrir, y lo que pesa la hoja rendida con el marcador de hoy, que ya no la daña (enmienda 2 de la
// spec): el tope se mira aquí sobre los campos guardados.
export function readSheet(root, id) {
  const path = sheetPath(root, id);
  let source;
  try {
    source = readFileSync(path, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    return { damaged: true, path, reason: `no se pudo leer (${error?.code ?? "ilegible"})` };
  }
  const text = normalized(source);
  const bytes = bytesOf(text);
  if (bytes > SHEET_LIMIT_BYTES) return { damaged: true, path, reason: `pesa ${bytes} bytes y el tope es ${SHEET_LIMIT_BYTES}` };
  try {
    const fields = validFields(parse(text, id)), { paso, written } = unstamped(fields.pasoEnCurso);
    return { fields: fields.pasoEnCurso === undefined ? fields : { ...fields, pasoEnCurso: paso }, written, path, bytes };
  } catch (error) {
    return { damaged: true, path, reason: error.message };
  }
}

// Lo que la hoja no puede saber sola: si el paso quedó atrás de la operación. Sin cambios posteriores no dice nada.
function staleLines(artifact, pasoEnCurso, written) {
  const { moved, undated, last, waiting } = sheetStaleness(artifact, written), lines = [];
  if (pasoEnCurso && written === null) lines.push("- paso sin fecha: se escribió con una versión anterior y no se sabe si sigue al día");
  if (moved > 0) lines.push(`- desde que se escribió el paso (${written}) ${moved === 1 ? "cambió 1 tarea" : `cambiaron ${moved} tareas`}${undated > 0 ? `, y hay ${undated} sin fecha de cambio` : ""}: puede haber quedado atrás`);
  if (moved > 0 && last) lines.push(`- último cambio: ${last.id} (${last.state})${waiting > 1 ? `; esperan revisión: ${waiting} entregas` : ""}`);
  return lines;
}

function marker(artifact, pasoEnCurso, written = null) {
  const count = new Map();
  for (const task of artifact?.tasks ?? []) count.set(task.state, (count.get(task.state) ?? 0) + 1);
  const archived = Number(artifact?.archived_tasks?.count ?? 0);
  const tasks = [...count.entries()].map(([state, n]) => `${state} ${n}`);
  if (archived > 0) tasks.push(`archivadas ${archived}`);
  return [
    "## Marcador",
    "",
    `- estado: ${artifact?.state ?? "desconocido"}`,
    `- tareas: ${tasks.length > 0 ? tasks.join(", ") : "ninguna"}`,
    `- siguiente: ${nextLegitimateAction(artifact)}`,
    `- paso en curso: ${pasoEnCurso ?? "sin declarar"}`,
    ...staleLines(artifact, pasoEnCurso, written),
  ];
}

// La hoja como se entrega. El marcador se deriva aquí del estado que llega: quien llama lo acaba de leer del archivo de operaciones.
// Si el marcador creció hasta pasar la reserva, la hoja se rinde igual, entera: quien la entrega cuenta sus bytes reales.
export function renderSheet(root, id, artifact) {
  const sheet = readSheet(root, id);
  if (sheet === null) throw new Error(`la operación ${id} no tiene hoja en ${sheetPath(root, id)}. Se crea con: ${sheetCommand(root)} --id ${id} --json '{…}'`);
  if (sheet.damaged) throw new Error(`la hoja ${sheet.path} está dañada: ${sheet.reason}. Vuelve a escribirla con ${sheetCommand(root)} --id ${id} --json '{…}'`);
  return rendered(id, sheet.fields, artifact, sheet.written);
}

// La mueve a la carpeta que ya usa `operation compact`. No pisa una hoja archivada antes: eso sería borrar sin avisar.
export function archiveSheet(root, id) {
  const path = sheetPath(root, id);
  if (!existsSync(path)) return null;
  const folder = join(dirname(path), ARCHIVE_DIRECTORY);
  const target = join(folder, `HOJA-${id}.md`);
  if (existsSync(target)) throw new Error(`ya hay una hoja archivada en ${target}; no se pisa`);
  mkdirSync(folder, { recursive: true });
  renameSync(path, target);
  return target;
}
