// Poda de una operación viva. Una operación larga acumula tareas hasta que el JSON de FASES.md pesa más que todo lo demás, y cada
// sesión nueva paga ese peso al abrir. Cerrar la operación ya la reduce (`closureOf`), pero una operación puede seguir viva meses:
// aquí se mueve a un archivo lo que ya terminó, sin borrar nada y sin tocar lo que sigue en juego.
//
// Dos reglas hacen que podar no rompa la operación:
// 1. Un número de tarea no se reutiliza. `planTask` numeraba por `tasks.length + 1`; con tareas archivadas eso repetiría un id.
//    `nextTaskNumber` toma el mayor entre las tareas vivas y el último número archivado.
// 2. Una tarea no se archiva si otra parte de la operación la cita (obligaciones, salidas finales, criterios, otra tarea, un
//    reintento). La cita se busca como texto entre comillas: un falso positivo retiene de más, que es el lado seguro.
import { createHash } from "node:crypto";

export const FASES_WARN_BYTES = 100 * 1024;
export const ARCHIVE_DIRECTORY = "FASES-archivo";
// `received` queda fuera por defecto: una entrega recibida sin revisar sigue siendo trabajo pendiente. Quien opera puede incluirla
// declarando que ya no la va a revisar (`includeReceived`).
const TERMINAL = ["integrated", "cancelled"];

const numberOf = (id) => Number(/^t(\d+)$/.exec(String(id))?.[1] ?? 0);

export function nextTaskNumber(artifact) {
  const live = (artifact?.tasks ?? []).map((task) => numberOf(task.id));
  const archived = Number(artifact?.archived_tasks?.last_task_number ?? 0);
  return Math.max(artifact?.tasks?.length ?? 0, archived, ...live) + 1;
}

export function planCompaction(artifact, { includeReceived = false } = {}) {
  const states = new Set([...TERMINAL, ...(includeReceived ? ["received"] : [])]);
  const tasks = artifact?.tasks ?? [];
  let moved = tasks.filter((task) => states.has(task.state)).map((task) => task.id);
  const retained = [];
  // Punto fijo: retener una tarea puede obligar a retener la que ella cita, y dos candidatas que solo se citan entre sí se mueven juntas.
  for (let changed = true; changed;) {
    changed = false;
    const gone = new Set(moved);
    const rest = JSON.stringify({ ...artifact, tasks: tasks.filter((task) => !gone.has(task.id)) });
    for (const id of [...moved]) {
      if (!rest.includes(`"${id}"`)) continue;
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
