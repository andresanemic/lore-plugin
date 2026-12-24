import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { SESSION_DIR, answerChatAsks, approvedCodes, claimAnnounce, confirmWriteAsked, endWriteGrants, namesChatAsk, noteApprovalAsked, noteChatAsk, noteWriteAsked, readReceipt, snapshot, takeApprovalAsked, writeAskedAt, writeGranted, writeReceipt } from "../hooks/lore-state.mjs";
import { classifyWrite, asksOf, grantsOf, pendingWrites, loreQuestions } from "../hooks/lore-guard.mjs";
import { formatNeighbours, watchNeighbours } from "../hooks/protected-files.mjs";
import { SHELL_WRITE_FORMS } from "../hooks/shell-words.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const hook = join(repo, "hooks", "codex-guard.mjs");
const receipt = ".lore-mycelium";
const roots = [];
const sessionIdsByCwd = new Map();

function tree(files = { "lore/principios.md": "# Principios\n" }) {
  const dir = mkdtempSync(join(tmpdir(), "codex-lore-"));
  roots.push(dir);
  for (const [rel, body] of Object.entries(files)) write(dir, rel, body);
  return dir;
}

function write(dir, rel, body) {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

function run(cwd, event, payload = {}) {
  const sessionId = payload.session_id ?? sessionIdsByCwd.get(cwd) ?? `probe-${randomUUID()}`;
  sessionIdsByCwd.set(cwd, sessionId);
  const input = {
    cwd,
    hook_event_name: { session_start: "SessionStart", stop: "Stop" }[event] ?? "PostToolUse",
    session_id: sessionId,
    transcript_path: join(cwd, "transcript.jsonl"),
    model: "probe-model",
    permission_mode: "never",
  };
  if (event === "post_tool_use") {
    Object.assign(input, {
      turn_id: "probe-turn",
      tool_name: "exec_command",
      tool_input: {},
      tool_response: {},
      tool_use_id: "probe-tool",
    });
  }
  Object.assign(input, payload);
  return execFileSync("node", [hook, event], {
    input: JSON.stringify(input), encoding: "utf8",
  });
}

function injected(stdout, event = "PostToolUse") {
  assert.notEqual(stdout.trim(), "");
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.hookSpecificOutput.hookEventName, event);
  return parsed.hookSpecificOutput.additionalContext;
}

// PreToolUse sin SessionStart previo: id fresco, sin raíz registrada, la jurisdicción cae al cwd.
function freshSession() {
  return `pre-${process.pid}-${Math.random().toString(36).slice(2)}`;
}

function preWrite(cwd, target, sessionId = freshSession()) {
  return execFileSync("node", [hook, "pre_tool_use"], {
    input: JSON.stringify({
      cwd,
      hook_event_name: "PreToolUse",
      session_id: sessionId,
      turn_id: "probe-turn",
      tool_name: "apply_patch",
      tool_input: { command: `*** Begin Patch\n*** Update File: ${target}\n@@\n-old\n+new\n*** End Patch` },
      tool_use_id: "probe-tool",
      permission_mode: "never",
    }),
    encoding: "utf8",
  });
}

function claudePreWrite(cwd, target, sessionId = freshSession()) {
  return execFileSync("node", [hook, "pre_tool_use"], {
    input: JSON.stringify({
      cwd,
      hook_event_name: "PreToolUse",
      session_id: sessionId,
      tool_name: "Edit",
      tool_input: {
        file_path: target,
        old_string: "old",
        new_string: "new",
      },
      tool_use_id: "probe-tool",
      permission_mode: "bypassPermissions",
    }),
    encoding: "utf8",
  });
}

function preMove(cwd, source, target, sessionId = freshSession()) {
  return execFileSync("node", [hook, "pre_tool_use"], {
    input: JSON.stringify({
      cwd,
      hook_event_name: "PreToolUse",
      session_id: sessionId,
      turn_id: "probe-turn",
      tool_name: "apply_patch",
      tool_input: { command: `*** Begin Patch\n*** Update File: ${source}\n*** Move to: ${target}\n@@\n-old\n+new\n*** End Patch` },
      tool_use_id: "probe-tool",
      permission_mode: "never",
    }),
    encoding: "utf8",
  });
}


// RC7: la guardia identifica y anota una escritura en otro árbol, pero no decide. La decisión
// es del permiso nativo del host (allow, ask o deny), que ya recoge lo que la persona concedió.
// 2.5.2: delegar al host es callar. La guardia no decide (ni deny ni ask) y tampoco avisa: una
// escritura permitida no es un fallo, y el `systemMessage` de PreToolUse se pinta en rojo en
// Claude Code móvil. La constancia queda en el log de desconocidos, no en pantalla.
function delega(salida, _ruta) {
  assert.equal(salida, "", "la guardia no decide ni avisa: delega en el permiso del host");
}

/** El aviso nombra el proyecto y el archivo dentro de él: «…investigacion-cientifica… lore/metodo.md». */
function nombraRuta(texto, ruta) {
  const partes = ruta.replaceAll("\\", "/").split("/"), at = partes.findLastIndex((parte) => parte === "lore" || parte === "canon");
  if (at < 1) return texto.includes(ruta);
  return texto.includes(partes[at - 1]) && texto.includes(partes.slice(at).join("/"));
}
/** Codex: la guardia niega y le pide al agente que pregunte en el chat, con la ruta y el dueño. */
function espera(salida, ruta) {
  assert.notEqual(salida, "", `no frenó ${ruta}`);
  const { permissionDecision, permissionDecisionReason } = JSON.parse(salida).hookSpecificOutput;
  assert.equal(permissionDecision, "deny"); assert.ok(nombraRuta(permissionDecisionReason, ruta), permissionDecisionReason); assert.match(permissionDecisionReason, /se le pide por el chat[\s\S]*responde «sí \d{4}»/);
}

/** Claude Code: escribir en el Lore de otro árbol abre la pregunta del host, con la ruta y el dueño. */
function pregunta(salida, ruta) {
  assert.notEqual(salida, "", `no preguntó por ${ruta}`);
  const { permissionDecision, permissionDecisionReason } = JSON.parse(salida).hookSpecificOutput;
  assert.equal(permissionDecision, "ask"); assert.ok(nombraRuta(permissionDecisionReason, ruta), permissionDecisionReason);
}

test("PreToolUse permite el scratchpad de la sesión aunque esté fuera del árbol", () => {
  const own = tree();
  const scratch = join(tmpdir(), "claude", "sesion-probe", "scratchpad", "borrador.md");
  assert.equal(preWrite(own, scratch), "");
  assert.equal(claudePreWrite(own, scratch), "");
});

test("escribir en el Lore de un árbol federado pregunta en Claude Code; en Codex, que no deja preguntar, espera el sí del chat", () => {
  const hive = mkdtempSync(join(tmpdir(), "lore-hive-"));
  roots.push(hive);
  const own = join(hive, "bots", "proyectos", "bot-probe");
  const federated = join(hive, "investigacion-cientifica");
  const stranger = join(hive, "otro-arbol");
  for (const dir of [own, federated, stranger]) mkdirSync(dir, { recursive: true });
  write(own, "lore/principios.md", "# Propio\n");
  write(own, "lore/enrutamiento.md",
    "# Enrutamiento\n\n| Proyecto | Cuándo | Dónde vive su Lore |\n|---|---|---|\n| Investigación Científica | evidencia | `investigacion-cientifica` |\n");
  write(federated, "lore/metodo.md", "# Método\n");
  write(stranger, "lore/principios.md", "# Ajeno\n");

  espera(preWrite(own, join(federated, "lore", "metodo.md")), join(federated, "lore", "metodo.md"));
  pregunta(claudePreWrite(own, join(federated, "lore", "metodo.md")), join(federated, "lore", "metodo.md"));
  espera(preWrite(own, join(stranger, "lore", "principios.md")), join(stranger, "lore", "principios.md"));
});

test("la jurisdicción se ancla en la raíz donde abrió la sesión, no en el cwd que deriva", () => {
  const hive = mkdtempSync(join(tmpdir(), "lore-hive-"));
  roots.push(hive);
  const own = join(hive, "agentes", "vendedor");
  const other = join(hive, "agentes", "cliente");
  for (const dir of [own, other]) mkdirSync(dir, { recursive: true });
  write(own, "lore/principios.md", "# Propio\n");
  write(other, "lore/principios.md", "# Ajeno\n");
  const sessionId = `drift-${randomUUID()}`;

  assert.equal(run(own, "session_start", { session_id: sessionId }), "");
  // el cwd derivó al árbol ajeno; el propio sigue siendo «este proyecto» y el ajeno, otro
  const enPropio = preWrite(other, join(own, "lore", "principios.md"), sessionId), enAjeno = preWrite(other, join(other, "lore", "principios.md"), sessionId);
  espera(enPropio, join(own, "lore", "principios.md")); assert.match(enPropio, /guardar criterio en el Lore de «/); assert.doesNotMatch(enPropio, /otro proyecto/);
  espera(enAjeno, join(other, "lore", "principios.md")); assert.match(enAjeno, /Lore de otro proyecto/); assert.doesNotMatch(enAjeno, /este proyecto/);
});

// 2026-09-25, bot-lus-lore: Claude Code re-dispara SessionStart al compactar (source "compact")
// con el cwd ya derivado; la raíz registrada no puede sobrescribirse con ese cwd.
test("una compactación con el cwd derivado no re-ancla la jurisdicción", () => {
  const hive = mkdtempSync(join(tmpdir(), "lore-hive-"));
  roots.push(hive);
  const own = join(hive, "bots", "bot-probe");
  const drifted = join(hive, "plugins", "kit", "skills", "una-skill");
  for (const dir of [own, drifted]) mkdirSync(dir, { recursive: true });
  write(own, "lore/principios.md", "# Propio\n");
  write(drifted, "lore/principios.md", "# Ajeno\n");
  const sessionId = `compact-${randomUUID()}`;

  assert.equal(run(own, "session_start", { session_id: sessionId, source: "startup" }), "");
  run(drifted, "session_start", { session_id: sessionId, source: "compact" });
  const enPropio = claudePreWrite(drifted, join(own, "lore", "principios.md"), sessionId), enAjeno = claudePreWrite(own, join(drifted, "lore", "principios.md"), sessionId);
  assert.match(enPropio, /guardar criterio en el Lore de «/); assert.doesNotMatch(enPropio, /otro proyecto/);
  pregunta(enAjeno, join(drifted, "lore", "principios.md")); assert.match(enAjeno, /Lore de otro proyecto/);
});

test("el aviso de una escritura en otro árbol no manda a un lugar inexistente ni pide abstenerse", () => {
  const own = tree();
  // R16: el aviso nombra la ruta escrita; no manda a intercambio/ ni dice «propón el cambio al dueño».
  const otherTree = mkdtempSync(join(tmpdir(), "lore-fuera-"));
  roots.push(otherTree);
  mkdirSync(join(otherTree, "lore"), { recursive: true });
  const outside = join(otherTree, "x.md");
  delega(claudePreWrite(own, outside), outside);
  // Sin aviso no hay nada que mande a un lugar inexistente ni pida abstenerse.
  assert.equal(claudePreWrite(own, outside), "");
});

