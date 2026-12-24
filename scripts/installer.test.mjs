import "../bench/temporal-propio.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync, renameSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import test from "node:test";

import { tomarTurno, installClaude, installCodex, installOpenCode, claudeCommands, claudePluginInstallPath, sameTree, replaceLocalEntry, recoverLocalEntry, replaceManagedPath, installLocalEntry, OPENCODE_PLUGIN } from "./installer.mjs";
import { makePackage } from "../bench/paquete-de-prueba.mjs";
import { comandosOrdenados, ayudaDe } from "./skill-text.mjs";
import { DELEGADOS } from "./copia-completa.mjs";

test("Codex instala el plugin y crea un marketplace personal válido", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-home-"));
  installCodex({ home, packageRoot: makePackage() });

  const pluginRoot = join(home, ".agents", "plugins", "plugins", "lore");
  assert.equal(existsSync(join(pluginRoot, ".codex-plugin", "plugin.json")), true);
  assert.equal(existsSync(join(pluginRoot, "skills", "use-lore", "SKILL.md")), true);
  assert.equal(existsSync(join(pluginRoot, "hooks", "hooks.json")), true);
  // El kit manda correr `lore-plugin mycelium bodies` en cada apertura de sesión y
  // `mycelium announce` para el Anuncio. Sin `scripts/`, Codex recibía la instrucción
  // y no el comando — detectado el 2026-09-03 instalando el RC de 2.4.8 en los tres hosts.
  assert.equal(existsSync(join(pluginRoot, "scripts", "lore-plugin.mjs")), true);

  const market = JSON.parse(readFileSync(join(home, ".agents", "plugins", "marketplace.json"), "utf8"));
  assert.equal(market.name, "personal");
  assert.deepEqual(market.plugins[0], {
    name: "lore",
    source: { source: "local", path: "./.agents/plugins/plugins/lore" },
    policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
    category: "Productivity",
  });
});

test("Codex preserva otros plugins y reemplaza solo la entrada lore", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-home-"));
  const marketDir = join(home, ".agents", "plugins");
  mkdirSync(marketDir, { recursive: true });
  writeFileSync(join(marketDir, "marketplace.json"), JSON.stringify({
    name: "personal",
    interface: { displayName: "Mi marketplace" },
    plugins: [
      { name: "otro", source: { source: "local", path: "./plugins/otro" }, policy: { installation: "AVAILABLE", authentication: "ON_USE" }, category: "Other" },
      { name: "lore", source: { source: "local", path: "./plugins/lore-viejo" }, policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, category: "Other" },
    ],
  }));

  installCodex({ home, packageRoot: makePackage() });
  const market = JSON.parse(readFileSync(join(marketDir, "marketplace.json"), "utf8"));
  assert.equal(market.interface.displayName, "Mi marketplace");
  assert.deepEqual(market.plugins.map((entry) => entry.name), ["otro", "lore"]);
  assert.equal(market.plugins[1].source.path, "./.agents/plugins/plugins/lore");
  assert.equal(
    existsSync(join(home, market.plugins[1].source.path)),
    true,
    "la ruta que Codex resuelve desde home debe existir",
  );
});

test("Codex retira archivos obsoletos de una versión anterior de Lore", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-home-"));
  const pluginRoot = join(home, ".agents", "plugins", "plugins", "lore");
  mkdirSync(join(pluginRoot, "skills", "using-lore"), { recursive: true });
  mkdirSync(join(pluginRoot, "hooks"), { recursive: true });
  writeFileSync(join(pluginRoot, "skills", "using-lore", "SKILL.md"), "obsoleto\n");
  writeFileSync(join(pluginRoot, "hooks", "obsolete.mjs"), "obsoleto\n");

  installCodex({ home, packageRoot: makePackage() });

  assert.equal(existsSync(join(pluginRoot, "skills", "using-lore")), false);
  assert.equal(existsSync(join(pluginRoot, "skills", "use-lore", "SKILL.md")), true);
  assert.equal(existsSync(join(pluginRoot, "hooks", "obsolete.mjs")), false);
  assert.equal(existsSync(join(pluginRoot, "hooks", "hooks.json")), true);
});

// La prosa instalada es la misma en todos los hosts; la capacidad instalada no.
// Estas pruebas corren contra el paquete REAL, no contra un fixture: un fixture repetiría
// el defecto que la produjo — certificar el mecanismo bajo las condiciones que su autor
// imaginó. Detectado el 2026-09-03 instalando el RC de 2.4.8: `use-lore` mandaba correr
// `lore-plugin mycelium bodies` desde 2.4.7 publicada y Codex nunca recibió `scripts/`.
// El extractor de la prosa vive en `skill-text.mjs`, porque desde R4 hay dos guardas que lo
// necesitan (esta, sobre lo INSTALADO, y `skill-consistency`, sobre el repo) y dos
// extractores serían dos verdades sobre la misma prosa: el segundo se queda viejo en silencio.
const invocacionesDelCLI = (root) => comandosOrdenados(root);

