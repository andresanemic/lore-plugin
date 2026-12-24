import "../bench/temporal-propio.mjs";
// La CLI de operaciones contra un árbol de prueba: `entry` y la puerta de entrada. Cada comando imprime una línea JSON; un error sale con 1 y {ok:false, error}.
import { run, j, directo, proyecto, conOperacion, encargoDaimon } from "../bench/operation-cli-fixture.mjs";
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

// Dentro de Claude Code o de OpenCode la CLI anota qué operación sirve la sesión: las pruebas no dejan marcas a nombre de la sesión
// que las corre, ni dependen de en qué host se lanzó la suite.
for (const nombre of ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "OPENCODE"]) delete process.env[nombre];

// --- la puerta de entrada: `entry` ------------------------------------------
//
// `resume` es lo que el coordinador corre cuando YA sabe que hay una operacion. `entry` es lo que
// responde a la pregunta anterior: si hay algo abierto, y que es lo primero. Por eso no necesita
// `--id`: lo lee de FASES.md, y si no hay nada abierto dice que no hay y sale 0. Si hay algo abierto
// devuelve el veredicto del kernel, el siguiente paso y el pendiente por rol, y sale distinto de
// cero nombrando el archivo exacto: un puntero que no puede fallar en voz alta no es una puerta.

test("entry en una raiz sin operacion responde breve y sale 0", async (t) => {
  const root = await proyecto(t);
  const e = run(["entry", "--root", root]);
  assert.equal(e.code, 0, e.err);
  assert.equal(e.json.ok, true);
  assert.equal(e.json.open, false);
});

test("entry con una operacion abierta da el veredicto, el siguiente paso y el pendiente por rol", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const e = run(["entry", "--root", root]);
  assert.equal(e.json.open, true);
  assert.equal(e.json.id, id);
  assert.equal(e.json.allowed, true);
  assert.equal(e.json.reason, "fresh");
  assert.equal(e.json.state, "authorized");
  assert.equal(e.json.next_step, "dispatch t1");
  assert.equal(e.json.pending_by_role.length, 1);
  assert.equal(e.json.pending_by_role[0].role, "daimon");
  assert.equal(e.json.pending_by_role[0].tasks[0].id, "t1");
  assert.equal(e.json.pending_by_role[0].tasks[0].state, "proposed");
});

test("entry con una operacion abierta SALE DISTINTO DE CERO y nombra el archivo a abrir", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const e = run(["entry", "--root", root]);
  assert.notEqual(e.code, 0, "una operacion abierta no puede salir como si no hubiera nada que abrir");
  assert.equal(e.json.ok, false);
  assert.equal(e.json.file, `OPERACIONES.md#${id}`);
  assert.equal(e.json.file_to_open, join(root, "OPERACIONES.md"));
  assert.match(e.err, new RegExp(`OPERACIONES\\.md#${id}`));
});

test("entry no necesita --id: lee la operacion abierta de FASES.md", async (t) => {
  const { root, id } = await conOperacion(t);
  const e = run(["entry", "--root", root]);
  assert.equal(e.json.id, id);
});

test("entry sin --root falla nombrando la raiz y no crea archivos", async (t) => {
  const root = await proyecto(t);
  const e = run(["entry"]);
  assert.notEqual(e.code, 0);
  assert.match(e.json.error, /--root/);
  assert.deepEqual(await import("node:fs/promises").then(({ readdir }) => readdir(root)), []);
});

test("entry de una operacion solo preparada dice que hay que autorizar, y sigue sin ser 0", async (t) => {
  const { root, id } = await conOperacion(t, { autorizar: false });
  const e = run(["entry", "--root", root]);
  assert.equal(e.json.open, true);
  assert.equal(e.json.state, "prepared");
  // `prepared` no bloquea la reanudacion: lo que no deja correr una tarea sin autorizacion es el
  // dispatch, no el veredicto. La puerta por eso dice lo que falta, `authorize`, en vez de
  // inventarse un motivo de parada.
  assert.equal(e.json.reason, "fresh");
  assert.equal(e.json.next_step, "authorize");
  assert.equal(e.json.declared_next_action, "authorize");
  assert.notEqual(e.code, 0);
});

test("entry delega el veredicto en el mismo camino que resume", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const entry = run(["entry", "--root", root]).json;
  const resume = run(["resume", "--root", root, "--id", id]).json;
  assert.equal(entry.id, resume.id);
  assert.equal(entry.allowed, resume.allowed);
  assert.equal(entry.reason, resume.reason);
  assert.equal(entry.state, resume.state);
});

// --- el modulo tiene que poder ejecutarse a si mismo ------------------------------
//
// `operation-cli.mjs` exportaba `runOperationCli` y no se llamaba: invocado como comando
// —la forma que su propio `usage()` anuncia— no imprimia nada y salia 0. Un ok vacio es peor
// que un fallo: quien lo copiaba se iba con la certeza de haber preguntado. Y la puerta que
// acababa de construirse quedaba sin usar justo por ese camino.

test("invocado directo, el modulo responde: la capacidad central no devuelve un ok vacio", async (t) => {
  const root = await proyecto(t);
  const e = directo(["entry", "--root", root]);
  assert.equal(e.code, 0, `sin linea JSON: ${JSON.stringify({ code: e.code, out: e.out, err: e.err })}`);
  assert.notEqual(e.json, null, `stdout vacio y salida 0: ${JSON.stringify(e.out)}`);
  assert.equal(e.json.gate, "operation_entry");
  assert.equal(e.json.open, false);
});

test("invocado directo, la puerta sale distinto de cero igual que por la facade", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const e = directo(["entry", "--root", root]);
  assert.notEqual(e.code, 0, "una operacion abierta no puede salir 0 por el camino directo");
  assert.equal(e.json.ok, false);
  assert.equal(e.json.id, id);
  assert.match(e.err, new RegExp(`OPERACIONES\\.md#${id}`));
});

test("invocado directo, un subcomando desconocido sale con 2 y el uso", () => {
  const r = directo(["bogus"]);
  assert.equal(r.code, 2, `salio ${r.code} sin decir nada: ${JSON.stringify(r)}`);
  assert.match(r.err, /hold/);
  assert.match(r.err, /dispatch/);
});

test("invocado directo, un error sale con 1 y su motivo, no con un silencio", async (t) => {
  const root = await proyecto(t);
  const e = directo(["status", "--root", root, "--id", "op-inexistente"]);
  assert.equal(e.code, 1);
  assert.equal(e.json.ok, false);
  assert.match(e.json.error, /op-inexistente/);
  assert.match(e.err, /op-inexistente/);
});

test("la facade y el modulo directo dicen exactamente lo mismo", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const porFacade = run(["status", "--root", root, "--id", id]);
  const porModulo = directo(["status", "--root", root, "--id", id]);
  assert.equal(porModulo.code, porFacade.code);
  assert.deepEqual(porModulo.json, porFacade.json);
});
