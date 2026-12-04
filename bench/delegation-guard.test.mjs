import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createArtifact, operationEntry, transitionArtifact } from "../skills/vespi/core/operation-state.mjs";
import { planTask, taskPrompt } from "../skills/vespi/core/coordinator.mjs";
import { writeSessionRoot } from "../hooks/lore-state.mjs";
import { observeDelivery } from "../hooks/delivery-observer.mjs";
const guard = await import("../hooks/delegation-guard.mjs").catch(() => null);
const delegationBlock = guard?.delegationBlock ?? (async () => null);

const HOOK = fileURLToPath(new URL("../hooks/delegation-guard.mjs", import.meta.url));
const E26 = JSON.parse(readFileSync(new URL("./fixtures/e27-e26-probes.json", import.meta.url), "utf8"));
const hash = (text) => createHash("sha256").update(text).digest("hex");

function fixture({ operation = true, operationState, exception = null, taskState = "proposed", sources = ["encargo.md"] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "lore-delegation-"));
  mkdirSync(join(root, "lore"), { recursive: true });
  writeFileSync(join(root, "CLAUDE.md"), "# Test tree\n");
  writeFileSync(join(root, "lore", "index.md"), "# Index\n");
  mkdirSync(join(root, "salida"));
  writeFileSync(join(root, "encargo.md"), "# Encargo\n", "utf8");
  if (operation) {
    const artifact = createArtifact({ goal: "test delegation gate", owner: "test" });
    if (operationState) artifact.state = operationState;
    artifact.tasks = [{ id: "t1", state: taskState, output: { path: "salida/result.md" }, sources, observations: exception ? [{ text: exception }] : [] }];
    writeFileSync(join(root, "FASES.md"), `# FASES\n\n## Operaciones\n\n<!-- vespi:operacion ${artifact.id} -->\n\n\`\`\`json\n${JSON.stringify(artifact)}\n\`\`\`\n<!-- /vespi:operacion ${artifact.id} -->\n`, "utf8");
  }
  return root;
}

function call(root, tool, input) {
  const result = spawnSync(process.execPath, [HOOK], { cwd: root, input: JSON.stringify({ cwd: root, tool_name: tool, tool_input: input }), encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout) : null;
}

test("blocks codex exec without a planned commission", async (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(operationEntry({ root }).open, true, "fixture contains an open operation");
  assert.match(await delegationBlock({ cwd: root, tool_name: "Bash", tool_input: { command: 'codex exec "Lee el código y arréglalo"' } }), /falta un encargo/);
  const result = call(root, "Bash", { command: 'codex exec "Lee el código y arréglalo"' });
  assert.equal(result.hookSpecificOutput.permissionDecision, "deny");
});

test("passes a planned task's existing commission", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(call(root, "Bash", { command: 'codex exec "Lee encargo.md"' }), null);
  assert.equal(call(root, "Bash", { command: 'codex exec "Lee encargo.md y crea salida.md"' }), null);
});

test("blocks a commission path that does not exist", (t) => {
  const root = fixture({ sources: ["encargo-no-existe.md"] }); t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = call(root, "Bash", { command: 'codex exec "Lee encargo-no-existe.md"' });
  assert.match(result.hookSpecificOutput.permissionDecisionReason, /no existe/);
});

test("does nothing when no operation is open", (t) => {
  const root = fixture({ operation: false }); t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(call(root, "Bash", { command: 'codex exec "sin encargo"' }), null);
});

test("does not trigger on grep text or version checks", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(call(root, "Bash", { command: 'grep "codex exec" archivo' }), null);
  assert.equal(call(root, "Bash", { command: "codex --version" }), null);
  assert.equal(call(root, "Bash", { command: "codex debug prompt-input" }), null);
});

