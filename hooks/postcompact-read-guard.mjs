// El guardia del cierre del turno tras compactar (2.6.2, tramo A).
//
// Exige solo lo pendiente: lo que el aviso de reapertura pidió leer porque no cupo entregarlo. Al compactar, el hook de apertura
// guardó lo que su aviso pidió, con el identificador del límite de compactación: el guardia exige eso y no vuelve a calcular
// (enmienda 3 de la spec, punto 5), de modo que no pueden pedir cosas distintas aunque entre el aviso y el cierre del turno haya
// cambiado la marca de la sesión, el marcador de la hoja o un criterio. Si no encuentra lo guardado (el hook no corrió, la carpeta
// temporal se limpió, otro host, o el pedido llegó vacío o alterado), lo calcula con `reopenContext(...).payload.require`, la misma
// cuenta del aviso, y lo dice en su mensaje. Con operación y hoja son la hoja y las secciones de criterio que no cupieron; sin
// operación o sin hoja, el archivo de estado y el índice propio con las líneas que caben en una lectura. Nunca el contrato, el
// enrutamiento ni el área madre.
//
// Cada pedido es un archivo y un rango de líneas, y se acredita por separado cuando las líneas que le llegaron al agente después de
// compactar lo cubren entero. Una sección larga llega en varios pedidos seguidos del mismo archivo: una lectura que cubre el rango
// completo los acredita todos, y varias lecturas con otros cortes también, si entre todas lo cubren.
//
// Lo que nunca pasa: no gasta su único bloqueo sin haber bloqueado; no repite el bloqueo de una compactación ya atendida, tampoco al
// reanudar la sesión ni cuando no puede anotar que ya bloqueó; no bloquea por líneas que ya no existen; no acredita una lectura cuya
// salida no le llegó al agente. Ante la duda sobre una lectura, no la acredita: bloquea una vez de más, y nunca dos.
import { hostOf, logHook, returnToAgent } from "./hook-log.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { insideExited, reopenContext, resolveLoreRoot } from "./session-opening-context.mjs";
import { REOPEN_DIR, compactLimitOf, readReopenAsk, readSessionRoot, ROUTINE } from "./lore-state.mjs";

