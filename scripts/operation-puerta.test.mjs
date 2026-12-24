// Lo que detiene a una operación y lo que la puerta dice que sigue: el muro de los tres fallos iguales y su salida.
import { conOperacion, futuro, j, opcion, proyecto, run, conEstadoEnFases } from "../bench/operation-cli-fixture.mjs";
import { proofAt } from "../bench/verification-fixture.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { semillaDePuerta } from "../hooks/lore-turno.mjs";
import { COMMANDS } from "./operation-cli.mjs";
import { loadOperationStateSync, saveOperationState } from "../skills/vespi/core/operation-state.mjs";

const encargo = (root, n) => ({ role: "worker", question: `Parte ${n}`, scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura local", output: { path: join(root, `parte-${n}.md`) }, timeoutMs: 600_000, nextCheckAt: futuro() });
const lanzada = { externalExecutor: "operador", launchEvidence: "registro sintetico" };

// Dos tareas; t1 corre y falla tres veces igual. `otra` deja t2 también corriendo.
async function conMuro(t, { otra = false } = {}) {
  const { root, id } = await conOperacion(t);
  const en = (sub, tarea, carga) => run([sub, ...opcion(root, id), ...(tarea ? ["--task", tarea] : []), "--json", j(carga)]);
  const bien = (...a) => { const r = en(...a); assert.equal(r.code, 0, r.err || r.out); return r.json; };
  for (const n of [1, 2]) bien("plan", null, encargo(root, n));
  bien("dispatch", "t1", lanzada); if (otra) bien("dispatch", "t2", lanzada);
  for (let n = 1; n <= 3; n += 1) bien("observe", "t1", { signature: "el servicio responde 503", text: `intento ${n}`, at: new Date().toISOString() });
  const estado = () => loadOperationStateSync(root, id);
  assert.equal(estado().retry_stop.status, "requires_search");
  return { root, id, en, bien, estado };
}
const busqueda = { available: true, observedBy: "coordinador", tool: "WebSearch", query: "error 503" };
const inutil = { source: "docs", finding: "nada de este caso", limit: "una sola página", applies: false };
const util = { source: "docs", finding: "usar la otra ruta", limit: "una sola página", applies: true };

test("una búsqueda hecha sin hallazgos aplicables se registra y pide arbitraje", async (t) => {
  const { bien, en, estado } = await conMuro(t);
  for (const mal of [{ findings: [] }, { findings: [{ ...inutil, limit: "" }] }, { findings: [{ ...inutil, applies: undefined }] }]) assert.equal(en("retry-search", null, { ...busqueda, ...mal }).code, 1);
  bien("retry-search", null, { ...busqueda, findings: [inutil] });
  const { retry_stop: muro, retry_searches: [registro] } = estado();
  assert.equal(muro.status, "requires_arbitration"); assert.match(muro.reason, /nothing applicable.*owner/);
  assert.equal(registro.status, "requires_arbitration"); assert.deepEqual(registro.findings, [inutil]); assert.equal(registro.change, null);
});

test("un hallazgo que no aplica no estorba si otro sí, y entonces se exige el cambio", async (t) => {
  const { bien, en, estado } = await conMuro(t);
  assert.match(en("retry-search", null, { ...busqueda, findings: [inutil, util], same_scope: true }).json.error, /change/);
  bien("retry-search", null, { ...busqueda, findings: [inutil, util], same_scope: true, change: "usar la otra ruta" });
  assert.equal(estado().retry_stop.status, "resolved");
});

test("el dueño abandona: la tarea queda cancelada con sus palabras y la operación sigue con las demás", async (t) => {
  for (const previo of ["nada", "búsqueda sin fruto", "tarea ya cancelada"]) {
    const { bien, estado } = await conMuro(t);
    if (previo === "búsqueda sin fruto") bien("retry-search", null, { ...busqueda, findings: [inutil] });
    if (previo === "tarea ya cancelada") bien("cancel", "t1", { reason: "no va" });
    bien("arbitrate", null, { by: "Andrés", words: "déjala", decision: "abandon" });
    const { retry_stop: muro, tasks: [t1], retry_searches: registros, state } = estado();
    assert.equal(muro.status, "abandoned"); assert.equal(t1.state, "cancelled"); assert.equal(state, "running");
    assert.ok(t1.observations.some((o) => o.outcome === "cancelled" && (previo === "tarea ya cancelada" || /Andrés.*déjala/.test(o.text))));
    assert.deepEqual([registros.at(-1).by, registros.at(-1).words, registros.at(-1).decision], ["Andrés", "déjala", "abandon"]);
    assert.equal(bien("dispatch", "t2", lanzada).task.state, "running", previo);
    bien("observe", "t2", { alive: true, text: "sigue", at: new Date().toISOString() });
    assert.equal(estado().tasks[1].state, "running", "mirar t2 no vuelve a levantar el muro abandonado");
  }
});

test("el dueño decide reintentar: la tarea queda lista y dispatch exige el cambio nombrado", async (t) => {
  const { bien, en, estado } = await conMuro(t);
  bien("retry-search", null, { ...busqueda, findings: [util], same_scope: true, change: "usar la otra ruta", conflicts: [{ source: "Lore", conflict: "cambia el alcance", proposal: "que decida el dueño" }] });
  assert.equal(estado().retry_stop.status, "requires_arbitration");
  assert.match(en("arbitrate", null, { by: "Andrés", words: "dale", decision: "retry" }).json.error, /change/);
  bien("arbitrate", null, { by: "Andrés", words: "dale por la otra", decision: "retry", change: "usar la ruta B" });
  assert.equal(estado().retry_stop.status, "resolved"); assert.equal(estado().tasks[0].blocked.cause, "retry-ready");
  assert.match(en("dispatch", "t1", lanzada).json.error, /retry change/);
  const { task } = bien("dispatch", "t1", { ...lanzada, retryChange: "usar la ruta B" });
  assert.equal(task.state, "running"); assert.match(task.question, /usar la ruta B/);
});

test("arbitrar sin quién, sin palabras, con otra decisión o sin muro es rechazado y no cambia nada", async (t) => {
  const { en, bien, estado } = await conMuro(t); const antes = estado(); const buena = { by: "Andrés", words: "déjala", decision: "abandon" };
  for (const [mal, error] of [[{ by: " " }, /who.*words/], [{ words: "" }, /who.*words/], [{ decision: "seguir" }, /retry.*abandon/]]) { const r = en("arbitrate", null, { ...buena, ...mal }); assert.equal(r.code, 1); assert.match(r.json.error, error); }
  assert.deepEqual(estado(), antes);
  bien("arbitrate", null, buena);
  assert.match(en("arbitrate", null, buena).json.error, /nothing to arbitrate/);
});

test("mientras el muro está en pie, lanzar otra tarea falla sin tocarla, y mirar otra que ya corre no la bloquea", async (t) => {
  const quieta = await conMuro(t); const antes = quieta.estado();
  const r = quieta.en("dispatch", "t2", lanzada);
  assert.equal(r.code, 1); assert.match(r.json.error, /t1.*retry-search.*arbitrate/); assert.deepEqual(quieta.estado(), antes);
  const leido = quieta.en("prompt", "t2", {}).json; assert.equal(leido.launchable, false); assert.match(leido.launch_blocked_by, /t1/); assert.deepEqual(quieta.estado(), antes);
  const corre = await conMuro(t, { otra: true });
  corre.bien("observe", "t2", { alive: true, text: "sigue", at: new Date().toISOString() });
  const { tasks, retry_stop: muro } = corre.estado();
  assert.equal(tasks[1].state, "running"); assert.equal(tasks[1].observations.length, 1); assert.equal(muro.task_id, "t1");
});

test("la tarea que detuvo el muro no se archiva mientras espera, y las otras se pueden arbitrar y lanzar", async (t) => {
  const { root, id, en, bien, estado } = await conMuro(t); bien("cancel", "t1", { by: "Andrés", reason: "ya no va" });
  const c = run(["compact", ...opcion(root, id), "--json", j({ apply: true })]).json; assert.deepEqual(c.moved, []); assert.deepEqual(c.retained.map((r) => r.id), ["t1"]);
  bien("retry-search", null, { ...busqueda, findings: [inutil] }); bien("arbitrate", null, { by: "Andrés", words: "déjala", decision: "abandon" });
  bien("dispatch", "t2", lanzada);
  // Los tres fallos eran de t1, que se abandonó: el primero de t2 es el primero.
  bien("observe", "t2", { signature: "el servicio responde 503", text: "intento 1", at: new Date().toISOString() });
  assert.equal(estado().tasks.find((x) => x.id === "t2").state, "running");
  assert.deepEqual(run(["compact", ...opcion(root, id), "--json", j({ apply: true })]).json.moved, ["t1"]);
});

// --- lo que la puerta dice que sigue ------------------------------------------

// Sin un acuerdo aprobado la puerta de apertura calla.
const aprobar = (root) => writeFileSync(join(root, ".lore-acuerdo"), `${j({"version": 1, "aprobado": true, "porque": "probar", "intensidad": "cercana", "ritmo": "normal", "cubre": ["el-turno"], "limites": [], "apuestas": ["recordatorio-por-hook"], "apuestasCaidas": [], "enmiendas": []})}\n`);

const bloqueo = (cause, mas = {}) => ({ state: "blocked", blocked: { cause, next_action: `haz esto por ${cause}`, owner: "coordinador" }, ...mas });
const sinCorrer = (cause, mas = {}) => { const caso = bloqueo(cause); return { ...caso, blocked: { ...caso.blocked, executed: false, ...mas } }; };
const entregada = { received: { path: "x", root: "x", sha256: "0".repeat(64) } };
// Cada causa de bloqueo que el kit escribe, una que no conoce, y los estados de operación sin tarea pendiente.
const CASOS_DE_PUERTA = [
  ["reabierta", bloqueo("reopened", entregada), "receive t1"],
  ["fuera de la raíz", bloqueo("out-of-root"), "receive t1"],
  ["entrega dañada", bloqueo("invalid-delivery"), "receive t1"],
  ["entrega sin responder criterios", bloqueo("criteria-unanswered"), "receive t1"],
  ["entrega rechazada por criterios", bloqueo("criteria-rejected", entregada), "prompt t1"],
  ["entrega cambiada", bloqueo("advisor-delivery-changed", entregada), "receive t1"],
  ["revisión con cambios", bloqueo("advisor-changes_requested", { ...entregada, review: { verdict: "changes_requested" } }), "receive t1"],
  ["revisión rechazada", bloqueo("advisor-rejected", { ...entregada, review: { verdict: "rejected" } }), "receive t1"],
  ["bloqueo de una versión anterior", bloqueo("advisor-unavailable: host does not expose decide", entregada), "receive t1"],
  ["verificación que rechazó", { state: "reviewed", ...entregada, review: { verdict: "accepted" }, verification: { executed: true, passed: false } }, "receive t1"],
  ["el ejecutor no dejó el archivo", bloqueo("sin-entrega"), "prompt t1"],
  ["el host no tomó el encargo", sinCorrer("delivery not observed by the host: x"), "prompt t1"],
  ["el host no expone la herramienta", { ...sinCorrer("host no expone execute"), role: "daimon" }, "dispatch t1"],
  ["quien coordina declaró que lo ejecuta fuera", { ...sinCorrer("host no expone execute", { resume_with: "receive" }), role: "daimon" }, "receive t1"],
  ["el proveedor falló", bloqueo("proveedor-gratuito"), "prompt t1"],
  ["el proveedor falló al volver a recibir", bloqueo("proveedor-gratuito", entregada), "receive t1"],
  ["causa que el kit no conoce", bloqueo("algo raro"), "status"],
  ["sin tareas", null, "plan"],
  ["solo canceladas", { state: "cancelled" }, null],
  ["integrada", { state: "integrated" }, "close"],
  ["integrada, operación detenida", { state: "integrated", operacion: "blocked" }, null],
  ["integrada, efecto incierto", { state: "integrated", operacion: "unknown" }, null],
];

test("todo siguiente paso empieza por un subcomando que existe, o no hay paso y hay nota", async (t) => {
  const { root, id } = await conOperacion(t); const vacia = loadOperationStateSync(root, id);
  assert.equal(run(["plan", ...opcion(root, id), "--json", j(encargo(root, 1))]).code, 0); const conTarea = loadOperationStateSync(root, id);
  for (const [nombre, tarea, esperado] of CASOS_DE_PUERTA) {
    const guardada = tarea ? conTarea : { ...vacia, tasks: [] }; const { operacion = "running", ...cambio } = tarea ?? {};
    await saveOperationState(root, { ...guardada, state: operacion, tasks: guardada.tasks.map((each) => ({ ...each, ...cambio })) });
    const e = run(["entry", "--root", root]).json;
    assert.equal(e.next_step, esperado, nombre);
    if (esperado === null) { assert.match(e.next_note, /^sin comando: /, nombre); assert.match(e.instruction, /sin comando: /); assert.doesNotMatch(e.instruction, /siguiente: null/); }
    else { assert.ok(COMMANDS.includes(esperado.split(" ")[0]), nombre); assert.equal(e.next_note, null, nombre); }
    assert.equal(e.blocked_next_action, tarea?.blocked?.next_action ?? null, nombre);
    if (tarea?.blocked) assert.ok(e.instruction.includes(tarea.blocked.next_action), nombre);
  }
});

test("con el muro en pie la puerta manda a buscar, y después al dueño", async (t) => {
  const { root, bien, estado } = await conMuro(t); const paso = () => run(["entry", "--root", root]).json.next_step;
  assert.equal(paso(), "retry-search"); assert.equal(estado().next_legitimate_action, "retry-search");
  bien("retry-search", null, { ...busqueda, findings: [inutil] });
  assert.equal(paso(), "arbitrate"); assert.equal(estado().next_legitimate_action, "arbitrate");
  bien("arbitrate", null, { by: "Andrés", words: "dale", decision: "retry", change: "otra ruta" });
  assert.equal(paso(), "dispatch t1");
});

test("con el estado en OPERACIONES.md, los errores y la puerta de apertura nombran ese archivo", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await conOperacion(t);
  assert.equal(run(["plan", ...opcion(root, id), "--json", j(encargo(root, 1))]).code, 0);
  mkdirSync(join(root, "lore")); aprobar(root);
  assert.match(semillaDePuerta({ raiz: root }), new RegExp(`abierta en FASES\\.md#${id}`));
  assert.equal(run(["migrate", "--root", root, "--json", j({ apply: true })]).json.applied, true);
  const puerta = semillaDePuerta({ raiz: root });
  assert.match(puerta, new RegExp(`abierta en OPERACIONES\\.md#${id}.*abre OPERACIONES\\.md#${id}`)); assert.doesNotMatch(puerta, /FASES\.md/);
  assert.match(puerta, /siguiente prompt t1/);
  for (const r of [run(["status", "--root", root]), run(["status", "--root", root, "--id", "op-otra-0-00000000"])]) { assert.match(r.json.error, /OPERACIONES\.md/); assert.doesNotMatch(r.json.error, /FASES\.md/); }
  writeFileSync(join(root, "OPERACIONES.md"), readFileSync(join(root, "OPERACIONES.md"), "utf8").replace("```json", "```json roto"));
  assert.match(semillaDePuerta({ raiz: root }), /no pudo leer el estado.*OPERACIONES\.md/);
});

test("la puerta de apertura no muestra como comando lo que no lo es, ni copia el texto libre del bloqueo", async (t) => {
  const { root, id } = await conOperacion(t); mkdirSync(join(root, "lore")); aprobar(root);
  assert.equal(run(["plan", ...opcion(root, id), "--json", j(encargo(root, 1))]).code, 0);
  const guardada = loadOperationStateSync(root, id); const con = async (state, cambio) => { await saveOperationState(root, { ...guardada, state, tasks: guardada.tasks.map((each) => ({ ...each, ...cambio })) }); return semillaDePuerta({ raiz: root }); };
  assert.match(await con("blocked", { state: "integrated" }), /siguiente: sin comando, decide quien coordina/);
  const ajeno = await con("running", bloqueo("invalid-delivery")); assert.match(ajeno, /siguiente receive t1/); assert.doesNotMatch(ajeno, /haz esto/);
});

// --- el reloj -----------------------------------------------------------------

const haceUnaHora = () => new Date(Date.now() - 3_600_000).toISOString();
async function conReloj(t, cambio) {
  const { root, id } = await conOperacion(t);
  assert.equal(run(["plan", ...opcion(root, id), "--json", j(encargo(root, 1))]).code, 0);
  assert.equal(run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j(lanzada)]).code, 0);
  const guardada = loadOperationStateSync(root, id);
  await saveOperationState(root, { ...guardada, tasks: guardada.tasks.map((each) => ({ ...each, ...cambio })) });
  return { estado: run(["status", ...opcion(root, id)]).json, puerta: run(["entry", "--root", root]).json };
}

