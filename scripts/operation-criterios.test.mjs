// Que la entrega responda a cada criterio del encargo: qué se declara, qué se devuelve y qué queda rechazado.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { bytesDeOperaciones, conOperacion, futuro, j, opcion, run } from "../bench/operation-cli-fixture.mjs";
import { nextCommandFor, saveOperationState } from "../skills/vespi/core/operation-state.mjs";
import { readOperation } from "../skills/vespi/core/vespi.mjs";
import { criteriaAnswers, declaredCriteria } from "../skills/vespi/core/task-criteria.mjs";

const LANZADA = { externalExecutor: "operador", launchEvidence: "registro" };
const spec = (root, mas = {}, nombre = "informe.md") => ({ role: "worker", question: "Preparar", scope: "archivo temporal", done_criterion: "presente", proof: "lectura", output: { path: join(root, nombre) }, timeoutMs: 600_000, nextCheckAt: futuro(), ...mas });
const DOS = ["dice cuántos casos hay", { id: "limite", text: "nombra lo que no se miró" }];

async function conCriterios(t, { criteria = DOS, nombre = "informe.md" } = {}) {
  const { root, id } = await conOperacion(t);
  const cli = (sub, carga = {}, task = "t1") => run([sub, ...opcion(root, id), ...(task ? ["--task", task] : []), "--json", j(carga)]);
  const plan = cli("plan", spec(root, criteria ? { criteria } : {}, nombre), null);
  assert.equal(plan.code, 0, plan.err);
  const lanzar = () => { const r = cli("dispatch", LANZADA); assert.equal(r.json?.task?.state, "running", r.err + r.out); };
  lanzar();
  return { root, id, cli, plan: plan.json, lanzar, entregar: Object.assign((cuerpo, carga) => { writeFileSync(join(root, nombre), cuerpo); return cli("receive", carga).json; }, { salida: join(root, nombre) }) };
}

test("los criterios llevan identificador propio o el de su lugar, y los mal escritos no se planifican", async (t) => {
  assert.deepEqual(declaredCriteria(DOS), [{ id: "c1", text: DOS[0] }, DOS[1]]);
  assert.equal(declaredCriteria(undefined), undefined);
  const { root, id } = await conOperacion(t); const antes = bytesDeOperaciones(root);
  for (const [criteria, error] of [[[], /non-empty/], ["uno", /non-empty/], [[""], /c1 needs its text/], [["a\nb"], /one line/], [[{ id: "1x", text: "a" }], /must start with a letter/],
    [[{ id: "a b", text: "a" }], /must start with a letter/], [[{ id: "C2", text: "a" }, "b"], /duplicate criterion id/], [[null], /c1 needs its text/]]) {
    const r = run(["plan", ...opcion(root, id), "--json", j(spec(root, { criteria }))]);
    assert.notEqual(r.code, 0, j(criteria)); assert.match(r.out + r.err, error, j(criteria));
  }
  assert.deepEqual(bytesDeOperaciones(root), antes);
});

test("el encargo muestra cada criterio con su identificador; sin criterios no cambia y el plan lo avisa", async (t) => {
  const con = await conCriterios(t);
  const { prompt } = run(["prompt", ...opcion(con.root, con.id), "--task", "t1"]).json;
  assert.match(prompt, /^- c1: dice cuántos casos hay$/m); assert.match(prompt, /^- limite: nombra lo que no se miró$/m); assert.match(prompt, /returned once and then rejected/);
  assert.equal(con.plan.notice, undefined);
  const sin = await conCriterios(t, { criteria: null });
  assert.doesNotMatch(run(["prompt", ...opcion(sin.root, sin.id), "--task", "t1"]).json.prompt, /^Criteria/m);
  assert.match(sin.plan.notice, /criteria/);
  assert.equal(sin.entregar("lo que sea\n").task.state, "received");
});

test("una entrega que responde a todo se recibe y guarda cada respuesta", async (t) => {
  const { task } = (await conCriterios(t)).entregar("# Informe\n\n- **c1**: hay 12 casos\n\nLIMITE: no miré los borrados\n");
  assert.equal(task.state, "received"); assert.equal(task.blocked, null);
  assert.deepEqual(task.received.criteria_answers, [{ id: "c1", answer: "hay 12 casos", source: "delivery" }, { id: "limite", answer: "no miré los borrados", source: "delivery" }]);
});

