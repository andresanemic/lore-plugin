import "../bench/temporal-propio.mjs";
// La CLI de operaciones contra un árbol de prueba: escrituras a la vez, sesión que sirve y hoja. Cada comando imprime una línea JSON; un error sale con 1 y {ok:false, error}.
import { proofAt } from "../bench/verification-fixture.mjs";
import { CLI, MODULO, execute, run, j, futuro, command, waitForFile, readyToReceive, directo, proyecto, conOperacion, encargoDaimon, conSesion, marcas, conEstadoEnFases } from "../bench/operation-cli-fixture.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync as escribe } from "node:fs";
import { access, mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import test from "node:test";
import { readOperation } from "../skills/vespi/core/vespi.mjs";
import { createArtifact, OPERATION_LOCK_LIMITS, saveOperationState, transitionArtifact, operationsFileOf } from "../skills/vespi/core/operation-state.mjs";
import { SESSION_DIR, readServedOperation } from "../hooks/lore-state.mjs";

// Dentro de Claude Code o de OpenCode la CLI anota qué operación sirve la sesión: las pruebas no dejan marcas a nombre de la sesión
// que las corre, ni dependen de en qué host se lanzó la suite.
for (const nombre of ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "OPENCODE"]) delete process.env[nombre];

test("NC1: una mutación CLI concurrente conserva receive y self-report bajo un cerrojo compartido", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await conOperacion(t);
  const output = await readyToReceive(root, id);
  const signal = join(root, "receive.ready");
  const resume = join(root, "receive.go");
  const probe = join(root, "pause-read.cjs");
  await writeFile(probe, [
    'const { promises: fs } = require("node:fs");',
    'const read = fs.readFile;',
    'const { TEST_PATH, TEST_SIGNAL, TEST_RESUME } = process.env;',
    'fs.readFile = async function(file, ...options) {',
    '  if (file === TEST_PATH) {',
    '    await fs.writeFile(TEST_SIGNAL, "read");',
    '    while (true) {',
    '      try { await fs.access(TEST_RESUME); break; }',
    '      catch (error) { if (error.code !== "ENOENT") throw error; }',
    '      await new Promise(done => setTimeout(done, 10));',
    '    }',
    '  }',
    '  return read.call(fs, file, ...options);',
    '};',
    'require("node:module").syncBuiltinESMExports();',
  ].join("\n"));
  const pending = command(root, "receive", { path: output }, id, "t1", { TEST_PATH: output, TEST_SIGNAL: signal, TEST_RESUME: resume }, probe);
  pending.catch(() => {});
  const annotationSignal = join(root, "annotation.ready");
  const annotationProbe = join(root, "signal-lock.cjs");
  await writeFile(annotationProbe, [
    'const { promises: fs } = require("node:fs");',
    'const open = fs.open;',
    'fs.open = async function(file, ...options) {',
    '  if (file === process.env.TEST_PATH) await fs.writeFile(process.env.TEST_SIGNAL, "lock attempted");',
    '  return open.call(fs, file, ...options);',
    '};',
    'require("node:module").syncBuiltinESMExports();',
  ].join("\n"));
  let annotation;
  try {
    await waitForFile(signal);
    annotation = command(root, "self-report", { report: { reported_by: "user", raw_quote: "informe declarado por la persona" } }, id, null,
      { TEST_PATH: join(root, "FASES.md.lock"), TEST_SIGNAL: annotationSignal }, annotationProbe);
    annotation.catch(() => {});
    await waitForFile(annotationSignal);
  } finally {
    await writeFile(resume, "");
    await Promise.allSettled([pending, annotation]);
  }
  const receipt = JSON.parse((await pending).stdout);
  const report = JSON.parse((await annotation).stdout);
  const saved = await readOperation({ root, id });
  assert.equal(receipt.task.state, "received");
  assert.equal(report.ok, true);
  assert.deepEqual(saved.self_report, report.self_report);
  assert.equal(saved.tasks[0].state, "received", "self-report persistio la copia anterior de la tarea");
});

test("NC2: un receive conserva su cerrojo envejecido mientras su proceso sigue vivo", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await conOperacion(t);
  const output = await readyToReceive(root, id);
  const lock = join(root, "FASES.md.lock");
  const fases = join(root, "FASES.md");
  const signal = join(root, "save.ready");
  const resume = join(root, "save.go");
  const contended = join(root, "lock.contended");
  const probe = join(root, "pause-save.cjs");
  await writeFile(probe, [
    'const { promises: fs } = require("node:fs");',
    'const { open, rename } = fs;',
    'const { TEST_PATH, TEST_SIGNAL, TEST_RESUME, TEST_LOCK, TEST_CONTENDED } = process.env;',
    'let attempts = 0;',
    'fs.open = async function(file, ...options) {',
    '  if (file === TEST_LOCK && ++attempts === 2) await fs.writeFile(TEST_CONTENDED, "waiting");',
    '  return open.call(fs, file, ...options);',
    '};',
    'fs.rename = async function(from, to, ...options) {',
    '  if (to === TEST_PATH) {',
    '    await fs.writeFile(TEST_SIGNAL, "save");',
    '    while (true) {',
    '      try { await fs.access(TEST_RESUME); break; }',
    '      catch (error) { if (error.code !== "ENOENT") throw error; }',
    '      await new Promise(done => setTimeout(done, 10));',
    '    }',
    '  }',
    '  return rename.call(fs, from, to, ...options);',
    '};',
    'require("node:module").syncBuiltinESMExports();',
  ].join("\n"));
  const first = command(root, "receive", { path: output }, id, "t1", { TEST_PATH: fases, TEST_SIGNAL: signal, TEST_RESUME: resume }, probe);
  first.catch(() => {});
  let second;
  try {
    await waitForFile(signal);
    const owner = JSON.parse(await readFile(lock, "utf8"));
    const old = new Date(Date.now() - OPERATION_LOCK_LIMITS.staleMs - 1_000);
    await utimes(lock, old, old);
    second = command(root, "receive", { path: output }, id, "t1", { TEST_LOCK: lock, TEST_CONTENDED: contended }, probe);
    const settled = second.then(() => "finished", () => "rejected");
    assert.equal(await Promise.race([waitForFile(contended).then(() => "waiting"), settled]), "waiting");
    assert.equal(JSON.parse(await readFile(lock, "utf8")).token, owner.token);
  } finally {
    await writeFile(resume, "");
    await Promise.allSettled([first, second]);
  }
  const results = await Promise.allSettled([first, Promise.resolve(second)]);
  assert.equal(results[0].status, "fulfilled");
  assert.equal(JSON.parse(results[0].value.stdout).task.state, "received");
  assert.equal(results[1].status, "rejected");
  assert.match(results[1].reason.stderr, /needs a running task/);
  assert.equal((await readOperation({ root, id })).tasks[0].state, "received");
});

