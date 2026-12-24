import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createRequire } from "node:module";
import { collect, compose, extractTo, isSafeExtractPath, parseExtractBlocks, posix, verifySnapshot } from "./crystallize.mjs";

const require = createRequire(import.meta.url);

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "lore-crystallize-"));
  const area = join(root, "founder");
  const project = join(area, "proyectos", "Demo");
  const bot = join(root, "bots", "proyectos", "bot-demo");
  mkdirSync(join(area, "lore"), { recursive: true });
  mkdirSync(join(project, "lore"), { recursive: true });
  mkdirSync(join(bot, "lore"), { recursive: true });
  mkdirSync(join(bot, "canon"), { recursive: true });
  mkdirSync(join(bot, "scripts"), { recursive: true });
  writeFileSync(join(area, "CLAUDE.md"), "# Área founder\n", "utf8");
  writeFileSync(join(area, "FASES.md"), "# FASES área\n", "utf8");
  writeFileSync(join(area, "lore", "principios.md"), "# Principios del área\nNunca cruzar cuerpos.\n", "utf8");
  writeFileSync(join(project, "CLAUDE.md"), "# Demo producto\n", "utf8");
  writeFileSync(join(project, "FASES.md"), "# FASES demo\n", "utf8");
  writeFileSync(join(project, "package.json"), '{"version":"2.2.0"}\n', "utf8");
  writeFileSync(join(project, "lore", "identidad.md"), "# Identidad demo\nSomos el producto.\n", "utf8");
  writeFileSync(join(bot, "CLAUDE.md"), "# Bot demo\nCargar canon y enrutar.\n", "utf8");
  writeFileSync(join(bot, "FASES.md"), "# FASES bot\n", "utf8");
  writeFileSync(join(bot, "canon", "frontera.md"), "# Frontera\n", "utf8");
  writeFileSync(join(bot, "lore", "enrutamiento.md"), [
    "# Enrutamiento",
    "",
    "| Proyecto | Dónde vive su Lore |",
    "|---|---|",
    "| Demo | `founder/proyectos/Demo` |",
    "| — (área) | `founder` |",
    "",
  ].join("\n"), "utf8");
  writeFileSync(join(bot, "scripts", "ecosistema.json"), `${JSON.stringify({
    raiz: posix(root),
    copia: false,
    fuentes: [
      {
        destino: "producto",
        origen: "founder/proyectos/Demo",
        incluir: ["lore", "CLAUDE.md", "FASES.md", "package.json"],
        proyecto: "Demo",
        tipo: "producto",
        cuando: "producto",
      },
      {
        destino: "areas/founder",
        origen: "founder",
        incluir: ["lore", "CLAUDE.md", "FASES.md"],
        proyecto: "— (área)",
        tipo: "producto",
        cuando: "método",
      },
    ],
  }, null, 2)}\n`, "utf8");
  return { root, bot };
}

test("rechaza rutas de extracción inseguras", () => {
  assert.equal(isSafeExtractPath("founder/lore/identidad.md"), true);
  assert.equal(isSafeExtractPath("../etc/passwd"), false);
  assert.equal(isSafeExtractPath("C:/otra-carpeta/x.md"), false);
  assert.equal(isSafeExtractPath("/tmp/x.md"), false);
});

