import "../bench/temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CONTENT_RECEIPT, codexBundleHash, codexInstalledCopies, expectedCodexHooks, inspectCodexHooks, pluginContentHash } from "./doctor-codex.mjs";
import { codexCachedPluginRoot, copiaCompleta } from "./copia-completa.mjs";
import { anterior, informeDeEntrada } from "./doctor-entrada.mjs";
import { copyTree, installLocalEntry, installOpenCode, LOCAL_CHAIN, OPENCODE_PLUGIN, RETIRADOS } from "./installer.mjs";

const kit = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(kit, "scripts", "lore-plugin.mjs");
const VERSION = JSON.parse(readFileSync(join(kit, "package.json"), "utf8")).version;
const HOSTS = ["claude", "opencode", "codex"];

/** Un directorio de usuario propio, con espacio y tilde: las órdenes que el doctor imprime tienen que correr copiadas también ahí. */
function hogar(t) {
  const base = mkdtempSync(join(tmpdir(), "lore-doctor-salida-")); t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "Usuario con tilde é"); mkdirSync(home); return home;
}
const entorno = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex"), LORE_HOOK_LOG_DIR: join(home, "registro") });
/** El mismo entorno sin `claude` ni `codex` en el PATH. */
const sinHosts = (home) => { const env = entorno(home); for (const clave of Object.keys(env)) if (clave.toLowerCase() === "path") delete env[clave]; return { ...env, PATH: dirname(process.execPath) }; };
const doctor = (host, home) => spawnSync(process.execPath, [cli, "doctor", host], { encoding: "utf8", env: entorno(home) });
const ultima = (r) => r.stdout.trim().split(/\r?\n/).at(-1);

/** Lo que un host carga del kit, sin las carpetas que ningún doctor mira. */
function copiaDelPlugin(destino) {
  for (const parte of ["package.json", ".claude-plugin", ".codex-plugin", "hooks", "scripts", "skills"]) copyTree(join(kit, parte), join(destino, parte), { recursive: true });
  return destino;
}
function apuntarClaude(home, raiz) {
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "lore@lore-plugin": [{ installPath: raiz }] } }));
}
function copiaEnCodex(home, marketplace, version = VERSION) {
  const raiz = join(home, ".codex", "plugins", "cache", marketplace, "lore", version); copiaDelPlugin(raiz);
  if (version !== VERSION) writeFileSync(join(raiz, "package.json"), JSON.stringify({ version }));
  return raiz;
}
function aprobar(home, ...copias) {
  writeFileSync(join(home, ".codex", "config.toml"), copias.flatMap(({ raiz, marketplace }) => expectedCodexHooks(raiz, { marketplace }).map((hook) => `[hooks.state."${hook.key}"]\ntrusted_hash = "${hook.hash}"\ntrusted_content_hash = "${codexBundleHash(raiz)}"\n`)).join("\n"));
}
/** Instala el plugin de ese host, sin la entrada local, y devuelve la raíz de lo instalado. */
function instalado(host, home) {
  if (host === "claude") { const raiz = copiaDelPlugin(join(home, "plugin")); apuntarClaude(home, raiz); return raiz; }
  if (host === "codex") { const raiz = copiaEnCodex(home, "lore-plugin"); aprobar(home, { raiz, marketplace: "lore-plugin" }); return raiz; }
  const { pluginRoot } = installOpenCode({ home, packageRoot: kit }); for (const nombre of readdirSync(join(home, ".lore-plugin"))) if (nombre !== "kit") rmSync(join(home, ".lore-plugin", nombre), { recursive: true, force: true });
  return pluginRoot;
}
const entrada = (host, home, packageRoot = kit) => installLocalEntry({ home, packageRoot, host });
function cadenaCon(t, version) {
  const raiz = mkdtempSync(join(tmpdir(), "lore-cadena-")); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const rel of LOCAL_CHAIN) { mkdirSync(dirname(join(raiz, rel)), { recursive: true }); copyTree(join(kit, rel), join(raiz, rel)); }
  writeFileSync(join(raiz, "package.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(kit, "package.json"), "utf8")), version })); return raiz;
}

for (const host of HOSTS) {
  test(`doctor ${host} (H4-12): sale con 1 en un hogar vacío y lo dice al final`, (t) => {
    const r = doctor(host, hogar(t)); assert.equal(r.status, 1, r.stdout + r.stderr); assert.match(ultima(r), /ausente/); assert.equal(r.stderr, "");
  });

  test(`doctor ${host} (H4-01): entrada local vieja o ausente sale con 1 y da la orden que la renueva sin lanzar el host`, (t) => {
    const home = hogar(t); instalado(host, home);
    const renueva = (antes) => {
      assert.equal(antes.status, 1, antes.stdout + antes.stderr);
      const orden = antes.stdout.match(new RegExp(`node "([^"]+lore-plugin\\.mjs)" install --target ${host} --entry-only`)); assert.ok(orden, antes.stdout);
      const r = spawnSync(process.execPath, [orden[1], "install", "--target", host, "--entry-only"], { encoding: "utf8", env: sinHosts(home) }); assert.equal(r.status, 0, r.stdout + r.stderr);
      const despues = doctor(host, home); assert.equal(despues.status, 0, despues.stdout + despues.stderr); assert.match(ultima(despues), /completo/);
    };
    const ausente = doctor(host, home); assert.match(ausente.stdout, /[Ee]ntrada local ausente/); assert.match(ultima(ausente), /ausente/); renueva(ausente);
    entrada(host, home, cadenaCon(t, "0.0.1"));
    const vieja = doctor(host, home); assert.match(vieja.stdout, /[Ee]ntrada local 0\.0\.1/); assert.ok(vieja.stdout.includes(`plugin ${VERSION}`)); assert.match(ultima(vieja), /desfasado/); renueva(vieja);
  });
}

for (const host of ["claude", "opencode"]) test(`doctor ${host} (H4-12): sale con 1 y nombra el archivo que falta`, (t) => {
  const home = hogar(t); const raiz = instalado(host, home); entrada(host, home);
  rmSync(join(raiz, ...(host === "claude" ? ["hooks"] : []), "delegation-guard.mjs"));
  const r = doctor(host, home); assert.equal(r.status, 1); assert.match(r.stdout, /delegation-guard\.mjs comprobado ausente/); assert.match(ultima(r), /ausente.*delegation-guard\.mjs/);
});

test("doctor claude (H4-12): un registro de plugins ilegible es «no comprobable», no «ausente»", (t) => {
  const home = hogar(t); mkdirSync(join(home, ".claude", "plugins"), { recursive: true }); entrada("claude", home);
  for (const texto of ["{ roto", JSON.stringify({ plugins: { "lore@lore-plugin": [{ installPath: kit }, { installPath: join(kit, "otra") }] } })]) {
    writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), texto);
    const r = doctor("claude", home); assert.equal(r.status, 1); assert.match(ultima(r), /no comprobable/); assert.doesNotMatch(ultima(r), /ausente/);
  }
});

