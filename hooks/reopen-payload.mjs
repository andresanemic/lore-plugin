// Cuánto texto puede entregar el kit al modelo cuando una sesión abre, se reanuda o compacta.
// Medido por host; el registro está en la operación de la 2.6.2 (capacidad-por-host.md, 2026-12-22).
// 0 significa «sin medir»: ahí no se entrega nada y se exige la lectura.
// Claude Code 2.1.356: 9 KB llegan enteros; con 12 KB el modelo recibe 2 KB y la ruta de un archivo.
// OpenCode 2.1.4: 24 KB llegan enteros, pero el texto añadido al sistema no sigue en la petición siguiente.
export const HOST_CAPACITY_BYTES = { claude: 9216, codex: 0, opencode: 24576 };

// Qué se entrega y qué se exige cuando una sesión acaba de compactar (2.6.2, tramo A, con las enmiendas 1, 2 y 3 de la spec).
// Este módulo decide; no escribe, no bloquea y no toma el candado de la operación: lo consumen el aviso de apertura, el guardia del
// cierre del turno, el adaptador de OpenCode y el comando `operation sheet`, que dice de antemano qué se exigiría en cada host.
//
// Las reglas, en el orden en que se aplican:
// 0. Qué operación se toma cuando hay más de una abierta. El kit no lo sabe con certeza (enmienda 3): toma la última que la sesión
//    modificó, según la marca que deja la CLI de operaciones, si esa operación sigue abierta en el árbol; solo si no hay marca que
//    valga, la del último comando de la CLI que el registro de la sesión trae y que se entiende entero; y si ninguno decide,
//    ninguna. `servedBy` dice de dónde salió, para que el aviso lo diga y nombre las demás abiertas.
// 1. Con una operación abierta y su hoja sana, las piezas son la hoja rendida (con el marcador) y las secciones de criterio que la
//    hoja declara. Una pieza se entrega entera o no se entrega. Primero la hoja; si cabe, las secciones de menor a mayor mientras
//    quepan, y el resto se exige: una ley larga declarada primero no hace exigir las chicas que cabían. Lo entregado y lo exigido
//    salen en el orden en que la hoja declara. Con hoja nunca se pide además el estado ni el índice, y no hay un tope de conjunto:
//    se entrega o se exige exactamente lo declarado.
// 2. Nada declarado se pierde: ninguna pieza queda sin entregar ni exigir, en ningún host, pese lo que pese. Una sección que creció
//    después de declararla no apaga la hoja: se entrega si cabe y, si no, se exige. La única sección que no se exige es la que ya
//    no está donde el puntero dice: esa se avisa con su archivo.
// 3. Lo exigido lleva líneas que existen y tramos que caben en una lectura: una sección larga se exige en varios tramos seguidos.
// 4. La hoja se trata como dañada solo si ella misma no se puede leer, trae algo que el comando rechazaría o sus campos guardados
//    exceden su tope. Si lo que creció fue el marcador, se entrega igual y sus bytes reales cuentan contra la capacidad.
// 5. Sin operación, sin hoja, con la hoja dañada o sin saber cuál de varias operaciones sirve la sesión, se piden el archivo de
//    estado y el índice propio, cada uno desde su inicio y con las líneas que caben en una lectura.
// 6. Nunca se exige el contrato, el enrutamiento ni nada del área madre que la hoja no haya declarado como criterio.
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fasesFileOf, loadOperationStateSync, operationEntry } from "../skills/vespi/core/operation-state.mjs";
import { READ_LIMIT_BYTES, readSheet, renderSheet, resolveCriterion, sheetCommand, sheetPath, sheetStaleness } from "../skills/vespi/core/operation-sheet.mjs";
import { readServedOperation } from "./lore-state.mjs";
import { resolveLoreRoot } from "./session-opening-context.mjs";

const REMINDER_LIMIT = 10;

