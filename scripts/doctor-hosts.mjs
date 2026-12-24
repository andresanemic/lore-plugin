import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { opencodeKitRoot } from "./copia-completa.mjs";
import { anterior, entradaLocal, informeDeEntrada, resultado } from "./doctor-entrada.mjs";
import { OPENCODE_PLUGIN, faltaEnLaCopia } from "./installer.mjs";
import { cierreDeImports } from "./cierre-de-imports.mjs";
import { hookLogPath, readHookLog } from "../hooks/hook-log.mjs";

const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
// Lo que se diagnostica es lo que el instalador copia: una sola lista, para que un archivo nuevo no quede instalado y sin revisar.
export const opencodeFiles = OPENCODE_PLUGIN;
// Desde qué versión viaja cada archivo que no estuvo siempre: en una instalación anterior su falta no es un defecto.
// La lista de OpenCode es cerrada y creció por partes; en Claude Code viaja la carpeta entera y solo el guardia de delegación es nuevo.
const SINCE = { "delegation-guard.mjs": [2, 6, 0] };
const OPENCODE_SINCE = { ...SINCE, "session-opening-context.mjs": [2, 6, 0], "delivery-observer.mjs": [2, 6, 0], "reopen-payload.mjs": [2, 6, 2], "hook-log.mjs": [2, 6, 2], "codex-agents.mjs": [2, 6, 2], "shell-words.mjs": [2, 6, 2], "protected-files.mjs": [2, 6, 2] };
const opencodeHooks = ["server: event", "server: chat.message", "server: tool.execute.before", "server: tool.execute.after", "server: experimental.chat.system.transform", "setup: session.prompt", "setup: session.context", "setup: tool.execute.before", "setup: tool.execute.after", "setup: event.subscribe"];

function diskState(path) {
  try { return lstatSync(path).isFile() ? "comprobado presente" : "comprobado ausente"; }
  catch (error) { return ["ENOENT", "ENOTDIR"].includes(error.code) ? "comprobado ausente" : "no comprobable desde disco"; }
}

function installedVersion(root, receiptPath) {
  for (const path of [receiptPath, root && join(root, ".claude-plugin", "plugin.json"), root && join(root, ".codex-plugin", "plugin.json"), root && join(root, "package.json")].filter(Boolean)) {
    try {
      const version = JSON.parse(readFileSync(path, "utf8")).version;
      if (typeof version === "string") return version;
    } catch {}
  }
  return null;
}

function versionState(path, state, version, table = SINCE) {
  const since = table[path.split("/").at(-1)];
  if (state !== "comprobado ausente" || !version || !since) return state;
  // Una RC («2.6.2-rc.1») cuenta como su versión: ya trae lo que esa versión trae.
  const parts = version.split(".");
  const installed = [0, 1, 2].map((at) => Number.parseInt(parts[at] ?? "0", 10));
  if (installed.some(Number.isNaN)) return state;
  const older = installed[0] !== since[0] ? installed[0] < since[0] : installed[1] !== since[1] ? installed[1] < since[1] : installed[2] < since[2];
  return older ? `versión instalada anterior (${version}; archivo desde ${since.join(".")})` : state;
}

function parseOpenCodeConfig(text) {
  let clean = "", quote = false, escaped = false, lineComment = false, blockComment = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i], next = text[i + 1];
    if (lineComment) { if (c === "\n") { lineComment = false; clean += c; } continue; }
    if (blockComment) { if (c === "*" && next === "/") { blockComment = false; i += 1; } continue; }
    if (quote) { clean += c; if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === '"') quote = false; continue; }
    if (c === '"') { quote = true; clean += c; continue; }
    if (c === "/" && next === "/") { clean += " "; lineComment = true; i += 1; continue; }
    if (c === "/" && next === "*") { clean += " "; blockComment = true; i += 1; continue; }
    clean += c;
  }
  if (quote || blockComment) throw new Error("invalid JSONC");
  let json = "", inString = false, slash = false;
  for (let i = 0; i < clean.length; i += 1) {
    const c = clean[i];
    if (inString) { json += c; if (slash) slash = false; else if (c === "\\") slash = true; else if (c === '"') inString = false; continue; }
    if (c === '"') { inString = true; json += c; continue; }
    if (c === ",") {
      let next = i + 1;
      while (/\s/.test(clean[next] ?? "")) next += 1;
      if (["}", "]"].includes(clean[next])) continue;
    }
    json += c;
  }
  return JSON.parse(json);
}

