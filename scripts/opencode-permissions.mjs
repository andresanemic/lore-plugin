import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";

// Quita las barras finales en tiempo lineal. El reemplazo con
// /[\\/]+$/ era el mismo resultado con peor caso polinomial
// (CodeQL js/polynomial-redos): cada posición de arranque
// reescaneaba hasta el final en barras repetidas.
function stripTrailingSlashes(text) {
  let end = text.length;
  while (end > 0 && (text[end - 1] === "/" || text[end - 1] === "\\")) end -= 1;
  return text.slice(0, end);
}

function normalizedRulePath(path, project) {
  const value = String(path).trim().replace(/^['"`]|['"`]$/g, "");
  if (!value) return null;
  // «C:/ruta/**» nombra la misma carpeta que «C:/ruta»: el patrón lo pone el kit.
  const native = value.replace(/([\\/])(?:\*{1,2}[\\/]?)+$/, "$1").replace(/[\\/]+/g, sep);
  const full = isAbsolute(native) ? resolve(native) : resolve(project, native);
  return `${stripTrailingSlashes(full)}/**`;
}

const esTabla = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const reglas = (value) => esTabla(value) ? value : typeof value === "string" ? { "*": value } : {};
const claveDeRuta = (path) => process.platform === "win32" ? path?.toLowerCase() : path;
const reglaDeArbol = (tree) => String(tree).endsWith("/**") ? String(tree) : `${stripTrailingSlashes(String(tree))}/**`;

/** Las reglas de carpeta externa y de edición que ya hay, en pares [ruta, efecto], de cualquiera de las dos formas que lee OpenCode. */
function reglasPrevias(config) {
  if (Array.isArray(config.permissions)) {
    const de = (action) => config.permissions.filter((rule) => rule?.action === action).map((rule) => [rule.resource, rule.effect]);
    return { external: de("external_directory"), edit: de("edit") };
  }
  const permission = reglas(config.permission);
  return { external: Object.entries(reglas(permission.external_directory)), edit: Object.entries(reglas(permission.edit)) };
}

/** OpenCode aplica la última regla que calza (opencode.ai/docs/permissions, leído el 2026-12-23): la negación general va primero, lo
 *  concedido después y lo que la persona ya tenía escrito al final, donde sus negaciones siguen mandando. `readOnly` son los
 *  árboles que se leen y no se editan: su negación de `edit` va última. */
export function buildPermissions({ siblings = [], readOnly = [], existing = {}, project = process.cwd() } = {}) {
  const base = esTabla(existing) ? existing : {}, previas = reglasPrevias(base);
  const clave = (path) => claveDeRuta(normalizedRulePath(String(path).replace(/[\\/]\*+$/, ""), project));
  const cerradas = new Set(previas.external.filter(([, effect]) => effect === "deny" || effect === "ask").map(([path]) => clave(path)));
  const puestas = new Set(previas.external.map(([path]) => clave(path)));
  const conceder = [...new Set(siblings.filter(Boolean).map(reglaDeArbol))].filter((rule) => !cerradas.has(clave(rule)) && !puestas.has(clave(rule)));
  const soloLeer = [...new Set(readOnly.filter(Boolean).map(reglaDeArbol))].filter((rule) => !cerradas.has(clave(rule)));
  if (Array.isArray(base.permissions)) {
    const general = base.permissions.findIndex((rule) => rule?.action === "external_directory" && rule.resource === "*");
    const nuevas = conceder.map((rule) => ({ action: "external_directory", resource: rule.replace(/\*\*$/, "*"), effect: "allow" }));
    const corte = general + 1, cierre = general === -1 ? [{ action: "external_directory", resource: "*", effect: "deny" }] : [];
    const editadas = new Set(previas.edit.map(([path]) => clave(path)));
    return { ...base, permissions: [...base.permissions.slice(0, corte), ...cierre, ...nuevas, ...base.permissions.slice(corte),
      ...soloLeer.filter((rule) => !editadas.has(clave(rule))).map((rule) => ({ action: "edit", resource: rule.replace(/\*\*$/, "*"), effect: "deny" }))] };
  }
  const { "*": general = "deny", ...especificas } = Object.fromEntries(previas.external);
  const permission = { ...reglas(base.permission), external_directory: { "*": general, ...Object.fromEntries(conceder.map((rule) => [rule, "allow"])), ...especificas } };
  if (soloLeer.length) {
    const editadas = new Set(previas.edit.map(([path]) => clave(path)));
    permission.edit = { ...Object.fromEntries(previas.edit), ...Object.fromEntries(soloLeer.filter((rule) => !editadas.has(clave(rule))).map((rule) => [rule, "deny"])) };
  }
  return { ...base, permission };
}

function pathsFromRouting(text) {
  const paths = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith("|")) continue;
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((s) => s.trim().replace(/^`|`$/g, ""));
    if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    for (const cell of cells) {
      if (!isRoutableCell(cell)) continue;
      if (/[\\/]/.test(cell) && !/^(?:https?:|mailto:)/i.test(cell) && !/[.!?]\s/.test(cell)) paths.push(cell);
    }
  }
  return [...new Set(paths)];
}