test("distinguishes launch help, script mentions and PowerShell file writes from delegation", async (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "report.sh"), "# Mention codex exec in the report\nprintf '%s\\n' 'codex exec and opencode run'\n");
  for (const command of ["codex exec --help", "opencode run --help", "./report.sh"]) {
    assert.equal(await delegationBlock({ cwd: root, tool_name: "Bash", tool_input: { command } }), null, command);
  }
  const command = "@'\ncodex exec is the name of the CLI command\n'@ | Set-Content note.txt";
  const shell = { cwd: root, tool_name: "exec_command", tool_input: { cmd: command, shell: "powershell" } };
  assert.equal(await delegationBlock(shell), null);
  shell.tool_input.cmd += "\ncodex exec unplanned";
  assert.match(await delegationBlock(shell), /falta un encargo/);
});

test("reports which root and open operation were checked", async (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const reason = await delegationBlock({ cwd: root, tool_name: "Agent", tool_input: { prompt: "" } });
  assert.ok(reason.includes(root));
  assert.ok(reason.includes(operationEntry({ root }).id));
});

test("paused operations do not require a brief and cannot authorize another operation's launch", async (t) => {
  const root = fixture({ operationState: "paused" }); t.after(() => rmSync(root, { recursive: true, force: true }));
  const data = { cwd: root, tool_name: "Bash", tool_input: { command: "codex exec unplanned" } };
  assert.equal(await delegationBlock(data), null);
  const busy = fixture({ sources: [] }); t.after(() => rmSync(busy, { recursive: true, force: true }));
  const session_id = `delegation-paused-${Date.now()}-${Math.random()}`;
  writeSessionRoot(session_id, busy);
  data.session_id = session_id;
  data.tool_input.command = `codex exec "Lee ${join(root, "encargo.md")}"`;
  assert.match(await delegationBlock(data), /falta un encargo/);
});

test("a terminal workdir can select a distinct active operation only with its planned brief", async (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const workdir = fixture({ operationState: "authorized" }); t.after(() => rmSync(workdir, { recursive: true, force: true }));
  rmSync(join(workdir, "CLAUDE.md"));
  const session_id = `delegation-workdir-${Date.now()}-${Math.random()}`;
  writeSessionRoot(session_id, root);
  const data = { cwd: workdir, session_id, tool_name: "Bash", tool_input: { workdir, command: `codex exec "Lee ${join(workdir, "encargo.md")}"` } };
  assert.equal(await delegationBlock(data), null);
  data.tool_input.command = `codex exec "Lee ${join(root, "encargo.md")}"`;
  assert.equal(await delegationBlock(data), null, "the worker can run elsewhere while using the session's explicit brief");
  data.tool_input.command = `codex exec "Lee ${join(workdir, "unplanned", "encargo.md")}"`;
  assert.match(await delegationBlock(data), /falta un encargo/);
  data.tool_input.command = "codex exec unplanned";
  assert.match(await delegationBlock(data), /falta un encargo/);
});

test("native guard and observer agree on the explicit operation in a distinct cwd", async (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = fixture(); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const session_id = `delegation-native-root-${Date.now()}-${Math.random()}`;
  writeSessionRoot(session_id, root);
  let artifact = createArtifact({ goal: "native delegation", owner: "test", scope: "scope", expected_effect: { kind: "none" }, done: "done", roles: ["worker"], verifier: "verify" });
  artifact = transitionArtifact(artifact, { state: "authorized", note: "test" });
  artifact = planTask(artifact, { role: "worker", question: "inspect the brief", scope: "scope", done_criterion: "done", proof: "proof", output: { path: "salida/result.md" }, sources: ["encargo.md"], timeoutMs: 60000, nextCheckAt: new Date(Date.now() + 60000).toISOString() }).artifact;
  writeFileSync(join(cwd, "FASES.md"), `## Operaciones\n\n<!-- vespi:operacion ${artifact.id} -->\n\n\`\`\`json\n${JSON.stringify(artifact)}\n\`\`\`\n<!-- /vespi:operacion ${artifact.id} -->\n`);
  const task = taskPrompt(artifact, "t1");
  const data = { cwd, session_id, tool_name: "Agent", tool_input: { prompt: task.reference } };
  assert.equal(await delegationBlock(data), null);
  const pre = await observeDelivery("pre", data);
  assert.equal(pre.hookSpecificOutput.updatedInput.prompt, task.prompt);
  await observeDelivery("post", { ...data, tool_input: { prompt: task.prompt } });
  assert.equal(readFileSync(join(cwd, ".lore-deliveries.jsonl"), "utf8").trim().split("\n").length, 2);
  assert.equal(existsSync(join(root, ".lore-deliveries.jsonl")), false);
  const wrong = { ...data, tool_input: { prompt: task.reference.replace(/[0-9a-f]{64}$/, "f".repeat(64)) } };
  assert.match(await delegationBlock(wrong), /falta un encargo/);
  writeFileSync(join(root, "FASES.md"), readFileSync(join(cwd, "FASES.md")));
  assert.match(await delegationBlock(data), /dos raíces/);
});