test("plan conserva el encargo anterior al añadir una version corregida a la misma operacion", async (t) => {
  const { root, id } = await conOperacion(t);
  const spec = (question, scope, output) => ({
    role: "worker", question, scope, done_criterion: "la correccion coincide con el alcance", proof: "cotejo local",
    output: { path: join(root, output) }, timeoutMs: 600_000, nextCheckAt: futuro(60_000),
  });
  const first = run(["plan", "--root", root, "--id", id, "--json", j(spec("corrige titulo inicial", "archivo inicial", "v1.md"))]);
  assert.equal(first.json.task, "t1");
  const second = run(["plan", "--root", root, "--id", id, "--json", j(spec("corrige tambien el subtitulo", "titulo y subtitulo", "v2.md"))]);
  assert.equal(second.json.task, "t2");
  const after = await readOperation({ root, id });
  assert.equal(after.id, id);
  assert.equal(after.state, "authorized");
  assert.deepEqual(after.authority.spend, []);
  assert.equal(after.tasks[0].question, "corrige titulo inicial");
  assert.equal(after.tasks[0].scope, "archivo inicial");
  assert.equal(after.tasks[1].question, "corrige tambien el subtitulo");
  assert.equal(after.tasks[1].scope, "titulo y subtitulo");
  assert.equal(after.tasks[1].state, "proposed");
  assert.equal(after.tasks[1].executor, null);
});

