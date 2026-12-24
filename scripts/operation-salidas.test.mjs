// Las salidas de una operación: qué se puede hacer con ella cuando terminó, y cómo se cancela o se completa. El cierre y el archivo tienen sus pruebas en operation-cierre.test.mjs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { bytesDeOperaciones, command, conOperacion, encargoDaimon, futuro, j, opcion, operacionCancelada, operacionCerrada, planificar, proyecto, readyToReceive, run, tareaRevisada, waitForFile } from "../bench/operation-cli-fixture.mjs";
import { proofAt } from "../bench/verification-fixture.mjs";
import * as coordinador from "../skills/vespi/core/coordinator.mjs";
import { sheetPath } from "../skills/vespi/core/operation-sheet.mjs";
import { listOperationIds, loadOperationStateSync, operationsFileOf } from "../skills/vespi/core/operation-state.mjs";
import { readOperation } from "../skills/vespi/core/vespi.mjs";
import { COMMANDS, WRITING_COMMANDS } from "./operation-cli.mjs";

const kit = resolve(import.meta.dirname, "..");
const LECTURA = ["entry", "recommend", "prompt", "capability", "trust", "effect-permission", "status", "resume", "count", "current"];

// Una carga válida por subcomando: así el rechazo que se mira es por el estado de la operación y no por la forma de la carga.
const CARGA_MINIMA = {
  authorize: { by: "Andres", words: "sigue" },
  cancel: { by: "Andres", words: "ya no va" },
  pause: { note: "pausa" },
  plan: { role: "daimon", question: "Otra?", sources: ["https://example.test/norma"], output: { path: "otra.md" }, timeoutMs: 600_000, nextCheckAt: futuro() },
  dispatch: { hostName: "coordinador", model: "m", externalExecutor: "operador", launchEvidence: "registro" },
  "confirm-delivery": { hostName: "coordinador", model: "m" },
  obligations: { obligations: [{ id: "o1", description: "algo" }] },
  outputs: { outputs: [{ id: "f1", path: "informe.md" }] },
  fulfill: { id: "o1", evidence: "x" },
  observe: { alive: true, by: "coordinador" },
  arbitrate: { by: "Andres", words: "dejala", decision: "abandon" },
  "retry-search": { query: "x", findings: "y" },
  consult: { question: "x", path: "FASES.md" },
  card: { trigger: "x" },
  compare: { need: "x", options: [] },
  receive: {},
  "request-effect": { action: "publish", destination: "x" },
  "approve-effect": { requestId: "r1", by: "Andres", words: "si" },
  "revoke-effect": { approvalId: "a1" },
  trace: { events: [] },
  "self-report": { report: "bien" },
  attest: { statement: "x", by: "coordinador" },
  review: { verdict: "accepted", reviewer: "otro", advisorRoute: { available: true, tool: "decide", observedBy: "coordinador" }, checked: ["scope"], notes: "ok" },
  verify: { verifier: "coordinador", observed: true, evidence: "x" },
  integrate: { destination: "informe.md" },
  reopen: { by: "coordinador", reason: "x" },
  close: { verification: { verified: true, by: "Andres", observed: true } },
  hold: { scope: "x" },
  sheet: { meta: "x" },
};

test("todo subcomando está clasificado: escribe o consulta", () => {
  assert.deepEqual([...WRITING_COMMANDS, ...LECTURA].sort(), [...COMMANDS].sort());
});

test("plan sobre una operación cerrada es rechazado y el bloque del cierre queda intacto", async (t) => {
  const { root, id } = await operacionCerrada(t);
  const antes = bytesDeOperaciones(root);
  const r = run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), question: "tarea 9" })]);
  assert.equal(r.code, 1);
  assert.match(r.json.error, /closed|terminal/);
  assert.deepEqual(bytesDeOperaciones(root), antes);
  assert.deepEqual(loadOperationStateSync(root, id).task_reviews.map((task) => [task.task_id, task.state]), [["t1", "integrated"]]);
});

