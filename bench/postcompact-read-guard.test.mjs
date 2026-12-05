import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "postcompact-read-"));
const area = join(root, "area");
const project = join(area, "proyectos", "proyecto");
for (const tree of [area, project]) {
  mkdirSync(join(tree, "lore"), { recursive: true });
  for (const file of ["CLAUDE.md", "lore/index.md", "lore/identidad.md", "lore/principios.md", "FASES.md"]) writeFileSync(join(tree, file), "# Fixture\n");
}
const hook = fileURLToPath(new URL("../hooks/postcompact-read-guard.mjs", import.meta.url));
const transcript = join(root, "session.jsonl");
const boundary = { type: "system", subtype: "compact_boundary" };
const reads = (files) => files.flatMap((file, i) => [
  { type: "assistant", message: { content: [{ type: "tool_use", id: `r${i}`, name: "Read", input: { file_path: file } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: `r${i}`, content: "# Fixture" }] } },
]);
const files = [project, area].flatMap((tree) => ["CLAUDE.md", "lore/index.md", "lore/identidad.md", "lore/principios.md", "FASES.md"].map((file) => join(tree, file)));
const run = (entries, extra = {}) => {
  writeFileSync(transcript, entries.map(JSON.stringify).join("\n") + "\n");
  const output = execFileSync(process.execPath, [hook], { input: JSON.stringify({ cwd: project, transcript_path: transcript, ...extra }), encoding: "utf8" });
  return output ? JSON.parse(output) : null;
};

