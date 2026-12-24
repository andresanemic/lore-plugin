// El corredor de pruebas del kit: `npm test` y `npm run test:release`. Descubre todas las pruebas del repositorio, les da un directorio
// de usuario y un temporal propios, corre cuatro archivos a la vez y dice cuánto tardó.
//   node scripts/test-release.mjs [--release] [archivo…]     LORE_TEST_TOPE=<n> cambia cuántos corren a la vez; LORE_TEST_TOPE_MS, cuánto puede tardar una prueba
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const AQUI = fileURLToPath(import.meta.url), RAIZ = resolve(dirname(AQUI), "..");
// Lo que ata una sesión a un host o apunta a la configuración de la persona no llega a las pruebas. NODE_TEST_CONTEXT haría que un
// corredor lanzado desde una prueba no corriera nada.
// Una prueba que no termina dejaría la suite esperando. El tope de Node la da por fallida, pero su proceso sigue vivo si dejó algo abierto:
// por eso el corredor mira además que la salida avance, y si no avanza en ese tiempo corta todo y falla (visto en Node 24.22.1, 2026-12-24). El archivo más lento tardó 346 s con el equipo cargado (2026-12-23).
const TOPE_POR_PRUEBA = Number(process.env.LORE_TEST_TOPE_MS) || 20 * 60_000;
const AJENAS = /^(?:CLAUDE_CODE_SESSION_ID|CLAUDE_CONFIG_DIR|CODEX_(?:HOME|TOOL_CALL_ID|THREAD_ID|SESSION_ID)|OPENCODE.*|XDG_.*_HOME|NODE_TEST_CONTEXT|LORE_NIVEL|LORE_RELEASE_GATE)$/;

/** Todo `*.test.mjs` del repositorio: los versionados y los nuevos que git no ignora, para que una prueba recién escrita también corra. */
export function archivosDePrueba(raiz) {
  const r = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "*.test.mjs"], { cwd: raiz, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`No se pudo listar las pruebas con git en ${raiz}: ${r.stderr || r.error?.message}`);
  return [...new Set(r.stdout.split(/\r?\n/).filter((f) => f && existsSync(join(raiz, f))))].sort();
}

/** El contrato (`CLAUDE.md` o `AGENTS.md`) que gobierna `dir` desde ahí o desde un ancestro, o null. */
export function contratoEncima(dir) {
  for (let actual = resolve(dir); ; actual = dirname(actual)) {
    const contrato = ["CLAUDE.md", "AGENTS.md"].map((nombre) => join(actual, nombre)).find((ruta) => existsSync(ruta));
    if (contrato) return contrato;
    if (dirname(actual) === actual) return null;
  }
}

/** Una carpeta nueva bajo `base` que hace de directorio de usuario y de temporal. */
export function entornoDeSuite(base) {
  const carpeta = mkdtempSync(join(realpathSync.native(base), "lore-suite-"));
  return Object.fromEntries(["HOME", "USERPROFILE", "TEMP", "TMP", "TMPDIR"].map((nombre) => [nombre, carpeta]));
}

/** Reportero de `node --test`: al final, pared, suma y los cinco archivos que más tardaron. */
export default async function* tiempos(eventos) {
  const inicio = performance.now(), porArchivo = new Map(), conPruebas = new Set(), abiertos = new Set();
  const corto = (f) => relative(RAIZ, f).replaceAll("\\", "/");
  for await (const { type, data } of eventos) {
    // Quien vigila la corrida lee esta línea si tiene que cortarla: es la única forma de saber qué archivo se quedó.
    const archivo = data?.nesting === 0 && data.name && /\.mjs$/.test(data.name) ? resolve(RAIZ, data.name) : null;
    if (archivo && type === "test:dequeue") { abiertos.add(archivo); if (process.env.LORE_TEST_ABIERTOS) try { writeFileSync(process.env.LORE_TEST_ABIERTOS, [...abiertos].map(corto).join("\n")); } catch { /* solo sirve para el aviso */ } }
    if (archivo && type === "test:complete") { abiertos.delete(archivo); if (process.env.LORE_TEST_ABIERTOS) try { writeFileSync(process.env.LORE_TEST_ABIERTOS, [...abiertos].map(corto).join("\n")); } catch { /* solo sirve para el aviso */ } }
    // Un archivo que termina antes de declarar una prueba sale verde con su propio nombre como única prueba.
    if (type === "test:pass" && data.file && resolve(RAIZ, data.name) !== resolve(data.file)) conPruebas.add(data.file);
    if ((type === "test:pass" || type === "test:fail") && data.nesting === 0 && data.file) porArchivo.set(data.file, (porArchivo.get(data.file) ?? 0) + data.details.duration_ms);
  }
  const vacios = [...porArchivo.keys()].filter((f) => !conPruebas.has(f)).map((f) => relative(RAIZ, f).replaceAll("\\", "/"));
  if (vacios.length) yield `\nArchivos sin ninguna prueba: ${vacios.join(", ")}\n`;
  const s = (ms) => `${(ms / 1000).toFixed(1)} s`, orden = [...porArchivo].sort(([, a], [, b]) => b - a);
  yield `\nPared: ${s(performance.now() - inicio)}. Suma: ${s(orden.reduce((suma, [, ms]) => suma + ms, 0))}. Archivos: ${orden.length}.\nLos más lentos:\n${orden.slice(0, 5).map(([f, ms]) => `  ${s(ms)}  ${relative(RAIZ, f).replaceAll("\\", "/")}\n`).join("")}`;
}

