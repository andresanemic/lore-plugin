import "../bench/temporal-propio.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { OPENCODE_PLUGIN, installCodex, installLocalEntry, installOpenCode } from "./installer.mjs";
import { makePackage } from "../bench/paquete-de-prueba.mjs";

const hogar = () => mkdtempSync(join(tmpdir(), "lore-vuelta-"));
const poner = (base, rel, texto) => { const ruta = join(base, ...rel.split("/")); mkdirSync(dirname(ruta), { recursive: true }); writeFileSync(ruta, texto); return ruta; };
const FILES = [".codex-plugin/", "hooks/", "skills/", "scripts/lore-plugin.mjs", "scripts/lore-cli.mjs"];
const RAICES = { opencode: [".config/opencode", ".lore-plugin"], codex: [".agents/plugins", ".lore-plugin"] };

/** Todo archivo bajo las raíces que Lore administra en ese host, salvo lo que apartó en `~/.lore-plugin/retirados/`. De los recibos se quita la fecha y el directorio de usuario; nada más se normaliza. */
function inventario(home, host) {
  const salida = {};
  const visita = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) {
    const ruta = join(dir, e.name); if (ruta === join(home, ".lore-plugin", "retirados")) continue; if (e.isDirectory()) { visita(ruta); continue; }
    let texto = readFileSync(ruta, "utf8");
    if (ruta.endsWith(".receipt.json")) { const { installedAt, ...resto } = JSON.parse(texto); assert.ok(installedAt); texto = JSON.stringify(resto).replaceAll(JSON.stringify(home).slice(1, -1), "~"); }
    salida[relative(home, ruta).replaceAll("\\", "/")] = createHash("sha256").update(texto).digest("hex");
  } };
  for (const raiz of RAICES[host]) if (existsSync(join(home, raiz))) visita(join(home, raiz));
  return salida;
}
function ajeno(home, rutas) {
  for (const rel of rutas) poner(home, rel, "de otra persona\n");
  return Object.fromEntries(rutas.map((rel) => [rel, createHash("sha256").update("de otra persona\n").digest("hex")]));
}

test("volver atrás en OpenCode deja una instalación limpia de la anterior, más lo ajeno (H4-05)", () => {
  const home = hogar(); const config = join(home, ".config", "opencode");
  installOpenCode({ home, packageRoot: makePackage({ version: "9.9.2", skills: ["de-la-nueva"] }) });
  // Un módulo que la versión nueva habría instalado y anotado.
  poner(config, "plugin/modulo-de-la-nueva.mjs", "export {};\n"); const recibo = join(config, "lore-plugin.json");
  const anotado = JSON.parse(readFileSync(recibo, "utf8")); anotado.installed.plugin.push("modulo-de-la-nueva.mjs"); writeFileSync(recibo, JSON.stringify(anotado));
  // Con el mismo nombre en plugins/, que el instalador no escribe: ahí no se retira.
  const deOtro = ajeno(home, [".config/opencode/skills/ajena/SKILL.md", ".config/opencode/plugin/ajeno.js", ".config/opencode/plugins/ajeno.tsx", ".config/opencode/plugins/modulo-de-la-nueva.mjs"]);
  const r = installOpenCode({ home, packageRoot: makePackage({ version: "9.9.1" }) });
  assert.equal(r.verified, true); assert.equal(r.leftovers, "retirados"); assert.deepEqual(r.removed, ["de-la-nueva", "modulo-de-la-nueva.mjs"]);
  const limpio = hogar(); assert.equal(installOpenCode({ home: limpio, packageRoot: makePackage({ version: "9.9.1" }) }).leftovers, "ninguno");
  assert.deepEqual(inventario(home, "opencode"), { ...inventario(limpio, "opencode"), ...deOtro });
});