test("una tarea en marcha con el plazo de ejecución pasado aparece vencida sin que nadie la observe", async (t) => {
  const { estado, puerta } = await conReloj(t, { deadline: haceUnaHora() });
  assert.equal(estado.tasks[0].overdue, true);
  for (const { muro } of [estado, puerta]) { assert.deepEqual(muro.map((m) => [m.task, m.kind]), [["t1", "deadline"]]); assert.ok(muro[0].age_ms >= 3_600_000); }
  assert.match(puerta.instruction, /t1 \([^)]*running\) pasó su plazo de ejecución hace 1 h/);
});

test("una tarea en marcha con la hora de revisión pasada está por mirar, y no vencida", async (t) => {
  const { estado, puerta } = await conReloj(t, { nextCheckAt: haceUnaHora() });
  assert.equal(estado.tasks[0].overdue, false);
  for (const { muro } of [estado, puerta]) assert.deepEqual(muro.map((m) => m.kind), ["next_check"]);
  assert.match(puerta.instruction, /t1 \([^)]*running\) por mirar desde hace 1 h/); assert.doesNotMatch(puerta.instruction, /vencida/);
});

test("los tres plazos se cuentan por separado, y ninguno informa si todavía no llega o si la tarea ya no corre", async (t) => {
  const todos = { deadline: haceUnaHora(), nextCheckAt: haceUnaHora(), due_at: haceUnaHora() };
  assert.deepEqual((await conReloj(t, todos)).estado.muro.map((m) => m.kind).sort(), ["deadline", "due_at", "next_check"]);
  assert.equal((await conReloj(t, {})).estado.muro, undefined);
  assert.equal((await conReloj(t, { ...todos, state: "integrated" })).estado.muro, undefined);
  assert.deepEqual((await conReloj(t, { ...todos, state: "received" })).estado.muro.map((m) => m.kind), ["due_at"], "recibida, lo que corría ya terminó");
});

