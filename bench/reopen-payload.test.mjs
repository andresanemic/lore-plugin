// Qué se entrega y qué se exige tras compactar (2.6.2, tramo A; criterios A-01 a A-04, A-07, A-08 y A-15 a A-17). Cada prueba arma un
// árbol temporal con la forma de un bot: un área con su contrato y un archivo de principios de 100 KB, y dentro un proyecto con su
// contrato, su índice, su enrutamiento, un archivo de estado pesado y las operaciones creadas por la CLI. La capacidad del host se inyecta.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { HOST_CAPACITY_BYTES, buildReopen, capacityFor, detectHost, linesWithin } from "../hooks/reopen-payload.mjs";
import { SERVED_MAX_AGE_MS, SESSION_DIR, SESSION_ENV, clearServedOperation, readServedOperation, sessionIdFromEnv, writeServedOperation } from "./../hooks/lore-state.mjs";
import { loadOperationStateSync, operationStatePath, saveOperationState, transitionArtifact } from "../skills/vespi/core/operation-state.mjs";
import { renderSheet, resolveCriterion, sheetCommand, sheetPath, writeSheet } from "../skills/vespi/core/operation-sheet.mjs";

// El comando de la hoja en los avisos. Antes (revisión t25): `lore-plugin operation sheet --root "…"`, un programa que la skill no
// enseña y que en una instalación como plugin no está en el PATH. Ahora (revisión 3, hallazgo 9): la forma de la skill,
// `node "<kit>/scripts/operation-cli.mjs" sheet --root "…"`.
const KIT = resolve(dirname(fileURLToPath(import.meta.url)), "..").replaceAll("\\", "/");
const comandoHoja = (root) => `node "${KIT}/scripts/operation-cli.mjs" sheet --root "${root.replaceAll("\\", "/")}"`;

// Dentro de Claude Code o de OpenCode la CLI anota qué operación sirve la sesión: las pruebas no dejan marcas a nombre de la sesión
// que las corre, ni dependen de en qué host se lanzó la suite.
for (const nombre of ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "OPENCODE"]) delete process.env[nombre];

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "lore-plugin.mjs");
const bytesOf = (text) => Buffer.byteLength(text, "utf8");