for (const [nombre, estado, armar] of [["cerrada", "closed", operacionCerrada], ["cancelada", "cancelled", operacionCancelada]]) {
  test(`ningún comando que escribe cambia una operación ${nombre}, y cada rechazo dice que es por su estado`, async (t) => {
    const { root, id } = await armar(t);
    const antes = bytesDeOperaciones(root);
    const conId = WRITING_COMMANDS.filter((sub) => !["migrate", "compact", "reseal"].includes(sub)); // migrate no recibe --id; archivar una operación terminada, o reponer lo que se lee de ella, es legítimo y tiene sus pruebas
    assert.deepEqual(conId.filter((sub) => !(sub in CARGA_MINIMA)), [], "CARGA_MINIMA cubre todo subcomando que escribe");
    const fallas = [];
    for (const sub of conId) {
      const r = run([...(sub === "card" ? ["card", "offer"] : [sub]), "--root", root, "--id", id, "--task", "t1", "--json", j(CARGA_MINIMA[sub])]);
      const intacta = bytesDeOperaciones(root).equals(antes);
      if (r.code !== 1 || !r.json?.error?.includes(`cannot change a terminal operation: ${id} is ${estado}`) || !intacta) fallas.push(`${sub}: código ${r.code}, ${intacta ? "intacta" : "CAMBIADA"}, ${r.json?.error ?? "sin error"}`);
    }
    assert.deepEqual(fallas, []);
  });

  test(`una operación ${nombre} se sigue pudiendo consultar`, async (t) => {
    const { root, id } = await armar(t);
    const antes = bytesDeOperaciones(root);
    for (const args of [["status"], ["trust"], ["compact", "--json", "{}"]]) {
      const r = run([args[0], "--root", root, "--id", id, ...args.slice(1)]);
      assert.doesNotMatch(r.json?.error ?? "", /cannot change a terminal operation/, args[0]);
    }
    assert.deepEqual(bytesDeOperaciones(root), antes);
  });
}

// Quien importa el núcleo no pasa por la CLI: cada función exportada que devuelve la operación cambiada se niega por sí misma.
const CAMBIAN = ["withDeclaredEffect", "reopenTask", "arbitrateRetry", "cancelTask", "cancelOperation", "completePrepared", "planTask", "dispatchTask", "deliverTask", "confirmObservedDelivery", "observeTask", "receiveTask", "reviewTask", "rejectVerification", "verifyTask", "integrateTask", "recordRetrySearch",
  "recordSelfReport", "recordInteractionTrace", "recordCoordinatorTestimony", "declareEffect", "declareObligations", "fulfillObligation", "declareFinalOutputs", "closeOperation"];
// No devuelven la operación cambiada: leen, calculan, o tienen su propia condición de operación activa.
const NO_CAMBIAN = ["declaredOnly", "commissionFileProblem", "returnable", "taskPrompt", "commissionPrompt", "renderTaskCommission", "launchability", "taskSummary", "operationTrust", "describeOperationCapability", "calibrateEstimates", "validateRelationalTrace", "consultCriterion", "compareTechnology",
  "applyCriterionDecision", "distillCriterion", "resolveDistilledCriterion", "evaluateCriterionReturn"];

test("toda función exportada del núcleo que cambia la operación rechaza una terminada, y dice que es por su estado", async (t) => {
  assert.deepEqual(Object.keys(coordinador).filter((nombre) => typeof coordinador[nombre] === "function" && ![...CAMBIAN, ...NO_CAMBIAN].includes(nombre)), [], "función exportada sin clasificar");
  for (const armar of [operacionCerrada, operacionCancelada]) {
    const { root, id } = await armar(t);
    const artifact = await readOperation({ root, id });
    const esperado = new RegExp(`cannot change a terminal operation: ${id} is ${artifact.state}`);
    // La guarda va primero: ninguna carga, buena o mala, llega a mirarse.
    for (const nombre of CAMBIAN) await assert.rejects(async () => coordinador[nombre](artifact, "t1", {}), esperado, nombre);
  }
});

test("el método distribuido tiene la huella fijada en las operaciones abiertas", () => {
  assert.equal(createHash("sha256").update(readFileSync(join(kit, "skills", "vespi", "method.md"))).digest("hex"), "6818646d6d89502ad099f8bc022b6da4f46c981c78a12ead1e9a417b2de7ba3f");
});

// --- cancelar una tarea ---------------------------------------------------

