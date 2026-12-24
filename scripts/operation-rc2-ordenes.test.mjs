// RC2, R8 y R9: tres cosas que se vieron usando la versión anterior en una operación de noventa tareas.
import { conOperacion, encargoDaimon, j, opcion, run } from "../bench/operation-cli-fixture.mjs";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { loadOperationStateSync } from "../skills/vespi/core/operation-state.mjs";

const trabajo = (root, n = 1) => ({ ...encargoDaimon(root), role: "worker", question: `Parte ${n}`, scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura", output: { path: join(root, `parte-${n}.md`) } });
const fuera = (by) => ({ externalExecutor: by, launchEvidence: `lanzado con ${by}` });

test("review acepta los hallazgos como lista o como número, y guarda la lista", async (t) => {
  for (const [findings, cuenta, lista] of [[["título que promete de más", "falta un límite"], 2, ["título que promete de más", "falta un límite"]], [3, 3, undefined]]) {
    const { root, id } = await conOperacion(t);
    run(["plan", ...opcion(root, id), "--json", j(trabajo(root))]); run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j(fuera("uno"))]);
    writeFileSync(join(root, "parte-1.md"), "entrega\n"); run(["receive", ...opcion(root, id), "--task", "t1", "--json", j({ path: join(root, "parte-1.md") })]);
    const r = run(["review", ...opcion(root, id), "--task", "t1", "--json", j({ verdict: "changes_requested", reviewer: "otra", checked: ["scope", "sources", "risks"], notes: "dos cosas", findings })]);
    assert.equal(r.code, 0, r.err);
    const { review } = loadOperationStateSync(root, id).tasks[0]; assert.equal(review.findings, cuenta); assert.deepEqual(review.findings_list, lista);
  }
  const { root, id } = await conOperacion(t);
  run(["plan", ...opcion(root, id), "--json", j(trabajo(root))]); run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j(fuera("uno"))]);
  writeFileSync(join(root, "parte-1.md"), "entrega\n"); run(["receive", ...opcion(root, id), "--task", "t1", "--json", j({ path: join(root, "parte-1.md") })]);
  const malo = run(["review", ...opcion(root, id), "--task", "t1", "--json", j({ verdict: "changes_requested", reviewer: "otra", checked: ["scope", "sources", "risks"], notes: "x", findings: ["bien", ""] })]);
  assert.notEqual(malo.code, 0); assert.match(malo.json.error, /findings.*lista de textos o.*número/);
  assert.match(run(["review", "--help"]).out, /findings: una lista de textos o un número/);
});

test("relanzar fuera una tarea en marcha con otro ejecutor queda registrado, con quién la tuvo antes; repetir el mismo sigue negado", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", ...opcion(root, id), "--json", j(trabajo(root))]);
  assert.equal(run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j(fuera("opencode/modelo-sin-cuota"))]).code, 0);
  const igual = run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j(fuera("opencode/modelo-sin-cuota"))]);
  assert.notEqual(igual.code, 0); assert.match(igual.json.error, /already running/); assert.match(igual.json.error, /replaces: "opencode\/modelo-sin-cuota"/);
  // Otro nombre sin decir a quién reemplaza tampoco: serían dos ejecutores declarados para una sola salida.
  assert.notEqual(run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j(fuera("opencode/otro-modelo"))]).code, 0);
  assert.notEqual(run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j({ ...fuera("opencode/otro-modelo"), replaces: "alguien más" })]).code, 0);
  const otro = run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j({ ...fuera("opencode/otro-modelo"), replaces: "opencode/modelo-sin-cuota" })]);
  assert.equal(otro.code, 0, otro.err);
  const tarea = loadOperationStateSync(root, id).tasks[0];
  assert.equal(tarea.state, "running"); assert.equal(tarea.executor.by, "opencode/otro-modelo");
  assert.deepEqual(tarea.previous_executors.map(({ by, replaced }) => [by, replaced]), [["opencode/modelo-sin-cuota", true]]);
});

