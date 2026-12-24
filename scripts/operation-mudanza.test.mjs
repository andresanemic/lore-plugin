// Mudar operaciones de archivo sin perder ninguna: con varios procesos a la vez, con las que quedaron en otro documento y cortada a medias.
import { bytesDeOperaciones, conOperacion, execute, CLI, futuro, j, opcion, proyecto, run, tareaRevisada, conEstadoEnFases } from "../bench/operation-cli-fixture.mjs";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { loadOperationStateSync, migrateOperationsFile, saveOperationState, withOperationLock } from "../skills/vespi/core/operation-state.mjs";

const CONTRATO = { goal: "Cotejar", owner: "coordinador", authority: { spend: [] }, scope: "solo el árbol temporal", expected_effect: { kind: "none" }, done: "cotejo escrito", roles: ["worker", "verifier"], verifier: "otra" };
const encargo = (root, n) => ({ role: "worker", question: `Parte ${n}`, scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura local", output: { path: join(root, `parte-${n}.md`) }, timeoutMs: 600_000, nextCheckAt: futuro() });
const leer = (root, archivo) => readFileSync(join(root, archivo), "utf8");
const a_la_vez = (root, sub, carga, id) => execute(process.execPath, [CLI, "operation", sub, "--root", root, ...(id ? ["--id", id] : []), "--json", j(carga)], { encoding: "utf8" }).then((r) => JSON.parse(r.stdout.trim().split(/\r?\n/).pop()), () => null);
const BLOQUE = /<!-- vespi:operacion[^]*?<!-- \/vespi:operacion [^>]*-->/;

/** Una operación guardada en `notas/estado.md`, como la dejaba la 2.6.1, y un contrato que nombra ese documento y FASES.md. */
async function enOtroDocumento(t, { tarea = false } = {}) {
  const root = await proyecto(t), origen = await conOperacion(t);
  if (tarea) await tareaRevisada(origen.root, origen.id);
  mkdirSync(join(root, "notas")); writeFileSync(join(root, "AGENTS.md"), "<!-- lore:always-on -->\n- `FASES.md`\n- `notas/estado.md`\n<!-- /lore:always-on -->\n"); writeFileSync(join(root, "FASES.md"), "# Fases\n\nProsa.\n");
  writeFileSync(join(root, "notas", "estado.md"), `# Estado\n\n## Operaciones\n\n${BLOQUE.exec(leer(origen.root, "FASES.md"))[0]}\n\nFin.\n`);
  return { root, id: origen.id };
}

test("varios procesos abren operaciones a la vez en un proyecto sin ninguna, y no se pierde una sola confirmada", async (t) => {
  for (let ronda = 0; ronda < 6; ronda += 1) {
    const root = await proyecto(t); writeFileSync(join(root, "FASES.md"), "# Fases\n\nHola.\n");
    const abiertas = await Promise.all(Array.from({ length: 6 }, () => a_la_vez(root, "hold", CONTRATO)));
    for (const abierta of abiertas) { assert.equal(abierta?.ok, true); assert.equal(loadOperationStateSync(root, abierta.id).state, "prepared"); }
  }
});

test("abrir una operación muda las que hay mientras otros planifican en una de ellas, y sus tareas siguen todas", async (t) => {
  for (let ronda = 0; ronda < 4; ronda += 1) {
    const { root, id } = await conOperacion(t);
    const [abierta, ...planes] = await Promise.all([a_la_vez(root, "hold", CONTRATO), ...[1, 2, 3, 4, 5].map((n) => a_la_vez(root, "plan", encargo(root, n), id))]);
    assert.equal(abierta?.ok, true); assert.ok(planes.every((p) => p?.ok));
    assert.equal(loadOperationStateSync(root, id).tasks.length, 5); assert.equal(loadOperationStateSync(root, abierta.id).state, "prepared");
  }
});

test("la mudanza desde otro documento espera el cerrojo y no pisa lo que se escribió mientras esperaba", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await enOtroDocumento(t); const otra = run(["hold", "--root", root, "--json", j(CONTRATO)]).json.id;
  let mudanza;
  await withOperationLock(root, async () => {
    mudanza = a_la_vez(root, "migrate", { from: "notas/estado.md", apply: true });
    await new Promise((listo) => setTimeout(listo, 1_500));
    await saveOperationState(root, { ...loadOperationStateSync(root, otra), state: "authorized" });
  });
  assert.equal((await mudanza).applied, true);
  assert.equal(loadOperationStateSync(root, otra).state, "authorized"); assert.equal(loadOperationStateSync(root, id).state, "authorized");
});

test("si el archivo de estado todavía guarda operaciones, las de otro documento van con ellas y ninguna queda escondida", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await enOtroDocumento(t); const viva = await conOperacion(t);
  writeFileSync(join(root, "FASES.md"), leer(viva.root, "FASES.md"));
  const m = run(["migrate", "--root", root, "--json", j({ from: "notas/estado.md", apply: true })]); assert.equal(m.json.applied, true, m.err);
  assert.equal(existsSync(join(root, "OPERACIONES.md")), false); assert.match(leer(root, "notas/estado.md"), /vive en `FASES\.md`/);
  for (const cada of [id, viva.id]) assert.equal(run(["status", ...opcion(root, cada)]).json.ok, true);
  assert.equal(run(["entry", "--root", root]).json.misplaced, undefined);
  assert.deepEqual(run(["migrate", "--root", root, "--json", j({ apply: true })]).json.moved.sort(), [id, viva.id].sort());
  for (const cada of [id, viva.id]) assert.equal(run(["status", ...opcion(root, cada)]).json.ok, true);
});