const tareaDe = (root, id, nombre) => loadOperationStateSync(root, id).tasks.find((task) => task.id === nombre);

test("una tarea propuesta se cancela con motivo sin pausar la operación", async (t) => {
  const { root, id } = await conOperacion(t);
  planificar(root, id);
  const r = run(["observe", ...opcion(root, id), "--task", "t1", "--json", j({ outcome: "cancelled", text: "reemplazada por t2" })]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.task.state, "cancelled");
  const { text, outcome, previous_state } = r.json.task.observations.at(-1);
  assert.deepEqual({ text, outcome, previous_state }, { text: "reemplazada por t2", outcome: "cancelled", previous_state: "proposed" });
  assert.equal(loadOperationStateSync(root, id).state, "authorized");
});

test("cancel --task funciona desde cada estado en que la tarea sigue viva, y conserva lo recibido", async (t) => {
  const armar = {
    proposed: async (root, id) => { planificar(root, id); },
    blocked: async (root, id) => { planificar(root, id); run(["dispatch", ...opcion(root, id), "--task", "t1"]); },
    running: (root, id) => readyToReceive(root, id),
    received: async (root, id) => { await readyToReceive(root, id); run(["receive", ...opcion(root, id), "--task", "t1"]); },
    reviewed: (root, id) => tareaRevisada(root, id),
    verified: async (root, id) => { await tareaRevisada(root, id); run(["verify", ...opcion(root, id), "--task", "t1", "--json", j({ verifier: "coordinador", observed: true, evidence: proofAt(root, id) })]); },
  };
  await Promise.all(Object.entries(armar).map(async ([estado, preparar]) => {
    const { root, id } = await conOperacion(t);
    await preparar(root, id);
    const antes = tareaDe(root, id, "t1");
    assert.equal(antes.state, estado);
    const r = run(["cancel", ...opcion(root, id), "--task", "t1", "--json", j({ reason: "ya no hace falta" })]);
    assert.equal(r.code, 0, `${estado}: ${r.err}`);
    const despues = tareaDe(root, id, "t1");
    assert.equal(despues.state, "cancelled", estado);
    assert.equal(despues.observations.at(-1).previous_state, estado);
    assert.equal(despues.observations.at(-1).text, "ya no hace falta");
    assert.deepEqual(despues.received, antes.received, estado);
    assert.notEqual(loadOperationStateSync(root, id).state, "cancelled", "cancelar una tarea no cancela la operación");
  }));
});

test("cancel --task sobre una tarea integrada pide reabrirla primero; sin motivo o ya cancelada es rechazado y nada cambia", async (t) => {
  const { root, id } = await conOperacion(t);
  const { output } = await tareaRevisada(root, id);
  run(["verify", ...opcion(root, id), "--task", "t1", "--json", j({ verifier: "coordinador", observed: true, evidence: proofAt(root, id) })]);
  assert.equal(run(["integrate", ...opcion(root, id), "--task", "t1", "--json", j({ destination: output })]).code, 0);
  planificar(root, id); planificar(root, id);
  run(["cancel", ...opcion(root, id), "--task", "t3", "--json", j({ reason: "sobra" })]);
  const antes = bytesDeOperaciones(root);
  for (const [task, carga, error] of [["t1", { reason: "x" }, /reopen/], ["t2", { reason: " " }, /reason/], ["t2", {}, /reason/], ["t3", { reason: "otra vez" }, /cancelled/], ["t9", { reason: "x" }, /t9/]]) {
    const r = run(["cancel", ...opcion(root, id), "--task", task, "--json", j(carga)]);
    assert.equal(r.code, 1, task); assert.match(r.json.error, error);
  }
  assert.deepEqual(bytesDeOperaciones(root), antes);
});

test("una tarea cancelada no es el siguiente paso", async (t) => {
  const { root, id } = await conOperacion(t);
  planificar(root, id);
  assert.match(run(["entry", "--root", root]).json.next_step, /t1/);
  run(["cancel", ...opcion(root, id), "--task", "t1", "--json", j({ reason: "x" })]);
  const despues = run(["entry", "--root", root]).json;
  assert.equal(despues.next_step, null, "sin nada integrado ni pendiente no hay qué cerrar"); assert.match(despues.next_note, /decide quien coordina/);
});