test("Codex recibe todo comando que la prosa de una skill ordena correr", () => {
  const root = join(import.meta.dirname, "..");
  const invocados = invocacionesDelCLI(root);
  assert.ok(invocados.size > 0, "la prosa de las skills debe invocar el CLI del kit");

  const home = mkdtempSync(join(tmpdir(), "lore-home-"));
  installCodex({ home, packageRoot: root });

  const cliPath = join(home, ".agents", "plugins", "plugins", "lore", "scripts", "lore-plugin.mjs");
  assert.equal(existsSync(cliPath), true, "la prosa invoca `lore-plugin` y Codex no recibió el CLI");

  // Y la entrada local, que es la que la prosa de MYCELIUM nombra por ruta.
  const localPath = join(home, ".lore-plugin", "entry", "codex", "scripts", "lore-cli.mjs");
  assert.equal(existsSync(localPath), true, "Codex no recibió la entrada local que la prosa nombra por ruta");

  // Se mira la ayuda que ANUNCIA lo instalado, no el texto del archivo: la fricción se
  // encontró leyendo la ayuda, y una guarda que busca la palabra en el código no distingue
  // un comando de la frase que lo explica.
  const ayuda = { completa: ayudaDe(cliPath), local: ayudaDe(localPath) };
  for (const [comando, subs] of invocados) {
    for (const sub of [comando, ...subs]) {
      assert.match(ayuda.completa, new RegExp(`\\b${sub}\\b`),
        `la prosa ordena "${sub}" y el CLI instalado no lo anuncia`);
    }
    // R4 (fricción 6): la entrada local ES la que la persona tiene a mano en Claude Code,
    // porque `use-lore` y `transmute-lore` la nombran por ruta. Un comando que la prosa
    // ordena y que solo vive en la entrada de la vía npm es una promesa: no se resuelve
    // donde se la pide correr, y no escribe recibo. Verificado el 2026-10-04 con el bot de
    // Desarrollo Web —`save-to-lore` pedía `lore-plugin hygiene` y `lore-cli` no lo ofrecía.
    for (const sub of DELEGADOS.includes(comando) ? [comando] : [comando, ...subs]) {
      assert.match(ayuda.local, new RegExp(`\\b${sub}\\b`),
        `la prosa ordena "${sub}" y la entrada local instalada no lo anuncia`);
    }
  }
});

test("Claude usa comandos explícitos y no una copia silenciosa", () => {
  assert.deepEqual(claudeCommands(), [
    ["claude", "plugin", "marketplace", "add", "andresanemic/lore-plugin"],
    ["claude", "plugin", "install", "lore@lore-plugin"],
  ]);
});

test("Claude resuelve la única copia instalada para conectar su statusline", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-claude-installed-"));
  const installPath = join(home, ".claude", "plugins", "cache", "lore", "2.4.9-rc.6");
  mkdirSync(installPath, { recursive: true });
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({
    plugins: { "lore@lore-plugin": [{ installPath, version: "2.4.9-rc.6" }] },
  }));
  assert.equal(claudePluginInstallPath({ home }), installPath);
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: {} }));
  assert.throws(() => claudePluginInstallPath({ home }), /Expected exactly one/);
});

test("CLI statusline install/uninstall changes only the isolated Claude settings", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-claude-statusline-cli-"));
  const installPath = join(home, ".claude", "plugins", "cache", "lore", "2.4.9-rc.6");
  mkdirSync(join(installPath, "hooks"), { recursive: true });
  writeFileSync(join(installPath, "hooks", "statusline.mjs"), "console.log('[Lore Plugin]')\n");
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({
    plugins: { "lore@lore-plugin": [{ installPath, version: "2.4.9-rc.6" }] },
  }));
  const settingsPath = join(home, ".claude", "settings.json");
  writeFileSync(settingsPath, JSON.stringify({ theme: "dark" }));
  const cli = join(import.meta.dirname, "lore-plugin.mjs");
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const installed = spawnSync(process.execPath, [cli, "statusline", "install"], { env, encoding: "utf8" });
  assert.equal(installed.status, 0, installed.stderr);
  const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
  assert.equal(settings.theme, "dark");
  assert.equal(settings.statusLine.command, `node "${join(installPath, "hooks", "statusline.mjs").replaceAll("\\", "/")}"`);
  const removed = spawnSync(process.execPath, [cli, "statusline", "uninstall"], { env, encoding: "utf8" });
  assert.equal(removed.status, 0, removed.stderr);
  assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")), { theme: "dark" });
});

test("OpenCode reinstala las skills locales y verifica su digest", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-opencode-"));
  const packageRoot = makePackage();
  const result = installOpenCode({ home, packageRoot });
  assert.equal(result.verified, true);
  assert.equal(sameTree(join(packageRoot, "skills"), result.skillsRoot), true);
  assert.deepEqual(JSON.parse(readFileSync(result.versionReceiptPath, "utf8")), {
    name: "@andresanemic/lore-plugin",
    version: "2.0.0",
    kernelVersion: "0.1.4",
    installed: { skills: ["save-to-lore", "use-lore", "vespi"], plugin: OPENCODE_PLUGIN, kit: true },
  });

  writeFileSync(join(result.skillsRoot, "use-lore", "SKILL.md"), "alterado\n");
  assert.equal(sameTree(join(packageRoot, "skills"), result.skillsRoot), false);
});

test("OpenCode, como npm y Codex, no instala las pruebas que viven bajo skills/", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-opencode-"));
  const packageRoot = makePackage();
  mkdirSync(join(packageRoot, "skills", "use-lore", "scripts"), { recursive: true });
  writeFileSync(join(packageRoot, "skills", "use-lore", "scripts", "secreto.test.mjs"), "no publicado\n");
  writeFileSync(join(packageRoot, "skills", "use-lore", "scripts", "util.mjs"), "export {};\n");
  const result = installOpenCode({ home, packageRoot });
  assert.equal(result.verified, true);
  assert.equal(existsSync(join(result.skillsRoot, "use-lore", "scripts", "util.mjs")), true);
  assert.equal(existsSync(join(result.skillsRoot, "use-lore", "scripts", "secreto.test.mjs")), false);
});

