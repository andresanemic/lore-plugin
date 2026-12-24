import "../bench/temporal-propio.mjs";
// La CLI de operaciones contra un árbol de prueba: archivos que se reciben, binarios y rechazos. Cada comando imprime una línea JSON; un error sale con 1 y {ok:false, error}.
import { run, j, futuro, proyecto, conOperacion, encargoDaimon } from "../bench/operation-cli-fixture.mjs";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { readOperation } from "../skills/vespi/core/vespi.mjs";
import { saveOperationState } from "../skills/vespi/core/operation-state.mjs";

// Dentro de Claude Code o de OpenCode la CLI anota qué operación sirve la sesión: las pruebas no dejan marcas a nombre de la sesión
// que las corre, ni dependen de en qué host se lanzó la suite.
for (const nombre of ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "OPENCODE"]) delete process.env[nombre];

test("E12d NC1 distingue binarios y sigue bloqueando texto con UTF-8 invalido", async t => {
  const { root, id } = await conOperacion(t);
  const binary = join(root, "imagen.png");
  await writeFile(binary, Buffer.from([0x89, 0x50, 0xff, 0x00]));
  const spec = { ...encargoDaimon(root), role: "worker", question: "Recibir imagen", scope: "fixture", done_criterion: "archivo presente", proof: "leer recibo", output: { path: binary } };
  run(["plan", "--root", root, "--id", id, "--json", j(spec)]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "registro sintetico" })]);
  const accepted = run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: binary })]);
  assert.equal(accepted.json.task.state, "received");
  assert.equal(accepted.json.task.received.delivery_check, "binary");
  const retry = await conOperacion(t);
  const textPath = join(retry.root, "texto.md");
  await writeFile(textPath, Buffer.from([0x61, 0xff, 0x0d, 0x0a, 0x62]));
  run(["plan", "--root", retry.root, "--id", retry.id, "--json", j({ ...encargoDaimon(retry.root), role: "worker", scope: "fixture", done_criterion: "archivo presente", proof: "leer recibo", output: { path: textPath } })]);
  run(["dispatch", "--root", retry.root, "--id", retry.id, "--task", "t1", "--json", j({ hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "registro sintetico" })]);
  const rejected = run(["receive", "--root", retry.root, "--id", retry.id, "--task", "t1", "--json", j({ path: textPath })]);
  assert.equal(rejected.json.task.delivery_failure.file, textPath);
  assert.equal(rejected.json.task.delivery_failure.rule, "utf8");
  assert.equal(rejected.json.task.delivery_failure.line, 1);
});

test("E12d NC2 detecta corrupción y acepta ternario, regex, query y pregunta legítimos", async t => {
  for (const [name, body, expected] of [
    ["inicial.md", "?rea\n", "blocked"], ["final.md", "aqu?\n", "blocked"],
    ["ruta.md", "[enlace](https://example.test/revisi?n?node-id=1)\n", "blocked"],
    ["ternario.js", "const c=a?b:d;\n", "received"], ["regex.mjs", "const r=/a?b/;\n", "received"],
    ["consulta.md", "[enlace](vista?node-id=1)\n", "received"], ["pregunta.md", "¿Vienes?\n", "received"],
  ]) {
    const { root, id } = await conOperacion(t);
    const output = join(root, name);
    await writeFile(output, body);
    run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), role: "worker", scope: "fixture", done_criterion: "archivo presente", proof: "leer recibo", output: { path: output } })]);
    run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "registro sintetico" })]);
    const received = run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: output })]);
    assert.equal(received.json.task.state, expected, name);
    if (expected === "blocked") assert.equal(received.json.task.delivery_failure.rule, "mojibake", name);
  }
});

test("E12d NC3 informa archivo, regla y línea en JSON y UTF-8 con LF, CRLF y CR", async t => {
  for (const [name, body, rule, line] of [["truncado.json", "{\n  \"items\": [\n  1,\n", "json", 4], ["crlf.json", "{\r\n  \"items\": [\r\n  1,\r\n", "json", 4], ["cr.txt", "primera\rsegunda\rrevisi?n", "mojibake", 3], ["bad-cr.txt", Buffer.from("primera\rsegunda\r\xff", "binary"), "utf8", 3], ["bad.txt", Buffer.from("primera\r\nsegunda\r\n\xff", "binary"), "utf8", 3], ["replacement.txt", "primera\rsegunda\r\uFFFD", "U+FFFD", 3]]) {
    const { root, id } = await conOperacion(t);
    const output = join(root, name);
    await writeFile(output, body);
    run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), role: "worker", scope: "fixture", done_criterion: "archivo presente", proof: "leer recibo", output: { path: output } })]);
    run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "registro sintetico" })]);
    const failure = run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: output })]).json.task.delivery_failure;
    assert.equal(failure.file, output);
    assert.equal(failure.rule, rule);
    assert.equal(failure.line, line);
  }
});

