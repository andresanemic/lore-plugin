// El registro de los hooks (2.6.2, tramo C; criterios C-31 a C-34). Los hooks corren como proceso, con las cargas que manda el host, y se
// mira el archivo que dejan. El de cada prueba va a su propia carpeta por LORE_HOOK_LOG_DIR.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { HOOK_LOG_LIMIT_BYTES, HOOK_RESULTS, hookLogPath, logHook, readHookLog } from "../hooks/hook-log.mjs";
import { createArtifact } from "../skills/vespi/core/operation-state.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOOKS = join(repo, "hooks");

/** Un árbol con Lore, y un registro de hooks vacío para esta prueba. */
function escena() {
  const base = mkdtempSync(join(tmpdir(), "hook-log-"));
  const arbol = join(base, "arbol"); mkdirSync(join(arbol, "lore"), { recursive: true });
  writeFileSync(join(arbol, "AGENTS.md"), "# Contrato\n"); writeFileSync(join(arbol, "lore", "index.md"), "# Índice\n");
  const env = { ...process.env, LORE_HOOK_LOG_DIR: join(base, "registro"), LORE_ESTADO_DIR: join(base, "estado") };
  return { base, arbol, env };
}

const EVENTO = { SessionStart: ["Bash", {}], PreToolUse: ["Agent", {}], PostToolUse: ["Agent", {}], Stop: [null, {}], UserPromptSubmit: [null, { prompt: "hola" }], PostToolUseFailure: ["Bash", { error: "Exit code 1" }], PreCompact: [null, { trigger: "auto" }], SubagentStart: [null, { agent_id: "a1", agent_type: "default" }] };
/** Una ejecución por manejador de hooks.json y de claude-hooks.json, con su archivo, sus argumentos y una carga mínima de su evento. */
function ejecuciones(arbol) {
  const eventos = ["hooks.json", "claude-hooks.json"].flatMap((nombre) => Object.entries(JSON.parse(readFileSync(join(HOOKS, nombre), "utf8")).hooks));
  return eventos.flatMap(([evento, grupos]) => grupos.flatMap((grupo) => grupo.hooks.map(({ commandWindows }) => {
    const [, archivo] = /'hooks','([a-z-]+\.mjs)'/.exec(commandWindows);
    const [tool_name, resto] = EVENTO[evento];
    return { archivo, args: /href\)"(?: ([\w-]+))?$/.exec(commandWindows)[1]?.split(" ") ?? [],
      carga: { session_id: `s-${evento}`, cwd: arbol, turn_id: "t", source: "startup", ...(tool_name ? { tool_name, tool_input: { prompt: "hola", message: "hola", command: "ls", content: "x", new_string: "x" } } : {}), ...resto } };
  })));
}
const correr = ({ archivo, args = [], cruda, carga }, env) => spawnSync(process.execPath, [join(HOOKS, archivo), ...args], { input: cruda ?? JSON.stringify(carga), env, encoding: "utf8" });

test("cada manejador de hooks.json deja una línea por ejecución, con hook, evento, árbol y un resultado de la lista", () => {
  const { arbol, env } = escena(); const todas = ejecuciones(arbol); assert.ok(todas.length >= 9);
  for (const e of todas) assert.equal(correr(e, env).status, 0);
  const lineas = readHookLog({ env });
  assert.deepEqual(lineas.map((l) => l.hook), todas.map((e) => e.archivo));
  for (const l of lineas) {
    assert.ok(HOOK_RESULTS.includes(l.result) && l.result !== "falló", JSON.stringify(l)); assert.equal(l.root, resolve(arbol)); assert.ok(l.event);
    assert.equal(new Date(l.at).toISOString(), l.at); assert.ok(l.ms > 0);
  }
  assert.equal(lineas.find((l) => l.hook === "session-opening-hook.mjs").result, "habló", "el que entregó texto no calló");
});

