import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { CONTENT_RECEIPT, expectedCodexHooks, inspectCodexContent, inspectCodexHooks, pluginContentHash, reportCodexHooks } from "./doctor-codex.mjs";

const kit = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = join(tmpdir(), "lore-doctor-codex");
const cli = join(kit, "scripts", "lore-plugin.mjs");

function fixture(config = "") {
  mkdirSync(fixtures, { recursive: true });
  const root = mkdtempSync(join(fixtures, "codex-doctor-"));
  const pluginRoot = join(root, "plugin");
  const codexHome = join(root, "codex-home");
  mkdirSync(join(pluginRoot, "hooks"), { recursive: true });
  mkdirSync(join(pluginRoot, ".codex-plugin"), { recursive: true });
  mkdirSync(codexHome, { recursive: true });
  writeFileSync(join(pluginRoot, "hooks", "hooks.json"), readFileSync(join(kit, "hooks", "hooks.json")));
  // Segundo manifiesto inline: prueba la enumeración de varios manifiestos sin depender de un hook retirado.
  writeFileSync(join(pluginRoot, "hooks", "codex-area-heritage.json"), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "node \"${PLUGIN_ROOT}/hooks/session-opening-hook.mjs\"" }] }] } }, null, 2));
  writeFileSync(join(pluginRoot, ".codex-plugin", "plugin.json"), JSON.stringify({ name: "lore", hooks: ["./hooks/hooks.json", "./hooks/codex-area-heritage.json"] }));
  const configPath = join(codexHome, "config.toml");
  writeFileSync(configPath, config, "utf8");
  return { root, pluginRoot, codexHome, configPath };
}

function trustedConfig(hooks) {
  return hooks.map((hook) => `[hooks.state."${hook.key}"]\ntrusted_hash = "${hook.hash}"`).join("\n\n") + "\n";
}

test("todos los hooks declarados tienen confianza vigente", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const hooks = expectedCodexHooks(f.pluginRoot);
  writeFileSync(f.configPath, trustedConfig(hooks), "utf8");
  const result = inspectCodexHooks({ pluginRoot: f.pluginRoot, codexHome: f.codexHome });
  assert.ok(result.length > 0);
  assert.ok(result.every((hook) => hook.status === "coincide con la config local"));
  assert.match(reportCodexHooks(result), /\/hooks en Codex es la autoridad para confianza y carga/);
  assert.doesNotMatch(reportCodexHooks(result), /confianza vigente/);
});

test("doctor codex sale con 0 cuando coinciden las definiciones y el recibo local", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const hooks = expectedCodexHooks(f.pluginRoot);
  writeFileSync(f.configPath, trustedConfig(hooks), "utf8");
  writeFileSync(join(f.pluginRoot, CONTENT_RECEIPT), `${pluginContentHash(f.pluginRoot)}\n`);
  const output = execFileSync(process.execPath, [cli, "doctor", "codex", "--plugin-root", f.pluginRoot], {
    encoding: "utf8", env: { ...process.env, CODEX_HOME: f.codexHome },
  });
  assert.match(output, /coincide con la config local/);
  assert.match(output, /\/hooks en Codex es la autoridad para confianza y carga/);
});

test("Codex descubre hooks/hooks.json por defecto si el manifiesto no declara hooks", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  writeFileSync(join(f.pluginRoot, ".codex-plugin", "plugin.json"), JSON.stringify({ name: "lore", version: "2.5.3" }));
  const hooks = expectedCodexHooks(f.pluginRoot);
  assert.ok(hooks.length > 0);
  assert.ok(hooks.every((hook) => hook.manifest === "hooks/hooks.json"));
  writeFileSync(f.configPath, trustedConfig(hooks), "utf8");
  assert.ok(inspectCodexHooks({ pluginRoot: f.pluginRoot, codexHome: f.codexHome }).every((hook) => hook.status === "coincide con la config local"));
});

test("un hash anterior se informa con la acción de confianza", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const hooks = expectedCodexHooks(f.pluginRoot);
  hooks[0].hash = "sha256:old";
  writeFileSync(f.configPath, trustedConfig(hooks), "utf8");
  const result = inspectCodexHooks({ pluginRoot: f.pluginRoot, codexHome: f.codexHome });
  assert.equal(result[0].status, "distinto en la config local");
  assert.match(reportCodexHooks(result), /\/hooks en Codex es la autoridad/);
});

test("la entrada ausente se informa como faltante", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const result = inspectCodexHooks({ pluginRoot: f.pluginRoot, codexHome: f.codexHome });
  assert.ok(result.every((hook) => hook.status === "no figura en la config local"));
});

