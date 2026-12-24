import "../bench/temporal-propio.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, test } from "node:test";
import { opencodeKitRoot } from "./copia-completa.mjs";
import { LOCAL_CHAIN, OPENCODE_PLUGIN, archivosDelKit, installCodex, installLocalEntry, installOpenCode, localEntryPaths } from "./installer.mjs";
import { bodyAfterHeader, kernelDirOf } from "./kernel-inventory.mjs";
import { EXPECTED_VERSION, EXPECTED_KERNEL_VERSION, KERNEL_FILES, formatReport, hashTree, fingerprintHost, saveFingerprint, compareFingerprint, verifyHosts } from "./rc8-verificar-hosts.mjs";

const temporary = [];
const retired = "obsidian-lore";
const skills = ["brainstorming-lore", "create-area", "create-bot", "create-project", "save-to-lore", "transmute-lore", "use-lore", "vespi"];
const sourceCommit = "a".repeat(40);
const branchHead = "b".repeat(40);

function put(path, content) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "lore-rc8-verify-"));
  temporary.push(home);
  const kitRoot = join(home, "kit");
  put(join(kitRoot, "package.json"), JSON.stringify({ version: EXPECTED_VERSION }));
  const canonical = {};
  for (const skill of skills) {
    put(join(kitRoot, "skills", skill, "SKILL.md"), `---\nname: ${skill}\n---\n`);
  }
  put(join(kitRoot, "skills", "vespi", "core", "kernel", "SOURCE.md"), `Fixed copy of the Vespi kernel **${EXPECTED_KERNEL_VERSION}** inside Lore Plugin **${EXPECTED_VERSION}**. Canonical source: \`src/\`, branch \`release/0.1.4-prep\`, commit \`${sourceCommit}\`.\n`);
  put(join(kitRoot, "skills", "vespi", "core", "kernel", "package.json"), '{"type":"commonjs"}\n');
  for (const file of KERNEL_FILES) {
    canonical[file] = Buffer.from(`canonical ${file}\n`);
    put(join(kitRoot, "skills", "vespi", "core", "kernel", file), `// provenance one\n// provenance two\n// provenance three\n${canonical[file]}`);
  }
  const codex = join(home, ".agents", "plugins", "plugins", "lore");
  const claude = join(home, ".claude", "plugins", "cache", "lore", "2.4.9");
  const cache = join(home, ".codex", "plugins", "cache", "personal", "lore", EXPECTED_VERSION);
  for (const name of [...OPENCODE_PLUGIN, "codex-guard.mjs"]) for (const dir of [join(kitRoot, "hooks"), join(codex, "hooks"), join(claude, "hooks"), join(cache, "hooks"), ...(name === "codex-guard.mjs" ? [] : [join(home, ".config", "opencode", "plugin")])]) put(join(dir, name), `// ${name}\n`);
  for (const root of [codex, claude, cache]) {
    for (const skill of skills) put(join(root, "skills", skill, "SKILL.md"), readFileSync(join(kitRoot, "skills", skill, "SKILL.md")));
    for (const file of [...KERNEL_FILES, "SOURCE.md", "package.json"]) {
      put(join(root, "skills", "vespi", "core", "kernel", file), readFileSync(join(kitRoot, "skills", "vespi", "core", "kernel", file)));
    }
    put(join(root, "package.json"), JSON.stringify({ version: EXPECTED_VERSION }));
  }
  put(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "lore@lore-plugin": [{ installPath: claude }] } }));
  const opencodeSkills = join(home, ".config", "opencode", "skills");
  put(join(home, ".config", "opencode", "lore-plugin.json"), JSON.stringify({ name: "@andresanemic/lore-plugin", version: EXPECTED_VERSION, kernelVersion: EXPECTED_KERNEL_VERSION }));
  for (const skill of skills) put(join(opencodeSkills, skill, "SKILL.md"), readFileSync(join(kitRoot, "skills", skill, "SKILL.md")));
  for (const file of [...KERNEL_FILES, "SOURCE.md", "package.json"]) {
    put(join(opencodeSkills, "vespi", "core", "kernel", file), readFileSync(join(kitRoot, "skills", "vespi", "core", "kernel", file)));
  }
  put(join(kitRoot, "scripts", "lore-cli.mjs"), "// cli\n");
  const copia = (raiz, lista) => { for (const rel of lista) if (existsSync(join(kitRoot, rel))) put(join(raiz, rel), readFileSync(join(kitRoot, rel))); };
  for (const root of [codex, claude, cache, opencodeKitRoot(home)]) copia(root, archivosDelKit(kitRoot));
  for (const cli of Object.values(localEntryPaths({ home }))) copia(join(cli, "..", ".."), LOCAL_CHAIN);
  const gitShow = (_root, args) => {
    if (args[0] === "rev-parse") return branchHead;
    assert.equal(args[1].split(":")[0], sourceCommit);
    const file = args[1].split(":src/")[1];
    return canonical[file];
  };
  return { home, kitRoot, gitShow, codex, claude, cache, opencodeSkills };
}