// --- dónde nace una operación y qué declara -----------------------------------

const CONTRATO_CLI = { goal: "Cotejar la propuesta", owner: "coordinador", authority: { spend: [] }, scope: "solo el árbol temporal", expected_effect: { kind: "none" }, done: "evidencia observada", roles: ["worker", "advisor", "verifier"], verifier: "coordinador" };
const nueva = (root, mas = {}) => run(["hold", "--root", root, "--json", j({ ...CONTRATO_CLI, ...mas })]);
const leer = (root, archivo) => readFileSync(join(root, archivo), "utf8");
const conDocumento = async (t) => {
  const root = await proyecto(t); mkdirSync(join(root, "notas"));
  writeFileSync(join(root, "notas", "state-machine.md"), "# Máquina de estados\n");
  writeFileSync(join(root, "AGENTS.md"), "Lee `notas/state-machine.md` y después `FASES.md`.\n"); writeFileSync(join(root, "FASES.md"), "# Fases\n\nVamos bien.\n");
  return root;
};
// Lo que dejaba la 2.6.1: el bloque dentro del documento que su regla elegía.
const extraviada = async (t) => {
  const root = await conDocumento(t); const otro = await proyecto(t);
  const { id } = nueva(otro).json; const bloque = /<!-- vespi:operacion[^]*<!-- \/vespi:operacion [^>]*-->/.exec(leer(otro, "OPERACIONES.md"))[0].replaceAll("\r\n", "\n");
  writeFileSync(join(root, "notas", "state-machine.md"), `# Máquina de estados\n\n## Operaciones\n\n${bloque}\n\nFin.\n`);
  return { root, id };
};

