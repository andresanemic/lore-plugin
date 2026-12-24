// Un delegado escribe donde su tarea declara: la guardia real, con la transcripción que deja el host.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { boundsReason, outOfBounds, taskOfAgent } from "../hooks/task-bounds.mjs";
import { operationsFileOf } from "../skills/vespi/core/operation-state.mjs";
import { conOperacion, futuro, j, opcion, run } from "./operation-cli-fixture.mjs";

const GUARDIA = resolve(dirname(fileURLToPath(import.meta.url)), "..", "hooks", "codex-guard.mjs");
// La raíz de las pruebas vive en la carpeta temporal, que siempre se permite: el árbol va aparte, bajo la carpeta de la persona.
const FUERA = join(homedir(), "lore-prueba-que-no-existe");

/** Una operación con su tarea y un delegado que la recibió. */
async function conDelegado(t, mas = {}, primer = null) {
  const { root, id } = await conOperacion(t);
  const spec = { role: "worker", question: "Preparar", scope: "x", done_criterion: "presente", proof: "lectura", output: { path: "informe.md" }, commission_path: "encargo.md", timeoutMs: 600_000, nextCheckAt: futuro(), ...mas };
  const plan = run(["plan", ...opcion(root, id), "--json", j(spec)]); assert.equal(plan.code, 0, plan.out + plan.err);
  const sesion = join(root, "sesion.jsonl"); mkdirSync(join(root, "sesion", "subagents"), { recursive: true });
  const linea = (type, content) => j({ type, message: { content } });
  writeFileSync(join(root, "sesion", "subagents", "agent-a1.jsonl"), [linea("system", "x"), linea("user", primer ?? `# Task t1 of operation ${id}\nRole: worker\n`), linea("user", `# Task t9 of operation ${id}\n`)].join("\n"));
  const usa = (tool_name, tool_input, quien = { agent_id: "a1", agent_type: "lore:lore-worker" }) => {
    const r = spawnSync(process.execPath, [GUARDIA, "pre_tool_use"], { encoding: "utf8", input: j({ session_id: `s-${id}`, transcript_path: sesion, cwd: root, hook_event_name: "PreToolUse", tool_name, tool_input, ...quien }) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
  };
  return { root, id, plan: plan.json, usa };
}

test("fuera de sus rutas se le niega, por edición y por terminal; dentro, en su entrega y en temporales, no", async (t) => {
  const { usa } = await conDelegado(t, { writable_paths: ["src", join(FUERA, "permitida")] });
  const ajena = join(FUERA, "otra", "a.md"), propia = join(FUERA, "permitida", "a.md"), posix = (path) => path.replace(/\\/g, "/");
  for (const [tool, input] of [["Write", { file_path: ajena }], ["Edit", { file_path: ajena }], ["NotebookEdit", { notebook_path: ajena }], ["Bash", { command: `echo a > "${posix(ajena)}"` }], ["Bash", { command: `cp x "${posix(ajena)}"` }], ["Write", { file_path: join(FUERA, "permitida-no", "a.md") }], ["Write", { file_path: join(FUERA, "permitida", "..", "otra.md") }]]) {
    const salida = usa(tool, input); assert.equal(salida?.permissionDecision, "deny", j(input));
    assert.match(salida.permissionDecisionReason, /t1 no puede escribir en .*Su encargo permite: src, .*informe\.md/);
  }
  for (const [tool, input] of [["Write", { file_path: propia }], ["Bash", { command: `echo a > "${posix(propia)}"` }], ["Write", { file_path: join(tmpdir(), "z.md") }], ["Bash", { command: "npm test > /dev/null 2>&1" }], ["Bash", { command: `cat "${posix(ajena)}"` }]]) assert.equal(usa(tool, input), null, j(input));
});

test("lanzado con la orden de leer su encargo: entregar no lo libera, y con dos tareas en ese archivo se niega lo que ninguna permite", async (t) => {
  const orden = "Read encargo.md and carry out that commission as written.", una = join(FUERA, "una"), dos = join(FUERA, "dos");
  const { root, id, usa } = await conDelegado(t, { writable_paths: [una] }, orden), en = (dir) => usa("Write", { file_path: join(dir, "a.md") })?.permissionDecision ?? null;
  assert.equal(en(una), null); assert.equal(en(dos), "deny");
  const segunda = run(["plan", ...opcion(root, id), "--json", j({ role: "worker", question: "Otra", scope: "x", done_criterion: "presente", proof: "lectura", output: { path: "otro.md" }, commission_path: "encargo.md", writable_paths: [dos], timeoutMs: 600_000, nextCheckAt: futuro() })]); assert.equal(segunda.code, 0, segunda.err);
  assert.equal(en(una), null); assert.equal(en(dos), null); assert.equal(en(join(FUERA, "tres")), "deny");
  assert.equal(usa("Write", { file_path: join(root, "encargo.md") })?.permissionDecision, "deny");
  writeFileSync(join(root, "informe.md"), "listo\n");
  for (const [task, output] of [["t1", "informe.md"], ["t2", "otro.md"]]) {
    writeFileSync(join(root, output), "listo\n");
    for (const [sub, carga] of [["dispatch", { hostName: "codex", model: "m", externalExecutor: "operador", launchEvidence: "x" }], ["receive", { status: "completed", summary: "s", evidence: ["e"], output: { path: output }, coverage: ["x"], notCovered: ["y"], hostName: "coordinador" }]]) { const r = run([sub, ...opcion(root, id), "--task", task, "--json", j(carga)]); assert.equal(r.code, 0, r.out + r.err); }
    assert.equal(en(join(FUERA, "tres")), "deny", `${task} entregada`);
  }
});

test("el encargo y el estado no los edita un delegado, declare rutas o no; la sesión principal edita el encargo, y el estado lo escribe el kit", async (t) => {
  for (const mas of [{}, { writable_paths: ["."] }]) {
    const { root, usa } = await conDelegado(t, mas);
    for (const path of [join(root, "encargo.md"), operationsFileOf(root)]) {
      const salida = usa("Write", { file_path: path }); assert.equal(salida?.permissionDecision, "deny", path);
      assert.match(salida.permissionDecisionReason, /los cambia quien coordina, no quien hace t1/);
      // Desde la 2.6.2 el estado nace en OPERACIONES.md, que tampoco edita a mano quien coordina: lo escribe el kit.
      const principal = usa("Write", { file_path: path }, {});
      if (path.endsWith("encargo.md")) assert.equal(principal, null, path);
      else { assert.equal(principal?.permissionDecision, "deny", path); assert.match(principal.permissionDecisionReason, /OPERACIONES\.md lo escribe el kit/); }
    }
    assert.equal(usa("Write", { file_path: join(root, "otro.md") }), null);
  }
});

test("con un comodín, un delegado tampoco toca su encargo, el estado ni lo que está fuera de sus rutas", async (t) => {
  const { root, usa } = await conDelegado(t, { commission_path: "salida/encargo.md", writable_paths: ["src"] });
  mkdirSync(join(root, "salida"), { recursive: true }); mkdirSync(join(root, "src"), { recursive: true }); for (const f of ["salida/a.md", "salida/b.md", "salida/c.md", "salida/encargo.md", "AAA.md", "AAB.md", "AAC.md", "src/a.js", "src/b.js"]) writeFileSync(join(root, f), "x\n");
  for (const [tool, command] of [["Bash", "rm salida/*.md"], ["Bash", "rm -f salida/*"], ["Bash", "sed -i s/x/y/ salida/*.md"], ["PowerShell", "Remove-Item salida\\*.md"], ["Bash", "rm *.md"]]) assert.equal(usa(tool, { command })?.permissionDecision, "deny", command);
  assert.equal(usa("Bash", { command: "rm src/*.js" }), null);
});
test("la operación también se busca donde trabaja el delegado, no solo donde se abrió la sesión", async (t) => {
  const { root, id, usa } = await conDelegado(t); const otra = await conDelegado(t);
  const abre = spawnSync(process.execPath, [GUARDIA, "session_start"], { encoding: "utf8", input: j({ session_id: `s-${id}`, cwd: otra.root, hook_event_name: "SessionStart", source: "startup" }) }); assert.equal(abre.status, 0, abre.stderr);
  assert.equal(usa("Write", { file_path: join(root, "encargo.md") })?.permissionDecision, "deny");
});

test("sin saber quién es el delegado o cuál es su tarea, no se niega nada", async (t) => {
  const libre = await conDelegado(t, { writable_paths: ["src"] }, "Haz esto, sin encargo del kit");
  const ajena = { file_path: join(FUERA, "a.md") };
  assert.equal(libre.usa("Write", ajena), null);
  const { usa } = await conDelegado(t, { writable_paths: ["src"] });
  assert.equal(usa("Write", ajena, { agent_id: "nadie" }), null); assert.equal(usa("Write", ajena, { agent_id: "../../x" }), null);
  assert.equal((await conDelegado(t)).usa("Write", ajena), null);
});

test("lanzado con la orden de leer su encargo tiene los mismos límites; con otra cosa, o si dos tareas comparten el archivo, no se elige", async (t) => {
  const ajena = { file_path: join(FUERA, "a.md") };
  for (const orden of ["Read encargo.md and carry out that commission as written.", "Lee encargo.md"]) {
    const { usa } = await conDelegado(t, { writable_paths: ["src"] }, orden);
    const salida = usa("Write", ajena); assert.equal(salida?.permissionDecision, "deny", orden); assert.match(salida.permissionDecisionReason, /t1 no puede escribir en/);
    assert.equal(usa("Write", { file_path: "src/a.md" }), null); assert.equal(usa("Write", { file_path: "encargo.md" })?.permissionDecision, "deny");
  }
  const { usa } = await conDelegado(t, { writable_paths: ["src"] }, "Read otro.md and carry out that commission as written."); assert.equal(usa("Write", ajena), null);
  const dos = await conDelegado(t, { writable_paths: ["src"] }, "Lee encargo.md");
  const otra = run(["plan", ...opcion(dos.root, dos.id), "--json", j({ role: "worker", question: "Otra", scope: "x", done_criterion: "y", proof: "z", output: { path: "otro.md" }, commission_path: "encargo.md", timeoutMs: 600_000, nextCheckAt: futuro() })]);
  assert.equal(otra.code, 0, otra.err); assert.equal(dos.usa("Write", ajena), null);
});

test("copiar junto al encargo, renombrar la entrega y usar /tmp es trabajo normal; el resto del estado sigue sin tocarse", async (t) => {
  const { root, usa } = await conDelegado(t, { writable_paths: ["borradores"], output: { path: "salida/informe.md" }, commission_path: "salida/encargo.md" });
  for (const command of ["cp borradores/a.md salida/informe.md", "mv salida/informe.tmp salida/informe.md", "mv salida/informe.md.tmp salida/informe.md", "npm test | tee /tmp/lore.log", "rm -f /tmp/x.log"]) assert.equal(usa("Bash", { command }), null, command);
  const libre = await conDelegado(t, { output: { path: "salida/informe.md" }, commission_path: "salida/encargo.md" }); mkdirSync(join(libre.root, "salida"));
  for (const command of ["cp borrador.md salida/", "mv borrador.md salida", "cp -t salida a.md b.md"]) assert.equal(libre.usa("Bash", { command }), null, command);
  for (const command of ["cp otro/encargo.md salida/", "rm -rf salida", `echo x > HOJA-${libre.id}.md`, "echo x > FASES-archivo/x.md", "echo x > .lore-verification/v.md"]) assert.match(libre.usa("Bash", { command })?.permissionDecisionReason ?? command, /los cambia quien coordina/, command);
  assert.ok(root);
});

test("a un delegado cuya tarea u operación se canceló se le dice que termine, y no escribe más", async (t) => {
  for (const que of ["tarea", "operación"]) {
    const { root, id, usa } = await conDelegado(t, { writable_paths: ["src"] });
    const r = que === "tarea" ? run(["cancel", ...opcion(root, id), "--task", "t1", "--json", j({ reason: "ya no hace falta" })]) : run(["cancel", ...opcion(root, id), "--json", j({ by: "Persona", words: "para" })]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(usa("Write", { file_path: join(FUERA, "a.md") })?.permissionDecisionReason ?? "pasó", /t1 se canceló.*Termina aquí/, que); assert.equal(usa("Write", { file_path: join(tmpdir(), "z.md") }), null);
  }
});

test("con la referencia sin expandir solo puede leer", async (t) => {
  const { root, usa } = await conDelegado(t, {}, `@lore-task op-x-0-00000000 t1 sha256:${"a".repeat(64)}\n`);
  for (const [tool, input] of [["Write", { file_path: join(root, "informe.md") }], ["Bash", { command: "echo a > informe.md" }]]) { const salida = usa(tool, input); assert.equal(salida?.permissionDecision, "deny"); assert.match(salida.permissionDecisionReason, /No tienes el encargo vigente/); }
  assert.equal(usa("Bash", { command: "cat informe.md" }), null);
});

test("la tarea sale del primer mensaje del delegado, no de uno que la cite después", async (t) => {
  const { root, id } = await conDelegado(t);
  assert.deepEqual(taskOfAgent({ agent_id: "a1", transcript_path: join(root, "sesion.jsonl") }), { task: "t1", operation: id });
  assert.equal(taskOfAgent({ agent_id: "a1" }), null); assert.equal(taskOfAgent({}), null);
});

test("borrar la carpeta que guarda el encargo o el estado también se niega, y los cachés del árbol pasan", () => {
  const root = FUERA, task = { id: "t1", commission_path: "encargos/a.md", writable_paths: ["src"], output: { path: "informe.md" } };
  const por = (path) => outOfBounds({ root, task, stateFile: join(root, "OPERACIONES.md"), paths: [join(root, path)] })[0]?.why ?? null;
  assert.deepEqual(["encargos", ".", "src/a.js", "src", "informe.md", "node_modules/.cache/x", "coverage/x", "lib/a.js", "src2/a.js", "informe.md.bak"].map(por),
    ["protected", "protected", null, null, null, null, null, "outside", "outside", "outside"]);
  assert.deepEqual([join(FUERA, "..", "ajeno", "coverage", "x"), join(FUERA, "..", ".cache", "x")].map((path) => outOfBounds({ root, task, stateFile: join(root, "OPERACIONES.md"), paths: [path] })[0]?.why), ["outside", "outside"], "un caché solo vale dentro del árbol");
  assert.match(boundsReason({ taskId: "t1", task, denied: [{ path: "lib", why: "outside" }] }), /lib\. Su encargo permite: src, informe\.md/);
});

test("el encargo dice dónde se puede escribir, y los comodines no se planifican", async (t) => {
  const { root, id } = await conDelegado(t, { writable_paths: ["src", "src"] });
  assert.match(run(["prompt", ...opcion(root, id), "--task", "t1"]).json.prompt, /^Write only in: src, the output and temporary files\./m);
  for (const writable_paths of [[], "src", [""], ["src/*.js"]]) await assert.rejects(conDelegado(t, { writable_paths }), /writable_paths/, j(writable_paths));
});

test("un delegado no cambia por la CLI una operación de quien lo lanzó; puede mirarla y usar la de otro árbol", async (t) => {
  const { root, id, usa } = await conDelegado(t);
  const cli = "node C:/kit/scripts/lore-plugin.mjs operation", aqui = `--root . --id ${id}`;
  for (const command of [`${cli} receive ${aqui} --task t1 --json '{}'`, `${cli} close ${aqui} --json '{}' | tail -1`, `node C:/kit/scripts/operation-cli.mjs current ${aqui}`]) {
    const salida = usa("Bash", { command }); assert.equal(salida?.permissionDecision, "deny", command);
    assert.match(salida.permissionDecisionReason, new RegExp(`${id} la cambia quien coordina, no quien hace t1`));
    assert.equal(usa("Bash", { command }, {}), null, "la sesión principal sí");
  }
  for (const command of [`${cli} status ${aqui}`, `${cli} count ${aqui}`, `${cli} prompt ${aqui} --task t1`, `${cli} receive --root "${join(root, "copia").replace(/\\/g, "/")}" --id ${id} --json '{}'`, `grep -n "operation close --id ${id}" notas.md`]) assert.equal(usa("Bash", { command }), null, command);
});

test("con el proyecto en /tmp y otra carpeta temporal del sistema, valen los archivos sueltos de /tmp y no las carpetas de al lado", { skip: process.platform === "win32" && "Windows no tiene /tmp" }, (t) => {
  const [root, vecina] = ["proyecto-", "vecina-"].map((nombre) => mkdtempSync(`/tmp/lore-${nombre}`)); t.after(() => { for (const dir of [root, vecina]) rmSync(dir, { recursive: true, force: true }); });
  const task = { id: "t1", commission_path: "encargo.md", writable_paths: ["src"], output: { path: "informe.md" } };
  const por = (path) => outOfBounds({ root, task, stateFile: join(root, "OPERACIONES.md"), paths: [path] })[0]?.why ?? null;
  assert.deepEqual([join(vecina, "a.md"), vecina, "/tmp/lore-suelto.log", join(tmpdir(), "z.md"), join(root, "src", "a.js")].map(por), ["outside", "outside", null, null, null]);
});
