// Ayudantes de las pruebas de la CLI de operaciones: la corren como proceso y arman raíces temporales.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { SESSION_DIR } from "../hooks/lore-state.mjs";
import { loadOperationStateSync, operationsFileOf } from "../skills/vespi/core/operation-state.mjs";
import { proofAt } from "./verification-fixture.mjs";

// Las pruebas no dejan marcas a nombre de la sesión que las corre, ni dependen del host donde se lanzó la suite.
for (const nombre of ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "OPENCODE"]) delete process.env[nombre];

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "lore-plugin.mjs");
const MODULO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "operation-cli.mjs");
const execute = promisify(execFile);

function run(args, { input, cli = CLI, env } = {}) {
  const r = spawnSync(process.execPath, [cli, "operation", ...args], { encoding: "utf8", input, ...(env ? { env: { ...process.env, ...env } } : {}) });
  let json = null;
  const line = r.stdout.trim().split(/\r?\n/).filter(Boolean).pop();
  try { json = line ? JSON.parse(line) : null; } catch { json = null; }
  return { code: r.status, out: r.stdout, err: r.stderr, json };
}
const j = (o) => JSON.stringify(o);
const futuro = (ms = 600_000) => new Date(Date.now() + ms).toISOString();

function command(root, sub, payload, id, task, env = {}, probe) {
  const args = [...(probe ? ["--require", probe] : []), CLI, "operation", sub, "--root", root];
  if (id) args.push("--id", id);
  if (task) args.push("--task", task);
  args.push("--json", JSON.stringify(payload));
  return execute(process.execPath, args, { env: { ...process.env, ...env }, timeout: 8_000 });
}

async function waitForFile(path) {
  const end = Date.now() + 4_000;
  for (;;) {
    try { await access(path); return; }
    catch (error) { if (error.code !== "ENOENT" || Date.now() > end) throw error; }
    await delay(10);
  }
}

async function readyToReceive(root, id) {
  const output = join(root, "informe.md");
  await writeFile(output, "Entrega sintetica\n");
  const spec = { role: "worker", question: "Preparar entrega", scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura local", output: { path: output }, timeoutMs: 600_000, nextCheckAt: futuro() };
  assert.equal(run(["plan", "--root", root, "--id", id, "--json", j(spec)]).json.ok, true);
  assert.equal(run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "registro sintetico" })]).json.task.state, "running");
  return output;
}

// El mismo `run`, pero con el modulo de la operacion como proceso: sin la facade por delante.
// Es la via que dice el `usage()` y la que cualquiera copiaba del codigo.
function directo(args) {
  const r = spawnSync(process.execPath, [MODULO, ...args], { encoding: "utf8" });
  let json = null;
  const line = r.stdout.trim().split(/\r?\n/).filter(Boolean).pop();
  try { json = line ? JSON.parse(line) : null; } catch { json = null; }
  return { code: r.status, out: r.stdout, err: r.stderr, json };
}

