import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { currentCommand } from "../hooks/reopen-payload.mjs";
import test from "node:test";
import { tmpdir } from "node:os";
import { contextFor, reopenContext } from "../hooks/session-opening-context.mjs";
import { buildReopen } from "../hooks/reopen-payload.mjs";
import { resolveCriterion, sheetPath, writeSheet } from "../skills/vespi/core/operation-sheet.mjs";
import { REOPEN_DIR, SESSION_DIR, readServedOperation, writeCompactMark, writeServedOperation, writeSessionRoot } from "../hooks/lore-state.mjs";
import { createArtifact, operationEntry } from "../skills/vespi/core/operation-state.mjs";
import { delegationBlock } from "../hooks/delegation-guard.mjs";
import OpenCodePlugin from "../hooks/opencode-plugin.js";
import { copyTree } from "../scripts/installer.mjs";

// Dentro de Claude Code o de OpenCode la CLI anota qué operación sirve la sesión: las pruebas no dejan marcas a nombre de la sesión
// que las corre, ni dependen de en qué host se lanzó la suite.
for (const nombre of ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "OPENCODE"]) delete process.env[nombre];

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const E26 = JSON.parse(readFileSync(new URL("./fixtures/e27-e26-probes.json", import.meta.url), "utf8"));
// Una carpeta temporal propia por corrida: dos corridas a la vez no se pisan, y una corrida cortada no le deja basura a la siguiente.
const tmp = mkdtempSync(join(tmpdir(), "opening-context-tests-"));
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

// «G01 literal» comparaba, sobre un árbol guardado fuera del kit (operations/2026-11-26-garden-corte-1/e01-fixture, en la máquina de
// desarrollo), que los tres hosts emiten el mismo aviso de apertura: el hook como proceso para Claude Code y para Codex, y el adaptador
// de OpenCode por sus dos API; que ese aviso cabe en 1.024 bytes con su envoltorio JSON; y que nombra rutas sin copiar cuerpos. Esa
// carpeta ya no existe y la prueba se saltaba siempre. Esta afirma lo mismo sobre un árbol propio, con los mismos nombres y títulos.
// Lo que afirmaba de OpenCode tras compactar (la lista «Abre estos archivos…» una sola vez) cambió con la 2.6.2: está más abajo.
const jardin = () => {
  const area = join(fixture(), "arbol", "areas", "laboratorio");
  put(area, "AGENTS.md", "# Laboratorio\n\nContrato del área.\n");
  put(area, "lore/index.md", "# Índice Laboratorio\n- módulos\n");
  put(area, "FASES.md", "# Estado del área\n");
  const project = join(area, "proyectos", "heredero");
  put(project, "AGENTS.md", "# Proyecto nuevo de Laboratorio\n\nContrato del proyecto.\n");
  put(project, "lore/index.md", "# Índice Laboratorio: heredero\n- módulos\n");
  put(project, "FASES.md", "# Estado del proyecto\n");
  return project;
};
const sobre = (context) => Buffer.byteLength(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }), "utf8");

test("G01 con árbol propio: los tres hosts emiten el mismo aviso de apertura, dentro del tope y sin cuerpos", async () => {
  const project = jardin();
  const context = contextFor(project);
  assert.match(context, /lore\/index\.md/);
  assert.match(context, /FASES\.md/);
  assert.match(context, /\.\.\/\.\.\/lore\/index\.md/);
  assert.ok(sobre(context) <= 1024);
  const hook = join(repo, "hooks", "session-opening-hook.mjs");
  const output = JSON.parse(execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd: project, hook_event_name: "SessionStart" }), encoding: "utf8",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: repo },
  }));
  const codexOutput = JSON.parse(execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd: project, hook_event_name: "SessionStart" }), encoding: "utf8",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: repo, PLUGIN_ROOT: repo },
  }));
  const openCode = await OpenCodePlugin.server({ directory: project });
  const transformed = { system: [] };
  openCode["experimental.chat.system.transform"]({ sessionID: `G01-${process.pid}` }, transformed);
  const v2Hooks = {};
  const dispose = await OpenCodePlugin.setup({
    location: { directory: project },
    session: { hook: async (name, callback) => { v2Hooks[name] = callback; } },
    tool: { hook: async () => {} },
    event: { subscribe: () => (async function* () {})() },
  });
  const v2 = { sessionID: `G01-v2-${process.pid}`, system: [] };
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
});

// Antes de la 2.6.2 (líneas 112 a 118 del archivo de la 2.6.1): tras `session.compacted` salía una vez la lista «Abre estos
// archivos antes de decidir» con rutas absolutas, y la petición siguiente volvía a la apertura normal. Ahora sale el aviso de
// reapertura, el mismo que arma el hook de los otros dos hosts, en cada petición hasta que termina el turno siguiente.
test("OpenCode V1: tras session.compacted sale el aviso de reapertura en cada petición, hasta que termina el turno siguiente", async () => {
  const project = jardin();
  const openCode = await OpenCodePlugin.server({ directory: project });
  const sessionID = `G01-compact-${process.pid}-${Date.now()}`;
  const pedir = async () => { const output = { system: [] }; await openCode["experimental.chat.system.transform"]({ sessionID }, output); return output.system; };
  const humano = (n) => openCode["chat.message"]({ sessionID, messageID: `m${n}` }, { message: { role: "user" } });
  const normal = contextFor(project);
  assert.equal((await pedir())[0], normal);
  openCode.event({ event: { type: "session.compacted", properties: { info: { id: sessionID } } } });
  const { text } = await reopenContext({ root: project, source: "compact", capacityBytes: 24576, sessionId: sessionID });
  for (const cuando of ["la primera petición", "la segunda petición del mismo turno"]) {
    const system = await pedir();
    assert.match(system[0], /^Lore Plugin en OpenCode: el aviso de sesión compactada no queda en la conversación\./, cuando);
    assert.match(system[1], /^Sesión compactada\. No hay ninguna operación abierta en este árbol\./, cuando);
    assert.equal(system[1], text, `${cuando}: es el aviso que arma reopenContext, no otro texto`);
    assert.doesNotMatch(system.join("\n"), /Abre estos archivos antes de decidir|Aunque el resumen|Consulta el enrutamiento|declara el triplete/, cuando);
    assert.doesNotMatch(system.join("\n"), /Proyecto nuevo de Laboratorio|Índice Laboratorio/, cuando);
  }
  humano(1);
  assert.equal((await pedir())[1], text, "el turno siguiente lo sigue recibiendo");
  humano(1);
  assert.equal((await pedir())[1], text, "el mismo mensaje entregado dos veces no cuenta dos turnos");
  humano(2);
  assert.equal((await pedir())[0], normal, "terminado el turno siguiente vuelve la apertura normal");
});

test("OpenCode: la reapertura es la del árbol de la sesión aunque el host se haya cargado en otro, y no se come un aviso pendiente", async () => {
  const deLaSesion = jardin(), delHost = jardin(), sessionID = `G01-ancla-${process.pid}-${Date.now()}`;
  writeSessionRoot(sessionID, deLaSesion);
  const openCode = await OpenCodePlugin.server({ directory: delHost });
  const pedir = async () => { const output = { system: [] }; await openCode["experimental.chat.system.transform"]({ sessionID }, output); return output.system; };
  // Una escritura fuera de todo Lore deja un aviso para la petición siguiente.
  const suelto = join(mkdtempSync(join(tmpdir(), "sin-lore-")), "suelto-distinguible.txt");
  await openCode["tool.execute.before"]({ sessionID, tool: "write", callID: "c1" }, { args: { filePath: suelto, content: "x" } });
  openCode.event({ event: { type: "session.compacted", properties: { info: { id: sessionID } } } });
  const { text } = await reopenContext({ root: deLaSesion, source: "compact", capacityBytes: 24576, sessionId: sessionID });
  const system = await pedir();
  assert.equal(system[1], text, "la reapertura sale del árbol donde abrió la sesión");
  assert.ok(system[1].replaceAll("\\", "/").includes(deLaSesion.replaceAll("\\", "/"))); assert.ok(!system.join("\n").replaceAll("\\", "/").includes(delHost.replaceAll("\\", "/")));
  assert.ok(system.slice(2).join("\n").includes("suelto-distinguible.txt"), "el aviso que esperaba sale junto a la reapertura");
});

