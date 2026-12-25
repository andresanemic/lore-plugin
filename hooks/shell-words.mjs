// Las palabras de un comando de terminal. La usan la puerta de delegación y la guardia de escrituras; solo importa módulos de node, para que
// ninguna de las dos arrastre a la otra.
import { homedir, tmpdir } from "node:os";
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join, parse, resolve } from "node:path";

const windowsPathSlash = (text, index) => text[index - 1] === "." || text[index - 1] === ":" && /[A-Za-z]/.test(text[index - 2] ?? "");

/** Un comando partido en líneas (`\\` en bash, acento grave en PowerShell) es uno solo. */
const joinLines = (text, posix = true) => text.replace(posix ? /\\\r?\n/g : /`\r?\n/g, " ");
/** El cuerpo de un heredoc es texto, no comandos, salvo que se lo entregue a un shell. Una línea puede abrir varios. */
function dropHeredocs(text) {
  const lines = text.split("\n"), kept = [];
  for (let i = 0; i < lines.length; i += 1) {
    kept.push(lines[i]);
    const openings = [...lines[i].matchAll(/(?<!<)<<(?!<)-?\s*(?:\\?([A-Za-z_]\w*)|'([^'\n]+)'|"([^"\n]+)")/g)];
    if (openings.length === 0) continue;
    const toShell = /(?:^|[;&|(\s])(?:ba)?sh(?:\s+-\w+)*\s*$/.test(lines[i].slice(0, openings[0].index)) || /\|\s*(?:ba)?sh\b/.test(lines[i].slice(openings[0].index));
    for (const [, bare, single, double] of openings) {
      const word = bare ?? single ?? double, closes = (line) => { const rest = line.trimStart(); return rest.startsWith(word) && /^(?:\s|$)/.test(rest.slice(word.length)); };
      const end = lines.findIndex((line, at) => at > i && closes(line));
      if (end < 0) break;
      kept.push(...(toShell ? lines.slice(i + 1, end) : []), lines[end].trimStart().slice(word.length));
      i = end;
    }
  }
  return kept.join("\n");
}
/** Un comentario no corre, y un apóstrofo dentro de él no abre comillas. */
function dropComments(text, posix) {
  let kept = "", quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (posix && c === "\\" && quote !== "'" && !windowsPathSlash(text, i)) { kept += c + (text[i + 1] ?? ""); i += 1; continue; }
    if (quote) { if (c === quote) quote = ""; kept += c; continue; }
    if (!posix && c === "@") { const end = hereStringEnd(text, i); if (end) { kept += text.slice(i, end); i = end - 1; continue; } }
    if (c === "'" || c === '"') { quote = c; kept += c; continue; }
    if (!posix && c === "<" && text[i + 1] === "#") { const end = text.indexOf("#>", i + 2); i = end < 0 ? text.length : end + 1; kept += " "; continue; }
    if (c === "#" && (i === 0 || /[\s;&|(){}]/.test(text[i - 1]))) { const end = text.indexOf("\n", i); if (end < 0) break; i = end - 1; continue; }
    kept += c;
  }
  return kept;
}
/** Dónde termina una cadena de varias líneas de PowerShell (`@'…'@`) que empieza en `at`; null si no lo es. */
function hereStringEnd(text, at) {
  const quote = text[at + 1];
  if (quote !== "'" && quote !== '"') return null;
  const opening = /[ \t]*\r?\n/y; opening.lastIndex = at + 2;
  if (!opening.test(text)) return null;
  const end = text.indexOf(`\n${quote}@`, opening.lastIndex - 1);
  return end < 0 ? null : end + 3;
}
/** Un texto de terminal sin lo que no son comandos y con cada comando en una línea. */
export const plainCommand = (text, posix = true) => joinLines(dropComments(posix ? dropHeredocs(text) : text, posix), posix);
// `2>&1`, `&>` y `<&3` son redirecciones: ese `&` no separa comandos.
const redirects = (text, i) => text[i] === "&" && ([">", "<"].includes(text[i - 1]) || text[i + 1] === ">") || text[i] === "|" && text[i - 1] === ">";

// Small shell lexer: keep quoted paths together and split only command boundaries.
export function tokenize(text, posix = true) {
  const result = [];
  let word = "", quote = "", escaped = false, windowsPath = false;
  const push = () => { if (word) result.push(word); word = ""; windowsPath = false; };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (escaped) { word += c; escaped = false; continue; }
    if (c === "\\" && quote !== "'") {
      if (!posix || windowsPath || windowsPathSlash(text, i)) { word += c; windowsPath = true; }
      else if (text[i + 1] !== "\n") escaped = true;
      else word += c;
      continue;
    }
    if (quote) { if (c === quote) { quote = ""; windowsPath = false; } else word += c; continue; }
    if (c === "'" || c === '"') { quote = c; windowsPath = /^(?:\.|[A-Za-z]:)\\/.test(text.slice(i + 1)); continue; }
    if (/[;&|\n()]/.test(c) && !redirects(text, i)) { push(); result.push(c); continue; }
    if (/\s/.test(c)) { push(); continue; }
    word += c;
  }
  if (escaped) word += "\\";
  push();
  return result;
}

export function executable(token = "") { return basename(token.replace(/^@/, "").replace(/\\/g, "/")).replace(/\.(?:exe|cmd|bat|com)$/i, "").toLowerCase(); }

export const commandParts = (text, posix = true) => pipedParts(text, posix).map(({ raw }) => raw);
/** Los comandos de un texto; `piped` dice que ese recibe por una tubería lo que escribe el anterior, y `between`, qué los separa. En PowerShell un bloque `{ … }` también separa. */
export function pipedParts(text, posix = true) {
  const parts = [];
  let start = 0, quote = "", escaped = false, between = "";
  const add = (end) => {
    const raw = text.slice(start, end).trim();
    if (raw) { parts.push({ raw, piped: /(?:^|[^|])\|&?\s*$/.test(between), between }); between = ""; }
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (escaped) { escaped = false; continue; }
    if (c === "\\" && quote !== "'") {
      if (!posix || windowsPathSlash(text, i)) continue;
      if (text[i + 1] !== "\n") escaped = true;
      continue;
    }
    if (quote) { if (c === quote) quote = ""; continue; }
    if (!posix && c === "@") { const end = hereStringEnd(text, i); if (end) { i = end - 1; continue; } }
    if (!posix && c === "$" && text[i + 1] === "{") { const end = text.indexOf("}", i); if (end > 0) { i = end; continue; } }
    if (c === "'" || c === '"') { quote = c; continue; }
    if ((posix ? /[;&|\n()]/ : /[;&|\n(){}]/).test(c) && !redirects(text, i)) { add(i); between += c; start = i + 1; }
  }
  add(text.length);
  return parts;
}

// Lo que puede ir delante de un comando sin cambiar cuál es: palabras del shell, bloques y programas que corren a otro.
const KEYWORDS = new Set(["if", "then", "elif", "else", "while", "until", "do", "try", "catch", "finally", "return", "!", "{", "}", "call", "command", "builtin", "exec", "nohup", "time", "env", "timeout", "sudo", "doas", "nice", "ionice", "setsid", "stdbuf", "winpty", "coproc"]);
const PREFIX_VALUES = { env: ["-u", "--unset", "-C", "--chdir"], timeout: ["-k", "--kill-after", "-s", "--signal"], sudo: ["-u", "--user", "-g", "--group", "-h", "--host", "-p", "--prompt", "-D", "--chdir"], doas: ["-u"], nice: ["-n", "--adjustment"],
  ionice: ["-c", "-n", "-p"], stdbuf: ["-i", "-o", "-e"], exec: ["-a"] };
const RUNNERS = ["env", "timeout", "sudo", "doas", "time", "exec", "command", "nice", "ionice", "setsid", "stdbuf", "winpty"];
/** Dónde empieza el comando de verdad, sin lo que lleva delante. Una asignación de PowerShell (`$r = codex …`) también se salta. */
export function commandAt(part) {
  let at = 0;
  for (;;) {
    const word = part[at] ?? "", name = executable(word);
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) { at += 1; continue; }
    if (/^\$[\w:]+$/.test(word) && /^\+?=$/.test(part[at + 1] ?? "")) { at += 2; continue; }
    const assigned = /^\$[\w:]+\+?=(.*)$/.exec(word);
    if (assigned) { if (!assigned[1]) { at += 1; continue; } part[at] = assigned[1]; continue; }
    if (!KEYWORDS.has(name)) return at;
    at += 1;
    if (!RUNNERS.includes(name)) continue;
    while (/^-/.test(part[at] ?? "")) at += (PREFIX_VALUES[name] ?? []).includes(part[at]) ? 2 : 1;
    if (name === "timeout" && part[at]) at += 1;
  }
}
/** Los comandos que un texto de bash corre dentro de comillas dobles: `$(…)` y los acentos graves. */
export function substitutions(raw) {
  const found = [];
  let single = false, double = false;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (single) { single = c !== "'"; continue; }
    if (c === "\\") { i += 1; continue; }
    if (c === '"') double = !double;
    else if (c === "'" && !double) single = true;
    else if (c === "`") { const end = raw.indexOf("`", i + 1); if (end < 0) break; found.push(raw.slice(i + 1, end)); i = end; }
    else if (double && c === "$" && raw[i + 1] === "(") {
      let depth = 1, end = i + 2;
      while (end < raw.length && depth) { if (raw[end] === "(") depth += 1; else if (raw[end] === ")") depth -= 1; end += 1; }
      found.push(raw.slice(i + 2, end - 1)); i = end - 1;
    }
  }
  return found;
}
/** Las familias de comandos cuyo destino se reconoce como escritura. El README copia esta lista y una prueba la compara con las que se ejercen. */
export const SHELL_WRITE_FORMS = [
  { id: "redirect", shell: "posix", en: "output redirection (> and >>)", es: "la redirección de salida (> y >>)" },
  ...["tee", "cp", "mv", "sed -i", "rm", "unlink", "truncate", "git rm", "git mv"].map((name) => ({ id: name.replace(" ", ""), shell: "posix", en: name, es: name })),
  ...["Set-Content", "Add-Content", "Out-File", "Copy-Item", "Move-Item", "Rename-Item", "New-Item", "Remove-Item", "Clear-Content", "Tee-Object"].map((name) => ({ id: name, shell: "powershell", en: name, es: name })),
];
const POWERSHELL_NAMES = { "set-content": "content", sc: "content", "add-content": "content", ac: "content", "out-file": "content", "clear-content": "content", clc: "content", "tee-object": "content", "copy-item": "copy", copy: "copy", cpi: "copy", "move-item": "move", move: "move", mi: "move", "rename-item": "rename", rni: "rename",
  "new-item": "new", ni: "new", "remove-item": "all", del: "all", ri: "all", erase: "all", rd: "all", rmdir: "all" };
const POWERSHELL_VALUES = /^-(?:value|variable|encoding|filter|include|exclude|itemtype|type|erroraction|ea|width|delimiter|stream|credential|inputobject)$/i;

const GLOB_LIMIT = 500;
/** Lo que un comodín nombra hoy en el disco. De los archivos de una misma carpeta bastan unos pocos: todos tienen el mismo dueño. */
function expandGlob(path) {
  const { root } = parse(path);
  let found = [root];
  const parts = path.slice(root.length).split(/[\\/]+/).filter(Boolean);
  parts.forEach((part, i) => {
    if (!/[*?[]/.test(part)) { found = found.map((dir) => join(dir, part)).filter((next) => i === parts.length - 1 || existsSync(next)); return; }
    const matches = { test: comparadorGlob(part, process.platform === "win32") };
    found = found.flatMap((dir) => {
      let entries; try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
      const named = entries.filter(({ name }) => matches.test(name) && (part.startsWith(".") || !name.startsWith(".")));
      if (i < parts.length - 1) return named.filter((entry) => !entry.isFile()).map(({ name }) => join(dir, name));
      // Se nombran todos: los límites de un delegado miran cada archivo, y la pregunta dice cuántos son. Quien solo quiere saber de qué
      // Lore es algo recorta después (`representantes`, en lore-guard.mjs). Los Markdown van delante.
      const files = named.filter((entry) => entry.isFile()).sort((a, b) => Number(/\.md$/i.test(b.name)) - Number(/\.md$/i.test(a.name)));
      return [...named.filter((entry) => !entry.isFile()).slice(0, GLOB_LIMIT), ...files.slice(0, GLOB_LIMIT)].map(({ name }) => join(dir, name));
    }).slice(0, i < parts.length - 1 ? GLOB_LIMIT : undefined);
  });
  return found;
}

const SALTO = (c) => c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029";
// Como compara una expresión regular sin `u` cuando ignora mayúsculas: pasa a mayúscula si queda en un solo carácter y no baja de fuera de ASCII a ASCII.
const SIN_CAJA = (c) => { const m = c.toUpperCase(); return m.length === 1 && !(c.charCodeAt(0) >= 128 && m.charCodeAt(0) < 128) ? m : c; };

/**
 * Los trozos de un comodín: `*` (cualquier tramo), `?` (un carácter), una clase `[...]` si `clases`, y lo demás, literal. Parte el patrón
 * igual que la expresión de antes: una clase necesita al menos un carácter entre los corchetes, y `[!]` es la clase del signo `!`.
 */
function trozosDeComodin(patron, clases, ignoraMayusculas) {
  const trozos = [];
  let sinCierre = false;
  for (let i = 0; i < patron.length; i += 1) {
    const c = patron[i];
    if (c === "*") { while (patron[i + 1] === "*") i += 1; trozos.push({ tramo: true }); continue; }
    if (c === "?") { trozos.push({ uno: true }); continue; }
    if (c === "[" && clases && !sinCierre) {
      const cierra = patron.indexOf("]", i + 1);
      if (cierra < 0) sinCierre = true;
      else if (cierra > i + 1) {
        const dentro = patron.slice(i + 1, cierra), niega = dentro.length > 1 && (dentro[0] === "!" || dentro[0] === "^");
        trozos.push({ clase: new RegExp(`^[${niega ? "^" : ""}${(niega ? dentro.slice(1) : dentro).replace(/[\\\]]/g, "\\$&")}]$`, ignoraMayusculas ? "i" : "") });
        i = cierra;
        continue;
      }
    }
    trozos.push({ lit: ignoraMayusculas ? SIN_CAJA(c) : c });
  }
  trozos.minimo = trozos.reduce((suma, trozo) => suma + (trozo.tramo ? 0 : 1), 0);
  return trozos;
}

// Si `texto` entero calza con los trozos. Lleva, carácter a carácter, el conjunto de trozos en que se puede estar: da lo mismo que una
// expresión regular anclada, sin probar una por una las formas de repartir varios `*`. El costo del recorrido es trozos por texto, y un
// patrón que pide más caracteres de los que el texto tiene se descarta sin recorrerlo.
function calzaTrozos(trozos, texto, ignoraMayusculas) {
  if (trozos.minimo > texto.length) return false;
  const n = trozos.length;
  const cierre = (en) => { for (let i = 0; i < n; i += 1) if (en[i] && trozos[i].tramo) en[i + 1] = 1; };
  let en = new Uint8Array(n + 1), luego = new Uint8Array(n + 1);
  en[0] = 1; cierre(en);
  for (let t = 0; t < texto.length; t += 1) {
    const c = texto[t], salto = SALTO(c), sinCaja = ignoraMayusculas ? SIN_CAJA(c) : c;
    luego.fill(0);
    let alguno = false;
    for (let i = 0; i < n; i += 1) {
      if (!en[i]) continue;
      const trozo = trozos[i];
      if (trozo.tramo) { if (!salto) { luego[i] = 1; alguno = true; } }
      else if (trozo.uno ? !salto : trozo.clase ? trozo.clase.test(c) : trozo.lit === sinCaja) { luego[i + 1] = 1; alguno = true; }
    }
    if (!alguno) return false;
    cierre(luego);
    [en, luego] = [luego, en];
  }
  return en[n] === 1;
}

/**
 * Si `texto` entero calza con `patron`, donde `*` es cualquier tramo y `?` un carácter, sin cruzar un salto de línea; lo demás es literal.
 * Es lo que hacía `new RegExp("^" + patron con .* y . + "$")` en `gitGlob`, sin expresión regular: con varios comodines seguidos de algo
 * que no calza, aquella probaba todas las formas de repartirlos (8 comodines contra 49 caracteres: 6.783 ms).
 */
export function coincideComodin(patron, texto) {
  return calzaTrozos(trozosDeComodin(patron, false, false), texto, false);
}

/**
 * El comparador de un trozo de ruta para `expandGlob`, armado una vez por trozo: admite además clases `[...]` e ignora mayúsculas donde
 * se le pida. Con más de cinco rachas de `*` calza cualquier nombre sin salto de línea, y con una clase mal escrita, cualquier nombre:
 * es lo que hacía la expresión (5 comodines contra un nombre de 255 caracteres: 57.823 ms).
 */
export function comparadorGlob(patron, ignoraMayusculas = false) {
  if ((patron.match(/\*+/g) ?? []).length > 5) return (nombre) => !/[\n\r\u2028\u2029]/.test(nombre);
  let trozos;
  try { trozos = trozosDeComodin(patron, true, ignoraMayusculas); } catch { return () => true; }
  return (nombre) => calzaTrozos(trozos, nombre, ignoraMayusculas);
}
export const coincideGlob = (patron, nombre, ignoraMayusculas = false) => comparadorGlob(patron, ignoraMayusculas)(nombre);

/** Para git, `*` también cruza carpetas: `git rm '*.md'` se lleva los de `lore/`. Lo que ese comodín alcanza debajo de `cwd`. */
function gitGlob(word, cwd) {
  if (!cwd) return [];
  const trozos = trozosDeComodin(word, false, false), matches = { test: (ruta) => calzaTrozos(trozos, ruta, false) }, found = [];
  const walk = (dir, rel, depth) => { let entries; try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const e of entries) { if ([".git", "node_modules"].includes(e.name) || found.length >= GLOB_LIMIT) continue; const at = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) { if (depth < 6) walk(join(dir, e.name), at, depth + 1); } else if (rel && matches.test(at)) found.push(join(dir, e.name)); } };
  walk(cwd, "", 0);
  return found;
}

/** Un argumento de terminal como rutas absolutas; ninguna si depende de algo que aquí no se sabe (una variable, un comando). */
function pathsOf(word, cwd) {
  const braces = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/.exec(word);
  if (braces && word.length < 2_000) return braces[2].split(",").slice(0, 20).flatMap((option) => pathsOf(`${braces[1]}${option}${braces[3]}`, cwd));
  let text = word.replace(/^(?:~|\$HOME|\$\{HOME\}|\$env:USERPROFILE)(?=[\\/]|$)/i, homedir());
  if (cwd !== null) text = text.replace(/^(?:\$PWD|\$\{PWD\})(?:\.Path)?(?=[\\/]|$)/i, () => cwd);
  // Git Bash llama `/tmp` a la carpeta temporal de Windows.
  if (process.platform === "win32") text = text.replace(/^\/tmp(?=\/|$)/, () => tmpdir()).replace(/^\/([a-z])(?=\/|$)/i, (_, drive) => `${drive.toUpperCase()}:/`);
  if (!text || /[$`]/.test(text) || (cwd === null && !isAbsolute(text))) return [];
  const path = resolve(cwd ?? "/", text);
  return /[*?[]/.test(text) && !existsSync(path) ? expandGlob(path) : [path];
}
const pathOf = (word, cwd) => pathsOf(word, cwd)[0] ?? null;

