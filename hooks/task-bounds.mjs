// Dónde puede escribir un delegado: lo que su tarea declara en `writable_paths`. Se niega lo que se sale con las herramientas de edición
// y con las formas de terminal que `shell-words.mjs` conoce; lo que escriba otro programa no se ve aquí.
//
// El delegado se une a su tarea por el primer mensaje de su propia transcripción, que es el encargo. Donde el host no diga quién es
// o no deje leerlo, no hay límite que aplicar y el llamador lo anota.
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { physical } from "./lore-guard.mjs";
import { cancelOrder, codexAgentPath, taskOfAgentName } from "./codex-agents.mjs";

const TASK_HEADER = /^# Task (t[1-9]\d*) of operation ([a-z0-9]+(?:-[a-z0-9]+)*)$/m;
// Lo que el kit cambia por el encargo al lanzar. Si llega tal cual, el delegado no tiene encargo.
const BARE_REFERENCE = /^@lore-task \S+ \S+ sha256:[0-9a-f]{64}$/;
const HEAD_BYTES = 262_144;
// La orden de leer un encargo es corta; un mensaje más largo no lo es.
const BRIEF_CHARS = 2_000;
// Lo que las herramientas de prueba y compilación dejan sin que nadie se lo pida.
const CACHES = new Set([".cache", "__pycache__", ".pytest_cache", ".vite", ".turbo", "coverage", ".nyc_output"]);

/** La tarea de este delegado, `{ task, operation }`; `{ undelivered: true }` si le llegó la referencia sin expandir; `{ brief }` si su primer mensaje no lleva la cabecera de una tarea; null si no se puede saber. */
export function taskOfAgent({ agent_id: agentId, transcript_path: session, agent_transcript_path: own } = {}) {
  if (typeof agentId !== "string" || !/^[\w-]+$/.test(agentId)) return null;
  // En Codex lo dice el nombre con que se lanzó. Un ayudante que lanza el delegado hereda sus límites.
  const codex = codexAgentPath({ agent_id: agentId, transcript_path: own ?? session });
  if (codex !== null) {
    const [last, ...above] = codex.split("/").reverse(), mine = taskOfAgentName(last);
    return mine ? { ...mine, atStart: true } : above.map(taskOfAgentName).find(Boolean) ?? null;
  }
  const path = typeof own === "string" && own ? own : typeof session === "string" && session ? join(session.replace(/\.jsonl$/i, ""), "subagents", `agent-${agentId}.jsonl`) : null;
  if (path === null) return null;
  let head;
  try {
    const fd = openSync(path, "r");
    try { const chunk = Buffer.alloc(HEAD_BYTES); head = chunk.toString("utf8", 0, readSync(fd, chunk, 0, HEAD_BYTES, 0)); } finally { closeSync(fd); }
  } catch { return null; }
  for (const line of head.split("\n")) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry?.type !== "user") continue;
    // Solo el primero: un encargo citado más adelante no cambia de quién es el trabajo.
    const content = entry.message?.content;
    const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((item) => item?.text ?? "").join("\n") : "";
    if (BARE_REFERENCE.test(text.trim())) return { undelivered: true };
    const [, task, operation] = TASK_HEADER.exec(text) ?? [];
    return task ? { task, operation } : text.length <= BRIEF_CHARS ? { brief: text } : null;
  }
  return null;
}

/** El kit entregó el encargo a este subagente cuando empezó: queda en el registro de entregas del árbol de la operación. Con `current` y
 *  `file`, las huellas de hoy del encargo y de su archivo: si una cambió después, lo que recibió ya no es su encargo (enmienda 4, punto 2b). */
export function deliveredAtStart(root, agentId, { task, operation }, current = null, file = undefined) {
  try {
    return readFileSync(join(root, ".lore-deliveries.jsonl"), "utf8").split("\n").some((line) => {
      if (!line.includes(agentId)) return false;
      try { const entry = JSON.parse(line); return entry.event === "start" && entry.agent_id === agentId && entry.task === task && entry.operation === operation && (current === null || entry.prompt_sha256 === current) && (file === undefined || !entry.commission_file_sha256 || entry.commission_file_sha256 === file); } catch { return false; }
    });
  } catch { return false; }
}

const inside = (dir, path) => { const rest = relative(dir, path); return rest === "" || (rest !== ".." && !/^\.\.[\\/]/.test(rest) && !isAbsolute(rest)); };

