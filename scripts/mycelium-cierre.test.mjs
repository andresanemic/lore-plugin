// Cierre de MYCELIUM: ni un escaneo estructural ni el recibo pueden leerse como «el barrido pasó».
// Enmienda (d) del acuerdo 019 (opción A de notas/2026-10-02_mycelium-cierre/propuesta.md). Incidente: tras correr
// solo `mycelium bodies` y `mycelium federated` se reportó «el escaneo de MYCELIUM pasó» y el barrido completo
// (cada Pista con su paso) no se había corrido. Cada salida dice ahora lo que no cierra.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const entradas = ["lore-plugin.mjs", "lore-cli.mjs"].map((n) => join(root, "scripts", n));
const dirs = [];

function arbol(files) {
  const dir = mkdtempSync(join(tmpdir(), "mycelium-cierre-"));
  dirs.push(dir);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(dir, dirname(rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}
const correr = (cli, sub, dir, ...extra) => {
  // La opcion de aceptacion es la que autoriza a escribir, y desde R4 la escritura la exige
  // siempre: un comando cuyo nombre es un chequeo no puede tener el efecto de una escritura.
  // Las diez pruebas de este archivo no cambian —c bodies y federated la ignoran— lo que
  // cambia es que el helper dice con qué autoridad se invoca.
  const r = spawnSync("node", [cli, "mycelium", sub, "--tree", dir, "--accept-always-on", ...extra], { encoding: "utf8" });
  return { status: r.status, out: (r.stdout || "") + (r.stderr || "") };
};
const correrSinAceptar = (cli, sub, dir) => {
  const r = spawnSync("node", [cli, "mycelium", sub, "--tree", dir], { encoding: "utf8" });
  return { status: r.status, out: (r.stdout || "") + (r.stderr || "") };
};

test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const NO_CIERRA = /does not close the sweep/i;
const LIMITE_RECIBO = /does not certify that the full MYCELIUM sweep ran/i;

const contrato = (extra = "") => `# CLAUDE.md\n\n<!-- lore:always-on -->\n- \`lore/identidad.md\`\n- \`lore/principios.md\`\n- \`lore/index.md\`\n${extra}<!-- /lore:always-on -->\n`;
const base = (extra = {}) => ({
  "CLAUDE.md": contrato(),
  "lore/identidad.md": "# Identidad\n",
  "lore/principios.md": "# Principios\n",
  "lore/index.md": "| tema | cuando | archivo |\n|---|---|---|\n| x | siempre | `identidad.md` |\n",
  ...extra,
});

for (const cli of entradas) {
  const nombre = cli.split(/[\\/]/).pop();

  test(`${nombre}: bodies con un modulo sin conectar dice que no cierra el barrido`, () => {
    const dir = arbol(base({ "lore/suelto.md": "# Un modulo que nadie nombra\n" }));
    const r = correr(cli, "bodies", dir);
    assert.match(r.out, /not linked by lore\/index\.md: .*suelto\.md/);
    assert.match(r.out, NO_CIERRA);
  });

  test(`${nombre}: bodies con todo conectado tampoco se lee como cierre`, () => {
    const dir = arbol(base());
    const r = correr(cli, "bodies", dir);
    assert.match(r.out, /index reaches every module/);
    assert.match(r.out, NO_CIERRA);
  });

  test(`${nombre}: federated con la regla del triplete dice que no cierra el barrido`, () => {
    const dir = arbol(base({
      "CLAUDE.md": contrato("- Arboles hermanos: abrir su triplete; el host no los inyecta (no ancestro).\n"),
      "lore/enrutamiento.md": "# Enrutamiento\n",
    }));
    const r = correr(cli, "federated", dir);
    assert.equal(r.status, 0);
    assert.match(r.out, /declares the triplete rule/);
    assert.match(r.out, NO_CIERRA);
  });

  test(`${nombre}: federated sin la regla sigue saliendo 1 y tambien dice que no cierra`, () => {
    const dir = arbol(base({ "lore/enrutamiento.md": "# Enrutamiento\n" }));
    const r = correr(cli, "federated", dir);
    assert.equal(r.status, 1);
    assert.match(r.out, /does not declare the triplete rule/);
    assert.match(r.out, NO_CIERRA);
  });

  test(`${nombre}: receipt dice que registra el estado del arbol y que no certifica el barrido`, () => {
    const dir = arbol(base());
    const r = correr(cli, "receipt", dir);
    assert.equal(r.status, 0);
    assert.match(r.out, /MYCELIUM state recorded for \d+ Lore file/);
    assert.match(r.out, LIMITE_RECIBO);
    assert.doesNotMatch(r.out, /sweep recorded/i);
  });
}

// --- R4, fricción 2: `receipt` se llama como un chequeo y graba estado -------------------
//
// Recibo de la sesión de Desarrollo Web (2026-10-04): la ayuda listaba `--accept-always-on`
// como la única opción, el comando se corrió «sin aceptar» y `.lore-mycelium` apareció en los
// dos árboles. El nombre invita a usarlo como consulta y hacía lo contrario. Ahora la
// escritura exige la opción explícita y, sin ella, el comando dice qué registraría y qué le
// falta, y sale con un código que no se lee como un «pasó».
for (const cli of entradas) {
  const nombre = cli.split(/[\/]/).pop();

  test(`${nombre}: receipt sin la opción NO escribe y sale con un código que no se lee como aprobado`, () => {
    const dir = arbol(base());
    const r = correrSinAceptar(cli, "receipt", dir);
    assert.equal(existsSync(join(dir, ".lore-mycelium")), false,
      "sin la opción de aceptación no se escribe nada: el nombre dice consulta y la consulta no graba");
    assert.notEqual(r.status, 0, "no sale con 0: 0 se lee como «pasó»");
    assert.match(r.out, /would record/i, "dice qué registraría");
    assert.match(r.out, /--accept-always-on/, "y qué le falta");
    assert.doesNotMatch(r.out, /MYCELIUM state recorded/i, "y no se lee como si lo hubiera registrado");
  });

  test(`${nombre}: receipt sin la opción no pisa un recibo que ya existe`, () => {
    const dir = arbol(base());
    const antes = correr(cli, "receipt", dir);
    assert.equal(antes.status, 0);
    const previo = readFileSync(join(dir, ".lore-mycelium"), "utf8");
    // El árbol cambia después: sin la opción, el recibo viejo sobrevive con sus bytes.
    writeFileSync(join(dir, "lore", "principios.md"), "# Principios\n\nUna ley más.\n");
    const r = correrSinAceptar(cli, "receipt", dir);
    assert.notEqual(r.status, 0);
    assert.equal(readFileSync(join(dir, ".lore-mycelium"), "utf8"), previo,
      "un chequeo no reescribe el estado de otro barrido");
  });

  test(`${nombre}: el recibo full dice que el barrido fue declarado y que nadie aprobó, y el archivo dice lo mismo`, () => {
    const dir = arbol(base()); const r = correr(cli, "receipt", dir, "--sweep-type", "full");
    const recibo = JSON.parse(readFileSync(join(dir, ".lore-mycelium"), "utf8")); assert.deepEqual([recibo.sweepType, recibo.approval], ["full", "none"]);
    assert.match(r.out, /declared as full by whoever recorded it/i); assert.match(r.out, /no one approved this state/i);
    assert.doesNotMatch(r.out, /This records the state of the tree after the FULL MYCELIUM sweep\./);
  });

  test(`${nombre}: ninguna bandera escribe asked ni bootstrap, tampoco con crecimiento material`, () => {
    for (const extra of [["--approval", "asked"], ["--approved"], ["--approved-by", "persona"], ["--sweep-type", "bootstrap"]]) {
      const dir = arbol(base()); correr(cli, "receipt", dir, ...extra); const archivo = join(dir, ".lore-mycelium");
      assert.equal(existsSync(archivo), false, `${extra.join(" ")}: una bandera que no existe se rechaza sin escribir`);
    }
    const dir = arbol(base()); correr(cli, "receipt", dir); writeFileSync(join(dir, "lore", "principios.md"), "x".repeat(9_000));
    const r = correr(cli, "receipt", dir); assert.equal(JSON.parse(readFileSync(join(dir, ".lore-mycelium"), "utf8")).approval, "none"); assert.match(r.out, /no one approved this state/i);
  });

  test(`${nombre}: la ayuda nombra --accept-always-on y no ofrece bootstrap`, () => { const ayuda = spawnSync("node", [cli, "--help"], { encoding: "utf8" }); const texto = ayuda.stdout + ayuda.stderr; assert.match(texto, /mycelium receipt.*--accept-always-on/); assert.doesNotMatch(texto, /bootstrap/); });

  test(`${nombre}: receipt sigue declarando su límite con la opción`, () => {
    const dir = arbol(base());
    const r = correr(cli, "receipt", dir);
    assert.equal(existsSync(join(dir, ".lore-mycelium")), true, "con la opción explícita sí escribe");
    assert.match(r.out, LIMITE_RECIBO);
  });
}

// --- sweepType: el receipt distingue entre escaneo estructural y escaneo completo ---
//
// El defecto corregido: el cierre de MYCELIUM no puede darse por hecho tras correr solo los
// escaneos estructurales. El receipt ahora registra qué tipo de escaneo se hizo, y su
// salida dice lo que no certifica.
for (const cli of entradas) {
  const nombre = cli.split(/[\\/]/).pop();

  test(`${nombre}: receipt --sweep-type structural registra sweepType structural y dice que no certifica el barrido completo`, () => {
    const dir = arbol(base());
    const r = correr(cli, "receipt", dir, "--sweep-type", "structural");
    assert.equal(r.status, 0);
    const receipt = JSON.parse(readFileSync(join(dir, ".lore-mycelium"), "utf8"));
    assert.equal(receipt.sweepType, "structural");
    assert.match(r.out, /STRUCTURAL scan/);
    assert.match(r.out, /does not certify that the full MYCELIUM sweep ran/);
  });

  test(`${nombre}: receipt --sweep-type full registra sweepType full y dice que el barrido completo corrio`, () => {
    const dir = arbol(base());
    const r = correr(cli, "receipt", dir, "--sweep-type", "full");
    assert.equal(r.status, 0);
    const receipt = JSON.parse(readFileSync(join(dir, ".lore-mycelium"), "utf8"));
    assert.equal(receipt.sweepType, "full");
    assert.match(r.out, /FULL MYCELIUM sweep/);
    assert.doesNotMatch(r.out, /does not certify that the full MYCELIUM sweep ran/);
  });

  test(`${nombre}: receipt sin --sweep-type default a structural`, () => {
    const dir = arbol(base());
    const r = correr(cli, "receipt", dir);
    assert.equal(r.status, 0);
    const receipt = JSON.parse(readFileSync(join(dir, ".lore-mycelium"), "utf8"));
    assert.equal(receipt.sweepType, "structural");
  });

  test(`${nombre}: receipt --sweep-type invalid sale con error`, () => {
    const dir = arbol(base());
    const r = correr(cli, "receipt", dir, "--sweep-type", "invalid");
    assert.notEqual(r.status, 0);
    assert.match(r.out, /Invalid --sweep-type/);
  });
}