/** Dónde queda lo que se copia o se mueve: con una carpeta por destino, cada archivo dentro de ella; si no, el destino. */
function landing(dest, sources, cwd) {
  if (!dest) return [];
  const folder = /[\\/]$/.test(dest) || (() => { try { return statSync(pathOf(dest, cwd)).isDirectory(); } catch { return false; } })();
  const names = folder ? sources.flatMap((source) => pathsOf(source, cwd)).map((path) => basename(path)).filter(Boolean) : [];
  return names.length ? names.map((name) => `${dest.replace(/[\\/]+$/, "")}/${name}`) : [dest];
}

// PowerShell acepta las dos barras en cualquier sistema; fuera de Windows, `path` solo separa con `/`.
const native = (word, posix) => (typeof word === "string" && !posix && process.platform !== "win32" ? word.replaceAll("\\", "/") : word);

/** Los archivos a los que va `>`, `>>`, `>|`, `&>` o `>&`, fuera de comillas. */
function redirections(raw, posix) {
  const found = [];
  let quote = "";
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (posix && c === "\\" && quote !== "'" && !windowsPathSlash(raw, i)) { i += 1; continue; }
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c !== ">") continue;
    while ([">", "|"].includes(raw[i + 1])) i += 1;
    if (raw[i + 1] === "&") i += 1;
    if (raw[i] === "&" && /^\s*(?:\d+|-)(?:\s|$)/.test(raw.slice(i + 1))) continue;
    const word = native(tokenize(raw.slice(i + 1).trimStart(), posix)[0], posix);
    if (word) found.push(word);
  }
  return found;
}

