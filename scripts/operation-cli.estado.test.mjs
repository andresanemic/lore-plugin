import "../bench/temporal-propio.mjs";
// La CLI de operaciones contra un árbol de prueba: lo que la operación dice de sí y lo que vence. Cada comando imprime una línea JSON; un error sale con 1 y {ok:false, error}.
import { proofAt } from "../bench/verification-fixture.mjs";
import { CLI, execute, run, j, proyecto, conOperacion, encargoDaimon } from "../bench/operation-cli-fixture.mjs";
import assert from "node:assert/strict";
import { cp, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { observeTask } from "../skills/vespi/core/coordinator.mjs";
import { readOperation } from "../skills/vespi/core/vespi.mjs";
import { writeFileSync as escribe } from "node:fs";

// Dentro de Claude Code o de OpenCode la CLI anota qué operación sirve la sesión: las pruebas no dejan marcas a nombre de la sesión
// que las corre, ni dependen de en qué host se lanzó la suite.
for (const nombre of ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "OPENCODE"]) delete process.env[nombre];

test("status distingue una ruta declarada de una tarea ejecutada y vencida", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), timeoutMs: 1 })]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m" })]);
  const ob = run(["observe", "--root", root, "--id", id, "--task", "t1", "--json", j({ text: "sigue vivo", alive: true, at: new Date().toISOString() })]);
  assert.equal(ob.json.ok, true);
  const s = run(["status", "--root", root, "--id", id]);
  assert.equal(s.json.state, "running");
  assert.equal(s.json.tasks[0].state, "blocked", "la ruta declarada no acredita ejecución");
  assert.equal(s.json.tasks[0].overdue, false, "timeoutMs no empezó porque nadie ejecutó la tarea");
  assert.deepEqual(Object.keys(s.json.tasks[0]).sort(), ["by", "id", "nextCheckAt", "overdue", "role", "state"]);
  assert.match(s.json.calibrationNote, /calibraci[oó]n no medida/);
  assert.equal(s.json.suggestions, undefined);
  assert.equal(s.json.calibrationLines[0].line, "sin referencia");
});

test("status imprime referencia inicial por tipo y la medición propia con 3 muestras la reemplaza", async (t) => {
  const { root, id } = await conOperacion(t);
  const base = { ...encargoDaimon(root), role: "worker", question: "q", scope: "s", done_criterion: "d", proof: "p", estimateMs: 100, kind: "review" };
  const one = { ...base, output: { path: join(root, "one.md") } };
  run(["plan", "--root", root, "--id", id, "--json", j(one)]);
  let status = run(["status", "--root", root, "--id", id]);
  assert.equal(status.json.calibrationLines.length, 1);
  assert.equal(status.json.calibrationLines[0].line, "referencia inicial (no medida en tu máquina): suele tardar del orden de 13 min, hasta unos 15 min; viene de 25 trabajos de una sesión del 2026-10-04 al 2026-10-05; tu propia medición la reemplaza con 3 muestras");
  assert.equal(status.json.tasks[0].timeoutMs, undefined);
  for (let n = 0; n < 3; n++) {
    const taskSpec = { ...base, output: { path: join(root, `measured${n}.md`) } };
    run(["plan", "--root", root, "--id", id, "--json", j(taskSpec)]);
    const started = Date.parse("2026-10-05T10:00:00.000Z") + n * 1000;
    run(["dispatch", "--root", root, "--id", id, "--task", `t${n + 2}`, "--tools", "delegate", "--json", j({ hostName: "oc", model: "m", now: new Date(started).toISOString() })]);
    await writeFile(taskSpec.output.path, "evidencia");
    run(["receive", "--root", root, "--id", id, "--task", `t${n + 2}`, "--json", j({ now: new Date(started + 1000 * (n + 1)).toISOString() })]);
  }
  status = run(["status", "--root", root, "--id", id]);
  assert.equal(status.json.calibrationLines.length, 1);
  assert.match(status.json.calibrationLines[0].line, /referencia inicial/);
  const ownKey = "worker|host=oc|model=m";
  assert.equal(status.json.calibration[ownKey].samples, 3);
  assert.ok(!status.json.calibrationLines.some(({ task }) => task !== "t1"));
  // La medicion propia manda: la linea que la reemplaza nombra la proporcion medida, no un tope.
  assert.match(status.json.suggestions[ownKey], /sugerencia, no regla/);
});

