// El encargo que recibe un trabajador: qué lleva, y qué no cambia al rendirlo.
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { bytesDeOperaciones, conOperacion, futuro, j, opcion, run } from "../bench/operation-cli-fixture.mjs";
import { taskPrompt } from "../skills/vespi/core/coordinator.mjs";
import { loadOperationStateSync, operationsFileOf, saveOperationState } from "../skills/vespi/core/operation-state.mjs";
import { buildTaskMethod, renderCommission } from "../skills/vespi/core/task-method.mjs";
import { SPARK_MAX_WORDS, sparkProblem } from "../skills/vespi/core/spark.mjs";
import { readOperation } from "../skills/vespi/core/vespi.mjs";

async function conEncargo(t) {
  const { root, id } = await conOperacion(t);
  const spec = { role: "worker", question: "Preparar informe", scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura local", output: { path: join(root, "informe.md") }, timeoutMs: 600_000, nextCheckAt: futuro() };
  assert.equal(run(["plan", ...opcion(root, id), "--json", j(spec)]).json.task, "t1");
  return { root, id };
}

test("una carta guardada de una fuente que el kit ya no trae se rinde igual", async (t) => {
  const { root, id } = await conEncargo(t);
  const operacion = await readOperation({ root, id });
  const conCarta = { ...operacion, perturbations: [{ id: "x", task_id: "t1", card: { id: "eno-13", fuente: "Eno", texto: "¿Cuánto es demasiado?", total: 93 } }] };
  assert.match(taskPrompt(conCarta, "t1").prompt, /"¿Cuánto es demasiado\?" — Fuente: Eno\. Total disponibles: 93\./);
});

/** Un encargo ya lanzado, con su entrega escrita. */
async function conEntrega(t, nombre = "informe.md", cuerpo = "Entrega\n") {
  const { root, id } = await conOperacion(t);
  const salida = join(root, nombre);
  run(["plan", ...opcion(root, id), "--json", j({ role: "worker", question: "Preparar", scope: "archivo temporal", done_criterion: "presente", proof: "lectura", output: { path: salida }, timeoutMs: 600_000, nextCheckAt: futuro() })]);
  assert.equal(run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j({ externalExecutor: "operador", launchEvidence: "registro" })]).json.task.state, "running");
  await writeFile(salida, cuerpo);
  return { root, id, recibir: (carga = {}) => run(["receive", ...opcion(root, id), "--task", "t1", "--json", j(carga)]) };
}

test("un informe con marca de orden de bytes se recibe, también si es JSON, y queda anotado; lo dañado se sigue rechazando", async (t) => {
  for (const [nombre, cuerpo, bom] of [["bom.md", "\uFEFFtexto\n", true], ["bom.json", "\uFEFF{\"a\":1}\n", true], ["sin.md", "texto\n", undefined]]) {
    const { task } = (await conEntrega(t, nombre, cuerpo)).recibir().json;
    assert.equal(task.state, "received", nombre); assert.equal(task.received.bom, bom, nombre);
  }
  const { task } = (await conEntrega(t, "roto.json", "\uFEFF{\"a\":\n")).recibir().json;
  assert.deepEqual([task.state, task.delivery_failure.rule], ["blocked", "json"]);
});

test("con archivo de encargo, prompt entrega también la frase para lanzar por terminal, con su ruta completa", async (t) => {
  const { root, id } = await conOperacion(t);
  const spec = { role: "worker", question: "Preparar", scope: "x", done_criterion: "presente", proof: "lectura", output: { path: "informe.md" }, commission_path: "encargos/uno.md", timeoutMs: 600_000, nextCheckAt: futuro() };
  assert.equal(run(["plan", ...opcion(root, id), "--json", j(spec)]).code, 0);
  const sinArchivo = run(["prompt", ...opcion(root, id), "--task", "t1"]);
  assert.equal(sinArchivo.json.launchable, false); assert.match(sinArchivo.json.launch_blocked_by, /encargos\/uno\.md no existe/);
  await mkdir(join(root, "encargos"), { recursive: true }); await writeFile(join(root, "encargos", "uno.md"), "Preparar\n");
  const r = run(["prompt", ...opcion(root, id), "--task", "t1"]);
  assert.equal(r.code, 0, r.out + r.err); assert.equal(r.json.launchable, true);
  assert.ok(r.json.terminal_prompt.includes(join(root, "encargos", "uno.md")), r.json.terminal_prompt);
});

