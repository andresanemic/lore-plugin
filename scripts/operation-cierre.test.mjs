// El cierre de una operación con tareas canceladas o archivadas, y el archivo de una operación terminada.
import "../bench/temporal-propio.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { logHook } from "../hooks/hook-log.mjs";
import { bytesDeOperaciones, conOperacion, futuro, j, opcion, operacionCancelada, operacionCerrada, planificar, run, tareaRevisada } from "../bench/operation-cli-fixture.mjs";
import { proofAt } from "../bench/verification-fixture.mjs";
import * as coordinador from "../skills/vespi/core/coordinator.mjs";
import { archivedTaskStates, loadArchivedTasks } from "../skills/vespi/core/operation-archive.mjs";
import { closureCount } from "../skills/vespi/core/closure-count.mjs";
import { listOperationIds, loadOperationStateSync, operationsFileOf, saveOperationState } from "../skills/vespi/core/operation-state.mjs";
import { readOperation } from "../skills/vespi/core/vespi.mjs";

// --- el cierre ------------------------------------------------------------

const cierre = (by) => ({ verification: { verified: true, by, observed: true } });
async function lista(t) {
  const { root, id } = await conOperacion(t);
  const { output } = await tareaRevisada(root, id);
  run(["verify", ...opcion(root, id), "--task", "t1", "--json", j({ verifier: "coordinador", observed: true, evidence: proofAt(root, id) })]);
  assert.equal(run(["integrate", ...opcion(root, id), "--task", "t1", "--json", j({ destination: output })]).code, 0);
  return { root, id };
}

test("con una tarea integrada y otra cancelada con motivo, close funciona y nombra la que no se cubrió", async (t) => {
  const { root, id } = await lista(t);
  planificar(root, id);
  assert.match(run(["close", ...opcion(root, id), "--json", j(cierre("Andres"))]).json.error, /t2 \(proposed\)/);
  run(["cancel", ...opcion(root, id), "--task", "t2", "--json", j({ reason: "reemplazada" })]);
  const r = run(["close", ...opcion(root, id), "--json", j(cierre("Andres"))]);
  assert.equal(r.code, 0, r.err); assert.equal(r.json.state, "closed");
  assert.ok(loadOperationStateSync(root, id).verification.notCovered.includes("task:t2"));
});

test("close con la operación en pausa dice que primero se reanuda, y nada cambia", async (t) => {
  const { root, id } = await lista(t);
  run(["pause", ...opcion(root, id), "--json", j({ note: "pausa" })]);
  const antes = bytesDeOperaciones(root);
  assert.match(run(["close", ...opcion(root, id), "--json", j(cierre("Andres"))]).json.error, /paused.*operation resume/);
  assert.deepEqual(bytesDeOperaciones(root), antes);
  run(["resume", ...opcion(root, id)]);
  assert.equal(run(["close", ...opcion(root, id), "--json", j(cierre("Andres"))]).json.state, "closed");
});

test("close rechaza a quien ejecutó una tarea integrada, aunque cambie las mayúsculas", async (t) => {
  const { root, id } = await lista(t);
  for (const by of ["operador", " Operador "]) {
    const r = run(["close", ...opcion(root, id), "--json", j(cierre(by))]);
    assert.equal(r.code, 1, by); assert.match(r.json.error, /independent.*t1/);
  }
  assert.equal(run(["close", ...opcion(root, id), "--json", j(cierre("Andres"))]).json.state, "closed");
});

// --- archivar -------------------------------------------------------------

/** t1 integrada por el ciclo real; t2 y t3 recibidas y archivadas sin revisar. */
async function conArchivadas(t) {
  const { root, id } = await lista(t);
  for (const n of [2, 3]) {
    const output = join(root, `entrega-${n}.md`);
    const { task } = run(["plan", ...opcion(root, id), "--json", j({ role: "worker", question: `Preparar ${n}`, scope: "archivo temporal", done_criterion: "presente", proof: "lectura local", output: { path: output }, timeoutMs: 600_000, nextCheckAt: futuro() })]).json;
    run(["dispatch", ...opcion(root, id), "--task", task, "--json", j({ hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "registro sintetico" })]);
    await writeFile(output, "Entrega sintetica\n");
    assert.equal(run(["receive", ...opcion(root, id), "--task", task]).json.task.state, "received");
  }
  const r = run(["compact", ...opcion(root, id), "--json", j({ apply: true, includeReceived: true })]);
  assert.deepEqual(r.json.moved, ["t2", "t3"], r.err);
  return { root, id, archivo: join(dirname(operationsFileOf(root)), r.json.archive.file), relativo: r.json.archive.file };
}
const cerrarYVer = (root, id) => {
  const r = run(["close", ...opcion(root, id), "--json", j(cierre("Andres"))]);
  assert.equal(r.json.state, "closed", r.err);
  return loadOperationStateSync(root, id).verification;
};
/** Una versión anterior no guardaba el estado de cada archivada en el manifiesto. */
const quitarEstados = (root) => { const file = operationsFileOf(root); writeFileSync(file, readFileSync(file, "utf8").replace(/^<!-- vespi:sello .*-->\r?\n/gm, "").replace(/,\s*"states": \{[^}]*\}/, "")); };