test("una semilla ausente o corrupta no rompe el estado: sale sin referencia", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), timeoutMs: 60000, kind: "build" })]);
  // Mutate an isolated CLI tree, never the source concurrently copied by installer tests.
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const isolated = join(root, 'isolated-kit');
  await cp(join(repo, 'scripts'), join(isolated, 'scripts'), { recursive: true });
  await cp(join(repo, 'hooks'), join(isolated, 'hooks'), { recursive: true });
  await cp(join(repo, 'skills'), join(isolated, 'skills'), { recursive: true });
  await cp(join(repo, 'package.json'), join(isolated, 'package.json'));
  const semilla = join(isolated, 'skills', 'vespi', 'core', 'calibration-seed.json');
  const isolatedRun = args => run(args, { cli: join(isolated, 'scripts', 'lore-plugin.mjs') });
  // El top es proteccion contra colgados (ley #53), no una estimacion: la semilla no lo toca.
  const conSemilla = isolatedRun(["status", "--root", root, "--id", id]);
  assert.equal(conSemilla.code, 0, conSemilla.err + conSemilla.out);
  assert.match(conSemilla.json.calibrationLines[0].line, /^referencia inicial \(no medida en tu máquina\)/);
  assert.match(conSemilla.json.calibrationLines[0].line, /del orden de 22 min, hasta unos 32 min/);
  assert.equal(conSemilla.json.calibrationLines[0].line.includes(String(conSemilla.json.tasks[0].timeoutMs)), false);
  for (const cuerpo of ["{ corrupt", "[]", "null", JSON.stringify({ entries: [{ kind: "build", samples: 1, medianMinutes: 1, p80Minutes: 1, minMinutes: 1, maxMinutes: 1 }] })]) {
    await writeFile(semilla, cuerpo);
    const status = isolatedRun(["status", "--root", root, "--id", id]);
    assert.equal(status.code, 0, `${cuerpo}: el estado se cae`);
    assert.equal(status.json.ok, true);
    assert.deepEqual(status.json.calibrationLines.map(({ line }) => line), ["sin referencia"], cuerpo);
  }
});

test("status muestra calibracion agrupada y no sugiere cifras con pocas muestras", async (t) => {
  const { root, id } = await conOperacion(t);
  const spec = { ...encargoDaimon(root), role: "worker", question: "q", scope: "s", done_criterion: "d", proof: "p", estimateMs: 100 };
  for (let n = 0; n < 3; n++) {
    const taskSpec = { ...spec, output: { path: join(root, `out${n}.md`) } };
    run(["plan", "--root", root, "--id", id, "--json", j(taskSpec)]);
    const startedAt = Date.parse("2026-10-05T10:00:00.000Z");
    run(["dispatch", "--root", root, "--id", id, "--task", `t${n + 1}`, "--tools", "delegate", "--json", j({ hostName: "oc", model: "m", now: new Date(startedAt).toISOString() })]);
    await writeFile(taskSpec.output.path, "evidencia");
    run(["receive", "--root", root, "--id", id, "--task", `t${n + 1}`, "--json", j({ now: new Date(startedAt + 100 * (n + 1)).toISOString() })]);
  }
  const status = run(["status", "--root", root, "--id", id]);
  const stored = await (await import("../skills/vespi/core/vespi.mjs")).readOperation({ root, id });
  assert.ok(status.json.calibration, JSON.stringify({ status: status.json, tasks: stored.tasks }));
  const measured = status.json.calibration["worker|host=oc|model=m"];
  assert.equal(measured.samples, 3);
  assert.equal(measured.measured, undefined);
  assert.equal(typeof measured.medianRatio, "number");
  assert.match(status.json.suggestions["worker|host=oc|model=m"], /^sugerencia, no regla: el tiempo suele ser [\d.]+ de lo estimado \(3 muestras\)$/);
});

