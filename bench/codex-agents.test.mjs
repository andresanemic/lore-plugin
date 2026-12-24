// Los subagentes de Codex: el texto llega cifrado y el nombre dice de qué tarea es. Las formas son las vistas en Codex 0.179.0
// (operations/2026-12-11-rc1-2.6.2/construccion/sonda-codex).
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { operationsFileOf } from "../skills/vespi/core/operation-state.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deliveredAtStart } from "../hooks/task-bounds.mjs";
import { CODEX_CONTEXT_BYTES, agentTaskName, isSealed, taskOfAgentName } from "../hooks/codex-agents.mjs";
import { conOperacion, futuro, j, opcion, run, tareaRevisada } from "./operation-cli-fixture.mjs";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CIFRADO = "gAAAAABrLEcBc_4CARVS5t4ym4BCQRoeCk2LDvQqYPzdXgJqmUjHt_fVHMRQ9bSZMvnWOFlixemc0xF5lyfehlk5";
const AGENTE = "01a2a4f5-6045-7f93-93a1-15527f2df5c0", PADRE = "01a2a4f5-46d0-74f0-bfc0-f6555f58fee1";
const FUERA = join(homedir(), "lore-prueba-que-no-existe");
const declarados = JSON.parse(readFileSync(join(RAIZ, "hooks", "hooks.json"), "utf8")).hooks;