test("un documento con «state» en el nombre no recibe el estado", async (t) => {
  const root = await conDocumento(t); const fases = leer(root, "FASES.md");
  const r = nueva(root); assert.equal(r.code, 0, r.err);
  assert.equal(leer(root, "notas/state-machine.md"), "# Máquina de estados\n");
  assert.match(r.json.file, /OPERACIONES\.md$/); assert.equal(leer(root, "FASES.md"), fases, "abrir una operación no reescribe el archivo de estado");
  assert.match(leer(root, "OPERACIONES.md"), /^# Operaciones\n\n## Operaciones\n\n<!-- vespi:operacion /); assert.equal(r.json.migrated, undefined);
  assert.equal(run(["authorize", ...opcion(root, r.json.id), "--json", j({ by: "Ana", words: "sí" })]).json.state, "authorized");
});

test("las operaciones que quedaron en otro documento se nombran en la puerta y se pueden mover", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await extraviada(t); mkdirSync(join(root, "lore")); aprobar(root);
  const e = run(["entry", "--root", root]); assert.equal(e.code, 3); assert.equal(e.json.ok, false);
  assert.deepEqual(e.json.misplaced, [{ file: "notas/state-machine.md", ids: [id], open: [id] }]);
  assert.match(e.json.instruction, /notas\/state-machine\.md.*operation migrate/); assert.match(semillaDePuerta({ raiz: root }), /fuera del archivo de estado · corre operation entry/);
  const otra = nueva(root).json; // ya hay OPERACIONES.md: la movida se suma sin tocar la que estaba
  assert.match(run(["entry", "--root", root]).json.instruction, /state-machine\.md/);
  const antes = leer(root, "OPERACIONES.md"); const orden = /--json '(\{.*?\})'/.exec(e.json.instruction)[1];
  assert.equal(run(["migrate", "--root", root, "--json", j({ from: "notas/state-machine.md" })]).json.applied, false); assert.equal(leer(root, "OPERACIONES.md"), antes);
  const m = run(["migrate", "--root", root, "--json", orden]); assert.equal(m.json.applied, true, m.err);
  assert.ok(leer(root, "OPERACIONES.md").startsWith(antes.trimEnd()));
  assert.equal(leer(root, "notas/state-machine.md"), "# Máquina de estados\n\n## Operaciones\n\nEl estado de las operaciones vive en `OPERACIONES.md`.\n\nFin.\n");
  for (const cada of [id, otra.id]) assert.equal(run(["status", ...opcion(root, cada)]).json.ok, true);
  assert.equal(run(["entry", "--root", root]).json.misplaced, undefined);
  assert.match(run(["migrate", "--root", root, "--json", j({ from: "FASES.md" })]).json.error, /not a document with misplaced/);
});