test("status expone el muro y stop_and_search tras tres fallos iguales", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m" })]);
  for (let n = 1; n <= 3; n++) {
    const observed = run(["observe", "--root", root, "--id", id, "--task", "t1", "--json", j({ signature: "same failure 42", text: `intenté el paso ${n}`, at: new Date().toISOString() })]);
    assert.equal(observed.json.ok, true);
    if (n === 3) {
      assert.equal(observed.json.wall.instruction, "stop_and_search");
      assert.match(observed.json.wall.attempted[2], /intenté el paso 3/);
    }
  }
  const status = run(["status", "--root", root, "--id", id]);
  assert.equal(status.json.wall.instruction, "stop_and_search");
  assert.equal(status.json.wall.attempted.length, 3);
  assert.match(status.json.wall.attempted[0], /intenté el paso 1/);
});

test("consult conecta lectura LUS situada con decisión y conserva procedencia", async t => {
  const { root, id } = await conOperacion(t);
  const source = join(root, "lus-fixture.md");
  await writeFile(source, "Synthetic criterion: distinguish claim from observation.\n");
  const input = { sourceRoot: root, sourceRootObservedBy: "fixture-coordinator", source: "lus-fixture.md", reference: "fixture criterion", pertinent: true, interpretation: "require observed proof", limit: "synthetic source; product interpretation, not scientific result", decision: { id: "choose-proof", before: "trust exit", after: "read evidence", reason: "criterion distinguishes claims" }, mcpConfigured: true };
  const result = run(["consult", "--root", root, "--id", id, "--json", j(input)]);
  assert.equal(result.code, 0, result.err + result.out);
  let stored = await readOperation({ root, id });
  const entry = stored.loaded.at(-1);
  assert.equal(entry.transport, "local");
  assert.equal(entry.status, "consulted");
  assert.equal(entry.requested_source, "lus-fixture.md");
  assert.equal(entry.source, await realpath(source));
  assert.equal(entry.decision.after, "read evidence");
  assert.match(entry.digest, /^[a-f0-9]{64}$/);
  assert.match(entry.transport_limit, /MCP.*unavailable/i);
  assert.equal(stored.provenance.consultations.at(-1).digest, entry.digest);
  assert.equal(entry.source_root.source, "coordinator-attestation");
  assert.equal(await readFile(source, "utf8"), "Synthetic criterion: distinguish claim from observation.\n");
  const ignored = run(["consult", "--root", root, "--id", id, "--json", j({ ...input, pertinent: false, discardReason: "different domain" })]);
  assert.equal(ignored.code, 0);
  stored = await readOperation({ root, id });
  assert.equal(stored.loaded.at(-1).status, "discarded");
  const missing = run(["consult", "--root", root, "--id", id, "--json", j({ ...input, source: join(root, "missing.md"), mcpConfigured: false })]);
  assert.equal(missing.code, 0);
  stored = await readOperation({ root, id });
  assert.equal(stored.loaded.at(-1).status, "unavailable");
  assert.equal(stored.loaded.at(-1).digest, null);
});

