import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { installLocalEntry } from "./installer.mjs";

const template = join(import.meta.dirname, "..", "skills", "create-bot", "plantillas", "sync.js");

test("sync rechaza --self-test sin escribir tabla ni acceso", (t) => {
  const root = mkdtempSync(join(tmpdir(), "lore-bot-sync-unknown-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, "scripts");
  mkdirSync(scripts, { recursive: true });
  copyFileSync(template, join(scripts, "sync.js"));
  writeFileSync(join(scripts, "ecosistema.json"), JSON.stringify({ raiz: root, nota: "", fuentes: [] }));

  assert.throws(() => execFileSync(process.execPath, [join(scripts, "sync.js"), "--self-test"]));
  assert.equal(existsSync(join(root, "lore", "enrutamiento.md")), false);
  assert.equal(existsSync(join(root, ".claude", "settings.local.json")), false);
});

test("sync solo reescribe enrutamiento.md cuando cambia el manifiesto", (t) => {
  const root = mkdtempSync(join(tmpdir(), "lore-bot-sync-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const scripts = join(root, "scripts");
  mkdirSync(scripts, { recursive: true });
  copyFileSync(template, join(scripts, "sync.js"));
  writeFileSync(join(scripts, "ecosistema.json"), JSON.stringify({
    raiz: root,
    nota: "",
    copia: false,
    fuentes: [],
  }));

  execFileSync(process.execPath, [join(scripts, "sync.js")]);
  const routing = join(root, "lore", "enrutamiento.md");
  const oldDate = new Date("2000-01-01T00:00:00Z");
  const before = readFileSync(routing, "utf8").replace(
    /> Última generación: .*\./,
    "> Última generación: 2000-01-01 00:00.",
  );
  writeFileSync(routing, before);
  utimesSync(routing, oldDate, oldDate);

  execFileSync(process.execPath, [join(scripts, "sync.js")]);

  assert.equal(readFileSync(routing, "utf8"), before);
  assert.equal(statSync(routing).mtimeMs, oldDate.getTime());

  writeFileSync(join(scripts, "ecosistema.json"), JSON.stringify({
    raiz: root,
    nota: "Cambio real.",
    copia: false,
    fuentes: [],
  }));
  execFileSync(process.execPath, [join(scripts, "sync.js")]);

  assert.match(readFileSync(routing, "utf8"), /Cambio real\./);
  assert.ok(statSync(routing).mtimeMs > oldDate.getTime());
});

test("sync imprime la orden que da a OpenCode los mismos árboles, y esa orden los concede", (t) => {
  const root = mkdtempSync(join(tmpdir(), "lore-bot-sync-oc-")), home = join(root, "casa"), kit = join(import.meta.dirname, "..");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bot = join(root, "bot"), scripts = join(bot, "scripts"); mkdirSync(scripts, { recursive: true });
  for (const nombre of ["uno", "dos", "ajeno"]) mkdirSync(join(root, "arboles", nombre, "lore"), { recursive: true });
  copyFileSync(template, join(scripts, "sync.js"));
  const fuente = (nombre, trabajo) => ({ proyecto: nombre, origen: `arboles/${nombre}`, incluir: ["lore"], ...(trabajo ? { trabajo } : {}) });
  writeFileSync(join(scripts, "ecosistema.json"), JSON.stringify({ raiz: root, nota: "", fuentes: [fuente("uno", true), fuente("dos", true), fuente("ajeno", false)] }));
  // La entrada local de OpenCode, con la copia completa donde el instalador la deja.
  mkdirSync(join(home, ".lore-plugin", "kit"), { recursive: true }); symlinkSync(kit, join(home, ".lore-plugin", "kit", "opencode"), "junction"); installLocalEntry({ host: "opencode", home, packageRoot: kit });
  const env = { ...process.env, HOME: home, USERPROFILE: home }, corre = (...args) => execFileSync(process.execPath, args, { encoding: "utf8", env });
  assert.doesNotMatch(corre(join(scripts, "sync.js"), "--revisar"), /opencode-permissions/);
  const orden = corre(join(scripts, "sync.js")).split(/\r?\n/).find((linea) => linea.includes("opencode-permissions --project")); assert.ok(orden);
  assert.equal(orden.match(/--allow/g).length, 2); assert.doesNotMatch(orden, /ajeno/);
  corre(...[...orden.matchAll(/"([^"]+)"|(\S+)/g)].map(([, citado, suelto]) => citado ?? suelto).slice(1));
  const { edit } = JSON.parse(readFileSync(join(bot, "opencode.json"), "utf8")).permission;
  assert.deepEqual(Object.entries(edit).map(([donde, permiso]) => [donde.replaceAll("\\", "/").split("/").at(-2), permiso]), [["uno", "allow"], ["dos", "allow"]]);
});

test("la tabla nombra el contrato que lleva la ley: con CLAUDE.md de puntero, es AGENTS.md", (t) => {
  const root = mkdtempSync(join(tmpdir(), "lore-bot-sync-ley-")), scripts = join(root, "bot", "scripts"); t.after(() => rmSync(root, { recursive: true, force: true })); mkdirSync(scripts, { recursive: true });
  copyFileSync(template, join(scripts, "sync.js")); writeFileSync(join(scripts, "ecosistema.json"), JSON.stringify({ raiz: root, nota: "", fuentes: [] })); writeFileSync(join(root, "bot", "AGENTS.md"), "# Bot\n");
  for (const [claude, ley] of [["@AGENTS.md\n", "AGENTS.md"], ["# Bot\n@AGENTS.md\n", "CLAUDE.md"], ["# Bot\n", "CLAUDE.md"]]) {
    writeFileSync(join(root, "bot", "CLAUDE.md"), claude); execFileSync(process.execPath, [join(scripts, "sync.js")]);
    assert.ok(readFileSync(join(root, "bot", "lore", "enrutamiento.md"), "utf8").includes(`vive en el \`${ley}\` del bot`), claude);
  }
});
