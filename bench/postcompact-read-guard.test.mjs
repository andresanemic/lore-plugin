// El guardia del cierre del turno tras compactar (2.6.2, tramo A; criterios A-09 y A-10, foco de revisión 5, filas I4, I5, I7 y H1-15).
// Exige solo lo que el aviso de reapertura pidió leer y no entregó: sin operación, el archivo de estado y el índice propio, cada uno
// con las líneas que caben en una lectura; con hoja, la hoja y las secciones de criterio que no cupieron. El hook corre como proceso,
// como lo lanza el host; la capacidad se fija con LORE_REOPEN_CAPACITY_BYTES. Cada corrida usa un registro de sesión propio, porque el
// «ya bloqueé» se guarda por límite de compactación y, si el límite no trae identificador, por la ruta del registro.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildReopen } from "../hooks/reopen-payload.mjs";
import { reopenContext } from "../hooks/session-opening-context.mjs";
import { REOPEN_DIR } from "../hooks/lore-state.mjs";
import { sheetPath, writeSheet } from "../skills/vespi/core/operation-sheet.mjs";

// Dentro de Claude Code la CLI anota qué operación sirve la sesión: las pruebas no dejan marcas a nombre de la sesión que las corre.
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.LORE_REOPEN_CAPACITY_BYTES;

const root = mkdtempSync(join(tmpdir(), "postcompact-read-"));
const area = join(root, "area");
const project = join(area, "proyectos", "proyecto");
for (const tree of [area, project]) {
  mkdirSync(join(tree, "lore"), { recursive: true });
  for (const file of ["CLAUDE.md", "lore/index.md", "lore/identidad.md", "lore/principios.md", "FASES.md"]) writeFileSync(join(tree, file), "# Fixture\n");
}
const estado = join(project, "FASES.md");
const indice = join(project, "lore", "index.md");
const DOCE = `${Array.from({ length: 12 }, (_, i) => `linea ${i + 1}`).join("\n")}\n`;
writeFileSync(estado, DOCE);
const hook = fileURLToPath(new URL("../hooks/postcompact-read-guard.mjs", import.meta.url));
const boundary = { type: "system", subtype: "compact_boundary" };
// Los diez archivos que exigía la 2.6.1 con este fixture; ahora se exigen dos: el estado y el índice del proyecto.
const files = [project, area].flatMap((tree) => ["CLAUDE.md", "lore/index.md", "lore/identidad.md", "lore/principios.md", "FASES.md"].map((file) => join(tree, file)));
const pedidosSinOperacion = [estado, indice];

