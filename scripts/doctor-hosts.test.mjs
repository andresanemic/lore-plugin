import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { diagnoseClaude, diagnoseOpenCode } from "./doctor-hosts.mjs";

const kit = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = join(tmpdir(), "lore-doctor-hosts");

test("el diagnóstico Claude enumera hooks instalados y remite la carga a /plugin y /hooks", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const home = mkdtempSync(join(fixtures, "claude-doctor-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "plugin"); mkdirSync(join(root, "hooks"), { recursive: true });
  copyFileSync(join(kit, "hooks", "hooks.json"), join(root, "hooks", "hooks.json"));
  for (const file of ["codex-guard.mjs", "delivery-observer.mjs", "delegation-guard.mjs"]) copyFileSync(join(kit, "hooks", file), join(root, "hooks", file));
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "lore@lore-plugin": [{ installPath: root }] } }));
  const before = readFileSync(join(root, "hooks", "hooks.json"));
  const report = diagnoseClaude({ home }).join("\n");
  assert.match(report, /handlers declarados en .*hooks[\\/]hooks\.json/);
  assert.match(report, /Declarado: PreToolUse \[Bash\|PowerShell\|exec_command\|Agent\|Task\|spawn_agent\]/);
  assert.match(report, /hooks\/delegation-guard\.mjs comprobado presente/);
  assert.match(report, /\/plugin, \/hooks y \/doctor/);
  assert.deepEqual(readFileSync(join(root, "hooks", "hooks.json")), before);
});

