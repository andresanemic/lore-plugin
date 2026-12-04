import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { tmpdir } from "node:os";
import { contextFor } from "../hooks/session-opening-context.mjs";
import { writeSessionRoot } from "../hooks/lore-state.mjs";
import { createArtifact, operationEntry } from "../skills/vespi/core/operation-state.mjs";
import { delegationBlock } from "../hooks/delegation-guard.mjs";
import OpenCodePlugin from "../hooks/opencode-plugin.js";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const E26 = JSON.parse(readFileSync(new URL("./fixtures/e27-e26-probes.json", import.meta.url), "utf8"));
const tmp = join(tmpdir(), "opening-context-tests");
mkdirSync(tmp, { recursive: true });
const roots = [];
const put = (root, path, body = "x\n") => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body, "utf8");
  return full;
};
const tree = (root, contract = "AGENTS.md") => {
  put(root, contract, "# Contrato\n");
  put(root, "lore/index.md", "# Índice\n- módulos\n");
  put(root, "FASES.md", "# Estado\n");
};
const fixture = () => {
  const root = mkdtempSync(join(tmp, "Árbol con tilde "));
  roots.push(root);
  return root;
};
const snapshot = (root) => readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => {
  const path = join(root, entry.name), meta = lstatSync(path), rel = path.slice(root.length + 1);
  return entry.isDirectory() ? [[rel, "dir", meta.mtimeMs], ...snapshot(path).map(([child, ...rest]) => [join(rel, child), ...rest])]
    : [[rel, "file", meta.mtimeMs, meta.size, readFileSync(path)]];
});

