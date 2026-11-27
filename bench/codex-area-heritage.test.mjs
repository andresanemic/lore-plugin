import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tmpRoot = mkdtempSync(join(tmpdir(), "codex-heritage-"));
const hook = join(repo, "hooks", "codex-area-heritage.mjs");
const registrations = join(repo, "hooks", "codex-area-heritage.json");
const roots = [];

function file(root, rel, body = "x\n") {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
  return path;
}

function eligible(areaName = "ÁreaÑandú", projectName = "Proyecto á") {
  const root = mkdtempSync(join(tmpRoot, "heritage-"));
  roots.push(root);
  const project = join(root, areaName, "proyectos", projectName);
  file(root, join(areaName, "AGENTS.md"));
  file(root, join(areaName, "lore", "index.md"));
  file(root, join(areaName, "FASES.md"));
  mkdirSync(project, { recursive: true });
  return project;
}

function run(cwd, env = {}) {
  return execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd, hook_event_name: "SessionStart" }),
    encoding: "utf8",
    env: { ...process.env, PLUGIN_ROOT: repo, ...env },
  });
}

function context(stdout) {
  assert.notEqual(stdout, "");
  return JSON.parse(stdout).hookSpecificOutput.additionalContext;
}

function snapshot(root) {
  return readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => {
    const path = join(root, entry.name);
    const meta = lstatSync(path);
    const rel = path.slice(root.length + 1);
    return entry.isDirectory()
      ? [[rel, "directory", meta.mtimeMs], ...snapshot(path).map(([child, ...rest]) => [join(rel, child), ...rest])]
      : [[rel, entry.isFile() ? "file" : "other", meta.mtimeMs, meta.size, entry.isFile() ? readFileSync(path) : ""]];
  });
}

test("G01 Codex hereda las rutas sin cuerpos y el JSON queda bajo 1 KB", () => {
  const project = eligible("laboratorio", "heredero");
  const area = dirname(dirname(project));
  file(area, "AGENTS.md", "# Área Laboratorio\nProyecto nuevo de Laboratorio.\n");
  file(area, "lore/index.md", "# Índice Laboratorio\n- principios.md\n");
  const stdout = run(project);
  const text = context(stdout);
  assert.match(text, /\.\.\/\.\.\/AGENTS\.md/);
  assert.match(text, /\.\.\/\.\.\/lore\/index\.md/);
  assert.match(text, /\.\.\/\.\.\/FASES\.md/);
  assert.match(text, /Los módulos del índice están en \.\.\/\.\.\/lore\/\./);
  assert.match(text, /Abre estos archivos antes de decidir\./);
  assert.doesNotMatch(text, /Proyecto nuevo de Laboratorio|Índice Laboratorio/);
  assert.ok(Buffer.byteLength(stdout, "utf8") <= 1024);
});

test("Claude Code conserva el conjunto SessionStart de cb79555", () => {
  assert.deepEqual(JSON.parse(readFileSync(join(repo, ".codex-plugin", "plugin.json"), "utf8")).hooks, ["./hooks/hooks.json", "./hooks/codex-area-heritage.json"]);
  assert.deepEqual(JSON.parse(readFileSync(registrations, "utf8")).hooks.SessionStart, [
    { hooks: [{ type: "command", command: 'node "${PLUGIN_ROOT}/hooks/codex-area-heritage.mjs"' }] },
  ]);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, ".claude-plugin", "plugin.json"), "utf8")),
    JSON.parse(execFileSync("git", ["-C", repo, "show", "HEAD:.claude-plugin/plugin.json"], { encoding: "utf8" })));
  assert.equal(readFileSync(join(repo, "hooks", "hooks.json"), "utf8"),
    execFileSync("git", ["-C", repo, "show", "HEAD:hooks/hooks.json"], { encoding: "utf8" }));
  assert.equal(readFileSync(join(repo, "hooks", "codex-guard.mjs"), "utf8"),
    execFileSync("git", ["-C", repo, "show", "HEAD:hooks/codex-guard.mjs"], { encoding: "utf8" }));
  // Paridad: hooks.json, codex-guard.mjs y el manifiesto de Claude Code son idénticos a HEAD (arriba).
  assert.equal(run(eligible(), { PLUGIN_ROOT: undefined, CLAUDE_PLUGIN_ROOT: repo }), "");
});

