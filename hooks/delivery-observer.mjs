#!/usr/bin/env node
// PreToolUse + PostToolUse de la herramienta de agentes (Agent/Task) — Lore Plugin.
//
// Observa, desde el host, que un encargo de Vespi cruzo el limite hacia un trabajador, y lo entrega cuando
// el coordinador lo pide por referencia. Dos formas de prompt le conciernen:
//
// - La referencia corta `@lore-task <operacion> <tarea> sha256:<huella>`. En PreToolUse el hook lee la
//   operacion en el archivo donde vive (`operationsFileOf`: OPERACIONES.md o FASES.md), renderiza el encargo canonico y, solo si su huella es la referida,
//   reescribe la entrada de la herramienta con ese encargo (`updatedInput`). Asi el metodo cruza byte a byte
//   sin que el modelo lo copie: la prueba real del 2026-10-20 mostro que una copia de 10 KB pierde bytes.
// - El encargo ya renderizado (cabecera `# Task <t> of operation <id>` y bloque de metodo), que solo se
//   registra.
//
// Escribe una linea por evento en `<cwd>/.lore-deliveries.jsonl` con huellas, nunca con el contenido. Nunca
// decide el permiso de la herramienta (no devuelve `permissionDecision`), nunca bloquea y falla abierto.
//
// Limites, dichos aqui para que nadie los infiera de un verde: ve la intencion de lanzar (Pre) y la
// respuesta de la herramienta (Post), no la conducta del trabajador; un lanzamiento por Bash no pasa por
// aqui; y el registro lo puede escribir el mismo usuario del sistema operativo. `confirm-delivery` contrasta
// cada par con el transcript de la sesion y declara esa integridad como `same-os-user`.

import { closeSync, constants, lstatSync, openSync, readFileSync, writeSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { hostOf, logHook } from "./hook-log.mjs";
import { AGENT_TOOL_NAMES, agentPayload, agentToolName, nativeOperationRoot, sealedLaunchProblem } from "./delegation-guard.mjs";
import { codexAgentPath, commissionFileSha, isSealed, taskOfAgentName } from "./codex-agents.mjs";

const TASK_HEADER = /^# Task (\S+) of operation (\S+)$/m;
const TASK_REFERENCE = /^@lore-task (\S+) (\S+) sha256:([0-9a-f]{64})$/;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
function appendLocal(path, text) {
  try { if (lstatSync(path).isSymbolicLink()) throw new Error("delivery log is a symbolic link"); }
  catch (error) { if (error?.code !== "ENOENT") throw error; }
  const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0), 0o600);
  try { writeSync(fd, text); } finally { closeSync(fd); }
}

