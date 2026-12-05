#!/usr/bin/env node
import { createHash } from "node:crypto";
import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { operationEntry, operationsFileOf, resumeArtifact } from "../skills/vespi/core/operation-state.mjs";
import { taskPrompt } from "../skills/vespi/core/coordinator.mjs";
import { readOperation } from "../skills/vespi/core/vespi.mjs";
import { readSessionRoot } from "./lore-state.mjs";
import { resolveLoreRoot } from "./session-opening-context.mjs";

const MAX_SCRIPT_BYTES = 256 * 1024;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const windowsPathSlash = (text, index) => text[index - 1] === "." || text[index - 1] === ":" && /[A-Za-z]/.test(text[index - 2] ?? "");

// Small shell lexer: keep quoted paths together and split only command boundaries.
function tokenize(text, posix = true) {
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
    if (/[;&|\n()]/.test(c)) { push(); result.push(c); continue; }
    if (/\s/.test(c)) { push(); continue; }
    word += c;
  }
  if (escaped) word += "\\";
  push();
  return result;
}

// shortcut: Bash/sh, PowerShell/cmd and .sh/.ps1 only; add another family when the garden uses it.
const shellNames = new Set(["bash", "sh", "pwsh", "powershell", "cmd"]);
function executable(token = "") { return basename(token.replace(/\\/g, "/")).replace(/\.(?:exe|cmd|bat|com)$/i, "").toLowerCase(); }
function localScriptIndex(part, at, name) {
  const script = /\.(?:sh|ps1)$/i;
  if (script.test(part[at] ?? "")) return at;
  if (["bash", "sh"].includes(name) && script.test(part[at + 1] ?? "")) return at + 1;
  if (["pwsh", "powershell"].includes(name)) {
    const file = part.findIndex((item, index) => index > at && item.toLowerCase() === "-file");
    if (file >= 0 && script.test(part[file + 1] ?? "")) return file + 1;
  }
  return -1;
}

function commandParts(text, posix = true) {
  const parts = [];
  let start = 0, quote = "", escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (escaped) { escaped = false; continue; }
    if (c === "\\" && quote !== "'") {
      if (!posix || windowsPathSlash(text, i)) continue;
      if (text[i + 1] !== "\n") escaped = true;
      continue;
    }
    if (quote) { if (c === quote) quote = ""; continue; }
    if (!posix && c === "@" && ["'", '"'].includes(text[i + 1])) {
      const quoteMark = text[i + 1];
      const hereString = new RegExp("^@" + quoteMark + "[ \\t]*\\r?\\n[\\s\\S]*?^" + quoteMark + "@", "m").exec(text.slice(i));
      if (hereString?.index === 0) { i += hereString[0].length - 1; continue; }
    }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (/[;&|\n()]/.test(c)) { if (text.slice(start, i).trim()) parts.push(text.slice(start, i).trim()); start = i + 1; }
  }
  if (text.slice(start).trim()) parts.push(text.slice(start).trim());
  return parts;
}