test("una operación con una tarea verificada en otro documento también se muda: ahí nadie podía cerrarla", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await enOtroDocumento(t, { tarea: true }); const doc = leer(root, "notas/estado.md");
  const [, json] = /```json\s*([\s\S]*?)```/.exec(doc); const op = JSON.parse(json);
  op.tasks[0] = { ...op.tasks[0], state: "verified", verification: { evidence: { execution_receipt: { execution: { phaseSnapshots: [{ sourcePath: join(root, "FASES.md") }] } } } } };
  writeFileSync(join(root, "notas", "estado.md"), doc.replace(/^<!-- vespi:sello .*-->\r?\n/m, "").replace(json, () => `${JSON.stringify(op, null, 2)}\n`));
  assert.equal(run(["status", ...opcion(root, id)]).code, 1);
  assert.equal(run(["migrate", "--root", root, "--json", j({ from: "notas/estado.md", apply: true })]).json.applied, true);
  assert.equal(loadOperationStateSync(root, id).tasks[0].state, "verified");
  // Un recibo que ya no vale dice cómo rehacerlo, y ese comando funciona.
  assert.equal(run(["reopen", ...opcion(root, id), "--task", "t1", "--json", j({ by: "Ana", reason: "rehacer" })]).json.task.state, "blocked");
});

test("las que la 2.6.1 había mudado a un OPERACIONES.md en otra carpeta se nombran y se traen", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await enOtroDocumento(t);
  writeFileSync(join(root, "notas", "OPERACIONES.md"), `# Operaciones\n\n## Operaciones\n\n${BLOQUE.exec(leer(root, "notas/estado.md"))[0]}\n`); writeFileSync(join(root, "notas", "estado.md"), "# Estado\n");
  const e = run(["entry", "--root", root]); assert.equal(e.code, 3); assert.deepEqual(e.json.misplaced, [{ file: "notas/OPERACIONES.md", ids: [id], open: [id] }]);
  assert.equal(run(["migrate", "--root", root, "--json", /--json '(\{.*?\})'/.exec(e.json.instruction)[1]]).json.applied, true);
  assert.equal(run(["status", ...opcion(root, id)]).json.ok, true); assert.equal(run(["entry", "--root", root]).json.misplaced, undefined);
});

test("una mudanza cortada entre los dos archivos se repite y termina; si las copias difieren no se toca ninguna", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await conOperacion(t); const fases = join(root, "FASES.md"), original = leer(root, "FASES.md");
  chmodSync(fases, 0o444);
  const cortada = await migrateOperationsFile(root, { apply: true }).then(() => null, (error) => error); chmodSync(fases, 0o666);
  if (cortada) assert.match(cortada.message, /already in OPERACIONES\.md.*run the same command again/);
  else writeFileSync(fases, original); // en POSIX el renombrado no mira el permiso del archivo: se deja el corte a mano
  assert.equal(leer(root, "FASES.md"), original); assert.match(run(["entry", "--root", root]).json.instruction, /guardadas en FASES\.md/);
  assert.equal(run(["migrate", "--root", root, "--json", j({ apply: true })]).json.applied, true);
  assert.doesNotMatch(leer(root, "FASES.md"), /vespi:operacion/); assert.equal(leer(root, "OPERACIONES.md").match(/<!-- vespi:operacion/g).length, 1);
  assert.equal(run(["entry", "--root", root]).json.misplaced, undefined);

  writeFileSync(fases, original); assert.equal(run(["pause", ...opcion(root, id), "--json", "{}"]).code, 0); const antes = bytesDeOperaciones(root);
  const r = run(["migrate", "--root", root, "--json", j({ apply: true })]); assert.equal(r.code, 1); assert.match(r.json.error, /different copy.*by hand/);
  assert.equal(leer(root, "FASES.md"), original); assert.deepEqual(bytesDeOperaciones(root), antes);
});