afterEach(() => {
  for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true });
});

test("verifica en modo solo lectura versión, kernel igual en los tres hosts y skills esperadas", () => {
  const f = fixture();
  const before = [hashTree(f.home).digest, hashTree(f.kitRoot).digest];
  const report = verifyHosts({ home: f.home, kitRoot: f.kitRoot, canonicalKernelRoot: "fake-kernel", gitShow: f.gitShow });
  assert.equal(report.ok, true, formatReport(report));
  assert.equal(report.kernelSourceCommit, sourceCommit);
  assert.equal(report.kernelBranch, "release/0.1.4-prep");
  assert.equal(report.sourcePinned, null, "sin --kernel-head no se impone un SHA de rama");
  assert.equal(report.hostsAgree, true);
  assert.deepEqual(report.hosts.map((host) => host.version), [EXPECTED_VERSION, EXPECTED_VERSION, EXPECTED_VERSION]);
  assert.deepEqual(report.hosts.map((host) => host.missingSkills), [[], [], []]);
  assert.ok(report.hosts.every((host) => Object.values(host.sourceMatches).every(Boolean)));
  assert.deepEqual([hashTree(f.home).digest, hashTree(f.kitRoot).digest], before, "verificar no debe escribir en hosts ni repositorio");
});

test("reporta kernel alterado, skill faltante y skill retirada presente", () => {
  const f = fixture();
  put(join(f.opencodeSkills, "vespi", "core", "kernel", "operation.js"), "alterado\n");
  rmSync(join(f.opencodeSkills, "save-to-lore"), { recursive: true, force: true });
  put(join(f.opencodeSkills, retired, "SKILL.md"), "retirada\n");
  const report = verifyHosts({ home: f.home, kitRoot: f.kitRoot, canonicalKernelRoot: "fake-kernel", gitShow: f.gitShow });
  const opencode = report.hosts[0];
  assert.equal(report.ok, false);
  assert.equal(opencode.matchesRepo, false);
  assert.deepEqual(opencode.missingSkills, ["save-to-lore"]);
  assert.deepEqual(opencode.retiredPresent, [retired]);
  assert.match(formatReport(report), /RECHAZADO/);
});

test("rechaza skills instaladas cuyo árbol difiere del kit aunque estén todas presentes", () => {
  const f = fixture();
  put(join(f.codex, "skills", "use-lore", "SKILL.md"), "---\nname: use-lore\n---\nRC8 content\n");
  const report = verifyHosts({ home: f.home, kitRoot: f.kitRoot, canonicalKernelRoot: "fake-kernel", gitShow: f.gitShow });
  const codex = report.hosts.find((host) => host.name === "Codex");
  assert.equal(codex.missingSkills.length, 0);
  assert.equal(codex.matchesSkills, false);
  assert.equal(report.ok, false);
});