test("consult usa MCP solo con herramienta real y rechaza escapes de raíz", async t => {
  const { root, id } = await conOperacion(t);
  const api = await import("../skills/vespi/core/coordinator.mjs");
  assert.equal(typeof api.consultCriterion, "function");
  const op = await readOperation({ root, id });
  const input = { source: "lus://fixture/criterion", reference: "fixture section", pertinent: true, interpretation: "interpretation", limit: "synthetic MCP only", decision: { id: "d", before: "a", after: "b", reason: "applied criterion" }, mcpConfigured: true };
  let calls = 0;
  const consulted = await api.consultCriterion(op, input, { readMcp: async uri => { calls++; assert.equal(uri, input.source); return { text: "fixture criterion", source: uri }; } });
  assert.equal(calls, 1);
  assert.equal(consulted.loaded.at(-1).transport, "mcp");
  await assert.rejects(() => api.consultCriterion(op, { ...input, source: join(root, "..", "escape.md"), sourceRoot: root, sourceRootObservedBy: "fixture", mcpConfigured: false }), /outside|root/i);
  await assert.rejects(() => api.consultCriterion(op, { ...input, source: join(root, "f.md"), sourceRoot: root, mcpConfigured: false }), /observer/i);
});

test("compare conserva elección tecnológica situada y trust enumera omisiones", async t => {
  const { root, id } = await conOperacion(t);
  const option = { benefit: "local project assistance", cost: "local compute", authority: "project owner", privacy: "local fixture", reversibility: "restore file", expected_effect: "none", source: "fixture://observed-run", limit: "simulation only" };
  const options = [{ ...option, id: "ia", technology: "ia" }, { ...option, id: "chain", technology: "blockchain", benefit: "shared ordered commitment record", cost: "coordination and consensus overhead", reversibility: "append a correction" }];
  // Executed local simulation: independent mutable views diverge; one ordered registry exposes both events.
  const ownerView = [{ actor: "a", delivered: true }];
  const peerView = [{ actor: "b", delivered: false }];
  assert.notDeepEqual(ownerView, peerView);
  const sharedRegistry = [];
  for (const event of [...ownerView, ...peerView]) sharedRegistry.push(Object.freeze({ sequence: sharedRegistry.length + 1, ...event }));
  const readView = () => structuredClone(sharedRegistry);
  assert.deepEqual(readView(), readView());
  assert.deepEqual(readView().map(event => event.sequence), [1, 2]);
  await writeFile(join(root, "comparison-fixture.json"), j({ ownerView, peerView, registryView: readView(), limit: "central local registry, no decentralized consensus" }));
  for (const selected of ["ia", "chain"]) {
    const comparison = run(["compare", "--root", root, "--id", id, "--json", j({ options, selected, reason: selected === "ia" ? "single owner needs no shared registry" : "disputed local logs need a shared ordering under fixture assumptions", observations: [{ id: "local", source: "fixture://separate-logs", result: "contradictory records" }, { id: "shared", source: "fixture://shared-order", result: "same ordered records" }], mode: "simulation", limit: "no real blockchain; not proof of necessity, consensus or economic security" })]);
    assert.equal(comparison.code, 0, comparison.err + comparison.out);
    assert.equal(comparison.json.choice.selected, selected);
    assert.equal(comparison.json.choice.mode, "simulation");
  }
  const trust = run(["trust", "--root", root, "--id", id]);
  assert.equal(trust.code, 0, trust.err + trust.out);
  assert.equal(trust.json.trust.operation_id, id);
  assert.equal(trust.json.trust.score, undefined);
  assert.ok(trust.json.trust.notCovered.includes("no executed domain verification"));
  assert.deepEqual(trust.json.trust.authority, (await readOperation({ root, id })).authority);
  const bad = run(["compare", "--root", root, "--id", id, "--json", j({ options: options.map(x => ({ ...x, privacy: "" })), selected: "chain" })]);
  assert.equal(bad.code, 1);
});