test("pack + extract reconstruye el enrutamiento de un bot federado", () => {
  const { root, bot } = fixture();
  const collected = collect(bot);
  const paths = collected.files.map((f) => f.path);
  assert.ok(paths.includes("bots/proyectos/bot-demo/CLAUDE.md"));
  assert.ok(paths.includes("bots/proyectos/bot-demo/canon/frontera.md"));
  assert.ok(paths.includes("bots/proyectos/bot-demo/scripts/ecosistema.json"));
  assert.ok(paths.includes("founder/lore/principios.md"));
  assert.ok(paths.includes("founder/proyectos/Demo/lore/identidad.md"));
  assert.ok(paths.includes("founder/proyectos/Demo/package.json"));
  assert.ok(!paths.some((p) => p.includes("notas")));

  const md = compose({ ...collected, generatedAt: "2026-08-18" });
  assert.doesNotMatch(md, /\| # \| Dueño \| Ruta \|/);
  assert.equal((md.match(/^## Demo$/gm) || []).length, 1);
  assert.match(md, /- `founder\/proyectos\/Demo\/lore\/identidad\.md` · \d+ bytes · `[0-9A-F]{12}`/);
  assert.match(md, /<!-- lore:extract path="founder\/lore\/principios.md"/);
  assert.match(md, /<!-- \/lore:extract -->/);
  const blocks = parseExtractBlocks(md);
  assert.equal(blocks.length, collected.files.length);

  const out = join(root, "extraido");
  const result = extractTo(md, out);
  assert.deepEqual(result.missing, []);
  assert.equal(existsSync(join(out, "founder", "lore", "principios.md")), true);
  assert.equal(existsSync(join(out, "founder", "proyectos", "Demo", "lore", "identidad.md")), true);
  assert.equal(existsSync(join(out, "bots", "proyectos", "bot-demo", "lore", "enrutamiento.md")), true);
  const eco = JSON.parse(readFileSync(join(out, "bots", "proyectos", "bot-demo", "scripts", "ecosistema.json"), "utf8"));
  assert.equal(posix(eco.raiz), posix(out));
  assert.match(readFileSync(join(out, "founder", "lore", "principios.md"), "utf8"), /Nunca cruzar cuerpos/);
});

test("pack + extract conserva un marcador de cierre literal dentro del cuerpo", () => {
  const { root, bot } = fixture();
  const body = "# Formato\n\n```markdown\n<!-- /lore:extract -->\n```\n\nDespués del ejemplo.\n";
  writeFileSync(join(bot, "lore", "formato.md"), body, "utf8");

  const md = compose({ ...collect(bot), generatedAt: "2026-09-12" });
  const block = parseExtractBlocks(md).find((item) => item.path.endsWith("lore/formato.md"));
  assert.equal(block?.body, body);

  const out = join(root, "extraido-con-marcador");
  extractTo(md, out);
  assert.equal(
    readFileSync(join(out, "bots", "proyectos", "bot-demo", "lore", "formato.md"), "utf8"),
    body,
  );
});

test("extract no interpreta referencias lore relativas como rutas de la raíz", () => {
  const { root, bot } = fixture();
  const routing = join(bot, "lore", "enrutamiento.md");
  writeFileSync(
    routing,
    `${readFileSync(routing, "utf8")}Cada árbol abre \`lore/\`, \`lore/index.md\` y, cuando corresponda, \`lore/mecanica.md\`.\n`,
    "utf8",
  );

  const md = compose({ ...collect(bot), generatedAt: "2026-09-12" });
  const result = extractTo(md, join(root, "extraido-con-rutas-relativas"));
  assert.deepEqual(result.missing, []);
});

test("pack omite archivos sensibles y aborta ante marcadores de secreto", () => {
  const { bot } = fixture();
  writeFileSync(join(bot, "canon", "credentials.json"), '{"api_key":"secret"}\n', "utf8");
  let collected = collect(bot);
  assert.ok(!collected.files.some((f) => f.path.endsWith("credentials.json")));

  writeFileSync(
    join(bot, "canon", "operacion.md"),
    "# Operación\nOPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456\n",
    "utf8",
  );
  assert.throws(() => collect(bot), /possible secret.*operacion\.md/i);
});

test("pack omite *.test.* — código de prueba, no criterio — aunque lleve fixtures de secreto", () => {
  const { bot } = fixture();
  writeFileSync(
    join(bot, "lore", "helper.test.mjs"),
    'const fake = "OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456";\nexport { fake };\n',
    "utf8",
  );
  const collected = collect(bot);
  assert.ok(!collected.files.some((f) => f.path.endsWith("helper.test.mjs")));
});

// CRYSTALLIZE 2.0 — validity-aware, provenance-aware, explicit holes, readback verify.

test("2.0: filas sin fuente viva ni copia se registran como huecos explícitos", () => {
  const { root, bot } = fixture();
  const ecoPath = join(bot, "scripts", "ecosistema.json");
  const eco = JSON.parse(readFileSync(ecoPath, "utf8"));
  eco.fuentes.push({ destino: "fantasma", origen: "ausente/del-todo", incluir: ["lore"], proyecto: "Fantasma" });
  writeFileSync(ecoPath, `${JSON.stringify(eco, null, 2)}\n`, "utf8");
  const collected = collect(bot);
  assert.ok(collected.holes.some((h) => h.origen === "ausente/del-todo"), "el hueco debe existir");
  assert.match(collected.holes[0].reason ?? "", /missing|ausente|sin fuente/i);
  const md = compose({ ...collected, generatedAt: "2026-09-24" });
  assert.match(md, /## Huecos expl.citos/);
  assert.match(md, /ausente\/del-todo/);
});

test("2.0: cada extract lleva provenance (source, as_of) y validity", () => {
  const { bot } = fixture();
  const collected = collect(bot);
  const md = compose({ ...collected, generatedAt: "2026-09-24" });
  assert.match(md, /<!-- lore:extract path="[^"]+" owner="[^"]*" source="(live|copy)" as_of="2026-09-24"/);
  const blocks = parseExtractBlocks(md);
  const fases = blocks.find((b) => b.path.endsWith("FASES.md"));
  assert.equal(fases?.validity, "mixed");
  const lore = blocks.find((b) => b.path.endsWith("lore/principios.md"));
  assert.equal(lore?.validity, "current");
  assert.equal(lore?.source, "live");
  assert.match(lore?.as_of ?? "", /^\d{4}-\d{2}-\d{2}$/);
});

test("2.0: verify compara el snapshot contra el árbol vivo", () => {
  const { root, bot } = fixture();
  const collected = collect(bot);
  const md = compose({ ...collected, generatedAt: "2026-09-24" });
  const v = verifySnapshot(md, bot);
  assert.equal(v.drift.length, 0);
  assert.equal(v.missing.length, 0);
  assert.ok(v.matched > 0);
  // Deriva real: cambia un vivo y el verify lo detecta.
  writeFileSync(join(bot, "canon", "frontera.md"), "# Frontera\nCambio posterior.\n", "utf8");
  const v2 = verifySnapshot(md, bot);
  assert.ok(v2.drift.some((d) => d.path.endsWith("canon/frontera.md")));
});

test("exam: extract rechaza path que escapa y reporta punteros rotos", () => {
  const { root, bot } = fixture();
  const collected = collect(bot);
  let md = compose({ ...collected, generatedAt: "2026-09-24" });
  // Snapshot hostil: un bloque con path de escape.
  md += '\n### `evil`\n\n<!-- lore:extract path="../evil.md" owner="x" -->\nmal\n<!-- /lore:extract -->\n';
  assert.throws(() => extractTo(md, join(root, "hostil")), /unsafe|escaped/);
});

test("exam: extract con copia reconstruye lore-ecosistema y no deja rotos", () => {
  const { root, bot } = fixture();
  const ecoPath = join(bot, "scripts", "ecosistema.json");
  const eco = JSON.parse(readFileSync(ecoPath, "utf8"));
  eco.copia = true;
  writeFileSync(ecoPath, `${JSON.stringify(eco, null, 2)}\n`, "utf8");
  const md = compose({ ...collect(bot), generatedAt: "2026-09-24" });
  const out = join(root, "extraido-copia");
  const result = extractTo(md, out);
  assert.deepEqual(result.missing, []);
  assert.equal(existsSync(join(out, "bots", "proyectos", "bot-demo", "lore-ecosistema", "producto", "lore", "identidad.md")), true);
});

test("extract rechaza origen y destino de copia fuera de --out antes de escribir", () => {
  for (const field of ["origen", "destino"]) {
    const { root, bot } = fixture();
    const ecoPath = join(bot, "scripts", "ecosistema.json");
    const eco = JSON.parse(readFileSync(ecoPath, "utf8"));
    eco.copia = true;
    eco.fuentes[0][field] = "../../../../../fuera";
    writeFileSync(ecoPath, `${JSON.stringify(eco, null, 2)}\n`, "utf8");
    const md = compose({ ...collect(bot), generatedAt: "2026-09-24" });
    const out = join(root, "hostil-copia");

    assert.throws(() => extractTo(md, out), /unsafe|escaped|fuera/i, field);
    assert.deepEqual(existsSync(out) ? readdirSync(out) : [], [], "no debe escribir ningún archivo antes de validar la copia");
  }
});

test("extract detecta secretos antes de escribir cualquier bloque", () => {
  const out = join(fixture().root, "hostil-secreto");
  const md = [
    '<!-- lore:extract path="lore/normal.md" owner="demo" -->', "normal", "<!-- /lore:extract -->", "", "### `lore/secreto.md`", "",
    '<!-- lore:extract path="lore/secreto.md" owner="demo" -->',
    "OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456", "<!-- /lore:extract -->", "",
  ].join("\n");

  assert.throws(() => extractTo(md, out), /possible secret.*lore\/secreto\.md/i);
  assert.deepEqual(existsSync(out) ? readdirSync(out) : [], []);
});

test("extract no sigue una junction dentro de --out", (t) => {
  const root = fixture().root;
  const out = join(root, "hostil-junction");
  const outside = join(root, "fuera");
  mkdirSync(out, { recursive: true });
  mkdirSync(outside, { recursive: true });
  try {
    symlinkSync(outside, join(out, "lore"), process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    t.skip(`no se pudo crear la junction/enlace de prueba: ${error.code ?? error.message}`);
    return;
  }
  const md = '<!-- lore:extract path="lore/evil.md" owner="demo" -->\nmal\n<!-- /lore:extract -->\n';

  assert.throws(() => extractTo(md, out), /escaped out dir/i);
  assert.equal(existsSync(join(outside, "evil.md")), false);
});

test("la reconstrucción de copia no escribe a través de una junction anidada", (t) => {
  const { root, bot } = fixture();
  const ecoPath = join(bot, "scripts", "ecosistema.json");
  const eco = JSON.parse(readFileSync(ecoPath, "utf8"));
  eco.copia = true;
  writeFileSync(ecoPath, `${JSON.stringify(eco, null, 2)}\n`, "utf8");
  const md = compose({ ...collect(bot), generatedAt: "2026-09-24" });
  const out = join(root, "hostil-copia-junction");
  const outside = join(root, "fuera-copia");
  const link = join(out, "bots", "proyectos", "bot-demo", "lore-ecosistema", "producto", "lore");
  mkdirSync(link.replace(/[\\/]lore$/, ""), { recursive: true });
  mkdirSync(outside, { recursive: true });
  try { symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir"); }
  catch (error) {
    t.skip(`no se pudo crear la junction de prueba: ${error.code ?? error.message}`);
    return;
  }

  assert.throws(() => extractTo(md, out), /escaped out dir/i);
  assert.equal(existsSync(join(outside, "identidad.md")), false);
});

test("pack no sigue junctions hacia archivos ajenos", () => {
  const { root, bot } = fixture();
  const outside = join(root, "privado");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "secreto.md"), "contenido privado\n");
  symlinkSync(outside, join(bot, "lore", "externo"), process.platform === "win32" ? "junction" : "dir");

  assert.throws(() => collect(bot), /symbolic link skipped while packing/i);
});

test("pack no sigue un enlace en un archivo seleccionado directamente", (t) => {
  const { root, bot } = fixture();
  const outside = join(root, "contrato-privado.md");
  writeFileSync(outside, "contenido privado\n");
  const selected = join(bot, "CLAUDE.md");
  rmSync(selected);
  try { symlinkSync(outside, selected, "file"); }
  catch (error) {
    t.skip(`no se pudo crear el enlace de prueba: ${error.code ?? error.message}`);
    return;
  }

  assert.throws(() => collect(bot), /symbolic link skipped while packing/i);
});

test("2.0: CLI verify sale 0 en snapshot fiel y 1 con deriva", () => {
  const { execFileSync } = require("node:child_process");
  const script = join(process.cwd(), "skills", "transmute-lore", "scripts", "crystallize.mjs");
  const { root, bot } = fixture();
  const snap = join(root, "snap.md");
  const run = (args) => {
    try {
      const out = execFileSync(process.execPath, [script, ...args], { encoding: "utf8" });
      return { code: 0, out };
    } catch (e) {
      return { code: e.status, out: String(e.stdout ?? "") };
    }
  };
  run(["pack", "--bot", bot, "--out", snap]);
  const clean = run(["verify", "--from", snap, "--bot", bot]);
  assert.equal(clean.code, 0);
  assert.match(clean.out, /"drift": \[\]/);
  writeFileSync(join(bot, "canon", "frontera.md"), "# Frontera\nCambio posterior.\n", "utf8");
  const dirty = run(["verify", "--from", snap, "--bot", bot]);
  assert.equal(dirty.code, 1);
  assert.match(dirty.out, /canon\/frontera\.md/);
});

test("2.0: snapshot pre-2.0 (sin attrs) sigue parseando y verificando", () => {
  const { bot } = fixture();
  const collected = collect(bot);
  let md = compose({ ...collected, generatedAt: "2026-09-24" });
  // Degrada a formato 1.0: quita los attrs nuevos de cada marcador.
  md = md.replaceAll(/ source="(live|copy)" as_of="[^"]*" validity="(current|mixed|history)"/g, "");
  const blocks = parseExtractBlocks(md);
  assert.equal(blocks.length, collected.files.length);
  assert.equal(blocks[0].source, "unknown");
  const v = verifySnapshot(md, bot);
  assert.equal(v.drift.length, 0);
  assert.ok(v.matched > 0);
});

test("2.0: pack en bot sin ecosistema.json falla con razón", () => {

  const { execFileSync } = require("node:child_process");
  const script = join(process.cwd(), "skills", "transmute-lore", "scripts", "crystallize.mjs");
  const { root } = fixture();
  const empty = join(root, "vacio");
  mkdirSync(empty, { recursive: true });
  let code = -1;
  try {
    execFileSync(process.execPath, [script, "pack", "--bot", empty, "--out", join(root, "x.md")], { encoding: "utf8" });
  } catch (e) {
    code = e.status;
  }
  assert.notEqual(code, 0);
});

test("2.0: verify no reporta deriva falsa en archivos CRLF", () => {
  const { root, bot } = fixture();
  const crlf = "# Principios\r\n\r\nLínea dos.\r\n";
  writeFileSync(join(bot, "lore", "principios-crlf.md"), crlf, "utf8");
  const collected = collect(bot);
  assert.ok(collected.files.some((f) => f.path.endsWith("lore/principios-crlf.md")));
  const md = compose({ ...collected, generatedAt: "2026-09-24" });
  const v = verifySnapshot(md, bot);
  assert.ok(!v.drift.some((d) => d.path.endsWith("lore/principios-crlf.md")), "CRLF vivo = snapshot: matched, no drift");
  assert.ok(v.matched > 0);
});

test("exam: verify acepta vivo sin salto final (el snapshot siempre lo trae)", () => {
  const { root, bot } = fixture();
  writeFileSync(join(bot, "lore", "sintesis.md"), "# Síntesis sin newline final", "utf8");
  const md = compose({ ...collect(bot), generatedAt: "2026-09-24" });
  const v = verifySnapshot(md, bot);
  assert.ok(!v.drift.some((d) => d.path.endsWith("lore/sintesis.md")));
});

// --- lo que git ignora no viaja (2.6.2, H3-02) ---------------------------------
const guion = fileURLToPath(new URL("./crystallize.mjs", import.meta.url));
const mismaRuta = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
const gitInit = (dir, ignora) => { execFileSync("git", ["init", "-q"], { cwd: dir }); if (ignora) writeFileSync(join(dir, ".gitignore"), ignora); };
const ultimo = (ruta) => ruta.split("/").pop();

function packPorCli(bot, { env = process.env, mas = [] } = {}) {
  const out = join(mkdtempSync(join(tmpdir(), "lore-pack-")), "foto.md");
  const r = spawnSync(process.execPath, [guion, "pack", "--bot", bot, "--out", out, ...mas], { encoding: "utf8", env });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null, out };
}

function botConIgnorados() {
  const { root, bot } = fixture();
  gitInit(bot, "canon/privado.md\nlore/conversación privada.md\nlore/seguido.md\n");
  writeFileSync(join(bot, "canon", "privado.md"), "# Privado\n");
  // Con un secreto dentro: un archivo que no viaja tampoco detiene el paquete.
  writeFileSync(join(bot, "lore", "conversación privada.md"), "# Conversación\npassword = MARCA-SECRETA-LARGA\n");
  writeFileSync(join(bot, "lore", "seguido.md"), "# Seguido\n");
  execFileSync("git", ["add", "-f", "lore/seguido.md"], { cwd: bot });
  return { root, bot };
}

test("pack deja fuera lo que git ignora y lo nombra; lo seguido viaja aunque un patrón lo nombre", () => {
  const collected = collect(botConIgnorados().bot);
  assert.ok(!collected.files.some((f) => /privad[oa]\.md$/.test(f.path)));
  assert.ok(collected.files.some((f) => f.path.endsWith("lore/seguido.md")), "un archivo seguido por git no es un archivo ignorado");
  assert.deepEqual(collected.ignored.map((item) => ultimo(item.path)).sort(), ["conversación privada.md", "privado.md"]);
});

test("un GIT_DIR heredado del entorno no cambia a qué repositorio se le pregunta", () => {
  const { root, bot } = botConIgnorados(); const otro = join(root, "otro"); mkdirSync(otro); gitInit(otro);
  const { json, stderr } = packPorCli(bot, { env: { ...process.env, GIT_DIR: join(otro, ".git") } });
  assert.deepEqual(json?.ignored_paths.map(ultimo).sort(), ["conversación privada.md", "privado.md"], stderr);
});

test("un archivo ignorado en una fuente enrutada, con su propio repositorio, tampoco viaja", () => {
  const { root, bot } = fixture(); const fuente = join(root, "founder", "proyectos", "Demo");
  gitInit(bot); gitInit(fuente, "lore/privado-federado.md\n");
  writeFileSync(join(fuente, "lore", "privado-federado.md"), "# MARCA-PRIVADA-FEDERADA\n");
  const collected = collect(bot);
  assert.ok(!collected.files.some((f) => f.path.endsWith("privado-federado.md")));
  assert.ok(collected.ignored.some((item) => item.path.endsWith("privado-federado.md") && mismaRuta(item.repo, fuente)));
  const r = packPorCli(bot);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!readFileSync(r.out, "utf8").includes("MARCA-PRIVADA-FEDERADA"), "se busca en la instantánea escrita, no en la lista");
});

test("una copia en lore-ecosistema ignorada por el repositorio del bot tampoco viaja", () => {
  const { root, bot } = fixture(); const copia = join(bot, "lore-ecosistema", "producto");
  mkdirSync(join(copia, "lore"), { recursive: true });
  writeFileSync(join(copia, "CLAUDE.md"), "# Demo copiado\n"); writeFileSync(join(copia, "lore", "identidad.md"), "# Identidad copiada\n");
  writeFileSync(join(copia, "lore", "privado-copiado.md"), "# MARCA-PRIVADA-COPIADA\n");
  rmSync(join(root, "founder", "proyectos", "Demo"), { recursive: true, force: true });
  gitInit(bot, "lore-ecosistema/producto/lore/privado-copiado.md\n");
  const r = packPorCli(bot); assert.equal(r.status, 0, r.stderr);
  const foto = readFileSync(r.out, "utf8");
  assert.ok(foto.includes("Identidad copiada")); assert.ok(!foto.includes("MARCA-PRIVADA-COPIADA"));
});

test("sin git en el PATH, o fuera de un repositorio, la salida de pack dice qué no pudo consultar", () => {
  const { bot } = fixture(); const vacia = mkdtempSync(join(tmpdir(), "lore-sin-git-"));
  const fuera = packPorCli(bot); assert.equal(fuera.status, 0, fuera.stderr);
  assert.ok(fuera.json.unchecked.some((dir) => mismaRuta(dir, bot)));
  gitInit(bot);
  assert.ok(!packPorCli(bot).json.unchecked.some((dir) => mismaRuta(dir, bot)), "con repositorio y git, el bot sí se consultó");
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "path"));
  const r = packPorCli(bot, { env: { ...env, PATH: vacia } });
  assert.equal(r.status, 0, r.stderr); assert.ok(r.json.files > 0);
  assert.ok(r.json.unchecked.some((dir) => mismaRuta(dir, bot)));
});

test("un árbol ignorado entero por el repositorio que lo contiene detiene pack con el motivo", () => {
  const { root, bot } = fixture();
  gitInit(join(root, "bots"), "proyectos/*\n");
  assert.throws(() => collect(bot), /git ignores whole trees.*bot-demo/s);
  gitInit(bot); assert.ok(collect(bot).files.length > 0, "con repositorio propio manda el suyo");
  gitInit(join(root, "founder"), "proyectos/\n");
  assert.throws(() => collect(bot), /git ignores whole trees.*Demo/s);
});
test("un patrón que ignora cada archivo del bot sin nombrar su carpeta también detiene pack", () => {
  const { root, bot } = fixture(); gitInit(join(root, "bots"), "proyectos/*/*\n");
  assert.throws(() => collect(bot), /git ignores whole trees.*bot-demo/s);
  // Que viaje un archivo que no es criterio no salva el paquete.
  writeFileSync(join(root, "bots", ".gitignore"), "*.md\n"); assert.throws(() => collect(bot), /git ignores whole trees.*bot-demo/s);
});

test("al nombrar una carpeta ignorada, la salida nombra el .gitignore de adentro que no se aplicó", () => {
  const { root, bot } = fixture(); gitInit(join(root, "bots"), "proyectos/*\n");
  writeFileSync(join(bot, ".gitignore"), "lore/privado.md\n"); writeFileSync(join(bot, "lore", "privado.md"), "# MARCA-PRIVADA\n");
  const con = packPorCli(bot, { mas: ["--include-ignored", bot] }); assert.equal(con.status, 0, con.stderr);
  assert.ok(readFileSync(con.out, "utf8").includes("MARCA-PRIVADA"), "nombrar la carpeta la deja viajar entera");
  assert.equal(con.json.unapplied_gitignore.length, 1); assert.ok(mismaRuta(con.json.unapplied_gitignore[0], join(bot, ".gitignore")));
  rmSync(join(bot, ".gitignore")); assert.deepEqual(packPorCli(bot, { mas: ["--include-ignored", bot] }).json.unapplied_gitignore, []);
});
test("el error nombra todos los árboles ignorados enteros, y nombrarlos uno a uno los deja viajar dicho como no consultado", () => {
  const { root, bot } = fixture(); const fuente = join(root, "founder", "proyectos", "Demo");
  gitInit(join(root, "bots"), "proyectos/*\n"); gitInit(join(root, "founder"), "proyectos/*\nlore/borrador.md\n");
  writeFileSync(join(root, "founder", "lore", "borrador.md"), "# MARCA-BORRADOR\n");
  const sin = packPorCli(bot); assert.equal(sin.status, 1); assert.equal(existsSync(sin.out), false);
  assert.match(sin.stderr, /--include-ignored "[^"]*bot-demo"/); assert.match(sin.stderr, /--include-ignored "[^"]*Demo"/);
  assert.equal(packPorCli(bot, { mas: ["--include-ignored", bot] }).status, 1, "nombrar uno no aprueba el otro");
  const con = packPorCli(bot, { mas: ["--include-ignored", bot, "--include-ignored", "founder/proyectos/Demo"] });
  assert.equal(con.status, 0, con.stderr);
  for (const dir of [bot, fuente]) assert.ok(con.json.unchecked.some((d) => mismaRuta(d, dir)), dir);
  assert.deepEqual(con.json.ignored_paths, ["founder/lore/borrador.md"], "lo ignorado en un árbol que no se nombró sigue fuera");
  const foto = readFileSync(con.out, "utf8"); assert.ok(foto.includes("Identidad demo")); assert.ok(!foto.includes("MARCA-BORRADOR"));
});

test("la salida de pack por la CLI dice cuántos archivos dejó fuera por git, y cuáles", () => {
  const { json } = packPorCli(botConIgnorados().bot);
  assert.equal(json.ignored, 2);
  assert.deepEqual(json.ignored_paths.map(ultimo).sort(), ["conversación privada.md", "privado.md"]);
});
