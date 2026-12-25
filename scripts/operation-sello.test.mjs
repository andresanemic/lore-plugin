// El estado de una operación lo escribe el kit. En sesiones reales, dos agentes lo editaron a mano y dejaron escrito «closed» y «verified» sin que
// nadie hubiera verificado (OpenCode y Codex, 2026-12-24). El kit lo frena donde puede, lo nota donde no, y repone lo que había registrado.
import "../bench/temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import test from "node:test";
import { conOperacion, operacionCerrada, run } from "../bench/operation-cli-fixture.mjs";
import { COPIES_DIR, handEdited, loadOperationStateSync, operationsFileOf } from "../skills/vespi/core/operation-state.mjs";
import { delegationBlock } from "../hooks/delegation-guard.mjs";

const GUARDIA = resolve(import.meta.dirname, "..", "hooks", "codex-guard.mjs"), j = JSON.stringify;
const opcion = (root, id) => ["--root", root, "--id", id];
const cambia = (file, de, a) => { const antes = readFileSync(file, "utf8"); assert.ok(antes.includes(de), de); writeFileSync(file, antes.replace(de, () => a)); };
const evento = (nombre, root, mas) => { const r = spawnSync(process.execPath, [GUARDIA, nombre], { encoding: "utf8", input: j({ cwd: root, hook_event_name: nombre === "stop" ? "Stop" : "PreToolUse", transcript_path: join(root, "x.jsonl"), ...mas }) }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
const sinCopias = () => rmSync(COPIES_DIR, { recursive: true, force: true }); // dentro del temporal propio de esta prueba
const lanza = (root, prompt = "Haz algo por mí") => delegationBlock({ cwd: root, session_id: "s", tool_name: "Agent", tool_input: { prompt, subagent_type: "general" } });

test("lo que se lee, cambiado a mano, se nota y se repone tal como estaba; no llega a contar como cierre", async (t) => {
  const { root, id } = await conOperacion(t), file = operationsFileOf(root), antes = readFileSync(file, "utf8"); assert.deepEqual(handEdited(root), []);
  cambia(file, "- Estado: authorized", "- Estado: closed");
  const [{ view, data }] = handEdited(root); assert.deepEqual([view, data], [false, true]);
  const estado = run(["status", ...opcion(root, id)]); assert.equal(estado.json.state, "authorized"); assert.equal(estado.json.hand_edited, "view"); assert.match(estado.json.warning, /sus datos están intactos[^]*operation reseal --root .* --id op-/);
  const repone = run(["reseal", ...opcion(root, id)]); assert.equal(repone.json.restored, "view", repone.err); assert.equal(readFileSync(file, "utf8"), antes);
  assert.equal(run(["reseal", ...opcion(root, id)]).json.resealed, false);
  // Sin la copia se rehace desde los datos, que no cambiaron.
  cambia(file, "- Estado: authorized", "- Estado: closed"); sinCopias(); assert.equal(run(["reseal", ...opcion(root, id)]).json.resealed, true); assert.equal(readFileSync(file, "utf8"), antes);
});

test("con los datos cambiados a mano se dice qué cambió, nada escribe encima, y un comando repone lo que el kit había registrado", async (t) => {
  const { root, id } = await conOperacion(t), file = operationsFileOf(root), antes = readFileSync(file, "utf8"); cambia(file, '"state": "authorized"', '"state": "running"');
  const estado = run(["status", ...opcion(root, id)]).json; assert.equal(estado.hand_edited, "data");
  assert.match(estado.warning, /state: «authorized» → «running»/); assert.match(estado.warning, /--id op-\S+ --restore yes\n/); assert.ok(estado.warning.includes(`--root "${resolve(root).replaceAll("\\", "/")}"`), "la ruta va completa"); assert.match(estado.warning, /--by "quién" --words "sus palabras"/); assert.doesNotMatch(estado.warning.replace(/op-[a-z0-9-]+/g, "op"), /git/);
  for (const args of [["pause"], ["cancel", "--json", j({ by: "Ana", words: "ya no" })], ["reseal"]]) { const r = run([args[0], ...opcion(root, id), ...args.slice(1)]); assert.equal(r.code, 1, args[0]); assert.match(r.json.error, /cambiaron sin pasar por el kit \(state: «authorized» → «running»\)[^]*--restore yes[^]*--by "quién"/); }
  assert.match(readFileSync(file, "utf8"), /"state": "running"/, "nada se escribió encima");
  const repone = run(["reseal", ...opcion(root, id), "--restore", "yes"]); assert.equal(repone.json.restored, "data", repone.out + repone.err); assert.deepEqual(repone.json.undone, ["state: «authorized» → «running»"]);
  assert.equal(readFileSync(file, "utf8"), antes); assert.deepEqual(handEdited(root), []); assert.equal(run(["pause", ...opcion(root, id)]).code, 0);
});

test("si la persona quiere los datos como quedaron, sus palabras lo dejan escrito donde se lee", async (t) => {
  // Un nombre sin palabras no acepta nada.
  { const { root, id } = await conOperacion(t); cambia(operationsFileOf(root), '"state": "authorized"', '"state": "running"'); const r = run(["reseal", ...opcion(root, id), "--by", "Ana"]); assert.equal(r.code, 1); assert.match(r.json.error, /cambiaron sin pasar por el kit/); }
  for (const args of [["--by", "Ana", "--words", "déjalo así"], ["--json", j({ by: "Ana", words: "déjalo así" })]]) {
    const { root, id } = await conOperacion(t), file = operationsFileOf(root); cambia(file, '"state": "authorized"', '"state": "running"');
    const r = run(["reseal", ...opcion(root, id), ...args]); assert.equal(r.json.accepted, true, r.out + r.err); assert.deepEqual(r.json.changes, ["state: «authorized» → «running»"]);
    assert.match(readFileSync(file, "utf8"), /^- aceptar los datos editados a mano — déjalo así \(Ana\)$/m); assert.equal(loadOperationStateSync(root, id).state, "running"); assert.deepEqual(handEdited(root), []);
  }
});

test("una operación «cerrada» a mano se dice aunque no quede otra abierta, no apaga la puerta ni se archiva, y se repone", async (t) => {
  const { root, id } = await conOperacion(t), file = operationsFileOf(root), antes = readFileSync(file, "utf8"); cambia(file, '"state": "authorized"', '"state": "closed"');
  const entrada = run(["entry", "--root", root]); assert.equal(entrada.code, 3); assert.equal(entrada.json.open, false); assert.match(entrada.json.instruction, /cambiaron sin pasar por el kit: state: «authorized» → «closed»[^]*--restore yes/);
  assert.match(await lanza(root), /todavía no salió[^]*cambiaron sin pasar por el kit/);
  for (const sub of ["pause", "plan"]) assert.match(run([sub, ...opcion(root, id), "--json", "{}"]).json.error, /cambiaron sin pasar por el kit/, `${sub} dice por qué, y no solo que está cerrada`);
  assert.equal(run(["compact", ...opcion(root, id), "--json", j({ apply: true })]).code, 1, "tampoco se archiva"); assert.equal(existsSync(join(dirname(file), "FASES-archivo")), false, "ni deja el archivo a medias");
  assert.equal(run(["reseal", ...opcion(root, id), "--restore", "yes"]).json.restored, "data"); assert.equal(readFileSync(file, "utf8"), antes); assert.equal(run(["entry", "--root", root]).json.open, true);
  // Y si de verdad la cerró la persona, lo dice ella: queda cerrada, con sus palabras.
  cambia(file, '"state": "authorized"', '"state": "closed"');
  assert.equal(run(["reseal", ...opcion(root, id), "--by", "Ana", "--words", "la doy por cerrada"]).json.accepted, true); assert.match(readFileSync(file, "utf8"), /— la doy por cerrada \(Ana\)$/m); assert.deepEqual(handEdited(root), []);
  assert.equal(run(["status", ...opcion(root, id)]).json.state, "closed");
});

test("de una cerrada de verdad se repone lo que se lee, y sus datos cambiados también", async (t) => {
  const { root, id } = await operacionCerrada(t), file = operationsFileOf(root), antes = readFileSync(file, "utf8");
  writeFileSync(file, antes.replace(/^- Verificación: .*$/m, "- Verificación: impecable")); assert.equal(run(["reseal", ...opcion(root, id)]).json.restored, "view"); assert.equal(readFileSync(file, "utf8"), antes);
  cambia(file, '"owner": "coordinador"', '"owner": "otro"'); assert.equal(run(["reseal", ...opcion(root, id), "--restore", "yes"]).json.restored, "data"); assert.equal(readFileSync(file, "utf8"), antes);
});

test("sin la copia de lo que el kit escribió no se repone solo: lo dice, y la persona puede aceptarlo", async (t) => {
  const { root, id } = await conOperacion(t), file = operationsFileOf(root); cambia(file, '"state": "authorized"', '"state": "running"'); sinCopias();
  const [{ restorable, changes }] = handEdited(root); assert.deepEqual([restorable, changes], [false, []]);
  assert.match(run(["status", ...opcion(root, id)]).json.warning, /no tiene una copia segura de lo último que escribió[^]*--by "quién" --words/); assert.doesNotMatch(run(["status", ...opcion(root, id)]).json.warning, /--restore/);
  const r = run(["reseal", ...opcion(root, id), "--restore", "yes"]); assert.equal(r.code, 1); assert.match(r.json.error, /no puede reponerlo/);
  assert.equal(run(["reseal", ...opcion(root, id), "--by", "Ana", "--words", "vale"]).json.accepted, true);
});

test("una copia que no es de la última escritura no se repone: sería volver a un estado más viejo", async (t) => {
  const { root, id } = await conOperacion(t), file = operationsFileOf(root), otro = join(root, "otro-temporal"); mkdirSync(otro);
  // El kit escribe otra vez desde donde esta copia no alcanza (otra máquina, otro temporal): aquí queda la de antes.
  assert.equal(run(["pause", ...opcion(root, id)], { env: { TEMP: otro, TMP: otro, TMPDIR: otro } }).code, 0); cambia(file, '"state": "paused"', '"state": "running"');
  assert.equal(handEdited(root)[0].restorable, false);
  const r = run(["reseal", ...opcion(root, id), "--restore", "yes"]); assert.equal(r.code, 1); assert.match(r.json.error, /no puede reponerlo/); assert.match(readFileSync(file, "utf8"), /"state": "running"/, "no volvió a la de antes");
});

test("unos datos que ya no se leen, o con un estado inventado, dicen qué hacer y se reponen", async (t) => {
  for (const [de, a, dice] of [['"state": "authorized",', '"state": "authorized"', /ya no se leen/], ['"state": "authorized"', '"state": "inventado"', /un estado que el kit no conoce \(inventado\)/]]) {
    const { root, id } = await conOperacion(t), file = operationsFileOf(root), antes = readFileSync(file, "utf8"); cambia(file, de, a);
    for (const args of [["status", ...opcion(root, id)], ["entry", "--root", root]]) { const r = run(args); assert.notEqual(r.code, 0, args[0]); assert.match(r.out + r.err, dice, args[0]); assert.match(r.out + r.err, /operation reseal --id op-\S+ --restore yes/, args[0]); }
    assert.equal(run(["reseal", ...opcion(root, id), "--restore", "yes"]).json.restored, "data"); assert.equal(readFileSync(file, "utf8"), antes); assert.equal(run(["status", ...opcion(root, id)]).json.state, "authorized");
  }
});

test("fines de línea o espacios al final no son una edición; un bloque sin sello no se juzga; un sello que no se entiende cuenta como cambiado", async (t) => {
  const { root, id } = await conOperacion(t), file = operationsFileOf(root), texto = readFileSync(file, "utf8");
  writeFileSync(file, texto.replace(/\r?\n/g, "\r\n")); assert.deepEqual(handEdited(root), []); writeFileSync(file, texto.replace(/(- Último checkpoint: \S+)/, "$1   ")); assert.deepEqual(handEdited(root), []);
  writeFileSync(file, texto.replace(/<!-- vespi:sello .*-->\r?\n/, "").replace('"state": "authorized"', '"state": "paused"')); assert.deepEqual(handEdited(root), []); assert.equal(run(["resume", ...opcion(root, id)]).json.state !== undefined, true);
  const otra = await conOperacion(t), suyo = operationsFileOf(otra.root), antes = readFileSync(suyo, "utf8"); writeFileSync(suyo, antes.replace(/<!-- vespi:sello .*-->/, "<!-- vespi:sello 0000 -->").replace('"state": "authorized"', '"state": "running"'));
  // Con el sello ilegible no se sabe de qué escritura es el bloque: una copia con otros datos podría ser más vieja y no se repone (N1, 1).
  assert.deepEqual([handEdited(otra.root)[0]?.data, handEdited(otra.root)[0]?.restorable], [false, false]);
  const no = run(["reseal", ...opcion(otra.root, otra.id), "--restore", "yes"]); assert.equal(no.code, 1); assert.match(no.json.error, /no puede reponerlo/); assert.match(readFileSync(suyo, "utf8"), /"state": "running"/);
  assert.equal(run(["reseal", ...opcion(otra.root, otra.id), "--by", "Ana", "--words", "así está bien"]).json.accepted, true);
  // Si los datos son los mismos, la copia es la suya y solo se repone la línea.
  const igual = await conOperacion(t), tuyo = operationsFileOf(igual.root), como = readFileSync(tuyo, "utf8"); writeFileSync(tuyo, como.replace(/<!-- vespi:sello .*-->/, "<!-- vespi:sello 0000 -->"));
  assert.equal(handEdited(igual.root)[0]?.restorable, true); assert.equal(run(["reseal", ...opcion(igual.root, igual.id), "--restore", "yes"]).json.restored, "data"); assert.equal(readFileSync(tuyo, "utf8"), como);
});

test("reponer guarda aparte lo que reemplaza y dice dónde", async (t) => {
  const { root, id } = await conOperacion(t), file = operationsFileOf(root); cambia(file, '"state": "authorized"', '"state": "running"');
  const r = run(["reseal", ...opcion(root, id), "--restore", "yes"]); assert.equal(r.json.restored, "data");
  assert.match(readFileSync(r.json.replaced_kept_at, "utf8"), /"state": "running"/, "lo que había antes de reponer se puede recuperar");
});

test("la guardia no deja editar, vaciar, borrar ni mover OPERACIONES.md a mano, da el comando que sigue y no toca otros archivos", async (t) => {
  const { root } = await conOperacion(t); assert.equal(run(["migrate", "--root", root, "--json", j({ apply: true })]).code, 0); const file = operationsFileOf(root), posix = file.replace(/\\/g, "/"); assert.match(file, /OPERACIONES\.md$/); assert.deepEqual(handEdited(root), [], "mudarse no es editar"); const base = { session_id: `sello-${randomUUID()}` };
  const decide = (tool_name, tool_input) => { const salida = evento("pre_tool_use", root, { ...base, tool_name, tool_input }); return salida ? JSON.parse(salida).hookSpecificOutput : null; };
  for (const [tool_name, tool_input] of [["Edit", { file_path: file, old_string: "a", new_string: "b" }], ["Write", { file_path: file, content: "x" }], ["Bash", { command: `echo x >> "${posix}"` }], ["PowerShell", { command: `Set-Content "${file}" "x"` }]]) {
    const r = decide(tool_name, tool_input); assert.equal(r?.permissionDecision, "deny", tool_name); assert.match(r.permissionDecisionReason, /operation entry --root /); assert.doesNotMatch(r.permissionDecisionReason, /bloque(?:ó|ad)|prohib|exige/);
  }
  // Con la forma de Codex, que manda `turn_id` y parches.
  const enCodex = (tool_name, tool_input) => JSON.parse(evento("pre_tool_use", root, { ...base, turn_id: "t1", tool_name, tool_input }) || "{}").hookSpecificOutput?.permissionDecision ?? null;
  assert.equal(enCodex("apply_patch", { command: "*** Begin Patch\n*** Update File: OPERACIONES.md\n@@\n-a\n+b\n*** End Patch" }), "deny"); assert.equal(enCodex("apply_patch", { command: "*** Begin Patch\n*** Delete File: OPERACIONES.md\n*** End Patch" }), "deny");
  // Sin el archivo, la puerta de delegación deja de actuar.
  for (const [tool_name, tool_input] of [["Write", { file_path: file, content: "" }], ["Bash", { command: `rm "${posix}"` }], ["Bash", { command: `: > "${posix}"` }], ["Bash", { command: `mv "${posix}" otra.md` }], ["PowerShell", { command: `Remove-Item "${file}"` }]]) assert.equal(decide(tool_name, tool_input)?.permissionDecision, "deny", `${tool_name} ${j(tool_input).slice(0, 60)}`);
  // En Windows y macOS, el mismo archivo escrito en minúsculas.
  if (process.platform !== "linux") assert.equal(decide("Edit", { file_path: join(dirname(file), basename(file).toLowerCase()), old_string: "a", new_string: "b" })?.permissionDecision, "deny");
  assert.equal(decide("Bash", { command: `cat "${posix}"` }), null);
  const ajeno = join(root, "negocio"); mkdirSync(ajeno); writeFileSync(join(ajeno, "OPERACIONES.md"), "# Del negocio\n"); assert.equal(decide("Edit", { file_path: join(ajeno, "OPERACIONES.md"), old_string: "a", new_string: "b" }), null);
  // Un conflicto de fusión lo resuelve quien edita; el sello dirá si quedó distinto.
  appendFileSync(file, "\n<<<<<<< HEAD\nuno\n=======\notro\n>>>>>>> rama\n"); assert.equal(decide("Edit", { file_path: file, old_string: "a", new_string: "b" }), null);
});

test("se miran todas las operaciones del archivo, y entry lo dice también con otra abierta", async (t) => {
  const { root, id } = await conOperacion(t), otra = run(["hold", "--root", root, "--json", j({ goal: "segunda", owner: "Ana", authority: { spend: [] }, scope: "x", expected_effect: { kind: "none" }, done: "x", roles: ["worker", "verifier"], verifier: "otro" })]).json.id;
  const file = operationsFileOf(root), texto = readFileSync(file, "utf8"), ultima = texto.lastIndexOf('"state": "'), dato = /"state": "\w+"/.exec(texto.slice(ultima))[0]; assert.ok(texto.indexOf(`vespi:operacion ${id}`) !== texto.indexOf(`vespi:operacion ${otra}`));
  writeFileSync(file, texto.slice(0, ultima) + texto.slice(ultima).replace(dato, '"state": "paused"'));
  assert.equal(handEdited(root).length, 1, "la que está más abajo en el archivo también se mira");
  const entrada = run(["entry", "--root", root]); assert.equal(entrada.json.open, true); assert.match(entrada.json.instruction, /cambiaron sin pasar por el kit/);
});

test("si el estado cambió por otra vía, al cerrar el turno se dice una vez", async (t) => {
  const { root } = await conOperacion(t), session_id = `sello-${randomUUID()}`; cambia(operationsFileOf(root), "- Estado: authorized", "- Estado: closed");
  assert.match(evento("stop", root, { session_id }), /no es lo que el kit registró/); assert.doesNotMatch(evento("stop", root, { session_id }), /no es lo que el kit registró/);
  cambia(operationsFileOf(root), '"state": "authorized"', '"state": "closed"'); assert.match(evento("stop", root, { session_id }), /cambiaron sin pasar por el kit: state: «authorized» → «closed»/);
});

test("con los datos cambiados a mano no se lanza a nadie: ni abren la puerta ni la apagan", async (t) => {
  // Autorizada a mano: la puerta la vería lista para delegar.
  const sin = await conOperacion(t, { autorizar: false }); cambia(operationsFileOf(sin.root), '"state": "prepared"', '"state": "authorized"');
  assert.match(await lanza(sin.root), /cambiaron sin pasar por el kit[^]*--restore yes/);
  assert.equal(run(["reseal", ...opcion(sin.root, sin.id), "--restore", "yes"]).json.restored, "data"); assert.match(await lanza(sin.root), /preparada, sin autorizar/);
  // Con sus palabras, la persona acepta lo que hay, y la puerta vuelve a leer.
  cambia(operationsFileOf(sin.root), '"state": "prepared"', '"state": "authorized"'); assert.equal(run(["reseal", ...opcion(sin.root, sin.id), "--by", "Ana", "--words", "sí, la autoricé yo"]).json.accepted, true);
  assert.doesNotMatch(await lanza(sin.root) ?? "", /cambiaron sin pasar por el kit|sin autorizar/);
});

test("con el lanzamiento anotado antes de lanzar, la salida es el texto que sí pasa, y pasa una vez", async (t) => {
  const { root, id } = await conOperacion(t); writeFileSync(join(root, "encargo.md"), "# Encargo\n\nHaz x. Entrega: informe.md\n");
  const plan = run(["plan", ...opcion(root, id), "--json", j({ role: "worker", question: "Preparar", scope: "x", done_criterion: "presente", proof: "lectura", output: { path: "informe.md" }, commission_path: "encargo.md", timeoutMs: 600_000, nextCheckAt: new Date(Date.now() + 3_600_000).toISOString() })]); assert.equal(plan.code, 0, plan.out + plan.err);
  const anota = run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j({ externalExecutor: "ayudante", launchEvidence: "lo lanzo ahora" })]); assert.equal(anota.code, 0, anota.out + anota.err);
  const motivo = await lanza(root, "Eres un ayudante: haz la tarea t1"); assert.match(motivo, /Solo si todavía no lo lanzaste, lánzalo así/); assert.doesNotMatch(motivo, /operation cancel|hazlo y sigue/);
  const referencia = /@lore-task \S+ t1 sha256:[0-9a-f]{64}/.exec(motivo)?.[0]; assert.ok(referencia, motivo); assert.equal(await lanza(root, referencia), null);
  // Sin un lanzamiento que el host haya visto, confirmar no toca lo registrado: quien la hace sigue siendo quien era.
  const confirma = run(["confirm-delivery", ...opcion(root, id), "--task", "t1", "--json", j({ hostName: "opencode" })]); assert.equal(confirma.code, 1); assert.match(confirma.json.error, /sigue registrada como lanzada fuera por ayudante/);
  const tarea = () => loadOperationStateSync(root, id).tasks[0]; assert.deepEqual([tarea().state, tarea().executor.by], ["running", "ayudante"]);
  // El kit la vio salir: ya no se ofrece ni pasa otra vez.
  appendFileSync(join(root, ".lore-deliveries.jsonl"), `${j({ event: "post", operation: id, task: "t1", at: new Date().toISOString() })}\n`);
  assert.match(await lanza(root, referencia), /t1 ya está en marcha: espera su entrega/); assert.doesNotMatch(await lanza(root, "haz t1"), /lánzalo así/);
  const pide = run(["prompt", ...opcion(root, id), "--task", "t1"]).json; assert.equal(pide.launchable, false); assert.match(pide.launch_blocked_by, /ya salió/);
});

test("en Codex, una tarea solo registrada se ofrece con el nombre del subagente, que es lo que ahí se mira", async (t) => {
  const { root, id } = await conOperacion(t); writeFileSync(join(root, "encargo.md"), "# Encargo\n\nHaz x. Entrega: informe.md\n");
  assert.equal(run(["plan", ...opcion(root, id), "--json", j({ role: "worker", question: "Preparar", scope: "x", done_criterion: "presente", proof: "lectura", output: { path: "informe.md" }, commission_path: "encargo.md", timeoutMs: 600_000, nextCheckAt: new Date(Date.now() + 3_600_000).toISOString() })]).code, 0);
  assert.equal(run(["dispatch", ...opcion(root, id), "--task", "t1", "--json", j({ externalExecutor: "ayudante", launchEvidence: "lo lanzo ahora" })]).code, 0);
  const sellado = `gAAAAA${"x".repeat(40)}`, motivo = await delegationBlock({ cwd: root, session_id: "s", turn_id: "t", tool_name: "spawn_agent", tool_input: { task_name: "cualquiera", message: sellado } });
  assert.match(motivo, /Solo si todavía no lo lanzaste[^]*task_name "/); assert.doesNotMatch(motivo, /@lore-task/);
});