test("G01: devuelve triplete propio y del área desde raíz o subcarpeta, sin cuerpos ni escrituras", () => {
  const area = join(fixture(), "areas", "laboratorio");
  tree(area);
  const project = join(area, "proyectos", "heredero");
  tree(project);
  const rootContext = contextFor(project);
  assert.match(rootContext, /AGENTS\.md/);
  assert.match(rootContext, /lore\/index\.md/);
  assert.match(rootContext, /FASES\.md/);
  assert.match(rootContext, /\.\.\/\.\.\/AGENTS\.md/);
  assert.match(rootContext, /\.\.\/\.\.\/lore\/index\.md/);
  assert.match(rootContext, /Los módulos del índice están en/);
  assert.match(rootContext, /Abre estos archivos antes de decidir\./);
  assert.doesNotMatch(rootContext, /# Índice|# Estado/);
  const before = snapshot(dirname(dirname(area)));
  assert.equal(contextFor(project), rootContext);
  assert.deepEqual(snapshot(dirname(dirname(area))), before);
  const nestedProject = join(fixture(), "Área con espacios", "proyectos", "Proyecto á");
  tree(dirname(dirname(nestedProject))); tree(nestedProject);
  const nested = join(nestedProject, "src", "interno"); mkdirSync(nested, { recursive: true });
  assert.match(contextFor(nested), /\.\.\/\.\.\/AGENTS\.md/);
  assert.match(contextFor(join(nestedProject, "lore")), /Los módulos del índice están en \.\/$/m);
});

const G01_FIXTURE = "C:/Claude/bots/proyectos/bot-lus-lore/operations/2026-11-26-garden-corte-1/e01-fixture/salida/fixture/arbol";
test("G01 literal produce el mismo contexto válido para los tres hosts", {
  skip: !existsSync(G01_FIXTURE) && "falta la carpeta de fixtures del jardín, que solo existe en la máquina de desarrollo",
}, async () => {
  const project = "C:/Claude/bots/proyectos/bot-lus-lore/operations/2026-11-26-garden-corte-1/e01-fixture/salida/fixture/arbol/areas/laboratorio/proyectos/heredero";
  const context = contextFor(project);
  assert.match(context, /lore\/index\.md/);
  assert.match(context, /FASES\.md/);
  assert.match(context, /\.\.\/\.\.\/lore\/index\.md/);
  assert.ok(Buffer.byteLength(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }), "utf8") <= 1024);
  assert.ok(Buffer.byteLength(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }), "utf8") <= 1024);
  const hook = join(repo, "hooks", "session-opening-hook.mjs");
  const output = JSON.parse(execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd: project, hook_event_name: "SessionStart" }), encoding: "utf8",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: repo },
  }));
  const codexOutput = JSON.parse(execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd: project, hook_event_name: "SessionStart" }), encoding: "utf8",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: repo, PLUGIN_ROOT: repo },
  }));
  const shared = join(tmp, "G01-adapter");
  cpSync("C:/Claude/bots/proyectos/bot-lus-lore/operations/2026-11-26-garden-corte-1/e01-fixture/salida/fixture/arbol", shared, { recursive: true });
  roots.push(shared);
  const openCode = await OpenCodePlugin.server({ directory: join(shared, "areas", "laboratorio", "proyectos", "heredero") });
  const transformed = { system: [] };
  openCode["experimental.chat.system.transform"]({ sessionID: "G01" }, transformed);
  const v2Hooks = {};
  const dispose = await OpenCodePlugin.setup({
    location: { directory: join(shared, "areas", "laboratorio", "proyectos", "heredero") },
    session: { hook: async (name, callback) => { v2Hooks[name] = callback; } },
    tool: { hook: async () => {} },
    event: { subscribe: () => (async function* () {})() },
  });
  const v2 = { sessionID: "G01-v2", system: [] };
  await v2Hooks.context(v2);
  await dispose();
  const emitted = output.hookSpecificOutput.additionalContext;
  assert.equal(codexOutput.hookSpecificOutput.additionalContext, emitted);
  assert.equal(emitted, context);
  assert.equal(transformed.system[0], context);
  assert.equal(v2.system[0].text, context);
  assert.ok(Buffer.byteLength(v2.system[0].text, "utf8") <= 1024);
  for (const text of [emitted, transformed.system[0], v2.system[0].text]) {
    assert.match(text, /Abre estos archivos antes de decidir\./);
    assert.doesNotMatch(text, /Proyecto nuevo de Laboratorio|Índice Laboratorio/);
  }
  const v1Compact = { system: [] };
  openCode.event({ event: { type: "session.compacted", properties: { info: { id: "G01" } } } });
  openCode["experimental.chat.system.transform"]({ sessionID: "G01" }, v1Compact);
  assert.match(v1Compact.system[0], /Abre estos archivos antes de decidir/);
  assert.doesNotMatch(v1Compact.system[0], /Aunque el resumen|Consulta el enrutamiento|declara el triplete/);
  const v1Next = { system: [] };
  openCode["experimental.chat.system.transform"]({ sessionID: "G01" }, v1Next);
  assert.equal(v1Next.system[0], emitted, "OpenCode rearma el sistema en cada petición: la apertura sigue presente");
});

test("OpenCode V2 mantiene el contexto común en cada petición, también tras session.compaction.ended", async () => {
  const project = join(fixture(), "Área", "proyectos", "Heredero");
  tree(dirname(dirname(project))); tree(project);
  let entregar;
  const v2Hooks = {};
  const dispose = await OpenCodePlugin.setup({
    location: { directory: project },
    session: { hook: async (name, callback) => { v2Hooks[name] = callback; } },
    tool: { hook: async () => {} },
    event: { subscribe: () => ({ async *[Symbol.asyncIterator]() { yield await new Promise(resolve => { entregar = resolve; }); } }) },
  });
  const v2Session = `compact-v2-${process.pid}-${Date.now()}-${Math.random()}`;
  const apertura = { sessionID: v2Session, system: [] };
  await v2Hooks.context(apertura);
  const expected = contextFor(project);
  assert.equal(apertura.system[0].text, expected);
  entregar({ type: "session.compaction.ended", data: { sessionID: v2Session } });
  await new Promise(resolve => setImmediate(resolve));
  const compactada = { sessionID: v2Session, system: [] };
  await v2Hooks.context(compactada);
  assert.match(compactada.system[0].text, /Abre estos archivos antes de decidir/);
  assert.doesNotMatch(compactada.system[0].text, /Aunque el resumen|Consulta el enrutamiento|declara el triplete/);
  const siguiente = { sessionID: compactada.sessionID, system: [] };
  await v2Hooks.context(siguiente);
  assert.equal(siguiente.system[0].text, expected);
  await dispose();
});