test("OpenCode conserva la copia plural y sus auxiliares al instalar la copia singular", (t) => {
  const home = mkdtempSync(join(tmpdir(), "lore-opencode-duplicate-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const plural = join(home, ".config", "opencode", "plugins");
  mkdirSync(plural, { recursive: true });
  writeFileSync(join(plural, "opencode-plugin.js"), "const LorePlugin = async () => ({});\nexport default { server: LorePlugin };\n");
  writeFileSync(join(plural, "lore-state.mjs"), "export const old = true;\n");
  const result = installOpenCode({ home, packageRoot: makePackage() });
  assert.equal(result.verified, true);
  assert.equal(readFileSync(join(plural, "opencode-plugin.js"), "utf8"), "const LorePlugin = async () => ({});\nexport default { server: LorePlugin };\n");
  assert.equal(readFileSync(join(plural, "lore-state.mjs"), "utf8"), "export const old = true;\n");
  assert.equal(existsSync(join(result.pluginRoot, "opencode-plugin.js")), true);
});

test("OpenCode no retira de plugins/ un opencode-plugin.js que no es de Lore", (t) => {
  const home = mkdtempSync(join(tmpdir(), "lore-opencode-ajeno-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const plural = join(home, ".config", "opencode", "plugins");
  mkdirSync(plural, { recursive: true });
  writeFileSync(join(plural, "opencode-plugin.js"), "export default {};\n");
  installOpenCode({ home, packageRoot: makePackage() });
  assert.equal(existsSync(join(plural, "opencode-plugin.js")), true);
});

test("OpenCode reinstala cuando el checkout paso de LF a CRLF y la copia instalada quedo en LF", (t) => {
  // El 2026-10-04, instalando de verdad: el arbol de trabajo en Windows quedo en CRLF y la copia
  // instalada en LF. `sameTree` comparaba bytes y el instalador se negaba a actualizar
  // `opencode-statusline.tui.tsx` con "Refusing to replace a different TUI plugin". La primera
  // instalacion deja la copia en LF; la segunda ve el mismo paquete en CRLF y tiene que pasar.
  const home = mkdtempSync(join(tmpdir(), "lore-opencode-crlf-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const packageRoot = makePackage();
  const first = installOpenCode({ home, packageRoot });

  const toCrlf = (root) => {
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true }).filter((item) => item.isFile())) {
      const path = join(entry.parentPath, entry.name);
      const text = readFileSync(path, "utf8");
      if (text.includes("\n")) writeFileSync(path, text.replaceAll("\n", "\r\n"));
    }
  };
  toCrlf(packageRoot);
  assert.equal(readFileSync(join(packageRoot, "hooks", "opencode-statusline.tui.tsx"), "utf8").includes("\r\n"), true);

  const second = installOpenCode({ home, packageRoot });
  assert.equal(second.verified, true);
  assert.equal(second.skillsRoot, first.skillsRoot);
  assert.deepEqual(JSON.parse(readFileSync(second.tuiConfigPath, "utf8")).plugin, ["./plugins/opencode-statusline.tui.tsx"]);
  // Y la copia instalada queda con los bytes del origen: la comparación se relaja, la escritura no.
  assert.equal(
    readFileSync(join(second.tuiRoot, "opencode-statusline.tui.tsx"), "utf8"),
    readFileSync(join(packageRoot, "hooks", "opencode-statusline.tui.tsx"), "utf8"),
  );
});

test("OpenCode reemplaza la marca de otra versión de Lore, y un archivo sin su identificador no (H4-03)", (t) => {
  // El relax de CR+LF no puede volver permisiva la comparacion: un TUI de otro sigue siendo de otro.
  const home = mkdtempSync(join(tmpdir(), "lore-opencode-tui-ajeno-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const configRoot = join(home, ".config", "opencode");
  mkdirSync(join(configRoot, "plugins"), { recursive: true });
  const ajeno = readFileSync(join(makePackage(), "hooks", "opencode-statusline.tui.tsx"), "utf8")
    .replace("app_bottom", "app_top");
  const marca = join(configRoot, "plugins", "opencode-statusline.tui.tsx");
  const deOtro = ajeno.replace("lore-plugin.statusline", "otra.statusline").replaceAll("\n", "\r\n");
  writeFileSync(marca, deOtro);
  assert.throws(() => installOpenCode({ home, packageRoot: makePackage() }), /Refusing to replace a different TUI plugin/);
  assert.equal(readFileSync(marca, "utf8"), deOtro);
  for (const propia of [ajeno, ajeno.replaceAll("'", '"').replaceAll("\n", "\r\n")]) {
    writeFileSync(marca, propia); const packageRoot = makePackage(); const r = installOpenCode({ home, packageRoot });
    assert.equal(r.verified, true); assert.equal(readFileSync(marca, "utf8"), readFileSync(join(packageRoot, "hooks", "opencode-statusline.tui.tsx"), "utf8"));
  }
});

test("OpenCode instala la marca TUI en app_bottom y conserva su configuración y plugins", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-opencode-tui-"));
  const configRoot = join(home, ".config", "opencode");
  mkdirSync(configRoot, { recursive: true });
  writeFileSync(join(configRoot, "tui.json"), JSON.stringify({ theme: "oscuro", plugin: ["./plugins/otro.tsx"] }));
  const packageRoot = makePackage();
  const result = installOpenCode({ home, packageRoot });
  const config = JSON.parse(readFileSync(result.tuiConfigPath, "utf8"));
  assert.deepEqual(config.plugin, ["./plugins/otro.tsx", "./plugins/opencode-statusline.tui.tsx"]);
  assert.equal(config.theme, "oscuro");
  assert.equal(
    readFileSync(join(result.tuiRoot, "opencode-statusline.tui.tsx"), "utf8"),
    readFileSync(join(packageRoot, "hooks", "opencode-statusline.tui.tsx"), "utf8"),
  );
  assert.equal(result.verified, true);
});

test("OpenCode TUI install is idempotent, and with JSONC it leaves the TUI alone and says so (H4-04)", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-opencode-tui-idempotent-"));
  const packageRoot = makePackage();
  installOpenCode({ home, packageRoot });
  installOpenCode({ home, packageRoot });
  const configPath = join(home, ".config", "opencode", "tui.json");
  assert.deepEqual(JSON.parse(readFileSync(configPath, "utf8")).plugin, ["./plugins/opencode-statusline.tui.tsx"]);
  writeFileSync(join(home, ".config", "opencode", "tui.jsonc"), '{ "plugin": ["./plugins/foreign.tsx"] }\n');
  const r = installOpenCode({ home, packageRoot });
  assert.equal(r.verified, true); assert.equal(r.tui.installed, false); assert.match(r.tui.motivo, /tui\.jsonc/);
  assert.deepEqual(JSON.parse(readFileSync(configPath, "utf8")).plugin, ["./plugins/opencode-statusline.tui.tsx"]);
});

test("OpenCode con tui.jsonc instala skills, adaptador y entrada local, y no toca la TUI (H4-04)", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-opencode-jsonc-"));
  const configRoot = join(home, ".config", "opencode");
  mkdirSync(join(configRoot, "plugin"), { recursive: true });
  writeFileSync(join(configRoot, "plugin", "foreign.mjs"), "foreign plugin\n");
  const jsonc = '{ "plugin": ["./plugins/foreign.tsx"] } // mío\n'; writeFileSync(join(configRoot, "tui.jsonc"), jsonc);
  const r = installOpenCode({ home, packageRoot: makePackage() });
  assert.equal(r.verified, true); assert.equal(r.tui.installed, false);
  assert.equal(existsSync(join(configRoot, "skills", "use-lore", "SKILL.md")), true);
  assert.equal(existsSync(join(configRoot, "plugin", "opencode-plugin.js")), true);
  assert.equal(existsSync(join(home, ".lore-plugin", "entry", "opencode", "package.json")), true);
  for (const nada of ["plugins", "tui.json"]) assert.equal(existsSync(join(configRoot, nada)), false, nada);
  assert.equal(readFileSync(join(configRoot, "tui.jsonc"), "utf8"), jsonc);
  assert.equal(readFileSync(join(configRoot, "plugin", "foreign.mjs"), "utf8"), "foreign plugin\n");
});

test("OpenCode refuses to overwrite a different plugin at Lore's TUI path", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-opencode-tui-collision-"));
  const configRoot = join(home, ".config", "opencode");
  const tuiPath = join(configRoot, "plugins", "opencode-statusline.tui.tsx");
  mkdirSync(join(configRoot, "plugins"), { recursive: true });
  writeFileSync(tuiPath, "foreign owner\n");
  const packageRoot = makePackage();
  assert.throws(() => installOpenCode({ home, packageRoot }), /Refusing to replace a different TUI plugin/);
  assert.equal(readFileSync(tuiPath, "utf8"), "foreign owner\n");
  assert.equal(existsSync(join(configRoot, "skills")), false);
  assert.equal(existsSync(join(configRoot, "plugin")), false);
});

test("OpenCode TUI adapter uses the persistent app_bottom slot and existing Lore level", () => {
  const source = readFileSync(join(import.meta.dirname, "..", "hooks", "opencode-statusline.tui.tsx"), "utf8");
  assert.match(source, /app_bottom/);
  assert.match(source, /marca\(nivel\(\)\)/);
  assert.doesNotMatch(source, /home_footer|session_prompt_right/);
});

test("Codex devuelve digest verificado contra el árbol fuente", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-digest-"));
  const packageRoot = makePackage();
  const result = installCodex({ home, packageRoot });
  assert.equal(result.verified, true);
});

