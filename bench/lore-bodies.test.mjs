import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

import { resolveContract, snapshot, unnamedBodies } from "../hooks/lore-state.mjs";

// La pregunta que MYCELIUM no tenía: ¿el contrato del árbol nombra su propio `lore/`?
//
// Su universo son las Pistas que exigen artefacto o paso, y por cada una pregunta qué
// paso obliga a correrla. Nunca pregunta si el CUERPO que las contiene se carga. Por
// eso un barrido corrido sobre `bot-lus-lore` el 2026-08-24 no vio que el contrato de
// ese bot no nombraba su propio `lore/` — nueve módulos inertes de una vez.
//
// Un `lore/` sin loader no es una Pista huérfana: es un archivo que el barrido abre
// para leer sus Pistas sin notar que la sesión real nunca lo abre.

function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), "lore-bodies-"));
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

const withBlock = (lines) => `# Proyecto\n\n<!-- lore:always-on -->\n${lines}\n<!-- /lore:always-on -->\n\nProsa.\n`;

const LORE = {
  "lore/identidad.md": "# Identidad\n",
  "lore/principios.md": "# Principios\n",
  "lore/index.md": "# Índice\n",
};

test("un contrato que nombra su propio lore/ no reporta nada", () => {
  const dir = tree({
    ...LORE,
    "CLAUDE.md": withBlock("- `lore/identidad.md`\n- `lore/principios.md`\n- `lore/index.md`\n- `FASES.md`"),
  });
  const r = unnamedBodies(dir);
  assert.equal(r.contract, "CLAUDE.md");
  assert.equal(r.hasBlock, true);
  assert.deepEqual(r.unnamed, []);
  rmSync(dir, { recursive: true, force: true });
});

test("el caso que lo motivó: el bloque nombra canon y estado, y no su propio lore/", () => {
  const dir = tree({
    ...LORE,
    "canon/frontera.md": "# Frontera\n",
    "CLAUDE.md": withBlock("- `canon/frontera.md`\n- `lore/enrutamiento.md`\n- `FASES.md`"),
    "lore/enrutamiento.md": "# Enrutamiento\n",
  });
  const r = unnamedBodies(dir);
  assert.deepEqual(r.unnamed.sort(), ["lore/identidad.md", "lore/index.md", "lore/principios.md"]);
  rmSync(dir, { recursive: true, force: true });
});

test("sin bloque always-on, la pregunta cae sobre el contrato entero", () => {
  const dir = tree({
    ...LORE,
    "CLAUDE.md": "# Proyecto\n\nLee `lore/identidad.md` y `lore/principios.md` antes de decidir.\n",
  });
  const r = unnamedBodies(dir);
  assert.equal(r.hasBlock, false);
  assert.deepEqual(r.unnamed, ["lore/index.md"]);
  rmSync(dir, { recursive: true, force: true });
});

test("AGENTS.md cuenta como contrato", () => {
  const dir = tree({ ...LORE, "AGENTS.md": withBlock("- `lore/identidad.md`") });
  const r = unnamedBodies(dir);
  assert.equal(r.contract, "AGENTS.md");
  assert.deepEqual(r.unnamed.sort(), ["lore/index.md", "lore/principios.md"]);
  rmSync(dir, { recursive: true, force: true });
});

test("sin contrato no se inventa un veredicto: se dice que no hay dónde mirar", () => {
  const dir = tree(LORE);
  const r = unnamedBodies(dir);
  assert.equal(r.contract, null);
  assert.deepEqual(r.unnamed, [], "sin contrato no hay cuerpo «no nombrado», hay un contrato ausente");
  rmSync(dir, { recursive: true, force: true });
});

test("un árbol sin lore/ no es asunto de esta pregunta", () => {
  const dir = tree({ "CLAUDE.md": "# Proyecto\n", "src/a.js": "1\n" });
  assert.deepEqual(unnamedBodies(dir).unnamed, []);
  rmSync(dir, { recursive: true, force: true });
});