/** Los hooks que Codex corre para esa herramienta: su patrón tiene que calzar con el nombre entero. */
const guiones = (evento, herramienta) => declarados[evento].filter(({ matcher }) => !matcher || new RegExp(`^(?:${matcher})$`).test(herramienta)).flatMap(({ hooks }) => hooks.map(({ command }) => /hooks\/([\w-]+\.mjs)\\?"(?: (\S+?))?(?:;|$)/.exec(command)).filter(Boolean).map(([, archivo, arg]) => [archivo, arg]));

async function sesion(t, mas = {}) {
  const { root, id } = await conOperacion(t);
  const spec = { role: "worker", question: "Preparar", scope: "x", done_criterion: "presente", proof: "lectura", output: { path: "informe.md" }, timeoutMs: 600_000, nextCheckAt: futuro(), ...mas };
  const plan = run(["plan", ...opcion(root, id), "--json", j(spec)]); assert.equal(plan.code, 0, plan.out + plan.err);
  const carpeta = join(root, ".codex", "sessions"); mkdirSync(carpeta, { recursive: true });
  const padre = join(carpeta, `rollout-2026-12-23T19-11-07-${PADRE}.jsonl`), hijo = join(carpeta, `rollout-2026-12-23T19-11-14-${AGENTE}.jsonl`);
  writeFileSync(padre, `${j({ type: "session_meta", payload: { id: PADRE, source: "exec" } })}\n`);
  const base = { session_id: PADRE, turn_id: "turno-1", cwd: root };
  const corre = (evento, datos, herramienta = datos.tool_name) => guiones(evento, herramienta).map(([archivo, arg]) => {
    const r = spawnSync(process.execPath, [join(RAIZ, "hooks", archivo), ...(arg ? [arg] : [])], { encoding: "utf8", input: j({ hook_event_name: evento, ...base, ...datos }), env: { ...process.env, CLAUDE_PLUGIN_ROOT: RAIZ } });
    assert.equal(r.status, 0, r.stderr); return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
  }).filter(Boolean);
  const nace = (path) => writeFileSync(hijo, `${j({ type: "session_meta", payload: { id: AGENTE, source: { subagent: { thread_spawn: { parent_thread_id: PADRE, depth: 1, agent_path: path } } } } })}\n`);
  const lanza = (task_name, evento = "PreToolUse") => corre(evento, { transcript_path: padre, tool_name: "collaborationspawn_agent", tool_use_id: "call_1", tool_input: { task_name, message: CIFRADO }, ...(evento === "PostToolUse" ? { tool_response: j({ task_name: `/root/${task_name}` }) } : {}) });
  const empieza = () => corre("SubagentStart", { transcript_path: hijo, agent_id: AGENTE, agent_type: "default" }, "").map(({ additionalContext }) => additionalContext);
  const escribe = (path, transcript_path = hijo) => corre("PreToolUse", { transcript_path, agent_id: AGENTE, agent_type: "default", tool_name: "apply_patch", tool_use_id: "call_2", tool_input: { command: `*** Begin Patch\n*** Add File: ${path}\n+hola\n*** End Patch` } });
  return { root, id, padre, hijo, corre, nace, lanza, empieza, escribe, nombre: agentTaskName(id, "t1") };
}
const niega = (salida, motivo) => { assert.equal(salida.find(({ permissionDecision }) => permissionDecision)?.permissionDecision, "deny", j(salida)); assert.match(salida.map((s) => s.permissionDecisionReason ?? "").join("\n"), motivo); };

test("el nombre dice la tarea, y de vuelta", () => {
  assert.equal(agentTaskName("op-mxma2isq-0-d2051c93", "t12"), "op_mxma2isq_0_d2051c93_t12");
  for (const nombre of ["op_mxma2isq_0_d2051c93_t12", "op_mxma2isq_0_d2051c93_t12_v2", "/root/op_mxma2isq_0_d2051c93_t12"]) assert.deepEqual(taskOfAgentName(nombre), { operation: "op-mxma2isq-0-d2051c93", task: "t12" });
  for (const nombre of ["sonda", "t12", "/root", "", null, undefined, "op_x_t0"]) assert.equal(taskOfAgentName(nombre), null);
  assert.equal(isSealed(CIFRADO), true); for (const texto of ["Escribe hola", "gAAAAA corto", "@lore-task op-x t1 sha256:aa", null]) assert.equal(isSealed(texto), false);
});

test("con una operación abierta, un subagente sin el nombre de su tarea no sale; con él, sí", async (t) => {
  const { lanza, nombre } = await sesion(t);
  for (const otro of ["sonda", "t1", nombre.replace(/t1$/, "t9")]) niega(lanza(otro), /ayudante todavía no salió/);
  niega(lanza("sonda"), new RegExp(`el texto del encargo llega cifrado[^]*task_name "${nombre}"`));
  assert.deepEqual(lanza(nombre), []); assert.deepEqual(lanza(`${nombre}_v2`), []);
});

test("sin operación abierta no se niega nada", async (t) => {
  const { root, id, lanza } = await sesion(t);
  assert.equal(run(["cancel", ...opcion(root, id), "--json", j({ by: "Persona", words: "cancélala" })]).code, 0);
  assert.deepEqual(lanza("sonda"), []);
});

test("donde los hooks no viven junto a la CLI, la orden de retirar usa la entrada local; una ruta con «$» va sin que la terminal la toque", async (t) => {
  const raiz = process.platform === "win32" ? "C:" : ""; // absoluta en cada sistema
  const { cancelOrder } = await import("../hooks/codex-agents.mjs"), dir = mkdtempSync(join(tmpdir(), "suelto-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "plugin")); writeFileSync(join(dir, "plugin", "codex-agents.mjs"), readFileSync(new URL("../hooks/codex-agents.mjs", import.meta.url), "utf8"));
  const suelta = (await import(pathToFileURL(join(dir, "plugin", "codex-agents.mjs")).href)).cancelOrder({ root: `${raiz}/x`, id: "op-1", taskId: "t1", reason: "r" });
  assert.match(suelta, /\.lore-plugin\/entry\/opencode\/scripts\/lore-cli\.mjs" operation cancel --root "(?:C:)?\/x"/); assert.match(cancelOrder({ root: `${raiz}/a$b`, id: "op-1", taskId: "t1", reason: "r" }), /--root '(?:C:)?\/a\$b'/);
});
test("un encargo que Codex recortaría no se lanza, y dice cuánto pesa", async (t) => {
  const { lanza, nombre } = await sesion(t, { question: "a".repeat(CODEX_CONTEXT_BYTES) });
  niega(lanza(nombre), /el encargo de t1 pesa 1\d{4} bytes y Codex recorta/);
});

test("escribirle a un subagente que no es de una tarea lanzada se niega; a quien coordina, no", async (t) => {
  const { corre, padre, nombre } = await sesion(t);
  const manda = (target, tool_name = "collaborationsend_message") => corre("PreToolUse", { transcript_path: padre, tool_name, tool_use_id: "call_3", tool_input: { target, message: CIFRADO } });
  // `send_input` es la de fábrica en las herramientas anteriores de Codex; allí el texto puede venir legible.
  for (const tool of ["send_input", "multi_agent_v1send_input"]) assert.ok(corre("PreToolUse", { transcript_path: padre, tool_name: tool, tool_use_id: "call_9", tool_input: { id: "agente-1", message: "Haz otra cosa" } }).length > 0, tool);
  // El texto también puede venir en `items`, y el cifrado, con el agente nombrado en `id`.
  niega(corre("PreToolUse", { transcript_path: padre, tool_name: "send_input", tool_use_id: "call_9", tool_input: { id: "agente-1", items: [{ type: "text", text: "Haz otra cosa" }] } }), /todavía no salió/);
  niega(corre("PreToolUse", { transcript_path: padre, tool_name: "send_input", tool_use_id: "call_9", tool_input: { id: "agente-1", message: CIFRADO } }), /todavía no salió/);
  // Lo que se mira al lanzar se mira también al terminar: si falta un nombre, esa entrega queda sin su cierre.
  const alLanzar = declarados.PreToolUse.find(({ hooks }) => hooks.some(({ command }) => command.includes("delivery-observer.mjs"))).matcher, alTerminar = declarados.PostToolUse.find(({ hooks }) => hooks.some(({ command }) => command.includes("delivery-observer.mjs"))).matcher;
  assert.equal(alTerminar, alLanzar); assert.match(alTerminar, /multi_agent_v1spawn_agent/);
  niega(corre("PreToolUse", { transcript_path: padre, tool_name: "multi_agent_v1spawn_agent", tool_use_id: "call_8", tool_input: { message: "Haz otra cosa" } }), /todavía no salió/);
  for (const tool of ["collaborationsend_message", "collaborationfollowup_task"]) { niega(manda("sonda", tool), /mensaje todavía no salió/); niega(manda(nombre, tool), /mensaje todavía no salió/); }
  assert.deepEqual(manda("/root"), []);
});

test("el encargo entero llega al empezar, en dos entregas que caben, y la CLI lo confirma con las dos transcripciones", async (t) => {
  const { root, id, padre, hijo, nace, lanza, empieza, corre, nombre } = await sesion(t);
  const { prompt, prompt_sha256, codex_task_name } = run(["prompt", ...opcion(root, id), "--task", "t1"]).json;
  assert.equal(codex_task_name, nombre);
  writeFileSync(padre, `${j({ type: "response_item", payload: { type: "function_call", name: "spawn_agent", namespace: "collaboration", call_id: "call_1", arguments: j({ task_name: nombre, message: CIFRADO }) } })}\n`);
  assert.deepEqual(lanza(nombre), []); nace(`/root/${nombre}`); lanza(nombre, "PostToolUse");
  const partes = empieza();
  assert.equal(partes.length, 2); for (const parte of partes) assert.ok(Buffer.byteLength(parte) <= CODEX_CONTEXT_BYTES, String(Buffer.byteLength(parte)));
  assert.equal(partes.join(""), prompt);
  const mensaje = (text) => j({ type: "response_item", payload: { type: "message", role: "developer", content: [{ type: "input_text", text }] } });
  const meta = readFileSync(hijo, "utf8").trim(), confirma = () => run(["confirm-delivery", ...opcion(root, id), "--task", "t1", "--json", j({ hostName: "codex", model: "gpt" })]).json.task;
  // Recortado por el host: no cuenta como recibido.
  writeFileSync(hijo, [meta, mensaje(partes[0]), mensaje(`${partes[1].slice(0, 400)}…9 tokens truncated…`)].join("\n"));
  const recortado = confirma(); assert.equal(recortado.state, "blocked"); assert.match(recortado.blocked.cause, /does not show the whole commission/); assert.match(recortado.blocked.next_action, /\/hooks/);
  writeFileSync(hijo, [meta, ...partes.map((p) => mensaje(p.trimEnd()))].join("\n"));
  const tarea = confirma(); assert.equal(tarea.state, "running", j(tarea.blocked));
  assert.equal(tarea.delivery.recipient, AGENTE); assert.equal(tarea.delivery.observed_by, "codex-hook"); assert.equal(tarea.delivery.package_sha256, prompt_sha256);
  assert.equal(tarea.delivery.host_observation.worker_received, "matched");
  const manda = corre("PreToolUse", { transcript_path: padre, tool_name: "collaborationsend_message", tool_use_id: "call_4", tool_input: { target: `/root/${nombre}`, message: CIFRADO } });
  assert.deepEqual(manda, [], "ya lanzada, se le puede escribir");
});

test("si el archivo de encargo se edita después de entregarlo, el subagente ya no escribe; si vuelve a ser el mismo, sí", async (t) => {
  const { root, id, nace, empieza, escribe, nombre } = await sesion(t, { writable_paths: ["src"], commission_path: "encargo-t1.md" }), archivo = join(root, "encargo-t1.md");
  writeFileSync(archivo, "# Encargo\n"); nace(`/root/${nombre}`); empieza(); assert.deepEqual(escribe("src/a.md"), []);
  writeFileSync(archivo, "# Encargo\notra cosa\n"); niega(escribe("src/a.md"), /cambió después de que empezaste/);
  rmSync(archivo); niega(escribe("src/a.md"), /cambió después de que empezaste/);
  writeFileSync(archivo, "# Encargo\n"); assert.deepEqual(escribe("src/a.md"), []);
  // Las dos salidas que nombra el aviso sirven: dejarlo como estaba, que es la de arriba, y retirar la tarea en marcha.
  writeFileSync(archivo, "# Otro\n"); const aviso = escribe("src/a.md").map((s) => s.permissionDecisionReason ?? "").join("\n"), orden = aviso.split("\n").find((l) => l.startsWith("node "));
  assert.match(aviso, /cambió después de que empezaste/); assert.match(orden, new RegExp(`operation cancel --root ".+" --id ${id} --task t1 --reason "`));
  // Copiada tal cual, en la terminal de la máquina.
  const corrida = spawnSync(orden, { shell: true, encoding: "utf8" }); assert.equal(corrida.status, 0, corrida.stdout + corrida.stderr);
});

test("un subagente que no es de una tarea empieza sin que el kit le diga nada", async (t) => {
  const { nace, empieza, corre, padre } = await sesion(t);
  nace("/root/sonda"); assert.deepEqual(empieza(), []);
  assert.deepEqual(corre("SubagentStart", { transcript_path: padre, agent_id: "a1", agent_type: "x" }, ""), [], "la forma de Claude Code");
});

test("sin encargo vigente no corre nada: ni la terminal, ni con una tarea que no existe, ni si el encargo cambió después", async (t) => {
  const { root, id, hijo, corre, nace, empieza, escribe, nombre } = await sesion(t, { writable_paths: ["src"] });
  const terminal = (command) => corre("PreToolUse", { transcript_path: hijo, agent_id: AGENTE, agent_type: "default", tool_name: "Bash", tool_use_id: "call_5", tool_input: { command } });
  for (const path of [nombre, "op_no_existe_0_aaaaaaaa_t1"]) { nace(`/root/${path}`); for (const orden of ["python hacer.py", "npm publish", "node -e 1"]) niega(terminal(orden), /No tienes el encargo vigente/); }
  nace(`/root/${nombre}`); empieza();
  assert.equal(run(["plan", ...opcion(root, id), "--json", j({ role: "worker", question: "Dos", scope: "x", done_criterion: "presente", proof: "lectura", output: { path: "dos.md" }, timeoutMs: 600_000, nextCheckAt: futuro() })]).code, 0);
  nace(`/root/${nombre.replace(/t1$/, "t2")}`); niega(terminal("python hacer.py"), /No tienes el encargo vigente/);  // recibir el de otra tarea no acredita esta
  nace(`/root/${nombre}`); assert.deepEqual(terminal("python hacer.py"), []); assert.deepEqual(escribe("src/a.md"), []);
  const archivo = operationsFileOf(root), antes = readFileSync(archivo, "utf8"); assert.ok(antes.includes("Preparar")); writeFileSync(archivo, antes.replaceAll("Preparar", "Otra cosa")); assert.ok(id);
  niega(escribe("src/a.md"), /cambió después de que empezaste/);
});

test("la entrega registrada vale para esa tarea y esa operación, no para otra del mismo subagente", async (t) => {
  const { root } = await sesion(t); writeFileSync(join(root, ".lore-deliveries.jsonl"), `${j({ event: "start", agent_id: AGENTE, operation: "op-a", task: "t1", prompt_sha256: "x" })}\n`);
  const recibio = (task, operation, agente = AGENTE, sha = "x") => deliveredAtStart(root, agente, { task, operation }, sha);
  assert.equal(recibio("t1", "op-a"), true); assert.equal(recibio("t2", "op-a"), false); assert.equal(recibio("t1", "op-b"), false); assert.equal(recibio("t1", "op-a", "otro"), false); assert.equal(recibio("t1", "op-a", AGENTE, "y"), false);
});

test("una pregunta que cita la marca del método no parte el encargo", async (t) => {
  const { root, id, nace, empieza, nombre } = await sesion(t, { question: "Mira esto:\n<<<METHOD\nfin" });
  const { prompt } = run(["prompt", ...opcion(root, id), "--task", "t1"]).json; nace(`/root/${nombre}`);
  const [encargo, metodo] = empieza(); assert.equal(encargo + metodo, prompt); assert.match(encargo, /<<<METHOD\nfin/); assert.match(metodo, /^<<<METHOD\n/);
});

test("quien solo tiene Codex verifica con otro subagente: sale con su nombre, recibe el encargo de verificar y solo deja el veredicto", async (t) => {
  const { root, id, padre, corre, lanza, nace, empieza, escribe } = await sesion(t), { task } = await tareaRevisada(root, id, "otra.md"), nombre = agentTaskName(id, task);
  niega(lanza(nombre), /cannot reopen completed task state reviewed/);
  niega(lanza(`${nombre}_check`), /no tiene una verificación preparada: pídela con operation verify y prepare:true/);
  const { prepared, codex_task_name } = run(["verify", ...opcion(root, id), "--task", task, "--json", j({ prepare: true, verifier: "otro agente" })]).json;
  assert.equal(codex_task_name, `${nombre}_check`); assert.deepEqual(taskOfAgentName(`${codex_task_name}_v2`), { operation: id, task, check: true });
  niega(lanza("sonda"), new RegExp(`task_name "${codex_task_name}"`)); assert.deepEqual(lanza(codex_task_name), []);
  nace(`/root/${codex_task_name}`); niega(escribe(prepared.verdict), /No tienes el encargo vigente/);
  assert.deepEqual(empieza(), [prepared.commission]);
  assert.deepEqual(escribe(prepared.verdict), []); niega(escribe(operationsFileOf(root)), /los cambia quien coordina/); niega(escribe(join(FUERA, "a.md")), /no puede escribir en/);
  assert.deepEqual(corre("PreToolUse", { transcript_path: padre, tool_name: "collaborationsend_message", tool_use_id: "call_6", tool_input: { target: `/root/${codex_task_name}`, message: CIFRADO } }), []);
});

test("si no puede leer el encargo, se lo dice al subagente", async (t) => {
  const { nace, empieza } = await sesion(t);
  nace("/root/op_no_existe_0_aaaaaaaa_t1"); const partes = empieza();
  assert.equal(partes.length, 1); assert.match(partes[0], /no la empieces/);
});

test("el delegado de Codex no escribe sin haber recibido su encargo; después, solo donde su tarea dice, y sus ayudantes igual", async (t) => {
  const { hijo, padre, nace, empieza, escribe, nombre } = await sesion(t, { writable_paths: ["src"] });
  const ajena = join(FUERA, "a.md");
  nace(`/root/${nombre}`); niega(escribe("src/a.md"), /No tienes el encargo vigente/);
  empieza(); assert.deepEqual(escribe("src/a.md"), []); niega(escribe(ajena), /t1 no puede escribir en/);
  niega(escribe(ajena, padre), /t1 no puede escribir en/);
  nace(`/root/${nombre}/ayudante`); niega(escribe(ajena), /t1 no puede escribir en/); assert.deepEqual(escribe("src/a.md"), []);
  nace("/root/sonda"); assert.deepEqual(escribe(ajena), []); assert.ok(hijo);
});