test("OpenCode V1 y V2 abren el árbol persistido cuando la instancia cambia de directorio", async () => {
  const a = join(fixture(), "Árbol A"); tree(a); put(a, "lore/solo-a.md", "A"); put(a, "AGENTS.md", "<!-- lore:always-on -->\n- `lore/solo-a.md`\n<!-- /lore:always-on -->\n");
  const b = join(fixture(), "Árbol B"); tree(b); put(b, "lore/solo-b.md", "B"); put(b, "AGENTS.md", "<!-- lore:always-on -->\n- `lore/solo-b.md`\n<!-- /lore:always-on -->\n");
  const sessionID = `e29-anchor-${process.pid}-${Date.now()}-${Math.random()}`;
  writeSessionRoot(sessionID, a);
  const v1 = await OpenCodePlugin.server({ directory: b });
  const output = { system: [] };
  v1["experimental.chat.system.transform"]({ sessionID }, output);
  assert.ok(output.system[0].includes(`Base: ${a.replaceAll("\\", "/")}`));
  assert.match(output.system[0], /solo-a\.md/);
  assert.doesNotMatch(output.system[0], /solo-b\.md/);
  const callbacks = {};
  const dispose = await OpenCodePlugin.setup({ location: { directory: b },
    session: { hook: async (name, callback) => { callbacks[name] = callback; } },
    tool: { hook: async () => {} }, event: { subscribe: () => (async function* () {})() },
  });
  const v2 = { sessionID, system: [] };
  await callbacks.context(v2);
  assert.equal(v2.system[0].text, output.system[0]);
  await dispose();
});

test("OpenCode resuelve el lanzador desde workdir y mantiene la operación anclada a la sesión", {
  skip: process.platform !== "win32" && "usa rutas de PowerShell con barra invertida, propias de Windows",
}, async (t) => {
  const project = fixture(); tree(project); put(project, "encargo.md", "# Encargo\n"); mkdirSync(join(project, "salida"));
  const artifact = createArtifact({ goal: "guard workdir", owner: "test" });
  artifact.tasks = [{ id: "t1", state: "running", output: { path: "salida/resultado.md" }, sources: ["encargo.md"] }];
  put(project, "FASES.md", `# Estado\n\n## Operaciones\n\n<!-- vespi:operacion ${artifact.id} -->\n\n\`\`\`json\n${JSON.stringify(artifact)}\n\`\`\`\n<!-- /vespi:operacion ${artifact.id} -->\n`);
  const workdir = join(project, "subárbol"); mkdirSync(workdir);
  put(workdir, "caja de pruebas/lanzar.ps1", 'codex exec "sin encargo"\n');
  const sessionID = `workdir-${process.pid}-${Date.now()}`; writeSessionRoot(sessionID, project);
  assert.equal(operationEntry({ root: project }).open, true);
  const plugin = await OpenCodePlugin.server({ directory: project });
  const args = { command: 'pwsh -NoProfile -File ".\\caja de pruebas\\lanzar.ps1"', workdir };
  assert.match(await delegationBlock({ cwd: workdir, session_id: sessionID, tool_name: "Bash", tool_input: args }), /falta un encargo/);
  await assert.rejects(plugin["tool.execute.before"]({ sessionID, tool: "bash" }, { args }), /falta un encargo/);
});