// Antes (2.6.1): tras `session.compaction.ended` afirmaba la lista «Abre estos archivos antes de decidir» y que la petición
// siguiente volvía a `contextFor(project)`. Ahora: el aviso de reapertura, que sin operación pide el estado y el índice con sus
// líneas, y que sigue en la petición siguiente porque OpenCode no conserva lo añadido al sistema.
test("OpenCode V2 mantiene el contexto común en cada petición, y tras session.compaction.ended entrega la reapertura mientras dura su ventana", async () => {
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
  const pedir = async () => { const event = { sessionID: v2Session, system: [] }; await v2Hooks.context(event); return event.system.map((part) => part.text).join("\n"); };
  const expected = contextFor(project);
  assert.equal(await pedir(), expected);
  entregar({ type: "session.compaction.ended", data: { sessionID: v2Session } });
  await new Promise(resolve => setImmediate(resolve));
  for (const cuando of ["la primera petición", "la petición siguiente"]) {
    const compactada = await pedir();
    assert.match(compactada, /^Sesión compactada\. No hay ninguna operación abierta en este árbol\.$/m, cuando);
    assert.match(compactada, /Antes de decidir, lee:\n- .*FASES\.md \(líneas 1 a 1\): archivo de estado\n- .*lore\/index\.md \(líneas 1 a 2\): índice propio/, cuando);
    assert.doesNotMatch(compactada, /Abre estos archivos antes de decidir|Aunque el resumen|Consulta el enrutamiento|declara el triplete/, cuando);
  }
  await v2Hooks.prompt({ sessionID: v2Session, messageID: "m1" });
  assert.match(await pedir(), /^Sesión compactada\./m, "el turno siguiente a la compactación");
  await v2Hooks.prompt({ sessionID: v2Session, messageID: "m2" });
  assert.equal(await pedir(), expected, "terminado ese turno, la apertura normal");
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
  const artifact = { ...createArtifact({ goal: "guard workdir", owner: "test" }), state: "authorized" };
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

test("la apertura con 80 punteros reserva el pie, dice cuántos dejó fuera y mide el envoltorio JSON", () => {
  const root = fixture(); tree(root);
  const names = Array.from({ length: 80 }, (_, i) => `canon/modulo-${i}-${"x".repeat(30)}.md`);
  put(root, "AGENTS.md", `<!-- lore:always-on -->\n${names.map((name) => `- \`${name}\``).join("\n")}\n<!-- /lore:always-on -->\n`);
  names.forEach((name) => put(root, name));
  put(root, "lore/enrutamiento.md", "# Rutas de los árboles hermanos\n");
  const context = contextFor(root);
  assert.match(context, /AGENTS\.md/); assert.match(context, /lore\/index\.md/);
  assert.match(context, /FASES\.md/); assert.match(context, /Abre estos archivos antes de decidir/);
  assert.doesNotMatch(context, /Aunque el resumen|tripletes enrutados para la tarea/);
  const fuera = Number(/^y (\d+) punteros más en AGENTS\.md$/m.exec(context)?.[1]);
  assert.equal(fuera + (context.match(/^canon\/modulo-/gm) ?? []).length, 80, "los que entraron más los que dice haber dejado fuera son los 80");
  assert.ok(fuera > 0);
  assert.ok(Buffer.byteLength(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }), "utf8") <= 1024);
});

test("Claude Code y Codex piden lo mismo desde la raíz marcada al compactar", () => {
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
  // Sin registro de sesión no se sabe qué host es: nada se entrega y se pide lo que buildReopen pide sin operación.
  const pedido = buildReopen({ root: project, host: "codex", capacityBytes: 0 }).require;
  assert.deepEqual(pedido.map((x) => x.kind), ["state", "index"]);
  for (const { file, endLine } of pedido) assert.ok(contextos[0].includes(`${barra(file)} (líneas 1 a ${endLine})`), contextos[0]);
  assert.ok(!contextos[0].includes(barra(other)), "pide el árbol marcado al compactar, no el del cwd");
  assert.doesNotMatch(contextos[0], /AGENTS\.md|CLAUDE\.md|enrutamiento|Base: /);
  assert.equal(contextos[1], contextos[0]);
});

test("resume conserva la raíz de sesión y pide estado e índice con sus líneas aunque cambie cwd", () => {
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
  const pedido = buildReopen({ root: project, host: "codex", capacityBytes: 0 }).require;
  assert.deepEqual(pedido.map((x) => x.kind), ["state", "index"]);
  for (const { file, endLine } of pedido) assert.ok(context.includes(`${barra(file)} (líneas 1 a ${endLine})`), context);
  assert.match(context, /^Sesión reanudada\./);
  assert.ok(!context.includes(barra(other)), "pide el árbol de la sesión, no el del cwd");
  assert.doesNotMatch(context, /Aunque el resumen|tripletes enrutados para la tarea/);
  assert.doesNotMatch(context, /AGENTS\.md|CLAUDE\.md|enrutamiento|Base: /);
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
  assert.equal(writes.join(""), "", "el fallo va al registro del kit, no a la terminal");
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

// --- 2.6.2, tarea 7: el aviso al compactar (A-05) y la cuenta de punteros (A-11) ---
// El hook corre como proceso. La capacidad del host se fija con LORE_REOPEN_CAPACITY_BYTES o sale del registro de sesión.
const HOOK = join(repo, "hooks", "session-opening-hook.mjs");
const CLI = join(repo, "scripts", "lore-plugin.mjs");
const bytesOf = (text) => Buffer.byteLength(text, "utf8");
// El aviso escribe las rutas con barra normal, igual que la apertura.
const barra = (path) => path.replaceAll("\\", "/");
const declara = (root) => `${currentCommand(root)} --id <id>`;
// El comando de la hoja en los avisos. Antes (t27): `lore-plugin operation sheet --root "…"`. Ahora (revisión 3, hallazgo 9): la CLI
// como la enseña la skill, `node "<kit>/scripts/operation-cli.mjs" sheet --root "…"`.
const comandoHoja = (root) => `node "${barra(join(repo, "scripts", "operation-cli.mjs"))}" sheet --root "${barra(root)}"`;
const cli = (args) => JSON.parse(execFileSync(process.execPath, [CLI, "operation", ...args], { encoding: "utf8" }).trim().split(/\r?\n/).filter(Boolean).pop());
const aviso = (input, capacidad) => {
  const env = { ...process.env };
  delete env.LORE_REOPEN_CAPACITY_BYTES;
  if (capacidad !== undefined) env.LORE_REOPEN_CAPACITY_BYTES = String(capacidad);
  const salida = execFileSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: "SessionStart", ...input }), encoding: "utf8", env });
  return salida === "" ? "" : JSON.parse(salida).hookSpecificOutput.additionalContext;
};
const META = "Dejar lista la primera RC local de la reapertura";
const PLAN = "specs/024/plan.md";
const LEY_AREA = "Texto de la ley 49 del área madre.";
const LEY_PROPIA = "Cuerpo corto de la ley del proyecto.";
let sesiones = 0;
const LEYES = ["Ley uno", "Ley dos", "Ley tres", "Ley cuatro"];
const cuerpo = (n) => `CUERPO-${n}-INICIO ${"Quien revisa no construyó la pieza. ".repeat(25)}CUERPO-${n}-FIN`;
const CUATRO = LEYES.map((ley) => `lore/leyes.md#${ley}`);
const hold = (root, goal) => {
  const id = cli(["hold", "--root", root, "--json", JSON.stringify({ goal, intent: goal, owner: "coordinador", authority: { spend: [] }, scope: "solo el árbol temporal", expected_effect: { kind: "none" }, done: "aviso emitido", roles: ["worker", "advisor", "verifier"], verifier: "coordinador" })]).id;
  cli(["authorize", "--root", root, "--id", id, "--json", JSON.stringify({ by: "Andres", words: "Corre la prueba del aviso" })]);
  return id;
};
// `criterio` y `plan` cambian lo que la hoja declara; `dos` abre una segunda operación con su propia hoja. El plan existe en el árbol
// salvo que se pida otro: el aviso solo manda abrir un plan que encontró.
// `carpeta` cambia el nombre de la carpeta del área: con uno largo, todas las rutas del aviso pesan más.
function conHoja({ hoja = true, criterio = ["lore/principios.md#Una ley", "../../lore/principios.md#49"], plan = PLAN, dos = false, carpeta = "bots" } = {}) {
  const area = join(fixture(), carpeta); tree(area, "CLAUDE.md");
  put(area, "lore/principios.md", `# Principios del área\n\n## 48. Antes\n\nNo declarada.\n\n## 49. La revisión es triaje\n\n${LEY_AREA}\n\n${"Quien revisa no construyó. ".repeat(150)}\n\n## 50. Después\n\nTampoco declarada.\n`);
  const root = join(area, "proyectos", "proyecto"); tree(root, "CLAUDE.md");
  put(root, "lore/principios.md", `# Principios\n\n## Una ley\n\n${LEY_PROPIA}\n\n## Otra ley\n\nNadie la declaró.\n`);
  put(root, "lore/leyes.md", `# Leyes\n\n${LEYES.map((ley, n) => `## ${ley}\n\n${cuerpo(n + 1)}\n`).join("\n")}`);
  put(root, "lore/enrutamiento.md", "# Enrutamiento\n"); put(root, "lore/modulo.md", "# Un módulo temático\n");
  put(root, PLAN, "# Plan\n");
  const id = hold(root, "Probar el aviso");
  const otra = dos ? hold(root, "Segunda operación") : null;
  cli(["migrate", "--root", root, "--json", JSON.stringify({ apply: true })]);
  if (hoja) for (const cual of [id, otra].filter(Boolean)) writeSheet(root, cual, { meta: META, quienJuega: "Coordina uno; construye otro", donde: plan === "" ? {} : { plan }, criterio, pasoEnCurso: "tarea 7, pruebas en rojo" });
  return { area, root, id, otra, session_id: `aviso-${process.pid}-${sesiones += 1}` };
}
const registro = (root, entradas) => put(root, "../registro.jsonl", `${entradas.map((x) => JSON.stringify(x)).join("\n")}\n`);
const leyoClaude = (cwd, file) => ({ type: "assistant", cwd, message: { content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: file } }] } });
const corrioClaude = (cwd, command) => ({ type: "assistant", cwd, message: { content: [{ type: "tool_use", id: "toolu_2", name: "Bash", input: { command } }] } });
const corrioCodex = { type: "response_item", payload: { type: "function_call", call_id: "c1", arguments: JSON.stringify({ command: "git status" }) } };

test("al compactar, el aviso nombra la operación, trae la hoja, y recuerda la skill y el plan", () => {
  const { root, id, session_id } = conHoja();
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 65536);
  assert.match(ctx, /^Sesión compactada\./);
  assert.match(ctx, new RegExp(id));
  assert.ok(ctx.includes(`Hoja: ${barra(sheetPath(root, id))}`), "nombra el archivo de la hoja");
  assert.ok(ctx.includes(META), "trae el texto de la hoja");
  assert.match(ctx, /paso en curso: tarea 7, pruebas en rojo/, "la hoja llega rendida, con el marcador");
  assert.ok(ctx.includes(LEY_PROPIA) && ctx.includes(LEY_AREA), "trae las secciones de criterio declaradas");
  assert.match(ctx, /skill vespi/);
  assert.ok(ctx.includes(`abre el plan: ${barra(join(root, PLAN))}`), "nombra el plan con su ruta completa");
  assert.doesNotMatch(ctx, /Antes de decidir, lee/, "con todo entregado no pide ninguna lectura");
  assert.match(ctx, /^Entregado aquí, sin lectura pendiente:$/m);
});