test("si el archivo de estado ya guardaba operaciones, se mudan primero y la respuesta lo dice", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await conOperacion(t); const r = nueva(root);
  assert.deepEqual(r.json.migrated, [id]); assert.match(r.json.file, /OPERACIONES\.md$/);
  assert.doesNotMatch(leer(root, "FASES.md"), /vespi:operacion/); assert.match(leer(root, "FASES.md"), /OPERACIONES\.md/);
  for (const cada of [id, r.json.id]) assert.equal(run(["status", ...opcion(root, cada)]).json.ok, true);
});

test("si un recibo en uso lo impide, no se muda nada y la respuesta dice por qué", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await conOperacion(t); assert.equal(run(["plan", ...opcion(root, id), "--json", j(encargo(root, 1))]).code, 0);
  const guardada = loadOperationStateSync(root, id);
  await saveOperationState(root, { ...guardada, state: "running", tasks: guardada.tasks.map((each) => ({ ...each, state: "verified", verification: { evidence: { execution_receipt: { execution: { phaseSnapshots: ["x"] } } } } })) });
  const r = nueva(root); assert.equal(r.code, 0, r.err);
  assert.match(r.json.warning, /t1 \(verified\)/); assert.equal(r.json.migrated, undefined);
  assert.match(r.json.file, /FASES\.md$/); assert.equal(existsSync(join(root, "OPERACIONES.md")), false);
});

