// La hoja de la operación (2.6.2, tramo A; criterios A-06 y A-16). Cada prueba arma su árbol temporal con una operación creada por la
// CLI. El árbol por defecto ya migró (las operaciones viven en OPERACIONES.md); el caso sin migrar se prueba aparte.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { estadoAFases } from "./operation-cli-fixture.mjs";
import { loadOperationStateSync, operationsFileOf } from "../skills/vespi/core/operation-state.mjs";
import { MARKER_RESERVE_BYTES, READ_LIMIT_BYTES, SHEET_LIMIT_BYTES, archiveSheet, readSheet, renderSheet, resolveCriterion, sheetCommand, sheetPath, writeSheet } from "../skills/vespi/core/operation-sheet.mjs";

// Dentro de Claude Code o de OpenCode la CLI anota qué operación sirve la sesión: las pruebas no dejan marcas a nombre de la sesión
// que las corre, ni dependen de en qué host se lanzó la suite.
for (const nombre of ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "OPENCODE"]) delete process.env[nombre];

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "lore-plugin.mjs");

function cli(args) {
  const r = spawnSync(process.execPath, [CLI, "operation", ...args], { encoding: "utf8" });
  const line = r.stdout.trim().split(/\r?\n/).filter(Boolean).pop();
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(line);
}

// Un área con una ley numerada y, dentro, un proyecto con su operación. `root` es el proyecto.
function arbol(t, { migrar = true } = {}) {
  const area = mkdtempSync(join(tmpdir(), "vespi-hoja-"));
  t.after(() => rmSync(area, { recursive: true, force: true }));
  const root = join(area, "proyectos", "proyecto");
  mkdirSync(join(root, "lore"), { recursive: true });
  mkdirSync(join(area, "lore"), { recursive: true });
  writeFileSync(join(area, "lore", "principios.md"), [
    "# Principios del área", "",
    "## 4. Otra ley", "", "Texto de la cuatro.", "",
    "```md", "## 49. Ejemplo dentro de un bloque de código, que no es un encabezado", "```", "",
    "## 49. La revisión es triaje", "", "Cuerpo de la ley.", "", "### Detalle", "", "Sigue dentro de la 49.", "",
    "## 50. La siguiente", "", "Fuera.", "",
  ].join("\n"));
  writeFileSync(join(root, "lore", "principios.md"), "# Principios\n\n## Una ley\n\nCuerpo de la ley del proyecto.\n\n## Una ley más larga\n\nEmpieza igual.\n\n## Otra ley\n\nOtro cuerpo.\n");
  writeFileSync(join(root, "lore", "grande.md"), `## A\n\n${"a".repeat(4000)}\n\n## B\n\n${"b".repeat(4000)}\n`);
  // El mismo encabezado dos veces: una en forma compuesta (NFC) y otra con la tilde como marca aparte (NFD).
  writeFileSync(join(root, "lore", "repetido.md"), `## Revisión\n\nPrimera.\n\n## Otra cosa\n\nMedio.\n\n## ${"Revisión".normalize("NFD")}\n\nSegunda.\n\n## Revisión de cierre\n\nTercera.\n`);
  const id = cli(["hold", "--root", root, "--json", JSON.stringify({ goal: "Probar la hoja", intent: "Probar la hoja", owner: "coordinador", authority: { spend: [] }, scope: "solo el árbol temporal", expected_effect: { kind: "none" }, done: "hoja escrita y leída", roles: ["worker", "advisor", "verifier"], verifier: "coordinador" })]).id;
  cli(["authorize", "--root", root, "--id", id, "--json", JSON.stringify({ by: "Andres", words: "Corre la prueba de la hoja" })]);
  // Desde la 2.6.2 la operación ya nace en OPERACIONES.md; el árbol sin migrar es el de una versión anterior, con el estado en FASES.md.
  if (!migrar) estadoAFases(root);
  return { area, root, id };
}

const campos = {
  meta: "Dejar lista la primera RC local",
  quienJuega: "Coordina Fable; construye un trabajador; revisa otro en sesión nueva",
  donde: { acuerdo: "specs/acuerdo.md", plan: "specs/plan.md" },
  criterio: ["lore/principios.md#Una ley"],
  pasoEnCurso: "tarea 5, pruebas en rojo",
};

test("escribe y lee una hoja válida, y la rinde con el marcador derivado del estado", (t) => {
  const { root, id } = arbol(t);
  assert.equal(basename(operationsFileOf(root)), "OPERACIONES.md");
  const { path, bytes, criterion } = writeSheet(root, id, campos);
  assert.ok(bytes <= SHEET_LIMIT_BYTES);
  assert.equal(path, sheetPath(root, id));
  assert.equal(path, join(root, `HOJA-${id}.md`));
  assert.equal(bytes, readFileSync(path).length);
  assert.equal(criterion.length, 1);
  assert.equal(criterion[0].pointer, "lore/principios.md#Una ley");
  assert.ok(criterion[0].bytes > 0 && criterion[0].bytes <= READ_LIMIT_BYTES);
  assert.deepEqual(readSheet(root, id).fields, campos);
  assert.doesNotMatch(readFileSync(path, "utf8"), /Marcador/, "el marcador no se guarda");
  const texto = renderSheet(root, id, loadOperationStateSync(root, id));
  assert.match(texto, /Marcador/); assert.match(texto, /authorized|prepared/); assert.match(texto, new RegExp(campos.meta));
  assert.match(texto, /tarea 5, pruebas en rojo/);
  assert.match(texto, /siguiente: plan/);
});

