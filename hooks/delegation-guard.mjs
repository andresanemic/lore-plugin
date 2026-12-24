#!/usr/bin/env node
import { hostOf, logHook } from "./hook-log.mjs";
import { createHash } from "node:crypto";
import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { handEdited, operationEntry, operationsFileOf, resumeArtifact } from "../skills/vespi/core/operation-state.mjs";
import { declaredOnly, commissionFileProblem, commissionPrompt, launchability, renderTaskCommission, returnable, taskPrompt } from "../skills/vespi/core/coordinator.mjs";
import { readOperation } from "../skills/vespi/core/vespi.mjs";
import { readSessionRoot, ROUTINE } from "./lore-state.mjs";
import { commandAt, commandParts, executable, pipedParts, plainCommand, substitutions, tokenize } from "./shell-words.mjs";
import { treeRoot } from "./session-opening-context.mjs";
import { CODEX_CONTEXT_BYTES, agentTaskName, handEditedNotice, isSealed, seenLeaving, taskOfAgentName, verifierName, cancelOrder } from "./codex-agents.mjs";

const MAX_SCRIPT_BYTES = 256 * 1024;
const MAX_INPUT_CHARS = 16 * 1024 * 1024;

/** Lo que la puerta mira y lo que no, con una operación abierta. El README copia esta lista y una prueba las compara. */
export const DELEGATION_FORMS = [
  { id: "agent-tool", covered: true, en: "the host's agent tool (Agent, Task, spawn_agent, subagent)", es: "la herramienta de agentes del host (Agent, Task, spawn_agent, subagent)" },
  { id: "terminal", covered: true, en: "codex exec, claude -p and opencode run in the terminal, also inside bash, PowerShell or cmd", es: "codex exec, claude -p y opencode run en la terminal, también dentro de bash, PowerShell o cmd" },
  { id: "launcher", covered: true, en: "a .sh, .ps1, .cmd or .bat file, or a node script, that launches one of them", es: "un archivo .sh, .ps1, .cmd o .bat, o un guion de node, que lanza uno de ellos" },
  { id: "message", covered: true, en: "a later message to a running agent (SendMessage in Claude Code, send_message or send_input in Codex): it has to name its task", es: "un mensaje posterior a un agente en marcha (SendMessage en Claude Code, send_message o send_input en Codex): tiene que nombrar su tarea" },
  { id: "codex-name", covered: true, en: "in Codex, the name of the subagent, because the host encrypts the text: it has to be the task's (`codex_task_name` in `operation prompt`), and the kit hands over the commission when the subagent starts", es: "en Codex, el nombre del subagente, porque el host cifra el texto: tiene que ser el de la tarea (`codex_task_name` en `operation prompt`), y el kit entrega el encargo cuando el subagente empieza" },
  { id: "no-operation", covered: false, en: "launches with no operation open", es: "los lanzamientos sin una operación abierta" },
  { id: "inside-a-launcher", covered: false, en: "what a launcher file, or the text you pass it, adds to the commission: only which commission it is given is checked", es: "lo que un archivo lanzador, o el texto que recibe, le agrega al encargo: solo se mira qué encargo nombra" },
  { id: "other-programs", covered: false, en: "Start-Process, xargs, a command held in a variable, a script without an extension, Python or other programs, imported modules, test runs, aliases, background services, other agent CLIs and the text of a continued session when it comes from a heredoc or a pipe", es: "Start-Process, xargs, un comando guardado en una variable, un guion sin extensión, Python u otros programas, módulos importados, corridas de pruebas, alias, servicios en segundo plano, otros CLI de agentes y el texto con que se continúa una sesión cuando llega por un heredoc o una tubería" },
  { id: "codex-text", covered: false, en: "in Codex, what the launch text or a message to a subagent says: it arrives encrypted", es: "en Codex, qué dice el texto del lanzamiento o de un mensaje a un subagente: llega cifrado" },
  { id: "message-content", covered: false, en: "whether a later message contradicts the commission, structured messages, and any later message in OpenCode", es: "si un mensaje posterior contradice el encargo, los mensajes con estructura y todo mensaje posterior en OpenCode" },
];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const shellNames = new Set(["bash", "sh", "pwsh", "powershell", "cmd"]);
const AGENT_CLIS = ["codex", "opencode", "claude", "claude-code"];
const PACKAGE_RUNNERS = ["npx", "npm", "pnpm", "pnpx", "yarn", "bunx"];
/** Lo que un comando le entrega por la tubería al que sigue: el archivo que lee, o su propio texto. */
function pipedText(raw, posix) {
  const [name, ...args] = tokenize(raw, posix);
  if (args.length === 0 && NOTHING.test(name ?? "")) return "";
  if (["cat", "type", "gc", "get-content"].includes(executable(name))) return args.filter((arg) => !/^-/.test(arg)).join(" ");
  return ["echo", "printf", "write-output"].includes(executable(name)) ? args.filter((arg) => !/^-[neE]+$/.test(arg)).join(" ") : [name, ...args].join(" ");
}
function localScriptIndex(part, at, name) {
  const script = /\.(?:sh|ps1|cmd|bat)$/i;
  // `codex.cmd` es el propio CLI, que se mira como tal; no un lanzador del proyecto.
  if (script.test(part[at] ?? "") && ![...AGENT_CLIS, ...PACKAGE_RUNNERS, "node"].includes(name)) return at;
  if (["source", "."].includes(name) && script.test(part[at + 1] ?? "")) return at + 1;
  if (shellNames.has(name)) {
    let first = at + 1;
    while (/^-(?!c$)\w+$/.test(part[first] ?? "") && !/^-(?:file|command)$/i.test(part[first])) first += /^-(?:executionpolicy|ep|o)$/i.test(part[first]) ? 2 : 1;
    // `bash < archivo` corre ese archivo, se llame como se llame.
    if (part[first] === "<" && part[first + 1]) return first + 1;
    if (/^<[^<(&]/.test(part[first] ?? "")) { part[first] = part[first].slice(1); return first; }
    if (script.test(part[first] ?? "")) return first;
  }
  if (["pwsh", "powershell"].includes(name)) {
    const file = part.findIndex((item, index) => index > at && item.toLowerCase() === "-file");
    if (file >= 0 && script.test(part[file + 1] ?? "")) return file + 1;
  }
  return -1;
}

// Un guion de node lanza un agente si puede abrir procesos y nombra, como texto propio, un CLI con el subcomando que delega:
// `spawn("codex", ["exec", …])` o `exec("claude -p …")`. Nombrarlo en un mensaje, o pedirle la versión, no lo es.
function nodeLaunches(code) {
  if (!/child_process|\bexeca\b|\bzx\b|\bBun\.spawn|\bDeno\.Command/.test(code)) return false;
  const has = (literal) => new RegExp(`["'\`]${literal}["'\`]`, "i").test(code);
  const cli = (name) => has(`(?:[^"'\`\\s]*[\\\\/])?${name}(?:\\.exe|\\.cmd)?`);
  return cli("codex") && has("exec") || cli("opencode") && has("run") || cli("claude") && (has("-p") || has("--print"))
    || /["'`](?:npx\s{1,9}(?:-y\s{1,9})?)?(?:codex\s[^"'`]{0,400}?\bexec\b|opencode\s[^"'`]{0,400}?\brun\b|claude\s[^"'`]{0,400}?(?:-p|--print)\b)/i.test(code);
}
/** `node [opciones] guion args…` o `node -e "código"`. Las pruebas (`--test`) no se miran. */
function nodeLauncher(part, at, name) {
  if (name === "npx" && part[at + 1] === "tsx") at += 1;
  else if (!["node", "bun", "tsx"].includes(name)) return null;
  for (let i = at + 1; i < part.length; i += 1) {
    if (part[i] === "--test") return null;
    if (["-e", "--eval", "-p", "--print"].includes(part[i])) return { code: part.slice(i + 1).join(" ") };
    if (["-r", "--require", "--import", "--loader", "--experimental-loader", "--env-file", "-C", "--conditions"].includes(part[i])) { i += 1; continue; }
    if (part[i].startsWith("-") || part[i] === "run") continue;
    if (!/\.[cm]?[jt]s$/i.test(part[i])) return null;
    return { script: part[i], args: part.slice(i + 1) };
  }
  return null;
}