test("sin compactación no exige lecturas", () => assert.equal(run([]), null));
test("un registro JSON nulo no silencia una compactación posterior", () => assert.ok(run([null, boundary])));
test("tras compactar bloquea el cierre sin lecturas y lo suelta tras devolverlo una vez", () => {
  const first = run([boundary]);
  assert.equal(first.decision, "block");
  assert.match(first.reason, /lore[/\\]index\.md/);
  assert.match(first.reason, /el costo no es motivo/);
  assert.doesNotMatch(first.reason, /declara la carga pendiente/);
  const retry = run([boundary], { stop_hook_active: true });
  assert.equal(retry.decision, undefined);
  assert.match(retry.systemMessage, /no acreditada/);
});
test("exige índice del área y no acepta lecturas anteriores a compactar", () => {
  assert.ok(run([...reads(files), boundary]));
  for (const name of ["lore/index.md", "FASES.md"]) {
    const missing = join(area, name);
    const result = run([boundary, ...reads(files.filter((file) => file !== missing))]);
    assert.equal(result.decision, "block");
    assert.match(result.reason, new RegExp(missing.replaceAll("\\", "\\\\")));
  }
});
test("solo una lectura con resultado exitoso acredita el archivo", () => {
  assert.equal(run([boundary, ...reads(files)]), null);
  const failed = reads(files); failed.at(-1).message.content[0].is_error = true;
  assert.ok(run([boundary, ...failed]));
  assert.ok(run([boundary, ...reads(files).filter((entry) => entry.type !== "user")]));
  const partial = reads(files); partial[0].message.content[0].input.limit = 1;
  assert.ok(run([boundary, ...partial]));
});
test("un archivo mayor que el tope de lectura del host se acredita leyéndolo desde su inicio", () => {
  const big = join(project, "FASES.md");
  const at = files.indexOf(big) * 2;
  writeFileSync(big, "x".repeat(400 * 1024));
  try {
    const head = reads(files); head[at].message.content[0].input.limit = 70;
    assert.equal(run([boundary, ...head]), null);
    const middle = reads(files); Object.assign(middle[at].message.content[0].input, { offset: 100, limit: 70 });
    assert.ok(run([boundary, ...middle]));
  } finally { writeFileSync(big, "# Fixture\n"); }
});
test("un archivo leído completo por tramos exitosos se acredita; con un tramo faltante no", () => {
  const big = join(project, "FASES.md");
  const lines = Array.from({ length: 12 }, (_, i) => `linea ${i + 1}`);
  writeFileSync(big, lines.join("\n") + "\n");
  const tramo = (id, desde, hasta) => [
    { type: "assistant", message: { content: [{ type: "tool_use", id, name: "Read", input: { file_path: big, offset: desde, limit: hasta - desde + 1 } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: lines.slice(desde - 1, hasta).map((text, i) => `${String(desde + i).padStart(6)}\t${text}`).join("\n") }] } },
  ];
  const otros = reads(files.filter((file) => file !== big));
  try {
    assert.equal(run([boundary, ...otros, ...tramo("s1", 1, 5), ...tramo("s2", 6, 12)]), null);
    assert.ok(run([boundary, ...otros, ...tramo("s1", 1, 5), ...tramo("s2", 7, 12)]));
    assert.ok(run([boundary, ...otros, ...tramo("s1", 1, 5)]));
  } finally { writeFileSync(big, "# Fixture\n"); }
});
// Registro de sesión de Codex: la compactación es un registro `compacted`, no hay herramienta Read y se lee con un comando cuyo resultado trae exit_code.
const codexBoundary = { type: "compacted", payload: { message: "" } };
const codexRead = (file, i, { command = "Get-Content -Raw", exit = 0 } = {}) => [
  { type: "response_item", payload: { type: "custom_tool_call", call_id: `c${i}`, name: "exec", input: `text(await tools.exec_command({cmd:"${command} ${file.replaceAll("\\", "\\\\")}"}));` } },
  { type: "response_item", payload: { type: "custom_tool_call_output", call_id: `c${i}`, output: [{ type: "input_text", text: JSON.stringify({ exit_code: exit, output: "x" }) }] } },
];
test("en Codex la compactación se reconoce y una lectura por comando con exit_code 0 acredita el archivo", () => {
  assert.equal(run([codexBoundary, ...files.flatMap((file, i) => codexRead(file, i))]), null);
  const sinUno = run([codexBoundary, ...files.slice(1).flatMap((file, i) => codexRead(file, i))]);
  assert.equal(sinUno.decision, "block");
  assert.match(sinUno.reason, /CLAUDE\.md/);
  assert.equal(run([codexBoundary]).decision, "block");
  assert.equal(run([codexBoundary], { stop_hook_active: true }).decision, undefined);
});
test("en Codex no acreditan una lectura parcial, una que falló ni una anterior a compactar", () => {
  const parcial = files.flatMap((file, i) => codexRead(file, i, i === 0 ? { command: "Get-Content -TotalCount 5" } : {}));
  assert.equal(run([codexBoundary, ...parcial]).decision, "block");
  const fallida = files.flatMap((file, i) => codexRead(file, i, i === 0 ? { exit: 1 } : {}));
  assert.equal(run([codexBoundary, ...fallida]).decision, "block");
  assert.equal(run([...files.flatMap((file, i) => codexRead(file, i)), codexBoundary]).decision, "block");
});
test("en Codex un apply_patch o un git diff que nombra el archivo no cuenta como lectura", () => {
  const nombrar = (file, i, input) => [
    { type: "response_item", payload: { type: "custom_tool_call", call_id: `n${i}`, name: "exec", input } },
    { type: "response_item", payload: { type: "custom_tool_call_output", call_id: `n${i}`, output: [{ type: "input_text", text: JSON.stringify({ exit_code: 0 }) }] } },
  ];
  const ruta = (file) => file.replaceAll("\\", "/");
  const parche = files.flatMap((file, i) => i === 0 ? nombrar(file, i, `text(await tools.apply_patch("*** Begin Patch\\n*** Update File: ${ruta(file)}\\n@@\\n+x\\n*** End Patch"));`) : codexRead(file, i));
  assert.equal(run([codexBoundary, ...parche]).decision, "block");
  const diff = files.flatMap((file, i) => i === 0 ? nombrar(file, i, `text(await tools.exec_command({cmd:"git diff -- ${ruta(file)}"}));`) : codexRead(file, i));
  assert.equal(run([codexBoundary, ...diff]).decision, "block");
});
test("una lectura desde el inicio con limit de 100 líneas o más acredita el archivo aunque sea mayor a lo que entrega el host", () => {
  const conLimit = (limit) => files.flatMap((file, i) => [
    { type: "assistant", message: { content: [{ type: "tool_use", id: `l${i}`, name: "Read", input: { file_path: file, limit } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: `l${i}`, content: "1	# Fixture" }] } },
  ]);
  assert.equal(run([boundary, ...conLimit(150)]), null);
});
test("bloquea una sola vez por compactación aunque falten lecturas en los turnos siguientes", () => {
  const session = { session_id: `s-${Date.now()}-${Math.random()}` };
  assert.equal(run([boundary], session).decision, "block");
  assert.equal(run([boundary], session), null);
  assert.equal(run([boundary, { ...boundary, timestamp: "otra-compactacion" }], session).decision, "block");
});
test("la copia aislada del plugin incluye la guardia y sus imports", async () => {
  const { installCodex } = await import("../scripts/installer.mjs");
  const packageRoot = dirname(dirname(hook));
  const installed = installCodex({ home: join(root, "home"), packageRoot });
  const installedHook = join(installed.pluginRoot, "hooks/postcompact-read-guard.mjs");
  assert.equal(readFileSync(installedHook, "utf8"), readFileSync(hook, "utf8"));
  const manifest = JSON.parse(readFileSync(join(installed.pluginRoot, "hooks/hooks.json"), "utf8"));
  assert.match(manifest.hooks.Stop[0].hooks[0].command, /postcompact-read-guard/);
  writeFileSync(transcript, JSON.stringify(boundary) + "\n");
  const output = execFileSync(process.execPath, [installedHook], {
    input: JSON.stringify({ cwd: project, transcript_path: transcript }), encoding: "utf8",
  });
  assert.equal(JSON.parse(output).decision, "block");
  assert.match(JSON.parse(output).reason, /no acreditada/);
});
test.after(() => rmSync(root, { recursive: true, force: true }));