test("a launcher's positional identifier resolves the exact planned path in its prompt", async (t) => {
  const root = fixture({ sources: ["docs/encargos/999-prueba.md"] }); t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "docs", "encargos");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "999-prueba.md"), "# Planned brief\n");
  writeFileSync(join(root, "lanzar-encargo-codex.sh"), `#!/bin/bash\nE="$1"; M="$2"\nnohup codex exec -m "$M" "Lee ${dir.replaceAll("\\", "/")}/$E.md y ejecuta"\n`);
  const data = { cwd: root, tool_name: "Bash", tool_input: { command: "bash ./lanzar-encargo-codex.sh 999-prueba sol medium" } };
  assert.equal(await delegationBlock(data), null);
  data.tool_input.command = "bash ./lanzar-encargo-codex.sh 998-distinto sol medium";
  assert.match(await delegationBlock(data), /falta un encargo/);
  writeFileSync(join(root, "lanzar-encargo-codex.sh"), `#!/bin/bash\nE="$1"\nnohup codex exec "Lee ${dir.replaceAll("\\", "/")}/$E.md"\ncodex exec "segundo trabajo sin encargo"\n`);
  data.tool_input.command = "bash ./lanzar-encargo-codex.sh 999-prueba";
  assert.match(await delegationBlock(data), /falta un encargo/);
});

test("blocks Claude Code Agent without a commission in the prompt", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = call(root, "Agent", { prompt: "Implementa esto sin encargo." });
  assert.equal(result.hookSpecificOutput.permissionDecision, "deny");
});

test("Codex spawn_agent and the Agent alias read message and accept only a task reference", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const probe of E26.delegation.filter(({ id }) => ["e26-19", "e26-20", "e26-21"].includes(id))) {
    if (probe.id !== "e26-21") assert.equal(probe.baseline, "", `${probe.id}: E26 passed through without a decision`);
    else assert.match(probe.baseline, /permissionDecision":"deny/, "E26's prompt spelling masked the message-field leak");
    assert.equal(call(root, probe.tool_name, probe.tool_input)?.hookSpecificOutput?.permissionDecision, "deny", probe.id);
  }
  let artifact = createArtifact({ goal: "native delegation", owner: "test", scope: "scope", expected_effect: { kind: "none" }, done: "done", roles: ["worker"], verifier: "verify" });
  artifact = transitionArtifact(artifact, { state: "authorized", note: "test" });
  artifact = planTask(artifact, { role: "worker", question: "inspect the brief", scope: "scope", done_criterion: "done", proof: "proof", output: { path: "salida/result.md" }, sources: ["encargo.md"], timeoutMs: 60000, nextCheckAt: new Date(Date.now() + 60000).toISOString() }).artifact;
  writeFileSync(join(root, "FASES.md"), `# FASES\n\n## Operaciones\n\n<!-- vespi:operacion ${artifact.id} -->\n\n\`\`\`json\n${JSON.stringify(artifact)}\n\`\`\`\n<!-- /vespi:operacion ${artifact.id} -->\n`, "utf8");
  const reference = taskPrompt(artifact, "t1").reference;
  assert.equal(call(root, "spawn_agent", { message: reference }), null);
  assert.equal(call(root, "Agent", { message: reference }), null);
});