const palabras = (n) => Array.from({ length: n }, (_, i) => `p${i}`).join(" ");

test("receive guarda la chispa de salida, y la conserva cuando la operación termina", async (t) => {
  const { root, id, recibir } = await conEntrega(t);
  const { task } = recibir({ spark: `  ${palabras(20)}\n` }).json;
  assert.deepEqual({ text: task.spark.text, words: task.spark.words }, { text: palabras(20), words: 20 });
  assert.ok(Date.parse(task.spark.at) <= Date.now());
  run(["cancel", ...opcion(root, id), "--json", j({ by: "Andres", words: "ya no va" })]);
  assert.equal(loadOperationStateSync(root, id).task_reviews[0].spark.text, palabras(20));
});

test("una chispa de veintiuna palabras, vacía, con pictogramas o que no es texto se rechaza, y la tarea sigue corriendo", async (t) => {
  const { root, id, recibir } = await conEntrega(t);
  const antes = bytesDeOperaciones(root);
  for (const [spark, error] of [[palabras(21), /21 words.*20/], [" ", /empty/], ["una \u{1F337} idea", /pictograph/], [7, /empty/]]) {
    const r = recibir({ spark });
    assert.equal(r.code, 1, String(spark)); assert.match(r.json.error, error);
  }
  assert.deepEqual(bytesDeOperaciones(root), antes);
  assert.equal(loadOperationStateSync(root, id).tasks[0].state, "running");
  const { task } = recibir().json;
  assert.equal(task.state, "received", "sin chispa la entrega se recibe igual"); assert.equal(task.spark, undefined);
  assert.equal(SPARK_MAX_WORDS, 20); assert.equal(sparkProblem("una idea"), null);
});

test("el encargo nuevo pide la chispa; el de una tarea planificada antes no cambia", async (t) => {
  const { root, id } = await conEncargo(t);
  const operacion = await readOperation({ root, id });
  const nuevo = taskPrompt(operacion, "t1").prompt;
  assert.match(nuevo, /^Exit spark: .*20 words.*$/m);
  const { spark_requested: pedida, ...anterior } = operacion.tasks[0];
  assert.equal(pedida, true);
  const viejo = taskPrompt({ ...operacion, tasks: [anterior] }, "t1").prompt;
  assert.equal(viejo, nuevo.replace(/^Exit spark: .*\n/m, ""));
});

test("review funciona sin declarar una herramienta del host y lo deja dicho; si se declara, queda anotado quién lo dijo", async (t) => {
  const revision = { reviewer: "revisor/sesion-nueva", verdict: "accepted", checked: ["scope", "sources", "risks"], notes: "con dos notas" };
  for (const [carga, ruta] of [
    [revision, null],
    [{ ...revision, advisorRoute: { available: false, tool: "decide", observedBy: "coordinador" } }, null],
    [{ ...revision, advisorRoute: { available: true, tool: "decide", observedBy: "coordinador" } }, { tool: "decide", observed_by: "coordinador", source: "coordinator-attestation" }],
  ]) {
    const { root, id, recibir } = await conEntrega(t);
    recibir();
    const r = run(["review", ...opcion(root, id), "--task", "t1", "--json", j(carga)]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json.task.state, "reviewed");
    assert.deepEqual(r.json.task.review.advisor_route, ruta);
  }
});