test("archivar entregas sin revisar y cerrar da un cierre parcial que las nombra, con o sin estados en el manifiesto", async (t) => {
  for (const anterior of [false, true]) {
    const { root, id } = await conArchivadas(t);
    if (anterior) { quitarEstados(root); assert.equal(loadOperationStateSync(root, id).archived_tasks.files[0].states, undefined); }
    else assert.deepEqual(loadOperationStateSync(root, id).archived_tasks.files[0].states, { t2: "received", t3: "received" });
    const v = cerrarYVer(root, id);
    assert.equal(v.completion, "partial");
    assert.deepEqual([...v.notCovered].sort(), ["archived-task:t2:received", "archived-task:t3:received", "final-outputs:undeclared"]);
    assert.match(readFileSync(operationsFileOf(root), "utf8"), /parcial observada/);
  }
});

test("un archivo de tareas borrado o cambiado se nombra como no cubierto, con lo que el manifiesto todavía sabe", async (t) => {
  for (const [romper, conEstados] of [[(f) => rmSync(f), true], [(f) => appendFileSync(f, " "), true], [(f) => rmSync(f), false]]) {
    const { root, id, archivo, relativo } = await conArchivadas(t);
    romper(archivo);
    if (!conEstados) quitarEstados(root);
    const v = cerrarYVer(root, id);
    assert.ok(v.notCovered.includes(`archived-file:${relativo}:unreadable`), v.notCovered.join());
    assert.equal(v.notCovered.includes("archived-task:t2:received"), conEstados);
  }
});

test("quien cierra sin pasar por la CLI y no carga lo archivado no lo esconde", async (t) => {
  const { root, id, relativo } = await conArchivadas(t);
  const v = coordinador.closeOperation(await readOperation({ root, id }), { ...cierre("Andres"), root }).verification;
  assert.ok(v.notCovered.includes(`archived-file:${relativo}:unreadable`) && v.notCovered.includes("archived-task:t2:received"));
});

test("lo archivado se carga entero y con la huella comprobada", async (t) => {
  const { root, id, archivo } = await conArchivadas(t);
  const cargar = () => loadArchivedTasks(operationsFileOf(root), loadOperationStateSync(root, id));
  const [entrada] = cargar();
  assert.deepEqual(entrada.tasks.map((x) => [x.id, x.state, x.executor.by, x.received.sha256.length]), [["t2", "received", "operador", 64], ["t3", "received", "operador", 64]]);
  assert.deepEqual(archivedTaskStates([entrada]), [{ id: "t2", state: "received" }, { id: "t3", state: "received" }]);
  appendFileSync(archivo, " ");
  const [rota] = cargar();
  assert.deepEqual([rota.unreadable, rota.reason, rota.states, rota.tasks], [true, "sha256", { t2: "received", t3: "received" }, undefined]);
  rmSync(archivo);
  assert.equal(cargar()[0].reason, "missing");
});