test("capability distingue puerto configurado de presencia del módulo", async t => {
  const { root, id } = await conOperacion(t);
  const api = await import("../skills/vespi/core/coordinator.mjs");
  assert.equal(typeof api.describeOperationCapability, "function");
  const input = { id: "zk", observedBy: "fixture-coordinator", privacy: "local fixture only", limit: "backend function observed, not audited or invoked" };
  const op = await readOperation({ root, id });
  const configured = api.describeOperationCapability(op, input, { capabilities: { zk: () => {} } });
  assert.equal(configured.configured, true);
  assert.equal(configured.executed, false);
  const absent = run(["capability", "--root", root, "--id", id, "--json", j(input)]);
  assert.equal(absent.code, 0, absent.err + absent.out);
  assert.equal(absent.json.capability.configured, false);
  assert.equal(absent.json.capability.status, "not-integrated");
});

test("card offer answer arbitrate conserva recibo entre procesos", async t => {
  const { root, id } = await conOperacion(t);
  const point = { dimension: "sequence", options: [{ id: "a", viable: true, consequence: "write then check" }, { id: "b", viable: true, consequence: "check then write" }] };
  const offered = run(["card", "offer", "--root", root, "--id", id, "--json", j({ decisionPoint: point, decisionBefore: "write then check", semilla: 19 })]);
  assert.equal(offered.code, 0, offered.err + offered.out);
  const card = offered.json.card;
  assert.equal(card.classification, null);
  const answer = run(["card", "answer", "--root", root, "--id", id, "--json", j({ id: card.id, response: "accepted" })]);
  assert.equal(answer.code, 0, answer.err + answer.out);
  const arbitrated = run(["card", "arbitrate", "--root", root, "--id", id, "--json", j({ id: card.id, evidence: { cardId: card.id, source: "fixture://decision", by: "fixture-verifier", at: new Date().toISOString(), decisionBefore: "write then check", decisionAfter: "check then write", kind: "opening", distinction: "check assumptions before acting", description: "changed order after evaluating the offered option" } })]);
  assert.equal(arbitrated.code, 0, arbitrated.err + arbitrated.out);
  assert.equal(arbitrated.json.card.classification, "germen");
  const stored = await readOperation({ root, id });
  assert.equal(stored.perturbations[0].response_status, "accepted");
  assert.equal(stored.id, id);
  assert.equal(run(["card", "offer", "--root", root, "--id", id, "--json", j({ decisionPoint: point, decisionBefore: "a" })]).code, 1);
});

test("retry-search guarda la búsqueda del host sin atribuirla al CLI", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute"]);
  for (let n = 1; n <= 3; n++) run(["observe", "--root", root, "--id", id, "--task", "t1", "--json", j({ signature: "same failure", text: `attempt ${n}`, at: new Date().toISOString() })]);
  const unavailable = run(["retry-search", "--root", root, "--id", id, "--json", j({ available: false, observedBy: "fixture-coordinator", reason: "host has no search" })]);
  assert.equal(unavailable.code, 0, unavailable.err + unavailable.out);
  let stored = await readOperation({ root, id });
  assert.equal(stored.retry_stop.status, "requires_search");
  assert.equal(stored.retry_searches.at(-1).executed_by_cli, false);
  const searched = run(["retry-search", "--root", root, "--id", id, "--json", j({ available: true, observedBy: "fixture-coordinator", tool: "fixture-search", query: "same failure", findings: [{ source: "fixture://manual", finding: "change local timeout", limit: "synthetic test only", applies: true }], change: "adjust local timeout", same_scope: true })]);
  assert.equal(searched.code, 0, searched.err + searched.out);
  stored = await readOperation({ root, id });
  assert.equal(stored.id, id);
  assert.equal(stored.retry_stop.status, "resolved");
  assert.equal(stored.tasks[0].observations.length, 3);
  assert.equal(stored.retry_searches.at(-1).findings[0].limit, "synthetic test only");
  assert.equal(stored.next_legitimate_action, "dispatch t1", "con la búsqueda hecha, lo que sigue es relanzar");
  assert.equal(run(["entry", "--root", root]).json.next_step, "dispatch t1");
});

