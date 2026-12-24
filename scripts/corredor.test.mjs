// El corredor de `npm test`: qué descubre y con qué entorno lanza las pruebas (filas H4-08, H3-20 y H4-17).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { archivosDePrueba, contratoEncima } from "./test-release.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const carpeta = (t, nombre) => { const dir = mkdtempSync(join(tmpdir(), nombre)); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const ANOTA = `import test from "node:test"; import { writeFileSync } from "node:fs"; import { homedir, tmpdir } from "node:os";
const { HOME, USERPROFILE, TEMP, TMP, TMPDIR, CLAUDE_CODE_SESSION_ID, CLAUDE_CONFIG_DIR, CODEX_HOME, CODEX_TOOL_CALL_ID, LORE_RELEASE_GATE } = process.env;
test("anota", () => writeFileSync(process.env.LORE_ENTORNO_VISTO, JSON.stringify({ iguales: [HOME, USERPROFILE, TEMP, TMP, TMPDIR, homedir(), tmpdir()], ajenas: [CLAUDE_CODE_SESSION_ID, CLAUDE_CONFIG_DIR, CODEX_HOME, CODEX_TOOL_CALL_ID].filter(Boolean), puerta: LORE_RELEASE_GATE ?? null })));\n`;
const hija = (dir, texto = ANOTA) => { const archivo = join(dir, "hija.test.mjs"); writeFileSync(archivo, texto); return archivo; };
const corredor = (args, env = {}) => spawnSync(process.execPath, [join(repo, "scripts", "test-release.mjs"), ...args], { encoding: "utf8", env: { ...process.env, ...env }, timeout: 100_000 });

test("el corredor descubre todas las pruebas versionadas, y npm test lo usa", () => {
  const git = execFileSync("git", ["ls-files", "*.test.mjs"], { cwd: repo, encoding: "utf8" }).split("\n").filter((f) => f && existsSync(join(repo, f)));
  const vistas = archivosDePrueba(repo); assert.ok(git.length > 100); assert.deepEqual(git.filter((f) => !vistas.includes(f)), []);
  const { scripts } = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
  assert.doesNotMatch(scripts.test, /\.test\.mjs/); assert.match(scripts.test, /node scripts\/test-release\.mjs$/); assert.match(scripts["test:release"], /test-release\.mjs --release$/);
});

test("una prueba nueva que todavía no está en git también corre; una ignorada, no", (t) => {
  const dir = carpeta(t, "descubre-"); execFileSync("git", ["init", "-q"], { cwd: dir }); mkdirSync(join(dir, "skills", "x"), { recursive: true });
  for (const f of ["a.test.mjs", "skills/x/b.test.mjs", "fuera.test.mjs", "c.mjs"]) writeFileSync(join(dir, f), ""); writeFileSync(join(dir, ".gitignore"), "fuera.test.mjs\n");
  assert.deepEqual(archivosDePrueba(dir), ["a.test.mjs", "skills/x/b.test.mjs"]);
});

test("las pruebas reciben un directorio de usuario y un temporal nuevos, sin nada de la sesión de quien las corre, y el corredor los borra", (t) => {
  const base = carpeta(t, "corredor-"), suyo = join(base, "hogar-de-la-persona"), visto = join(base, "visto.json"); mkdirSync(suyo);
  for (const [args, puerta] of [[[], null], [["--release"], "1"]]) {
    const r = corredor([...args, hija(base)], { HOME: suyo, USERPROFILE: suyo, TEMP: base, TMP: base, TMPDIR: base, LORE_ENTORNO_VISTO: visto, CLAUDE_CODE_SESSION_ID: "s", CLAUDE_CONFIG_DIR: suyo, CODEX_HOME: suyo, CODEX_TOOL_CALL_ID: "x" });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const { iguales, ajenas, puerta: vista } = JSON.parse(readFileSync(visto, "utf8")), [HOME] = iguales;
    assert.deepEqual(new Set(iguales).size, 1, iguales.join("\n")); assert.notEqual(HOME, suyo); assert.match(HOME, /lore-suite-/); assert.equal(contratoEncima(HOME), null);
    assert.equal(existsSync(HOME), false, "la borró al terminar"); assert.deepEqual(ajenas, []); assert.equal(vista, puerta);
    assert.match(r.stdout, /Pared: [\d.]+ s\. Suma: [\d.]+ s\. Archivos: 1\.\nLos más lentos:/); assert.match(r.stdout, /tests 1/);
  }
});

test("un archivo que termina antes de declarar una prueba se nombra; uno con pruebas, no", (t) => {
  const r = corredor([hija(carpeta(t, "vacio-"), "process.exit(0);\n")]); assert.match(r.stdout, /Archivos sin ninguna prueba: .*hija\.test\.mjs/);
  assert.doesNotMatch(corredor([hija(carpeta(t, "lleno-"), 'import test from "node:test"; test("sí", () => {});\n')]).stdout, /Archivos sin ninguna prueba/);
});

test("una prueba que no termina se corta y hace fallar al corredor", (t) => {
  const inicio = performance.now(), r = corredor([hija(carpeta(t, "cuelga-"), 'import test from "node:test"; test("espera", () => new Promise(() => setInterval(() => {}, 1000)));\n')], { LORE_TEST_TOPE_MS: "1500" });
  assert.notEqual(r.status, 0, r.stdout); assert.ok(performance.now() - inicio < 30_000);
});

// En Node 22 el tope de `--test-timeout` cuenta el archivo entero y no cada prueba: ahí una suite así sí se corta, y el corredor no puede evitarlo.
test("una suite sana que dura más que el tope no se corta: cada línea nueva lo renueva", { skip: Number(process.versions.node.split(".")[0]) < 24 && "Node 22 mide el tope por archivo" }, (t) => {
  const texto = `import test from "node:test";\n${Array.from({ length: 7 }, (_, i) => `test("p${i}", () => new Promise((r) => setTimeout(r, 1400)));`).join("\n")}\n`;
  const inicio = performance.now(), r = corredor([hija(carpeta(t, "larga-"), texto)], { LORE_TEST_TOPE_MS: "2000" });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.ok(performance.now() - inicio > 7_000, "duró más que el tope y su margen");
});
test("un archivo que se cuelga sin escribir nada se corta y se nombra", (t) => {
  const inicio = performance.now(), r = corredor([hija(carpeta(t, "muda-"), "for (;;) {}\n")], { LORE_TEST_TOPE_MS: "1500" });
  assert.notEqual(r.status, 0, r.stdout); assert.ok(performance.now() - inicio < 30_000); assert.match(r.stdout + r.stderr, /hija\.test\.mjs/);
});
test("si el proceso de pruebas muere de golpe, el corredor no lo da por bueno", (t) => {
  const r = corredor([hija(carpeta(t, "muerta-"), 'import test from "node:test"; test("mata", () => { process.kill(process.ppid, "SIGKILL"); return new Promise((r) => setTimeout(r, 500)); });\n')]);
  assert.notEqual(r.status, 0, r.stdout);
});

test("una prueba que falla hace fallar al corredor", (t) => {
  const r = corredor([hija(carpeta(t, "falla-"), 'import test from "node:test"; test("no", () => { throw new Error("x"); });\n')]);
  assert.equal(r.status, 1, r.stdout);
});

test("con el temporal dentro de un árbol con contrato, el corredor se niega y no lanza ninguna prueba", (t) => {
  for (const contrato of ["AGENTS.md", "CLAUDE.md"]) {
    const arbol = carpeta(t, "con-contrato-"), dentro = join(arbol, "a", "tmp"), visto = join(arbol, "visto.json"); writeFileSync(join(arbol, contrato), "# contrato\n"); mkdirSync(dentro, { recursive: true });
    const r = corredor([hija(arbol)], { TEMP: dentro, TMP: dentro, TMPDIR: dentro, LORE_ENTORNO_VISTO: visto });
    assert.equal(r.status, 1); assert.ok(r.stderr.includes(contrato), r.stderr); assert.equal(existsSync(visto), false);
  }
});

test("una opción o un tope que no se entienden se dicen, y no corre nada", (t) => {
  const archivo = hija(carpeta(t, "opcion-")), visto = `${archivo}.json`;
  for (const [args, env, dice] of [[["--grupo"], {}, /Opción desconocida: --grupo/], [[], { LORE_TEST_TOPE: "muchos" }, /LORE_TEST_TOPE/], [[], { LORE_TEST_TOPE: "0" }, /LORE_TEST_TOPE/]]) {
    const r = corredor([...args, archivo], { ...env, LORE_ENTORNO_VISTO: visto }); assert.equal(r.status, 2); assert.match(r.stderr, dice); assert.equal(existsSync(visto), false);
  }
});