function cli(args) {
  const r = spawnSync(process.execPath, [CLI, "operation", ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split(/\r?\n/).filter(Boolean).pop());
}

const relleno = (frase, pesoBytes) => frase.repeat(Math.ceil(pesoBytes / bytesOf(frase)));
const LEY_49 = `## 49. La revisión es triaje\n\nAquí va el texto de la ley 49. ${relleno("Quien revisa no construyó. ", 400)}\n\n### Detalle\n\nSigue dentro de la 49.\n`;
const LEY_50 = `## 50. La siguiente\n\nAquí va el texto de la ley 50. ${relleno("No se declaró. ", 2500)}\n`;
const LEY_51 = "## 51. Tercera declarada\n\nAquí va el texto de la ley 51.\n";
const meta = "Dejar lista la primera RC local de la reapertura";

function campos(extra = {}) {
  return {
    meta,
    quienJuega: "Coordina uno; construye un trabajador; revisa otro en sesión nueva",
    donde: { acuerdo: "specs/acuerdo.md", plan: "specs/plan.md" },
    criterio: ["lore/principios.md#Una ley", "../../lore/principios.md#49"],
    pasoEnCurso: "tarea 6, pruebas en rojo",
    ...extra,
  };
}

// `operaciones`: cuántas se abren. `hoja`: los campos de la hoja de cada una (false: sin hoja).
function arbol(t, { operaciones = 1, hoja = () => campos(), estado } = {}) {
  const area = mkdtempSync(join(tmpdir(), "lore-reapertura-"));
  t.after(() => rmSync(area, { recursive: true, force: true }));
  const root = join(area, "proyectos", "proyecto");
  mkdirSync(join(root, "lore"), { recursive: true });
  mkdirSync(join(area, "lore"), { recursive: true });
  writeFileSync(join(area, "CLAUDE.md"), "# Área\n\n- `lore/index.md`\n- `FASES.md`\n");
  writeFileSync(join(area, "FASES.md"), "# Estado del área\n");
  writeFileSync(join(area, "lore", "index.md"), "# Índice del área\n");
  writeFileSync(join(area, "lore", "enrutamiento.md"), "# Enrutamiento del área\n");
  // 100 KB de principios: las leyes declaradas van en medio.
  writeFileSync(join(area, "lore", "principios.md"), `# Principios del área\n\n## 48. Antes\n\n${relleno("Texto de la ley 48. ", 50_000)}\n\n${LEY_49}\n${LEY_50}\n${LEY_51}\n## 52. Después\n\n${relleno("Texto de la ley 52. ", 50_000)}\n`);
  writeFileSync(join(root, "CLAUDE.md"), "# Proyecto\n\n- `lore/index.md`\n- `lore/enrutamiento.md`\n- `FASES.md`\n");
  writeFileSync(join(root, "lore", "index.md"), `# Índice\n\n${Array.from({ length: 300 }, (_, i) => `- Tema ${i}: cuándo consultarlo y en qué archivo vive, con detalle suficiente.`).join("\n")}\n`);
  writeFileSync(join(root, "lore", "enrutamiento.md"), "# Enrutamiento\n");
  writeFileSync(join(root, "lore", "principios.md"), "# Principios\n\n## Una ley\n\nCuerpo corto de la ley del proyecto.\n\n## Otra ley\n\nOtro cuerpo, que nadie declaró.\n");
  writeFileSync(join(root, "lore", "borde.md"), `## Primera\n\n${"p".repeat(2950)}\n\n## Segunda\n\n${"s".repeat(3600)}\n`);
  writeFileSync(join(root, "lore", "modulo.md"), "# Un módulo temático\n");
  writeFileSync(join(root, "lore", "otro-modulo.md"), "# Otro módulo temático\n");
  writeFileSync(join(root, "FASES.md"), estado ?? `# Estado\n\n${Array.from({ length: 2000 }, (_, i) => `- Línea ${i} del estado, con lo que pasó ese día y lo que sigue.`).join("\n")}\n`);
  const ids = [];
  for (let n = 0; n < operaciones; n += 1) {
    const id = cli(["hold", "--root", root, "--json", JSON.stringify({ goal: `Probar la reapertura ${n}`, intent: `Probar la reapertura ${n}`, owner: "coordinador", authority: { spend: [] }, scope: "solo el árbol temporal", expected_effect: { kind: "none" }, done: "reapertura armada", roles: ["worker", "advisor", "verifier"], verifier: "coordinador" })]).id;
    cli(["authorize", "--root", root, "--id", id, "--json", JSON.stringify({ by: "Andres", words: "Corre la prueba de la reapertura" })]);
    ids.push(id);
  }
  if (operaciones > 0) cli(["migrate", "--root", root, "--json", JSON.stringify({ apply: true })]);
  if (hoja) ids.forEach((id, n) => writeSheet(root, id, hoja(n)));
  return { area, root, ids, id: ids[0] };
}

const lineasDe = (file, desde, hasta) => readFileSync(file, "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n").slice(desde - 1, hasta).join("\n");
// Lo que el agente termina teniendo delante: el texto entregado más cada tramo que se le exige leer.
const pesoTotal = (r) => bytesOf(r.deliver) + r.require.reduce((suma, x) => suma + bytesOf(lineasDe(x.file, x.startLine, x.endLine)), 0);

// Registro de sesión de Claude Code.
let serie = 0;
const leyo = (cwd, file) => ({ type: "assistant", cwd, message: { content: [{ type: "tool_use", id: `toolu_${serie += 1}`, name: "Read", input: { file_path: file } }] } });
const corrio = (command, cwd) => ({ type: "assistant", ...(typeof cwd === "string" ? { cwd } : {}), message: { content: [{ type: "tool_use", id: `toolu_${serie += 1}`, name: "Bash", input: { command } }] } });
const dijo = (text) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
const LIMITE = { type: "system", subtype: "compact_boundary", uuid: "limite" };

test("con capacidad suficiente entrega la hoja y el criterio y no exige nada", (t) => {
  const { root, id } = arbol(t);
  const r = buildReopen({ root, host: "claude", capacityBytes: 65536 });
  assert.equal(r.operation, id);
  assert.ok(r.deliver.includes(meta) && r.deliver.includes("texto de la ley 49"));
  assert.ok(r.deliver.includes("Cuerpo corto de la ley del proyecto."));
  assert.match(r.deliver, /Marcador[\s\S]*estado: authorized[\s\S]*paso en curso: tarea 6, pruebas en rojo/, "la hoja llega rendida, con el marcador");
  assert.deepEqual(r.require, []);
});

test("con capacidad cero no entrega y exige la hoja y cada sección", (t) => {
  const { area, root, id } = arbol(t);
  const r = buildReopen({ root, host: "claude", capacityBytes: 0 });
  assert.equal(r.deliver, "");
  assert.deepEqual(r.require.map((x) => x.kind), ["sheet", "section", "section"]);
  const [hoja, propia, madre] = r.require;
  assert.equal(hoja.file, sheetPath(root, id));
  assert.equal(hoja.startLine, 1);
  assert.equal(lineasDe(hoja.file, hoja.startLine, hoja.endLine).trimEnd(), readFileSync(hoja.file, "utf8").trimEnd(), "la hoja se exige entera, desde su inicio");
  assert.equal(propia.file, join(root, "lore", "principios.md"));
  assert.equal(lineasDe(propia.file, propia.startLine, propia.endLine).trim(), "## Una ley\n\nCuerpo corto de la ley del proyecto.");
  assert.equal(madre.file, join(area, "lore", "principios.md"));
  assert.equal(`${lineasDe(madre.file, madre.startLine, madre.endLine).trim()}\n`, LEY_49);
});

test("con capacidad parcial entrega primero la hoja y exige lo que no cupo", (t) => {
  const { area, root, id } = arbol(t);
  const pesoDeLaHoja = bytesOf(renderSheet(root, id, loadOperationStateSync(root, id)));
  const r = buildReopen({ root, host: "claude", capacityBytes: pesoDeLaHoja + 200 });
  assert.ok(r.deliver.includes(meta));
  assert.ok(bytesOf(r.deliver) <= pesoDeLaHoja + 200, "lo entregado se cuenta rendido contra la capacidad");
  assert.deepEqual(r.require.map((x) => x.kind), ["section"]);
  // Cupo la sección chica y no la grande (enmienda 2, punto 4: primero lo que cabe).
  assert.ok(r.deliver.includes("Cuerpo corto de la ley del proyecto.") && !r.deliver.includes("texto de la ley 49"));
  assert.equal(r.require[0].file, join(area, "lore", "principios.md"));
  // Con un byte menos que la hoja rendida, la hoja no cabe: no se entrega un pedazo, y tampoco se adelanta una sección.
  const justo = buildReopen({ root, host: "claude", capacityBytes: pesoDeLaHoja - 1 });
  assert.equal(justo.deliver, "");
  assert.deepEqual(justo.require.map((x) => x.kind), ["sheet", "section", "section"]);
  assert.ok(buildReopen({ root, host: "claude", capacityBytes: pesoDeLaHoja }).deliver.includes(meta));
});

test("solo llegan las secciones declaradas", (t) => {
  const { root } = arbol(t, { hoja: () => campos({ criterio: ["lore/principios.md#Una ley", "../../lore/principios.md#49", "../../lore/principios.md#51"] }) });
  const { deliver, require } = buildReopen({ root, host: "claude", capacityBytes: 65536 });
  assert.ok(deliver.includes("texto de la ley 49") && deliver.includes("texto de la ley 51") && deliver.includes("Cuerpo corto de la ley del proyecto."));
  assert.ok(!deliver.includes("texto de la ley 50"));
  assert.ok(!deliver.includes("Texto de la ley 48") && !deliver.includes("Texto de la ley 52") && !deliver.includes("nadie declaró"));
  assert.deepEqual(require, []);
  assert.ok(bytesOf(deliver) < 12288);
});

test("con una hoja válida no se pide además el estado ni el índice: se entrega o se exige exactamente lo declarado", (t) => {
  // La forma de este bot: estado e índice pesados, y una hoja con su criterio. A-03 tras la enmienda 2 (punto 6): con hoja no hay
  // un tope de 12 KB; lo que llega es lo declarado, ni más ni menos.
  const punteros = ["lore/principios.md#Una ley", "../../lore/principios.md#49", "../../lore/principios.md#50"];
  const { root: formaDeEsteBot, id } = arbol(t, { hoja: () => campos({ meta: `${meta}. ${relleno("Contexto de la meta. ", 4500)}`, criterio: punteros }) });
  for (const capacityBytes of [0, 5000, 9216, 65536]) {
    const r = buildReopen({ root: formaDeEsteBot, host: "claude", capacityBytes });
    nadaSePierde(r, formaDeEsteBot, id, punteros);
    assert.ok(pesoTotal(r) > 5000);
    assert.ok(bytesOf(r.deliver) <= capacityBytes);
    assert.ok(r.require.every((x) => x.kind === "sheet" || x.kind === "section"), "con hoja válida no se suma el estado ni el índice");
  }
});

test("sin operación pide estado e índice propios con un número de líneas que cabe en 6 KB", (t) => {
  // Las primeras 100 líneas del estado pesan 60 KB.
  const { root: sinOperacion } = arbol(t, { operaciones: 0, estado: `# Estado\n${Array.from({ length: 400 }, (_, i) => `- ${i} ${"e".repeat(590)}`).join("\n")}\n` });
  const r = buildReopen({ root: sinOperacion, host: "claude", capacityBytes: 0 });
  assert.equal(r.operation, null);
  assert.equal(r.deliver, "");
  assert.deepEqual(r.require.map((x) => x.kind), ["state", "index"]);
  assert.deepEqual(r.require.map((x) => x.file), [join(sinOperacion, "FASES.md"), join(sinOperacion, "lore", "index.md")]);
  assert.ok(r.require.every((x) => x.startLine === 1 && x.endLine === linesWithin(x.file, 6144)));
  for (const x of r.require) {
    assert.ok(x.endLine >= 1 && bytesOf(lineasDe(x.file, 1, x.endLine)) <= 6144);
    assert.ok(bytesOf(lineasDe(x.file, 1, x.endLine + 1)) > 6144, "una línea más ya no cabría");
  }
  assert.equal(r.require[0].endLine, 11, "el título y diez líneas de casi 600 bytes");
  assert.ok(pesoTotal(r) <= 12288, "sin operación, lo pedido no pasa de 12 KB (A-03)");
  // Con capacidad de sobra tampoco se entrega: sin hoja no hay nada chico que entregar.
  assert.equal(buildReopen({ root: sinOperacion, host: "claude", capacityBytes: 65536 }).deliver, "");
  // Un archivo que cabe entero se pide entero; uno cuya primera línea ya excede no tiene líneas que quepan.
  assert.equal(linesWithin(join(sinOperacion, "CLAUDE.md"), 6144), 5);
  writeFileSync(join(sinOperacion, "una-linea.md"), "x".repeat(7000));
  assert.equal(linesWithin(join(sinOperacion, "una-linea.md"), 6144), 0);
  assert.equal(linesWithin(join(sinOperacion, "no-existe.md"), 6144), 0);
});

test("con operación sin hoja pide estado e índice y dice cómo crearla", (t) => {
  const { root: sinHoja, id } = arbol(t, { hoja: false });
  const r = buildReopen({ root: sinHoja, host: "claude", capacityBytes: 0 });
  assert.ok(r.notices.join(" ").includes(`${comandoHoja(sinHoja)} --id ${id} --json`), r.notices.join(" "));
  assert.equal(sheetCommand(sinHoja), comandoHoja(sinHoja));
  assert.doesNotMatch(r.notices.join(" "), /lore-plugin operation/, "el aviso nombra la CLI como la enseña la skill");
  assert.match(r.notices.join(" "), new RegExp(id));
  assert.equal(r.operation, id);
  assert.equal(r.deliver, "");
  assert.deepEqual(r.require.map((x) => x.kind), ["state", "index"]);
  assert.ok(pesoTotal(r) <= 12288);
});

test("nunca exige el contrato, el enrutamiento ni nada del área madre", (t) => {
  const { area, root } = arbol(t);
  const conHoja = buildReopen({ root, host: "claude", capacityBytes: 0 });
  assert.ok(conHoja.require.every((x) => !/CLAUDE\.md|AGENTS\.md|enrutamiento|routing/.test(x.file)));
  // Del área madre solo puede venir una sección que la hoja declaró.
  assert.ok(conHoja.require.every((x) => x.kind === "section" || x.file.startsWith(root)));
  assert.ok(conHoja.require.every((x) => x.kind !== "index" && x.kind !== "state"), "con hoja no se pide además el índice ni el estado");
  const { root: sinHoja } = arbol(t, { hoja: false });
  const r = buildReopen({ root: sinHoja, host: "claude", capacityBytes: 0 });
  assert.ok(r.require.length > 0 && r.require.every((x) => x.file.startsWith(sinHoja) && !/CLAUDE\.md|AGENTS\.md|enrutamiento|routing/.test(x.file)));
  void area;
});

test("el recordatorio nombra lo abierto antes de compactar que la hoja no declara, y no lo exige", (t) => {
  const { area, root } = arbol(t);
  const conDosLecturasDeLore = [
    leyo(root, join(root, "lore", "modulo.md")),
    leyo(root, "lore/otro-modulo.md"),
    leyo(root, join(root, "lore", "modulo.md")), // repetida: se nombra una vez, en el lugar de su última apertura
    leyo(root, join(area, "lore", "principios.md")), // la hoja ya declara este archivo
    leyo(root, join(root, "specs", "plan.md")), // no es criterio
    LIMITE,
    leyo(root, join(root, "lore", "index.md")), // después de compactar: no cuenta
  ];
  const r = buildReopen({ root, host: "claude", capacityBytes: 0, entries: conDosLecturasDeLore, boundary: 5 });
  assert.equal(r.reminder.length, 2);
  assert.deepEqual(r.reminder, [join(root, "lore", "otro-modulo.md"), join(root, "lore", "modulo.md")]);
  assert.ok(r.require.every((x) => !r.reminder.includes(x.file)));
  assert.deepEqual(r.require.map((x) => x.kind), ["sheet", "section", "section"], "el recordatorio no agrega nada a lo exigido");
  // Hasta diez, y son los últimos que se abrieron.
  const muchas = Array.from({ length: 14 }, (_, i) => leyo(root, join(root, "lore", `tema-${i}.md`)));
  const tope = buildReopen({ root, host: "claude", capacityBytes: 0, entries: [...muchas, LIMITE], boundary: 14 });
  assert.equal(tope.reminder.length, 10);
  assert.equal(tope.reminder.at(-1), join(root, "lore", "tema-13.md"));
  assert.equal(tope.reminder[0], join(root, "lore", "tema-4.md"));
  // En Codex se lee con un comando: cuenta el que lee, no el que solo nombra el archivo.
  const codex = [
    { type: "response_item", payload: { type: "function_call", call_id: "c1", name: "shell", arguments: JSON.stringify({ command: "Get-Content lore\\modulo.md" }) } },
    { type: "response_item", payload: { type: "function_call", call_id: "c2", name: "shell", arguments: JSON.stringify({ command: `git diff -- ${join(root, "lore", "otro-modulo.md")}` }) } },
    { type: "compacted" },
  ];
  assert.deepEqual(buildReopen({ root, host: "codex", capacityBytes: 0, entries: codex, boundary: 2 }).reminder, [join(root, "lore", "modulo.md")]);
  // Sin hoja, lo que ya se exige (el índice) no se repite en el recordatorio.
  const { root: sinHoja } = arbol(t, { hoja: false });
  const s = buildReopen({ root: sinHoja, host: "claude", capacityBytes: 0, entries: [leyo(sinHoja, join(sinHoja, "lore", "index.md")), leyo(sinHoja, join(sinHoja, "lore", "modulo.md")), LIMITE], boundary: 2 });
  assert.deepEqual(s.reminder, [join(sinHoja, "lore", "modulo.md")]);
});

test("con dos operaciones entrega la que la sesión sirve; si no se sabe, las nombra y no entrega ninguna", (t) => {
  const { root: dosOps, ids: [primera, segunda] } = arbol(t, { operaciones: 2, hoja: (n) => campos({ meta: `Meta de la operación número ${n}` }) });
  const usoLaSegunda = [
    corrio(`node scripts/lore-plugin.mjs operation observe --root . --id ${primera}`, dosOps),
    corrio(`node scripts/lore-plugin.mjs operation receive --root . --id ${segunda} --json '{}'`, dosOps),
    dijo(`Sigo con otra cosa y nombro ${primera} sin correr nada.`),
    LIMITE,
    corrio(`node scripts/lore-plugin.mjs operation observe --root . --id ${primera}`, dosOps),
  ];
  const servida = buildReopen({ root: dosOps, host: "claude", capacityBytes: 65536, entries: usoLaSegunda, boundary: 3 });
  assert.equal(servida.operation, segunda);
  assert.ok(servida.deliver.includes("Meta de la operación número 1") && !servida.deliver.includes("Meta de la operación número 0"));
  // Lo mismo desde un registro de Codex.
  const codex = [
    { type: "response_item", payload: { type: "function_call", call_id: "c1", name: "shell", arguments: JSON.stringify({ command: `node scripts/lore-plugin.mjs operation observe --root . --id ${segunda}`, workdir: dosOps }) } },
    { type: "response_item", payload: { type: "function_call", call_id: "c2", name: "shell", arguments: JSON.stringify({ command: `node scripts/lore-plugin.mjs operation observe --root . --id ${primera}`, workdir: dosOps }) } },
    { type: "compacted" },
  ];
  assert.equal(buildReopen({ root: dosOps, host: "codex", capacityBytes: 65536, entries: codex, boundary: 2 }).operation, primera);
  const r = buildReopen({ root: dosOps, host: "claude", capacityBytes: 65536 });
  assert.equal(r.operation, null); assert.equal(r.deliver, "");
  for (const cada of [primera, segunda]) assert.ok(r.notices.join(" ").includes(sheetPath(dosOps, cada)), "nombra la hoja de cada una");
  assert.ok(r.require.every((x) => x.kind !== "sheet" && x.kind !== "section"));
  // Nombrar una operación en la conversación no es servirla.
  assert.equal(buildReopen({ root: dosOps, host: "claude", capacityBytes: 65536, entries: [dijo(`Hablemos de ${segunda}`), LIMITE], boundary: 1 }).operation, null);
});

test("una hoja dañada no se entrega ni se exige: se avisa y se pide estado e índice", (t) => {
  const { root: hojaDanada, id } = arbol(t);
  const path = sheetPath(hojaDanada, id);
  writeFileSync(path, `${readFileSync(path, "utf8")}\n${"Texto agregado a mano. ".repeat(400)}\n`);
  assert.ok(readFileSync(path).length > 9000);
  const r = buildReopen({ root: hojaDanada, host: "claude", capacityBytes: 65536 });
  assert.match(r.notices.join(" "), /hoja/);
  assert.match(r.notices.join(" "), new RegExp(`HOJA-${id}\\.md`));
  assert.deepEqual(r.require.map((x) => x.kind), ["state", "index"]);
  assert.equal(r.deliver, "");
  assert.ok(r.require.every((x) => x.file !== path));
});

test("una sección que cambió de lugar se avisa con su archivo y no se exige", (t) => {
  const { area, root: seccionMovida } = arbol(t);
  const movida = join(seccionMovida, "lore", "principios.md");
  writeFileSync(movida, readFileSync(movida, "utf8").replace("## Una ley", "## Ley renombrada"));
  const r = buildReopen({ root: seccionMovida, host: "claude", capacityBytes: 0 });
  assert.match(r.notices.join(" "), /principios\.md/);
  assert.match(r.notices.join(" "), /Una ley/);
  assert.ok(r.require.every((x) => x.kind !== "section" || x.file !== movida));
  // Lo demás sigue en pie: la hoja y la sección que sí resuelve.
  assert.deepEqual(r.require.map((x) => x.kind), ["sheet", "section"]);
  assert.equal(r.require[1].file, join(area, "lore", "principios.md"));
  const conCapacidad = buildReopen({ root: seccionMovida, host: "claude", capacityBytes: 65536 });
  assert.ok(conCapacidad.deliver.includes(meta) && conCapacidad.deliver.includes("texto de la ley 49"));
  assert.ok(!conCapacidad.deliver.includes("Cuerpo corto"));
  assert.deepEqual(conCapacidad.require, []);
});

test("detectHost reconoce un registro de Codex", () => {
  assert.equal(detectHost([{ type: "session_meta" }, { type: "response_item", payload: { type: "message" } }]), "codex");
  assert.equal(detectHost([{ type: "event_msg" }, { type: "compacted" }]), "codex");
});

test("detectHost reconoce un registro de Claude Code, y sin registro responde claude", () => {
  assert.equal(detectHost([dijo("hola"), LIMITE, corrio("ls")]), "claude");
  assert.equal(detectHost([]), "claude");
});

test("capacityFor: la variable de entorno manda sobre la tabla", (t) => {
  const antes = process.env.LORE_REOPEN_CAPACITY_BYTES;
  t.after(() => { if (antes === undefined) delete process.env.LORE_REOPEN_CAPACITY_BYTES; else process.env.LORE_REOPEN_CAPACITY_BYTES = antes; });
  delete process.env.LORE_REOPEN_CAPACITY_BYTES;
  assert.equal(capacityFor("claude"), HOST_CAPACITY_BYTES.claude);
  assert.equal(capacityFor("codex"), HOST_CAPACITY_BYTES.codex);
  assert.equal(capacityFor("otro-host"), 0, "un host sin medir no entrega nada");
  process.env.LORE_REOPEN_CAPACITY_BYTES = "4096";
  assert.equal(capacityFor("claude"), 4096);
  process.env.LORE_REOPEN_CAPACITY_BYTES = "0";
  assert.equal(capacityFor("claude"), 0);
  process.env.LORE_REOPEN_CAPACITY_BYTES = "mucho";
  assert.equal(capacityFor("claude"), HOST_CAPACITY_BYTES.claude, "un valor que no es un entero no manda");
});

// ---- Enmienda 1 de la spec (2026-12-22) y revisiones t20 y t23 ----

const cuantasLineas = (file) => readFileSync(file, "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").length;
const parrafo = (letra, n) => Array.from({ length: n }, (_, i) => `${letra}${i} ${letra.repeat(190)}`).join("\n");
// Cada pieza declarada está en lo entregado o en lo exigido: la hoja y cada puntero.
function nadaSePierde(r, root, id, punteros) {
  assert.ok(r.deliver.includes(`# Hoja de la operación ${id}`) || r.require.some((x) => x.kind === "sheet" && x.file === sheetPath(root, id)), "la hoja");
  for (const puntero of punteros) {
    const seccion = resolveCriterion(root, puntero);
    const tramos = r.require.filter((x) => x.kind === "section" && x.pointer === puntero);
    if (r.deliver.includes(`--- criterio: ${puntero} ---`)) assert.deepEqual(tramos, [], `${puntero}: entregada, no se exige además`);
    else {
      assert.ok(tramos.length > 0, `${puntero}: ni entregada ni exigida`);
      assert.equal(tramos[0].startLine, seccion.startLine);
      assert.equal(tramos.at(-1).endLine, seccion.endLine);
      tramos.forEach((tramo, n) => { if (n > 0) assert.equal(tramo.startLine, tramos[n - 1].endLine + 1, "tramos contiguos"); });
      assert.ok(tramos.at(-1).endLine <= cuantasLineas(seccion.file), "las líneas exigidas existen");
    }
  }
}

test("nada declarado se pierde: lo que no cabe en la capacidad del host se exige, en todos los hosts", (t) => {
  // Hoja y criterio que juntos pasan de 12 KB: antes la última sección quedaba fuera con un aviso.
  const punteros = ["lore/borde.md#Primera", "lore/borde.md#Segunda"];
  const { root, id } = arbol(t);
  writeFileSync(join(root, "lore", "borde.md"), `## Primera\n\n${"p".repeat(3050)}\n\n## Segunda\n\n${"s".repeat(3900)}\n`);
  writeSheet(root, id, campos({ meta: "m".repeat(5000), criterio: punteros }));
  assert.ok(bytesOf(renderSheet(root, id, loadOperationStateSync(root, id))) + punteros.reduce((suma, cual) => suma + resolveCriterion(root, cual).bytes, 0) > 12288, "el caso de verdad pasa de 12 KB");
  for (const capacityBytes of [0, HOST_CAPACITY_BYTES.claude, HOST_CAPACITY_BYTES.opencode, 65536]) {
    const r = buildReopen({ root, host: "claude", capacityBytes });
    nadaSePierde(r, root, id, punteros);
    assert.ok(bytesOf(r.deliver) <= capacityBytes);
    assert.doesNotMatch(r.notices.join(" "), /queda fuera|sin entregar ni exigir/);
  }
  const todo = buildReopen({ root, host: "claude", capacityBytes: 65536 });
  assert.ok(todo.deliver.includes("p".repeat(3050)) && todo.deliver.includes("s".repeat(3900)));
  assert.deepEqual(todo.require, []);
  // En Claude Code la hoja y la primera sección se entregan; la segunda se exige con su archivo y sus líneas.
  const claude = buildReopen({ root, host: "claude", capacityBytes: HOST_CAPACITY_BYTES.claude });
  assert.ok(claude.deliver.includes("p".repeat(2900)) && !claude.deliver.includes("s".repeat(100)));
  const segunda = resolveCriterion(root, "lore/borde.md#Segunda");
  assert.deepEqual(claude.require, [{ file: segunda.file, kind: "section", startLine: segunda.startLine, endLine: segunda.endLine, pointer: "lore/borde.md#Segunda" }]);
});

test("un criterio que creció después de declararlo no apaga la hoja: la hoja llega y la sección se exige por tramos", (t) => {
  const punteros = ["lore/principios.md#Una ley", "../../lore/principios.md#49"];
  const { root, id } = arbol(t);
  const propia = join(root, "lore", "principios.md");
  writeFileSync(propia, `# Principios\n\n## Una ley\n\n${parrafo("z", 60)}\n\n## Otra ley\n\nOtro cuerpo, que nadie declaró.\n`);
  const crecida = resolveCriterion(root, "lore/principios.md#Una ley");
  assert.ok(crecida.bytes > 6144 * 1.5, "el caso: la sección pasa de 6 KB");
  const exigido = buildReopen({ root, host: "claude", capacityBytes: 0 });
  assert.equal(exigido.operation, id);
  assert.doesNotMatch(exigido.notices.join(" "), /dañada|ya no cumple|La hoja no se entrega/);
  nadaSePierde(exigido, root, id, punteros);
  const tramos = exigido.require.filter((x) => x.pointer === "lore/principios.md#Una ley");
  assert.ok(tramos.length >= 2, "una sección larga se exige en más de una lectura");
  for (const tramo of tramos) assert.ok(bytesOf(`${lineasDe(tramo.file, tramo.startLine, tramo.endLine)}\n`) <= 6144, "cada tramo cabe en una lectura");
  assert.deepEqual(exigido.require.map((x) => x.kind), ["sheet", ...tramos.map(() => "section"), "section"]);
  assert.ok(exigido.require.every((x) => x.kind !== "state" && x.kind !== "index"));
  // Con capacidad para la hoja y poco más, la hoja se entrega y la sección que creció se exige.
  const pesoDeLaHoja = bytesOf(renderSheet(root, id, loadOperationStateSync(root, id)));
  const parcial = buildReopen({ root, host: "claude", capacityBytes: pesoDeLaHoja + 200 });
  assert.ok(parcial.deliver.includes(meta) && !parcial.deliver.includes("z59"));
  nadaSePierde(parcial, root, id, punteros);
  const todo = buildReopen({ root, host: "claude", capacityBytes: 65536 });
  assert.ok(todo.deliver.includes("z59 ") && todo.deliver.includes("texto de la ley 49"));
  assert.deepEqual(todo.require, []);
});

test("lo exigido lleva líneas que existen: la última sección de un archivo y la hoja terminan en su última línea", (t) => {
  const { root, id } = arbol(t, { hoja: () => campos({ criterio: ["lore/principios.md#Otra ley"] }) });
  const [hoja, ultima] = buildReopen({ root, host: "claude", capacityBytes: 0 }).require;
  assert.equal(hoja.kind, "sheet");
  assert.equal(hoja.endLine, cuantasLineas(sheetPath(root, id)), "la hoja se exige hasta su última línea, ni una más");
  assert.equal(ultima.endLine, cuantasLineas(join(root, "lore", "principios.md")));
  assert.equal(lineasDe(ultima.file, ultima.startLine, ultima.endLine), "## Otra ley\n\nOtro cuerpo, que nadie declaró.");
});

test("una línea que sola pesa más que una lectura se exige en su propio tramo y un aviso lo dice", (t) => {
  const { root } = arbol(t);
  const propia = join(root, "lore", "principios.md");
  writeFileSync(propia, `# Principios\n\n## Una ley\n\nCorta.\n${"x".repeat(7000)}\nFinal.\n\n## Otra ley\n\nOtro.\n`);
  const r = buildReopen({ root, host: "claude", capacityBytes: 0 });
  const tramos = r.require.filter((x) => x.pointer === "lore/principios.md#Una ley");
  assert.deepEqual(tramos.map((x) => [x.startLine, x.endLine]), [[3, 5], [6, 6], [7, 8]]);
  assert.match(r.notices.join(" "), /línea 6 de .*principios\.md pesa 7001 bytes/);
});

test("la operación servida sale del valor de --id de un comando de la CLI, no de cualquier texto con un identificador", (t) => {
  const { root, ids: [A, B] } = arbol(t, { operaciones: 2, hoja: (n) => campos({ meta: `Meta de la operación número ${n}` }) });
  const sirve = (...comandos) => buildReopen({ root, host: "claude", capacityBytes: 65536, entries: [...comandos.map((comando) => corrio(comando, root)), LIMITE], boundary: comandos.length }).operation;
  const cliA = `node scripts/lore-plugin.mjs operation observe --root . --id ${A}`;
  assert.equal(sirve(`${cliA} > /tmp/${B}/estado.json`), A, "el otro id en una ruta");
  assert.equal(sirve(`node scripts/lore-plugin.mjs operation receive --root . --id ${A} --json '{"evidence":"ver ${B}, operation observe --id ${B}"}'`), A, "el otro id en la carga");
  assert.equal(sirve(`node scripts/lore-plugin.mjs operation receive --root . --id ${A} --json "{\\"evidence\\":\\"ver --id ${B}\\"}"`), A, "el otro id en una carga con comillas dobles");
  assert.equal(sirve(cliA, `grep -n "operation" OPERACIONES.md | grep ${B}`), A, "un grep no es la CLI");
  assert.equal(sirve(cliA, `git commit -m "cierra la operation ${B}"`), A, "un mensaje de commit tampoco");
  assert.equal(sirve(cliA, `cat operations/${B}/operation-notas.md`), A, "ni un archivo cuya ruta lleva el otro id");
  assert.equal(sirve(cliA, `echo "operation observe --id ${B}"`), A, "ni el comando escrito entre comillas");
  assert.equal(sirve(`grep -rn operation . | head; cat x --id ${B}`), null, "un --id de otro comando no cuenta");
  assert.equal(sirve(`node scripts/lore-plugin.mjs operation observe --root . --id=${B}`), B, "--id=valor");
  assert.equal(sirve(`node scripts/lore-plugin.mjs operation observe --root . --id "${B}"`), B, "el valor entre comillas");
  assert.equal(sirve(`& "node" "scripts/lore-plugin.mjs" "operation" "observe" "--root" "." "--id" "${B}"`), B, "cada argumento entre comillas sigue siendo la CLI");
  // Antes (enmienda 2): B, «gana el último comando de la CLI». Enmienda 3, punto 4: un encadenado con && no se entiende entero, y no decide.
  assert.equal(sirve(cliA, `git status && node scripts/lore-plugin.mjs operation observe --root . --id ${B}`), null, "encadenado con &&: no sabe");
  assert.equal(sirve(cliA, `git status; node scripts/lore-plugin.mjs operation observe --root . --id ${B}`), B, "gana el último comando de la CLI");
  assert.equal(sirve(`${cliA}; node scripts/lore-plugin.mjs operation observe --root . --id ${B}`), B, "dos llamadas de la CLI en un comando: gana la segunda");
  assert.equal(sirve(`node scripts/lore-plugin.mjs operation observe --root . --id ${B}; ${cliA}`), A, "y al revés, la otra");
  // En Codex, un apply_patch cuyo texto nombra la operación o hasta copia el comando no es servirla.
  const codex = (command) => ({ type: "response_item", payload: { type: "function_call", call_id: "c", name: "shell", arguments: JSON.stringify({ command, workdir: root }) } });
  const parche = { type: "response_item", payload: { type: "custom_tool_call", call_id: "p", name: "apply_patch", input: `*** Begin Patch\n*** Update File: notas.md\n+operation ${B}\n+node scripts/lore-plugin.mjs operation observe --root . --id ${B}\n*** End Patch` } };
  assert.equal(buildReopen({ root, host: "codex", capacityBytes: 0, entries: [codex(cliA), parche, { type: "compacted" }], boundary: 2 }).operation, A);
  assert.equal(buildReopen({ root, host: "codex", capacityBytes: 0, entries: [codex(["bash", "-lc", cliA]), { type: "compacted" }], boundary: 1 }).operation, A, "el comando como arreglo");
  assert.equal(buildReopen({ root, host: "codex", capacityBytes: 0, entries: [codex(["node", "scripts/operation-cli.mjs", "observe", "--root", ".", "--id", B]), { type: "compacted" }], boundary: 1 }).operation, B, "el arreglo sin shell");
  // Antes: este arreglo, sin --root, daba B. Enmienda 3, punto 4: sin --root no se sabe de qué árbol habla.
  assert.equal(buildReopen({ root, host: "codex", capacityBytes: 0, entries: [codex(["node", "scripts/operation-cli.mjs", "observe", "--id", B]), { type: "compacted" }], boundary: 1 }).operation, null, "sin --root: no sabe");
  // Quien llama puede decir qué operación sirve; una que no está abierta no se inventa.
  assert.equal(buildReopen({ root, host: "claude", capacityBytes: 0, operation: B }).operation, B);
  const ajena = buildReopen({ root, host: "claude", capacityBytes: 0, operation: "op-no-existe" });
  assert.equal(ajena.operation, null);
  assert.match(ajena.notices.join(" "), /op-no-existe/);
  assert.deepEqual(ajena.require.map((x) => x.kind), ["state", "index"]);
});

test("con varias operaciones sin hoja el aviso dice cómo crearla y no manda a abrir una hoja que no existe", (t) => {
  const { root, ids: [A, B] } = arbol(t, { operaciones: 2, hoja: false });
  const sinHojas = buildReopen({ root, host: "claude", capacityBytes: 0 }).notices.join(" ");
  assert.ok(sinHojas.includes(`${comandoHoja(root)} --id <id> --json`), sinHojas);
  assert.doesNotMatch(sinHojas, /<dir>|Hay 2 operaciones/, "el comando va completo y la cuenta la da `open`, no la frase");
  assert.ok(sinHojas.includes(A) && sinHojas.includes(B));
  assert.doesNotMatch(sinHojas, /abre la de la operación/);
  // Con una hoja sí y otra no: nombra la que existe, y dice cómo crear la que falta.
  writeSheet(root, A, campos());
  const mixto = buildReopen({ root, host: "claude", capacityBytes: 0 }).notices.join(" ");
  assert.ok(mixto.includes(sheetPath(root, A)) && !mixto.includes(sheetPath(root, B)));
  assert.match(mixto, new RegExp(`sin hoja: ${B}`));
  assert.ok(mixto.includes(`${comandoHoja(root)} --id <id> --json`), mixto);
  assert.deepEqual(buildReopen({ root, host: "claude", capacityBytes: 0 }).open.toSorted(), [A, B].toSorted());
  assert.match(mixto, /abre la de la operación/);
});

test("una hoja cuyo marcador creció hasta pasar de 6.144 rendida se entrega igual, y sus bytes reales cuentan contra la capacidad", (t) => {
  // Antes (enmienda 1): «se trata como dañada: se avisa y se pide estado e índice». Enmienda 2, punto 3: dañada es solo la que no se
  // puede leer o cuyos campos guardados exceden el tope.
  const { root, id } = arbol(t);
  const path = sheetPath(root, id);
  const guardada = readFileSync(path, "utf8");
  // Los campos guardados quedan en 6.140 bytes, bajo el tope; con el marcador, la hoja rendida lo pasa.
  writeFileSync(path, guardada.replace(meta, `${meta}${"m".repeat(6140 - bytesOf(guardada))}`));
  const rendida = bytesOf(renderSheet(root, id, loadOperationStateSync(root, id)));
  assert.ok(bytesOf(readFileSync(path, "utf8")) <= 6144 && rendida > 6144, `el caso: guardada bajo el tope, rendida ${rendida}`);
  const r = buildReopen({ root, host: "claude", capacityBytes: 65536 });
  assert.doesNotMatch(r.notices.join(" "), /dañada/);
  assert.ok(r.deliver.includes("mmmmmmmm") && r.deliver.includes("paso en curso: tarea 6"));
  assert.deepEqual(r.require, []);
  // Un byte menos que su peso real y la hoja no se entrega: se exige, y no se adelanta una sección.
  const justo = buildReopen({ root, host: "claude", capacityBytes: rendida - 1 });
  assert.equal(justo.deliver, "");
  assert.deepEqual(justo.require.map((x) => x.kind), ["sheet", "section", "section"]);
  assert.ok(buildReopen({ root, host: "claude", capacityBytes: rendida }).deliver.includes("mmmmmmmm"));
});

test("CRLF y BOM: el estado se pide con las mismas líneas y una sección se entrega sin retornos de carro", (t) => {
  const { root } = arbol(t, { operaciones: 0 });
  const lf = buildReopen({ root, host: "claude", capacityBytes: 0 }).require;
  for (const file of [join(root, "FASES.md"), join(root, "lore", "index.md")]) writeFileSync(file, `\uFEFF${readFileSync(file, "utf8").replace(/\n/g, "\r\n")}`);
  assert.deepEqual(buildReopen({ root, host: "claude", capacityBytes: 0 }).require, lf);
  const { root: conHoja } = arbol(t);
  const propia = join(conHoja, "lore", "principios.md");
  writeFileSync(propia, `\uFEFF${readFileSync(propia, "utf8").replace(/\n/g, "\r\n")}`);
  const r = buildReopen({ root: conHoja, host: "claude", capacityBytes: 65536 });
  assert.ok(r.deliver.includes("## Una ley\n\nCuerpo corto de la ley del proyecto."));
  assert.ok(!r.deliver.includes("\r") && !r.deliver.includes("\uFEFF"));
});

test("el aviso del marcador sale solo cuando la hoja se exige", (t) => {
  const { root, id } = arbol(t);
  const exigida = buildReopen({ root, host: "claude", capacityBytes: 0 }).notices.join(" ");
  assert.ok(exigida.includes(`${comandoHoja(root)} --id ${id}`), exigida);
  assert.match(exigida, /La hoja guardada no trae el marcador \(estado de la operación, tareas y paso siguiente\)/);
  assert.doesNotMatch(exigida, /<dir>/);
  assert.deepEqual(buildReopen({ root, host: "claude", capacityBytes: 65536 }).notices, []);
});

test("un estado cuya primera línea pesa más de 6 KB no se pide, y un aviso nombra el archivo", (t) => {
  const { root } = arbol(t, { operaciones: 0, estado: `${"e".repeat(7000)}\nsegunda\n` });
  const r = buildReopen({ root, host: "claude", capacityBytes: 0 });
  assert.deepEqual(r.require.map((x) => x.kind), ["index"]);
  assert.ok(r.notices.join(" ").includes(join(root, "FASES.md")));
});

test("capacityFor solo acepta un entero sin signo", (t) => {
  const antes = process.env.LORE_REOPEN_CAPACITY_BYTES;
  t.after(() => { if (antes === undefined) delete process.env.LORE_REOPEN_CAPACITY_BYTES; else process.env.LORE_REOPEN_CAPACITY_BYTES = antes; });
  for (const valor of ["-1", "4096.5", "1e3", "12 KB", ""]) {
    process.env.LORE_REOPEN_CAPACITY_BYTES = valor;
    assert.equal(capacityFor("claude"), HOST_CAPACITY_BYTES.claude, `«${valor}» no manda sobre la tabla`);
  }
});

test("el recordatorio no repite un archivo que la hoja declara, tampoco cuando nada se exige", (t) => {
  const { area, root } = arbol(t);
  const entries = [leyo(root, join(area, "lore", "principios.md")), leyo(root, join(root, "lore", "modulo.md")), LIMITE];
  const r = buildReopen({ root, host: "claude", capacityBytes: 65536, entries, boundary: 2 });
  assert.deepEqual(r.require, []);
  assert.deepEqual(r.reminder, [join(root, "lore", "modulo.md")]);
});

test("linesWithin en el borde: las líneas que pesan justo el tope caben, y un tope que no es un número no pide nada", (t) => {
  const { root } = arbol(t, { operaciones: 0 });
  const file = join(root, "justo.md");
  // Seis líneas de 1.023 bytes más su salto: 6.144 justos. La séptima ya no cabe.
  writeFileSync(file, `${Array.from({ length: 7 }, () => "j".repeat(1023)).join("\n")}\n`);
  assert.equal(linesWithin(file, 6144), 6);
  assert.equal(linesWithin(file, 6143), 5);
  assert.equal(linesWithin(file, Number.NaN), 0);
  assert.equal(linesWithin(file, undefined), 0);
});

test("buildReopen y detectHost no lanzan con entradas nulas o sin raíz", (t) => {
  const { root, id } = arbol(t);
  assert.equal(buildReopen({ root, host: "claude", capacityBytes: 0, entries: null }).operation, id);
  for (const entries of ["no es una lista", {}, 5]) assert.equal(buildReopen({ root, host: "claude", capacityBytes: 0, entries }).operation, id);
  for (const sinRaiz of [buildReopen(), buildReopen({ host: "claude", entries: null }), buildReopen({ root: "", host: "claude" })]) {
    assert.deepEqual({ ...sinRaiz, notices: [] }, { operation: null, servedBy: null, open: null, deliver: "", require: [], notices: [], reminder: [] });
    assert.match(sinRaiz.notices.join(" "), /raíz/);
  }
  assert.equal(detectHost(null), "claude");
  assert.equal(detectHost("texto"), "claude");
  assert.equal(detectHost({ type: "response_item" }), "claude");
});

// ---- Enmienda 2 de la spec (2026-12-22) y revisión t30 ----

const sesion = (t) => {
  const id = `prueba-${process.pid}-${serie += 1}-${Date.now()}`;
  t.after(() => { for (const name of readdirSync(SESSION_DIR).filter((each) => each.startsWith(`sirve-${id}-`))) rmSync(join(SESSION_DIR, name), { force: true }); });
  return id;
};
const dosOperaciones = (t) => arbol(t, { operaciones: 2, hoja: (n) => campos({ meta: `Meta de la operación número ${n}` }) });
const servidaPor = (root, ...comandos) => buildReopen({ root, host: "claude", capacityBytes: 65536, entries: [...comandos.map((comando) => corrio(comando, root)), LIMITE], boundary: comandos.length });

test("la marca que deja la CLI se lee antes que el registro de la sesión", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const sessionId = sesion(t);
  const registroDiceA = [corrio(`node scripts/lore-plugin.mjs operation observe --root . --id ${A}`, root), LIMITE];
  const con = (extra) => buildReopen({ root, host: "claude", capacityBytes: 65536, entries: registroDiceA, boundary: 1, ...extra });
  assert.equal(con({ sessionId }).operation, A, "sin marca, el registro");
  assert.equal(con({ sessionId }).servedBy, "registry");
  assert.ok(writeServedOperation(sessionId, root, B), "el caso: la marca quedó escrita");
  const r = con({ sessionId });
  assert.equal(r.operation, B, "la marca manda sobre el registro");
  assert.equal(r.servedBy, "mark");
  assert.ok(r.deliver.includes("Meta de la operación número 1") && !r.deliver.includes("Meta de la operación número 0"));
  // La marca es de una sesión y de un árbol.
  assert.equal(con({}).operation, A, "sin identificador de sesión no hay marca que leer");
  assert.equal(con({ sessionId: `${sessionId}-otra` }).operation, A, "la marca de otra sesión no cuenta");
  // Desde una subcarpeta del árbol es la misma marca: se resuelve a la raíz gobernada.
  assert.equal(buildReopen({ root: join(root, "lore"), host: "claude", capacityBytes: 0, sessionId }).operation, B);
  // Una marca que nombra una operación que no está abierta no se cree: vuelve a mandar el registro.
  writeServedOperation(sessionId, root, "op-ya-cerrada");
  assert.equal(con({ sessionId }).operation, A);
  // Quien llama diciendo la operación manda sobre la marca.
  writeServedOperation(sessionId, root, B);
  assert.equal(con({ sessionId, operation: A }).operation, A);
  assert.equal(con({ sessionId, operation: A }).servedBy, "asked");
});