// La prosa del proyecto no concede permisos: solo nombra arboles hermanos del area.
// Una celda absoluta, una ruta de red, una de inicio, una variable de entorno o una
// que trepe por encima del area se rechazan aqui; las absolutas siguen disponibles
// por `--allow`, que es donde la persona las ve.
export function isRoutableCell(cell) {
  const value = String(cell).trim();
  if (!value) return false;
  if (/^(?:[A-Za-z]:[\\/]|\\\\|[\\/]|~)/.test(value)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false;
  if (/[$%]/.test(value)) return false;
  const segments = value.split(/[\\/]/).filter(Boolean);
  if (segments.some((segment) => /[*?\[\]{}]/.test(segment))) return false;
  const ups = segments.filter((segment) => segment === "..").length;
  if (ups > 1) return false;
  if (ups === 1 && segments[0] !== "..") return false;
  if (segments.some((segment) => segment === ".")) return false;
  return true;
}

// La regla final tiene que caer dentro del area (el proyecto o su padre), que es
// exactamente lo que el enrutamiento nombra. Cualquier otra se descarta.
function insideArea(rulePath, root) {
  // Windows paths are case-insensitive: compare them in one case so a differently capitalised home or ancestor is still refused.
  const key = (path) => process.platform === "win32" ? path.toLowerCase() : path;
  const target = key(resolve(rulePath.replace(/[\\/]\*\*$/, "")));
  const rootKey = key(root);
  const hive = key(resolve(root, ".."));
  const isAncestor = (path) => rootKey === path || rootKey.startsWith(`${path}${sep}`);
  const volumeRoot = key(resolve(root, sep));
  if (isAncestor(target) || target === volumeRoot || target === key(resolve(homedir()))) return false;
  return target.startsWith(`${rootKey}${sep}`) || (target.startsWith(`${hive}${sep}`) && target !== hive);
}

/** La raíz del disco, la carpeta de la persona entera y las que la contienen no se conceden: ahí cabe todo lo suyo. */
function rejectWholeDisk(rules) {
  for (const rule of rules) { const dir = resolve(rule.replace(/[\\/]?\*\*$/, "") + sep), same = (other) => claveDeRuta(stripTrailingSlashes(dir)) === claveDeRuta(stripTrailingSlashes(resolve(other)));
    const casa = claveDeRuta(resolve(homedir())), contiene = casa.startsWith(claveDeRuta(stripTrailingSlashes(dir)) + sep);
    if (same(resolve(dir, sep)) || same(homedir()) || contiene) throw new Error(`--allow ${dir}: es el disco, tu carpeta personal entera o una que la contiene. Nombra la carpeta del proyecto. No se escribió nada.`); }
  return rules;
}

function parseAllowArgs(values, project) {
  return values.map((value) => normalizedRulePath(value, project)).filter(Boolean);
}

/** Lo enrutado se lee; escribir en un árbol vecino lo da solo `--allow`, que es donde la persona lo ve. */
export function opencodePermissions({ project = process.cwd(), fromRouting = false, allow = [], existing } = {}) {
  const root = resolve(project), configPath = join(root, "opencode.json");
  const expresos = rejectWholeDisk(parseAllowArgs(allow, root));
  let current = existing, ilegible = null;
  if (current === undefined && existsSync(configPath)) {
    try { current = JSON.parse(readFileSync(configPath, "utf8")); } catch { ilegible = true; current = undefined; }
  }
  const { external, edit } = reglasPrevias(esTabla(current) ? current : {});
  const clave = (path) => claveDeRuta(normalizedRulePath(String(path).replace(/[\\/]\*+$/, ""), root));
  const efecto = (pares, rule) => pares.findLast(([path]) => path !== "*" && clave(path) === clave(rule))?.[1];
  let enrutados = [], cerradosPorLaPersona = [];
  if (fromRouting) {
    const routingPath = join(root, "lore", "enrutamiento.md");
    if (!existsSync(routingPath)) throw new Error(`Routing file not found: ${routingPath}`);
    const dados = new Set(expresos.map(clave));
    const trees = pathsFromRouting(readFileSync(routingPath, "utf8")).map((path) => path.replace(/[\\/]lore[\\/]*$/i, ""));
    const nombrados = [...new Set(parseAllowArgs(trees, root))].filter((rule) => insideArea(rule, root) && !dados.has(clave(rule)));
    cerradosPorLaPersona = nombrados.filter((rule) => ["ask", "deny"].includes(efecto(external, rule)));
    enrutados = nombrados.filter((rule) => !cerradosPorLaPersona.includes(rule));
  }
  // Un `edit` en allow sobre el árbol mismo lo puso `--allow` antes: es el permiso expreso, y se conserva.
  const escribibles = enrutados.filter((rule) => efecto(edit, rule) === "allow"), lectura = enrutados.filter((rule) => !escribibles.includes(rule));
  const siblings = [...new Set([...expresos, ...enrutados])];
  const cerrado = (rule) => ["ask", "deny"].includes(efecto(external, rule));
  const proposed = conEscritura(buildPermissions({ siblings, readOnly: lectura, existing: current, project: root }), expresos.filter((rule) => !cerrado(rule)), clave);
  if (ilegible) throw new Error(`Cannot merge ${configPath}: it is invalid JSON or JSONC (comments are unsupported). Proposed JSON follows:\n${JSON.stringify(proposed, null, 2)}`);
  const arbol = (rule) => rule.replace(/[\\/]\*\*$/, "");
  // Lo que queda mandando sobre cada árbol pedido: OpenCode aplica la última regla que lo alcanza, y puede ser una de la carpeta de arriba.
  const finales = reglasPrevias(proposed).external;
  const manda = (rule) => finales.findLast(([path]) => path === "*" || `${claveDeRuta(arbol(rule))}${sep}`.startsWith(`${arbol(clave(path))}${sep}`));
  const refused = [[expresos, "allow"], [[...enrutados, ...cerradosPorLaPersona], "routing"]].flatMap(([lista, source]) => lista.flatMap((rule) => { const [cual, efectoFinal] = manda(rule) ?? []; return efectoFinal === "allow" ? [] : [{ path: arbol(rule), rule: cual, effect: efectoFinal, source }]; }));
  const negados = new Set(refused.map(({ path }) => path));
  return { root, configPath, siblings, proposed, refused,
    access: [...expresos.filter((rule) => !negados.has(arbol(rule))).map((rule) => ({ path: arbol(rule), read: true, write: true, source: "allow" })),
      ...escribibles.filter((rule) => !negados.has(arbol(rule))).map((rule) => ({ path: arbol(rule), read: true, write: true, source: "allow" })), ...lectura.filter((rule) => !negados.has(arbol(rule))).map((rule) => ({ path: arbol(rule), read: true, write: false, source: "routing" }))],
    previousWrite: lectura.filter((rule) => efecto(external, rule) === "allow" && efecto(edit, rule) === undefined).map(arbol) };
}

/** Deja escrito el permiso de edición de `--allow`, para que una corrida posterior no lo confunda con lo enrutado. */
function conEscritura(config, expresos, clave) {
  if (!expresos.length) return config;
  const dadas = new Set(expresos.map(clave));
  if (Array.isArray(config.permissions)) {
    const quedan = config.permissions.filter((rule) => rule?.action !== "edit" || rule.resource === "*" || !dadas.has(clave(rule.resource)));
    return { ...config, permissions: [...quedan, ...expresos.map((rule) => ({ action: "edit", resource: rule.replace(/\*\*$/, "*"), effect: "allow" }))] };
  }
  const quedan = Object.entries(reglas(config.permission.edit)).filter(([path]) => path === "*" || !dadas.has(clave(path)));
  return { ...config, permission: { ...config.permission, edit: { ...Object.fromEntries(quedan), ...Object.fromEntries(expresos.map((rule) => [rule, "allow"])) } } };
}

export function writePermissions(options = {}) {
  const result = opencodePermissions(options);
  const serialized = `${JSON.stringify(result.proposed, null, 2)}\n`;
  if (existsSync(result.configPath) && readFileSync(result.configPath, "utf8") === serialized) return { ...result, written: false };
  mkdirSync(result.root, { recursive: true });
  const temporary = join(dirname(result.configPath), `.opencode-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, serialized, { flag: "wx" });
    renameSync(temporary, result.configPath);
  } finally {
    if (existsSync(temporary)) {
      try { (awaitImportRemoveSync)(temporary); } catch {}
    }
  }
  return { ...result, written: true };
}

// Assigned through a tiny indirection so this module keeps filesystem operations explicit.
import { unlinkSync as awaitImportRemoveSync } from "node:fs";

const BASH_DENY = ["rm *", "del *", "rmdir *", "rd *", "mv *", "move *", "git push*", "git commit*", "git reset*", "git checkout*", "git clean*", "curl *", "wget *", "powershell*", "pwsh*", "cmd*", "npm publish*", "npm install*", "npx *", "sudo *"];

// Por la terminal, las formas de salir de la carpeta: subir, la carpeta personal y una ruta absoluta. OpenCode compara el comando entero
// y gana la última regla que calza, así que van después del permiso general y no hay regla que vuelva a permitir la carpeta propia:
// dejaría pasar un comando que la mezcla con una ruta de afuera. El delegado trabaja con rutas relativas.
// Una ruta de afuera empieza un argumento: va detrás de un espacio, una comilla, un `=` o una redirección, o abre el comando. Así una
// carpeta `home` o `Users` dentro del proyecto, y un enlace web dentro de un texto, siguen permitidos.
const BEFORE_PATH = [" ", '"', "'", "=", ">", "<"];
const ROOTS = ["/c/", "/d/", "/e/", "/f/", "/mnt/", "/Users/", "/home/", "/etc/", "/tmp/", "/var/", "//", ...[..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"].flatMap((unidad) => [`${unidad}:/`, `${unidad}:\\`])];
const OUTSIDE_DENY = ["*..*", "*~*", "*$HOME*", "*${HOME*", "*USERPROFILE*", "*HOMEPATH*", "*APPDATA*", "*$env:*", "cd /*", "* cd /*", "ls /", "* ls /",
  ...ROOTS.flatMap((raiz) => [`${raiz}*`, ...BEFORE_PATH.map((antes) => `*${antes}${raiz}*`)])];

/** Lo que el perfil de `opencode-sandbox` no impide. */
export const SANDBOX_LIMIT = "Este perfil es una lista de comandos denegados, no un aislamiento. Niega por la terminal las formas corrientes de salir de la carpeta: subir con `..`, la carpeta personal (`~` y sus variables) y una ruta absoluta que empiece un argumento. Por eso el delegado usa rutas relativas, y un comando que lleve `..` o `~` dentro de un texto también se niega: para eso está la herramienta de archivos. No impide que otro programa (node -e, python, un script) lea, escriba o borre donde la persona puede.";

const SANDBOX_AGENTS = "# Esta carpeta es el proyecto entero\n\nTodo lo que hace falta para este encargo está aquí. No hay contrato, Lore ni estado que abrir más arriba. No leas ni escribas nada fuera de esta carpeta, tampoco por la terminal, y usa rutas relativas. Si la terminal niega un comando que solo toca esta carpeta (por ejemplo, porque su texto lleva `..` o `~`), haz ese paso con la herramienta de archivos.\n";

export function sandboxConfig() {
  const bash = { "*": "allow" };
  for (const pattern of [...OUTSIDE_DENY, ...BASH_DENY]) bash[pattern] = "deny";
  return { permission: { external_directory: "deny", edit: "allow", webfetch: "allow", bash } };
}

export function sandboxEnv(dir) {
  const temp = join(resolve(dir), "tmp");
  return { TEMP: temp, TMP: temp, TMPDIR: temp };
}

export function writeSandbox(dir) {
  const root = resolve(dir);
  mkdirSync(join(root, "tmp"), { recursive: true });
  const path = join(root, "opencode.json");
  const serialized = `${JSON.stringify(sandboxConfig(), null, 2)}\n`;
  if (!existsSync(path) || readFileSync(path, "utf8") !== serialized) {
    const temporary = join(root, `.opencode-${randomUUID()}.tmp`);
    try { writeFileSync(temporary, serialized, { flag: "wx" }); renameSync(temporary, path); }
    finally { if (existsSync(temporary)) awaitImportRemoveSync(temporary); }
  }
  // El contrato de más arriba manda abrir su Lore: uno propio, aquí, lo corta. El que ya esté es de quien preparó la carpeta.
  const agents = join(root, "AGENTS.md");
  if (!existsSync(agents)) writeFileSync(agents, SANDBOX_AGENTS, { flag: "wx" });
  return { root, path, env: sandboxEnv(root), command: 'opencode run "MESSAGE" -f "FILE" < /dev/null (PowerShell: < NUL)' };
}
