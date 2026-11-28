import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const opencodeFiles = ["opencode-plugin.js", "delegation-guard.mjs", "opencode-input.mjs", "lore-guard.mjs", "lore-state.mjs", "lore-turno.mjs"];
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

function versionState(path, state, version) {
  if (state !== "comprobado ausente" || !version || !path.endsWith("delegation-guard.mjs")) return state;
  const [major, minor] = version.split(".").map(Number);
  return major < 2 || major === 2 && minor < 6 ? `versión instalada anterior (${version}; archivo desde 2.6.0)` : state;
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

export function diagnoseClaude({ home = homedir(), root = packageRoot } = {}) {
  const manifestPath = join(home, ".claude", "plugins", "installed_plugins.json");
  let pluginRoot = null;
  try {
    const records = JSON.parse(readFileSync(manifestPath, "utf8")).plugins?.["lore@lore-plugin"];
    if (Array.isArray(records) && records.length === 1 && typeof records[0].installPath === "string") pluginRoot = resolve(records[0].installPath);
  } catch {}
  const manifest = join(pluginRoot ?? root, "hooks", "hooks.json");
  const handlers = manifestHandlers(manifest);
  if (!handlers) return [`Claude Code: manifiesto no comprobable desde disco (${manifest}).`, `Instalación: ${pluginRoot ?? "no comprobable desde disco"}.`, "Habilitación y carga efectiva: no comprobables aquí; consulta /plugin, /hooks y /doctor dentro del host."];
  const version = installedVersion(pluginRoot);
  const paths = [...new Set(handlers.flatMap((handler) => [...handler.command.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"']+)/g)].map((match) => match[1])))];
  const pathStates = pluginRoot ? paths.map((path) => versionState(path, diskState(join(pluginRoot, path)), version)) : paths.map(() => "no comprobable desde disco");
  const states = handlers.map((handler) => {
    const files = [...handler.command.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"']+)/g)].map((match) => match[1]);
    const fileStates = pluginRoot ? files.map((path) => versionState(path, diskState(join(pluginRoot, path)), version)) : files.map(() => "no comprobable desde disco");
    const status = !files.length ? "no comprobable desde disco" : fileStates.every((state) => state === "comprobado presente") ? "comprobado presente; carga no comprobable" : fileStates.find((state) => state.startsWith("versión instalada anterior")) ?? fileStates.find((state) => state === "no comprobable desde disco") ?? "comprobado ausente";
    return `Declarado: ${handler.label}; ${status}.`;
  });
  return [
    `Claude Code: ${handlers.length} handlers declarados en ${manifest}.`,
    ...states,
    `Instalación: ${pluginRoot ?? "no comprobable desde disco"}${version ? `; versión ${version}` : ""}; archivos: ${paths.map((path, index) => `${path} ${pathStates[index]}`).join(", ") || "no comprobables desde disco"}.`,
    "Habilitación y carga efectiva: no comprobables por archivos; consulta /plugin, /hooks y /doctor dentro del host.",
  ];
}

export function diagnoseOpenCode({ home = homedir(), root = packageRoot } = {}) {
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
  const states = opencodeFiles.map((file) => pluginRoot ? versionState(file, diskState(join(pluginRoot, file)), version) : "no comprobable desde disco");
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
  const routeLabel = pluginRoot === standardRoot ? "global plugins/ (descubrimiento documentado)" : pluginRoot === legacyRoot ? "global plugin/ (OpenCode carga plugin/ y plugins/)" : "sin carpeta global comprobable";
  return [
    ...opencodeHooks.map((hook) => `Declarado: ${hook}; ${adapterPresent ? "adaptador comprobado presente; carga no comprobable" : "hook no comprobable desde disco"}.`),
    `OpenCode: ${opencodeFiles.map((file, index) => `${file} ${states[index]}`).join("; ")}; origen integrado ${root}.`,
    `Ruta de instalación observada: ${pluginRoot ?? "no comprobable desde disco"} (${routeLabel})${version ? `; versión ${version}` : ""}.`,
    `Carpetas globales: plugins/ ${standardState === "present" ? "comprobada presente" : standardState === "absent" ? "comprobada ausente" : "no comprobable desde disco"}; plugin/ ${legacyState === "present" ? "comprobada presente" : legacyState === "absent" ? "comprobada ausente" : "no comprobable desde disco"}.`,
    ...(duplicated ? ["Lore duplicado: opencode-plugin.js está en plugin/ y en plugins/, y OpenCode carga ambas carpetas; deja una sola copia."] : []),
    configLine,
    "Descubrimiento: OpenCode 2.2.5 carga plugin/*.{ts,js} y plugins/*.{ts,js} globales, o entradas plugin en opencode.json(c); habilitación y carga efectiva requieren el host.",
    "Habilitación y carga efectiva: no comprobables solo en disco; consulta la lista de plugins y los logs nativos del servidor.",
  ];
}