test("la marca de sesión no se escribe sin sesión ni con un identificador que no lo es, y no sale de su carpeta", (t) => {
  const { root, ids: [A] } = dosOperaciones(t);
  const sessionId = sesion(t);
  assert.equal(writeServedOperation(null, root, A), null);
  assert.equal(writeServedOperation("", root, A), null);
  assert.equal(writeServedOperation(sessionId, "", A), null);
  assert.equal(writeServedOperation(sessionId, root, "../../fuera"), null);
  assert.equal(writeServedOperation(sessionId, root, "op con espacios"), null);
  assert.equal(readServedOperation(sessionId, root), null);
  assert.equal(writeServedOperation(`..\\..\\${sessionId}`, root, A), null, "un identificador que empieza saliendo de la carpeta no se usa");
  const hostil = `x/../../${sessionId}`;
  t.after(() => { for (const name of readdirSync(SESSION_DIR).filter((each) => each.includes(sessionId))) rmSync(join(SESSION_DIR, name), { force: true }); });
  assert.ok(writeServedOperation(hostil, root, A));
  assert.ok(readdirSync(SESSION_DIR).some((name) => name.startsWith("sirve-") && name.includes(sessionId)), "el identificador hostil quedó saneado dentro de la carpeta de sesión");
  assert.equal(readServedOperation(hostil, root), A);
  assert.equal(readServedOperation(sessionId, root), null);
  assert.equal(readServedOperation(hostil, join(root, "lore")), null, "la marca de otra raíz no cuenta");
  // Una sesión que corre la CLI contra otro árbol (una suite de pruebas, por ejemplo) no pisa la marca de este.
  assert.ok(writeServedOperation(hostil, join(root, "lore"), "op-de-otro-arbol"));
  assert.equal(readServedOperation(hostil, root), A);
  assert.equal(readServedOperation(hostil, join(root, "lore")), "op-de-otro-arbol");
});