test("un fallo al publicar el recibo restaura la entrada y el recibo anteriores", () => {
  const root = mkdtempSync(join(tmpdir(), "lore-entry-rollback-"));
  const entryRoot = join(root, "entry", "codex");
  const receiptPath = join(root, "entry", "codex.receipt.json");
  const stagedEntry = join(root, "staging", "entry");
  const stagedReceipt = join(root, "staging", "receipt.json");
  const transactionRoot = join(root, "staging", "codex-entry-transaction");
  mkdirSync(entryRoot, { recursive: true });
  mkdirSync(stagedEntry, { recursive: true });
  mkdirSync(join(root, "staging"), { recursive: true });
  writeFileSync(join(entryRoot, "old.mjs"), "old entry\n");
  writeFileSync(receiptPath, "old receipt\n");
  writeFileSync(join(stagedEntry, "new.mjs"), "new entry\n");
  writeFileSync(stagedReceipt, "new receipt\n");

  let renames = 0;
  assert.throws(() => replaceLocalEntry({
    transactionRoot, stagedEntry, entryRoot, stagedReceipt, receiptPath, digest: "new-digest",
    rename(from, to) {
      renames += 1;
      if (renames === 4) throw new Error("injected receipt publish failure");
      renameSync(from, to);
    },
  }), /previous entry and receipt were restored/);

  assert.equal(readFileSync(join(entryRoot, "old.mjs"), "utf8"), "old entry\n");
  assert.equal(readFileSync(receiptPath, "utf8"), "old receipt\n");
  assert.equal(existsSync(join(entryRoot, "new.mjs")), false);
});