test("doctor claude: también mira los hooks que solo declara Claude Code", (t) => {
  const home = hogar(t); instalado("claude", home); entrada("claude", home);
  assert.match(doctor("claude", home).stdout, /Declarado: PostToolUseFailure/);
  rmSync(join(home, "plugin", "hooks", "claude-hooks.json")); const r = doctor("claude", home); assert.equal(r.status, 1); assert.match(ultima(r), /ausente.*claude-hooks\.json/);
});

test("doctor claude: la misma copia en dos alcances es una instalación; sin skills o sin un módulo que la guardia importa no está completo", (t) => {
  const home = hogar(t), raiz = instalado("claude", home); entrada("claude", home);
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "lore@lore-plugin": [{ scope: "user", installPath: raiz }, { scope: "project", installPath: raiz }] } }));
  const sano = doctor("claude", home); assert.equal(sano.status, 0, ultima(sano)); assert.match(ultima(sano), /el contenido de cada archivo no se comprueba/);
  rmSync(join(raiz, "hooks", "shell-words.mjs")); const sin = doctor("claude", home); assert.equal(sin.status, 1); assert.match(ultima(sin), /ausente: .*hooks\/shell-words\.mjs/);
  copyTree(join(kit, "hooks", "shell-words.mjs"), join(raiz, "hooks", "shell-words.mjs")); rmSync(join(raiz, "skills"), { recursive: true });
  const nada = doctor("claude", home); assert.equal(nada.status, 1); assert.match(ultima(nada), /ausente: .*las skills/);
});
test("doctor opencode: nombra la skill que la instalación anotó y ya no está", (t) => {
  const home = hogar(t); instalado("opencode", home); entrada("opencode", home); assert.equal(doctor("opencode", home).status, 0);
  rmSync(join(home, ".config", "opencode", "skills", "vespi"), { recursive: true }); const r = doctor("opencode", home); assert.equal(r.status, 1); assert.match(ultima(r), /ausente: la skill vespi/);
});
test("doctor opencode: sin la copia completa, o con un comando que no puede correr, no está completo y dice cómo reponerla", (t) => {
  const home = hogar(t); instalado("opencode", home); entrada("opencode", home); const copia = join(home, ".lore-plugin", "kit", "opencode"); assert.equal(doctor("opencode", home).status, 0);
  const falla = (que) => { const r = doctor("opencode", home); assert.equal(r.status, 1, r.stdout); assert.match(ultima(r), que); return r.stdout.match(/Para completarla: node "([^"]+)" install --target opencode/)?.[1]; };
  // Un guion que solo usa un comando de la copia: se repone para mirar el siguiente.
  const cristal = join(copia, "skills", "transmute-lore", "scripts", "crystallize.mjs"), texto = readFileSync(cristal); rmSync(cristal); falla(/crystallize\.mjs de la copia completa/); writeFileSync(cristal, texto);
  // Un módulo que `operation` importa, dentro de una carpeta que sí está.
  rmSync(join(copia, "skills", "vespi", "core", "coordinator.mjs")); falla(/ausente: .*skills\/vespi\/core\/coordinator\.mjs de la copia completa/);
  rmSync(join(copia, "scripts", "operation-cli.mjs")); falla(/scripts\/operation-cli\.mjs de la copia completa/);
  rmSync(copia, { recursive: true }); const orden = falla(/ausente: la copia completa del kit/); assert.ok(orden);
  const r = spawnSync(process.execPath, [orden, "install", "--target", "opencode"], { encoding: "utf8", env: sinHosts(home) }); assert.equal(r.status, 0, r.stderr);
  assert.equal(doctor("opencode", home).status, 0);
});
for (const host of HOSTS) test(`doctor ${host}: a la entrada local le falta un archivo y lo dice, aunque su versión sea la del plugin`, (t) => {
  const home = hogar(t); instalado(host, home); entrada(host, home); rmSync(join(home, ".lore-plugin", "entry", host, "hooks", "lore-state.mjs"));
  const r = doctor(host, home); assert.equal(r.status, 1, r.stdout); assert.match(ultima(r), /ausente: .*hooks\/lore-state\.mjs de la entrada local/); assert.match(r.stdout, new RegExp(`Para reponerla: node "[^"]+" install --target ${host} --entry-only`));
});
test("doctor opencode sobre una 2.6.1 sana dice «versión anterior», no «ausente», y da la orden que la actualiza", (t) => {
  const home = hogar(t), raiz = instalado("opencode", home); entrada("opencode", home, cadenaCon(t, "2.6.1"));
  const de261 = ["opencode-plugin.js", "session-opening-context.mjs", "delegation-guard.mjs", "delivery-observer.mjs", "opencode-input.mjs", "lore-guard.mjs", "lore-state.mjs", "lore-turno.mjs"];
  for (const nombre of OPENCODE_PLUGIN.filter((archivo) => !de261.includes(archivo))) rmSync(join(raiz, nombre));
  rmSync(join(home, ".lore-plugin", "kit"), { recursive: true });
  const recibo = join(home, ".config", "opencode", "lore-plugin.json"); const { skills } = JSON.parse(readFileSync(recibo, "utf8")).installed; writeFileSync(recibo, JSON.stringify({ version: "2.6.1", installed: { skills } }));
  const r = doctor("opencode", home); assert.equal(r.status, 1); assert.doesNotMatch(r.stdout, /comprobado ausente/); assert.doesNotMatch(ultima(r), /ausente/); assert.match(ultima(r), /desfasado/);
  assert.match(r.stdout, /Para completarla: node "[^"]+" install --target opencode/);
});
test("con una RC y su versión final guardadas a la vez, se usa la final", (t) => {
  const home = hogar(t), copias = ["2.6.2-rc.1", "2.6.2", "2.6.2-rc.10"].map((version) => ({ version, installPath: join(home, version) }));
  for (const { version, installPath } of copias) { mkdirSync(join(installPath, "scripts"), { recursive: true }); writeFileSync(join(installPath, "package.json"), JSON.stringify({ version })); writeFileSync(join(installPath, "scripts", "lore-plugin.mjs"), ""); copiarACodex(home, version); }
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true }); writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "lore@lore-plugin": copias } }));
  assert.equal(copiaCompleta({ home, host: "claude" }), join(home, "2.6.2", "scripts", "lore-plugin.mjs"));
  assert.equal(codexCachedPluginRoot({ home, codexHome: join(home, ".codex") }), join(home, ".codex", "plugins", "cache", "lore-plugin", "lore", "2.6.2"));
});
function copiarACodex(home, version) { const raiz = join(home, ".codex", "plugins", "cache", "lore-plugin", "lore", version); mkdirSync(raiz, { recursive: true }); writeFileSync(join(raiz, "package.json"), JSON.stringify({ version })); }
test("un kit más viejo que el plugin no da una orden que lo bajaría de versión", () => {
  const linea = (version) => informeDeEntrada({ host: "opencode", entrada: { version: "2.6.0", ruta: "x" }, version, raizDelPlugin: kit, hallazgos: { ausente: [], desfasado: [] } }).join("\n");
  assert.doesNotMatch(linea("99.0.0"), /install --target/); assert.match(linea("99.0.0"), /sin bajar de versión, corre este mismo diagnóstico desde el kit 99\.0\.0/); assert.match(linea(VERSION), /install --target opencode --entry-only/); assert.match(linea("2.5.0"), /install --target opencode(?! --entry-only)/, "un kit más nuevo que el plugin instala los dos");
  for (const [a, b, si] of [["2.6.1", "2.6.2", true], ["2.6.2", "2.6.2", false], ["2.6.2-rc.1", "2.6.2", true], ["2.6.2", "2.6.2-rc.1", false], ["2.6.2-rc.2", "2.6.2-rc.10", true], ["2.10.0", "2.9.9", false]]) assert.equal(anterior(a, b), si, `${a} ${b}`);
});
test("una instalación que se detiene dice qué la detuvo, sin la pila de Node", (t) => {
  const home = hogar(t); mkdirSync(join(home, ".config", "opencode"), { recursive: true }); writeFileSync(join(home, ".config", "opencode", "tui.json"), "{ roto");
  const r = spawnSync(process.execPath, [cli, "install", "--target", "opencode"], { encoding: "utf8", env: sinHosts(home) });
  assert.equal(r.status, 1); assert.match(r.stderr, /^Lore Plugin: the install stopped: /); assert.doesNotMatch(r.stderr, /\n\s+at /);
});
test("una skill retirada se aparta: si la persona puso ahí la suya, queda una copia", (t) => {
  const home = hogar(t); instalado("opencode", home); const config = join(home, ".config", "opencode"), recibo = join(config, "lore-plugin.json");
  const anotado = JSON.parse(readFileSync(recibo, "utf8")); writeFileSync(recibo, JSON.stringify({ ...anotado, installed: { ...anotado.installed, skills: [...anotado.installed.skills, "vieja"] } }));
  mkdirSync(join(config, "skills", "vieja")); writeFileSync(join(config, "skills", "vieja", "SKILL.md"), "de la persona\n");
  assert.deepEqual(installOpenCode({ home, packageRoot: kit }).removed, ["vieja"]);
  const aparte = join(home, ".lore-plugin", RETIRADOS); assert.equal(readFileSync(join(aparte, readdirSync(aparte)[0], "vieja", "SKILL.md"), "utf8"), "de la persona\n");
});