test("recognizes garden shell launchers across Bash, PowerShell and cmd forms", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "iniciar.ps1"), "codex exec sin-encargo\n", "utf8");
  for (const probe of E26.delegation.filter(({ id }) => Number(id.slice(4)) >= 25)) {
    assert.equal(probe.baseline.prefilter, "", `${probe.id}: E26's manifest filter did not invoke the guard`);
    const result = call(root, probe.tool_name, probe.tool_input);
    assert.equal(result?.hookSpecificOutput?.permissionDecision, "deny", probe.id);
  }
  for (const [tool, input] of [
    ["Bash", { command: "bash -lc 'codex exec sin-encargo'" }],
    ["Bash", { command: "bash -c 'codex exec sin-encargo'" }],
    ["Bash", { command: "sh -c 'codex exec sin-encargo'" }],
    ["Bash", { command: "pwsh -Command 'codex exec sin-encargo'" }],
    ["Bash", { command: 'powershell -File iniciar.ps1' }],
    ["Bash", { command: 'cmd /c "CODEX.EXE exec sin-encargo"' }],
    ["Bash", { command: 'cmd.exe /d /c "CODEX.EXE exec sin-encargo"' }],
    ["PowerShell", { command: "codex exec sin-encargo" }],
  ]) {
    const result = call(root, tool, input);
    assert.equal(result?.hookSpecificOutput?.permissionDecision, "deny", `${tool}: ${input.command}`);
  }
  const manifest = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  const group = manifest.hooks.PreToolUse.find((item) => item.matcher?.split("|").includes("PowerShell"));
  assert.ok(group?.hooks?.some((hook) => hook.command?.includes("delegation-guard.mjs")));
  const filter = group.hooks[0].command.match(/pattern='([^']+)'/)[1].replaceAll("[:alnum:]", "A-Za-z0-9").replaceAll("[[:space:]]", "\\s");
  for (const command of [...E26.delegation.filter(({ id }) => Number(id.slice(4)) >= 25).map(({ tool_input }) => tool_input.command), "bash -c 'codex exec sin-encargo'", "sh -c 'codex exec sin-encargo'", "powershell -File iniciar.ps1"]) {
    assert.match(JSON.stringify({ tool_name: "Bash", tool_input: { command } }).toLowerCase(), new RegExp(filter), command);
  }
});

test("allows an exception only when its exact payload was observed first", (t) => {
  const payload = "Claude -p 'trabajo excepcional'";
  const exception = `DELEGATION_EXCEPTION sha256:${hash(payload)} by=Andrés reason=prueba_controlada`;
  const unregistered = fixture(); t.after(() => rmSync(unregistered, { recursive: true, force: true }));
  const denied = call(unregistered, "Bash", { command: payload });
  assert.equal(denied.hookSpecificOutput.permissionDecision, "deny", "the exact command must be recorded before it is allowed");
  const root = fixture({ exception }); t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(call(root, "Bash", { command: payload }), null);
  const spent = join(root, ".lore-delegation-exceptions");
  assert.equal(call(root, "Bash", { command: payload }).hookSpecificOutput.permissionDecision, "deny", "the exception is consumable once");
  assert.equal(existsSync(spent), true, "consumption leaves an audit record");
  const cited = fixture({ exception: `Example: ${exception}` }); t.after(() => rmSync(cited, { recursive: true, force: true }));
  assert.equal(call(cited, "Bash", { command: payload }).hookSpecificOutput.permissionDecision, "deny", "a cited example is not an authorization");
  const prefix = fixture({ exception: exception.replace(hash(payload), `${hash(payload)}a`) }); t.after(() => rmSync(prefix, { recursive: true, force: true }));
  assert.equal(call(prefix, "Bash", { command: payload }).hookSpecificOutput.permissionDecision, "deny", "a non-64-character hash is rejected");
});