test("al compactar no lista el contrato, el índice, el enrutamiento ni el área madre", () => {
  const { root, session_id } = conHoja();
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 65536);
  assert.doesNotMatch(ctx, /Base: .*bots\n|CLAUDE\.md|AGENTS\.md|index\.md|enrutamiento\.md|FASES\.md|Abre estos archivos/);
  assert.doesNotMatch(ctx, /No declarada|Nadie la declaró/, "del criterio llegan solo las secciones declaradas");
});

test("lo que el hook agrega cuenta contra la capacidad: si el aviso entero no cabe, entrega menos y exige el resto", () => {
  const { area, root, id, session_id } = conHoja();
  const todo = buildReopen({ root, host: "claude", capacityBytes: 65536 }).deliver;
  const capacidad = bytesOf(todo);
  assert.deepEqual(buildReopen({ root, host: "claude", capacityBytes: capacidad }).require, [], "el caso: lo entregable cabe justo, sin contar lo que el hook suma");
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, capacidad);
  assert.ok(bytesOf(ctx) <= capacidad, `el aviso pesa ${bytesOf(ctx)} y la capacidad es ${capacidad}`);
  assert.ok(ctx.includes(META) && ctx.includes(LEY_PROPIA), "lo que sí cabe se entrega entero");
  assert.ok(!ctx.includes(LEY_AREA), "la última sección ya no se entrega");
  const seccion = resolveCriterion(root, "../../lore/principios.md#49");
  assert.ok(ctx.includes(`${barra(join(area, "lore", "principios.md"))} (líneas ${seccion.startLine} a ${seccion.endLine})`), `y se exige con sus líneas: ${ctx}`);
  assert.match(ctx, /skill vespi/); assert.ok(ctx.includes(barra(join(root, PLAN)))); assert.match(ctx, new RegExp(id));
  // Lo que no puede faltar va arriba: si un host corta, corta por el final, que es lo entregado.
  const entregado = ctx.indexOf("Lo que sigue ya está entregado y no hay que leerlo:");
  assert.ok(entregado > 0, "con lecturas pendientes arriba, el encabezado de lo entregado dice que eso no hay que leerlo");
  for (const antes of ["Recarga la skill vespi", "Antes de decidir, lee:"]) assert.ok(ctx.indexOf(antes) >= 0 && ctx.indexOf(antes) < entregado, antes);
});

test("con capacidad cero el aviso no trae la hoja: la nombra con sus líneas, y sigue recordando la skill y el plan", () => {
  const { area, root, id, session_id } = conHoja();
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 0);
  assert.ok(!ctx.includes(META) && !ctx.includes(LEY_PROPIA) && !ctx.includes(LEY_AREA));
  const pedido = buildReopen({ root, host: "codex", capacityBytes: 0 }).require;
  assert.deepEqual(pedido.map((x) => x.kind), ["sheet", "section", "section"]);
  for (const { file, startLine, endLine } of pedido) assert.ok(ctx.includes(`${barra(file)} (líneas ${startLine} a ${endLine})`), ctx);
  assert.ok(ctx.includes(barra(join(area, "lore", "principios.md"))), "la sección del área madre se pide porque la hoja la declara");
  assert.match(ctx, new RegExp(id)); assert.match(ctx, /skill vespi/); assert.ok(ctx.includes(barra(join(root, PLAN))));
  assert.doesNotMatch(ctx, /CLAUDE\.md|index\.md|FASES\.md/);
});

test("la capacidad sale del registro de sesión: Claude Code recibe la hoja; Codex y un host sin registro, la lista de lo exigido", () => {
  const { root, session_id } = conHoja();
  const sinRegistro = aviso({ cwd: root, session_id, source: "compact" });
  assert.ok(!sinRegistro.includes(META), "sin registro no se sabe cuánto entrega el host: no se entrega");
  assert.match(sinRegistro, /Antes de decidir, lee/);
  const claude = aviso({ cwd: root, session_id, source: "compact", transcript_path: registro(root, [leyoClaude(root, join(root, "lore", "modulo.md"))]) });
  assert.ok(claude.includes(META) && claude.includes(LEY_AREA));
  assert.ok(bytesOf(claude) <= 9216);
  const codex = aviso({ cwd: root, session_id, source: "compact", transcript_path: registro(root, [corrioCodex]) });
  assert.ok(!codex.includes(META), "Codex está sin medir");
  assert.match(codex, /Antes de decidir, lee/);
});

test("el aviso nombra, sin exigirlos, los archivos de criterio abiertos antes de compactar", () => {
  const { root, session_id } = conHoja();
  const modulo = join(root, "lore", "modulo.md");
  const ctx = aviso({ cwd: root, session_id, source: "compact", transcript_path: registro(root, [leyoClaude(root, modulo)]) });
  const [, cola] = ctx.split("Archivos de criterio que abriste antes en esta sesión; no hace falta releerlos:");
  assert.ok(cola?.includes(barra(modulo)), ctx);
  assert.doesNotMatch(ctx, /fuera de la hoja|no se exigen/, "la frase vieja no decía qué eran ni antes de qué");
  assert.doesNotMatch(ctx, /Antes de decidir, lee/);
});

test("si ni sin piezas el aviso cabe, el recordatorio se cambia por su cuenta y lo exigido sigue entero", () => {
  const { root, session_id } = conHoja();
  const modulo = join(root, "lore", "modulo.md");
  const ctx = aviso({ cwd: root, session_id, source: "compact", transcript_path: registro(root, [leyoClaude(root, modulo)]) }, 300);
  assert.ok(!ctx.includes(barra(modulo)), ctx);
  assert.match(ctx, /Antes abriste 1 archivo de criterio que no cabe en este aviso; no hace falta releerlo\./);
  const pedido = buildReopen({ root, host: "claude", capacityBytes: 0 }).require;
  for (const { file, startLine, endLine } of pedido) assert.ok(ctx.includes(`${barra(file)} (líneas ${startLine} a ${endLine})`), ctx);
});