test("el host sale de la ruta del registro de sesión, y si no se sabe es null", () => {
  const { arbol, env } = escena();
  for (const transcript_path of ["C:\\Users\\x\\.claude\\projects\\p\\s.jsonl", "/home/x/.codex/sessions/r.jsonl", undefined])
    correr({ archivo: "delegation-guard.mjs", carga: { cwd: arbol, tool_name: "Bash", tool_input: { command: "ls" }, transcript_path } }, env);
  assert.deepEqual(readHookLog({ env }).map((l) => l.host), ["claude-code", "codex", null]);
});

test("un registro de sesión inexistente deja «omitió» con su causa, y una entrada enorme también", () => {
  const { arbol, env } = escena();
  correr({ archivo: "postcompact-read-guard.mjs", carga: { session_id: "s", cwd: arbol, transcript_path: join(arbol, "no-existe.jsonl") } }, env);
  for (const [archivo, args, largo = 1_100_000] of [["delegation-guard.mjs", [], 17_000_000], ["session-opening-hook.mjs"], ["codex-guard.mjs", ["pre_tool_use"]]]) correr({ archivo, args, cruda: `{"x":"${"a".repeat(largo)}"}` }, env);
  assert.deepEqual(readHookLog({ env }).map(({ result, cause }) => [result, cause]), [["omitió", "registro-de-sesión-ilegible"], ["omitió", "entrada-mayor-que-16-MiB"], ...Array(2).fill(["omitió", "entrada-mayor-que-1-MiB"])]);
});

test("una entrada que no es JSON deja «falló» con la clase del error en todos los hooks, que salen con código 0", () => {
  const { arbol, env } = escena(); const todas = ejecuciones(arbol);
  for (const e of todas) { const r = correr({ ...e, cruda: "{no es json" }, env); assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, ""); }
  assert.deepEqual(readHookLog({ env }).map(({ result, cause }) => [result, cause]), todas.map(() => ["falló", "SyntaxError"]));
});

/** Un lanzamiento que la puerta niega: hay una operación abierta y ningún encargo. */
function negable(arbol) {
  const operacion = createArtifact({ goal: "g", owner: "o" }); operacion.tasks = [{ id: "t1", state: "proposed", output: { path: "salida.md" }, sources: ["encargo.md"], observations: [] }];
  writeFileSync(join(arbol, "encargo.md"), "# Encargo\n");
  writeFileSync(join(arbol, "FASES.md"), `# Estado\n\n<!-- vespi:operacion ${operacion.id} -->\n\n\`\`\`json\n${JSON.stringify(operacion)}\n\`\`\`\n<!-- /vespi:operacion ${operacion.id} -->\n`);
  return { archivo: "delegation-guard.mjs", carga: { session_id: "s", cwd: arbol, tool_name: "Agent", tool_input: { prompt: "haz algo" } } };
}

test("con el registro imposible de escribir, la puerta niega igual; con el registro sano, anota «negó»", () => {
  const { base, arbol, env } = escena(); const lanzamiento = negable(arbol); const archivo = join(base, "no-es-carpeta"); writeFileSync(archivo, "x");
  const roto = correr(lanzamiento, { ...env, LORE_HOOK_LOG_DIR: archivo }), sano = correr(lanzamiento, env);
  assert.match(roto.stdout, /"deny"/); assert.equal(roto.stdout, sano.stdout); assert.equal(roto.stderr, "");
  assert.deepEqual(readHookLog({ env }).map((l) => l.result), ["negó"]);
});