test("el respaldo reconoce la CLI por su ejecutable: lore-plugin.mjs operation y operation-cli.mjs, con el --id escrito", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const sirve = (...comandos) => servidaPor(root, ...comandos).operation;
  const cliA = `node scripts/lore-plugin.mjs operation observe --root . --id ${A}`;
  assert.equal(sirve(`node scripts/operation-cli.mjs observe --root . --id ${B}`), B, "la forma que enseña la skill");
  assert.equal(sirve(cliA, `node "C:/kit/2.6.2/scripts/operation-cli.mjs" observe --root . --id=${B} --json '{}'`), B, "ruta entre comillas y --id=valor");
  // Antes (enmienda 2): B, «tras un cd y con una variable de entorno delante». Enmienda 3, punto 4: tras `cd … &&` el --root es de otra carpeta.
  assert.equal(sirve(cliA, `cd /c/kit && LORE_NIVEL=off node scripts/operation-cli.mjs observe --root . --id ${B}`), null, "tras un cd a otra carpeta, encadenado: no sabe");
  assert.equal(sirve(cliA, `LORE_NIVEL=off node scripts/operation-cli.mjs observe --root . --id ${B}`), B, "con una variable de entorno delante");
  assert.equal(sirve(cliA, `lore-plugin operation observe --root . --id ${B}`), B, "el programa instalado");
  // Las dos formas que el kit escribe en sus avisos, copiadas tal cual: junto a `scripts/`, y donde OpenCode instala las skills.
  for (const orden of [sheetCommand(root), sheetCommand(root).replace(/"[^"]+operation-cli\.mjs"/, '"C:/Users/Una persona/.lore-plugin/entry/opencode/scripts/lore-cli.mjs" operation')]) assert.equal(sirve(cliA, `${orden} --id ${B} --json '{"meta":"x"}'`), B, orden);
  assert.equal(sirve(cliA, `node --no-warnings scripts/lore-plugin.mjs operation observe --root . --id ${B}`), B, "con una opción de node delante");
  // La sonda 5b de la revisión: una vez A por lore-plugin.mjs y después diez veces B por operation-cli.mjs.
  assert.equal(sirve(cliA, ...Array.from({ length: 10 }, () => `node scripts/operation-cli.mjs observe --root . --id ${B}`)), B);
  // Con dos llamadas de la CLI en un mismo comando gana la última.
  // Antes (enmienda 2): B. Enmienda 3, punto 4: encadenado con &&, no sabe; con punto y coma, la última.
  assert.equal(sirve(`${cliA} && node scripts/lore-plugin.mjs operation observe --root . --id ${B}`), null);
  assert.equal(sirve(`${cliA}; node scripts/lore-plugin.mjs operation observe --root . --id ${B}`), B);
  assert.equal(sirve(`node scripts/operation-cli.mjs observe --root . --id ${B}; ${cliA}`), A);
  // Un salto de línea termina la orden: el --id de la línea siguiente es de otro programa.
  assert.equal(sirve(`node scripts/lore-plugin.mjs operation observe --root . --id ${A}\notra-herramienta --id ${B}`), A);
  assert.equal(sirve(`node scripts/lore-plugin.mjs operation observe --root .\notra-herramienta --id ${B}`), null);
  // No es la CLI: otro programa con la palabra operation, o la CLI sin su subcomando.
  assert.equal(sirve(`node scripts/otra.mjs operation observe --id ${B}`), null);
  assert.equal(sirve(`node scripts/lore-plugin.mjs mycelium --id ${B}`), null);
  assert.equal(sirve(`node scripts/mi-operation-cli.mjs observe --id ${B}`), null, "un nombre que solo termina igual no es la CLI");
  // Una variable asignada con un valor literal en el mismo comando está escrita en el comando: se lee. Es como este coordinador
  // escribe la mayoría (K=…/lore-plugin.mjs; O="--root . --id …"; node $K operation observe $O).
  const K = "K=C:/kit/2.6.2/scripts/lore-plugin.mjs";
  // Antes (enmienda 2): `cd /c/bot; …` daba B. Enmienda 3, punto 4: tras un cd a otra carpeta, `--root .` es otro árbol y no se decide.
  assert.equal(sirve(cliA, `cd /c/bot; ${K}; node $K operation receive --root . --id ${B} --task t1 > salida.txt`), null, "otro --root: no sabe");
  assert.equal(sirve(cliA, `cd "${root.replaceAll("\\", "/")}"; ${K}; node $K operation receive --root . --id ${B} --task t1 > salida.txt`), B, "el programa en una variable, tras un cd al mismo árbol");
  assert.equal(sirve(cliA, `${K}; O="--root . --id ${B}"\nnode $K operation observe $O`), B, "el programa y el --id en variables");
  assert.equal(sirve(cliA, `${K}\nnode "\${K}" operation observe --root . --id ${B}`), B, "la variable entre llaves y comillas dobles");
  // Antes (enmienda 2): B en los dos. Enmienda 3, punto 4: un bucle o una condición no se entienden enteros.
  assert.equal(sirve(cliA, `${K}; for t in t1 t2; do node $K operation receive --root . --id ${B} --task $t; done`), null, "dentro de un for: no sabe");
  assert.equal(sirve(cliA, `if node scripts/operation-cli.mjs observe --root . --id ${B}; then echo ok; fi`), null, "tras un if: no sabe");
  // Lo que no se puede leer sin adivinar: no decide.
  const noSabe = (comando, por) => {
    const r = servidaPor(root, comando);
    assert.equal(r.operation, null, por);
    assert.equal(r.servedBy, null);
    assert.equal(r.deliver, "", "si no puede decidir no entrega ninguna hoja");
  };
  noSabe("node scripts/lore-plugin.mjs operation observe $O", "una variable que el comando no asigna");
  noSabe(`O="--root . --id ${A}"; O="--root . --id ${B}"; node scripts/lore-plugin.mjs operation observe $O`, "una variable asignada dos veces");
  noSabe(`O="--root . --id $OTRA"; node scripts/lore-plugin.mjs operation observe $O`, "una variable cuyo valor sale de otra");
  noSabe(`O="--id ${B}"; node scripts/lore-plugin.mjs operation observe '$O'`, "entre comillas simples no es una variable");
  noSabe(`K=scripts/lore-plugin.mjs; node '$K' operation observe --id ${B}`, "tampoco el programa entre comillas simples");
  noSabe(`ID=${B}; O="--root . --id $ID"; node scripts/lore-plugin.mjs operation observe $O`, "una variable dentro de otra no se vuelve a leer");
  noSabe(`O="--id ${B}" node scripts/lore-plugin.mjs operation observe $O`, "una asignación delante de un comando no vale para sus argumentos");
  noSabe(`K=scripts/lore-plugin.mjs; echo node $K operation observe --id ${B}`, "y un echo sigue sin ser la CLI");
});

test("un texto que cita el comando no cuenta: heredoc, comentario, echo y parche por shell", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const sirve = (...comandos) => servidaPor(root, ...comandos).operation;
  const cliA = `node scripts/lore-plugin.mjs operation observe --root . --id ${A}`;
  const cliB = `node scripts/lore-plugin.mjs operation observe --root . --id ${B}`;
  assert.equal(sirve(cliA, `cat > notas/retoma.md <<'EOF'\nPara retomar la otra:\n${cliB}\nEOF`), A, "heredoc con comillas");
  assert.equal(sirve(cliA, `cat <<-FIN > notas/retoma.md\n\t${cliB}\n\tFIN\necho listo`), A, "heredoc con guion y sangría");
  assert.equal(sirve(cliA, `git status # después: ${cliB}`), A, "comentario al final de la línea");
  assert.equal(sirve(cliA, `# ${cliB}\ngit status`), A, "línea de comentario");
  assert.equal(sirve(cliA, `ls notas # y después; ${cliB}`), A, "un punto y coma dentro del comentario no abre una orden");
  assert.equal(sirve(cliA, `echo ${cliB}`), A, "echo sin comillas");
  assert.equal(sirve(cliA, `echo ${cliB} >> notas.md`), A);
  // Antes (enmienda 2): A, la del comando anterior. Enmienda 3, punto 4: después de una forma que no entiende, no sabe.
  assert.equal(sirve(cliA, `bash -c "${cliB}"`), null, "dentro de otra shell no se lee: no sabe");
  // Un <<< no es un heredoc: la línea siguiente se lee.
  assert.equal(sirve(cliA, `grep -c x <<< "texto"\n${cliB}`), B);
  // Lo que sigue al heredoc sí es un comando.
  assert.equal(sirve(cliA, `cat > nota.md <<EOF\ntexto\nEOF\n${cliB}`), B);
  // Una almohadilla dentro de una palabra no abre un comentario.
  assert.equal(sirve(cliA, `node scripts/lore-plugin.mjs operation observe --root . --id ${B} --json '{"text":"ver #49"}'`), B);
  // En Codex, un apply_patch lanzado por shell con heredoc (sonda 5f).
  const codex = (command) => ({ type: "response_item", payload: { type: "function_call", call_id: "c", name: "shell", arguments: JSON.stringify({ command, workdir: root }) } });
  const parche = codex(["bash", "-lc", `apply_patch <<'PATCH'\n*** Begin Patch\n*** Update File: notas.md\n+${cliB}\n*** End Patch\nPATCH`]);
  assert.equal(buildReopen({ root, host: "codex", capacityBytes: 0, entries: [codex(cliA), parche, { type: "compacted" }], boundary: 2 }).operation, A);
});