test("--file lee el JSON de un archivo y un JSON invalido falla sin tocar FASES.md", async (t) => {
  const root = await proyecto(t);
  const f = join(root, "payload.json");
  await writeFile(f, j({ goal: "Desde archivo", owner: "coordinador", authority: { spend: [] } }));
  const h = run(["hold", "--root", root, "--file", f]);
  assert.equal(h.json.ok, true);
  const malo = run(["hold", "--root", root, "--json", "{no es json"]);
  assert.equal(malo.code, 1);
  assert.equal(malo.json.ok, false);
});

test("resume entrega el veredicto del kernel sobre una operacion guardada", async (t) => {
  const { root, id } = await conOperacion(t);
  const r = run(["resume", "--root", root, "--id", id]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.ok, true);
  assert.equal(typeof r.json.allowed, "boolean");
  assert.equal(r.json.reason, "fresh");
});

test("un subcomando desconocido sale con 2 y la lista de comandos", () => {
  const r = run(["bogus"]);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /hold/);
  assert.match(r.out + r.err, /dispatch/);
});

test("observe rechaza firmas no textuales antes de persistir y status sigue legible", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m" })]);
  const before = await readFile(join(root, "FASES.md"), "utf8");
  for (const signature of [{}, { toString: null }, 17, ["failure"]]) {
    const rejected = run(["observe", "--root", root, "--id", id, "--task", "t1", "--json", j({ signature, text: "bad" })]);
    assert.equal(rejected.code, 1);
    assert.match(rejected.json.error, /signature.*string/i);
    assert.equal(await readFile(join(root, "FASES.md"), "utf8"), before);
    const status = run(["status", "--root", root, "--id", id]);
    assert.equal(status.code, 0);
    assert.equal(status.json.ok, true);
  }
});

test("observe rechaza at inválido por API y CLI sin alterar el estado", async (t) => {
  const running = { id: "op-observe-test", intent: "observar fixture", owner: "coordinator", authority: { spend: [] }, scope: "fixture local", expected_effect: { kind: "none" }, done: "observacion guardada", roles: ["worker", "advisor", "verifier"], verifier: "coordinator", receipt: { status: "pending" }, state: "running", next_legitimate_action: "observe t1", uncertainty: [], tasks: [{ id: "t1", state: "running", observations: [], deadline: "2020-01-01T00:00:00.000Z", overdue: true }] };
  for (const at of ["", "not-a-date", 17.5, [], {}, NaN]) {
    assert.throws(() => observeTask(running, "t1", { at, signature: "E" }), /at.*(ISO|fecha|tiempo|inválid)/i);
  }
  assert.equal(observeTask(running, "t1", { at: Date.parse("2025-01-01T00:00:00Z") }).tasks[0].overdue, true);
  assert.match(observeTask(running, "t1", { signature: "E" }).tasks[0].observations[0].at, /^\d{4}-\d\d-/);

  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m" })]);
  const file = join(root, "FASES.md");
  const before = await readFile(file);
  for (const at of ["", "not-a-date", 17.5, [], {}]) {
    const rejected = run(["observe", "--root", root, "--id", id, "--task", "t1", "--json", j({ at, signature: "E" })]);
    assert.notEqual(rejected.code, 0);
    assert.match(rejected.json.error, /at.*(ISO|fecha|tiempo|inválid)/i);
    assert.deepEqual(await readFile(file), before);
  }
  const notJsonNumber = run(["observe", "--root", root, "--id", id, "--task", "t1", "--json", '{"at":NaN,"signature":"E"}']);
  assert.notEqual(notJsonNumber.code, 0);
  assert.deepEqual(await readFile(file), before);
});