async function proyecto(t) {
  const root = await mkdtemp(join(tmpdir(), "vespi-opcli-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

// Desde la 2.6.2 la primera operación de un proyecto nace en OPERACIONES.md. Un árbol de una versión anterior la guarda en FASES.md hasta
// mudarla, y eso se sigue probando: `conEstadoEnFases(t)` hace que, en esa prueba, `conOperacion` deje el estado como lo dejaba antes.
const antiguo = { activo: false };
export function conEstadoEnFases(t) { antiguo.activo = true; t.after(() => { antiguo.activo = false; }); }
export function estadoAFases(root) {
  const nuevo = join(root, "OPERACIONES.md"), texto = readFileSync(nuevo, "utf8");
  writeFileSync(join(root, "FASES.md"), `# FASES\n\n${texto.slice(texto.indexOf("## Operaciones"))}`); rmSync(nuevo);
}

async function conOperacion(t, { autorizar = true, enFases = antiguo.activo } = {}) {
  const root = await proyecto(t);
  const h = run(["hold", "--root", root, "--json", j({ goal: "Cotejar la propuesta", intent: "Cotejar la propuesta", owner: "coordinador", authority: { spend: [] }, scope: "solo el arbol temporal", expected_effect: { kind: "none" }, done: "evidencia observada y recibo persistido", roles: ["worker", "advisor", "verifier"], verifier: "coordinador" })]);
  assert.equal(h.code, 0, h.err);
  assert.equal(h.json.ok, true);
  const id = h.json.id;
  if (enFases) estadoAFases(root);
  if (autorizar) {
    const a = run(["authorize", "--root", root, "--id", id, "--json", j({ by: "Andres", words: "Publicar no; correr el cotejo si" })]);
    assert.equal(a.code, 0, a.err);
  }
  return { root, id };
}

const encargoDaimon = (root) => ({
  role: "daimon", question: "Que dicen las fuentes?", sources: ["https://example.test/norma"],
  output: { path: join(root, "daimon.md") }, timeoutMs: 600_000, nextCheckAt: futuro(60_000),
});

export { CLI, MODULO, execute, run, j, futuro, command, waitForFile, readyToReceive, directo, proyecto, conOperacion, encargoDaimon };

/** Las opciones que apuntan a una operación. */
/** Las marcas de qué operación sirve cada sesión, y una sesión de mentira que las limpia al terminar. */
export const marcas = () => { try { return readdirSync(SESSION_DIR).filter((name) => name.startsWith("sirve-")).sort(); } catch { return []; } };
export function conSesion(t) {
  const sesion = `prueba-cli-${process.pid}-${randomUUID().slice(0, 8)}`;
  t.after(() => { for (const name of marcas().filter((each) => each.startsWith(`sirve-${sesion}-`))) rmSync(join(SESSION_DIR, name), { force: true }); });
  const correr = (args, { cli = CLI, env = {} } = {}) => {
    const r = spawnSync(process.execPath, cli === CLI ? [CLI, "operation", ...args] : [cli, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_CODE_SESSION_ID: sesion, ...env } });
    const line = r.stdout.trim().split(/\r?\n/).filter(Boolean).pop();
    return { code: r.status, err: r.stderr, json: line ? JSON.parse(line) : null };
  };
  return { sesion, correr };
}

export const opcion = (root, id) => ["--root", root, "--id", id];
/** Planifica un encargo de lectura y devuelve su identificador. */
export const planificar = (root, id) => run(["plan", ...opcion(root, id), "--json", j(encargoDaimon(root))]).json.task;
export const bytesDeOperaciones = (root) => readFileSync(operationsFileOf(root));

const bien = (r) => { assert.equal(r.code, 0, r.err || r.out); return r.json; };

/** Una tarea de trabajador planificada, lanzada, recibida y revisada por alguien distinto de quien la hizo. */
export async function tareaRevisada(root, id, nombre = "informe.md") {
  const output = join(root, nombre);
  const spec = { role: "worker", question: `Preparar ${nombre}`, scope: "archivo temporal", done_criterion: "archivo presente", proof: "lectura local", output: { path: output }, timeoutMs: 600_000, nextCheckAt: futuro() };
  const { task } = bien(run(["plan", "--root", root, "--id", id, "--json", j(spec)]));
  const en = (sub, carga) => bien(run([sub, "--root", root, "--id", id, "--task", task, ...(carga ? ["--json", j(carga)] : [])]));
  en("dispatch", { hostName: "coordinador", model: "fixture", externalExecutor: "operador", launchEvidence: "registro sintetico" });
  await writeFile(output, "Entrega sintetica\n");
  en("receive");
  en("review", { verdict: "accepted", reviewer: "revisor/sesion-nueva", advisorRoute: { available: true, tool: "decide", observedBy: "coordinador" }, checked: ["scope", "sources", "risks"], notes: "ok" });
  return { task, output };
}

export async function operacionCerrada(t) {
  const { root, id } = await conOperacion(t);
  const { task, output } = await tareaRevisada(root, id);
  bien(run(["verify", "--root", root, "--id", id, "--task", task, "--json", j({ verifier: "coordinador", observed: true, evidence: proofAt(root, id) })]));
  bien(run(["integrate", "--root", root, "--id", id, "--task", task, "--json", j({ destination: output })]));
  assert.equal(bien(run(["close", "--root", root, "--id", id, "--json", j({ verification: { verified: true, by: "Andres", observed: true } })])).state, "closed");
  return { root, id };
}

export async function operacionCancelada(t) {
  const { root, id } = await conOperacion(t);
  bien(run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]));
  bien(run(["cancel", "--root", root, "--id", id, "--json", j({ by: "Andres", words: "ya no va" })]));
  assert.equal(loadOperationStateSync(root, id).state, "cancelled");
  return { root, id };
}

/** Raíz con contrato, índice y estado, y una operación autorizada. */
/** Una raíz con contrato. Con `puntero`, el otro nombre lleva la línea que escribe `create-project` y nada más. */
export async function conContrato(t, { canonico = "AGENTS.md", puntero = null } = {}) {
  const { root, id } = await conOperacion(t);
  await mkdir(join(root, "lore"), { recursive: true });
  if (puntero) await writeFile(join(root, puntero), puntero === "CLAUDE.md" ? "@AGENTS.md\n" : "Open `CLAUDE.md`: this tree's contract is there.\n");
  await writeFile(join(root, canonico), "# Contrato\n\n<!-- lore:always-on -->\n- `lore/index.md`\n- `FASES.md`\n<!-- /lore:always-on -->\n");
  await writeFile(join(root, "lore", "index.md"), "# Índice\n");
  return { root, id };
}