test("hereda las exclusiones: un fixture o un backup no son el lore/ del árbol", () => {
  const dir = tree({
    ...LORE,
    "CLAUDE.md": withBlock("- `lore/identidad.md`\n- `lore/principios.md`\n- `lore/index.md`"),
    "bench/fixtures/lore/principios.md": "# ajeno\n",
    "informes/_backup/otro/lore/identidad.md": "# ajeno\n",
  });
  assert.deepEqual(unnamedBodies(dir).unnamed, []);
  rmSync(dir, { recursive: true, force: true });
});

test("devuelve datos, no un veredicto: el reparo lo decide quien lee", () => {
  const dir = tree({ ...LORE, "CLAUDE.md": withBlock("- `FASES.md`") });
  const r = unnamedBodies(dir);
  assert.ok(Array.isArray(r.unnamed), "una lista de rutas, no una frase");
  const flat = JSON.stringify(r).toLowerCase();
  for (const word of ["huérfan", "orphan", "conecta", "connect", "arregl", "fix"]) {
    assert.ok(!flat.includes(word), `no prescribe reparación: apareció «${word}»`);
  }
  rmSync(dir, { recursive: true, force: true });
});

// --- eslabón 2: contrato → índice → módulo temático --------------------------

test("un módulo temático que el índice no nombra se reporta aparte", () => {
  const dir = tree({
    ...LORE,
    "lore/index.md": "# Índice\n\n- rutas · al enrutar · enrutamiento.md\n",
    "lore/enrutamiento.md": "# Enrutamiento\n",
    "lore/sitio-web.md": "# Sitio\n",
    "CLAUDE.md": withBlock("- `lore/identidad.md`\n- `lore/principios.md`\n- `lore/index.md`"),
  });
  const r = unnamedBodies(dir);
  assert.deepEqual(r.unnamed, [], "el núcleo está nombrado");
  assert.deepEqual(r.unindexed, ["lore/sitio-web.md"]);
  rmSync(dir, { recursive: true, force: true });
});

test("un módulo temático fuera del bloque siempre-activo NO es un defecto", () => {
  const dir = tree({
    ...LORE,
    "lore/index.md": "# Índice\n\n- sitio · al diseñar · sitio-web.md\n",
    "lore/sitio-web.md": "# Sitio\n",
    "CLAUDE.md": withBlock("- `lore/identidad.md`\n- `lore/principios.md`\n- `lore/index.md`"),
  });
  const r = unnamedBodies(dir);
  assert.deepEqual(r.unnamed, []);
  assert.deepEqual(r.unindexed, [], "se abre por tarea desde el índice: así es el diseño");
  rmSync(dir, { recursive: true, force: true });
});

test("si el índice no está cargado no se apila ruido sobre el primer eslabón", () => {
  const dir = tree({
    ...LORE,
    "lore/sitio-web.md": "# Sitio\n",
    "CLAUDE.md": withBlock("- `FASES.md`"),
  });
  const r = unnamedBodies(dir);
  assert.ok(r.unnamed.includes("lore/index.md"), "el eslabón roto es el primero");
  assert.deepEqual(r.unindexed, [], "no se reporta el segundo mientras el primero esté roto");
  rmSync(dir, { recursive: true, force: true });
});

// --- cobertura declarada del reporte (2.4.8) ---------------------------------
//
// La frase limpia «every core piece is named…, and the index reaches every module»
// es VERDADERA, y el lector la convierte en «mi Lore está bien conectado». El
// recorrido nunca miró una frontera de validez ni preguntó qué paso corre una Pista,
// y ninguna frontera del ecosistema puede salir aislada: el silencio del instrumento
// era indistinguible de la salud. Ahora el universo se imprime al lado del veredicto.
//
// No es un veredicto nuevo: dice qué clase de objeto quedó fuera, nunca que falte.

const CLI = resolve(import.meta.dirname, "../scripts/lore-plugin.mjs");
const CORE = Object.keys(LORE)
  .map((f) => `- \`${f}\``)
  .join("\n");
const bodies = (dir) =>
  spawnSync(process.execPath, [CLI, "mycelium", "bodies", "--tree", dir], { encoding: "utf8" });