test("con la hoja entregada, las secciones se entregan de menor a mayor: una ley larga declarada primero no hace exigir las chicas", (t) => {
  const punteros = ["../../lore/principios.md#50", "lore/principios.md#Una ley", "../../lore/principios.md#51"];
  const { root, id } = arbol(t, { hoja: () => campos({ criterio: punteros }) });
  const pesoDeLaHoja = bytesOf(renderSheet(root, id, loadOperationStateSync(root, id)));
  const r = buildReopen({ root, host: "claude", capacityBytes: pesoDeLaHoja + 400 });
  assert.ok(r.deliver.includes(meta), "la hoja va primero");
  assert.ok(r.deliver.includes("Cuerpo corto de la ley del proyecto.") && r.deliver.includes("texto de la ley 51"), "las dos chicas cabían y llegan");
  assert.ok(!r.deliver.includes("texto de la ley 50"));
  assert.deepEqual([...new Set(r.require.map((x) => x.pointer))], ["../../lore/principios.md#50"], "solo la larga se exige");
  nadaSePierde(r, root, id, punteros);
  // Lo entregado conserva el orden en que la hoja declara.
  const todo = buildReopen({ root, host: "claude", capacityBytes: 65536 }).deliver;
  assert.ok(todo.indexOf("texto de la ley 50") < todo.indexOf("Cuerpo corto") && todo.indexOf("Cuerpo corto") < todo.indexOf("texto de la ley 51"));
  // Si la hoja no cabe, no se adelanta ninguna sección aunque cupiera.
  assert.equal(buildReopen({ root, host: "claude", capacityBytes: pesoDeLaHoja - 1 }).deliver, "");
});

