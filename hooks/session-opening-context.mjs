import { lstatSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fasesFileOf } from "../skills/vespi/core/operation-state.mjs";

const regular = (path) => { try { return lstatSync(path).isFile(); } catch { return false; } };
const contracts = (root) => ["AGENTS.md", "CLAUDE.md"].filter((name) => regular(resolve(root, name)));
const governed = (root) => contracts(root).length > 0 && regular(resolve(root, "lore", "index.md"));
const stateFile = (root) => { const path = fasesFileOf(root); return regular(path) ? relative(root, path) : null; };

const BLOCK = /<!--\s*lore:always-on\s*-->[\s\S]*?<!--\s*\/lore:always-on\s*-->/;
// La marca que escribe LEAVE (`leave:partial · fecha · motivo`, o `leave:` al terminar) al empezar una línea, también como elemento de lista o
// entre comillas invertidas. Una nota sobre otro proyecto («leave: proyecto X se retira») o un ejemplo en un bloque de código no lo es.
const LEAVE_MARK = /^[ \t>*`-]*leave:(?:partial\b|[ \t*`]*(?:·|\d{4}-|\r?$))/im;
const FENCED = /^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1/gm;
const textOf = (path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };

/** Un árbol salió de Lore cuando su archivo de estado lleva la marca y ningún contrato suyo conserva el bloque siempre activo. */
export function exitedLore(root) {
  if (contracts(root).some((name) => BLOCK.test(textOf(resolve(root, name))))) return false;
  const state = fasesFileOf(root);
  return regular(state) && LEAVE_MARK.test(textOf(state).replace(FENCED, ""));
}

/** El primer árbol hacia arriba que está gobernado o que salió: salir detiene la búsqueda, y el área de encima no lo gobierna. */
function nearestTree(directory, maxDepth = 12) {
  if (typeof directory !== "string" || !directory) return null;
  let root = resolve(directory);
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    if (exitedLore(root)) return { root, exited: true };
    if (governed(root)) return { root, exited: false };
    const parent = dirname(root);
    if (parent === root) return null;
    root = parent;
  }
  return null;
}

/** La raíz del árbol, lo gobierne Lore o haya salido: es donde viven sus operaciones. */
export const treeRoot = (directory) => nearestTree(directory)?.root ?? null;

/** Si el árbol de esa carpeta salió de Lore. */
export const insideExited = (directory) => nearestTree(directory)?.exited === true;

