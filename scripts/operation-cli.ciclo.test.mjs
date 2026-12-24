import "../bench/temporal-propio.mjs";
// La CLI de operaciones contra un árbol de prueba: crear, autorizar, planificar, despachar, recibir y cerrar. Cada comando imprime una línea JSON; un error sale con 1 y {ok:false, error}.
import { proofAt } from "../bench/verification-fixture.mjs";
import { CLI, execute, run, j, futuro, readyToReceive, proyecto, conOperacion, encargoDaimon, conSesion, marcas } from "../bench/operation-cli-fixture.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { readOperation } from "../skills/vespi/core/vespi.mjs";
import { loadOperationStateSync, saveOperationState } from "../skills/vespi/core/operation-state.mjs";
import { readServedOperation } from "../hooks/lore-state.mjs";
import { writeFileSync as escribe } from "node:fs";

// Dentro de Claude Code o de OpenCode la CLI anota qué operación sirve la sesión: las pruebas no dejan marcas a nombre de la sesión
// que las corre, ni dependen de en qué host se lanzó la suite.
for (const nombre of ["CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "OPENCODE"]) delete process.env[nombre];

test("hold crea la operacion en OPERACIONES.md y la deja preparada, no autorizada", async (t) => {
  const root = await proyecto(t);
  const h = run(["hold", "--root", root, "--json", j({ goal: "Cotejar", owner: "coordinador", authority: { spend: [] } })]);
  assert.equal(h.json.ok, true);
  assert.match(h.json.id, /\S/);
  assert.equal(h.json.state, "prepared");
  const artifact = loadOperationStateSync(root, h.json.id);
  assert.equal(artifact.created_by_vespi_version, JSON.parse(await readFile(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8")).version);
  assert.equal(artifact.created_by_vespi_kernel_version, (await readFile(join(dirname(fileURLToPath(import.meta.url)), "..", "skills", "vespi", "core", "kernel", "SOURCE.md"), "utf8")).match(/Vespi kernel \*\*(\d+\.\d+\.\d+)/)?.[1]);
  const fases = await readFile(join(root, "OPERACIONES.md"), "utf8");
  assert.match(await readFile(join(root, "FASES.md"), "utf8"), /El estado de las operaciones vive en `OPERACIONES\.md`/, "el archivo de estado nace solo con el puntero");
  assert.match(fases, new RegExp(`<!-- vespi:operacion ${h.json.id} -->`));
});

test("authorize exige quien y sus palabras: una autorizacion sin cita no existe", async (t) => {
  const { root, id } = await conOperacion(t, { autorizar: false });
  const sinPalabras = run(["authorize", "--root", root, "--id", id, "--json", j({ by: "Andres" })]);
  assert.equal(sinPalabras.code, 1);
  assert.equal(sinPalabras.json.ok, false);
  assert.match(sinPalabras.json.error, /words/);
  const ok = run(["authorize", "--root", root, "--id", id, "--json", j({ by: "Andres", words: "corre el cotejo" })]);
  assert.equal(ok.json.ok, true);
  assert.equal(ok.json.state, "authorized");
  const fases = await readFile(join(root, "OPERACIONES.md"), "utf8");
  assert.match(await readFile(join(root, "FASES.md"), "utf8"), /El estado de las operaciones vive en `OPERACIONES\.md`/, "el archivo de estado nace solo con el puntero");
  assert.match(fases, /corre el cotejo/);
});

test("plan agrega la tarea t1 con su encargo y la persiste", async (t) => {
  const { root, id } = await conOperacion(t);
  const p = run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  assert.equal(p.json.ok, true);
  assert.equal(p.json.task, "t1");
  const s = run(["status", "--root", root, "--id", id]);
  assert.equal(s.json.tasks.length, 1);
  assert.equal(s.json.tasks[0].state, "proposed");
});

test("receive rechaza corrupcion de texto y JSON, y registra excepciones por archivo", async t => {
  for (const [name, body, expected] of [
    ["tilde.md", "revisi\u003Fn\n", /mojibake.*line 1/i],
    ["replacement.md", "texto \uFFFD\n", /U\+FFFD.*line 1/i],
    ["invalid-utf8.md", Buffer.from([0x61, 0xff, 0x62, 0x0a]), /utf8.*line 1/i],
    ["bad.json", "{ no json }\n", /JSON.*line 1/i],
  ]) {
    const { root, id } = await conOperacion(t);
    const output = join(root, name);
    await writeFile(output, body);
    run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), role: "worker", scope: "fixture", done_criterion: "file exists", proof: "read file", output: { path: output } })]);
    run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ externalExecutor: "fixture-worker", launchEvidence: "fixture launched" })]);
    const received = run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: output })]);
    assert.equal(received.json.task.state, "blocked", `${name} was accepted`);
    assert.match(received.json.task.blocked.next_action, expected);
    assert.equal(received.json.task.blocked.cause, "invalid-delivery");
    assert.deepEqual(await readFile(output), Buffer.from(body), "receive must preserve the rejected file");
  }
  const { root, id } = await conOperacion(t);
  const output = join(root, "binary.dat");
  const bytes = Buffer.from([0, 0xff, 0x61]);
  await writeFile(output, bytes);
  run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), role: "worker", scope: "fixture", done_criterion: "file exists", proof: "read file", output: { path: output }, delivery_exemptions: [{ path: "binary.dat", rules: ["text"], reason: "fixture binario exigido por el formato" }] })]);
  assert.match(run(["prompt", "--root", root, "--id", id, "--task", "t1"]).json.commission, /Delivery exemptions:\n- binary\.dat \[text\]: fixture binario exigido por el formato/);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ externalExecutor: "fixture-worker", launchEvidence: "fixture launched" })]);
  const accepted = run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: output })]);
  assert.equal(accepted.json.task.state, "received");
  assert.deepEqual(accepted.json.task.delivery_exemptions, [{ path: "binary.dat", rules: ["text"], reason: "fixture binario exigido por el formato" }]);
  assert.deepEqual(accepted.json.task.received.delivery_exemption, { path: "binary.dat", rules: ["text"], reason: "fixture binario exigido por el formato" });
});