test("anchors the operation at the persistent session root", async (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "child"); mkdirSync(cwd);
  const session_id = `delegation-${Date.now()}-${Math.random()}`;
  writeSessionRoot(session_id, root);
  const reason = await delegationBlock({ cwd, session_id, tool_name: "Bash", tool_input: { command: "codex exec sin encargo" } });
  assert.match(reason, /falta un encargo/);
  const other = fixture({ operation: false }); t.after(() => rmSync(other, { recursive: true, force: true }));
  const otherId = `delegation-other-${Date.now()}-${Math.random()}`;
  writeSessionRoot(otherId, other);
  assert.equal(await delegationBlock({ cwd: root, session_id: otherId, tool_name: "Bash", tool_input: { command: "codex exec sin encargo" } }), null);
});

test("area operation does not govern a project without its own operation", async (t) => {
  const area = fixture(); t.after(() => rmSync(area, { recursive: true, force: true }));
  const project = join(area, "projects", "leaf");
  mkdirSync(join(project, "lore"), { recursive: true });
  writeFileSync(join(project, "AGENTS.md"), "# Project\n");
  writeFileSync(join(project, "lore", "index.md"), "# Index\n");
  writeFileSync(join(project, "FASES.md"), "# No project operation\n");
  const result = await delegationBlock({ cwd: project, tool_name: "Agent", tool_input: { prompt: "Revisar" } });
  assert.equal(result, null);
});

test("opening and the gate select the same regular state file and report its real path", async (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "CLAUDE.md"), "# Test tree\n- `notas/estado.md`\n- `FASES.md`\n");
  mkdirSync(join(root, "notas", "estado.md"), { recursive: true });
  const state = join(root, "FASES.md");
  assert.equal(operationEntry({ root }).file_to_open, state);
  assert.match(await delegationBlock({ cwd: root, tool_name: "Bash", tool_input: { command: "codex exec sin encargo" } }), /falta un encargo/);
  writeFileSync(state, "## Operaciones\n\n<!-- vespi:operacion op-rota -->\n\n```json\n{ estado roto\n```\n<!-- /vespi:operacion op-rota -->\n");
  assert.match(await delegationBlock({ cwd: root, tool_name: "Bash", tool_input: { command: "codex exec sin encargo" } }), new RegExp(state.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("detects direct launches and Bash/sh wrappers used by the garden", {
  skip: process.platform !== "win32" && "usa rutas de PowerShell con barra invertida, propias de Windows",
}, (t) => {
  const root = fixture({ taskState: "running", sources: ["brief source.md"] }); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "brief source.md"), "brief", "utf8");
  writeFileSync(join(root, "lanzar.ps1"), 'codex exec "sin encargo"\n', "utf8");
  for (const path of [".\\lanzar.ps1", "./lanzar.ps1"]) {
    assert.match(call(root, "Bash", { command: `pwsh -NoProfile -File ${path}` }).hookSpecificOutput.permissionDecisionReason, /falta un encargo/);
  }
  for (const command of [
    `bash -c 'CoDeX exec brief source.md'`,
    `sh -c 'codex exec brief source.md'`,
    `C:\\tools\\CODEX.EXE exec "brief source.md"`,
    `/usr/bin/codex exec "brief source.md"`,
    `codex exec "${join(root, "brief source.md")}"`,
    `codex exec "missing.md then brief source.md"`,
  ]) assert.equal(call(root, "Bash", { command }), null, command);
  for (const command of ["codex exec without-it", "opencode run without-it", "claude -p without-it"]) {
    assert.match(call(root, "Bash", { command }).hookSpecificOutput.permissionDecisionReason, /falta un encargo/);
  }
  for (const command of ["codex exec brief source.md", "opencode run brief source.md", "claude -p brief source.md"]) {
    assert.equal(call(root, "Bash", { command }), null, command);
  }
  const sibling = call(root, "Bash", { command: "cat brief source.md && codex exec without-it" });
  assert.match(sibling.hookSpecificOutput.permissionDecisionReason, /falta un encargo/);
  const two = call(root, "Bash", { command: "codex exec brief source.md && codex exec without-it" });
  assert.match(two.hookSpecificOutput.permissionDecisionReason, /falta un encargo/);
});