const POWERSHELL_PATHS = ["path", "literalpath", "filepath", "destination", "name", "newname"];
/** Los argumentos de PowerShell con las listas (`a, b`) en una sola palabra y `-Nombre:valor` en dos. */
function powershellArgs(args) {
  const words = [];
  for (const arg of args) {
    if (words.length && (/,$/.test(words.at(-1)) || /^,/.test(arg))) { words[words.length - 1] += arg; continue; }
    // `-Force:$true` es un interruptor, no una opción con su valor.
    const pair = /^-[a-z]+:\$(?:true|false)$/i.test(arg) ? null : /^(-[a-z]+):(.+)$/i.exec(arg);
    words.push(...(pair ? [pair[1], pair[2]] : [arg]));
  }
  return words;
}
function powershellTargets(kind, raw, cwd) {
  const named = {}, positional = [], args = powershellArgs(raw);
  for (let i = 0; i < args.length; i += 1) {
    const typed = /^-([a-z]{2,})$/i.exec(args[i])?.[1].toLowerCase(), flag = typed && POWERSHELL_PATHS.find((name) => name.startsWith(typed));
    if (flag) named[flag === "literalpath" || flag === "filepath" ? "path" : flag] = args[++i];
    else if (POWERSHELL_VALUES.test(args[i])) i += 1;
    else if (!/^-[a-z]/i.test(args[i])) positional.push(args[i]);
  }
  const path = named.path ?? positional.shift();
  const list = (value) => String(value ?? "").split(",").filter(Boolean);
  if (kind === "copy") return landing(named.destination ?? positional[0], list(path), cwd);
  if (kind === "move") return [path, ...landing(named.destination ?? positional[0], list(path), cwd)];
  if (kind === "rename") { const nuevo = named.newname ?? positional[0]; return [path, ...(nuevo && path ? [`${path}/../${nuevo}`] : [])]; }
  if (kind === "all") return [path, named.destination, ...positional];
  return [named.name && kind === "new" ? `${path ?? "."}/${named.name}` : path];
}