test("receive acepta query strings y la marca de orden de bytes", async t => {
  for (const [name, body] of [["url.md", "https://example.test/path\u003Fa=b\n"], ["bom.md", "\uFEFFtexto\n"]]) {
    const { root, id } = await conOperacion(t);
    const output = join(root, name);
    await writeFile(output, body);
    run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), role: "worker", scope: "fixture", done_criterion: "file exists", proof: "read file", output: { path: output } })]);
    run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ externalExecutor: "fixture-worker", launchEvidence: "fixture launched" })]);
    const received = run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: output })]);
    assert.equal(received.json.task.state, "received", name);
  }
});

test("FASES muestra la proyeccion por tarea en cada escritura y se relee igual", async t => {
  const { root, id } = await conOperacion(t);
  const output = join(root, "entrega.md");
  await writeFile(output, "entrega correcta\n");
  const spec = { ...encargoDaimon(root), role: "worker", scope: "fixture", done_criterion: "file exists", proof: "read file", output: { path: output }, question: "Preparar ficha breve" };
  run(["plan", "--root", root, "--id", id, "--json", j(spec)]);
  const planned = await readFile(join(root, "OPERACIONES.md"), "utf8");
  assert.match(planned, /\| t1 \| Preparar ficha breve \| worker \| proposed \| — \| — \| — \|/);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ externalExecutor: "fixture-worker", launchEvidence: "fixture launched" })]);
  assert.match(await readFile(join(root, "OPERACIONES.md"), "utf8"), /\| t1 \| Preparar ficha breve \| [^|]+ \| running \|/);
  run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ path: output })]);
  assert.match(await readFile(join(root, "OPERACIONES.md"), "utf8"), /\| t1 \| Preparar ficha breve \| [^|]+ \| received \|/);
  run(["review", "--root", root, "--id", id, "--task", "t1", "--json", j({ verdict: "accepted", reviewer: "advisor/model", advisorRoute: { available: true, tool: "decide", observedBy: "coordinator" }, checked: ["scope", "sources", "risks"], notes: "criterios cotejados" })]);
  const fases = await readFile(join(root, "OPERACIONES.md"), "utf8");
  assert.match(await readFile(join(root, "FASES.md"), "utf8"), /El estado de las operaciones vive en `OPERACIONES\.md`/, "el archivo de estado nace solo con el puntero");
  assert.match(fases, /\| t1 \| Preparar ficha breve \| [^|]+ \| reviewed \| advisor\/model: accepted \| Hecho \|/);
  assert.match(fases, /\| Tarea \| Encargo \| Ejecutor \| Estado \| Revisión \| Hecho \| Última observación \|/);
  run(["attest", "--root", root, "--id", id, "--json", j({ quote: "Mantener el formato simple", saidAt: "hoy", saidWhere: "revisión", attestedBy: "coordinador", decision: "tabla única" })]);
  const fasesFinal = await readFile(join(root, "OPERACIONES.md"), "utf8");
  assert.match(fasesFinal, /Decisiones atestadas:[\s\S]*tabla única/);
  const saved = await readOperation({ root, id });
  await saveOperationState(root, saved);
  assert.equal(await readFile(join(root, "OPERACIONES.md"), "utf8"), fasesFinal);
});