const mira = (f, mas = {}) => { const r = verifyHosts({ home: f.home, kitRoot: f.kitRoot, canonicalKernelRoot: "fake-kernel", gitShow: f.gitShow, ...mas }); return { r, texto: formatReport(r) }; };
test("un hook alterado, en la copia que Codex carga o en la de donde se instaló, no se aprueba, y dice en cuál", () => {
  const enCarga = fixture(); put(join(enCarga.cache, "hooks", "codex-guard.mjs"), "// otra cosa\n"); const carga = mira(enCarga);
  assert.equal(carga.r.ok, false); assert.match(carga.texto, /RECHAZADO/); assert.match(carga.texto, /cache[\\/]personal[\\/]lore.*skills y kernel coinciden: sí; hooks coinciden: NO/); assert.equal(carga.r.hosts.find((h) => h.name === "Codex").hooksMatch, true);
  const enFuente = fixture(); put(join(enFuente.codex, "hooks", "codex-guard.mjs"), "// otra cosa\n"); const fuente = mira(enFuente);
  assert.equal(fuente.r.ok, false); assert.match(fuente.texto, /hooks coinciden con el kit: NO/); assert.match(fuente.texto, /hooks coinciden: sí/);
});
test("una skill vieja en la copia que Codex carga no se aprueba aunque la fuente esté al día", () => {
  const f = fixture(); put(join(f.cache, "skills", "use-lore", "SKILL.md"), "vieja\n"); assert.equal(mira(f).r.ok, false); assert.match(mira(f).texto, /skills y kernel coinciden: NO/);
});
test("Codex sin copia cargada no se aprueba: lo que ejecuta no se pudo mirar; una versión anterior guardada al lado no estorba", () => {
  const f = fixture(), vieja = join(f.cache, "..", "2.0.0"); put(join(vieja, "package.json"), JSON.stringify({ version: "2.0.0" })); assert.equal(mira(f).r.ok, true, mira(f).texto);
  rmSync(f.cache, { recursive: true, force: true }); assert.equal(mira(f).r.ok, false, "solo queda la vieja");
  rmSync(vieja, { recursive: true, force: true }); assert.equal(mira(f).r.ok, false); assert.match(mira(f).texto, /no se pudo mirar/);
});
test("una entrada local ausente o en otra versión no se aprueba, y un hook de OpenCode tampoco", () => {
  for (const [name, host] of [["OpenCode", "opencode"], ["Codex", "codex"], ["Claude Code", "claude"]]) {
    const f = fixture(), cli = localEntryPaths({ home: f.home })[host], paquete = join(cli, "..", "..", "package.json");
    put(paquete, JSON.stringify({ version: "0.0.1" })); assert.equal(mira(f, { host: name }).r.ok, false, name); assert.match(mira(f, { host: name }).texto, /entrada local: 0\.0\.1 \(NO coincide\)/);
    rmSync(cli); assert.match(mira(f, { host: name }).texto, /entrada local: ausente/); assert.equal(mira(f, { host: name }).r.ok, false, name);
  }
  const f = fixture(); rmSync(join(f.home, ".config", "opencode", "plugin", "lore-state.mjs")); assert.equal(mira(f, { host: "OpenCode" }).r.ok, false);
});

test("contrasta opcionalmente la rama kernel con --kernel-head", () => {
  const f = fixture();
  const ok = verifyHosts({ home: f.home, kitRoot: f.kitRoot, canonicalKernelRoot: "fake-kernel", gitShow: f.gitShow, kernelHead: branchHead });
  assert.equal(ok.sourcePinned, true);
  const moved = verifyHosts({ home: f.home, kitRoot: f.kitRoot, canonicalKernelRoot: "fake-kernel", gitShow: f.gitShow, kernelHead: "c".repeat(40) });
  assert.equal(moved.ok, false);
  assert.equal(moved.sourcePinned, false);
});

test("permite aprobar un host individual durante la instalación escalonada", () => {
  const f = fixture();
  const report = verifyHosts({ home: f.home, kitRoot: f.kitRoot, canonicalKernelRoot: "fake-kernel", gitShow: f.gitShow, host: "Codex" });
  assert.equal(report.hosts.length, 1);
  assert.equal(report.hosts[0].name, "Codex");
  assert.equal(report.ok, true, formatReport(report));
});

test("lee el commit fijado desde SOURCE.md para cotejar los cuerpos del kernel", () => {
  const f = fixture();
  put(join(f.claude, "package.json"), JSON.stringify({ version: "2.4.9-rc.7" }));
  const report = verifyHosts({
    home: f.home,
    kitRoot: f.kitRoot,
    canonicalKernelRoot: "fake-kernel",
    gitShow: (_root, args) => args[0] === "rev-parse" ? "otro-commit" : f.gitShow(_root, args),
  });
  assert.equal(report.ok, false);
  assert.equal(report.kernelSourceCommit, sourceCommit);
  assert.equal(report.hosts.find((host) => host.name === "Claude Code").version, "2.4.9-rc.7");
});