// PowerShell entrega el contenido de un archivo con `(Get-Content encargo.md -Raw)`: para la puerta es nombrar ese archivo.
const CONTENT_OF = /\$?\(\s*(?:get-content|gc|cat|type)\s+(?:(?:-raw|-encoding\s+[\w-]+)\s+)*(?:-(?:literal)?path\s+)?("[^"\n]+"|'[^'\n]+'|[^\s"'()|;&]+)(?:\s+(?:-raw|-encoding\s+[\w-]+))*\s*\)/gi;

function invocationSegments(command, depth = 0, cwd = process.cwd(), posix = true) {
  if (depth > 5 || typeof command !== "string") return [];
  if (!posix) command = command.replace(CONTENT_OF, "$1");
  const segments = [];
  let before = "";
  for (const { raw, piped } of pipedParts(plainCommand(command, posix), posix)) {
    const part = tokenize(raw, posix), stdin = piped ? pipedText(before, posix) : "";
    before = raw;
    const at = commandAt(part), name = executable(part[at]);
    if (["cd", "pushd", "set-location"].includes(name) && part[at + 1]) { cwd = resolve(cwd, windowsPath(part[at + 1])); continue; }
    if (posix) for (const inner of substitutions(raw)) segments.push(...invocationSegments(inner, depth + 1, cwd, posix));
    if (name === "eval") segments.push(...invocationSegments(part.slice(at + 1).join(" "), depth + 1, cwd, posix));
    if (shellNames.has(name)) {
      const index = part.findIndex((item, i) => i > at && (name === "cmd"
        ? item.toLowerCase() === "/c"
        : name === "bash" || name === "sh" ? /^-[a-z]*c$/i.test(item) : ["-command", "-c"].includes(item.toLowerCase())));
      if (index >= 0 && part[index + 1]) segments.push(...invocationSegments(part.slice(index + 1).join(" "), depth + 1, cwd, name === "bash" || name === "sh"));
    }
    const cmdAt = AGENT_CLIS.includes(name) ? at
      : PACKAGE_RUNNERS.includes(name) ? part.findIndex((item, i) => i > at && AGENT_CLIS.includes(executable(item))) : -1;
    if (cmdAt >= 0) {
      const cli = executable(part[cmdAt]);
      const args = part.slice(cmdAt + 1);
      const launches = cli === "codex" ? args.includes("exec") || args[firstWord(args)] === "e"
        : cli === "opencode" ? args.includes("run") : args.some((arg) => arg === "--print" || /^-[a-z]*p[a-z]*$/.test(arg));
      // Pedir la ayuda no lanza nada.
      const help = args.some((arg) => ["-h", "--help"].includes(arg)) && !promptOf(args, cli);
      if (launches && !help) {
        const at = args.findIndex((arg) => /^(?:-C|--cd|--dir)(?:$|=)|^-C./.test(arg));
        const folder = at < 0 ? null : ["-C", "--cd", "--dir"].includes(args[at]) ? args[at + 1] : args[at].replace(/^(?:--cd=|--dir=|-C=?)/, "");
        segments.push({ cli, tokens: part, args, stdin, command: raw, cwd: folder ? resolve(cwd, windowsPath(folder)) : cwd });
      }
    }
    const node = nodeLauncher(part, at, name);
    if (node?.script) segments.push({ script: node.script, node: true, args: node.args, tokens: part, command: raw, cwd });
    else if (node && nodeLaunches(node.code)) segments.push({ inline: true, args: [], tokens: part, command: raw, cwd });
    // A local script may launch a delegate. Its invocation arguments alone must name the brief.
    const scriptAt = localScriptIndex(part, at, name);
    const script = part[scriptAt];
    if (script && ![".", ".."].includes(script)) {
      segments.push({ script: script.replace(/^['"]|['"]$/g, ""), args: part.slice(scriptAt + 1), tokens: part, command: raw, cwd });
    }
  }
  return segments;
}

// Codex puede nombrar la herramienta con su namespace (`collaboration.spawn_agent`) y pasar el texto en
// `items`; E33 (2026-11-28) vio pasar un spawn_agent sin encargo en Codex real. Compartido con el observador.
export const AGENT_TOOL_NAMES = ["agent", "task", "spawn_agent", "subagent"];
// Escribirle a un agente en marcha también puede cambiarle el trabajo.
const MESSAGE_TOOL_NAMES = ["sendmessage", "send_message", "send_input", "followup_task"];
// Codex junta el espacio de nombres sin separador: `collaborationspawn_agent` (visto en 0.179) y, con sus herramientas anteriores,
// `multi_agent_v1send_input` (leído en el código de 0.180, sin verlo correr).
export const agentToolName = (name) => String(name ?? "").split(/[.:/]|__/).pop().toLowerCase().replace(/^(?:collaboration|multi_agent_v\d+)_?(?=[a-z])/, "");
export function agentPayload(input = {}) {
  const items = Array.isArray(input.items) ? input.items.map((item) => typeof item === "string" ? item : item?.text).filter((part) => typeof part === "string").join("\n") : "";
  // Con los dos, el agente recibe los dos: se miran juntos.
  for (const field of ["prompt", "message"]) if (typeof input[field] === "string") return { field, text: items ? `${input[field]}\n${items}` : input[field] };
  return items ? { field: "items", text: items } : null;
}

function toolPayload(data) {
  const tool = agentToolName(data?.tool_name ?? data?.tool);
  const input = data?.tool_input ?? data?.input ?? {};
  if (AGENT_TOOL_NAMES.includes(tool)) {
    // Sin texto legible, se evalúa vacío: con una operación abierta, la puerta no deja pasar en silencio.
    const payload = agentPayload(input)?.text ?? "";
    if (isSealed(payload)) return [{ native: true, sealed: true, name: input.task_name, payload: "", authorizationPayload: "" }];
    return [{ native: true, payload, authorizationPayload: payload }];
  }
  if (MESSAGE_TOOL_NAMES.includes(tool)) {
    const text = agentPayload(input)?.text ?? "";
    // Quien coordina es `root`: escribirle no es darle trabajo a un agente.
    if (isSealed(text)) return /^(?:\/?root)$/.test(input.target ?? "") ? [] : [{ message: true, native: true, sealed: true, name: input.target ?? input.id, payload: "", authorizationPayload: "" }];
    return text.trim() && input.to !== "main" ? [{ message: true, native: true, payload: text, authorizationPayload: text }] : [];
  }
  if (!["bash", "shell", "exec_command", "powershell"].includes(tool)) return [];
  const command = typeof input.command === "string" ? input.command : typeof input.cmd === "string" ? input.cmd : "";
  const shell = executable(typeof input.shell === "string" ? input.shell : tool === "exec_command" && process.platform === "win32" ? "powershell" : tool);
  const cwd = typeof input.workdir === "string" && input.workdir ? input.workdir : data?.cwd || process.cwd();
  return invocationSegments(command, 0, cwd, !["powershell", "pwsh", "cmd"].includes(shell)).map((segment) => ({ ...segment, native: false, authorizationPayload: segment.command }));
}

function scriptInvocations(action, scriptPath, text) {
  if (action.node) return nodeLaunches(text) ? [{ ...action, payload: action.args.join(" ") }] : [];
  const cmd = /\.(?:cmd|bat)$/i.test(scriptPath);
  const body = text.replace(cmd ? /^[ \t]*@?(?:rem\b|::).*$/gim : /^[ \t]*#.*$/gm, "").replace(cmd ? /\^\r?\n/g : /\\\r?\n/g, " ");
  const posix = !cmd && !/\.ps1$/i.test(scriptPath);
  const launches = invocationSegments(body, 0, action.cwd, posix).filter((part) => !part.script);
  const mayLaunch = commandParts(body, posix).some((part) => !/^@?(?:echo|printf|grep|rg|Write-Output)(?:\s|$)/i.test(part)
    && /\b(?:codex|opencode|claude)\b/i.test(part));
  if (!launches.length && !mayLaunch) return [];
  const resolvedBrief = action.args.length >= 2 ? resolve(scriptPath, "..", action.args[0], action.args[1]) : null;
  const positional = new Map([...body.matchAll(/\b([A-Za-z_]\w*)="\$(\d+)"(?=[\s;]|$)/g)]
    .map(([, name, position]) => [name, action.args[Number(position) - 1]]));
  const prompts = launches.flatMap(({ args }) => args.filter((arg) => /\$[A-Za-z_]\w*\.md\b/.test(arg))
    .map((arg) => arg.replace(/\$([A-Za-z_]\w*)/g, (token, name) => positional.get(name) ?? token)));
  if (prompts.length === 1 && launches.length === 1) return [{ ...action, payload: prompts[0] }];
  if (launches.length > 1) return launches.map((launch) => ({ ...action, payload: launch.command }));
  return [{ ...action, payload: action.args.join(" "), resolvedBrief }];
}

// Dónde vive el encargo de una tarea. Una fuente no lo es: nombrarla no dice qué hay que hacer.
function taskPaths(task) {
  const values = [task.commission_path, task.commission?.path, task.encargo?.path, typeof task.encargo === "string" ? task.encargo : null];
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim()))];
}
const sourcePaths = (task) => (Array.isArray(task.sources) ? task.sources : []).map((item) => (typeof item === "string" ? item : item?.path)).filter((item) => typeof item === "string" && item.trim());

function fileExists(path, root) {
  try { return lstatSync(isAbsolute(path) ? path : resolve(root, path)).isFile(); }
  catch { return false; }
}

const normalize = (value) => {
  const slashes = value.replace(/[\\/]+/g, "/");
  return process.platform === "win32" ? slashes.toLowerCase() : slashes;
};
// Git Bash escribe `/c/…` donde Windows lee `C:/…`.
const windowsPath = (value) => process.platform === "win32" ? value.replace(/(^|[\s"'`])\/([a-z])\//gi, (_, before, drive) => `${before}${drive}:/`) : value;
/** Las formas de nombrar un archivo. Desde otra carpeta (`cd sub`, `-C sub`), una ruta relativa vale si llega ahí, no por llamarse igual. */
function formsOf(path, root, absoluteOnly, from = root) {
  const absolute = resolve(root, path), local = relative(from, absolute);
  return [...new Set((absoluteOnly ? [absolute] : [resolve(from) === resolve(root) ? path : local, local, `./${local}`, absolute]).filter(Boolean).map(normalize))];
}

function mentions(payload, path, root, absoluteOnly) {
  const normalized = normalize(String(payload));
  return formsOf(path, root, absoluteOnly).some((needle) => {
    let index = normalized.indexOf(needle);
    while (index >= 0) {
      const before = normalized[index - 1] ?? " ";
      // El punto que cierra una frase no es parte de la ruta; el de `encargo.md.bak`, sí.
      const after = normalized.slice(index + needle.length).replace(/^\.+(?![a-z0-9_./-])/i, "")[0] ?? " ";
      if (!/[a-z0-9_./-]/i.test(before) && !/[a-z0-9_./-]/i.test(after)) return true;
      index = normalized.indexOf(needle, index + 1);
    }
    return false;
  });
}

// Lo único que puede decir un lanzamiento que nombra su encargo: la ruta sola, «Lee <ruta>» o la frase del kit. Un texto que además pide
// otra cosa —o que dice ignorarlo— no es el encargo.
const MARCA = "\u0000";
const SOLO_EL_ENCARGO = new Set(["", "lee ", "lee el encargo ", "read ", "open ", "abre "].flatMap((verbo) => [`${verbo}${MARCA}`, `${verbo}${MARCA}.`]).concat(normalize(commissionPrompt(MARCA)).toLowerCase()));
function saysOnly(text, path, root, absoluteOnly, from) {
  const said = normalize(windowsPath(String(text))).replace(/\s+/g, " ").replace(/^\$\((?:cat|<) ?(.*)\)$/, "$1").trim();
  return formsOf(path, root, absoluteOnly, from).some((form) => [form, `"${form}"`, `'${form}'`, `\`${form}\``].some((quoted) => {
    const at = said.indexOf(quoted);
    return at >= 0 && SOLO_EL_ENCARGO.has(`${said.slice(0, at)}${MARCA}${said.slice(at + quoted.length)}`.toLowerCase());
  }));
}

// Las opciones de codex, claude y opencode que llevan un valor. El de cualquier otra cuenta como texto para el delegado si tiene más de una palabra.
const VALUE_FLAGS = new Set(["-m", "--model", "-c", "--config", "-s", "--sandbox", "-C", "--cd", "-o", "--output-last-message", "--output-schema", "--profile", "-i", "--image", "--add-dir",
  "-a", "--ask-for-approval", "--color", "--enable", "--disable", "--local-provider", "--output-format", "--input-format", "--permission-mode", "--allowedTools", "--allowed-tools", "--disallowedTools",
  "--disallowed-tools", "--max-turns", "--max-budget-usd", "--mcp-config", "--setting-sources", "--plugin-dir", "--fallback-model", "--session-id", "-r", "--resume", "--effort", "--variant", "--format",
  "--session", "--dir", "--attach", "--port", "--command"]);
// Las que aceptan varios valores: se saltan mientras sigan pareciendo una herramienta o un archivo.
const LIST_FLAGS = { "--allowedTools": 1, "--allowed-tools": 1, "--disallowedTools": 1, "--disallowed-tools": 1, "--tools": 1, "-f": 2, "--file": 2, "-i": 2, "--image": 2, "--add-dir": 2, "--mcp-config": 2 };
const LIST_VALUE = { 1: /^[A-Za-z_][\w,-]*(?:\(.*\))?$/, 2: /^\S+$/ };
// Las que llevan un nombre o un archivo, y donde cabe un texto que el delegado recibe.
const NAME_FLAGS = ["--title", "--agent", "--settings"];
const carriesText = (value = "") => /\S\s+\S/.test(value) && !/^(?:[A-Za-z]:)?[\\/].*\.json$/.test(value) || /^\s*[{[]/.test(value);
// Una opción que le habla al delegado (`--append-system-prompt`, `-c developer_instructions=…`) agrega instrucciones.
const SPEAKS = /prompt|instructions/i;
const NOTHING = /^(?:\/dev\/null|nul|\$null)$/i;
/** El lugar de la primera palabra que no es una opción ni su valor. */
function firstWord(args) {
  let i = 0;
  while (/^-/.test(args[i] ?? "")) i += VALUE_FLAGS.has(args[i]) ? 2 : 1;
  return i;
}
/** El texto que un comando de terminal le entrega al delegado: lo que queda sin el subcomando, las opciones y las redirecciones de salida. */
function promptOf(args, cli = "codex") {
  const text = [];
  let sub = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i], out = /^[\d&*]?>>?(.*)$/.exec(arg), input = /^\d?(<<<|<)(.*)$/.exec(arg);
    if (out) { if (!out[1]) i += 1; continue; }
    if (input) { const from = input[2] || args[++i] || "<"; if (!NOTHING.test(from)) text.push(from); continue; }
    if (arg === "}") continue;
    if (!sub && (["exec", "run"].includes(arg) || arg === "e" && i === firstWord(args))) { sub = true; if (args[i + 1] === "resume") i += /^-/.test(args[i + 2] ?? "") ? 1 : 2; continue; }
    if (arg === "-") continue;
    if (/^-/.test(arg)) {
      if (["-p", "--print", "--prompt"].includes(arg)) continue;
      if (SPEAKS.test(arg) || ["-c", "--config"].includes(arg) && SPEAKS.test(String(args[i + 1]).split("=")[0])) { text.push(arg); continue; }
      const [flag, ...joined] = arg.split("=");
      if (NAME_FLAGS.includes(flag)) { const value = joined.length ? joined.join("=") : args[++i]; if (carriesText(value)) text.push(value); continue; }
      const list = LIST_VALUE[LIST_FLAGS[arg]];
      if (list) { while (args[i + 1] !== undefined && !/^-/.test(args[i + 1]) && list.test(args[i + 1])) i += 1; continue; }
      if (/\s/.test(arg.split("=").slice(1).join("=")) && !VALUE_FLAGS.has(arg.split("=")[0])) text.push(arg);
      else if (VALUE_FLAGS.has(arg) && !(arg === "-c" && cli !== "codex")) i += 1;
      continue;
    }
    text.push(arg);
  }
  return text.join(" ");
}

function consumeException(artifact, task, payload, root) {
  const digest = sha256(payload);
  const marker = new RegExp(`^DELEGATION_EXCEPTION sha256:${digest} by=\\S+ reason=\\S+$`);
  const registered = (task.observations ?? []).some((item) => typeof item?.text === "string" && marker.test(item.text));
  if (!registered) return false;
  try {
    let directory = join(root, ".lore-delegation-exceptions");
    for (const part of [sha256(artifact.id), sha256(task.id)]) {
      try { mkdirSync(directory); } catch (error) { if (error?.code !== "EEXIST") throw error; }
      const status = lstatSync(directory);
      if (!status.isDirectory() || status.isSymbolicLink()) return false;
      directory = join(directory, part);
    }
    try { mkdirSync(directory); } catch (error) { if (error?.code !== "EEXIST") throw error; }
    const status = lstatSync(directory);
    if (!status.isDirectory() || status.isSymbolicLink()) return false;
    const fd = openSync(join(directory, `${digest}.json`), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
    try { writeSync(fd, `${JSON.stringify({ sha256: digest, operation: artifact.id, task: task.id, consumed_at: new Date().toISOString() })}\n`); }
    finally { closeSync(fd); }
    return true;
  } catch { return false; }
}

function nativeTask(payload, artifacts, root = null) {
  const reference = payload.trim().match(/^@lore-task (\S+) (\S+) sha256:([0-9a-f]{64})$/);
  const expanded = payload.match(/^# Task (\S+) of operation (\S+)$/m);
  const match = reference ?? (expanded ? [null, expanded[2], expanded[1], null] : null);
  if (!match) return false;
  const [, op, task] = match;
  const artifact = artifacts.find((item) => item.id === op);
  const planned = artifact?.tasks?.some((item) => item.id === task && typeof item.output?.path === "string" && item.output.path.trim());
  if (!planned) return false;
  const suya = artifact.tasks.find((item) => item.id === task);
  if (root && declaredOnly(suya) && seenLeaving(root, op, suya)) return false;
  try {
    const canonical = taskPrompt(artifact, task);
    return reference ? [canonical.prompt_sha256, canonical.commission_sha256].includes(reference[3])
      : [canonical.prompt, canonical.commission].includes(payload);
  } catch { return false; }
}

// Todas las abiertas, también las que están en pausa o sin autorizar: que una no pueda delegar es un motivo para negar, no para callar.
async function activeState(jurisdiction) {
  const statePath = operationsFileOf(jurisdiction);
  try { if (!lstatSync(statePath).isFile()) return []; } catch { return []; }
  const entry = operationEntry({ root: jurisdiction });
  if (!entry.open) return [];
  const ids = [entry.id, ...(entry.also_open ?? [])].filter(Boolean);
  return Promise.all(ids.map((id) => readOperation({ root: jurisdiction, id })));
}

const canDelegate = (artifact) => !["prepared", "paused"].includes(artifact.state) && resumeArtifact(artifact).allowed;
/** Por qué una operación abierta no puede delegar, con el comando que lo resuelve. */
function whyNot(artifact) {
  if (artifact.state === "paused") return `la operación ${artifact.id} está en pausa; reanúdala con operation resume --id ${artifact.id} y vuelve a lanzar`;
  if (artifact.state === "prepared") return `la operación ${artifact.id} está preparada, sin autorizar; cuando la persona la apruebe, regístralo con operation authorize --id ${artifact.id}`;
  return `la operación ${artifact.id} no puede delegar (${resumeArtifact(artifact).reason}); míralo con operation status --id ${artifact.id}`;
}
const exactRoot = (cwd) => typeof cwd === "string" && cwd ? resolve(cwd) : null;
const sessionRoot = (data, cwd) => treeRoot(readSessionRoot(data?.session_id) ?? cwd) ?? exactRoot(cwd);

export async function nativeOperationRoot(data, cwd, payload, name = null) {
  const root = sessionRoot(data, cwd);
  const explicit = exactRoot(cwd);
  const named = taskOfAgentName(name);
  if (named && explicit && explicit !== root) {
    const has = async (at) => (await activeState(at)).some(({ id }) => id === named.operation);
    return !await has(root) && await has(explicit) ? explicit : root;
  }
  if (!explicit || explicit === root || !/^@lore-task |^# Task \S+ of operation /m.test(payload)) return root;
  const alternate = await activeState(explicit);
  if (!nativeTask(payload, alternate.filter(canDelegate))) return root;
  if (nativeTask(payload, (await activeState(root)).filter(canDelegate))) throw new Error("la referencia coincide en dos raíces");
  return explicit;
}

const launchTasks = (artifacts) => artifacts.flatMap((artifact) => (artifact.tasks ?? []).map((task) => ({ artifact, task })));
function matchingPaths(artifacts, root, matches) {
  const paths = launchTasks(artifacts)
    // Una verificación preparada también es un encargo: vale mientras la tarea espera el veredicto.
    // Una bloqueada que ya se puede lanzar cuenta igual que una propuesta: es la que `whatToLaunch` ofrece.
    .flatMap(({ artifact, task }) => task.state === "reviewed" && task.verification_request?.commission_path ? [task.verification_request.commission_path]
      : (["proposed", "running"].includes(task.state) || task.state === "blocked" && launchability(artifact, task.id).launchable) && typeof task.output?.path === "string" && task.output.path.trim() ? taskPaths(task) : []);
  const matched = [...new Set(paths)].filter(matches);
  return matched.filter((path) => !matched.some((other) => other.length > path.length && other.toLowerCase().includes(path.toLowerCase())));
}
/** Lo que le falta al encargo que se nombró, si a ninguna de sus tareas le sirve. */
function shortBrief(artifacts, path, root) {
  const problems = launchTasks(artifacts).filter(({ task }) => taskPaths(task).includes(path)).map(({ task }) => commissionFileProblem({ ...task, commission_path: path }, root));
  return problems.length > 0 && problems.every(Boolean) ? problems[0] : null;
}
// Continuar la sesión de un agente es escribirle, no lanzarlo.
function resumes(args = [], cli = "codex") {
  const at = firstWord(args);
  // `-c` es configuración en codex y continuar en los otros dos.
  if (cli !== "codex" && args.some((arg) => arg === "-c" || cli === "opencode" && arg === "-s")) return true;
  return ["exec", "e"].includes(args[at]) && args[at + 1] === "resume" || args.some((arg) => /^(?:-r|--resume|--continue|--session)(?:=|$)/.test(arg));
}
/** El texto nombra, en su propia línea, una tarea que alguien ya tiene. */
const namesTask = (text, tasks) => [...text.matchAll(/^@lore-task (\S+) (\S+)(?: sha256:[0-9a-f]{64})?[ \t]*\r?$/gm)].some(([, op, id]) => tasks.some(({ artifact, task }) => artifact.id === op && task.id === id));
const givenTasks = (artifacts) => launchTasks(artifacts).filter(({ task }) => returnable(task));
/** El texto que `verify prepare` entregó para el verificador, tal cual. */
const verificationText = (artifacts, payload) => launchTasks(artifacts).some(({ task }) => task.state === "reviewed" && task.verification_request?.commission_sha256 === sha256(payload.trim()));

const awaitsVerdict = (task) => task?.state === "reviewed" && Boolean(task.verification_request?.commission_path);

/** Por qué no se puede lanzar en Codex el subagente que se llama así; null si se puede. Ahí el texto va cifrado y el nombre es lo que se mira. */
export function sealedLaunchProblem(name, artifacts, root = null) {
  const named = taskOfAgentName(name), artifact = artifacts.find(({ id }) => id === named?.operation);
  if (!artifact) return "en Codex el texto del encargo llega cifrado, así que el nombre del subagente dice de qué tarea es";
  if (named.check) return awaitsVerdict(artifact.tasks?.find(({ id }) => id === named.task)) ? null : `${named.task} no tiene una verificación preparada: pídela con operation verify y prepare:true`;
  const suya = artifact.tasks?.find(({ id }) => id === named.task);
  if (root && declaredOnly(suya) && seenLeaving(root, artifact.id, suya)) return `${named.task} ya salió: espera su entrega y recíbela con operation receive`;
  let commission;
  try { ({ commission } = taskPrompt(artifact, named.task)); } catch (error) { return error.message; }
  const bytes = Buffer.byteLength(commission, "utf8");
  return bytes > CODEX_CONTEXT_BYTES ? `el encargo de ${named.task} pesa ${bytes} bytes y Codex recorta lo que pasa de ${CODEX_CONTEXT_BYTES}: deja el detalle en su commission_path y planifícalo de nuevo` : null;
}

/** Lo que sí se puede lanzar ahora, escrito para copiarlo. */
/** «Hazlo y sigue» va detrás de un paso corriente. Retirar una tarea no lo es: no se reabre, y se hace solo si cambió lo que se pide. */
const conRutina = (paso) => / operation cancel |Si ya trabaja en otra parte/.test(paso) ? `${paso}\n` : `${paso}\n${ROUTINE} `;
function whatToLaunch(artifacts, root, native, sealed = false) {
  const lines = [], waiting = [];
  for (const { artifact, task } of launchTasks(artifacts)) {
    const pending = task.state === "reviewed" && task.verification_request?.commission_path;
    if (!pending && !["proposed", "blocked"].includes(task.state)) continue;
    const { launchable, blocked_by } = pending ? { launchable: true } : launchability(artifact, task.id);
    if (!launchable) { waiting.push(blocked_by); continue; }
    const path = pending || taskPaths(task)[0];
    if (sealed) lines.push([task.id, `task_name "${pending ? verifierName(artifact.id, task.id) : agentTaskName(artifact.id, task.id)}"`]);
    else if (native && !pending) { try { lines.push([task.id, renderTaskCommission(artifact, task.id).reference]); } catch (error) { waiting.push(error.message); } }
    else if (path && !fileExists(path, root)) waiting.push(`${task.id}: no existe su encargo ${path}; corrige la ruta con operation plan`);
    else if (path) lines.push([task.id, commissionPrompt(resolve(root, path))]);
    else waiting.push(`${task.id} no tiene commission_path: para lanzarla por terminal, planifícala con la ruta de su encargo`);
  }
  if (lines.length && sealed) return `Si es una tarea ya planificada, lánzala con ${lines.length > 1 ? "uno de estos nombres (primero la más reciente)" : "este nombre"} y el mensaje «Haz la tarea que Lore Plugin te entrega al empezar»: ${lines.slice(-3).reverse().map(([, text]) => text).join(" | ")}. Si es un trabajo nuevo, regístralo antes con operation plan y su encargo.`;
  // Primero la más reciente: lo que se quiso lanzar casi siempre es lo último que se planificó, no lo que lleva días esperando.
  if (lines.length) {
    const cerca = lines.slice(-3).reverse(), mas = lines.length - cerca.length;
    return `Si es una tarea ya planificada, lánzala con el texto de su línea, sin agregarle nada${lines.length > 1 ? ` (primero la más reciente${mas > 0 ? `; hay ${mas} más` : ""})` : ""}:\n${cerca.map(([id, text]) => `Para ${id}:\n${text}`).join("\n")}\nSi es un trabajo nuevo, regístralo antes con operation plan y su encargo, y lanza con el texto que dé operation prompt.`;
  }
  const vuelven = launchTasks(artifacts).filter(({ task }) => task.state === "blocked" && returnable(task)).map(({ artifact, task }) => `@lore-task ${artifact.id} ${task.id}`);
  if (vuelven.length) return `Para devolver una entrega, continúa la sesión de quien la hizo con una línea que diga ${vuelven.slice(-3).join(" o ")}`;
  if (waiting.length) return `Ninguna tarea se puede lanzar ahora: ${[...new Set(waiting)].slice(0, 2).join(" | ")}`;
  // Registrado con dispatch y sin que ningún host lo viera salir: quizá se anotó antes de lanzar. No se niega la salida, se da el texto.
  const anotadas = launchTasks(artifacts).filter(({ artifact, task }) => declaredOnly(task) && !seenLeaving(root, artifact.id, task)).flatMap(({ artifact, task }) => {
    if (sealed) return [`Para ${task.id}: task_name "${agentTaskName(artifact.id, task.id)}" y el mensaje «Haz la tarea que Lore Plugin te entrega al empezar»`];
    const path = taskPaths(task)[0];
    try { return [`Para ${task.id}:\n${native ? renderTaskCommission(artifact, task.id).reference : path && fileExists(path, root) ? commissionPrompt(resolve(root, path)) : ""}`].filter((line) => !line.endsWith("\n")); } catch { return []; }
  });
  if (anotadas.length) return `Su lanzamiento está registrado y el kit no vio salir a nadie. Si ya trabaja en otra parte, espera su entrega y no lances de nuevo. Solo si todavía no lo lanzaste, lánzalo así, sin agregarle nada:\n${anotadas.slice(-3).join("\n")}`;
  const corren = launchTasks(artifacts).filter(({ task }) => task.state === "running"), enMarcha = corren.map(({ task }) => task.id);
  if (enMarcha.length) return `${enMarcha.slice(-3).join(", ")} ya ${enMarcha.length > 1 ? "están" : "está"} en marcha: espera su entrega y recíbela con operation receive. Para otro trabajo, registra su encargo con operation plan y luego lanza. Si cambió lo que se pide, retírala así:\n${cancelOrder({ root, id: corren.at(-1).artifact.id, taskId: enMarcha.at(-1), reason: "cambió el encargo" })}`;
  return "Registra el encargo con operation plan en una llamada separada y luego lanza.";
}

/** Las tareas en curso a las que corresponde un delegado que recibió la orden de leer su encargo («Read encargo.md…»). */
export async function tasksOfBrief(text, root) {
  const artifacts = (await activeState(root)).filter(canDelegate);
  const nombradas = launchTasks(artifacts).filter(({ task }) => taskPaths(task).some((path) => saysOnly(text, path, root, false, root)));
  // Entregar no lo libera: quien ya entregó y sigue vivo conserva los límites de su tarea. Si hay una en curso con ese encargo, es la suya.
  const vivas = nombradas.filter(({ task }) => ["proposed", "running", "blocked"].includes(task.state));
  return (vivas.length ? vivas : nombradas)
    .map(({ artifact, task }) => ({ task: task.id, operation: artifact.id }));
}

export async function delegationBlock(data, root = data?.cwd || process.cwd()) {
  const actions = toolPayload(data);
  if (!actions.length) return null;
  const session = sessionRoot(data, root);
  let open;
  try { open = await activeState(session); }
  catch { return `El ayudante todavía no salió: no se puede leer la operación en ${operationsFileOf(session)}; corrige su estado antes de delegar.`; }
  for (const action of actions) {
    let jurisdiction = session, all = open;
    const explicit = exactRoot(data?.tool_input?.workdir ?? data?.input?.workdir);
    try {
      if (action.native) {
        jurisdiction = await nativeOperationRoot(data, root, action.payload, action.sealed ? action.name : null);
        if (jurisdiction !== session) all = await activeState(jurisdiction);
      } else if (explicit && explicit !== session) {
        const alternate = await activeState(explicit);
        if (alternate.length) { jurisdiction = explicit; all = alternate; }
      }
    } catch (error) {
      return `El ayudante todavía no salió: ${error.message}; comprueba la raíz de la operación (${explicit ?? root}).`;
    }
    // Unos datos cambiados a mano no abren la puerta ni la apagan: «cerrada» escrita a mano dejaría de contar como operación abierta.
    try {
      const aMano = handEdited(jurisdiction).find(({ data }) => !data);
      if (aMano) return `El ayudante todavía no salió.\n${handEditedNotice(jurisdiction, [aMano])}`;
    } catch { /* sin mirada, la puerta sigue con lo que lee */ }
    // Sin ninguna operación abierta la puerta no actúa (decisión de Andrés, 2026-12-22).
    if (!all.length) continue;
    const artifacts = all.filter(canDelegate);
    const context = `Raíz consultada: ${jurisdiction}. Operaciones: ${artifacts.map(({ id }) => id).join(", ") || "ninguna autorizada"}.`;
    const referida = action.sealed ? taskOfAgentName(action.name)?.operation : action.native ? action.payload.trim().match(/^@lore-task (\S+) \S+ sha256:[0-9a-f]{64}$/)?.[1] ?? action.payload.match(/^# Task \S+ of operation (\S+)$/m)?.[1] : null;
    const detenida = all.find((item) => item.id === referida && !canDelegate(item));
    if (detenida) return `El ayudante todavía no salió: ${whyNot(detenida)}. ${context}`;
    if (action.sealed && !action.message) {
      const problem = sealedLaunchProblem(action.name, artifacts, jurisdiction);
      if (problem === null) continue;
      if (!artifacts.length) return `El ayudante todavía no salió: ${all.map(whyNot).join("; ")}. ${context}`;
      return `El ayudante todavía no salió: ${problem}.\n${conRutina(whatToLaunch(artifacts, jurisdiction, true, true))}${context}`;
    }
    if (action.message) {
      const tareas = givenTasks(artifacts);
      if (action.sealed) {
        const suya = taskOfAgentName(action.name);
        if ((suya?.check ? launchTasks(artifacts).filter(({ task }) => awaitsVerdict(task)) : tareas).some(({ artifact, task }) => artifact.id === suya?.operation && task.id === suya.task)) continue;
        return `El mensaje todavía no salió: con una operación abierta, en Codex solo se le escribe a un subagente que se lanzó con el nombre de su tarea${tareas.length ? ` (${tareas.slice(-3).map(({ artifact, task }) => agentTaskName(artifact.id, task.id)).join(", ")})` : "; hoy no hay ninguna tarea lanzada"}. Si cambia el encargo, planifica el cambio y vuelve a lanzar. ${context}`;
      }
      if (namesTask(action.payload, tareas)) continue;
      const formas = tareas.slice(-3).map(({ artifact, task }) => `@lore-task ${artifact.id} ${task.id}`);
      return `El mensaje todavía no salió: con una operación abierta, lo que se le escribe a un agente en marcha dice a qué tarea pertenece; agrega ${formas.length ? `una línea con ${formas.join(" o ")}` : "la referencia de una tarea lanzada (hoy no hay ninguna)"}. Si cambia el encargo, planifica otra tarea. ${artifacts.length ? "" : `${all.map(whyNot).join("; ")}. `}${context}`;
    }
    if (action.native && (nativeTask(action.payload, artifacts, jurisdiction) || verificationText(artifacts, action.payload))) continue;
    let invocations = [action];
    if (action.script) {
      const scriptPath = resolve(action.cwd || data?.cwd || root, action.script);
      let scriptText = "";
      try {
        if (!statSync(scriptPath).isFile()) continue;
        if (statSync(scriptPath).size > MAX_SCRIPT_BYTES) return "El ayudante todavía no salió: el lanzador local supera 256 KiB y no se puede inspeccionar; reduce el archivo antes de delegar.";
        scriptText = readFileSync(scriptPath, "utf8");
      } catch (error) {
        if (error?.code !== "ENOENT") return "El ayudante todavía no salió: no se puede inspeccionar el lanzador local; corrige el acceso antes de delegar.";
        continue;
      }
      invocations = scriptInvocations(action, scriptPath, scriptText);
    }
    for (const invocation of invocations) {
      const payload = invocation.payload ?? invocation.command ?? "";
      const said = action.script || action.inline ? null : action.native ? payload : [promptOf(invocation.args ?? [], invocation.cli), invocation.stdin].filter(Boolean).join(" ");
      // Lo que escribe el agente al lanzar tiene que ser solo el encargo. Un guion ya estaba escrito: de él se mira qué encargo nombra.
      const names = (artifacts, root, absoluteOnly, exact) => matchingPaths(artifacts, root, (path) => (invocation.resolvedBrief ? resolve(root, path) === invocation.resolvedBrief
        : exact && said !== null ? saysOnly(said, path, root, absoluteOnly, action.native ? root : invocation.cwd) : mentions(payload, path, root, absoluteOnly)));
      const specific = names(artifacts, jurisdiction, false, true);
      const presentes = specific.filter((path) => fileExists(path, jurisdiction));
      if (presentes.length) {
        const problemas = presentes.map((path) => shortBrief(artifacts, path, jurisdiction));
        if (problemas.every(Boolean)) return `El ayudante todavía no salió: ${problemas[0]}. ${context}`;
        continue;
      }
      if (!action.native && said !== null && resumes(invocation.args, invocation.cli) && namesTask(said, givenTasks(artifacts))) continue;
      if (!action.native && jurisdiction !== session) {
        if (names(open.filter(canDelegate), session, true, true).some((path) => fileExists(path, session))) continue;
      }
      if (!artifacts.length) return `El ayudante todavía no salió: ${all.map(whyNot).join("; ")}. ${context}`;
      if (specific.length) return `El ayudante todavía no salió: no existe un encargo regular ${specific[0]}; corrige la ruta con operation plan. ${context}`;
      const parada = all.find((item) => !canDelegate(item) && (item.tasks ?? []).some((task) => taskPaths(task).some((path) => said !== null && saysOnly(said, path, jurisdiction, false, action.native ? jurisdiction : invocation.cwd))));
      if (parada) return `El ayudante todavía no salió: ${whyNot(parada)}. ${context}`;
      const exactCommand = invocation.authorizationPayload ?? payload;
      if (launchTasks(artifacts).some(({ artifact, task }) => consumeException(artifact, task, exactCommand, jurisdiction))) continue;
      const nombrado = names(artifacts, jurisdiction, false, false)[0];
      const fuente = nombrado ? null : launchTasks(artifacts).map(({ task }) => [task.id, sourcePaths(task).find((path) => mentions(payload, path, jurisdiction, false))]).find(([, path]) => path);
      // Un encargo de otra carpeta: ofrecer las tareas de este árbol no sirve para ese lanzamiento.
      const ajeno = nombrado || fuente || said === null ? null : /\bRead (.+?) and carry out that commission as written\./.exec(said)?.[1]?.replace(/^["']|["']$/g, "");
      // De otra carpeta es lo que cae fuera de este árbol: por ruta absoluta, por otro disco o subiendo con una ruta relativa.
      const lugar = ajeno ? resolve(action.native ? jurisdiction : invocation.cwd ?? jurisdiction, windowsPath(ajeno)) : null, hacia = lugar ? relative(jurisdiction, lugar) : "";
      // Por la terminal. La referencia nativa de una operación de otra raíz la resuelve la guardia con la raíz de la sesión, más arriba.
      const otra = action.native || said === null ? null : /@lore-task (\S+) \S+/.exec(said)?.[1];
      if (otra && !all.some((item) => item.id === otra)) return `El ayudante todavía no salió: la operación ${otra} no es de este árbol, y aquí la guardia mira las operaciones de ${jurisdiction}. Lánzalo desde una sesión abierta en la carpeta de esa operación, o planifica el trabajo aquí con operation plan. ${context}`;
      if (lugar && (hacia.startsWith("..") || isAbsolute(hacia))) {
        return `El ayudante todavía no salió: ese encargo (${ajeno}) está fuera de este árbol, y aquí la guardia mira las operaciones de ${jurisdiction}. Si el trabajo es de este árbol, planifícalo aquí con operation plan y un encargo dentro de esta carpeta; si es de aquel, lánzalo desde una sesión abierta en esa carpeta. ${context}`;
      }
      const motivo = nombrado ? `el texto nombra ${nombrado} y agrega otras instrucciones; lo que falte va dentro del encargo`
        : fuente ? `falta un encargo: ${fuente[1]} es una fuente de la tarea ${fuente[0]}, no su encargo` : "falta un encargo existente de una tarea planificada con salida";
      return `El ayudante todavía no salió: ${motivo}.\n${conRutina(whatToLaunch(artifacts, jurisdiction, action.native))}${context}`;
    }
  }
  return null;
}

if (process.argv[1]?.toLowerCase().endsWith("delegation-guard.mjs")) {
  let data = null;
  const registra = (result, cause = null) => logHook({ hook: "delegation-guard.mjs", event: "pre_tool_use", root: data?.cwd ?? null, host: hostOf(data), result, cause, ms: Math.round(performance.now()) });
  try {
    let input = "", excede = false;
    for await (const chunk of process.stdin) {
      input += chunk;
      if (input.length > MAX_INPUT_CHARS) { excede = true; break; }
    }
    if (excede || !input) { registra("omitió", excede ? "entrada-mayor-que-16-MiB" : "sin-entrada"); process.exit(0); }
    data = JSON.parse(input);
    const reason = await delegationBlock(data);
    if (reason) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
    registra(reason ? "negó" : "calló");
  } catch (error) {
    // A hook input error cannot safely identify which operation governs this invocation.
    registra("falló", error?.name ?? "Error");
  }
}