const WINDOWS = process.platform === "win32";
const key = (file) => (WINDOWS ? file.toLowerCase() : file);
const textOf = (value) => Array.isArray(value) ? value.map((part) => part?.text ?? "").join("\n") : String(value ?? "");
const bytesOf = (text) => Buffer.byteLength(text, "utf8");
const solid = (text) => text.trim() !== "";
// El techo del motivo del bloqueo. Cuánto motivo le entrega cada host al agente no está medido: se usa un tope prudente, menor que
// lo que Claude Code entrega entero al abrir (9 KB), y lo que no cabe se cuenta en vez de nombrarse.
const REASON_LIMIT_BYTES = 4096;
// Sin BOM y con LF, como numera el aviso: un archivo guardado desde Windows tiene las mismas líneas. null si no se puede leer.
const linesOf = (file) => {
  try {
    const lines = readFileSync(file, "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
    if (lines.at(-1) === "") lines.pop();
    return lines;
  } catch { return null; }
};

// --- una ruta escrita en un comando -------------------------------------------------------------------------------------------------
//
// Vista desde la carpeta en que corrió el comando; null si no se puede saber a qué archivo apunta (una variable, un comodín, `~`, o
// una ruta relativa sin carpeta conocida). Git Bash escribe C:/x como /c/x. La comparación con el archivo pedido es de la ruta
// entera: otro archivo cuyo nombre empieza igual (FASES.md.bak) es otro archivo.
const nativePath = (path) => (WINDOWS ? path.replace(/^\/([A-Za-z])(?=\/|$)/, "$1:") : path);
function placed(cwd, path) {
  if (typeof path !== "string" || path === "" || path.startsWith("~") || /[$`*?%]/.test(path)) return null;
  const native = nativePath(path);
  if (isAbsolute(native) && !(WINDOWS && /^[\\/](?![\\/])/.test(native))) return resolve(native);
  return cwd === null || isAbsolute(native) ? null : resolve(cwd, native);
}

// --- un comando de shell, leído como lo lee una shell --------------------------------------------------------------------------------
//
// En Codex no hay herramienta Read: se lee con un comando (Get-Content, cat, sed -n). En Claude Code también se lee así, con Bash o
// PowerShell; en el registro real de una sesión coordinadora son 9 de cada 10 lecturas. El comando se parte en órdenes (`;`, salto de
// línea, `&&`, `||`) y cada orden en etapas (`|`), respetando comillas y comentarios. Una orden acredita solo si su primera etapa es
// un programa de lectura con sus rutas como argumentos, y si todo lo que sigue en la tubería deja pasar el texto. Lo demás no
// acredita: un programa que solo nombra la ruta (`echo`, `git log`, `ls`), una salida que se va a otra parte (`>`, una variable,
// `Out-Null`, `[void]`), una que se cuenta o se resume (`wc`, `.Count`, `sha256sum`, `grep`, `tail -3`), un comando en segundo
// plano, una sustitución, un heredoc, una palabra de control (`if`, `for`), o cualquier forma que no esté en esta lista.
const programOf = (word) => word.split(/[\\/]/).at(-1).toLowerCase().replace(/\.exe$/, "");

function ordersOf(command) {
  const orders = [];
  let order = null;
  let stage = null;
  let word = null;
  let quote = null;
  const heredocs = [];
  const open = (at) => {
    if (order) return;
    stage = { words: [], sink: false, complex: false, from: at, raw: "" };
    order = { stages: [stage], opaque: false, background: false };
  };
  const endWord = () => { if (word !== null) { stage.words.push(word); word = null; } };
  const endStage = (at) => { endWord(); stage.raw = command.slice(stage.from, at).trim(); };
  const endOrder = (at, background = false) => {
    if (!order) return;
    endStage(at);
    order.background = background;
    orders.push(order);
    order = null;
    stage = null;
  };
  for (let i = 0; i < command.length; i += 1) {
    const char = command[i];
    const next = command[i + 1];
    if (quote !== null) {
      if (char === quote) quote = null;
      else if (quote === '"' && char === "\\" && next !== undefined && /["\\$`]/.test(next)) { word += next; i += 1; }
      else {
        // Dentro de comillas dobles una sustitución se ejecuta: la orden no se entiende entera.
        if (quote === '"' && (char === "`" || (char === "$" && next === "("))) order.opaque = true;
        word += char;
      }
    } else if (char === ";") endOrder(i);
    else if (char === "\n") {
      endOrder(i);
      // El cuerpo de un heredoc no son órdenes: se salta hasta la línea que es solo su delimitador.
      while (heredocs.length > 0) {
        const { delimiter, tabs } = heredocs.shift();
        for (;;) {
          const end = command.indexOf("\n", i + 1);
          const line = command.slice(i + 1, end === -1 ? command.length : end).replace(/\r$/, "");
          i = end === -1 ? command.length : end;
          if (end === -1 || (tabs ? line.replace(/^\t+/, "") : line) === delimiter) break;
        }
      }
    } else if (char === "\r") continue;
    else if (char === "&" && next === "&") { endOrder(i); i += 1; }
    else if (char === "|" && next === "|") { endOrder(i); i += 1; }
    else if (char === "&" && next === ">") { open(i); stage.sink = true; i += 1; }
    else if (char === "&") {
      // Al principio de una orden es el operador de llamada de PowerShell; después, manda la orden al segundo plano.
      if (order && (stage.words.length > 0 || word !== null)) endOrder(i, true);
    } else if (char === "|") {
      open(i);
      endStage(i);
      stage = { words: [], sink: false, complex: false, from: i + 1, raw: "" };
      order.stages.push(stage);
    } else if (char === "#" && word === null) {
      while (i + 1 < command.length && command[i + 1] !== "\n") i += 1;
    } else if (char === "<") {
      // Con la entrada redirigida, con un heredoc o con un `<<<`, la orden no es una lectura que se entienda.
      open(i);
      endWord();
      order.opaque = true;
      if (next === "<") {
        const opened = command[i + 2] === "<" ? null : /^<<(-?)[ \t]*(?:(['"])(.*?)\2|\\?([^\s|;&<>()'"]+))/.exec(command.slice(i));
        if (opened) heredocs.push({ delimiter: opened[3] ?? opened[4], tabs: opened[1] === "-" });
        i += opened ? opened[0].length - 1 : command[i + 2] === "<" ? 2 : 1;
      }
    } else if (char === ">") {
      open(i);
      // `2>` se lleva solo los errores; cualquier otra redirección se lleva la salida.
      const errorsOnly = word === "2";
      if (word !== null && /^(?:\d|\*)$/.test(word)) word = null;
      endWord();
      if (!errorsOnly) stage.sink = true;
      if (next === ">") i += 1;
      const target = /^\s*(?:&\d|"[^"]*"|'[^']*'|[^\s;|&<>]+)/.exec(command.slice(i + 1));
      if (target) i += target[0].length;
    } else if (/\s/.test(char)) endWord();
    else if (char === '"' || char === "'") { open(i); quote = char; word ??= ""; }
    else if (char === "`" || (char === "$" && next === "(")) { open(i); order.opaque = true; word = `${word ?? ""}${char}`; }
    else if ("(){}".includes(char)) { open(i); stage.complex = true; word = `${word ?? ""}${char}`; }
    else if (char === "\\") {
      if (next === undefined) continue;
      if (next === "\n" || (next === "\r" && command[i + 2] === "\n")) { i += next === "\r" ? 2 : 1; continue; }
      open(i);
      // En PowerShell la barra invertida separa carpetas; en bash escapa el carácter que sigue.
      if (/[A-Za-z0-9._\\-]/.test(next)) word = `${word ?? ""}\\`;
      else { word = `${word ?? ""}${next}`; i += 1; }
    } else { open(i); word = `${word ?? ""}${char}`; }
  }
  if (quote !== null && order) order.opaque = true;
  endOrder(command.length);
  return orders;
}

// Las líneas de un archivo como elementos de un flujo: de qué pedido son (si es un archivo pedido), su número y su texto.
function fileItems(file, wanted) {
  if (file === null) return null;
  const target = wanted.get(key(file)) ?? null;
  const lines = target ? target.lines : linesOf(file);
  return lines === null ? null : lines.map((text, index) => ({ target, line: index + 1, text, whole: true }));
}
const number = (text) => (/^\d+$/.test(text ?? "") ? Number(text) : null);

// `head`: cuántas líneas o cuántos bytes deja pasar, y las rutas que nombra. null si trae algo que no se entiende.
function headOptions(args) {
  const options = { lines: 10, bytes: null, paths: [] };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const lines = /^-n(\d+)$|^-(\d+)$|^--lines=(\d+)$/.exec(arg);
    const bytes = /^-c(\d+)$|^--bytes=(\d+)$/.exec(arg);
    if (lines) options.lines = Number(lines[1] ?? lines[2] ?? lines[3]);
    else if (bytes) options.bytes = Number(bytes[1] ?? bytes[2]);
    else if (arg === "-n" || arg === "-c") {
      const value = number(args[i += 1]);
      if (value === null) return null;
      options[arg === "-n" ? "lines" : "bytes"] = value;
    } else if (arg === "-q" || arg === "-v") continue;
    else if (arg.startsWith("-")) return null;
    else options.paths.push(arg);
  }
  return options;
}
function takeHead(items, { lines, bytes }) {
  if (bytes === null) return items.slice(0, lines);
  // Por bytes: las líneas que caben enteras.
  let used = 0;
  let count = 0;
  for (const { text } of items) {
    used += bytesOf(text);
    if (used > bytes) break;
    used += 1;
    count += 1;
  }
  return items.slice(0, count);
}
// `tail` acredita solo cuando dice desde qué línea muestra (`-n +N`); lo demás muestra el final y no se sabe qué líneas son.
function tailOptions(args) {
  const options = { from: null, paths: [] };
  for (let i = 0; i < args.length; i += 1) {
    const from = /^(?:-n|--lines=)?\+(\d+)$/.exec(args[i]) ?? (args[i] === "-n" ? /^\+(\d+)$/.exec(args[i += 1] ?? "") : null);
    if (from) options.from = Number(from[1]);
    else if (args[i].startsWith("-") || args[i].startsWith("+")) return null;
    else options.paths.push(args[i]);
  }
  return options.from === null || options.from < 1 ? null : options;
}
// `sed -n` con un guion hecho de rangos: `A,Bp`, `Ap`, varios separados por `;`, y `Nq` para cortar.
function sedOptions(args) {
  const options = { ranges: null, stop: Infinity, paths: [] };
  let quiet = false;
  let script = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "-n") quiet = true;
    else if (arg === "-E" || arg === "-r" || arg === "-u") continue;
    else if (arg === "-e" && script === null) script = args[i += 1] ?? "";
    else if (arg.startsWith("-")) return null;
    else if (script === null) script = arg;
    else options.paths.push(arg);
  }
  if (!quiet || script === null) return null;
  options.ranges = [];
  for (const part of script.split(";").map((each) => each.trim()).filter(Boolean)) {
    const range = /^(\d+)(?:,(\d+))?p$/.exec(part);
    const stop = /^(\d+)q$/.exec(part);
    if (range) options.ranges.push([Number(range[1]), Number(range[2] ?? range[1])]);
    else if (stop) options.stop = Math.min(options.stop, Number(stop[1]));
    else return null;
  }
  return options.ranges.length > 0 ? options : null;
}
const pick = (items, { ranges, stop }) => items.filter((_, index) => index + 1 <= stop && ranges.some(([from, to]) => index + 1 >= from && index + 1 <= to));