// Poda de una operación viva: se mueve a un archivo lo terminado y se conserva lo que sigue en juego.
async function operacionConTareas(t) {
  const { root, id } = await conOperacion(t);
  for (const n of [1, 2, 3, 4]) {
    const spec = { role: "worker", question: `Tarea ${n}`, scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura local", output: { path: join(root, `salida-${n}.md`) }, timeoutMs: 600_000, nextCheckAt: futuro() };
    assert.equal(run(["plan", "--root", root, "--id", id, "--json", j(spec)]).json.ok, true);
  }
  const artifact = await readOperation({ root, id });
  const estados = { t1: "integrated", t2: "cancelled", t3: "received", t4: "integrated" };
  await saveOperationState(root, { ...artifact, tasks: artifact.tasks.map((task) => ({ ...task, state: estados[task.id] ?? task.state })) });
  return { root, id };
}
test("migrate sin apply cuenta qué movería y no toca ningún archivo", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await operacionConTareas(t);
  const antes = await readFile(join(root, "FASES.md"), "utf8");
  const r = run(["migrate", "--root", root]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.applied, false);
  assert.deepEqual(r.json.moved, [id]);
  assert.ok(r.json.fases_bytes_after < r.json.fases_bytes_before);
  assert.equal(await readFile(join(root, "FASES.md"), "utf8"), antes);
  await assert.rejects(access(join(root, "OPERACIONES.md")));
});
test("migrate con apply deja la operación idéntica en OPERACIONES.md y una línea de puntero en FASES.md", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await operacionConTareas(t);
  const antesOperacion = await readOperation({ root, id });
  await writeFile(join(root, "FASES.md"), "# FASES\n\n## Estado vigente\n\nTexto humano que no se mueve.\n\n" + (await readFile(join(root, "FASES.md"), "utf8")).replace(/^# FASES\s*/, ""));
  const r = run(["migrate", "--root", root, "--json", j({ apply: true })]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.applied, true);
  const fases = await readFile(join(root, "FASES.md"), "utf8");
  assert.doesNotMatch(fases, /vespi:operacion/);
  assert.match(fases, /Texto humano que no se mueve\./);
  assert.match(fases, /El estado de las operaciones vive en `OPERACIONES\.md`/);
  assert.match(await readFile(join(root, "OPERACIONES.md"), "utf8"), new RegExp("vespi:operacion " + id));
  assert.deepEqual(await readOperation({ root, id }), antesOperacion);
  const movidas = await readFile(join(root, "OPERACIONES.md"), "utf8");
  const otra = run(["migrate", "--root", root, "--json", j({ apply: true })]);
  assert.deepEqual([otra.code, otra.json.applied, otra.json.moved], [0, false, []], "pedirla otra vez no mueve nada y no es un error");
  assert.equal(await readFile(join(root, "OPERACIONES.md"), "utf8"), movidas); assert.equal(await readFile(join(root, "FASES.md"), "utf8"), fases);
});
test("tras migrar, una operación nueva y los cambios de la vieja se escriben en OPERACIONES.md y FASES.md no cambia", async (t) => {
  const { root, id } = await operacionConTareas(t);
  assert.equal(run(["migrate", "--root", root, "--json", j({ apply: true })]).code, 0);
  const fases = await readFile(join(root, "FASES.md"), "utf8");
  const spec = { role: "worker", question: "Tarea nueva", scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura local", output: { path: join(root, "salida-9.md") }, timeoutMs: 600_000, nextCheckAt: futuro() };
  assert.equal(run(["plan", "--root", root, "--id", id, "--json", j(spec)]).json.ok, true);
  assert.match(await readFile(join(root, "OPERACIONES.md"), "utf8"), /Tarea nueva/);
  assert.equal(await readFile(join(root, "FASES.md"), "utf8"), fases);
  assert.equal(run(["entry", "--root", root]).json.open !== undefined, true);
});
test("compact sin apply muestra qué movería y no toca FASES.md", async (t) => {
  const { root, id } = await operacionConTareas(t);
  const antes = await readFile(join(root, "FASES.md"), "utf8");
  const r = run(["compact", "--root", root, "--id", id]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.applied, false);
  assert.deepEqual(r.json.moved, ["t1", "t2"]);
  assert.equal(await readFile(join(root, "FASES.md"), "utf8"), antes);
});
test("compact con apply archiva con sha256 verificable, deja lo vivo y no reutiliza números de tarea", async (t) => {
  const { root, id } = await operacionConTareas(t);
  const r = run(["compact", "--root", root, "--id", id, "--json", j({ apply: true })]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json.moved, ["t1", "t2"]);
  const archivo = await readFile(join(root, r.json.archive.file), "utf8");
  assert.equal(createHash("sha256").update(archivo).digest("hex"), r.json.archive.sha256);
  assert.deepEqual(JSON.parse(archivo).tasks.map((task) => task.id), ["t1", "t2"]);
  const artefacto = await readOperation({ root, id });
  assert.deepEqual(artefacto.tasks.map((task) => task.id), ["t3", "t4"]);
  assert.equal(artefacto.archived_tasks.last_task_number, 4);
  assert.equal(artefacto.archived_tasks.count, 2);
  const nueva = run(["plan", "--root", root, "--id", id, "--json", j({ role: "worker", question: "Tarea 5", scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura local", output: { path: join(root, "salida-5.md") }, timeoutMs: 600_000, nextCheckAt: futuro() })]);
  assert.equal(nueva.json.ok, true, nueva.err);
  assert.equal((await readOperation({ root, id })).tasks.at(-1).id, "t5");
});
test("compact deja las tareas recibidas salvo que se declare includeReceived, y una segunda poda no repite", async (t) => {
  const { root, id } = await operacionConTareas(t);
  const r = run(["compact", "--root", root, "--id", id, "--json", j({ apply: true, includeReceived: true })]);
  assert.deepEqual(r.json.moved, ["t1", "t2", "t3"]);
  const otra = run(["compact", "--root", root, "--id", id, "--json", j({ apply: true })]);
  assert.deepEqual(otra.json.moved, []);
  assert.equal(otra.json.applied, false);
  assert.equal((await readOperation({ root, id })).archived_tasks.files.length, 1);
});
test("compact retiene una tarea terminada que otra parte de la operación cita", async (t) => {
  const { root, id } = await operacionConTareas(t);
  const artifact = await readOperation({ root, id });
  await saveOperationState(root, { ...artifact, tasks: artifact.tasks.map((task) => task.id === "t4" ? { ...task, depends_on: ["t1"] } : task) });
  const r = run(["compact", "--root", root, "--id", id, "--json", j({ apply: true })]);
  assert.deepEqual(r.json.moved, ["t2"]);
  assert.deepEqual(r.json.retained.map((item) => item.id).sort(), ["t1", "t4"]);
  assert.ok((await readOperation({ root, id })).tasks.some((task) => task.id === "t1"));
});
test("compact retiene la última tarea integrada y la que compone una salida final: el cierre solo mira las vivas", async (t) => {
  const { root, id } = await operacionConTareas(t);
  const artifact = await readOperation({ root, id });
  await saveOperationState(root, { ...artifact, tasks: artifact.tasks.map((task) => task.id === "t1" ? { ...task, final_output: "f1" } : task) });
  const r = run(["compact", "--root", root, "--id", id, "--json", j({ apply: true })]);
  assert.deepEqual(r.json.moved, ["t2"]);
  const razones = Object.fromEntries(r.json.retained.map((item) => [item.id, item.reason]));
  assert.match(razones.t1, /salida final f1/);
  assert.match(razones.t4, /última tarea integrada/);
});
test("compact reconoce el id citado dentro de un texto vivo, con límites de palabra", async (t) => {
  const { root, id } = await operacionConTareas(t);
  const artifact = await readOperation({ root, id });
  await saveOperationState(root, { ...artifact, tasks: artifact.tasks.map((task) => task.id === "t3" ? { ...task, context: "Contrastar el resultado con t1 antes de continuar; no es t10." } : task) });
  const citada = run(["compact", "--root", root, "--id", id]);
  assert.deepEqual(citada.json.moved, ["t2"]);
  assert.ok(citada.json.retained.some((item) => item.id === "t1"));
  await saveOperationState(root, { ...artifact, tasks: artifact.tasks.map((task) => task.id === "t3" ? { ...task, context: "No tiene que ver con t10 ni con t100." } : task) });
  assert.deepEqual(run(["compact", "--root", root, "--id", id]).json.moved, ["t1", "t2"]);
});
test("cerrar una operación podada conserva el manifiesto del archivo", async (t) => {
  const root = await proyecto(t);
  const manifiesto = { last_task_number: 3, count: 1, files: [{ file: "FASES-archivo/x.json", sha256: "a".repeat(64), ids: ["t1"], at: "2026-12-05T00:00:00.000Z" }] };
  let artifact = createArtifact({ goal: "Cerrar tras podar", owner: "coordinador", scope: "cotejo local", expected_effect: { kind: "none" }, done: "recibo verificado", roles: ["worker", "advisor", "verifier"], verifier: "coordinador" });
  for (const state of ["authorized", "running", "received", "reviewed", "verified"]) artifact = transitionArtifact(artifact, { state, note: `avanza a ${state}` });
  artifact = { ...artifact, archived_tasks: manifiesto, tasks: [{ id: "t2", state: "integrated", executor: { by: "worker/model" }, review: { by: "advisor/model" }, verification: { by: "verifier/model", executed: true, evidence: {} } }], verification: { verified: true, by: "verificador", observed: true } };
  artifact = transitionArtifact(artifact, { state: "closed", note: "cierre verificado" });
  await saveOperationState(root, artifact);
  assert.deepEqual((await readOperation({ root, id: artifact.id })).archived_tasks, manifiesto);
});
test("una escritura que deja FASES.md sobre 100 KB avisa por stderr sin cambiar la línea de stdout", async (t) => {
  conEstadoEnFases(t);
  const { root, id } = await conOperacion(t);
  // Queda a 40 bytes del umbral: el aviso sale cuando una escritura lo cruza, no en cada comando sobre un archivo que ya pesa.
  const previo = await readFile(join(root, "FASES.md"), "utf8");
  await writeFile(join(root, "FASES.md"), `${previo}\n${"r".repeat(100 * 1024 - Buffer.byteLength(previo) - 42)}\n`);
  const r = run(["pause", "--root", root, "--id", id, "--json", j({ note: "pausa de prueba" })]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.err, /FASES\.md pesa \d+ KB.*operation compact/);
  assert.equal(r.json.ok, true);
});

// 2.6.2 — la hoja de la operación. El ejemplo que la ayuda muestra se prueba tal como está escrito: un ejemplo que la CLI rechaza
// es peor que ninguno, porque es lo primero que se copia.
test("sheet acepta el ejemplo de su propia ayuda, muestra la hoja sin carga y rechaza con código distinto de cero", async (t) => {
  const { root, id } = await conOperacion(t);
  const ayuda = run(["no-existe"]).err;
  assert.match(ayuda, /^  sheet      \{meta, quienJuega, donde, criterio, pasoEnCurso\}  la hoja de la operación; sin carga, la muestra$/m);
  const ejemplo = /^\s+--json '(\{"meta":.*\})'$/m.exec(ayuda)?.[1];
  assert.ok(ejemplo, "la ayuda trae, bajo la línea de sheet, un ejemplo de carga");
  assert.match(ejemplo, /…/);
  const carga = JSON.parse(ejemplo.replaceAll("…", "texto de prueba"));
  assert.deepEqual(carga.donde, { plan: "specs/plan.md" });
  assert.deepEqual(carga.criterio, ["lore/principios.md#Encabezado"]);
  await mkdir(join(root, "lore"), { recursive: true });
  await writeFile(join(root, "lore", "principios.md"), "# Principios\n\n## Encabezado\n\nCuerpo de la ley.\n");

  const sinHoja = run(["sheet", "--root", root, "--id", id]);
  assert.notEqual(sinHoja.code, 0);
  assert.equal(sinHoja.json.ok, false);
  assert.match(sinHoja.json.error, /no tiene hoja/);

  const escrita = run(["sheet", "--root", root, "--id", id, "--json", j(carga)]);
  assert.equal(escrita.code, 0, escrita.err);
  assert.equal(escrita.json.ok, true);
  assert.equal(escrita.json.path, join(root, `HOJA-${id}.md`));
  assert.equal(escrita.json.bytes, (await readFile(escrita.json.path)).length);
  assert.deepEqual(escrita.json.criterion.map((each) => each.pointer), ["lore/principios.md#Encabezado"]);
  // Enmienda 1 (2026-12-22): el tope se mide rendida, y el comando dice qué se exigiría en cada host en vez de entregarse.
  assert.ok(escrita.json.renderedBytes > escrita.json.bytes);
  assert.deepEqual(escrita.json.reopen.map((each) => each.host), ["claude", "codex", "opencode"]);
  const exigidoEn = (salida, host) => salida.json.reopen.find((each) => each.host === host).required;
  assert.deepEqual(exigidoEn(escrita, "claude"), []);
  assert.deepEqual(exigidoEn(escrita, "codex"), ["hoja", "lore/principios.md#Encabezado"]);
  assert.match(escrita.json.reopenNote, /capacidad/);

  // La carga por archivo escribe, no muestra.
  await writeFile(join(root, "carga.json"), j({ ...carga, meta: "desde un archivo" }));
  const porArchivo = run(["sheet", "--root", root, "--id", id, "--file", join(root, "carga.json")]);
  assert.equal(porArchivo.code, 0, porArchivo.err);
  assert.equal(porArchivo.json.path, join(root, `HOJA-${id}.md`));
  assert.equal(porArchivo.json.text, undefined);
  assert.match(run(["sheet", "--root", root, "--id", id]).json.text, /desde un archivo/);

  // Un criterio de más de 6 KB se acepta: el comando dice cuánto pesa, en cuántos tramos se exigiría y en qué hosts.
  await writeFile(join(root, "lore", "larga.md"), `## Ley larga\n\n${Array.from({ length: 60 }, (_, i) => `a${i} ${"a".repeat(190)}`).join("\n")}\n\n### Un pedazo\n\nCorto.\n`);
  const pesada = run(["sheet", "--root", root, "--id", id, "--json", j({ ...carga, criterio: ["lore/principios.md#Encabezado", "lore/larga.md#Ley larga"] })]);
  assert.equal(pesada.code, 0, pesada.err);
  assert.ok(pesada.json.criterion[1].bytes > 6144 && pesada.json.criterion[1].reads.length >= 2);
  assert.match(pesada.json.notes.join(" "), /lore\/larga\.md#Ley larga[\s\S]*1 subtítulo:[\s\S]*apunta/);
  assert.deepEqual(exigidoEn(pesada, "claude"), ["lore/larga.md#Ley larga"]);
  assert.deepEqual(exigidoEn(pesada, "opencode"), []);
  assert.equal(run(["sheet", "--root", root, "--id", id, "--json", j(carga)]).code, 0);

  const mostrada = run(["sheet", "--root", root, "--id", id]);
  assert.equal(mostrada.code, 0, mostrada.err);
  assert.equal(mostrada.json.ok, true);
  assert.match(mostrada.json.text, /texto de prueba[\s\S]*## Marcador[\s\S]*estado: authorized/);

  const rechazada = run(["sheet", "--root", root, "--id", id, "--json", j({ ...carga, criterio: ["lore/principios.md#No existe"] })]);
  assert.notEqual(rechazada.code, 0);
  assert.equal(rechazada.json.ok, false);
  assert.match(rechazada.json.error, /No existe/);
  assert.match(run(["sheet", "--root", root, "--id", id]).json.text, /texto de prueba/, "un rechazo no toca la hoja que había");
});

// 2.6.2, enmienda 2 de la spec — la CLI deja la marca de qué operación sirve la sesión, y la reapertura la lee antes que el registro.

// Antes (enmienda 2): «un comando con --id y la sesión del host en el entorno anota qué operación sirve la sesión»: la marca se escribía
// antes de ejecutar, y la dejaban un `status`, un comando rechazado y un `--id` inexistente. Enmienda 3, punto 1: solo la escribe un
// comando que cambia la operación y termina bien.
test("marca de sesión: solo la escribe un comando que cambia la operación y termina bien", async (t) => {
  const { root, id } = await conOperacion(t);
  const { sesion, correr } = conSesion(t);
  assert.equal(readServedOperation(sesion, root), null, "el caso: antes no hay marca");
  // Mirar no la mueve: la puerta, el estado (por la fachada y por el módulo), el encargo de una tarea, la hoja sin carga.
  assert.equal(correr(["entry", "--root", root]).json.gate, "operation_entry");
  assert.equal(correr(["status", "--root", root, "--id", id]).code, 0);
  assert.equal(correr(["status", "--root", root, `--id=${id}`], { cli: MODULO }).code, 0);
  assert.equal(correr(["trust", "--root", root, "--id", id]).code, 0);
  assert.equal(correr(["resume", "--root", root, "--id", id]).code, 0, "un resume que solo responde no cambia la operación");
  assert.equal(readServedOperation(sesion, root), null, "status, trust y un resume que solo responde no dejan marca");
  // Tampoco un comando rechazado, ni un --id que no existe, ni un --root que no es el del árbol.
  assert.notEqual(correr(["sheet", "--root", root, "--id", id]).code, 0, "el caso: sin hoja, mostrarla falla");
  assert.notEqual(correr(["plan", "--root", root, "--id", id, "--json", j({})]).code, 0, "el caso: un plan sin encargo se rechaza");
  assert.notEqual(correr(["pause", "--root", root, "--id", "op-no-existe", "--json", j({ note: "x" })]).code, 0);
  assert.notEqual(correr(["pause", "--root", join(root, "no-es-la-raiz"), "--id", id, "--json", j({ note: "x" })]).code, 0);
  assert.equal(readServedOperation(sesion, root), null, "un comando rechazado, un --id inexistente y otro --root no dejan marca");
  assert.deepEqual(marcas().filter((name) => name.startsWith(`sirve-${sesion}-`)), [], "ninguna marca, tampoco a nombre de otra raíz");
  // Un comando que cambia la operación y termina bien, sí: pausar.
  assert.equal(correr(["pause", "--root", root, "--id", id, "--json", j({ note: "sigo después" })]).json.ok, true);
  assert.equal(readServedOperation(sesion, root), id, "pause deja la marca");
  // La última operación modificada es la que queda: autorizar otra, por el módulo como proceso y con --id=valor.
  const otra = run(["hold", "--root", root, "--json", j({ goal: "Otra", intent: "Otra", owner: "coordinador", authority: { spend: [] }, scope: "solo el arbol temporal", expected_effect: { kind: "none" }, done: "hecho", roles: ["worker", "advisor", "verifier"], verifier: "coordinador" })]).json.id;
  assert.equal(readServedOperation(sesion, root), id, "hold sin sesión no toca la marca");
  assert.equal(correr(["authorize", "--root", root, `--id=${otra}`, "--json", j({ by: "Andres", words: "Corre la otra" })], { cli: MODULO }).code, 0);
  assert.equal(readServedOperation(sesion, root), otra, "authorize deja la marca");
  // Mirar la primera, o que la primera rechace un comando, no se la lleva.
  assert.equal(correr(["status", "--root", root, "--id", id]).code, 0);
  assert.notEqual(correr(["plan", "--root", root, "--id", id, "--json", j({})]).code, 0);
  assert.equal(readServedOperation(sesion, root), otra, "status y un rechazo sobre otra operación no mueven la marca");
  // Reanudar una pausada la cambia; escribir la hoja también; mostrarla, no. El --root escrito de otra forma termina en la misma marca.
  assert.equal(correr(["resume", "--root", `${root}/`, "--id", id]).json.state, "running");
  assert.equal(readServedOperation(sesion, root), id, "reanudar una pausada deja la marca, con el --root escrito con barra final");
  assert.equal(correr(["sheet", "--root", root, "--id", otra, "--json", j({ meta: "m", quienJuega: "q", criterio: [] })]).code, 0);
  assert.equal(readServedOperation(sesion, root), otra, "escribir la hoja deja la marca");
  assert.equal(correr(["sheet", "--root", root, "--id", id, "--json", j({ meta: "m", quienJuega: "q", criterio: [] })]).code, 0);
  assert.equal(correr(["sheet", "--root", root, "--id", otra]).code, 0, "el caso: ahora la hoja de la otra existe y se muestra");
  assert.equal(readServedOperation(sesion, root), id, "mostrar la hoja de otra operación no mueve la marca");
  assert.equal(marcas().filter((name) => name.startsWith(`sirve-${sesion}-`)).length, 1, "una sola marca para este árbol");
  // Declararla la mueve sin tocar la operación; una que no existe o ya terminó, no.
  const antes = readFileSync(operationsFileOf(root), "utf8");
  assert.deepEqual(correr(["current", "--root", root, "--id", otra]).json, { ok: true, id: otra, state: "authorized", sheet: correr(["sheet", "--root", root, "--id", otra]).json.text });
  assert.equal(readServedOperation(sesion, root), otra, "current mueve la marca");
  assert.equal(readFileSync(operationsFileOf(root), "utf8"), antes, "y no escribe en el archivo de operaciones");
  assert.notEqual(correr(["current", "--root", root, "--id", "op-no-existe"]).code, 0);
  assert.equal(run(["cancel", "--root", root, "--id", id, "--json", j({ by: "Andres", words: "ya no va" })]).code, 0);
  assert.notEqual(correr(["current", "--root", root, "--id", id]).code, 0);
  assert.equal(readServedOperation(sesion, root), otra, "un current rechazado no la mueve");
  assert.match(run(["current", "--root", root, "--id", otra]).json.note, /no le dice su sesión a la CLI/);
  // La marca es de esa sesión: otra no la ve.
  assert.equal(readServedOperation(`${sesion}-otra`, root), null);
});

test("marca de sesión: sin la sesión del host en el entorno no se escribe nada", async (t) => {
  // La lista se toma antes de crear la operación: authorize ya lleva --id.
  const antes = marcas();
  const { root, id } = await conOperacion(t);
  assert.equal(process.env.CLAUDE_CODE_SESSION_ID, undefined, "el caso: este proceso no hereda una sesión");
  // Antes (enmienda 2) el caso se ejercía con `status`; con la enmienda 3 `status` no escribe nunca, así que se usa un comando que cambia.
  assert.equal(run(["pause", "--root", root, "--id", id, "--json", j({ note: "sin sesión" })]).code, 0);
  assert.equal(directo(["resume", "--root", root, "--id", id]).json.state, "running");
  const { correr } = conSesion(t);
  assert.equal(correr(["pause", "--root", root, "--id", id, "--json", j({ note: "sesión en blanco" })], { env: { CLAUDE_CODE_SESSION_ID: "   " } }).code, 0);
  assert.deepEqual(marcas(), antes);
});

// Tarea 10 del tramo A. OpenCode 2.1.4 expone su sesión a los comandos de shell (OPENCODE=1 y OPENCODE_SESSION_ID, medido el
// 2026-12-23). Lanzado desde Claude Code, su shell hereda además CLAUDE_CODE_SESSION_ID: la CLI no debe mover la marca de esa sesión.
test("marca de sesión en OpenCode: con OPENCODE=1 la sesión es OPENCODE_SESSION_ID y la de Claude Code heredada no se toca", async (t) => {
  const { root, id } = await conOperacion(t);
  const { sesion: heredada, correr } = conSesion(t);
  const deOpenCode = `ses_prueba${process.pid}x${Date.now()}`;
  t.after(() => { for (const name of marcas().filter((each) => each.startsWith(`sirve-${deOpenCode}-`))) rmSync(join(SESSION_DIR, name), { force: true }); });
  assert.equal(correr(["pause", "--root", root, "--id", id, "--json", j({ note: "desde OpenCode" })], { env: { OPENCODE: "1", OPENCODE_SESSION_ID: deOpenCode } }).code, 0);
  assert.equal(readServedOperation(deOpenCode, root), id, "la marca queda a nombre de la sesión de OpenCode");
  assert.equal(readServedOperation(heredada, root), null, "y la sesión de Claude Code heredada no recibe marca");
  // Dentro de OpenCode y sin su sesión no se escribe nada: tomar la heredada sería marcar la sesión que lo lanzó.
  assert.equal(correr(["resume", "--root", root, "--id", id], { env: { OPENCODE: "1" } }).json.state, "running");
  assert.equal(readServedOperation(heredada, root), null);
  assert.deepEqual(marcas().filter((name) => name.startsWith(`sirve-${heredada}-`)), []);
  // Fuera de OpenCode la de Claude Code sigue valiendo.
  assert.equal(correr(["pause", "--root", root, "--id", id, "--json", j({ note: "desde Claude Code" })]).code, 0);
  assert.equal(readServedOperation(heredada, root), id);
});

// Tarea 10 del tramo A, criterio A-18: cerrar una operación archiva su hoja junto con ella.
async function conTareaIntegrada(t) {
  const { root, id } = await conOperacion(t);
  const spec = encargoDaimon(root);
  assert.equal(run(["plan", "--root", root, "--id", id, "--json", j(spec)]).code, 0);
  // El despacho de un daimon queda a la espera del artefacto: la CLI no ejecuta nada, y recibirlo es lo que sigue.
  assert.equal(run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m", effort: "low" })]).code, 0);
  await writeFile(spec.output.path, "evidencia: ...\nlimites: ...\n");
  assert.equal(run(["receive", "--root", root, "--id", id, "--task", "t1"]).json.task.state, "received");
  assert.equal(run(["review", "--root", root, "--id", id, "--task", "t1", "--json", j({ verdict: "accepted", reviewer: "advisor/model", advisorRoute: { available: true, tool: "decide", observedBy: "coordinator" }, checked: ["scope", "sources", "risks"], notes: "ok" })]).json.task.state, "reviewed");
  assert.equal(run(["verify", "--root", root, "--id", id, "--task", "t1", "--json", j({ verifier: "coordinador", observed: true, evidence: proofAt(root, id) })]).json.task.state, "verified");
  assert.equal(run(["integrate", "--root", root, "--id", id, "--task", "t1", "--json", j({ destination: spec.output.path })]).json.task.state, "integrated");
  return { root, id };
}
const CIERRE = j({ verification: { verified: true, by: "Andres", observed: true } });
const CAMPOS_HOJA = j({ meta: "Cerrar con la hoja archivada", quienJuega: "Coordina uno", criterio: [], pasoEnCurso: "cierre" });

test("A-18: cerrar una operación archiva su hoja: ya no está junto al archivo de estado, está en FASES-archivo y no se entrega", async (t) => {
  const { sheetPath } = await import("../skills/vespi/core/operation-sheet.mjs");
  const { buildReopen } = await import("../hooks/reopen-payload.mjs");
  const { existsSync } = await import("node:fs");
  const { root, id } = await conTareaIntegrada(t);
  assert.equal(run(["sheet", "--root", root, "--id", id, "--json", CAMPOS_HOJA]).code, 0);
  const hoja = sheetPath(root, id);
  const guardada = await readFile(hoja, "utf8");
  const abierta = buildReopen({ root, host: "claude", capacityBytes: 65536 });
  assert.equal(abierta.operation, id, "el caso: antes de cerrar la reapertura toma esta operación");
  assert.match(abierta.deliver, /Cerrar con la hoja archivada/, "y entrega su hoja");
  // Un cierre rechazado no mueve la hoja.
  assert.equal(run(["close", "--root", root, "--id", id, "--json", j({ verification: { verified: false } })]).code, 1);
  assert.equal(existsSync(hoja), true, "un cierre rechazado deja la hoja donde estaba");
  const cl = run(["close", "--root", root, "--id", id, "--json", CIERRE]);
  assert.equal(cl.code, 0, cl.err);
  assert.equal(cl.json.state, "closed");
  const archivada = join(dirname(hoja), "FASES-archivo", `HOJA-${id}.md`);
  assert.equal(existsSync(hoja), false, "la hoja ya no está junto al archivo de estado");
  assert.equal(await readFile(archivada, "utf8"), guardada, "está en el archivo de la operación, con los mismos bytes");
  assert.deepEqual(cl.json.sheet, { archived: true, path: archivada }, "y el comando dice adónde fue");
  const cerrada = buildReopen({ root, host: "claude", capacityBytes: 65536 });
  assert.equal(cerrada.operation, null);
  assert.doesNotMatch(cerrada.deliver, /Cerrar con la hoja archivada/, "la hoja de una operación cerrada no se entrega");
  assert.deepEqual(cerrada.require.filter((each) => /HOJA-/.test(each.file)), [], "ni se exige");
});

test("A-18: cerrar una operación sin hoja no archiva nada y no lo menciona", async (t) => {
  const { existsSync } = await import("node:fs");
  const { root, id } = await conTareaIntegrada(t);
  const cl = run(["close", "--root", root, "--id", id, "--json", CIERRE]);
  assert.equal(cl.code, 0, cl.err);
  assert.deepEqual([cl.json.ok, cl.json.id, cl.json.state], [true, id, "closed"]);
  assert.deepEqual(Object.keys(cl.json).sort(), ["completion", "id", "ok", "perturbations", "state"], "ningún campo habla de una hoja");
  assert.equal(existsSync(join(root, "FASES-archivo")), false, "no se crea la carpeta de archivo por una hoja que no existe");
});

test("si archivar la hoja falla, el cierre ya guardado no se pierde y el comando lo dice", async (t) => {
  const { sheetPath } = await import("../skills/vespi/core/operation-sheet.mjs");
  const { existsSync } = await import("node:fs");
  const { root, id } = await conTareaIntegrada(t);
  assert.equal(run(["sheet", "--root", root, "--id", id, "--json", CAMPOS_HOJA]).code, 0);
  const hoja = sheetPath(root, id);
  // Ya hay una hoja archivada con ese nombre: archiveSheet no la pisa, y lanza.
  const archivada = join(dirname(hoja), "FASES-archivo", `HOJA-${id}.md`);
  await mkdir(dirname(archivada), { recursive: true });
  await writeFile(archivada, "una hoja archivada antes\n");
  const cl = run(["close", "--root", root, "--id", id, "--json", CIERRE]);
  assert.equal(cl.code, 0, "el cierre se guardó: el comando termina bien");
  assert.equal(cl.json.ok, true);
  assert.equal(cl.json.state, "closed");
  assert.equal(run(["status", "--root", root, "--id", id]).json.state, "closed", "y el cierre quedó en el archivo de operaciones");
  assert.equal(cl.json.sheet.archived, false, "el comando dice que la hoja no se archivó");
  assert.equal(cl.json.sheet.path, hoja, "dónde quedó");
  assert.match(cl.json.sheet.error, /no se pisa/, "por qué");
  assert.match(cl.json.sheet.note, /La operación quedó cerrada/, "y que el cierre no se perdió");
  assert.ok(cl.json.sheet.note.includes(hoja) && cl.json.sheet.note.includes(archivada), "con las dos rutas, para moverla a mano");
  assert.match(cl.err, /la hoja no se archivó/i, "también por la salida de errores, que es lo que ve quien no lee el JSON");
  assert.equal(existsSync(hoja), true, "la hoja sigue donde estaba");
  assert.equal(await readFile(archivada, "utf8"), "una hoja archivada antes\n", "y la archivada antes no se pisó");
  // Cerrar otra vez no reintenta nada a escondidas: la operación ya está cerrada y el comando lo rechaza.
  assert.equal(run(["close", "--root", root, "--id", id, "--json", CIERRE]).code, 1);
});

// El orden importa: primero se guarda el cierre y después se mueve la hoja. Si fuera al revés, un cierre que no se pudo guardar dejaría
// una operación abierta con su hoja en el archivo, y la reapertura dejaría de entregarla.
test("si guardar el cierre falla, la hoja no se mueve: sigue junto a una operación que sigue abierta", async (t) => {
  const { sheetPath } = await import("../skills/vespi/core/operation-sheet.mjs");
  const { operationStatePath } = await import("../skills/vespi/core/operation-state.mjs");
  const { existsSync } = await import("node:fs");
  const { root, id } = await conTareaIntegrada(t);
  assert.equal(run(["sheet", "--root", root, "--id", id, "--json", CAMPOS_HOJA]).code, 0);
  const hoja = sheetPath(root, id);
  // Una sonda cargada antes que la CLI hace fallar toda escritura sobre el archivo de operaciones.
  const sonda = join(root, "no-se-puede-guardar.cjs");
  await writeFile(sonda, [
    'const { promises: fs } = require("node:fs");',
    'const { resolve } = require("node:path");',
    'for (const nombre of ["writeFile", "rename"]) {',
    '  const original = fs[nombre];',
    '  fs[nombre] = async function (...args) {',
    '    const destino = String(nombre === "rename" ? args[1] : args[0]);',
    '    if (resolve(destino) === resolve(process.env.TEST_STATE_FILE)) throw Object.assign(new Error("disco lleno, sembrado por la prueba"), { code: "ENOSPC" });',
    '    return original.apply(fs, args);',
    '  };',
    '}',
    'require("node:module").syncBuiltinESMExports();',
  ].join("\n"));
  const fallo = await command(root, "close", JSON.parse(CIERRE), id, null, { TEST_STATE_FILE: operationStatePath(root, id).file }, sonda).then(() => null, (error) => error);
  assert.ok(fallo, "el caso: el cierre no se pudo guardar y el comando falla");
  assert.match(fallo.stdout, /sembrado por la prueba/, "y falla por lo que la prueba sembró, no por otra cosa");
  assert.notEqual(run(["status", "--root", root, "--id", id]).json.state, "closed", "la operación sigue abierta");
  assert.equal(existsSync(hoja), true, "la hoja sigue junto al archivo de operaciones");
  assert.equal(existsSync(join(dirname(hoja), "FASES-archivo", `HOJA-${id}.md`)), false, "y no se archivó");
});

test("marca de sesión: no poder escribirla no frena ni hace fallar el comando", async (t) => {
  const { root, id } = await conOperacion(t);
  const { sesion, correr } = conSesion(t);
  // La carpeta temporal del proceso es un archivo: ahí no se puede crear el estado de sesión.
  const tapon = join(root, "no-es-una-carpeta");
  escribe(tapon, "x\n");
  const sinTemporal = { TEMP: tapon, TMP: tapon, TMPDIR: tapon };
  const estado = correr(["status", "--root", root, "--id", id], { env: sinTemporal });
  assert.equal(estado.code, 0, estado.err);
  assert.equal(estado.json.ok, true);
  assert.equal(estado.err, "", "y no dice nada: la marca es una ayuda");
  const pausa = correr(["pause", "--root", root, "--id", id, "--json", j({ note: "sin temporal" })], { env: sinTemporal });
  assert.equal(pausa.code, 0, pausa.err);
  assert.equal(pausa.json.ok, true);
  assert.equal(readServedOperation(sesion, root), null, "el caso: la marca no se pudo escribir");
});

test("sheet con dos operaciones abiertas estima lo que se exigiría para la suya, no «no sé cuál»", async (t) => {
  const { root, id } = await conOperacion(t);
  const otra = run(["hold", "--root", root, "--json", j({ goal: "Otra", intent: "Otra", owner: "coordinador", authority: { spend: [] }, scope: "solo el arbol temporal", expected_effect: { kind: "none" }, done: "hecho", roles: ["worker", "advisor", "verifier"], verifier: "coordinador" })]);
  assert.equal(otra.code, 0, otra.err);
  await mkdir(join(root, "lore"), { recursive: true });
  await writeFile(join(root, "lore", "principios.md"), "# Principios\n\n## Encabezado\n\nCuerpo de la ley.\n");
  const escrita = run(["sheet", "--root", root, "--id", id, "--json", j({ meta: "m", quienJuega: "q", criterio: ["lore/principios.md#Encabezado"] })]);
  assert.equal(escrita.code, 0, escrita.err);
  const exigido = Object.fromEntries(escrita.json.reopen.map((each) => [each.host, each.required]));
  assert.deepEqual(exigido, { claude: [], codex: ["hoja", "lore/principios.md#Encabezado"], opencode: [] });
  // Enmienda 2: el comando dice cuánto margen queda hasta el tope de escritura.
  assert.equal(escrita.json.marginBytes, 6144 - 512 - escrita.json.renderedBytes);
  assert.match(escrita.json.margin, /Quedan \d+ bytes/);
});
