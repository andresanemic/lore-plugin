// Lo que costó una operación y qué movieron sus cartas y chispas. Cuenta lo que quedó escrito; lo que nadie registró sale como null
// o como no observado, nunca como cero.
import { resolve, sep } from "node:path";

const texto = (value) => typeof value === "string" && value.trim() !== "";
const entero = (value) => Number.isInteger(value) && value >= 0;

/** Lo que declara quien coordina: `{ tokens }`, un entero desde cero. Devuelve undefined si no viene. */
export function declaredUsage(usage) {
  if (usage === undefined || usage === null) return undefined;
  if (!entero(usage.tokens) || Object.keys(usage).length !== 1) throw new Error("usage takes only tokens: a whole number, zero or more");
  return { tokens: usage.tokens };
}

/** Cuántos hallazgos trajo una revisión. Devuelve undefined si no viene. */
export function declaredFindings(findings) {
  if (findings === undefined || findings === null) return undefined;
  // Una lista de textos también dice cuántos son: quien revisa suele traerlos así.
  if (Array.isArray(findings)) {
    if (!findings.every((item) => typeof item === "string" && item.trim() !== "")) throw new Error("findings: una lista de textos o un número entero, cero o más; en la lista ningún texto va vacío");
    return findings.length;
  }
  if (!entero(findings)) throw new Error("findings: una lista de textos o un número entero, cero o más");
  return findings;
}

const numero = (id) => Number(/^t(\d+)$/.exec(id)?.[1] ?? Number.MAX_SAFE_INTEGER);
// Lo que tuvo la tarea en cada vuelta: las anteriores, guardadas al reabrirla o corregirla, y la de ahora.
const vueltas = (task) => [...(task.review_history ?? []), { received: task.received, review: task.review, verification: task.verification }];

// Los rechazos salen de su lista propia; una tarea escrita antes de que existiera los tiene solo en sus vueltas.
function verificacionesDe(task) {
  const rechazos = task.rejected_verifications ?? [];
  const deVueltas = vueltas(task).map(({ verification }) => verification).filter((v) => v && !(rechazos.length > 0 && v.passed === false));
  return [
    ...rechazos.map((v) => ({ at: v.at, task: task.id, by: v.by ?? null, adapter: v.adapter, passed: false, observation: v.observation })),
    ...deVueltas.map((v) => ({ at: v.at, task: task.id, by: v.by ?? null, adapter: v.execution?.adapter ?? null, passed: v.execution?.passed === true })),
  ].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0)).map(({ at, ...v }) => v);
}

function perturbationsOf(artifact, tasks, effects) {
  if (!Array.isArray(effects)) throw new Error("perturbation_effects must be a list");
  const cartas = (artifact.perturbations ?? []).map((item) => {
    const effect = { germen: "changed", neutral: "unchanged", ruido: "unchanged" }[item.classification] ?? "not_observed";
    return { ref: item.id, of: "card", task: item.task_id ?? null, text: item.card?.texto ?? null, effect, decision: effect === "changed" ? item.decision_after ?? null : null };
  });
  // La de ahora es `spark:t1`; las de quienes la hicieron antes de un relevo y las de entregas corregidas, `spark:t1#1`, `spark:t1#2`.
  const chispa = (task, spark, ref) => (spark ? [{ ref, of: "spark", task: task.id, text: spark.text, effect: "not_observed", decision: null }] : []);
  const chispas = tasks.flatMap((task) => [
    ...[...(task.previous_executors ?? []).map((previo) => previo.spark), ...(task.previous_sparks ?? [])].flatMap((spark, i) => chispa(task, spark, `spark:${task.id}#${i + 1}`)),
    ...chispa(task, task.spark, `spark:${task.id}`),
  ]);
  const todas = new Map([...cartas, ...chispas].map((item) => [item.ref, item]));
  const dichas = new Set();
  for (const { ref, changed, decision } of effects) {
    const item = todas.get(ref);
    if (!item) throw new Error(`perturbation_effects names ${String(ref)}, which this operation does not have; it has: ${[...todas.keys()].join(", ") || "none"}`);
    if (dichas.has(ref)) throw new Error(`perturbation_effects names ${ref} twice`);
    if (typeof changed !== "boolean") throw new Error(`perturbation_effects needs changed true or false for ${ref}`);
    if (changed && !texto(decision)) throw new Error(`${ref} changed a decision: say which one in decision`);
    const effect = changed ? "changed" : "unchanged";
    if (item.effect !== "not_observed" && item.effect !== effect) throw new Error(`${ref} was already arbitrated as ${item.effect}`);
    dichas.add(ref);
    todas.set(ref, { ...item, effect, decision: changed ? decision : null });
  }
  return [...todas.values()];
}

const CONTUVO = new Set(["negó", "bloqueó", "preguntó"]);
const CONTENIDAS_GUARDADAS = 20;