// --- cancelar una operación y completar una preparada ---------------------

const preparada = async (t, extra = {}) => {
  const root = await proyecto(t);
  return { root, id: run(["hold", "--root", root, "--json", j({ goal: "Minería", owner: "coordinador", authority: { spend: [] }, ...extra })]).json.id };
};
const quien = { by: "Andrés", words: "esta ya no va" };

test("una operación preparada sin alcance se cancela con quién y con qué palabras", async (t) => {
  const { root, id } = await preparada(t);
  const r = run(["cancel", ...opcion(root, id), "--json", j(quien)]);
  assert.equal(r.code, 0, r.err); assert.equal(r.json.state, "cancelled");
  const guardada = loadOperationStateSync(root, id);
  assert.deepEqual([guardada.state, guardada.cancellation.by, guardada.cancellation.words, guardada.cancellation.tasks], ["cancelled", quien.by, quien.words, []]);
  assert.ok(Date.parse(guardada.cancellation.at) <= Date.now());
  assert.match(bytesDeOperaciones(root).toString("utf8"), /cancelada\r?\n[\s\S]*- Cancelada por: Andrés — «esta ya no va»/);
  assert.equal(run(["entry", "--root", root]).json.open, false);
});

test("cancelar una operación sin quién o sin palabras es rechazado, y el error nombra --task por si era una tarea", async (t) => {
  const { root, id } = await conOperacion(t);
  planificar(root, id);
  const antes = bytesDeOperaciones(root);
  for (const carga of [{}, { by: "Andrés", words: " " }, { words: "ya no" }, { reason: "sobra" }]) {
    const r = run(["cancel", ...opcion(root, id), "--json", j(carga)]);
    assert.equal(r.code, 1); assert.match(r.json.error, /by.*words.*--task/s);
  }
  assert.deepEqual(bytesDeOperaciones(root), antes);
});

test("cancelar desde cualquier estado guarda cómo estaba cada tarea, también con el muro de reintento levantado", async (t) => {
  const armar = {
    running: async (root, id) => { await readyToReceive(root, id); },
    paused: async (root, id) => { await readyToReceive(root, id); run(["pause", ...opcion(root, id), "--json", j({ note: "pausa" })]); },
    reviewed: async (root, id) => { await tareaRevisada(root, id); },
    blocked: async (root, id) => {
      await readyToReceive(root, id);
      for (let i = 0; i < 3; i += 1) run(["observe", ...opcion(root, id), "--task", "t1", "--json", j({ text: "falla", signature: "la misma" })]);
      assert.ok(loadOperationStateSync(root, id).retry_stop, "el muro tiene que estar levantado");
    },
  };
  await Promise.all(Object.entries(armar).map(async ([esperado, preparar]) => {
    const { root, id } = await conOperacion(t);
    await preparar(root, id);
    const antes = loadOperationStateSync(root, id);
    if (esperado !== "blocked") assert.equal(esperado === "paused" ? antes.state : antes.tasks[0].state, esperado);
    const r = run(["cancel", ...opcion(root, id), "--json", j(quien)]);
    assert.equal(r.code, 0, `${esperado}: ${r.err}`);
    assert.deepEqual(loadOperationStateSync(root, id).cancellation.tasks, antes.tasks.map((task) => ({ id: task.id, state: task.state })), esperado);
  }));
});

test("cancelar una operación archiva su hoja", async (t) => {
  const { root, id } = await conOperacion(t);
  await writeFile(sheetPath(root, id), "# hoja\n");
  const destino = join(dirname(operationsFileOf(root)), "FASES-archivo", `HOJA-${id}.md`);
  const r = run(["cancel", ...opcion(root, id), "--json", j(quien)]);
  assert.deepEqual(r.json.sheet, { archived: true, path: destino });
  assert.equal(existsSync(sheetPath(root, id)), false);
  assert.equal(readFileSync(destino, "utf8"), "# hoja\n");
});