test("prompt de trabajador dispara y persiste carta interna en el flujo real de operación", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j({ role: "worker", question: "producir evidencia", scope: "solo la prueba", done_criterion: "archivo presente", proof: "releer archivo", output: { path: join(root, "worker.md") }, timeoutMs: 600000, nextCheckAt: futuro() })]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "delegate", "--json", j({ hostName: "opencode", model: "m" })]);
  const result = run(["prompt", "--root", root, "--id", id, "--task", "t1"]);
  assert.equal(result.json.ok, true, result.err);
  const carta = (await readOperation({ root, id })).perturbations[0].card.texto;
  assert.match(result.json.prompt, /^Task card:$/m);
  assert.ok(result.json.prompt.includes(carta));
  assert.equal(createHash("sha256").update(result.json.prompt).digest("hex"), result.json.prompt_sha256);
  assert.ok(result.json.commission.includes(carta));
  assert.equal(createHash("sha256").update(result.json.commission).digest("hex"), result.json.commission_sha256);
  const stored = await readOperation({ root, id });
  assert.equal(stored.perturbations[0].task_id, "t1");
  assert.equal(stored.perturbations[0].silent, true);
});

test("worker del kit recibe la comisión canónica con carta y confirm-delivery conserva la huella", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j({ role: "worker", question: "preparar evidencia", scope: "solo la prueba", done_criterion: "archivo presente", proof: "releer archivo", output: { path: join(root, "worker.md") }, timeoutMs: 600000, nextCheckAt: futuro() })]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "delegate", "--json", j({ hostName: "claude-code", model: "fixture" })]);
  const result = run(["prompt", "--root", root, "--id", id, "--task", "t1"]);
  assert.equal(result.code, 0, result.err);
  assert.match(result.json.commission, /^Task card:$/m);
  assert.match(result.json.commission, /Method: delivered in the lore-worker agent definition \(sha256 [0-9a-f]{64}\)\.\n$/);

  const toolUseId = "kit-worker-tool";
  const agentId = "kit-worker-agent";
  const sessionRoot = join(root, "session");
  await mkdir(sessionRoot);
  const transcriptPath = join(sessionRoot, "transcript.jsonl");
  const reference = { type: "assistant", message: { content: [{ type: "tool_use", id: toolUseId, name: "Agent", input: { prompt: result.json.worker_reference, subagent_type: "lore:lore-worker" } }] } };
  await writeFile(transcriptPath, JSON.stringify(reference) + "\n");
  const subagents = join(sessionRoot, "transcript", "subagents");
  await mkdir(subagents, { recursive: true });
  await writeFile(join(subagents, `agent-${agentId}.meta.json`), JSON.stringify({ agentType: "lore:lore-worker", toolUseId }));
  await writeFile(join(subagents, `agent-${agentId}.jsonl`), JSON.stringify({ type: "user", message: { content: result.json.commission } }) + "\n");
  const hook = resolve(dirname(CLI), "../hooks/delivery-observer.mjs");
  const event = { cwd: root, tool_use_id: toolUseId, session_id: "fixture-session", transcript_path: transcriptPath, tool_name: "Agent", tool_input: { prompt: result.json.worker_reference, subagent_type: "lore:lore-worker" } };
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: resolve(dirname(CLI), "..") };
  const pre = spawnSync(process.execPath, [hook, "pre"], { encoding: "utf8", env, input: JSON.stringify(event) });
  assert.equal(pre.status, 0, pre.stderr);
  const expanded = JSON.parse(pre.stdout).hookSpecificOutput.updatedInput;
  assert.equal(expanded.prompt, result.json.commission);
  const post = spawnSync(process.execPath, [hook, "post"], { encoding: "utf8", env, input: JSON.stringify({ ...event, tool_input: expanded, tool_response: { agentId } }) });
  assert.equal(post.status, 0, post.stderr);
  const confirmed = run(["confirm-delivery", "--root", root, "--id", id, "--task", "t1", "--json", j({ hostName: "claude-code", model: "fixture" })]);
  assert.equal(confirmed.code, 0, confirmed.err);
  assert.equal(confirmed.json.task.state, "running", JSON.stringify(confirmed.json));
  assert.equal(confirmed.json.task.delivery.delivered, true);
  assert.equal(confirmed.json.task.delivery.package_sha256, result.json.commission_sha256);
  assert.equal(confirmed.json.task.delivery.host_observation.route, "kit-worker");
});