test("un puntero declarado dos veces se entrega y se exige una sola vez", (t) => {
  const { root, id } = arbol(t);
  const path = sheetPath(root, id);
  writeFileSync(path, readFileSync(path, "utf8").replace("- lore/principios.md#Una ley\n", "- lore/principios.md#Una ley\n- lore/principios.md#Una ley\n"));
  const todo = buildReopen({ root, host: "claude", capacityBytes: 65536 });
  assert.equal(todo.deliver.split("--- criterio: lore/principios.md#Una ley ---").length, 2);
  assert.equal(buildReopen({ root, host: "claude", capacityBytes: 0 }).require.filter((x) => x.pointer === "lore/principios.md#Una ley").length, 1);
});

test("un puntero que se volvió ambiguo se avisa como ambiguo, no como sección que cambió de lugar", (t) => {
  const { root } = arbol(t);
  const propia = join(root, "lore", "principios.md");
  writeFileSync(propia, `${readFileSync(propia, "utf8")}\n## Una ley\n\nLa misma, repetida más abajo.\n`);
  const r = buildReopen({ root, host: "claude", capacityBytes: 0 });
  const avisos = r.notices.join(" ");
  assert.match(avisos, /«lore\/principios\.md#Una ley» es ambiguo/);
  assert.doesNotMatch(avisos, /cambió de lugar/);
  assert.ok(avisos.includes(propia), "nombra el archivo");
  assert.ok(r.require.every((x) => x.pointer !== "lore/principios.md#Una ley"), "y no se exige (A-17)");
});

test("un subtítulo numerado dentro de la ley declarada no deja la sección sin entregar ni exigir", (t) => {
  const punteros = ["lore/principios.md#Una ley", "../../lore/principios.md#49"];
  const { area, root, id } = arbol(t);
  const madre = join(area, "lore", "principios.md");
  writeFileSync(madre, readFileSync(madre, "utf8").replace("### Detalle", "### 49.1 Extensión"));
  for (const capacityBytes of [0, 65536]) {
    const r = buildReopen({ root, host: "claude", capacityBytes });
    assert.deepEqual(r.notices.filter((each) => /ambiguo|cambió de lugar/.test(each)), []);
    nadaSePierde(r, root, id, punteros);
  }
});

// ---- Enmienda 3 de la spec (2026-12-23) y tercera revisión del tramo A (tramo-a-revision-3.md) ----

const marcasDe = (sessionId) => readdirSync(SESSION_DIR).filter((name) => name.startsWith("sirve-") && name.includes(sessionId));

test("enmienda 3, punto 2: la marca vale solo para una operación abierta del árbol; cancelada, se ignora", async (t) => {
  const { root, ids: [A, B, C] } = arbol(t, { operaciones: 3, hoja: (n) => campos({ meta: `Meta de la operación número ${n}` }) });
  const sessionId = sesion(t);
  assert.ok(writeServedOperation(sessionId, root, B));
  assert.equal(buildReopen({ root, host: "claude", capacityBytes: 0, sessionId }).operation, B, "el caso: abierta, la marca manda");
  await saveOperationState(operationStatePath(root, B).directory, transitionArtifact(loadOperationStateSync(root, B), { state: "cancelled", note: "cancelada por la prueba" }));
  const r = buildReopen({ root, host: "claude", capacityBytes: 0, sessionId });
  assert.deepEqual(r.open.toSorted(), [A, C].toSorted(), "el caso: quedan dos abiertas y la marcada no es una de ellas");
  assert.equal(r.operation, null, "una marca que apunta a una operación cancelada no decide");
  assert.equal(r.servedBy, null);
  assert.equal(r.deliver, "");
});

test("X2: un archivo con el nombre de la marca de este árbol y la raíz de otro adentro no cuenta", (t) => {
  const { root, ids: [A] } = dosOperaciones(t);
  const sessionId = sesion(t);
  assert.ok(writeServedOperation(sessionId, root, A));
  const [nombre] = marcasDe(sessionId);
  const marca = JSON.parse(readFileSync(join(SESSION_DIR, nombre), "utf8"));
  assert.equal(readServedOperation(sessionId, root), A, "el caso: la marca sana se lee");
  writeFileSync(join(SESSION_DIR, nombre), `${JSON.stringify({ ...marca, root: join(root, "..", "otro-arbol") })}\n`);
  assert.equal(readServedOperation(sessionId, root), null);
});

test("X3: dos identificadores de sesión distintos nunca comparten marca, aunque se saneen igual o solo difieran pasado el carácter 96", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const base = sesion(t);
  t.after(() => { for (const name of marcasDe(base)) rmSync(join(SESSION_DIR, name), { force: true }); });
  for (const [una, otra] of [[`${base}/b`, `${base}_b`], [`${base}-${"x".repeat(100)}1`, `${base}-${"x".repeat(100)}2`]]) {
    assert.ok(writeServedOperation(una, root, A));
    assert.equal(readServedOperation(una, root), A);
    assert.equal(readServedOperation(otra, root), null, "la otra sesión no lee esta marca");
    assert.ok(writeServedOperation(otra, root, B));
    assert.equal(readServedOperation(otra, root), B);
    assert.equal(readServedOperation(una, root), A, "y escribir la suya no pisa la de la primera");
  }
  // Una marca cuyo contenido nombra otra sesión no se lee aunque el archivo tenga el nombre de esta.
  const nombre = marcasDe(base).find((each) => JSON.parse(readFileSync(join(SESSION_DIR, each), "utf8")).session === `${base}_b`);
  const marca = JSON.parse(readFileSync(join(SESSION_DIR, nombre), "utf8"));
  writeFileSync(join(SESSION_DIR, nombre), `${JSON.stringify({ ...marca, session: `${base}/b` })}\n`);
  assert.equal(readServedOperation(`${base}_b`, root), null);
});

test("X7: en Windows la marca es la misma con la raíz en mayúsculas o en minúsculas", { skip: process.platform !== "win32" && "solo en Windows las rutas no distinguen mayúsculas" }, (t) => {
  const { root, ids: [A] } = dosOperaciones(t);
  const sessionId = sesion(t);
  assert.ok(writeServedOperation(sessionId, root.toUpperCase(), A));
  assert.equal(readServedOperation(sessionId, root.toLowerCase()), A);
  assert.equal(marcasDe(sessionId).length, 1, "una sola marca");
});

test("X31: la marca se escribe en un temporal y se renombra; si no se puede pisar, no queda un .tmp huérfano y la marca anterior sigue", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const sessionId = sesion(t);
  const pasos = [];
  const io = {
    writeFileSync: (path, ...rest) => { pasos.push(["write", path]); return writeFileSync(path, ...rest); },
    renameSync: (from, to) => { pasos.push(["rename", from, to]); return renameSync(from, to); },
    unlinkSync: (path) => { pasos.push(["unlink", path]); return unlinkSync(path); },
  };
  assert.ok(writeServedOperation(sessionId, root, A, { io }));
  const [nombre] = marcasDe(sessionId);
  const destino = join(SESSION_DIR, nombre);
  assert.deepEqual(pasos.map(([que]) => que), ["write", "rename"], "se escribe una vez y se renombra");
  assert.notEqual(pasos[0][1], destino, "no se escribe directo sobre la marca");
  assert.match(pasos[0][1], /\.tmp$/);
  assert.deepEqual(pasos[1].slice(1), [pasos[0][1], destino]);
  // El renombrado falla (la marca no se puede pisar): el temporal se borra y la marca anterior sigue valiendo.
  const falla = { ...io, renameSync: () => { throw Object.assign(new Error("EPERM"), { code: "EPERM" }); } };
  assert.equal(writeServedOperation(sessionId, root, B, { io: falla }), null);
  assert.deepEqual(marcasDe(sessionId), [nombre], "no queda ningún temporal");
  assert.equal(readServedOperation(sessionId, root), A);
});

