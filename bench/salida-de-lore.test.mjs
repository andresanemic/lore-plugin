// Un árbol que salió de Lore: el kit deja de abrirlo, de escribir en él y de intervenir, y no lo gobierna el área que tiene encima.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { contextFor, exitedLore, openingRoots, resolveLoreRoot, treeRoot } from "../hooks/session-opening-context.mjs";
import adaptador from "../hooks/opencode-plugin.js";
import { readHookLog } from "../hooks/hook-log.mjs";

const kit = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BLOQUE = "<!-- lore:always-on -->\n- `lore/principios.md`\n<!-- /lore:always-on -->\n";
const LORE = { "lore/index.md": "# Índice\n", "lore/principios.md": "# P\n", "lore/enrutamiento.md": "# E\n" };
const SALIDA = "# Estado\n\nleave: · 2026-12-01 · se retira\n";

function arbol(t, archivos, base = mkdtempSync(join(tmpdir(), "salida-"))) {
  t.after(() => rmSync(base, { recursive: true, force: true }));
  for (const [ruta, texto] of Object.entries(archivos)) { mkdirSync(dirname(join(base, ruta)), { recursive: true }); writeFileSync(join(base, ruta), texto); }
  return base;
}
const salido = (t, mas = {}) => arbol(t, { ...LORE, "CLAUDE.md": "# Contrato\n", "FASES.md": SALIDA, ...mas });
const correr = (hook, args, carga) => { const r = spawnSync(process.execPath, [join(kit, "hooks", hook), ...args], { encoding: "utf8", input: JSON.stringify(carga) }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
const sesion = () => `salida-${process.pid}-${Math.random().toString(36).slice(2)}`;

test("un árbol que salió no recibe apertura, recibo, intervención, recordatorio ni línea federada, y el registro dice por qué", (t) => {
  const dir = salido(t), id = sesion(), abajo = join(dir, "lore");
  for (const cwd of [dir, abajo]) {
    assert.equal(correr("session-opening-hook.mjs", [], { cwd, session_id: id, source: "startup" }), "");
    assert.equal(correr("session-opening-hook.mjs", [], { cwd, session_id: id, source: "compact" }), "");
    assert.equal(correr("codex-guard.mjs", ["session_start"], { cwd, session_id: id }), "");
  }
  assert.equal(correr("codex-guard.mjs", ["user_prompt_submit"], { cwd: dir, session_id: id, turn_id: "t", nivel: "full" }), "");
  writeFileSync(join(dir, "lore", "principios.md"), "# P\ncambio\n");
  assert.equal(correr("codex-guard.mjs", ["post_tool_use"], { cwd: dir, session_id: id, turn_id: "t" }), "");
  for (const carpeta of [dir, abajo]) assert.equal(existsSync(join(carpeta, ".lore-mycelium")), false);
  const suyas = readHookLog({ limit: Infinity }).filter((entrada) => entrada.root === dir || entrada.root === abajo);
  assert.ok(suyas.some((entrada) => entrada.hook === "codex-guard.mjs" && entrada.result === "omitió" && entrada.cause === "árbol-que-salió-de-lore"));
});

test("el mismo árbol con el bloque de vuelta recibe todo otra vez", (t) => {
  const dir = salido(t, { "CLAUDE.md": BLOQUE }); const id = sesion();
  assert.match(correr("session-opening-hook.mjs", [], { cwd: dir, session_id: id, source: "startup" }), /lore\/index\.md/);
  correr("codex-guard.mjs", ["session_start"], { cwd: dir, session_id: id }); assert.equal(existsSync(join(dir, ".lore-mycelium")), true);
});

test("dentro de un área con Lore, un proyecto que salió no hereda su gobierno; uno vivo dentro de un área que salió no la abre", (t) => {
  const area = arbol(t, { ...LORE, "CLAUDE.md": BLOQUE, "FASES.md": "# F\n", "proyectos/salido/CLAUDE.md": "# C\n", "proyectos/salido/FASES.md": SALIDA, "proyectos/salido/src/a.txt": "" });
  for (const cwd of [join(area, "proyectos", "salido"), join(area, "proyectos", "salido", "src")]) { assert.equal(resolveLoreRoot(cwd), null); assert.equal(treeRoot(cwd), join(area, "proyectos", "salido")); assert.equal(contextFor(cwd), ""); }
  const otra = salido(t, { "proyectos/vivo/CLAUDE.md": BLOQUE, "proyectos/vivo/lore/index.md": "# I\n" }); const vivo = join(otra, "proyectos", "vivo");
  assert.deepEqual(openingRoots(vivo), [vivo]);
});

test("la marca con el bloque presente sigue gobernada; la parcial sin bloque, no; la marca citada en una frase o sin contrato que cambie no cuenta", (t) => {
  const con = (contrato, estado, mas = {}) => arbol(t, { ...LORE, "CLAUDE.md": contrato, "FASES.md": estado, ...mas });
  assert.equal(exitedLore(con(BLOQUE, SALIDA)), false);
  assert.equal(exitedLore(con("# C\n", SALIDA, { "AGENTS.md": BLOQUE })), false, "basta un contrato con el bloque");
  for (const marca of ["leave:partial · 2026-12-01 · en curso", "- `leave: · 2026-12-01 · se retira`", "**leave:** · 2026-12-01", "leave: 2026-12-01", "leave:"]) assert.equal(exitedLore(con("# C\n", `# E\r\n${marca}\r\n`)), true, marca);
  for (const frase of ["- leave: proyecto X se retira", "```\nleave:partial · 2026-12-01 · ejemplo\n```", "El modo escribe leave: al terminar.", "leave un día", "# Estado"]) assert.equal(exitedLore(con("# C\n", `${frase}\n`)), false, frase);
});

test("una operación abierta en un árbol que salió conserva su puerta de delegación, también desde una subcarpeta", async (t) => {
  const dir = salido(t, { "src/a.txt": "" }); const cli = (...a) => { const r = spawnSync(process.execPath, [join(kit, "scripts", "lore-plugin.mjs"), "operation", ...a], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr || r.stdout); return JSON.parse(r.stdout.trim().split(/\r?\n/).pop()); };
  const { id } = cli("hold", "--root", dir, "--json", JSON.stringify({ goal: "Cotejar", owner: "coordinador", authority: { spend: [] }, scope: "el árbol temporal", expected_effect: { kind: "none" }, done: "cotejo escrito", roles: ["worker", "verifier"], verifier: "otra" }));
  cli("authorize", "--root", dir, "--id", id, "--json", JSON.stringify({ by: "Andrés", words: "dale" }));
  const s = sesion(); correr("codex-guard.mjs", ["session_start"], { cwd: dir, session_id: s });
  for (const cwd of [dir, join(dir, "src")]) assert.match(correr("delegation-guard.mjs", [], { cwd, session_id: s, tool_name: "Bash", tool_input: { command: 'codex exec "haz algo"' } }), /deny/, cwd);
});

test("en OpenCode, un árbol que salió no recibe apertura, recibo, recordatorio ni intervención", async (t) => {
  for (const [dir, gobernado] of [[salido(t), false], [salido(t, { "CLAUDE.md": BLOQUE }), true]]) {
    const hooks = await adaptador.server({ directory: dir }); const sessionID = sesion(); const pedir = async () => { const salida = { system: [] }; await hooks["experimental.chat.system.transform"]({ sessionID }, salida); return salida.system; };
    await hooks.event({ event: { type: "session.created", properties: { info: { id: sessionID } } } });
    await hooks["chat.message"]({ sessionID, messageID: "m1" }, { message: { role: "user" } });
    assert.equal((await pedir()).length > 0, gobernado);
    writeFileSync(join(dir, "lore", "principios.md"), "# P\ncambio\n"); await hooks["tool.execute.after"]({ sessionID, tool: "edit", callID: "c", args: {} }, {});
    assert.equal((await pedir()).some((texto) => /cambios de criterio de esta sesión|mycelium receipt/.test(texto)), gobernado);
    assert.equal(existsSync(join(dir, ".lore-mycelium")), gobernado);
  }
});