test("el resultado limpio declara que no miró fronteras ni pasos", () => {
  const dir = tree({ ...LORE, "CLAUDE.md": withBlock(CORE) });
  const { status, stdout } = bodies(dir);
  assert.equal(status, 0);
  assert.match(stdout, /index reaches every module/, "el veredicto de siempre sigue ahí");
  assert.match(stdout, /contract -> index -> module and nothing else/, "declara qué sí miró");
  assert.match(stdout, /what step runs any clue/, "declara que no preguntó por el paso");
  assert.match(stdout, /validity boundaries were never in its universe/, "declara la clase fuera");
  rmSync(dir, { recursive: true, force: true });
});

test("la cobertura viaja con los hallazgos, no solo con el resultado limpio", () => {
  const dir = tree({ ...LORE, "CLAUDE.md": withBlock("- `FASES.md`") });
  const { stdout } = bodies(dir);
  assert.match(stdout, /not named by CLAUDE\.md/, "los hallazgos siguen yendo primero");
  assert.match(stdout, /validity boundaries were never in its universe/);
  rmSync(dir, { recursive: true, force: true });
});

test("no emite veredicto nuevo: dice que no miró, nunca que falte o que haya deuda", () => {
  const dir = tree({ ...LORE, "CLAUDE.md": withBlock(CORE) });
  const flat = bodies(dir).stdout.toLowerCase();
  for (const word of ["missing", "debt", "deuda", "incomplete", "should", "%"]) {
    assert.ok(!flat.includes(word), `la cobertura no juzga: apareció «${word}»`);
  }
  rmSync(dir, { recursive: true, force: true });
});

// --- la cadena resuelta (2.6.2) -----------------------------------------------

