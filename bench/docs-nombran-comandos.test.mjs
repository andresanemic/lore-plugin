// Lo que la skill y la documentación mandan correr existe en la CLI (fila H2-20).
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { guardiasPorHost } from "../scripts/guardias-por-host.mjs";
import { COMMANDS } from "../scripts/operation-cli.mjs";

const DOCUMENTOS = ["skills/vespi/SKILL.md", "skills/vespi/cards-method.md", "skills/vespi/capabilities.md", "skills/vespi/retry-method.md", "docs/VERIFICATION-EXECUTION.md", "docs/arbitraje-baraja.md", "docs/RELEASE_2.6.2.md", "README.md"];
const nombrados = (texto) => [...texto.matchAll(/`operation ([a-z][a-z-]*)|operation-cli\.mjs ([a-z][a-z-]*)|(?:lore-plugin(?:\.mjs)?|LORE_CLI)"? operation ([a-z][a-z-]*)/g)].map(([, a, b, c]) => a ?? b ?? c);

test("ningún documento del kit nombra un subcomando de operation que no existe", () => {
  let vistos = 0;
  for (const archivo of DOCUMENTOS) for (const sub of nombrados(readFileSync(new URL(`../${archivo}`, import.meta.url), "utf8"))) { vistos += 1; assert.ok(COMMANDS.includes(sub), `${archivo}: operation ${sub}`); }
  assert.ok(vistos > 15, `solo se reconocieron ${vistos}`);
});

const lee = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
test("las dos mitades del README y los dos manuales dicen las mismas versiones", () => {
  const parrafo = (texto, inicio) => texto.slice(texto.indexOf(inicio), texto.indexOf("\n", texto.indexOf(inicio))), versiones = (texto) => texto.match(/\d+\.\d+\.\d+/g), readme = lee("README.md");
  const en = versiones(parrafo(readme, "**What you see in the terminal.**")), es = versiones(parrafo(readme, "**Lo que ves en la terminal.**")); assert.ok(en?.length); assert.deepEqual(en, es);
  const tags = (rel) => lee(rel).match(/git checkout v[\w.-]+/g); assert.ok(tags("docs/MANUAL_OPENCODE_en.md")?.length); assert.deepEqual(tags("docs/MANUAL_OPENCODE_en.md"), tags("docs/MANUAL_OPENCODE_es.md"));
});
test("la referencia dice de `writable_paths` lo que cada host tiene conectado", () => {
  const { claude, codex, opencode } = guardiasPorHost().find(({ guardia }) => guardia === "carpetas de la tarea"); assert.deepEqual([claude, codex, opencode], [true, true, false]);
  assert.match(lee("docs/REFERENCE_en.md"), /`writable_paths`[^\n]*Claude Code and Codex stop the rest; OpenCode does not\./); assert.match(lee("docs/REFERENCE_es.md"), /`writable_paths`[^\n]*Claude Code y Codex frenan el resto; OpenCode, no\./);
});
test("los datos que la referencia pide en cada orden son los que la ayuda de esa orden nombra", () => {
  const ayuda = (sub) => spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/lore-plugin.mjs", import.meta.url)), "operation", "help", sub], { encoding: "utf8" }).stdout; let vistas = 0;
  for (const rel of ["docs/REFERENCE_en.md", "docs/REFERENCE_es.md"]) for (const [, sub, json] of lee(rel).matchAll(/operation (cancel|reopen|pause)\b[^`\n]*--json '(\{[^']*\})'/g)) { vistas += 1; for (const campo of Object.keys(JSON.parse(json))) assert.match(ayuda(sub), new RegExp(`\\b${campo}\\b`), `${rel}: ${sub} pide ${campo}`); }
  assert.equal(vistas, 8);
});
