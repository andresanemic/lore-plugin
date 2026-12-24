// Lo que las skills citan viaja con el kit, sus códigos se entienden y sus frases son de esta versión (filas H3-23, H3-25, H3-26 y H3-27).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { prosaDeSkills, textoDe } from "./prosa-de-skills.mjs";

const kit = resolve(dirname(fileURLToPath(import.meta.url)), ".."), use = textoDe("skills/use-lore/SKILL.md");
const enElKit = new Set(execFileSync("git", ["-c", "safe.directory=*", "ls-files"], { cwd: kit, encoding: "utf8" }).split(/\r?\n/).filter(Boolean).map((rel) => rel.split("/").at(-1)));

test("ninguna skill cita un lugar de un archivo que no viaja, ni otra skill por número de línea", () => {
  for (const rel of prosaDeSkills()) {
    for (const [cita, archivo] of textoDe(rel).matchAll(/`([\w./-]+\.(?:md|mjs|js|json)):(?:§|\d)[^`]*`/g)) assert.ok(enElKit.has(archivo.split("/").at(-1)), `${rel}: ${cita}`);
    assert.doesNotMatch(textoDe(rel), /`[a-z-]+-lore:\d+`/, rel);
  }
});

test("ninguna skill nombra una hipótesis por su código: dice qué sostiene", () => { for (const rel of prosaDeSkills()) assert.doesNotMatch(textoDe(rel), /\bH1[1-4]\b/, rel); });

test("la tabla de use-lore lleva a stale-lore, y dice para qué árbol hay verificación de CRYSTALLIZE", () => {
  assert.match(use, /^\|.*\| `stale-lore`/m); assert.match(use, /^\|.*\(\*\*CRYSTALLIZE\*\*\).*`verify`.*ecosistema\.json/m);
  assert.match(textoDe("skills/transmute-lore/modes/crystallize.md"), /ecosistema\.json[\s\S]{0,300}verify/);
});

test("las frases de una versión anterior ya no están", () => {
  assert.doesNotMatch(use, /\*\*both\*\* hosts/); assert.doesNotMatch(use, /one block of the project's own `FASES\.md`/); assert.match(use, /OPERACIONES\.md/);
  assert.match(use, /`AGENTS\.md` for Codex and OpenCode/); assert.match(textoDe("skills/use-lore/handoff.md"), /OPERACIONES\.md/);
  const bot = textoDe("skills/create-bot/SKILL.md"); assert.doesNotMatch(bot, /only copies `\.md`/); assert.doesNotMatch(bot, /inherited from the `bots` area/);
});

test("tras compactar, use-lore dice lo que el kit devuelve y no manda releer los tres cuerpos", () => {
  const plano = use.replace(/\n> ?/g, "\n"); assert.doesNotMatch(plano, /re-read this tree's\s+contract, its Lore and its `FASES\.md`/);
  assert.match(plano, /After a compaction, the operation sheet is the opening\.[\s\S]{0,300}Do not reopen[\s\S]{0,300}live part of `FASES\.md`/);
});
