// Dos corridas de la suite a la vez no se pisan, y ninguna depende del equipo de quien la escribió (fila H4-18).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const pruebas = execFileSync("git", ["ls-files", "*.test.mjs", "*-fixture.mjs"], { cwd: repo, encoding: "utf8" }).split("\n").filter((f) => f && existsSync(join(repo, f)));
const lineas = (patron) => pruebas.flatMap((archivo) => readFileSync(join(repo, archivo), "utf8").split(/\r?\n/).filter((linea) => patron.test(linea)).map((linea) => `${archivo}: ${linea.trim().slice(0, 160)}`));

test("ninguna prueba usa una carpeta de nombre fijo bajo el temporal del sistema", () => {
  assert.ok(pruebas.length > 100);
  // Una ruta que termina en un archivo es un nombre que se le pasa a una guardia, no una carpeta que la prueba crea.
  const fijas = lineas(/(?:=|\()\s*(?:path\.)?join\((?:os\.)?tmpdir\(\)\s*,\s*["'][^"']+["']\s*\)/);
  assert.deepEqual(fijas.filter((linea) => !/mkdtemp(?:Sync)?\(\s*(?:path\.)?join/.test(linea) && !/\.\w{2,4}["']\s*\)/.test(linea)), []);
});

test("ninguna prueba lee una ruta de la máquina de quien la escribió", () => {
  assert.deepEqual(lineas(/(?:readFileSync|existsSync|cpSync|join|resolve|spawnSync|import)\(\s*["'`][A-Z]:(?:\/|\\\\)(?:Claude|Users)/), []);
});