// Get-Content: las rutas (una o varias, separadas por comas) y cuántas líneas muestra de cada una.
function getContentOptions(args) {
  const options = { total: Infinity, paths: [] };
  const named = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const flag = arg.toLowerCase();
    if (!arg.startsWith("-")) named.push(arg);
    else if (flag === "-path" || flag === "-literalpath" || flag === "-raw" || flag === "-force") continue;
    else if (flag === "-encoding" || flag === "-erroraction" || flag === "-ea" || flag === "-readcount") i += 1;
    else if (flag === "-totalcount" || flag === "-head" || flag === "-first") {
      const value = number(args[i += 1]);
      if (value === null) return null;
      options.total = value;
    } else return null;
  }
  options.paths = named.join(" ").split(",").map((each) => each.trim()).filter(Boolean);
  return options;
}

// La primera etapa de una orden: el programa de lectura y los archivos que muestra. null si no es una lectura que se entienda.
function sourceOf(words, where, wanted) {
  const program = programOf(words[0] ?? "");
  const args = words.slice(1);
  const from = (paths, each = (items) => items) => {
    if (paths.length === 0) return null;
    const all = [];
    for (const path of paths) {
      const items = fileItems(placed(where, path), wanted);
      if (items === null) return null;
      all.push(...each(items));
    }
    return all;
  };
  if (program === "cat" || program === "nl" || program === "type" || program === "more" || program === "less") {
    if (args.some((arg) => arg.startsWith("-") && !(program === "cat" && /^-[nAbsvETu]+$/.test(arg)) && !(program === "nl" && arg === "-ba"))) return null;
    return from(args.filter((arg) => !arg.startsWith("-")));
  }
  if (program === "head") { const options = headOptions(args); return options && from(options.paths, (items) => takeHead(items, options)); }
  if (program === "tail") { const options = tailOptions(args); return options && from(options.paths, (items) => items.slice(options.from - 1)); }
  if (program === "sed") { const options = sedOptions(args); return options && options.paths.length === 1 ? from(options.paths, (items) => pick(items, options)) : null; }
  if (program === "get-content" || program === "gc") { const options = getContentOptions(args); return options && from(options.paths, (items) => items.slice(0, options.total)); }
  return null;
}