test("volver atrás en Codex retira también un componente que desapareció entero del manifiesto (H4-05)", () => {
  const home = hogar(); const raiz = ".agents/plugins/plugins/lore";
  installCodex({ home, packageRoot: makePackage({ version: "9.9.2", files: [...FILES, "extras/"], extra: { "extras/nuevo.md": "nuevo\n" } }) });
  const deOtro = ajeno(home, [`${raiz}/NOTAS-MIAS.md`]);
  const r = installCodex({ home, packageRoot: makePackage({ version: "9.9.1", files: FILES }) });
  assert.equal(r.verified, true); assert.equal(r.leftovers, "retirados"); assert.deepEqual(r.removed, ["extras"]);
  const limpio = hogar(); installCodex({ home: limpio, packageRoot: makePackage({ version: "9.9.1", files: FILES }) });
  // El resumen de contenido cubre toda la raíz, también lo ajeno: es lo único que difiere, y se compara aparte.
  const sinResumen = (i) => { const { [`${raiz}/.lore-content-sha256`]: resumen, ...resto } = i; assert.ok(resumen); return resto; };
  assert.deepEqual(sinResumen(inventario(home, "codex")), { ...sinResumen(inventario(limpio, "codex")), ...deOtro });
  // Reinstalar lo mismo no cambia nada dentro de la raíz del plugin: si cambiara, Codex pediría aprobar los hooks otra vez.
  const antes = inventario(home, "codex"); installCodex({ home, packageRoot: makePackage({ version: "9.9.1", files: FILES }) }); assert.deepEqual(inventario(home, "codex"), antes);
});

test("sin una lista anotada no se retira nada y se dice que no se pudo saber (H4-05)", () => {
  const home = hogar(); const config = join(home, ".config", "opencode"); const nueva = makePackage({ version: "9.9.2", skills: ["de-la-nueva"], files: [...FILES, "extras/"], extra: { "extras/nuevo.md": "nuevo\n" } });
  installOpenCode({ home, packageRoot: nueva }); installCodex({ home, packageRoot: nueva });
  const { installed, ...como261 } = JSON.parse(readFileSync(join(config, "lore-plugin.json"), "utf8")); assert.ok(installed.skills.includes("de-la-nueva")); writeFileSync(join(config, "lore-plugin.json"), JSON.stringify(como261));
  writeFileSync(join(home, ".lore-plugin", "codex-plugin.json"), "{ roto");
  const anterior = makePackage({ version: "9.9.1", files: FILES });
  for (const [instalar, queda] of [[installOpenCode, join(config, "skills", "de-la-nueva")], [installCodex, join(home, ".agents", "plugins", "plugins", "lore", "extras")]]) {
    const r = instalar({ home, packageRoot: anterior }); assert.equal(r.verified, true); assert.equal(r.leftovers, "desconocido"); assert.deepEqual(r.removed, []); assert.equal(existsSync(queda), true);
    assert.equal(instalar({ home, packageRoot: anterior }).leftovers, "ninguno", "desde aquí ya hay lista");
  }
});

test("una lista anotada con rutas que salen de la carpeta no borra nada fuera (H4-05)", () => {
  const home = hogar(); const config = join(home, ".config", "opencode"); installOpenCode({ home, packageRoot: makePackage() });
  const fuera = poner(config, "importante.txt", "x"); const otra = poner(config, "skills/ajena/dentro/x.md", "x"); const recibo = join(config, "lore-plugin.json"); const anotado = JSON.parse(readFileSync(recibo, "utf8"));
  anotado.installed.skills.push("../importante.txt", "..", ".", "", "ajena/dentro", 7); writeFileSync(recibo, JSON.stringify(anotado));
  assert.deepEqual(installOpenCode({ home, packageRoot: makePackage() }).removed, []); assert.ok(existsSync(fuera) && existsSync(otra));
});

test("Codex no instala un paquete al que le falta una pieza declarada, y la nombra (H4-16)", () => {
  const home = hogar();
  assert.throws(() => installCodex({ home, packageRoot: makePackage({ files: [...FILES, "scripts/vigilante.mjs", "extras/"] }) }), /scripts\/vigilante\.mjs, extras/);
  assert.equal(existsSync(join(home, ".agents")), false); assert.equal(existsSync(join(home, ".lore-plugin")), false);
});