function excludeDeliveryLog(cwd) {
  try {
    const path = resolve(cwd, execFileSync("git", ["-C", cwd, "rev-parse", "--git-path", "info/exclude"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
    const entry = ".lore-deliveries.jsonl";
    let current = "";
    try { current = readFileSync(path, "utf8"); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    if (!current.split(/\r?\n/).includes(entry)) appendLocal(path, `${current && !current.endsWith("\n") ? "\n" : ""}${entry}\n`);
  } catch { /* no git repository or exclude unavailable: observation stays best-effort */ }
}

// La huella del metodo que trae la definicion del trabajador del kit que el host carga en esta sesion
// (`${CLAUDE_PLUGIN_ROOT}/agents/lore-worker.md`). null si no se puede leer.
function kitWorkerMethodSha() {
  const root = process.env.CLAUDE_PLUGIN_ROOT;
  if (!root) return null;
  let text;
  try { text = readFileSync(join(root, "agents", "lore-worker.md"), "utf8"); } catch { return null; }
  const start = text.lastIndexOf("\n<<<METHOD\n");
  const end = text.lastIndexOf("\nMETHOD>>>\n");
  if (start < 0 || end <= start) return null;
  return sha256(text.slice(start + "\n<<<METHOD\n".length, end));
}

const START_FAILED = "No se pudo leer el encargo de tu tarea, así que no la empieces. Termina aquí y dilo en tu informe: quien coordina tiene que lanzarla de nuevo.";

/** Lo que `verify prepare` dejó escrito para quien verifica, si sigue tal cual. */
function verifierCommission(artifact, taskId) {
  const { state, verification_request: request } = artifact.tasks.find(({ id }) => id === taskId);
  const prompt = readFileSync(request.commission_path, "utf8").trimEnd();
  if (state !== "reviewed" || sha256(prompt) !== request.commission_sha256) throw new Error("no prepared verification");
  return { prompt, prompt_sha256: request.commission_sha256 };
}

/**
 * Codex: el encargo llega cuando el subagente empieza, por su nombre. Son dos entregas, el encargo (`start`) y el método
 * (`start-method`), porque el host recorta cada una por separado y juntas no caben.
 */
async function deliverAtStart(event, data) {
  const path = codexAgentPath(data), named = taskOfAgentName(path);
  if (!named) return;
  const say = (additionalContext) => ({ hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext } });
  const cwd = typeof data.cwd === "string" && data.cwd ? data.cwd : process.cwd();
  const root = await nativeOperationRoot(data, cwd, "", path);
  const { readOperation } = await import("../skills/vespi/core/vespi.mjs");
  const { renderTaskCommission } = await import("../skills/vespi/core/coordinator.mjs");
  let rendered, commission_file_sha256 = null;
  try {
    const artifact = await readOperation({ root, id: named.operation });
    if (!named.check) commission_file_sha256 = commissionFileSha(root, artifact.tasks.find(({ id }) => id === named.task));
    rendered = named.check ? verifierCommission(artifact, named.task) : renderTaskCommission(artifact, named.task);
  } catch { return event === "start" ? say(START_FAILED) : undefined; }
  // El método va al final; una pregunta puede citar su marca antes. El encargo de quien verifica no lleva método.
  const { prompt, prompt_sha256 } = rendered, mark = prompt.lastIndexOf("\n<<<METHOD\n"), at = mark === -1 ? prompt.length : mark;
  if (event === "start-method") return mark === -1 ? undefined : say(prompt.slice(at + 1));
  excludeDeliveryLog(root);
  appendLocal(join(root, ".lore-deliveries.jsonl"), `${JSON.stringify({ event, route: "agent-start", session_id: data.session_id ?? null, transcript_path: data.transcript_path ?? null, agent_id: data.agent_id, agent_path: path, operation: named.operation, task: named.task, prompt_sha256, commission_file_sha256, expanded: true, at: new Date().toISOString() })}\n`);
  return say(prompt.slice(0, at + 1));
}

// La lógica, sin stdin ni stdout, para que el plugin de OpenCode la llame igual que el hook de los otros hosts.
// Devuelve la salida del hook (expansión de una referencia) o undefined.
export async function observeDelivery(event, data) {
  if (event === "start" || event === "start-method") return deliverAtStart(event, data);
  if (event !== "pre" && event !== "post") return;
  if (!AGENT_TOOL_NAMES.includes(agentToolName(data.tool_name))) return;
  const read = agentPayload(data.tool_input ?? {});
  if (!read) return;
  // `items` no se reescribe: la expansión de una referencia solo vuelve por `prompt` o `message`.
  const field = read.field === "items" ? "message" : read.field;
  const prompt = read.text;
  const cwd = typeof data.cwd === "string" && data.cwd ? data.cwd : process.cwd();
  const sealed = isSealed(prompt), name = sealed ? data.tool_input?.task_name : null;
  const root = await nativeOperationRoot(data, cwd, prompt, name);
  const base = {
    event,
    tool_use_id: typeof data.tool_use_id === "string" ? data.tool_use_id : null,
    session_id: typeof data.session_id === "string" ? data.session_id : null,
    transcript_path: typeof data.transcript_path === "string" ? data.transcript_path : null,
    tool_name: data.tool_name,
  };
  const post = event === "post"
    ? { agent_id: data.tool_response?.agentId ?? data.tool_response?.agent_id ?? null, response_sha256: sha256(JSON.stringify(data.tool_response ?? null)) }
    : {};
  const write = (line) => {
    excludeDeliveryLog(root);
    appendLocal(join(root, ".lore-deliveries.jsonl"), `${JSON.stringify({ ...line, at: new Date().toISOString() })}\n`);
  };

  if (sealed) {
    const named = taskOfAgentName(name);
    if (!named) return;
    const line = { ...base, route: "agent-start", operation: named.operation, task: named.task, agent_name: name, reference: true, ...post };
    try {
      const { readOperation } = await import("../skills/vespi/core/vespi.mjs");
      const { renderTaskCommission } = await import("../skills/vespi/core/coordinator.mjs");
      const artifact = await readOperation({ root, id: named.operation });
      const refused = event === "pre" ? sealedLaunchProblem(name, [artifact]) : null;
      return write({ ...line, prompt_sha256: (named.check ? verifierCommission(artifact, named.task) : renderTaskCommission(artifact, named.task)).prompt_sha256, ...(refused ? { refused } : {}) });
    } catch (error) { return write({ ...line, refused: `commission not found: ${error?.message ?? String(error)}` }); }
  }

  const reference = prompt.trim().match(TASK_REFERENCE);
  if (reference) {
    const [, operation, task, referred] = reference;
    const line = { ...base, operation, task, prompt_sha256: referred, reference: true, ...post };
    if (event === "post") return write(line);
    let commission;
    try {
      const { readOperation } = await import("../skills/vespi/core/vespi.mjs");
      const { taskPrompt } = await import("../skills/vespi/core/coordinator.mjs");
      const artifact = await readOperation({ root, id: operation });
      commission = taskPrompt(artifact, task);
    } catch (error) {
      return write({ ...line, expanded: false, refused: `commission not found: ${error?.message ?? String(error)}` });
    }
    if (commission.prompt_sha256 === referred) {
      write({ ...line, route: "prompt", expanded: true });
      return { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { ...data.tool_input, [field]: commission.prompt } } };
    }
    if (commission.commission_sha256 === referred) {
      // El encargo sin metodo solo va al trabajador de ESTE plugin, por su identidad completa
      // (`<nombre del manifiesto>:lore-worker`), y solo si su definicion trae el metodo fijado. El nombre
      // corto lo puede usar cualquier otro plugin (H1, revision de Codex del 2026-10-20).
      const requested = String(data.tool_input?.subagent_type ?? "");
      let expected = null;
      try {
        const { kitWorkerAgentType } = await import("../skills/vespi/core/task-method.mjs");
        expected = process.env.CLAUDE_PLUGIN_ROOT ? kitWorkerAgentType(process.env.CLAUDE_PLUGIN_ROOT) : null;
      } catch {
        expected = null;
      }
      if (expected === null || requested !== expected) {
        return write({ ...line, route: "kit-worker", expanded: false, worker_agent_type: requested, expected_agent_type: expected, refused: "a commission without its method goes only to this plugin's kit worker" });
      }
      const definitionMethod = kitWorkerMethodSha();
      if (definitionMethod !== commission.method_sha256) {
        return write({ ...line, route: "kit-worker", expanded: false, worker_agent_type: requested, definition_method_sha256: definitionMethod, refused: "the kit worker definition does not carry the pinned method" });
      }
      write({ ...line, route: "kit-worker", expanded: true, worker_agent_type: requested, definition_method_sha256: definitionMethod });
      return { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { ...data.tool_input, [field]: commission.commission } } };
    }
    return write({ ...line, expanded: false, refused: "referenced fingerprint differs from the current commission" });
  }

  // Un encargo ya renderizado: con el metodo dentro (ruta `prompt`) o sin el, para el trabajador del kit
  // (ruta `kit-worker`). PostToolUse lo recibe asi cuando el PreToolUse expandio una referencia: el host le
  // pasa la entrada reescrita, no la que escribio el modelo (observado en la prueba real del 2026-10-20).
  const header = prompt.match(TASK_HEADER);
  if (!header) return;
  const route = prompt.includes("\n<<<METHOD\n") ? "prompt" : /\nMethod: delivered in the lore-worker agent definition \(sha256 [0-9a-f]{64}\)\.\n$/.test(prompt) ? "kit-worker" : null;
  if (route === null) return;
  write({ ...base, operation: header[2], task: header[1], prompt_sha256: sha256(prompt), route, ...post });
}

if (process.argv[1]?.toLowerCase().endsWith("delivery-observer.mjs")) {
  let data = null;
  const registra = (result, cause = null) => logHook({ hook: "delivery-observer.mjs", event: process.argv[2], root: data?.cwd ?? null, host: hostOf(data), result, cause, ms: Math.round(performance.now()) });
  try {
    data = JSON.parse(readFileSync(0, "utf8") || "{}");
    const output = await observeDelivery(process.argv[2], data);
    if (output) process.stdout.write(JSON.stringify(output));
    registra(output ? "habló" : "calló");
  } catch (error) {
    // Falla abierto: un observador que rompe la herramienta del host deja de ser observador.
    registra("falló", error?.name ?? "Error");
  }
  process.exit(0);
}
