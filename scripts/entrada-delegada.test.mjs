// Tarea 9 del tramo E (H4-02): la entrada local alcanza todos los subcomandos, corriendo la copia completa del host.
import "../bench/temporal-propio.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
import { DELEGADOS, SIN_COPIA, codexCachedPluginRoot, copiaCompleta, opencodeKitRoot } from "./copia-completa.mjs";
import { copyTree, installCodex, installLocalEntry, installOpenCode, localEntryPaths } from "./installer.mjs";
import { ayudaDe } from "./skill-text.mjs";
import { readServedOperation } from "../hooks/lore-state.mjs";

const kit = resolve(dirname(fileURLToPath(import.meta.url)), ".."), VERSION = JSON.parse(readFileSync(join(kit, "package.json"), "utf8")).version;
const HOSTS = ["claude", "codex", "opencode"];
const base = mkdtempSync(join(tmpdir(), "entrada-delegada-")); after(() => rmSync(base, { recursive: true, force: true }));
const home = join(base, "Usuario con tilde é"); mkdirSync(home);
// Los tres hosts, instalados desde el kit real. Claude guarda el paquete que baja su marketplace: aquí se pone el mismo contenido.
const opencode = installOpenCode({ home, packageRoot: kit });
installCodex({ home, packageRoot: kit }); installLocalEntry({ home, packageRoot: kit, host: "claude" });
const deClaude = join(home, ".claude", "plugins", "cache", "lore-plugin", "lore", VERSION);
copyTree(opencode.kitRoot, deClaude, { recursive: true });
writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "lore@lore-plugin": [{ scope: "user", installPath: deClaude, version: VERSION }] } }));

const correr = (en, host, args, extra = {}) => { const r = spawnSync(process.execPath, [localEntryPaths({ home: en })[host], ...args], { encoding: "utf8", cwd: base, env: { ...process.env, HOME: en, USERPROFILE: en, CODEX_HOME: join(en, ".codex"), LORE_ESTADO_DIR: join(en, "estado"), ...extra } }); return { status: r.status, out: r.stdout + r.stderr }; };
let cuenta = 0;
function carpetas() {
  const raiz = join(base, `caso-${cuenta += 1}`), dir = Object.fromEntries(["vacio", "repoGit", "conOperacion", "proyecto", "perfil"].map((n) => [n, join(raiz, n)]));
  for (const ruta of Object.values(dir)) mkdirSync(ruta, { recursive: true });
  execFileSync("git", ["init", "-q", dir.repoGit]); writeFileSync(join(dir.conOperacion, "FASES.md"), "# Fases\n");
  const abierta = spawnSync(process.execPath, [join(kit, "scripts", "lore-plugin.mjs"), "operation", "hold", "--root", dir.conOperacion, "--json", JSON.stringify({ goal: "Probar la entrada", owner: "coordinador", authority: { spend: [] } })], { encoding: "utf8" });
  dir.id = (({ id, operation }) => id ?? operation?.id ?? operation)(JSON.parse(abierta.stdout.trim().split("\n").pop())); assert.match(String(dir.id), /^op-/, abierta.stdout + abierta.stderr);
  return dir;
}
// `texto` solo lo imprime la implementación de cada uno; `modulo` es lo que ese comando carga aparte en la copia completa.
const filas = (host, dir) => [
  { sub: "install", args: ["install", "--target", host, "--entry-only"], codigo: 0, texto: /Local Lore CLI for \w+ installed and verified/ },
  { sub: "doctor", args: ["doctor", host], codigo: null, texto: /Resultado: |AVISO Caché de Lore/, modulo: "scripts/doctor-hosts.mjs" },
  { sub: "statusline", args: ["statusline", "install"], codigo: 0, texto: /statusline install complete/ },
  { sub: "crystallize", args: ["crystallize"], codigo: null, texto: /crystallize\.mjs pack/, modulo: "skills/transmute-lore/scripts/crystallize.mjs" },
  { sub: "vigilante", args: ["vigilante", dir.vacio, "--json"], codigo: 0, texto: /"veredicto"/ },
  { sub: "fases", args: ["fases", "install-hook", dir.repoGit], codigo: 0, texto: /pre-commit de FASES instalado/, efecto: () => existsSync(join(dir.repoGit, ".git", "hooks", "pre-commit")) },
  { sub: "operation", args: ["operation", "status", "--root", dir.conOperacion, "--id", dir.id], codigo: 0, texto: /"ok": ?true/, modulo: "scripts/operation-cli.mjs" },
  { sub: "opencode-permissions", args: ["opencode-permissions", "--project", dir.proyecto], codigo: 0, texto: /Would write/, modulo: "scripts/opencode-permissions.mjs" },
  { sub: "opencode-sandbox", args: ["opencode-sandbox", dir.perfil, "--json"], codigo: 0, texto: /"path"/, modulo: "scripts/opencode-permissions.mjs" },
];