test("POSIX backslash escapes retain their shell meaning while Windows paths stay literal", async (t) => {
  const root = fixture({ taskState: "running" }); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "lexico.sh"), 'c\\odex exec "Fixture"\n', "utf8");
  assert.match(await delegationBlock({ cwd: root, tool_name: "Bash", tool_input: { command: "bash ./lexico.sh" } }), /falta un encargo/);
  const windows = await delegationBlock({ cwd: root, tool_name: "PowerShell", tool_input: { command: 'pwsh -NoProfile -Command \'CODEX.EXE exec "Revisa C:\\jardin\\proyecto"\'' } });
  assert.match(windows, /falta un encargo/);
});

test("requires a regular exact brief file, not a directory or suffix lookalike", (t) => {
  const root = fixture({ sources: ["encargo.md", "folder encargo.md"] }); t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "folder encargo.md"));
  assert.match(call(root, "Bash", { command: "codex exec encargo.md.bak" }).hookSpecificOutput.permissionDecisionReason, /falta un encargo/);
  assert.match(call(root, "Bash", { command: "codex exec 'folder encargo.md'" }).hookSpecificOutput.permissionDecisionReason, /no existe un encargo regular/);
});

test("inspects local launchers and binds the brief to the launch arguments", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "lanzar.sh"), "#!/bin/sh\nnohup timeout 30 codex exec \"$1\"\n", "utf8");
  const denied = call(root, "Bash", { command: "bash ./lanzar.sh" });
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /falta un encargo/);
  assert.equal(call(root, "Bash", { command: "bash ./lanzar.sh encargo.md" }), null);
  assert.equal(call(root, "Bash", { command: "cat ./lanzar.sh" }), null, "reading the launcher does not execute it");
  writeFileSync(join(root, "grande.sh"), `# ${"x".repeat(262145)}`, "utf8");
  assert.match(call(root, "Bash", { command: "bash ./grande.sh encargo.md" }).hookSpecificOutput.permissionDecisionReason, /supera 256 KiB/);
  const exact = "bash ./lanzar.sh";
  const exception = fixture({ exception: `DELEGATION_EXCEPTION sha256:${hash(exact)} by=Andrés reason=caso_script` });
  t.after(() => rmSync(exception, { recursive: true, force: true }));
  writeFileSync(join(exception, "lanzar.sh"), "#!/bin/sh\nnohup timeout 30 codex exec \"$1\"\n", "utf8");
  assert.equal(call(exception, "Bash", { command: exact }), null, "the exception hashes the exact shell invocation");
  assert.equal(call(exception, "Bash", { command: exact }).hookSpecificOutput.permissionDecision, "deny");
});

test("campaign launcher fixture blocks without a planned task brief and passes with it", async (t) => {
  const root = fixture({ sources: ["operations/garden/e13-puerta-delegar/encargo-d.md"] }); t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = join(root, "operations/garden/lanzar.sh");
  const brief = join(root, "operations/garden/e13-puerta-delegar/encargo-d.md");
  mkdirSync(join(root, "operations/garden/e13-puerta-delegar"), { recursive: true });
  mkdirSync(join(root, "operations/garden"), { recursive: true });
  writeFileSync(brief, "# E13d\n", "utf8");
  writeFileSync(join(root, "operations/garden/e13-puerta-delegar/encargo-viejo.md"), "# Old task\n", "utf8");
  writeFileSync(script, readFileSync(new URL("./fixtures/campaign-lanzar.sh", import.meta.url), "utf8"), "utf8");
  const launch = "e13-puerta-delegar encargo-d.md gpt-6-luna high 60 run.log salida/00-leido.txt";
  const denied = call(root, "Bash", { command: `bash ./operations/garden/lanzar.sh e13-puerta-delegar encargo-viejo.md gpt-6-luna high 60 run.log salida/00-leido.txt` });
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /falta un encargo/);
  assert.equal(call(root, "Bash", { command: `bash ./operations/garden/lanzar.sh ${launch}` }), null);
  assert.equal(call(root, "Bash", { command: `cd operations/garden && bash ./lanzar.sh e13-puerta-delegar encargo-viejo.md gpt-6-luna high 60 run.log salida/00-leido.txt` }).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(call(root, "Bash", { command: `cd operations/garden && bash ./lanzar.sh ${launch}` }), null);
});