// Una etapa después de la primera: lo que deja pasar del flujo. null si no muestra el texto, o si no se sabe qué muestra.
function filterOf(words, items) {
  const program = programOf(words[0] ?? "");
  const args = words.slice(1);
  if (program === "head") { const options = headOptions(args); return options && options.paths.length === 0 ? takeHead(items, options) : null; }
  if (program === "tail") { const options = tailOptions(args); return options && options.paths.length === 0 ? items.slice(options.from - 1) : null; }
  if (program === "sed") { const options = sedOptions(args); return options && options.paths.length === 0 ? pick(items, options) : null; }
  if (program === "select-object" || program === "select") {
    let skip = 0;
    let first = Infinity;
    for (let i = 0; i < args.length; i += 1) {
      const value = number(args[i + 1]);
      const flag = args[i].toLowerCase();
      if (value === null || (flag !== "-skip" && flag !== "-first")) return null;
      if (flag === "-skip") skip = value; else first = value;
      i += 1;
    }
    return items.slice(skip, first === Infinity ? undefined : skip + first);
  }
  if (program === "cut") {
    // `cut -c1-N` recorta cada línea: llega entera la que no pasa de N caracteres.
    const upTo = /^-c1?-(\d+)$/.exec(args.join(""));
    return upTo ? items.map((item) => ([...item.text].length <= Number(upTo[1]) ? item : { ...item, whole: false })) : null;
  }
  if (program === "tee" || program === "tee-object") return items;
  if ((program === "cat" && args.every((arg) => /^-[nAbsvETu]+$/.test(arg))) || ((program === "out-string" || program === "out-host" || program === "write-output" || program === "more" || program === "less") && args.length === 0)) return items;
  return null;
}

