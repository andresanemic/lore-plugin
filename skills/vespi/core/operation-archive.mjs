// Poda de una operación viva. Una operación larga acumula tareas hasta que el JSON de FASES.md pesa más que todo lo demás, y cada
// sesión nueva paga ese peso al abrir. Cerrar la operación ya la reduce (`closureOf`), pero una operación puede seguir viva meses:
// aquí se mueve a un archivo lo que ya terminó, sin borrar nada y sin tocar lo que sigue en juego.
//
// Reglas que hacen que podar no rompa la operación:
// 1. Un número de tarea no se reutiliza. `planTask` numeraba por `tasks.length + 1`; con tareas archivadas eso repetiría un id.
//    `nextTaskNumber` toma el mayor entre las tareas vivas y el último número archivado.
// 2. Una tarea no se archiva si otra tarea viva, una obligación o una salida final la cita. La cita se busca como id completo dentro de cualquier texto (`t1` no retiene `t10`): un falso positivo retiene de más, que es el lado seguro.
// 3. El cierre solo mira las tareas vivas, así que siguen vivas las que el cierre necesita: la que compone una salida final
//    declarada y la última integrada (el cierre exige al menos una).
import { createHash } from "node:crypto";

export const FASES_WARN_BYTES = 100 * 1024;
export const ARCHIVE_DIRECTORY = "FASES-archivo";
// `received` queda fuera por defecto: una entrega recibida sin revisar sigue siendo trabajo pendiente. Quien opera puede incluirla
// declarando que ya no la va a revisar (`includeReceived`).
const TERMINAL = ["integrated", "cancelled"];

const numberOf = (id) => Number(/^t(\d+)$/.exec(String(id))?.[1] ?? 0);
const mentions = (text, id) => new RegExp(`(?<![A-Za-z0-9_])${id}(?![A-Za-z0-9_])`).test(text);

export function nextTaskNumber(artifact) {
  const live = (artifact?.tasks ?? []).map((task) => numberOf(task.id));
  const archived = Number(artifact?.archived_tasks?.last_task_number ?? 0);
  return Math.max(artifact?.tasks?.length ?? 0, archived, ...live) + 1;
}

export function planCompaction(artifact, { includeReceived = false } = {}) {
  const states = new Set([...TERMINAL, ...(includeReceived ? ["received"] : [])]);
  const tasks = artifact?.tasks ?? [];
  const witness = [...tasks].reverse().find((task) => task.state === "integrated")?.id;
  const retained = [];
  let moved = [];
  for (const task of tasks) {
    if (!states.has(task.state)) continue;
    if (task.final_output) retained.push({ id: task.id, reason: `compone la salida final ${task.final_output}; el cierre la necesita` });
    else if (task.id === witness) retained.push({ id: task.id, reason: "última tarea integrada; el cierre exige al menos una" });
    else moved.push(task.id);
  }
  // Punto fijo: retener una tarea puede obligar a retener la que ella cita, y dos candidatas que solo se citan entre sí se mueven juntas.
  // Se mira lo que depende de una tarea: las otras tareas, las obligaciones y las salidas finales. Los checkpoints y la próxima acción nombran ids
  // como historia, y contarlos retendría todo.
  const dependents = { obligations: artifact?.obligations ?? [], final_outputs: artifact?.final_outputs ?? [] };
  for (let changed = true; changed;) {
    changed = false;
    const gone = new Set(moved);
    const rest = JSON.stringify({ ...dependents, tasks: tasks.filter((task) => !gone.has(task.id)) });
    for (const id of [...moved]) {
      if (!mentions(rest, id)) continue;
      moved = moved.filter((other) => other !== id);
      retained.push({ id, reason: "otra parte de la operación la cita" });
      changed = true;
    }
  }
  return { moved, retained };
}

export function prepareCompaction(artifact, { includeReceived = false, now = new Date().toISOString() } = {}) {
  const { moved, retained } = planCompaction(artifact, { includeReceived });
  const gone = new Set(moved);
  const document = moved.length
    ? { schema: "vespi-operation-archive/1", operation: artifact.id, archived_at: now, tasks: (artifact.tasks ?? []).filter((task) => gone.has(task.id)) }
    : null;
  return { moved, retained, document };
}

export function serializeArchive(document) {
  const text = `${JSON.stringify(document, null, 2)}\n`;
  return { text, sha256: createHash("sha256").update(text).digest("hex") };
}

export function applyCompaction(artifact, { moved, file, sha256, at = new Date().toISOString() }) {
  const gone = new Set(moved);
  const previous = artifact.archived_tasks ?? { last_task_number: 0, count: 0, files: [] };
  return {
    ...artifact,
    tasks: (artifact.tasks ?? []).filter((task) => !gone.has(task.id)),
    archived_tasks: {
      last_task_number: nextTaskNumber(artifact) - 1,
      count: previous.count + moved.length,
      files: [...previous.files, { file, sha256, ids: [...moved], at }],
    },
  };
}