test("reanudar recibe el mismo aviso que compactar", () => {
  const { root, session_id } = conHoja();
  writeSessionRoot(session_id, root);
  const compactada = aviso({ cwd: root, session_id, source: "compact" }, 65536);
  const reanudada = aviso({ cwd: join(root, "lore"), session_id, source: "resume" }, 65536);
  assert.match(reanudada, /^Sesión reanudada\./);
  assert.equal(reanudada.replace(/^Sesión reanudada\./, "Sesión compactada."), compactada);
});

test("con operación sin hoja el aviso pide estado e índice con sus líneas y dice cómo crearla", () => {
  const { root, id, session_id } = conHoja({ hoja: false });
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 65536);
  assert.match(ctx, new RegExp(id));
  assert.match(ctx, /operation-cli\.mjs" sheet --root/);
  const pedido = buildReopen({ root, host: "claude", capacityBytes: 65536 }).require;
  assert.deepEqual(pedido.map((x) => x.kind), ["state", "index"]);
  for (const { file, endLine } of pedido) assert.ok(ctx.includes(`${barra(file)} (líneas 1 a ${endLine})`), ctx);
  assert.match(ctx, /skill vespi/);
  assert.doesNotMatch(ctx, /CLAUDE\.md|enrutamiento\.md/);
});

test("la apertura normal dice cuántos punteros dejó fuera y en qué contrato están", () => {
  const root = join(fixture(), "bot con 46 punteros"); tree(root, "CLAUDE.md");
  const names = Array.from({ length: 46 }, (_, i) => `lore/modulo-${String(i).padStart(2, "0")}-del-criterio-propio.md`);
  put(root, "CLAUDE.md", `# Bot\n<!-- lore:always-on -->\n${names.map((name) => `- \`${name}\``).join("\n")}\n<!-- /lore:always-on -->\n`);
  names.forEach((name) => put(root, name));
  const context = contextFor(root);
  assert.match(context, /y \d+ punteros más en (CLAUDE|AGENTS)\.md/);
  const fuera = Number(/^y (\d+) punteros más en CLAUDE\.md$/m.exec(context)[1]);
  const dentro = (context.match(/^lore\/modulo-\d\d-/gm) ?? []).length;
  assert.equal(dentro + fuera, 46, `entraron ${dentro} y dice haber dejado fuera ${fuera}`);
  assert.equal((context.match(/ más en /g) ?? []).length, 1, "una sola cuenta, y es la del contrato: la línea de los módulos no es un puntero");
  assert.ok(bytesOf(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } })) <= 1024);
  assert.equal(aviso({ cwd: root }), context, "el hook emite la misma apertura");
});

test("la cuenta de punteros separa cada contrato, y una apertura que entra entera no la lleva", () => {
  const area = join(fixture(), "Área"); tree(area);
  const delArea = Array.from({ length: 12 }, (_, i) => `lore/ley-del-area-numero-${i}-con-nombre-largo.md`);
  put(area, "AGENTS.md", `<!-- lore:always-on -->\n${delArea.map((name) => `- \`${name}\``).join("\n")}\n<!-- /lore:always-on -->\n`);
  delArea.forEach((name) => put(area, name));
  const root = join(area, "proyectos", "bot"); tree(root, "CLAUDE.md");
  const propios = Array.from({ length: 30 }, (_, i) => `lore/modulo-propio-numero-${i}-con-nombre-largo.md`);
  put(root, "CLAUDE.md", `<!-- lore:always-on -->\n${propios.map((name) => `- \`${name}\``).join("\n")}\n<!-- /lore:always-on -->\n`);
  propios.forEach((name) => put(root, name));
  const context = contextFor(root);
  const propiosFuera = Number(/^y (\d+) punteros? más en CLAUDE\.md$/m.exec(context)?.[1] ?? 0);
  const areaFuera = Number(/^y (\d+) punteros? más en \.\.\/\.\.\/AGENTS\.md$/m.exec(context)?.[1] ?? 0);
  assert.equal((context.match(/^lore\/modulo-propio-/gm) ?? []).length + propiosFuera, 30, context);
  assert.equal((context.match(/^\.\.\/\.\.\/lore\/ley-del-area-/gm) ?? []).length + areaFuera, 12, context);
  assert.ok(propiosFuera + areaFuera > 0);
  assert.ok(bytesOf(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } })) <= 1024);
  const chico = join(fixture(), "Bot chico"); tree(chico);
  assert.doesNotMatch(contextFor(chico), /punteros? más/);
});

// --- 2.6.2, tarea t27: correcciones de la revisión de la tarea 7 (t7-revision.md) ---
const entregada = (ctx, n) => ctx.includes(`CUERPO-${n}-INICIO`) && ctx.includes(`CUERPO-${n}-FIN`);
const sigue = { type: "user", message: { role: "user", content: "sigue" } };

test("sin hoja, el aviso no habla de lo que la hoja nombra ni la presenta, y el comando para crearla se puede copiar", () => {
  const { root, id, session_id } = conHoja({ hoja: false });
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 65536);
  assert.match(ctx, /Esta operación no tiene hoja\./);
  assert.doesNotMatch(ctx, /La hoja no nombra un plan/, "no hay hoja: nada se dice de lo que nombra");
  assert.doesNotMatch(ctx, /^Hoja: /m);
  assert.match(ctx, /skill vespi/);
  assert.ok(ctx.includes(`${comandoHoja(root)} --id ${id}`), ctx);
  assert.doesNotMatch(ctx, /lore-plugin operation/);
  assert.ok(!ctx.includes("<dir>"), "el comando no deja un hueco que la persona tenga que adivinar");
});

test("una hoja dañada no se presenta como hoja ni se dice que no nombra un plan", () => {
  const { root, id, session_id } = conHoja();
  const hoja = sheetPath(root, id);
  const sana = readFileSync(hoja, "utf8");
  // Dos formas de daño: ilegible por su peso, y con algo que el comando rechazaría.
  const casos = [`# Hoja a mano\n${"z".repeat(9000)}\n`, sana.replace("## Quién juega", `## Notas\n\n${"m".repeat(40)}\n\n## Quién juega`)];
  for (const texto of casos) {
    writeFileSync(hoja, texto);
    const ctx = aviso({ cwd: root, session_id, source: "compact" }, 65536);
    assert.match(ctx, /La hoja de esta operación está dañada y no se usa\./, ctx);
    assert.doesNotMatch(ctx, /^Hoja: /m, "una hoja dañada no se nombra como si sirviera");
    assert.doesNotMatch(ctx, /La hoja no nombra un plan|abre el plan/);
    assert.ok(!ctx.includes("zzzz") && !ctx.includes("mmmm"), "y no se entrega");
    assert.ok(ctx.includes(`Vuelve a escribirla con ${comandoHoja(root)} --id ${id} --json`), "el comando se nombra con su programa");
    const pedido = buildReopen({ root, host: "claude", capacityBytes: 65536 }).require;
    assert.deepEqual(pedido.map((x) => x.kind), ["state", "index"]);
    for (const { file, endLine } of pedido) assert.ok(ctx.includes(`${barra(file)} (líneas 1 a ${endLine})`), ctx);
    assert.match(ctx, /skill vespi/);
  }
});

test("una hoja cuyo marcador la hace pasar de 6.144 rendida no está dañada: se presenta como hoja y se entrega", () => {
  // Antes (t27, sobre la enmienda 1): este caso iba dentro de «una hoja dañada no se presenta como hoja», y el aviso decía «La hoja
  // de esta operación está dañada y no se usa». Enmienda 2, punto 3: la hoja no se daña sola.
  const { root, id, session_id } = conHoja();
  const hoja = sheetPath(root, id);
  const sana = readFileSync(hoja, "utf8");
  writeFileSync(hoja, sana.replace(META, `${META} ${"m".repeat(6100 - bytesOf(sana))}`));
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 65536);
  assert.doesNotMatch(ctx, /dañada/);
  assert.ok(ctx.includes(`Hoja: ${barra(hoja)}`) && ctx.includes(`abre el plan: ${barra(join(root, PLAN))}`));
  assert.ok(ctx.includes("mmmmmmmm") && ctx.includes(LEY_PROPIA), "llega la hoja y su criterio");
  assert.doesNotMatch(ctx, /Antes de decidir, lee/);
});

