// Tarea 13 del tramo D (H3-19): guardar criterio en el `lore/` o el `canon/` propios lo decide la persona, una vez por turno y por proyecto.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import test from "node:test";
import { snapshot, writeReceipt } from "../hooks/lore-state.mjs";

const hook = resolve(import.meta.dirname, "..", "hooks", "codex-guard.mjs");
const pon = (base, rel, texto) => { mkdirSync(dirname(join(base, rel)), { recursive: true }); writeFileSync(join(base, rel), texto); return join(base, rel); };
/** Una sesión sobre un árbol con Lore; `codex` manda su `turn_id`. */
function sesion(t, { codex = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "umbral-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  pon(dir, "CLAUDE.md", "# C\n"); pon(dir, "lore/principios.md", "# P\n"); pon(dir, "lore/index.md", "- [p](principios.md)\n");
  const id = `umbral-${randomUUID()}`; let n = 0;
  const llama = (evento, carga = {}) => execFileSync(process.execPath, [hook, evento], { encoding: "utf8", input: JSON.stringify({ cwd: dir, session_id: id, ...(codex ? { turn_id: "t1" } : {}), ...carga }) });
  const pre = (tool_name, tool_input, mas = {}) => { const out = llama("pre_tool_use", { tool_name, tool_input, tool_use_id: `u${n += 1}`, ...mas }); return out ? JSON.parse(out).hookSpecificOutput : null; };
  const corrio = (mas = {}) => llama("post_tool_use", { tool_name: "Write", tool_input: {}, tool_use_id: `u${n}`, ...mas });
  return { dir, llama, pre, corrio, escribe: (rel, mas) => pre("Write", { file_path: join(dir, rel) }, mas) };
}
const pregunta = (salida, rel) => { assert.equal(salida?.permissionDecision, "ask"); assert.ok(salida.permissionDecisionReason.includes(rel), salida.permissionDecisionReason); assert.match(salida.permissionDecisionReason, /(?:guardar|borrar o mover) criterio en el Lore de «/); };

test("la primera escritura del turno en lore/ o canon/ propios pregunta y nombra el archivo; las siguientes no", (t) => {
  const { escribe, corrio } = sesion(t);
  pregunta(escribe("lore/x.md"), "lore/x.md"); assert.equal(corrio(), "");
  assert.equal(escribe("lore/y.md"), null); assert.equal(escribe("canon/z.md"), null);
});

test("si la persona dijo que no, la siguiente vuelve a preguntar", (t) => { const { escribe } = sesion(t); pregunta(escribe("lore/x.md"), "lore/x.md"); pregunta(escribe("lore/x.md"), "lore/x.md"); });

test("el cierre que pasa y el mensaje siguiente de la persona reponen la pregunta", (t) => {
  for (const evento of ["stop", "turn_start"]) { const { escribe, corrio, llama } = sesion(t); escribe("lore/x.md"); corrio(); llama(evento); pregunta(escribe("canon/z.md"), "canon/z.md"); }
});

test("un cierre devuelto por el barrido no repone la pregunta; el que pasa, sí", (t) => {
  const { dir, escribe, corrio, llama } = sesion(t); llama("session_start");
  pregunta(escribe("lore/principios.md"), "lore/principios.md"); pon(dir, "lore/principios.md", "# Cambio\n"); corrio();
  assert.equal(JSON.parse(llama("stop")).decision, "block"); assert.equal(escribe("lore/index.md"), null, "el turno no terminó");
  writeReceipt(dir, snapshot(dir)); assert.equal(llama("stop"), ""); pregunta(escribe("lore/principios.md"), "lore/principios.md");
});

test("lo que no es criterio no pregunta nunca", (t) => {
  const { dir, escribe, pre } = sesion(t); pon(dir, "src/lore/dragones.md", "un juego con su carpeta lore\n");
  for (const rel of ["FASES.md", "acuerdo.md", "notas/n.md", "src/a.js", "CLAUDE.md", "explorelore/x.md", "src/lore/personajes.md"]) assert.equal(escribe(rel), null, rel);
  assert.equal(pre("Bash", { command: `cat "${join(dir, "lore", "x.md")}" > notas.md` }), null); assert.equal(pre("Read", { file_path: join(dir, "lore", "x.md") }), null);
});

test("una escritura por terminal en lore/ propio pregunta, y borrar la carpeta también", (t) => {
  const { dir, pre } = sesion(t);
  pregunta(pre("PowerShell", { command: `Set-Content '${join(dir, "lore", "x.md")}' 'a'` }), "lore/x.md"); pregunta(pre("Bash", { command: "echo a >> lore/x.md" }), "lore/x.md"); pregunta(pre("Bash", { command: "rm -rf lore" }), "lore");
});

test("el sí vale para ese proyecto: el de adentro pregunta aparte, y una pregunta nombra los dos lugares", (t) => {
  const { dir, escribe, pre, corrio } = sesion(t); pon(dir, "proyectos/uno/lore/index.md", "# i\n"); escribe("lore/x.md"); corrio();
  const dentro = escribe("proyectos/uno/lore/a.md"); pregunta(dentro, "lore/a.md"); assert.match(dentro.permissionDecisionReason, /«proyectos\/uno»/); corrio(); assert.equal(escribe("proyectos/uno/lore/b.md"), null);
  const vecino = sesion(t).dir, dos = sesion(t), ajeno = join(vecino, "lore", "v.md"), junta = () => dos.pre("Bash", { command: `echo a | tee lore/x.md "${ajeno}"` });
  const motivo = junta().permissionDecisionReason; assert.ok(motivo.includes(`Lore de «${basename(dos.dir)}»`), motivo); assert.match(motivo, /Lore de otro proyecto/); assert.ok(motivo.includes(vecino) && motivo.includes("lore/v.md"), motivo); dos.corrio(); assert.equal(junta(), null);
});

test("cada ayudante pregunta por su cuenta", (t) => { const { escribe, corrio } = sesion(t); escribe("lore/x.md"); corrio(); pregunta(escribe("lore/x.md", { agent_id: "a1" }), "lore/x.md"); });

test("un árbol que salió de Lore no pregunta", (t) => { const { dir, escribe } = sesion(t); pon(dir, "FASES.md", "# F\n\nleave: · 2026-12-01 · se retira\n"); assert.equal(escribe("lore/x.md"), null); });

test("en Codex se frena hasta el sí con su número en el chat, y vale por ese turno", (t) => {
  const { llama, pre } = sesion(t, { codex: true }), parche = { command: "*** Begin Patch\n*** Add File: lore/x.md\n+a\n*** End Patch" }, escribe = () => pre("apply_patch", parche);
  const primera = escribe(); assert.equal(primera.permissionDecision, "deny"); assert.match(primera.permissionDecisionReason, /guardar criterio en el Lore de «/); const [, code] = /«sí (\d{4})»/.exec(primera.permissionDecisionReason);
  llama("turn_start", { prompt: "dale" }); assert.equal(escribe().permissionDecision, "deny"); llama("turn_start", { prompt: `sí ${code}` }); assert.equal(escribe(), null); llama("turn_start", { prompt: "otra cosa" }); assert.equal(escribe().permissionDecision, "deny");
});