test("la huella contiene el árbol de skills, kernel vendorizado y cuerpo de use-lore", () => {
  const f = fixture();
  const useLore = "---\nname: use-lore\n---\n  body exacto\n";
  put(join(f.kitRoot, "skills", "use-lore", "SKILL.md"), useLore);
  for (const root of [f.codex, f.claude]) put(join(root, "skills", "use-lore", "SKILL.md"), readFileSync(join(f.kitRoot, "skills", "use-lore", "SKILL.md")));
  put(join(f.opencodeSkills, "use-lore", "SKILL.md"), readFileSync(join(f.kitRoot, "skills", "use-lore", "SKILL.md")));
  const fingerprint = fingerprintHost(f.home, "Codex", f.kitRoot);
  assert.match(fingerprint.skillsTreeSha256, /^[a-f0-9]{64}$/);
  assert.match(fingerprint.vendoredKernelTreeSha256, /^[a-f0-9]{64}$/); assert.match(fingerprint.hooksTreeSha256, /^[a-f0-9]{64}$/); assert.equal(fingerprint.entryVersion, EXPECTED_VERSION);
  assert.equal(fingerprint.useLoreBodySha256, fingerprintHost(f.home, "Claude Code", f.kitRoot).useLoreBodySha256);
  assert.match(fingerprint.useLoreBodySha256, /^[a-f0-9]{64}$/);
  assert.equal(fingerprint.useLoreBodySha256, createHash("sha256").update("  body exacto\n").digest("hex"));
});

test("la huella guardada se puede comparar y detecta cambios por host", () => {
  const f = fixture();
  const before = fingerprintHost(f.home, "Codex", f.kitRoot);
  const file = join(f.home, "codex-fingerprint.json");
  saveFingerprint(file, before);
  assert.equal(compareFingerprint(file, before).matches, true);
  const after = { ...before, useLoreBodySha256: "0".repeat(64) };
  assert.equal(compareFingerprint(file, after).matches, false);
});

test("la CLI guarda y compara huellas sin exigir que los otros hosts estén instalados", () => {
  const home = mkdtempSync(join(tmpdir(), "lore-fingerprint-home-"));
  temporary.push(home);
  const file = join(home, "opencode-before.json");
  const args = ["scripts/rc8-verificar-hosts.mjs", "--home", home, "--fingerprint-host", "OpenCode"];
  const saved = spawnSync(process.execPath, [...args, "--fingerprint-out", file], { encoding: "utf8" });
  assert.equal(saved.status, 0, saved.stderr);
  assert.match(saved.stdout, /Fingerprint saved:/);
  const compared = spawnSync(process.execPath, [...args, "--fingerprint-compare", file], { encoding: "utf8" });
  assert.equal(compared.status, 0, compared.stderr);
  assert.match(compared.stdout, /Fingerprint OpenCode: COINCIDE/);
});

// Lo de arriba arma la instalación a mano; esto la hace con el instalador, que es lo que se recibe el día de un corte.
const KIT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const delKernel = (_root, args) => args[0] === "rev-parse" ? branchHead : bodyAfterHeader(readFileSync(join(kernelDirOf(KIT), args[1].split(":src/")[1])));
let molde = null;
/** Los tres hosts instalados de verdad; la caché de Codex y la copia de Claude Code las pone cada host, así que se copian. */
function instalada() {
  const home = mkdtempSync(join(tmpdir(), "lore-hosts-reales-")); temporary.push(home);
  const claude = join(home, ".claude", "plugins", "cache", "lore-plugin", "lore", EXPECTED_VERSION), cache = join(home, ".codex", "plugins", "cache", "personal", "lore", EXPECTED_VERSION);
  if (!molde) {
    molde = mkdtempSync(join(tmpdir(), "lore-hosts-molde-"));
    installOpenCode({ home: molde, packageRoot: KIT }); installCodex({ home: molde, packageRoot: KIT });
    for (const host of ["claude", "codex"]) installLocalEntry({ home: molde, packageRoot: KIT, host });
  }
  cpSync(molde, home, { recursive: true });
  cpSync(join(home, ".agents", "plugins", "plugins", "lore"), cache, { recursive: true });
  for (const rel of archivosDelKit(KIT)) { mkdirSync(dirname(join(claude, rel)), { recursive: true }); copyFileSync(join(KIT, rel), join(claude, rel)); }
  // Claude Code clona el repositorio entero: ahí sí están las pruebas de skills/.
  mkdirSync(join(claude, "skills", "stale-lore", "scripts"), { recursive: true }); copyFileSync(join(KIT, "skills", "stale-lore", "scripts", "stale-lore.test.mjs"), join(claude, "skills", "stale-lore", "scripts", "stale-lore.test.mjs"));
  const manifiesto = join(home, ".claude", "plugins", "installed_plugins.json");
  const ambitos = (...rutas) => writeFileSync(manifiesto, JSON.stringify({ plugins: { "lore@lore-plugin": rutas.map((installPath) => ({ installPath })) } }));
  ambitos(claude);
  const mirar = (mas = {}) => { const r = verifyHosts({ home, kitRoot: KIT, canonicalKernelRoot: "x", gitShow: delKernel, ...mas }); return { ok: r.ok, texto: formatReport(r) }; };
  return { home, claude, cache, ambitos, mirar };
}
test.after(() => { if (molde) rmSync(molde, { recursive: true, force: true }); });