const bytesOf = (text) => Buffer.byteLength(text, "utf8");
// Sin BOM y con LF, como mide la hoja: un archivo guardado desde Windows pesa y se numera igual.
const linesOf = (file) => {
  const lines = readFileSync(file, "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
};
// Los verbos con que se lee un archivo desde la herramienta de shell de Codex: un git diff o un apply_patch que lo nombran no lo abrieron.
const READ_VERB = /get-content|\bgc\b|\bcat\b|readalltext|\bmore\b|\bless\b|\bhead\b|\btail\b|sed\s+-n/i;
const same = (file) => (process.platform === "win32" ? file.toLowerCase() : file);

// Codex guarda su sesión en otro formato: es la regla con que el guardia ya distingue sus entradas.
const isCodex = (entry) => entry?.type === "response_item" || entry?.type === "compacted";
export function detectHost(entries) {
  return Array.isArray(entries) && entries.some(isCodex) ? "codex" : "claude";
}

export function capacityFor(host) {
  const forced = process.env.LORE_REOPEN_CAPACITY_BYTES;
  if (typeof forced === "string" && /^\d+$/.test(forced.trim())) return Number(forced.trim());
  return Object.hasOwn(HOST_CAPACITY_BYTES, host) ? HOST_CAPACITY_BYTES[host] : 0;
}

// Cuántas líneas desde el inicio caben en maxBytes, contando el salto de cada una. 0 si el archivo no se lee, si su primera línea ya
// excede o si el tope no es un número.
export function linesWithin(file, maxBytes) {
  if (!Number.isFinite(maxBytes)) return 0;
  let lines;
  try { lines = linesOf(file); } catch { return 0; }
  let used = 0;
  let count = 0;
  for (const line of lines) {
    used += bytesOf(line) + 1;
    if (used > maxBytes) break;
    count += 1;
  }
  return count;
}

// El comando de una llamada de Codex llega dentro de un JSON (`{"command": "…"}` o un arreglo); si no se puede leer así, vale el texto.
// Un arreglo que empieza por una shell (`["bash", "-lc", "…"]`) trae el comando en su último elemento. La carpeta en que corrió viene en
// `workdir` o en `cwd`, cuando viene.
function codexCommand(raw) {
  try {
    const { command, workdir, cwd } = JSON.parse(raw);
    const where = typeof workdir === "string" && workdir ? workdir : typeof cwd === "string" && cwd ? cwd : null;
    if (typeof command === "string") return { command, cwd: where };
    if (Array.isArray(command) && command.every((part) => typeof part === "string")) {
      return { command: command.length >= 3 && /^(?:ba|z|da)?sh$|^pwsh$|^powershell$|^cmd$/.test(programOf(command[0]).replace(/\.exe$/, "")) ? command.at(-1) : command.join(" "), cwd: where };
    }
  } catch { /* no era JSON: el texto tal cual */ }
  return { command: raw, cwd: null };
}

// Si la salida de una llamada de Codex dice que no terminó bien: la cabecera «Script failed» de la herramienta `exec`, o un
// `exit_code` distinto de cero en el objeto de la salida (antes de su texto, o en `metadata` en la forma vieja).
function codexFailed(output) {
  let body = Array.isArray(output) ? output.map((part) => part?.text ?? "").join("") : String(output ?? "");
  const head = /^(Script [^\n]*)\n(?:Wall time[^\n]*\n)?(?:Output:\n?)?/.exec(body);
  if (head && /^Script failed\b/.test(head[1])) return true;
  body = body.slice(head ? head[0].length : 0).replace(/^Warning: truncated output[^\n]*\n(?:Total output lines:[^\n]*\n)?\n?/, "");
  if (!/^\s*\{/.test(body)) return false;
  try {
    const parsed = JSON.parse(body);
    const code = parsed?.exit_code ?? parsed?.metadata?.exit_code;
    return Number.isInteger(code) && code !== 0;
  } catch {
    const at = body.indexOf('"output":"');
    const code = /"exit_code"\s*:\s*(-?\d+)/.exec(at >= 0 ? body.slice(0, at) : "");
    return code !== null && Number(code[1]) !== 0;
  }
}

// Lo que el agente hizo antes del límite de compactación: los comandos que corrió, cada uno con la carpeta en que corrió si el
// registro la trae, y los archivos que abrió, en orden.
function before(entries, boundary) {
  const commands = [];
  const reads = [];
  // Cada comando con el identificador de su llamada: su resultado dice si el host lo registró como fallido.
  const issued = new Map();
  for (const entry of boundary >= 0 ? entries.slice(0, boundary) : entries) {
    if (isCodex(entry)) {
      const item = entry.payload;
      const command = typeof item?.input === "string" ? item.input : typeof item?.arguments === "string" ? item.arguments : null;
      if ((item?.type === "custom_tool_call_output" || item?.type === "function_call_output") && issued.has(item.call_id) && codexFailed(item.output)) issued.get(item.call_id).failed = true;
      if ((item?.type === "custom_tool_call" || item?.type === "function_call") && command !== null) {
        commands.push(codexCommand(command));
        issued.set(item.call_id, commands.at(-1));
        // En Codex se lee con un comando; las rutas llegan dentro de un JSON, con las barras escapadas.
        if (READ_VERB.test(command)) for (const [path] of command.replace(/\\+/g, "/").matchAll(/[^\s"'`=,;()]*\.md\b/g)) reads.push({ cwd: null, path });
      }
      continue;
    }
    if (!Array.isArray(entry?.message?.content)) continue;
    if (entry.type === "user") {
      for (const block of entry.message.content) if (block?.type === "tool_result" && block.is_error && issued.has(block.tool_use_id)) issued.get(block.tool_use_id).failed = true;
      continue;
    }
    if (entry.type !== "assistant") continue;
    for (const block of entry.message.content) {
      if (block?.type !== "tool_use") continue;
      if (block.name === "Read" && typeof block.input?.file_path === "string") reads.push({ cwd: entry.cwd ?? null, path: block.input.file_path });
      else if (typeof block.input?.command === "string") {
        commands.push({ command: block.input.command, cwd: typeof entry.cwd === "string" && entry.cwd ? entry.cwd : null });
        issued.set(block.id, commands.at(-1));
      }
    }
  }
  return { commands, reads };
}

// El nombre del programa de una palabra: sin carpeta y en minúsculas.
function programOf(word) {
  return word.split(/[\\/]/).at(-1).toLowerCase();
}

// --- el respaldo: qué operación nombró el último comando de la CLI de operaciones (enmiendas 2 y 3) --------------------------------
//
// Solo vale donde no hay marca de sesión. Lee un comando del registro como lo lee una shell y responde una de tres cosas:
// - que el comando no tiene que ver con la CLI de operaciones (se sigue mirando hacia atrás);
// - la operación que nombró, cuando lo entiende ENTERO;
// - que no sabe, cuando el comando toca la CLI de una forma que no entiende. Ahí no se sigue mirando hacia atrás: lo que hubo antes
//   ya no es «lo último», y elegirlo sería adivinar (enmienda 3, punto 4).
//
// Lo que entiende: órdenes separadas por `;`, salto de línea o una tubería, cada una con su programa y sus palabras; una orden hecha
// solo de asignaciones con un valor literal (`K=…/lore-plugin.mjs; O="--root . --id op-…"`), cada nombre asignado una sola vez; un
// `cd` a una carpeta escrita; y la CLI lanzada sola o con `node`: `operation-cli.mjs <comando>` (la forma que enseña la skill),
// `lore-plugin.mjs operation <comando>`, `lore-plugin operation …` (el programa instalado) o `lore-cli.mjs operation …` (la entrada
// local), con asignaciones de entorno o `time` delante, con un solo `--id` escrito y con un `--root` que resuelve a este árbol.
// Un texto que solo cita el comando no cuenta: el cuerpo de un heredoc, lo que sigue a un `#`, o los argumentos de un programa
// que solo muestra o busca texto (`echo`, `grep`, `cat`, `git`…).
//
// Y una variable por su nombre, LORE_CLI, sin que el comando la asigne: las órdenes escritas del kit usan una sola forma, la entrada
// local del host en una variable que el documento define una vez, `node "$LORE_CLI" operation …` y, en PowerShell,
// `node "$env:LORE_CLI" operation …`. Lo normal es que el comando del registro no traiga la asignación. Ahí la palabra vale por
// `lore-cli.mjs`: es la única variable que el kit enseña, y leerla no es adivinar. Si el comando sí la asigna (`LORE_CLI=…`, o
// `$env:LORE_CLI = "…"` en PowerShell), vale lo asignado: otro programa, o dos asignaciones, y ya no se entiende. Ninguna otra
// variable sin asignar se lee, tampoco una de PowerShell.
//
// Lo que no entiende, y ante lo cual responde que no sabe si el comando nombra la CLI: una continuación de línea, una sustitución
// de comando (`$(…)` o comillas invertidas), paréntesis o llaves, un encadenado con `&&` o `||`, palabras de control (`if`,
// `for`, `while`…), todo lo que reasigna una variable (`export`, `declare`, `local`, `read`, una segunda asignación), una
// variable que el comando no asignó, otro programa delante (`env`, `timeout`, `npx`, `xargs`, `bash -c`…), opciones de `node`
// que no sean de avisos, `--help`, más de un `--id`, un `--id` sin `--root`, y un `--root` que apunta a otra carpeta o que
// es relativo sin que se sepa desde dónde. Que el comando haya fallado no se mira: el registro de la orden no lo dice.
const PREFIX_WORDS = new Set(["time", "!"]);
const COMPOUND_WORDS = new Set(["if", "then", "else", "elif", "fi", "for", "do", "done", "while", "until", "case", "esac", "select", "function",
  "export", "declare", "local", "typeset", "readonly", "read", "unset", "set", "let", "eval", "source", "."]);
// Programas que solo muestran, buscan o mueven texto y archivos: lo que llevan como argumento no se ejecuta.
const INERT = new Set(["echo", "printf", "cat", "grep", "egrep", "rg", "git", "ls", "cd", "pwd", "head", "tail", "wc", "sed", "findstr", "type", "more", "less",
  "mkdir", "rm", "cp", "mv", "touch", "test", "[", "true", "false", "sleep", "write-output", "write-host", "get-content", "gc", "select-string", "get-childitem"]);
const NODE_OPTIONS = /^--(?:no-warnings|no-deprecation|enable-source-maps)$/;
const LOOKS = new Set(["status", "prompt", "entry", "count", "recommend", "capability", "trust", "effect-permission"]);
const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;
// La variable con que las órdenes escritas del kit nombran la entrada local del host, y sus formas de PowerShell.
const KIT_VARIABLE = "LORE_CLI";
const KIT_ENV = /^\$(?:\{[Ee][Nn][Vv]:LORE_CLI\}|[Ee][Nn][Vv]:LORE_CLI)$/;
const KIT_ENV_ASSIGNMENT = /^\$[Ee][Nn][Vv]:LORE_CLI=([\s\S]*)$/;
const CLI_NAME = "(?:operation-cli\\.mjs|lore-plugin(?:\\.mjs)?|lore-cli\\.mjs)";
// La CLI nombrada dentro de una palabra: como programa, al final de una ruta o dentro de un texto entre comillas.
const MENTION = new RegExp(`(?:^|[\\\\/\\s"'=(])${CLI_NAME}(?=$|[\\s"';|&)])`, "i");
const WRAPPED = new RegExp(`${CLI_NAME}|\\boperation\\b[\\s\\S]*--id\\b`, "i");

// Una ruta escrita en un comando, vista desde `cwd`; null si no se puede saber a qué carpeta apunta.
function placed(cwd, path) {
  if (typeof path !== "string" || path === "" || path.startsWith("~") || path.includes("$")) return null;
  // Git Bash escribe C:/x como /c/x.
  const native = process.platform === "win32" ? path.replace(/^\/([A-Za-z])(?=\/|$)/, "$1:") : path;
  if (isAbsolute(native) && !(process.platform === "win32" && /^[\\/](?![\\/])/.test(native))) return resolve(native);
  return cwd === null || isAbsolute(native) ? null : resolve(cwd, native);
}

// undefined: el comando no toca la CLI de operaciones. null: la toca y no se entiende entero. Un texto: el `--id` de su última
// llamada a la CLI, entendida entera y sobre este árbol.
export function cliUse(command, { cwd = null, base }) {
  if (/^\s*\*\*\* Begin Patch/.test(command)) return undefined;
  let where = typeof cwd === "string" && cwd ? resolve(cwd) : null;
  let related = false;
  let doubt = false;
  // Lo que deja al comando sin entenderse entero si además toca la CLI: una sustitución, una continuación, un grupo o un encadenado.
  let opaque = false;
  let executed = false;
  let last;
  let words = [];
  let open = new Set();
  // De la orden en curso: las palabras que eran la variable del kit en su forma de PowerShell (`quoted`) y las que nombran la
  // variable del kit sin que el comando la haya asignado (`byName`).
  let quoted = new Set();
  let byName = new Set();
  let word = null;
  let quote = null;
  // De la palabra en curso: si no lleva comillas (su valor se parte en palabras), si lleva comillas simples (no es una variable) y
  // si trae un `$` fuera de comillas simples (algo que la shell expande).
  let bare = true;
  let literal = false;
  let expands = false;
  const heredocs = [];
  // Nombre → valor asignado en este comando, tal como está escrito; null si se asignó más de una vez.
  const variables = new Map();
  const endWord = () => {
    if (word !== null) {
      const named = literal ? null : /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/.exec(word);
      const powershell = !literal && KIT_ENV.test(word);
      const name = named ? named[1] ?? named[2] : powershell ? KIT_VARIABLE : null;
      const value = name === null ? undefined : variables.get(name);
      if (powershell) quoted.add(words.length);
      if (name === KIT_VARIABLE && !variables.has(name)) byName.add(words.length);
      const push = (text, pending) => { if (pending) open.add(words.length); words.push(text); };
      if (typeof value !== "string") push(word, expands);
      // Un valor que a su vez nombra otra variable no se vuelve a leer: queda sin resolver.
      else if (bare) for (const part of value.split(/\s+/).filter(Boolean)) push(part, part.includes("$"));
      else push(value, value.includes("$"));
    }
    word = null;
    bare = true;
    literal = false;
    expands = false;
  };
  const endOrder = () => {
    endWord();
    const order = words;
    const pending = open;
    const powershell = quoted;
    const kit = byName;
    words = [];
    open = new Set();
    quoted = new Set();
    byName = new Set();
    if (order.length === 0) return;
    // PowerShell: `$env:LORE_CLI = "…"`, con o sin espacios. Es la asignación de la única variable que el kit enseña; vale lo
    // asignado si es una sola palabra, y una segunda asignación la deja sin valor. Otra variable de PowerShell sigue sin entenderse.
    const spaced = powershell.has(0) && order[1] === "=";
    const joined = spaced ? null : KIT_ENV_ASSIGNMENT.exec(order[0]);
    if (spaced || (joined && order.length === 1)) {
      const assigned = spaced ? (order.length === 3 ? order[2] : null) : joined[1];
      variables.set(KIT_VARIABLE, variables.has(KIT_VARIABLE) ? null : assigned);
      return;
    }
    if (order.every((each) => ASSIGNMENT.test(each))) {
      for (const each of order) {
        const [, name, value] = ASSIGNMENT.exec(each);
        variables.set(name, variables.has(name) ? null : value);
      }
      return;
    }
    let at = 0;
    while (at < order.length && PREFIX_WORDS.has(order[at])) at += 1;
    while (at < order.length && ASSIGNMENT.test(order[at])) at += 1;
    if (at >= order.length) return;
    const head = programOf(order[at]).replace(/\.exe$/, "");
    if (COMPOUND_WORDS.has(head) || /^\$/.test(order[at])) opaque = true;
    if (head === "cd") where = order.length === at + 2 && !pending.has(at + 1) ? placed(where, order[at + 1]) : null;
    let odd = false;
    let script = at;
    if (head === "node") {
      script += 1;
      while (script < order.length && order[script].startsWith("-")) { odd ||= !NODE_OPTIONS.test(order[script]); script += 1; }
    }
    // El nombre del programa vale aunque su carpeta venga en una variable sin resolver (`"$HOME/…/lore-cli.mjs"`): lo que cuenta
    // es el archivo, y ese está escrito.
    // Y la variable del kit, sin asignar en el comando, vale por la entrada local: se cuenta por su nombre.
    const program = script >= order.length ? "" : kit.has(script) ? "lore-cli.mjs" : !programOf(order[script]).includes("$") ? programOf(order[script]) : "";
    const family = program === "operation-cli.mjs" || program === "lore-plugin.mjs" || program === "lore-plugin" || program === "lore-cli.mjs";
    const from = program === "operation-cli.mjs" ? script + 1 : family && order[script + 1] === "operation" ? script + 2 : -1;
    if (from < 0) {
      // Otro subcomando del mismo programa (`lore-plugin.mjs mycelium …`) se entiende, y no es la CLI de operaciones.
      if (family && !odd) return;
      const names = order.slice(at).some((each) => MENTION.test(each))
        || (order.includes("operation") && (order.some((each) => each === "--id" || each.startsWith("--id=")) || [...pending].some((index) => index >= at)));
      if (names && !INERT.has(head)) { related = true; doubt = true; }
      return;
    }
    const args = order.slice(from);
    const valuesOf = (flag) => args.flatMap((each, index) => (each === flag ? [args[index + 1] ?? ""] : each.startsWith(`${flag}=`) ? [each.slice(flag.length + 1)] : []));
    const ids = valuesOf("--id");
    const roots = valuesOf("--root");
    const unresolved = [...pending].some((index) => index >= at && index !== script);
    // Sin --id no nombra ninguna operación (`entry`, `hold`): se entiende y no decide nada.
    if (!unresolved && ids.length === 0) return;
    // Un comando que solo mira (`status`, `prompt`, `entry`, `sheet` sin carga) no cambia la operación: entendido entero, no decide
    // nada, igual que no mueve la marca de sesión (enmienda 3, punto 1; revisión 4, hallazgo 10).
    if (!unresolved && !odd && (LOOKS.has(args[0]) || (args[0] === "sheet" && !args.some((each) => /^--(?:json|file)(?:=|$)/.test(each))))) return;
    related = true;
    const root = roots.length === 1 ? placed(where, roots[0]) : null;
    if (odd || unresolved || args.includes("--help") || args.includes("-h") || ids.length !== 1 || root === null || same(root) !== same(base)) { doubt = true; return; }
    last = ids[0];
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote === "$'") {
      // Dentro de $'…' la barra invertida sí escapa, también a la comilla simple.
      if (char === "\\" && index + 1 < command.length) { word += command[index + 1]; index += 1; }
      else if (char === "'") quote = null;
      else word += char;
    } else if (quote === "'") {
      // Entre comillas simples nada se interpreta, tampoco la barra invertida.
      if (char === "'") quote = null;
      else word += char;
    } else if (char === "\\" && (command[index + 1] === "\n" || (command[index + 1] === "\r" && command[index + 2] === "\n"))) {
      opaque = true;
      index += command[index + 1] === "\r" ? 2 : 1;
    } else if (char === "\\" && (command[index + 1] === '"' || command[index + 1] === "'")) {
      word = `${word ?? ""}${command[index + 1]}`;
      index += 1;
    } else if (char === "`" || (char === "$" && command[index + 1] === "(")) {
      // Una sustitución de comando (o, en PowerShell, una continuación o un escape): lo que hay dentro se ejecuta y no se lee.
      opaque = true;
      executed = true;
      expands = true;
      word = `${word ?? ""}${char}`;
    } else if (quote !== null) {
      if (char === quote) quote = null;
      else { expands ||= char === "$"; word += char; }
    } else if (char === "$" && command[index + 1] === "'") {
      quote = "$'";
      word ??= "";
      bare = false;
      literal = true;
      index += 1;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= "";
      bare = false;
      literal ||= char === "'";
    } else if (char === "#" && word === null) {
      // Un comentario llega hasta el final de la línea.
      while (index + 1 < command.length && command[index + 1] !== "\n") index += 1;
    } else if (char === "<" && command[index + 1] === "<") {
      // Un heredoc: su cuerpo empieza en la línea siguiente y llega hasta la línea que es solo el delimitador. Un `<<<` no lo es:
      // lo que le sigue no tiene forma de delimitador.
      const opened = /^<<(-?)[ \t]*(?:(['"])(.*?)\2|\\?([^\s|;&<>()'"]+))/.exec(command.slice(index));
      endWord();
      if (opened) {
        heredocs.push({ delimiter: opened[3] ?? opened[4], tabs: opened[1] === "-" });
        index += opened[0].length - 1;
      } else index += 1;
    } else if (char === "\n") {
      endOrder();
      while (heredocs.length > 0) {
        const { delimiter, tabs } = heredocs.shift();
        for (;;) {
          const end = command.indexOf("\n", index + 1);
          const line = command.slice(index + 1, end === -1 ? command.length : end).replace(/\r$/, "");
          index = end === -1 ? command.length : end;
          // La shell cierra el heredoc solo con una línea que es exactamente el delimitador; con `<<-` admite tabuladores delante.
          if (end === -1 || (tabs ? line.replace(/^\t+/, "") : line) === delimiter) break;
        }
      }
    } else if ((char === "&" || char === "|") && command[index + 1] === char) {
      opaque = true;
      endOrder();
      index += 1;
    } else if (/[|;&]/.test(char)) endOrder();
    else if (char === "(" || char === ")" || ((char === "{" || char === "}") && word === null)) {
      opaque = true;
      endWord();
    } else if (/[\s<>]/.test(char)) endWord();
    else { expands ||= char === "$"; word = `${word ?? ""}${char}`; }
  }
  endOrder();
  // Algo se ejecutó dentro de una sustitución y el comando nombra la CLI en alguna parte: pudo ser ella.
  if (executed && WRAPPED.test(command)) related = true;
  if (!related) return undefined;
  return doubt || opaque || last === undefined ? null : last;
}

// El comando que declara la operación de la sesión, con la misma ruta y raíz que el de la hoja.
export const currentCommand = (base) => sheetCommand(base).replace(/ sheet /, " current ");

// El respaldo: la operación del último comando de la CLI de operaciones que se entiende entero, si nombra una abierta. Los comandos
// que no tocan la CLI se saltan; ante el primero, yendo hacia atrás, que la toca de una forma que no se entiende, o que nombra una
// operación que no está abierta, devuelve null: no se adivina. No cuentan el comando que solo mira ni el que el host registró como
// fallido. Lo que el registro no dice es si la CLI rechazó un comando cuya salida pasó por una tubería: ese sigue contando.
function served(open, commands, base) {
  for (const { command, cwd, failed } of commands.toReversed()) {
    const use = cliUse(command, { cwd, base });
    if (use === undefined) continue;
    // Un comando que el host registró como fallido no cambió nada: entendido entero, no decide, y se sigue mirando hacia atrás.
    if (failed && use !== null) continue;
    return use !== null && open.includes(use) ? use : null;
  }
  return null;
}

/** Las operaciones de este árbol que la sesión cambió, o quiso cambiar, con la CLI: las de cada comando de su registro que se entiende entero. */
export function operationsChanged(entries, base) {
  const { commands } = before(Array.isArray(entries) ? entries : [], -1);
  return new Set(commands.flatMap(({ command, cwd }) => { try { const use = cliUse(command, { cwd, base }); return typeof use === "string" ? [use] : []; } catch { return []; } }));
}

function fallback(root) {
  const asked = [];
  const notices = [];
  for (const [kind, file] of [["state", fasesFileOf(root)], ["index", join(root, "lore", "index.md")]]) {
    let total;
    try { total = linesOf(file).length; } catch { continue; }
    const endLine = linesWithin(file, READ_LIMIT_BYTES);
    if (endLine > 0) asked.push({ file, kind, startLine: 1, endLine });
    else if (total > 0) notices.push(`La primera línea de ${file} pesa más de ${READ_LIMIT_BYTES} bytes: no se pide su lectura.`);
  }
  return { asked, notices };
}

// El comando de la hoja como se puede copiar (sheetCommand): la CLI como la enseña la skill, con su ruta y con la raíz del árbol
// puesta. Los avisos lo llevan completo, de modo que quien los muestra no tiene que remendarlos.
const HOW_TO_CREATE = (base, id) => `${sheetCommand(base)} --id ${id} --json '{"meta":"…","quienJuega":"…","donde":{"plan":"…"},"criterio":["lore/principios.md#Encabezado"]}'`;

// `operation` es opcional: quien ya sabe qué operación sirve la dice, y entonces no se deduce de nada. `sessionId` es el identificador
// de la sesión del host: con él se lee la marca que dejó la CLI de operaciones, antes de mirar el registro.
// Nunca lanza por lo que le llega: sin raíz devuelve un resultado vacío con su aviso, y un registro que no es una lista vale por vacío.
//
// Devuelve, además de lo que se entrega (`deliver`), lo que se exige (`require`), los avisos y el recordatorio:
// - `open`: los identificadores de las operaciones abiertas en el árbol; null si el archivo de operaciones no se pudo leer o no
//   llegó la raíz. Con varias abiertas y ninguna servida, el aviso las nombra y no repite cuántas son: la cuenta es este dato.
// - `servedBy`: de dónde salió la operación que se toma: "asked" (la dijo quien llama), "only" (hay una sola abierta), "mark" (la
//   última que la sesión modificó, por la marca de la CLI) o "registry" (el último comando de la CLI reconocido en el registro);
//   null si `operation` es null. Con "mark" y "registry" no es una certeza: quien arma el aviso lo dice.
export function buildReopen({ root, host, entries, boundary = -1, capacityBytes = capacityFor(host), operation: asked = null, sessionId = null } = {}) {
  const notices = [];
  if (typeof root !== "string" || root === "") {
    return { operation: null, servedBy: null, open: null, deliver: "", require: [], notices: ["No llegó la raíz del árbol: no se entrega ni se pide nada."], reminder: [] };
  }
  const base = resolveLoreRoot(root) ?? resolve(root);
  const { commands, reads } = before(Array.isArray(entries) ? entries : [], boundary);
  let operation = null;
  let deliver = "";
  let require = null;
  const declared = new Set();

  let open = [];
  let listed = true;
  try {
    const entry = operationEntry({ root: base });
    open = entry.open ? [entry.id, ...entry.also_open] : [];
  } catch (error) {
    listed = false;
    notices.push(`El archivo de operaciones no se pudo leer (${error.message}): no se entrega ninguna hoja.`);
  }
  let servedBy = null;
  if (asked !== null) {
    if (open.includes(asked)) [operation, servedBy] = [asked, "asked"];
    else notices.push(`La operación ${asked} no está abierta en ${base}: no se entrega ninguna hoja.`);
  } else if (open.length === 1) [operation, servedBy] = [open[0], "only"];
  else if (open.length > 1) {
    // Primero la marca que dejó la CLI en esta sesión, que vale solo si nombra una operación abierta de este árbol (enmienda 3, punto
    // 2); el registro, solo si no hay marca que valga.
    const marked = readServedOperation(sessionId, base);
    if (marked !== null && open.includes(marked)) [operation, servedBy] = [marked, "mark"];
    else {
      operation = served(open, commands, base);
      if (operation !== null) servedBy = "registry";
    }
    if (operation === null) {
      const withSheet = open.filter((id) => existsSync(sheetPath(base, id)));
      const without = open.filter((id) => !withSheet.includes(id));
      notices.push([
        ...(withSheet.length > 0 ? [`Operaciones abiertas con hoja: ${withSheet.map((id) => `${id} (${sheetPath(base, id)})`).join("; ")}.`] : []),
        ...(without.length > 0 ? [`Operaciones abiertas sin hoja: ${without.join("; ")}. Una hoja se crea con: ${HOW_TO_CREATE(base, "<id>")}`] : []),
        withSheet.length > 0 ? "No se entrega ninguna hoja: abre la de la operación que estás sirviendo." : "No se entrega ninguna hoja.",
        `Antes de seguir, declara cuál es: ${currentCommand(base)} --id <id>.`,
      ].join(" "));
    }
  }

  const sheet = operation === null ? null : readSheet(base, operation);
  if (operation !== null && sheet === null) {
    notices.push(`La operación ${operation} no tiene hoja. Se crea con: ${HOW_TO_CREATE(base, operation)}`);
  } else if (sheet?.damaged) {
    notices.push(`La hoja ${sheet.path} está dañada (${sheet.reason}): no se entrega ni se pide leerla. Vuelve a escribirla con ${sheetCommand(base)} --id ${operation} --json '{…}'.`);
  } else if (sheet) {
    let text = null;
    // El paso en curso pudo quedar atrás de la operación. Va también aquí, porque donde la hoja no cabe se lee el archivo guardado, que no lo dice.
    try {
      const { moved, last } = sheetStaleness(loadOperationStateSync(base, operation), sheet.written);
      if (moved > 0) notices.push(`El paso en curso de la hoja se escribió el ${sheet.written} y desde entonces ${moved === 1 ? "cambió 1 tarea" : `cambiaron ${moved} tareas`}${last ? ` (la última, ${last.id}: ${last.state})` : ""}: puede haber quedado atrás. Míralo con ${sheetCommand(base)} --id ${operation} y ponlo al día antes de seguirlo.`);
    } catch { /* sin estado no hay con qué comparar */ }
    try { text = renderSheet(base, operation, loadOperationStateSync(base, operation)); } catch (error) {
      notices.push(`La hoja no se entrega ni se pide leerla: ${error.message}.`);
    }
    if (text !== null) {
      const pieces = [{ kind: "sheet", file: sheet.path, text, reads: [{ startLine: 1, endLine: linesOf(sheet.path).length, bytes: sheet.bytes }] }];
      // readSheet no vuelve a resolver los punteros: se resuelven aquí, contra los archivos como están hoy. Un puntero repetido es una sola pieza.
      for (const pointer of new Set(sheet.fields.criterio)) {
        const file = resolve(base, pointer.slice(0, pointer.indexOf("#")));
        declared.add(same(file));
        try {
          const found = resolveCriterion(base, pointer);
          pieces.push({ kind: "section", pointer, file: found.file, reads: found.reads, text: `--- criterio: ${pointer} ---\n${linesOf(found.file).slice(found.startLine - 1, found.endLine).join("\n").trimEnd()}\n` });
        } catch (error) {
          notices.push(error?.code === "AMBIGUOUS"
            ? `Una sección de criterio de la hoja no se pide: «${pointer}» es ambiguo hoy en ${file} (${error.message}). Corrige el puntero con ${sheetCommand(base)} --id ${operation} --json '{…}'.`
            : `Una sección de criterio de la hoja cambió de lugar y no se pide: «${pointer}» ya no resuelve en ${file} (${error.message}). Corrige el puntero con ${sheetCommand(base)} --id ${operation} --json '{…}'.`);
        }
      }
      // Primero la hoja. Si cabe, las secciones de menor a mayor mientras quepan (a igual peso, la declarada antes); el resto se exige.
      // Ninguna pieza queda fuera, y lo entregado sale en el orden en que la hoja declara.
      const [first, ...sections] = pieces;
      const weight = (list) => bytesOf(list.map((piece) => piece.text).join("\n"));
      first.delivered = weight([first]) <= capacityBytes;
      if (first.delivered) {
        const chosen = [first];
        for (const piece of sections.toSorted((a, b) => bytesOf(a.text) - bytesOf(b.text))) {
          if (weight([...chosen, piece]) > capacityBytes) break;
          chosen.push(piece);
          piece.delivered = true;
        }
      }
      deliver = pieces.filter((piece) => piece.delivered).map((piece) => piece.text).join("\n");
      require = [];
      for (const { kind, file, pointer, reads: ranges } of pieces.filter((piece) => !piece.delivered)) {
        for (const { startLine, endLine, bytes } of ranges) {
          require.push({ file, kind, startLine, endLine, ...(pointer === undefined ? {} : { pointer }) });
          if (bytes > READ_LIMIT_BYTES) notices.push(`La línea ${startLine} de ${file} pesa ${bytes} bytes, más que una lectura (${READ_LIMIT_BYTES}): se pide igual, y el host puede devolverla cortada.`);
        }
      }
      if (require.some((piece) => piece.kind === "sheet")) notices.push(`La hoja guardada no trae el marcador (estado de la operación, tareas y paso siguiente). Después de leerla, pídelo al día con: ${sheetCommand(base)} --id ${operation}`);
    }
  }
  if (require === null) {
    const { asked: more, notices: said } = fallback(base);
    require = more;
    notices.push(...said);
  }

  // Los archivos de criterio abiertos antes de compactar que la hoja no declara y que tampoco se exigen: se nombran, no bloquean.
  const skip = new Set([...declared, ...require.map((piece) => same(piece.file))]);
  const opened = new Map();
  for (const { cwd, path } of reads) {
    const file = resolve(cwd ?? base, path);
    if (!/\.md$/i.test(file) || !file.split(/[\\/]/).slice(0, -1).includes("lore") || skip.has(same(file))) continue;
    opened.delete(same(file));
    opened.set(same(file), file);
  }
  const reminder = [...opened.values()].slice(-REMINDER_LIMIT);

  return { operation, servedBy, open: listed ? open : null, deliver, require, notices, reminder };
}