test("ninguna carga, válida o inválida, deja su texto en el registro ni en la copia rotada", () => {
  const { arbol, env } = escena(); const MARCA = "TEXTO-SECRETO-DEL-ENCARGO"; const todas = [...ejecuciones(arbol), negable(arbol)];
  const conMarca = (carga) => ({ ...carga, message: MARCA, ...(carga.tool_input ? { tool_input: Object.fromEntries(Object.keys(carga.tool_input).map((k) => [k, `${MARCA} codex exec`])) } : {}) });
  for (const e of todas) correr({ ...e, carga: conMarca(e.carga) }, env);
  // Dos formas de JSON inválido: con la primera, Node cita la entrada en el mensaje de su error.
  for (const e of todas) for (const cruda of [MARCA, `{"prompt": ${MARCA}}`]) correr({ ...e, cruda }, env);
  const lineas = readHookLog({ env, limit: 1000 }); assert.equal(lineas.length, todas.length * 3, "las ejecuciones con la marca dejaron línea");
  for (const r of ["falló", "negó"]) assert.ok(lineas.some((l) => l.result === r), r);
  while (readdirSync(hookLogPath(env)).length < 2) logHook({ hook: "x", event: "y", result: "calló", cause: "z".repeat(150) }, env);
  const textos = readdirSync(hookLogPath(env)).map((n) => readFileSync(join(hookLogPath(env), n), "utf8"));
  assert.ok(textos.some((t) => t.includes("delegation-guard.mjs")), "esas líneas siguen en el registro o en su copia");
  for (const t of textos) assert.ok(!t.includes(MARCA.slice(0, 6)));
});

test("al pasar de 1 MiB conserva una sola copia anterior, y una causa larga o con saltos ocupa una línea", () => {
  const { env } = escena();
  for (let i = 0; i < 9000; i += 1) logHook({ hook: "x", event: "y", result: "calló", cause: `a\n${"z".repeat(400)}` }, env);
  const archivos = readdirSync(hookLogPath(env)); assert.equal(archivos.length, 2);
  for (const a of archivos) assert.ok(statSync(join(hookLogPath(env), a)).size <= HOOK_LOG_LIMIT_BYTES);
  const [ultima] = readHookLog({ env, limit: 1 }); assert.equal(ultima.cause.length, 200); assert.ok(!ultima.cause.includes("\n"));
});

test("dos procesos que escriben a la vez no se pisan una línea, y una línea dañada no impide leer las demás", async () => {
  const { env } = escena();
  const guion = `import { logHook } from ${JSON.stringify(pathToFileURL(join(HOOKS, "hook-log.mjs")).href)}; for (let i = 0; i < 200; i += 1) logHook({ hook: "x", event: "y", result: "calló" });`;
  const escribir = () => new Promise((fin) => spawn(process.execPath, ["--input-type=module", "-e", guion], { env }).on("close", fin));
  await Promise.all([escribir(), escribir()]);
  assert.equal(readHookLog({ env, limit: 1000 }).length, 400);
  writeFileSync(join(hookLogPath(env), readdirSync(hookLogPath(env))[0]), "{a medias\n", { flag: "a" }); logHook({ hook: "z", event: "y", result: "calló" }, env);
  assert.equal(readHookLog({ env, limit: 1 })[0].hook, "z"); assert.equal(readHookLog({ env, limit: 1000 }).length, 401);
});

test("sin LORE_HOOK_LOG_DIR el registro va al directorio del kit, y leer uno que no existe devuelve una lista vacía", () => {
  const { base } = escena(); assert.equal(hookLogPath({ LORE_ESTADO_DIR: base }), join(base, ".lore-plugin"));
  assert.deepEqual(readHookLog({ env: { LORE_ESTADO_DIR: base } }), []); assert.equal(existsSync(join(base, ".lore-plugin")), false);
});

