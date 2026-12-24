import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, parse, resolve, sep } from "node:path";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { SANDBOX_LIMIT, buildPermissions, sandboxConfig, sandboxEnv, opencodePermissions, writeSandbox } from "./opencode-permissions.mjs";

const root = resolve(import.meta.dirname, "..");
const cli = join(root, "scripts", "lore-plugin.mjs");
const temp = () => mkdtempSync(join(tmpdir(), "lore-opencode-test-"));

test("from-routing permits two routed siblings including spaces and Windows separators", () => {
  const project = temp();
  try {
    const one = join(project, "..", "Area One");
    const two = join(project, "..", "Project Two");
    mkdirSync(join(project, "lore"), { recursive: true });
    writeFileSync(join(project, "lore", "enrutamiento.md"), `| Fuente | Ruta |\n|---|---|\n| area | ../Area One/lore |\n| proyecto | ..\\Project Two\\lore |\n`);
    const result = opencodePermissions({ project, fromRouting: true });
    assert.deepEqual(result.proposed.permission.external_directory, {
      [resolve(one) + "/**"]: "allow",
      [resolve(two) + "/**"]: "allow",
      "*": "deny",
    });
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test("from-routing never turns project prose into permissions outside the project", () => {
  const project = temp();
  try {
    const escapes = [
      "C:/Users/otra-cuenta/.ssh",
      "c:\\Users\\otra-cuenta\\.ssh",
      "\\\\servidor\\recurso",
      "~/.ssh",
      "~\\.ssh",
      "/etc",
      "/Users/otra-cuenta/.ssh",
      "../../../../Windows",
      "area/../../../../etc",
      "$HOME/.ssh",
      "%USERPROFILE%/.ssh",
    ];
    const cells = escapes.map((value) => `| \`${value}\` |`).join("\n");
    mkdirSync(join(project, "lore"), { recursive: true });
    writeFileSync(join(project, "lore", "enrutamiento.md"), `| Fuente | Ruta |\n|---|---|\n${cells}\n| area | ../Vecina/lore |\n`);
    const result = opencodePermissions({ project, fromRouting: true });
    const external = result.proposed.permission.external_directory;
    const hive = resolve(project, "..");
    const allowed = Object.entries(external).filter(([key, value]) => value === "allow").map(([key]) => key);
    assert.equal(external["*"], "deny", "the wildcard stays denied");
    assert.ok(allowed.length <= 1, `only the sibling may be allowed, got ${JSON.stringify(allowed)}`);
    for (const key of allowed) {
      const target = resolve(key.replace(/[\\/]\*\*$/, ""));
      const insideHive = target === hive || target.startsWith(`${hive}${sep}`);
      assert.ok(insideHive, `${key} resolves outside the hive ${hive}`);
    }
    const serialized = JSON.stringify(result.proposed);
    for (const value of escapes) assert.ok(!serialized.includes(value.replace(/\\/g, "\\\\")), `leaked ${value}`);
    assert.doesNotMatch(serialized, /\.ssh/);
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test("from-routing keeps prose that names a file, not a path, out of the permissions", () => {
  const project = temp();
  try {
    mkdirSync(join(project, "lore"), { recursive: true });
    writeFileSync(join(project, "lore", "enrutamiento.md"), "| Fuente | Ruta |\n|---|---|\n| nota | un archivo con guion - no es una ruta |\n| web | https://example.com/x |\n| vecina | ../Vecina/lore |\n");
    const result = opencodePermissions({ project, fromRouting: true });
    assert.deepEqual(result.proposed.permission.external_directory, {
      [resolve(project, "..", "Vecina") + "/**"]: "allow",
      "*": "deny",
    });
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test("permission fusion preserves other keys and never widens existing deny", () => {
  const existing = { model: "x", permission: { edit: "allow", external_directory: { "C:/private/**": "deny", "*": "deny" } } };
  const got = buildPermissions({ siblings: ["C:/private", "C:/routed"], existing });
  assert.equal(got.model, "x");
  assert.equal(got.permission.edit, "allow");
  assert.equal(got.permission.external_directory["C:/private/**"], "deny");
  assert.equal(got.permission.external_directory["C:/routed/**"], "allow");
  assert.equal(got.permission.external_directory["*"], "deny");
});

test("--write is atomic and idempotent byte for byte", () => {
  const project = temp();
  try {
    mkdirSync(join(project, "lore"));
    writeFileSync(join(project, "lore", "enrutamiento.md"), "| ruta |\n|---|\n| ../Neighbor/lore |\n");
    const fakeHome = join(project, "fake-home");
    const globalConfig = join(fakeHome, ".config", "opencode", "opencode.json");
    mkdirSync(join(fakeHome, ".config", "opencode"), { recursive: true });
    const globalBytes = '{"globalMarker":"must stay untouched"}\n';
    writeFileSync(globalConfig, globalBytes);
    const run = () => spawnSync(process.execPath, [cli, "opencode-permissions", "--project", project, "--from-routing", "--write"], { encoding: "utf8", env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, XDG_CONFIG_HOME: join(fakeHome, ".config"), APPDATA: join(fakeHome, "AppData", "Roaming") } });
    const a = run(); assert.equal(a.status, 0, a.stderr);
    const path = join(project, "opencode.json"); const bytes1 = readFileSync(path);
    const b = run(); assert.equal(b.status, 0, b.stderr);
    assert.deepEqual(readFileSync(path), bytes1);
    assert.deepEqual(readdirSync(project).filter((n) => n.includes("tmp") || n.endsWith(".tmp")), []);
    assert.equal(readFileSync(globalConfig, "utf8"), globalBytes);
    assert.doesNotMatch(readFileSync(path, "utf8"), /globalMarker/);
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test("invalid JSON and JSONC are not written and report a proposed JSON", () => {
  for (const source of ["not json", "{ // comment\n \"model\": \"x\" }"]) {
    const project = temp();
    try {
      writeFileSync(join(project, "opencode.json"), source);
      const result = spawnSync(process.execPath, [cli, "opencode-permissions", "--project", project, "--write"], { encoding: "utf8" });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr + result.stdout, /JSON|comentarios|comments/i);
      assert.equal(readFileSync(join(project, "opencode.json"), "utf8"), source);
      assert.match(result.stdout, /"external_directory"/);
    } finally { rmSync(project, { recursive: true, force: true }); }
  }
});

test("default proposes deny-all, --allow adds paths, and sandbox writes its list of denied commands", async () => {
  const project = temp(); const box = join(project, "delegate");
  try {
    const result = spawnSync(process.execPath, [cli, "opencode-permissions", "--project", project], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.slice(0, result.stdout.indexOf("\nWould write"))).permission.external_directory, { "*": "deny" });
    const allowed = spawnSync(process.execPath, [cli, "opencode-permissions", "--project", project, "--allow", "../Neighbor Tree"], { encoding: "utf8" });
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.match(allowed.stdout, /Neighbor Tree/);
    const config = sandboxConfig();
    const patterns = ["rm *", "del *", "rmdir *", "rd *", "mv *", "move *", "git push*", "git commit*", "git reset*", "git checkout*", "git clean*", "curl *", "wget *", "powershell*", "pwsh*", "cmd*", "npm publish*", "npm install*", "npx *", "sudo *"];
    assert.equal(config.permission.external_directory, "deny");
    assert.equal(config.permission.edit, "allow");
    assert.equal(config.permission.webfetch, "allow");
    assert.equal(config.permission.bash["*"], "allow");
    for (const pattern of patterns) assert.equal(config.permission.bash[pattern], "deny", pattern);
    assert.deepEqual(sandboxEnv(box), { TEMP: join(box, "tmp"), TMP: join(box, "tmp"), TMPDIR: join(box, "tmp") });
    const run = spawnSync(process.execPath, [cli, "opencode-sandbox", box, "--json"], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(await readFile(join(box, "opencode.json"), "utf8")), config);
    assert.ok(existsSync(join(box, "tmp")));
    assert.deepEqual(JSON.parse(run.stdout).env, sandboxEnv(box));
    assert.match(run.stdout, /opencode run [^\n]+ -f /);
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test("permission helpers are pure and the module does not import child_process", async () => {
  const source = await readFile(new URL("./opencode-permissions.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /from\s+["']node:child_process|import\s*\(\s*["']node:child_process/);
  const project = temp();
  try { buildPermissions({ siblings: [], existing: {} }); sandboxConfig(); sandboxEnv(project); }
  finally { rmSync(project, { recursive: true, force: true }); }
});

// La última regla que calza manda: así lo dice opencode.ai/docs/permissions y así se vio en OpenCode 2.1.4 el 2026-12-23.
const efectoDe = (config, accion, ruta) => {
  const calza = (patron) => new RegExp(`^${patron.replaceAll("\\", "/").split(/\*+/).map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i").test(ruta.replaceAll("\\", "/"));
  const tabla = Array.isArray(config.permissions) ? config.permissions.filter((r) => r.action === accion).map((r) => [r.resource, r.effect]) : Object.entries(config.permission[accion] ?? {});
  return tabla.filter(([patron]) => calza(patron)).at(-1)?.[1] ?? "allow";
};
function proyectoEnrutado() {
  const hive = temp(), project = join(hive, "proyecto"); mkdirSync(join(project, "lore"), { recursive: true });
  writeFileSync(join(project, "lore", "enrutamiento.md"), "| ruta |\n|---|\n| ../uno/lore |\n| ../dos/lore |\n");
  return { hive, project, en: (nombre) => join(hive, nombre, "lore", "x.md") };
}

test("from-routing concede lectura y no escritura; --allow concede las dos, en las dos formas de configuración", (t) => {
  const { hive, project, en } = proyectoEnrutado(); t.after(() => rmSync(hive, { recursive: true, force: true }));
  for (const existing of [{}, { permissions: [{ action: "shell", resource: "rm *", effect: "deny" }] }]) {
    const r = opencodePermissions({ project, fromRouting: true, allow: ["../expreso"], existing });
    assert.deepEqual(r.access.map(({ write, source }) => `${source}:${write}`).sort(), ["allow:true", "routing:false", "routing:false"]);
    const ve = (nombre) => [efectoDe(r.proposed, "external_directory", en(nombre)), efectoDe(r.proposed, "edit", en(nombre))];
    assert.deepEqual([ve("uno"), ve("dos"), ve("expreso"), ve("otro")[0]], [["allow", "deny"], ["allow", "deny"], ["allow", "allow"], "deny"]);
    // Correrlo otra vez sin --allow conserva el permiso que la persona ya dio, y no cambia nada más.
    const otra = opencodePermissions({ project, fromRouting: true, existing: r.proposed });
    assert.deepEqual(JSON.stringify(otra.proposed), JSON.stringify(r.proposed)); assert.deepEqual(otra.previousWrite, []);
  }
});

test("un árbol enrutado que la persona dio con --allow sigue con escritura", (t) => {
  const { hive, project, en } = proyectoEnrutado(); t.after(() => rmSync(hive, { recursive: true, force: true }));
  const con = opencodePermissions({ project, allow: ["../uno"], existing: {} }).proposed, r = opencodePermissions({ project, fromRouting: true, existing: con });
  assert.deepEqual([efectoDe(r.proposed, "edit", en("uno")), efectoDe(r.proposed, "edit", en("dos"))], ["allow", "deny"]);
});

test("lo que tenía escritura y está negado arriba se informa como negado, y no a la vez como dado", (t) => {
  const { hive, project } = proyectoEnrutado(); t.after(() => rmSync(hive, { recursive: true, force: true }));
  const existing = { permission: { external_directory: { [`${join(hive, "uno")}/**`]: "allow", [`${hive}/**`]: "deny" }, edit: { [`${join(hive, "uno")}/**`]: "allow" } } };
  const { access, refused } = opencodePermissions({ project, fromRouting: true, existing });
  assert.ok(refused.some(({ path }) => path === join(hive, "uno")), JSON.stringify(refused)); assert.ok(!access.some(({ path }) => path === join(hive, "uno")), JSON.stringify(access));
});

test("una configuración con escritura previa sobre lo enrutado se nombra y no se calla", (t) => {
  const { hive, project, en } = proyectoEnrutado(); t.after(() => rmSync(hive, { recursive: true, force: true }));
  // La forma que escribía la 2.6.1: la negación general al final, que en OpenCode 2 anulaba lo concedido.
  const vieja = { permission: { external_directory: { [`${join(hive, "uno")}/**`]: "allow", [`${join(hive, "dos")}/**`]: "allow", "*": "deny" } } };
  assert.equal(efectoDe(vieja, "external_directory", en("uno")), "deny");
  const r = opencodePermissions({ project, fromRouting: true, existing: vieja });
  assert.deepEqual(r.previousWrite, [join(hive, "uno"), join(hive, "dos")]);
  assert.deepEqual([efectoDe(r.proposed, "external_directory", en("uno")), efectoDe(r.proposed, "edit", en("uno"))], ["allow", "deny"]);
  writeFileSync(join(project, "opencode.json"), JSON.stringify(vieja));
  const cli2 = spawnSync(process.execPath, [cli, "opencode-permissions", "--project", project, "--from-routing", "--allow", "../dos"], { encoding: "utf8" });
  assert.match(cli2.stderr, /uno: lectura \(enrutado\)/); assert.match(cli2.stderr, /dos: lectura y escritura \(--allow\)/); assert.match(cli2.stderr, /uno: tenía escritura/); assert.doesNotMatch(cli2.stderr, /dos: tenía/);
});

test("lo que la persona negó sigue negado, esté dentro o encima de lo enrutado", (t) => {
  const { hive, project, en } = proyectoEnrutado(); t.after(() => rmSync(hive, { recursive: true, force: true }));
  const r = opencodePermissions({ project, fromRouting: true, existing: { permission: { edit: "ask", external_directory: { [`${join(hive, "uno", "secreto")}/**`]: "deny" } } } });
  assert.equal(efectoDe(r.proposed, "external_directory", join(hive, "uno", "secreto", "x")), "deny"); assert.equal(efectoDe(r.proposed, "external_directory", en("uno")), "allow");
  assert.deepEqual([r.proposed.permission.edit["*"], efectoDe(r.proposed, "edit", en("dos"))], ["ask", "deny"]);
  assert.deepEqual(buildPermissions({ existing: { permission: "ask" } }).permission["*"], "ask", "un permiso escrito como texto no se pierde");
});

test("el perfil dice lo que no impide, y ningún texto lo llama confinado", (t) => {
  assert.match(SANDBOX_LIMIT, /no un aislamiento/);
  const dir = temp(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.ok(spawnSync(process.execPath, [cli, "opencode-sandbox", dir], { encoding: "utf8" }).stdout.includes(SANDBOX_LIMIT));
  for (const rel of ["README.md", "docs/REFERENCE_en.md", "docs/REFERENCE_es.md", "skills/vespi/SKILL.md", "scripts/lore-plugin.mjs"])
    for (const linea of readFileSync(join(root, rel), "utf8").split("\n").filter((l) => l.includes("opencode-sandbox"))) assert.doesNotMatch(linea, /confinad|confined|safe profile|perfil seguro/i, rel);
});

test("un --allow que la persona ya había negado se dice y sale con 1, también si lo negado es la carpeta de arriba", (t) => {
  const { hive, project } = proyectoEnrutado(); t.after(() => rmSync(hive, { recursive: true, force: true }));
  const corre = (...args) => spawnSync(process.execPath, [cli, "opencode-permissions", "--project", project, ...args], { encoding: "utf8" });
  for (const negada of [join(hive, "uno"), hive]) {
    writeFileSync(join(project, "opencode.json"), JSON.stringify({ permission: { external_directory: { [`${negada}/**`]: "deny" } } }));
    const r = corre("--allow", "../uno"); assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /uno: no se concede\. opencode\.json ya dice «deny»/); assert.doesNotMatch(r.stderr, /uno: lectura y escritura/);
    const { access, refused } = opencodePermissions({ project, allow: ["../uno", "../../aparte"] });
    assert.deepEqual(refused.map(({ path }) => path), [join(hive, "uno")]); assert.deepEqual(access.map(({ path }) => path), [join(hive, "..", "aparte")]);
  }
});
test("una opción mal escrita o un --allow sin carpeta no pasan por hechos", (t) => {
  const { hive, project } = proyectoEnrutado(); t.after(() => rmSync(hive, { recursive: true, force: true }));
  for (const [args, dice] of [[["--alow", "../uno"], /Unknown option: --alow/], [["--allow", "--write"], /--allow needs a folder/], [["--allow"], /--allow needs a folder/], [["../uno"], /Unknown option/]]) {
    const r = spawnSync(process.execPath, [cli, "opencode-permissions", "--project", project, ...args], { encoding: "utf8" });
    assert.equal(r.status, 2, args.join(" ")); assert.match(r.stderr, dice); assert.equal(r.stdout, "");
  }
});
test("una celda del enrutamiento que nombra el área entera no concede nada", (t) => {
  const { hive, project } = proyectoEnrutado(); t.after(() => rmSync(hive, { recursive: true, force: true }));
  writeFileSync(join(project, "lore", "enrutamiento.md"), "| a | b |\n|---|---|\n| x | `../` |\n| y | `../uno/lore` |\n");
  assert.deepEqual(opencodePermissions({ project, fromRouting: true, existing: {} }).access.map(({ path }) => path), [join(hive, "uno")]);
});

test("lo enrutado que la persona negó se nombra y no se informa como lectura; el disco entero no se concede", (t) => {
  const { hive, project } = proyectoEnrutado(); t.after(() => rmSync(hive, { recursive: true, force: true })); const corre = (...args) => spawnSync(process.execPath, [cli, "opencode-permissions", "--project", project, ...args], { encoding: "utf8" });
  for (const negada of [join(hive, "uno"), hive]) {
    writeFileSync(join(project, "opencode.json"), JSON.stringify({ permission: { external_directory: { [`${negada}/**`]: "deny" } } }));
    const r = corre("--from-routing"); assert.equal(r.status, 0, r.stderr); assert.match(r.stderr, /uno: no se concede/); assert.doesNotMatch(r.stderr, /uno: lectura/);
  }
  rmSync(join(project, "opencode.json"));
  for (const todo of [parse(project).root, homedir(), dirname(homedir()), `${dirname(homedir())}/**`, `${parse(project).root}**`]) { const r = corre("--allow", todo, "--write"); assert.equal(r.status, 1, todo); assert.match(r.stderr, /es el disco, tu carpeta personal entera o una que la contiene/); assert.equal(existsSync(join(project, "opencode.json")), false); }
  assert.match(corre("--allow", "../no-existe").stderr, /no-existe: esa carpeta no existe/);
});

// RC2, R1: en uso real un delegado leyó por la terminal, con `cat ../../../CLAUDE.md`, lo que la herramienta de leer le negaba.
// OpenCode compara cada comando entero con cada patrón y gana la última regla que calza; aquí se simula eso mismo.
const gana = (bash, comando) => {
  let efecto = null;
  for (const [patron, valor] of Object.entries(bash)) {
    const forma = new RegExp(`^${patron.split("*").map((trozo) => trozo.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\S]*")}$`);
    if (forma.test(comando)) efecto = valor;
  }
  return efecto;
};
test("la caja niega por la terminal las formas de salir de la carpeta, también mezcladas con una ruta propia", () => {
  const { bash } = sandboxConfig().permission;
  for (const comando of [
    "cat ../../../CLAUDE.md", "cd .. && ls", "cat ~/notas.md", "cat $HOME/.codex/config.toml", "type %USERPROFILE%\\x.md", "cat $env:USERPROFILE/x.md",
    "cat C:/Trabajo/area/CLAUDE.md", "cat C:\\Trabajo\\area\\CLAUDE.md", "cat /c/Trabajo/area/CLAUDE.md", "cat /d/datos/x.md", "cat /Users/ana/x.md", "cat /home/ana/x.md",
    "cat nota.md C:/Trabajo/area/CLAUDE.md", "cp /c/Trabajo/area/CLAUDE.md copia.md", "cat fuentes/a.md ../afuera.md",
    // Cada forma por separado: quitar una sola regla tiene que verse.
    "cat $env:TEMP/x.md", "cat /mnt/c/x.md", "cat /e/x.md", "cat /f/datos/x.md", "cat ${HOME}/x", "type %HOMEPATH%\\x", "cat $APPDATA/x", "cat /etc/passwd", "cat /tmp/x", "ls /", "cd / && cat etc/passwd",
    "cat //servidor/x", "cat x >/c/afuera.md", "node x.mjs --salida=/home/ana/x", "/c/herramientas/prog.exe",
    // Cualquier unidad, en mayúscula o minúscula, y cada cosa que puede ir delante de la ruta.
    "cat Z:/datos/x", "cat G:\\datos\\x", "cat d:/datos/x", "cat D:\\datos\\x", 'cat "/c/Trabajo/x"', "sort </home/ana/x", "cat x && cd /tmp",
  ]) assert.equal(gana(bash, comando), "deny", comando);
});
test("dentro de su carpeta la caja deja trabajar con rutas relativas, y lo que se pierde es lo que se dice", () => {
  const { bash } = sandboxConfig().permission;
  for (const comando of ["cat fuentes/borrador.md", "node comprueba.mjs nota.md", "ls -la", "git status --short", "grep -rn hoja . > tmp/salida.txt", "node x.mjs > /dev/null 2>&1", "git log --oneline -3",
    // Carpetas del proyecto que se llaman como una raíz, y un enlace web dentro de un texto: es trabajo propio.
    "cat src/home/x.md", "cat docs/Users/guia.md", "cat lore/d/x.md", "cat a/e/b.md", "cat x/mnt/y", "echo 'a/c/b' > x", "echo 'ver https://ejemplo.org/a' >> nota.md", "cat tmp/x"]) assert.equal(gana(bash, comando), "allow", comando);
  // Se pierde, y el límite lo dice: un comando que lleve esas formas dentro de un texto también se niega.
  for (const comando of ["git log a..b", "echo '](../README.md)' >> nota.md", "git show HEAD~1"]) assert.equal(gana(bash, comando), "deny", comando);
  // Permitir aparte la carpeta propia dejaría pasar un comando que la mezcla con una de afuera: no hay regla así.
  assert.deepEqual(Object.entries(bash).filter(([patron, valor]) => valor === "allow" && patron !== "*"), []);
  for (const pattern of ["rm *", "git push*", "curl *"]) assert.equal(bash[pattern], "deny");
  assert.match(SANDBOX_LIMIT, /no un aislamiento/); assert.match(SANDBOX_LIMIT, /lea, escriba o borre/); assert.match(SANDBOX_LIMIT, /rutas relativas/); assert.match(SANDBOX_LIMIT, /herramienta de archivos/);
  // Los tres documentos dicen lo mismo que el límite: lista y no aislamiento, la terminal, el AGENTS.md y el programa propio.
  for (const [rel, frases] of [["README.md", [/isolates nothing/, /no aísla nada/, /`AGENTS\.md`/, /program of its own/, /programa propio/]],
    ["docs/REFERENCE_en.md", [/does not isolate the delegate/, /terminal forms of leaving the folder/, /`AGENTS\.md`/, /program of its own can still read and write/, /file tool/]],
    ["docs/REFERENCE_es.md", [/No aísla al delegado/, /formas de salir de la carpeta por la terminal/, /`AGENTS\.md`/, /programa propio todavía puede leer y escribir/, /herramienta de archivos/]]]) {
    const linea = readFileSync(join(root, rel), "utf8").split("\n").filter((l) => l.includes("opencode-sandbox")).join("\n");
    for (const frase of frases) assert.match(linea, frase, `${rel}: ${frase}`);
    assert.doesNotMatch(linea, /terminal escapes both|escapa a ambos|can write where the person can\.|puede escribir donde la persona puede\./, rel);
  }
});
test("la caja deja un AGENTS.md que dice que esa carpeta es el proyecto entero, y no toca el que ya hay", () => {
  const box = mkdtempSync(join(tmpdir(), "caja-"));
  try {
    writeSandbox(box); const texto = readFileSync(join(box, "AGENTS.md"), "utf8"); assert.match(texto, /proyecto entero/); assert.match(texto, /fuera de esta carpeta/);
    // Es un Markdown de verdad: título, línea en blanco y párrafo, sin saltos escritos como texto; y dice qué hacer cuando la terminal se niega.
    assert.deepEqual(texto.split("\n").slice(0, 2), ["# Esta carpeta es el proyecto entero", ""]); assert.doesNotMatch(texto, /\\n/); assert.match(texto, /herramienta de archivos/);
    writeFileSync(join(box, "AGENTS.md"), "# el mío\n"); writeSandbox(box); assert.equal(readFileSync(join(box, "AGENTS.md"), "utf8"), "# el mío\n");
  } finally { rmSync(box, { recursive: true, force: true }); }
});