/** Corre Node con esos argumentos, deja pasar su salida y lo corta con todos sus hijos si pasa el tope sin una línea nueva. */
function correVigilado(args, env) {
  return new Promise((listo) => {
    const windows = process.platform === "win32", hijo = spawn(process.execPath, args, { cwd: RAIZ, stdio: ["inherit", "pipe", "inherit"], env, detached: !windows, windowsHide: true });
    let reloj = null, cortado = false;
    const abiertos = () => { try { return readFileSync(env.LORE_TEST_ABIERTOS, "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
    // En macOS y Linux la suite va en su propio grupo, y Ctrl-C no le llega: se le pasa.
    const pasa = (senal) => { try { process.kill(-hijo.pid, "SIGKILL"); } catch { /* ya terminó */ } process.exit(senal === "SIGINT" ? 130 : 143); };
    if (!windows) for (const senal of ["SIGINT", "SIGTERM"]) process.once(senal, pasa);
    const corta = () => { cortado = true; console.error(`Ninguna prueba avanzó en ${Math.round(TOPE_POR_PRUEBA / 1000)} s: se corta la corrida.${abiertos().length ? ` Seguían abiertos: ${abiertos().join(", ")}.` : ""}`); if (windows) spawnSync("taskkill", ["/PID", String(hijo.pid), "/T", "/F"], { stdio: "ignore" }); else try { process.kill(-hijo.pid, "SIGKILL"); } catch { /* ya terminó */ } };
    const avanza = () => { clearTimeout(reloj); reloj = setTimeout(corta, TOPE_POR_PRUEBA + 5_000); };
    avanza(); hijo.stdout.on("data", (parte) => { avanza(); process.stdout.write(parte); });
    hijo.on("error", () => { clearTimeout(reloj); listo(1); }); hijo.on("close", (codigo) => { clearTimeout(reloj); listo(cortado ? 1 : codigo ?? 1); });
  });
}

async function programa(args) {
  const release = args.includes("--release"), pedidos = args.filter((arg) => arg !== "--release"), extrana = pedidos.find((arg) => arg.startsWith("-"));
  const tope = process.env.LORE_TEST_TOPE ?? "4";
  if (extrana || !/^[1-9]\d*$/.test(tope)) { console.error(extrana ? `Opción desconocida: ${extrana}. Usa [--release] [archivo…].` : `LORE_TEST_TOPE tiene que ser un entero mayor que cero, y es «${tope}».`); return 2; }
  const contrato = contratoEncima(realpathSync.native(tmpdir()));
  if (contrato) { console.error(`La carpeta temporal ${tmpdir()} cuelga de un árbol con contrato (${contrato}): las pruebas lo leerían como propio y darían fallas falsas. Apunta TEMP, TMP y TMPDIR a otra carpeta.`); return 1; }
  const archivos = pedidos.length ? pedidos : archivosDePrueba(RAIZ);
  if (archivos.length === 0) { console.error("No hay pruebas que correr."); return 1; }
  const entorno = entornoDeSuite(tmpdir());
  try {
    return await correVigilado(["--test", `--test-concurrency=${tope}`, `--test-timeout=${TOPE_POR_PRUEBA}`, "--test-reporter=spec", "--test-reporter-destination=stdout", `--test-reporter=${pathToFileURL(AQUI).href}`, "--test-reporter-destination=stdout", ...archivos], { ...Object.fromEntries(Object.entries(process.env).filter(([nombre]) => !AJENAS.test(nombre))), ...entorno, LORE_TEST_ABIERTOS: join(entorno.HOME, "pruebas-abiertas.txt"), ...(release ? { LORE_RELEASE_GATE: "1" } : {}) });
  } finally { rmSync(entorno.HOME, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === AQUI) process.exitCode = await programa(process.argv.slice(2));