test("raíz de área, subárea, proyecto independiente y proyecto en subcategoría no emiten", () => {
  const area = mkdtempSync(join(tmpRoot, "area-")); roots.push(area);
  file(area, "AGENTS.md"); file(area, "lore/index.md");
  const subarea = file(area, "areas/hija/AGENTS.md");
  file(area, "areas/hija/lore/index.md");
  const independent = mkdtempSync(join(tmpRoot, "independent-")); roots.push(independent);
  const category = join(area, "proyectos", "categoria", "Proyecto"); mkdirSync(category, { recursive: true });
  assert.equal(run(area), "");
  assert.equal(run(dirname(subarea)), "");
  assert.equal(run(independent), "");
  assert.equal(run(category), "");
  assert.equal(run(join(area, "proyectos", "no-existe")), "");
});

test("elegibilidad exige archivos regulares y FASES solo se nombra si es archivo regular", () => {
  const noPhases = eligible("Sin fases");
  rmSync(join(dirname(dirname(noPhases)), "FASES.md"));
  assert.doesNotMatch(context(run(noPhases)), /FASES\.md/);
  const directoryPhases = eligible("Fases directorio");
  rmSync(join(dirname(dirname(directoryPhases)), "FASES.md"));
  mkdirSync(join(dirname(dirname(directoryPhases)), "FASES.md"));
  assert.doesNotMatch(context(run(directoryPhases)), /FASES\.md/);
  const bad = eligible("Sin índice");
  rmSync(join(dirname(dirname(bad)), "lore", "index.md"));
  mkdirSync(join(dirname(dirname(bad)), "lore", "index.md"));
  assert.equal(run(bad), "");
  const noContract = eligible("Sin contrato regular");
  rmSync(join(dirname(dirname(noContract)), "AGENTS.md"));
  mkdirSync(join(dirname(dirname(noContract)), "AGENTS.md"));
  assert.equal(run(noContract), "");
  const claudeOnly = eligible("Contrato Claude");
  rmSync(join(dirname(dirname(claudeOnly)), "AGENTS.md"));
  file(dirname(dirname(claudeOnly)), "CLAUDE.md");
  const claudeContext = context(run(claudeOnly));
  assert.match(claudeContext, /\.\.\/\.\.\/CLAUDE\.md/);
  assert.doesNotMatch(claudeContext, /\.\.\/\.\.\/AGENTS\.md/);
  assert.ok(lstatSync(join(dirname(dirname(noPhases)), "AGENTS.md")).isFile());
});

test("el hook no crea ni modifica archivos", () => {
  const project = eligible();
  const area = dirname(dirname(project));
  const before = snapshot(area);
  run(project);
  assert.deepEqual(snapshot(area), before);
});

test("una tilde partida entre dos bloques de stdin no silencia el hook", async () => {
  const { spawn } = await import("node:child_process");
  const cwd = eligible("Área Ñandú", "Proyecto á");
  const bytes = Buffer.from(JSON.stringify({ cwd, hook_event_name: "SessionStart" }), "utf8");
  const cut = bytes.indexOf(Buffer.from("Á", "utf8")) + 1;
  const child = spawn(process.execPath, [hook], { env: { ...process.env, PLUGIN_ROOT: repo } });
  let out = ""; child.stdout.on("data", (d) => { out += d; });
  child.stdin.write(bytes.subarray(0, cut));
  await new Promise((r) => setTimeout(r, 50));
  child.stdin.end(bytes.subarray(cut));
  await new Promise((r) => child.on("close", r));
  assert.match(context(out), /\.\.\/\.\.\/AGENTS\.md/);
});

test.after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); rmSync(tmpRoot, { recursive: true, force: true }); });