/** De `paths`, las que la tarea no puede escribir, con su motivo: `protected` (encargo o estado) u `outside`. */
export function outOfBounds({ root, task, stateFile, paths }) {
  const at = (path) => physical(resolve(root, path));
  const output = task.output?.path ? at(task.output.path) : null, home = stateFile ? at(dirname(stateFile)) : null;
  // El estado es también la hoja de la operación, su archivo y los veredictos.
  const isState = (real) => home !== null && real !== output && /^(?:HOJA-[^\\/]+\.md|FASES-archivo|\.lore-verification)(?:[\\/]|$)/i.test(relative(home, real));
  // La entrega se suele escribir en un archivo de paso a su lado y después renombrar.
  const passing = output === null ? [] : [output, output.slice(0, output.length - extname(output).length)].map((path) => `${path}.tmp`);
  const guarded = [stateFile, task.commission_path].filter(Boolean).map(at);
  const declared = Array.isArray(task.writable_paths) ? [...task.writable_paths, task.output?.path].filter(Boolean).map(at) : null;
  // La carpeta temporal del sistema siempre vale, y `/tmp` también. Si el proyecto mismo vive en `/tmp` y la del sistema es otra, de `/tmp`
  // valen solo los archivos sueltos: sus carpetas pueden ser proyectos de otro.
  const system = physical(resolve(tmpdir())), shared = process.platform === "win32" ? null : physical("/tmp");
  const isFolder = (path) => { try { return statSync(path).isDirectory(); } catch { return false; } };
  const isTemporary = (real) => inside(system, real) || (shared !== null && inside(shared, real) && (!inside(shared, at(root)) || (dirname(real) === shared && !isFolder(real))));
  return paths.flatMap((path) => {
    const real = at(path);
    // Borrar o mover la carpeta que los contiene también los toca.
    if (guarded.some((file) => inside(real, file)) || isState(real)) return [{ path, why: "protected" }];
    if (task.state === "cancelled" && !isTemporary(real)) return [{ path, why: "cancelled" }];
    if (declared === null || real === at("/dev/null") || /^(?:nul|\/dev\/null)$/i.test(path)) return [];
    if (passing.includes(real) || declared.some((dir) => inside(dir, real)) || isTemporary(real)) return [];
    if (inside(at(root), real) && relative(at(root), real).split(/[\\/]/).some((part) => CACHES.has(part))) return [];
    return [{ path, why: "outside" }];
  });
}

/** El motivo que lee el delegado cuando se le niega. */
export function boundsReason({ taskId, task, denied }) {
  const list = (why) => denied.filter((item) => item.why === why).map(({ path }) => path);
  const guarded = list("protected"), outside = list("outside");
  if (list("cancelled").length) return `${taskId} se canceló, así que ya no escribe nada. Termina aquí y di en tu informe qué alcanzaste a dejar hecho.`;
  return [
    ...(guarded.length ? [`El encargo y el estado de la operación los cambia quien coordina, no quien hace ${taskId} (${guarded.join(", ")}).`] : []),
    ...(outside.length ? [`${taskId} no puede escribir en ${outside.join(", ")}. Su encargo permite: ${[...(task.writable_paths ?? []), task.output?.path].filter(Boolean).join(", ")}, y archivos temporales.`] : []),
    "Si hace falta para cumplir el encargo, dilo en tu informe: ampliarlo lo decide quien coordina."].join(" ");
}

/** El motivo cuando un delegado corre la CLI para cambiar una operación de quien lo lanzó. */
export const cliReason = (taskId, operation) => `La operación ${operation} la cambia quien coordina, no quien hace ${taskId}. Puedes mirarla con operation status o count. Lo que haya que registrar, dilo en tu informe.`;

/** El encargo que recibió ya no es el vigente. Una tarea en marcha no se vuelve a lanzar: se retira y se planifica otra. */
export const changedReason = (taskId, { root, id } = {}) => `El encargo de ${taskId} cambió después de que empezaste, así que lo que haces puede no ser lo que se pide ahora. Detente aquí y dilo en tu informe. Quien coordina elige: dejar el encargo como estaba, y sigues; o retirar esta tarea y planificar otra con el texto nuevo. Para retirarla:\n${cancelOrder({ root, id, taskId, reason: "cambió el encargo" })}`;

export const UNDELIVERED_REASON = "No tienes el encargo vigente de tu tarea: no te llegó. Así no puedes escribir ni correr comandos. Termina aquí y dilo en tu informe: quien coordina tiene que pedir la referencia de nuevo con operation prompt y volver a lanzar.";