/** Los tramos de un comando, con la carpeta en que corre cada uno (null si un `cd` depende de una variable). Entra en `bash -c`, `eval`, `$(…)` y lo que se le pasa a un shell. */
function* segments(command, { cwd = process.cwd(), posix = true } = {}, depth = 0) {
  if (typeof command !== "string" || depth > 4) return;
  let here = cwd, last = cwd, given = null;
  const outer = [], pushed = [];
  for (const { raw, piped, between } of pipedParts(plainCommand(command, posix), posix)) {
    // Un `cd` entre paréntesis no sale de ellos.
    for (const c of between) { if (c === "(") outer.push(here); else if (c === ")" && outer.length) here = outer.pop(); }
    if (posix) for (const inner of substitutions(raw)) yield* segments(inner, { cwd: here, posix }, depth + 1);
    const part = tokenize(raw, posix).map((word) => native(word, posix)), at = commandAt(part), name = executable(part[at]);
    const args = part.slice(at + 1).filter((item, i, all) => !/^[\d&]?[<>]/.test(item) && !/^[\d&]?(?:>>?[|&]?|<)$/.test(all[i - 1] ?? ""));
    const from = piped ? given : null;
    given = { name, args, here };
    yield { raw, posix, here, name, args, from };
    if (["cd", "pushd", "set-location", "sl", "chdir", "push-location"].includes(name)) {
      const to = args.find((item) => !item.startsWith("-")), before = here;
      if (["pushd", "push-location"].includes(name)) pushed.push(here);
      here = args[0] === "-" ? last : to ? pathOf(to, here) : homedir();
      last = before;
    } else if (["popd", "pop-location"].includes(name)) here = pushed.pop() ?? here;
    else if (name === "eval") yield* segments(args.join(" "), { cwd: here, posix }, depth + 1);
    else if (["bash", "sh", "pwsh", "powershell", "cmd"].includes(name)) {
      const inner = args.findIndex((item) => (name === "cmd" ? /^\/[ck]$/i.test(item) : /^-(?:[a-z]*c|command)$/i.test(item)));
      const text = inner >= 0 ? args.slice(inner + 1).join(" ") : ["echo", "printf"].includes(from?.name) && args.every((item) => item.startsWith("-")) ? from.args.filter((item) => !/^-[neE]+$/.test(item)).join(" ") : null;
      if (text) yield* segments(text, { cwd: here, posix: ["bash", "sh"].includes(name) }, depth + 1);
    }
  }
}