test("una operación terminada se archiva entera, con huella, y pedirla dice dónde quedó", async (t) => {
  for (const [armar, estado] of [[operacionCerrada, "cerrada"], [operacionCancelada, "cancelada"]]) {
    const { root, id } = await armar(t);
    const antes = loadOperationStateSync(root, id); const texto = readFileSync(operationsFileOf(root), "utf8");
    const mirar = run(["compact", ...opcion(root, id)]);
    assert.deepEqual([mirar.json.applied, mirar.json.operation], [false, id]);
    assert.equal(readFileSync(operationsFileOf(root), "utf8"), texto, "sin apply no se mueve nada");
    const r = run(["compact", ...opcion(root, id), "--json", j({ apply: true })]);
    assert.equal(r.code, 0, r.err);
    const guardado = readFileSync(join(dirname(operationsFileOf(root)), r.json.archive.file), "utf8");
    assert.equal(createHash("sha256").update(guardado).digest("hex"), r.json.archive.sha256);
    assert.deepEqual(JSON.parse(guardado).artifact, antes);
    assert.deepEqual(listOperationIds(root), []);
    assert.ok(readFileSync(operationsFileOf(root), "utf8").includes(`- ${id} — ${estado} — archivo ${r.json.archive.file} — sha256 ${r.json.archive.sha256}`));
    for (const sub of ["status", "compact"]) {
      const pedida = run([sub, ...opcion(root, id)]);
      assert.equal(pedida.code, 1); assert.ok(pedida.json.error.includes(r.json.archive.file) && pedida.json.error.includes(estado), pedida.json.error);
    }
  }
});

test("si el archivo de la operación no se puede escribir o ya hay otro distinto, el bloque sigue en su lugar; si es el mismo, se termina", async (t) => {
  const { root, id } = await operacionCerrada(t);
  const carpeta = join(dirname(operationsFileOf(root)), "FASES-archivo"); const antes = bytesDeOperaciones(root);
  writeFileSync(carpeta, "un archivo donde va la carpeta");
  assert.equal(run(["compact", ...opcion(root, id), "--json", j({ apply: true })]).code, 1);
  assert.deepEqual(bytesDeOperaciones(root), antes);
  rmSync(carpeta);
  const bien = run(["compact", ...opcion(root, id), "--json", j({ apply: true })]).json.archive;
  const archivo = join(root, bien.file); const guardado = readFileSync(archivo, "utf8");
  // Un corte entre guardar el archivo y quitar el bloque: están los dos.
  writeFileSync(operationsFileOf(root), antes);
  writeFileSync(archivo, "otra cosa");
  assert.match(run(["compact", ...opcion(root, id), "--json", j({ apply: true })]).json.error, /already exists/);
  assert.deepEqual(bytesDeOperaciones(root), antes);
  writeFileSync(archivo, guardado);
  assert.deepEqual(run(["compact", ...opcion(root, id), "--json", j({ apply: true })]).json.archive, bien);
  assert.deepEqual(listOperationIds(root), []);
});

