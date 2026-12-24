// Todo cambio en la prosa de una skill dice qué falló antes y qué pasa ahora (fila H4-13).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bytesDe, enLa261, prosaDeSkills, textoDe } from "./prosa-de-skills.mjs";

const registro = readFileSync(new URL("./writing-skills-2.6.2/README.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const seccionDe = (rel) => registro.split(/^(?=## )/m).find((cada) => cada.startsWith(`## ${rel}\n`));

test("la prosa de skills que cambió desde la v2.6.1 tiene su sección, con rojo, verde y sus bytes", () => {
  const cambiadas = prosaDeSkills().filter((rel) => enLa261(rel) !== textoDe(rel));
  assert.ok(cambiadas.length > 0, "el caso: algo cambió");
  for (const rel of cambiadas) {
    const seccion = seccionDe(rel);
    assert.ok(seccion, `${rel}: cambió y no tiene sección`);
    assert.match(seccion, /^### Rojo/m, rel); assert.match(seccion, /^### Verde/m, rel);
    assert.ok(seccion.includes(`${bytesDe(rel)} bytes`), `${rel}: la cifra de después no es ${bytesDe(rel)}`);
  }
});
