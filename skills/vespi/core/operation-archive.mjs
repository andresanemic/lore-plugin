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
// 4. Archivar no esconde: el manifiesto guarda el estado de cada tarea movida y el cierre nombra las que no estaban integradas.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export const FASES_WARN_BYTES = 100 * 1024;
export const ARCHIVE_DIRECTORY = "FASES-archivo";
// `received` queda fuera por defecto: una entrega recibida sin revisar sigue siendo trabajo pendiente. Quien opera puede incluirla
// declarando que ya no la va a revisar (`includeReceived`).
const TERMINAL = ["integrated", "cancelled"];

const numberOf = (id) => Number(/^t(\d+)$/.exec(String(id))?.[1] ?? 0);
// Si `text` nombra la tarea `id` como palabra entera. El identificador se busca como texto; no se arma una expresión con él.
export const mentions = (text, id) => {
  const nombre = String(id), letra = (c) => c !== undefined && /[A-Za-z0-9_]/.test(c);
  if (nombre === "") return false;
  for (let i = text.indexOf(nombre); i >= 0; i = text.indexOf(nombre, i + 1)) if (!letra(text[i - 1]) && !letra(text[i + nombre.length])) return true;
  return false;
};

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
    // Archivarla dejaría el muro sin tarea que arbitrar, y a las demás sin poder lanzarse.
    if (["requires_search", "requires_arbitration"].includes(artifact?.retry_stop?.status) && artifact.retry_stop.task_id === task.id) { retained.push({ id: task.id, reason: "el muro que la detuvo espera una búsqueda o una decisión" }); continue; }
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
  const states = Object.fromEntries((artifact.tasks ?? []).filter((task) => gone.has(task.id)).map((task) => [task.id, task.state]));
  const previous = artifact.archived_tasks ?? { last_task_number: 0, count: 0, files: [] };
  return {
    ...artifact,
    tasks: (artifact.tasks ?? []).filter((task) => !gone.has(task.id)),
    archived_tasks: {
      last_task_number: nextTaskNumber(artifact) - 1,
      count: previous.count + moved.length,
      files: [...previous.files, { file, sha256, ids: [...moved], states, at }],
    },
  };
}

/**
 * Lo archivado de una operación, tal como se guardó: un elemento por archivo del manifiesto, `{ file, tasks }`. Uno que falta, cambió
 * o no se entiende vuelve como `{ file, unreadable: true, reason, states }`, con los estados del manifiesto si los trae. Único lugar que abre esos archivos.
 */
export function loadArchivedTasks(operationsFile, artifact) {
  return (artifact?.archived_tasks?.files ?? []).map(({ file, sha256, states }) => {
    const unreadable = (reason) => ({ file, unreadable: true, reason, states: states ?? null });
    let text;
    try { text = readFileSync(join(dirname(operationsFile), ARCHIVE_DIRECTORY, basename(String(file))), "utf8"); } catch { return unreadable("missing"); }
    if (createHash("sha256").update(text).digest("hex") !== sha256) return unreadable("sha256");
    try { return { file, tasks: JSON.parse(text).tasks.map((task) => task) }; } catch { return unreadable("json"); }
  });
}

/** La vista corta para el cierre: el estado de cada archivada, y los archivos que no se pudieron leer. */
export function archivedTaskStates(loaded) {
  return loaded.flatMap(({ file, tasks, unreadable, states }) => unreadable
    ? [{ file, unreadable: true }, ...Object.entries(states ?? {}).map(([id, state]) => ({ id, state }))]
    : tasks.map(({ id, state }) => ({ id, state })));
}

/** El documento de una operación terminada, entera. */
export function prepareOperationArchive(artifact, { now = new Date().toISOString() } = {}) {
  if (!["closed", "cancelled"].includes(artifact?.state)) throw new Error(`only a terminal operation is archived whole: ${artifact?.id} is ${artifact?.state}`);
  return { document: { schema: "vespi-terminal-operation/1", operation: artifact.id, archived_at: now, artifact }, name: `${artifact.id}-operacion.json` };
}