test("plan rechaza el encargo incompleto y no escribe nada", async (t) => {
  const { root, id } = await conOperacion(t);
  const antes = await readFile(join(root, "OPERACIONES.md"), "utf8");
  const p = run(["plan", "--root", root, "--id", id, "--json", j({ role: "worker", question: "x" })]);
  assert.equal(p.code, 1);
  assert.equal(p.json.ok, false);
  assert.equal(await readFile(join(root, "OPERACIONES.md"), "utf8"), antes);
});

test("RC4 B06: plan rechaza una salida ajena y conserva la operación sin tarea", async (t) => {
  const { root, id } = await conOperacion(t);
  const outside = await proyecto(t);
  const p = run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(outside))]);
  assert.equal(p.code, 1);
  assert.match(p.json.error, /output\.path.*inside.*root/);
  assert.deepEqual(loadOperationStateSync(root, id).tasks ?? [], []);
});

test("RC4 B16: plan persiste la ruta explícita del encargo", async (t) => {
  const { root, id } = await conOperacion(t);
  const file = "encargo con espacios.md";
  await writeFile(join(root, file), "Encargo local\n");
  const p = run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), commission_path: file })]);
  assert.equal(p.code, 0, p.err);
  assert.equal(p.json.taskRecord.commission_path, file);
  assert.equal(loadOperationStateSync(root, id).tasks[0].commission_path, file);
});

test("RC4 B05: entry de worker deriva a prompt y confirmación del host, sin fingir despacho", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), role: "worker", scope: "este proyecto", done_criterion: "archivo presente", proof: "leer el archivo" })]);
  const entry = run(["entry", "--root", root]).json;
  assert.equal(entry.next_step, "prompt t1");
  assert.match(entry.instruction, /confirm-delivery/);
  assert.equal(loadOperationStateSync(root, id).tasks[0].state, "proposed");
});

test("RC4 Tellus: Codex sin observación ofrece despacho externo y no certifica entrega", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j({ ...encargoDaimon(root), role: "worker", scope: "este proyecto", done_criterion: "archivo presente", proof: "leer el archivo" })]);
  const taskArgs = ["--root", root, "--id", id, "--task", "t1"];
  const confirmation = run(["confirm-delivery", ...taskArgs, "--json", j({ hostName: "codex" })]);
  assert.equal(confirmation.json.task.state, "blocked");
  assert.equal(confirmation.json.task.delivery.delivered, false);
  assert.match(confirmation.json.task.blocked.next_action, /encargo completo.*externalExecutor.*launchEvidence/);

  const dispatch = run(["dispatch", ...taskArgs, "--json", j({ hostName: "codex", externalExecutor: "observador", launchEvidence: "envío seguido por el coordinador" })]);
  assert.equal(dispatch.json.task.state, "running");
  assert.equal(dispatch.json.task.executor.declared, true);
  assert.equal(dispatch.json.task.delivery.host_observation, null);
  await writeFile(join(root, "daimon.md"), "entrega comprobada\n");
  assert.equal(run(["receive", ...taskArgs]).json.task.state, "received");
});