const PROYECTO = "- `lore/identidad.md`\n- `lore/principios.md`\n- `lore/index.md`";
const arbol = (t, files) => { const dir = tree(files); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const INDICE = "# Índice\n\n- `norte` · al decidir · [identidad](identidad.md)\n- `leyes` · siempre · [principios.md](principios.md)\n";
// La forma literal que `create-project` da como ejemplo.
const CULTURA = "- Proyecto: [`AGENTS.md`](AGENTS.md), [`lore/index.md`](lore/index.md), [`FASES.md`](FASES.md).\n- Si aparece criterio nuevo, invoca `save-to-lore`.";
const PUNTERO = "Abre `CLAUDE.md`: ahí está el contrato de este árbol.\n";

test("un contrato que es un puntero @AGENTS.md se sigue, también con CRLF y con marca de orden de bytes", (t) => {
  for (const puntero of ["@AGENTS.md\n", "@AGENTS.md\r\n", "\uFEFF@AGENTS.md\n", "@AGENTS.md"]) {
    const dir = arbol(t, { ...LORE, "CLAUDE.md": puntero, "AGENTS.md": withBlock(PROYECTO) }); const r = unnamedBodies(dir);
    assert.deepEqual([r.unnamed, r.dead, r.contract, r.source, r.hasBlock], [[], [], "CLAUDE.md", "AGENTS.md", true]);
    assert.ok(snapshot(dir).alwaysOnBytes > 0);
  }
  assert.equal(unnamedBodies(arbol(t, { ...LORE, "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": withBlock("- `FASES.md`") })).unnamed.length, 3);
  assert.deepEqual(unnamedBodies(arbol(t, { ...LORE, "CLAUDE.md": "@AGENTS.md\n" })).dead, ["AGENTS.md"], "el puntero no lleva a ninguna parte");
});
test("la cadena contrato, índice y pieza cuenta; si el índice no enlaza la pieza, se informa", (t) => {
  const con = (indice) => unnamedBodies(arbol(t, { ...LORE, "lore/index.md": indice, "FASES.md": "# Fases\n", "AGENTS.md": withBlock(CULTURA) }));
  assert.deepEqual([con(INDICE).unnamed, con(INDICE).dead], [[], []]);
  assert.deepEqual(con(INDICE.replace("[principios.md](principios.md)", "las leyes, en principios.md, se leen siempre")).unnamed, ["lore/principios.md"]);
});
test("nombrar la pieza del área no nombra la propia", (t) => {
  const area = PROYECTO.replaceAll("`lore/", "`../../lore/");
  assert.equal(unnamedBodies(arbol(t, { ...LORE, "CLAUDE.md": withBlock(area) })).unnamed.length, 3);
});
test("un módulo que el índice solo menciona en una frase no está alcanzado; con enlace, comillas o campo propio, sí", (t) => {
  const con = (texto) => unnamedBodies(arbol(t, { ...LORE, "lore/index.md": `${INDICE}\n${texto}\n`, "lore/animation.md": "# A\n", "lore/layout.md": "# L\n", "CLAUDE.md": withBlock(PROYECTO) })).unindexed;
  assert.deepEqual(con("Algún día habrá que ordenar animation.md y layout.md."), ["lore/animation.md", "lore/layout.md"]);
  assert.deepEqual(con("- [a](animation.md)\n- mover · `layout.md`"), []); assert.deepEqual(con("- a · animation.md\n| b | ./layout.md |"), []);
  assert.deepEqual(con("- [a](../../otro/lore/animation.md) · `layout.md`"), ["lore/animation.md"]);
});
test("un puntero que no resuelve se informa aparte, sea archivo o carpeta, y un nombre suelto no es un puntero", (t) => {
  const con = (linea, mas = {}) => unnamedBodies(arbol(t, { ...LORE, ...mas, "CLAUDE.md": withBlock(`${PROYECTO}\n${linea}`) })).dead;
  assert.deepEqual(con("- `lore/no-existe.md`"), ["lore/no-existe.md"]); assert.deepEqual(con("- `lore/no-existe/`"), ["lore/no-existe/"]);
  assert.deepEqual(con("- [el área](../../no-hay/lore/index.md)"), ["../../no-hay/lore/index.md"]);
  assert.deepEqual(con("- `FASES.md`"), ["FASES.md"]); assert.deepEqual(con("- `FASES.md`", { "FASES.md": "# F\n" }), []);
  assert.deepEqual(con("- `canon/`"), ["canon/"]); assert.deepEqual(con("- `canon/`", { "canon/x.md": "# X\n" }), []);
  assert.deepEqual(con("- el `identidad.md` del área, `lore/<dominio>.md`, `*.md` y https://x.io/a.md"), []);
});
test("un AGENTS.md de una línea que manda abrir CLAUDE.md no es un segundo contrato, y que falte no es un hallazgo", (t) => {
  const con = arbol(t, { ...LORE, "CLAUDE.md": withBlock(PROYECTO), "AGENTS.md": PUNTERO }); const r = unnamedBodies(con);
  assert.deepEqual([r.unnamed, r.dead, r.source, resolveContract(con).both], [[], [], "CLAUDE.md", false]);
  assert.deepEqual(unnamedBodies(arbol(t, { ...LORE, "CLAUDE.md": withBlock(PROYECTO) })).unnamed, []);
  const dos = arbol(t, { ...LORE, "CLAUDE.md": withBlock(PROYECTO), "AGENTS.md": withBlock(PROYECTO) });
  assert.equal(resolveContract(dos).both, true); assert.match(bodies(dos).stdout, /both carry a full contract; this read CLAUDE\.md/);
});
test("las dos entradas imprimen lo mismo, con los punteros muertos en su línea, y salen con 0", (t) => {
  const dir = arbol(t, { ...LORE, "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": withBlock("- `lore/index.md`\n- `lore/no-existe.md`") });
  const una = bodies(dir); const otra = spawnSync(process.execPath, [resolve(import.meta.dirname, "../scripts/lore-cli.mjs"), "mycelium", "bodies", "--tree", dir], { encoding: "utf8" });
  assert.equal(una.stdout, otra.stdout); assert.deepEqual([una.status, otra.status], [0, 0]);
  assert.match(una.stdout, /named by CLAUDE\.md -> AGENTS\.md, and nothing is there: lore\/no-existe\.md/); assert.match(una.stdout, /not named by CLAUDE\.md -> AGENTS\.md: lore\/identidad\.md/);
});