// --- RC2: el reloj consultado ------------------------------------------------------------------
//
// El kernel trae `deadlineMs` y `delegationStatus`, y su propia declaracion dice que los plazos
// INFORMAN el estado solo cuando los consultas y nunca programan ni ejecutan trabajo. Es decir: el
// reloj existe y depende de que alguien pregunte, y nadie preguntaba. Una tarea con su plazo
// vencido no aparecia vencida en ninguna parte —no en `status`, no en `entry`— y eso no es que
// estuviera bien: es que nadie miraba.
//
// `deadlineMs` es una DURACION en milisegundos, como en el kernel: el plazo se cuenta desde que la
// tarea se planifico. El rojo usa `1`, que vence un milisegundo despues de planificarse: asi el
// caso es "una tarea con `deadlineMs` en el pasado" sin escribir una fecha en el test.

const encargoVencido = (root) => ({ ...encargoDaimon(root), deadlineMs: 1 });

test("RC2: plan acepta deadlineMs y lo persiste por tarea", async (t) => {
  const { root, id } = await conOperacion(t);
  const p = run(["plan", "--root", root, "--id", id, "--json", j(encargoVencido(root))]);
  assert.equal(p.json.ok, true, p.err);
  assert.equal(p.json.taskRecord.deadlineMs, 1);
  assert.ok(Number.isFinite(Date.parse(p.json.taskRecord.due_at)),
    `el plazo tiene que quedar congelado en un instante: ${JSON.stringify(p.json.taskRecord)}`);
  assert.equal(Date.parse(p.json.taskRecord.due_at), Date.parse(p.json.taskRecord.planned_at) + 1);
  // Y sobrevive al archivo: la consulta de otro proceso tiene que poder leerlo.
  const s = run(["status", "--root", root, "--id", id]);
  assert.ok(s.json.ok, s.err);
});

test("RC2: status declara vencida la tarea con el plazo vencido y dice su edad", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoVencido(root))]);
  // Nadie observo nada: el rojo es justamente que la vencimiento se vea SIN que alguien la mire.
  const s = run(["status", "--root", root, "--id", id]);
  assert.equal(s.json.tasks[0].overdue, true, "la tarea vencida no aparece vencida");
  assert.equal(s.json.muro.length, 1, `el muro no se declara: ${JSON.stringify(s.json)}`);
  assert.equal(s.json.muro[0].task, "t1");
  assert.ok(s.json.muro[0].age_ms > 0, "un muro sin edad no dice cuanto lleva ahi");
});

test("RC2: entry declara el mismo muro: la puerta lo nombra, no solo el comando de estado", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoVencido(root))]);
  const e = run(["entry", "--root", root]);
  assert.equal(e.json.muro.length, 1, `la puerta no nombra el muro: ${JSON.stringify(e.json)}`);
  assert.equal(e.json.muro[0].task, "t1");
  assert.match(e.json.instruction, /vencid/i, "el muro tiene que decirselo a quien lee, no solo al JSON");
});

test("RC2: un plazo que todavia no vence no declara muro", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), deadlineMs: 600_000 })]);
  const s = run(["status", "--root", root, "--id", id]);
  assert.equal(s.json.tasks[0].overdue, false);
  assert.equal(s.json.muro, undefined, "un plazo por vencer no es un muro");
});