test("el plan que se manda abrir existe; si no, el aviso lo muestra como está escrito y dice que no se encontró", () => {
  const { root, id, session_id } = conHoja();
  const conPlan = (plan) => {
    writeSheet(root, id, { meta: META, quienJuega: "Coordina uno", donde: plan === "" ? {} : { plan }, criterio: [], pasoEnCurso: "tarea 7" });
    return aviso({ cwd: root, session_id, source: "compact" }, 65536);
  };
  const sinPlan = conPlan("");
  assert.match(sinPlan, /^Recarga la skill vespi\. La hoja no nombra un plan\.$/m);
  assert.match(sinPlan, /^Hoja: /m);
  for (const plan of ["specs/no-existe.md", "specs/024/plan.md, tarea 7", "https://example.org/plan"]) {
    const ctx = conPlan(plan);
    assert.ok(ctx.includes(`Recarga la skill vespi. La hoja nombra como plan «${plan}», que no se encontró como archivo.`), ctx);
    assert.doesNotMatch(ctx, /abre el plan/);
    assert.ok(!ctx.includes(barra(join(root, plan))) && !ctx.includes("https:/example"), "no se arma una ruta con lo que no es un archivo");
  }
  assert.ok(conPlan(PLAN).includes(`Recarga la skill vespi y abre el plan: ${barra(join(root, PLAN))}`));
});

test("si el aviso no cabe, el recordatorio cede antes que el criterio declarado", () => {
  const { root, session_id } = conHoja({ criterio: CUATRO });
  const abiertos = Array.from({ length: 10 }, (_, i) => put(root, `lore/modulo-tematico-${i}.md`, "# m\n"));
  const entrada = { cwd: root, session_id, source: "compact", transcript_path: registro(root, abiertos.map((file) => leyoClaude(root, file))) };
  const todo = aviso(entrada, 65536);
  assert.ok(abiertos.every((file) => todo.includes(barra(file))), "el caso: con lugar de sobra el recordatorio nombra los diez");
  const capacidad = bytesOf(todo) - 1;
  const ctx = aviso(entrada, capacidad);
  assert.ok(bytesOf(ctx) <= capacidad, `el aviso pesa ${bytesOf(ctx)} y la capacidad es ${capacidad}`);
  assert.ok(ctx.includes(META) && [1, 2, 3, 4].every((n) => entregada(ctx, n)), "todo lo declarado sigue entregado");
  assert.doesNotMatch(ctx, /Antes de decidir, lee/);
  assert.match(ctx, /Antes abriste 10 archivos de criterio que no caben en este aviso; no hace falta releerlos\./);
  assert.ok(!abiertos.some((file) => ctx.includes(barra(file))));
  // Un paso más abajo ya hay que quitar una pieza: se quita una sola, con el recordatorio todavía resumido, y no dos para hacerle lugar.
  const menos = aviso(entrada, bytesOf(ctx) - 1);
  assert.ok(bytesOf(menos) <= bytesOf(ctx) - 1);
  assert.ok(entregada(menos, 3) && !menos.includes("CUERPO-4-"), menos.slice(0, 900));
  assert.match(menos, /Antes abriste 10 archivos de criterio que no caben en este aviso/);
});

test("un registro sin entradas reconocibles no cuenta como Claude Code: no se entrega", () => {
  const { root, session_id } = conHoja();
  const basura = put(root, "../basura.jsonl", 'no es json\n[1,2]\n"texto"\nnull\n');
  const otroHost = put(root, "../otro-host.jsonl", `${JSON.stringify({ type: "session.start", id: 1 })}\n${JSON.stringify({ type: "tool", name: "read" })}\n`);
  for (const transcript_path of [basura, otroHost]) {
    const ctx = aviso({ cwd: root, session_id, source: "compact", transcript_path });
    assert.ok(!ctx.includes(META), `sin saber qué host es no se entrega: ${transcript_path}`);
    assert.match(ctx, /Antes de decidir, lee/);
  }
  assert.ok(aviso({ cwd: root, session_id, source: "compact", transcript_path: registro(root, [sigue]) }).includes(META), "un mensaje de Claude Code sí basta");
});

test("si los módulos de reapertura no cargan, el aviso lo dice en una línea en vez de callar", () => {
  const { root, session_id } = conHoja();
  const kit = join(fixture(), "kit");
  copyTree(join(repo, "hooks"), join(kit, "hooks"), { recursive: true });
  copyTree(join(repo, "skills", "vespi", "core"), join(kit, "skills", "vespi", "core"), { recursive: true });
  rmSync(join(kit, "hooks", "reopen-payload.mjs"));
  const salida = execFileSync(process.execPath, [join(kit, "hooks", "session-opening-hook.mjs")], {
    input: JSON.stringify({ hook_event_name: "SessionStart", cwd: root, session_id, source: "compact" }), encoding: "utf8",
  });
  assert.notEqual(salida, "", "el hook no calla");
  const ctx = JSON.parse(salida).hookSpecificOutput.additionalContext;
  assert.equal(ctx.split("\n").length, 1, ctx);
  assert.match(ctx, /^Sesión compactada\. Lore Plugin no pudo armar el aviso de reapertura \(ERR_MODULE_NOT_FOUND\)/);
  assert.ok(ctx.includes(barra(root)) && /skill vespi/.test(ctx), "dice qué árbol es y qué hacer a mano");
});

test("las rutas del aviso salen con barra normal, igual que la apertura", () => {
  const { root, session_id } = conHoja();
  const transcript_path = registro(root, [leyoClaude(root, join(root, "lore", "modulo.md"))]);
  const ctx = aviso({ cwd: root, session_id, source: "compact", transcript_path }, 0);
  assert.ok(ctx.includes(barra(root)));
  assert.ok(!ctx.includes("\\"), ctx);
});

test("con dos operaciones abiertas y sin saber cuál, el aviso dice cuántas hay y que no se sabe cuál sirve la sesión", () => {
  const { root, id, otra, session_id } = conHoja({ dos: true });
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 65536);
  assert.match(ctx, /^Sesión compactada\. Hay 2 operaciones abiertas y no se sabe cuál sirve esta sesión\.$/m);
  assert.doesNotMatch(ctx, /Ninguna operación identificada/);
  for (const cual of [id, otra]) assert.ok(ctx.includes(barra(sheetPath(root, cual))), "nombra las dos hojas");
  assert.equal(ctx.match(/2 operaciones abiertas/g).length, 1, "cuántas hay se dice una vez");
  assert.equal(ctx.match(/no se sabe cuál|no dice cuál/g).length, 1, "y que no se sabe cuál, también");
  assert.ok(!ctx.includes(META), "y no entrega ninguna");
  assert.doesNotMatch(ctx, /^Hoja: /m);
});

test("sin operación abierta el aviso lo dice así, y no como una que no se pudo identificar", () => {
  const root = join(fixture(), "Árbol sin operación"); tree(root);
  const ctx = aviso({ cwd: root, session_id: `sin-operacion-${process.pid}`, source: "compact" }, 65536);
  assert.match(ctx, /^Sesión compactada\. No hay ninguna operación abierta en este árbol\.$/m);
  assert.match(ctx, /^Si coordinas una operación, recarga la skill vespi antes de seguir\.$/m);
});

test("lo que se pide leer dice qué sección es, y el marcador se pide con un comando que se puede copiar", () => {
  const { root, id, session_id } = conHoja();
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 0);
  for (const puntero of ["lore/principios.md#Una ley", "../../lore/principios.md#49"]) assert.ok(ctx.includes(`: sección de criterio «${puntero}»`), ctx);
  assert.doesNotMatch(ctx, /no guarda el marcador|<dir>/);
  assert.equal(ctx.match(/La hoja guardada no trae el marcador \(estado de la operación, tareas y paso siguiente\)/g)?.length, 1, "una vez");
  assert.ok(ctx.includes(`${comandoHoja(root)} --id ${id}`), ctx);
  assert.doesNotMatch(ctx, /lore-plugin operation/);
});

test("el registro de sesión se lee entero, no solo su primera línea", () => {
  const { root, session_id } = conHoja();
  const modulo = join(root, "lore", "modulo.md");
  const leido = aviso({ cwd: root, session_id, source: "compact", transcript_path: registro(root, [sigue, leyoClaude(root, modulo)]) });
  assert.ok(leido.includes(barra(modulo)), "la lectura está en la segunda línea y el recordatorio la nombra");
  const codex = aviso({ cwd: root, session_id, source: "compact", transcript_path: registro(root, [sigue, corrioCodex]) });
  assert.ok(!codex.includes(META), "una entrada de Codex en la segunda línea basta para no entregar");
});

test("al compactar manda la raíz marcada sobre la raíz de la sesión", () => {
  const a = join(fixture(), "Árbol A"); tree(a);
  const b = join(fixture(), "Árbol B"); tree(b);
  const session_id = `marca-${process.pid}-${Date.now()}`;
  writeSessionRoot(session_id, b);
  assert.ok(writeCompactMark(session_id, { cwd: a, raiz: a, trigger: "auto" }), "el caso: la marca quedó escrita");
  const ctx = aviso({ cwd: b, session_id, source: "compact" });
  assert.ok(ctx.includes(`${barra(join(a, "FASES.md"))} (líneas 1 a `), ctx);
  assert.ok(!ctx.includes(barra(b)), "pide los archivos del árbol marcado, no los del árbol de la sesión");
});