test("cancelar y recibir a la vez: lo recibido queda dentro de la cancelación, no después", async (t) => {
  const { root, id } = await conOperacion(t);
  const output = await readyToReceive(root, id);
  const senal = join(root, "receive.ready"); const seguir = join(root, "receive.go"); const sonda = join(root, "pausa.cjs");
  await writeFile(sonda, `const { promises: fs } = require("node:fs"); const read = fs.readFile;
fs.readFile = async function(file, ...o) { if (file === process.env.TEST_PATH) { await fs.writeFile(process.env.TEST_SIGNAL, "x"); for (;;) { try { await fs.access(process.env.TEST_RESUME); break; } catch {} await new Promise(d => setTimeout(d, 10)); } } return read.call(fs, file, ...o); };
require("node:module").syncBuiltinESMExports();`);
  const recibir = command(root, "receive", { path: output }, id, "t1", { TEST_PATH: output, TEST_SIGNAL: senal, TEST_RESUME: seguir }, sonda);
  recibir.catch(() => {});
  let cancelar;
  try { await waitForFile(senal); cancelar = command(root, "cancel", quien, id); cancelar.catch(() => {}); await new Promise((d) => setTimeout(d, 300)); }
  finally { await writeFile(seguir, ""); }
  await Promise.all([recibir, cancelar]);
  const guardada = loadOperationStateSync(root, id);
  assert.equal(guardada.state, "cancelled");
  assert.deepEqual(guardada.cancellation.tasks, [{ id: "t1", state: "received" }]);
  assert.deepEqual(guardada.task_reviews.map(({ state }) => state), ["received"]);
});

test("autorizar con quién o palabras en blanco es rechazado y la operación sigue preparada", async (t) => {
  const { root, id } = await conOperacion(t, { autorizar: false });
  const antes = bytesDeOperaciones(root);
  for (const carga of [{ by: "Andrés", words: "  " }, { by: " ", words: "sí" }, { by: ["Andrés"], words: "sí" }]) assert.match(run(["authorize", ...opcion(root, id), "--json", j(carga)]).json.error, /by and words cannot be empty/);
  assert.deepEqual(bytesDeOperaciones(root), antes);
});

const loQueFalta = { scope: "solo el árbol", expected_effect: { kind: "none" }, done: "recibo", roles: ["worker"], verifier: "coordinador" };

test("una operación preparada se completa por partes y entonces autoriza; no abre otra", async (t) => {
  const { root, id } = await preparada(t);
  assert.match(run(["authorize", ...opcion(root, id), "--json", j({ by: "Andrés", words: "sí" })]).json.error, /scope/);
  const { scope, ...resto } = loQueFalta;
  assert.deepEqual(run(["hold", ...opcion(root, id), "--json", j({ scope })]).json.completed, ["scope"]);
  const r = run(["hold", ...opcion(root, id), "--json", j(resto)]);
  assert.deepEqual({ ...r.json, completed: [...r.json.completed].sort() }, { ok: true, id, state: "prepared", completed: Object.keys(resto).sort() });
  assert.deepEqual(listOperationIds(root), [id]);
  assert.equal(run(["authorize", ...opcion(root, id), "--json", j({ by: "Andrés", words: "sí" })]).json.state, "authorized");
});

test("completar no pisa un campo con valor, no cambia el objetivo ni la autoridad, y solo vale en una preparada", async (t) => {
  const { root, id } = await preparada(t, { scope: "uno" });
  const antes = bytesDeOperaciones(root);
  for (const [carga, error] of [[{ scope: "otro" }, /scope/], [{ goal: "otro objetivo" }, /goal/], [{ authority: { spend: ["x"] } }, /authority/], [{ done: " " }, /done/], [{ roles: [] }, /roles/], [{}, /scope, expected_effect, done, roles, verifier/]]) {
    const r = run(["hold", ...opcion(root, id), "--json", j(carga)]);
    assert.equal(r.code, 1, j(carga)); assert.match(r.json.error, error);
  }
  assert.deepEqual(bytesDeOperaciones(root), antes);
  const otra = await conOperacion(t);
  assert.match(run(["hold", ...opcion(otra.root, otra.id), "--json", j(loQueFalta)]).json.error, /prepared/);
  assert.match(run(["hold", "--root", root, "--id", "op-noexiste-0-00000000", "--json", j(loQueFalta)]).json.error, /not found/);
  assert.equal(listOperationIds(root).length, 1);
});