test("las marcas viejas se limpian: vencen a los treinta días, y la siguiente escritura borra las vencidas y los temporales abandonados", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const [vieja, fresca, nueva] = [sesion(t), sesion(t), sesion(t)];
  const hoy = Date.now();
  const hace = (dias) => hoy - dias * 24 * 60 * 60 * 1000;
  assert.equal(SERVED_MAX_AGE_MS, 30 * 24 * 60 * 60 * 1000);
  assert.ok(writeServedOperation(vieja, root, A, { now: hace(31) }));
  assert.ok(writeServedOperation(fresca, root, A, { now: hace(29) }));
  const [archivoViejo] = marcasDe(vieja);
  const [archivoFresco] = marcasDe(fresca);
  const huerfano = join(SESSION_DIR, `${archivoViejo}.abandonado.tmp`);
  writeFileSync(huerfano, "{}\n");
  t.after(() => rmSync(huerfano, { force: true }));
  for (const [nombre, dias] of [[archivoViejo, 31], [archivoFresco, 29]]) utimesSync(join(SESSION_DIR, nombre), new Date(hace(dias)), new Date(hace(dias)));
  utimesSync(huerfano, new Date(hace(31)), new Date(hace(31)));
  // Vencida, no se lee aunque el archivo siga ahí; la fresca sí.
  assert.equal(readServedOperation(vieja, root, { now: hoy }), null, "una marca de más de treinta días no vale");
  assert.equal(readServedOperation(fresca, root, { now: hoy }), A);
  assert.ok(existsSync(join(SESSION_DIR, archivoViejo)), "el caso: leer no borra");
  // La siguiente escritura, de cualquier sesión, barre.
  assert.ok(writeServedOperation(nueva, root, B, { now: hoy }));
  assert.ok(!existsSync(join(SESSION_DIR, archivoViejo)), "la marca vencida se borró");
  assert.ok(!existsSync(huerfano), "y el temporal abandonado también");
  assert.ok(existsSync(join(SESSION_DIR, archivoFresco)), "la que no venció sigue");
  assert.equal(readServedOperation(nueva, root, { now: hoy }), B);
  // Y se puede quitar la propia: es lo que hace la CLI al cerrar la operación.
  clearServedOperation(nueva, root, A);
  assert.equal(readServedOperation(nueva, root), B, "no se quita si nombra otra operación");
  clearServedOperation(nueva, root, B);
  assert.deepEqual(marcasDe(nueva), []);
});

// Revisión 4 del tramo A, hallazgo 10. Hasta aquí los comandos de prueba del respaldo usaban `status` y `prompt`; ahora usan `observe`
// y `receive`, porque un comando que solo mira ya no decide. Lo que afirman no cambió.
test("revisión 4: el respaldo no toma la operación de un comando que solo mira ni de uno que el host registró como fallido, y lee bien $'…'", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const sirve = (...comandos) => servidaPor(root, ...comandos).operation;
  const cambiaA = `node scripts/lore-plugin.mjs operation observe --root . --id ${A} --json '{}'`;
  const cambiaB = `node scripts/lore-plugin.mjs operation observe --root . --id ${B} --json '{}'`;
  // Mirar la otra no la vuelve la servida: se sigue mirando hacia atrás (caso N4 de la revisión 3).
  for (const mira of [`status --root . --id ${B}`, `prompt --root . --id ${B} --task t1`, `sheet --root . --id ${B}`, "entry --root ."]) {
    assert.equal(sirve(cambiaA, `node scripts/lore-plugin.mjs operation ${mira}`), A, mira);
  }
  assert.equal(sirve(cambiaA, `node scripts/operation-cli.mjs status --root . --id ${B}`), A, "la forma de la skill");
  assert.equal(sirve(cambiaA, `K=C:/kit/2.6.2/scripts/lore-plugin.mjs; O="--root . --id ${B}"; node $K operation status $O 2>&1 | tail -3`), A, "la forma del coordinador");
  assert.equal(sirve(cambiaA, `cd . && node scripts/operation-cli.mjs status --root . --id ${B}`), A, "una mirada encadenada tampoco decide");
  // Escribir la hoja sí cambia la operación.
  assert.equal(sirve(cambiaA, `node scripts/operation-cli.mjs sheet --root . --id ${B} --json '{"meta":"x"}'`), B);
  assert.equal(sirve(cambiaA, `node scripts/operation-cli.mjs sheet --root . --id ${B} --file hoja.json`), B);
  // Si lo único que hay son miradas, no se sabe.
  assert.equal(sirve(`node scripts/lore-plugin.mjs operation status --root . --id ${B}`), null);
  // Una mirada con algo sin resolver no se entiende entera: no sabe, como antes.
  assert.equal(sirve(cambiaA, "node scripts/lore-plugin.mjs operation status $O"), null);
  // Un comando que el host registró con error no cambió nada (caso N3): Claude Code lo marca con is_error en su resultado.
  const conResultado = (comando, error) => {
    const entrada = corrio(comando, root);
    return [entrada, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: entrada.message.content[0].id, content: error ? 'Exit code 1\n{"ok":false,"error":"rechazado"}' : '{"ok":true}', ...(error ? { is_error: true } : {}) }] } }];
  };
  const tras = (...pares) => buildReopen({ root, host: "claude", capacityBytes: 65536, entries: [...pares.flat(), LIMITE], boundary: pares.flat().length }).operation;
  assert.equal(tras(conResultado(cambiaA, false), conResultado(cambiaB, true)), A, "el rechazado no cuenta");
  assert.equal(tras(conResultado(cambiaA, false), conResultado(cambiaB, false)), B, "el que terminó bien, sí");
  assert.equal(tras(conResultado(cambiaA, false), conResultado(`timeout 30 ${cambiaB}`, true)), null, "uno fallido que no se entiende entero: no sabe");
  // En Codex, el resultado trae exit_code o la cabecera «Script failed».
  const codex = (comando, salida, n) => [
    { type: "response_item", payload: { type: "function_call", call_id: `c${n}`, name: "shell", arguments: JSON.stringify({ command: comando, workdir: root }) } },
    { type: "response_item", payload: { type: "function_call_output", call_id: `c${n}`, output: salida } },
  ];
  const enCodex = (...pares) => buildReopen({ root, host: "codex", capacityBytes: 0, entries: [...pares.flat(), { type: "compacted" }], boundary: pares.flat().length }).operation;
  const bien = JSON.stringify({ output: '{"ok":true}', metadata: { exit_code: 0 } });
  assert.equal(enCodex(codex(cambiaA, bien, 1), codex(cambiaB, JSON.stringify({ output: '{"ok":false}', metadata: { exit_code: 1 } }), 2)), A);
  assert.equal(enCodex(codex(cambiaA, bien, 1), codex(cambiaB, [{ type: "input_text", text: "Script failed\nWall time 0.4 seconds\nOutput:\n" }, { type: "input_text", text: "Error" }], 2)), A);
  assert.equal(enCodex(codex(cambiaA, bien, 1), codex(cambiaB, bien, 2)), B);
  // $'…': dentro, una barra invertida escapa la comilla; lo que sigue al cierre es otro comando (caso N17, que antes de la enmienda 3 se leía bien).
  assert.equal(sirve(cambiaA, `printf $'it\\'s\\n'; ${cambiaB}`), B);
  assert.equal(sirve(cambiaA, `printf $'sin escapes\\n'; ${cambiaB}`), B);
  // Y un comando escrito dentro de la cadena no es un comando.
  assert.equal(sirve(cambiaA, `printf $'no\\'; ${cambiaB}; echo \\'fin'`), A);
});
test("X28: una almohadilla pegada a una palabra no abre un comentario que se coma el comando siguiente", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const cliA = `node scripts/lore-plugin.mjs operation observe --root . --id ${A}`;
  assert.equal(servidaPor(root, cliA, `echo a#b; node scripts/lore-plugin.mjs operation observe --root . --id ${B}`).operation, B);
});

test("el respaldo reconoce la entrada local: lore-cli.mjs seguido de operation", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const sirve = (...comandos) => servidaPor(root, ...comandos).operation;
  const cliA = `node scripts/lore-plugin.mjs operation observe --root . --id ${A}`;
  assert.equal(sirve(cliA, `node "$HOME/.lore-plugin/entry/claude/scripts/lore-cli.mjs" mycelium bodies --tree .`), A, "otro subcomando de la entrada local no es la CLI de operaciones");
  assert.equal(sirve(cliA, `node C:/Users/x/.lore-plugin/entry/claude/scripts/lore-cli.mjs operation receive --root . --id ${B} --json '{}'`), B);
  assert.equal(sirve(cliA, `LORE_CLI=C:/Users/x/.lore-plugin/entry/claude/scripts/lore-cli.mjs; node "$LORE_CLI" operation receive --root . --id ${B} --json '{}'`), B, "con la ruta en la variable que enseña la skill");
});

// Tarea 10 del tramo A (hallazgo 1 de la corrección del tramo E). Las órdenes escritas del kit usan una sola forma, la entrada local
// del host en una variable que el documento define una vez: `node "$LORE_CLI" <comando>`, y `node "$env:LORE_CLI" <comando>` en
// PowerShell. Lo normal es que el comando del registro NO asigne la variable: se definió antes. El respaldo la cuenta por su nombre,
// LORE_CLI y ninguna otra: es la única que el kit enseña, y leerla no es adivinar.
test("el respaldo reconoce la orden que enseña el kit por el nombre de su variable, LORE_CLI, también en su forma de PowerShell", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const sirve = (...comandos) => servidaPor(root, ...comandos).operation;
  const cliA = `node scripts/lore-plugin.mjs operation observe --root . --id ${A}`;
  const cola = `operation receive --root . --id ${B} --json '{}'`;
  const entiende = {
    "la variable definida en otra parte, entre comillas": `node "$LORE_CLI" ${cola}`,
    "sin comillas": `node $LORE_CLI ${cola}`,
    "entre llaves": `node "\${LORE_CLI}" ${cola}`,
    "PowerShell, entre comillas": `node "$env:LORE_CLI" ${cola}`,
    "PowerShell, sin comillas": `node $env:LORE_CLI ${cola}`,
    "PowerShell, con Env en mayúscula": `node "$Env:LORE_CLI" ${cola}`,
    "PowerShell, entre llaves": `node "\${env:LORE_CLI}" ${cola}`,
    "PowerShell, con el operador de llamada": `& node "$env:LORE_CLI" ${cola}`,
    "PowerShell, asignada en el mismo comando con la carpeta del usuario": `$env:LORE_CLI = "$HOME/.lore-plugin/entry/codex/scripts/lore-cli.mjs"; node "$env:LORE_CLI" ${cola}`,
    "PowerShell, asignada en la línea anterior con una ruta escrita": `$env:LORE_CLI = "C:/Users/x/.lore-plugin/entry/codex/scripts/lore-cli.mjs"\nnode "$env:LORE_CLI" ${cola}`,
    "PowerShell, asignada sin espacios": `$env:LORE_CLI="C:/Users/x/.lore-plugin/entry/codex/scripts/lore-cli.mjs"; node $env:LORE_CLI ${cola}`,
    "asignada en el mismo comando con la carpeta del usuario": `LORE_CLI="$HOME/.lore-plugin/entry/claude/scripts/lore-cli.mjs"; node "$LORE_CLI" ${cola}`,
    "con la salida a una tubería": `node "$LORE_CLI" ${cola} 2>&1 | tail -3`,
  };
  for (const [forma, comando] of Object.entries(entiende)) assert.equal(sirve(cliA, comando), B, `${forma}: ${comando}`);
  // Lo demás vale igual que con el programa escrito: otro subcomando no es la CLI de operaciones, y mirar no decide.
  assert.equal(sirve(cliA, 'node "$LORE_CLI" mycelium bodies --tree .'), A, "otro subcomando de la entrada local");
  assert.equal(sirve(cliA, 'node "$env:LORE_CLI" mycelium bodies --tree .'), A, "y en PowerShell");
  assert.equal(sirve(cliA, `node "$LORE_CLI" operation status --root . --id ${B}`), A, "un comando que solo mira no decide");
  // Y lo que no entiende, no lo adivina.
  const noEntiende = {
    "otra variable sin asignar": `node "$OTRA_CLI" ${cola}`,
    "otra variable de entorno de PowerShell": `node "$env:OTRA_CLI" ${cola}`,
    "un nombre que solo empieza igual": `node "$LORE_CLI_VIEJA" ${cola}`,
    "un nombre que solo termina igual": `node "$MI_LORE_CLI" ${cola}`,
    "la variable con algo pegado": `node "$LORE_CLI.bak" ${cola}`,
    "entre comillas simples no es una variable": `node '$LORE_CLI' ${cola}`,
    "tampoco en PowerShell": `node '$env:LORE_CLI' ${cola}`,
    "asignada en el comando a otro programa": `LORE_CLI=scripts/otra.mjs; node "$LORE_CLI" ${cola}`,
    "asignada dos veces": `LORE_CLI=a/lore-cli.mjs; LORE_CLI=b/lore-cli.mjs; node "$LORE_CLI" ${cola}`,
    "PowerShell, asignada a otro programa": `$env:LORE_CLI = "C:/x/otra.mjs"; node "$env:LORE_CLI" ${cola}`,
    "PowerShell, asignada dos veces": `$env:LORE_CLI = "a/lore-cli.mjs"; $env:LORE_CLI = "b/lore-cli.mjs"; node "$env:LORE_CLI" ${cola}`,
    "PowerShell, asignada con una sustitución": `$env:LORE_CLI = $(Join-Path $HOME x); node "$env:LORE_CLI" ${cola}`,
    "otra variable de PowerShell asignada": `$CLI = "C:/x/lore-cli.mjs"; node $CLI ${cola}`,
    "sin --root": `node "$LORE_CLI" operation receive --id ${B}`,
    "otro --root": `node "$LORE_CLI" operation receive --root ../otro-arbol --id ${B}`,
    "encadenado": `cd . && node "$LORE_CLI" ${cola}`,
    "otro programa delante": `npx "$LORE_CLI" ${cola}`,
  };
  for (const [forma, comando] of Object.entries(noEntiende)) {
    const r = servidaPor(root, cliA, comando);
    assert.equal(r.operation, null, `${forma}: ${comando}`);
    assert.equal(r.deliver, "", "sin saber, no entrega ninguna hoja");
  }
  // Un texto que solo cita la orden no cuenta.
  assert.equal(sirve(cliA, `echo node "$LORE_CLI" ${cola}`), A);
});

