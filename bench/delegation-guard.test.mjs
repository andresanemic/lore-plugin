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
const guard = await import("../hooks/delegation-guard.mjs").catch(() => null);
const delegationBlock = guard?.delegationBlock ?? (async () => null);

const HOOK = fileURLToPath(new URL("../hooks/delegation-guard.mjs", import.meta.url));
const hash = (text) => createHash("sha256").update(text).digest("hex");

function fixture({ operation = true, exception = null, taskState = "proposed", sources = ["encargo.md"] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "lore-delegation-"));
  mkdirSync(join(root, "salida"));
  writeFileSync(join(root, "encargo.md"), "# Encargo\n", "utf8");
  if (operation) {
    const artifact = createArtifact({ goal: "test delegation gate", owner: "test" });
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

test("blocks Claude Code Agent without a commission in the prompt", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = call(root, "Agent", { prompt: "Implementa esto sin encargo." });
  assert.equal(result.hookSpecificOutput.permissionDecision, "deny");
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

test("detects wrapped commands, routes, case, and independent invocations", (t) => {
  const root = fixture({ taskState: "running", sources: ["brief source.md"] }); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "brief source.md"), "brief", "utf8");
  for (const command of [
    `bash -c 'CoDeX exec brief source.md'`,
    `sh -c 'codex exec brief source.md'`,
    `pwsh -Command 'codex exec "brief source.md"'`,
    `cmd /c "codex exec brief source.md"`,
    `npx codex exec "brief source.md"`,
    `C:\\tools\\CODEX.EXE exec "brief source.md"`,
    `/usr/bin/codex exec "brief source.md"`,
    `codex exec "${join(root, "brief source.md")}"`,
    `codex exec "missing.md then brief source.md"`,
  ]) assert.equal(call(root, "Bash", { command }), null, command);
  const sibling = call(root, "Bash", { command: "cat brief source.md && codex exec without-it" });
  assert.match(sibling.hookSpecificOutput.permissionDecisionReason, /falta un encargo/);
  const two = call(root, "Bash", { command: "codex exec brief source.md && codex exec without-it" });
  assert.match(two.hookSpecificOutput.permissionDecisionReason, /falta un encargo/);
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
  writeFileSync(join(root, "grande.mjs"), `// ${"x".repeat(262145)}`, "utf8");
  assert.match(call(root, "Bash", { command: "node ./grande.mjs encargo.md" }).hookSpecificOutput.permissionDecisionReason, /supera 256 KiB/);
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
  const command = manifest.hooks.PreToolUse.find((group) => group.matcher === "Bash|Agent|Task").hooks[0].command;
  assert.ok(command.includes("read -r input"));
  assert.ok(command.includes("$input =~"));
  assert.ok(command.includes("cjs"));
  assert.ok(command.includes("node"));
});

test("NC6 compares the base and candidate manifests at the PreToolUse entry point", (t) => {
  const root = fixture(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const base = JSON.parse(execFileSync("git", ["show", "db2d90d:hooks/hooks.json"], { encoding: "utf8" }));
  const candidate = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  const registered = (manifest) => manifest.hooks.PreToolUse.some((group) => group.matcher?.split("|").includes("Bash")
    && group.hooks?.some((hook) => hook.command?.includes("delegation-guard.mjs")));
  assert.equal(registered(base), false, "the base manifest has no guard at the tool entry point");
  assert.equal(registered(candidate), true, "the candidate manifest invokes the guard for Bash");
  const effect = (manifest) => registered(manifest) ? call(root, "Bash", { command: "codex exec no-brief" }) : null;
  assert.equal(effect(base), null, "the base entry point lets the same launch proceed");
  assert.equal(effect(candidate).hookSpecificOutput.permissionDecision, "deny", "the candidate entry point denies it");
});