test("una instalación de OpenCode que falla no deja su carpeta temporal (H4-22)", () => {
  // Un enlace donde va una skill: el instalador lo rechaza después de haber creado el temporal.
  const home = hogar(); const skills = join(home, ".config", "opencode", "skills"); mkdirSync(skills, { recursive: true }); const afuera = hogar(); poner(afuera, "ajeno.md", "x"); symlinkSync(afuera, join(skills, "use-lore"), "junction");
  assert.throws(() => installOpenCode({ home, packageRoot: makePackage() }), /use-lore/); assert.deepEqual(readdirSync(afuera), ["ajeno.md"]);
  const staging = join(home, ".lore-plugin", "staging"); assert.ok(existsSync(staging), "llegó a crear el temporal"); assert.deepEqual(readdirSync(staging).filter((n) => n.startsWith("opencode-skills-")), []);
});

test("tras dos versiones queda solo el paquete en uso, y el de otro host no se retira (H4-22)", () => {
  const home = hogar(); const paquetes = () => readdirSync(join(home, ".lore-plugin", "p")).sort(); const instala = (host, version) => basename(installLocalEntry({ home, packageRoot: makePackage({ version }), host }).packageRoot);
  instala("claude", "0.0.1"); const claude = instala("claude", "0.0.2"); assert.deepEqual(paquetes(), [claude]);
  // Lo que no tiene nombre de paquete no es de Lore.
  poner(home, ".lore-plugin/p/mis-notas/a.md", "x"); poner(home, ".lore-plugin/p/0123456789abc", "x"); instala("claude", "0.0.2"); assert.deepEqual(paquetes(), ["0123456789abc", claude, "mis-notas"].sort()); for (const nombre of ["mis-notas", "0123456789abc"]) rmSync(join(home, ".lore-plugin", "p", nombre), { recursive: true });
  const codex = instala("codex", "0.0.3"); assert.deepEqual(paquetes(), [claude, codex].sort());
  // Con un recibo que no se lee, no se sabe qué está en uso: no se retira nada.
  const recibo = join(home, ".lore-plugin", "entry", "claude.receipt.json"); assert.ok(existsSync(recibo)); writeFileSync(recibo, "{ roto"); const otro = instala("codex", "0.0.4"); assert.deepEqual(paquetes(), [claude, codex, otro].sort());
});

// Tarea 20 del tramo E: lo que el README manda correr. Las órdenes de los gestores se corrieron con los programas reales y carpetas
// desechables el 2026-12-23; las del clon son las que prueban los casos de arriba y `install --target <host>`.
const lee = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r/g, "");
const ORDENES_PROBADAS = {
  "Claude Code": ["claude plugin uninstall lore@lore-plugin", "claude plugin marketplace remove lore-plugin", "claude plugin marketplace add andresanemic/lore-plugin#v2.6.1", "claude plugin install lore@lore-plugin"],
  Codex: ["codex plugin marketplace remove lore-plugin", "codex plugin marketplace add andresanemic/lore-plugin --ref v2.6.1", "codex plugin add lore@lore-plugin"],
  OpenCode: ["git checkout v2.6.1", "node scripts/lore-plugin.mjs install --target opencode"],
};
const seccion = (titulo) => { const texto = lee("README.md"), desde = texto.indexOf(`\n### ${titulo}\n`); assert.ok(desde > 0, titulo); return texto.slice(desde + 5, texto.indexOf("\n### ", desde + 5)); };
const bloqueDe = (texto, host) => new RegExp(`\\*\\*${host}[.:,][^\`]*?\`\`\`bash\\n([^\`]*)\`\`\``).exec(texto.replace(/`\/(?:plugin|hooks)`/g, ""))?.[1].trim().split("\n");