test("review sigue exigiendo un revisor distinto del ejecutor, los tres cotejos, un veredicto y las notas de un rechazo", async (t) => {
  const { root, id, recibir } = await conEntrega(t);
  recibir();
  const antes = bytesDeOperaciones(root); const bien = { reviewer: "otro", verdict: "accepted", checked: ["scope", "sources", "risks"] };
  for (const [cambio, error] of [[{ reviewer: "Operador" }, /independent/], [{ reviewer: "" }, /reviewer/], [{ checked: ["scope"] }, /sources, risks/], [{ verdict: "ok" }, /verdict/], [{ verdict: "rejected" }, /notes/]]) {
    const r = run(["review", ...opcion(root, id), "--task", "t1", "--json", j({ ...bien, ...cambio })]);
    assert.equal(r.code, 1); assert.match(r.json.error, error);
  }
  assert.deepEqual(bytesDeOperaciones(root), antes, "un rechazo por la forma de la revisión no bloquea la tarea");
});

test("la fachada de Vespi carga y ya no exporta blockReviewTask", async () => {
  const fachada = await import("../skills/vespi/core/vespi.mjs");
  assert.equal("blockReviewTask" in fachada, false); assert.equal(typeof fachada.reviewTask, "function");
});

// --- lanzar y consultar -------------------------------------------------------

test("la carta se saca al planificar, y pedir el encargo no escribe ni cambia su huella", async (t) => {
  const { root, id } = await conEncargo(t);
  assert.equal(loadOperationStateSync(root, id).perturbations[0].task_id, "t1");
  const antes = bytesDeOperaciones(root); const pedir = () => run(["prompt", ...opcion(root, id), "--task", "t1"]).json;
  const [a, b] = [pedir(), pedir()];
  assert.deepEqual(bytesDeOperaciones(root), antes); assert.equal(a.prompt_sha256, b.prompt_sha256);
  const cerrojo = `${operationsFileOf(root)}.lock`; await writeFile(cerrojo, "{}"); const sinEsperar = pedir(); assert.equal(await readFile(cerrojo, "utf8"), "{}", "no lo tomó ni lo retiró por viejo"); await rm(cerrojo);
  assert.equal(sinEsperar?.prompt_sha256, a.prompt_sha256, "leer el encargo no espera a quien está escribiendo");
  assert.match(a.commission, /^Task card:$/m); assert.deepEqual([a.launchable, a.launch_blocked_by], [true, null]);
});

test("una tarea guardada sin carta rinde su encargo sin ella y sin escribir", async (t) => {
  const { root, id } = await conEncargo(t);
  await saveOperationState(root, { ...loadOperationStateSync(root, id), perturbations: [] });
  const antes = bytesDeOperaciones(root); const r = run(["prompt", ...opcion(root, id), "--task", "t1"]);
  assert.equal(r.code, 0, r.err); assert.doesNotMatch(r.json.prompt, /Task card:/); assert.deepEqual(bytesDeOperaciones(root), antes);
});

test("en pausa el encargo se lee igual y dice que hay que reanudar; nada se lanza y la operación sigue en pausa", async (t) => {
  const { root, id } = await conEncargo(t); const op = opcion(root, id); const huella = run(["prompt", ...op, "--task", "t1"]).json.prompt_sha256;
  run(["pause", ...op, "--json", j({ note: "la detuvo la dueña" })]); const antes = bytesDeOperaciones(root);
  const r = run(["prompt", ...op, "--task", "t1"]);
  assert.equal(r.code, 0, r.err); assert.deepEqual([r.json.prompt_sha256, r.json.launchable], [huella, false]); assert.match(r.json.launch_blocked_by, /paused.*operation resume/);
  for (const [sub, carga] of [["dispatch", { externalExecutor: "e", launchEvidence: "visto" }], ["confirm-delivery", {}]]) {
    const l = run([sub, ...op, "--task", "t1", "--json", j(carga)]); assert.equal(l.code, 1, sub); assert.match(l.json.error, /paused.*operation resume/);
  }
  assert.deepEqual(bytesDeOperaciones(root), antes);
  run(["resume", ...op]); assert.equal(run(["prompt", ...op, "--task", "t1"]).json.launchable, true);
});

