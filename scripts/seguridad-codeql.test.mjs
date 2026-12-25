// Las cinco alertas de CodeQL abiertas sobre la 2.6.2 (#14 a #18), cada una con la conducta que la corrección tiene que conservar.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { seleccionaSeccion } from "../skills/save-to-lore/scripts/save-to-lore.mjs";
import { archivedOperation } from "../skills/vespi/core/operation-state.mjs";
import { criteriaAnswers, sinComentarios } from "../skills/vespi/core/task-criteria.mjs";

const UNO = [{ id: "c1", text: "dice cuántos casos hay" }];

test("#14: quitar los comentarios HTML da lo mismo que en la 2.6.2, sin expresión regular y en tiempo lineal", () => {
  // Lo que hacía la 2.6.2 con `replace` y esta misma expresión, escrito con `split` y `join`: da el mismo texto, y el analizador de
  // código no lo toma por un filtro incompleto, que aquí sería una alerta sobre la propia prueba.
  const deAntes = (texto) => texto.split(/<!--[\s\S]*?-->/).join("");
  // Todas las cadenas de hasta ocho caracteres sobre las letras con que se arma un comentario: 488.280 casos.
  const letras = ["<", "!", "-", ">", "a"];
  let cadenas = [""], total = 0;
  for (let largo = 1; largo <= 8; largo += 1) {
    cadenas = cadenas.flatMap((base) => letras.map((letra) => base + letra));
    for (const texto of cadenas) { total += 1; if (sinComentarios(texto) !== deAntes(texto)) assert.fail(`distinto en ${JSON.stringify(texto)}`); }
  }
  assert.equal(total, 488_280);
  // Y cadenas largas armadas con trozos, con un generador que no se repite (mulberry32): se comprueba que salen distintas.
  let estado = 0x9e3779b9;
  const azar = () => { estado = (estado + 0x6d2b79f5) | 0; let t = Math.imul(estado ^ (estado >>> 15), 1 | estado); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const piezas = ["<", "!", "-", "-", ">", "a", "\n", "<!--", "-->", "<!-", "->", "--!>", "\r\n", "𝒶"], vistas = new Set();
  for (let i = 0; i < 60_000; i += 1) {
    let texto = "";
    for (let k = 15 + Math.floor(azar() * 66); k > 0; k -= 1) texto += piezas[Math.floor(azar() * piezas.length)];
    vistas.add(texto);
    if (sinComentarios(texto) !== deAntes(texto)) assert.fail(`distinto en ${JSON.stringify(texto)}`);
  }
  assert.ok(vistas.size > 59_000, `el generador repite: ${vistas.size} cadenas distintas de 60.000`);
  // Las formas que una revisión encontró distintas con un arreglo anterior, y los bordes.
  for (const texto of ["<!-<!---->-<!---->", "<!-<!-- x -->-<!-- z -->\nc1\n-->", "<!-<!-- x -->- a <!-->\nc1\n-->", "<!-<!-- x -->- a <!--->\nc1\n-->", "a <!-- sin cerrar", "<!-->", "<!--->", "<!---->", "", "-->"]) {
    assert.equal(sinComentarios(texto), deAntes(texto), JSON.stringify(texto));
  }
  // Un megabyte en cada forma que podría costar caro. Aquí no se compara con la expresión de la 2.6.2 porque ella misma tarda decenas de
  // segundos con miles de aperturas sin cierre (medido: 43.657 ms con 1.040.000 caracteres); el resultado esperado se escribe a mano.
  const n = 120_000;
  for (const [nombre, texto, esperado] of [
    ["anidación", `${"<!-".repeat(n)}<!-- x -->${"-->".repeat(n)}`, `${"<!-".repeat(n)}${"-->".repeat(n)}`],
    ["aperturas sin cierre", "<!--".repeat(260_000), "<!--".repeat(260_000)],
    ["cierres sin apertura", "-->".repeat(340_000), "-->".repeat(340_000)],
    ["comentarios seguidos", "<!-- x -->".repeat(100_000), ""],
  ]) {
    const antes = performance.now();
    const queda = sinComentarios(texto);
    const tardo = performance.now() - antes;
    assert.equal(queda === esperado, true, nombre);
    assert.ok(tardo < 1000, `${nombre}: tardó ${Math.round(tardo)} ms con ${texto.length} caracteres`);
  }
});

test("#14: una respuesta cuenta si se ve en la página, y no cuenta si queda dentro de un comentario", () => {
  const cuenta = (content) => criteriaAnswers(UNO, { content }).answered.length === 1;
  assert.equal(cuenta("c1: son cuatro casos\n"), true);
  assert.equal(cuenta("<!--\nc1: son cuatro casos\n-->\n"), false);
  assert.equal(cuenta("<!-- nota -->\nc1: son cuatro casos\n"), true);
  // El comentario termina en el primer «-->»: lo que viene después se ve en la página, y cuenta. Es lo que hacía la 2.6.2.
  assert.equal(cuenta("<!-<!-- x -->-\nc1: son cuatro casos\n-->\n"), true);
  // Y lo que queda dentro de un comentario que los restos del anterior no cierran sigue sin contar.
  assert.equal(cuenta("<!-<!-- x -->- a <!-->\nc1: son cuatro casos\n-->\n"), false);
});

// Esta prueba no distingue la rama de la 2.6.2: allá `limpio` ya juntaba los espacios antes de buscar la marca, así que no había lentitud
// que corregir, solo una expresión que el analizador marca. Lo que cuida es que esa protección siga: si `limpio` deja de juntarlos, falla.
test("#16 a #18: los espacios se reducen antes de buscar la marca, y un título con miles de ellos encuentra su sección sin demora", () => {
  const texto = "## El pan de ayer se dice — `confirmed`\n\nCuerpo.\n";
  assert.equal(seleccionaSeccion(texto, "El pan de ayer se dice").ok, true);
  // La forma lenta para la expresión de antes es una racha de espacios seguida de algo que no es un separador.
  for (const relleno of [`${" ".repeat(60_000)}x`, `${" ".repeat(30_000)}x${" ".repeat(30_000)}y`, " —".repeat(30_000), " (".repeat(30_000)]) {
    const antes = performance.now();
    seleccionaSeccion(texto, `El pan de ayer se dice${relleno}`);
    seleccionaSeccion(`## El pan${relleno} — \`confirmed\`\n\nCuerpo.\n`, "El pan");
    const tardo = performance.now() - antes;
    assert.ok(tardo < 500, `tardó ${Math.round(tardo)} ms con ${relleno.length} caracteres de relleno`);
  }
  // Las rachas de espacios no cambian qué sección es: se reducen antes de buscar la marca.
  assert.equal(seleccionaSeccion(`## El   pan    de ayer   —   \`confirmed\`\n\nCuerpo.\n`, "El pan de ayer").ok, true);
  assert.equal(seleccionaSeccion(texto, "El   pan de   ayer se dice").ok, true);
  // Las formas de marca que ya se aceptaban siguen aceptándose.
  for (const titulo of ["A · `conjecture`", "A — `conjecture` (n=1)", "A (`confirmed`)", "A - `confirmed`, 2026-10-01", "A   —   `conjecture`"]) {
    assert.equal(seleccionaSeccion(`## ${titulo}\n\nCuerpo.\n`, "A").ok, true, titulo);
  }
});

test("#15: la operación archivada se busca por su identificador exacto, sin armar una expresión con él", () => {
  const root = mkdtempSync(join(tmpdir(), "lore-seg-"));
  try {
    const sha = "a".repeat(64);
    const linea = `- op-abc-0 — cerrada — archivo FASES-archivo/op-abc-0.md — sha256 ${sha}\n- op-abc-00 — cancelada — archivo FASES-archivo/otra.md — sha256 ${"b".repeat(64)}\n`;
    writeFileSync(join(root, "FASES.md"), `# Estado\n\n${linea}`);
    writeFileSync(join(root, "OPERACIONES.md"), `# Operaciones\n\n${linea}`);
    assert.deepEqual(archivedOperation(root, "op-abc-0"), { state: "cerrada", file: "FASES-archivo/op-abc-0.md", sha256: sha });
    assert.equal(archivedOperation(root, "op-abc-00").state, "cancelada");
    assert.equal(archivedOperation(root, "op-abc"), null, "un prefijo no es la operación");
    // Lo que no tiene forma de identificador no llega a buscarse.
    for (const raro of ["op-abc-0 — (cerrada|cancelada)", "op-.*", "op-abc-0\n- op-x", ".*"]) {
      assert.throws(() => archivedOperation(root, raro), /invalid operation id/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