test("doctor opencode: Lore en las dos carpetas que OpenCode carga sale con 1", (t) => {
  const home = hogar(t); const raiz = instalado("opencode", home); entrada("opencode", home); assert.equal(doctor("opencode", home).status, 0);
  const otra = join(dirname(raiz), basename(raiz) === "plugin" ? "plugins" : "plugin"); mkdirSync(otra, { recursive: true });
  for (const archivo of OPENCODE_PLUGIN) copyTree(join(raiz, archivo), join(otra, archivo));
  const r = doctor("opencode", home); assert.equal(r.status, 1); assert.match(ultima(r), /duplicado/);
});

test("doctor codex (H1-12): la instalación del README se examina con sus claves, y la del instalador igual que antes", (t) => {
  const home = hogar(t); const raiz = instalado("codex", home); entrada("codex", home);
  assert.deepEqual(codexInstalledCopies({ home, codexHome: join(home, ".codex") }).map((c) => [c.marketplace, c.version, c.root]), [["lore-plugin", VERSION, raiz]]);
  // La clave va escrita aquí y no calculada: es la que Codex guarda en su config.toml.
  const claves = readFileSync(join(home, ".codex", "config.toml"), "utf8").match(/hooks\.state\."[^"]+/g); assert.ok(claves.length > 4 && claves.every((clave) => clave.startsWith('hooks.state."lore@lore-plugin:hooks/hooks.json:')), claves[0]);
  assert.ok(inspectCodexHooks({ pluginRoot: raiz, codexHome: join(home, ".codex") }).every((hook) => hook.status === "coincide con la config local"));
  const r = doctor("codex", home); assert.equal(r.status, 0, r.stdout); assert.doesNotMatch(r.stdout, /reinstala|personal/);
  const otro = hogar(t); const personal = copiaEnCodex(otro, "personal"); aprobar(otro, { raiz: personal, marketplace: "personal" }); entrada("codex", otro);
  const sinRecibo = doctor("codex", otro); assert.equal(sinRecibo.status, 1, "la copia del instalador trae recibo: que falte es un hallazgo"); assert.match(sinRecibo.stdout, /sin referencia de instalación/);
  writeFileSync(join(personal, CONTENT_RECEIPT), `${pluginContentHash(personal)}\n`); aprobar(otro, { raiz: personal, marketplace: "personal" }); assert.equal(doctor("codex", otro).status, 0);
});