function invocationSegments(command, depth = 0, cwd = process.cwd(), posix = true) {
  if (depth > 5 || typeof command !== "string") return [];
  const segments = [];
  for (const raw of commandParts(command, posix)) {
    const part = tokenize(raw, posix);
    let at = 0;
    if (executable(part[at]) === "cd" && part[at + 1]) { cwd = resolve(cwd, part[at + 1]); continue; }
    while (["call", "command", "env", "nohup", "time", "timeout"].includes(executable(part[at]))) {
      const wrapper = executable(part[at++]);
      while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(part[at] ?? "")) at += 1;
      if (wrapper === "timeout" && part[at] && !part[at].startsWith("-")) at += 1;
    }
    while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(part[at] ?? "")) at += 1;
    const name = executable(part[at]);
    if (shellNames.has(name)) {
      const index = part.findIndex((item, i) => i > at && (name === "cmd"
        ? item.toLowerCase() === "/c"
        : name === "bash" || name === "sh" ? /^-[a-z]*c$/i.test(item) : ["-command", "-c"].includes(item.toLowerCase())));
      if (index >= 0 && part[index + 1]) segments.push(...invocationSegments(part.slice(index + 1).join(" "), depth + 1, cwd, name === "bash" || name === "sh"));
    }
    const cmdAt = ["codex", "opencode", "claude"].includes(name) ? at
      : name === "npx" ? part.findIndex((item, i) => i > at && ["codex", "opencode", "claude"].includes(executable(item))) : -1;
    if (cmdAt >= 0) {
      const cli = executable(part[cmdAt]);
      const args = part.slice(cmdAt + 1);
      if (args.length === 2 && args[1] === "--help"
        && (cli === "codex" && args[0] === "exec" || cli === "opencode" && args[0] === "run")) continue;
      if ((cli === "codex" && args.some((arg, i) => arg.toLowerCase() === "exec" && i < 4))
          || (cli === "opencode" && args.some((arg, i) => arg.toLowerCase() === "run" && i < 4))
          || (cli === "claude" && args.some((arg) => ["-p", "--print"].includes(arg.toLowerCase())))) {
        segments.push({ tokens: part, args, command: raw, cwd });
      }
    }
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
export const agentToolName = (name) => String(name ?? "").split(/[.:/]|__/).pop().toLowerCase();
export function agentPayload(input = {}) {
  if (typeof input.prompt === "string") return { field: "prompt", text: input.prompt };
  if (typeof input.message === "string") return { field: "message", text: input.message };
  if (Array.isArray(input.items)) {
    const text = input.items.map((item) => typeof item === "string" ? item : item?.text).filter((part) => typeof part === "string").join("\n");
    if (text) return { field: "items", text };
  }
  return null;
}

function toolPayload(data) {
  const tool = agentToolName(data?.tool_name ?? data?.tool);
  const input = data?.tool_input ?? data?.input ?? {};
  if (AGENT_TOOL_NAMES.includes(tool)) {
    // Sin texto legible, se evalúa vacío: con una operación abierta, la puerta no deja pasar en silencio.
    const payload = agentPayload(input)?.text ?? "";
    return [{ native: true, payload, authorizationPayload: payload }];
  }
  if (!["bash", "shell", "exec_command", "powershell"].includes(tool)) return [];
  const command = typeof input.command === "string" ? input.command : typeof input.cmd === "string" ? input.cmd : "";
  const shell = executable(typeof input.shell === "string" ? input.shell : tool === "exec_command" && process.platform === "win32" ? "powershell" : tool);
  const cwd = typeof input.workdir === "string" && input.workdir ? input.workdir : data?.cwd || process.cwd();
  return invocationSegments(command, 0, cwd, !["powershell", "pwsh", "cmd"].includes(shell)).map((segment) => ({ ...segment, native: false, authorizationPayload: segment.command }));
}

function scriptInvocations(action, scriptPath, text) {
  const body = text.replace(/^[ \t]*#.*$/gm, "").replace(/\\\r?\n/g, " ");
  const posix = !/\.ps1$/i.test(scriptPath);
  const launches = invocationSegments(body, 0, action.cwd, posix).filter((part) => !part.script);
  const mayLaunch = commandParts(body, posix).some((part) => !/^(?:echo|printf|grep|rg|Write-Output)(?:\s|$)/i.test(part)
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

function taskPaths(task) {
  const values = [task.commission_path, task.commission?.path, task.encargo?.path, typeof task.encargo === "string" ? task.encargo : null];
  for (const item of Array.isArray(task.sources) ? task.sources : []) values.push(typeof item === "string" ? item : item?.path);
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim()))];
}

function fileExists(path, root) {
  try { return lstatSync(isAbsolute(path) ? path : resolve(root, path)).isFile(); }
  catch { return false; }
}