test("la siguiente ejecución recupera una transacción interrumpida", () => {
  const root = mkdtempSync(join(tmpdir(), "lore-entry-resume-"));
  const transactionRoot = join(root, "staging", "codex-entry-transaction");
  const entryRoot = join(root, "entry", "codex");
  const receiptPath = join(root, "entry", "codex.receipt.json");
  const backupEntry = join(transactionRoot, "previous-entry");
  const backupReceipt = join(transactionRoot, "previous-receipt.json");
  mkdirSync(backupEntry, { recursive: true });
  mkdirSync(entryRoot, { recursive: true });
  writeFileSync(join(backupEntry, "old.mjs"), "old entry\n");
  writeFileSync(backupReceipt, "old receipt\n");
  writeFileSync(join(entryRoot, "new.mjs"), "partially published entry\n");
  writeFileSync(join(transactionRoot, "transaction.json"), JSON.stringify({
    digest: "new-digest", hadEntry: true, hadReceipt: true,
  }));

  assert.equal(recoverLocalEntry({ transactionRoot, entryRoot, receiptPath }), "restored-previous-entry");
  assert.equal(readFileSync(join(entryRoot, "old.mjs"), "utf8"), "old entry\n");
  assert.equal(readFileSync(receiptPath, "utf8"), "old receipt\n");
  assert.equal(existsSync(transactionRoot), false);
});

test("el reemplazo staged de un componente de host restaura lo anterior ante fallo de rename", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-managed-rollback-home-"));
  const root = mkdtempSync(join(tmpdir(), "lore-managed-rollback-"));
  const source = join(root, "skills", "use-lore");
  const destination = join(home, ".config", "opencode", "skills", "use-lore");
  mkdirSync(source, { recursive: true });
  mkdirSync(destination, { recursive: true });
  writeFileSync(join(source, "SKILL.md"), "new skill\n");
  writeFileSync(join(destination, "SKILL.md"), "old skill\n");
  let renames = 0;

  assert.throws(() => replaceManagedPath({
    home, host: "opencode", source, destination, label: "OpenCode skill",
    rename(from, to) {
      renames += 1;
      if (renames === 2) throw new Error("injected publish failure");
      renameSync(from, to);
    },
  }), /previous path was restored/);

  assert.equal(readFileSync(join(destination, "SKILL.md"), "utf8"), "old skill\n");
});

test("preflight de la entrada local falla antes de mutar Codex u OpenCode", () => {
  for (const [host, install, changedPath] of [
    ["codex", installCodex, ".agents"],
    ["opencode", installOpenCode, ".config"],
  ]) {
    const home = mkdtempSync(join(tmpdir(), `lore-local-preflight-${host}-`));
    writeFileSync(join(home, ".lore-plugin"), "blocking file\n");
    assert.throws(() => install({ home, packageRoot: makePackage() }), /non-directory|not a directory/);
    assert.equal(existsSync(join(home, changedPath)), false, `${host} changed before local-entry preflight`);
  }
});

test("Codex instala lo que el manifiesto publica y no deja archivos de la versión anterior", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-codex-todo-"));
  const packageRoot = makePackage();
  // Lo que el instalador antes ignoraba: la etiqueta de versión, el recibo y la documentación viajan con el paquete.
  mkdirSync(join(packageRoot, "docs"), { recursive: true });
  mkdirSync(join(packageRoot, ".claude-plugin"), { recursive: true });
  mkdirSync(join(packageRoot, "commands"), { recursive: true });
  writeFileSync(join(packageRoot, "docs", "REFERENCE_en.md"), "new reference\n");
  writeFileSync(join(packageRoot, ".claude-plugin", "plugin.json"), '{"version":"2.4.9-rc.7"}');
  writeFileSync(join(packageRoot, "commands", "nivel.md"), "new nivel\n");
  for (const name of ["README.md", "LICENSE", "NOTICE", "RECIBO-LOCAL.json"]) writeFileSync(join(packageRoot, name), `new ${name}\n`);
  // La lista de publicación manda: `RECIBO-LOCAL.json` no está en `files`, así que ya no viaja
  // aunque esté en la raíz del paquete (H14: la copia era por lista de exclusión).
  writeFileSync(join(packageRoot, "package.json"), JSON.stringify({
    name: "@andresanemic/lore-plugin",
    version: "2.0.0",
    files: ["hooks/", "skills/", "docs/", ".claude-plugin/", ".codex-plugin/", "commands/", "scripts/", "README.md", "LICENSE", "NOTICE"],
  }, null, 2) + "\n");
  // Lo que un árbol fuente trae y no es parte de lo que se instala.
  mkdirSync(join(packageRoot, "bench"), { recursive: true });
  mkdirSync(join(packageRoot, "node_modules", "x"), { recursive: true });
  writeFileSync(join(packageRoot, "bench", "huge.test.mjs"), "// bench\n");
  writeFileSync(join(packageRoot, "node_modules", "x", "index.js"), "// dep\n");
  writeFileSync(join(packageRoot, "CLAUDE.md"), "// instrucciones del repositorio\n");

  const pluginRoot = join(home, ".agents", "plugins", "plugins", "lore");
  mkdirSync(join(pluginRoot, "docs"), { recursive: true });
  writeFileSync(join(pluginRoot, "docs", "REFERENCE_en.md"), "old reference\n");
  writeFileSync(join(pluginRoot, "docs", "SOLO_EN_LA_ANTERIOR.md"), "old\n");
  for (const name of ["README.md", "LICENSE", "NOTICE", "package.json", "RECIBO-LOCAL.json"]) writeFileSync(join(pluginRoot, name), `old ${name}\n`);

  const result = installCodex({ home, packageRoot });
  assert.equal(result.verified, true);
  for (const name of ["docs", ".claude-plugin", "commands", "README.md", "LICENSE", "NOTICE", "package.json", "skills", "hooks", ".codex-plugin"]) {
    assert.equal(sameTree(join(packageRoot, name), join(pluginRoot, name)), true, `${name} debe quedar idéntico al paquete`);
  }
  assert.equal(existsSync(join(pluginRoot, "docs", "SOLO_EN_LA_ANTERIOR.md")), false, "un archivo de la versión anterior no sobrevive");
  assert.equal(readFileSync(join(pluginRoot, "RECIBO-LOCAL.json"), "utf8"), "old RECIBO-LOCAL.json\n",
    "lo que el manifiesto no publica no se instala ni se refresca");
  for (const name of ["bench", "node_modules", "CLAUDE.md"]) assert.equal(existsSync(join(pluginRoot, name)), false, `${name} no se instala`);
});