const externo = { expected_effect: { kind: "external", terms: { asset: "USDC", amount: "1", to: "G" } } };
const costo = { economy: { cost: { amount: "1", asset: "USDC" }, grant: "una llamada", settlement: "x402" }, chain: { placement: "off", class: "money_moved", reason: "prueba" } };
test("un efecto externo sin economía ni cadena se rechaza sin escribir; con ellas, quedan guardadas", async (t) => {
  const root = await proyecto(t);
  for (const [mas, error] of [[externo, /economy/], [{ expected_effect: "external" }, /economy/], [{ ...externo, economy: costo.economy }, /on chain/], [costo, /belong to an external effect/]]) {
    const r = nueva(root, mas); assert.equal(r.code, 1); assert.match(r.json.error, error); assert.deepEqual(readdirSync(root), []);
  }
  const { id } = nueva(root, { ...externo, ...costo }).json; const guardada = loadOperationStateSync(root, id);
  assert.deepEqual([guardada.effect, guardada.economy, guardada.chain], ["external", costo.economy, costo.chain]);
});

test("una operación vieja que espera un efecto externo sin costo no se autoriza hasta completarla", async (t) => {
  const { root, id } = await conOperacion(t, { autorizar: false });
  await saveOperationState(root, { ...loadOperationStateSync(root, id), ...externo });
  const autoriza = () => run(["authorize", ...opcion(root, id), "--json", j({ by: "Ana", words: "sí" })]);
  assert.match(autoriza().json.error, /economy.*hold --id/); assert.equal(loadOperationStateSync(root, id).state, "prepared");
  assert.equal(run(["hold", ...opcion(root, id), "--json", j(costo)]).json.ok, true);
  assert.equal(autoriza().json.state, "authorized"); assert.deepEqual(loadOperationStateSync(root, id).economy, costo.economy);
});

