import "../bench/temporal-propio.mjs";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { countPostConvergenceSparks, inventoryWrites } from "./spec-a-verifier.mjs";

const root = join(import.meta.dirname, "..");

test("cada primitiva de escritura distribuida tiene destino clasificado", () => {
  const inventory = inventoryWrites(root);
  assert.ok(inventory.length > 0);
  assert.deepEqual(inventory.filter((entry) => entry.destination === null), []);
});

test("el inventario ve las escrituras asíncronas y todas tienen destino", () => {
  const inventory = inventoryWrites(root);
  const paths = inventory.map((entry) => entry.path);
  for (const path of ["skills/vespi/core/operation-state.mjs", "scripts/operation-cli.mjs", "scripts/record-suite.mjs", "skills/vespi/core/operation-sheet.mjs", "hooks/delivery-observer.mjs"]) assert.ok(paths.includes(path), path);
  assert.deepEqual(inventory.filter((entry) => entry.destination === null), []);
});

test("un archivo que importa una primitiva de escritura entra al inventario, y uno que solo lee no", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "inventario-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const sub of ["hooks", "scripts", "skills"]) mkdirSync(join(dir, sub));
  const casos = {
    "asincrono.mjs": 'import { writeFile } from "node:fs/promises";\nawait writeFile("x", "y");\n',
    "con-alias.mjs": 'import {\n  readFile,\n  rename as mover,\n} from "node:fs/promises";\nawait mover("x", "y");\n',
    "corriente.mjs": 'import { createWriteStream } from "fs";\ncreateWriteStream("x").end("y");\n',
    "dinamico.mjs": 'const { appendFile } = await import("node:fs/promises");\nawait appendFile("x", "y");\n',
    "espacio.mjs": 'import * as disco from "node:fs/promises";\nawait disco.writeFile("x", "y");\n',
    "promesas.mjs": 'import { promises as disco } from "node:fs";\nawait disco.rm("x");\n',
    "descriptor.mjs": 'import { openSync, writeSync } from "node:fs";\nwriteSync(openSync("x", "a"), "y");\n',
    "manejador.mjs": 'import { open } from "node:fs/promises";\nconst archivo = await open("x", "w");\nawait archivo.writeFile("y");\n',
    "lector.mjs": 'import { readFile, stat } from "node:fs/promises";\n// rename(a, b) lo hace otro\nawait readFile("x"); await stat("x");\n',
    "lector-manejador.mjs": 'import { open } from "node:fs/promises";\nconst archivo = await open("x");\nawait archivo.read();\n',
    "lector-espacio.mjs": 'import * as disco from "node:fs";\ndisco.readFileSync("x");\n',
  };
  for (const [nombre, texto] of Object.entries(casos)) writeFileSync(join(dir, "scripts", nombre), texto);
  assert.deepEqual(inventoryWrites(dir).map((entry) => entry.path).sort(), Object.keys(casos).filter((nombre) => !nombre.startsWith("lector")).map((nombre) => `scripts/${nombre}`).sort());
  assert.ok(inventoryWrites(dir).every((entry) => entry.destination === null));
});

test("el verificador falla a la tercera chispa posterior a convergencia", () => {
  assert.equal(countPostConvergenceSparks([
    { type: "convergence" },
    { type: "spark" },
    { type: "spark" },
  ]), 2);
  assert.throws(() => countPostConvergenceSparks([
    { type: "convergence" },
    { type: "spark" },
    { type: "spark" },
    { type: "spark" },
  ]), /techo de 2/);
});
