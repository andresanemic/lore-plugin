// Tarea 10 del tramo D (H3-15): toda orden que una skill escribe corre con lo que el host instala, desde el árbol de la persona.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { cierreDeImports } from "../scripts/cierre-de-imports.mjs";
import { installLocalEntry, installOpenCode } from "../scripts/installer.mjs";
import { ayudaDe, ordenesDesnudas } from "../scripts/skill-text.mjs";
import { sheetCommand } from "../skills/vespi/core/operation-sheet.mjs";

const kit = resolve(dirname(fileURLToPath(import.meta.url)), ".."), HOY = "2026-12-23";
const prosa = () => readdirSync(join(kit, "skills"), { recursive: true }).map(String).filter((rel) => rel.endsWith(".md")).map((rel) => [rel, readFileSync(join(kit, "skills", rel), "utf8").replace(/\r/g, "")]);
/** Cada orden escrita con la entrada local: su texto hasta el fin de la línea o del código, y las palabras del comando. */
const ordenes = () => prosa().flatMap(([rel, texto]) => [...texto.matchAll(/node "\$(?:env:)?LORE_CLI" +([a-z][^\n`#]*)/g)].map(([, orden]) => ({ rel, texto: orden.trim(), comando: orden.trim().split(/\s+/).filter((parte, at) => at < 2 && /^[a-z][a-z-]*$/.test(parte)) })));

function temporal(t) { const dir = mkdtempSync(join(tmpdir(), "ordenes-")); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; }
const pon = (base, rel, texto) => { mkdirSync(dirname(join(base, rel)), { recursive: true }); writeFileSync(join(base, rel), texto); return join(base, rel); };
function arboles(t) {
  const base = temporal(t), arbol = join(base, "arbol"), acordado = join(base, "acordado"), escrito = join(base, "escrito");
  pon(arbol, "CLAUDE.md", "<!-- lore:always-on -->\n- `lore/index.md`\n- `lore/identidad.md`\n- `lore/principios.md`\n- `FASES.md`\n<!-- /lore:always-on -->\n"); pon(arbol, "FASES.md", "# F\n"); pon(arbol, "lore/identidad.md", "# I\n"); pon(arbol, "lore/principios.md", "# P\n");
  pon(arbol, "lore/index.md", "- identidad · [i](identidad.md)\n- principios · [p](principios.md)\n- tema · [t](tema.md)\n"); pon(arbol, "notas/caso.md", "lo que pasó\n");
  pon(arbol, "scripts/ecosistema.json", JSON.stringify({ raiz: base, copia: false, fuentes: [] })); pon(arbol, "lore/enrutamiento.md", "| Cuerpo | Ruta |\n|---|---|\n");
  const pista = pon(arbol, "lore/tema.md", "# Tema\n\n## La nueva\n\nTexto.\n\nevidencia: ../notas/caso.md\n");
  pon(escrito, "acuerdo.md", "# Lo que acordamos\n\nUna cosa.\n"); pon(acordado, "acuerdo.md", "# Lo que acordamos\n\nUna cosa.\n"); pon(acordado, ".lore-acuerdo", JSON.stringify({ version: 1, aprobado: true, cubre: ["readme"], documento: "acuerdo.md" }));
  return { arbol, acordado, escrito, pista, nota: pon(arbol, "notas/minada.md", "---\ndestilado: lore/tema.md\n---\nx\n") };
}
const ACUERDO = (a, ...mas) => ["--raiz", a.arbol, ...mas], dato = (r) => JSON.parse(r.out);
const foto = (a) => { const f = join(a.escrito, "foto.md"); execFileSync(process.execPath, [join(kit, "skills/transmute-lore/scripts/crystallize.mjs"), "pack", "--bot", a.arbol, "--out", f]); return f; };
/** La copia completa donde cada host la guarda, enlazada al árbol: aquí se prueba la orden, y en `scripts/entrada-delegada.test.mjs`, la copia. */
function conCopiaCompleta(home) {
  for (const rel of [".agents/plugins/plugins/lore", ".lore-plugin/kit/opencode"]) { mkdirSync(dirname(join(home, rel)), { recursive: true }); symlinkSync(kit, join(home, rel), "junction"); }
  pon(home, ".claude/plugins/installed_plugins.json", JSON.stringify({ plugins: { "lore@lore-plugin": [{ installPath: kit }] } }));
}
/** Una fila por orden de la prosa. `code` es el que se espera, también cuando el rechazo es lo correcto; `efecto` mira la salida o el disco. */
const FILAS = [
  [/^mycelium bodies/, (a) => ["--tree", a.arbol], 0, (r) => /lore|always-on|index/i.test(r.out)],
  [/^mycelium federated/, (a) => ["--tree", a.escrito], 0, (r) => /nothing to check/.test(r.out)],
  [/^mycelium announce/, (a) => ["--tree", a.arbol], 1, () => true], // sin barrido registrado no hay presupuesto
  [/^mycelium receipt/, (a) => ["--tree", a.arbol, "--accept-always-on"], 0, (r, a) => existsSync(join(a.arbol, ".lore-mycelium"))],
  [/^hygiene/, (a) => [a.arbol], 0, (r) => r.out.length > 0],
  [/^evidencia --pista/, (a) => ["--pista", a.pista, "--seccion", "La nueva"], 0, (r) => dato(r).ok === true && dato(r).alcance.modo === "seccion"],
  [/^nota --borrar/, (a) => ["--borrar", a.nota], 1, (r) => /archiv/.test(r.out)], // nunca autoriza borrar
  [/^crystallize pack/, (a) => ["--bot", a.arbol, "--out", join(a.escrito, "foto.md")], 0, (r, a) => existsSync(join(a.escrito, "foto.md"))],
  [/^crystallize verify/, (a) => ["--from", foto(a), "--bot", a.arbol], 0, (r) => r.out.length > 0],
  [/^crystallize extract/, (a) => ["--from", foto(a), "--out", join(a.escrito, "salida")], 0, (r, a) => existsSync(join(a.escrito, "salida"))],
  [/^operation <command>/, (a) => ["hold", "--root", a.arbol, "--json", JSON.stringify({ goal: "Probar", owner: "coordinador", authority: { spend: [] } })], 0, (r) => dato(r).ok === true],
  [/^opencode-sandbox/, (a) => [join(a.escrito, "perfil")], 0, (r, a) => existsSync(join(a.escrito, "perfil"))],
  [/^opencode-permissions/, (a) => ["--project", a.arbol, "--from-routing"], 0, (r) => /Would write/.test(r.out)],
  [/^destino/, () => ["for anyone"], 0, (r) => dato(r).destino === "kit"],
  [/^acuerdo primera-vez/, (a) => ACUERDO(a, "--sesiones", "5"), 0, (r) => dato(r).ofrece === true],
  [/^acuerdo aviso/, (a) => ACUERDO(a, "--desde", "2.5.0"), 0, (r) => typeof dato(r) === "object"],
  [/^acuerdo registrar --/, (a) => ACUERDO(a, "--json", JSON.stringify({ porque: "ir juntos", cubre: ["readme"], recapitulacion: "ir juntos en el readme" }), "--aprobado", "true", "--ahora", HOY), 0, (r) => dato(r).escrito === true],
  [/^acuerdo enmendar --/, (a) => ["--raiz", a.acordado, "--json", JSON.stringify({ ritmo: "despacio" }), "--autorizado", "true", "--ahora", HOY], 0, (r) => typeof dato(r) === "object"],
  [/^acuerdo cubre/, (a) => ["--raiz", a.acordado, "--pieza", "readme"], 0, (r) => typeof dato(r) === "object"],
  [/^acuerdo registrar-escrito/, (a) => ["--raiz", a.escrito, "--ahora", HOY], 0, (r, a) => dato(r).escrito === true && existsSync(join(a.escrito, ".lore-acuerdo"))],
  [/^acuerdo enmendar-prosa/, (a) => ["--raiz", a.acordado, "--ahora", HOY, "--autorizado", "true", "--texto", "otra cosa"], 0, (r, a) => /otra cosa/.test(readFileSync(join(a.acordado, "acuerdo.md"), "utf8"))],
];
const filaDe = (texto) => FILAS.filter(([patron]) => patron.test(texto));

test("cada orden de la prosa tiene una fila, y cada fila una orden", () => {
  const todas = ordenes(), literal = prosa().reduce((suma, [, texto]) => suma + (texto.match(/LORE_CLI"? +[a-z]/g) ?? []).length, 0);
  assert.equal(todas.length, literal, "hay una orden que el extractor no reconoce"); assert.ok(literal >= 10, String(literal));
  for (const { rel, texto } of todas) assert.equal(filaDe(texto).length, 1, `${rel}: ${texto}`);
  for (const [patron] of FILAS) assert.ok(todas.some(({ texto }) => patron.test(texto)), String(patron));
});

for (const host of ["claude", "codex", "opencode"]) test(`cada orden corre desde el árbol de la persona con la entrada local de ${host}`, (t) => {
  const home = temporal(t), { entryRoot } = installLocalEntry({ home, packageRoot: kit, host }), entrada = join(entryRoot, "scripts", "lore-cli.mjs"); conCopiaCompleta(home);
  for (const [patron, args, code, efecto] of FILAS) {
    const a = arboles(t), { comando } = ordenes().find(({ texto }) => patron.test(texto));
    const r = spawnSync(process.execPath, [entrada, ...comando, ...args(a)], { cwd: a.arbol, encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex"), LORE_ESTADO_DIR: join(home, "estado") } }), visto = { out: r.stdout, err: r.stderr };
    assert.equal(r.status, code, `${patron}: ${r.stdout}${r.stderr}`); assert.doesNotMatch(r.stdout + r.stderr, /Cannot find module|Usage: lore-cli|comando desconocido/, String(patron));
    assert.ok(efecto(visto, a), `${patron}: corrió y no hizo lo esperado: ${r.stdout}`);
  }
});

test("ninguna orden escrita usa el nombre desnudo ni una ruta relativa al kit", () => {
  // En los documentos hay una excepción: instalar desde el clon, que es la única orden que corre parada en la raíz del kit.
  const documentos = ["README.md", "docs/RELEASE_2.6.2.md", ...["REFERENCE", "MANUAL_OPENCODE"].flatMap((doc) => ["en", "es"].map((idioma) => `docs/${doc}_${idioma}.md`))];
  const desdeElClon = (texto) => texto.replace(/node scripts\/lore-plugin\.mjs (?:install --target|statusline install)/g, "");
  const publicados = JSON.parse(readFileSync(join(kit, "package.json"), "utf8")).files.filter((rel) => rel.startsWith("scripts/"));
  const archivos = execFileSync("git", ["-C", kit, "ls-files", "hooks", "skills", "commands"], { encoding: "utf8" }).split(/\r?\n/).filter((rel) => /\.(?:md|mjs|js)$/.test(rel) && !/\.test\.|\/kernel\//.test(rel)).concat(publicados);
  assert.ok(archivos.length > 80, String(archivos.length));
  const malas = archivos.flatMap((rel) => ordenesDesnudas(readFileSync(join(kit, rel), "utf8"), { codigo: /js$/.test(rel) }).map((orden) => `${rel}: ${orden}`));
  assert.deepEqual(malas.concat(documentos.flatMap((rel) => ordenesDesnudas(desdeElClon(readFileSync(join(kit, rel), "utf8"))).map((orden) => `${rel}: ${orden}`))), []);
  for (const mala of ["corre `lore-plugin vigilante`", "node scripts/operation-cli.mjs status", "node <ruta-del-kit>/x"]) assert.equal(ordenesDesnudas(mala).length, 1, mala);
  for (const buena of ['node "C:/x/scripts/lore-plugin.mjs" vigilante', "// lore-plugin vigilante", '    "Usage: lore-plugin install --target codex"']) assert.deepEqual(ordenesDesnudas(buena, { codigo: true }), [], buena);
});

test("donde OpenCode instala las skills, la orden de la hoja nombra la entrada local, que existe y responde", (t) => {
  const home = temporal(t), a = arboles(t); installOpenCode({ home, packageRoot: kit });
  const modulo = pathToFileURL(join(home, ".config", "opencode", "skills", "vespi", "core", "operation-sheet.mjs")).href, env = { ...process.env, HOME: home, USERPROFILE: home };
  const orden = spawnSync(process.execPath, ["--input-type=module", "-e", `import { sheetCommand } from ${JSON.stringify(modulo)}; console.log(sheetCommand(${JSON.stringify(a.arbol)}))`], { encoding: "utf8", env }).stdout.trim();
  const [, entrada, resto] = /^node "([^"]+)" (operation sheet --root) /.exec(orden) ?? []; assert.ok(entrada, orden); assert.equal(existsSync(entrada), true, orden);
  const r = spawnSync(process.execPath, [entrada, ...resto.split(" "), a.arbol, "--id", "op-no"], { encoding: "utf8", env }); assert.match(r.stdout + r.stderr, /op-no/); assert.doesNotMatch(r.stdout + r.stderr, /Usage: lore-cli/);
  assert.match(sheetCommand(a.arbol), /operation-cli\.mjs" sheet --root/);
});

test("ninguna skill ordena una ruta que solo existe dentro del kit, y las que usan LORE_CLI dicen cuál es", () => {
  for (const [rel, texto] of prosa()) {
    assert.doesNotMatch(texto, /<ruta-del-kit>|node skills\//, rel);
    if (/LORE_CLI"/.test(texto)) assert.match(texto, /\.lore-plugin\/entry\//, rel);
  }
});

test("todo módulo de una skill encuentra lo que importa también donde OpenCode instala las skills", (t) => {
  const home = temporal(t); installOpenCode({ home, packageRoot: kit }); const raiz = join(home, ".config", "opencode");
  const modulos = readdirSync(join(raiz, "skills"), { recursive: true }).map((rel) => `skills/${String(rel).replaceAll("\\", "/")}`).filter((rel) => /\.m?js$/.test(rel) && !rel.includes("/plantillas/")); assert.ok(modulos.length > 20, String(modulos.length));
  for (const rel of modulos) assert.deepEqual(cierreDeImports(rel, { raiz }).filter((ruta) => !existsSync(join(raiz, ruta))), [], rel);
});

test("un comando que la entrada no conoce sale con 2 y dice la versión; la de la 2.6.1 responde con su guía", (t) => {
  const nueva = spawnSync(process.execPath, [join(kit, "scripts", "lore-cli.mjs"), "no-existe"], { encoding: "utf8" });
  assert.equal(nueva.status, 2); assert.match(nueva.stderr, /comando desconocido: no-existe \(lore-cli \d+\.\d+\.\d+/); assert.match(nueva.stderr, /Usage: lore-cli/);
  const dir = temporal(t), git = (...args) => execFileSync("git", ["-C", kit, ...args], { encoding: "utf8" });
  const cadena = [...git("show", "v2.6.1:scripts/installer.mjs").split("export const LOCAL_CHAIN = [")[1].split("\n];")[0].matchAll(/^ {2}"([^"]+)",/gm)].map(([, rel]) => rel); assert.ok(cadena.length > 5);
  for (const rel of cadena) pon(dir, rel, git("show", `v2.6.1:${rel}`));
  const vieja = spawnSync(process.execPath, [join(dir, "scripts", "lore-cli.mjs"), "evidencia", "--pista", "x.md"], { encoding: "utf8" });
  assert.equal(vieja.status, 2); assert.match(vieja.stderr, /Usage: lore-cli/); assert.doesNotMatch(vieja.stderr, /Cannot find module/);
});

test("las dos entradas ofrecen los mismos comandos y responden lo mismo", (t) => {
  const { pista } = arboles(t);
  for (const args of [["evidencia", "--pista", pista], ["evidencia"], ["nota", "--borrar", "no-existe.md"], ["nota"], ["destino"], ["destino", "donde", "sea"], ["acuerdo"], ["acuerdo", "cubre", "--raiz", dirname(pista), "--pieza", "x"]]) {
    const [a, b] = ["lore-cli.mjs", "lore-plugin.mjs"].map((cli) => { const r = spawnSync(process.execPath, [join(kit, "scripts", cli), ...args], { encoding: "utf8" }); return [r.status, r.stdout, r.stderr]; });
    assert.deepEqual(a, b, args.join(" "));
  }
  for (const cli of ["lore-cli.mjs", "lore-plugin.mjs"]) for (const comando of ["evidencia", "nota --borrar", "destino", "acuerdo"]) assert.ok(ayudaDe(join(kit, "scripts", cli)).includes(comando), `${cli} ${comando}`);
});