const MOVES = new Set(["cd", "chdir", "set-location", "sl", "pushd"]);
// Las líneas que un comando le mostró al agente, en el orden en que salen. Cada elemento dice además si todo lo que el comando
// imprimió antes de él salió de lecturas que se entienden (`exact`): solo entonces se sabe en qué línea de la salida cae.
function shownBy(command, cwd, wanted) {
  let where = typeof cwd === "string" && cwd ? placed(null, cwd) : null;
  let exact = true;
  const shown = [];
  for (const order of ordersOf(command)) {
    const [first, ...rest] = order.stages;
    let words = first.words;
    while (words.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words = words.slice(1);
    const program = programOf(words[0] ?? "");
    const plain = !order.opaque && !order.background && order.stages.length === 1 && !first.sink;
    if (plain && !first.complex && MOVES.has(program)) {
      const targets = words.slice(1).filter((word) => !/^-(?:path|literalpath)$/i.test(word));
      where = targets.length === 1 ? placed(where, targets[0]) : null;
      continue;
    }
    // Una asignación no imprime nada.
    if (plain && /^\$?[A-Za-z_][\w:]*=/.test(words[0] ?? "")) continue;
    let items = null;
    // Un `echo` de palabras escritas imprime una línea que se conoce: es el separador que suele ir entre dos lecturas.
    if (plain && !first.complex && program === "echo" && !words.slice(1).some((word) => /^-[neE]+$/.test(word) || /[$\\]/.test(word))) items = [{ target: null, line: 0, text: words.slice(1).join(" "), whole: true }];
    else if (!order.opaque && !order.background && !order.stages.some((stage) => stage.sink)) {
      if (!first.complex) items = sourceOf(words, where, wanted);
      else {
        // Dos formas de PowerShell con paréntesis que sí muestran el texto: `(Get-Content f)[a..b]`, que cuenta desde cero, y
        // `[IO.File]::ReadAllText('f')`. Las demás (`.Count`, `[void](…)`) se quedan con la salida.
        const indexed = /^\(\s*([^()]+?)\s*\)\s*\[\s*(\d+)\s*\.\.\s*(\d+)\s*\]$/.exec(first.raw);
        const whole = /^\[(?:system\.)?io\.file\]::readall(?:text|lines)\(\s*(?:'([^']+)'|"([^"]+)")\s*(?:,[^()]*)?\)$/i.exec(first.raw);
        if (indexed) {
          const inner = ordersOf(indexed[1]);
          const simple = inner.length === 1 && inner[0].stages.length === 1 && !inner[0].opaque && !inner[0].stages[0].sink && !inner[0].stages[0].complex;
          const all = simple ? sourceOf(inner[0].stages[0].words, where, wanted) : null;
          items = all && all.slice(Number(indexed[2]), Number(indexed[3]) + 1);
        } else if (whole) items = fileItems(placed(where, whole[1] ?? whole[2]), wanted);
      }
      for (const stage of rest) items = items && filterOf(stage.words, items);
    }
    if (items === null) { exact = false; continue; }
    for (const item of items) shown.push({ ...item, exact });
  }
  return shown;
}

// --- lo que de verdad le llegó al agente -------------------------------------------------------------------------------------------
//
// El comando dice qué líneas habría mostrado; la salida guardada en el registro dice cuántas llegaron. Cuentan las líneas con texto.
// Si llegaron todas las que el comando mostraba, se acreditan todas. Si llegaron menos (el host cortó la salida, o parte no se
// imprimió), se acreditan las primeras, y solo mientras no haya delante otra orden cuya salida no se conoce.
// Una línea de error de un programa de lectura: el archivo que nombra no se leyó, aunque el comando haya terminado bien.
const FAILED_READ = /^(?:get-content|gc|cat|sed|head|tail|type|nl|more|less)\s*:.*(?:cannot find|no such file|can't read|cannot open|denied|does not exist)[^\n]*/gim;
// Lo que una herramienta de shell le devuelve entero al agente. Claude Code 2.1.356 guarda aparte una salida de más de 30.000
// caracteres y entrega 2 KB; en Codex no está medido, y se usa el mismo tope.
const COMMAND_OUTPUT_CAP = 30_000;
const countOf = (text) => text.split(/\r?\n/).filter(solid).length;
// El texto sin lo que un host o una consola cambia al mostrarlo: los espacios, los saltos y lo que no es ASCII (la consola de Windows
// rompe los acentos). La puntuación cuenta. Un texto sin nada ASCII se compara tal cual, sin espacios.
const ascii = (text) => text.replace(/[^\x21-\x7e]+/g, "");
const tight = (text) => text.replace(/\s+/g, "");
const plain = (text) => ascii(text) || tight(text);
// Lo que llegó, en las formas en que puede venir: como texto, escapado dentro de un JSON, y con un número de línea delante.
function arrivedForms(text) {
  const read = text.replace(/\\([\\"/rnt])/g, (_, char) => (/[rnt]/.test(char) ? "\n" : char));
  const bare = (each) => each.replace(/^[ \t]*\d+[ \t]*[:|)\t→.-]?[ \t]*/gm, "");
  const forms = [text, read, bare(text), bare(read)];
  return {
    // Todo seguido: para preguntar si una línea está en alguna parte.
    whole: [...new Set(forms.flatMap((each) => [ascii(each), tight(each)]))],
    // Línea por línea: para preguntar si llegó esa línea y no un trozo de otra. Las comillas de un JSON separan su texto del resto.
    lines: new Set([...forms, read.replace(/"output"\s*:\s*"|"\s*[,}\]]/g, "\n")].flatMap((each) => each.split(/\r?\n/)).map(plain)),
  };
}
// Un texto más corto que esto aparece por casualidad en cualquier salida (`ok`, `---`): solo no acredita nada.
const TELLING = 24;

// Claude Code: el resultado de Bash o PowerShell es el texto. Una salida grande llega como `<persisted-output>` con sus primeros
// 2 KB, cuya última línea viene cortada; un comando en segundo plano llega sin salida.
function arrivedInClaude(text) {
  if (/^\s*Command (?:running in|was moved to the) background\b/.test(text)) return null;
  if (!/^\s*<persisted-output>/.test(text)) return { count: countOf(text), cut: false, text };
  const preview = /\n\s*Preview[^\n]*:\n([\s\S]*?)(?:\n\.\.\.)?\s*<\/persisted-output>/.exec(text)?.[1] ?? "";
  return { count: Math.max(0, countOf(preview) - 1), cut: true, text: preview };
}

// Codex: la salida de la herramienta `exec` trae una cabecera («Script completed», el tiempo, «Output:») y el texto. Que el guion
// terminó bien lo dice la cabecera; el `exit_code` del comando solo viene cuando el guion imprime el objeto entero, y entonces tiene
// que ser 0. Una salida larga llega cortada por el medio, con un aviso al principio y la marca «…N tokens truncated…» en el corte.
// La forma vieja (`function_call_output`) es un JSON con `output` y `metadata.exit_code`. null si el comando no terminó bien o no se
// puede saber.
function arrivedInCodex(output) {
  let body = Array.isArray(output) ? output.map((part) => part?.text ?? "").join("") : String(output ?? "");
  const head = /^(Script [^\n]*)\n(?:Wall time[^\n]*\n)?(?:Output:\n?)?/.exec(body);
  if (head) body = body.slice(head[0].length);
  const warned = /^Warning: truncated output[^\n]*\n(?:Total output lines:[^\n]*\n)?\n?/.exec(body);
  let cut = warned !== null;
  if (warned) body = body.slice(warned[0].length);
  let exit = null;
  let text = body;
  if (/^\s*\{/.test(body)) {
    try {
      const parsed = JSON.parse(body);
      const code = parsed?.exit_code ?? parsed?.metadata?.exit_code;
      if (Number.isInteger(code)) exit = code;
      if (typeof parsed?.output === "string") text = parsed.output;
    } catch {
      // Un JSON que no cierra: el corte cayó dentro. Vale lo que hay antes del texto, y el texto con sus saltos escapados.
      const at = body.indexOf('"output":"');
      const code = /"exit_code"\s*:\s*(-?\d+)/.exec(at >= 0 ? body.slice(0, at) : "");
      if (code) exit = Number(code[1]);
      if (at >= 0) { text = body.slice(at + 10).replace(/\\r\\n|\\n/g, "\n"); cut = true; }
    }
  }
  if (head ? !/^Script completed\b/.test(head[1]) : exit === null) return null;
  if (exit !== null && exit !== 0) return null;
  const mark = /…\d+ tokens truncated…/.exec(text);
  if (mark) text = text.slice(0, mark.index);
  // La línea en que cae el corte no llegó entera.
  return { count: Math.max(0, countOf(text) - (mark ? 1 : 0)), cut: cut || mark !== null, text };
}

// La llamada de Codex: un guion de la herramienta `exec` con una sola llamada a `tools.exec_command` cuya orden está escrita como
// texto, mostrada tal cual con `text(...)`; o, en la forma vieja, un JSON con la orden (`command` o `cmd`) y su carpeta. Un guion con
// otra forma (varias llamadas, una orden armada con una plantilla, una salida recortada por el guion) no se entiende: null.
function codexCall(raw) {
  const literal = (text) => { try { const value = JSON.parse(text); return typeof value === "string" ? value : null; } catch { return null; } };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const issued = parsed.cmd ?? parsed.command;
      const cwd = typeof parsed.workdir === "string" && parsed.workdir ? parsed.workdir : typeof parsed.cwd === "string" && parsed.cwd ? parsed.cwd : null;
      if (typeof issued === "string") return { command: issued, cwd };
      if (Array.isArray(issued) && issued.every((part) => typeof part === "string")) {
        return { command: issued.length >= 3 && /^(?:(?:ba|z|da)?sh|pwsh|powershell|cmd)$/.test(programOf(issued[0])) ? issued.at(-1) : issued.join(" "), cwd };
      }
    }
    return null;
  } catch { /* no es JSON: es un guion */ }
  const called = "tools.exec_command(";
  const at = raw.indexOf(called);
  if (at < 0 || raw.indexOf(called, at + 1) >= 0) return null;
  let end = at + called.length;
  for (let depth = 1; depth > 0; end += 1) {
    const char = raw[end];
    if (char === undefined) return null;
    if (char === '"' || char === "'" || char === "`") {
      for (end += 1; raw[end] !== char; end += 1) { if (raw[end] === undefined) return null; if (raw[end] === "\\") end += 1; }
    } else if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
  }
  const object = raw.slice(at + called.length, end - 1);
  const script = `${raw.slice(0, at)}§${raw.slice(end)}`.replace(/^\s*\/\/[^\n]*\n/, "").trim();
  if (!/^(?:text\(\s*await §\s*\)|text\(\s*\(\s*await §\s*\)\.output\s*\)|const (\w+)\s*=\s*await §\s*;\s*text\(\s*\1(?:\.output)?\s*\))\s*;?$/.test(script)) return null;
  // Los campos del objeto de la llamada, uno por uno: un texto entre comillas o un valor simple. Otra cosa no se entiende.
  const fields = new Map();
  const field = /\s*[{,]\s*["']?([A-Za-z_]\w*)["']?\s*:\s*(?:("(?:[^"\\]|\\.)*")|[^,{}"'`]+)/y;
  let read = 0;
  for (let found = field.exec(object); found; field.lastIndex = read, found = field.exec(object)) { fields.set(found[1], found[2] ?? null); read = field.lastIndex; }
  if (!/^\s*\}\s*$/.test(object.slice(read))) return null;
  const command = fields.get("cmd") ? literal(fields.get("cmd")) : null;
  if (command === null) return null;
  return { command, cwd: fields.get("workdir") ? literal(fields.get("workdir")) : null };
}

let data = null;
const registra = (result, cause = null) => logHook({ hook: "postcompact-read-guard.mjs", event: "stop", root: data?.cwd ?? null, host: hostOf(data), result, cause, ms: Math.round(performance.now()) });
/** El registro de la sesión, o null si el host no lo nombra o no se puede leer: sin él no hay nada que comprobar, y se anota. */
const transcriptOf = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };

try {
  data = JSON.parse(readFileSync(0, "utf8") || "{}");
  const transcript = transcriptOf(data.transcript_path);
  if (transcript === null) { registra("omitió", "registro-de-sesión-ilegible"); process.exit(0); }
  let result = "calló";
  const entries = transcript.split(/\r?\n/).flatMap((line) => {
    try { const entry = JSON.parse(line); return entry && typeof entry === "object" ? [entry] : []; } catch { return []; }
  });
  const limit = compactLimitOf(entries, data.transcript_path);
  if (limit !== null) {
    const boundary = limit.index;
    const opened = readSessionRoot(data.session_id) ?? data.cwd;
    const root = resolveLoreRoot(opened) ?? opened;
    // Primero lo que el aviso guardó al compactar. Si no está, se calcula con la misma raíz y el mismo registro con que se habría
    // armado el aviso: lo que el agente hizo después de compactar no cambia lo que se pide.
    const saved = readReopenAsk({ sessionId: data.session_id ?? null, limit });
    // Un árbol que salió de Lore no tiene nada que releer, aunque saliera después de guardarse el pedido.
    const asked = insideExited(opened) ? [] : saved?.require
      ?? (await reopenContext({ root, entries: entries.slice(0, boundary + 1), source: "compact", sessionId: data.session_id ?? null })).payload?.require
      ?? [];

    // Por archivo pedido: sus líneas de hoy y las que le llegaron al agente después del límite.
    const wanted = new Map();
    for (const { file } of asked) if (!wanted.has(key(file))) wanted.set(key(file), { file, lines: linesOf(file), seen: new Set() });
    // Lo guardado puede haber quedado viejo: si el archivo ya no existe o tiene menos líneas, lo que no se puede leer no se exige, y
    // se dice (revisión 4, hallazgo 6). Cada pedido lleva además qué tramo es de su sección, contado sobre lo que se pidió.
    const gone = new Map();
    const require = [];
    for (const piece of asked) {
      const lines = wanted.get(key(piece.file)).lines;
      const name = piece.file.replaceAll("\\", "/");
      if (lines === null) gone.set(name, `${name} ya no existe`);
      // Los pedidos de un archivo van en orden: el último que se pasa dice hasta dónde se pedía.
      else if (piece.endLine > lines.length) gone.set(name, `${name} tiene hoy ${lines.length} ${lines.length === 1 ? "línea" : "líneas"} y se pedía hasta la ${piece.endLine}`);
      const previous = require.at(-1);
      const follows = previous && previous.file === piece.file && previous.kind === piece.kind && previous.pointer === piece.pointer && previous.asked.endLine + 1 === piece.startLine;
      const group = follows ? previous.group : [];
      const entry = { ...piece, asked: piece, group, endLine: Math.min(piece.endLine, lines?.length ?? 0) };
      group.push(entry);
      require.push(entry);
    }
    for (const target of wanted.values()) target.lines ??= [];

    const credit = (command, cwd, arrived) => {
      if (arrived === null || (command !== null && /apply_patch|\*\*\* begin patch/i.test(command))) return;
      const forms = arrivedForms(arrived.text);
      const came = (text) => forms.whole.some((form) => form.includes(text));
      // Las líneas seguidas que llegaron se leyeron, con cualquier comando y también por partes: aquí manda el texto que recibió el
      // modelo, no la orden. Una racha acredita si su texto no es de los que aparecen por casualidad.
      for (const { file, startLine, endLine } of require) {
        const target = wanted.get(key(file));
        let from = startLine;
        let run = "";
        const close = (to) => { if (run.length >= TELLING) for (let line = from; line <= to; line += 1) target.seen.add(line); };
        for (let line = startLine; line <= endLine; line += 1) {
          const words = plain(target.lines[line - 1]);
          if (words === "" || forms.lines.has(words)) run += words;
          else { close(line - 1); from = line + 1; run = ""; }
        }
        close(endLine);
      }
      if (command === null) return;
      const failed = (arrived.text.match(FAILED_READ) ?? []).map((line) => line.toLowerCase());
      const shown = shownBy(command, cwd, wanted);
      let credited;
      if (!arrived.cut && arrived.count >= shown.filter(({ text }) => solid(text)).length) credited = shown;
      else {
        credited = [];
        let left = arrived.count;
        for (const item of shown) {
          if (!item.exact) break;
          if (solid(item.text)) { if (left === 0) break; left -= 1; }
          credited.push(item);
        }
      }
      const mine = credited.filter(({ target, whole }) => target !== null && whole && !failed.some((line) => line.includes(target.file.split(/[\\/]/).at(-1).toLowerCase())));
      if (bytesOf(mine.map(({ text }) => text).join("\n")) > COMMAND_OUTPUT_CAP) return;
      // Contar líneas no basta: otra orden del mismo comando puede haber impreso otras tantas (`false && cat f; seq 12`). Se acredita
      // solo si al menos la mitad de las líneas que el comando debía mostrar están en lo que llegó. No se exigen todas, porque el
      // archivo pudo editarse después de leerlo y aquí se compara con el de hoy.
      const tally = new Map();
      for (const { target, text } of mine) {
        const words = plain(text);
        if (words === "") continue;
        const count = tally.get(target) ?? { of: 0, came: 0 };
        count.of += 1;
        if (came(words)) count.came += 1;
        tally.set(target, count);
      }
      for (const { target, line } of mine) {
        const count = tally.get(target);
        if (!count || count.came * 2 >= count.of) target.seen.add(line);
      }
    };

    const reads = new Map();
    const commands = new Map();
    const codexCalls = new Map();
    // La carpeta de la sesión de Codex: la del turno, que el registro trae en `turn_context`, o la de la sesión.
    let codexCwd = typeof data.cwd === "string" && data.cwd ? data.cwd : null;
    entries.forEach((entry, index) => {
      if ((entry.type === "turn_context" || entry.type === "session_meta") && typeof entry.payload?.cwd === "string" && entry.payload.cwd) codexCwd = entry.payload.cwd;
      // Solo cuenta lo que pasó después del límite, y solo en la conversación principal: lo que leyó un subagente no le llegó a
      // este agente. Claude Code marca esas entradas con `isSidechain`; el registro de Codex no trae nada con qué distinguirlas.
      if (index <= boundary || entry.isSidechain === true) return;
      if (entry.type === "response_item" && entry.payload && typeof entry.payload === "object") {
        const item = entry.payload;
        const raw = typeof item.input === "string" ? item.input : typeof item.arguments === "string" ? item.arguments : null;
        if ((item.type === "custom_tool_call" || item.type === "function_call") && raw !== null) {
          const call = codexCall(raw);
          // Un guion que no se entiende queda sin orden: solo puede acreditar por el texto que llegó.
          codexCalls.set(item.call_id, call ? { command: call.command, cwd: call.cwd === null ? codexCwd : placed(codexCwd, call.cwd) } : { command: null, cwd: codexCwd });
        }
        if ((item.type === "custom_tool_call_output" || item.type === "function_call_output") && codexCalls.has(item.call_id)) {
          const { command, cwd } = codexCalls.get(item.call_id);
          credit(command, cwd, arrivedInCodex(item.output));
        }
        return;
      }
      const blocks = entry.message?.content;
      if (!Array.isArray(blocks)) return;
      const cwd = typeof entry.cwd === "string" && entry.cwd ? entry.cwd : data.cwd ?? root;
      for (const block of blocks) {
        if (entry.type === "assistant" && block?.type === "tool_use") {
          if (block.name === "Read" && typeof block.input?.file_path === "string") reads.set(block.id, key(resolve(cwd, nativePath(block.input.file_path))));
          else if ((block.name === "Bash" || block.name === "PowerShell") && typeof block.input?.command === "string") commands.set(block.id, { command: block.input.command, cwd, background: block.input.run_in_background === true });
        }
        if (entry.type !== "user" || block?.type !== "tool_result" || block.is_error) continue;
        const text = textOf(block.content);
        // Con Read cuentan las líneas numeradas que el host devolvió, no las que se pidieron: un resultado sin ellas no entregó nada.
        const target = wanted.get(reads.get(block.tool_use_id));
        if (target) for (const [, line] of text.matchAll(/^[ \t]*(\d+)[\t→]/gm)) target.seen.add(Number(line));
        const issued = commands.get(block.tool_use_id);
        if (issued && !issued.background && !entry.toolUseResult?.backgroundTaskId) credit(issued.command, issued.cwd, arrivedInClaude(text));
      }
    });

    const missing = require.filter(({ file, startLine, endLine }) => {
      const { seen } = wanted.get(key(file));
      for (let line = startLine; line <= endLine; line += 1) if (!seen.has(line)) return true;
      return false;
    });
    // Un solo bloqueo por compactación. La clave es el límite, no la sesión: una sesión reanudada con otro identificador no vuelve a
    // bloquear por una compactación ya atendida. Un límite sin identificador propio (Codex) se distingue por la ruta de su registro,
    // para que dos sesiones sobre el mismo árbol tengan cada una su bloqueo. Si la carpeta de marcadores no se puede usar, el
    // marcador va suelto en la carpeta temporal; y si tampoco ahí, no se bloquea: sin poder anotarlo, bloquearía en cada turno.
    const name = createHash("sha256").update(limit.identity).digest("hex");
    const markers = [join(REOPEN_DIR, name), join(tmpdir(), `lore-plugin-reopen-${name}`)];
    const mark = (suffix = "") => {
      for (const marker of markers) {
        try { if (marker === markers[0]) mkdirSync(REOPEN_DIR, { recursive: true }); writeFileSync(`${marker}${suffix}`, new Date().toISOString()); return true; } catch { /* se prueba el siguiente lugar */ }
      }
      return false;
    };
    const marked = (suffix = "") => markers.some((marker) => existsSync(`${marker}${suffix}`));
    const lost = gone.size === 0 ? "" : ` De lo que se pidió al compactar, esto ya no se puede leer, así que no hace falta: ${[...gone.values()].slice(0, 3).join("; ")}${gone.size > 3 ? `; y ${gone.size - 3} más` : ""}.`;
    if (missing.length > 0 && !marked()) {
      // Corto a propósito: lo que sale aquí lo ve también la persona. El agente necesita la orden, las rutas y las líneas; nada más.
      const message = `Después de compactar ${missing.length === 1 ? "queda 1 lectura pendiente" : `quedan ${missing.length} lecturas pendientes`} para retomar el trabajo.${saved ? "" : " No se encontró lo que el aviso pidió al compactar: esta lista se volvió a calcular y puede no ser la misma."}${lost}`;
      const KIND = { sheet: "la hoja de la operación", state: "archivo de estado", index: "índice propio" };
      const what = ({ kind, pointer }) => (kind === "section" ? `sección de criterio «${pointer}»` : KIND[kind] ?? kind);
      const span = ({ startLine, endLine }) => (startLine === 1 ? (endLine === 1 ? "primera línea" : `primeras ${endLine} líneas`) : startLine === endLine ? `línea ${startLine}` : `líneas ${startLine} a ${endLine}`);
      const path = ({ file }) => file.replaceAll("\\", "/");
      // Una línea por lectura; una sección que se pidió en varias lecturas dice qué tramo es cada una.
      const each = missing.map((piece) => `- ${path(piece)}: ${span(piece)} (${what(piece)}${piece.group.length > 1 ? `, tramo ${piece.group.indexOf(piece) + 1} de ${piece.group.length}` : ""})`);
      const order = `Lee ahora estas líneas, y solo estas: cada lectura cabe en una llamada y no hace falta el archivo entero. Si el host rechaza una con un error, dilo citando el error. ${ROUTINE}`;
      let reason = `${message} ${order}\n${each.join("\n")}`;
      if (bytesOf(reason) > REASON_LIMIT_BYTES) {
        // No cabe: los tramos seguidos de una misma sección se juntan en una línea, con sus cortes; y si ni así, se nombran las
        // lecturas que quepan y se dice cuántas quedan. Todas siguen exigidas.
        const groups = [];
        for (const piece of missing) {
          const last = groups.at(-1);
          if (last && last[0].group === piece.group && last.at(-1).endLine + 1 === piece.startLine) last.push(piece);
          else groups.push([piece]);
        }
        const lines = groups.map((group) => (group.length === 1
          ? `- ${path(group[0])}: ${span(group[0])} (${what(group[0])}${group[0].group.length > 1 ? `, tramo ${group[0].group.indexOf(group[0]) + 1} de ${group[0].group.length}` : ""})`
          : `- ${path(group[0])}: líneas ${group[0].startLine} a ${group.at(-1).endLine}, en ${group.length} lecturas: ${group.map(({ startLine, endLine }) => `${startLine} a ${endLine}`).join("; ")} (${what(group[0])})`));
        const rest = (from) => { const left = groups.slice(from).reduce((sum, group) => sum + group.length, 0); return left === 0 ? [] : [`- y ${left === 1 ? "1 lectura más" : `${left} lecturas más`} que este mensaje no alcanza a nombrar: están en el aviso de la compactación y entre las secciones que la hoja de la operación declara bajo «Criterio». Léelas también.`]; };
        let keep = groups.length;
        const build = () => `${message} ${order}\n${[...lines.slice(0, keep), ...rest(keep)].join("\n")}`;
        while (keep > 0 && bytesOf(build()) > REASON_LIMIT_BYTES) keep -= 1;
        reason = build();
      }
      // Con `stop_hook_active` el agente ya fue devuelto una vez en este turno: se suelta para no encerrarlo, y el bloqueo no se gasta.
      if (data.stop_hook_active) { process.stdout.write(JSON.stringify({ systemMessage: message })); result = "habló"; }
      // El marcador se escribe solo cuando de verdad se bloquea, y se bloquea solo si se pudo escribir.
      else if (mark()) { process.stdout.write(JSON.stringify(returnToAgent(data, reason))); result = "bloqueó"; }
      else process.stdout.write(JSON.stringify({ systemMessage: `${message} No se pudo anotar en la carpeta temporal, así que este aviso no detiene el turno.` })), result = "habló";
    } else if (missing.length === 0 && gone.size > 0 && !marked() && !marked(".nota") && mark(".nota")) {
      // Nada que exigir, pero parte de lo pedido ya no existe: se dice una vez.
      process.stdout.write(JSON.stringify({ systemMessage: `Las lecturas de después de compactar están completas.${lost}` }));
      result = "habló";
    }
  }
  registra(result);
} catch (error) {
  registra("falló", error?.name ?? "Error");
  // Sin transcript legible no se inventa una falta ni se impide terminar; y un fallo por dentro no gasta el bloqueo.
}