test("compactación reserva el pie y mide el envoltorio JSON con esenciales presentes", () => {
  const root = fixture(); tree(root);
  const names = Array.from({ length: 80 }, (_, i) => `canon/modulo-${i}-${"x".repeat(30)}.md`);
  put(root, "AGENTS.md", `<!-- lore:always-on -->\n${names.map((name) => `- \`${name}\``).join("\n")}\n<!-- /lore:always-on -->\n`);
  names.forEach((name) => put(root, name));
  put(root, "lore/enrutamiento.md", "# Rutas de los árboles hermanos\n");
  const context = contextFor(root, { absolute: true, compacted: true });
  assert.match(context, /Base: /); assert.match(context, /AGENTS\.md/); assert.match(context, /lore\/index\.md/);
  assert.match(context, /FASES\.md/); assert.match(context, /Abre estos archivos antes de decidir/);
  assert.match(context, /^lore\/enrutamiento\.md$/m);
  assert.doesNotMatch(context, /Aunque el resumen|tripletes enrutados para la tarea/);
  assert.ok(Buffer.byteLength(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }), "utf8") <= 1024);
});

test("Claude Code y Codex reemiten el contexto común desde la raíz marcada al compactar", () => {
  const project = join(fixture(), "Área", "proyectos", "Heredero");
  tree(dirname(dirname(project))); tree(project);
  const nested = join(project, "lore"); mkdirSync(nested, { recursive: true });
  const other = join(fixture(), "Otro árbol", "projects", "Demo"); tree(dirname(dirname(other))); tree(other);
  put(other, "CLAUDE.md", "# Otro contrato\n");
  const sessionId = `opening-compact-${process.pid}`;
  const guard = join(repo, "hooks", "codex-guard.mjs");
  execFileSync(process.execPath, [guard, "session_start"], {
    input: JSON.stringify({ cwd: nested, session_id: sessionId, source: "startup" }), encoding: "utf8",
  });
  execFileSync(process.execPath, [guard, "pre_compact"], {
    input: JSON.stringify({ cwd: nested, session_id: sessionId, trigger: "auto" }), encoding: "utf8",
  });
  const notice = execFileSync(process.execPath, [guard, "session_start"], {
    input: JSON.stringify({ cwd: join(other, "lore"), session_id: sessionId, source: "compact" }), encoding: "utf8",
  });
  assert.equal(notice, "", "la compactación no emite un segundo aviso visible");
  const hook = join(repo, "hooks", "session-opening-hook.mjs");
  const contextos = ["Claude Code", "Codex"].map((host) => JSON.parse(execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd: join(other, "lore"), session_id: sessionId, source: "compact", hook_event_name: "SessionStart" }),
    encoding: "utf8",
  })).hookSpecificOutput.additionalContext);
  assert.equal(contextos[0], contextFor(project, { absolute: true, compacted: true }));
  assert.equal(contextos[1], contextos[0]);
});

test("resume conserva la raíz de sesión y exige relectura aunque cambie cwd", () => {
  const project = join(fixture(), "Área A", "proyectos", "Proyecto A");
  tree(dirname(dirname(project))); tree(project);
  put(project, "lore/enrutamiento.md", "# Rutas\n");
  const other = join(fixture(), "Árbol B"); tree(other);
  const sessionId = `opening-resume-${process.pid}`;
  writeSessionRoot(sessionId, project);
  const hook = join(repo, "hooks", "session-opening-hook.mjs");
  const context = JSON.parse(execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd: join(other, "lore"), session_id: sessionId, source: "resume" }), encoding: "utf8",
  })).hookSpecificOutput.additionalContext;
  assert.equal(context, contextFor(project, { absolute: true, compacted: true }));
  assert.match(context, /Abre estos archivos antes de decidir/);
  assert.doesNotMatch(context, /Aunque el resumen|tripletes enrutados para la tarea/);
  assert.match(context, /^lore\/enrutamiento\.md$/m);
});

test("área y bot reciben rutas propias; una raíz sin Lore gobernado queda en silencio", () => {
  const area = join(fixture(), "Área Ñandú"); tree(area, "CLAUDE.md");
  const bot = join(fixture(), "Bot con Lore"); tree(bot);
  const outside = join(fixture(), "Sin criterio"); mkdirSync(outside, { recursive: true });
  assert.match(contextFor(area), /CLAUDE\.md/);
  assert.match(contextFor(bot), /AGENTS\.md/);
  assert.equal(contextFor(outside), "");
});

test("compactación usa rutas absolutas del árbol anclado aunque cambie cwd", () => {
  const a = join(fixture(), "Árbol A"); tree(a); put(a, "CLAUDE.md", "# A\n<!-- lore:always-on -->\n- `canon/frontera.md`\n<!-- /lore:always-on -->\n"); put(a, "canon/frontera.md", "A");
  const b = join(fixture(), "Árbol B"); tree(b); put(b, "AGENTS.md", "# B\n<!-- lore:always-on -->\n- `canon/frontera.md`\n<!-- /lore:always-on -->\n"); put(b, "canon/frontera.md", "B");
  const nested = join(a, "lore");
  const context = contextFor(nested, { absolute: true });
  assert.ok(context.includes(`Base: ${a.replaceAll("\\", "/")}`));
  assert.match(context, /\nCLAUDE\.md\n/);
  assert.match(context, /FASES\.md/);
  assert.doesNotMatch(context, new RegExp(b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("apertura conserva contrato, índice y estado y admite projects/ con PHASES.md", () => {
  assert.doesNotMatch(E26.opening.baseline, /CLAUDE\.md|lore\/index\.md/, "la sonda E26 perdió las rutas esenciales bajo carga");
  const area = join(fixture(), "Área"); tree(area);
  const project = join(area, E26.localization.find(({ id }) => id === "e26-local-projects/demo").cwd);
  put(project, "CLAUDE.md", "# Proyecto\n<!-- lore:always-on -->\n" + Array.from({ length: 16 }, (_, i) => `- \`lore/ref-${i}.md\``).join("\n") + "\n<!-- /lore:always-on -->\n");
  put(project, "lore/index.md", "# Índice\n"); put(project, "PHASES.md", "# Estado\n");
  for (let i = 0; i < 16; i += 1) put(project, `lore/ref-${i}.md`, "ref\n");
  const context = contextFor(join(project, "lore"));
  assert.match(context, /CLAUDE\.md/); assert.match(context, /index\.md/); assert.match(context, /PHASES\.md/);
  assert.ok(Buffer.byteLength(context, "utf8") <= 800);
});