test("archivar una tarea no borra quién la hizo: su ejecutor no puede certificar el cierre", async (t) => {
  const { root, id } = await conOperacion(t);
  for (const [n, by] of [[1, "primero"], [2, "segundo"]]) {
    const output = join(root, `parte-${n}.md`); const en = (sub, carga) => { const r = run([sub, ...opcion(root, id), ...(sub === "plan" ? [] : ["--task", `t${n}`]), "--json", j(carga)]); assert.equal(r.code, 0, r.err); };
    en("plan", { role: "worker", question: `Parte ${n}`, scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura local", output: { path: output }, timeoutMs: 600_000, nextCheckAt: futuro() });
    en("dispatch", { externalExecutor: by, launchEvidence: "registro sintetico" });
    await writeFile(output, "Entrega sintetica\n");
    en("receive", {});
    en("review", { verdict: "accepted", reviewer: "revisor/sesion-nueva", advisorRoute: { available: true, tool: "decide", observedBy: "coordinador" }, checked: ["scope", "sources", "risks"], notes: "ok" });
    en("verify", { verifier: "coordinador", observed: true, evidence: proofAt(root, id, `t${n}`) });
    en("integrate", { destination: output });
  }
  assert.deepEqual(run(["compact", ...opcion(root, id), "--json", j({ apply: true })]).json.moved, ["t1"]);
  for (const [by, tarea] of [["primero", "t1"], ["segundo", "t2"]]) assert.match(run(["close", ...opcion(root, id), "--json", j(cierre(by))]).json.error, new RegExp(`independent.*${tarea}`), by);
  assert.equal(run(["close", ...opcion(root, id), "--json", j(cierre("Andres"))]).json.state, "closed");
});

// --- el conteo ----------------------------------------------------------------

const cierra = { verification: { verified: true, observed: true, by: "Andrea" } };
// Dos tareas de trabajador por la CLI, integradas; t1 con chispa, fichas y hallazgos, y archivada por `compact`.
async function contada(t) {
  const { root, id } = await conOperacion(t);
  for (const n of [1, 2]) {
    const salida = join(root, `parte-${n}.md`); const en = (sub, carga) => { const r = run([sub, ...opcion(root, id), ...(sub === "plan" ? [] : ["--task", `t${n}`]), "--json", j(carga)]); assert.equal(r.code, 0, r.err); return r.json; };
    en("plan", { role: "worker", kind: "write", question: `Parte ${n}`, scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura local", output: { path: salida }, timeoutMs: 600_000, nextCheckAt: futuro() });
    en("prompt", {}); en("dispatch", { externalExecutor: "operador", launchEvidence: "registro sintetico" }); writeFileSync(salida, `Parte ${n}\n`);
    en("receive", n === 1 ? { spark: "la fuente se contradice sola", usage: { tokens: 97_000 } } : {});
    en("review", { verdict: "accepted", reviewer: "revisora", checked: ["scope", "sources", "risks"], notes: "ok", ...(n === 1 ? { findings: 3, usage: { tokens: 1_200 } } : {}) });
    en("verify", { verifier: "coordinador", observed: true, evidence: proofAt(root, id, `t${n}`) }); en("integrate", { destination: salida });
  }
  assert.deepEqual(loadOperationStateSync(root, id).perturbations.map((p) => p.task_id), ["t1", "t2"], "planificar deja su carta");
  assert.deepEqual(run(["compact", ...opcion(root, id), "--json", j({ apply: true })]).json.moved, ["t1"]);
  return { root, id, contar: () => run(["count", ...opcion(root, id)]).json.count, cerrar: (mas = {}) => run(["close", ...opcion(root, id), "--json", j({ ...cierra, ...mas })]) };
}

test("count muestra costo y resultado por tarea, también de las archivadas, marca lo declarado y no escribe", async (t) => {
  const { root, contar } = await contada(t); const antes = bytesDeOperaciones(root); const c = contar();
  assert.deepEqual(c.tasks.map((x) => [x.id, x.kind, x.executor, x.tokens, x.archived]), [["t1", "write", "operador", 97_000, true], ["t2", "write", "operador", null, false]]);
  for (const { minutes } of c.tasks) assert.equal(typeof minutes, "number");
  assert.deepEqual(c.reviews, [{ task: "t1", by: "revisora", verdict: "accepted", findings: 3, tokens: 1_200 }, { task: "t2", by: "revisora", verdict: "accepted", findings: null, tokens: null }]);
  assert.deepEqual(c.verifications.map((x) => [x.task, x.adapter, x.passed]), [["t1", "node-test", true], ["t2", "node-test", true]]);
  assert.deepEqual(c.declared, ["tokens", "findings"]); assert.equal(c.hooks, null); assert.match(c.not_observed.hooks, /registro del kit no tiene líneas/); assert.match(c.not_observed.mandatory_reads, /caracteres/);
  assert.deepEqual(bytesDeOperaciones(root), antes);
});

test("el conteo es el mismo después de cerrar, y no depende de que el archivo de tareas siga ahí", async (t) => {
  const { root, id, contar, cerrar } = await contada(t); const vivo = contar();
  assert.equal(cerrar().json.state, "closed"); assert.ok(Array.isArray(loadOperationStateSync(root, id).task_reviews));
  assert.deepEqual(loadOperationStateSync(root, id).verification.closure.proofs.map((p) => [p.adapter, p.verifier_observed]), [["node-test", false], ["node-test", false]], "una prueba de node no vio a quien verificó");
  assert.deepEqual(contar(), vivo);
  rmSync(join(dirname(operationsFileOf(root)), "FASES-archivo"), { recursive: true }); assert.deepEqual(contar(), vivo);
});

test("al cerrar, lo no nombrado queda no observado y lo nombrado, con su valor", async (t) => {
  const { root, id, cerrar } = await contada(t); const carta = `${id}-t2-card`; const antes = bytesDeOperaciones(root);
  for (const [efectos, error] of [[[{ ref: "spark:t1", changed: true }], /which one/], [[{ ref: "spark:t9", changed: false }], /does not have; it has: .*spark:t1/], [[{ ref: carta }], /true or false/], [[{ ref: carta, changed: false }, { ref: carta, changed: false }], /twice/], [{}, /must be a list/]]) {
    const r = cerrar({ perturbation_effects: efectos }); assert.equal(r.code, 1); assert.match(r.json.error, error);
  }
  assert.deepEqual(bytesDeOperaciones(root), antes);
  const r = cerrar({ perturbation_effects: [{ ref: "spark:t1", changed: true, decision: "se partió la tarea 3 en dos" }, { ref: carta, changed: false }] });
  assert.equal(r.json.state, "closed", r.err);
  const p = loadOperationStateSync(root, id).verification.closure.perturbations;
  assert.deepEqual(p.map((x) => [x.of, x.task, x.effect, x.decision]), [["card", "t1", "not_observed", null], ["card", "t2", "unchanged", null], ["spark", "t1", "changed", "se partió la tarea 3 en dos"]]);
  assert.ok(p.every((x) => x.text)); assert.deepEqual(r.json.perturbations.map((x) => x.effect), ["not_observed", "unchanged", "changed"]);
});

test("una carta ya arbitrada se traduce sola, y el cierre no la contradice", () => {
  const con = (classification) => ({ tasks: [], perturbations: [{ id: "c1", card: { texto: "x" }, classification, decision_after: "la otra" }] });
  for (const [clase, efecto] of [["germen", "changed"], ["neutral", "unchanged"], ["ruido", "unchanged"], [null, "not_observed"]]) assert.equal(closureCount(con(clase)).perturbations[0].effect, efecto);
  assert.equal(closureCount(con("germen")).perturbations[0].decision, "la otra");
  assert.throws(() => closureCount(con("germen"), { effects: [{ ref: "c1", changed: false }] }), /already arbitrated as changed/);
});

test("sin el archivo de tareas, el conteo lo dice y no inventa la tarea", async (t) => {
  const { root, contar } = await contada(t); rmSync(join(dirname(operationsFileOf(root)), "FASES-archivo"), { recursive: true });
  const c = contar(); assert.match(c.archived_unreadable[0], /FASES-archivo/); assert.deepEqual(c.tasks.map((x) => x.id), ["t2"]);
});

test("cancelar guarda el conteo de lo que se hizo; una terminada sin conteo lo dice", async (t) => {
  const { root, id, contar } = await contada(t); const vivo = contar();
  assert.equal(run(["cancel", ...opcion(root, id), "--json", j({ by: "Andrea", words: "ya no va" })]).json.state, "cancelled"); assert.deepEqual(contar(), vivo);
  const { cancellation: { count, ...cancellation }, ...guardada } = loadOperationStateSync(root, id); await saveOperationState(root, { ...guardada, cancellation });
  const r = run(["count", ...opcion(root, id)]).json; assert.equal(r.count, null); assert.match(r.note, /terminó antes/);
});

test("reabrir una tarea suma sus costos y conserva la revisión anterior", async (t) => {
  const { root, id } = await conOperacion(t); const { task } = await tareaRevisada(root, id); const en = (sub, carga) => { const r = run([sub, ...opcion(root, id), "--task", task, "--json", j(carga)]); assert.equal(r.code, 0, r.err); };
  en("reopen", { by: "Andrea", reason: "faltó un caso" }); en("receive", { usage: { tokens: 10 } });
  en("review", { verdict: "changes_requested", reviewer: "revisora", checked: ["scope", "sources", "risks"], notes: "uno", findings: 1 }); en("receive", { usage: { tokens: 5 } });
  const { count } = run(["count", ...opcion(root, id)]).json;
  assert.equal(count.tasks[0].tokens, 15); assert.deepEqual(count.reviews.map((x) => [x.verdict, x.findings]), [["accepted", null], ["changes_requested", 1]]);
  for (const mal of [{ usage: { tokens: -1 } }, { usage: { tokens: 1, precio: 2 } }]) assert.match(run(["receive", ...opcion(root, id), "--task", task, "--json", j(mal)]).json.error, /usage takes only tokens/);
});

// --- lo que hicieron los hooks --------------------------------------------------

/** Una operación con su registro de hooks aparte, y líneas escritas en él. */
async function conRegistro(t) {
  const { root, id } = await conOperacion(t); const env = { LORE_HOOK_LOG_DIR: join(root, "registro") };
  const anota = (result, mas = {}) => logHook({ hook: "delegation-guard.mjs", event: "PreToolUse", root, result, ms: 10, ...mas }, env);
  const cli = (sub, carga) => { const r = run([sub, ...opcion(root, id), ...(carga ? ["--json", j(carga)] : [])], { env }); assert.equal(r.code, 0, r.out + r.err); return r.json; };
  const lineas = (cambia) => { const archivo = join(env.LORE_HOOK_LOG_DIR, "hooks.jsonl"); writeFileSync(archivo, `${cambia(readFileSync(archivo, "utf8").trim().split("\n").map(JSON.parse)).map(j).join("\n")}\n`); };
  return { root, id, env, anota, cli, lineas };
}

test("count trae lo que el registro de hooks guardó para esta operación, y nada de otra raíz", async (t) => {
  const { root, anota, cli } = await conRegistro(t);
  anota("negó", { cause: "falta un encargo", ms: 12 }); anota("calló", { ms: 8 }); // Un proyecto anidado con su contrato es otra raíz; una subcarpeta de este, no.
  for (const [rel, texto] of [["otra/CLAUDE.md", "<!-- lore:always-on -->\n- `lore/index.md`\n<!-- /lore:always-on -->\n"], ["otra/lore/index.md", "# I\n"], ["src/a.mjs", ""]]) { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), texto); }
  anota("negó", { root: join(root, "otra"), cause: "ajena" }); anota("preguntó", { root: join(root, "src"), hook: "sub.mjs", ms: 1 }); anota("bloqueó", { hook: "otro.mjs", ms: null });
  const { hooks, not_observed } = cli("count").count;
  assert.deepEqual(hooks.by_hook.map((h) => [h.hook, h.runs, h.results, h.ms, h.caught.map((x) => [x.result, x.cause])]),
    [["delegation-guard.mjs", 2, { "negó": 1, "calló": 1 }, 20, [["negó", "falta un encargo"]]], ["sub.mjs", 1, { "preguntó": 1 }, 1, [["preguntó", null]]], ["otro.mjs", 1, { "bloqueó": 1 }, null, [["bloqueó", null]]]]);
  assert.equal(hooks.window.lines, 4); assert.equal(not_observed.hooks, null); assert.match(not_observed.mandatory_reads, /caracteres/);
});

test("sin líneas de esta raíz, el conteo dice que no se observó y no trae ceros", async (t) => {
  const { root, anota, cli } = await conRegistro(t);
  mkdirSync(join(root, "otra", "lore"), { recursive: true }); writeFileSync(join(root, "otra", "CLAUDE.md"), "<!-- lore:always-on -->\n- `lore/index.md`\n<!-- /lore:always-on -->\n"); writeFileSync(join(root, "otra", "lore", "index.md"), "# I\n");
  for (const escribe of [() => {}, () => anota("negó", { root: join(root, "otra") })]) { escribe(); const c = cli("count").count; assert.equal(c.hooks, null); assert.match(c.not_observed.hooks, /registro del kit/); }
});

test("lo anterior a la apertura no cuenta, y un registro que empieza después se declara incompleto", async (t) => {
  const { anota, cli, lineas } = await conRegistro(t); anota("calló"); anota("negó");
  assert.equal(cli("count").count.hooks.window.complete, false);
  lineas(([una, ...resto]) => [{ ...una, at: "2020-01-01T00:00:00.000Z" }, ...resto]);
  const { hooks } = cli("count").count; assert.equal(hooks.window.complete, true); assert.deepEqual(hooks.by_hook[0].results, { "negó": 1 });
});

test("lo que el registro decía al terminar queda en el bloque aunque después se borre, y las negativas guardadas tienen tope", async (t) => {
  const { env, anota, cli } = await conRegistro(t); for (let i = 0; i < 25; i += 1) anota("negó", { cause: `causa ${i}` });
  cli("cancel", { by: "Andrea", words: "ya no va" }); rmSync(env.LORE_HOOK_LOG_DIR, { recursive: true });
  const [uno] = cli("count").count.hooks.by_hook;
  assert.equal(uno.results["negó"], 25); assert.equal(uno.caught.length, 20); assert.equal(uno.caught.at(-1).cause, "causa 24");
});

test("cerrar también guarda lo que hicieron los hooks", async (t) => {
  const { root, cerrar, contar } = await contada(t);
  logHook({ hook: "delegation-guard.mjs", event: "PreToolUse", root, result: "calló", ms: 1 });
  assert.equal(cerrar().code, 0); assert.equal(contar().hooks.by_hook[0].runs, 1);
});