test("una instalación hecha con el instalador se aprueba, también en dos ámbitos o desde el marketplace del README", () => {
  const f = instalada(); assert.equal(f.mirar().ok, true, f.mirar().texto);
  const otra = `${f.claude}-otro-ambito`; cpSync(f.claude, otra, { recursive: true });
  f.ambitos(f.claude, otra); assert.equal(f.mirar({ host: "Claude Code" }).ok, true, f.mirar({ host: "Claude Code" }).texto);
  appendFileSync(join(otra, "hooks", "lore-guard.mjs"), "//"); assert.equal(f.mirar({ host: "Claude Code" }).ok, false, "el segundo ámbito también se mira");
  const deREADME = join(f.home, ".codex", "plugins", "cache", "lore-plugin", "lore", EXPECTED_VERSION); cpSync(f.cache, deREADME, { recursive: true });
  rmSync(join(f.home, ".codex", "plugins", "cache", "personal"), { recursive: true }); rmSync(join(f.home, ".agents"), { recursive: true });
  assert.equal(f.mirar({ host: "Codex" }).ok, true, f.mirar({ host: "Codex" }).texto);
});

test("una instalación con la versión correcta y archivos rotos o ausentes no se aprueba, y dice cuáles", () => {
  const f = instalada(), en = (...partes) => join(f.home, ...partes);
  const casos = [
    ["OpenCode", en(".lore-plugin", "entry", "opencode", "scripts", "lore-cli.mjs"), "process.exit(0)"],
    ["Claude Code", en(".lore-plugin", "entry", "claude", "hooks", "lore-state.mjs"), null],
    ["OpenCode", join(opencodeKitRoot(f.home), "scripts", "operation-cli.mjs"), null],
    ["Claude Code", join(f.claude, "scripts", "operation-cli.mjs"), "throw 1"],
    ["Codex", join(f.cache, "scripts", "operation-cli.mjs"), null],
    ["Claude Code", join(f.claude, "agents", "lore-worker.md"), null],
  ];
  for (const [host, ruta, contenido] of casos) {
    const antes = readFileSync(ruta);
    if (contenido === null) rmSync(ruta); else writeFileSync(ruta, contenido);
    const { ok, texto } = f.mirar({ host });
    assert.equal(ok, false, ruta); assert.match(texto, new RegExp(`distinto del kit en .*${ruta.split(/[\\/]/).at(-1).replace(".", "\\.")}`));
    writeFileSync(ruta, antes);
  }
  assert.equal(f.mirar().ok, true, "repuesto todo, se aprueba");
  const vieja = join(f.home, ".codex", "plugins", "cache", "lore-plugin", "lore", "2.0.0"); mkdirSync(vieja, { recursive: true }); writeFileSync(join(vieja, "package.json"), JSON.stringify({ version: "2.0.0" }));
  assert.equal(f.mirar({ host: "Codex" }).ok, false); assert.match(f.mirar({ host: "Codex" }).texto, /otro marketplace de Codex, solo con otra versión: lore-plugin/);
});

test("una carpeta vieja del instalador no tapa la copia buena del marketplace, y un plugin de OpenCode repetido no se aprueba", () => {
  const f = instalada(), deREADME = join(f.home, ".codex", "plugins", "cache", "lore-plugin", "lore", EXPECTED_VERSION); cpSync(f.cache, deREADME, { recursive: true }); rmSync(join(f.home, ".codex", "plugins", "cache", "personal"), { recursive: true });
  writeFileSync(join(f.home, ".agents", "plugins", "plugins", "lore", "package.json"), JSON.stringify({ version: "2.0.0" })); assert.equal(f.mirar({ host: "Codex" }).ok, true, f.mirar({ host: "Codex" }).texto);
  const oc = join(f.home, ".config", "opencode"); mkdirSync(join(oc, "plugins"), { recursive: true }); copyFileSync(join(oc, "plugin", "opencode-plugin.js"), join(oc, "plugins", "opencode-plugin.js")); assert.equal(f.mirar({ host: "OpenCode" }).ok, false); assert.match(f.mirar({ host: "OpenCode" }).texto, /dos veces/);
});