test("una tarea solo registrada como lanzada todavía se puede lanzar; una vista en marcha o cancelada, no", async (t) => {
  const { root, id } = await conEncargo(t); const op = [...opcion(root, id), "--task", "t1"];
  run(["dispatch", ...op, "--json", j({ externalExecutor: "e", launchEvidence: "visto" })]);
  assert.equal(run(["prompt", ...op]).json.launchable, true); assert.equal(run(["dispatch", ...op, "--json", j({ externalExecutor: "otro", launchEvidence: "visto" })]).code, 1, "registrarla dos veces, no");
  const file = operationsFileOf(root); await writeFile(file, (await readFile(file, "utf8")).replace(/^<!-- vespi:sello .*-->\r?\n/gm, "").replace(/\s*"external": true,\s*"declared": true,/, "")); // como si la hubiera visto salir un host
  const r = run(["prompt", ...op]).json; assert.equal(r.launchable, false); assert.match(r.launch_blocked_by, /already running/);
  run(["cancel", ...op, "--json", j({ by: "Andrea", reason: "sobra" })]);
  const c = run(["prompt", ...op]); assert.equal(c.code, 1); assert.match(c.json.error, /cancelled/);
});

test("una segunda pasada nombra de cuál es relanzamiento, y tiene que existir", async (t) => {
  const { root, id } = await conEncargo(t); const plan = (relaunch_of) => run(["plan", ...opcion(root, id), "--json", j({ role: "worker", question: "Otra vez", scope: "x", done_criterion: "x", proof: "x", output: { path: join(root, "dos.md") }, timeoutMs: 600_000, nextCheckAt: futuro(), relaunch_of })]);
  assert.equal(plan("t99").code, 1); assert.equal(plan("t1").json.taskRecord.relaunch_of, "t1");
});

for (const [rol, propio, linea] of [["daimon", { sources: ["https://example.test/norma"] }, /^Must declare: evidence, limits$/m], ["advisor", { context: "dos caminos y su costo" }, /^Context: dos caminos y su costo$/m]]) {
  test(`una tarea ${rol} rinde un encargo lanzable y llega a recibida`, async (t) => {
    const { root, id } = await conOperacion(t); const op = opcion(root, id); const salida = join(root, `${rol}.md`);
    assert.equal(run(["plan", ...op, "--json", j({ role: rol, question: "¿Qué dicen?", output: { path: salida }, timeoutMs: 600_000, nextCheckAt: futuro(), ...propio })]).code, 0);
    const p = run(["prompt", ...op, "--task", "t1"]); assert.equal(p.code, 0, p.err); assert.equal(p.json.launchable, true);
    assert.match(p.json.commission, new RegExp(`^Role: ${rol}$`, "m")); assert.match(p.json.commission, linea); assert.doesNotMatch(p.json.commission, /Task card:/);
    assert.match(p.json.worker_reference, new RegExp(`^@lore-task ${id} t1 sha256:[0-9a-f]{64}$`));
    assert.equal(run(["dispatch", ...op, "--task", "t1", "--json", j({ externalExecutor: "lector", launchEvidence: "herramienta de agentes" })]).json.task.state, "running");
    await writeFile(salida, "informe\n"); assert.equal(run(["receive", ...op, "--task", "t1"]).json.task.state, "received");
  });
}

test("el encargo de un trabajador no lleva las líneas propias de los otros roles, aunque la tarea las traiga", () => {
  const pkg = (role) => buildTaskMethod({ operation: { id: "op-a" }, task: { id: "t1", role, context: "secreto", must_declare: ["limits"] }, methodText: "m" });
  assert.doesNotMatch(renderCommission(pkg("worker")), /Context:|Must declare:/); assert.match(renderCommission(pkg("advisor")), /Context: secreto\nMust declare: limits/);
});
