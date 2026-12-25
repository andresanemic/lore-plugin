// Los lugares con la misma clase de defecto que las alertas #14 a #18, encontrados por la revisión independiente de la 2.6.3.
// Cada arreglo se compara, caso por caso, con la expresión que reemplaza: la conducta no cambia; lo que cambia es el costo.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { coincideComodin, coincideGlob, shellWrites } from "../hooks/shell-words.mjs";
import { sinComentarioToml } from "./doctor-codex.mjs";
import { sinComentarioAlFinal } from "./yaml-frontmatter.mjs";
import { mentions } from "../skills/vespi/core/operation-archive.mjs";

// mulberry32: un generador que no cae en un ciclo corto.
const generador = (semilla) => () => { semilla = (semilla + 0x6d2b79f5) | 0; let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const todas = (letras, hasta) => { const salen = [""]; let nivel = [""]; for (let n = 1; n <= hasta; n += 1) { nivel = nivel.flatMap((b) => letras.map((l) => b + l)); for (const cadena of nivel) salen.push(cadena); } return salen; };
const armada = (azar, piezas, minimo, maximo) => { let texto = ""; for (let k = minimo + Math.floor(azar() * (maximo - minimo + 1)); k > 0; k -= 1) texto += piezas[Math.floor(azar() * piezas.length)]; return texto; };

test("el comodín de git calza lo mismo que la expresión de la 2.6.2", () => {
  const deAntes = (word) => new RegExp(`^${word.replace(/\*+|\?|[.+^${}()|\\[\]]/g, (all) => (all[0] === "*" ? ".*" : all === "?" ? "." : `\\${all}`))}$`);
  let casos = 0;
  for (const patron of todas(["*", "?", "a", "/", "."], 5)) {
    const expresion = deAntes(patron);
    for (const texto of todas(["a", "/", ".", "b"], 5)) { casos += 1; if (coincideComodin(patron, texto) !== expresion.test(texto)) assert.fail(`${JSON.stringify(patron)} contra ${JSON.stringify(texto)}`); }
  }
  assert.ok(casos > 5_000_000, `solo ${casos} casos`);
  // Lo mismo con los cuatro saltos de línea: ni `*` ni `?` los cruzan, y un salto escrito en el patrón sí calza consigo mismo.
  let conSaltos = 0;
  for (const patron of todas(["*", "?", "a", "\n", "\u2028"], 5)) {
    const expresion = deAntes(patron);
    for (const texto of todas(["a", "\n", "\r", "\u2028", "\u2029"], 4)) { conSaltos += 1; if (coincideComodin(patron, texto) !== expresion.test(texto)) assert.fail(`${JSON.stringify(patron)} contra ${JSON.stringify(texto)}`); }
  }
  assert.ok(conSaltos > 3_000_000, `solo ${conSaltos} casos con saltos`);
  for (const [patron, texto, calza] of [["*\n", "\na\n", false], ["*\n", "a\n", true], ["a*", "a\rb", false], ["a?b", "a\u2029b", false], ["A*", "a", false]]) assert.equal(coincideComodin(patron, texto), calza, `${JSON.stringify(patron)} contra ${JSON.stringify(texto)}`);
  const azar = generador(0x1234abcd), vistos = new Set();
  for (let i = 0; i < 40_000; i += 1) {
    const patron = armada(azar, ["*", "?", "a", "b", "/", ".md", "lore", "[", "]", "(", "+", "\\", "$", "^", "{", "|", "\n"], 1, 9);
    if ((patron.match(/\*+/g) ?? []).length > 3) continue;
    const expresion = deAntes(patron), texto = armada(azar, ["a", "b", "/", ".md", "lore", "[", "]", "(", "+", "\\", "$", "^", "{", "|", "\n", "é"], 0, 12);
    vistos.add(`${patron}\u0000${texto}`);
    if (coincideComodin(patron, texto) !== expresion.test(texto)) assert.fail(`${JSON.stringify(patron)} contra ${JSON.stringify(texto)}`);
  }
  assert.ok(vistos.size > 25_000, `el generador repite: ${vistos.size}`);
  // El caso que medía la revisión: ocho comodines contra una ruta que no calza. La expresión tardaba 6.783 ms.
  const antes = performance.now();
  assert.equal(coincideComodin("*a*a*a*a*a*a*a*a*.md", `lore/${"a".repeat(4000)}/principios.txt`), false);
  assert.equal(coincideComodin("*a*a*a*a*a*a*a*a*.md", `lore/${"a".repeat(4000)}/principios.md`), true);
  const tardo = performance.now() - antes;
  assert.ok(tardo < 500, `tardó ${Math.round(tardo)} ms`);
});

test("quitar el comentario del final de una línea da lo mismo que las dos expresiones de la 2.6.2", () => {
  const yamlAntes = (texto) => texto.replace(/[ \t]+#.*$/, ""), tomlAntes = (texto) => texto.replace(/\s+#.*$/, "");
  let casos = 0;
  for (const texto of todas([" ", "\t", "#", "a", "\n"], 8)) {
    casos += 1;
    if (sinComentarioAlFinal(texto) !== yamlAntes(texto)) assert.fail(`yaml: ${JSON.stringify(texto)}`);
    if (sinComentarioToml(texto) !== tomlAntes(texto)) assert.fail(`toml: ${JSON.stringify(texto)}`);
  }
  assert.ok(casos > 480_000, `solo ${casos} casos`);
  const azar = generador(0x0badc0de);
  for (let i = 0; i < 40_000; i += 1) {
    const texto = armada(azar, [" ", "\t", "#", "a", "\n", "\r", "\u2028", "\u00a0", "\"x\"", "  ", "#b"], 0, 24);
    if (sinComentarioAlFinal(texto) !== yamlAntes(texto)) assert.fail(`yaml: ${JSON.stringify(texto)}`);
    if (sinComentarioToml(texto) !== tomlAntes(texto)) assert.fail(`toml: ${JSON.stringify(texto)}`);
  }
  // Una racha larga de blancos seguida de algo que no es `#`: la forma que volvía lentas a las dos expresiones (725 y 641 ms con 40.000).
  const lenta = `clave: valor${" ".repeat(200_000)}x`;
  const antes = performance.now();
  assert.equal(sinComentarioAlFinal(lenta), lenta);
  assert.equal(sinComentarioToml(lenta), lenta);
  assert.ok(performance.now() - antes < 500);
});

test("la tarea se nombra como palabra entera, igual que con la expresión de la 2.6.2", () => {
  const deAntes = (text, id) => new RegExp(`(?<![A-Za-z0-9_])${id}(?![A-Za-z0-9_])`).test(text);
  const azar = generador(0x51ed270b);
  for (let i = 0; i < 60_000; i += 1) {
    const id = `t${1 + Math.floor(azar() * 30)}`, text = armada(azar, ["t1", "t2", "t12", "t3", " ", "_", "-", "a", "9", "\n", "(", ")", "t", "1"], 0, 14);
    if (mentions(text, id) !== deAntes(text, id)) assert.fail(`${JSON.stringify(id)} en ${JSON.stringify(text)}`);
  }
  // Un identificador con forma de expresión ya no se interpreta: se busca tal cual.
  assert.equal(mentions("depende de t1 y de t22", "t."), false);
  assert.equal(mentions("depende de t. y de t22", "t."), true);
  assert.equal(mentions("depende de t1", ""), false);
});

test("el comodín de un trozo de ruta, con clases y sin distinguir mayúsculas, calza lo mismo que la expresión de la 2.6.2", () => {
  // Así armaba `expandGlob` su expresión; si no compilaba, calzaba con todo.
  const deAntes = (part, flags) => {
    const stars = (part.match(/\*+/g) ?? []).length;
    const source = stars > 5 ? ".*" : part.replace(/\[([!^]?)([^\]]+)\]|\*+|\?|[.+^${}()|\\[\]]/g, (all, not, set) => (set ? `[${not ? "^" : ""}${set.replace(/[\\\]]/g, "\\$&")}]` : all[0] === "*" ? ".*" : all === "?" ? "." : `\\${all}`));
    try { return new RegExp(`^${source}$`, flags); } catch { return /^/; }
  };
  let casos = 0;
  for (const part of todas(["*", "?", "a", "[", "]", "b"], 5)) {
    for (const flags of ["", "i"]) {
      const expresion = deAntes(part, flags);
      for (const nombre of todas(["a", "A", "b", "]"], 4)) { casos += 1; if (coincideGlob(part, nombre, flags === "i") !== expresion.test(nombre)) assert.fail(`${JSON.stringify(part)} (${flags || "sin i"}) contra ${JSON.stringify(nombre)}`); }
    }
  }
  assert.ok(casos > 6_000_000, `solo ${casos} casos`);
  // Una clase negada calza con un salto de línea, y `*` no lo cruza: con varios `*` hay que seguir todos los caminos, no solo el último.
  let conClases = 0;
  for (const part of todas(["*", "?", "a", "[!a]", "[ab]", "\n"], 5)) {
    const expresion = deAntes(part, "");
    for (const nombre of todas(["a", "b", "\n", "\u2028"], 4)) { conClases += 1; if (coincideGlob(part, nombre) !== expresion.test(nombre)) assert.fail(`${JSON.stringify(part)} contra ${JSON.stringify(nombre)}`); }
  }
  assert.ok(conClases > 3_000_000, `solo ${conClases} casos con clases y saltos`);
  // Los bordes que una revisión sembró y nadie veía: cinco rachas se comparan, seis calzan con todo lo que no tenga salto de línea;
  // se cuentan rachas y no asteriscos; la clase vacía es literal; las mayúsculas solo se ignoran si se pide.
  for (const [part, nombre, ignora, calza] of [
    ["*[!a]*", "b\n", false, true], ["*a*b*c*d*e", "zzz", false, false], ["*a*b*c*d*e*f", "zzz", false, true], ["*a*b*c*d*e*f", "z\nz", false, false],
    ["*a*b*c*d*e*f", "z\rz", false, false], ["*a*b*c*d*e*f", "z\u2029z", false, false], ["******a", "b", false, false], ["**a**b**c**d**e**f", "zzz", false, true],
    ["[]a", "[]a", false, true], ["[]a", "a", false, false], ["[!]a", "!a", false, true], ["[z-a]", "cualquiera", false, true],
    ["ABC", "abc", true, true], ["ABC", "abc", false, false], ["[a-c]x", "Bx", true, true], ["[a-c]x", "Bx", false, false], ["a?b", "a\nb", false, false], ["a[!x]b", "a\nb", false, true],
  ]) assert.equal(coincideGlob(part, nombre, ignora), calza, `${JSON.stringify(part)} contra ${JSON.stringify(nombre)}${ignora ? " (ignora mayúsculas)" : ""}`);
  const azar = generador(0x00c0ffee), vistos = new Set();
  for (let i = 0; i < 60_000; i += 1) {
    const part = armada(azar, ["*", "*", "?", "a", "B", "[a-c]", "[!a-c]", "[^b]", "[z-a]", "[", "]", "[]", "[\\]", ".md", "é", "É", "ſ", "K", "\n", "-", "(", "$", "\\"], 1, 9);
    // Con cuatro o cinco rachas la expresión de antes puede tardar; se comparan contra nombres cortos, que es donde no tarda.
    const flags = azar() < 0.5 ? "i" : "", expresion = deAntes(part, flags), nombre = armada(azar, ["a", "B", "b", "c", "d", ".md", "é", "É", "s", "S", "k", "K", "\n", "-", "(", "$", "\\", "]", "["], 0, 8);
    vistos.add(`${part}\u0000${flags}\u0000${nombre}`);
    if (coincideGlob(part, nombre, flags === "i") !== expresion.test(nombre)) assert.fail(`${JSON.stringify(part)} (${flags || "sin i"}) contra ${JSON.stringify(nombre)}`);
  }
  assert.ok(vistos.size > 40_000, `el generador repite: ${vistos.size}`);
  // El caso que medía la revisión: cinco comodines contra un nombre de 255 caracteres. La expresión tardaba 57.823 ms.
  const antes = performance.now();
  assert.equal(coincideGlob("*a*a*a*a*b", "a".repeat(255)), false);
  assert.equal(coincideGlob("*a*a*a*a*b", `${"a".repeat(254)}b`), true);
  assert.ok(performance.now() - antes < 500);
});

test("los comodines de un comando llegan a los mismos archivos, y uno rebuscado ya no detiene el hook", () => {
  const root = mkdtempSync(join(tmpdir(), "lore-glob-"));
  try {
    mkdirSync(join(root, "lore"));
    for (const nombre of ["principios.md", "indice.md", "notas.txt", `${"a".repeat(120)}.md`]) writeFileSync(join(root, "lore", nombre), "x\n");
    writeFileSync(join(root, "arriba.md"), "x\n");
    const destinos = (comando) => shellWrites(comando, { cwd: root, posix: true }).targets.map((ruta) => ruta.replace(/\\/g, "/").split("/").slice(-2).join("/").replace(/^lore-glob-[^/]+\//, "raiz/")).sort();
    // Para git, `*` cruza carpetas; para rm, no. Los resultados son los de la 2.6.2, comparados comando por comando al escribir esta prueba.
    assert.deepEqual(destinos("git rm '*.md'"), [`lore/${"a".repeat(120)}.md`, "lore/indice.md", "lore/principios.md", "raiz/arriba.md"]);
    assert.deepEqual(destinos("rm lore/p*.md"), ["lore/principios.md"]);
    assert.deepEqual(destinos("rm lore/[ip]*.md"), ["lore/indice.md", "lore/principios.md"]);
    // Para git los corchetes son literales; fuera de Windows las mayúsculas cuentan.
    assert.deepEqual(destinos("git rm '[ip]*.md'"), []);
    assert.deepEqual(destinos("rm lore/P*.md"), process.platform === "win32" ? ["lore/principios.md"] : []);
    // Variables: cada una aporta sus valores, y se devuelven a lo más dieciséis.
    assert.deepEqual(destinos("a=lore/indice.md; a=lore/notas.txt; rm $a"), ["lore/indice.md", "lore/notas.txt"]);
    const antes = performance.now();
    destinos("rm lore/*a*a*a*a*b");
    destinos("git rm '*a*a*a*a*a*a*a*a*.txt'");
    destinos(`rm lore/${"[".repeat(10_000)}`);
    destinos(`${Array.from({ length: 14 }, (_, k) => `v${k}=a; v${k}=b; v${k}=c; v${k}=d`).join("; ")}; rm ${Array.from({ length: 14 }, (_, k) => `$v${k}`).join("")}`);
    const tardo = performance.now() - antes;
    assert.ok(tardo < 2500, `tardó ${Math.round(tardo)} ms`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("las clases con signos, los corchetes sueltos y las variables dan lo que daba la 2.6.2", () => {
  const root = mkdtempSync(join(tmpdir(), "lore-glob-"));
  try {
    mkdirSync(join(root, "lore"));
    for (const nombre of ["principios.md", "indice.md", "notas.txt", "!raro.md", "^raro.md", "[ip]raro.md", "axb.md", "[x.md"]) writeFileSync(join(root, "lore", nombre), "x\n");
    const enOrden = (comando) => shellWrites(comando, { cwd: root, posix: true }).targets.map((ruta) => ruta.replace(/\\/g, "/").split("/").slice(-2).join("/").replace(/^lore-glob-[^/]+\//, "raiz/"));
    const destinos = (comando) => enOrden(comando).sort();
    // Los resultados son los de la 2.6.2, obtenidos corriendo estos mismos comandos contra su `hooks/` al escribir la prueba.
    assert.deepEqual(destinos("rm lore/[!p]*.md"), ["lore/!raro.md", "lore/[ip]raro.md", "lore/[x.md", "lore/^raro.md", "lore/axb.md", "lore/indice.md"]);
    assert.deepEqual(destinos("rm lore/[!]*.md"), ["lore/!raro.md"]);
    assert.deepEqual(destinos("rm lore/[^]*.md"), ["lore/!raro.md", "lore/[ip]raro.md", "lore/[x.md", "lore/^raro.md", "lore/axb.md", "lore/indice.md", "lore/principios.md"]);
    assert.deepEqual(destinos("rm lore/[!!]*.md"), ["lore/[ip]raro.md", "lore/[x.md", "lore/^raro.md", "lore/axb.md", "lore/indice.md", "lore/principios.md"]);
    assert.deepEqual(destinos("rm lore/[x?md"), ["lore/[x.md"]);
    assert.deepEqual(destinos("rm lore/[*.md"), ["lore/[ip]raro.md", "lore/[x.md"]);
    // Para git los corchetes son literales: solo calza el archivo que los lleva en el nombre.
    assert.deepEqual(destinos("git rm '*[ip]*.md'"), ["lore/[ip]raro.md"]);
    // Variables: el orden de lo devuelto, las dos formas de nombrarlas, el uso repetido y el tope de dieciséis.
    assert.deepEqual(enOrden("a=lore/indice.md; a=lore/notas.txt; rm ${a} $a"), ["lore/indice.md", "lore/notas.txt"]);
    assert.deepEqual(enOrden("a=uno; a=dos; b=x; b=y; rm $a$b ${b}${a}"), ["raiz/unox", "raiz/unoy", "raiz/dosx", "raiz/dosy", "raiz/xuno", "raiz/yuno", "raiz/xdos", "raiz/ydos"]);
    assert.deepEqual(enOrden("a=uno; a=dos; rm $a-$a.md"), ["raiz/uno-uno.md", "raiz/dos-dos.md"]);
    assert.deepEqual(enOrden("a=1; a=2; a=3; a=4; b=1; b=2; b=3; b=4; c=1; c=2; c=3; c=4; rm $a$b$c"),
      ["111", "112", "113", "114", "121", "122", "123", "124", "131", "132", "133", "134", "141", "142", "143", "144"].map((n) => `raiz/${n}`));
    // Un patrón enorme contra una carpeta con muchos archivos: se parte una vez, y el que pide más caracteres de los que el nombre tiene se descarta.
    for (let k = 0; k < 300; k += 1) writeFileSync(join(root, "lore", `archivo-${k}.md`), "x\n");
    const antes = performance.now();
    destinos(`git rm '*${"a".repeat(32_000)}'`);
    destinos(`rm lore/${"?".repeat(32_000)}`);
    destinos(`rm lore/${"[".repeat(10_000)}`);
    const tardo = performance.now() - antes;
    assert.ok(tardo < 2000, `tardó ${Math.round(tardo)} ms`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
