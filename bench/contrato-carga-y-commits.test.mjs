import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolveContract } from "../hooks/lore-state.mjs";

// Tareas 2, 3 y 4 del tramo D: lo que las skills mandan sobre el contrato, la declaración de carga y los commits.
const skills = fileURLToPath(new URL("../skills", import.meta.url)), CREAN = ["create-area", "create-project", "create-bot"];
const prosa = readdirSync(skills, { recursive: true, withFileTypes: true }).filter((entrada) => entrada.isFile() && entrada.name.endsWith(".md")).map((entrada) => { const ruta = join(entrada.parentPath, entrada.name); return [relative(skills, ruta).replaceAll("\\", "/"), readFileSync(ruta, "utf8")]; });
const deSkill = (nombre) => prosa.find(([rel]) => rel === `${nombre}/SKILL.md`)[1];
const LINEA = "Open `CLAUDE.md`: this tree's contract is there.";

test("las tres skills de creación dicen lo mismo del contrato: un canónico y un puntero de una línea (H3-16)", () => {
  for (const nombre of CREAN) {
    const texto = deSkill(nombre);
    assert.doesNotMatch(texto, /regardless of the area's filename|Do not generate both names by\s+default|Do not create the\s+other provider's contract by default|minimal pointer\s+adapter/, nombre);
    assert.match(texto, /Beside it goes\s+a\s+one-line pointer for the other hosts|for the other hosts, a one-line pointer beside it/, nombre);
    assert.match(texto, /never (?:maintain )?two full\s+contracts/i, nombre);
    assert.ok(texto.includes(LINEA), `${nombre}: la línea del puntero`);
    assert.match(texto, /`@AGENTS\.md`/, nombre);
  }
});

test("create-project hereda el nombre del contrato de su área y no lo fija", () => {
  const texto = deSkill("create-project");
  assert.match(texto, /exactly one canonical contract, `\{\{AREA_CONTRACT_FILE\}\}`/);
  assert.match(texto, /pointer adds no criteria/i);
});

test("los dos punteros que las skills mandan escribir los sigue el kit, y no cuentan como dos contratos", (t) => {
  for (const [canonico, puntero, linea] of [["CLAUDE.md", "AGENTS.md", LINEA], ["AGENTS.md", "CLAUDE.md", "@AGENTS.md"]]) {
    const dir = mkdtempSync(join(tmpdir(), "contrato-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, canonico), "# Contrato\n\n<!-- lore:always-on -->\n- `FASES.md`\n<!-- /lore:always-on -->\n"); writeFileSync(join(dir, puntero), `${linea}\n`);
    const contrato = resolveContract(dir); assert.equal(contrato.source, canonico); assert.equal(contrato.both, false, puntero);
  }
});

test("ninguna skill ata la declaración de carga al silencio de un hook (H1-02, H3-18)", () => {
  for (const [rel, texto] of prosa) assert.doesNotMatch(texto, /hook\s+confirms|by\s+staying\s+silent|if\s+the\s+hook\s+speaks/i, rel);
  for (const nombre of CREAN) assert.match(deSkill(nombre), /declares?\s+what\s+(?:it|you)\s+opened/i, nombre);
  assert.match(prosa.find(([rel]) => rel === "transmute-lore/modes/upgrade.md")[1], /load declaration that relies on a hook's silence/);
});

test("aprobar una Pista no autoriza un commit: solo lo hace un pedido con palabras (H3-17)", () => {
  for (const [rel, texto] of prosa) assert.doesNotMatch(texto, /corresponding\s+commits|batch-commit default|writes and commits|per clue or commit|each clue or commit/, rel);
  const texto = deSkill("save-to-lore");
  assert.match(texto, /Commit only when the person asks for it in words/);
  assert.match(prosa.find(([rel]) => rel === "save-to-lore/notas.md")[1], /Commit only when the user explicitly asks for one/);
});

test("la plantilla del área se completa sin preguntar; avisar y esperar vale solo para un proyecto que ya existía", () => {
  const texto = readFileSync(join(import.meta.dirname, "..", "skills", "create-project", "SKILL.md"), "utf8").replace(/\s+/g, " ");
  assert.match(texto, /The starter's block is a template: complete it for this project without asking\. Only in a project that already existed, a block that differs is reported and waits/);
});