export function resolveLoreRoot(directory, maxDepth = 12) {
  const tree = nearestTree(directory, maxDepth);
  return tree && !tree.exited ? tree.root : null;
}
const alwaysOnPaths = (root, contract) => {
  const text = readFileSync(resolve(root, contract), "utf8");
  const block = (text.match(/<!-- lore:always-on -->([\s\S]*?)<!-- \/lore:always-on -->/) || [])[1] || "";
  return [...block.matchAll(/`([^`]+\.md)`/g)].map(([, name]) => name)
    .map((name) => [name, resolve(root, name)])
    .filter(([name, path]) => !isAbsolute(name) && !name.includes("\\") && !name.split("/").includes("..")
      && !relative(root, path).startsWith(`..${sep}`) && relative(root, path) !== "..")
    .filter(([, path]) => regular(path)).map(([, path]) => path);
};

export function openingRoots(directory) {
  const own = resolveLoreRoot(directory);
  if (!own) return [];
  const projects = dirname(own);
  const area = dirname(projects);
  return ["proyectos", "projects"].includes(basename(projects)) && governed(area) && !exitedLore(area) ? [own, area] : [own];
}

// Lo que se relee tras compactar: contrato, índice, estado y enrutamiento de cada árbol. Identidad, principios y módulos se abren por tarea desde el índice, no todos de una vez.
export function essentialOpeningFiles(directory) {
  return [...new Set(openingRoots(directory).flatMap((root) => [...contracts(root), "lore/index.md", stateFile(root), "lore/enrutamiento.md", "lore/routing.md"]
    .filter(Boolean).map((file) => resolve(root, file)).filter(regular)))];
}

// La apertura normal: las rutas del triplete propio y del área, más los punteros del bloque always-on de cada contrato que quepan en
// el tope del host. Lo que no entra se cuenta: una línea por contrato dice cuántos punteros quedaron fuera y en cuál están. Tras
// compactar o reanudar ya no se arma esta lista: lo hace reopenContext.
export function contextFor(directory, { absolute = false } = {}) {
  const roots = openingRoots(directory);
  if (!roots.length) return "";
  try {
    const groups = [];
    const seen = new Set();
    const shown = (root, path) => (absolute ? relative(root, path) : relative(resolve(directory), path)).replaceAll("\\", "/");
    const addFile = (root, path, target, contract) => {
      const absolutePath = resolve(root, path);
      if (!seen.has(absolutePath)) { seen.add(absolutePath); target.push({ line: shown(root, absolutePath), contract }); }
    };
    for (const root of roots) {
      const group = { base: absolute ? `Base: ${resolve(root).replaceAll("\\", "/")}` : null, essential: [], optional: [] };
      const names = contracts(root);
      names.forEach((name) => addFile(root, name, group.essential));
      addFile(root, "lore/index.md", group.essential);
      const state = stateFile(root);
      if (state) addFile(root, state, group.essential);
      // Con rutas absolutas dos árboles tienen un contrato del mismo nombre: ahí la cuenta lo nombra con su ruta completa.
      for (const name of names) alwaysOnPaths(root, name).forEach((path) => addFile(root, path, group.optional, absolute ? resolve(root, name).replaceAll("\\", "/") : shown(root, resolve(root, name))));
      group.optional.push({ line: `Los módulos del índice están en ${absolute ? "lore" : relative(resolve(directory), resolve(root, "lore")) || "."}${sep}` });
      groups.push(group);
    }
    const footer = "Abre estos archivos antes de decidir.";
    const withinHostLimit = (value) => Buffer.byteLength(value, "utf8") <= 1024
      && Buffer.byteLength(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: value } }), "utf8") <= 1024;
    const render = (kept) => {
      const lines = [];
      const left = new Map();
      for (const { base, essential, optional } of groups) {
        if (base) lines.push(base);
        lines.push(...essential.map(({ line }) => line));
        for (const item of optional) {
          if (kept.has(item)) lines.push(item.line);
          else if (item.contract) left.set(item.contract, (left.get(item.contract) ?? 0) + 1);
        }
      }
      for (const [contract, count] of left) lines.push(`y ${count} ${count === 1 ? "puntero" : "punteros"} más en ${contract}`);
      lines.push(footer);
      return lines.join("\n").replaceAll("\\", "/");
    };
    // Si todo cabe, sale todo y no hay cuenta. Si no, entra cada línea opcional que quepa, en orden, midiendo siempre con la cuenta de
    // lo que queda fuera: el último texto medido es el que se emite.
    const order = groups.flatMap(({ optional }) => optional);
    const kept = new Set(order);
    if (!withinHostLimit(render(kept))) {
      kept.clear();
      for (const item of order) {
        kept.add(item);
        if (!withinHostLimit(render(kept))) kept.delete(item);
      }
    }
    return render(kept);
  } catch {
    return "";
  }
}

const KIND = { sheet: "la hoja de la operación", state: "archivo de estado", index: "índice propio" };
const slashed = (text) => text.replaceAll("\\", "/");
// Una entrada que solo escribe Claude Code. Un registro sin ninguna, y sin ninguna de Codex, es de un host que no se conoce.
const fromClaude = (entry) => (entry?.type === "assistant" || entry?.type === "user") && typeof entry.message === "object" && entry.message !== null;

// El aviso de una sesión que acaba de compactar o que se reanuda. buildReopen decide qué se entrega y qué se exige; aquí se arma el
// texto que el host le pasa al modelo y se mide entero, porque la capacidad del host cuenta todo el aviso y no solo las piezas.
//
// 1. El orden pone primero lo que no puede faltar: la operación, su hoja, la skill y el plan; después lo que hay que leer, los avisos
//    y el recordatorio; al final, las piezas entregadas. Si un host corta de todos modos, corta por el final.
// 2. El aviso no afirma lo que no comprobó: sin hoja no habla de lo que la hoja nombra, una hoja dañada no se presenta como hoja, y
//    el plan se manda abrir solo si es un archivo que existe; si no, se muestra como está escrito y se dice que no se encontró.
// 3. Si el aviso entero no cabe en una capacidad medida, cede en este orden, y solo lo que haga falta: el recordatorio, que no se
//    exige, se cambia por su cuenta; los tramos de una misma sección se juntan en una línea; se entrega una pieza menos, que pasa a
//    la lista de lo que hay que leer, hasta que quepa o no quede nada por entregar; y si con nada entregado la lista sigue sin
//    caber, se nombran las lecturas que quepan y se dice cuántas faltan (siguen exigidas: van enteras en `payload.require`, que es
//    lo que lee el guardia). Nunca se corta un texto por la mitad. Si ni la cabeza del aviso cabe, sale entero: cortar no ayudaría.
//    El bucle que quita piezas se detiene si buildReopen no entrega menos de lo que entregaba: no puede girar sin fin.
// 4. Sin registro de sesión, o con uno sin entradas reconocibles, no se sabe qué host es, y sin saberlo no se entrega: se pide leer.
// 5. Las rutas salen con barra normal, igual que en la apertura. Lo entregado no se toca.
// 6. Si los módulos de reapertura no cargan o fallan, el aviso lo dice en una línea: callar dejaría a la sesión sin saber que faltó.
//
// 7. Los avisos de buildReopen llegan completos, con el programa y la raíz en cada comando, y se muestran como vienen. Cuántas
//    operaciones hay abiertas sale del dato `open` de buildReopen y se dice una vez, en la primera línea.
// 8. `sessionId` es la sesión del host: buildReopen lee con ella la marca que dejó la CLI de operaciones, antes que el registro.
// 9. El kit no sabe con certeza qué operación sirve una sesión (enmienda 3 de la spec). Con una sola abierta lo dice sin rodeos. Con
//    varias, la primera línea dice de dónde salió la que toma (la última que la sesión modificó, o la del último comando de la CLI
//    reconocido en el registro) y la siguiente nombra las demás abiertas con la ruta de su hoja, para que el agente corrija.
// `build` deja sustituir buildReopen en una prueba.
//
// Devuelve el texto y lo que buildReopen decidió para ese texto: `require` es lo que este aviso pide leer de verdad.
//
// Los dos módulos que usa se cargan aquí dentro y no al principio del archivo: el adaptador de OpenCode importa este archivo, y su
// instalación copia una lista cerrada de módulos en la que reopen-payload.mjs todavía no está. Importarlo arriba rompería ese plugin.
export async function reopenContext({ root, entries = [], source = "compact", capacityBytes, sessionId = null, build = null } = {}) {
  const base = resolveLoreRoot(root);
  if (!base) return { text: "", payload: null };
  const opening = `Sesión ${source === "resume" ? "reanudada" : "compactada"}.`;
  try {
    const { buildReopen, capacityFor, currentCommand, detectHost } = await import("./reopen-payload.mjs");
    const { readSheet, sheetPath } = await import("../skills/vespi/core/operation-sheet.mjs");
    const list = Array.isArray(entries) ? entries : [];
    const host = list.length > 0 && detectHost(list) === "codex" ? "codex" : list.some(fromClaude) ? "claude" : "desconocido";
    const capacity = capacityBytes ?? capacityFor(host);
    const decide = build ?? buildReopen;
    const label = ({ kind, pointer }) => (kind === "section" ? `sección de criterio «${pointer}»` : KIND[kind] ?? kind);
    // Lo que hay que leer, una línea por tramo, y cada tramo de una pieza que sale en varias lecturas dice cuál es («tramo 1 de 3»);
    // con `grouped`, los tramos seguidos de una misma pieza van en una sola línea, con sus cortes; con `keep`, solo las primeras
    // líneas y la cuenta de las lecturas que quedan sin nombrar.
    const asked = (require, { grouped = false, keep = null } = {}) => {
      const groups = [];
      for (const piece of require) {
        const last = groups.at(-1);
        if (last && last[0].file === piece.file && last[0].kind === piece.kind && last[0].pointer === piece.pointer && last.at(-1).endLine + 1 === piece.startLine) last.push(piece);
        else groups.push([piece]);
      }
      if (!grouped) return groups.flatMap((group) => group.map((piece, index) => `- ${piece.file} (líneas ${piece.startLine} a ${piece.endLine}): ${label(piece)}${group.length > 1 ? `, tramo ${index + 1} de ${group.length}` : ""}`));
      const shown = keep === null ? groups : groups.slice(0, keep);
      const lines = shown.map((group) => (group.length === 1
        ? `- ${group[0].file} (líneas ${group[0].startLine} a ${group[0].endLine}): ${label(group[0])}`
        : `- ${group[0].file} (líneas ${group[0].startLine} a ${group.at(-1).endLine}, en ${group.length} lecturas: ${group.map((piece) => `${piece.startLine} a ${piece.endLine}`).join("; ")}): ${label(group[0])}`));
      const left = groups.slice(shown.length).reduce((sum, group) => sum + group.length, 0);
      if (left > 0) lines.push(`- y ${left === 1 ? "1 lectura más que este aviso no alcanza" : `${left} lecturas más que este aviso no alcanza`} a nombrar: son de las secciones que la hoja declara bajo «Criterio». Léelas también.`);
      return { lines, groups: groups.length };
    };
    const compose = (payload, { reminder = true, grouped = false, keep = null } = {}) => {
      const { operation } = payload;
      // null: el archivo de operaciones no se pudo leer, y buildReopen ya lo avisa.
      const open = payload.open?.length ?? null;
      const sheet = operation === null ? null : readSheet(base, operation);
      // Una hoja sana siempre queda entregada o exigida; si no quedó en ninguna de las dos, buildReopen la trató como dañada (ilegible,
      // con algo que el comando rechazaría, o que rendida excede su tope).
      const usable = sheet !== null && (payload.deliver !== "" || payload.require.some(({ kind }) => kind === "sheet"));
      const others = (payload.open ?? []).filter((id) => id !== operation);
      const lines = [`${opening} ${operation === null
        ? (open > 1 ? `Hay ${open} operaciones abiertas y no se sabe cuál sirve esta sesión.`
          : open === 0 ? "No hay ninguna operación abierta en este árbol." : "No se pudo leer el archivo de operaciones.")
        : payload.servedBy === "mark" ? `Hay ${open} operaciones abiertas en este árbol. La última que esta sesión modificó o declaró es ${operation}: se toma esa, sin certeza de que sea la que sirves.`
          : payload.servedBy === "registry" ? `Hay ${open} operaciones abiertas en este árbol. El último comando de la CLI de operaciones reconocido en el registro de esta sesión nombra ${operation}: se toma esa, sin certeza de que sea la que sirves.`
            : others.length === 0 ? `Operación en curso: ${operation}, la única abierta en este árbol.` : `Operación en curso: ${operation}.`}`];
      if (operation !== null && others.length > 0) {
        lines.push(`Las demás abiertas: ${others.map((id) => (regular(sheetPath(base, id)) ? `${id} (hoja: ${sheetPath(base, id)})` : `${id} (sin hoja)`)).join("; ")}. Si sirves otra, abre su hoja, no sigas con esta y decláralo: ${currentCommand(base)} --id <id>.`);
      }
      if (operation === null) lines.push("Si coordinas una operación, recarga la skill vespi antes de seguir.");
      else if (sheet === null) lines.push("Esta operación no tiene hoja. Recarga la skill vespi.");
      else if (!usable) lines.push("La hoja de esta operación está dañada y no se usa. Recarga la skill vespi.");
      else {
        const plan = sheet.fields.donde?.plan;
        lines.push(`Hoja: ${sheetPath(base, operation)}`);
        lines.push(!plan ? "Recarga la skill vespi. La hoja no nombra un plan."
          : regular(resolve(base, plan)) ? `Recarga la skill vespi y abre el plan: ${slashed(resolve(base, plan))}`
            : `Recarga la skill vespi. La hoja nombra como plan «${plan}», que no se encontró como archivo.`);
      }
      if (payload.require.length > 0) lines.push("Antes de decidir, lee:", ...(grouped ? asked(payload.require, { grouped, keep }).lines : asked(payload.require)));
      if (payload.notices.length > 0) lines.push("Avisos:", ...payload.notices.map((notice) => `- ${notice}`));
      const count = payload.reminder.length;
      if (count > 0 && reminder) lines.push("Archivos de criterio que abriste antes en esta sesión; no hace falta releerlos:", ...payload.reminder.map((file) => `- ${file}`));
      else if (count > 0) lines.push(count === 1 ? "Antes abriste 1 archivo de criterio que no cabe en este aviso; no hace falta releerlo." : `Antes abriste ${count} archivos de criterio que no caben en este aviso; no hace falta releerlos.`);
      const head = slashed(lines.join("\n"));
      if (payload.deliver === "") return head;
      return `${head}\n${payload.require.length > 0 ? "Lo que sigue ya está entregado y no hay que leerlo:" : "Entregado aquí, sin lectura pendiente:"}\n\n${payload.deliver.trimEnd()}`;
    };
    const size = (text) => Buffer.byteLength(text, "utf8");
    const again = (capacityBytes) => decide({ root: base, host, entries: list, capacityBytes, sessionId });
    let payload = again(capacity);
    // Sin capacidad medida no hay contra qué medir: el aviso sale entero.
    if (!(capacity > 0)) return { text: compose(payload), payload };
    // La forma más completa que quepa: con el recordatorio entero, con su cuenta, o además con los tramos de cada sección juntos.
    const fitted = (decided) => [{}, { reminder: false }, { reminder: false, grouped: true }].map((how) => compose(decided, how)).find((text) => size(text) <= capacity) ?? null;
    let text = fitted(payload);
    while (text === null && payload.deliver !== "") {
      const less = again(size(payload.deliver) - 1);
      // Si no entrega menos no hay nada más que ceder por este camino: se sale en vez de girar.
      if (size(less.deliver) >= size(payload.deliver)) break;
      payload = less;
      text = fitted(payload);
    }
    if (text === null) {
      // Ni con nada entregado cabe la lista de lo que hay que leer: se nombran las lecturas que quepan y se cuenta el resto.
      for (let keep = asked(payload.require, { grouped: true }).groups - 1; keep >= 0 && text === null; keep -= 1) {
        const shorter = compose(payload, { reminder: false, grouped: true, keep });
        if (size(shorter) <= capacity) text = shorter;
      }
      // Ni la cabeza del aviso cabe: sale entero, con el recordatorio en su cuenta.
      text ??= compose(payload, { reminder: false });
    }
    return { text, payload };
  } catch (error) {
    return {
      text: `${opening} Lore Plugin no pudo armar el aviso de reapertura (${error?.code ?? error?.name ?? "error"}): no entrega ni pide nada. Antes de decidir, lee el archivo de estado y lore/index.md de ${slashed(base)}; si coordinas una operación, recarga la skill vespi y lee su hoja.`,
      payload: null,
    };
  }
}