test("accepts the native operation prompt reference and observer-expanded prompt", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  let artifact = createArtifact({ goal: "native delegation", owner: "test", scope: "scope", expected_effect: { kind: "none" }, done: "done", roles: ["worker"], verifier: "verify" });
  artifact = transitionArtifact(artifact, { state: "authorized", note: "test" });
  artifact = planTask(artifact, { role: "worker", question: "inspect the brief", scope: "scope", done_criterion: "done", proof: "proof", output: { path: "salida/result.md" }, sources: ["encargo.md"], timeoutMs: 60000, nextCheckAt: new Date(Date.now() + 60000).toISOString() }).artifact;
  writeFileSync(join(root, "FASES.md"), `# FASES\n\n## Operaciones\n\n<!-- vespi:operacion ${artifact.id} -->\n\n\`\`\`json\n${JSON.stringify(artifact)}\n\`\`\`\n<!-- /vespi:operacion ${artifact.id} -->\n`, "utf8");
  const operationId = operationEntry({ root }).id;
  const prompt = taskPrompt(artifact, "t1");
  const ref = prompt.reference;
  assert.equal(call(root, "spawn_agent", { prompt: ref }), null);
  assert.equal(call(root, "Agent", { prompt: prompt.prompt }), null);
  assert.equal(call(root, "Agent", { prompt: `@lore-task ${operationId} t1 sha256:${"a".repeat(64)}` }).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(call(root, "Agent", { prompt: `# Task t1 of operation ${operationId}\nEncargo` }).hookSpecificOutput.permissionDecision, "deny");
});

test("accepts a native task with a commission and output but no sources", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  let artifact = createArtifact({ goal: "native delegation", owner: "test", scope: "scope", expected_effect: { kind: "none" }, done: "done", roles: ["worker"], verifier: "verify" });
  artifact = transitionArtifact(artifact, { state: "authorized", note: "test" });
  artifact = planTask(artifact, { role: "worker", question: "inspect the commission", scope: "scope", done_criterion: "done", proof: "proof", output: { path: "salida/result.md" }, commission: { path: "encargo.md" }, timeoutMs: 60000, nextCheckAt: new Date(Date.now() + 60000).toISOString() }).artifact;
  delete artifact.tasks[0].sources;
  writeFileSync(join(root, "FASES.md"), `# FASES\n\n## Operaciones\n\n<!-- vespi:operacion ${artifact.id} -->\n\n\`\`\`json\n${JSON.stringify(artifact)}\n\`\`\`\n<!-- /vespi:operacion ${artifact.id} -->\n`, "utf8");
  assert.equal(call(root, "Agent", { prompt: taskPrompt(artifact, "t1").reference }), null);
  assert.equal(call(root, "Agent", { prompt: taskPrompt(artifact, "t1").prompt }), null);
});

test("the Bash hook filters ordinary commands before starting Node", (t) => {
  const manifest = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  const command = manifest.hooks.PreToolUse.find((group) => group.matcher?.split("|").includes("Bash")).hooks[0].command;
  assert.ok(command.includes("read -r input"));
  // bash 3.2 (macOS /bin/bash) has no ${var,,}: case-insensitive matching uses nocasematch (bash >= 3.1).
  assert.ok(command.includes("shopt -s nocasematch") && command.includes("$input =~"));
  assert.ok(!command.includes(",,}"), "the prefilter must run on bash 3.2");
  assert.ok(command.includes(".sh"));
  assert.ok(command.includes("node"));
});

