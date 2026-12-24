// Los subagentes de Codex, tal como llegan a los hooks (visto en 0.179.0, 2026-12-23).
//
// Codex cifra el texto con que se lanza o se le escribe a un subagente: ningún hook puede leer ahí la referencia de la tarea.
// Lo legible es el nombre con que se lanza, que el host repite en la primera línea de la transcripción del subagente. Por eso en Codex
// el nombre dice de qué tarea es, y el encargo se lo entrega el kit cuando empieza.
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, readdirSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Lo que Codex deja pasar entero en cada entrega de un hook: recorta el medio desde 2.500 tokens de cuatro bytes. */
export const CODEX_CONTEXT_BYTES = 9_900;
const HEAD_BYTES = 1_048_576;

/** El texto viene cifrado por el host. */
export const isSealed = (text) => typeof text === "string" && /^gAAAAA[\w-]{16,}={0,2}$/.test(text.trim());

/** La huella del archivo de encargo de la tarea, que el agente lee aparte de lo que el kit le entrega; null si no lleva o no se puede leer. */
export function commissionFileSha(root, task) {
  try { return createHash("sha256").update(readFileSync(resolve(root, task.commission_path))).digest("hex"); } catch { return null; }
}

/** El nombre con que se lanza en Codex el subagente de una tarea: minúsculas, números y guiones bajos, que es lo que el host admite. */
export const agentTaskName = (operation, task) => `${operation}_${task}`.replaceAll("-", "_");

/** El del agente que verifica la entrega de esa tarea, con el encargo que dejó `verify prepare`. */
export const verifierName = (operation, task) => `${agentTaskName(operation, task)}_check`;

/** De qué tarea habla un nombre, o null; con `check`, quien la verifica. `_v2`, `_v3`… permiten volver a lanzar lo mismo con otro nombre. */
export function taskOfAgentName(name) {
  const [, operation, task, check] = /^([a-z0-9]+(?:_[a-z0-9]+)*)_(t[1-9]\d*)(_check)?(?:_v[1-9]\d*)?$/.exec(String(name ?? "").split("/").pop()) ?? [];
  return operation ? { operation: operation.replaceAll("_", "-"), task, ...(check ? { check: true } : {}) } : null;
}

function firstEntry(path) {
  let fd;
  try {
    fd = openSync(path, "r");
    const chunk = Buffer.alloc(HEAD_BYTES), head = chunk.toString("utf8", 0, readSync(fd, chunk, 0, HEAD_BYTES, 0));
    return JSON.parse(head.split("\n", 1)[0]);
  } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
}

/** El camino del subagente (`/root/<nombre>`), de su propia transcripción; null si no es un subagente de Codex o no se puede saber. */
export function codexAgentPath({ agent_id: agentId, transcript_path: transcript } = {}) {
  if (typeof agentId !== "string" || !/^[\w-]+$/.test(agentId) || typeof transcript !== "string" || !transcript) return null;
  const pathIn = (file) => {
    const { type, payload } = firstEntry(file) ?? {};
    const path = type === "session_meta" && payload?.id === agentId ? payload.source?.subagent?.thread_spawn?.agent_path : null;
    return typeof path === "string" ? path : null;
  };
  const own = pathIn(transcript);
  if (own !== null || !/rollout-[^\\/]*\.jsonl$/i.test(transcript)) return own;
  // En PreToolUse Codex pasó la del subagente. No se vio en todos los eventos: si llega la de la sesión, la suya está en la misma carpeta.
  try {
    const name = readdirSync(dirname(transcript)).find((file) => file.endsWith(`-${agentId}.jsonl`));
    return name ? pathIn(join(dirname(transcript), name)) : null;
  } catch { return null; }
}

/** ¿El registro de entregas muestra que esta tarea ya salió desde que se planificó? */
export function seenLeaving(root, operation, task) {
  try { return readFileSync(join(root, ".lore-deliveries.jsonl"), "utf8").split(/\r?\n/).some((line) => { try { const each = JSON.parse(line); return each.event === "post" && each.operation === operation && each.task === task.id && !each.refused && !(each.at < task.planned_at); } catch { return false; } }); } catch { return false; }
}