function manifestHandlers(path) {
  try {
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    return Object.entries(manifest.hooks ?? {}).flatMap(([event, groups]) => groups.flatMap((group) =>
      (group.hooks ?? []).map((handler) => ({
        label: `${event}${group.matcher ? ` [${group.matcher}]` : ""}: ${handler.command ?? handler.type ?? "handler"}`,
        command: handler.command ?? "",
      }))));
  } catch { return null; }
}

const HOSTS_QUE_COMPARTEN_ARCHIVOS = ["claude-code", "codex"];

/** Los archivos de hook que nombra un manifiesto, sin repetir. */
export function declaredHookFiles(manifestPath) {
  const comandos = (manifestHandlers(manifestPath) ?? []).map((handler) => handler.command);
  return [...new Set(comandos.flatMap((comando) => [...comando.matchAll(/([\w-]+\.mjs)\b/g)].map((hallado) => hallado[1])))];
}

/** Qué hizo cada hook la última vez, según el registro del kit: que un archivo esté en disco no dice que haya corrido. */
export function hookRunLines(host, archivos, env = process.env, instalado = null) {
  const compartidos = HOSTS_QUE_COMPARTEN_ARCHIVOS.includes(host);
  const entradas = readHookLog({ env, limit: Infinity }).filter((entrada) => entrada.host === host || (compartidos && entrada.host === null));
  const como = (entrada) => `${entrada.at} (${entrada.event ?? "evento sin nombre"}), ${entrada.result}${entrada.cause ? ` (${entrada.cause})` : ""}`;
  return [
    `Registro de ejecuciones: ${hookLogPath(env)}.`,
    ...(instalado && diskState(join(instalado, "hook-log.mjs")) === "comprobado ausente" ? ["La versión instalada no escribe ese registro (existe desde la 2.6.2): que no haya ejecuciones no dice que los hooks no corran."] : []),
    ...archivos.map((archivo) => {
      const propias = entradas.filter((entrada) => entrada.hook === archivo);
      const ultima = propias.at(-1);
      if (!ultima) return `${archivo}: sin ejecuciones registradas en este host.`;
      const fallo = propias.findLast((entrada) => entrada.result === "falló");
      return `${archivo}: última ejecución ${como(ultima)}${fallo && fallo !== ultima ? `; último fallo ${como(fallo)}` : ""}${ultima.host === null ? "; el registro no dice en qué host, y Claude Code y Codex corren los mismos archivos" : ""}.`;
    }),
  ];
}

/** Dónde dice Claude Code que instaló el plugin: su ruta, o por qué no se sabe. */
function claudeInstall(home) {
  let texto;
  try { texto = readFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), "utf8"); }
  catch (error) { return { raiz: null, motivo: ["ENOENT", "ENOTDIR"].includes(error.code) ? "ausente" : "no comprobable" }; }
  try {
    const registros = JSON.parse(texto).plugins?.["lore@lore-plugin"];
    if (registros === undefined || (Array.isArray(registros) && !registros.length)) return { raiz: null, motivo: "ausente" };
    // Instalado en dos alcances con la misma copia es una sola instalación.
    if (Array.isArray(registros) && registros.every((registro) => typeof registro?.installPath === "string") && new Set(registros.map(({ installPath }) => resolve(installPath))).size === 1) return { raiz: resolve(registros[0].installPath), motivo: null };
  } catch {}
  return { raiz: null, motivo: "no comprobable" };
}

