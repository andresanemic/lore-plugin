import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("Claude Code y Codex registran el contexto de apertura junto a la guardia existente", () => {
  const hooks = JSON.parse(readFileSync(resolve(repo, "hooks/hooks.json"), "utf8"));
  const sessionStart = hooks.hooks.SessionStart;
  assert.equal(sessionStart.length, 2);
  assert.equal(sessionStart[0].hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/hooks/codex-guard.mjs" session_start');
  assert.equal(sessionStart[1].hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/hooks/session-opening-hook.mjs"');
  assert.deepEqual(Object.keys(hooks.hooks).sort(), ["PostToolUse", "PreCompact", "PreToolUse", "SessionStart", "Stop", "SubagentStart", "UserPromptSubmit"]);
  assert.ok(hooks.hooks.PreToolUse.length > 0 && hooks.hooks.PostToolUse.length > 0);
  assert.deepEqual(JSON.parse(readFileSync(resolve(repo, ".codex-plugin/plugin.json"), "utf8")).hooks, ["./hooks/hooks.json"]);
  assert.equal(JSON.parse(readFileSync(resolve(repo, ".claude-plugin/plugin.json"), "utf8")).name, "lore");
});