test("rechaza una hoja que excede el tope", (t) => {
  const { root, id } = arbol(t);
  assert.throws(() => writeSheet(root, id, { ...campos, meta: "x".repeat(7000) }), /excede/);
  assert.equal(existsSync(sheetPath(root, id)), false, "una hoja rechazada no se escribe");
  assert.equal(readSheet(root, id), null);
  assert.throws(() => writeSheet(root, "op-no-existe", campos), /op-no-existe/);
});

test("rechaza un puntero que no resuelve, nombrándolo", (t) => {
  const { root, id } = arbol(t);
  assert.throws(() => writeSheet(root, id, { ...campos, criterio: ["lore/principios.md#No existe"] }), /No existe/);
  assert.throws(() => writeSheet(root, id, { ...campos, criterio: ["lore/ausente.md#Una ley"] }), /lore\/ausente\.md#Una ley/);
  assert.throws(() => writeSheet(root, id, { ...campos, criterio: ["lore/principios.md"] }), /lore\/principios\.md/);
  assert.equal(existsSync(sheetPath(root, id)), false);
});

test("resuelve un puntero a una ley del área madre, fuera de la raíz", (t) => {
  const { area, root: proyecto } = arbol(t);
  const seccion = resolveCriterion(proyecto, "../../lore/principios.md#49");
  assert.equal(seccion.heading.startsWith("49"), true);
  assert.equal(seccion.file, join(area, "lore", "principios.md"));
  // Del encabezado hasta el siguiente del mismo nivel o superior: incluye el «### Detalle» y deja fuera la 50. El «4» no alcanza a la 49.
  const lineas = readFileSync(seccion.file, "utf8").split("\n");
  assert.equal(lineas[seccion.startLine - 1], "## 49. La revisión es triaje");
  assert.equal(lineas[seccion.endLine], "## 50. La siguiente");
  assert.equal(seccion.bytes, Buffer.byteLength(lineas.slice(seccion.startLine - 1, seccion.endLine).join("\n")));
  assert.equal(resolveCriterion(proyecto, "../../lore/principios.md#4").heading, "4. Otra ley");
});

test("rechaza por ambiguo un encabezado repetido, también con tildes", (t) => {
  const { root } = arbol(t);
  assert.throws(() => resolveCriterion(root, "lore/repetido.md#Revisión"), /ambigu/);
  assert.throws(() => resolveCriterion(root, "lore/repetido.md#Revision"), /ambigu/);
  assert.equal(resolveCriterion(root, "lore/repetido.md#Revisión de cierre").heading, "Revisión de cierre");
  // Un encabezado que coincide entero gana sobre otro que solo empieza igual: si no, «Una ley» no se podría señalar nunca.
  assert.equal(resolveCriterion(root, "lore/principios.md#Una ley").heading, "Una ley");
  assert.throws(() => resolveCriterion(root, "lore/principios.md#Una"), /ambigu/);
});

test("funciona igual en un árbol sin migrar, con las operaciones dentro de FASES.md", (t) => {
  const { root: sinMigrar, id } = arbol(t, { migrar: false });
  assert.equal(basename(operationsFileOf(sinMigrar)), "FASES.md");
  writeSheet(sinMigrar, id, campos);
  assert.match(renderSheet(sinMigrar, id, loadOperationStateSync(sinMigrar, id)), /Marcador[\s\S]*(authorized|prepared)/);
});

test("una hoja con CRLF o BOM se lee y mide igual", (t) => {
  const { root, id } = arbol(t);
  const { path, bytes } = writeSheet(root, id, campos);
  writeFileSync(path, `\uFEFF${readFileSync(path, "utf8").replace(/\n/g, "\r\n")}`);
  assert.ok(readFileSync(path).length > bytes);
  assert.equal(readSheet(root, id).fields.meta, campos.meta);
  assert.deepEqual(readSheet(root, id).fields, campos);
  assert.equal(readSheet(root, id).bytes, bytes);
});

test("una hoja editada por fuera que excede el tope se informa como dañada", (t) => {
  const { root, id } = arbol(t);
  const { path } = writeSheet(root, id, campos);
  const buena = readFileSync(path, "utf8");
  writeFileSync(path, `${buena}\n${"Texto agregado a mano. ".repeat(400)}\n`);
  assert.ok(readFileSync(path).length > 9000);
  assert.equal(readSheet(root, id).damaged, true);
  assert.match(readSheet(root, id).reason, /6144/);
  assert.throws(() => renderSheet(root, id, loadOperationStateSync(root, id)), /dañada/);
  // Tampoco se cae en silencio una hoja a la que le quitaron un encabezado fijo.
  writeFileSync(path, buena.replace("## Quién juega", "## Quien corre"));
  assert.equal(readSheet(root, id).damaged, true);
  assert.match(readSheet(root, id).reason, /Quién juega/);
});

test("archiva la hoja en FASES-archivo, junto al archivo de operaciones", (t) => {
  const { root, id } = arbol(t);
  assert.equal(archiveSheet(root, id), null);
  const { path } = writeSheet(root, id, campos);
  const texto = readFileSync(path, "utf8");
  const destino = archiveSheet(root, id);
  assert.equal(destino, join(root, "FASES-archivo", `HOJA-${id}.md`));
  assert.equal(existsSync(path), false);
  assert.equal(readFileSync(destino, "utf8"), texto);
  assert.equal(readSheet(root, id), null);
});

// ---- Enmienda 1 de la spec (2026-12-22) y revisiones t20 y t23 ----

const bytesOf = (text) => Buffer.byteLength(text, "utf8");
const parrafo = (letra, n) => Array.from({ length: n }, (_, i) => `${letra}${i} ${letra.repeat(190)}`).join("\n");
// Una ley de unos 12 KB con dos subtítulos, y otra corta después.
const LARGA = `# Largo\n\n## Ley larga\n\n${parrafo("a", 30)}\n\n### Primer pedazo\n\n${parrafo("b", 10)}\n\n### Segundo pedazo\n\n${parrafo("c", 20)}\n\n## Después\n\nFin.\n`;

test("acepta un criterio de más de 6 KB, dice cuánto pesa cada sección y en cuántas lecturas se exigiría", (t) => {
  const { root, id } = arbol(t);
  writeFileSync(join(root, "lore", "larga.md"), LARGA);
  const dos = writeSheet(root, id, { ...campos, criterio: ["lore/grande.md#A", "lore/grande.md#B"] });
  assert.deepEqual(dos.criterion.map((each) => each.pointer), ["lore/grande.md#A", "lore/grande.md#B"]);
  assert.ok(dos.criterion.reduce((suma, each) => suma + each.bytes, 0) > 6144, "el caso: el conjunto pasa de 6 KB");
  assert.equal(dos.criterion[0].bytes, bytesOf(`## A\n\n${"a".repeat(4000)}\n`));
  assert.deepEqual(readSheet(root, id).fields.criterio, ["lore/grande.md#A", "lore/grande.md#B"], "la hoja quedó escrita");
  // Una sola sección que no cabe en una lectura: se acepta, y el comando dice sus tramos.
  const larga = writeSheet(root, id, { ...campos, criterio: ["lore/larga.md#Ley larga"] });
  const [seccion] = larga.criterion;
  assert.ok(seccion.bytes > 6144);
  assert.ok(seccion.reads.length >= 2, "más de una lectura");
  const lineas = LARGA.split("\n");
  assert.equal(seccion.reads[0].startLine, seccion.startLine);
  assert.equal(seccion.reads.at(-1).endLine, seccion.endLine);
  seccion.reads.forEach((tramo, n) => {
    if (n > 0) assert.equal(tramo.startLine, seccion.reads[n - 1].endLine + 1, "los tramos son contiguos");
    assert.ok(bytesOf(`${lineas.slice(tramo.startLine - 1, tramo.endLine).join("\n")}\n`) <= READ_LIMIT_BYTES, "cada tramo cabe en una lectura");
  });
  assert.match(larga.notes.join(" "), /lore\/larga\.md#Ley larga/);
  assert.match(larga.notes.join(" "), new RegExp(`${seccion.bytes} bytes`));
  // La recomendación de uso: no es un rechazo, y una ley con subtítulos se puede apuntar por uno de ellos.
  assert.match(larga.notes.join(" "), /2 subtítulos/);
  assert.match(larga.notes.join(" "), /apunta/);
  const pedazo = writeSheet(root, id, { ...campos, criterio: ["lore/larga.md#Primer pedazo"] });
  assert.ok(pedazo.criterion[0].bytes < 3000 && pedazo.criterion[0].reads.length === 1);
  assert.deepEqual(pedazo.notes, [], "una sección que cabe en una lectura no lleva nota");
});

test("al escribir, la hoja rendida no pasa de 6.144 menos la reserva del marcador, y el comando dice cuánto margen queda", (t) => {
  // Antes (enmienda 1): «en el borde exacto, rendida, se acepta» con 6.144, y una hoja cuyo marcador crecía después «no se rinde a
  // medias»: lanzaba por dañada. Enmienda 2, punto 3: se escribe con 512 bytes de reserva y, si el marcador crece, se rinde igual.
  const { root, id } = arbol(t);
  const tope = SHEET_LIMIT_BYTES - MARKER_RESERVE_BYTES;
  assert.equal(MARKER_RESERVE_BYTES, 512);
  const base = writeSheet(root, id, campos);
  const artefacto = loadOperationStateSync(root, id);
  assert.equal(base.renderedBytes, bytesOf(renderSheet(root, id, artefacto)));
  assert.ok(base.renderedBytes > base.bytes, "el marcador pesa más que el paso en curso guardado");
  assert.equal(base.marginBytes, tope - base.renderedBytes);
  assert.match(base.margin, new RegExp(`${base.marginBytes} bytes[\\s\\S]*${tope}[\\s\\S]*512[\\s\\S]*marcador`));
  // Un byte sobre el tope de escritura se rechaza, diciendo el tope y la reserva, y la hoja anterior queda como estaba.
  const pasada = "m".repeat(campos.meta.length + (tope - base.renderedBytes) + 1);
  assert.throws(() => writeSheet(root, id, { ...campos, meta: pasada }), new RegExp(`rendida[\\s\\S]*${tope + 1} bytes[\\s\\S]*${tope}[\\s\\S]*512`));
  assert.equal(readSheet(root, id).fields.meta, campos.meta);
  // En el borde exacto se acepta, con margen cero.
  const justa = "m".repeat(campos.meta.length + (tope - base.renderedBytes));
  const enElBorde = writeSheet(root, id, { ...campos, meta: justa });
  assert.equal(enElBorde.renderedBytes, tope);
  assert.equal(enElBorde.marginBytes, 0);
  // El tope es en bytes, no en caracteres.
  assert.throws(() => writeSheet(root, id, { ...campos, meta: "ñ".repeat(2900) }), /excede/);
  // La hoja no se daña sola: con el marcador más largo posible en la reserva, y también si la pasa, se rinde entera.
  const tarea = (n, state) => ({ id: `t${n}`, role: "worker", state });
  const diezEstados = ["proposed", "ready", "running", "blocked", "received", "reviewed", "verified", "integrated", "failed", "cancelled"].map((state, n) => tarea(n, state));
  const crecida = renderSheet(root, id, { ...artefacto, state: "requires_decision", tasks: diezEstados, archived_tasks: { count: 1234 } });
  assert.ok(bytesOf(crecida) > tope && bytesOf(crecida) <= SHEET_LIMIT_BYTES, `diez estados y archivadas caben en la reserva: ${bytesOf(crecida) - tope} de 512`);
  const enorme = renderSheet(root, id, { ...artefacto, tasks: Array.from({ length: 80 }, (_, n) => tarea(n, `estado-inventado-${n}`)) });
  assert.ok(bytesOf(enorme) > SHEET_LIMIT_BYTES, "el caso: el marcador pasó de la reserva");
  assert.match(enorme, /estado-inventado-79 1$/m, "y se rinde entera, sin cortar");
});

test("una sección termina en el siguiente encabezado del mismo nivel o de uno superior", (t) => {
  const { root } = arbol(t);
  writeFileSync(join(root, "lore", "niveles.md"), "## A\n\na\n\n### Detalle\n\nd\n\n# Otro título\n\nx\n");
  assert.equal(resolveCriterion(root, "lore/niveles.md#Detalle").endLine, 8);
  assert.equal(resolveCriterion(root, "lore/niveles.md#A").endLine, 8);
  assert.equal(resolveCriterion(root, "lore/niveles.md#A").startLine, 1);
});

test("un archivo de criterio con CRLF y BOM resuelve igual que en LF", (t) => {
  const { root } = arbol(t);
  const texto = "## Primera\n\nuno\n\n## Segunda\n\ndos\n";
  writeFileSync(join(root, "lore", "lf.md"), texto);
  writeFileSync(join(root, "lore", "crlf.md"), `\uFEFF${texto.replace(/\n/g, "\r\n")}`);
  for (const cual of ["Primera", "Segunda"]) {
    const { file: _a, pointer: _b, ...lf } = resolveCriterion(root, `lore/lf.md#${cual}`);
    const { file: _c, pointer: _d, ...crlf } = resolveCriterion(root, `lore/crlf.md#${cual}`);
    assert.deepEqual(crlf, lf);
  }
  assert.equal(resolveCriterion(root, "lore/crlf.md#Primera").startLine, 1, "el primer encabezado tras el BOM resuelve");
});

test("la última sección de un archivo termina en su última línea real", (t) => {
  const { root } = arbol(t);
  const siete = "# T\n\n## Uno\n\nx\n\n## Final\n";
  writeFileSync(join(root, "lore", "con-salto.md"), `${siete}`);
  writeFileSync(join(root, "lore", "sin-salto.md"), siete.trimEnd());
  assert.equal(siete.trimEnd().split("\n").length, 7);
  assert.equal(resolveCriterion(root, "lore/con-salto.md#Final").endLine, 7);
  assert.equal(resolveCriterion(root, "lore/sin-salto.md#Final").endLine, 7);
  assert.equal(resolveCriterion(root, "lore/con-salto.md#Final").bytes, resolveCriterion(root, "lore/sin-salto.md#Final").bytes);
});

test("una cerca solo se cierra con otra del mismo carácter, igual o más larga y sin texto", (t) => {
  const { root } = arbol(t);
  writeFileSync(join(root, "lore", "cercas.md"), [
    "## Real", "", "````md", "```", "## Falso de adentro", "```", "````", "", "Sigue en Real.", "",
    "```js", "```js", "## Otro falso", "```", "", "Todavía en Real.", "",
    "## Siguiente", "", "Fuera.", "",
  ].join("\n"));
  const real = resolveCriterion(root, "lore/cercas.md#Real");
  assert.equal(real.startLine, 1);
  assert.equal(real.endLine, 17, "la sección llega hasta el encabezado de verdad, no hasta el falso");
  assert.throws(() => resolveCriterion(root, "lore/cercas.md#Falso de adentro"), /no resuelve/);
  assert.throws(() => resolveCriterion(root, "lore/cercas.md#Otro falso"), /no resuelve/);
});

test("un puntero es una ruta relativa a un .md, y los mensajes de error no copian el archivo", (t) => {
  const { root, id } = arbol(t);
  writeFileSync(join(root, ".env"), "# SECRET_KEY=abc123\n# SECRET_KEY=zzz999\n");
  assert.throws(() => resolveCriterion(root, ".env#SECRET_KEY"), (error) => /\.md/.test(error.message) && !/abc123|zzz999/.test(error.message));
  const absoluto = `${join(root, "lore", "principios.md")}#Una ley`;
  assert.throws(() => resolveCriterion(root, absoluto), /relativa/);
  assert.throws(() => resolveCriterion(root, "/lore/principios.md#Una ley"), /relativa/);
  assert.throws(() => writeSheet(root, id, { ...campos, criterio: [absoluto] }), /relativa/);
  assert.equal(existsSync(sheetPath(root, id)), false);
  // La ruta relativa con barra invertida y la que sale de la raíz siguen valiendo.
  assert.equal(resolveCriterion(root, "lore\\principios.md#Una ley").heading, "Una ley");
  assert.equal(resolveCriterion(root, "../../lore/principios.md#49").heading.startsWith("49"), true);
  // La ambigüedad se informa con números de línea, sin el texto de los encabezados.
  assert.throws(() => resolveCriterion(root, "lore/principios.md#Una"), (error) => /ambigu/.test(error.message) && /líneas 3, 7/.test(error.message) && !/más larga/.test(error.message));
  // Comparar sin mayúsculas.
  assert.equal(resolveCriterion(root, "lore/principios.md#una LEY").heading, "Una ley");
});

test("lo que la hoja no admite se rechaza al escribir, sin tocar el disco", (t) => {
  const { root, id } = arbol(t);
  assert.throws(() => writeSheet(root, id, { ...campos, marcador: "x" }), /marcador/);
  assert.throws(() => writeSheet(root, id, { ...campos, donde: { repo: "x" } }), /repo/);
  assert.throws(() => writeSheet(root, id, { ...campos, meta: "a\n## Dónde\nb" }), /encabezado/);
  assert.throws(() => writeSheet(root, id, { ...campos, pasoEnCurso: "linea uno\nlinea dos" }), /pasoEnCurso en una sola línea/);
  assert.throws(() => writeSheet(root, id, { ...campos, criterio: ["lore/principios.md#Una\nley"] }), /una sola línea/);
  assert.equal(existsSync(sheetPath(root, id)), false);
  writeSheet(root, id, { ...campos, criterio: ["  lore/principios.md#Una ley  "] });
  assert.deepEqual(readSheet(root, id).fields.criterio, ["lore/principios.md#Una ley"], "el puntero se guarda recortado");
  assert.deepEqual(readdirSync(root).filter((name) => name.endsWith(".tmp")), [], "no queda un temporal junto a la hoja");
});

test("una hoja de una operación cerrada o cancelada no se escribe", (t) => {
  const { root, id } = arbol(t);
  const artefacto = loadOperationStateSync(root, id);
  for (const state of ["closed", "cancelled"]) assert.throws(() => writeSheet(root, id, campos, { artifact: { ...artefacto, state } }), /abierta/);
  assert.equal(existsSync(sheetPath(root, id)), false);
});

test("una hoja editada a mano con algo que el comando rechazaría se informa como dañada", (t) => {
  const { root, id } = arbol(t);
  const { path } = writeSheet(root, id, campos);
  const buena = readFileSync(path, "utf8");
  const danada = (texto, motivo) => {
    writeFileSync(path, texto);
    const leida = readSheet(root, id);
    assert.equal(leida.damaged, true, `debía informarse dañada: ${motivo}`);
    assert.match(leida.reason, motivo);
    assert.throws(() => renderSheet(root, id, loadOperationStateSync(root, id)), /dañada/);
  };
  danada(buena.replace("## Dónde", "## Notas\n\nUna sección de más.\n\n## Dónde"), /encabezado/);
  danada(`${buena}\n## Marcador\n\n- estado: closed\n`, /una sola línea|encabezado/);
  danada(buena.replace(campos.meta, ""), /meta/);
  danada(buena.replace(`# Hoja de la operación ${id}`, "# Hoja de la operación op-otra"), /título/);
  danada(buena.replace(`# Hoja de la operación ${id}\n`, `# Hoja de la operación ${id}\n\nTexto suelto antes de la meta.\n`), /antes de/);
  danada(buena.replace("tarea 5, pruebas en rojo", "tarea 5\nsegunda línea"), /una sola línea/);
  danada(buena.replace("- lore/principios.md#Una ley", `- ${join(root, "lore", "principios.md")}#Una ley`), /relativa/);
  danada(buena.replace("- lore/principios.md#Una ley", "- lore/principios.txt#Una ley"), /\.md/);
  danada(buena.replace("## Quién juega", "## Meta"), /2 veces/);
  const [antes, resto] = buena.split("## Meta");
  const [metaCuerpo, despues] = resto.split("## Quién juega");
  const [quienCuerpo, cola] = despues.split("## Dónde");
  danada(`${antes}## Quién juega${quienCuerpo}## Meta${metaCuerpo}## Dónde${cola}`, /fuera de orden/);
  danada(`${buena}${"ñ".repeat(3100)}\n`, /6144/);
  // Un motivo no copia el contenido de la hoja.
  writeFileSync(path, buena.replace("- lore/principios.md#Una ley", "contraseña: abc123"));
  assert.equal(readSheet(root, id).damaged, true);
  assert.doesNotMatch(readSheet(root, id).reason, /abc123/);
  // Y la hoja buena, con espacios al final de una línea, sigue leyéndose.
  writeFileSync(path, buena.replace("## Meta", "## Meta  "));
  assert.deepEqual(readSheet(root, id).fields, campos);
});

test("el marcador cuenta las tareas por estado y nombra las archivadas", (t) => {
  const { root, id } = arbol(t);
  writeSheet(root, id, campos);
  const artefacto = loadOperationStateSync(root, id);
  const tarea = (n, state) => ({ id: `t${n}`, role: "worker", state });
  const texto = renderSheet(root, id, { ...artefacto, tasks: [tarea(1, "proposed"), tarea(2, "proposed"), tarea(3, "received")], archived_tasks: { count: 3 } });
  assert.match(texto, /- tareas: proposed 2, received 1, archivadas 3$/m);
  assert.match(renderSheet(root, id, artefacto), /- tareas: ninguna$/m);
});

test("archivar no pisa una hoja archivada antes", (t) => {
  const { root, id } = arbol(t);
  const { path } = writeSheet(root, id, campos);
  const viva = readFileSync(path, "utf8");
  mkdirSync(join(root, "FASES-archivo"), { recursive: true });
  const archivada = join(root, "FASES-archivo", `HOJA-${id}.md`);
  writeFileSync(archivada, "la que ya estaba\n");
  assert.throws(() => archiveSheet(root, id), /no se pisa/);
  assert.equal(readFileSync(archivada, "utf8"), "la que ya estaba\n");
  assert.equal(readFileSync(path, "utf8"), viva);
});

// ---- Enmienda 2 de la spec (2026-12-22) y revisión t30 ----

test("un puntero numerado no se vuelve ambiguo por sus subtítulos: #49 no coincide con 49.1", (t) => {
  const { area, root } = arbol(t);
  const madre = join(area, "lore", "principios.md");
  writeFileSync(madre, readFileSync(madre, "utf8").replace("### Detalle", "### 49.1 Extensión\n\nAgregada después.\n\n### 49,2 Otra\n\nTambién.\n\n### Detalle"));
  const ley = resolveCriterion(root, "../../lore/principios.md#49");
  assert.equal(ley.heading, "49. La revisión es triaje");
  assert.equal(readFileSync(madre, "utf8").split("\n")[ley.endLine], "## 50. La siguiente", "la sección sigue entera, con sus subtítulos");
  assert.equal(resolveCriterion(root, "../../lore/principios.md#49.1").heading, "49.1 Extensión", "y el subtítulo se puede apuntar");
  // El punto que cierra el número sigue valiendo: «49.» seguido de texto es la ley 49.
  writeFileSync(join(root, "lore", "numeros.md"), "## 7. Siete\n\na\n\n## 7.5 Siete y medio\n\nb\n\n## 70. Setenta\n\nc\n");
  assert.equal(resolveCriterion(root, "lore/numeros.md#7").heading, "7. Siete");
  assert.equal(resolveCriterion(root, "lore/numeros.md#7.5").heading, "7.5 Siete y medio");
});

test("si los demás candidatos están dentro de la sección del primero, gana el de afuera; dos del mismo nivel siguen siendo ambiguos", (t) => {
  const { root } = arbol(t);
  writeFileSync(join(root, "lore", "anidado.md"), "## Cierre de una operación\n\nx\n\n### Cierre: adenda\n\ny\n\n#### Cierre, otra vez\n\nz\n\n## Después\n\nw\n");
  const afuera = resolveCriterion(root, "lore/anidado.md#Cierre");
  assert.equal(afuera.heading, "Cierre de una operación");
  assert.equal(afuera.endLine, 12);
  assert.equal(afuera.subheadings, 2);
  // Un candidato fuera de la sección del primero, aunque sea más profundo, sí es otra sección.
  writeFileSync(join(root, "lore", "anidado.md"), "## Cierre de una operación\n\nx\n\n## Después\n\n### Cierre: adenda\n\ny\n");
  assert.throws(() => resolveCriterion(root, "lore/anidado.md#Cierre"), (error) => /ambigu/.test(error.message) && error.code === "AMBIGUOUS");
  assert.throws(() => resolveCriterion(root, "lore/principios.md#Una"), (error) => error.code === "AMBIGUOUS");
  assert.throws(() => resolveCriterion(root, "lore/principios.md#No existe"), (error) => error.code === "UNRESOLVED");
});

test("un tramo que pesa justo una lectura no se parte, y el siguiente empieza en la línea que sigue", (t) => {
  const { root } = arbol(t);
  // El encabezado y su línea en blanco pesan 6 bytes con sus saltos; cinco líneas completan 6.144 justos.
  const lineas = ["## T", "", ...Array.from({ length: 5 }, (_, n) => String(n).repeat(n === 0 ? 1229 : 1226)), "cola de la sección"];
  writeFileSync(join(root, "lore", "justo.md"), `${lineas.join("\n")}\n`);
  assert.equal(bytesOf(`${lineas.slice(0, 7).join("\n")}\n`), READ_LIMIT_BYTES, "el caso: las siete primeras líneas pesan 6.144 con sus saltos");
  assert.deepEqual(resolveCriterion(root, "lore/justo.md#T").reads, [{ startLine: 1, endLine: 7, bytes: 6144 }, { startLine: 8, endLine: 8, bytes: 20 }]);
});

test("el marcador nombra el paso siguiente según el estado de la operación", (t) => {
  const { root, id } = arbol(t);
  // Sin hoja, el error trae el comando para crearla con la raíz puesta: se puede copiar. Antes (t27): `lore-plugin operation sheet --root
  // "…"`. Ahora (revisión 3, hallazgo 9): la CLI como la enseña la skill, `node "<kit>/scripts/operation-cli.mjs" sheet --root "…"`.
  const kit = resolve(dirname(fileURLToPath(import.meta.url)), "..").replaceAll("\\", "/");
  assert.equal(sheetCommand(root), `node "${kit}/scripts/operation-cli.mjs" sheet --root "${resolve(root).replaceAll("\\", "/")}"`);
  assert.throws(() => renderSheet(root, id, loadOperationStateSync(root, id)), (error) => error.message.includes(`${sheetCommand(root)} --id ${id}`) && !error.message.includes("<dir>") && !error.message.includes("lore-plugin operation"));
  writeSheet(root, id, campos);
  const artefacto = loadOperationStateSync(root, id);
  assert.match(renderSheet(root, id, { ...artefacto, state: "paused" }), /^- siguiente: resume$/m);
  assert.match(renderSheet(root, id, { ...artefacto, state: "prepared" }), /^- siguiente: authorize$/m);
  assert.match(renderSheet(root, id, artefacto), /^- siguiente: plan$/m);
});

test("una línea de prosa que empieza con tres acentos y sigue con más acentos no abre una cerca", (t) => {
  const { root } = arbol(t);
  writeFileSync(join(root, "lore", "prosa.md"), "## Primera\n\n```código``` y sigue la frase.\n\n## Segunda\n\ndos\n");
  assert.equal(resolveCriterion(root, "lore/prosa.md#Primera").endLine, 4);
  assert.equal(resolveCriterion(root, "lore/prosa.md#Segunda").startLine, 5);
  // Una cerca de tildes sí admite acentos en su línea de apertura.
  writeFileSync(join(root, "lore", "prosa.md"), "## Primera\n\n~~~ `md`\n## Falso\n~~~\n\n## Segunda\n\ndos\n");
  assert.equal(resolveCriterion(root, "lore/prosa.md#Primera").endLine, 6);
});

// ---- Tercera revisión del tramo A (tramo-a-revision-3.md): X11 y el temporal huérfano de la hoja ----

test("X11: un número seguido de coma y dígitos no coincide con el puntero: #49 resuelve a la ley aunque exista «49,5»", (t) => {
  const { root } = arbol(t);
  writeFileSync(join(root, "lore", "comas.md"), "## 49,5 Anexo\n\nNo es la ley.\n\n## 49. La ley\n\nCuerpo de la ley.\n\n## 50. Otra\n\nFuera.\n");
  const ley = resolveCriterion(root, "lore/comas.md#49");
  assert.equal(ley.heading, "49. La ley", "no es ambiguo, y no es el anexo");
  assert.equal(ley.startLine, 5);
  assert.equal(resolveCriterion(root, "lore/comas.md#49,5").heading, "49,5 Anexo", "el anexo se puede apuntar por su número entero");
});

test("si la hoja no se puede pisar, escribirla falla sin dejar un temporal huérfano junto al archivo de operaciones", (t) => {
  const { root, id } = arbol(t);
  const path = sheetPath(root, id);
  // Donde iría la hoja hay una carpeta: el renombrado no puede pisarla.
  mkdirSync(path);
  assert.throws(() => writeSheet(root, id, campos));
  assert.deepEqual(readdirSync(dirname(path)).filter((name) => name.endsWith(".tmp")), [], "no queda ningún .tmp");
  assert.equal(readdirSync(path).length, 0, "y lo que había no se tocó");
});

// --- RC2, R2: lo que envejece es el paso en curso ------------------------------------------------
const MINUTO = /\(escrito el \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\)/;
test("el kit fecha el paso en curso en su misma línea, y lo devuelve sin la fecha", (t) => {
  const { root, id } = arbol(t);
  const { path } = writeSheet(root, id, campos, { now: new Date("2026-12-24T18:10:40Z") });
  assert.match(readFileSync(path, "utf8"), /tarea 5, pruebas en rojo \(escrito el 2026-12-24T18:10:40Z\)\n/);
  const leida = readSheet(root, id); assert.deepEqual(leida.fields, campos); assert.equal(leida.written, "2026-12-24T18:10:40Z");
  // Una sola línea: el módulo de la versión anterior la lee como texto y no la da por dañada.
  assert.equal(readFileSync(path, "utf8").split("\n").filter((line) => MINUTO.test(line)).length, 1);
});
test("una hoja sin fecha, de una versión anterior, se lee y se entrega diciendo que su paso no la tiene", (t) => {
  const { root, id } = arbol(t); const { path } = writeSheet(root, id, campos);
  writeFileSync(path, readFileSync(path, "utf8").replace(/ \(escrito el [^)]+\)/, ""));
  const leida = readSheet(root, id); assert.deepEqual(leida.fields, campos); assert.equal(leida.written, null);
  assert.match(renderSheet(root, id, loadOperationStateSync(root, id)), /paso sin fecha/);
});
test("con solo el campo que cambia, la hoja conserva los demás y mezcla donde por entrada; sin hoja previa pide lo obligatorio", (t) => {
  const { root, id } = arbol(t);
  assert.throws(() => writeSheet(root, id, { pasoEnCurso: "solo esto" }), /la hoja pide meta/);
  writeSheet(root, id, campos, { now: new Date("2026-12-24T10:00:00Z") });
  writeSheet(root, id, { donde: { spec: "specs/spec.md" } }, { now: new Date("2026-12-24T12:00:00Z") });
  let leida = readSheet(root, id); assert.deepEqual(leida.fields, { ...campos, donde: { ...campos.donde, spec: "specs/spec.md" } });
  assert.equal(leida.written, "2026-12-24T10:00:00Z", "el paso no se tocó: conserva su fecha");
  writeSheet(root, id, { pasoEnCurso: "tarea 6" }, { now: new Date("2026-12-24T13:00:00Z") });
  leida = readSheet(root, id); assert.equal(leida.fields.pasoEnCurso, "tarea 6"); assert.equal(leida.written, "2026-12-24T13:00:00Z"); assert.equal(leida.fields.meta, campos.meta);
});
test("la hoja dice cuántas tareas cambiaron desde que se escribió el paso, cuál fue la última y cuántas esperan revisión", (t) => {
  const { root, id } = arbol(t); writeSheet(root, id, campos, { now: new Date("2026-12-24T10:00:00Z") });
  const estado = loadOperationStateSync(root, id), tarea = (n, state, moved_at) => ({ id: `t${n}`, role: "worker", state, ...(moved_at ? { moved_at } : {}) });
  const quieta = renderSheet(root, id, { ...estado, tasks: [tarea(1, "received", "2026-12-24T09:00:00.000Z")] });
  assert.doesNotMatch(quieta, /cambiaron|cambió 1/);
  const movida = renderSheet(root, id, { ...estado, tasks: [tarea(1, "received"), tarea(2, "received", "2026-12-24T09:00:00.000Z"), tarea(3, "received", "2026-12-24T11:00:00.000Z"), tarea(4, "running", "2026-12-24T11:30:00.000Z")] });
  assert.match(movida, /desde que se escribió el paso \(2026-12-24T10:00:00Z\) cambiaron 2 tareas/); assert.match(movida, /1 sin fecha de cambio/);
  assert.match(movida, /último cambio: t4 \(running\)/); assert.match(movida, /esperan revisión: 3 entregas/);
  assert.match(movida, new RegExp(`siguiente: ${loadOperationStateSync(root, id).next_legitimate_action ?? "plan"}|siguiente: `));
});
test("una tarea guarda cuándo cambió de estado por última vez", (t) => {
  const { root, id } = arbol(t);
  writeFileSync(join(root, "encargo.md"), "# Encargo\n\nLee y responde.\n");
  const plan = cli(["plan", "--root", root, "--id", id, "--json", JSON.stringify({ role: "worker", question: "¿Qué dice?", scope: "nada", done_criterion: "informe", proof: "lectura", commission_path: "encargo.md", output: { path: "informe.md" }, timeoutMs: 600000, nextCheckAt: "2099-01-01T00:00:00Z" })]);
  cli(["cancel", "--root", root, "--id", id, "--task", plan.task, "--json", JSON.stringify({ reason: "prueba" })]);
  const tarea = loadOperationStateSync(root, id).tasks.find((each) => each.id === plan.task);
  assert.equal(tarea.state, "cancelled"); assert.match(tarea.moved_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
});
test("al mover la operación, la línea de comandos avisa cuando las tareas cambiadas cruzan un múltiplo de tres, y no en cada comando", (t) => {
  const { root, id } = arbol(t); writeSheet(root, id, campos, { now: new Date("2020-01-01T00:00:00Z") });
  writeFileSync(join(root, "encargo.md"), "# Encargo\n\nLee y responde.\n");
  const avisos = [], corre = (args) => { const r = spawnSync(process.execPath, [CLI, "operation", ...args], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); avisos.push(/paso en curso de la hoja/.test(r.stderr)); return JSON.parse(r.stdout.trim().split(/\r?\n/).filter(Boolean).pop()); };
  for (let n = 0; n < 7; n += 1) {
    const plan = corre(["plan", "--root", root, "--id", id, "--json", JSON.stringify({ role: "worker", question: `¿Qué dice ${n}?`, scope: "nada", done_criterion: "informe", proof: "lectura", commission_path: "encargo.md", output: { path: `informe-${n}.md` }, timeoutMs: 600000, nextCheckAt: "2099-01-01T00:00:00Z" })]);
    corre(["cancel", "--root", root, "--id", id, "--task", plan.task, "--json", JSON.stringify({ reason: "prueba" })]);
  }
  // Catorce comandos, siete tareas cambiadas: avisa al llegar a tres y a seis, y calla en los otros doce.
  assert.equal(avisos.filter(Boolean).length, 2, JSON.stringify(avisos));
});
test("una carga con meta y quienJuega es la hoja entera: lo que no trae se quita", (t) => {
  const { root, id } = arbol(t); writeSheet(root, id, campos);
  writeSheet(root, id, { meta: "Otra meta", quienJuega: "Otra gente", donde: { carpeta: "operations/x" }, criterio: [] });
  assert.deepEqual(readSheet(root, id).fields, { meta: "Otra meta", quienJuega: "Otra gente", donde: { carpeta: "operations/x" }, criterio: [] });
});
test("lo que cambia segundos después de escribir el paso se cuenta; una tarea sin fecha de cambio vale por cuándo se planificó", (t) => {
  const { root, id } = arbol(t); writeSheet(root, id, campos, { now: new Date("2026-12-24T10:00:10Z") });
  assert.equal(readSheet(root, id).written, "2026-12-24T10:00:10Z");
  const estado = loadOperationStateSync(root, id), con = (tasks) => renderSheet(root, id, { ...estado, tasks });
  assert.match(con([{ id: "t1", role: "worker", state: "received", moved_at: "2026-12-24T10:00:40.000Z" }]), /cambió 1 tarea/);
  assert.doesNotMatch(con([{ id: "t1", role: "worker", state: "received", moved_at: "2026-12-24T10:00:05.000Z" }]), /cambió 1 tarea/);
  assert.match(con([{ id: "t1", role: "worker", state: "proposed", planned_at: "2026-12-24T11:00:00.000Z" }]), /cambió 1 tarea/);
});
test("la fecha de cambio de una tarea se mueve con su estado, no con cada escritura", (t) => {
  const { root, id } = arbol(t);
  writeFileSync(join(root, "encargo.md"), "# Encargo\n\nLee y responde.\n");
  const plan = cli(["plan", "--root", root, "--id", id, "--json", JSON.stringify({ role: "worker", question: "¿Qué dice?", scope: "nada", done_criterion: "informe", proof: "lectura", commission_path: "encargo.md", output: { path: "informe.md" }, timeoutMs: 600000, nextCheckAt: "2099-01-01T00:00:00Z" })]);
  cli(["dispatch", "--root", root, "--id", id, "--task", plan.task, "--json", JSON.stringify({ externalExecutor: "uno", launchEvidence: "visto" })]);
  const antes = loadOperationStateSync(root, id).tasks.find((each) => each.id === plan.task).moved_at; assert.ok(antes);
  cli(["observe", "--root", root, "--id", id, "--task", plan.task, "--json", JSON.stringify({ text: "sigue", alive: true })]);
  assert.equal(loadOperationStateSync(root, id).tasks.find((each) => each.id === plan.task).moved_at, antes);
});