/** Los manifiestos de hooks de Claude Code: el que comparte con Codex y el que nombra su propio plugin.json. */
function claudeManifests(raiz) {
  const rutas = ["hooks/hooks.json"];
  try { const propio = JSON.parse(readFileSync(join(raiz, ".claude-plugin", "plugin.json"), "utf8")).hooks; for (const ruta of [propio].flat()) if (typeof ruta === "string") rutas.push(ruta.replace(/^\.\//, "")); } catch {}
  return [...new Set(rutas)];
}

/** Los módulos que esos archivos importan y no están: sin uno de ellos el hook no arranca, aunque su archivo esté. */
function importsAusentes(raiz, archivos) {
  const presentes = archivos.filter((ruta) => diskState(join(raiz, ruta)) === "comprobado presente");
  return [...new Set(presentes.flatMap((ruta) => cierreDeImports(ruta, { raiz })))].filter((ruta) => diskState(join(raiz, ruta)) === "comprobado ausente");
}

/** Los guiones que corren los subcomandos del kit, y lo que cada uno importa: si falta uno, ese subcomando no corre aunque la carpeta esté. */
const COMANDOS = ["lore-plugin", "operation-cli", "vigilante", "fases-pre-commit", "opencode-permissions", "install-claude-statusline"].map((nombre) => `scripts/${nombre}.mjs`).concat("skills/transmute-lore/scripts/crystallize.mjs");
const comandosAusentes = (raiz) => [...new Set([...COMANDOS.filter((ruta) => diskState(join(raiz, ruta)) === "comprobado ausente"), ...importsAusentes(raiz, COMANDOS)])];

/** Las skills de una carpeta: las que se esperan y no están, o la carpeta entera si no hay ninguna. */
function skillsAusentes(carpeta, esperadas = null) {
  let hay = [];
  try { hay = readdirSync(carpeta).filter((nombre) => diskState(join(carpeta, nombre, "SKILL.md")) === "comprobado presente"); } catch { /* sin carpeta no hay ninguna */ }
  if (esperadas) return esperadas.filter((nombre) => !hay.includes(nombre)).map((nombre) => `la skill ${nombre}`);
  return hay.length ? [] : ["las skills"];
}

const faltantes = (nombres, estados) => ({
  ausente: nombres.filter((_, at) => estados[at] === "comprobado ausente"),
  desfasado: nombres.filter((_, at) => estados[at].startsWith("versión instalada anterior")),
  "no comprobable": nombres.filter((_, at) => estados[at] === "no comprobable desde disco"),
});

export function inspectClaude({ home = homedir(), root = packageRoot, env = process.env } = {}) {
  const { raiz: pluginRoot, motivo: sinInstalar } = claudeInstall(home);
  const base = pluginRoot ?? root;
  const manifiestos = claudeManifests(base);
  const leidos = manifiestos.map((ruta) => manifestHandlers(join(base, ruta)));
  const handlers = leidos.flatMap((leido) => leido ?? []);
  const version = installedVersion(pluginRoot);
  const estado = (ruta) => pluginRoot ? versionState(ruta, diskState(join(pluginRoot, ruta)), version) : "no comprobable desde disco";
  const archivosDe = (handler) => [...handler.command.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"']+)/g)].map((match) => match[1]);
  const paths = [...new Set(handlers.flatMap(archivosDe))];
  const pathStates = paths.map(estado);
  const states = handlers.map((handler) => {
    const fileStates = archivosDe(handler).map(estado);
    const status = !fileStates.length ? "no comprobable desde disco" : fileStates.every((state) => state === "comprobado presente") ? "comprobado presente; carga no comprobable" : fileStates.find((state) => state.startsWith("versión instalada anterior")) ?? fileStates.find((state) => state === "comprobado ausente") ?? "no comprobable desde disco";
    return `Declarado: ${handler.label}; ${status}.`;
  });
  const hallazgos = faltantes(paths, pathStates);
  manifiestos.forEach((ruta, at) => { if (pluginRoot && leidos[at] === null) hallazgos[diskState(join(base, ruta)) === "comprobado ausente" ? "ausente" : "no comprobable"].push(ruta); });
  if (pluginRoot) hallazgos.ausente.push(...new Set([...importsAusentes(pluginRoot, paths), ...comandosAusentes(pluginRoot)].filter((ruta) => !paths.includes(ruta))), ...skillsAusentes(join(pluginRoot, "skills")));
  if (sinInstalar) { hallazgos["no comprobable"] = []; hallazgos[sinInstalar].push(sinInstalar === "ausente" ? "el plugin de Claude Code" : "installed_plugins.json"); }
  const entrada = informeDeEntrada({ host: "claude", entrada: entradaLocal({ home, host: "claude" }), version, raizDelPlugin: pluginRoot, hallazgos });
  const final = resultado(hallazgos);
  return { ...final, lines: [
    `Claude Code: ${handlers.length} handlers declarados en ${manifiestos.map((ruta) => join(base, ruta)).join(" y ")}.`,
    ...manifiestos.filter((_, at) => leidos[at] === null).map((ruta) => `Manifiesto no comprobable desde disco (${join(base, ruta)}).`),
    ...states,
    `Instalación: ${pluginRoot ?? "no comprobable desde disco"}${version ? `; versión ${version}` : ""}; archivos: ${paths.map((path, index) => `${path} ${pathStates[index]}`).join(", ") || "no comprobables desde disco"}.`,
    ...hookRunLines("claude-code", [...new Set(manifiestos.flatMap((ruta) => declaredHookFiles(join(base, ruta))))], env, pluginRoot && join(pluginRoot, "hooks")),
    "Habilitación y carga efectiva: no comprobables por archivos; consulta /plugin, /hooks y /doctor dentro del host.",
    ...entrada, final.linea,
  ] };
}

export const diagnoseClaude = (opciones) => inspectClaude(opciones).lines;

/** La copia completa que OpenCode no guarda por sí mismo: sin ella, `operation` y los demás comandos delegados no corren. */
function informeDeCopia({ home, version, anotada, hallazgos }) {
  const raiz = opencodeKitRoot(home), propia = installedVersion(raiz);
  // Existe desde la 2.6.2, y la instalación la anota en su recibo.
  if (!anotada && anterior(version, "2.6.2-0")) return [];
  if (!propia) { hallazgos.ausente.push("la copia completa del kit"); return [`Copia completa del kit: ausente (${raiz}).`]; }
  // Además de lo que su manifiesto nombra, lo que sus comandos importan: una carpeta puede estar y no traer un módulo.
  const falta = [...new Set([...faltaEnLaCopia(raiz), ...comandosAusentes(raiz)])];
  hallazgos.ausente.push(...falta.map((rel) => `${rel} de la copia completa`));
  if (propia !== version) hallazgos.desfasado.push("la copia completa del kit");
  return [`Copia completa del kit: ${propia}${falta.length ? `, incompleta: faltan ${falta.join(", ")}` : ""}${propia === version ? "" : `, y el plugin es ${version}`} (${raiz}).`];
}

export function inspectOpenCode({ home = homedir(), root = packageRoot, env = process.env } = {}) {
  const configRoot = join(home, ".config", "opencode");
  const standardRoot = join(configRoot, "plugins");
  const legacyRoot = join(configRoot, "plugin");
  const folderState = (path) => { try { return lstatSync(path).isDirectory() ? "present" : "absent"; } catch (error) { return ["ENOENT", "ENOTDIR"].includes(error.code) ? "absent" : "unknown"; } };
  const standardState = folderState(standardRoot);
  const legacyState = folderState(legacyRoot);
  const candidates = [standardRoot, legacyRoot].filter((path) => folderState(path) === "present");
  const ranked = candidates.map((path) => ({ path, score: opencodeFiles.filter((file) => diskState(join(path, file)) === "comprobado presente").length }))
    .sort((a, b) => b.score - a.score);
  const pluginRoot = ranked[0]?.score > 0 ? ranked[0].path : ranked.length === 1 && standardState !== "unknown" && legacyState !== "unknown" ? ranked[0].path : null;
  const version = installedVersion(pluginRoot, join(configRoot, "lore-plugin.json"));
  const states = opencodeFiles.map((file) => pluginRoot ? versionState(file, diskState(join(pluginRoot, file)), version, OPENCODE_SINCE) : "no comprobable desde disco");
  const adapterPresent = states[opencodeFiles.indexOf("opencode-plugin.js")] === "comprobado presente";
  const configs = ["opencode.json", "opencode.jsonc"].map((name) => {
    const path = join(configRoot, name);
    try { return { text: readFileSync(path, "utf8"), state: "read" }; }
    catch (error) { return { state: ["ENOENT", "ENOTDIR"].includes(error.code) ? "absent" : "unknown" }; }
  });
  const readable = configs.filter((item) => item.state === "read");
  const parsed = readable.map((item) => {
    try { return { ...item, value: parseOpenCodeConfig(item.text) }; }
    catch { return { ...item, state: "invalid" }; }
  });
  const valid = parsed.filter((item) => item.state === "read");
  const configKeys = (value) => Object.fromEntries(["plugin", "plugins"].filter((name) => Object.hasOwn(value, name)).map((name) => [name, value[name]]));
  const ambiguous = valid.length > 1 && JSON.stringify(configKeys(valid[0].value)) !== JSON.stringify(configKeys(valid[1].value));
  const key = ambiguous ? null : parsed.flatMap((item) => ["plugin", "plugins"].filter((name) => Object.hasOwn(item.value ?? {}, name)).map((name) => ({ name, value: item.value[name] }))).at(0);
  const invalid = parsed.some((item) => item.state === "invalid");
  const configLine = ambiguous
    ? "Configuración OpenCode: ambigüedad entre opencode.json y opencode.jsonc."
    : invalid || parsed.some((item) => item.state === "unknown")
      ? "Configuración OpenCode: lectura no concluyente (opencode.json y opencode.jsonc)."
      : key
        ? `Configuración OpenCode: clave ${key.name} presente; entrada Lore ${/lore/i.test(JSON.stringify(key.value)) ? "presente" : "no detectable"}.`
      : readable.length && configs.every((item) => ["read", "absent"].includes(item.state))
      ? "Configuración OpenCode: claves plugin y plugins comprobadas ausentes."
      : configs.every((item) => item.state === "absent")
        ? "Configuración OpenCode: no existe opencode.json ni opencode.jsonc."
        : "Configuración OpenCode: lectura no concluyente (opencode.json y opencode.jsonc).";
  const duplicated = [standardRoot, legacyRoot].every((path) => diskState(join(path, "opencode-plugin.js")) === "comprobado presente");
  const hallazgos = faltantes(opencodeFiles, states);
  if (!pluginRoot) {
    const sinLeer = [standardState, legacyState].includes("unknown");
    hallazgos["no comprobable"] = sinLeer ? ["la carpeta de plugins"] : [];
    if (!sinLeer) hallazgos.ausente.push("el plugin de OpenCode");
  }
  let copiaAnotada = false;
  if (pluginRoot) {
    // La lista que anotó la instalación; sin ella, al menos la skill de entrada.
    let anotadas = null;
    try { const { skills, kit } = JSON.parse(readFileSync(join(configRoot, "lore-plugin.json"), "utf8")).installed ?? {}; copiaAnotada = kit === true; if (Array.isArray(skills)) anotadas = skills.filter((nombre) => typeof nombre === "string"); } catch { /* instalación sin recibo */ }
    hallazgos.ausente.push(...skillsAusentes(join(configRoot, "skills"), anotadas ?? ["use-lore"]));
  }
  if (duplicated) hallazgos.duplicado = ["opencode-plugin.js en plugin/ y en plugins/"];
  const copia = pluginRoot && version ? informeDeCopia({ home, version, anotada: copiaAnotada, hallazgos }) : [];
  // Lo que falta del plugin, de la copia o de una versión anterior se repone con la instalación entera, y desde un kit que no sea más viejo.
  const kit = installedVersion(root);
  const reponer = pluginRoot && kit && !(version && anterior(kit, version)) && (hallazgos.ausente.length || hallazgos.desfasado.length)
    ? [`Para completarla: node "${join(root, "scripts", "lore-plugin.mjs").replaceAll("\\", "/")}" install --target opencode`] : [];
  const entrada = informeDeEntrada({ host: "opencode", entrada: entradaLocal({ home, host: "opencode" }), version, raizDelPlugin: root, hallazgos });
  const final = resultado(hallazgos);
  const routeLabel = pluginRoot === standardRoot ? "global plugins/ (descubrimiento documentado)" : pluginRoot === legacyRoot ? "global plugin/ (OpenCode carga plugin/ y plugins/)" : "sin carpeta global comprobable";
  return { ...final, lines: [
    ...opencodeHooks.map((hook) => `Declarado: ${hook}; ${adapterPresent ? "adaptador comprobado presente; carga no comprobable" : "hook no comprobable desde disco"}.`),
    `OpenCode: ${opencodeFiles.map((file, index) => `${file} ${states[index]}`).join("; ")}; origen integrado ${root}.`,
    `Ruta de instalación observada: ${pluginRoot ?? "no comprobable desde disco"} (${routeLabel})${version ? `; versión ${version}` : ""}.`,
    `Carpetas globales: plugins/ ${standardState === "present" ? "comprobada presente" : standardState === "absent" ? "comprobada ausente" : "no comprobable desde disco"}; plugin/ ${legacyState === "present" ? "comprobada presente" : legacyState === "absent" ? "comprobada ausente" : "no comprobable desde disco"}.`,
    ...(duplicated ? ["Lore duplicado: opencode-plugin.js está en plugin/ y en plugins/, y OpenCode carga ambas carpetas; deja una sola copia."] : []),
    configLine,
    "Descubrimiento: OpenCode 2.2.5 carga plugin/*.{ts,js} y plugins/*.{ts,js} globales, o entradas plugin en opencode.json(c); habilitación y carga efectiva requieren el host.",
    ...hookRunLines("opencode", ["opencode-plugin.js"], env, pluginRoot),
    "Habilitación y carga efectiva: no comprobables solo en disco; consulta la lista de plugins y los logs nativos del servidor.",
    ...copia, ...reponer, ...entrada, final.linea,
  ] };
}

export const diagnoseOpenCode = (opciones) => inspectOpenCode(opciones).lines;