test("sin una respuesta vuelve una vez con lo que falta; si insiste queda rechazada y solo sale con un lanzamiento nuevo", async (t) => {
  const { cli, entregar, lanzar } = await conCriterios(t);
  const primera = entregar("c1: hay 12\n").task;
  assert.deepEqual([primera.state, primera.blocked.cause, primera.received], ["blocked", "criteria-unanswered", null]);
  assert.match(primera.blocked.next_action, /limite \(nombra lo que no se miró\)/); assert.doesNotMatch(primera.blocked.next_action, /c1 \(/);
  assert.equal(nextCommandFor(primera), "receive t1");
  const segunda = entregar("c1: hay 12\nLímites: ninguno\n").task;
  assert.deepEqual([segunda.state, segunda.blocked.cause, segunda.received], ["blocked", "criteria-rejected", null]);
  assert.deepEqual(segunda.criteria_returns.map(({ outcome, missing }) => [outcome, missing]), [["returned", ["limite"]], ["rejected", ["limite"]]]);
  assert.equal(nextCommandFor(segunda), "prompt t1");
  // Reabierta conserva la entrega de antes, y tampoco se le puede recibir otra: se lanza.
  assert.equal(nextCommandFor({ ...segunda, received: { sha256: "0" }, review: null }), "prompt t1");
  writeFileSync(segunda.output.path, "c1: hay 12\nlimite: nada\n");
  const tarde = cli("receive"); assert.notEqual(tarde.code, 0); assert.match(tarde.out + tarde.err, /was rejected/);
  lanzar();
  const otra = entregar("c1: hay 12\n").task; assert.equal(otra.blocked.cause, "criteria-unanswered"); assert.equal(otra.criteria_returns.length, 3);
  assert.equal(entregar("c1: hay 12\nlimite: nada\n").task.state, "received");
});

test("repetir el criterio, dejarlo vacío o nombrarlo a mitad de una frase no lo responde", () => {
  const criteria = declaredCriteria(["dice cuántos casos hay"]);
  const falta = (content) => criteriaAnswers(criteria, { content }).missing.length === 1;
  for (const content of ["", "c1:\n", "c1: **\n", "- c1: dice cuántos casos hay\n", "c1: Dice cuántos casos hay.\n", "según c1: hay 12\n", "c10: hay 12\n", "ac1: hay 12\n", "c1:\n\n# Otra cosa\n", "| c1 | dice cuántos casos hay |\n", "| c1 | pendiente |\n", "### c1\n\nTODO\n", "c1: pendiente\n", "c1: TODO\n", "c1: answer\n", "c1: (por hacer)\n", "c1: respuesta\n", "<!-- c1: 12 -->\n", "<!--\nc1: 12\n-->\n"]) assert.ok(falta(content), j(content));
  for (const content of ["c1: 12\n", "C1 : 12\n", "## c1: 12", "1. c1: 12\r\n", "> `c1`: 12\n", "- c1: dice cuántos casos hay\n\nc1: 12\n", "\uFEFFc1: 12\n", "- [x] c1: 12\n", "- [ ] c1: 12\n", "c1: pendiente\nc1: 12\n", "c1: no aplica\n", "c1:\nhay 12\n", "### c1\n\nHay 12.\n", "**c1**: dice cuántos casos hay\n\nHay 12.\n", "| Criterio | Respuesta |\n|---|---|\n| `c1` | 12 |\n", "| c1 | dice cuántos casos hay | 12 |\n"]) assert.ok(!falta(content), j(content));
  const dos = declaredCriteria(DOS); assert.deepEqual(criteriaAnswers(dos, { content: "c1:\nlimite: nada\n" }).missing.map(({ id }) => id), ["c1"], "la línea de otro criterio no responde a este");
  assert.deepEqual(criteriaAnswers(dos, { content: "c1: nombra lo que no se miró\nlimite: nada\n" }).missing.map(({ id }) => id), ["c1"], "el texto de otro criterio tampoco responde");
});

test("en una entrega que no es prosa, las respuestas las trae quien coordina y queda dicho", async (t) => {
  const { root, cli, entregar } = await conCriterios(t, { nombre: "datos.json" });
  writeFileSync(join(root, "datos.json"), "{\"casos\":12}\n");
  for (const [answers, error] of [[{ c9: "x" }, /c9, which this task does not have/], [["x"], /must be an object/]]) {
    const r = cli("receive", { answers }); assert.notEqual(r.code, 0, j(answers)); assert.match(r.out + r.err, error);
  }
  const { task } = entregar("{\"casos\":12}\n", { answers: { c1: "12", limite: "nada" } });
  assert.equal(task.state, "received"); assert.deepEqual(task.received.criteria_answers.map(({ source }) => source), ["coordinator", "coordinator"]);
});

test("con el encargo en un archivo, plan y prompt dicen qué criterios le faltan y no se da por lanzable", async (t) => {
  const { root, id } = await conOperacion(t), archivo = join(root, "encargo.md");
  const cli = (sub, carga, task) => run([sub, ...opcion(root, id), ...(task ? ["--task", task] : []), "--json", j(carga)]).json;
  const plan = cli("plan", spec(root, { criteria: DOS, commission_path: "encargo.md" }));
  assert.equal(plan.ok, true); assert.match(plan.notice, /encargo\.md.*no existe/);
  const sinArchivo = cli("prompt", {}, "t1"); assert.equal(sinArchivo.launchable, false); assert.match(sinArchivo.launch_blocked_by, /encargo\.md.*no existe/);
  writeFileSync(archivo, "# Encargo\n\nc1: dice cuántos casos hay\n");
  const corto = cli("prompt", {}, "t1"); assert.equal(corto.launchable, false); assert.match(corto.launch_blocked_by, /limite: nombra lo que no se miró/); assert.doesNotMatch(corto.launch_blocked_by, /c1:/);
  assert.match(cli("plan", spec(root, { criteria: DOS, commission_path: "encargo.md" }, "otro.md")).notice, /limite: nombra lo que no se miró/);
  writeFileSync(archivo, "# Encargo\n\nc1: dice cuántos casos hay\nlimite: nombra lo que no se miró\n");
  const listo = cli("prompt", {}, "t1"); assert.deepEqual([listo.launchable, listo.launch_blocked_by], [true, null]);
  assert.equal(cli("plan", spec(root, { criteria: DOS, commission_path: "encargo.md" }, "tercero.md")).notice, undefined);
});

test("recibir dos veces el mismo archivo no es insistir; la chispa de una entrega devuelta se conserva", async (t) => {
  const { cli, entregar } = await conCriterios(t);
  assert.equal(entregar("c1: hay 12\n", { spark: "faltó mirar" }).task.spark.text, "faltó mirar");
  const otra = cli("receive").json.task; assert.deepEqual([otra.blocked.cause, otra.criteria_returns.length], ["criteria-unanswered", 1]);
  assert.equal(entregar("c1: hay 13\n").task.blocked.cause, "criteria-rejected");
});

test("una entrega rechazada no entra por otra puerta: ni con fallos anotados ni con un lanzamiento que no lanzó a nadie", async (t) => {
  const { cli, entregar, lanzar } = await conCriterios(t); entregar("c1: 1\n"); entregar("c1: 2\n");
  for (let i = 0; i < 3; i += 1) cli("observe", { outcome: "failure", cause: `falla ${i}`, text: `falla ${i}`, observation: `falla ${i}` });
  const tarde = () => { const r = cli("receive"); assert.notEqual(r.code, 0, r.out); assert.match(r.out + r.err, /was rejected/); };
  writeFileSync(entregar.salida, "c1: 2\nlimite: nada\n"); tarde();
  cli("dispatch", {}); tarde();
  lanzar(); assert.equal(entregar("c1: 2\nlimite: nada\n").task.state, "received");
});

test("el encargo de quien verifica pide juzgar cada criterio, y el cierre dice qué respuestas puso quien coordina", async (t) => {
  const { root, id, cli } = await conCriterios(t, { nombre: "datos.json" }); const salida = join(root, "datos.json"); writeFileSync(salida, "{\"casos\":12}\n");
  cli("receive", { answers: { c1: "12", limite: "nada" } }); const r = cli("review", { verdict: "accepted", reviewer: "Ana", checked: ["scope", "sources", "risks"], notes: "bien" }); assert.equal(r.json?.task?.state, "reviewed", r.err + r.out);
  const { prepared } = cli("verify", { prepare: true, verifier: "Berta" }).json; assert.match(prepared.commission, /criteria_answers.*each criterion/s);
  writeFileSync(prepared.verdict, j({ passed: true, observation: "abrí el archivo", notCovered: [] })); assert.equal(cli("verify", { verifier: "Berta" }).json.task.state, "verified");
  cli("integrate", { destination: salida }); const cierre = cli("close", { verification: { verified: true, observed: true, by: "Carla" } }, null); assert.equal(cierre.json?.state, "closed", cierre.err);
  assert.deepEqual((await readOperation({ root, id })).verification.closure.answers_by_coordinator, ["t1:c1", "t1:limite"]);
});

test("lo verificado deja de valer si después cambia un criterio o lo que se respondió", async (t) => {
  const { root, id, cli, entregar } = await conCriterios(t); assert.equal(entregar("c1: hay 12\nlimite: nada\n").task.state, "received");
  cli("review", { verdict: "accepted", reviewer: "Ana", checked: ["scope", "sources", "risks"], notes: "bien" });
  const { prepared } = cli("verify", { prepare: true, verifier: "Berta" }).json; writeFileSync(prepared.verdict, j({ passed: true, observation: "abrí el archivo", notCovered: [] }));
  assert.equal(cli("verify", { verifier: "Berta" }).json.task.state, "verified"); const op = await readOperation({ root, id });
  const con = (cambio) => saveOperationState(root, { ...op, tasks: op.tasks.map((x) => x.id === "t1" ? cambio(x) : x) });
  const otra = (items) => items.map((x, i) => i ? x : { ...x, text: "otra cosa", answer: "otra cosa" });
  for (const cambio of [(x) => ({ ...x, criteria: otra(x.criteria) }), (x) => ({ ...x, received: { ...x.received, criteria_answers: otra(x.received.criteria_answers) } })]) {
    await con(cambio); const r = cli("integrate", { destination: entregar.salida }); assert.notEqual(r.code, 0, r.out); assert.equal((await readOperation({ root, id })).tasks.find((x) => x.id === "t1").state, "verified");
  }
  await con((x) => x); assert.equal(cli("integrate", { destination: entregar.salida }).json?.task?.state, "integrated");
});
