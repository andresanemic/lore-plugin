import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DELEGATION_FORMS } from "../hooks/delegation-guard.mjs";
import { SHELL_WRITE_FORMS } from "../hooks/shell-words.mjs";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const mitades = { en: readme.slice(0, readme.indexOf("### Qué guardia corre en cada host")), es: readme.slice(readme.indexOf("### Qué guardia corre en cada host")) };

test("el README nombra cada forma que la puerta cubre y cada una que no, en la lista que le toca y en los dos idiomas", () => {
  for (const [idioma, corte, abre] of [["en", "It does not look at:", "It looks at:"], ["es", "No mira:", "Mira:"]]) {
    const texto = mitades[idioma].slice(mitades[idioma].lastIndexOf(abre)), medio = texto.indexOf(corte); assert.ok(medio > 0, idioma);
    const fin = texto.indexOf("\n**", medio);
    for (const forma of DELEGATION_FORMS) { const lista = forma.covered ? texto.slice(0, medio) : texto.slice(medio, fin); assert.ok(lista.includes(`- ${forma[idioma]}.\n`), `${forma.id} (${idioma})`); }
    assert.equal(texto.slice(0, fin).match(/^- /gm).length, DELEGATION_FORMS.length, "no nombra formas que el código no tiene");
    for (const forma of SHELL_WRITE_FORMS) assert.ok(texto.slice(fin).includes(forma[idioma]), `${forma.id} (${idioma})`);
  }
});
test("el README no conserva lo que dejó de ser cierto", () => {
  assert.doesNotMatch(readme, /writes down file edits outside it and lets them through|anota las ediciones de archivos que caen fuera y las deja pasar/);
  assert.doesNotMatch(readme, /a small record of the Lore last accepted|un registro pequeño del último Lore aceptado/);
  assert.doesNotMatch(readme, /does not see what a shell command writes|No ve lo que escribe un comando de shell/);
});
