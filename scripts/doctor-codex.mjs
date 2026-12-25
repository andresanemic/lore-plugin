import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { codexCachedPluginRoot, codexInstalledCopies, marketplaceDe } from "./copia-completa.mjs";

export { codexCachedPluginRoot, codexInstalledCopies, marketplaceDe };

const MATCHERLESS = new Set(["UserPromptSubmit", "Stop", "Interrupt"]);
const MATCHER_NAMES = new Set(["PreToolUse", "PermissionRequest", "PostToolUse", "PreCompact", "PostCompact", "SessionStart", "SessionEnd", "SubagentStart", "SubagentStop"]);

function sortObjects(value) {
  if (Array.isArray(value)) return value.map(sortObjects);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortObjects(value[key])]));
  return value;
}

function eventLabel(name) {
  return name.replace(/[A-Z]/g, (letter, index) => `${index ? "_" : ""}${letter.toLowerCase()}`);
}

function normalizedHandler(handler, event) {
  if (handler?.type !== "command" || typeof handler.command !== "string" || !handler.command.trim()) return null;
  const result = {
    type: "command",
    command: process.platform === "win32" ? (handler.commandWindows ?? handler.command) : handler.command,
    timeout: Math.max(1, Number.isSafeInteger(handler.timeout) ? handler.timeout : 600),
    async: handler.async === true && event !== "SessionEnd",
  };
  if (typeof handler.statusMessage === "string") result.statusMessage = handler.statusMessage;
  if (handler.onFailure === "block" || handler.onFailure === "continue") result.onFailure = handler.onFailure;
  if (Number.isSafeInteger(handler.additionalContextLimit) && MATCHER_NAMES.has(event) && handler.additionalContextLimit !== 2500) {
    result.additionalContextLimit = handler.additionalContextLimit;
  }
  return result;
}

function trustedHash(event, group, handler) {
  const identity = { event_name: eventLabel(event), hooks: [handler] };
  if (!MATCHERLESS.has(event) && typeof group.matcher === "string") identity.matcher = group.matcher;
  const bytes = JSON.stringify(sortObjects(identity));
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

// Lo mismo que `value.replace(/\s+#.*$/, "")`, sin expresión regular: corta desde los blancos que preceden al primer `#` con un blanco delante y sin salto de línea detrás.
export function sinComentarioToml(value) {
  const blanco = (c) => /\s/.test(c);
  const ultimoSalto = Math.max(value.lastIndexOf("\n"), value.lastIndexOf("\r"), value.lastIndexOf("\u2028"), value.lastIndexOf("\u2029"));
  for (let i = value.indexOf("#", ultimoSalto + 1); i >= 0; i = value.indexOf("#", i + 1)) {
    if (i === 0 || !blanco(value[i - 1])) continue;
    let inicio = i - 1;
    while (inicio > 0 && blanco(value[inicio - 1])) inicio -= 1;
    return value.slice(0, inicio);
  }
  return value;
}

function decodeTomlString(value) {
  const trimmed = sinComentarioToml(value.trim());
  if (!trimmed.startsWith('"')) return null;
  try { return JSON.parse(trimmed.slice(0, trimmed.lastIndexOf('"') + 1)); }
  catch { return null; }
}

// Reads only hook-state approval hashes; unrelated config values stay opaque.
function readHookTrust(configPath, keys) {
  if (!existsSync(configPath)) return new Map();
  const lines = readFileSync(configPath, "utf8").split(/\r?\n/);
  const found = new Map();
  let key = null;
  for (const line of lines) {
    const section = line.match(/^\s*\[hooks\.state\."((?:\\.|[^"\\])*)"\]\s*(?:#.*)?$/);
    if (section) {
      key = decodeTomlString(`"${section[1]}"`);
      continue;
    }
    if (/^\s*\[/.test(line)) { key = null; continue; }
    if (key && keys.has(key)) {
      const field = line.match(/^\s*(trusted_hash|trusted_content_hash)\s*=\s*(.*?)\s*$/);
      if (field) found.set(key, { ...found.get(key), [field[1]]: decodeTomlString(field[2]) });
    }
  }
  return found;
}

export function expectedCodexHooks(pluginRoot, { marketplace = "personal" } = {}) {
  const root = resolve(pluginRoot);
  let plugin;
  try { plugin = JSON.parse(readFileSync(join(root, ".codex-plugin", "plugin.json"), "utf8")); }
  catch { return [{ key: "plugin.json", event: "*", manifest: ".codex-plugin/plugin.json", status: "manifiesto no comprobable" }]; }
  const pluginId = `${plugin.name}@${marketplace}`;
  const hooks = [];
  const declarations = plugin.hooks === undefined ? ["./hooks/hooks.json"] : Array.isArray(plugin.hooks) ? plugin.hooks : [plugin.hooks];
  for (const declaration of declarations) {
    const inline = declaration && typeof declaration === "object" && !Array.isArray(declaration);
    const manifestPath = typeof declaration === "string" ? declaration : "hooks (inline)";
    const relativePath = inline ? ".codex-plugin/plugin.json (inline)" : manifestPath.replace(/^\.\//, "");
    let manifest;
    if (inline) manifest = declaration;
    else {
      if (typeof declaration !== "string") {
        hooks.push({ key: `${pluginId}:hooks`, event: "*", manifest: relativePath, status: "manifiesto no comprobable" });
        continue;
      }
      const filePath = resolve(root, relativePath);
      const withinRoot = relative(root, filePath);
      if (isAbsolute(withinRoot) || withinRoot === ".." || withinRoot.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)) throw new Error(`Invalid Codex hooks manifest path: ${manifestPath}`);
      try {
        if (!lstatSync(filePath).isFile()) throw new Error("not a regular file");
        manifest = JSON.parse(readFileSync(filePath, "utf8"));
      } catch { hooks.push({ key: `${pluginId}:${relativePath}`, event: "*", manifest: relativePath, status: "manifiesto no comprobable" }); continue; }
    }
    for (const [event, groups] of Object.entries(manifest.hooks ?? {})) {
      groups.forEach((group, groupIndex) => (group.hooks ?? []).forEach((handler, handlerIndex) => {
        const normalized = normalizedHandler(handler, event);
        if (!normalized) {
          hooks.push({ key: `${pluginId}:${relativePath}:${eventLabel(event)}:${groupIndex}:${handlerIndex}`, event: eventLabel(event), manifest: relativePath, status: "hook no verificable" });
          return;
        }
        hooks.push({
          key: `${pluginId}:${relativePath}:${eventLabel(event)}:${groupIndex}:${handlerIndex}`,
          hash: trustedHash(event, group, normalized),
          event: eventLabel(event),
          manifest: relativePath,
        });
      }));
    }
  }
  if (!hooks.length) hooks.push({ key: `${pluginId}:hooks`, event: "*", manifest: ".codex-plugin/plugin.json", status: "sin hooks declarados o manifiestos" });
  return hooks;
}

export const CONTENT_RECEIPT = ".lore-content-sha256";

// Codex hook trust uses its bundle fingerprint, separately from our installation receipt.
// Source: codex-rs/hooks/src/engine/plugin_fingerprint.rs (bundle format v1).
export function codexBundleHash(pluginRoot) {
  const root = resolve(pluginRoot);
  const hash = createHash("sha256").update("codex-plugin-bundle-v1");
  const length = (value) => {
    const bytes = Buffer.alloc(8);
    bytes.writeBigUInt64LE(BigInt(value));
    hash.update(bytes);
  };
  function visit(path) {
    const name = relative(root, path);
    const leaf = name.split(/[\\/]/).at(-1);
    if (["__pycache__", ".venv"].includes(leaf) || leaf.endsWith(".pyc") || leaf.endsWith(".egg-info")) return;
    const bytes = Buffer.from(name, "utf8");
    length(bytes.length);
    hash.update(bytes);
    const entry = lstatSync(path);
    if (entry.isDirectory()) {
      hash.update("directory");
      const children = readdirSync(path).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
      for (const child of children) visit(join(path, child));
    } else if (entry.isFile()) {
      hash.update("file");
      length(entry.size);
      const content = readFileSync(path);
      if (content.length !== entry.size) throw new Error("plugin file changed while fingerprinting");
      hash.update(content);
    } else throw new Error(`unsupported plugin entry type: ${path}`);
  }
  if (!lstatSync(root).isDirectory()) throw new Error("plugin root is not a directory");
  visit(root);
  return `sha256:${hash.digest("hex")}`;
}

export function pluginContentHash(pluginRoot) {
  const root = resolve(pluginRoot);
  const hash = createHash("sha256");
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && path !== join(root, CONTENT_RECEIPT)) hash.update(path.slice(root.length + 1).replaceAll("\\", "/")).update("\0").update(readFileSync(path)).update("\0");
    }
  }
  visit(root);
  return `sha256:${hash.digest("hex")}`;
}