test("el aviso de peso del archivo de operaciones sale al cruzar un tramo, no en cada comando", async (t) => {
  const { root, id } = await conOperacion(t); const archivo = join(root, "OPERACIONES.md");
  writeFileSync(archivo, `${readFileSync(archivo, "utf8")}\n<!-- ${"relleno ".repeat(11_000)} -->\n`); // unos 88 KB: bajo el umbral de 100
  const avisos = [], largo = { 2: 20_000, 4: 60_000 };
  for (let n = 1; n <= 6; n += 1) {
    // Por archivo: una carga así de larga no cabe en la línea de comandos de Windows.
    writeFileSync(join(root, "carga.json"), j({ ...trabajo(root, n), scope: `archivo temporal ${"x".repeat(largo[n] ?? 10)}` }));
    const r = run(["plan", ...opcion(root, id), "--file", join(root, "carga.json")]);
    assert.equal(r.code, 0, String(r.err)); avisos.push(/pesa \d+ KB/.test(String(r.err)));
  }
  // El segundo cruza los 100 KB y el cuarto, otro tramo de 50: los demás callan, aunque el archivo siga pesado.
  assert.deepEqual(avisos, [false, true, false, true, false, false]);
});

test("no se relanza una tarea que ya se vio salir, ni un ejecutor se reemplaza a sí mismo; replaces sin tarea en marcha se dice", async (t) => {
  const { root, id } = await conOperacion(t); const op = [...opcion(root, id), "--task", "t1"];
  run(["plan", ...opcion(root, id), "--json", j(trabajo(root))]);
  const sinMarcha = run(["dispatch", ...op, "--json", j({ ...fuera("uno"), replaces: "nadie" })]);
  assert.notEqual(sinMarcha.code, 0); assert.match(sinMarcha.json.error, /replaces/);
  run(["dispatch", ...op, "--json", j(fuera("uno"))]);
  assert.notEqual(run(["dispatch", ...op, "--json", j({ ...fuera("uno"), replaces: "uno" })]).code, 0, "el mismo nombre no es un relanzamiento");
  // Como si un host la hubiera visto salir: ya no es solo una declaración, y declarar a otro sería tener dos ejecutores.
  const archivo = join(root, "OPERACIONES.md");
  writeFileSync(archivo, readFileSync(archivo, "utf8").replace(/^<!-- vespi:sello .*-->\r?\n/gm, "").replace(/\s*"external": true,\s*"declared": true,/, ""));
  const vista = run(["dispatch", ...op, "--json", j({ ...fuera("otro"), replaces: "uno" })]);
  assert.notEqual(vista.code, 0); assert.match(vista.json.error, /already running/);
});

test("lo dicho sobre el peso es de cada archivo, y vuelve a decirse si el archivo se achica y crece otra vez", async (t) => {
  const avisa = (root, id, n, largo) => { writeFileSync(join(root, "carga.json"), j({ ...trabajo(root, n), scope: `archivo temporal ${"x".repeat(largo)}` })); const r = run(["plan", ...opcion(root, id), "--file", join(root, "carga.json")]); assert.equal(r.code, 0, String(r.err)); return /pesa \d+ KB/.test(String(r.err)); };
  const a = await conOperacion(t), b = await conOperacion(t);
  for (const { root } of [a, b]) { const archivo = join(root, "OPERACIONES.md"); writeFileSync(archivo, `${readFileSync(archivo, "utf8")}\n<!-- ${"relleno ".repeat(11_000)} -->\n`); }
  assert.equal(avisa(a.root, a.id, 1, 20_000), true); assert.equal(avisa(b.root, b.id, 1, 20_000), true, "otro archivo no hereda lo dicho en el primero");
  assert.equal(avisa(a.root, a.id, 2, 10), false);
  const archivo = join(a.root, "OPERACIONES.md"); writeFileSync(archivo, readFileSync(archivo, "utf8").replace(/<!-- (?:relleno )+-->\n/, ""));
  assert.equal(avisa(a.root, a.id, 3, 10), false, "bajo el umbral no avisa, y lo dicho se olvida");
  writeFileSync(archivo, `${readFileSync(archivo, "utf8")}\n<!-- ${"relleno ".repeat(9_000)} -->\n`);
  assert.equal(avisa(a.root, a.id, 4, 30_000), true, "vuelve a cruzar el umbral: se dice de nuevo");
});
