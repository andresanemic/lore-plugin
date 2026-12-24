import "./temporal-propio.mjs";
// Lo que el kit dice no parece un error ni hace que el agente cuente que está obligado (Andrés, 2026-12-23).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { hostOf, returnToAgent } from "../hooks/hook-log.mjs";
import { ROUTINE } from "../hooks/lore-state.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const hooks = readdirSync(join(repo, "hooks")).filter((name) => /\.m?js$/.test(name));
// El código sin sus comentarios de línea: ahí se explica la historia, y puede citar el tono viejo.
const codigo = (name) => readFileSync(join(repo, "hooks", name), "utf8").split(/\r?\n/).filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line)).join("\n");
const VIEJO = /delegación bloqueada|mensaje bloqueado|no acreditad|fuera de tu jurisdicción|Lore Plugin (?:exige|requiere|obliga)|(?:el kit|la guardia) (?:exige|obliga|te pide)/i;

test("ningún aviso de los hooks usa el tono de una infracción", () => {
  for (const name of hooks) assert.doesNotMatch(codigo(name), VIEJO, name);
});
test("ningún hook escribe en la salida de error, que la persona ve en su terminal", () => {
  for (const name of hooks) assert.doesNotMatch(codigo(name), /stderr\.write|console\.(?:error|warn)/, name);
});

const claude = { transcript_path: "C:/Users/x/.claude/projects/p/s.jsonl", hook_event_name: "Stop" };
test("el cierre se devuelve sin mostrarse como error en Claude Code, y como siempre donde no se sabe", () => {
  assert.equal(hostOf(claude), "claude-code");
  assert.deepEqual(returnToAgent(claude, "x"), { hookSpecificOutput: { hookEventName: "Stop", additionalContext: "x" } });
  assert.equal(returnToAgent({ ...claude, hook_event_name: "SubagentStop" }, "x").hookSpecificOutput.hookEventName, "SubagentStop");
  for (const data of [{}, { transcript_path: "C:/Users/x/.codex/sessions/s.jsonl" }]) assert.deepEqual(returnToAgent(data, "x"), { decision: "block", reason: "x" });
});

function arbol() {
  const base = mkdtempSync(join(tmpdir(), "tono-")), root = join(base, "tienda"), registro = join(base, ".claude", "projects", "s.jsonl");
  mkdirSync(join(root, "lore"), { recursive: true }); mkdirSync(dirname(registro), { recursive: true });
  for (const [name, text] of [["CLAUDE.md", "# t\n"], ["FASES.md", "# Fases\n"], ["lore/index.md", "# Í\n"], ["lore/principios.md", "# P\n"], ["lore/identidad.md", "# I\n"]]) writeFileSync(join(root, name), text);
  writeFileSync(registro, "");
  return { base, root, registro };
}
const corre = (hook, args, input) => { const r = spawnSync(process.execPath, [join(repo, "hooks", hook), ...args], { input: JSON.stringify(input), encoding: "utf8" }); assert.equal(r.stderr, ""); return r.stdout ? JSON.parse(r.stdout) : null; };

test("en Claude Code el Lore cambiado y las lecturas tras compactar vuelven por la vía sin error", () => {
  const { root, registro } = arbol(), base = { session_id: `tono-${process.pid}`, cwd: root, transcript_path: registro };
  corre("codex-guard.mjs", ["session_start"], { ...base, hook_event_name: "SessionStart", source: "startup" });
  writeFileSync(join(root, "lore/principios.md"), "# P\n\n## 1. Nueva\n");
  const cierre = corre("codex-guard.mjs", ["stop"], { ...base, hook_event_name: "Stop" });
  assert.equal(cierre.decision, undefined);
  assert.match(cierre.hookSpecificOutput.additionalContext, /falta registrarlo.*mycelium receipt/s);
  assert.ok(cierre.hookSpecificOutput.additionalContext.includes(ROUTINE));
  writeFileSync(registro, `${JSON.stringify({ type: "system", subtype: "compact_boundary", uuid: `u-${process.pid}`, timestamp: "2026-12-23T00:00:00Z" })}\n`);
  const lecturas = corre("postcompact-read-guard.mjs", [], { ...base, hook_event_name: "Stop" });
  assert.equal(lecturas.decision, undefined);
  assert.match(lecturas.hookSpecificOutput.additionalContext, /^Después de compactar quedan \d+ lecturas pendientes/);
  assert.ok(lecturas.hookSpecificOutput.additionalContext.includes(ROUTINE));
});

test("la pregunta a la persona nombra el proyecto y los archivos, sin rutas largas", () => {
  const { root, registro } = arbol();
  const salida = corre("codex-guard.mjs", ["pre_tool_use"], { session_id: `p-${process.pid}`, cwd: root, transcript_path: registro, hook_event_name: "PreToolUse", tool_name: "Edit", tool_use_id: "a", tool_input: { file_path: join(root, "lore", "principios.md"), old_string: "P", new_string: "Q" } });
  assert.equal(salida.hookSpecificOutput.permissionDecision, "ask");
  assert.equal(salida.hookSpecificOutput.permissionDecisionReason, "Lore Plugin: ¿guardar criterio en el Lore de «tienda»? Archivos: lore/principios.md. Tu sí vale para guardar hasta que termine este turno.");
});

for (const cli of ["lore-plugin.mjs", "lore-cli.mjs"]) test(`${cli}: la ayuda de un subcomando de operation es la suya`, () => {
  const pide = (...args) => { const r = spawnSync(process.execPath, [join(repo, "scripts", cli), "operation", ...args], { encoding: "utf8" }); assert.equal(r.status, 0, args.join(" ")); assert.equal(r.stderr, ""); return r.stdout; };
  for (const args of [["plan", "--help"], ["help", "plan"], ["plan", "-h"]]) {
    const texto = pide(...args);
    assert.match(texto, /^operation plan --root/); assert.match(texto, /done_criterion/); assert.match(texto, /criteria:\[/); assert.doesNotMatch(texto, /^  (?:dispatch|hold|review)/m);
  }
  for (const args of [["--help"], ["help"], ["-h"], ["help", "nada"]]) assert.match(pide(...args), /^  verify /m);
});

// RC2, R5.1: en una sesión real de Codex el aviso llegó después de la respuesta, y el último mensaje quedó sin los enlaces pedidos.
test("la frase de un paso corriente pide que la respuesta final valga sola, en una sola frase más", async () => {
  const { ROUTINE } = await import("../hooks/lore-state.mjs");
  assert.match(ROUTINE, /respuesta final/); assert.match(ROUTINE, /enlaces/); assert.match(ROUTINE, /pendiente/);
  assert.match(ROUTINE, /sin comentarlo/);
  assert.ok(Buffer.byteLength(ROUTINE) <= 240, `pesa ${Buffer.byteLength(ROUTINE)} bytes`);
});