test("doctor codex (H1-12): con dos copias las nombra y dice cuál mira; sin ninguna da los dos caminos", (t) => {
  const home = hogar(t); const nueva = instalado("codex", home); const vieja = copiaEnCodex(home, "lore-plugin", "2.5.9"); const personal = copiaEnCodex(home, "personal", "2.5.3"); entrada("codex", home);
  const r = doctor("codex", home); for (const raiz of [nueva, vieja, personal]) assert.ok(r.stdout.includes(raiz), raiz); assert.ok(r.stdout.includes(`Plugin examinado: ${nueva}`));
  const nada = doctor("codex", hogar(t)); assert.equal(nada.status, 1);
  assert.match(nada.stdout, /codex plugin add lore@lore-plugin/); assert.match(nada.stdout, /install --target codex/); assert.doesNotMatch(nada.stdout, /reinstala/);
});

test("install --target claude: si el comando del host falla, se nombra con su código", (t) => {
  const home = hogar(t); const bin = join(home, "bin"); mkdirSync(bin);
  if (process.platform === "win32") writeFileSync(join(bin, "claude.cmd"), "@exit /b 3\r\n"); else { writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 3\n"); chmodSync(join(bin, "claude"), 0o755); }
  const env = sinHosts(home); env.PATH = [bin, env.PATH, ...(process.platform === "win32" ? [join(process.env.SystemRoot, "System32")] : ["/bin", "/usr/bin"])].join(process.platform === "win32" ? ";" : ":");
  const r = spawnSync(process.execPath, [cli, "install", "--target", "claude"], { encoding: "utf8", env });
  assert.equal(r.status, 3, r.stderr); assert.match(r.stderr, /claude plugin marketplace add andresanemic\/lore-plugin.*3/);
});

test("install --entry-only: con «all» renueva las tres entradas y nada más; sin destino no hace nada", (t) => {
  const home = hogar(t); const corre = (...args) => spawnSync(process.execPath, [cli, "install", ...args], { encoding: "utf8", env: sinHosts(home) });
  assert.equal(corre("--entry-only").status, 2); const r = corre("--target", "all", "--entry-only"); assert.equal(r.status, 0, r.stderr);
  for (const host of HOSTS) assert.equal(JSON.parse(readFileSync(join(home, ".lore-plugin", "entry", host, "package.json"), "utf8")).version, VERSION);
  assert.throws(() => readFileSync(join(home, ".config", "opencode", "lore-plugin.json"))); assert.throws(() => readFileSync(join(home, ".agents", "plugins", "marketplace.json")));
});
test("doctor claude: sin el guion de un subcomando no está completo", (t) => {
  const home = hogar(t), raiz = instalado("claude", home); entrada("claude", home); assert.equal(doctor("claude", home).status, 0);
  for (const rel of ["scripts/operation-cli.mjs", "scripts/vigilante.mjs", "skills/transmute-lore/scripts/crystallize.mjs"]) { rmSync(join(raiz, rel)); const r = doctor("claude", home); assert.equal(r.status, 1, rel); assert.ok(ultima(r).includes(rel), ultima(r)); copyTree(join(kit, rel), join(raiz, rel)); }
});
test("doctor opencode: una copia completa de otra versión no está al día, y un kit más viejo no ofrece reinstalar encima", (t) => {
  const home = hogar(t); instalado("opencode", home); entrada("opencode", home); const copia = join(home, ".lore-plugin", "kit", "opencode", ".claude-plugin", "plugin.json"), recibo = join(home, ".config", "opencode", "lore-plugin.json");
  writeFileSync(copia, JSON.stringify({ ...JSON.parse(readFileSync(copia, "utf8")), version: "2.0.0" })); const vieja = doctor("opencode", home); assert.equal(vieja.status, 1); assert.match(ultima(vieja), /desfasado: .*la copia completa del kit/); assert.match(vieja.stdout, /Para completarla:/);
  writeFileSync(recibo, JSON.stringify({ ...JSON.parse(readFileSync(recibo, "utf8")), version: "99.0.0" })); const adelante = doctor("opencode", home); assert.equal(adelante.status, 1); assert.doesNotMatch(adelante.stdout, /Para completarla:/);
});
