import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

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

function decodeTomlString(value) {
  const trimmed = value.trim().replace(/\s+#.*$/, "");
  if (!trimmed.startsWith('"')) return null;
  try { return JSON.parse(trimmed.slice(0, trimmed.lastIndexOf('"') + 1)); }
  catch { return null; }
}

// Reads only hook-state table headers and trusted_hash assignments; unrelated config values stay opaque.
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
      const field = line.match(/^\s*trusted_hash\s*=\s*(.*?)\s*$/);
      if (field) found.set(key, decodeTomlString(field[1]));
    }
  }
  return found;
}

export function expectedCodexHooks(pluginRoot) {
  const root = resolve(pluginRoot);
  let plugin;
  try { plugin = JSON.parse(readFileSync(join(root, ".codex-plugin", "plugin.json"), "utf8")); }
  catch { return [{ key: "plugin.json", event: "*", manifest: ".codex-plugin/plugin.json", status: "manifiesto no comprobable" }]; }
  const pluginId = `${plugin.name}@personal`;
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

export function inspectCodexHooks({ pluginRoot, codexHome = process.env.CODEX_HOME || join(homedir(), ".codex") }) {
  const hooks = expectedCodexHooks(pluginRoot);
  const configPath = join(resolve(codexHome), "config.toml");
  const trust = readHookTrust(configPath, new Set(hooks.map((hook) => hook.key)));
  return hooks.map(({ key, hash, event, manifest, status }) => ({ key, event, manifest, status: status ?? (trust.get(key) === hash ? "vigente" : trust.has(key) ? "sin confianza" : "faltante") }));
}

export function reportCodexHooks(hooks) {
  const allTrusted = hooks.length > 0 && hooks.every((hook) => hook.status === "vigente");
  const lines = hooks.map((hook) => `${hook.status === "vigente" ? "OK" : "AVISO"} ${hook.manifest} ${hook.event} — ${hook.status}${["faltante", "sin confianza"].includes(hook.status) ? "; abre Codex, ejecuta /hooks y revisa este hook" : ""}`);
  if (allTrusted) lines.push("Todos los hooks declarados en los manifiestos del plugin tienen confianza vigente.");
  return lines.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const pluginRoot = process.argv[2] || join(homedir(), ".agents", "plugins", "plugins", "lore");
  const hooks = inspectCodexHooks({ pluginRoot });
  console.log(reportCodexHooks(hooks));
  if (hooks.some((hook) => hook.status !== "vigente")) process.exitCode = 1;
}
