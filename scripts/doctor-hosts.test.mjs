import "../bench/temporal-propio.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { diagnoseClaude, diagnoseOpenCode, hookRunLines } from "./doctor-hosts.mjs";
import { hookLogPath, logHook } from "../hooks/hook-log.mjs";
import { OPENCODE_PLUGIN } from "./installer.mjs";
import { cierreDeImports } from "./cierre-de-imports.mjs";

const kit = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = mkdtempSync(join(tmpdir(), "lore-doctor-hosts-"));
test.after(() => rmSync(fixtures, { recursive: true, force: true }));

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
  assert.match(report, /Declarado: PreToolUse \[Bash\|PowerShell\|exec_command\|Agent\|Task\|spawn_agent\|SendMessage[\w|]*\]/);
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

test("el diagnóstico de OpenCode revisa la misma lista de archivos que el instalador copia", async () => {
  const { OPENCODE_PLUGIN } = await import("./installer.mjs");
  const { opencodeFiles } = await import("./doctor-hosts.mjs");
  assert.deepEqual(opencodeFiles, OPENCODE_PLUGIN, "un archivo que se instala y no se diagnostica puede faltar sin que nadie lo vea");
  assert.ok(opencodeFiles.includes("reopen-payload.mjs"), "la reapertura tras compactar viaja y se diagnostica");
});

test("OpenCode distingue un archivo que falta de uno que la versión instalada todavía no traía", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const armar = (version) => {
    const home = mkdtempSync(join(fixtures, "opencode-desde-")); t.after(() => rmSync(home, { recursive: true, force: true }));
    const configRoot = join(home, ".config", "opencode");
    const root = join(configRoot, "plugin"); mkdirSync(root, { recursive: true });
    for (const file of ["opencode-plugin.js", "session-opening-context.mjs", "delegation-guard.mjs", "delivery-observer.mjs", "opencode-input.mjs", "lore-guard.mjs", "lore-state.mjs", "lore-turno.mjs"]) writeFileSync(join(root, file), "fixture\n");
    writeFileSync(join(configRoot, "lore-plugin.json"), JSON.stringify({ name: "@andresanemic/lore-plugin", version }));
    return diagnoseOpenCode({ home }).join("\n");
  };
  assert.match(armar("2.6.1"), /reopen-payload\.mjs versión instalada anterior \(2\.6\.1; archivo desde 2\.6\.2\)/);
  // Una RC de la 2.6.2 ya lo trae: si falta, falta.
  assert.match(armar("2.6.2-rc.1"), /reopen-payload\.mjs comprobado ausente/);
  assert.match(armar("2.6.2"), /reopen-payload\.mjs comprobado ausente/);
  assert.match(armar("2.6.1"), /session-opening-context\.mjs comprobado presente; reopen-payload/, "el informe sigue el orden de la lista");
});

test("todo lo que el adaptador de OpenCode importa de hooks/ está en la lista que se instala", () => {
  const cierre = cierreDeImports("hooks/opencode-plugin.js", { raiz: kit });
  const deHooks = cierre.filter((ruta) => ruta.startsWith("hooks/")).map((ruta) => ruta.slice("hooks/".length));
  // El recorrido llega a lo que se carga con importación dinámica: es la vía por la que ya faltó un archivo.
  assert.ok(deHooks.includes("reopen-payload.mjs"));
  assert.deepEqual(deHooks.filter((archivo) => !OPENCODE_PLUGIN.includes(archivo)), []);
  assert.deepEqual(OPENCODE_PLUGIN.filter((archivo) => !deHooks.includes(archivo)), [], "la lista instala algo que nadie importa");
  for (const ruta of cierre.filter((r) => !r.startsWith("hooks/"))) assert.ok(ruta.startsWith("skills/") && !ruta.endsWith(".test.mjs") && existsSync(join(kit, ruta)), ruta);
});

test("el recorrido de imports sigue la cadena entera, también por una importación dinámica, y no se queda en un ciclo", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const raiz = mkdtempSync(join(fixtures, "cierre-")); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const archivos = { "a.mjs": 'import { b } from "./b.mjs";\n// import "./comentado.mjs";\n', "b.mjs": 'export const b = () => import("./c.mjs");\n', "c.mjs": 'import "./a.mjs";\nexport { d } from "./d.mjs";\n', "d.mjs": 'import "node:fs";\nexport const d = 1;\n' };
  for (const [nombre, texto] of Object.entries(archivos)) writeFileSync(join(raiz, nombre), texto);
  assert.deepEqual(cierreDeImports("a.mjs", { raiz }), Object.keys(archivos));
});