test("la entrada local de Claude se instala dos veces en un HOME vacío sin salir de él", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-claude-fresh-home-"));
  const packageRoot = makePackage();
  const first = installClaude({ home, packageRoot });
  const second = installClaude({ home, packageRoot });
  assert.equal(first.cli.verified, true);
  assert.equal(second.cli.verified, true);
  assert.equal(existsSync(join(home, ".lore-plugin", "entry", "claude", "scripts", "lore-cli.mjs")), true);
  assert.equal(relative(home, first.cli.cliRoot), ".lore-plugin");
  assert.equal(relative(home, second.cli.cliRoot), ".lore-plugin");
});

// H15: un `transaction.json` truncado lanzaba `SyntaxError` fuera de todo `try`, dejaba el
// directorio de staging en su sitio y, como el nombre es fijo, el bloqueo se repetía en cada
// intento hasta que alguien lo borraba a mano. Ahora el staging corrupto se descarta y la
// instalación continúa, y se dice con un valor propio en vez de con una excepción.
test("H15: un manifiesto de transacción corrupto se descarta y la instalación continúa", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-corrupt-"));
  const packageRoot = makePackage();
  try {
    const staging = join(home, ".lore-plugin", "staging", "claude-abcd1234");
    mkdirSync(staging, { recursive: true });
    writeFileSync(join(staging, "transaction.json"), '{"digest": "abc", "hadEntr');

    const estado = recoverLocalEntry({
      transactionRoot: staging,
      entryRoot: join(home, ".lore-plugin", "entry", "claude"),
      receiptPath: join(home, ".lore-plugin", "entry", "claude", "RECIBO-LOCAL.json"),
    });
    assert.equal(estado, "discarded-corrupt-manifest");
    assert.equal(existsSync(staging), false, "el staging corrupto no bloquea el siguiente intento");

    writeFileSync(join(packageRoot, "NOTICE"), "aviso del paquete" + String.fromCharCode(10));

    mkdirSync(join(home, ".agents", "plugins", "plugins", "lore"), { recursive: true });
    // Y el mismo manifiesto corrupto en una ruta gestionada tampoco tumba la instalación.
    const managed = join(home, ".lore-plugin", "staging", "codex-managed-000000000000");
    mkdirSync(managed, { recursive: true });
    writeFileSync(join(managed, "transaction.json"), "esto no es json");
    assert.doesNotThrow(() => replaceManagedPath({
      home,
      host: "codex",
      source: join(packageRoot, "NOTICE"),
      destination: join(home, ".agents", "plugins", "plugins", "lore", "NOTICE"),
      label: "Codex component NOTICE",
    }), "un manifiesto corrupto no puede bloquear la instalacion");
    assert.equal(readFileSync(join(home, ".agents", "plugins", "plugins", "lore", "NOTICE"), "utf8"), readFileSync(join(packageRoot, "NOTICE"), "utf8"));

    const instalacion = installCodex({ home, packageRoot });
    assert.equal(instalacion.verified, true, "y la instalacion sigue su curso");
  } finally { rmSync(home, { recursive: true, force: true }); rmSync(packageRoot, { recursive: true, force: true }); }
});