test("si el aviso no cabe se quitan tantas piezas como haga falta, no una sola", () => {
  // Antes (t27): corría en un solo árbol y exigía que cada pieza no entregada saliera en la lista con sus líneas. El encabezado del
  // aviso lleva rutas absolutas, así que con una carpeta temporal de 78 caracteres o más la lista sola ya no cabía y la prueba salía
  // roja sin nada roto (revisión 3, hallazgo 3). Ahora corre con rutas cortas y con rutas largas, y no supone cuántas piezas quedan:
  // exige que el aviso quepa, que se hayan quitado dos piezas o más, y que la lista se acorte solo cuando ya no se entrega nada.
  // Secciones cortas: quitar una libra menos de lo que pesa el encabezado del aviso, así que una sola no alcanza.
  const cortas = ["Corta uno", "Corta dos", "Corta tres", "Corta cuatro"];
  const formas = new Set();
  for (const carpeta of ["bots", "bots con un nombre de carpeta bastante más largo que el otro"]) {
    const { root, session_id } = conHoja({ carpeta });
    put(root, "lore/cortas.md", `# Cortas\n\n${cortas.map((ley, n) => `## ${ley}\n\nCORTA-${n + 1}-INICIO ${"Quien revisa no construyó. ".repeat(10)}CORTA-${n + 1}-FIN\n`).join("\n")}`);
    const criterio = cortas.map((ley) => `lore/cortas.md#${ley}`);
    writeSheet(root, buildReopen({ root, host: "claude", capacityBytes: 0 }).operation, { meta: META, quienJuega: "Coordina uno", donde: { plan: PLAN }, criterio, pasoEnCurso: "tarea 7" });
    const capacidad = bytesOf(buildReopen({ root, host: "claude", capacityBytes: 65536 }).deliver);
    assert.deepEqual(buildReopen({ root, host: "claude", capacityBytes: capacidad }).require, [], "el caso: las cinco piezas caben justo, sin contar lo que el hook suma");
    const ctx = aviso({ cwd: root, session_id, source: "compact" }, capacidad);
    assert.ok(bytesOf(ctx) <= capacidad, `el aviso pesa ${bytesOf(ctx)} y la capacidad es ${capacidad} (${carpeta})`);
    const enteras = [1, 2, 3, 4].filter((n) => ctx.includes(`CORTA-${n}-INICIO`) && ctx.includes(`CORTA-${n}-FIN`));
    assert.ok(enteras.length <= 2, `el caso: hubo que quitar dos piezas o más; quedaron entregadas ${enteras.length} secciones (${carpeta})`);
    const acortada = /lecturas? más que este aviso no alcanza a nombrar/.test(ctx);
    if (acortada) assert.ok(!ctx.includes(META) && enteras.length === 0, "la lista de lecturas se acorta solo cuando ya no se entrega nada");
    formas.add(acortada ? "lista acortada" : "piezas quitadas");
    cortas.forEach((ley, i) => {
      const n = i + 1;
      if (enteras.includes(n)) return;
      assert.ok(!ctx.includes(`CORTA-${n}-`), "una pieza que no se entrega no llega a medias");
      if (acortada) return;
      const { startLine, endLine } = resolveCriterion(root, criterio[i]);
      assert.ok(ctx.includes(`${barra(join(root, "lore", "cortas.md"))} (líneas ${startLine} a ${endLine}): sección de criterio «${criterio[i]}»`), ctx);
    });
  }
  assert.ok(formas.size >= 1);
});

test("con capacidad cero el recordatorio se nombra entero: sin medida no hay contra qué resumirlo", () => {
  const { root, session_id } = conHoja();
  const modulo = join(root, "lore", "modulo.md");
  const ctx = aviso({ cwd: root, session_id, source: "compact", transcript_path: registro(root, [leyoClaude(root, modulo)]) }, 0);
  assert.ok(ctx.includes(barra(modulo)), ctx);
  assert.doesNotMatch(ctx, /Antes abriste \d+ archivos? de criterio/);
});

test("una sección que cambió de lugar se avisa con su archivo también cuando la hoja se entrega", () => {
  const { root, session_id } = conHoja();
  const principios = join(root, "lore", "principios.md");
  writeFileSync(principios, readFileSync(principios, "utf8").replace("## Una ley", "## Ley renombrada"));
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 65536);
  assert.ok(ctx.includes(META) && ctx.includes(LEY_AREA), "la hoja y la sección que resuelve llegan");
  assert.match(ctx, /cambió de lugar/);
  assert.ok(ctx.slice(0, ctx.indexOf(META)).includes(barra(principios)), "y el aviso nombra el archivo");
});