test("el informe de OpenCode nombra cada archivo de la lista del instalador", (t) => {
  mkdirSync(fixtures, { recursive: true });
  const home = mkdtempSync(join(fixtures, "opencode-lista-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, ".config", "opencode", "plugins"); mkdirSync(root, { recursive: true });
  const presentes = ["opencode-plugin.js", "delegation-guard.mjs", "opencode-input.mjs", "lore-guard.mjs", "lore-state.mjs", "lore-turno.mjs"];
  for (const file of presentes) writeFileSync(join(root, file), "fixture\n");
  const informe = diagnoseOpenCode({ home }).join("\n");
  for (const archivo of OPENCODE_PLUGIN) assert.ok(informe.includes(`${archivo} comprobado ${presentes.includes(archivo) ? "presente" : "ausente"}`), archivo);
});

// --- lo que cada hook hizo la última vez ----------------------------------------

/** Un kit instalado en un hogar temporal y un registro propio, vacío. */
function instalado(t) {
  mkdirSync(fixtures, { recursive: true });
  const home = mkdtempSync(join(fixtures, "registro-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "plugin"); mkdirSync(join(root, "hooks"), { recursive: true }); copyFileSync(join(kit, "hooks", "hooks.json"), join(root, "hooks", "hooks.json"));
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "lore@lore-plugin": [{ installPath: root }] } }));
  return { home, env: { LORE_HOOK_LOG_DIR: join(home, "registro") } };
}

test("el doctor dice la última ejecución de cada hook y distingue callar, fallar y no haber corrido", (t) => {
  const { home, env } = instalado(t);
  logHook({ hook: "delegation-guard.mjs", event: "PreToolUse", host: "claude-code", result: "negó" }, env);
  logHook({ hook: "codex-guard.mjs", event: "PostToolUse", host: "claude-code", result: "falló", cause: "SyntaxError" }, env);
  logHook({ hook: "postcompact-read-guard.mjs", event: "Stop", host: "claude-code", result: "falló", cause: "TypeError" }, env);
  logHook({ hook: "postcompact-read-guard.mjs", event: "Stop", host: "claude-code", result: "calló" }, env);
  logHook({ hook: "session-opening-hook.mjs", event: "SessionStart", host: "codex", result: "habló" }, env);
  const informe = diagnoseClaude({ home, env }).join("\n");
  assert.match(informe, /delegation-guard\.mjs: última ejecución \d{4}-\d\d-\d\dT.*\(PreToolUse\), negó\./);
  assert.match(informe, /codex-guard\.mjs: última ejecución .*falló \(SyntaxError\)\./);
  assert.match(informe, /postcompact-read-guard\.mjs: .*calló; último fallo .*TypeError/, "un fallo que ya pasó se sigue viendo");
  for (const callado of ["delivery-observer", "session-opening-hook"]) assert.match(informe, new RegExp(`${callado}\\.mjs: sin ejecuciones registradas`), "lo que corrió en otro host no cuenta aquí");
  assert.doesNotMatch(informe, /no dice en qué host/);
});

test("una ejecución que no dice en qué host fue se cuenta en los dos que corren los mismos archivos, y se avisa", (t) => {
  const { home, env } = instalado(t); logHook({ hook: "delivery-observer.mjs", event: "PreToolUse", result: "calló" }, env);
  assert.match(diagnoseClaude({ home, env }).join("\n"), /delivery-observer\.mjs: última ejecución .*calló; el registro no dice en qué host/);
  assert.match(hookRunLines("codex", ["delivery-observer.mjs"], env).join("\n"), /no dice en qué host/);
  assert.match(hookRunLines("opencode", ["delivery-observer.mjs"], env).join("\n"), /sin ejecuciones registradas/);
});

test("sin registro, los cinco hooks declarados salen «sin ejecuciones registradas» y el doctor dice dónde lo buscó", (t) => {
  const { home, env } = instalado(t); const informe = diagnoseClaude({ home, env }).join("\n");
  assert.equal(informe.match(/sin ejecuciones registradas/g).length, 5); assert.ok(informe.includes(hookLogPath(env)));
  assert.match(informe, /La versión instalada no escribe ese registro/); copyFileSync(join(kit, "hooks", "hook-log.mjs"), join(home, "plugin", "hooks", "hook-log.mjs"));
  assert.doesNotMatch(diagnoseClaude({ home, env }).join("\n"), /no escribe ese registro/);
});

test("la última ejecución se encuentra aunque otro hook haya escrito miles de líneas después", (t) => {
  const { home, env } = instalado(t); logHook({ hook: "session-opening-hook.mjs", event: "SessionStart", host: "claude-code", result: "habló" }, env);
  for (let n = 0; n < 400; n += 1) logHook({ hook: "codex-guard.mjs", event: "PostToolUse", host: "claude-code", result: "calló" }, env);
  assert.match(diagnoseClaude({ home, env }).join("\n"), /session-opening-hook\.mjs: última ejecución .*habló/);
});

test("doctor opencode lee del mismo registro las ejecuciones de su adaptador", (t) => {
  const { home, env } = instalado(t); logHook({ hook: "opencode-plugin.js", event: "tool.execute.before", host: "opencode", result: "negó" }, env);
  assert.match(diagnoseOpenCode({ home, env }).join("\n"), /opencode-plugin\.js: última ejecución .*tool\.execute\.before.*negó/);
});