test("E12d NC4 aplica exención con la misma identidad de ruta de receive", async t => {
  if (process.platform !== "win32") return t.skip("Windows pliega mayúsculas en rutas");
  const { root, id } = await conOperacion(t);
  const output = join(root, "Prueba.js");
  await writeFile(output, "const c=a?b:d;\n");
  const task = { ...encargoDaimon(root), role: "worker", scope: "fixture", done_criterion: "archivo presente", proof: "leer recibo", output: { path: "Prueba.js" }, delivery_exemptions: [{ path: "Prueba.js", rules: ["mojibake"], reason: "código fixture" }] };
  run(["plan", "--root", root, "--id", id, "--json", j(task)]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "registro sintetico" })]);
  const received = run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: "prueba.js" })]);
  assert.equal(received.json.task.state, "received");
  assert.equal(received.json.task.received.delivery_exemption.path, "Prueba.js");
});

test("E12d NC5 proyecta solicitud de efecto y la retira tras aprobación", async t => {
  const { root, id } = await conOperacion(t);
  const request = run(["request-effect", "--root", root, "--id", id, "--json", j({ action: "publicar", destination: "fixture-local" })]).json.request;
  let view = (await readFile(join(root, "OPERACIONES.md"), "utf8")).split("```json")[0];
  assert.match(view, /Siguiente decisión pendiente: publicar — fixture-local/);
  run(["approve-effect", "--root", root, "--id", id, "--json", j({ requestId: request.id, action: request.action, destination: request.destination, by: "Andres", words: "Aprobado para prueba", approvedAt: new Date().toISOString(), expiresAt: futuro(600_000) })]);
  view = (await readFile(join(root, "OPERACIONES.md"), "utf8")).split("```json")[0];
  assert.doesNotMatch(view, /Siguiente decisión pendiente:/);
});

test("E12d NC6 conserva la tabla terminal al guardar el estado releído", async t => {
  const { root, id } = await conOperacion(t);
  const output = join(root, "terminal.md");
  await writeFile(output, "Entrega correcta\n");
  run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), role: "worker", question: "Entregar prueba terminal", scope: "fixture", done_criterion: "archivo presente", proof: "leer recibo", output: { path: output } })]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "registro sintetico" })]);
  run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: output })]);
  const state = await readOperation({ root, id });
  await saveOperationState(root, { ...state, state: "closed" });
  const first = await readFile(join(root, "OPERACIONES.md"), "utf8");
  const loaded = await readOperation({ root, id });
  await saveOperationState(root, loaded);
  assert.equal(await readFile(join(root, "OPERACIONES.md"), "utf8"), first);
  assert.match(first, /\| t1 \| Entregar prueba terminal \|/);
});

test("E12e NC2 valida cadenas y comentarios, delimita sintaxis legítima y revisa cada línea física", async t => {
  for (const [name, body, expected, line] of [
    ["cadena.js", 'const titulo = "revisi?n";\n', "blocked", 1],
    ["comentario.js", "// revisar revisi?n antes de salir\n", "blocked", 1],
    ["ternario.js", "const c=a?b:d;\n", "received"],
    ["regex.js", "const r=/a?b/;\n", "received"],
    ["xml.svg", '<?xml version="1.0"?><svg/>\n', "received"],
    ["parametro.md", "[vista](https://example.test/vista?preview)\n", "received"],
    ["consulta-json.json", '{"url":"https://example.test/vista?sponsor=1"}\n', "received"],
    ["ruta-corrupta.md", "[vista](https://example.test/revisi?n?node-id=1)\n", "blocked", 1],
    ["pregunta-sin-apertura.txt", "Entonces, puedes venir mañana?\n", "received"],
    ["pregunta-corta.txt", "aqu?\n", "blocked", 1],
    ["signos-lf.txt", "¿Vienes?\nLlegaré aqu?\n", "blocked", 2],
    ["signos-crlf.txt", "¿Vienes?\r\nLlegaré aqu?\r\n", "blocked", 2],
    ["signos-cr.txt", "¿Vienes?\rLlegaré aqu?\r", "blocked", 2],
  ]) {
    const { root, id } = await conOperacion(t);
    const output = join(root, name);
    await writeFile(output, body);
    run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), role: "worker", scope: "fixture", done_criterion: "archivo presente", proof: "leer recibo", output: { path: output } })]);
    run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "fixture lanzado" })]);
    const task = run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: output })]).json.task;
    assert.equal(task.state, expected, name);
    if (expected === "blocked") {
      assert.equal(task.delivery_failure.rule, "mojibake", name);
      assert.equal(task.delivery_failure.line, line, name);
    }
  }
});