test("un handler que el diagnóstico no puede interpretar queda nombrado y no se declara sano", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const manifestPath = join(f.pluginRoot, "hooks", "hooks.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.hooks.SessionStart[0].hooks.push({ type: "future-hook" });
  writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");
  const supported = expectedCodexHooks(f.pluginRoot).filter((hook) => hook.status !== "hook no verificable");
  writeFileSync(f.configPath, trustedConfig(supported), "utf8");
  const report = reportCodexHooks(inspectCodexHooks({ pluginRoot: f.pluginRoot, codexHome: f.codexHome }));
  assert.match(report, /hook no verificable/);
  assert.doesNotMatch(report, /Todos los hooks declarados.*confianza vigente/);
});

test("enumera ambos manifiestos y no da el alta completa si solo uno tiene confianza", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const hooks = expectedCodexHooks(f.pluginRoot);
  const current = hooks.filter((hook) => hook.manifest === "hooks/hooks.json");
  writeFileSync(f.configPath, trustedConfig(current), "utf8");
  const result = inspectCodexHooks({ pluginRoot: f.pluginRoot, codexHome: f.codexHome });
  const report = reportCodexHooks(result);
  assert.ok(result.some((hook) => hook.manifest === "hooks/codex-area-heritage.json"));
  assert.match(report, /codex-area-heritage\.json.*no figura en la config local/);
  assert.doesNotMatch(report, /Todos los hooks declarados en los manifiestos.*vigente/);
  assert.match(pluginContentHash(f.pluginRoot), /^sha256:[0-9a-f]{64}$/);
});

test("compara el hash integrado con el recibo local de instalación y detecta cambios", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  writeFileSync(join(f.pluginRoot, CONTENT_RECEIPT), `${pluginContentHash(f.pluginRoot)}\n`);
  assert.match(inspectCodexContent(f.pluginRoot).status, /íntegro/);
  writeFileSync(join(f.pluginRoot, "hooks", "hooks.json"), "{}\n");
  assert.match(inspectCodexContent(f.pluginRoot).status, /hash distinto/);
});

test("no lee manifiestos de hook que escapan de la raíz del plugin", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  writeFileSync(join(f.root, "outside.json"), JSON.stringify({ hooks: {} }));
  writeFileSync(join(f.pluginRoot, ".codex-plugin", "plugin.json"), JSON.stringify({ name: "lore", hooks: ["../outside.json"] }));
  assert.throws(() => expectedCodexHooks(f.pluginRoot), /Invalid Codex hooks manifest path/);
});

test("lore-plugin doctor codex expone el resultado y sale con 1 si falta confianza", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  let output;
  try {
    output = execFileSync(process.execPath, [cli, "doctor", "codex", "--plugin-root", f.pluginRoot], {
      encoding: "utf8", env: { ...process.env, CODEX_HOME: f.codexHome },
    });
    assert.fail(`debe salir 1; stdout: ${output}`);
  } catch (error) {
    assert.equal(error.status, 1);
    assert.match(String(error.stdout), /no figura en la config local/);
    assert.match(String(error.stdout), /\/hooks en Codex es la autoridad/);
  }
});

test("la instalación Codex termina mostrando el diagnóstico", (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  let output;
  try {
    output = execFileSync(process.execPath, [cli, "install", "--target", "codex"], {
      encoding: "utf8", env: { ...process.env, USERPROFILE: f.root, CODEX_HOME: f.codexHome },
    });
  } catch (error) {
    assert.fail(`install falló: ${error.stderr || error.stdout}`);
  }
  assert.match(output, /Codex hook trust:/);
  assert.match(output, /Installed content: íntegro/);
  assert.match(output, /session_start — no figura en la config local/);
  assert.match(output, /\/hooks en Codex es la autoridad para confianza y carga/);
});

test("el diagnóstico no altera config.toml ni revela otros valores", (t) => {
  const f = fixture("api_key = 'SECRET_FIXTURE_9321'\n\n[provider]\ntoken = 'TOKEN_FIXTURE_4102'\n");
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const before = readFileSync(f.configPath);
  const output = reportCodexHooks(inspectCodexHooks({ pluginRoot: f.pluginRoot, codexHome: f.codexHome }));
  assert.deepEqual(readFileSync(f.configPath), before);
  assert.doesNotMatch(output, /SECRET_FIXTURE_9321|TOKEN_FIXTURE_4102/);
});