test("OpenCode recalcula la apertura por petición y no rompe con system congelado", async (t) => {
  assert.match(E26.openCode.baseline, /TypeError/, "la sonda E26 registró el fallo previo");
  const project = join(fixture(), "Proyecto vivo"); tree(project);
  put(project, "CLAUDE.md", "<!-- lore:always-on -->\n- `lore/new.md`\n<!-- /lore:always-on -->\n");
  const plugin = await OpenCodePlugin.server({ directory: project });
  const refreshId = `refresh-${process.pid}-${Date.now()}-${Math.random()}`;
  const first = { system: [] }; plugin["experimental.chat.system.transform"]({ sessionID: refreshId }, first);
  put(project, "lore/new.md", "nuevo\n");
  const second = { system: [] }; plugin["experimental.chat.system.transform"]({ sessionID: refreshId }, second);
  assert.doesNotMatch(first.system[0], /new\.md/); assert.match(second.system[0], /new\.md/);
  const frozen = { system: Object.freeze([]) };
  const writes = [];
  const stderrWrite = process.stderr.write;
  process.stderr.write = (text) => { writes.push(String(text)); return true; };
  try { assert.doesNotThrow(() => plugin["experimental.chat.system.transform"]({ sessionID: `${refreshId}-frozen` }, frozen)); }
  finally { process.stderr.write = stderrWrite; }
  assert.match(writes.join(""), /no se pudo añadir la apertura/);
});

test("LORE_NIVEL=off leaves opening context active in the shared hook and OpenCode", async (t) => {
  const project = join(fixture(), "Proyecto off"); tree(project);
  const hook = join(repo, "hooks", "session-opening-hook.mjs");
  const output = execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd: project, hook_event_name: "SessionStart" }), encoding: "utf8",
    env: { ...process.env, LORE_NIVEL: "off" },
  });
  assert.match(output, /additionalContext/);
  const plugin = await OpenCodePlugin.server({ directory: project });
  const transformed = { system: [] };
  plugin["experimental.chat.system.transform"]({ sessionID: `off-${process.pid}-${Date.now()}-${Math.random()}` }, transformed);
  assert.ok(transformed.system[0].includes("lore/index.md"));
});

