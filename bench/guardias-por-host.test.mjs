import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { guardiasPorHost, tablaGuardias } from "../scripts/guardias-por-host.mjs";

const root = join(import.meta.dirname, "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const estado = (filas, id) => {
  const fila = filas.find((item) => item.guardia === id);
  return fila && [fila.claude, fila.codex, fila.opencode];
};

test("la tabla de guardias dice lo que cada host tiene conectado", () => {
  const filas = guardiasPorHost();
  assert.deepEqual(estado(filas, "reapertura tras compactar"), [true, true, false]);
  // hooks.json, que comparten Claude Code y Codex, solo marca ahí el comienzo del turno: no recuerda nada.
  assert.deepEqual(estado(filas, "recordatorio por turno"), [false, false, true]);
  // Claude Code no manda turn_id tras la herramienta: ahí lo atiende el cierre del turno.
  assert.deepEqual(estado(filas, "Lore escrito sin barrido"), [true, true, true]);
  for (const id of ["puerta de delegación", "registro de entregas", "aviso de apertura"]) {
    assert.deepEqual(estado(filas, id), [true, true, true], id);
  }
  assert.deepEqual(estado(filas, "pregunta por escritura ajena"), [true, true, true]);
  assert.deepEqual(estado(filas, "cambio en el Lore vecino"), [true, true, true]);
  assert.deepEqual(estado(filas, "pregunta por el Lore propio"), [true, true, true]);
  assert.deepEqual(estado(filas, "carpetas de la tarea"), [true, true, false]);
  assert.equal(filas.length, 10);
});

test("la tabla se deriva de los archivos: quitar una conexión la cambia", () => {
  const hooks = JSON.parse(read("hooks/hooks.json"));
  const adaptador = read("hooks/opencode-plugin.js");
  const guardia = read("hooks/codex-guard.mjs");
  assert.deepEqual(estado(guardiasPorHost({ guardia: guardia.replaceAll("ownLorePaths(jurisdiction", "otra("), adaptador: adaptador.replaceAll("ownLorePaths(desde", "otra(") }), "pregunta por el Lore propio"), [false, false, false]);
  delete hooks.hooks.Stop;
  assert.deepEqual(estado(guardiasPorHost({ hooks }), "reapertura tras compactar"), [false, false, false]);
  assert.deepEqual(estado(guardiasPorHost({ adaptador: adaptador.replaceAll("delegationBlock(", "otra(") }), "puerta de delegación"), [true, true, false]);
  assert.deepEqual(estado(guardiasPorHost({ adaptador: adaptador.replaceAll("await puertaDeDelegacion(", "// await puertaDeDelegacion(").replaceAll("delegationBlock({", "0; // delegationBlock({") }), "puerta de delegación"), [true, true, false]);
  assert.deepEqual(estado(guardiasPorHost({ manifiestoCodex: {} }), "puerta de delegación"), [true, false, true]);
  const soloHerramienta = JSON.parse(read("hooks/hooks.json"));
  soloHerramienta.hooks.Stop = soloHerramienta.hooks.Stop.map((grupo) => ({ ...grupo, hooks: grupo.hooks.filter((hook) => !hook.command.includes("codex-guard.mjs")) }));
  assert.deepEqual(estado(guardiasPorHost({ hooks: soloHerramienta }), "Lore escrito sin barrido"), [false, true, true]);
  assert.deepEqual(estado(guardiasPorHost({ hooks: soloHerramienta, guardia: guardia.replace('typeof data.turn_id !== "string"', "false") }), "Lore escrito sin barrido"), [true, true, true]);
});

test("el README dice el límite de OpenCode y la condición de Codex, y no su contrario", () => {
  const readme = read("README.md");
  assert.deepEqual(estado(guardiasPorHost(), "reapertura tras compactar"), [true, true, false]);
  for (const frase of ["and does not check that they were read", "y no comprueba que se hayan leído", "only after you approve them in `/hooks`", "solo después de que las apruebas en `/hooks`"]) assert.ok(readme.includes(frase), frase);
  assert.doesNotMatch(readme, /(?<!does not |not )checks? that they were read|(?<!no )comprueba que se hayan leído/);
});

test("el README repite el commit, la versión y la cuenta de módulos del kernel copiado", () => {
  const fuente = read("skills/vespi/core/kernel/SOURCE.md");
  const [, version] = fuente.match(/kernel \*\*(\d+\.\d+\.\d+)\*\*/);
  const [, commit] = fuente.match(/commit `([0-9a-f]{40})`/);
  const modulos = readdirSync(join(root, "skills/vespi/core/kernel")).filter((name) => name.endsWith(".js")).length;
  const readme = read("README.md");
  assert.equal(modulos, 11);
  for (const frase of [`Kernel ${version} is pinned at commit \`${commit}\`, and its eleven copied modules`, `El kernel ${version} está fijado en el commit \`${commit}\`, y sus once módulos copiados`]) assert.ok(readme.includes(frase), frase);
  assert.equal(readme.match(/[0-9a-f]{40}/g).filter((hash) => hash !== commit).length, 0, "hay otro hash de 40 caracteres en el README");
});

test("el README lleva la tabla vigente en los dos idiomas", () => {
  const readme = read("README.md").replaceAll("\r\n", "\n");
  assert.ok(readme.includes(tablaGuardias("en")), "falta la tabla en inglés o no coincide");
  assert.ok(readme.includes(tablaGuardias("es")), "falta la tabla en español o no coincide");
});

test("commands/nivel.md dice por host lo que hace el recordatorio por turno", () => {
  const fila = guardiasPorHost().find((f) => f.guardia === "recordatorio por turno"), texto = readFileSync(new URL("../commands/nivel.md", import.meta.url), "utf8");
  for (const [clave, nombre] of [["claude", "Claude Code"], ["codex", "Codex"], ["opencode", "OpenCode"]]) assert.match(texto, new RegExp(`^\\| ${nombre} \\| ${fila[clave] ? "en cada turno" : "solo al abrir"}`, "m"), nombre);
});

test("fuera de un árbol con Lore, los hooks no entregan nada", async (t) => {
  const vacio = mkdtempSync(join(tmpdir(), "sin-lore-")), env = { ...process.env, LORE_ESTADO_DIR: join(vacio, "estado") }; t.after(() => rmSync(vacio, { recursive: true, force: true }));
  const hooks = fileURLToPath(new URL("../hooks/", import.meta.url));
  for (const [archivo, orden, evento, mas] of [["session-opening-hook.mjs", null, "SessionStart", { source: "startup" }], ["codex-guard.mjs", "session_start", "SessionStart", { source: "startup" }], ["codex-guard.mjs", "user_prompt_submit", "UserPromptSubmit", { prompt: "hola" }], ["codex-guard.mjs", "stop", "Stop", {}]]) {
    const r = spawnSync(process.execPath, [join(hooks, archivo), ...(orden ? [orden] : [])], { input: JSON.stringify({ cwd: vacio, session_id: "sin-lore", hook_event_name: evento, ...mas }), encoding: "utf8", env, cwd: vacio });
    assert.equal(r.status, 0, r.stderr); assert.ok(["", "{}"].includes(r.stdout.trim()), `${archivo} ${orden}: ${r.stdout}`);
  }
  const { default: adaptador } = await import(pathToFileURL(join(hooks, "opencode-plugin.js")).href), plugin = await adaptador.server({ directory: vacio, worktree: vacio, project: { id: "prueba" } });
  const salida = { system: ["base"] }; await plugin["experimental.chat.system.transform"]({ sessionID: "sin-lore", model: {} }, salida); assert.deepEqual(salida.system, ["base"]);
});