test("el README da para volver atrás las órdenes que se corrieron, en los dos idiomas (H4-05)", () => {
  for (const titulo of ["Go back to an earlier version", "Volver a una versión anterior"]) for (const [host, ordenes] of Object.entries(ORDENES_PROBADAS)) assert.deepEqual(bloqueDe(seccion(titulo), host), ordenes, `${titulo}: ${host}`);
});

test("el README dice cómo actualizar en cada host y cómo renovar el comando local (H4-01)", () => {
  for (const titulo of ["Update", "Actualizar"]) {
    const texto = seccion(titulo);
    assert.deepEqual(bloqueDe(texto, "Claude Code"), ["claude plugin marketplace update lore-plugin", "claude plugin update lore@lore-plugin"], titulo);
    assert.deepEqual(bloqueDe(texto, "Codex"), ["codex plugin marketplace upgrade lore-plugin", "codex plugin add lore@lore-plugin"], titulo);
    for (const host of ["claude", "codex", "opencode"]) assert.ok(texto.includes(`\`node scripts/lore-plugin.mjs install --target ${host} --entry-only\``), `${titulo}: ${host}`);
  }
});

test("los archivos que el README dice que quedan al volver a la 2.6.1 son los que la 2.6.2 agregó al adaptador", () => {
  const antes = execFileSync("git", ["-C", fileURLToPath(new URL("..", import.meta.url)), "show", "v2.6.1:scripts/installer.mjs"], { encoding: "utf8" }).split("OPENCODE_PLUGIN = ")[1].split("]")[0];
  const nuevos = OPENCODE_PLUGIN.map((rel) => basename(rel)).filter((nombre) => !antes.includes(nombre)).sort();
  assert.ok(nuevos.length > 0);
  for (const titulo of ["Go back to an earlier version", "Volver a una versión anterior"]) assert.deepEqual([...seccion(titulo).matchAll(/`([\w-]+\.mjs)`/g)].map(([, nombre]) => nombre).sort(), nuevos, titulo);
});

test("el README no llama confinado al perfil ni dice que tui.jsonc queda intacto a secas (H4-04, H4-06)", () => {
  assert.doesNotMatch(lee("README.md"), /confined profile|perfil confinado|`tui\.jsonc` (?:is left untouched|queda intacto)\./);
});

test("el manual de OpenCode es de esta versión, está enlazado y cuenta bien las skills (H4-07)", () => {
  const version = /^## (\d+\.\d+\.\d+)/m.exec(lee("CHANGELOG.md"))[1], total = readdirSync(new URL("../skills", import.meta.url)).filter((nombre) => existsSync(new URL(`../skills/${nombre}/SKILL.md`, import.meta.url))).length, en = { 9: "nine", 10: "ten" }[total], es = { 9: "nueve", 10: "diez" }[total];
  for (const [idioma, cuenta] of [["es", `${es} skills`], ["en", `${en} skills`]]) {
    const rel = `docs/MANUAL_OPENCODE_${idioma}.md`, manual = lee(rel); assert.ok(lee("README.md").includes(`./${rel}`), rel);
    assert.ok(manual.includes(`Lore Plugin ${version}`), rel); assert.ok(manual.includes(cuenta), rel);
    assert.doesNotMatch(manual, /Borrador de publicación|release draft|v2\.5\.\d|ejercido|`exercised`|ocho skills|eight (?:main )?(?:Lore )?skills/, rel);
  }
});

test("el CHANGELOG tiene una sola sección de la 2.6.2 y corrige desde ahí el registro de la 2.6.0 (H4-21)", () => {
  const texto = lee("CHANGELOG.md"); assert.equal((texto.match(/^## 2\.6\.2\b/gm) ?? []).length, 1);
  // La sección de la 2.6.2 se busca por su nombre: desde la 2.6.3 ya no es la primera.
  const actual = texto.split(/^## /m).find((seccion) => /^2\.6\.2\b/.test(seccion)); assert.match(actual, /Corrección al registro de la 2\.6\.0/);
  assert.match(actual, /cerrojo durante toda la lectura, modificación y escritura/); assert.match(actual, /registra las entregas también en OpenCode/);
});