test("E12e NC3 cuenta posiciones decodificadas en texto y bytes en UTF-8 inválido", async t => {
  for (const [name, body, rule, line] of [
    ["replacement-tilde.txt", "Árbol\n\uFFFD\n", "U+FFFD", 2],
    ["json-tilde.txt.json", '{"x":"áéíóúáéíóú",\n@}\n', "json", 2],
    ["utf8-crlf.txt", Buffer.concat([Buffer.from("Árbol\r\n"), Buffer.from([0xff])]), "utf8", 2],
    ["utf8-cr.txt", Buffer.concat([Buffer.from("Árbol\r"), Buffer.from([0xff])]), "utf8", 2],
    ["utf8-lf.txt", Buffer.concat([Buffer.from("Árbol\n"), Buffer.from([0xff])]), "utf8", 2],
  ]) {
    const { root, id } = await conOperacion(t);
    const output = join(root, name);
    await writeFile(output, body);
    run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), role: "worker", scope: "fixture", done_criterion: "archivo presente", proof: "leer recibo", output: { path: output } })]);
    run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "fixture lanzado" })]);
    const failure = run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: output })]).json.task.delivery_failure;
    assert.equal(failure.rule, rule, name);
    assert.equal(failure.line, line, name);
  }
});

test("E12e NC5 conserva pendientes con aprobación vencida y una segunda solicitud aprobada", async t => {
  const { root, id } = await conOperacion(t);
  const first = run(["request-effect", "--root", root, "--id", id, "--json", j({ action: "publicar", destination: "uno" })]).json.request;
  const second = run(["request-effect", "--root", root, "--id", id, "--json", j({ action: "exportar", destination: "dos" })]).json.request;
  const expire = new Date(Date.now() - 60_000).toISOString();
  run(["approve-effect", "--root", root, "--id", id, "--json", j({ requestId: first.id, action: first.action, destination: first.destination, by: "Andres", words: "Aprobación vencida de prueba", approvedAt: new Date(Date.now() - 120_000).toISOString(), expiresAt: expire })]);
  run(["approve-effect", "--root", root, "--id", id, "--json", j({ requestId: second.id, action: second.action, destination: second.destination, by: "Andres", words: "Aprobación vigente de prueba", expiresAt: futuro() })]);
  const view = (await readFile(join(root, "OPERACIONES.md"), "utf8")).split("```json")[0];
  assert.match(view, /Siguiente decisión pendiente: publicar — uno/);
  assert.doesNotMatch(view, /Siguiente decisión pendiente: exportar — dos/);
  assert.equal(run(["effect-permission", "--root", root, "--id", id, "--json", j({ requestId: first.id, action: first.action, destination: first.destination })]).json.allowed, false);
  assert.equal(run(["effect-permission", "--root", root, "--id", id, "--json", j({ requestId: second.id, action: second.action, destination: second.destination })]).json.allowed, true);
});

test("recommend decide una ruta viable para el recorrido ya autorizado sin preguntar por TDD o SDD", async (t) => {
  const root = await proyecto(t);
  const resultado = run(["recommend", "--root", root, "--json", j({
    motivo: "la tarea ya esta autorizada y solo corrige una errata",
    tradeoff: "una sola pasada",
    alternativas: ["secuencial-checkpoints"],
    capacidades: {},
    autorizada: true,
    contexto: { instruccion: "Corrige una errata local", pistas: [], motivoSinPistas: "no aplica", catalogoSkills: [], catalogoSkillsOrigen: "host", skillsSugeridas: [] },
  })]);
  assert.equal(resultado.code, 0, resultado.err);
  assert.equal(resultado.json.offer.modalidad, "acompanada");
  assert.equal(resultado.json.offer.requiere_eleccion, false);
  assert.equal(resultado.json.offer.ruta_tecnica, "directa");
  assert.doesNotMatch(resultado.json.offer.mensaje, /TDD|SDD|Cómo prefieres/i);
  assert.deepEqual(await import("node:fs/promises").then(({ readdir }) => readdir(root)), []);
});