test("la instalación en Codex refresca la copia que Codex guarda por versión, o dice qué correr", async () => {
  const { refreshCodexPlugin } = await import("./installer.mjs");
  const calls = [];
  const ok = refreshCodexPlugin({ run: (cmd, args) => { calls.push([cmd, ...args].join(" ")); return { status: 0 }; } });
  assert.deepEqual(calls, ["codex plugin add lore@personal"]);
  assert.equal(ok.refreshed, true);
  const missing = refreshCodexPlugin({ run: () => ({ error: Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" }) }) });
  assert.equal(missing.refreshed, false);
  assert.match(missing.message, /codex plugin add lore@personal/);
  const failed = refreshCodexPlugin({ run: () => ({ status: 1 }) });
  assert.equal(failed.refreshed, false);
  assert.match(failed.message, /codex plugin add lore@personal/);
});

test("el instalador ejecuta el shim de Codex en Windows sin DEP0190", { skip: process.platform !== "win32" }, () => {
  const bin = mkdtempSync(join(tmpdir(), "lore-codex-shim-"));
  try {
    writeFileSync(join(bin, "codex.cmd"), "@echo SHIM: %*\r\n");
    const env = { ...process.env };
    const pathKey = Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "Path";
    env[pathKey] = bin + ";" + (env[pathKey] ?? "");
    const result = spawnSync(process.execPath, ["--trace-deprecation", "--input-type=module", "-e",
      "import { refreshCodexPlugin } from './installer.mjs'; if (!refreshCodexPlugin().refreshed) process.exitCode = 1;",
    ], { cwd: new URL(".", import.meta.url), env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /SHIM: plugin add lore@personal/);
    assert.doesNotMatch(result.stderr, /DEP0190/);
  } finally { rmSync(bin, { recursive: true, force: true }); }
});

test("dos instalaciones a la vez en el mismo host: la segunda espera y las dos terminan bien", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "lore-turno-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const cli = join(import.meta.dirname, "lore-plugin.mjs"), env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex") };
  const corre = () => new Promise((listo) => { let salida = ""; const hijo = spawn(process.execPath, [cli, "install", "--target", "opencode"], { env }); for (const flujo of [hijo.stdout, hijo.stderr]) flujo.on("data", (parte) => { salida += parte; }); hijo.on("close", (codigo) => listo({ codigo, salida })); });
  const juntas = await Promise.all([corre(), corre(), corre()]);
  assert.deepEqual(juntas.map(({ codigo }) => codigo), [0, 0, 0], juntas.map(({ salida }) => salida).join("\n---\n"));
  assert.ok(juntas.some(({ salida }) => /waiting for it to finish/.test(salida))); assert.equal(existsSync(join(home, ".lore-plugin", "install.lock")), false, "el turno se suelta");
});

test("el turno de un proceso que ya no existe no retiene; el de uno vivo se respeta y se nombra", (t) => {
  const home = mkdtempSync(join(tmpdir(), "lore-turno-")), ruta = join(home, ".lore-plugin", "install.lock"); t.after(() => rmSync(home, { recursive: true, force: true })); mkdirSync(join(home, ".lore-plugin"));
  const muerto = spawnSync(process.execPath, ["-e", ""]).pid, hace = (ms) => { const cuando = new Date(Date.now() - ms); utimesSync(ruta, cuando, cuando); };
  writeFileSync(ruta, String(muerto)); hace(5_000); const soltar = tomarTurno({ home, espera: 0 }); assert.equal(readFileSync(ruta, "utf8"), String(process.pid));
  assert.throws(() => tomarTurno({ home, espera: 0 }), new RegExp(`process ${process.pid}\\) is still running`)); assert.equal(readFileSync(ruta, "utf8"), String(process.pid));
  soltar(); assert.equal(existsSync(ruta), false);
  writeFileSync(ruta, String(process.ppid)); soltar(); assert.equal(existsSync(ruta), true, "no suelta el de otro"); hace(16 * 60_000); tomarTurno({ home, espera: 0 })();
});

test("un turno con fecha en el futuro no retiene", (t) => {
  const home = mkdtempSync(join(tmpdir(), "lore-turno-")), carpeta = join(home, ".lore-plugin"), ruta = join(carpeta, "install.lock"); t.after(() => rmSync(home, { recursive: true, force: true })); mkdirSync(carpeta);
  const muerto = spawnSync(process.execPath, ["-e", ""]).pid; for (const minutos of [5, 180]) { const luego = new Date(Date.now() + minutos * 60_000); writeFileSync(ruta, String(muerto)); utimesSync(ruta, luego, luego); tomarTurno({ home, espera: 0 })(); }
  assert.deepEqual(readdirSync(carpeta), [], "no quedan restos del turno apartado");
});

test("un turno recién creado y vacío, o de un proceso que no se deja consultar, es de otro y se respeta", (t) => {
  const home = mkdtempSync(join(tmpdir(), "lore-turno-")), ruta = join(home, ".lore-plugin", "install.lock"); t.after(() => rmSync(home, { recursive: true, force: true })); mkdirSync(join(home, ".lore-plugin"));
  writeFileSync(ruta, ""); assert.throws(() => tomarTurno({ home, espera: 0 }), /process unknown\) is still running/); assert.equal(existsSync(ruta), true);
  writeFileSync(ruta, "4242"); const antes = new Date(Date.now() - 60_000); utimesSync(ruta, antes, antes);
  t.mock.method(process, "kill", () => { throw Object.assign(new Error("no se deja"), { code: "EPERM" }); }); assert.throws(() => tomarTurno({ home, espera: 0 }), /process 4242\) is still running/); assert.equal(readFileSync(ruta, "utf8"), "4242");
});