test("RC4 Tellus: entry de pausa conserva los recibos e indica la retoma de la operación", async (t) => {
  const { root, id } = await conOperacion(t);
  await readyToReceive(root, id);
  const received = run(["receive", "--root", root, "--id", id, "--task", "t1"]);
  assert.equal(received.json.task.state, "received");
  run(["pause", "--root", root, "--id", id, "--json", j({ note: "El corte fue descartado" })]);
  const entry = run(["entry", "--root", root]).json;
  assert.equal(entry.state, "paused");
  assert.equal(entry.next_step, "resume");
  assert.equal(entry.declared_next_action, "resume");
  const task = loadOperationStateSync(root, id).tasks[0];
  assert.equal(task.received.sha256, received.json.task.received.sha256);
});

test("RC4 Tellus: observe retira encargos vencidos y conserva el recibo del corte descartado", async (t) => {
  const { root, id } = await conOperacion(t);
  const op = ["--root", root, "--id", id];
  await readyToReceive(root, id);
  const received = run(["receive", ...op, "--task", "t1"]).json.task.received;
  run(["plan", ...op, "--json", j(encargoDaimon(root))]);
  for (const task of ["t3", "t4"]) {
    run(["plan", ...op, "--json", j(encargoDaimon(root))]);
    run(["dispatch", ...op, "--task", task, "--json", j({ externalExecutor: "lector", launchEvidence: "ejecución seguida por el coordinador" })]);
  }
  run(["pause", ...op, "--json", j({ note: "Volver al primer borrador" })]);
  const retire = (task, text) => run(["observe", ...op, "--task", task, "--json", j({ outcome: "cancelled", text })]);
  assert.equal(retire("t2", "").code, 1, "una cancelación requiere una razón");
  for (const [task, reason] of [
    ["t1", "El dueño descartó este corte"],
    ["t2", "El insumo cambió antes del lanzamiento"],
    ["t3", "El host interrumpió al lector"],
    ["t4", "El host interrumpió al lector"],
  ]) {
    const result = retire(task, reason);
    assert.equal(result.code, 0, result.err);
    assert.equal(result.json.task.state, "cancelled");
    assert.equal(result.json.task.observations.at(-1).text, reason);
  }
  const status = run(["status", ...op]).json;
  assert.equal(status.state, "paused");
  assert.deepEqual(status.tasks.map(({ state, overdue }) => [state, overdue]), Array(4).fill(["cancelled", false]));
  assert.deepEqual(run(["entry", "--root", root]).json.pending_by_role, []);
  const stored = loadOperationStateSync(root, id);
  assert.deepEqual(stored.tasks[0].received, received);
  assert.equal(stored.tasks[2].executor.by, "lector");
  assert.deepEqual(stored.tasks.map(task => task.observations.at(-1).previous_state), ["received", "proposed", "running", "running"]);
  assert.match(run(["confirm-delivery", ...op, "--task", "t3"]).err, /cancelled/);
  assert.equal(run(["status", ...op]).json.state, "paused");
  assert.equal(run(["resume", ...op]).json.state, "running");
  assert.equal(run(["plan", ...op, "--json", j(encargoDaimon(root))]).json.task, "t5");
  assert.equal(run(["entry", "--root", root]).json.next_step, "dispatch t5");
});