test("Claude informa instalación ausente y no confunde settings con carga efectiva", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const home = mkdtempSync(join(fixtures, "claude-missing-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const settings = join(home, ".claude", "settings.json"); mkdirSync(dirname(settings), { recursive: true });
  writeFileSync(settings, JSON.stringify({ enabledPlugins: { "lore@lore-plugin": false } }));
  const before = readFileSync(settings);
  const report = diagnoseClaude({ home, root: kit }).join("\n");
  assert.match(report, /Instalación: no comprobable desde disco/);
  assert.match(report, /Habilitación y carga efectiva: no comprobables/);
  assert.match(report, /\/plugin, \/hooks y \/doctor/);
  assert.deepEqual(readFileSync(settings), before);
});

test("el diagnóstico OpenCode enumera lo instalado y no afirma carga efectiva", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const home = mkdtempSync(join(fixtures, "opencode-doctor-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, ".config", "opencode", "plugins"); mkdirSync(root, { recursive: true });
  for (const file of ["opencode-plugin.js", "delegation-guard.mjs", "opencode-input.mjs", "lore-guard.mjs", "lore-state.mjs", "lore-turno.mjs"]) writeFileSync(join(root, file), "fixture\n");
  const report = diagnoseOpenCode({ home }).join("\n");
  assert.match(report, /opencode-plugin\.js comprobado presente/);
  assert.match(report, /Declarado: server: tool\.execute\.before; adaptador comprobado presente/);
  assert.match(report, /no comprobables solo en disco/);
  assert.match(report, /Descubrimiento: OpenCode 2.2.5 carga plugin/);
});

test("OpenCode informa archivos ausentes y deja habilitación/deshabilitación a la vía nativa", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const home = mkdtempSync(join(fixtures, "opencode-missing-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const config = join(home, ".config", "opencode", "opencode.jsonc"); mkdirSync(dirname(config), { recursive: true });
  writeFileSync(config, JSON.stringify({ plugins: ["-lore"] }));
  const before = readFileSync(config);
  const report = diagnoseOpenCode({ home }).join("\n");
  assert.match(report, /no comprobable desde disco/);
  assert.match(report, /Habilitación y carga efectiva: no comprobables solo en disco/);
  assert.match(report, /Descubrimiento: OpenCode 2.2.5 carga plugin/);
  assert.deepEqual(readFileSync(config), before);
});

test("OpenCode solo confirma ausente un archivo cuando pudo revisar la ruta de instalación", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const home = mkdtempSync(join(fixtures, "opencode-checked-absence-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, ".config", "opencode", "plugins"); mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "opencode-plugin.js"), "fixture\n");
  const report = diagnoseOpenCode({ home }).join("\n");
  assert.match(report, /opencode-plugin\.js comprobado presente/);
  assert.match(report, /delegation-guard\.mjs comprobado ausente/);
});

test("OpenCode reconoce la instalación singular 2.5.3 sin marcar el hook nuevo como roto", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const home = mkdtempSync(join(fixtures, "opencode-legacy-install-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const configRoot = join(home, ".config", "opencode");
  const root = join(configRoot, "plugin"); mkdirSync(root, { recursive: true });
  mkdirSync(join(configRoot, "plugins"), { recursive: true });
  writeFileSync(join(configRoot, "plugins", "opencode-statusline.tui.tsx"), "unrelated fixture\n");
  for (const file of ["opencode-plugin.js", "opencode-input.mjs", "lore-guard.mjs", "lore-state.mjs", "lore-turno.mjs"]) writeFileSync(join(root, file), "fixture\n");
  writeFileSync(join(configRoot, "lore-plugin.json"), JSON.stringify({ name: "@andresanemic/lore-plugin", version: "2.5.3" }));
  writeFileSync(join(configRoot, "opencode.jsonc"), '{ "plugin": ["lore"] }\n');
  const report = diagnoseOpenCode({ home }).join("\n");
  assert.match(report, /opencode-plugin\.js comprobado presente/);
  assert.match(report, /delegation-guard\.mjs.*versión instalada anterior.*2\.5\.3/);
  assert.match(report, /configuración OpenCode.*clave plugin.*Lore/i);
  assert.match(report, /Descubrimiento: OpenCode 2\.2\.5 carga plugin\/\*\.\{ts,js\} y plugins\//);
});

test("doctor opencode avisa si Lore quedó en plugin/ y en plugins/, porque OpenCode carga ambas", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { diagnoseOpenCode } = await import("./doctor-hosts.mjs");
  const home = mkdtempSync(join(tmpdir(), "doctor-dup-"));
  try {
    for (const dir of ["plugin", "plugins"]) {
      mkdirSync(join(home, ".config", "opencode", dir), { recursive: true });
      writeFileSync(join(home, ".config", "opencode", dir, "opencode-plugin.js"), "export default {};\n");
    }
    const lines = diagnoseOpenCode({ home }).join("\n");
    assert.match(lines, /Lore duplicado/);
    rmSync(join(home, ".config", "opencode", "plugins", "opencode-plugin.js"));
    assert.doesNotMatch(diagnoseOpenCode({ home }).join("\n"), /Lore duplicado/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("OpenCode reads opencode.json and distinguishes missing file from missing key", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const home = mkdtempSync(join(fixtures, "opencode-json-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, ".config", "opencode"); mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "opencode.json"), '{ "plugin": ["lore"] }\n');
  assert.match(diagnoseOpenCode({ home }).join("\n"), /clave plugin presente; entrada Lore presente/);
  writeFileSync(join(root, "opencode.json"), "{}\n");
  assert.match(diagnoseOpenCode({ home }).join("\n"), /claves plugin y plugins comprobadas ausentes/);
  writeFileSync(join(root, "opencode.json"), '{"otro":{"plugin":["lore"]}}\n');
  assert.match(diagnoseOpenCode({ home }).join("\n"), /claves plugin y plugins comprobadas ausentes/);
  writeFileSync(join(root, "opencode.jsonc"), '{\n  // "plugin": ["lore"],\n  "model": "local"\n}\n');
  assert.match(diagnoseOpenCode({ home }).join("\n"), /claves plugin y plugins comprobadas ausentes/);
  writeFileSync(join(root, "opencode.jsonc"), '{ "plugin": ["lore",], }\n');
  assert.match(diagnoseOpenCode({ home }).join("\n"), /ambigüedad entre opencode\.json y opencode\.jsonc/);
  writeFileSync(join(root, "opencode.jsonc"), '{ "plugin": [\n');
  assert.match(diagnoseOpenCode({ home }).join("\n"), /lectura no concluyente/);
  rmSync(join(root, "opencode.jsonc"));
  mkdirSync(join(root, "opencode.jsonc"));
  assert.match(diagnoseOpenCode({ home }).join("\n"), /lectura no concluyente/);
  rmSync(join(root, "opencode.jsonc"), { recursive: true });
  rmSync(join(root, "opencode.json"));
  assert.match(diagnoseOpenCode({ home }).join("\n"), /no existe opencode\.json ni opencode\.jsonc/);
});

test("OpenCode mantiene separadores JSONC y declara archivos de configuración discrepantes", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const home = mkdtempSync(join(fixtures, "opencode-jsonc-boundaries-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, ".config", "opencode"); mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "opencode.json"), '{ "plugin": ["lore"] }\n');
  writeFileSync(join(root, "opencode.jsonc"), '{ "plugin": tr/* separador */ue }\n');
  assert.match(diagnoseOpenCode({ home }).join("\n"), /lectura no concluyente/);
  writeFileSync(join(root, "opencode.jsonc"), '{ "plugin": ["otro"] }\n');
  assert.match(diagnoseOpenCode({ home }).join("\n"), /ambigüedad entre opencode\.json y opencode\.jsonc/);
});