const lineasDe = (file) => { const lines = readFileSync(file, "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n"); if (lines.at(-1) === "") lines.pop(); return lines; };
let serie = 0;
// Una lectura con Read como la guarda Claude Code: la llamada y su resultado, con las líneas numeradas que el host devolvió.
const lee = (file, { desde, hasta, error = false, sinResultado = false, contenido, ruta = file, cwd, lateral } = {}) => {
  const id = `r${serie += 1}`;
  const todas = lineasDe(file);
  const a = desde ?? 1;
  const b = Math.min(hasta ?? todas.length, todas.length);
  const input = { file_path: ruta, ...(desde === undefined && hasta === undefined ? {} : { offset: a, limit: (hasta ?? todas.length) - a + 1 }) };
  const content = contenido ?? todas.slice(a - 1, b).map((text, i) => `${String(a + i).padStart(6)}\t${text}`).join("\n");
  const marco = { ...(lateral === undefined ? {} : { isSidechain: lateral }), ...(cwd ? { cwd } : {}) };
  return [
    { type: "assistant", ...marco, message: { content: [{ type: "tool_use", id, name: "Read", input }] } },
    ...(sinResultado ? [] : [{ type: "user", ...marco, message: { content: [{ type: "tool_result", tool_use_id: id, content, ...(error ? { is_error: true } : {}) }] } }]),
  ];
};
const reads = (list) => list.flatMap((file) => lee(file));
// Lo que un comando de lectura le devuelve al agente: las líneas del archivo, sin numerar.
const texto = (file, desde = 1, hasta = Infinity) => lineasDe(file).slice(desde - 1, hasta).join("\n");
// Un comando de shell en Claude Code (Bash o PowerShell) y su resultado, con la forma del registro real: la entrada lleva la carpeta
// en que corrió (`cwd`) y si es de un subagente (`isSidechain`); el resultado es un texto. Si no se dice otra cosa, la salida son
// las doce líneas del estado con la sexta cambiada: así un comando que no las muestra de verdad tiene que caer por su forma, no por una
// salida vacía. La línea cambiada importa desde la revisión 5: si las doce llegaran iguales, el modelo las leyó con cualquier comando.
const casi = (file) => lineasDe(file).map((line, n) => (n === 5 ? "otra cosa" : line)).join("\n");
const corre = (command, { name = "Bash", salida = casi(estado), error = false, cwd, lateral = false, fondo = false } = {}) => {
  const id = `b${serie += 1}`;
  return [
    { type: "assistant", isSidechain: lateral, ...(cwd ? { cwd } : {}), message: { content: [{ type: "tool_use", id, name, input: { command, ...(fondo ? { run_in_background: true } : {}) } }] } },
    { type: "user", isSidechain: lateral, ...(cwd ? { cwd } : {}), message: { content: [{ type: "tool_result", tool_use_id: id, content: salida, ...(error ? { is_error: true } : {}) }] } },
  ];
};
const entorno = (env = {}) => { const base = { ...process.env, ...env }; return base; };
const runEn = (transcript, entries, env = {}, extra = {}) => {
  writeFileSync(transcript, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  const output = execFileSync(process.execPath, [hook], { input: JSON.stringify({ cwd: project, transcript_path: transcript, ...extra }), encoding: "utf8", env: entorno(env) });
  return output ? JSON.parse(output) : null;
};
const registro = () => join(root, `session-${serie += 1}.jsonl`);
const run = (entries, extra = {}, env = {}) => runEn(registro(), entries, env, extra);
const sinEntrega = { LORE_REOPEN_CAPACITY_BYTES: "0" };

// Lo que el motivo del bloqueo pide leer, tal como lo lee quien lo recibe: archivo y líneas.
const pedidos = (reason) => reason.split("\n").slice(1).map((line) => {
  const match = /^- (.+?): (?:primera línea|primeras (\d+) líneas|línea (\d+)|líneas (\d+) a (\d+)) \((.+)\)$/.exec(line);
  assert.ok(match, `línea del motivo que no se entiende: ${line}`);
  const [, file, primeras, una, desde, hasta, que] = match;
  return { file: resolve(file), que, desde: Number(desde ?? una ?? 1), hasta: Number(hasta ?? una ?? primeras ?? 1) };
});
const leerPedidos = (lista) => lista.flatMap(({ file, desde, hasta }) => lee(file, { desde, hasta }));

// --- sin operación: estado e índice del proyecto, y nada más ---------------------------------------------------------------------

test("sin compactación no exige lecturas", () => assert.equal(run([]), null));
test("un registro JSON nulo no silencia una compactación posterior", () => assert.ok(run([null, boundary])));
test("tras compactar bloquea el cierre sin lecturas y lo suelta tras devolverlo una vez", () => {
  const first = run([boundary]);
  assert.equal(first.decision, "block");
  assert.match(first.reason, /lore\/index\.md/);
  assert.match(first.reason, /FASES\.md: primeras 12 líneas \(archivo de estado\)/);
  assert.match(first.reason, /lore\/index\.md: primera línea \(índice propio\)/);
  assert.doesNotMatch(first.reason, /el costo no es motivo|150 líneas/);
  assert.doesNotMatch(first.reason, /declara la carga pendiente/);
  // Aquí el aviso nunca corrió: el guardia calcula lo pedido y lo dice (enmienda 3, punto 5).
  assert.match(first.reason.split("\n")[0], /No se encontró lo que el aviso pidió al compactar: esta lista se volvió a calcular y puede no ser la misma\. Lee ahora/);
  const retry = run([boundary], { stop_hook_active: true });
  assert.equal(retry.decision, undefined);
  assert.match(retry.systemMessage, /lecturas? pendientes?/);
});
test("no exige nada del área ni el contrato, y no acepta lecturas anteriores a compactar", () => {
  const antes = run([...reads(files), boundary]);
  assert.equal(antes.decision, "block");
  assert.deepEqual(pedidos(antes.reason).map(({ file }) => file), pedidosSinOperacion);
  assert.doesNotMatch(antes.reason, /CLAUDE\.md|identidad|principios|area\/lore|area\/FASES/);
  for (const missing of pedidosSinOperacion) {
    const result = run([boundary, ...reads(files.filter((file) => file !== missing))]);
    assert.equal(result.decision, "block");
    assert.deepEqual(pedidos(result.reason).map(({ file }) => file), [missing]);
  }
});
test("solo una lectura con resultado exitoso acredita el archivo", () => {
  assert.equal(run([boundary, ...reads(pedidosSinOperacion)]), null);
  assert.ok(run([boundary, ...lee(estado), ...lee(indice, { error: true })]));
  assert.ok(run([boundary, ...lee(estado, { sinResultado: true }), ...lee(indice)]));
  assert.ok(run([boundary, ...lee(estado, { desde: 1, hasta: 1 }), ...lee(indice)]));
  // Un resultado que no trae las líneas (el host dijo que el archivo no cambió, por ejemplo) no le entregó nada al agente.
  assert.ok(run([boundary, ...lee(estado, { contenido: "File unchanged since last read." }), ...lee(indice)]));
});
test("un archivo de estado pesado se pide con las líneas que caben en una lectura y se acredita leyéndolas desde su inicio", () => {
  try {
    writeFileSync(estado, `${Array.from({ length: 100 }, (_, i) => `${i + 1} ${"x".repeat(600)}`).join("\n")}\n`);
    const r = run([boundary, ...lee(indice)]);
    const [pedido] = pedidos(r.reason);
    assert.equal(pedido.file, estado);
    assert.ok(pedido.hasta >= 1 && pedido.hasta < 100 && lineasDe(estado).slice(0, pedido.hasta).join("\n").length + pedido.hasta <= 6144, `pide ${pedido.hasta} líneas`);
    assert.match(r.reason, /primeras \d+ líneas/);
    assert.equal(run([boundary, ...lee(indice), ...lee(estado, { desde: 1, hasta: pedido.hasta })]), null);
    assert.ok(run([boundary, ...lee(indice), ...lee(estado, { desde: 50, hasta: 50 + pedido.hasta })]));
    // Una primera línea que sola excede una lectura no se pide: el aviso lo dice y el guardia no bloquea por ella.
    writeFileSync(estado, "x".repeat(400 * 1024));
    assert.deepEqual(pedidos(run([boundary]).reason).map(({ file }) => file), [indice]);
    assert.equal(run([boundary, ...lee(indice)]), null);
  } finally { writeFileSync(estado, DOCE); }
});
test("un archivo leído completo por tramos exitosos se acredita; con un tramo faltante no", () => {
  assert.equal(run([boundary, ...lee(indice), ...lee(estado, { desde: 1, hasta: 5 }), ...lee(estado, { desde: 6, hasta: 12 })]), null);
  assert.ok(run([boundary, ...lee(indice), ...lee(estado, { desde: 1, hasta: 5 }), ...lee(estado, { desde: 7, hasta: 12 })]));
  assert.ok(run([boundary, ...lee(indice), ...lee(estado, { desde: 1, hasta: 5 })]));
});
// Registro de sesión de Codex: la compactación es un registro `compacted`, no hay herramienta Read y se lee con un comando cuyo resultado trae exit_code.
const codexBoundary = { type: "compacted", payload: { message: "" } };
const codexRead = (file, i, { command = "Get-Content -Raw", exit = 0, despues = "", salida = casi(file) } = {}) => [
  { type: "response_item", payload: { type: "custom_tool_call", call_id: `c${i}`, name: "exec", input: `text(await tools.exec_command({cmd:"${command} ${file.replaceAll("\\", "\\\\")}${despues}"}));` } },
  { type: "response_item", payload: { type: "custom_tool_call_output", call_id: `c${i}`, output: [{ type: "input_text", text: JSON.stringify({ exit_code: exit, output: salida }) }] } },
];
test("en Codex la compactación se reconoce y una lectura por comando con exit_code 0 acredita el archivo", () => {
  assert.equal(run([codexBoundary, ...pedidosSinOperacion.flatMap((file, i) => codexRead(file, i))]), null);
  const sinUno = run([codexBoundary, ...pedidosSinOperacion.slice(1).flatMap((file, i) => codexRead(file, i))]);
  assert.equal(sinUno.decision, "block");
  assert.match(sinUno.reason, /FASES\.md/);
  assert.doesNotMatch(sinUno.reason, /index\.md/);
  assert.equal(run([codexBoundary]).decision, "block");
  assert.equal(run([codexBoundary], { stop_hook_active: true }).decision, undefined);
});
test("en Codex no acreditan una lectura parcial que no cubre lo pedido, una que falló ni una anterior a compactar", () => {
  const parcial = pedidosSinOperacion.flatMap((file, i) => codexRead(file, i, i === 0 ? { command: "Get-Content -TotalCount 5" } : {}));
  assert.equal(run([codexBoundary, ...parcial]).decision, "block");
  const fallida = pedidosSinOperacion.flatMap((file, i) => codexRead(file, i, i === 0 ? { exit: 1 } : {}));
  assert.equal(run([codexBoundary, ...fallida]).decision, "block");
  assert.equal(run([...pedidosSinOperacion.flatMap((file, i) => codexRead(file, i)), codexBoundary]).decision, "block");
});
test("en Codex un apply_patch o un git diff que nombra el archivo no cuenta como lectura", () => {
  const nombrar = (file, i, input) => [
    { type: "response_item", payload: { type: "custom_tool_call", call_id: `n${i}`, name: "exec", input } },
    { type: "response_item", payload: { type: "custom_tool_call_output", call_id: `n${i}`, output: [{ type: "input_text", text: JSON.stringify({ exit_code: 0 }) }] } },
  ];
  const ruta = (file) => file.replaceAll("\\", "/");
  const parche = pedidosSinOperacion.flatMap((file, i) => i === 0 ? nombrar(file, i, `text(await tools.apply_patch("*** Begin Patch\\n*** Update File: ${ruta(file)}\\n@@\\n+x\\n*** End Patch"));`) : codexRead(file, i));
  assert.equal(run([codexBoundary, ...parche]).decision, "block");
  const diff = pedidosSinOperacion.flatMap((file, i) => i === 0 ? nombrar(file, i, `text(await tools.exec_command({cmd:"git diff -- ${ruta(file)}"}));`) : codexRead(file, i));
  assert.equal(run([codexBoundary, ...diff]).decision, "block");
});
test("una lectura desde el inicio con limit de 100 líneas o más acredita el archivo", () => {
  assert.equal(run([boundary, ...pedidosSinOperacion.flatMap((file) => lee(file, { desde: 1, hasta: 150 }))]), null);
});
test("bloquea una sola vez por compactación aunque falten lecturas en los turnos siguientes", () => {
  const transcript = registro();
  const session = { session_id: `s-${Date.now()}-${Math.random()}` };
  assert.equal(runEn(transcript, [boundary], {}, session).decision, "block");
  assert.equal(runEn(transcript, [boundary], {}, session), null);
  assert.equal(runEn(transcript, [boundary, { ...boundary, timestamp: "otra-compactacion" }], {}, session).decision, "block");
  assert.equal(runEn(transcript, [boundary, { ...boundary, timestamp: "otra-compactacion" }], {}, session), null);
});

// --- lo que nunca pasa (A-09, A-10; H1-15, I5, I7; foco 5) ------------------------------------------------------------------------

test("el mensaje dice el número de líneas que cabe y nunca «150 líneas»", () => {
  const r = run([boundary], {}, sinEntrega);
  assert.match(r.reason, /primeras \d+ líneas/);
  assert.doesNotMatch(r.reason, /150 líneas/);
});
test("no gasta el bloqueo cuando solo emite un mensaje de sistema", () => { // caso D3 de tmp-h1/exp1
  const transcript = registro();
  const primero = runEn(transcript, [boundary], sinEntrega, { session_id: "s", stop_hook_active: true });
  assert.equal(primero.decision, undefined);
  assert.match(primero.systemMessage, /lecturas? pendientes?/);
  assert.equal(runEn(transcript, [boundary], sinEntrega, { session_id: "s" }).decision, "block");
  assert.equal(runEn(transcript, [boundary], sinEntrega, { session_id: "s" }), null);
});
test("no repite el bloqueo de la misma compactación al reanudar con otro identificador de sesión", () => { // caso D4
  const transcript = registro();
  assert.equal(runEn(transcript, [boundary], sinEntrega, { session_id: "s1" }).decision, "block");
  assert.equal(runEn(transcript, [boundary], sinEntrega, { session_id: "s2" }), null);
  // Con identificador en el límite, tampoco si la sesión reanudada escribe en otro registro que conserva ese límite.
  const limite = { ...boundary, uuid: `limite-${Date.now()}-${Math.random()}` };
  assert.equal(run([limite], { session_id: "s1" }, sinEntrega).decision, "block");
  assert.equal(run([limite], { session_id: "s2" }, sinEntrega), null);
});
test("dos sesiones sobre el mismo árbol tienen cada una su bloqueo", () => {
  // Sin identificador en el límite (Codex): las distingue la ruta del registro.
  assert.equal(runEn(registro(), [boundary], sinEntrega, { session_id: "a" }).decision, "block");
  assert.equal(runEn(registro(), [boundary], sinEntrega, { session_id: "b" }).decision, "block");
  // Con identificador (Claude Code): las distingue el límite, también con el mismo identificador de sesión.
  const [a, b] = ["a", "b"].map((name) => ({ ...boundary, uuid: `limite-${name}-${Date.now()}-${Math.random()}` }));
  assert.equal(run([a], { session_id: "misma" }, sinEntrega).decision, "block");
  assert.equal(run([b], { session_id: "misma" }, sinEntrega).decision, "block");
});
test("en Codex no acredita una lectura cuya salida se descarta", () => { // caso D7
  const otro = codexRead(indice, 99);
  for (const [command, despues] of [["Get-Content", " | Out-Null"], ["cat", " > /dev/null"], ["Get-Content", " > $null"], ["Get-Content -Raw", " | Out-File salida.txt"], ["$texto = Get-Content", ""]]) {
    const r = run([codexBoundary, ...otro, ...codexRead(estado, 0, { command, despues })], {}, sinEntrega);
    assert.equal(r?.decision, "block", `${command} …${despues}`);
    assert.match(r.reason, /FASES\.md/);
  }
  // Descartar solo los errores no descarta la salida.
  assert.equal(run([codexBoundary, ...otro, ...codexRead(estado, 0, { command: "cat", despues: " 2>/dev/null" })], {}, sinEntrega), null);
});
test("en Codex un comando que muestra el tramo pedido lo acredita, y uno que muestra otro tramo no", () => {
  const otro = codexRead(indice, 99);
  const con = (command, despues = "", salida = undefined) => run([codexBoundary, ...otro, ...codexRead(estado, 0, { command, despues, ...(salida === undefined ? {} : { salida }) })], {}, sinEntrega);
  assert.equal(con("Get-Content -TotalCount 12"), null);
  assert.equal(con("sed -n '1,12p'"), null);
  assert.equal(con("Get-Content", " | Select-Object -First 12"), null);
  // Cada uno con lo que de verdad muestra.
  assert.equal(con("sed -n '2,12p'", "", texto(estado, 2)).decision, "block");
  assert.equal(con("Get-Content", " | Select-Object -Skip 3 -First 12", texto(estado, 4)).decision, "block");
  assert.equal(con("Get-Content -Tail 11", "", texto(estado, 2)).decision, "block");
  assert.equal(con("head -n 11", "", texto(estado, 1, 11)).decision, "block");
});
test("en Claude Code un comando de shell que muestra el tramo pedido lo acredita; uno descartado, fallido o guardado aparte no", () => {
  const ruta = estado.replaceAll("\\", "/");
  const con = (...entradas) => run([boundary, ...lee(indice), ...entradas], {}, sinEntrega);
  assert.equal(con(...corre(`sed -n '1,12p' "${ruta}"`)), null);
  assert.equal(con(...corre(`Get-Content '${estado}' -TotalCount 40`, { name: "PowerShell" })), null);
  assert.equal(con(...corre(`cat "${ruta}" > /dev/null`)).decision, "block");
  assert.equal(con(...corre(`cat "${ruta}"`, { error: true })).decision, "block");
  assert.equal(con(...corre(`cat "${ruta}"`, { salida: "<persisted-output>\nOutput too large (53.1KB). Full output saved to: x\n" })).decision, "block");
  assert.equal(con(...corre(`grep -n linea "${ruta}"`)).decision, "block");
  assert.equal(con(...corre(`git diff -- "${ruta}"`)).decision, "block");
});

// --- con operación y hoja ---------------------------------------------------------------------------------------------------------

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "lore-plugin.mjs");
function cli(args) {
  const r = spawnSync(process.execPath, [CLI, "operation", ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split(/\r?\n/).filter(Boolean).pop());
}
// Un bot con su área madre. La hoja declara una ley corta propia y una ley larga del área: 300 líneas, unos 18 KB, que no caben en
// una lectura ni en 12 KB.
const LARGA = Array.from({ length: 300 }, (_, i) => `Renglón ${String(i + 1).padStart(3, "0")} de la ley larga, con texto bastante para pesar.`);
function conHoja(t) {
  const madre = mkdtempSync(join(tmpdir(), "postcompact-hoja-"));
  t.after(() => rmSync(madre, { recursive: true, force: true }));
  const bot = join(madre, "proyectos", "bot");
  mkdirSync(join(bot, "lore"), { recursive: true });
  mkdirSync(join(madre, "lore"), { recursive: true });
  writeFileSync(join(madre, "CLAUDE.md"), "# Área\n");
  writeFileSync(join(madre, "FASES.md"), "# Estado del área\n");
  writeFileSync(join(madre, "lore", "index.md"), "# Índice del área\n");
  writeFileSync(join(madre, "lore", "principios.md"), `# Principios del área\n\n## 59. Antes\n\n${Array.from({ length: 40 }, (_, i) => `Antes ${i}.`).join("\n")}\n\n## 60. Ley larga\n\n${LARGA.join("\n")}\n\n## 61. Después\n\nNadie la declaró.\n`);
  writeFileSync(join(bot, "CLAUDE.md"), "# Bot\n");
  writeFileSync(join(bot, "lore", "index.md"), "# Índice\n\n- Un tema.\n");
  writeFileSync(join(bot, "lore", "enrutamiento.md"), "# Enrutamiento\n");
  writeFileSync(join(bot, "lore", "principios.md"), "# Principios\n\n## Una ley\n\nCuerpo corto de la ley del proyecto.\n\n## Otra ley\n\nNadie la declaró.\n");
  writeFileSync(join(bot, "FASES.md"), "# Estado\n\n- Una línea.\n");
  const id = cli(["hold", "--root", bot, "--json", JSON.stringify({ goal: "Probar el guardia", intent: "Probar el guardia", owner: "coordinador", authority: { spend: [] }, scope: "solo el árbol temporal", expected_effect: { kind: "none" }, done: "guardia probado", roles: ["worker", "advisor", "verifier"], verifier: "coordinador" })]).id;
  cli(["authorize", "--root", bot, "--id", id, "--json", JSON.stringify({ by: "Andres", words: "Corre la prueba del guardia" })]);
  cli(["migrate", "--root", bot, "--json", JSON.stringify({ apply: true })]);
  writeSheet(bot, id, { meta: "Dejar probado el guardia", quienJuega: "Coordina uno; construye otro", donde: { plan: "specs/plan.md" }, criterio: ["lore/principios.md#Una ley", "../../lore/principios.md#60"], pasoEnCurso: "tarea 8" });
  const hoja = sheetPath(bot, id);
  const transcript = () => join(madre, `session-${serie += 1}.jsonl`);
  const correr = (entries, env = sinEntrega, extra = {}) => runEn(transcript(), entries, env, { cwd: bot, ...extra });
  return { madre, bot, id, hoja, propia: join(bot, "lore", "principios.md"), ajena: join(madre, "lore", "principios.md"), correr };
}

test("con hoja y capacidad cero bloquea hasta que la hoja y las secciones se leen, y no por otros archivos", (t) => {
  const { hoja, propia, ajena, correr } = conHoja(t);
  const r = correr([boundary]);
  assert.equal(r.decision, "block");
  assert.match(r.reason, /HOJA-/);
  assert.doesNotMatch(r.reason, /CLAUDE\.md|enrutamiento|index\.md|FASES\.md/);
  const lista = pedidos(r.reason);
  assert.deepEqual([...new Set(lista.map(({ file }) => file))], [hoja, propia, ajena], "la hoja y las dos secciones declaradas, y nada más");
  assert.equal(correr([boundary, ...leerPedidos(lista)]), null);
  // Sin la hoja, o sin una sección, sigue bloqueando y nombra solo lo que falta.
  const sinHoja = correr([boundary, ...leerPedidos(lista.filter(({ file }) => file !== hoja))]);
  assert.deepEqual(pedidos(sinHoja.reason).map(({ file }) => file), [hoja]);
  const sinPropia = correr([boundary, ...leerPedidos(lista.filter(({ file }) => file !== propia))]);
  assert.deepEqual(pedidos(sinPropia.reason).map(({ file }) => file), [propia]);
});
test("con capacidad suficiente no bloquea", (t) => {
  const { correr } = conHoja(t);
  assert.equal(correr([boundary], { LORE_REOPEN_CAPACITY_BYTES: "65536" }), null);
});
test("una sección se acredita con lecturas cuyas líneas la cubren entera, y no con una lectura de otra parte del archivo", (t) => {
  const { hoja, propia, ajena, correr } = conHoja(t);
  const lista = pedidos(correr([boundary]).reason);
  const seccion = lista.find(({ file }) => file === propia);
  assert.ok(seccion.desde > 1, "la sección no empieza en la primera línea del archivo");
  const resto = leerPedidos(lista.filter(({ file }) => file !== propia));
  assert.equal(correr([boundary, ...resto, ...lee(propia, { desde: seccion.desde, hasta: seccion.hasta })]), null);
  assert.equal(correr([boundary, ...resto, ...lee(propia, { desde: 1, hasta: seccion.desde })]).decision, "block");
  assert.equal(correr([boundary, ...resto, ...lee(propia, { desde: seccion.desde, hasta: seccion.hasta - 1 })]).decision, "block");
  // Leer el principio del archivo del área no acredita una sección que está más abajo.
  const larga = lista.filter(({ file }) => file === ajena);
  assert.equal(correr([boundary, ...lee(hoja), ...lee(propia), ...lee(ajena, { desde: 1, hasta: 5 })]).decision, "block");
  assert.ok(larga[0].desde > 5);
});
test("una sección larga se exige por tramos seguidos: cada tramo se acredita por separado y una lectura del rango entero los acredita todos", (t) => {
  const { hoja, propia, ajena, correr } = conHoja(t);
  const lista = pedidos(correr([boundary]).reason);
  const tramos = lista.filter(({ file }) => file === ajena);
  assert.ok(tramos.length >= 3, `la ley larga llega en ${tramos.length} tramos`);
  tramos.forEach((tramo, i) => {
    assert.match(tramo.que, /sección de criterio «\.\.\/\.\.\/lore\/principios\.md#60»/);
    if (i > 0) assert.equal(tramo.desde, tramos[i - 1].hasta + 1, "los tramos son seguidos");
  });
  const resto = [...lee(hoja), ...lee(propia)];
  // Cada tramo leído por separado deja de pedirse, y los demás siguen.
  const trasElPrimero = correr([boundary, ...resto, ...leerPedidos(tramos.slice(0, 1))]);
  assert.deepEqual(pedidos(trasElPrimero.reason), tramos.slice(1));
  const trasElDelMedio = correr([boundary, ...resto, ...leerPedidos(tramos.slice(1, 2))]);
  assert.deepEqual(pedidos(trasElDelMedio.reason), [tramos[0], ...tramos.slice(2)]);
  assert.equal(correr([boundary, ...resto, ...leerPedidos(tramos)]), null);
  // Una sola lectura que cubre el rango entero los acredita todos; una que se queda una línea corta deja pendiente el último.
  assert.equal(correr([boundary, ...resto, ...lee(ajena, { desde: tramos[0].desde, hasta: tramos.at(-1).hasta })]), null);
  const corta = correr([boundary, ...resto, ...lee(ajena, { desde: tramos[0].desde, hasta: tramos.at(-1).hasta - 1 })]);
  assert.deepEqual(pedidos(corta.reason), tramos.slice(-1));
  // Lecturas con otros cortes que entre todas cubren un tramo también lo acreditan.
  const [uno] = tramos;
  const medio = Math.floor((uno.desde + uno.hasta) / 2);
  const partido = correr([boundary, ...resto, ...lee(ajena, { desde: uno.desde, hasta: medio }), ...lee(ajena, { desde: medio + 1, hasta: uno.hasta })]);
  assert.deepEqual(pedidos(partido.reason), tramos.slice(1));
});
test("lo exigido no tiene un tope de 12 KB: un criterio de 18 KB se exige entero", (t) => {
  const { ajena, correr } = conHoja(t);
  const lista = pedidos(correr([boundary]).reason);
  const todas = lineasDe(ajena);
  const peso = lista.filter(({ file }) => file === ajena).reduce((suma, { desde, hasta }) => suma + Buffer.byteLength(todas.slice(desde - 1, hasta).join("\n"), "utf8"), 0);
  assert.ok(peso > 12288, `se exigen ${peso} bytes de la ley larga`);
  const exigidas = new Set(lista.filter(({ file }) => file === ajena).flatMap(({ desde, hasta }) => Array.from({ length: hasta - desde + 1 }, (_, i) => todas[desde - 1 + i])));
  for (const renglon of LARGA) assert.ok(exigidas.has(renglon), `falta ${renglon}`);
  assert.ok(!exigidas.has("Nadie la declaró.") && !exigidas.has("Antes 0."), "y nada de las leyes vecinas");
});
test("el guardia exige lo que el aviso pidió, no lo que cabría pieza por pieza", async (t) => {
  const { bot, ajena, hoja, propia, correr } = conHoja(t);
  // Las piezas solas caben en esta capacidad; el aviso entero, con su encabezado, no: el aviso deja de entregar la ley larga y la pide.
  const piezas = Buffer.byteLength(buildReopen({ root: bot, host: "claude", capacityBytes: 65536 }).deliver, "utf8");
  const capacidad = piezas + 10;
  assert.deepEqual(buildReopen({ root: bot, host: "claude", capacityBytes: capacidad }).require, [], "pieza por pieza, todo cabría");
  const aviso = await reopenContext({ root: bot, entries: [boundary], capacityBytes: capacidad });
  assert.ok(aviso.payload.require.length >= 3 && aviso.payload.require.every(({ file }) => file === ajena), "el aviso pidió la ley larga");
  const r = correr([boundary], { LORE_REOPEN_CAPACITY_BYTES: String(capacidad) });
  assert.equal(r.decision, "block");
  assert.deepEqual(pedidos(r.reason).map(({ file, desde, hasta }) => ({ file, desde, hasta })), aviso.payload.require.map(({ file, startLine, endLine }) => ({ file, desde: startLine, hasta: endLine })));
  // Cada línea que el guardia exige está en el aviso, con las mismas líneas.
  for (const { file, startLine, endLine } of aviso.payload.require) assert.ok(aviso.text.includes(`${file.replaceAll("\\", "/")} (líneas ${startLine} a ${endLine})`));
  // Y no exige lo que el aviso sí entregó.
  assert.ok(!r.reason.includes(hoja.replaceAll("\\", "/")) && !r.reason.includes(propia.replaceAll("\\", "/")));
  assert.equal(correr([boundary, ...leerPedidos(pedidos(r.reason))], { LORE_REOPEN_CAPACITY_BYTES: String(capacidad) }), null);
});
test("lo que el agente hizo después de compactar no cambia lo que se exige", (t) => {
  const { correr } = conHoja(t);
  // Antes del límite no hay ninguna entrada de Claude Code: el aviso salió sin saber qué host era, no entregó nada y pidió leer la
  // hoja. Que después del límite el registro ya tenga entradas de Claude Code no vuelve entregada la hoja.
  const r = correr([boundary, ...corre("ls")], {});
  assert.equal(r.decision, "block");
  assert.match(r.reason, /HOJA-/);
  assert.match(r.reason, /sección de criterio/);
});

// ---- Enmienda 3 de la spec (2026-12-23), punto 5: el aviso y el guardia leen lo mismo ----

const aperturaHook = fileURLToPath(new URL("../hooks/session-opening-hook.mjs", import.meta.url));
// El hook de apertura como lo lanza el host al compactar: escribe el aviso y guarda lo que pidió leer.
const avisar = (transcript, entries, { cwd, session_id, capacidad, source = "compact" }) => {
  writeFileSync(transcript, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  const salida = execFileSync(process.execPath, [aperturaHook], { input: JSON.stringify({ hook_event_name: "SessionStart", source, cwd, session_id, transcript_path: transcript }), encoding: "utf8", env: entorno({ LORE_REOPEN_CAPACITY_BYTES: String(capacidad) }) });
  return JSON.parse(salida).hookSpecificOutput.additionalContext;
};
// El guardia sobre un registro que ya existe, sin reescribirlo salvo que se le pasen entradas.
const guardar = (transcript, entries, { cwd, session_id, capacidad }) => runEn(transcript, entries, { LORE_REOPEN_CAPACITY_BYTES: String(capacidad) }, { cwd, session_id });
const pedidosAntes = new Set((() => { try { return readdirSync(REOPEN_DIR); } catch { return []; } })());
test.after(() => { try { for (const name of readdirSync(REOPEN_DIR)) if (name.startsWith("pedido-") && !pedidosAntes.has(name)) rmSync(join(REOPEN_DIR, name), { force: true }); } catch { /* no hubo carpeta */ } });
const sigue = { type: "user", message: { role: "user", content: "sigue" } };

test("enmienda 3, punto 5: el guardia exige lo que el aviso guardó al compactar y no vuelve a calcular", (t) => {
  const { madre, bot, hoja, propia, ajena } = conHoja(t);
  const session_id = `guardia-${process.pid}-${serie += 1}`;
  const transcript = join(madre, `session-${serie += 1}.jsonl`);
  const limite = { ...boundary, uuid: `limite-${process.pid}-${serie += 1}`, timestamp: new Date().toISOString() };
  // El aviso sale sin capacidad: no entrega nada y pide la hoja y las dos secciones.
  const aviso = avisar(transcript, [sigue, limite], { cwd: bot, session_id, capacidad: 0 });
  assert.match(aviso, /Antes de decidir, lee:/);
  // El guardia corre con capacidad de sobra: si volviera a calcular, no pediría nada y no bloquearía.
  const r = guardar(transcript, [sigue, limite], { cwd: bot, session_id, capacidad: 65536 });
  assert.equal(r?.decision, "block", "exige lo que el aviso pidió, aunque hoy cabría todo");
  const lista = pedidos(r.reason);
  assert.deepEqual([...new Set(lista.map(({ file }) => file))], [hoja, propia, ajena]);
  for (const { file, desde, hasta } of lista) assert.ok(aviso.includes(`${file.replaceAll("\\", "/")} (líneas ${desde} a ${hasta})`), "cada lectura exigida está en el aviso, con las mismas líneas");
  assert.doesNotMatch(r.reason, /se volvió a calcular/, "encontró lo guardado: no dice que recalculó");
  // Otro límite, del que no hay nada guardado: ahí sí calcula, y con esta capacidad no pide nada.
  const otro = join(madre, `session-${serie += 1}.jsonl`);
  assert.equal(guardar(otro, [sigue, { ...boundary, uuid: `otro-${process.pid}-${serie += 1}` }], { cwd: bot, session_id: `${session_id}-otra`, capacidad: 65536 }), null);
});

test("enmienda 3, punto 5: lo guardado manda aunque después del aviso cambie un criterio o la capacidad", (t) => {
  const { madre, bot, propia } = conHoja(t);
  const session_id = `guardia-${process.pid}-${serie += 1}`;
  // El caso de control: con la ley propia renombrada y sin nada guardado, el guardia calcula y esa sección ya no se pide.
  writeFileSync(propia, readFileSync(propia, "utf8").replace("## Una ley", "## Ley renombrada"));
  const transcript2 = join(madre, `session-${serie += 1}.jsonl`);
  const limite2 = { ...boundary, uuid: `limite-${process.pid}-${serie += 1}`, timestamp: new Date().toISOString() };
  const sinGuardar = guardar(transcript2, [sigue, limite2], { cwd: bot, session_id: `${session_id}-b`, capacidad: 0 });
  assert.ok(!pedidos(sinGuardar.reason).some(({ file }) => file === propia), "el caso: recalculando hoy, la sección renombrada no se pide");
  assert.match(sinGuardar.reason, /se volvió a calcular/);
  // Ahora el aviso sale con la ley en su lugar y la pide; entre el aviso y el cierre del turno alguien la renombra.
  const transcript3 = join(madre, `session-${serie += 1}.jsonl`);
  const limite3 = { ...boundary, uuid: `limite-${process.pid}-${serie += 1}`, timestamp: new Date().toISOString() };
  writeFileSync(propia, readFileSync(propia, "utf8").replace("## Ley renombrada", "## Una ley"));
  const aviso3 = avisar(transcript3, [sigue, limite3], { cwd: bot, session_id: `${session_id}-c`, capacidad: 0 });
  assert.ok(aviso3.includes(propia.replaceAll("\\", "/")), "el caso: el aviso pidió la sección propia");
  writeFileSync(propia, readFileSync(propia, "utf8").replace("## Una ley", "## Ley renombrada"));
  const r = guardar(transcript3, [sigue, limite3], { cwd: bot, session_id: `${session_id}-c`, capacidad: 0 });
  assert.ok(pedidos(r.reason).some(({ file }) => file === propia), "el guardia sigue exigiendo lo que el aviso pidió");
  assert.doesNotMatch(r.reason, /se volvió a calcular/);
});

test("enmienda 3, punto 5: si el límite se escribe después del aviso, lo guardado se encuentra por la sesión; para otro límite no vale", (t) => {
  const { madre, bot, hoja } = conHoja(t);
  const session_id = `guardia-${process.pid}-${serie += 1}`;
  const transcript = join(madre, `session-${serie += 1}.jsonl`);
  // Cuando corre el hook el registro todavía no trae el límite.
  avisar(transcript, [sigue], { cwd: bot, session_id, capacidad: 0 });
  const limite = { ...boundary, uuid: `limite-${process.pid}-${serie += 1}`, timestamp: new Date().toISOString() };
  const r = guardar(transcript, [sigue, limite], { cwd: bot, session_id, capacidad: 65536 });
  assert.equal(r?.decision, "block");
  assert.ok(pedidos(r.reason).some(({ file }) => file === hoja));
  assert.doesNotMatch(r.reason, /se volvió a calcular/);
  // Un límite posterior, de otra compactación, no usa ese pedido viejo: calcula, y con capacidad de sobra no pide nada.
  const segundo = { ...boundary, uuid: `limite-${process.pid}-${serie += 1}`, timestamp: new Date().toISOString() };
  assert.equal(guardar(transcript, [sigue, limite, sigue, segundo], { cwd: bot, session_id, capacidad: 65536 }), null);
  // Un pedido guardado por la sesión lejos en el tiempo de este límite es de otra compactación: tampoco vale.
  const tarde = join(madre, `session-${serie += 1}.jsonl`);
  const sesionTarde = `${session_id}-tarde`;
  avisar(tarde, [sigue], { cwd: bot, session_id: sesionTarde, capacidad: 0 });
  const enUnaHora = { ...boundary, uuid: `limite-${process.pid}-${serie += 1}`, timestamp: new Date(Date.now() + 60 * 60 * 1000).toISOString() };
  assert.equal(guardar(tarde, [sigue, enUnaHora], { cwd: bot, session_id: sesionTarde, capacidad: 65536 }), null, "un límite de una hora después no es el de ese aviso");
  // Y tampoco lo usa otra sesión.
  const ajeno = join(madre, `session-${serie += 1}.jsonl`);
  assert.equal(guardar(ajeno, [sigue, { ...boundary, uuid: `limite-${process.pid}-${serie += 1}` }], { cwd: bot, session_id: `${session_id}-otra`, capacidad: 65536 }), null);
});

// ---- t-a4 (revisión 4 del tramo A): cómo se acredita una lectura ----------------------------------------------------------------
//
// Las formas de abajo están copiadas de dos registros reales, sin su contenido: el de Codex más reciente de la máquina
// (2026-12-23, 21 llamadas) y el de la sesión coordinadora de Claude Code. De Codex: la llamada es un guion de la herramienta `exec`
// escrito de tres maneras, la salida trae una cabecera («Script completed», el tiempo y «Output:») y el texto en otra parte, las
// rutas son relativas a `workdir` o a la carpeta del turno, y una salida larga llega cortada por el medio con su marca. De Claude
// Code: la entrada lleva `cwd` e `isSidechain`, casi todo se lee con `cd /c/… && sed -n A,Bp archivo | cut -c1-N`, una salida de más
// de 30.000 caracteres llega como `<persisted-output>` con los primeros 2 KB, y un comando en segundo plano no trae salida.

const CABECERA = "Script completed\nWall time 2.8 seconds\nOutput:\n";
let llamada = 0;
const codexGuion = (guion, cuerpo, { cabecera = CABECERA } = {}) => {
  const call_id = `call_real_${llamada += 1}`;
  return [
    { timestamp: "2026-12-23T05:17:13.000Z", ordinal: llamada, type: "response_item", payload: { type: "custom_tool_call", id: `ctc_${llamada}`, status: "completed", call_id, name: "exec", input: guion } },
    { timestamp: "2026-12-23T05:17:14.000Z", ordinal: llamada, type: "response_item", payload: { type: "custom_tool_call_output", id: `ctco_${llamada}`, call_id, output: [{ type: "input_text", text: cabecera }, { type: "input_text", text: cuerpo }] }, metadata: {} },
  ];
};
// PowerShell devuelve las líneas con retorno de carro.
const crlf = (text) => `${text.replaceAll("\n", "\r\n")}\r\n`;
const opciones = (workdir, tokens) => `${workdir ? `"workdir":${JSON.stringify(workdir)},` : ""}"max_output_tokens":${tokens}`;
// Las tres maneras de escribir la llamada: la que deja solo el texto, la que deja el JSON con exit_code y la que pasa por una variable.
const comoTexto = (cmd, workdir) => `text((await tools.exec_command({cmd:${JSON.stringify(cmd)},${opciones(workdir, 16000)}})).output);\n`;
const comoJson = (cmd, workdir) => `text(await tools.exec_command({cmd:${JSON.stringify(cmd)},${opciones(workdir, 21000)}}));`;
const comoVariable = (cmd, workdir) => `const r=await tools.exec_command({cmd:${JSON.stringify(cmd)},${opciones(workdir, 14000)}});text(r.output);\n`;
const cuerpoJson = (salida, exit = 0) => JSON.stringify({ chunk_id: "a1b2c3", wall_time_seconds: 0.8621286, exit_code: exit, original_token_count: 1210, output: salida });
const sesionCodex = (cwd) => ({ timestamp: "2026-12-23T05:17:00.000Z", ordinal: 0, type: "session_meta", payload: { session_id: "s", id: "s", cwd, originator: "codex" } });
const turno = (cwd) => ({ timestamp: "2026-12-23T05:17:01.000Z", ordinal: 1, type: "turn_context", payload: { turn_id: "t", cwd, model: "m" } });
const barras = (file) => file.replaceAll("\\", "/");
// En Git Bash, C:/x se escribe /c/x.
const gitBash = (file) => (process.platform === "win32" ? barras(file).replace(/^([A-Za-z]):/, (_, unidad) => `/${unidad.toLowerCase()}`) : file);
const sub = join(project, "lore");
// La otra lectura pedida, el índice, bien hecha en cada host: lo que varía en cada caso es la lectura del estado.
const indiceCodex = () => codexGuion(comoTexto("Get-Content -Encoding utf8 lore/index.md", barras(project)), crlf(texto(indice)));
const enCodex = (...entradas) => run([sesionCodex(project), turno(project), codexBoundary, ...indiceCodex(), ...entradas], {}, sinEntrega);
const enClaude = (...entradas) => run([boundary, ...lee(indice), ...entradas], {}, sinEntrega);
const bloqueaPorElEstado = (r, caso) => {
  assert.equal(r?.decision, "block", caso);
  assert.deepEqual(pedidos(r.reason).map(({ file }) => file), [estado], caso);
};

test("hallazgo 1: en Codex acredita la forma real de la llamada, con la salida sin exit_code y la ruta relativa a workdir o a la carpeta del turno", () => {
  const doce = crlf(texto(estado));
  // La forma de 18 de las 21 llamadas del registro: text((await …).output), ruta relativa, carpeta en workdir.
  assert.equal(enCodex(...codexGuion(comoTexto("Get-Content -Encoding utf8 FASES.md", barras(project)), doce)), null, "texto, relativa a workdir");
  // Sin workdir, la carpeta es la del turno (turn_context); aquí el comando corre en una subcarpeta y sube.
  assert.equal(run([sesionCodex(project), turno(sub), codexBoundary, ...codexGuion(comoTexto("Get-Content ../FASES.md, index.md"), crlf(`${texto(estado)}\n${texto(indice)}`))], {}, sinEntrega), null, "relativa a la carpeta del turno");
  // Con workdir, la carpeta es esa y no la del turno.
  assert.equal(run([sesionCodex(area), turno(area), codexBoundary, ...indiceCodex(), ...codexGuion(comoTexto("Get-Content -Encoding utf8 FASES.md", barras(project)), doce)], {}, sinEntrega), null, "workdir manda sobre la carpeta del turno");
  // La forma que deja el JSON con exit_code, y la que pasa por una variable.
  assert.equal(enCodex(...codexGuion(comoJson("Get-Content -Encoding utf8 FASES.md", barras(project)), cuerpoJson(doce))), null, "JSON con exit_code 0");
  assert.equal(enCodex(...codexGuion(comoVariable("Get-Content -Encoding utf8 FASES.md | Select-Object -First 12", barras(project)), doce)), null, "por una variable");
  // Varios archivos en un Get-Content y varias órdenes en un comando, como en el registro.
  assert.equal(run([sesionCodex(project), turno(project), codexBoundary, ...codexGuion(comoTexto("Get-Content CLAUDE.md, lore/index.md, FASES.md, lore/identidad.md"), crlf(["# Fixture", texto(indice), texto(estado), "# Fixture"].join("\n")))], {}, sinEntrega), null, "varios archivos");
  assert.equal(run([sesionCodex(project), turno(project), codexBoundary, ...codexGuion(comoTexto("$OutputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); Get-Content -Encoding utf8 lore/index.md; Get-Content -Encoding utf8 FASES.md | Select-Object -First 12"), crlf(`${texto(indice)}\n${texto(estado)}`))], {}, sinEntrega), null, "varias órdenes");
  // Un tramo en dos llamadas, con -Skip y -First.
  assert.equal(enCodex(...codexGuion(comoTexto("Get-Content -Encoding utf8 FASES.md | Select-Object -First 6", barras(project)), crlf(texto(estado, 1, 6))),
    ...codexGuion(comoTexto("Get-Content -Encoding utf8 FASES.md | Select-Object -Skip 6 -First 220", barras(project)), crlf(texto(estado, 7, 12)))), null, "por tramos");
  // Lo que no acredita: otra carpeta, exit_code distinto de 0, un guion que falló o que sigue corriendo, y una salida que no trae las líneas.
  bloqueaPorElEstado(enCodex(...codexGuion(comoTexto("Get-Content -Encoding utf8 FASES.md", barras(area)), crlf("# Fixture"))), "el FASES.md de otra carpeta");
  bloqueaPorElEstado(enCodex(...codexGuion(comoJson("Get-Content -Encoding utf8 FASES.md", barras(project)), cuerpoJson(doce, 1))), "exit_code 1");
  bloqueaPorElEstado(enCodex(...codexGuion(comoTexto("Get-Content -Encoding utf8 FASES.md", barras(project)), doce, { cabecera: "Script failed\nWall time 0.4 seconds\nOutput:\n" })), "Script failed");
  bloqueaPorElEstado(enCodex(...codexGuion(comoTexto("Get-Content -Encoding utf8 FASES.md", barras(project)), doce, { cabecera: "Script running with cell ID 7\nWall time 10.0 seconds\nOutput:\n" })), "sigue corriendo");
  bloqueaPorElEstado(enCodex(...codexGuion(comoTexto("Get-Content -Encoding utf8 FASES.md", barras(project)), "Get-Content : Cannot find path 'C:\\x\\FASES.md' because it does not exist.\r\nAt line:1 char:1\r\n+ Get-Content -Encoding utf8 FASES.md\r\n+ ~~~~~~~~~~~\r\n    + CategoryInfo          : ObjectNotFound\r\n    + FullyQualifiedErrorId : PathNotFound\r\n")), "el comando no encontró el archivo y la salida no trae exit_code");
  bloqueaPorElEstado(enCodex(...codexGuion(comoTexto("Get-Content -Encoding utf8 FASES.md", barras(project)), crlf(texto(estado, 1, 4)))), "llegaron cuatro líneas de doce");
  // Un guion que no se entiende entero no acredita por su forma, pero sí por el texto que llegó: si las líneas pedidas están enteras y
  // seguidas en la salida, el modelo las leyó. (Hasta la revisión 5 estos tres casos bloqueaban aunque el texto hubiera llegado.)
  const noEntendidos = {
    "dos llamadas en un guion": `const r=await Promise.allSettled([tools.exec_command({cmd:"Get-Content FASES.md","workdir":${JSON.stringify(barras(project))}}),tools.exec_command({cmd:"git status"})]);text(JSON.stringify(r));`,
    "orden armada con una plantilla": "const f='FASES.md';text((await tools.exec_command({cmd:`Get-Content ${f}`})).output);",
    "el guion recorta la salida": `const r=await tools.exec_command({cmd:"Get-Content FASES.md","workdir":${JSON.stringify(barras(project))}});text(r.output.slice(-2000));`,
  };
  for (const [caso, guion] of Object.entries(noEntendidos)) {
    assert.equal(enCodex(...codexGuion(guion, doce)), null, `${caso}: llegó el texto`);
    assert.equal(enCodex(...codexGuion(guion, JSON.stringify([{ status: "fulfilled", value: { output: doce } }]))), null, `${caso}: llegó dentro de un JSON`);
    bloqueaPorElEstado(enCodex(...codexGuion(guion, crlf(texto(estado, 1, 11)))), `${caso}: faltó la última línea`);
    bloqueaPorElEstado(enCodex(...codexGuion(guion, crlf(Array.from({ length: 12 }, (_, n) => `otra ${n}`).join("\n")))), `${caso}: llegó otra cosa`);
  }
});

test("hallazgo 1: una salida que Codex cortó acredita solo las líneas que llegaron enteras antes del corte", () => {
  try {
    writeFileSync(estado, `${Array.from({ length: 100 }, (_, i) => `${i + 1} ${"x".repeat(600)}`).join("\n")}\n`);
    const todas = lineasDe(estado);
    const [pedido] = pedidos(enCodex().reason);
    assert.ok(pedido.hasta >= 8 && pedido.hasta < 20, `se piden ${pedido.hasta} líneas`);
    // La forma del registro: un aviso, la cuenta de líneas, el principio, la marca del corte y el final.
    const cortada = (enteras) => `Warning: truncated output (original token count: 22337)\nTotal output lines: 100\n\n${crlf(todas.slice(0, enteras).join("\n"))}${todas[enteras].slice(0, 40)}…12337 tokens truncated…${todas[98].slice(-30)}\r\n${todas[99]}\r\n`;
    const leer = (enteras, guion = comoTexto) => enCodex(...codexGuion(guion("Get-Content -Encoding utf8 FASES.md", barras(project)), cortada(enteras)));
    assert.equal(leer(pedido.hasta), null, "el corte llegó después de lo pedido");
    bloqueaPorElEstado(leer(pedido.hasta - 1), "la última línea pedida llegó cortada");
    bloqueaPorElEstado(leer(3), "el corte llegó antes de lo pedido");
    // Lo mismo con la forma JSON, donde el texto va dentro de una cadena.
    const enJson = (enteras) => `Warning: truncated output (original token count: 22337)\nTotal output lines: 1\n\n${cuerpoJson(`${crlf(todas.slice(0, enteras).join("\n"))}${todas[enteras].slice(0, 40)}…12337 tokens truncated…${todas[99]}\r\n`)}`;
    assert.equal(enCodex(...codexGuion(comoJson("Get-Content -Encoding utf8 FASES.md", barras(project)), enJson(pedido.hasta))), null);
    bloqueaPorElEstado(enCodex(...codexGuion(comoJson("Get-Content -Encoding utf8 FASES.md", barras(project)), enJson(3))), "JSON cortado antes de lo pedido");
    // Con otra orden delante no se sabe cuántas líneas son suyas: manda el texto. Si lo pedido llegó entero acredita; si no, no.
    const conOtra = comoTexto("git status --short; Get-Content -Encoding utf8 FASES.md", barras(project));
    assert.equal(enCodex(...codexGuion(conOtra, cortada(pedido.hasta))), null, "con otra salida delante, y lo pedido entero");
    bloqueaPorElEstado(enCodex(...codexGuion(conOtra, cortada(pedido.hasta - 1))), "con otra salida delante del corte");
  } finally { writeFileSync(estado, DOCE); }
});

test("hallazgo 2: en Claude Code acredita las rutas de Git Bash, las relativas a la carpeta del comando y las que siguen a un cd", () => {
  const otra = { cwd: area };
  assert.equal(enClaude(...corre(`cat ${gitBash(estado)}`, otra)), null, "ruta /c/…");
  assert.equal(enClaude(...corre("cat FASES.md", { cwd: project })), null, "relativa a la carpeta de la entrada");
  assert.equal(enClaude(...corre("cat ../FASES.md", { cwd: sub })), null, "relativa que sube");
  // La forma más usada en el registro: cd /c/… && sed -n A,Bp archivo | cut -c1-N.
  assert.equal(enClaude(...corre(`cd ${gitBash(project)} && sed -n 1,12p FASES.md | cut -c1-400`, otra)), null, "tras un cd, con cut");
  assert.equal(enClaude(...corre(`cd "${gitBash(project)}"; sed -n '1,6p' FASES.md; sed -n '7,12p' FASES.md`, otra)), null, "dos sed tras un cd");
  assert.equal(enClaude(...corre(`cd ${gitBash(area)} && cd proyectos/proyecto && head -n 12 FASES.md`, otra)), null, "dos cd seguidos");
  assert.equal(enClaude(...corre("Get-Content -Encoding utf8 FASES.md | Select-Object -First 12", { name: "PowerShell", cwd: project })), null, "PowerShell, relativa");
  // Con `\` solo en Windows: en los otros sistemas esa lectura no se acredita y se vuelve a pedir.
  assert.equal(enClaude(...corre(`Set-Location '${project}'; Get-Content ${process.platform === "win32" ? ".\\" : "./"}FASES.md`, { name: "PowerShell", cwd: area })), null, "PowerShell tras Set-Location");
  // Formas de leer que antes bloqueaban de más (casos C16 y C45 de la revisión) y dos más del registro.
  assert.equal(enClaude(...corre(`sed -n '1,6p;7,12p' "${barras(estado)}"`)), null, "dos rangos en un sed");
  assert.equal(enClaude(...corre(`tail -n +1 "${barras(estado)}"`)), null, "tail desde la primera línea");
  assert.equal(enClaude(...corre(`head -c 4000 ${gitBash(estado)}`)), null, "head por bytes que alcanza");
  assert.equal(enClaude(...corre(`cat "${barras(estado)}" | head -40`)), null, "cat con head detrás");
  // Tres formas más del registro: una lectura después de un heredoc que escribe otro archivo, un separador con echo entre dos
  // lecturas cuando la salida llegó corta, y otro archivo del mismo comando que no se encontró.
  assert.equal(enClaude(...corre(`cat > notas.txt <<'EOF'\nesto no es un comando: cat ${barras(indice)}\nEOF\nsed -n 1,12p "${barras(estado)}"`)), null, "tras un heredoc");
  const corta = `# Fixture\n======\n${texto(estado, 1, 10)}`;
  assert.equal(enClaude(...corre(`cat "${barras(indice)}"; echo ======; cat "${barras(estado)}"`, { salida: corta }), ...corre(`sed -n 11,12p "${barras(estado)}"`, { salida: texto(estado, 11, 12) })), null, "con un echo entre dos lecturas y la salida corta");
  // Si lo que hay entre las dos lecturas es otro programa, no se sabe cuántas líneas imprimió: manda el texto, y aquí llegaron las diez.
  assert.equal(enClaude(...corre(`cat "${barras(indice)}"; git status --short; cat "${barras(estado)}"`, { salida: `# Fixture\n M notas.md\n${texto(estado, 1, 10)}` }), ...corre(`sed -n 11,12p "${barras(estado)}"`, { salida: texto(estado, 11, 12) })), null, "con otra salida delante y la salida corta");
  assert.equal(enClaude(...corre(`cat no-existe.txt 2>&1 | head -3; cat "${barras(estado)}"`, { cwd: project, salida: `cat: no-existe.txt: No such file or directory\n${texto(estado)}` })), null, "el error es de otro archivo");
  // Lo que no acredita: la misma ruta relativa desde otra carpeta, un cd a otra parte, una carpeta que no se sabe.
  bloqueaPorElEstado(enClaude(...corre("cat FASES.md", { cwd: area, salida: "# Fixture" })), "relativa desde otra carpeta");
  bloqueaPorElEstado(enClaude(...corre(`cd ${gitBash(area)} && cat FASES.md`, { cwd: project, salida: "# Fixture" })), "tras un cd a otra carpeta");
  bloqueaPorElEstado(enClaude(...corre("cd \"$DONDE\" && cat FASES.md", { cwd: project })), "tras un cd a una variable");
  bloqueaPorElEstado(enClaude(...corre(`sed -n 1,12p $F`, { cwd: project })), "la ruta en una variable");
  bloqueaPorElEstado(enClaude(...corre(`head -c 20 ${gitBash(estado)}`, { salida: texto(estado).slice(0, 20) })), "head por bytes que no alcanza");
  // head -c 40 muestra cinco líneas enteras de este archivo: con otra salida delante se acreditan esas cinco, y no una sexta.
  const cinco = corre(`git status --short; head -c 40 ${gitBash(estado)}`, { salida: ` M notas.md\n${texto(estado, 1, 5)}` });
  assert.equal(enClaude(...cinco, ...corre(`sed -n 6,12p "${barras(estado)}"`, { salida: texto(estado, 6, 12) })), null, "head por bytes: las cinco primeras");
  bloqueaPorElEstado(enClaude(...cinco, ...corre(`sed -n 7,12p "${barras(estado)}"`, { salida: texto(estado, 7, 12) })), "head por bytes: la sexta no llegó");
  bloqueaPorElEstado(enClaude(...corre(`tail -n +3 "${barras(estado)}"`, { salida: texto(estado, 3) })), "tail desde la tercera");
  assert.equal(enClaude(...corre(`tail -n +3 "${barras(estado)}"`, { salida: texto(estado, 3) }), ...corre(`sed -n 1,2p "${barras(estado)}"`, { salida: texto(estado, 1, 2) })), null, "tail desde la tercera, y las dos primeras aparte");
  bloqueaPorElEstado(enClaude(...corre(`tail -n +3 "${barras(estado)}"`, { salida: texto(estado, 3) }), ...corre(`sed -n 11,12p "${barras(estado)}"`, { salida: texto(estado, 11, 12) })), "tail desde la tercera no acredita las dos primeras");
});

test("hallazgo 3: no acredita otro archivo cuyo nombre empieza igual", () => {
  const copia = `${estado}.bak`;
  writeFileSync(copia, DOCE);
  try {
    bloqueaPorElEstado(enClaude(...corre(`cat "${barras(copia)}"`)), "FASES.md.bak con cat");
    bloqueaPorElEstado(enClaude(...corre(`sed -n 1,12p ${gitBash(copia)}`)), "FASES.md.bak con sed");
    bloqueaPorElEstado(enClaude(...corre("cat FASES.md.bak", { cwd: project })), "FASES.md.bak relativa");
    bloqueaPorElEstado(enClaude(...lee(copia)), "FASES.md.bak con Read");
    bloqueaPorElEstado(enCodex(...codexGuion(comoTexto("Get-Content -Encoding utf8 FASES.md.bak", barras(project)), crlf(casi(estado)))), "FASES.md.bak en Codex");
    bloqueaPorElEstado(enClaude(...corre(`cat "${barras(estado)}x" "${barras(copia)}"`)), "la ruta como prefijo de otra");
  } finally { rmSync(copia, { force: true }); }
});

test("hallazgo 3: no acredita un comando cuya salida no le llega al modelo, ni un texto que solo cita el comando", () => {
  const ruta = barras(estado);
  const doce = casi(estado);
  // Cada comando lleva como resultado las doce líneas (la sexta, cambiada), aunque de verdad no las mostraría: tiene que caer por su forma.
  const noAcreditan = {
    "redirigida a un archivo": `cat "${ruta}" > copia.txt`,
    "redirigida con >>": `cat "${ruta}" >> copia.txt`,
    "todo redirigido (&>)": `cat "${ruta}" &> /dev/null`,
    "contada con wc": `cat "${ruta}" | wc -l`,
    "contada con .Count": `(Get-Content "${ruta}").Count`,
    "contada con Measure-Object": `Get-Content "${ruta}" | Measure-Object -Line`,
    "descartada con [void]": `[void](Get-Content "${ruta}")`,
    "descartada con Out-Null": `Get-Content "${ruta}" | Out-Null`,
    "a una variable con comillas invertidas": `x=\`cat "${ruta}"\`; echo listo`,
    "a una variable con $()": `x=$(cat "${ruta}"); echo listo`,
    "a una variable de PowerShell": `$x = Get-Content "${ruta}"`,
    "a otro comando que no la muestra: sha256sum": `cat "${ruta}" | sha256sum`,
    "a otro comando que no la muestra: cut de dos letras": `cat "${ruta}" | cut -c1-2`,
    "a otro comando que no la muestra: tail": `cat "${ruta}" | tail -3`,
    "a otro comando que no la muestra: grep": `cat "${ruta}" | grep linea`,
    "a otro comando que no la muestra: Select-Object -Index": `Get-Content "${ruta}" | Select-Object -Index (0..2)`,
    "a otro comando que no la muestra: Select-Object -Last": `Get-Content "${ruta}" | Select-Object -Last 12`,
    "a otro comando que no la muestra: ForEach-Object": `Get-Content "${ruta}" | ForEach-Object { $_.Length }`,
    "en segundo plano con &": `cat "${ruta}" &`,
    "solo citado en un echo": `echo "cat ${ruta}"`,
    "solo citado en un printf": `printf '%s\\n' 'sed -n 1,12p ${ruta}'`,
    "solo citado en un comentario": `ls "${ruta}" # cat ${ruta}`,
    "tras un comentario que trae un punto y coma": `ls # listo; cat "${ruta}"`,
    "solo nombrado, con cat en otra parte": `git log --oneline -- "${ruta}" | cat`,
    "solo nombrado en un ls": `ls -la "${ruta}" | cat`,
    "en un heredoc": `cat <<'EOF'\ncat ${ruta}\nEOF`,
    "dentro de un for": `for f in "${ruta}"; do cat "$f"; done`,
    "tras un if": `if true; then cat "${ruta}"; fi`,
    "con la entrada redirigida": `cat < "${ruta}"`,
    "un rango que no se sabe": `sed -n '/linea 3/,$p' "${ruta}"`,
    "sed sin -n": `sed 's/a/b/' "${ruta}"`,
  };
  for (const [caso, comando] of Object.entries(noAcreditan)) bloqueaPorElEstado(enClaude(...corre(comando)), `${caso}: ${comando}`);
  // En segundo plano, con las dos formas del registro: pedido así, o pasado al fondo por el host. El resultado no trae la salida.
  bloqueaPorElEstado(enClaude(...corre(`cat "${ruta}"`, { fondo: true, salida: "Command running in background with ID: bmtil8ufx. Output is being written to: C:\\tmp\\tasks\\bmtil8ufx.output You will be notified when it completes — do not poll that file\nunless asked." })), "run_in_background");
  bloqueaPorElEstado(enClaude(...corre(`cat "${ruta}"`, { salida: `Command was moved to the background (ID: beheh3ctf) so that a message that arrived while it was running can reach you; it was not interrupted. Output is being written to: C:\\tmp\\tasks\\beheh3ctf.output\n${doce}` })), "pasado al fondo por el host");
  bloqueaPorElEstado(enClaude(...corre(`cat "${ruta}"`, { fondo: true })), "pedido en segundo plano, aunque el resultado trajera texto");
  // El programa dijo que no pudo leer ese archivo: no se acredita, aunque el comando haya impreso otras líneas de sobra.
  bloqueaPorElEstado(enClaude(...corre(`cat "${ruta}"; cat "${barras(indice)}"; git log --oneline`, { salida: `cat: ${ruta}: Permission denied\n# Fixture\n${Array.from({ length: 12 }, (_, i) => `abc${i} commit`).join("\n")}` })), "el error nombra el archivo pedido");
  // Una rama que no corrió no deja salida: sin las líneas en el resultado no se acredita.
  bloqueaPorElEstado(enClaude(...corre(`false && cat "${ruta}"; true`, { salida: "" })), "rama que no corre");
  bloqueaPorElEstado(enClaude(...corre(`cat "${ruta}"`, { salida: "linea 1\nlinea 2\nlinea 3" })), "llegaron tres líneas de doce");
  bloqueaPorElEstado(enClaude(...corre(`cat "${ruta}"`, { salida: `cat: ${ruta}: No such file or directory` })), "el comando dijo que no encontró el archivo");
  // Y lo que sí: redirigir solo los errores, guardar además con tee, numerar.
  for (const comando of [`cat "${ruta}" 2>/dev/null`, `cat "${ruta}" 2>&1`, `cat "${ruta}" | tee copia.txt`, `cat -n "${ruta}"`]) assert.equal(enClaude(...corre(comando)), null, comando);
  assert.equal(enClaude(...corre(`echo ---; cat "${ruta}"; echo ---`, { salida: `---\n${doce}\n---` })), null, "entre dos echo");
  // En Codex, las mismas reglas.
  for (const cmd of ["Get-Content FASES.md | Out-Null", "(Get-Content FASES.md).Count", "Get-Content FASES.md > copia.txt", "Write-Output 'Get-Content FASES.md'", "Get-Content FASES.md | Select-String linea"]) {
    bloqueaPorElEstado(enCodex(...codexGuion(comoTexto(cmd, barras(project)), crlf(doce))), `Codex: ${cmd}`);
  }
});

test("hallazgo 3: una salida que Claude Code guardó aparte acredita solo las líneas enteras de su vista previa", () => {
  try {
    writeFileSync(estado, `${Array.from({ length: 100 }, (_, i) => `${i + 1} ${"x".repeat(300)}`).join("\n")}\n`);
    const todas = lineasDe(estado);
    const [pedido] = pedidos(enClaude().reason);
    assert.ok(pedido.hasta >= 15, `se piden ${pedido.hasta} líneas`);
    const ruta = barras(estado);
    // La forma del registro: la etiqueta, el tamaño, dónde quedó, y los primeros 2 KB; la última línea de la vista llega cortada.
    const vista = todas.join("\n").slice(0, 2048);
    const enteras = vista.split("\n").length - 1;
    assert.ok(enteras >= 5 && enteras < pedido.hasta);
    const guardada = `<persisted-output>\nOutput too large (29.6KB). Full output saved to: C:\\Users\\x\\tool-results\\b1.txt\n\nPreview (first 2KB):\n${vista}\n...\n</persisted-output>`;
    const resto = (desde) => corre(`sed -n '${desde},${pedido.hasta}p' "${ruta}"`, { salida: texto(estado, desde, pedido.hasta) });
    bloqueaPorElEstado(enClaude(...corre(`cat "${ruta}"`, { salida: guardada })), "solo la vista previa");
    assert.equal(enClaude(...corre(`cat "${ruta}"`, { salida: guardada }), ...resto(enteras + 1)), null, "la vista previa y el resto");
    bloqueaPorElEstado(enClaude(...corre(`cat "${ruta}"`, { salida: guardada }), ...resto(enteras + 2)), "la línea que la vista cortó no cuenta");
  } finally { writeFileSync(estado, DOCE); }
});

test("hallazgo 3: no acredita la lectura de un subagente que quedó en el mismo registro", () => {
  // Claude Code marca esas entradas con isSidechain. En Codex el registro no trae nada parecido: ahí no se distingue.
  bloqueaPorElEstado(enClaude(...lee(estado, { lateral: true })), "Read de un subagente");
  bloqueaPorElEstado(enClaude(...corre(`cat "${barras(estado)}"`, { lateral: true })), "cat de un subagente");
  assert.equal(enClaude(...lee(estado, { lateral: false })), null);
});

// --- las pruebas propuestas por la revisión 4 para los errores sembrados que sobrevivieron ---------------------------------------

// Revisión 5. Contar líneas acreditaba una lectura que no corrió cuando otra orden imprimía otras tantas, y bloqueaba lecturas
// honestas hechas con una forma que el lector de comandos no conoce. Ahora manda el texto que llegó.
test("revisión 5: el relleno de otra orden no acredita una lectura que no corrió", () => {
  const ruta = barras(estado);
  const doce = Array.from({ length: 12 }, (_, n) => String(n + 1)).join("\n");
  for (const comando of [`false && cat "${ruta}"; seq 12`, `true || cat "${ruta}"; seq 12`, `exec >/dev/null; cat "${ruta}"; seq 12 >&2`, `cat(){ :; }; cat "${ruta}"; seq 12`, `seq 12; exit 0; cat "${ruta}"`]) {
    bloqueaPorElEstado(enClaude(...corre(comando, { salida: doce })), comando);
  }
  bloqueaPorElEstado(enClaude(...corre(`function Get-Content { }; Get-Content '${estado}'; 1..12`, { name: "PowerShell", salida: doce })), "función que tapa a Get-Content");
  bloqueaPorElEstado(enCodex(...codexGuion(comoTexto("cmd /c exit 1 && Get-Content FASES.md; 1..12", barras(project)), crlf(doce))), "Codex, rama que no corre");
});
test("revisión 5: lo pedido que llegó entero acredita con cualquier comando; si le falta una línea, no", () => {
  const ruta = barras(estado);
  const formas = [`sed -n '1,$p' "${ruta}"`, `awk 'NR<=12' "${ruta}"`, `F="${ruta}"; cat "$F"`, `tail -12 "${ruta}"`, `cat < "${ruta}"`, `python -c "print(open('x').read())"`, `for f in "${ruta}"; do cat "$f"; done`];
  for (const comando of formas) {
    assert.equal(enClaude(...corre(comando, { salida: `antes\n${texto(estado)}\ndespués` })), null, comando);
    bloqueaPorElEstado(enClaude(...corre(comando, { salida: texto(estado, 1, 11) })), `sin la última línea: ${comando}`);
    bloqueaPorElEstado(enClaude(...corre(comando, { salida: texto(estado, 2) })), `sin la primera línea: ${comando}`);
  }
  // Lo que no cuenta aunque el texto esté: un resultado con error, y lo que leyó un subagente.
  bloqueaPorElEstado(enClaude(...corre(formas[0], { salida: texto(estado), error: true })), "con error");
  bloqueaPorElEstado(enClaude(...corre(formas[0], { salida: texto(estado), lateral: true })), "de un subagente");
});
test("revisión 6: un texto corto, uno solo de signos o uno con otra puntuación no acreditan por casualidad", () => {
  const con = (contenido, comando, salida) => { writeFileSync(estado, contenido); return enClaude(...corre(comando, { salida })); };
  const ruta = barras(estado);
  try {
    bloqueaPorElEstado(con("ok\n", "echo ok", "ok"), "un eco con el texto de un archivo de dos letras");
    assert.equal(con("ok\n", `cat "${ruta}"`, "ok"), null, "leído de verdad");
    bloqueaPorElEstado(con("***\n---\n===\n", `false && cat "${ruta}"; seq 3`, "1\n2\n3"), "solo signos, y la lectura no corrió");
    assert.equal(con("***\n---\n===\n", `cat "${ruta}"`, "***\n---\n==="), null, "solo signos, leído");
    assert.equal(con("правило первое\nправило второе\n", `cat "${ruta}"`, "правило первое\nправило второе"), null, "sin nada ASCII, leído");
    bloqueaPorElEstado(con("правило первое\nправило второе\n", `false && cat "${ruta}"; seq 2`, "1\n2"), "sin nada ASCII, y la lectura no corrió");
    bloqueaPorElEstado(con("escribir en el árbol ajeno está permitido: no\n", "otra-cosa", "escribir en el árbol ajeno está permitido? no!"), "otra puntuación");
  } finally { writeFileSync(estado, DOCE); }
});
test("revisión 6: una lectura por partes o con números de línea añadidos acredita con cualquier comando", () => {
  const largas = Array.from({ length: 12 }, (_, n) => `la regla ${n + 1} dice algo que se puede reconocer`);
  try {
    writeFileSync(estado, `${largas.join("\n")}\n`);
    const ruta = barras(estado);
    const parte = (comando, desde, hasta) => corre(comando, { salida: texto(estado, desde, hasta) });
    assert.equal(enClaude(...parte(`awk 'NR<7' "${ruta}"`, 1, 6), ...parte(`sed -n '7,$p' "${ruta}"`, 7, 12)), null, "dos partes");
    bloqueaPorElEstado(enClaude(...parte(`awk 'NR<7' "${ruta}"`, 1, 6), ...parte(`awk 'NR>7' "${ruta}"`, 8, 12)), "falta la séptima");
    for (const separa of [": ", "\t", " "]) assert.equal(enClaude(...corre(`awk '{print NR $0}' "${ruta}"`, { salida: largas.map((line, n) => `${n + 1}${separa}${line}`).join("\n") })), null, `numerada con «${separa}»`);
    // Editado a medias después de leerlo: seis de doce líneas bastan; con siete cambiadas, no.
    const cambia = (n) => { const leido = `${largas.join("\n")}`; writeFileSync(estado, `${largas.map((line, i) => (i < n ? `cambiada ${i}` : line)).join("\n")}\n`); return enClaude(...corre(`cat "${ruta}"`, { salida: leido })); };
    assert.equal(cambia(6), null, "la mitad justa");
    bloqueaPorElEstado(cambia(7), "menos de la mitad");
  } finally { writeFileSync(estado, DOCE); }
});
test("revisión 7: dos trozos cortos separados por una línea que falta no se suman para acreditar", () => {
  // «linea 1» a «linea 3» y «linea 5» a «linea 7»: cada trozo, por sí solo, es de los que aparecen por casualidad.
  const trozos = corre("otro-programa", { salida: `${texto(estado, 1, 3)}\n${texto(estado, 5, 7)}` });
  bloqueaPorElEstado(enClaude(...trozos, ...lee(estado, { desde: 1, hasta: 4 }), ...lee(estado, { desde: 8, hasta: 12 })), "el segundo trozo no acredita con lo que sumó el primero");
  assert.equal(enClaude(...trozos, ...lee(estado, { desde: 1, hasta: 12 })), null, "leído entero, sí");
});
test("revisión 5: un archivo editado después de leerlo sigue acreditado, y una consola que cambia los acentos no estorba", () => {
  try {
    writeFileSync(estado, `${Array.from({ length: 12 }, (_, n) => `la línea número ${n + 1} de la canción`).join("\n")}\n`);
    const leido = texto(estado);
    writeFileSync(estado, leido.replace("número 3 de", "número 3, corregida, de"));
    assert.equal(enClaude(...corre(`cat "${barras(estado)}"`, { salida: leido })), null, "editado después");
    assert.equal(enClaude(...corre(`awk 1 "${barras(estado)}"`, { salida: texto(estado).replace(/[^\x00-\x7f]/g, "\ufffd") })), null, "acentos rotos por la consola");
  } finally { writeFileSync(estado, DOCE); }
});

test("G5: -Skip N empieza en la línea N+1", () => {
  const dos = (primero) => enCodex(...codexGuion(comoTexto(`Get-Content FASES.md | Select-Object -First ${primero}`, barras(project)), crlf(texto(estado, 1, primero))),
    ...codexGuion(comoTexto("Get-Content FASES.md | Select-Object -Skip 6 -First 6", barras(project)), crlf(texto(estado, 7, 12))));
  assert.equal(dos(6), null);
  bloqueaPorElEstado(dos(5), "falta la línea 6");
});
test("M02: -TotalCount N muestra N líneas y no una más", () => {
  bloqueaPorElEstado(enClaude(...corre(`Get-Content '${estado}' -TotalCount 11; 'ajena'`, { name: "PowerShell", salida: `${texto(estado, 1, 11)}\najena` })), "faltó la duodécima");
});
test("G6: (…)[a..b] se cuenta desde cero", () => {
  const indice0 = (a, b) => enClaude(...corre(`(Get-Content '${estado}')[${a}..${b}]`, { name: "PowerShell", salida: texto(estado, a + 1, b + 1) }));
  assert.equal(indice0(0, 11), null);
  bloqueaPorElEstado(indice0(1, 11), "sin la primera línea");
  bloqueaPorElEstado(indice0(0, 10), "sin la última línea");
});
test("G7: lo que pesa más de lo que un comando devuelve entero no se acredita", () => {
  try {
    writeFileSync(estado, `${Array.from({ length: 100 }, (_, i) => `${i + 1} ${"x".repeat(600)}`).join("\n")}\n`);
    const [pedido] = pedidos(enClaude().reason);
    // El resultado trae el archivo entero, como si el host no lo hubiera guardado aparte: son 60 KB, más de lo que entrega.
    bloqueaPorElEstado(enClaude(...corre(`Get-Content '${estado}'`, { name: "PowerShell", salida: casi(estado) })), "60 KB en un comando");
    assert.equal(enClaude(...corre(`Get-Content '${estado}' -TotalCount ${pedido.hasta}`, { name: "PowerShell", salida: texto(estado, 1, pedido.hasta) })), null);
  } finally { writeFileSync(estado, DOCE); }
});
test("G8: en Windows la ruta de Read no distingue mayúsculas", { skip: process.platform !== "win32" && "solo en Windows las rutas no distinguen mayúsculas" }, () => {
  assert.equal(enClaude(...lee(estado, { ruta: estado.toUpperCase() })), null);
  assert.equal(enClaude(...corre(`cat "${barras(estado).toUpperCase()}"`)), null);
});
test("G11: un apply_patch cuyo cuerpo trae la ruta y un verbo de lectura no acredita", () => {
  const cuerpo = Array.from({ length: 14 }, (_, i) => `Success. Updated line ${i}`).join("\n");
  // La forma vieja de Codex: function_call con la orden en un arreglo. Una línea de contexto del parche parece un cat del archivo.
  const parche = (orden) => [
    { type: "response_item", payload: { type: "function_call", call_id: "p1", name: "shell", arguments: JSON.stringify({ command: orden, workdir: project }) } },
    { type: "response_item", payload: { type: "function_call_output", call_id: "p1", output: JSON.stringify({ output: cuerpo, metadata: { exit_code: 0, duration_seconds: 0.1 } }) } },
  ];
  bloqueaPorElEstado(enCodex(...parche(["apply_patch", `*** Begin Patch\n*** Update File: notas.md\n@@\n cat ${barras(estado)}\n+otra\n*** End Patch`])), "apply_patch con cat en el cuerpo");
  bloqueaPorElEstado(enCodex(...codexGuion(`text(await tools.apply_patch("*** Begin Patch\\n*** Update File: notas.md\\n@@\\n cat ${barras(estado)}\\n*** End Patch"));`, cuerpo)), "apply_patch como herramienta");
});
test("G17: una ruta relativa de Read se resuelve con la carpeta de su entrada, no con la del hook", () => {
  // El hook corre con la subcarpeta lore/ como cwd (el árbol es el mismo); la entrada leyó desde la raíz del proyecto.
  const desde = (cwdEntrada) => run([boundary, ...lee(indice), ...lee(estado, { ruta: "FASES.md", cwd: cwdEntrada })], { cwd: sub }, sinEntrega);
  assert.equal(desde(project), null);
  bloqueaPorElEstado(desde(area), "la misma ruta relativa desde otra carpeta");
});
test("G20: la forma function_call de Codex se reconoce, también con una orden de dos líneas", () => {
  const vieja = (orden, exit = 0, salida = texto(estado)) => [
    { type: "response_item", payload: { type: "function_call", call_id: "f1", name: "shell", arguments: JSON.stringify({ command: orden, workdir: area }) } },
    { type: "response_item", payload: { type: "function_call_output", call_id: "f1", output: JSON.stringify({ output: salida, metadata: { exit_code: exit, duration_seconds: 0.1 } }) } },
  ];
  assert.equal(enCodex(...vieja(["bash", "-lc", `cat ${barras(estado)}`])), null);
  assert.equal(enCodex(...vieja(["bash", "-lc", `cd ${barras(project)}\ncat FASES.md`])), null, "dos líneas: cd y cat (caso X14)");
  bloqueaPorElEstado(enCodex(...vieja(["bash", "-lc", `cat ${barras(estado)}`], 1)), "exit_code 1");
  bloqueaPorElEstado(enCodex(...vieja(["bash", "-lc", "cat FASES.md"], 0, "# Fixture")), "relativa a otra carpeta");
});

// --- el pedido guardado (hallazgos 5 a 9 de la revisión) --------------------------------------------------------------------------

const pedidosGuardados = () => { try { return readdirSync(REOPEN_DIR).filter((name) => name.startsWith("pedido-")); } catch { return []; } };
const limiteCon = (cuando = Date.now()) => ({ ...boundary, uuid: `limite-${process.pid}-${serie += 1}`, timestamp: new Date(cuando).toISOString() });

test("G14: lo guardado conserva el puntero de cada sección", (t) => {
  const { madre, bot } = conHoja(t);
  const session_id = `guardia-${process.pid}-${serie += 1}`;
  const transcript = join(madre, `session-${serie += 1}.jsonl`);
  const limite = limiteCon();
  avisar(transcript, [sigue, limite], { cwd: bot, session_id, capacidad: 0 });
  const r = guardar(transcript, [sigue, limite], { cwd: bot, session_id, capacidad: 65536 });
  assert.doesNotMatch(r.reason, /se volvió a calcular/);
  assert.match(r.reason, /sección de criterio «\.\.\/\.\.\/lore\/principios\.md#60»/);
  assert.match(r.reason, /sección de criterio «lore\/principios\.md#Una ley»/);
});
test("G15: al reanudar no se guarda ningún pedido", (t) => {
  const { madre, bot } = conHoja(t);
  const antes = pedidosGuardados();
  const transcript = join(madre, `session-${serie += 1}.jsonl`);
  const aviso = avisar(transcript, [sigue, limiteCon()], { cwd: bot, session_id: `guardia-${process.pid}-${serie += 1}`, capacidad: 0, source: "resume" });
  assert.match(aviso, /Sesión reanudada/);
  assert.deepEqual(pedidosGuardados(), antes);
});
test("G13 y G16: con el aviso antes del límite, lo guardado se encuentra por la sesión, en Codex sin hora y en dos compactaciones seguidas", (t) => {
  const { madre, bot, hoja } = conHoja(t);
  // Codex: el hook corre antes de que exista el límite, y el límite llega sin hora.
  const sesionX = `guardia-${process.pid}-${serie += 1}`;
  const registroX = join(madre, `session-${serie += 1}.jsonl`);
  const previo = { type: "response_item", payload: { type: "message", role: "user", content: [] } };
  avisar(registroX, [previo], { cwd: bot, session_id: sesionX, capacidad: 0 });
  const x = guardar(registroX, [previo, codexBoundary], { cwd: bot, session_id: sesionX, capacidad: 65536 });
  assert.equal(x?.decision, "block", "encontró lo guardado: exige lo que el aviso pidió");
  assert.doesNotMatch(x.reason, /se volvió a calcular/);
  // Claude Code: dos compactaciones, y en las dos el hook corre antes de que el límite esté escrito.
  const session_id = `guardia-${process.pid}-${serie += 1}`;
  const transcript = join(madre, `session-${serie += 1}.jsonl`);
  avisar(transcript, [sigue], { cwd: bot, session_id, capacidad: 0 });
  const primero = limiteCon(Date.now() - 5 * 60 * 1000);
  // (El primer límite lleva la hora de hace cinco minutos: el aviso de la segunda compactación queda más cerca del segundo.)
  const uno = guardar(transcript, [sigue, primero], { cwd: bot, session_id, capacidad: 65536 });
  assert.equal(uno?.decision, "block");
  assert.doesNotMatch(uno.reason, /se volvió a calcular/);
  avisar(transcript, [sigue, primero, sigue], { cwd: bot, session_id, capacidad: 0 });
  const dos = guardar(transcript, [sigue, primero, sigue, limiteCon()], { cwd: bot, session_id, capacidad: 65536 });
  assert.equal(dos?.decision, "block", "la segunda compactación encuentra su pedido, guardado con un límite ya escrito");
  assert.ok(pedidos(dos.reason).some(({ file }) => file === hoja));
  assert.doesNotMatch(dos.reason, /se volvió a calcular/);
});
test("G19: si el aviso lo entregó todo, el guardia no bloquea aunque hoy no cabría nada", (t) => {
  const { madre, bot } = conHoja(t);
  const session_id = `guardia-${process.pid}-${serie += 1}`;
  const transcript = join(madre, `session-${serie += 1}.jsonl`);
  const limite = limiteCon();
  const aviso = avisar(transcript, [sigue, limite], { cwd: bot, session_id, capacidad: 65536 });
  assert.match(aviso, /Entregado aquí, sin lectura pendiente/);
  assert.equal(guardar(transcript, [sigue, limite], { cwd: bot, session_id, capacidad: 0 }), null);
});
test("hallazgo 5: un pedido guardado vale solo para su compactación", (t) => {
  const { madre, bot } = conHoja(t);
  for (const cierreEntreAmbas of [true, false]) {
    const session_id = `guardia-${process.pid}-${serie += 1}`;
    const transcript = join(madre, `session-${serie += 1}.jsonl`);
    const primero = limiteCon();
    // El hook guarda con el primer límite ya escrito. En la segunda compactación, cinco minutos después, no llega a guardar.
    avisar(transcript, [sigue, primero], { cwd: bot, session_id, capacidad: 0 });
    if (cierreEntreAmbas) assert.equal(guardar(transcript, [sigue, primero], { cwd: bot, session_id, capacidad: 65536 })?.decision, "block");
    const segundo = limiteCon(Date.now() + 5 * 60 * 1000);
    // Con esta capacidad hoy cabría todo: si usara el pedido de la compactación anterior, bloquearía.
    assert.equal(guardar(transcript, [sigue, primero, sigue, segundo], { cwd: bot, session_id, capacidad: 65536 }), null, cierreEntreAmbas ? "con un cierre de turno entre las dos" : "sin cierre de turno entre las dos");
    // Y con capacidad cero calcula de nuevo y lo dice.
    const otro = limiteCon(Date.now() + 6 * 60 * 1000);
    assert.match(guardar(transcript, [sigue, primero, sigue, segundo, sigue, otro], { cwd: bot, session_id, capacidad: 0 }).reason, /se volvió a calcular/);
  }
  // Con un límite sin hora (Codex) no hay con qué comparar: lo cierra que el guardia, al encontrar el pedido bajo su límite, quite
  // la copia de la sesión. Aquí el hook guardó con el límite ya escrito y hubo un cierre de turno antes de la segunda compactación.
  const previo = { type: "response_item", payload: { type: "message", role: "user", content: [] } };
  const sesionX = `guardia-${process.pid}-${serie += 1}`;
  const registroX = join(madre, `session-${serie += 1}.jsonl`);
  avisar(registroX, [previo, codexBoundary], { cwd: bot, session_id: sesionX, capacidad: 0 });
  const uno = guardar(registroX, [previo, codexBoundary], { cwd: bot, session_id: sesionX, capacidad: 65536 });
  assert.equal(uno?.decision, "block");
  assert.doesNotMatch(uno.reason, /se volvió a calcular/);
  assert.equal(guardar(registroX, [previo, codexBoundary, previo, codexBoundary], { cwd: bot, session_id: sesionX, capacidad: 65536 }), null, "sin hora, tras un cierre de turno");
  // Un pedido encontrado por la sesión queda bajo su límite: una sesión reanudada con otro identificador lo encuentra ahí.
  const s1 = `guardia-${process.pid}-${serie += 1}`;
  const registro1 = join(madre, `session-${serie += 1}.jsonl`);
  avisar(registro1, [sigue], { cwd: bot, session_id: s1, capacidad: 0 });
  const limite = limiteCon();
  const devuelto = runEn(registro1, [sigue, limite], { LORE_REOPEN_CAPACITY_BYTES: "65536" }, { cwd: bot, session_id: s1, stop_hook_active: true });
  assert.doesNotMatch(devuelto.systemMessage, /se volvió a calcular/);
  const reanudada = guardar(registro1, [sigue, limite], { cwd: bot, session_id: `${s1}-reanudada`, capacidad: 65536 });
  assert.equal(reanudada?.decision, "block", "la sesión reanudada exige lo que el aviso pidió");
  assert.doesNotMatch(reanudada.reason, /se volvió a calcular/);
});
test("hallazgo 5: un pedido vacío o alterado se trata como pedido que falta: se recalcula y se dice", (t) => {
  const { madre, bot, hoja } = conHoja(t);
  const alterar = (cambio) => {
    const session_id = `guardia-${process.pid}-${serie += 1}`;
    const transcript = join(madre, `session-${serie += 1}.jsonl`);
    const limite = limiteCon();
    const antes = new Set(pedidosGuardados());
    avisar(transcript, [sigue, limite], { cwd: bot, session_id, capacidad: 0 });
    const nuevos = pedidosGuardados().filter((name) => !antes.has(name));
    assert.equal(nuevos.length, 2, "una copia por el límite y otra por la sesión");
    for (const name of nuevos) { const file = join(REOPEN_DIR, name); writeFileSync(file, cambio(JSON.parse(readFileSync(file, "utf8")))); }
    return guardar(transcript, [sigue, limite], { cwd: bot, session_id, capacidad: 0 });
  };
  const casos = {
    "pisado con una lista vacía": () => JSON.stringify({ version: 1, require: [] }),
    "vaciado conservando lo demás": (pedido) => JSON.stringify({ ...pedido, require: [] }),
    "con una lectura quitada": (pedido) => JSON.stringify({ ...pedido, require: pedido.require.slice(1) }),
    "con las líneas cambiadas": (pedido) => JSON.stringify({ ...pedido, require: pedido.require.map((piece) => ({ ...piece, endLine: piece.startLine })) }),
    "que no es JSON": () => "{",
    "vacío": () => "",
  };
  for (const [caso, cambio] of Object.entries(casos)) {
    const r = alterar(cambio);
    assert.equal(r?.decision, "block", caso);
    assert.match(r.reason, /se volvió a calcular/, caso);
    assert.ok(pedidos(r.reason).some(({ file }) => file === hoja), `${caso}: vuelve a exigir la hoja`);
  }
  // Un pedido bueno de otra compactación, copiado encima: el sello es de la clave bajo la que se guardó, y aquí no vale.
  const ajenoAntes = new Set(pedidosGuardados());
  avisar(join(madre, `session-${serie += 1}.jsonl`), [sigue, limiteCon()], { cwd: bot, session_id: `guardia-${process.pid}-${serie += 1}`, capacidad: 65536 });
  const [ajeno] = pedidosGuardados().filter((name) => !ajenoAntes.has(name));
  const entregado = readFileSync(join(REOPEN_DIR, ajeno), "utf8");
  assert.deepEqual(JSON.parse(entregado).require, [], "el caso: ese otro aviso lo entregó todo");
  const copiado = alterar(() => entregado);
  assert.equal(copiado?.decision, "block", "copiado de otra compactación");
  assert.match(copiado.reason, /se volvió a calcular/);
  // Sin tocar, lo guardado vale y no se dice nada.
  assert.doesNotMatch(alterar((pedido) => JSON.stringify(pedido)).reason, /se volvió a calcular/);
});
test("hallazgo 5: si lo pedido ya no se puede leer, el guardia lo dice y no bloquea por líneas que no existen", (t) => {
  const preparar = (despues) => {
    const arbol = conHoja(t);
    const session_id = `guardia-${process.pid}-${serie += 1}`;
    const transcript = join(arbol.madre, `session-${serie += 1}.jsonl`);
    const limite = limiteCon();
    avisar(transcript, [sigue, limite], { cwd: arbol.bot, session_id, capacidad: 0 });
    despues(arbol);
    const cerrar = (...lecturas) => guardar(transcript, [sigue, limite, ...lecturas], { cwd: arbol.bot, session_id, capacidad: 0 });
    return { ...arbol, cerrar };
  };
  // La hoja quedó tres líneas más corta después del aviso.
  const corta = preparar(({ hoja }) => writeFileSync(hoja, `${lineasDe(hoja).slice(0, -3).join("\n")}\n`));
  const hoy = lineasDe(corta.hoja).length;
  const sinLeer = corta.cerrar();
  assert.equal(sinLeer.decision, "block");
  const lista = pedidos(sinLeer.reason);
  assert.equal(lista.find(({ file }) => file === corta.hoja).hasta, hoy, "pide la hoja hasta su última línea de hoy");
  assert.match(sinLeer.reason.split("\n")[0], new RegExp(`tiene hoy ${hoy} líneas y se pedía hasta la ${hoy + 3}`));
  // Leído todo lo que hoy existe, no bloquea; lo dice una vez y después calla.
  const otra = preparar(({ hoja }) => writeFileSync(hoja, `${lineasDe(hoja).slice(0, -3).join("\n")}\n`));
  const leido = otra.cerrar(...lee(otra.hoja), ...lee(otra.propia), ...lee(otra.ajena));
  assert.equal(leido.decision, undefined);
  assert.match(leido.systemMessage, /ya no se puede leer/);
  assert.equal(otra.cerrar(...lee(otra.hoja), ...lee(otra.propia), ...lee(otra.ajena)), null);
  // La hoja ya no está (la operación se cerró y se archivó).
  const sinHoja = preparar(({ hoja }) => rmSync(hoja));
  const r = sinHoja.cerrar();
  assert.equal(r.decision, "block");
  assert.ok(!pedidos(r.reason).some(({ file }) => file === sinHoja.hoja), "no exige un archivo que no existe");
  assert.match(r.reason.split("\n")[0], /HOJA-[^ ]+ ya no existe/);
  const ida = preparar(({ hoja }) => rmSync(hoja));
  assert.match(ida.cerrar(...lee(ida.propia), ...lee(ida.ajena)).systemMessage, /ya no existe/);
  assert.equal(ida.cerrar(...lee(ida.propia), ...lee(ida.ajena)), null);
});
test("hallazgo 5: el motivo del bloqueo tiene un techo y dice cuántas lecturas más quedan; una sección en varias lecturas dice qué tramo es", async (t) => {
  const { writeReopenAsk, compactLimitOf } = await import("../hooks/lore-state.mjs");
  const madre = mkdtempSync(join(tmpdir(), "postcompact-techo-"));
  t.after(() => rmSync(madre, { recursive: true, force: true }));
  mkdirSync(join(madre, "lore"), { recursive: true });
  writeFileSync(join(madre, "CLAUDE.md"), "# Árbol\n");
  writeFileSync(join(madre, "FASES.md"), "# Estado\n");
  writeFileSync(join(madre, "lore", "index.md"), "# Índice\n");
  const leyes = join(madre, "lore", "principios-con-un-nombre-largo-para-que-pese.md");
  writeFileSync(leyes, `${Array.from({ length: 900 }, (_, i) => `Renglón ${i + 1} de las leyes.`).join("\n")}\n`);
  const guardarPedido = (require) => {
    const session_id = `guardia-${process.pid}-${serie += 1}`;
    const transcript = join(madre, `session-${serie += 1}.jsonl`);
    const limite = limiteCon();
    writeFileSync(transcript, `${JSON.stringify(limite)}\n`);
    assert.ok(writeReopenAsk({ sessionId: session_id, limit: compactLimitOf([limite], transcript), limits: 1, require }) >= 1);
    return (...lecturas) => runEn(transcript, [limite, ...lecturas], sinEntrega, { cwd: madre, session_id });
  };
  // Un árbol que sale de Lore después de guardarse el pedido no tiene nada que releer; con el mismo pedido y sin la marca, sí.
  const uno = [{ file: leyes, kind: "section", pointer: "lore/x.md#Ley 1", startLine: 1, endLine: 10 }], antes = readFileSync(join(madre, "FASES.md"), "utf8");
  assert.equal(guardarPedido(uno)().decision, "block");
  writeFileSync(join(madre, "FASES.md"), "# Estado\n\nleave: · 2026-12-01 · se retira\n"); assert.equal(guardarPedido(uno)(), null); writeFileSync(join(madre, "FASES.md"), antes);
  // Sesenta secciones distintas, de diez líneas cada una: nombradas una por una no caben.
  const sesenta = Array.from({ length: 60 }, (_, i) => ({ file: leyes, kind: "section", pointer: `lore/principios-con-un-nombre-largo-para-que-pese.md#Ley número ${i + 1}`, startLine: i * 10 + 1, endLine: i * 10 + 10 }));
  const cerrar = guardarPedido(sesenta);
  const r = cerrar();
  assert.equal(r.decision, "block");
  assert.ok(Buffer.byteLength(r.reason, "utf8") <= 4096, `el motivo pesa ${Buffer.byteLength(r.reason, "utf8")} bytes`);
  const nombradas = r.reason.split("\n").filter((line) => /^- .+: (?:primeras \d+ líneas|líneas \d+ a \d+) \(sección de criterio/.test(line)).length;
  const resto = /^- y (\d+) lecturas más que este mensaje no alcanza a nombrar/m.exec(r.reason);
  assert.ok(resto, "dice cuántas quedan sin nombrar");
  assert.ok(nombradas >= 10 && nombradas + Number(resto[1]) === 60, `${nombradas} nombradas y ${resto?.[1]} contadas`);
  assert.match(r.reason.split("\n")[0], /quedan 60 lecturas pendientes/);
  // Lo que no se nombra se sigue exigiendo: leídas solo las nombradas, en otra sesión igual, el guardia bloquea por el resto.
  assert.equal(guardarPedido(sesenta)(...lee(leyes, { desde: 1, hasta: nombradas * 10 })).decision, "block");
  assert.equal(guardarPedido(sesenta)(...lee(leyes, { desde: 1, hasta: 600 })), null);
  // Una sección que sale en tres lecturas: cada línea dice qué tramo es; y si no caben, los tramos se juntan en una línea.
  const tres = [1, 2, 3].map((n) => ({ file: leyes, kind: "section", pointer: "lore/x.md#Larga", startLine: (n - 1) * 100 + 1, endLine: n * 100 }));
  const tramos = guardarPedido(tres)().reason.split("\n").slice(1);
  assert.deepEqual(tramos.map((line) => /«lore\/x\.md#Larga», (tramo \d de \d)\)$/.exec(line)?.[1]), ["tramo 1 de 3", "tramo 2 de 3", "tramo 3 de 3"]);
  // Leído el del medio, los otros dos conservan su número.
  const sinElMedio = guardarPedido(tres)(...lee(leyes, { desde: 101, hasta: 200 })).reason.split("\n").slice(1);
  assert.deepEqual(sinElMedio.map((line) => /(tramo \d de \d)\)$/.exec(line)?.[1]), ["tramo 1 de 3", "tramo 3 de 3"]);
  const muchas = Array.from({ length: 30 }, (_, i) => [0, 1, 2].map((n) => ({ file: leyes, kind: "section", pointer: `lore/principios-con-un-nombre-largo-para-que-pese.md#Ley ${i + 1}`, startLine: i * 30 + n * 10 + 1, endLine: i * 30 + n * 10 + 10 }))).flat();
  const juntas = guardarPedido(muchas)().reason;
  assert.ok(Buffer.byteLength(juntas, "utf8") <= 4096);
  assert.match(juntas, /líneas 1 a 30, en 3 lecturas: 1 a 10; 11 a 20; 21 a 30 \(sección de criterio/);
  assert.match(juntas.split("\n")[0], /quedan 90 lecturas pendientes/);
});
test("hallazgo 5: sin carpeta de marcadores bloquea una sola vez; si no puede anotar el bloqueo en ningún lado, no bloquea y lo dice", (t) => {
  const temporal = mkdtempSync(join(tmpdir(), "postcompact-sin-carpeta-"));
  t.after(() => rmSync(temporal, { recursive: true, force: true }));
  // Donde iría la carpeta de marcadores hay un archivo: no se puede crear.
  writeFileSync(join(temporal, "lore-plugin-reopen"), "no soy una carpeta");
  const env = { TEMP: temporal, TMP: temporal, TMPDIR: temporal, LORE_REOPEN_CAPACITY_BYTES: "0" };
  const transcript = registro();
  const limite = limiteCon();
  const cierre = (extra = {}) => runEn(transcript, [limite], env, { session_id: "sin-carpeta", ...extra });
  assert.equal(cierre().decision, "block");
  assert.equal(cierre({ stop_hook_active: true }), null, "ya bloqueó: tampoco repite el mensaje");
  assert.equal(cierre(), null, "no vuelve a bloquear en el turno siguiente");
  assert.equal(cierre(), null);
  // La carpeta temporal entera no sirve (es un archivo): no hay dónde anotar que ya bloqueó.
  const roto = join(temporal, "no-es-carpeta");
  writeFileSync(roto, "");
  const sinDonde = { TEMP: roto, TMP: roto, TMPDIR: roto, LORE_REOPEN_CAPACITY_BYTES: "0" };
  const otro = registro();
  for (let vez = 0; vez < 3; vez += 1) {
    const r = runEn(otro, [limite], sinDonde, { session_id: "sin-donde" });
    assert.equal(r.decision, undefined, "nunca bloquea dos veces: sin poder anotarlo, no bloquea ninguna");
    assert.match(r.systemMessage, /No se pudo anotar en la carpeta temporal, así que este aviso no detiene el turno/);
  }
});

test("la copia aislada del plugin incluye la guardia y sus imports", async () => {
  const { installCodex } = await import("../scripts/installer.mjs");
  const packageRoot = dirname(dirname(hook));
  const installed = installCodex({ home: join(root, "home"), packageRoot });
  const installedHook = join(installed.pluginRoot, "hooks/postcompact-read-guard.mjs");
  assert.equal(readFileSync(installedHook, "utf8"), readFileSync(hook, "utf8"));
  const manifest = JSON.parse(readFileSync(join(installed.pluginRoot, "hooks/hooks.json"), "utf8"));
  assert.match(manifest.hooks.Stop[0].hooks[0].command, /postcompact-read-guard/);
  const transcript = registro();
  writeFileSync(transcript, JSON.stringify(boundary) + "\n");
  const output = execFileSync(process.execPath, [installedHook], {
    input: JSON.stringify({ cwd: project, transcript_path: transcript }), encoding: "utf8",
  });
  assert.equal(JSON.parse(output).decision, "block");
  assert.match(JSON.parse(output).reason, /lecturas? pendientes?/);
});
test.after(() => rmSync(root, { recursive: true, force: true }));