test("exige contrato e índice regulares y nombra FASES solo si es archivo regular", () => {
  const claudeOnly = join(fixture(), "Proyecto Claude"); tree(claudeOnly, "CLAUDE.md");
  rmSync(join(claudeOnly, "FASES.md"));
  assert.match(contextFor(claudeOnly), /CLAUDE\.md/);
  assert.doesNotMatch(contextFor(claudeOnly), /FASES\.md/);
  const directoryPhases = join(fixture(), "FASES directorio"); tree(directoryPhases);
  rmSync(join(directoryPhases, "FASES.md")); mkdirSync(join(directoryPhases, "FASES.md"));
  assert.doesNotMatch(contextFor(directoryPhases), /FASES\.md/);
  const noIndex = join(fixture(), "Índice no regular"); put(noIndex, "AGENTS.md"); mkdirSync(join(noIndex, "lore", "index.md"), { recursive: true });
  assert.equal(contextFor(noIndex), "");
  const noContract = join(fixture(), "Contrato no regular"); mkdirSync(join(noContract, "AGENTS.md"), { recursive: true }); put(noContract, "lore/index.md");
  assert.equal(contextFor(noContract), "");
  assert.equal(contextFor(join(noContract, "ausente")), "");
});

test("always-on conserva las rutas y suma archivos apuntados para los tres hosts, también desde subcarpetas", async () => {
  for (const [contract, pointer] of [["CLAUDE.md", "AGENTS.md"], ["AGENTS.md", null]]) {
    const root = join(fixture(), "Árbol always-on");
    tree(root, contract);
    if (pointer) put(root, pointer, "# Contrato puntero\n");
    writeFileSync(join(root, contract), "<!-- lore:always-on -->\n- `canon/frontera.md`\n- `lore/enrutamiento.md`\n- `canon/carpeta.md`\n- `../ajeno.md`\n<!-- /lore:always-on -->\n", "utf8");
    put(root, "canon/frontera.md", "CUERPO PRIVADO\n");
    put(root, "lore/enrutamiento.md", "RUTAS PRIVADAS\n");
    mkdirSync(join(root, "canon", "carpeta.md"), { recursive: true });
    const nested = join(root, "lore");
    const context = contextFor(nested);
    for (const route of [`../${contract}`, "index.md", "../FASES.md", "../canon/frontera.md", "enrutamiento.md"]) assert.ok(context.includes(route), `${route}: ${context}`);
    if (pointer) assert.ok(context.includes("../AGENTS.md"));
    assert.doesNotMatch(context, /carpeta\.md|ajeno\.md/);
    assert.doesNotMatch(context, /CUERPO PRIVADO|RUTAS PRIVADAS/);
    const hook = join(repo, "hooks", "session-opening-hook.mjs");
    const input = JSON.stringify({ cwd: nested, hook_event_name: "SessionStart" });
    const claude = JSON.parse(execFileSync(process.execPath, [hook], { input, encoding: "utf8", env: { ...process.env, CLAUDE_PLUGIN_ROOT: repo } })).hookSpecificOutput.additionalContext;
    const codex = JSON.parse(execFileSync(process.execPath, [hook], { input, encoding: "utf8", env: { ...process.env, CLAUDE_PLUGIN_ROOT: repo, PLUGIN_ROOT: repo } })).hookSpecificOutput.additionalContext;
    const plugin = await OpenCodePlugin.server({ directory: nested });
    const transformed = { system: [] };
    const openSession = `always-on-${process.pid}-${Date.now()}-${Math.random()}`;
    plugin["experimental.chat.system.transform"]({ sessionID: openSession }, transformed);
    const v2Hooks = {};
    const dispose = await OpenCodePlugin.setup({ location: { directory: nested }, session: { hook: async (name, callback) => { v2Hooks[name] = callback; } }, tool: { hook: async () => {} }, event: { subscribe: () => (async function* () {})() } });
    const v2 = { sessionID: `${openSession}-v2`, system: [] };
    await v2Hooks.context(v2);
    await dispose();
    assert.equal(claude, context); assert.equal(codex, context);
    assert.equal(transformed.system[0], context); assert.equal(v2.system[0].text, context);
    assert.ok(Buffer.byteLength(context, "utf8") <= 800);
    assert.ok(Buffer.byteLength(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }), "utf8") <= 1024);
  }
});

test.after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); rmSync(tmp, { recursive: true, force: true }); });