// --- la ayuda -----------------------------------------------------------------

// Cada ejemplo va en su línea, con sangría, debajo del subcomando que enseña: { "review": "{…}", "cancel --task": "{…}" }.
function ejemplosDeLaAyuda() {
  const ejemplos = new Map(); let de = null;
  for (const linea of run(["no-existe"]).err.split(/\r?\n/)) {
    const cabeza = /^  ([a-z-]+)(?: +(--(?:id|task)) <| +\{(prepare):true)?/.exec(linea); if (cabeza) de = cabeza.slice(1).filter(Boolean).join(" ");
    const carga = /^ {4,}--json '(\{.*\})'$/.exec(linea); if (carga) { assert.ok(!ejemplos.has(de), `${de}: un ejemplo por forma`); ejemplos.set(de, carga[1].replaceAll("…", "texto")); }
  }
  return ejemplos;
}

test("los ejemplos de la ayuda se aceptan tal cual, de abrir una operación a cerrarla", async (t) => {
  const ejemplos = ejemplosDeLaAyuda(); const usados = new Set();
  const root = await proyecto(t); let id;
  const usa = (forma, tarea) => {
    assert.ok(ejemplos.has(forma), `la ayuda trae un ejemplo de ${forma}`); usados.add(forma);
    const r = run([forma.split(" ")[0], "--root", root, ...(id && forma !== "hold" ? ["--id", id] : []), ...(tarea ? ["--task", tarea] : []), "--json", ejemplos.get(forma)]);
    assert.equal(r.json?.ok, true, `${forma}: ${ejemplos.get(forma)} => ${r.err}`); return r.json;
  };
  id = usa("hold").id; usa("authorize");
  const entrega = JSON.parse(ejemplos.get("plan")).output.path;
  usa("plan"); usa("dispatch", "t1"); usa("observe", "t1"); writeFileSync(join(root, entrega), "Entrega\n");
  usa("receive", "t1"); usa("review", "t1"); proofAt(root, id); assert.equal(usa("verify", "t1").task.state, "verified");
  assert.equal(usa("integrate", "t1").task.state, "integrated"); assert.equal(usa("reopen", "t1").task.state, "blocked");
  usa("receive", "t1"); usa("review", "t1");
  writeFileSync(usa("verify prepare", "t1").prepared.verdict, j({ passed: true, observation: "leída", notCovered: [] })); usa("verify", "t1"); usa("integrate", "t1");
  usa("plan"); usa("cancel --task", "t2"); usa("compact");
  usa("plan"); usa("dispatch", "t3");
  for (let n = 1; n <= 3; n += 1) assert.equal(run(["observe", ...opcion(root, id), "--task", "t3", "--json", j({ signature: "responde 503", text: `intento ${n}`, at: new Date().toISOString() })]).code, 0);
  usa("retry-search"); assert.equal(loadOperationStateSync(root, id).retry_stop.status, "requires_arbitration");
  assert.equal(usa("arbitrate").ok, true); usa("cancel --task", "t3");
  assert.equal(usa("close").state, "closed");
  const abierta = run(["hold", "--root", root, "--json", j({ goal: "otra", owner: "o", authority: { spend: [] } })]).json; id = abierta.id;
  mkdirSync(join(root, "lore")); mkdirSync(join(root, "specs")); writeFileSync(join(root, "specs", "plan.md"), "# Plan\n");
  writeFileSync(join(root, "lore", "principios.md"), "# Principios\n\n## Encabezado\n\nUna ley.\n");
  usa("hold --id"); usa("authorize"); usa("sheet"); assert.equal(usa("cancel").ok, true); assert.equal(loadOperationStateSync(root, id).state, "cancelled");
  assert.deepEqual([...ejemplos.keys()].filter((forma) => !usados.has(forma)), ["migrate"], "todo ejemplo de la ayuda se probó");
});

test("el ejemplo de migrate muda las operaciones que quedaron en el archivo de estado", async (t) => {
  conEstadoEnFases(t);
  const { root } = await conOperacion(t); const r = run(["migrate", "--root", root, "--json", ejemplosDeLaAyuda().get("migrate")]);
  assert.equal(r.json.applied, true, r.err); assert.equal(existsSync(join(root, "OPERACIONES.md")), true);
});