for (const host of HOSTS) test(`desde la entrada local de ${host}, cada subcomando delegado llega a su implementación`, () => {
  const dir = carpetas(), lista = filas(host, dir);
  assert.deepEqual(lista.map((f) => f.sub).sort(), [...DELEGADOS].sort(), "un delegado sin su fila");
  for (const { sub, args, codigo, texto, efecto } of lista) {
    const r = correr(home, host, args);
    assert.match(r.out, texto, `${host} ${sub}`); if (codigo !== null) assert.equal(r.status, codigo, `${host} ${sub}: ${r.out}`);
    assert.doesNotMatch(r.out, /Usage: lore-plugin install|Usage: lore-cli|Cannot find module/, `${host} ${sub}`);
    if (efecto) assert.equal(efecto(), true, `${host} ${sub}`);
  }
  // El código de la implementación vuelve entero, y el entorno llega: la sesión queda anotada con su operación.
  assert.equal(correr(home, host, ["fases", "install-hook", dir.vacio]).status, 2);
  const actual = correr(home, host, ["operation", "current", "--root", dir.conOperacion, "--id", dir.id], { CLAUDE_CODE_SESSION_ID: `sesion-${host}` });
  assert.equal(readServedOperation(`sesion-${host}`, dir.conOperacion), dir.id, actual.out);
});

for (const { sub, modulo } of filas("opencode", {}).filter((f) => f.modulo)) test(`sin ${modulo} en la copia completa, «${sub}» no se da por bueno`, () => {
  const ruta = join(opencode.kitRoot, modulo), aparte = join(base, "aparte.mjs"); copyTree(ruta, aparte); rmSync(ruta);
  try { const f = filas("opencode", carpetas()).find((x) => x.sub === sub), r = correr(home, "opencode", f.args); assert.notEqual(r.status, 0); assert.doesNotMatch(r.out, f.texto); }
  finally { copyTree(aparte, ruta); }
});

test("sin copia completa, la entrada dice dónde la buscó y sale con su código propio", () => {
  const solo = join(base, "solo-entrada"); mkdirSync(solo);
  for (const host of HOSTS) {
    installLocalEntry({ home: solo, packageRoot: kit, host }); const r = correr(solo, host, ["operation", "status"]);
    assert.equal(r.status, 3, r.out); assert.equal(SIN_COPIA, 3, "ni el 0 de lo hecho, ni el 1 de una falla, ni el 2 de un comando desconocido"); assert.match(r.out, /lore-plugin\.mjs/); assert.doesNotMatch(r.out, /Usage: lore-cli/);
    assert.equal(copiaCompleta({ home: solo, host }), null);
  }
});

test("cada host corre su propia copia, y la entrada del clon la que tiene al lado", () => {
  assert.equal(copiaCompleta({ home, host: "claude" }), join(deClaude, "scripts", "lore-plugin.mjs"));
  assert.equal(copiaCompleta({ home, host: "opencode" }), join(opencodeKitRoot(home), "scripts", "lore-plugin.mjs"));
  assert.equal(copiaCompleta({ home, host: "codex" }), join(home, ".agents", "plugins", "plugins", "lore", "scripts", "lore-plugin.mjs"));
  assert.equal(copiaCompleta({ home, host: "otro", desde: join(kit, "scripts") }), join(kit, "scripts", "lore-plugin.mjs"));
  // Codex corre desde su caché: cuando la tiene, esa es la copia.
  const cache = join(home, ".codex", "plugins", "cache", "personal", "lore", VERSION), previo = process.env.CODEX_HOME; delete process.env.CODEX_HOME;
  copyTree(join(home, ".agents", "plugins", "plugins", "lore"), cache, { recursive: true });
  try { assert.equal(codexCachedPluginRoot({ home }), cache); assert.equal(copiaCompleta({ home, host: "codex" }), join(cache, "scripts", "lore-plugin.mjs")); }
  finally { rmSync(cache, { recursive: true, force: true }); if (previo !== undefined) process.env.CODEX_HOME = previo; }
});

test("las dos ayudas anuncian los mismos comandos", () => {
  const de = (cli, nombre) => [...new Set([...ayudaDe(join(kit, "scripts", cli)).matchAll(new RegExp(`${nombre} ([a-z][a-z|-]*)`, "g"))].flatMap(([, c]) => c.split("|")))].sort();
  assert.deepEqual(de("lore-cli.mjs", "lore-cli"), de("lore-plugin.mjs", "lore-plugin"));
});

test("instalar OpenCode desde su propia copia completa la deja igual", () => {
  const r = correr(home, "opencode", ["install", "--target", "opencode"]);
  assert.equal(r.status, 0, r.out); assert.match(correr(home, "opencode", ["vigilante", base, "--json"]).out, /"veredicto"/);
  assert.equal(existsSync(join(opencode.kitRoot, "scripts", "entrada-delegada.test.mjs")), false, "las pruebas no viajan");
});
