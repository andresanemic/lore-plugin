// Tarea 9 del tramo D (H3-05): lo que una skill manda escribir pasa los verificadores del mismo kit.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { TRIPLET_MARK, declaresTripletRule, unnamedBodies } from "../hooks/lore-state.mjs";

const kit = resolve(dirname(fileURLToPath(import.meta.url)), ".."), lee = (rel) => readFileSync(join(kit, rel), "utf8").replace(/\r/g, "");
const MARCAS = /^<!-- lore:always-on -->\n[\s\S]*?^<!-- \/lore:always-on -->$/gm;
const bloqueDeBot = (rel) => { const todos = (lee(rel).match(MARCAS) ?? []).filter((bloque) => /`canon\/`/.test(bloque)); assert.equal(todos.length, 1, rel); return todos[0]; };
function arbolDeBot(t, bloque) {
  const raiz = mkdtempSync(join(tmpdir(), "plantilla-")); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const [rel, texto] of Object.entries({ "CLAUDE.md": `# Bot\n\n${bloque}\n`, "FASES.md": "# F\n", "canon/frontera.md": "# C\n", "lore/identidad.md": "# I\n", "lore/principios.md": "# P\n", "lore/enrutamiento.md": "# R\n", "lore/index.md": "- identidad · [i](identidad.md)\n- principios · [p](principios.md)\n- rutas · [r](enrutamiento.md)\n" })) { mkdirSync(dirname(join(raiz, rel)), { recursive: true }); writeFileSync(join(raiz, rel), texto); }
  return raiz;
}
const CLIS = ["scripts/lore-cli.mjs", "scripts/lore-plugin.mjs"];
const federated = (cli, raiz) => spawnSync(process.execPath, [join(kit, cli), "mycelium", "federated", "--tree", raiz], { encoding: "utf8" }).status;

for (const rel of ["skills/create-bot/SKILL.md", "skills/create-area/SKILL.md"]) test(`el bloque de bot de ${rel} pasa bodies y federated, y cabe bajo su techo`, (t) => {
  const bloque = bloqueDeBot(rel), raiz = arbolDeBot(t, bloque); assert.ok(bloque.split("\n").length <= 25, String(bloque.split("\n").length));
  const { unnamed, dead } = unnamedBodies(raiz); assert.deepEqual([unnamed, dead], [[], []]);
  for (const cli of CLIS) assert.equal(federated(cli, raiz), 0, cli);
});

test("un bot con el bloque de antes sale en rojo, y con las dos líneas que upgrade manda agregar, en verde", (t) => {
  assert.match(lee("skills/transmute-lore/modes/upgrade.md"), /before 2\.6\.2 lacks two entries, literal in `create-bot`: its own `lore\/index\.md`, and the\nsibling-tree rule with its `<!-- lore:triplet -->` mark/);
  const nuevo = bloqueDeBot("skills/create-bot/SKILL.md"), entradas = nuevo.split(/\n(?=- |\n)/), propias = entradas.filter((entrada) => /^- (?:`lore\/index\.md`|\*\*Sibling trees)/.test(entrada)); assert.equal(propias.length, 2);
  const viejo = propias.reduce((texto, entrada) => texto.replace(`${entrada}\n`, "").replace(entrada, ""), nuevo), raiz = arbolDeBot(t, viejo);
  assert.ok(unnamedBodies(raiz).unnamed.length > 0); for (const cli of CLIS) assert.equal(federated(cli, raiz), 1, cli);
  writeFileSync(join(raiz, "CLAUDE.md"), `# Bot\n\n${viejo.replace("<!-- /lore:always-on -->", `${propias.join("\n")}\n<!-- /lore:always-on -->`)}\n`);
  assert.equal(unnamedBodies(raiz).unnamed.length, 0); for (const cli of CLIS) assert.equal(federated(cli, raiz), 0, cli);
});

test("la regla se reconoce por su marca en cualquier idioma, o por sus palabras en español e inglés", () => {
  for (const si of [`- Árvores irmãs: abrir o contrato, o lore e o estado. ${TRIPLET_MARK}`, "Sibling trees: open each one's full triplet.", "The triplet of each one; they are not ancestors.", "- el triplete de cada árbol hermano", "abrir su triplete: el host no los inyecta"]) assert.equal(declaresTripletRule(si), true, si);
  for (const no of ["", null, undefined, "- `canon/`\n- `FASES.md`", TRIPLET_MARK, `- \n  ${TRIPLET_MARK}\n`, "el triplete", "árboles hermanos", "sibling trees"]) assert.equal(declaresTripletRule(no), false, String(no));
});

test("el predicado vive en un solo lugar", () => {
  const con = ["hooks", "scripts"].flatMap((dir) => readdirSync(join(kit, dir)).filter((name) => name.endsWith(".mjs") && !name.endsWith(".test.mjs")).map((name) => `${dir}/${name}`)).filter((rel) => /tripl[^\n]{0,12}\/i\.test/.test(lee(rel)));
  assert.deepEqual(con, ["hooks/lore-state.mjs"]);
});