test.after(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

test("SessionStart establishes a silent baseline before the first tool", () => {
  const dir = tree();
  assert.equal(run(dir, "session_start"), "");
  assert.equal(existsSync(join(dir, receipt)), true);
  assert.equal(JSON.parse(readFileSync(join(dir, receipt), "utf8")).version, 2);
});

test("SessionStart is silent even when the receipt was already stale from before", () => {
  const dir = tree();
  writeFileSync(join(dir, receipt),
    `${JSON.stringify({ version: 2, digest: "0".repeat(64), alwaysOnBytes: 0, sweepType: "structural" })}\n`);
  assert.equal(run(dir, "session_start"), "");
  // no evalúa en el arranque: no reescribe el recibo desfasado
  assert.equal(JSON.parse(readFileSync(join(dir, receipt), "utf8")).digest, "0".repeat(64));
});

test("SessionStart red path fires once on a federated bot with undeclared load", () => {
  const dir = tree({
    "CLAUDE.md": "<!-- lore:always-on -->\n- `canon/`\n<!-- /lore:always-on -->\n",
    "lore/enrutamiento.md": "# routing\n",
  });
  const out = run(dir, "session_start");
  assert.equal(out.trim().split("\n").length, 1);
  assert.match(out, /mycelium federated/);
});

test("SessionStart stays silent on a federated bot with full declaration", () => {
  const dir = tree({
    "CLAUDE.md": "<!-- lore:always-on -->\n- `canon/`\n- `lore/enrutamiento.md`\n- `FASES.md`\n- el triplete de cada árbol hermano entra siempre que la tarea los enrute; son hermanos, no ancestros, el host no lo inyecta.\n<!-- /lore:always-on -->\n",
    "lore/enrutamiento.md": "# routing\n",
  });
  assert.equal(run(dir, "session_start"), "");
});

test("un contrato que apunta a otro se sigue: al abrir y en las dos entradas de mycelium federated", () => {
  const regla = "<!-- lore:always-on -->\n- `canon/`\n- `lore/enrutamiento.md`\n- `FASES.md`\n- el triplete de cada árbol hermano entra siempre que la tarea los enrute; son hermanos, no ancestros, el host no lo inyecta.\n<!-- /lore:always-on -->\n";
  const dir = tree({ "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": regla, "lore/enrutamiento.md": "# routing\n" }), sin = tree({ "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "# nada\n", "lore/enrutamiento.md": "# routing\n" });
  assert.equal(run(dir, "session_start"), ""); assert.match(run(sin, "session_start"), /mycelium federated/);
  for (const cli of ["lore-cli.mjs", "lore-plugin.mjs"]) {
    const mira = (raiz) => spawnSync(process.execPath, [join(repo, "scripts", cli), "mycelium", "federated", "--tree", raiz], { encoding: "utf8" });
    assert.match(mira(dir).stdout, /AGENTS\.md: federated load declares/, cli); assert.equal(mira(dir).status, 0, cli);
    assert.equal(mira(sin).status, 1, cli); assert.match(mira(sin).stdout, /AGENTS\.md does not declare/, cli);
  }
});

test("la orden que da un presupuesto agotado existe y lo repone, aunque antes se anotara un barrido estructural", () => {
  for (const cli of ["lore-cli.mjs", "lore-plugin.mjs"]) {
    const dir = tree(), corre = (...args) => spawnSync(process.execPath, [join(repo, "scripts", cli), "mycelium", ...args], { encoding: "utf8" }), anuncia = () => corre("announce", "--tree", dir);
    corre("receipt", "--tree", dir, "--accept-always-on"); for (let i = 0; i < 3; i += 1) assert.equal(anuncia().status, 0, cli);
    const agotado = anuncia(); assert.equal(agotado.status, 1, cli);
    const args = [.../mycelium (receipt .*?)(?:\.?`|$)/m.exec(agotado.stdout + agotado.stderr)[1].matchAll(/"([^"]*)"|(\S+)/g)].map(([, a, b]) => a ?? b);
    assert.equal(corre(...args).status, 0, args.join(" ")); assert.equal(anuncia().status, 1, "el mismo Lore no lo repone");
    write(dir, "lore/principios.md", "# Cambió\n"); corre("receipt", "--tree", dir, "--accept-always-on"); assert.equal(anuncia().status, 1, "uno estructural no lo repone");
    assert.equal(corre(...args).status, 0); assert.equal(anuncia().status, 0, cli);
    const mal = corre("receipt", "--tree", dir, "--full"); assert.equal(mal.status, 2); assert.match(mal.stderr, /Unknown option for mycelium: --full/);
  }
});

test("SessionStart stays silent on a packaged bot with the rule and no canon", () => {
  const dir = tree({
    "CLAUDE.md": "<!-- lore:always-on -->\n- `lore/enrutamiento.md`\n- `FASES.md`\n- árboles hermanos: el triplete entra siempre que la tarea los enrute, no son ancestros, el host no los inyecta.\n<!-- /lore:always-on -->\n",
    "lore/enrutamiento.md": "# routing\n",
  });
  assert.equal(run(dir, "session_start"), "");
});

test("a receipt stale from before the session stays silent until an in-session change", () => {
  const dir = tree();
  writeFileSync(join(dir, receipt),
    `${JSON.stringify({ version: 2, digest: "0".repeat(64), alwaysOnBytes: 0, sweepType: "structural" })}\n`);
  run(dir, "session_start");
  assert.equal(run(dir, "post_tool_use"), "");
  write(dir, "lore/principios.md", "# Principios\n\n## Nueva\n");
  assert.match(injected(run(dir, "post_tool_use")), /cambios siguen conectados al trabajo que deben guiar/i);
});

test("el recibo que nace al abrir la sesión, o al ver un cambio sin recibo, es de arranque y no reparte anuncio", () => {
  const dir = tree(); run(dir, "session_start");
  assert.equal(JSON.parse(readFileSync(join(dir, receipt), "utf8")).sweepType, "bootstrap");
  assert.deepEqual([claimAnnounce(dir).granted, claimAnnounce(dir).reason], [false, "no-sweep"]);
  rmSync(join(dir, receipt)); write(dir, "lore/principios.md", "# Cambio\n"); injected(run(dir, "post_tool_use")); assert.equal(readReceipt(dir).sweepType, "bootstrap");
});

test("abrir otra sesión no degrada un recibo de barrido", () => { const dir = tree(); writeReceipt(dir, { ...snapshot(dir), sweepType: "full" }); run(dir, "session_start"); assert.equal(readReceipt(dir).sweepType, "full"); });

// --- el cierre del turno: la vía de Claude Code -------------------------------
const cierre = (dir, mas) => { const salida = run(dir, "stop", mas); return salida === "" ? null : JSON.parse(salida); };
const escrita = () => { const dir = tree(); run(dir, "session_start"); write(dir, "lore/principios.md", "# Cambio\n"); return dir; };

test("con la carga de Claude Code, Lore escrito sin registrar bloquea el cierre del turno, una vez por estado y sin tocar el recibo", () => {
  const dir = escrita(); assert.equal(run(dir, "post_tool_use", { turn_id: undefined }), ""); const antes = readFileSync(join(dir, receipt), "utf8");
  const primero = cierre(dir); assert.equal(primero.decision, "block"); assert.match(primero.reason, /mycelium receipt/);
  assert.equal(cierre(dir), null); assert.equal(readFileSync(join(dir, receipt), "utf8"), antes);
  write(dir, "lore/principios.md", "# Otro cambio\n"); assert.equal(cierre(dir).decision, "block");
});

test("si se borró todo el Lore propio, el cierre lo dice una vez; en un proyecto que nunca tuvo, no dice nada", () => {
  const dir = tree(); run(dir, "session_start"); rmSync(join(dir, "lore"), { recursive: true });
  const dicho = cierre(dir); assert.match(dicho.reason, /tenía Lore y ahora no queda ningún archivo/); assert.equal(cierre(dir), null);
  const sin = mkdtempSync(join(tmpdir(), "sin-lore-")); run(sin, "session_start"); assert.equal(cierre(sin), null);
});
test("si no puede dejar la marca de que ya lo dijo, el cierre no bloquea: lo repetiría en cada turno", () => {
  const dir = escrita(), marcas = () => new Set(readdirSync(SESSION_DIR).filter((n) => n.endsWith(".dicho"))), habia = marcas();
  assert.equal(cierre(dir).decision, "block"); const marca = join(SESSION_DIR, [...marcas()].find((n) => !habia.has(n)));
  // Un enlace a una carpeta que no existe: la marca no está, y tampoco se puede escribir.
  rmSync(marca); symlinkSync(join(dir, "no-existe", "tampoco"), marca, "junction"); try { assert.equal(cierre(dir), null); } finally { rmSync(marca, { force: true }); }
});

test("con el recibo al día, con el Lore vuelto a como estaba o sin base de sesión, el cierre no bloquea", () => {
  const dir = escrita(); writeReceipt(dir, snapshot(dir)); assert.equal(cierre(dir), null);
  const vuelto = escrita(); write(vuelto, "lore/principios.md", "# Principios\n"); assert.equal(cierre(vuelto), null);
  const sinBase = tree(); write(sinBase, "lore/principios.md", "# Cambio\n"); assert.equal(cierre(sinBase), null); assert.equal(existsSync(join(sinBase, receipt)), false);
});

test("con el recibo borrado a mitad de sesión también bloquea, y no lo escribe", () => { const dir = escrita(); rmSync(join(dir, receipt)); assert.equal(cierre(dir).decision, "block"); assert.equal(existsSync(join(dir, receipt)), false); });

test("con el agente ya devuelto en ese turno no bloquea ni gasta su vez", () => { const dir = escrita(); assert.equal(cierre(dir, { stop_hook_active: true }), null); assert.equal(cierre(dir).decision, "block"); });

test("compactar entre la escritura y el cierre no borra la deuda; reanudar vuelve a fijar la base", () => {
  const dir = escrita(); run(dir, "session_start", { source: "compact" }); assert.equal(cierre(dir).decision, "block");
  const otro = escrita(); run(otro, "session_start", { source: "resume" }); assert.equal(cierre(otro), null);
});

test("en Codex, una intervención ya entregada tras la herramienta no se repite al cerrar el turno", () => { const dir = escrita(); injected(run(dir, "post_tool_use")); assert.equal(cierre(dir), null); });

test("el crecimiento de lo que se carga siempre también se dice al cerrar el turno", () => {
  const dir = tree({ "CLAUDE.md": "<!-- lore:always-on -->\n- `lore/criterio.md`\n<!-- /lore:always-on -->\n", "lore/criterio.md": "x".repeat(1_000) });
  run(dir, "session_start"); write(dir, "lore/criterio.md", "x".repeat(10_000)); assert.match(cierre(dir).reason, /1,0 KB a 10,0 KB.*a la persona/s);
});

test("clean PostToolUse stays silent", () => {
  const dir = tree();
  run(dir, "session_start");
  assert.equal(run(dir, "post_tool_use"), "");
});

test("a Lore change injects one plain action before close", () => {
  const dir = tree();
  run(dir, "session_start");
  write(dir, "lore/principios.md", "# Principios\n\n## Nueva\n");
  const context = injected(run(dir, "post_tool_use"));
  assert.match(context, /Mensaje del hook, no del usuario/);
  assert.doesNotMatch(context, /no le informes|En silencio/i); assert.match(context, /mycelium receipt/);
  assert.match(context, /cambios siguen conectados al trabajo que deben guiar/i);
  assert.doesNotMatch(context, /save-to-lore|transmute-lore|junction/i);
});

test("an always-on expansion injects only the approval needed", () => {
  const dir = tree({
    "CLAUDE.md": "<!-- lore:always-on -->\n<!-- /lore:always-on -->\n",
    "lore/criterio.md": "x".repeat(9_000),
  });
  run(dir, "session_start");
  write(dir, "CLAUDE.md",
    "<!-- lore:always-on -->\n- `lore/criterio.md`\n<!-- /lore:always-on -->\n");
  const context = injected(run(dir, "post_tool_use"));
  assert.doesNotMatch(context, /trabajo que deben guiar/i);
  assert.match(context, /9,0 KB/);
  assert.match(context, /aprobación/i);
});

test("both pending conditions share one injection", () => {
  const dir = tree({
    "CLAUDE.md": "<!-- lore:always-on -->\n- `lore/criterio.md`\n<!-- /lore:always-on -->\n",
    "lore/criterio.md": "x".repeat(29_855),
  });
  run(dir, "session_start");
  write(dir, "lore/criterio.md", "x".repeat(68_608));
  const stdout = run(dir, "post_tool_use");
  const context = injected(stdout);
  assert.equal(stdout.trim().split("\n").length, 1);
  assert.match(context, /cambios siguen conectados al trabajo que deben guiar/i);
  assert.match(context, /29,9 KB.*68,6 KB.*130%/s);
});

test("phase state changes do not inject Lore work", () => {
  const dir = tree({
    "lore/principios.md": "# Principios\n",
    "FASES.md": "# Estado. NO es Lore.\n",
  });
  run(dir, "session_start");
  write(dir, "FASES.md", "# Estado. NO es Lore.\n\n- avance\n");
  assert.equal(run(dir, "post_tool_use"), "");
});

test("a Claude-shaped PostToolUse payload is ignored", () => {
  const dir = tree();
  run(dir, "session_start");
  write(dir, "lore/principios.md", "# Cambio\n");
  assert.equal(run(dir, "post_tool_use", { turn_id: undefined }), "");
});

test("invalid input fails open", () => {
  assert.equal(execFileSync("node", [hook, "post_tool_use"], {
    input: "{", encoding: "utf8",
  }), "");
});

test("session_start en árbol vacío abre en silencio (fail open)", () => {
  const dir = mkdtempSync(join(tmpdir(), "codex-lore-empty-"));
  roots.push(dir);
  assert.equal(run(dir, "session_start"), "");
});

test("post_tool_use sin baseline la fija sin intervenir (fail open)", () => {
  const dir = tree();
  assert.equal(run(dir, "post_tool_use"), "");
});

test("recibo ausente tras abrir la sesión conserva la comparación contra el baseline", () => {
  const clean = tree();
  run(clean, "session_start");
  rmSync(join(clean, receipt));
  assert.equal(run(clean, "post_tool_use"), "", "una sesión limpia sigue en silencio");

  const changed = tree();
  run(changed, "session_start");
  rmSync(join(changed, receipt));
  write(changed, "lore/principios.md", "# Principios\n\nCambio posterior a la apertura.\n");
  assert.match(injected(run(changed, "post_tool_use")), /cambios siguen conectados al trabajo que deben guiar/i);
});

test("payload de más de 1 MiB falla abierto sin salida ruidosa", () => {
  const dir = tree();
  run(dir, "session_start");
  write(dir, "lore/principios.md", "# Principios\n\nCambio posterior.\n");
  const payload = JSON.stringify({
    cwd: dir,
    session_id: "probe-session",
    turn_id: "probe-turn",
    tool_name: "exec_command",
    tool_input: {},
    tool_response: {},
    tool_use_id: "probe-tool",
    padding: "x".repeat(1_048_577),
  });

  assert.ok(Buffer.byteLength(payload) > 1_048_576);
  assert.equal(execFileSync("node", [hook, "post_tool_use"], { input: payload, encoding: "utf8" }), "");
});

test("PreToolUse permite el árbol propio y el intercambio hermano, y frena el canon ajeno hasta el sí de la persona", () => {
  const hive = mkdtempSync(join(tmpdir(), "lore-hive-"));
  roots.push(hive);
  const own = join(hive, "agentes", "vendedor");
  const other = join(hive, "agentes", "cliente");
  const exchange = join(hive, "intercambio");
  for (const dir of [own, other, exchange]) mkdirSync(dir, { recursive: true });
  write(own, "lore/principios.md", "# Propio\n");

  assert.equal(preWrite(own, join(own, "notas.md")), "");
  assert.equal(preWrite(own, join(exchange, "mensaje.md")), "");

  espera(preWrite(own, join(other, "canon", "frontera.md")), join(other, "canon", "frontera.md"));
  delega(preMove(own, join(own, "nota.md"), join(other, "nota.md")), join(other, "nota.md"));
  pregunta(claudePreWrite(own, join(other, "canon", "frontera.md")), join(other, "canon", "frontera.md"));
});

// --- H1-04: escribir en el Lore de otro proyecto -----------------------------------

function colmena() {
  const hive = mkdtempSync(join(tmpdir(), "lore-ajeno-")); roots.push(hive);
  const own = join(hive, "mío"), otro = join(hive, "otro árbol"), tercero = join(hive, "tercero");
  for (const dir of [own, otro, tercero]) write(dir, "lore/principios.md", "# P\n");
  return { own, otro, tercero, destino: join(otro, "lore", "principios.md") };
}
/** El hook como lo llama Claude Code. */
const evento = (nombre, cwd, carga) => execFileSync("node", [hook, nombre], { input: JSON.stringify({ cwd, session_id: "s", tool_use_id: "u1", ...carga }), encoding: "utf8" });
const shell = (cwd, command, tool_name = "Bash", mas = {}) => evento("pre_tool_use", cwd, { session_id: freshSession(), tool_name, tool_input: { command }, ...mas });

test("una edición sobre el Lore o el canon de otro árbol pregunta; en otro lugar de ese árbol solo se anota", () => {
  const { own, otro, destino } = colmena();
  pregunta(claudePreWrite(own, destino), destino); pregunta(claudePreWrite(own, join(otro, "canon", "nuevo.md")), join(otro, "canon", "nuevo.md"));
  delega(claudePreWrite(own, join(otro, "notas", "x.md"))); delega(claudePreWrite(own, join(own, "notas", "x.md")));
});

// [familia, herramienta, comando que escribe en lo ajeno, control de la misma familia que no]
const FAMILIAS = (d) => [
  ["redirect", "Bash", `echo x > "${d}"`, "echo x > nota.md"], ["redirect", "Bash", `echo x>>"${d}"`, `cat "${d}" >> nota.md`],
  ["tee", "Bash", `echo x | tee -a "${d}"`, `tee nota.md < "${d}"`], ["cp", "Bash", `cp nota.md "${d}"`, `cp "${d}" nota.md`],
  ["mv", "Bash", `mv nota.md "${d}"`, "mv nota.md otra.md"], ["mv", "Bash", `mv "${d}" nota.md`, "mv otra.md nota.md"],
  ["sed-i", "Bash", `sed -i s/a/b/ "${d}"`, `sed s/a/b/ "${d}"`], ["rm", "Bash", `rm -f "${d}"`, "rm -f nota.md"],
  ["unlink", "Bash", `unlink "${d}"`, "unlink nota.md"], ["gitrm", "Bash", `git rm -q "${d}"`, `git rm --cached "${d}"`], ["gitmv", "Bash", `git mv "${d}" otra.md`, `git log -- "${d}"`], ["truncate", "Bash", `truncate -s 0 "${d}"`, `truncate -r "${d}" nota.md`],
  ["Clear-Content", "PowerShell", `Clear-Content "${d}"`, "Clear-Content nota.md"], ["Rename-Item", "PowerShell", `Rename-Item "${d}" otra.md`, "Rename-Item nota.md -NewName otra.md"],
  ["Tee-Object", "PowerShell", `"x" | Tee-Object -FilePath "${d}"`, `Get-Content "${d}" | Tee-Object -Variable v`],
  ["Set-Content", "PowerShell", `Set-Content -Path "${d}" -Value x`, "Set-Content -Path nota.md -Value x"], ["Set-Content", "PowerShell", `Set-Content -Value x -LiteralPath "${d}"`, `Set-Content nota.md "${d}"`],
  ["Add-Content", "PowerShell", `Add-Content "${d}" x`, "Add-Content nota.md x"], ["Out-File", "PowerShell", `"x" | Out-File "${d}"`, '"x" | Out-File nota.md'],
  ["Out-File", "PowerShell", `"x" | Out-File -FilePath "${d}" -Append`, `Get-Content "${d}" | Out-File -FilePath nota.md`], ["Copy-Item", "PowerShell", `Copy-Item nota.md -Destination "${d}"`, `Copy-Item "${d}" -Destination nota.md`],
  ["Move-Item", "PowerShell", `Move-Item nota.md "${d}"`, "Move-Item nota.md otra.md"], ["Move-Item", "PowerShell", `Move-Item -LiteralPath "${d}" -Destination nota.md`, "Move-Item -LiteralPath otra.md -Destination nota.md"],
  ["New-Item", "PowerShell", `New-Item -ItemType File -Path "${d}" -Force`, "New-Item -ItemType File -Path nota.md"], ["Remove-Item", "PowerShell", `Remove-Item -LiteralPath "${d}"`, "Remove-Item nota.md"],
];
test("cada familia de escritura por terminal pregunta sobre el Lore ajeno, y su control no", () => {
  const { own, otro, destino } = colmena();
  for (const [familia, herramienta, escribe, control] of FAMILIAS(destino)) { pregunta(shell(own, escribe, herramienta), destino); assert.equal(shell(own, control, herramienta), "", `${familia}: ${control}`); }
  for (const command of [`cat "${destino}"`, `grep Pista "${destino}"`, `git -C "${otro}" log --oneline`, `ls "${otro}/lore" 2>/dev/null`]) assert.equal(shell(own, command), "", command);
  assert.deepEqual([...new Set(FAMILIAS("x").map(([familia]) => familia))].sort(), SHELL_WRITE_FORMS.map(({ id }) => id).sort());
});

test("un comando compuesto se mira tramo por tramo: los cd, los intérpretes anidados y lo que es solo texto", () => {
  const { own, otro, destino } = colmena();
  for (const command of [`cat "${destino}" && echo x >> "${destino}"`, `cd "${otro}" && echo x > lore/principios.md`, `cd "${otro}/lore"; sed -i.bak s/a/b/ principios.md`, `bash -c 'rm "${destino}"'`, `X=1 sudo rm "${destino}"`]) pregunta(shell(own, command), destino);
  pregunta(shell(own, `rm -rf "${otro}"`), otro); pregunta(shell(own, "rm -rf .."), dirname(own)); assert.equal(shell(own, "cp nota.md .."), "", "dejar un archivo al lado no toca a los vecinos");
  for (const command of [`cat "${destino}"; echo x > nota.md`, `echo "cp nota.md ${destino}"`, `echo "> ${destino}"`, `cat > nota.md <<'FIN'\nrm "${destino}"\necho x > "${destino}"\nFIN`, `cd "$OTRO" && echo x > lore/principios.md`]) assert.equal(shell(own, command), "", command);
});

test("en Windows, las rutas de Git Bash y las invertidas llegan al mismo archivo", { skip: process.platform !== "win32" }, () => {
  const { own, destino } = colmena(); const bash = destino.replace(/^([A-Za-z]):/, (_, c) => `/${c.toLowerCase()}`).replaceAll("\\", "/");
  pregunta(shell(own, `echo x > "${bash}"`), destino); pregunta(shell(own, `Set-Content ${JSON.stringify(destino.replaceAll("\\", "/"))} x`, "PowerShell"), destino);
});

test("el sí de la persona vale para ese proyecto hasta que termina el turno; preguntar no alcanza", () => {
  const { own, otro, tercero, destino } = colmena(); const session_id = `turno-${randomUUID()}`;
  const escribe = (path, id, mas = {}) => evento("pre_tool_use", own, { session_id, tool_use_id: id, tool_name: "Edit", tool_input: { file_path: path }, ...mas });
  pregunta(escribe(destino, "a"), destino);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_100);                              // la persona dijo que no: se vuelve a preguntar
  pregunta(escribe(destino, "b"), destino);
  evento("post_tool_use", own, { session_id, tool_use_id: "b", tool_name: "Edit", tool_input: {} });  // esta sí se ejecutó
  assert.equal(escribe(join(otro, "lore", "nuevo.md"), "c"), ""); assert.equal(shell(own, `echo x >> "${destino}"`, "Bash", { session_id }), "");
  pregunta(shell(own, `rm "${destino}"`, "Bash", { session_id }), destino);                          // borrar se pregunta aparte
  pregunta(escribe(join(tercero, "lore", "x.md"), "d"), tercero);
  pregunta(escribe(destino, "e", { agent_id: "ayudante" }), destino);
  evento("stop", own, { session_id }); pregunta(escribe(destino, "f"), destino);
});

test("el Lore del área madre es propio también cuando la carpeta se llama projects", () => {
  const area = tree(), own = join(area, "projects", "uno"); write(own, "lore/index.md", "# i\n");
  assert.equal(classifyWrite(own, join(area, "lore", "principios.md")), "own");
});

test("hooks.json lleva a la guardia los comandos de terminal que pueden tocar un Lore, y a los demás no les arranca node", () => {
  const grupo = JSON.parse(readFileSync(join(repo, "hooks", "hooks.json"), "utf8")).hooks.PreToolUse.find(({ matcher, hooks }) => matcher.includes("PowerShell") && hooks[0].command.includes("codex-guard.mjs"));
  assert.deepEqual(grupo.matcher.split("|"), ["Bash", "PowerShell", "exec_command"]);
  const { own, otro, destino } = colmena();
  const correr = (command, orden = grupo.hooks[0].command) => execFileSync("bash", ["-c", orden], { input: `${JSON.stringify({ session_id: freshSession(), cwd: own, tool_name: "Bash", tool_input: { command } })}\n`, encoding: "utf8", env: { ...process.env, CLAUDE_PLUGIN_ROOT: repo.replaceAll("\\", "/") } });
  assert.match(correr(`echo x > "${destino}"`), /"ask"/); assert.match(correr(`rm -rf "${otro}"`), /"ask"/);
  const arranca = grupo.hooks[0].command.replace(/node "[^"]+" pre_tool_use/, "echo arrancó"); 
  for (const [, , escribe] of FAMILIAS(destino)) assert.match(correr(escribe, arranca), /arrancó/, escribe);
  assert.match(correr(`ls\nrm -rf "${otro}"`, arranca), /arrancó/);
  for (const command of ["npm test", "cat lore/principios.md", "grep -rn Pista lore canon", "echo x > nota.md", "git commit -m 'confirm warm'"]) assert.equal(correr(command, arranca), "", command);
});

// --- H4-24 y H1-07: la aprobación del recibo la pide el host --------------------------

const CLI = join(repo, "scripts", "lore-cli.mjs");
const recibo = (dir) => execFileSync("node", [CLI, "mycelium", "receipt", "--tree", dir, "--accept-always-on"], { encoding: "utf8" });
const crecer = (dir, bytes) => write(dir, "lore/principios.md", `${readFileSync(join(dir, "lore", "principios.md"), "utf8")}${"x".repeat(bytes)}\n`);
const siempreActivo = () => { const dir = tree({ "lore/principios.md": "# P\n", "CLAUDE.md": "<!-- lore:always-on -->\n- `lore/principios.md`\n<!-- /lore:always-on -->\n" }); recibo(dir); return dir; };

test("registrar un crecimiento de 8 KiB o más pregunta, y solo entonces el recibo dice que se preguntó", () => {
  const dir = siempreActivo(); crecer(dir, 9_000);
  const orden = `node "${CLI}" mycelium receipt --tree "${dir}" --accept-always-on`, salida = JSON.parse(shell(dir, orden)).hookSpecificOutput;
  assert.equal(salida.permissionDecision, "ask"); assert.match(salida.permissionDecisionReason, /0\.\d KB a \d+\.\d KB/);
  assert.match(recibo(dir), /the host asked the person/); assert.equal(readReceipt(dir).approval, "asked");
  recibo(dir); assert.equal(readReceipt(dir).approval, "asked", "la aprobación es del estado, no de la corrida");
  crecer(dir, 9_000); assert.match(recibo(dir), /no one approved/); assert.equal(readReceipt(dir).approval, "none");
  crecer(dir, 9_000); const s = snapshot(dir); assert.match(shell(dir, `cd "${dir}" && lore-plugin mycelium receipt --accept-always-on`), /"ask"/); assert.equal(takeApprovalAsked(dir, s.digest), true);
});
test("sin crecimiento material, sin la bandera, o citado en un texto no hay pregunta ni constancia", () => {
  const dir = siempreActivo(), orden = `node "${CLI}" mycelium receipt --tree "${dir}" --accept-always-on`;
  write(dir, "lore/principios.md", "# P\ncambio\n"); assert.equal(shell(dir, orden), ""); recibo(dir); assert.equal(readReceipt(dir).approval, "none");
  crecer(dir, 9_000);
  for (const command of [`node "${CLI}" mycelium receipt --tree "${dir}"`, 'echo "lore-plugin mycelium receipt --accept-always-on"', 'grep -r "mycelium receipt --accept-always-on" docs', "echo lore-plugin mycelium receipt --accept-always-on"]) assert.equal(shell(dir, command), "", command);
  recibo(dir); assert.equal(readReceipt(dir).approval, "none");
});
// Codex no deja preguntar: el kit niega con un número y solo un mensaje de la persona que diga sí con él lo habilita.
const enCodex = () => { const session_id = `cx-${randomUUID()}`; return { session_id, dice: (own, prompt) => evento("turn_start", own, { session_id, turn_id: "t", prompt }) }; };
const numero = (salida) => { const { permissionDecision, permissionDecisionReason } = JSON.parse(salida).hookSpecificOutput; assert.equal(permissionDecision, "deny"); const [, code] = /«sí (\d{4})»/.exec(permissionDecisionReason) ?? []; assert.ok(code, permissionDecisionReason); return code; };
test("en Codex, escribir en el Lore de otro proyecto espera el sí de la persona en el chat, y vale solo por ese turno", () => {
  const { own, destino, tercero } = colmena(), { session_id, dice } = enCodex(), usa = (path = destino, mas = {}) => evento("pre_tool_use", own, { session_id, turn_id: "t", tool_use_id: "c", tool_name: "Edit", tool_input: { file_path: path }, ...mas });
  const code = numero(usa()); assert.equal(numero(usa()), code, "la misma pregunta conserva su número");
  const otro = String(Number(code) === 9999 ? 1000 : Number(code) + 1);
  for (const mensaje of ["sí", code, `no ${code}`, `sí, pero no ${code}`, `sí ${otro}`, `sí ${code}0`, `el agente dice sí ${code}`, `sigue\n${code}`]) { dice(own, mensaje); assert.equal(numero(usa()), code, mensaje); }
  dice(own, `dale, me parece\nSí, ${code}.`); assert.equal(usa(), ""); assert.equal(usa(), "", "vale para todo el turno");
  assert.ok(tercero); dice(own, "sigue"); assert.notEqual(numero(usa()), code, "el número se gasta");
  const ayudante = JSON.parse(usa(destino, { agent_id: "ayu" })).hookSpecificOutput; assert.equal(ayudante.permissionDecision, "deny"); assert.match(ayudante.permissionDecisionReason, /dilo en tu informe/); assert.doesNotMatch(ayudante.permissionDecisionReason, /«sí \d{4}»/);
});
test("aprueba la línea que solo dice sí y el número; la que duda, pregunta, cancela o cita, no", () => {
  const { own, destino } = colmena(), { session_id, dice } = enCodex(), usa = () => evento("pre_tool_use", own, { session_id, turn_id: "t", tool_use_id: "c", tool_name: "Edit", tool_input: { file_path: destino } });
  for (const mensaje of ["Sí, cancela el N", "si N es para borrar, mejor espera", "yes? what is N", "¿sí N?", "Sí, vi el N. Explícame primero", "sí, rechazo N", "> sí N", "sí a lo del deck; el N lo vemos mañana", "sí N\nno, espera", "sí N\nespera un poco", "sí N\nwait", "cancela eso\nsí N", "mejor no\nsí N", "sí N\npero primero muéstrame el texto", "sí N\naunque espera a que lo lea", "sí N\n¿o qué pasa si no?", "El agente dice:\nsí N\n¿qué es eso?", "sí N 👎", "sí N 🤔", "sí N, no", "no sí N", "Sí, el N ya está listo", "si N está bien, dale", "Si el N ya está, perfecto", `sí N${" ".repeat(400)}`]) {
    const code = numero(usa()); dice(own, mensaje.replace("N", code)); assert.equal(numero(usa()), code, mensaje);
  }
  for (const mensaje of ["sí N", "Sí, N.", "SI N", "yes N", "«sí N»", "**sí N**", "- sí N", "N sí", "dale, sí N", "sí N, gracias", "sí, apruebo el N".replace("sí, ", ""), "ok\nsí N", "sí N 👍", "sí\nN", "sí a los dos: N", "está bien, sí N", "de acuerdo. Sí N", "sí N, hazlo", "claro que sí N", "sí N muchas gracias", "sí al N"]) {
    const code = numero(usa()); dice(own, mensaje.replace("N", code)); assert.equal(usa(), "", mensaje); dice(own, "sigue");
  }
});
test("un sí que llega desde la terminal del agente no es de la persona, aunque venga entero y con su número", () => {
  const { own, destino } = colmena(), { session_id, dice } = enCodex(), usa = () => evento("pre_tool_use", own, { session_id, turn_id: "t", tool_use_id: "c", tool_name: "Edit", tool_input: { file_path: destino } }), code = numero(usa());
  execFileSync("node", [hook, "turn_start"], { input: JSON.stringify({ cwd: own, session_id, turn_id: "t", prompt: `sí ${code}` }), encoding: "utf8", env: { ...process.env, CODEX_TOOL_CALL_ID: "exec-1" } });
  assert.equal(numero(usa()), code); dice(own, `sí ${code}`); assert.equal(usa(), "");
  // Ese mensaje sí abre un turno: el permiso que la persona dio para el anterior se termina.
  execFileSync("node", [hook, "turn_start"], { input: JSON.stringify({ cwd: own, session_id, turn_id: "t2", prompt: "sigue" }), encoding: "utf8", env: { ...process.env, CODEX_TOOL_CALL_ID: "exec-2" } }); assert.notEqual(usa(), "");
});
test("la pregunta dice que se borra o se mueve cuando eso es lo que pasa", () => {
  const dir = tree({ "CLAUDE.md": "# C\n", "lore/index.md": "# I\n", "lore/principios.md": "# P\n" }), motivo = (tool_name, tool_input) => JSON.parse(evento("pre_tool_use", dir, { session_id: freshSession(), tool_name, tool_input })).hookSpecificOutput.permissionDecisionReason;
  for (const command of ["rm -rf lore", "rm lore/principios.md", "mv lore/principios.md fuera.md"]) assert.match(motivo("Bash", { command }), /¿borrar o mover criterio en el Lore de «/, command);
  assert.match(motivo("PowerShell", { command: "Remove-Item lore/principios.md" }), /¿borrar o mover criterio/);
  assert.match(motivo("Bash", { command: "echo rmdir > lore/a.md" }), /¿guardar criterio/); assert.match(motivo("Write", { file_path: join(dir, "lore", "a.md") }), /¿guardar criterio/);
});
test("se pregunta por lo que se quita, archivo por archivo, y no por cómo está escrito el comando", () => {
  const dir = tree({ "CLAUDE.md": "# C\n", "borrador.md": "x\n", "lore/index.md": "# I\n", "lore/principios.md": "# P\n" }), motivo = (tool_name, tool_input) => JSON.parse(evento("pre_tool_use", dir, { session_id: freshSession(), tool_name, tool_input })).hookSpecificOutput.permissionDecisionReason;
  for (const command of ["/bin/rm lore/principios.md", "X=1 rm lore/principios.md", "time rm lore/principios.md", "if true; then rm lore/principios.md; fi", "> lore/principios.md", "> 'lore/principios.md' 2>/dev/null", "true > lore/principios.md", "cp /dev/null lore/principios.md", "truncate -s 0 lore/principios.md", "rm borrador.md lore/principios.md", "git rm -q lore/principios.md", "git mv lore/principios.md fuera.md", "printf x >> lore/index.md && git rm -q lore/principios.md"]) assert.match(motivo("Bash", { command }), /borrar o mover criterio/, command);
  for (const command of ["Get-ChildItem lore | Remove-Item", "Rename-Item lore/principios.md otro.md", "Rename-Item -NewName otro.md lore/principios.md", "Move-Item -Force:$true lore/principios.md fuera.md", "Clear-Content -Confirm:$false lore/principios.md", "$null > lore/principios.md", "Clear-Content lore/principios.md"]) assert.match(motivo("PowerShell", { command }), /borrar o mover criterio/, command);
  for (const command of ["cp borrador.md lore/nuevo.md && rm borrador.md", "mv borrador.md lore/nuevo.md", "cat > lore/nuevo.md <<'FIN'\nrm lore/viejo.md\nFIN"]) assert.match(motivo("Bash", { command }), /¿guardar criterio/, command);
  assert.match(motivo("Write", { file_path: join(dir, "lore", "principios.md"), content: "" }), /¿borrar o mover criterio/);
  const parche = (...lineas) => ({ command: ["*** Begin Patch", ...lineas, "*** End Patch"].join("\n") });
  assert.match(motivo("apply_patch", parche("*** Delete File: lore/principios.md")), /¿borrar o mover/); assert.match(motivo("apply_patch", parche("*** Update File: lore/principios.md", "*** Move to: fuera.md")), /¿borrar o mover/);
  assert.match(motivo("apply_patch", parche("*** Delete File: borrador.md", "*** Update File: lore/principios.md")), /¿guardar criterio/);
});
test("un sí a guardar no alcanza para borrar; un sí a borrar alcanza para guardar", () => {
  const dir = tree({ "CLAUDE.md": "# C\n", "lore/index.md": "# I\n", "lore/principios.md": "# P\n" });
  const sesion = () => { const session_id = freshSession(); let n = 0; return (tool_name, tool_input, dice = true) => { const tool_use_id = `u${n += 1}`, salida = evento("pre_tool_use", dir, { session_id, tool_name, tool_input, tool_use_id }); if (dice) evento("post_tool_use", dir, { session_id, tool_name, tool_input, tool_use_id }); return salida; }; };
  const edita = ["Edit", { file_path: join(dir, "lore", "principios.md") }], borra = ["Bash", { command: "rm -rf lore" }];
  let usa = sesion(); assert.match(usa(...edita), /para guardar/); assert.equal(usa(...edita), ""); assert.match(usa(...borra), /borrar o mover/); assert.equal(usa(...borra), "");
  usa = sesion(); assert.match(usa(...borra), /borrar o mover/); assert.equal(usa(...edita), "");
  // Un no a borrar no toca el sí a guardar, ni hace preguntar otra vez por cada guardado.
  usa = sesion(); usa(...edita); assert.match(usa(...borra, false), /borrar o mover/); for (let i = 0; i < 3; i += 1) assert.equal(usa(...edita), "", `guardado ${i}`);
  usa = sesion(); assert.match(usa(...borra, false), /borrar o mover/); assert.match(usa(...edita), /para guardar/); assert.equal(usa(...edita), ""); assert.match(usa(...borra), /borrar o mover/);
});
// Con el programa entero son 64 combinaciones y tres minutos, y con tres pedidos seguidos, 1.728: así se corrieron el 2026-12-24, todas bien. Aquí van las piezas que decide el
// permiso, sin lanzar un proceso por paso, y con dos proyectos.
test("en cualquier orden de síes y noes, cada permiso se pregunta una vez y borrar no se calla nunca", () => {
  const A = "C:/a", B = "C:/b", pedidos = { guarda: [[A, 0]], borra: [[A, 1]], mezcla: [[A, 0], [A, 1]], ambos: [[A, 0], [B, 0]], borraAmbos: [[A, 1], [B, 1]], cruza: [[A, 1], [B, 0]] };
  const nombres = Object.keys(pedidos); let casos = 0;
  for (const uno of nombres) for (const dos of nombres) for (let bits = 0; bits < 4; bits += 1) {
    const sessionId = `orden-${randomUUID()}`, vale = new Set(); let now = Date.now(), n = 0;
    const pide = (que, si) => {
      now += 1_500; const items = pedidos[que].map(([owner, quita], i) => ({ owner, path: `${owner}/lore/${quita}${i}.md`, quita })), gone = items.filter(({ quita }) => quita).map(({ path }) => path), toolUseId = `u${n += 1}`;
      const faltan = pendingWrites(items, gone, (owner) => writeGranted({ sessionId, owner, now })), debe = items.filter(({ owner, quita }) => !vale.has(`${owner}${quita}`));
      assert.deepEqual(faltan.map(({ path }) => path), debe.map(({ path }) => path), `${uno} ${dos} ${bits} paso ${n} (${que})`);
      if (faltan.length === 0) return; noteWriteAsked({ sessionId, toolUseId, owners: asksOf(faltan), gives: grantsOf(faltan), now }); if (!si) return;
      confirmWriteAsked({ sessionId, toolUseId, now }); for (const { owner, quita } of debe) { vale.add(`${owner}0`); if (quita) vale.add(`${owner}1`); }
    };
    [uno, dos].forEach((que, i) => pide(que, Boolean(bits & (1 << i)))); for (const que of ["guarda", "guarda", "borra", "guarda"]) pide(que, true); casos += 1; endWriteGrants(sessionId);
  }
  assert.equal(casos, 144);
});
test("con dos proyectos y pedidos a la vez, un no deja en duda lo que nombraba de cada uno, y un sí a uno no aclara el otro", () => {
  const A = "C:/a", B = "C:/b", guardar = (owner) => ({ owner, path: `${owner}/lore/x.md` }), quitar = (owner) => ({ owner, path: `${owner}/lore/y.md`, away: true });
  for (const delNo of [[quitar(A), guardar(B)], [guardar(A), guardar(B)]]) {
    const sessionId = `duda-${randomUUID()}`; let now = Date.now(), n = 0;
    const pide = (items) => { const faltan = pendingWrites(items.map(({ owner, path }) => ({ owner, path })), items.filter(({ away }) => away).map(({ path }) => path), (owner) => writeGranted({ sessionId, owner, now })), toolUseId = `u${n += 1}`; if (faltan.length) noteWriteAsked({ sessionId, toolUseId, owners: asksOf(faltan), gives: grantsOf(faltan), now }); return { toolUseId, faltan: faltan.map(({ path }) => path) }; };
    // A la vez: sí a guardar en B, y no a lo que nombraba los dos.
    const si = pide([guardar(B)]); pide(delNo); now += 3_000; confirmWriteAsked({ sessionId, toolUseId: si.toolUseId, now });
    now += 1_500; const otro = pide([guardar(A)]); now += 100; confirmWriteAsked({ sessionId, toolUseId: otro.toolUseId, now });
    now += 1_500; assert.deepEqual(pide([guardar(B)]).faltan, [`${B}/lore/x.md`], "el no a B sigue en duda"); endWriteGrants(sessionId);
  }
});
test("tras un no a mover dentro del Lore, guardar se pregunta una sola vez, con el programa entero", () => {
  const dir = tree({ "CLAUDE.md": "# C\n", "lore/index.md": "# I\n", "lore/principios.md": "# P\n" }), session_id = freshSession(); let n = 0;
  const usa = (tool_name, tool_input, si = true) => { const carga = { session_id, tool_name, tool_input, tool_use_id: `u${n += 1}` }, salida = evento("pre_tool_use", dir, carga); if (si) evento("post_tool_use", dir, carga); return salida; }, edita = ["Edit", { file_path: join(dir, "lore", "principios.md") }];
  assert.match(usa("Bash", { command: "mv lore/principios.md lore/leyes.md" }, false), /borrar o mover/); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_050);
  assert.match(usa(...edita), /para guardar/); assert.equal(usa(...edita), ""); assert.equal(usa(...edita), "");
});
test("con varios proyectos, la pregunta dice de cuál es cada archivo", () => {
  const j = process.platform === "win32" ? "C:/j" : "/j"; // absoluta en cada sistema
  const [texto] = loreQuestions({ from: j, own: [{ owner: `${j}/uno`, path: `${j}/uno/lore/a.md` }, { owner: `${j}/dos`, path: `${j}/dos/lore/a.md`, away: true }], ownLasts: "hasta que termine este turno", foreignLasts: "" });
  assert.match(texto, /en «uno», lore\/a\.md; en «dos», lore\/a\.md\./); assert.match(texto, /Se quita: lore\/a\.md\.|Se quita: en «dos»/);
});
test("una carpeta llena de otra cosa no tapa al Lore que un comodín también alcanza", () => {
  const muchos = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`aaa/${i}.md`, "x"])), dir = tree({ "CLAUDE.md": "# C\n", "lore/index.md": "# I\n", ...muchos });
  assert.match(evento("pre_tool_use", dir, { session_id: freshSession(), tool_name: "Bash", tool_input: { command: "rm */*.md" } }), /¿borrar o mover criterio/);
});
test("con comodines la pregunta dice cuántos son, y no se calla porque los primeros no sean del Lore", () => {
  const doce = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`lore/tema-${String(i).padStart(2, "0")}.md`, "# T\n"])), dir = tree({ "CLAUDE.md": "# C\n", "lore/index.md": "# I\n", "lore/a1.png": "", "lore/a2.png": "", "lore/a3.png": "", ...doce });
  const motivo = (command) => JSON.parse(evento("pre_tool_use", dir, { session_id: freshSession(), tool_name: "Bash", tool_input: { command } })).hookSpecificOutput.permissionDecisionReason;
  assert.match(motivo("rm lore/tema-*.md"), /lore\/tema-00\.md, lore\/tema-01\.md, lore\/tema-02\.md y 9 más/); assert.match(motivo("rm lore/*"), /¿borrar o mover criterio/);
  mkdirSync(join(dir, "canon")); for (let i = 0; i < 12; i += 1) writeFileSync(join(dir, "canon", `c${String(i).padStart(2, "0")}.md`), "x"); assert.match(motivo("rm canon/*.md"), /¿borrar o mover criterio.* y 9 más/);
  // Los que llegan de otra carpeta también se cuentan todos.
  mkdirSync(join(dir, "borradores")); for (let i = 0; i < 12; i += 1) writeFileSync(join(dir, "borradores", `n${String(i).padStart(2, "0")}.md`), "x");
  assert.match(motivo("cp borradores/*.md lore/"), /¿guardar criterio.* y 9 más/);
});
test("si un pedido guarda uno y borra otro, la pregunta dice cuál se quita; y con el sí a guardar, borrar lo del vecino se informa", () => {
  const dir = tree({ "CLAUDE.md": "# C\n", "lore/index.md": "# I\n", "lore/principios.md": "# P\n" });
  const r = JSON.parse(evento("pre_tool_use", dir, { session_id: freshSession(), tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Update File: lore/index.md\n*** Delete File: lore/principios.md\n*** End Patch" } })).hookSpecificOutput.permissionDecisionReason;
  assert.match(r, /¿guardar y borrar o mover criterio/); assert.match(r, /Se quita: lore\/principios\.md\./);
});
test("en un Codex abierto desde la terminal de otro, la negación dice por qué el sí no se toma y no da un número", () => { for (const marca of ["CODEX_TOOL_CALL_ID", "CLAUDECODE", "OPENCODE_SESSION_ID"]) {
  const { own, destino } = colmena(), salida = execFileSync("node", [hook, "pre_tool_use"], { input: JSON.stringify({ cwd: own, session_id: `cx-${randomUUID()}`, turn_id: "t", tool_use_id: "c", tool_name: "Edit", tool_input: { file_path: destino } }), encoding: "utf8", env: { ...process.env, [marca]: "exec-1" } });
  const { permissionDecision, permissionDecisionReason } = JSON.parse(salida).hookSpecificOutput; assert.equal(permissionDecision, "deny"); assert.match(permissionDecisionReason, /desde la terminal de otro agente/); assert.doesNotMatch(permissionDecisionReason, /«sí \d{4}»/);
}});
test("git con -C o -c, mover hacia el Lore, el criterio en la raíz y la cuarta carpeta de un rm -rf también se preguntan", () => {
  const dir = tree({ "CLAUDE.md": "# C\n", "AAA.md": "x\n", "AAB.md": "x\n", "AAC.md": "x\n", "nota.md": "x\n", "principios.md": "# P\n", "lore/index.md": "# I\n", "lore/tema.md": "# T\n", "a/x": "", "b/x": "", "c/x": "", "z/CLAUDE.md": "# Z\n", "z/lore/index.md": "# I\n" });
  const sale = (command) => evento("pre_tool_use", dir, { session_id: freshSession(), tool_name: "Bash", tool_input: { command } });
  for (const [command, espera] of [[`git -C "${dir.replaceAll("\\", "/")}/lore" rm tema.md`, /borrar o mover/], ["git -c core.quotepath=off rm lore/tema.md", /borrar o mover/], ["git mv nota.md lore/nota.md", /guardar criterio/], ["rm AAA.md AAB.md AAC.md nota.md principios.md", /borrar o mover/], ["rm *.md", /principios\.md/], ["rm -rf a b c z", /borrar o mover/]]) assert.match(sale(command), espera, command);
  assert.equal(sale("rm -rf a b c"), "");
});
test("en PowerShell y entre comillas, el comodín de git rm llega a las carpetas de abajo: pregunta por el Lore y dice que se quita", () => {
  const dir = tree({ "CLAUDE.md": "# C\n", "suelto.md": "x\n", "lore/index.md": "# I\n", "lore/principios.md": "# P\n" }), sale = (tool_name, command) => evento("pre_tool_use", dir, { session_id: freshSession(), tool_name, tool_input: { command } });
  for (const [tool, command] of [["PowerShell", "git rm -q *.md"], ["Bash", "git rm -q '*.md'"]]) assert.match(sale(tool, command), /¿borrar o mover criterio/, command);
  assert.equal(sale("Bash", "git rm -q 'suelto.*'"), "");
});
test("borrar el Lore de un proyecto que vive dentro de un área se dice al cerrar, una vez", () => {
  const area = tree({ "CLAUDE.md": "# A\n", "lore/index.md": "# I\n", "proyectos/p/CLAUDE.md": "# P\n", "proyectos/p/lore/index.md": "# I\n" }), p = join(area, "proyectos", "p"), session_id = freshSession();
  evento("session_start", p, { session_id, source: "startup" }); rmSync(join(p, "lore"), { recursive: true });
  const cierre = () => evento("stop", p, { session_id }); assert.match(cierre(), /tenía Lore y ahora no queda ningún archivo/); assert.doesNotMatch(cierre(), /tenía Lore/);
});
test("un sí con muchos números se resuelve al instante", () => {
  for (const si of ["Sí 4821, me parece bien", "sí 4821, está bien", "sí 4821, de acuerdo", "sí 4821, listo", "adelante, sí 4821", "Sí, dale 4821", "sí claro 4821", "si\u0301 4821"]) assert.deepEqual(approvedCodes(si), ["4821"], si);
  for (const si of ["Si, el 4821. Gracias", "si al 4821, adelante"]) assert.deepEqual(approvedCodes(si), ["4821"], si);
  for (const no of ["sí pero 4821", "sí, pero no el 4821", "Si el 4821 está bien", "si el 4821 me parece bien", "sí, el 4821 ya está listo", "sí 4821 pero espera", "no 4821", "sí 4821 está", "sí 4821 listo no"]) assert.deepEqual(approvedCodes(no), [], no);
  const inicio = performance.now(); assert.deepEqual(approvedCodes(`sí ${Array.from({ length: 55 }, (_, i) => 1950 + i).join(" ")}`).length, 55); approvedCodes(`${"ala ".repeat(70)}4821`); assert.ok(performance.now() - inicio < 200);
});
test("un sí a los dos aprueba los dos números, y un número de más no aprueba lo que nadie preguntó", () => {
  const s = `cx-${randomUUID()}`, uno = noteChatAsk(s, { owners: ["C:/uno"], receipt: null }), dos = noteChatAsk(s, { owners: ["C:/dos"], receipt: null });
  answerChatAsks(s, `sí a los dos: ${uno}, ${dos}`); assert.notEqual(noteChatAsk(s, { owners: ["C:/uno"], receipt: null }), uno); assert.notEqual(noteChatAsk(s, { owners: ["C:/dos"], receipt: null }), dos);
});
test("pedir de nuevo el mismo permiso renueva su número, y un comando del agente que se lo contesta no corre", () => {
  const s = `cx-${randomUUID()}`, ask = { owners: ["C:/x"], receipt: null }, antes = Date.now() - 29 * 60_000;
  const code = noteChatAsk(s, ask, antes); assert.equal(noteChatAsk(s, ask), code); assert.equal(noteChatAsk(s, ask, Date.now() + 5 * 60_000), code);
  assert.equal(namesChatAsk(s, `sí ${code}`, Date.now() + 34 * 60_000), true); assert.equal(namesChatAsk(s, `sí ${code}`, Date.now() + 36 * 60_000), false, "a la media hora vence");
  const { own, destino } = colmena(), { session_id } = enCodex(), usa = (tool_name, tool_input) => evento("pre_tool_use", own, { session_id, turn_id: "t", tool_use_id: "c", tool_name, tool_input });
  const suyo = numero(usa("Edit", { file_path: destino }));
  assert.match(JSON.parse(usa("Bash", { command: `codex exec resume --last "sí ${suyo}"` })).hookSpecificOutput.permissionDecisionReason, /lo contesta la persona/);
  assert.equal(usa("Bash", { command: `git log -n ${suyo}` }), "");
});
test("lo que cuenta como guardar criterio en el Lore propio, y lo que no", () => {
  const dir = tree({ "CLAUDE.md": "# C\n", "lore/index.md": "# I\n", "lore/principios.md": "# P\n", "principios.md": "# P\n", "lore/img/a.png": "x", "proyectos/uno/CLAUDE.md": "# U\n", "proyectos/uno/lore/index.md": "# I\n", "vendor/lib/lore/a.md": "x\n", "bots/solo/CLAUDE.md": "# S\n", "bots/solo/canon/a.md": "# A\n" });
  const fuera = tree({ "z.md": "# Z\n" }); symlinkSync(join(dir, "lore"), join(dir, "atajo"), "junction"); symlinkSync(fuera, join(dir, "canon"), "junction");
  const usa = (tool_name, tool_input, cwd = dir) => evento("pre_tool_use", cwd, { session_id: freshSession(), tool_name, tool_input }), escribe = (path, cwd) => usa("Write", { file_path: join(dir, path) }, cwd);
  for (const path of ["lore/nueva.md", "lore/notas/a.md", "principios.md", "atajo/principios.md", "canon/z.md", "proyectos/dos/lore/index.md", "proyectos/uno/lore/a.md"]) assert.equal(JSON.parse(escribe(path)).hookSpecificOutput.permissionDecision, "ask", path);
  for (const path of ["lore/.obsidian/workspace.json", "lore/img/a.png", "lore/FASES.md", "vendor/lib/lore/a.md", "notas/a.md"]) assert.equal(escribe(path), "", path);
  // En Windows y macOS `LORE/` es la misma carpeta, también cuando todavía no existe.
  const vacio = tree({ "CLAUDE.md": "# C\n" }); assert.equal(JSON.parse(usa("Write", { file_path: join(vacio, "LORE", "a.md") }, vacio)).hookSpecificOutput.permissionDecision, "ask");
  for (const command of ["rm -rf lore", "rm -rf proyectos", "rm -rf proyectos/uno", "rm -rf bots/solo", "rm -rf bots"]) assert.equal(JSON.parse(usa("Bash", { command })).hookSpecificOutput.permissionDecision, "ask", command);
  assert.equal(usa("Bash", { command: "rm -rf vendor" }), "");
  assert.equal(JSON.parse(escribe("lore/x.md", join(dir, "proyectos", "uno"))).hookSpecificOutput.permissionDecision, "ask", "el Lore del área, desde un proyecto");
});
test("dos escrituras a la vez: el sí a una no aprueba la que la persona negó", () => {
  const dir = tree({ "CLAUDE.md": "# C\n", "lore/index.md": "# I\n" }), session_id = `par-${randomUUID()}`, usa = (nombre, tool_use_id, path = "lore/a.md") => evento(nombre, dir, { session_id, tool_use_id, tool_name: "Write", tool_input: { file_path: join(dir, path) } });
  usa("pre_tool_use", "a"); usa("pre_tool_use", "b", "lore/b.md"); usa("post_tool_use", "a");
  assert.equal(JSON.parse(usa("pre_tool_use", "c", "lore/b.md")).hookSpecificOutput.permissionDecision, "ask");
  usa("post_tool_use", "c", "lore/b.md");
  // El sí a la segunda tampoco resuelve la primera si salieron a la vez; si pasó un rato, la primera ya tuvo su respuesta.
  for (const [pausa, vale] of [[300, false], [60_000, true]]) {
    const sessionId = `par-${randomUUID()}`, now = Date.now(), pide = (toolUseId, at) => noteWriteAsked({ sessionId, toolUseId, owners: [dir], now: at });
    pide("a", now); pide("b", now + pausa); confirmWriteAsked({ sessionId, toolUseId: "b", now: now + pausa });
    assert.equal(writeGranted({ sessionId, owner: dir, now: now + pausa }), vale, `${pausa} ms`);
  }
});
test("una ruta relativa de apply_patch se lee desde la carpeta del turno", () => {
  const dir = tree({ "CLAUDE.md": "# C\n", "lore/index.md": "# I\n", "src/a.js": "1\n" });
  const usa = (cwd, path) => { const session_id = freshSession(); evento("session_start", dir, { session_id, source: "startup" }); return evento("pre_tool_use", join(dir, cwd), { session_id, turn_id: "t", tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n*** Add File: ${path}\n+x\n*** End Patch` } }); };
  for (const [cwd, path] of [["src", "../lore/a.md"], ["lore", "a.md"], [".", "lore/a.md"]]) numero(usa(cwd, path));
  assert.equal(usa("src", "a.md"), "");
});
test("el sí en el chat no pasa a otra sesión ni a otro proyecto, y lo aprobado no se cuenta al cerrar", () => {
  const { own, destino } = colmena(), a = enCodex(), b = enCodex(); write(own, "lore/enrutamiento.md", "| Proyecto | Dónde |\n|---|---|\n| Otro | `otro árbol` |\n"); recibo(own);
  const usa = ({ session_id }, nombre = "pre_tool_use") => evento(nombre, own, { session_id, turn_id: "t", tool_use_id: "c", tool_name: "Edit", tool_input: { file_path: destino } });
  evento("session_start", own, { session_id: a.session_id, source: "startup" });
  const code = numero(usa(a)); numero(usa(b)); b.dice(own, `sí ${code}`); numero(usa(b));
  a.dice(own, `sí ${code}`); usa(a, "post_tool_use"); assert.equal(usa(a), ""); writeFileSync(destino, "# aprobado\n"); usa(a, "post_tool_use");
  assert.equal(evento("stop", own, { session_id: a.session_id, turn_id: "t" }), "");
});
test("en Codex, el crecimiento del recibo espera el mismo sí, y solo entonces queda como aprobado", () => {
  const dir = siempreActivo(), { session_id, dice } = enCodex(), orden = `node "${CLI}" mycelium receipt --tree "${dir}" --accept-always-on`; crecer(dir, 9_000);
  const usa = () => shell(dir, orden, "Bash", { session_id, turn_id: "t" });
  const code = numero(usa()); recibo(dir); assert.equal(readReceipt(dir).approval, "none"); crecer(dir, 9_000);
  dice(dir, `sí ${code}`); const nuevo = numero(usa()); assert.notEqual(nuevo, code, "el sí era de otro estado");
  dice(dir, `sí ${nuevo}`); assert.equal(usa(), ""); recibo(dir); assert.equal(readReceipt(dir).approval, "asked");
});
test("la constancia vale una vez, para ese árbol y ese estado, y diez minutos", () => {
  const dir = siempreActivo(), otro = siempreActivo(), huella = snapshot(dir).digest;
  noteApprovalAsked(dir, huella); assert.equal(takeApprovalAsked(otro, huella), false); assert.equal(takeApprovalAsked(dir, "0".repeat(64)), false);
  assert.equal(takeApprovalAsked(dir, huella), true); assert.equal(takeApprovalAsked(dir, huella), false);
  noteApprovalAsked(dir, huella); assert.equal(takeApprovalAsked(dir, huella, { now: Date.now() + 11 * 60_000 }), false);
});

// --- Enmienda 4, punto 3: lo que ninguna forma conocida delata -----------------------------

function conVecino() {
  const { own, otro, tercero, destino } = colmena(); const session_id = `vecino-${randomUUID()}`;
  write(own, "lore/enrutamiento.md", "| Proyecto | Dónde |\n|---|---|\n| Otro | `otro árbol` |\n");
  evento("session_start", own, { session_id, source: "startup" });
  // El recibo al día: lo único que puede bloquear el cierre es el vecino.
  recibo(own);
  const tras = (tool_name = "Bash", mas = {}) => evento("post_tool_use", own, { session_id, tool_use_id: "otra", tool_name, tool_input: {}, ...mas });
  const cierra = (mas = {}) => evento("stop", own, { session_id, ...mas });
  return { own, otro, tercero, destino, session_id, tras, cierra };
}
const motivo = (salida) => { const { decision, reason } = JSON.parse(salida); assert.equal(decision, "block"); return reason; };

test("con un sí a guardar en el Lore vecino, borrar ahí por una vía que no se reconoce se dice al cerrar; guardar, no", () => {
  for (const [borra, dice] of [[true, /principios\.md \(borrado\)/], [false, null]]) {
    const v = conVecino(); v.tras(); const carga = { session_id: v.session_id, tool_name: "Edit", tool_input: { file_path: v.destino }, tool_use_id: "sí" };
    assert.notEqual(evento("pre_tool_use", v.own, carga), ""); writeFileSync(v.destino, "# con permiso\n"); evento("post_tool_use", v.own, carga);
    if (borra) rmSync(v.destino); else writeFileSync(v.destino, "# otra vez\n"); v.tras(); const fin = v.cierra(); if (dice) assert.match(motivo(fin), dice); else assert.equal(fin, "");
  }
});
test("un cambio en el Lore vecino que ninguna forma delató se nombra una vez al cerrar el turno", () => {
  const { own, otro, destino, session_id, tras, cierra } = conVecino();
  assert.equal(shell(own, `node -e "guion que escribe por dentro"`, "Bash", { session_id }), "");
  writeFileSync(destino, "# P\ncambiado por dentro\n"); write(otro, "lore/nuevo.md", "x"); assert.equal(tras(), "");
  const dicho = motivo(cierra()); assert.ok(dicho.includes(`${destino} (cambiado)`), dicho); assert.match(dicho, /nuevo\.md \(creado\)/); assert.match(dicho, /con el que este trabaja/); assert.match(dicho, /no lo deshagas sin que lo pida/);
  assert.equal(cierra(), "", "se dice una vez"); rmSync(destino); tras(); assert.match(motivo(cierra()), /principios\.md \(borrado\)/);
});
test("lo que escribe un comando que terminó con error también se ve, y mirar o tocar sin cambiar no cuenta", () => {
  const { destino, tras, cierra } = conVecino(); const igual = readFileSync(destino);
  writeFileSync(destino, igual); tras(); assert.equal(cierra(), "", "el mismo contenido no es un cambio");
  tras("Bash", { duration_ms: 5 }); writeFileSync(destino, "# otra\n"); /* sin post_tool_use */ tras("Read"); assert.match(motivo(cierra()), /cambiado/);
});
test("con la aprobación de la persona no se vuelve a decir, y en el turno siguiente vuelve a contar", () => {
  const { own, destino, session_id, tras, cierra } = conVecino();
  const carga = { session_id, tool_use_id: "si", tool_name: "Edit", tool_input: { file_path: destino } };
  pregunta(evento("pre_tool_use", own, carga), destino); writeFileSync(destino, "# aprobado\n"); evento("post_tool_use", own, carga); assert.equal(cierra(), "");
  writeFileSync(destino, "# sin aprobar\n"); tras(); assert.match(motivo(cierra()), /cambiado/);
});
test("lo que otro cambió entre dos turnos no se le cuenta a este; lo que cambió durante el comando, sí", async () => {
  const { destino, tras, cierra } = conVecino(); tras(); cierra();
  writeFileSync(destino, "# de otra sesión\n"); await new Promise((listo) => setTimeout(listo, 2_300)); tras("Bash", { duration_ms: 10 }); assert.equal(cierra(), "");
  writeFileSync(destino, "# durante\n"); tras("Bash", { duration_ms: 60_000 }); assert.match(motivo(cierra()), /cambiado/);
});
test("un árbol fuera del enrutamiento se mira desde que se intentó escribir en él, sin acusar lo que ya estaba", () => {
  const { own, tercero, session_id, tras, cierra } = conVecino(); const suyo = join(tercero, "lore", "principios.md"); tras();
  pregunta(shell(own, `rm "${suyo}"`, "Bash", { session_id }), suyo); assert.equal(cierra(), "");
  pregunta(shell(own, `rm "${suyo}"`, "Bash", { session_id }), suyo); rmSync(suyo); tras(); assert.match(motivo(cierra()), /borrado/);
});
test("si el host ya devolvió al agente, el aviso espera; con el Lore propio pendiente van los dos motivos juntos", () => {
  const { own, destino, tras, cierra } = conVecino();
  writeFileSync(destino, "# x\n"); tras(); assert.equal(cierra({ stop_hook_active: true }), "");
  write(own, "lore/principios.md", "# propio cambiado\n"); const dicho = motivo(cierra()); assert.match(dicho, /con el que este trabaja/); assert.match(dicho, /mycelium receipt/);
});

test("lo que otra sesión escribió antes de que este turno tocara algo no se le cuenta, ni al cerrar ni al pedir permiso", () => {
  const { own, otro, destino, session_id, tras, cierra } = conVecino(); tras(); cierra();
  writeFileSync(destino, "# de otra sesión\n"); assert.equal(cierra(), "", "un turno que solo conversa");
  const b = join(otro, "lore", "b.md"); writeFileSync(b, "de otra sesión\n");
  const carga = { session_id, tool_use_id: "si", tool_name: "Edit", tool_input: { file_path: destino } };
  pregunta(evento("pre_tool_use", own, carga), destino); writeFileSync(destino, "# aprobado\n"); evento("post_tool_use", own, carga); assert.equal(cierra(), "");
  // Después de la primera herramienta que escribe, todo lo que cambie sí cuenta.
  tras(); writeFileSync(b, "durante\n"); assert.match(motivo(cierra()), /b\.md \(cambiado\)/);
});
test("un turno interrumpido no deja ni permiso ni culpa para el siguiente, y lo que ya se había visto se dice igual", () => {
  const { own, otro, destino, session_id, tras, cierra } = conVecino();
  const pide = (id, mas = {}) => evento("pre_tool_use", own, { session_id, tool_use_id: id, tool_name: "Edit", tool_input: { file_path: destino }, ...mas });
  const acepta = (id, mas = {}) => evento("post_tool_use", own, { session_id, tool_use_id: id, tool_name: "Edit", tool_input: {}, ...mas });
  const empieza = () => assert.equal(evento("turn_start", own, { session_id, prompt: "sigue" }), "", "no le dice nada a nadie");
  pregunta(pide("1"), destino); acepta("1"); assert.equal(pide("2"), "", "el sí vale en su turno");
  pregunta(pide("3", { agent_id: "ayu" }), destino); acepta("3", { agent_id: "ayu" }); assert.equal(pide("4", { agent_id: "ayu" }), "");
  pregunta(pide("5", { agent_id: "otro" }), destino);
  empieza(); // la persona interrumpió: no hubo cierre
  acepta("5", { agent_id: "otro" }); for (const [id, mas] of [["6", {}], ["7", { agent_id: "ayu" }], ["8", { agent_id: "otro" }]]) pregunta(pide(id, mas), destino);
  tras(); writeFileSync(destino, "# sin aprobar\n"); tras(); empieza(); writeFileSync(join(otro, "lore", "b.md"), "de otra sesión\n");
  const dicho = motivo(cierra()); assert.match(dicho, /principios\.md/); assert.doesNotMatch(dicho, /b\.md/);
});
test("un mensaje que llega durante una escritura aprobada no la convierte en una sin aprobar, ni extiende el permiso", () => {
  const { own, destino, session_id, tras, cierra } = conVecino(); tras();
  const usa = (evt, id) => evento(evt, own, { session_id, tool_use_id: id, tool_name: "Edit", tool_input: { file_path: destino } });
  pregunta(usa("pre_tool_use", "1"), destino); evento("turn_start", own, { session_id, prompt: "ah, y otra cosa" }); writeFileSync(destino, "# aprobado\n"); usa("post_tool_use", "1");
  assert.equal(cierra(), "", "lo aprobado antes del mensaje sigue aprobado"); pregunta(usa("pre_tool_use", "2"), destino);
  tras(); writeFileSync(destino, "# sin aprobar\n"); tras(); assert.match(motivo(cierra()), /principios\.md/);
});
test("lo que otra sesión escribió o borró antes de este turno no se le atribuye, aunque sea justo antes de la primera herramienta", async () => {
  const { own, otro, destino, session_id, cierra } = conVecino(); write(otro, "lore/viejo.md", "# v\n");
  const tras = (duration_ms) => evento("post_tool_use", own, { session_id, tool_use_id: "z", tool_name: "Bash", tool_input: { command: "x" }, duration_ms });
  tras(1); cierra(); rmSync(join(otro, "lore", "viejo.md")); writeFileSync(destino, "# de otra sesión\n"); await new Promise((listo) => setTimeout(listo, 60));
  evento("turn_start", own, { session_id, prompt: "sigue" }); tras(1); assert.equal(cierra(), "");
  write(otro, "lore/otro.md", "# o\n"); evento("turn_start", own, { session_id, prompt: "sigue" }); tras(1); cierra(); evento("turn_start", own, { session_id, prompt: "sigue" });
  await new Promise((listo) => setTimeout(listo, 60)); rmSync(join(otro, "lore", "otro.md")); tras(1); assert.match(motivo(cierra()), /otro\.md \(borrado\)/);
});
test("Claude Code avisa a la guardia cuando empieza un turno y cuando una escritura termina con error; Codex no recibe un evento que no tiene", () => {
  const lee = (archivo) => JSON.parse(readFileSync(join(repo, "hooks", archivo), "utf8")).hooks, comun = lee("hooks.json"), claude = lee("claude-hooks.json");
  assert.deepEqual(comun.UserPromptSubmit.flatMap(({ hooks }) => hooks.map(({ command }) => command)), ['node "${CLAUDE_PLUGIN_ROOT}/hooks/codex-guard.mjs" turn_start']);
  assert.equal(comun.PostToolUseFailure, undefined); assert.deepEqual(Object.keys(claude), ["PostToolUseFailure"]);
  assert.match(claude.PostToolUseFailure[0].hooks[0].command, /codex-guard\.mjs" post_tool_use$/);
  for (const tool of ["Bash", "PowerShell", "Edit", "Write", "NotebookEdit"]) assert.ok(claude.PostToolUseFailure[0].matcher.split("|").includes(tool), tool);
  assert.equal(JSON.parse(readFileSync(join(repo, ".claude-plugin", "plugin.json"), "utf8")).hooks, "./hooks/claude-hooks.json");
});

test("un aviso del Lore vecino no nombra lo que quedó como estaba ni lo que no es criterio", () => {
  const { otro, destino, tras, cierra } = conVecino(); const antes = readFileSync(destino); tras();
  writeFileSync(join(otro, "lore", "nace.md"), "x"); writeFileSync(destino, "# otra\n"); tras(); rmSync(join(otro, "lore", "nace.md")); writeFileSync(destino, antes); tras();
  write(otro, "lore/.obsidian/workspace.json", "{}"); write(otro, "lore/.principios.md.swp", "x"); write(otro, "lore/Thumbs.db", "x"); tras(); assert.equal(cierra(), "");
  writeFileSync(destino, "# distinta\n"); tras(); writeFileSync(destino, "# más distinta\n"); tras(); assert.match(motivo(cierra()), /principios\.md \(cambiado\)/);
});
test("lo que la persona le aprobó a un ayudante no se le cuenta al principal que miró mientras tanto", () => {
  const { own, tercero, destino, session_id, tras, cierra } = conVecino(); tras(); const suyo = { session_id, agent_id: "ayu", tool_use_id: "si", tool_name: "Edit", tool_input: { file_path: destino } };
  pregunta(evento("pre_tool_use", own, suyo), destino); writeFileSync(destino, "# aprobado\n"); tras(); evento("post_tool_use", own, suyo); assert.equal(cierra(), "");
  pregunta(evento("pre_tool_use", own, { ...suyo, agent_id: undefined, tool_use_id: "no" }), destino); // el permiso del ayudante no es del principal
  assert.ok(tercero);
});
test("un vecino enrutado por un enlace es el mismo proyecto que por su ruta real", () => {
  const { own, otro, destino, session_id, tras, cierra } = conVecino(); symlinkSync(otro, join(own, "..", "atajo"), "junction");
  write(own, "lore/enrutamiento.md", "| Proyecto | Dónde |\n|---|---|\n| Otro | `atajo` |\n"); recibo(own); evento("session_start", own, { session_id, source: "startup" }); tras();
  const carga = { session_id, tool_use_id: "si", tool_name: "Edit", tool_input: { file_path: destino } };
  pregunta(evento("pre_tool_use", own, carga), destino); writeFileSync(destino, "# aprobado\n"); evento("post_tool_use", own, carga); assert.equal(cierra(), "");
});
test("con más archivos de los que se miran, el que no se alcanzó a ver no sale como borrado", () => {
  const dir = tree(), vecino = tree(); for (let i = 0; i < 6; i += 1) write(vecino, `lore/n${i}.md`, "x"); const s = randomUUID();
  const mira = () => watchNeighbours({ sessionId: s, root: dir, extra: [vecino], limit: 5 }); mira(); mira(); write(vecino, "lore/a.md", "x"); assert.deepEqual(mira().map(({ change }) => change), ["creado"]);
});
// RC2, R4: en un proyecto que el enrutamiento nombra, lo creado o cambiado se avisa sin acusar; la persona pudo aprobarlo en el chat.
test("lo que cambia en el Lore de un proyecto del enrutamiento se avisa sin decir que faltó la aprobación; un borrado sí lo dice", () => {
  const { destino, tras, cierra } = conVecino(); tras("Bash", { turn_id: "t" });
  writeFileSync(destino, "# x\n"); tras("Bash", { turn_id: "t" });
  const suave = motivo(cierra({ turn_id: "t" }));
  assert.match(suave, /cambió el Lore de un proyecto con el que este trabaja/); assert.match(suave, /Si la persona lo aprobó en esta conversación, sigue sin mencionarlo/);
  assert.doesNotMatch(suave, /sin pasar por la aprobación/); assert.match(suave, /no lo deshagas/);
});
test("un borrado en un proyecto del enrutamiento, junto a un cambio, lleva las dos partes", () => {
  const { otro, destino, tras, cierra } = conVecino(); tras("Bash", { turn_id: "t" });
  write(otro, "lore/nuevo.md", "# x\n"); rmSync(destino); tras("Bash", { turn_id: "t" });
  const dicho = motivo(cierra({ turn_id: "t" }));
  assert.match(dicho, /principios\.md \(borrado\)/); assert.match(dicho, /nuevo\.md \(creado\)/); assert.match(dicho, /sin pasar por la aprobación de la persona/); assert.match(dicho, /con el que este trabaja/);
});
test("en un proyecto que el enrutamiento no nombra, el aviso dice que faltó la aprobación", () => {
  const dir = tree(), vecino = tree(); write(vecino, "lore/a.md", "x"); const s = randomUUID();
  const mira = () => watchNeighbours({ sessionId: s, root: dir, extra: [vecino] }); mira(); write(vecino, "lore/a.md", "y");
  const cambios = mira(); assert.equal(cambios.length, 1); assert.match(formatNeighbours(cambios), /cambió el Lore de otro proyecto sin pasar por la aprobación de la persona/);
});
test("la constancia de la pregunta por el recibo no pasa al turno siguiente, npx también pregunta, y una sola pregunta nombra las dos cosas", () => {
  const { own, destino } = colmena(); write(own, "CLAUDE.md", "<!-- lore:always-on -->\n- `lore/principios.md`\n<!-- /lore:always-on -->\n"); recibo(own); crecer(own, 9_000);
  const session_id = `rec-${randomUUID()}`, orden = "npx -y lore-plugin mycelium receipt --accept-always-on";
  assert.match(shell(own, orden, "Bash", { session_id }), /"ask"/); evento("turn_start", own, { session_id }); assert.equal(takeApprovalAsked(own, snapshot(own).digest), false);
  const razon = JSON.parse(shell(own, `${orden} && rm "${destino}"`, "Bash", { session_id })).hookSpecificOutput.permissionDecisionReason;
  assert.match(razon, /¿Registrar ese tamaño/); assert.ok(nombraRuta(razon, destino), razon);
});
test("un sí vale para ese proyecto y no para el de adentro ni el de nombre parecido, caduca, y el cierre de un ayudante no toca lo de los demás", () => {
  const { own, otro } = colmena(), vecino = `${otro} 2`, dentro = join(otro, "proyectos", "p"); for (const dir of [vecino, dentro]) write(dir, "lore/principios.md", "# P\n");
  const sessionId = freshSession(), now = Date.now(), minuto = 60_000; const pide = (agentId, id) => { noteWriteAsked({ sessionId, agentId, toolUseId: id, owners: [otro], now }); confirmWriteAsked({ sessionId, agentId, toolUseId: id, now }); };
  pide(null, "a"); pide("ayu", "b"); const vale = (owner, agentId = null, at = now + minuto) => writeGranted({ sessionId, agentId, owner, now: at });
  assert.equal(vale(otro), true); for (const owner of [vecino, dentro, own]) assert.equal(vale(owner), false, owner);
  assert.equal(vale(otro, null, now + 31 * minuto), false); assert.equal(vale(otro, null, now - minuto), false);
  // El ayudante cierra por el hook, como en un turno.
  evento("stop", own, { session_id: sessionId, agent_id: "ayu" }); assert.equal(vale(otro, "ayu"), false); assert.equal(vale(otro), true);
  assert.notEqual(writeAskedAt({ sessionId, owner: otro, now: now + minuto }), null, "lo aprobado sigue contando como aprobado hasta que cierra el principal");
  endWriteGrants(sessionId); assert.equal(vale(otro), false); assert.equal(writeAskedAt({ sessionId, owner: otro, now: now + minuto }), null);
});
test("la mirada llega a las subcarpetas y a un vecino con muchos archivos", () => {
  const { otro, tras, cierra } = conVecino(); for (let i = 0; i < 60; i += 1) write(otro, `lore/m${String(i).padStart(2, "0")}.md`, "x"); write(otro, "lore/a/b/hondo.md", "x"); tras(); cierra();
  tras(); write(otro, "lore/zz-ultimo.md", "x"); write(otro, "lore/a/b/hondo.md", "distinto"); tras(); const dicho = motivo(cierra()); assert.match(dicho, /zz-ultimo\.md \(creado\)/); assert.match(dicho, /hondo\.md \(cambiado\)/);
});
test("cambiar a dónde lleva la carpeta lore enlazada de un vecino también se ve", () => {
  const { otro, tercero, tras, cierra } = conVecino(); const dir = join(otro, "lore"), igual = join(tercero, "copia"); write(igual, "principios.md", "# P\n");
  tras(); rmSync(dir, { recursive: true }); symlinkSync(join(tercero, "lore"), dir, "junction"); tras(); cierra(); tras(); assert.equal(cierra(), "");
  rmSync(dir); symlinkSync(igual, dir, "junction"); tras(); assert.ok(motivo(cierra()).includes(`${dir} (cambiado)`));
});
test("al reanudar, lo que otro escribió mientras tanto no se le cuenta a esta sesión; al compactar no se olvida", () => {
  const uno = conVecino(); uno.tras(); writeFileSync(uno.destino, "# x\n"); evento("session_start", uno.own, { session_id: uno.session_id, source: "resume" }); uno.tras(); assert.equal(uno.cierra(), "");
  const dos = conVecino(); dos.tras(); writeFileSync(dos.destino, "# x\n"); evento("session_start", dos.own, { session_id: dos.session_id, source: "compact" }); dos.tras(); assert.match(motivo(dos.cierra()), /principios\.md/);
});
test("el README dice en los dos idiomas cuánto dura de verdad un sí", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8"), s = `dura-${randomUUID()}`, desde = Date.now();
  noteWriteAsked({ sessionId: s, toolUseId: "a", owners: ["C:/x"], now: desde }); confirmWriteAsked({ sessionId: s, toolUseId: "a", now: desde });
  assert.deepEqual([29, 31].map((minutos) => writeGranted({ sessionId: s, owner: "C:/x", now: desde + minutos * 60_000 })), [true, false]);
  assert.match(readme, /One yes to save covers the turn, up to 30 minutes,/); assert.match(readme, /Un sí a guardar cubre el turno, hasta 30 minutos,/);
  assert.match(readme, /Un sí a guardar no alcanza para borrar o mover: eso se pregunta aparte\./); assert.match(readme, /A yes to save does not cover deleting or moving: that is asked separately\./);
  for (const [idioma, commit] of [["en", /approval covers the shown batch's writes\. A commit is made only when the person asks for it/], ["es", /la aprobación cubre las escrituras del lote mostrado\. El commit se hace solo si la persona lo pide/]]) assert.match(readFileSync(new URL(`../docs/REFERENCE_${idioma}.md`, import.meta.url), "utf8"), commit);
});