// Lo que hicieron los hooks entre la apertura y el cierre, según las líneas que trae quien llama. De lo que contuvieron se guardan las
// últimas: el total está en `results`, y el bloque de la operación no debe crecer con cada negativa.
function hooksDe({ lines, from, to, complete }) {
  if (lines.length === 0) return null;
  const porHook = new Map();
  for (const { at, hook, result, cause, ms } of lines) {
    const uno = porHook.get(hook) ?? { hook, runs: 0, results: {}, ms: null, caught: [] };
    uno.runs += 1;
    uno.results[result] = (uno.results[result] ?? 0) + 1;
    if (Number.isFinite(ms)) uno.ms = (uno.ms ?? 0) + ms;
    if (CONTUVO.has(result)) uno.caught.push({ at, result, cause: cause ?? null });
    porHook.set(hook, uno);
  }
  // El registro anota el árbol y no la operación: con dos abiertas en el mismo árbol, las líneas son de las dos.
  return { window: { from, to, lines: lines.length, complete, scope: "tree" }, by_hook: [...porHook.values()].map((uno) => ({ ...uno, caught: uno.caught.slice(-CONTENIDAS_GUARDADAS) })) };
}

/**
 * Las líneas del registro que son de esta operación: las de su árbol, y desde que se abrió hasta ahora. Una sesión abierta en una
 * subcarpeta anota esa carpeta; `rootOf` dice de qué árbol es cada una, y un proyecto anidado con su propio contrato no cuenta aquí.
 */
export function hookLinesFor(artifact, root, log, { now = new Date().toISOString(), rootOf = () => null } = {}) {
  const from = artifact.checkpoints?.[0]?.at ?? null;
  const desde = Date.parse(from), hasta = Date.parse(now);
  if (!Number.isFinite(desde)) return null;
  const igual = (value) => { const ruta = resolve(value); return process.platform === "win32" ? ruta.toLowerCase() : ruta; };
  const vistas = new Map(), propia = (suya) => {
    if (!vistas.has(suya)) { const arbol = rootOf(suya), ruta = igual(suya); vistas.set(suya, ruta === igual(root) || (arbol ? igual(arbol) === igual(root) : ruta.startsWith(igual(root) + sep))); }
    return vistas.get(suya);
  };
  const dentro = log.filter(({ root: suya, at }) => typeof suya === "string" && propia(suya) && Date.parse(at) >= desde && Date.parse(at) <= hasta);
  return { lines: dentro, from, to: now, complete: log.length > 0 && Date.parse(log[0].at) <= desde };
}

/**
 * `archived` es lo que devuelve `loadArchivedTasks`; quien no lo carga ve cada archivo como no leído. `effects` es lo que quien cierra
 * dice de cada carta o chispa: `{ ref, changed: true, decision }` o `{ ref, changed: false }`.
 */
export function closureCount(artifact, { archived = null, effects = [], hookLog = null } = {}) {
  const hooks = hookLog ? hooksDe(hookLog) : null;
  const cargadas = archived ?? (artifact.archived_tasks?.files ?? []).map(({ file }) => ({ file, unreadable: true }));
  const guardadas = cargadas.flatMap(({ tasks }) => tasks ?? []);
  const vivas = artifact.tasks ?? [];
  const todas = [...guardadas.map((task) => [task, true]), ...vivas.map((task) => [task, false])].sort(([a], [b]) => numero(a.id) - numero(b.id));
  return {
    tasks: todas.map(([task, desdeArchivo]) => {
      const tokens = vueltas(task).map(({ received }) => received?.usage?.tokens).filter(entero);
      const tiempos = [...(task.previous_executors ?? []).map((previo) => previo.actualMs), task.actualMs].filter((ms) => Number.isFinite(ms));
      return {
        id: task.id, role: task.role ?? null, kind: task.kind ?? null, state: task.state,
        executor: task.executor?.by ?? task.declared_route?.by ?? null,
        minutes: tiempos.length > 0 ? Math.round(tiempos.reduce((a, b) => a + b, 0) / 6_000) / 10 : null,
        tokens: tokens.length > 0 ? tokens.reduce((a, b) => a + b, 0) : null,
        archived: desdeArchivo,
      };
    }),
    reviews: todas.flatMap(([task]) => vueltas(task).filter(({ review }) => review)
      .map(({ review }) => ({ task: task.id, by: review.by ?? null, verdict: review.verdict ?? null, findings: review.findings ?? null, tokens: review.usage?.tokens ?? null }))),
    verifications: todas.flatMap(([task]) => verificacionesDe(task)),
    perturbations: perturbationsOf(artifact, todas.map(([task]) => task), effects),
    archived_unreadable: cargadas.filter(({ unreadable }) => unreadable).map(({ file }) => file),
    declared: ["tokens", "findings"],
    hooks,
    not_observed: {
      hooks: hooks ? null : "el registro del kit no tiene líneas de esta operación",
      mandatory_reads: "el registro dice cuántas veces actuó cada hook que exige leer, no cuántos caracteres costó cada lectura",
    },
  };
}

/** El conteo guardado al terminar; null en una operación terminada por una versión que no lo guardaba. */
export function storedCount(artifact) {
  if (artifact.state === "cancelled") return artifact.cancellation?.count ?? null;
  const { count, perturbations } = artifact.verification?.closure ?? {};
  return count ? { ...count, perturbations: perturbations ?? [] } : null;
}
