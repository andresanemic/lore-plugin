// Corre la suite del corte y guarda su resultado en docs/SUITE_RESULT.txt. Después, `--check` lo comprueba desde fuera.
//   node scripts/record-suite.mjs [--orden "<comando>"] [--destino <archivo>] [--cruda <archivo>]
//   node scripts/record-suite.mjs --check --cruda <archivo>      compara lo guardado con la salida de esa corrida; sale 1 si no cuadra
// El archivo se guarda en un commit propio, encima del commit que se corrió. Mientras la suite corre, el resultado anterior se aparta, y
// vuelve a su lugar si la corrida no termina: nunca hay uno provisional.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = fileURLToPath(import.meta.url), RAIZ = resolve(dirname(AQUI), "..");
const GUARDADO = "docs/SUITE_RESULT.txt", ORDEN = "node scripts/test-release.mjs --release"; export { ORDEN };
const CUENTAS = [["tests", "Tests"], ["pass", "Passed"], ["fail", "Failed"], ["skipped", "Skipped"], ["todo", "Todo"], ["cancelled", "Cancelled"]];
const git = (raiz, ...args) => { const r = spawnSync("git", args, { cwd: raiz, encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : null; };
const versionDe = (raiz) => JSON.parse(readFileSync(join(raiz, "package.json"), "utf8")).version;

/** Las seis cuentas que imprime `node --test`. Si falta una o hay dos corridas en la misma salida, lanza: una cuenta que no se leyó no es cero. */
export function cuentasDe(salida) {
  return Object.fromEntries(CUENTAS.map(([nombre, campo]) => {
    const vistas = [...salida.replace(/\u001b\[[0-9;]*m/g, "").matchAll(new RegExp(`^(?:# |ℹ )${nombre} (\\d+)\\s*$`, "gm"))];
    if (vistas.length !== 1) throw new Error(`La salida de la suite trae ${vistas.length} veces la cuenta «${nombre}», y tiene que traerla una.`);
    return [campo, Number(vistas[0][1])];
  }));
}

export function informeDe({ version, head, node, fecha, orden, cuentas }) {
  return ["Lore Plugin kit suite result", `Version: ${version}`, `Date (UTC): ${fecha}`, `Node version: ${node}`, `HEAD SHA: ${head}`,
    "The HEAD SHA is the commit the suite ran on: the parent of the commit that stores this file.", `Command: ${orden}`,
    ...CUENTAS.map(([, campo]) => `${campo}: ${cuentas[campo]}`), ""].join("\n");
}

/** ¿El resultado guardado es el de esa corrida, de esta versión, y se guardó sin tocar nada más? */
export function comprobarResultado({ raiz = RAIZ, salidaCruda }) {
  const archivo = join(raiz, GUARDADO), motivos = [];
  if (!existsSync(archivo)) return { ok: false, motivos: [`${GUARDADO} no existe`] };
  const texto = readFileSync(archivo, "utf8"), campo = (nombre) => texto.match(new RegExp(`^${nombre}: (.*)$`, "m"))?.[1]?.trim();
  if (campo("Version") !== versionDe(raiz)) motivos.push(`la versión guardada (${campo("Version")}) no es la del paquete (${versionDe(raiz)})`);
  if (campo("Command") !== ORDEN) motivos.push(`corrió «${campo("Command")}», y el corte se mide con «${ORDEN}»`);
  const vacios = salidaCruda.match(/^Archivos sin ninguna prueba: .*$/m); if (vacios) motivos.push(vacios[0]);
  const guardo = git(raiz, "log", "-1", "--format=%H", "--", GUARDADO), padre = guardo && git(raiz, "rev-parse", `${guardo}^`);
  if (!guardo) motivos.push(`${GUARDADO} no está en ningún commit`);
  else {
    if (git(raiz, "status", "--porcelain", "--", GUARDADO)) motivos.push(`${GUARDADO} cambió después del commit que lo guardó`);
    if (campo("HEAD SHA") !== padre) motivos.push(`el commit que corrió (${campo("HEAD SHA")}) no es el padre (${padre}) del commit que lo guarda`);
    const otros = (git(raiz, "diff", "--name-only", `${guardo}^`, guardo) ?? "").split(/\r?\n/).filter((f) => f && f !== GUARDADO);
    if (otros.length) motivos.push(`el commit que lo guarda toca otro archivo: ${otros.join(", ")}`);
    if (git(raiz, "rev-parse", "HEAD") !== guardo) motivos.push("hay commits después del que lo guarda: lo que se publica no es lo que se probó");
  }
  let cuentas = null; try { cuentas = cuentasDe(salidaCruda); } catch (error) { motivos.push(error.message); }
  for (const [, nombre] of cuentas ? CUENTAS : []) if (campo(nombre) !== String(cuentas[nombre])) motivos.push(`${nombre}: el archivo dice ${campo(nombre)} y la corrida, ${cuentas[nombre]}`);
  if (cuentas && (cuentas.Failed || cuentas.Cancelled)) motivos.push(`la suite no pasó: ${cuentas.Failed} fallas y ${cuentas.Cancelled} canceladas`);
  return { ok: motivos.length === 0, motivos };
}

async function correr({ orden, destino, cruda }) {
  const head = git(RAIZ, "rev-parse", "HEAD"); if (!head) throw new Error("No se pudo leer el commit actual.");
  if (destino === join(RAIZ, GUARDADO)) { const sucio = git(RAIZ, "status", "--porcelain"); if (sucio) throw new Error(`Hay cambios sin commit, y el resultado se guarda a nombre de ${head}:\n${sucio}`); }
  const apartado = `${destino}.anterior`; if (existsSync(destino)) renameSync(destino, apartado);
  try {
    const hijo = spawn(orden, { cwd: RAIZ, shell: true }); let salida = "";
    for (const [flujo, eco] of [[hijo.stdout, process.stdout], [hijo.stderr, process.stderr]]) flujo.setEncoding("utf8").on("data", (parte) => { if (flujo === hijo.stdout) salida += parte; eco.write(parte); });
    const codigo = await new Promise((listo, falla) => { hijo.once("error", falla); hijo.once("close", listo); });
    if (cruda) writeFileSync(cruda, salida);
    const informe = informeDe({ version: versionDe(RAIZ), head, node: process.version, fecha: new Date().toISOString(), orden, cuentas: cuentasDe(salida) });
    mkdirSync(dirname(destino), { recursive: true }); writeFileSync(destino, informe); rmSync(apartado, { force: true });
    return codigo ?? 1;
  } finally { if (existsSync(apartado)) renameSync(apartado, destino); }
}

if (process.argv[1] && resolve(process.argv[1]) === AQUI) {
  const args = process.argv.slice(2), valor = (nombre) => { const i = args.indexOf(nombre); return i < 0 ? null : args[i + 1] ?? null; };
  const cruda = valor("--cruda");
  try {
    if (args.includes("--check")) {
      if (!cruda) throw new Error("--check necesita --cruda <archivo>: la salida de la corrida que se guardó.");
      const { ok, motivos } = comprobarResultado({ salidaCruda: readFileSync(cruda, "utf8") });
      console.log(ok ? `${GUARDADO} es el resultado de esa corrida.` : `${GUARDADO} no cuadra:\n${motivos.map((motivo) => `- ${motivo}`).join("\n")}`);
      process.exitCode = ok ? 0 : 1;
    } else process.exitCode = await correr({ orden: valor("--orden") ?? ORDEN, destino: resolve(valor("--destino") ?? join(RAIZ, GUARDADO)), cruda });
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