export function inspectCodexContent(pluginRoot) {
  let actual;
  try { actual = pluginContentHash(pluginRoot); }
  catch { return { actual: null, status: "plugin ausente o contenido no legible" }; }
  const receipt = join(resolve(pluginRoot), CONTENT_RECEIPT);
  if (!existsSync(receipt)) return { actual, status: "sin referencia de instalación" };
  const expected = readFileSync(receipt, "utf8").trim();
  return { actual, status: expected === actual ? "íntegro según el recibo local" : "hash distinto del recibo local" };
}

export function inspectCodexHooks({ pluginRoot, codexHome = process.env.CODEX_HOME || join(homedir(), ".codex"), marketplace = marketplaceDe(pluginRoot, { codexHome }) }) {
  const hooks = expectedCodexHooks(pluginRoot, { marketplace });
  const configPath = join(resolve(codexHome), "config.toml");
  const trust = readHookTrust(configPath, new Set(hooks.map((hook) => hook.key)));
  let bundleHash = null;
  try { bundleHash = codexBundleHash(pluginRoot); } catch { /* report unreadable content below */ }
  return hooks.map(({ key, hash, event, manifest, status }) => {
    const approval = trust.get(key);
    let result = status ?? "no figura en la config local";
    if (!status && approval) {
      if (approval.trusted_hash !== hash) result = "distinto en la config local";
      else if (!bundleHash) result = "contenido no comprobable; revisa /hooks";
      else if (!approval.trusted_content_hash) result = "aprobación de contenido ausente; revisa /hooks";
      else result = approval.trusted_content_hash === bundleHash
        ? "coincide con la config local" : "contenido distinto del aprobado; revisa /hooks";
    }
    return { key, event, manifest, status: result };
  });
}

export function reportCodexHooks(hooks) {
  const lines = hooks.map((hook) => `${hook.status === "coincide con la config local" ? "OK" : "AVISO"} ${hook.manifest} ${hook.event} — ${hook.status}`);
  lines.push("Cotejo local de definiciones y recibo; /hooks en Codex es la autoridad para confianza y carga.");
  return lines.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  let pluginRoot;
  try { pluginRoot = process.argv[2] || codexCachedPluginRoot(); }
  catch (error) { console.error(error.message); process.exit(1); }
  const hooks = inspectCodexHooks({ pluginRoot });
  console.log(reportCodexHooks(hooks));
  if (hooks.some((hook) => hook.status !== "coincide con la config local")) process.exitCode = 1;
}