test("con rutas absolutas la cuenta nombra cada contrato con su ruta completa", () => {
  const area = join(fixture(), "Área"); tree(area, "CLAUDE.md");
  const root = join(area, "proyectos", "bot"); tree(root, "CLAUDE.md");
  for (const arbol of [area, root]) {
    const names = Array.from({ length: 30 }, (_, i) => `lore/modulo-numero-${i}-con-un-nombre-bien-largo.md`);
    put(arbol, "CLAUDE.md", `<!-- lore:always-on -->\n${names.map((name) => `- \`${name}\``).join("\n")}\n<!-- /lore:always-on -->\n`);
    names.forEach((name) => put(arbol, name));
  }
  const context = contextFor(root, { absolute: true });
  const contratos = [...context.matchAll(/^y \d+ punteros? más en (.+)$/gm)].map(([, contrato]) => contrato);
  assert.deepEqual(contratos.sort(), [barra(join(area, "CLAUDE.md")), barra(join(root, "CLAUDE.md"))].sort(), context);
});

test("con cinco piezas y capacidad cero, cada una se pide con su archivo y sus líneas", () => {
  const { root, session_id } = conHoja({ criterio: CUATRO });
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 0);
  const pedido = buildReopen({ root, host: "codex", capacityBytes: 0 }).require;
  assert.equal(pedido.length, 5);
  for (const { file, startLine, endLine } of pedido) assert.ok(ctx.includes(`${barra(file)} (líneas ${startLine} a ${endLine})`), ctx);
});

test("al quitar una pieza no se pierde cuál operación sirve la sesión ni el recordatorio", () => {
  const { root, otra, session_id } = conHoja({ dos: true, criterio: CUATRO });
  const modulo = join(root, "lore", "modulo.md");
  const transcript_path = registro(root, [leyoClaude(root, modulo), corrioClaude(root, `node kit/scripts/lore-plugin.mjs operation observe --root . --id ${otra}`)]);
  const entrada = { cwd: root, session_id, source: "compact", transcript_path };
  const todo = aviso(entrada, 65536);
  // Antes (enmienda 2): «Operación en curso: <otra>.». Enmienda 3, punto 3: el aviso dice de dónde salió y no afirma.
  const delRegistro = `El último comando de la CLI de operaciones reconocido en el registro de esta sesión nombra ${otra}: se toma esa, sin certeza de que sea la que sirves.`;
  assert.ok(todo.includes(delRegistro) && entregada(todo, 4), "el caso: la servida sale del registro y todo se entrega");
  const capacidad = bytesOf(todo) - 300;
  const ctx = aviso(entrada, capacidad);
  assert.ok(bytesOf(ctx) <= capacidad);
  assert.ok(entregada(ctx, 3) && !ctx.includes("CUERPO-4-"), "el caso: se quitó una pieza");
  assert.ok(ctx.includes(delRegistro), ctx.slice(0, 600));
  assert.doesNotMatch(ctx, /Operación en curso/);
  assert.ok(ctx.includes(META), "sigue entregando la hoja de la servida");
  assert.ok(ctx.includes(barra(modulo)), "y el recordatorio sigue");
});

// ---- Enmienda 2 de la spec (2026-12-22): la CLI deja la marca y el aviso la lee antes que el registro ----

// Antes (enmienda 2): se llamaba «tras un comando de la CLI en la sesión…», la marca la dejaba un `status` y el aviso decía
// «Operación en curso: <id>.». Enmienda 3, puntos 1 y 3: mirar no mueve la marca, y el aviso dice de dónde salió y nombra las demás.
test("tras un comando de la CLI que cambia la operación, el aviso entrega su hoja, dice de dónde salió y nombra las demás abiertas", (t) => {
  const { root, id, otra, session_id } = conHoja({ dos: true });
  t.after(() => { for (const name of readdirSync(SESSION_DIR).filter((each) => each.startsWith(`sirve-${session_id}-`))) rmSync(join(SESSION_DIR, name), { force: true }); });
  // El registro es de Claude Code y su único comando de la CLI trae el --id en una variable que no asigna: el respaldo no lo ve.
  const transcript_path = registro(root, [sigue, corrioClaude(root, "node kit/scripts/lore-plugin.mjs operation status $O")]);
  const entrada = { cwd: root, session_id, source: "compact", transcript_path };
  const conSesion = (args) => execFileSync(process.execPath, [CLI, "operation", ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_CODE_SESSION_ID: session_id } });
  const hoja = (meta, paso) => JSON.stringify({ meta, quienJuega: "Coordina uno; construye otro", donde: { plan: PLAN }, criterio: ["lore/principios.md#Una ley"], pasoEnCurso: paso });
  assert.match(aviso(entrada), /Hay 2 operaciones abiertas y no se sabe cuál sirve esta sesión\./, "el caso: sin marca no se sabe");
  // Mirar no mueve la marca: ni el estado, ni la hoja sin carga, ni el encargo de una tarea que no existe (rechazado).
  conSesion(["status", "--root", root, "--id", otra]);
  conSesion(["sheet", "--root", root, "--id", otra]);
  assert.equal(readServedOperation(session_id, root), null, "status y sheet sin carga no dejan marca");
  assert.match(aviso(entrada), /no se sabe cuál sirve esta sesión/);
  // Escribir la hoja cambia la operación: deja la marca. La CLI corre con la sesión del host en su entorno, como dentro de Claude Code.
  conSesion(["sheet", "--root", root, "--id", otra, "--json", hoja("META-DE-LA-OTRA", "tarea 9")]);
  assert.equal(readServedOperation(session_id, root), otra, "el caso: la CLI dejó la marca");
  const ctx = aviso(entrada);
  const [primera, segunda] = ctx.split("\n");
  assert.equal(primera, `Sesión compactada. Hay 2 operaciones abiertas en este árbol. La última que esta sesión modificó o declaró es ${otra}: se toma esa, sin certeza de que sea la que sirves.`);
  assert.equal(segunda, `Las demás abiertas: ${id} (hoja: ${barra(sheetPath(root, id))}). Si sirves otra, abre su hoja, no sigas con esta y decláralo: ${declara(root)}.`);
  assert.doesNotMatch(ctx, /Operación en curso/, "con más de una abierta no lo afirma");
  assert.ok(ctx.includes(`Hoja: ${barra(sheetPath(root, otra))}`));
  assert.ok(ctx.includes("META-DE-LA-OTRA") && ctx.includes("paso en curso: tarea 9") && ctx.includes(LEY_PROPIA), "entrega la hoja de la servida, con su marcador y su criterio");
  assert.ok(!ctx.includes(META), "y no la de la otra operación");
  // Al reanudar, lo mismo; y otra sesión sobre el mismo árbol sigue sin saber.
  assert.ok(aviso({ ...entrada, source: "resume" }).startsWith(`Sesión reanudada. Hay 2 operaciones abiertas en este árbol. La última que esta sesión modificó o declaró es ${otra}:`));
  assert.match(aviso({ ...entrada, session_id: `${session_id}-otra` }), /no se sabe cuál sirve esta sesión/);
  // Mirar la primera después no cambia nada: la marca sigue en la que se modificó.
  conSesion(["status", "--root", root, "--id", id]);
  assert.ok(aviso(entrada).includes(`La última que esta sesión modificó o declaró es ${otra}:`), "un status sobre otra operación no se la lleva");
  // La marca cambia con el siguiente comando que modifica: ahora es la primera.
  conSesion(["sheet", "--root", root, "--id", id, "--json", hoja(META, "tarea 7")]);
  const despues = aviso(entrada);
  assert.ok(despues.includes(`La última que esta sesión modificó o declaró es ${id}:`));
  assert.ok(despues.includes(`Las demás abiertas: ${otra} (hoja: ${barra(sheetPath(root, otra))}).`));
  assert.ok(despues.includes(META) && !despues.includes("META-DE-LA-OTRA"));
});

// Decisión 13 (Andrés, 2026-12-23): cuando no se sabe, el agente lo declara con un comando que el aviso le entrega escrito.
test("sin saber cuál, el aviso trae el comando que lo declara; corrido tal cual, el siguiente entrega esa hoja", (t) => {
  const { root, id, otra, session_id } = conHoja({ dos: true });
  t.after(() => { for (const name of readdirSync(SESSION_DIR).filter((each) => each.startsWith(`sirve-${session_id}-`))) rmSync(join(SESSION_DIR, name), { force: true }); });
  const entrada = { cwd: root, session_id, source: "compact", transcript_path: registro(root, [sigue]) };
  const [, orden] = /declara cuál es: (node "[^"]+" current --root "[^"]+" --id) <id>/.exec(aviso(entrada)) ?? [];
  assert.ok(orden, aviso(entrada));
  const [, cli, raiz] = /node "([^"]+)" current --root "([^"]+)"/.exec(orden);
  const corre = (cual) => JSON.parse(execFileSync(process.execPath, [cli, "current", "--root", raiz, "--id", cual], { encoding: "utf8", env: { ...process.env, CLAUDE_CODE_SESSION_ID: session_id } }));
  for (const cual of [id, otra]) {
    const dicho = corre(cual); assert.equal(dicho.id, cual); assert.equal(dicho.note, undefined);
    assert.ok(aviso(entrada).includes(`La última que esta sesión modificó o declaró es ${cual}:`));
  }
  assert.ok(corre(id).sheet.includes(META), "y devuelve la hoja, para no abrirla aparte");
});

// ---- Enmienda 3 de la spec (2026-12-23) y tercera revisión del tramo A ----

test("enmienda 3, punto 3: con una sola operación abierta el aviso lo dice sin rodeos; con varias, nombra las demás, tengan hoja o no", (t) => {
  const una = conHoja();
  assert.equal(aviso({ cwd: una.root, session_id: una.session_id, source: "compact" }, 65536).split("\n")[0], `Sesión compactada. Operación en curso: ${una.id}, la única abierta en este árbol.`);
  assert.doesNotMatch(aviso({ cwd: una.root, session_id: una.session_id, source: "compact" }, 65536), /Las demás abiertas|sin certeza/);
  // Tres abiertas: la marcada sin hoja, otra con hoja y otra sin hoja. El aviso dice que la tomada no tiene hoja y nombra las otras dos.
  const { root, id, otra, session_id } = conHoja({ dos: true });
  t.after(() => { for (const name of readdirSync(SESSION_DIR).filter((each) => each.startsWith(`sirve-${session_id}-`))) rmSync(join(SESSION_DIR, name), { force: true }); });
  const tercera = hold(root, "Tercera operación");
  assert.ok(writeServedOperation(session_id, root, tercera));
  rmSync(sheetPath(root, otra));
  const ctx = aviso({ cwd: root, session_id, source: "compact" }, 65536);
  const [primera, segunda, terceraLinea] = ctx.split("\n");
  assert.equal(primera, `Sesión compactada. Hay 3 operaciones abiertas en este árbol. La última que esta sesión modificó o declaró es ${tercera}: se toma esa, sin certeza de que sea la que sirves.`);
  assert.ok(segunda.startsWith("Las demás abiertas: ") && segunda.endsWith(`. Si sirves otra, abre su hoja, no sigas con esta y decláralo: ${declara(root)}.`), segunda);
  assert.ok(segunda.includes(`${id} (hoja: ${barra(sheetPath(root, id))})`) && segunda.includes(`${otra} (sin hoja)`), segunda);
  assert.equal(terceraLinea, "Esta operación no tiene hoja. Recarga la skill vespi.");
});

test("X17: al quitar una pieza no se olvida la sesión: la marca sigue decidiendo cuál operación se toma", (t) => {
  const { root, otra, session_id } = conHoja({ dos: true, criterio: CUATRO });
  t.after(() => { for (const name of readdirSync(SESSION_DIR).filter((each) => each.startsWith(`sirve-${session_id}-`))) rmSync(join(SESSION_DIR, name), { force: true }); });
  // La marca nombra la segunda y el registro no nombra ninguna.
  assert.ok(writeServedOperation(session_id, root, otra));
  const entrada = { cwd: root, session_id, source: "compact", transcript_path: registro(root, [sigue]) };
  const todo = aviso(entrada, 65536);
  const deLaMarca = `La última que esta sesión modificó o declaró es ${otra}: se toma esa`;
  assert.ok(todo.includes(deLaMarca) && entregada(todo, 4), "el caso: decide la marca y todo se entrega");
  const capacidad = bytesOf(todo) - 1;
  const ctx = aviso(entrada, capacidad);
  assert.ok(bytesOf(ctx) <= capacidad);
  assert.ok(entregada(ctx, 3) && !ctx.includes("CUERPO-4-"), "el caso: se quitó una pieza");
  assert.ok(ctx.includes(deLaMarca), ctx.slice(0, 600));
  assert.ok(ctx.includes(`Hoja: ${barra(sheetPath(root, otra))}`) && ctx.includes(META), "y sigue entregando la hoja de la marcada");
  assert.doesNotMatch(ctx, /no se sabe cuál sirve esta sesión/);
});

// Revisión 4 del tramo A: una sección pedida en varias lecturas salía en varias líneas con la misma etiqueta.
test("una sección que sale en varias lecturas dice qué tramo es cada una", async () => {
  const { root } = conHoja();
  const leyes = join(root, "lore", "principios.md");
  const pieza = (pointer, startLine, endLine) => ({ file: leyes, kind: "section", pointer, startLine, endLine });
  const pedido = [pieza("lore/principios.md#Larga", 10, 40), pieza("lore/principios.md#Larga", 41, 80), pieza("lore/principios.md#Larga", 81, 95), pieza("lore/principios.md#Corta", 100, 104), pieza("lore/principios.md#Larga", 200, 210)];
  const fijo = (opciones) => ({ ...buildReopen({ ...opciones, capacityBytes: 0 }), deliver: "", require: pedido });
  const { text } = await reopenContext({ root, entries: [sigue], capacityBytes: 0, build: fijo });
  const lineas = text.split("\n").filter((line) => line.startsWith("- ") && line.includes("sección de criterio"));
  assert.deepEqual(lineas.map((line) => line.slice(line.indexOf("(líneas"))), [
    "(líneas 10 a 40): sección de criterio «lore/principios.md#Larga», tramo 1 de 3",
    "(líneas 41 a 80): sección de criterio «lore/principios.md#Larga», tramo 2 de 3",
    "(líneas 81 a 95): sección de criterio «lore/principios.md#Larga», tramo 3 de 3",
    "(líneas 100 a 104): sección de criterio «lore/principios.md#Corta»",
    // El mismo puntero más abajo, sin seguir al anterior, es otra lectura suelta.
    "(líneas 200 a 210): sección de criterio «lore/principios.md#Larga»",
  ]);
});

test("el bucle que quita piezas tiene salida aunque buildReopen no entregue menos", async () => {
  const { root } = conHoja();
  let vueltas = 0;
  // Un buildReopen que entrega siempre lo mismo, pese a lo que se le pida: antes de la salida, reopenContext giraba sin fin.
  const terco = (opciones) => {
    vueltas += 1;
    if (vueltas > 50) throw new Error("el bucle no terminó: más de 50 vueltas");
    return { ...buildReopen({ ...opciones, capacityBytes: 65536 }) };
  };
  const { text, payload } = await reopenContext({ root, entries: [sigue], capacityBytes: 600, build: terco });
  assert.ok(vueltas <= 2, `pidió ${vueltas} veces`);
  assert.ok(text.includes(META) && payload.deliver.includes(META), "sale con lo que hay, sin cortar nada");
});

test("con muchas leyes largas declaradas el aviso no pasa de la capacidad: junta tramos, y lo que no alcanza a nombrar lo cuenta y sigue exigido", async () => {
  const { root, id } = conHoja();
  // 24 leyes de dos tramos cada una (unos 7 KB): la lista de lo que hay que leer, tramo por tramo, sola pasa de 9.216 bytes.
  const largas = Array.from({ length: 24 }, (_, i) => `Ley larga ${String(i + 1).padStart(2, "0")}`);
  put(root, "lore/largas.md", `# Largas\n\n${largas.map((ley) => `## ${ley}\n\n${Array.from({ length: 70 }, (_, k) => `Renglón ${k + 1} de «${ley}», con texto bastante para que la ley no quepa en una lectura.`).join("\n")}\n`).join("\n")}`);
  writeSheet(root, id, { meta: META, quienJuega: "Coordina uno", donde: { plan: PLAN }, criterio: largas.map((ley) => `lore/largas.md#${ley}`), pasoEnCurso: "tarea 7" });
  const entries = [sigue];
  const sinTope = await reopenContext({ root, entries, capacityBytes: 0 });
  assert.equal(sinTope.payload.require.length, 49, "el caso: la hoja y 24 leyes de dos tramos");
  const tramoPorTramo = bytesOf(sinTope.text);
  assert.ok(tramoPorTramo > 9216, `el caso: tramo por tramo, la lista sola pesa ${tramoPorTramo}, más que la capacidad de Claude Code`);
  // Las capacidades salen del aviso medido, no de un número fijo: las rutas del aviso son absolutas y pesan según la máquina.
  // Con un byte menos que esa lista, el aviso cabe, entrega la hoja, que sola cabía, y no pierde ninguna ley: o la entrega o la pide.
  const capacidad = tramoPorTramo - 1;
  const cabe = await reopenContext({ root, entries, capacityBytes: capacidad });
  assert.ok(bytesOf(cabe.text) <= capacidad, `el aviso pesa ${bytesOf(cabe.text)} y la capacidad es ${capacidad}`);
  assert.ok(cabe.text.includes(META), "la hoja se entrega");
  const entregadasEnteras = largas.filter((ley) => cabe.payload.deliver.includes(`Renglón 70 de «${ley}»`));
  assert.equal(cabe.payload.require.length, 2 * (24 - entregadasEnteras.length), "cada ley que no se entrega sigue exigida, tramo por tramo");
  for (const ley of largas) assert.ok(entregadasEnteras.includes(ley) || cabe.text.includes(`sección de criterio «lore/largas.md#${ley}»`), ley);
  assert.doesNotMatch(cabe.text, /que este aviso no alcanza a nombrar/, "y no hizo falta acortar la lista");
  // Sin nada entregado (como en un host sin medir que tuviera tope): la lista cabe juntando los tramos de cada ley en una línea.
  const nada = (opciones) => buildReopen({ ...opciones, capacityBytes: 0 });
  const junta = await reopenContext({ root, entries, capacityBytes: capacidad, build: nada });
  assert.ok(bytesOf(junta.text) <= capacidad);
  assert.equal(junta.payload.require.length, 49);
  for (const ley of largas) assert.equal(junta.text.split(`sección de criterio «lore/largas.md#${ley}»`).length, 2, `${ley} sale en una sola línea`);
  const [, uno, dos] = junta.payload.require;
  assert.ok(junta.text.includes(`(líneas ${uno.startLine} a ${dos.endLine}, en 2 lecturas: ${uno.startLine} a ${uno.endLine}; ${dos.startLine} a ${dos.endLine}): sección de criterio «lore/largas.md#Ley larga 01»`), junta.text.slice(0, 900));
  assert.doesNotMatch(junta.text, /que este aviso no alcanza a nombrar/);
  // Con menos lugar todavía, nombra las que caben y cuenta el resto; lo exigido no pierde nada.
  const menos = bytesOf(junta.text) - 1;
  const chico = await reopenContext({ root, entries, capacityBytes: menos, build: nada });
  assert.ok(bytesOf(chico.text) <= menos, `el aviso pesa ${bytesOf(chico.text)} y la capacidad es ${menos}`);
  assert.equal(chico.payload.require.length, 49);
  const cuenta = /^- y (\d+) lecturas más que este aviso no alcanza a nombrar: son de las secciones que la hoja declara bajo «Criterio»\. Léelas también\.$/m.exec(chico.text);
  assert.ok(cuenta, chico.text);
  const nombradas = (chico.text.match(/^- .*\(líneas \d+ a \d+[,)].*$/gm) ?? []).reduce((suma, linea) => suma + Number(/en (\d+) lecturas/.exec(linea)?.[1] ?? 1), 0);
  assert.equal(nombradas + Number(cuenta[1]), 49, "las nombradas más las contadas son todas");
  assert.ok(chico.text.includes(`${barra(sheetPath(root, id))} (líneas`), "la hoja, que va primero, queda nombrada");
});

// Al compactar, el hook guarda lo que su aviso pidió leer: los pedidos que dejó esta corrida se borran al terminar.
const pedidosAntes = new Set((() => { try { return readdirSync(REOPEN_DIR); } catch { return []; } })());
test.after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  rmSync(tmp, { recursive: true, force: true });
  try { for (const name of readdirSync(REOPEN_DIR)) if (name.startsWith("pedido-") && !pedidosAntes.has(name)) rmSync(join(REOPEN_DIR, name), { force: true }); } catch { /* no hubo carpeta */ }
});