function mentions(payload, path, root, absoluteOnly) {
  const absolute = resolve(root, path);
  const local = relative(root, absolute);
  const forms = absoluteOnly ? [absolute] : [path, local, `./${local}`, absolute].filter(Boolean);
  const normalize = (value) => {
    const slashes = value.replace(/[\\/]+/g, "/");
    return process.platform === "win32" ? slashes.toLowerCase() : slashes;
  };
  const normalized = normalize(String(payload));
  return forms.some((form) => {
    const needle = normalize(form);
    let index = normalized.indexOf(needle);
    while (index >= 0) {
      const before = normalized[index - 1] ?? " ";
      const after = normalized[index + needle.length] ?? " ";
      if (!/[a-z0-9_./-]/i.test(before) && !/[a-z0-9_./-]/i.test(after)) return true;
      index = normalized.indexOf(needle, index + 1);
    }
    return false;
  });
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

function nativeTask(payload, artifacts) {
  const reference = payload.trim().match(/^@lore-task (\S+) (\S+) sha256:([0-9a-f]{64})$/);
  const expanded = payload.match(/^# Task (\S+) of operation (\S+)$/m);
  const match = reference ?? (expanded ? [null, expanded[2], expanded[1], null] : null);
  if (!match) return false;
  const [, op, task] = match;
  const artifact = artifacts.find((item) => item.id === op);
  const planned = artifact?.tasks?.some((item) => item.id === task && ["proposed", "running"].includes(item.state)
    && typeof item.output?.path === "string" && item.output.path.trim());
  if (!planned) return false;
  try {
    const canonical = taskPrompt(artifact, task);
    return reference ? [canonical.prompt_sha256, canonical.commission_sha256].includes(reference[3])
      : [canonical.prompt, canonical.commission].includes(payload);
  } catch { return false; }
}

async function activeState(jurisdiction) {
  const statePath = operationsFileOf(jurisdiction);
  try { if (!lstatSync(statePath).isFile()) return []; } catch { return []; }
  const entry = operationEntry({ root: jurisdiction });
  if (!entry.open) return [];
  const ids = [entry.id, ...(entry.also_open ?? [])].filter(Boolean);
  const artifacts = await Promise.all(ids.map((id) => readOperation({ root: jurisdiction, id })));
  return artifacts.filter((artifact) => artifact.state !== "paused");
}

const canDelegate = (artifact) => artifact.state !== "prepared" && resumeArtifact(artifact).allowed;
const exactRoot = (cwd) => typeof cwd === "string" && cwd ? resolve(cwd) : null;
const sessionRoot = (data, cwd) => resolveLoreRoot(readSessionRoot(data?.session_id) ?? cwd) ?? exactRoot(cwd);

export async function nativeOperationRoot(data, cwd, payload) {
  const root = sessionRoot(data, cwd);
  const explicit = exactRoot(cwd);
  if (!explicit || explicit === root || !/^@lore-task |^# Task \S+ of operation /m.test(payload)) return root;
  const alternate = await activeState(explicit);
  if (!nativeTask(payload, alternate.filter(canDelegate))) return root;
  if (nativeTask(payload, await activeState(root))) throw new Error("la referencia coincide en dos raíces");
  return explicit;
}

function matchingPaths(artifacts, root, payload, resolvedBrief, absoluteOnly) {
  const paths = artifacts.flatMap((artifact) => (artifact.tasks ?? [])
    .filter((task) => ["proposed", "running"].includes(task.state) && typeof task.output?.path === "string" && task.output.path.trim())
    .flatMap(taskPaths));
  const matched = [...new Set(paths)].filter((path) => resolvedBrief
    ? resolve(root, path) === resolvedBrief
    : mentions(payload, path, root, absoluteOnly));
  return matched.filter((path) => !matched.some((other) => other.length > path.length && other.toLowerCase().includes(path.toLowerCase())));
}

export async function delegationBlock(data, root = data?.cwd || process.cwd()) {
  const actions = toolPayload(data);
  if (!actions.length) return null;
  const session = sessionRoot(data, root);
  let state;
  try { state = await activeState(session); }
  catch { return `Lore Plugin: delegación bloqueada: no se puede leer la operación en ${operationsFileOf(session)}; corrige su estado antes de delegar.`; }
  for (const action of actions) {
    let jurisdiction = session, artifacts = state;
    const explicit = exactRoot(data?.tool_input?.workdir ?? data?.input?.workdir);
    try {
      if (action.native) {
        jurisdiction = await nativeOperationRoot(data, root, action.payload);
        if (jurisdiction !== session) artifacts = (await activeState(jurisdiction)).filter(canDelegate);
      } else if (explicit && explicit !== session) {
        const alternate = await activeState(explicit);
        if (alternate.length) {
          jurisdiction = explicit;
          artifacts = alternate.filter(canDelegate);
        }
      }
    } catch (error) {
      return `Lore Plugin: delegación bloqueada: ${error.message}; comprueba la raíz de la operación (${explicit ?? root}).`;
    }
    if (!artifacts.length && jurisdiction === session) continue;
    const context = `Raíz consultada: ${jurisdiction}. Operaciones: ${artifacts.map(({ id }) => id).join(", ") || "ninguna autorizada"}.`;
    if (action.native && nativeTask(action.payload, artifacts)) continue;
    let invocations = [action];
    if (action.script) {
      const scriptPath = resolve(action.cwd || data?.cwd || root, action.script);
      let scriptText = "";
      try {
        if (!statSync(scriptPath).isFile()) continue;
        if (statSync(scriptPath).size > MAX_SCRIPT_BYTES) return "Lore Plugin: delegación bloqueada: el lanzador local supera 256 KiB y no se puede inspeccionar; reduce el archivo antes de delegar.";
        scriptText = readFileSync(scriptPath, "utf8");
      } catch (error) {
        if (error?.code !== "ENOENT") return "Lore Plugin: delegación bloqueada: no se puede inspeccionar el lanzador local; corrige el acceso antes de delegar.";
        continue;
      }
      invocations = scriptInvocations(action, scriptPath, scriptText);
    }
    for (const invocation of invocations) {
      const payload = invocation.payload ?? invocation.command ?? "";
      const specific = matchingPaths(artifacts, jurisdiction, payload, invocation.resolvedBrief, false);
      if (specific.some((path) => fileExists(path, jurisdiction))) continue;
      if (!action.native && jurisdiction !== session) {
        const anchored = matchingPaths(state, session, payload, invocation.resolvedBrief, true);
        if (anchored.some((path) => fileExists(path, session))) continue;
      }
      if (specific.length) return `Lore Plugin: delegación bloqueada: no existe un encargo regular ${specific[0]}; corrige la ruta con operation plan. ${context}`;
      const exactCommand = invocation.authorizationPayload ?? payload;
      const available = artifacts.some((artifact) => (artifact.tasks ?? []).some((task) => consumeException(artifact, task, exactCommand, jurisdiction)));
      if (!available) return `Lore Plugin: delegación bloqueada: falta un encargo existente de una tarea planificada con salida; registra el encargo con operation plan en una llamada separada y luego lanza. ${context}`;
    }
  }
  return null;
}

if (process.argv[1]?.toLowerCase().endsWith("delegation-guard.mjs")) {
  try {
    let input = "";
    for await (const chunk of process.stdin) {
      input += chunk;
      if (input.length > 1_048_576) { input = ""; break; }
    }
    if (!input) process.exit(0);
    const reason = await delegationBlock(JSON.parse(input || "{}"));
    if (reason) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
  } catch {
    // A hook input error cannot safely identify which operation governs this invocation.
  }
}