// Tarea 10 del tramo A. OpenCode 2.1.4 le dice su sesión a los comandos de shell (medido el 2026-12-23): OPENCODE=1 y
// OPENCODE_SESSION_ID, el mismo identificador que recibe el plugin. Una CLI corrida dentro de un OpenCode que se lanzó desde Claude
// Code hereda además CLAUDE_CODE_SESSION_ID: si la tomara, movería la marca de la sesión de Claude Code que lo lanzó.
test("la sesión del host: en OpenCode es OPENCODE_SESSION_ID, y una CLAUDE_CODE_SESSION_ID heredada se ignora", () => {
  assert.deepEqual(SESSION_ENV, ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID"]);
  assert.equal(sessionIdFromEnv({}), null);
  assert.equal(sessionIdFromEnv({ CLAUDE_CODE_SESSION_ID: "de-claude" }), "de-claude");
  assert.equal(sessionIdFromEnv({ OPENCODE: "1", OPENCODE_SESSION_ID: "ses_abc", CLAUDE_CODE_SESSION_ID: "de-claude" }), "ses_abc", "dentro de OpenCode manda su sesión");
  assert.equal(sessionIdFromEnv({ OPENCODE: "1", OPENCODE_SESSION_ID: " ses_abc " }), "ses_abc");
  assert.equal(sessionIdFromEnv({ OPENCODE: "1", CLAUDE_CODE_SESSION_ID: "de-claude" }), null, "dentro de OpenCode sin su sesión no se toma la heredada");
  assert.equal(sessionIdFromEnv({ OPENCODE: "1", OPENCODE_SESSION_ID: "   ", CLAUDE_CODE_SESSION_ID: "de-claude" }), null, "ni con la suya en blanco");
  assert.equal(sessionIdFromEnv({ OPENCODE_SESSION_ID: "ses_abc" }), "ses_abc", "sin OPENCODE=1 la variable vale igual si es la única");
  assert.equal(sessionIdFromEnv({ OPENCODE: "0", OPENCODE_SESSION_ID: "ses_abc", CLAUDE_CODE_SESSION_ID: "de-claude" }), "de-claude", "sin OPENCODE=1 el orden es el de SESSION_ENV");
});

test("enmienda 3, punto 4: el respaldo cuenta solo el último comando de la CLI que entiende entero; ante una forma que no entiende, no sabe", (t) => {
  const { root, ids: [A, B] } = dosOperaciones(t);
  const raiz = root.replaceAll("\\", "/");
  const cliA = `node scripts/lore-plugin.mjs operation observe --root . --id ${A}`;
  const cliB = `node scripts/lore-plugin.mjs operation observe --root . --id ${B}`;
  const K = "K=C:/kit/2.6.2/scripts/lore-plugin.mjs";
  // Cada forma va después de un comando entendido sobre A: antes el respaldo respondía A (o B, sin que hubiera corrido); ahora no sabe.
  const noEntiende = {
    "continuación con barra invertida": `node scripts/lore-plugin.mjs operation observe \\\n  --root . --id ${B}`,
    "timeout delante": `timeout 30 ${cliB}`,
    "env delante": `env X=1 ${cliB}`,
    "entre paréntesis": `(cd . ; ${cliB})`,
    "npx": `npx lore-plugin operation observe --root . --id ${B}`,
    "bash -c": `bash -c '${cliB}'`,
    "PowerShell con variable": `$O = "${B}"\nnode scripts/lore-plugin.mjs operation observe --root . --id $O`,
    "PowerShell, continuación con acento grave": `node scripts/lore-plugin.mjs operation observe \`\n  --root . --id ${B}`,
    "xargs": `echo ${B} | xargs node scripts/lore-plugin.mjs operation observe --root . --id`,
    "resultado guardado en variable": `R=$(${cliB}); echo "$R"`,
    "comillas invertidas": `echo \`${cliB}\``,
    "sustitución dentro de un echo": `${K}; echo "estado: $(node $K operation observe --root . --id ${B})"`,
    "export después de asignar": `O=${A}; export O=${B}; node scripts/lore-plugin.mjs operation observe --root . --id $O`,
    "reasignada dentro de un if": `O=${A}; if true; then O=${B}; fi; node scripts/lore-plugin.mjs operation observe --root . --id $O`,
    "variable de un for": `O=${A}; for O in ${B}; do node scripts/lore-plugin.mjs operation observe --root . --id $O; done`,
    "read": `O=${A}; read O <<< ${B}; node scripts/lore-plugin.mjs operation observe --root . --id $O`,
    "declare": `O=${A}; declare O=${B}; node scripts/lore-plugin.mjs operation observe --root . --id $O`,
    "rama que no corre": `false && ${cliB}`,
    "if false": `if false; then ${cliB}; fi`,
    "función de shell": `f() { node scripts/lore-plugin.mjs operation observe --root . --id "$1"; }; f ${B}`,
    "otro --root": `node scripts/lore-plugin.mjs operation observe --root ../otro-arbol --id ${B}`,
    "sin --root": `node scripts/lore-plugin.mjs operation observe --id ${B}`,
    "--help": `node scripts/lore-plugin.mjs operation observe --help --root . --id ${B}`,
    "node --check": `node --check scripts/operation-cli.mjs --root . --id ${B}`,
    "node -e con el nombre de la CLI": `node -e "console.log('scripts/lore-plugin.mjs operation observe --id ${B}')"`,
    "el --id de una operación que no está abierta": `node scripts/lore-plugin.mjs operation observe --root . --id op-que-no-esta-abierta`,
    "tras un cd a otra carpeta": `cd ..; ${cliB}`,
    "el --id dentro de una variable que el comando no asigna": "node scripts/lore-plugin.mjs operation observe $O",
    "una variable sin asignar en la carga": `node scripts/lore-plugin.mjs operation receive --root . --id ${B} --json "$CARGA"`,
  };
  for (const [forma, comando] of Object.entries(noEntiende)) {
    const r = servidaPor(root, cliA, comando);
    assert.equal(r.operation, null, `${forma}: ${comando}`);
    assert.equal(r.servedBy, null);
    assert.equal(r.deliver, "", "sin saber, no entrega ninguna hoja");
  }
  // Lo que sí entiende entero, y decide.
  const entiende = {
    "la forma del coordinador": `${K}; O="--root . --id ${B}"; node $K operation observe $O`,
    "con la salida a una tubería": `${cliB} 2>&1 | tail -3`,
    "time delante": `time ${cliB}`,
    "raíz absoluta": `node scripts/lore-plugin.mjs operation observe --root "${raiz}" --id ${B}`,
    "--root=valor": `node scripts/lore-plugin.mjs operation observe --root=${raiz} --id ${B}`,
    "tras un cd al mismo árbol": `cd "${raiz}"; ${cliB}`,
    "tras un comando que nada tiene que ver": `git status; ls -la\n${cliB}`,
    "una comilla simple cerrada tras una barra invertida": `echo 'a\\'; ${cliB}`,
  };
  for (const [forma, comando] of Object.entries(entiende)) assert.equal(servidaPor(root, cliA, comando).operation, B, `${forma}: ${comando}`);
  // Un comando posterior que no nombra la CLI no cambia nada; uno que solo la cita, tampoco.
  assert.equal(servidaPor(root, cliB, "git status && ls", `cat <<EOF  \ntexto\nEOF  \n${cliA}`).operation, B, "un heredoc cuyo cierre lleva espacios no se cierra: lo que sigue es su cuerpo");
  // Sin el cwd de la entrada no se sabe a qué carpeta apunta un --root relativo: no decide. Con raíz absoluta, sí.
  const sinCwd = (comando) => buildReopen({ root, host: "claude", capacityBytes: 0, entries: [corrio(comando), LIMITE], boundary: 1 }).operation;
  assert.equal(sinCwd(cliB), null);
  assert.equal(sinCwd(`node scripts/lore-plugin.mjs operation observe --root "${raiz}" --id ${B}`), B);
});

// RC2, R2.3: donde la hoja no se entrega (Codex, o una que no cabe) se lee el archivo guardado, que no dice si su paso quedó atrás.
test("si la operación se movió después de escrito el paso, la reapertura lo avisa también cuando la hoja no se entrega", async (t) => {
  const { root, id } = arbol(t);
  writeSheet(root, id, { pasoEnCurso: "tarea 5" }, { now: new Date("2020-01-01T00:00:00Z") });
  for (const capacityBytes of [0, 65536]) assert.doesNotMatch(buildReopen({ root, host: "codex", capacityBytes }).notices.join(" "), /puede haber quedado atrás/);
  const estado = loadOperationStateSync(root, id);
  await saveOperationState(root, { ...estado, tasks: [...(estado.tasks ?? []), { id: "t90", role: "worker", state: "received", moved_at: "2026-12-24T11:00:00.000Z" }] });
  for (const capacityBytes of [0, 65536]) {
    const dicho = buildReopen({ root, host: "codex", capacityBytes }).notices.join(" ");
    assert.match(dicho, /El paso en curso de la hoja se escribió el 2020-01-01T00:00:00Z y desde entonces cambió 1 tarea \(la última, t90: received\)/, dicho);
  }
});