test("NC6 verifies the Bash entry point reaches the shared guard", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const candidate = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  const registered = (manifest) => manifest.hooks.PreToolUse.some((group) => group.matcher?.split("|").includes("Bash")
    && group.hooks?.some((hook) => hook.command?.includes("delegation-guard.mjs")));
  assert.equal(registered(candidate), true, "the candidate manifest invokes the guard for Bash");
  assert.equal(call(root, "Bash", { command: "codex exec no-brief" }).hookSpecificOutput.permissionDecision, "deny", "the manifest entry point denies it");
});

// Humo real en Codex (2026-11-28): en Windows Codex ejecuta `commandWindows` (o `command`) sin el campo
// `shell`, así que el prefiltro de bash y `${CLAUDE_PLUGIN_ROOT}` no corrían: la puerta y la apertura
// quedaban mudas. Cada handler declara un `commandWindows` que no depende del intérprete; aquí se ejecuta
// por cmd.exe y por PowerShell, con CLAUDE_PLUGIN_ROOT en el entorno como lo pone Codex.
test("every hook declares a commandWindows that runs the same guard under cmd.exe and PowerShell", { skip: process.platform !== "win32" }, (t) => {
  const manifest = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  const handlers = Object.values(manifest.hooks).flat().flatMap((group) => group.hooks ?? []);
  assert.ok(handlers.length > 0 && handlers.every((handler) => typeof handler.commandWindows === "string" && !/\$\{|read -r|shopt/.test(handler.commandWindows)));
  const gate = handlers.find((handler) => handler.command.includes("delegation-guard.mjs")).commandWindows;
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "") };
  const input = JSON.stringify({ cwd: root, tool_name: "Bash", tool_input: { command: 'codex exec "Sin encargo"' } });
  const shells = [["cmd.exe", ["/d", "/s", "/c", gate]], ["powershell.exe", ["-NoProfile", "-Command", gate]]];
  for (const [shell, args] of shells) {
    const result = spawnSync(shell, args, { cwd: root, input, env, encoding: "utf8", windowsVerbatimArguments: shell === "cmd.exe" });
    assert.equal(result.status, 0, `${shell}: ${result.stderr}`);
    assert.equal(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision, "deny", `${shell} runs the gate`);
  }
});

// E32: Codex lanza comandos de terminal con la herramienta `exec_command`; el núcleo ya la entiende,
// pero si el matcher no la nombra, el hook nunca se dispara en Codex.
test("the delegation gate matcher selects Codex exec_command, and its entry point denies a launch without a brief", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  const gate = manifest.hooks.PreToolUse.find((group) => group.hooks?.some((hook) => hook.command?.includes("delegation-guard.mjs")));
  assert.ok(gate.matcher.split("|").includes("exec_command"), "the gate matcher names exec_command");
  assert.equal(call(root, "exec_command", { command: 'codex exec "Resume FASES.md"' }).hookSpecificOutput.permissionDecision, "deny");
});

test("Codex native delegation is gated under a namespaced name, an items payload, or an unreadable one", (t) => {
  // E33 (2026-11-28): en Codex real, un spawn_agent sin encargo pasó con la operación abierta; su registro de
  // sesión lo nombra con namespace `collaboration`. Sin saber la forma exacta que llega al hook, la puerta no
  // deja pasar en silencio una delegación nativa que no puede leer.
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const deny = (tool, input) => call(root, tool, input)?.hookSpecificOutput?.permissionDecision;
  assert.equal(deny("collaboration.spawn_agent", { message: "Escribe hola sin encargo" }), "deny");
  assert.equal(deny("collaboration__spawn_agent", { message: "Escribe hola sin encargo" }), "deny");
  assert.equal(deny("spawn_agent", { items: [{ type: "text", text: "Escribe hola sin encargo" }] }), "deny");
  assert.equal(deny("spawn_agent", { task_name: "t1_worker" }), "deny");
  assert.equal(call(root, "spawn_agent", { items: [{ type: "text", text: "Lee encargo.md y escribe salida/result.md" }] }), null, "the brief named inside items passes");
});
