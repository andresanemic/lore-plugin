// 2.6.2, criterio A-13 — el texto de `vespi` dice qué hacer tras compactar y el archivo no crece.
//
// `skills/vespi/SKILL.md` pesa 16.621 bytes en v2.6.1 y ese es su techo: lo que se agrega se compensa. La conducta tras compactar
// no puede depender del hook, así que el texto de la skill la dice por su cuenta: qué se lee (la hoja de la operación, el criterio
// que el aviso nombra y el plan, sin releer el resto), que la operación que el aviso nombra es la última que la sesión modificó y no necesariamente
// la que se sirve (enmienda 3 de la spec, punto 6), y que el paso en curso de la hoja se actualiza en cada punto de control.
// Además deja de afirmar que el estado de la operación vive en `FASES.md` como único lugar (fila H2-20): nombra el archivo real.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { OPERATIONS_FILE } from "../skills/vespi/core/operation-state.mjs";

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TECHO_V261 = 16621;
const bytes = readFileSync(join(KIT, "skills", "vespi", "SKILL.md"));
const texto = bytes.toString("utf8");
// El párrafo que empieza con «After compaction»: lo que sigue se comprueba dentro de él, no en cualquier parte del archivo.
const parrafo = texto.split(/\r?\n\r?\n/).find((cada) => /^\*\*After compaction/.test(cada)) ?? "";

test("A-13: vespi/SKILL.md no pesa más que en v2.6.1", () => {
  assert.ok(bytes.length <= TECHO_V261, `skills/vespi/SKILL.md pesa ${bytes.length} bytes; su techo son ${TECHO_V261}`);
});

test("A-13: la skill dice qué leer tras compactar: la hoja, el criterio que el aviso nombra y el plan, sin releer el resto", () => {
  assert.notEqual(parrafo, "", "hay un párrafo que empieza con «**After compaction»");
  assert.match(parrafo, /before deciding/, "antes de decidir");
  assert.match(parrafo, /read the operation sheet/, "dice qué leer: la hoja");
  assert.match(parrafo, /`HOJA-<op>\.md`/, "con el nombre con que está en el disco");
  assert.match(parrafo, /criterion sections the reopen notice names/, "y el criterio que el aviso nombra");
  assert.match(parrafo, /and the plan; reread nothing else/, "el plan, que el aviso también manda abrir, y no el resto");
});

test("enmienda 3, punto 6: la skill dice que el aviso nombra la última operación que la sesión modificó, no necesariamente la que sirves", () => {
  assert.match(parrafo, /names the operation this session last changed or declared, not necessarily the one you serve/);
  assert.match(parrafo, /a helper launched without a kit commission can move it/, "y por qué puede no serlo");
  assert.match(parrafo, /run `operation current --id <op>` and take the sheet, criterion and plan of your own/, "y qué hacer entonces: también el criterio y el plan, no solo la hoja");
  assert.match(texto, /a violation already on record survives every clean answer that follows/, "la regla general sobre violaciones sigue escrita, no solo la del trabajo fuera del área");
});

test("A-13: la skill dice actualizar el paso en curso de la hoja en cada punto de control", () => {
  assert.match(parrafo, /[Aa]t each checkpoint,? update the sheet's step in progress \(`pasoEnCurso`\)/);
  assert.match(parrafo, /`sheet --root <dir> --id <op>/, "con el comando que la escribe");
});

test("fila H2-20: la skill nombra el archivo real del estado y ya no dice que FASES.md es el único lugar", () => {
  assert.match(texto, new RegExp(`one block per operation in \`${OPERATIONS_FILE.replace(".", "\\.")}\` beside \`FASES\\.md\``));
  assert.match(texto, /until `operation migrate`/, "y dónde está antes de migrar");
  assert.doesNotMatch(texto, /so there is one place to look/);
  assert.doesNotMatch(texto, /delimited block inside that same `FASES\.md`/);
  assert.doesNotMatch(texto, /State is one block in the `## Operaciones` section of `FASES\.md`/);
  // Las obligaciones que vivían en esas dos frases siguen.
  assert.match(texto, /Project state and operation state stay apart/);
  assert.match(texto, /resuming still requires reconciliation of changed authority, evidence and effects\./);
  assert.match(texto, /The receipt carries the path written at that checkpoint; the host and coordinator must reread and compare it before relying on it later\./);
});