test("RC2: una tarea ya integrada no es un muro, porque su plazo dejo de informar", async (t) => {
  const { root, id } = await conOperacion(t);
  const spec = encargoVencido(root);
  run(["plan", "--root", root, "--id", id, "--json", j(spec)]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m", effort: "low" })]);
  await writeFile(spec.output.path, "evidencia: ...\n");
  run(["receive", "--root", root, "--id", id, "--task", "t1"]);
  run(["review", "--root", root, "--id", id, "--task", "t1", "--json", j({ verdict: "accepted", reviewer: "advisor/model", advisorRoute: { available: true, tool: "decide", observedBy: "coordinator" }, checked: ["scope", "sources", "risks"], notes: "ok" })]);
  run(["verify", "--root", root, "--id", id, "--task", "t1", "--json", j({ verifier: "coordinador", observed: true, evidence: proofAt(root, id) })]);
  const ig = run(["integrate", "--root", root, "--id", id, "--task", "t1", "--json", j({ destination: encargoDaimon(root).output.path })]);
  assert.equal(ig.json.task.state, "integrated");
  const s = run(["status", "--root", root, "--id", id]);
  assert.equal(s.json.muro, undefined, "una tarea integrada ya no esta vencida: su plazo no informa");
});

test("RC2: el reloj INFORMA y no juzga — una tarea vencida se integra igual", async (t) => {
  // Lo que la revision adversarial quito de la primera redaccion: `integrate` no rechaza
  // vencidas. Eso no seria consultar el reloj, seria ejecutar juicio con el reloj, y el kernel
  // declara que los plazos informan solo cuando los consultas. Un muro declarado es capacidad
  // prometida; que la vencimiento tenga consecuencia la decide el host.
  const { root, id } = await conOperacion(t);
  const spec = encargoVencido(root);
  run(["plan", "--root", root, "--id", id, "--json", j(spec)]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m", effort: "low" })]);
  await writeFile(spec.output.path, "evidencia: ...\n");
  run(["receive", "--root", root, "--id", id, "--task", "t1"]);
  run(["review", "--root", root, "--id", id, "--task", "t1", "--json", j({ verdict: "accepted", reviewer: "advisor/model", advisorRoute: { available: true, tool: "decide", observedBy: "coordinator" }, checked: ["scope", "sources", "risks"], notes: "ok" })]);
  run(["verify", "--root", root, "--id", id, "--task", "t1", "--json", j({ verifier: "coordinador", observed: true, evidence: proofAt(root, id) })]);
  // El plazo sigue vencido ahi —la tarea lleva su due_at en el pasado— y aun asi integra.
  const ig = run(["integrate", "--root", root, "--id", id, "--task", "t1", "--json", j({ destination: encargoDaimon(root).output.path })]);
  assert.equal(ig.code, 0, `una tarea vencida no se bloquea: ${ig.json?.error}`);
  assert.equal(ig.json.task.state, "integrated");
});

test("RC2: plan rechaza un deadlineMs que no sea un entero positivo y no escribe nada", async (t) => {
  const { root, id } = await conOperacion(t);
  const antes = await readFile(join(root, "FASES.md"), "utf8");
  for (const malo of [0, -1, 1.5, "600000", null]) {
    const rc = run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), deadlineMs: malo })]);
    assert.notEqual(rc.code, 0, `deadlineMs ${JSON.stringify(malo)} deberia rechazarse`);
    assert.match(rc.json.error, /deadlineMs/);
  }
  assert.equal(await readFile(join(root, "FASES.md"), "utf8"), antes);
});

test("status inexistente indica raíz, id y comando de recuperación sin crear archivos", async (t) => {
  const root = await proyecto(t);
  const rc = run(["status", "--root", root, "--id", "op-inexistente"]);
  assert.notEqual(rc.code, 0);
  assert.match(rc.json.error, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(rc.json.error, /op-inexistente/);
  assert.match(rc.json.error, /node ".+\/scripts\/operation-cli\.mjs" status --root <ruta> --id <id>/);
  assert.match(rc.err, /root|FASES\.md/i);
  assert.deepEqual(await import("node:fs/promises").then(({ readdir }) => readdir(root)), []);
});

test("status sin raíz nombra el id, cómo completar la raíz y no crea archivos", async (t) => {
  const root = await proyecto(t);
  const rc = run(["status", "--id", "op-sin-raiz"]);
  assert.notEqual(rc.code, 0);
  assert.match(rc.json.error, /root: <missing>/);
  assert.match(rc.json.error, /op-sin-raiz/);
  assert.match(rc.json.error, /--root <ruta>/);
  assert.match(rc.err, /root: <missing>/);
  assert.deepEqual(await import("node:fs/promises").then(({ readdir }) => readdir(root)), []);
});