test("los manejadores de OpenCode registran con host opencode: calla, habla y niega; un evento ajeno no se registra", async (t) => {
  const { arbol, env } = escena(); const antes = process.env.LORE_HOOK_LOG_DIR; process.env.LORE_HOOK_LOG_DIR = env.LORE_HOOK_LOG_DIR; t.after(() => { process.env.LORE_HOOK_LOG_DIR = antes; });
  const { default: plugin } = await import("../hooks/opencode-plugin.js"); const hooks = await plugin.server({ directory: arbol });
  hooks.event({ event: { type: "message.updated" } });
  hooks.event({ event: { type: "session.created", properties: { info: { id: "oc-1" } } } });
  await hooks["experimental.chat.system.transform"]({ sessionID: "oc-1" }, { system: [] });
  await hooks["tool.execute.before"]({ sessionID: "oc-1", tool: "read", callID: "c" }, { args: { filePath: "x" } });
  negable(arbol);
  await assert.rejects(hooks["tool.execute.before"]({ sessionID: "oc-1", tool: "task", callID: "d" }, { args: { prompt: "haz algo" } }), /ayudante todavía no salió/);
  const lineas = readHookLog({ env }); assert.ok(lineas.every((l) => l.host === "opencode" && l.hook === "opencode-plugin.js" && l.root === resolve(arbol)));
  assert.deepEqual(lineas.map((l) => [l.event, l.result]), [["event", "calló"], ["experimental.chat.system.transform", "habló"], ["tool.execute.before", "calló"], ["tool.execute.before", "negó"]]);
});

test("toda prueba que corre un hook usa su carpeta temporal, y así no escribe en el registro de quien la corre", () => {
  for (const carpeta of ["bench", "scripts"]) for (const nombre of readdirSync(join(repo, carpeta), { recursive: true }).filter((n) => n.endsWith(".test.mjs"))) {
    const texto = readFileSync(join(repo, carpeta, nombre), "utf8");
    if (/(codex-guard|session-opening-hook|delivery-observer|delegation-guard|postcompact-read-guard)\.mjs|opencode-plugin\.js/.test(texto)) assert.match(texto, /temporal-propio\.mjs/, `${carpeta}/${nombre}`);
  }
});

test("el registro se lee de lo más viejo a lo más nuevo, también cuando hay dos archivos, y uno ilegible no tapa al otro", () => {
  const env = { ...process.env, LORE_HOOK_LOG_DIR: mkdtempSync(join(tmpdir(), "lore-orden-")) }; let n = 0;
  while (readdirSync(hookLogPath(env)).length < 2) logHook({ hook: `h${n += 1}`, event: "y", result: "calló", cause: "z".repeat(150) }, env);
  logHook({ hook: `h${n += 1}`, event: "y", result: "calló" }, env);
  const orden = readHookLog({ env, limit: Infinity }).map(({ hook }) => Number(hook.slice(1))); assert.deepEqual(orden, orden.toSorted((a, b) => a - b)); assert.equal(orden.at(-1), n);
  assert.deepEqual(readHookLog({ env, limit: 2 }).map(({ hook }) => hook), [`h${n - 1}`, `h${n}`]);
  // Donde va un archivo hay una carpeta: leerlo falla, y se cuenta lo que haya en el otro.
  const [viejo] = readdirSync(hookLogPath(env)).filter((nombre) => !readFileSync(join(hookLogPath(env), nombre), "utf8").includes(`"h${n}"`)); rmSync(join(hookLogPath(env), viejo)); mkdirSync(join(hookLogPath(env), viejo));
  assert.equal(readHookLog({ env }).at(-1).hook, `h${n}`);
});

test("una línea que quedó a medias no se lleva la siguiente, y en macOS y Linux el registro es solo de quien lo escribe", () => {
  const env = { ...process.env, LORE_HOOK_LOG_DIR: mkdtempSync(join(tmpdir(), "lore-medias-")) }, archivo = join(hookLogPath(env), "hooks.jsonl");
  logHook({ hook: "a", event: "y", result: "calló" }, env); writeFileSync(archivo, `${readFileSync(archivo, "utf8")}{"hook":"cort`);
  logHook({ hook: "b", event: "y", result: "negó" }, env); logHook({ hook: "c", event: "y", result: "habló" }, env);
  assert.deepEqual(readHookLog({ env }).map(({ hook }) => hook), ["a", "b", "c"]); assert.doesNotMatch(readFileSync(archivo, "utf8"), /\n\n/);
  if (process.platform !== "win32") assert.equal(statSync(archivo).mode & 0o077, 0);
});