// La ruta no se abre por escribir un nombre. Este proceso no expone `execute` —no tiene con quien
// llamarlo— y `--tools execute` no lo cambia: antes se fabricaba una funcion por cada nombre para que
// `routeOperation` la diera por expuesta, y la tarea quedaba `running` con un ejecutor que no
// existe, esperando un archivo que nadie iba a escribir. Ahora el nombre queda como DECLARACION y la
// tarea como NO ejecutada.
test("dispatch con la herramienta declarada deja la tarea bloqueada y marcada como no ejecutada", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const d = run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute",
    "--json", j({ hostName: "opencode", model: "space-bunny-free", effort: "low", process: 4242 })]);
  assert.equal(d.json.ok, true);
  assert.equal(d.json.task.state, "blocked", "una declaracion no lanza nada");
  assert.equal(d.json.task.executor, null, "no hay ejecutor: no se inventa");
  assert.equal(d.json.task.blocked.executed, false);
  assert.match(d.json.task.blocked.cause, /does not expose execute/);
  // Lo que si se conserva es el nombre del que declara, y como declaracion: `executed: false`.
  assert.equal(d.json.task.declared_route.tools.includes("execute"), true);
  assert.equal(d.json.task.declared_route.by, "opencode/space-bunny-free");
  assert.equal(d.json.task.declared_route.executed, false);
  assert.ok(Date.parse(d.json.task.declared_route.at));
  assert.match(d.json.task.blocked.next_action, /no se ejecuto/);
  // Y nada de eso se escribe como `running` en FASES.md, que es donde el sucesor lo lee.
  const fases = await readFile(join(root, "OPERACIONES.md"), "utf8");
  assert.match(await readFile(join(root, "FASES.md"), "utf8"), /El estado de las operaciones vive en `OPERACIONES\.md`/, "el archivo de estado nace solo con el puntero");
  assert.match(fases, /"executed": false/);
  assert.doesNotMatch(fases, /"executor": \{[^}]*"by"/);
});

test("dispatch registra un lanzamiento externo solo con etiqueta y evidencia, sin darlo por recibido", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const noEvidence = run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({
    externalExecutor: "codex exec desprendido",
  })]);
  assert.equal(noEvidence.code, 1, "una etiqueta sola no declara un lanzamiento");
  assert.match(noEvidence.json.error, /launchEvidence/);
  const d = run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({
    hostName: "coordinador", model: "codex exec", externalExecutor: "codex exec desprendido",
    launchEvidence: "C:/logs/codex-123.log",
  })]);
  assert.equal(d.json.ok, true);
  assert.equal(d.json.task.state, "running");
  assert.equal(d.json.task.executor.external, true);
  assert.equal(d.json.task.executor.declared, true);
  assert.equal(d.json.task.executor.by, "codex exec desprendido");
  assert.equal(d.json.task.executor.launchEvidence, "C:/logs/codex-123.log");
  assert.equal(d.json.task.received ?? null, null);
  assert.equal(d.json.task.verification ?? null, null);
  assert.equal(d.json.task.declared_route ?? null, null);
});

test("una tarea declarada y no ejecutada se puede observar: el muro vive ahi", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m" })]);
  const visto = run(["observe", "--root", root, "--id", id, "--task", "t1", "--json", j({ text: "aun no hay archivo", alive: false })]);
  assert.equal(visto.json.ok, true);
  assert.equal(visto.json.task.observations.at(-1).alive, false);
  // Observar no inventa un ejecutor ni un plazo: nadie lanzo esta tarea.
  assert.equal(visto.json.task.executor, null);
  assert.equal(visto.json.task.deadline, null);
});

test("dispatch sin la herramienta queda blocked con su salida y NO simula un ejecutor", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const d = run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "delegate", "--json", j({ hostName: "claude", model: "x" })]);
  assert.equal(d.code, 0);
  assert.equal(d.json.task.state, "blocked");
  assert.equal(d.json.task.executor, null);
  assert.match(d.json.task.blocked.next_action, /\S/);
  // La ruta de daimon pide `execute`: declarar `delegate` no es declararla a ella.
  assert.match(d.json.task.blocked.next_action, /exponga execute/);
});

test("dispatch sin --tools declara que la herramienta no fue observada: bloquea, no supone", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const d = run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--json", j({ hostName: "claude" })]);
  assert.equal(d.json.task.state, "blocked");
});

test("dispatch de una operacion sin autorizar falla y dice authoriz", async (t) => {
  const { root, id } = await conOperacion(t, { autorizar: false });
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const d = run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m" })]);
  assert.equal(d.code, 1);
  assert.match(d.json.error, /authoriz/);
});

