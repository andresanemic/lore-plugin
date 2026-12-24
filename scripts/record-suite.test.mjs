// El resultado guardado de la suite es el del corte, y se comprueba desde fuera (fila H4-14).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ORDEN, comprobarResultado, cuentasDe, informeDe } from "./record-suite.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."), { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const carpeta = (t) => { const dir = mkdtempSync(join(tmpdir(), "record-suite-")); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const sinContexto = () => { const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; return env; };  // sin esto, un node --test lanzado desde una prueba no cuenta nada

test("el guion, sobre una suite de mentira con cuentas conocidas, escribe esas cuentas y la versión", (t) => {
  const dir = carpeta(t), destino = join(dir, "SUITE_RESULT.txt"), cruda = join(dir, "salida.txt"); writeFileSync(destino, "el anterior\n");
  writeFileSync(join(dir, "mini.test.mjs"), `import test from "node:test"; import { existsSync } from "node:fs";\ntest("pasa", () => { if (existsSync(${JSON.stringify(destino)})) throw new Error("el anterior sigue ahí"); });\ntest("omitida", { skip: true }, () => {});\ntest("pendiente", { todo: true }, () => {});\n`);
  const orden = `"${process.execPath}" --test "${join(dir, "mini.test.mjs")}"`, corre = (cual) => spawnSync(process.execPath, [join(root, "scripts", "record-suite.mjs"), "--orden", cual, "--destino", destino, "--cruda", cruda], { encoding: "utf8", env: sinContexto() });
  const r = corre(orden); assert.equal(r.status, 0, r.stderr + r.stdout);
  const texto = readFileSync(destino, "utf8");
  for (const linea of [`Version: ${version}`, `Command: ${orden}`, "Tests: 3", "Passed: 1", "Failed: 0", "Skipped: 1", "Todo: 1", "Cancelled: 0"]) assert.ok(texto.split("\n").includes(linea), `${linea}\n${texto}`);
  assert.deepEqual(cuentasDe(readFileSync(cruda, "utf8")), { Tests: 3, Passed: 1, Failed: 0, Skipped: 1, Todo: 1, Cancelled: 0 });
  // Una corrida que no llega a contar no deja un resultado: queda el anterior.
  const rota = corre(`"${process.execPath}" -e "process.exit(3)"`); assert.equal(rota.status, 1); assert.match(rota.stderr, /«tests»/); assert.equal(readFileSync(destino, "utf8"), texto); assert.equal(existsSync(`${destino}.anterior`), false);
});

test("el archivo guardado, si está, es de esta versión y trae todas sus cuentas", () => {
  const archivo = join(root, "docs", "SUITE_RESULT.txt"); if (!existsSync(archivo)) return;  // mientras el guion corre, está apartado; que exista lo exige --check al cortar
  const texto = readFileSync(archivo, "utf8"); assert.ok(texto.split(/\r?\n/).includes(`Version: ${version}`));
  for (const campo of ["Command:", "HEAD SHA:", "Tests:", "Passed:", "Failed:", "Skipped:", "Todo:", "Cancelled:"]) assert.ok(texto.includes(`\n${campo}`), campo);
});

test("la comprobación desde fuera rechaza un resultado que no es el de la corrida, o que se guardó junto con otra cosa", (t) => {
  const salidaCruda = ["tests 3", "suites 0", "pass 1", "fail 0", "cancelled 0", "skipped 1", "todo 1"].map((l) => `ℹ ${l}`).join("\n");
  const arma = ({ mas = () => {}, cambia = (x) => x, luego = () => {}, salidaCruda: salida = salidaCruda } = {}) => {
    const raiz = carpeta(t), git = (...args) => execFileSync("git", ["-c", "user.name=p", "-c", "user.email=p@example.com", ...args], { cwd: raiz, encoding: "utf8" }).trim();
    git("init", "-q"); mkdirSync(join(raiz, "docs")); writeFileSync(join(raiz, "package.json"), '{"version":"9.9.9"}\n'); git("add", "-A"); git("commit", "-qm", "corte");
    writeFileSync(join(raiz, "docs", "SUITE_RESULT.txt"), cambia(informeDe({ version: "9.9.9", head: git("rev-parse", "HEAD"), node: "v24", fecha: "hoy", orden: ORDEN, cuentas: cuentasDe(salida) })));
    mas(raiz); git("add", "-A"); git("commit", "-qm", "resultado"); luego(raiz, git);
    return comprobarResultado({ raiz, salidaCruda: salida }).motivos.join("\n");
  };
  const escribe = (raiz, nombre, texto) => writeFileSync(join(raiz, nombre), texto);
  assert.equal(arma(), "");
  for (const [caso, dice] of [
    [{ cambia: (x) => x.replace("Passed: 1", "Passed: 2") }, /^Passed: el archivo dice 2 y la corrida, 1$/],
    [{ cambia: (x) => x.replace("Todo: 1\n", "") }, /^Todo: el archivo dice undefined/],
    [{ cambia: (x) => x.replace(ORDEN, `${ORDEN} uno.test.mjs`) }, /corrió «.*uno\.test\.mjs», y el corte se mide con/],
    [{ salidaCruda: salidaCruda.replace("fail 0", "fail 2") }, /^la suite no pasó: 2 fallas y 0 canceladas$/],
    [{ salidaCruda: salidaCruda.replace("cancelled 0", "cancelled 1") }, /^la suite no pasó: 0 fallas y 1 canceladas$/],
    [{ salidaCruda: `${salidaCruda}\nArchivos sin ninguna prueba: a.test.mjs\n` }, /^Archivos sin ninguna prueba: a\.test\.mjs$/],
    [{ mas: (raiz) => escribe(raiz, "otro.js", "x\n") }, /toca otro archivo: otro\.js/],
    [{ luego: (raiz) => escribe(raiz, "package.json", '{"version":"9.9.10"}\n') }, /la versión guardada \(9\.9\.9\)/],
    [{ luego: (raiz, git) => { escribe(raiz, "b.js", "x\n"); git("add", "-A"); git("commit", "-qm", "después"); } }, /hay commits después/],
    [{ cambia: (x) => x.replace(/HEAD SHA: .*/, `HEAD SHA: ${"0".repeat(40)}`) }, /no es el padre/],
    [{ luego: (raiz) => escribe(raiz, "docs/SUITE_RESULT.txt", "Version: 9.9.9\n") }, /cambió después del commit/],
  ]) assert.match(arma(caso), dice);
  assert.match(comprobarResultado({ raiz: carpeta(t), salidaCruda }).motivos.join(), /no existe/);
  assert.throws(() => cuentasDe(`${salidaCruda}\n${salidaCruda}`), /2 veces/); assert.throws(() => cuentasDe("ℹ tests 3"), /0 veces la cuenta «pass»/);
});