/** El árbol cuyo recibo va a registrar un comando del kit (`mycelium receipt … --accept-always-on`), o null. Citarlo no es correrlo. */
export function receiptTree(command, options) {
  for (const { here, name, args } of segments(command, options)) {
    const words = ["npx", "pnpx", "bunx"].includes(name) ? args.slice(args.findIndex((item) => !item.startsWith("-"))) : name === "node" ? args.slice(args.findIndex((item) => /(?:^|[\\/])lore-(?:cli|plugin)\.mjs$/i.test(item))) : ["lore-plugin", "lore-cli"].includes(name) ? [name, ...args] : [];
    if (!/lore-(?:cli|plugin)/i.test(words[0] ?? "") || words[1] !== "mycelium" || words[2] !== "receipt" || !words.includes("--accept-always-on")) continue;
    const tree = words.includes("--tree") ? pathOf(words[words.indexOf("--tree") + 1] ?? "", here) : here;
    if (tree) return tree;
  }
  return null;
}

/** La carpeta que `cp` y `mv` reciben con -t, en cualquiera de sus formas. */
function targetDirectory(args) {
  for (let i = 0; i < args.length; i += 1) {
    if (/^(?:-[a-zA-Z]*t|--target-directory)$/.test(args[i])) return args[i + 1] ?? null;
    const joined = /^(?:--target-directory=|-t)(.+)$/.exec(args[i]);
    if (joined) return joined[1];
  }
  return null;
}
/** Las rutas absolutas que un comando escribe, tramo por tramo y siguiendo los `cd` anteriores. Reconoce formas conocidas: lo que llega por una variable, `xargs` u otro programa no se ve aquí. */
/** Las variables que el mismo comando llena con un texto literal: `f=ruta` en un shell y `$f = 'ruta'` en PowerShell. Lo que sale de otro comando no cuenta. */
function literalVars(command) {
  const found = new Map(), keep = (name, value) => { if (value && !/[$`]/.test(value)) found.set(name, [...(found.get(name) ?? []), value].slice(-4)); };
  for (const m of String(command ?? "").matchAll(/(?:^|[\s;&|(])(?:(?:export|local|readonly)\s+)?([A-Za-z_]\w*)=(?:"([^"]*)"|'([^']*)'|([^\s;&|<>()"']+))/g)) keep(m[1], m[2] ?? m[3] ?? m[4]);
  for (const m of String(command ?? "").matchAll(/\$([A-Za-z_]\w*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) keep(m[1], m[2] ?? m[3]);
  return found;
}
/** Una palabra con esas variables puestas en su lugar; una por cada valor que la variable tuvo. */
function withVars(word, vars) {
  let out = [String(word ?? "")];
  if (!vars.size || !out[0].includes("$")) return out;
  for (const [name, values] of vars) {
    const uso = `\\$\\{${name}\\}|\\$${name}(?![A-Za-z0-9_])`;
    // Se recorta en cada vuelta y no solo al final: lo que se devuelve son las primeras 16, y ellas salen de las primeras 16 de la vuelta
    // anterior. Sin esto, k variables de cuatro valores en una misma palabra armaban 4^k textos antes de recortar (289 caracteres: 39 s).
    out = out.flatMap((item) => (new RegExp(uso).test(item) ? values.map((value) => item.replace(new RegExp(uso, "g"), () => value)) : [item])).slice(0, 16);
  }
  return out;
}

export const shellWriteTargets = (command, options) => shellWrites(command, options).targets;
/** ¿Ese tramo solo deja vacío el archivo al que redirige? `> a`, `: > a`, `true > a`, `$null > a`. */
const vacia = (raw, name, args) => />/.test(raw) && !/>>/.test(raw) && (/^\s*\d?>/.test(raw) ? args.slice(/^\s*\d?>\|?\s/.test(raw) ? 1 : 0).length === 0 : args.length === 0 && [":", "true", "$null"].includes(name));
/** Lo mismo, y aparte lo que el comando quita de donde está: lo borra, lo vacía o se lo lleva. */
export function shellWrites(command, options) {
  const targets = [], gone = [], vars = literalVars(command);
  for (const { raw, posix, here, name, args, from } of segments(command, options)) {
    const add = (words, cwd = here) => { for (const word of words.flatMap((item) => (posix ? [item] : String(item ?? "").split(","))).flatMap((item) => withVars(item, vars)).map((item) => native(item, posix))) if (word) targets.push(...pathsOf(word, cwd)); };
    const quit = (words, cwd = here) => { const before = targets.length; add(words, cwd); gone.push(...targets.slice(before)); };
    const plain = args.filter((item) => !item.startsWith("-")), powershell = POWERSHELL_NAMES[name] ?? (posix ? undefined : { cp: "copy", mv: "move", rm: "all" }[name]);
    // `> archivo`, sin nada que escribir, lo vacía.
    (vacia(raw, name, args) ? quit : add)(redirections(raw, posix));
    if (name === "tee") add(plain);
    else if (powershell) {
      const found = powershellTargets(powershell, args, here);
      // `Get-ChildItem ruta | Remove-Item`: lo que se borra es lo que se listó.
      if (["all", "move"].includes(powershell) && !found[0] && ["get-childitem", "gci", "ls", "dir", "get-item", "gi"].includes(from?.name)) quit([from.args.find((item) => !item.startsWith("-")) ?? "."], from.here);
      if (powershell === "all" || ["clear-content", "clc"].includes(name)) quit(found);
      else { if (["move", "rename"].includes(powershell)) quit(found.slice(0, 1)); add(found); }
    } else if (["cp", "mv"].includes(name)) {
      const into = targetDirectory(args), sources = into === null ? plain.slice(0, -1) : plain.filter((item) => item !== into);
      if (name === "mv") quit(sources);
      // Copiar la nada encima lo vacía.
      if (sources.length === 1 && sources[0] === "/dev/null") quit([plain.at(-1)]);
      add(landing(into ?? plain.at(-1), sources, here));
    } else if (name === "rm" || name === "unlink") quit(plain);
    else if (name === "git") {
      // Es como un agente borra lo que está versionado (visto en Claude Code, 2026-12-24). `-C` cambia la carpeta; `--cached` no toca el disco.
      let at = 0, desde = here; for (; args[at]?.startsWith("-"); at += 1) { if (args[at] === "-C") desde = pathOf(args[at += 1] ?? "", desde) ?? desde; else if (args[at] === "-c") at += 1; }
      const que = args[at], rutas = args.slice(at + 1).filter((item) => !item.startsWith("-"));
      if (que === "rm" && !args.includes("--cached") && !args.some((item) => /^(?:-n|--dry-run)$/.test(item))) quit(rutas.flatMap((item) => (/[*?[]/.test(item) ? [item, ...gitGlob(item, desde)] : [item])), desde);
      if (que === "mv" && !args.some((item) => /^(?:-n|--dry-run)$/.test(item))) { quit(rutas.slice(0, -1), desde); add(landing(rutas.at(-1), rutas.slice(0, -1), desde), desde); }
    }
    else if (name === "truncate") quit(args.filter((item, i) => !item.startsWith("-") && !/^(?:-[co]*[sr]|--size|--reference)$/.test(args[i - 1] ?? "")));
    else if (name === "sed" && args.some((item) => /^(?:-[nErsuz]*i|--in-place)/.test(item))) add(args.some((item) => /^(?:-[nErsuz]*[ef]|--(?:expression|file)\b)/.test(item)) ? plain : plain.slice(1));
  }
  return { targets: [...new Set(targets)], gone: [...new Set(gone)] };
}