test("un turno que no trae un número se aparta y no deja la instalación dando vueltas", (t) => {
  const home = mkdtempSync(join(tmpdir(), "lore-turno-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const ruta = join(home, ".lore-plugin", "install.lock"); mkdirSync(dirname(ruta), { recursive: true });
  for (const texto of ["hola", "12 abc", "\0\0\0\0"]) for (const hace of [5_000, 3_600_000]) {
    writeFileSync(ruta, texto); const antes = new Date(Date.now() - hace); utimesSync(ruta, antes, antes);
    const inicio = performance.now(), soltar = tomarTurno({ home, espera: 0 }); assert.ok(performance.now() - inicio < 2_000, JSON.stringify(texto)); assert.equal(readFileSync(ruta, "utf8"), String(process.pid)); soltar();
  }
});
test("lo que dejó una instalación cortada se limpia en la siguiente; una transacción y lo reciente, no", (t) => {
  const home = mkdtempSync(join(tmpdir(), "lore-restos-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const staging = join(home, ".lore-plugin", "staging"), viejo = new Date(Date.now() - 3_600_000);
  for (const nombre of ["claude-0123456789ab", "opencode-kit-0123456789ab", "opencode-skills-0123456789ab", "codex-pick-0123456789ab", "codex-managed-0123456789ab", "claude-ffffffffffff"]) { mkdirSync(join(staging, nombre), { recursive: true }); if (!nombre.includes("fff")) utimesSync(join(staging, nombre), viejo, viejo); }
  installLocalEntry({ home, packageRoot: join(import.meta.dirname, ".."), host: "claude" });
  assert.deepEqual(readdirSync(staging).filter((n) => /^(?:claude|codex)-/.test(n) && !n.endsWith("transaction")).sort(), ["claude-ffffffffffff", "codex-managed-0123456789ab"]);
});
test("la marca de quien murió retirando un turno se quita al rato, también con la fecha adelantada", (t) => {
  const home = mkdtempSync(join(tmpdir(), "lore-marca-")); t.after(() => rmSync(home, { recursive: true, force: true })); const ruta = join(home, ".lore-plugin", "install.lock"); mkdirSync(dirname(ruta), { recursive: true });
  for (const minutos of [-2, 60]) { const cuando = new Date(Date.now() + minutos * 60_000), viejo = new Date(Date.now() - 60_000); writeFileSync(ruta, "999999"); utimesSync(ruta, viejo, viejo); writeFileSync(`${ruta}.limpia`, "999999"); utimesSync(`${ruta}.limpia`, cuando, cuando); tomarTurno({ home, espera: 0 })(); assert.equal(existsSync(`${ruta}.limpia`), false); }
});
test("tres procesos ante un turno abandonado entran de a uno, y ninguno falla por el que se está soltando", async (t) => {
  // En Windows, la ruta real de un archivo que se está borrando es una interna del disco: así se vio fallar el 2026-12-24.
  const home = mkdtempSync(join(tmpdir(), "lore-carrera-")); t.after(() => rmSync(home, { recursive: true, force: true }));
  const ruta = join(home, ".lore-plugin", "install.lock"); mkdirSync(dirname(ruta), { recursive: true });
  const codigo = `import { appendFileSync, existsSync, rmSync, writeFileSync } from "node:fs"; import { join } from "node:path"; import { tomarTurno } from ${JSON.stringify(new URL("./installer.mjs", import.meta.url).href)};
    const home = process.argv[1], dentro = join(home, "dentro"); console.log("listo");
    process.stdin.on("data", () => { try { const soltar = tomarTurno({ home, espera: 20_000 }); if (existsSync(dentro)) appendFileSync(join(home, "choque"), "x"); writeFileSync(dentro, "1"); rmSync(dentro, { force: true }); soltar(); console.log("hecho"); } catch (error) { console.log("falló " + error.message); } });`;
  const hijos = [1, 2, 3].map(() => spawn(process.execPath, ["--input-type=module", "-e", codigo, home], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true })); t.after(() => { for (const h of hijos) h.kill(); });
  const oye = (h) => new Promise((listo) => h.stdout.once("data", (d) => listo(String(d).trim()))); await Promise.all(hijos.map(oye));
  for (let i = 0; i < 30; i += 1) {
    writeFileSync(ruta, "999999"); const antes = new Date(Date.now() - 60_000); utimesSync(ruta, antes, antes);
    const dicen = hijos.map(oye); for (const h of hijos) h.stdin.write("x"); assert.deepEqual(await Promise.all(dicen), ["hecho", "hecho", "hecho"], `vuelta ${i}`);
  }
  assert.equal(existsSync(join(home, "choque")), false); assert.equal(existsSync(ruta), false);
});

test("copyTree copia a una ruta con tildes, reemplaza lo que hay y respeta el filtro; el instalador no usa cpSync", async (t) => {
  const { copyTree } = await import("./installer.mjs");
  const casa = join(mkdtempSync(join(tmpdir(), "copia-")), "José Ñandú é"); t.after(() => rmSync(dirname(casa), { recursive: true, force: true }));
  const de = join(casa, "de"), a = join(casa, "a", "copia"); mkdirSync(join(de, "sub"), { recursive: true });
  writeFileSync(join(de, "uno.txt"), "nuevo"); writeFileSync(join(de, "sub", "dos.txt"), "2"); writeFileSync(join(de, "x.test.mjs"), "no");
  mkdirSync(a, { recursive: true }); writeFileSync(join(a, "uno.txt"), "viejo"); writeFileSync(join(a, "queda.txt"), "q");
  copyTree(de, a, { recursive: true, filter: (path) => !path.endsWith(".test.mjs") });
  assert.deepEqual(readdirSync(a).sort(), ["queda.txt", "sub", "uno.txt"]); assert.equal(readFileSync(join(a, "uno.txt"), "utf8"), "nuevo"); assert.equal(readFileSync(join(a, "sub", "dos.txt"), "utf8"), "2");
  assert.deepEqual(readdirSync(dirname(casa)), ["José Ñandú é"], "no deja otra carpeta con el nombre corrupto");
  copyTree(join(de, "uno.txt"), join(casa, "b", "uno.txt")); assert.equal(readFileSync(join(casa, "b", "uno.txt"), "utf8"), "nuevo"); assert.throws(() => copyTree(de, join(casa, "c")), /recursive/);
  // En Node 22 con Windows, `cpSync` estropea estas rutas; con otra versión nadie lo vería, así que se mira también el código.
  assert.doesNotMatch(readFileSync(new URL("./installer.mjs", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""), /\bcpSync\b/);
});