test("el ciclo completo: receive, review, verify, integrate y close, con la verificacion de otro", async (t) => {
  const { root, id } = await conOperacion(t);
  const spec = encargoDaimon(root);
  run(["plan", "--root", root, "--id", id, "--json", j(spec)]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m", effort: "low" })]);
  await writeFile(spec.output.path, "evidencia: ...\nlimites: ...\n");
  const rc = run(["receive", "--root", root, "--id", id, "--task", "t1"]);
  assert.equal(rc.json.task.state, "received");
  assert.match(rc.json.task.received.sha256, /^[0-9a-f]{64}$/);
  const rv = run(["review", "--root", root, "--id", id, "--task", "t1", "--json", j({ verdict: "accepted", reviewer: "advisor/model", advisorRoute: { available: true, tool: "decide", observedBy: "coordinator" }, checked: ["scope", "sources", "risks"], notes: "ok" })]);
  assert.equal(rv.json.task.state, "reviewed");
  const propio = run(["verify", "--root", root, "--id", id, "--task", "t1", "--json", j({ verifier: "opencode/m", observed: true, evidence: "x" })]);
  assert.equal(propio.code, 1, "quien ejecuto no verifica");
  assert.match(propio.json.error, /independent/);
  const vf = run(["verify", "--root", root, "--id", id, "--task", "t1", "--json", j({ verifier: "coordinador", observed: true, evidence: proofAt(root, id) })]);
  assert.equal(vf.json.task.state, "verified");
  const trust = run(["trust", "--root", root, "--id", id]);
  assert.equal(trust.code, 0, trust.out);
  assert.ok(trust.json.trust.coverage.length >= 1, JSON.stringify(trust.json));
  assert.equal(trust.json.trust.observations[0].execution.completed, true);
  const valid = await readOperation({ root, id });
  const { operationTrust } = await import("../skills/vespi/core/coordinator.mjs");
  const alteredEvidence = structuredClone(valid);
  alteredEvidence.tasks[0].verification.evidence.checks[0].observation = "forged observation";
  assert.equal(operationTrust(alteredEvidence).coverage.length, 0);
  const alteredSignature = structuredClone(valid);
  alteredSignature.tasks[0].verification.evidence.execution_receipt.signature = "0".repeat(64);
  assert.equal(operationTrust(alteredSignature).coverage.length, 0);
  const alteredSummary = structuredClone(valid);
  alteredSummary.tasks[0].verification.execution.adapter = "forged adapter";
  assert.deepEqual(operationTrust(alteredSummary).observations[0].execution,
    { ...valid.tasks[0].verification.evidence.execution_receipt.execution, certifiesCurrentState: true, currentStateWitness: null });
  await writeFile(spec.output.path, "changed after verification");
  assert.equal(operationTrust(valid).coverage.length, 0);
  await writeFile(spec.output.path, "evidencia: ...\nlimites: ...\n");
  // Los tres últimos comandos corren con la sesión del host en el entorno (enmienda 3 de la spec de la 2.6.2): integrar deja la marca
  // de sesión, un cierre rechazado no la toca y el cierre que termina bien la quita, porque una operación cerrada ya no se sirve.
  const { sesion, correr } = conSesion(t);
  const ig = correr(["integrate", "--root", root, "--id", id, "--task", "t1", "--json", j({ destination: encargoDaimon(root).output.path })]);
  assert.equal(ig.json.task.state, "integrated");
  assert.equal(readServedOperation(sesion, root), id, "integrar cambia la operación: deja la marca");
  const sinVerificar = correr(["close", "--root", root, "--id", id, "--json", j({ verification: { verified: false } })]);
  assert.equal(sinVerificar.code, 1);
  assert.equal(readServedOperation(sesion, root), id, "un cierre rechazado no quita la marca");
  const cl = correr(["close", "--root", root, "--id", id, "--json", j({ verification: { verified: true, by: "Andres", observed: true } })]);
  assert.equal(cl.json.ok, true);
  assert.equal(cl.json.state, "closed");
  assert.equal(readServedOperation(sesion, root), null, "cerrar quita la marca que nombraba la operación");
  assert.deepEqual(marcas().filter((name) => name.startsWith(`sirve-${sesion}-`)), []);
});

test("cancelar la operación quita la marca de la sesión; cancelar una tarea la deja", async (t) => {
  const { root, id } = await conOperacion(t);
  const { sesion, correr } = conSesion(t);
  correr(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  assert.equal(correr(["cancel", "--root", root, "--id", id, "--task", "t1", "--json", j({ reason: "sobra" })]).code, 0);
  assert.equal(readServedOperation(sesion, root), id);
  assert.equal(correr(["cancel", "--root", root, "--id", id, "--json", j({ by: "Andres", words: "ya no va" })]).code, 0);
  assert.equal(readServedOperation(sesion, root), null);
});

test("close nombra la tarea que no esta integrada", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  const cl = run(["close", "--root", root, "--id", id, "--json", j({ verification: { verified: true, by: "Andres", observed: true } })]);
  assert.equal(cl.code, 1);
  assert.match(cl.json.error, /t1/);
});

test("receive de un archivo que no existe dice does not exist y no marca recibida", async (t) => {
  const { root, id } = await conOperacion(t);
  run(["plan", "--root", root, "--id", id, "--json", j(encargoDaimon(root))]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m" })]);
  const rc = run(["receive", "--root", root, "--id", id, "--task", "t1"]);
  assert.equal(rc.code, 1);
  assert.match(rc.json.error, /does not exist/);
  assert.equal(run(["status", "--root", root, "--id", id]).json.tasks[0].state, "blocked");
});

test("receive registra blocked si el delegado reporta un proveedor rechazado aunque haya archivo", async (t) => {
  const { root, id } = await conOperacion(t);
  const spec = encargoDaimon(root);
  run(["plan", "--root", root, "--id", id, "--json", j(spec)]);
  run(["dispatch", "--root", root, "--id", id, "--task", "t1", "--tools", "execute", "--json", j({ hostName: "opencode", model: "m" })]);
  await writeFile(spec.output.path, "partial");
  const rc = run(["receive", "--root", root, "--id", id, "--task", "t1", "--json", j({ text: "Upstream request failed", exitCode: 0 })]);
  assert.equal(rc.json.task.state, "blocked");
  assert.equal(rc.json.task.blocked.cause, "proveedor-gratuito");
});

// --- RC2, R3: dónde nace el estado ---------------------------------------------------------------
test("en un proyecto con FASES.md ya escrito, la primera operación nace en OPERACIONES.md y esa prosa queda byte a byte", async (t) => {
  const root = await proyecto(t), prosa = "# Fases\r\n\r\nEstado del proyecto, escrito a mano.\r\n";
  await writeFile(join(root, "FASES.md"), prosa);
  const h = run(["hold", "--root", root, "--json", j({ goal: "Cotejar", owner: "coordinador", authority: { spend: [] } })]);
  assert.equal(h.json.ok, true);
  assert.match(await readFile(join(root, "OPERACIONES.md"), "utf8"), new RegExp(`<!-- vespi:operacion ${h.json.id} -->`));
  assert.equal(await readFile(join(root, "FASES.md"), "utf8"), prosa, "lo escrito a mano queda byte a byte: el kit no le suma nada");
  assert.doesNotMatch(await readFile(join(root, "FASES.md"), "utf8"), /vespi:operacion/);
});
test("el aviso de un estado editado a mano en FASES.md, de una versión anterior, trae la orden para mudarlo", async () => {
  const { handEditedReason } = await import("../skills/vespi/core/operation-state.mjs");
  assert.match(handEditedReason({ id: "op-x", file: "C:/p/FASES.md" }), /operation migrate --json '\{"apply":true\}'/);
  assert.doesNotMatch(handEditedReason({ id: "op-x", file: "C:/p/OPERACIONES.md" }), /operation migrate/);
  // Y el aviso que le llega al agente, por la apertura, el cierre del turno o la puerta de lanzamientos, también la trae.
  const { handEditedNotice } = await import("../hooks/codex-agents.mjs");
  for (const data of [true, false]) assert.match(handEditedNotice("C:/p", [{ id: "op-x", file: "C:/p/FASES.md", data, restorable: true }]), /operation migrate --root .* --json '\{"apply":true\}'|migrate.*--json '\{"apply":true\}'/);
  assert.doesNotMatch(handEditedNotice("C:/p", [{ id: "op-x", file: "C:/p/OPERACIONES.md", data: false, restorable: true }]), /migrate/);
});