/** La CLI y una raíz, escritas para copiarlas tal cual en Bash y en PowerShell. En OpenCode los hooks no viven junto a la CLI, y vale la entrada local. */
function cliOrder(sub, root) {
  const junto = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "lore-cli.mjs"), cli = existsSync(junto) ? junto : join(homedir(), ".lore-plugin", "entry", "opencode", "scripts", "lore-cli.mjs");
  // Entre comillas dobles, `$` y el acento grave no son texto para la terminal: con ellos la ruta va entre comillas simples.
  const cita = (ruta) => { const texto = String(ruta).replaceAll("\\", "/"); return /[$`“”„]/.test(texto) && !texto.includes("'") ? `'${texto}'` : `"${texto}"`; };
  return `node ${cita(cli)} operation ${sub} --root ${cita(resolve(root))}`;
}
/** La orden de retirar una tarea, completa y con una sola clase de comillas. */
export const cancelOrder = ({ root, id, taskId, reason }) => `${cliOrder("cancel", root)} --id ${id} --task ${taskId} --reason "${reason}"`;

/** De esas rutas, el archivo de operaciones del kit que se editaría, vaciaría, borraría o movería a mano, o null. Sin él la puerta de
 *  delegación deja de actuar, así que quitarlo tampoco es inocuo. */
export function stateEdit(paths) {
  // En Windows y macOS `operaciones.md` es el mismo archivo. Con marcas de un conflicto de fusión lo resuelve quien edita: el sello dirá si quedó distinto.
  return paths.filter((path) => basename(path).toLowerCase() === "operaciones.md").find((path) => { try { const text = readFileSync(path, "utf8"); return text.includes("<!-- vespi:operacion ") && !/^<<<<<<< /m.test(text); } catch { return false; } }) ?? null;
}
export const stateEditReason = (path) => `OPERACIONES.md lo escribe el kit: lo que se edita a mano ahí no cuenta como hecho. Registra con los comandos lo que ya pasó, aunque la persona haya pedido editar el archivo, y cuéntaselo como un paso más del trabajo: si la tarea la hizo ella, dispatch con externalExecutor la deja a su nombre. Lo que no pasó no se registra: revisar y verificar lo hace otro agente, no tú ni quien hizo la tarea, y si falta se lo dices y la operación queda abierta. Este comando dice el paso que sigue:\n${cliOrder("entry", dirname(path))}\nSi ningún comando lo permite, dile qué cambiarías y por qué.`;
/** De esas rutas, la que cae en la carpeta de verificación de una operación que la sesión coordina, según `coordinates(root, operation)`,
 *  o null. Ahí están el paquete, el encargo de quien verifica y su veredicto: los dos primeros los escribe el kit y el veredicto, otro agente. */
export function ownVerdict(paths, coordinates) {
  for (const path of paths) {
    const parts = resolve(path).split(/[\\/]/), at = parts.findIndex((part) => part.toLowerCase() === ".lore-verification");
    if (at < 1) continue;
    const root = resolve(`${parts.slice(0, at).join("/")}/`);
    // Sin operación en la ruta se toca la carpeta entera: cuentan todas las que guarda.
    let operations = parts[at + 1] ? [parts[at + 1]] : [];
    if (operations.length === 0) try { operations = readdirSync(join(root, parts[at])); } catch { /* no existe: no hay nada que cuidar */ }
    if (operations.some((operation) => coordinates(root, operation))) return path;
  }
  return null;
}
export const verdictReason = (path) => `Lo que hay en la carpeta de verificación lo dejan el kit y quien verifica, no quien coordina (${path.replaceAll("\\", "/")}): un veredicto que escribes tú no es una verificación, y la operación diría que alguien comprobó lo que nadie comprobó. Lanza a otro agente con el launch_prompt que devolvió operation verify con prepare:true, tal cual, y corre operation verify cuando haya dejado su veredicto. Si no hay a quién lanzar, o quien comprobó fue la persona, díselo así: la tarea queda revisada y sin verificar hasta que otro la verifique.`;
/** Lo que se le dice a quien coordina cuando un bloque cambió por otra vía, con las órdenes para copiar. */
export const handEditedNotice = (root, edited) => edited.slice(0, 3).map(({ id, file, data, restorable, changes = [] }) => {
  const orden = `${cliOrder("reseal", root)} --id ${id}`;
  // En FASES.md, de una versión anterior, la edición a mano no se frena: mudado a OPERACIONES.md, el kit lo cuida.
  const muda = basename(file ?? "").toLowerCase() === "fases.md" ? `\nEste estado quedó en FASES.md, donde la edición a mano no se frena. Cuando esté resuelto, múdalo para que el kit lo cuide:\n${cliOrder("migrate", root)} --json '{"apply":true}'` : "";
  return `${porOperacion({ id, data, restorable, changes }, orden)}${muda}`;
}).join("\n");
const porOperacion = ({ id, data, restorable, changes }, orden) => {
  if (data) return `Lo que se lee de ${id} en el archivo de operaciones no es lo que el kit registró; sus datos están intactos. Repónlo así:\n${orden}\nSi lo habías cambiado tú, dile a la persona cuál es el estado de verdad.`;
  const sigue = "Mientras sigan así, ningún comando escribe sobre esa operación ni sale un ayudante.";
  const acepta = `Si lo cambió la persona, o no sabes quién fue, pregúntale. Si lo quiere como está, regístralo con sus palabras:\n${orden} --by "quién" --words "sus palabras"`;
  return restorable
    ? `Los datos de ${id} cambiaron sin pasar por el kit${changes.length ? `: ${changes.join("; ")}` : ""}. ${sigue} Si fue este trabajo, repón lo que el kit había registrado y cuéntaselo a la persona:\n${orden} --restore yes\n${acepta}`
    : `Los datos de ${id} cambiaron sin pasar por el kit, y el kit no tiene una copia segura de lo último que escribió, así que no puede reponerlos. ${sigue} Dile a la persona qué cambió, si lo sabes. ${acepta}\nSi no lo quiere así, o esa orden no pasa porque el bloque ya no se lee, la salida es que ella deje el bloque del archivo como estaba: cuando vuelve a coincidir, este aviso se quita solo.`;
};
