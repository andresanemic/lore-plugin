// Los criterios de una tarea, cada uno con su identificador, y lo que la entrega respondió a cada uno. Aquí se comprueba que haya
// respuesta, no que sea cierta: eso lo juzga quien verifica.
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const texto = (value) => typeof value === "string" && value.trim() !== "";
const escapado = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Lista de textos o de `{ id, text }`. A quien no trae identificador le toca c1, c2… según su lugar. Undefined si no viene. */
export function declaredCriteria(criteria) {
  if (criteria === undefined || criteria === null) return undefined;
  if (!Array.isArray(criteria) || criteria.length === 0) throw new Error("criteria must be a non-empty list of texts or { id, text }");
  const vistos = new Set();
  return criteria.map((item, i) => {
    const { id = `c${i + 1}`, text } = typeof item === "string" ? { text: item } : item ?? {};
    if (typeof id !== "string" || !ID.test(id)) throw new Error(`criterion id ${JSON.stringify(id)} must start with a letter and use only letters, digits, - or _`);
    if (!texto(text) || /[\r\n]/.test(text.trim())) throw new Error(`criterion ${id} needs its text in one line`);
    if (vistos.has(id.toLowerCase())) throw new Error(`duplicate criterion id: ${id}`);
    vistos.add(id.toLowerCase());
    return { id, text: text.trim() };
  });
}

// Una línea que empieza por el identificador y dos puntos, con la marca de lista, título o negrita que traiga.
const plano = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// Lo que se escribe para llenar el hueco. «No aplica» sí es una respuesta: la juzga quien verifica.
const RELLENO = new Set(["pendiente", "por hacer", "por completar", "todo", "tbd", "pending", "answer", "respuesta", "your answer", "tu respuesta"]);
// Repetir el texto de un criterio no lo responde, ni responde a otro.
const vale = (dato, textos) => { const dicho = plano(dato); return dicho !== "" && !RELLENO.has(dicho) && !textos.has(dicho); };
const respuestaEn = (contenido, { id }, textos, ids) => {
  const linea = new RegExp(`^[ \\t>]*(?:[-*+][ \\t]+(?:\\[[ xX]\\][ \\t]+)?|\\d+[.)][ \\t]+|#+[ \\t]+)?[*_\`]*${escapado(id)}[*_\`]*[ \\t]*:[*_\`]*[ \\t]*(.*)$`, "gim");
  for (const [, resto] of contenido.matchAll(linea)) if (vale(resto, textos)) return resto.trim();
  // También en una fila de tabla, o debajo del identificador cuando su línea no trae más que él o el texto del criterio.
  const lineas = contenido.split(/\r?\n/), nombra = (item, cual) => new RegExp(`^[ \\t>]*(?:[-*+][ \\t]+|\\d+[.)][ \\t]+|#+[ \\t]+)?[*_\`]*${escapado(cual)}[*_\`]*[ \\t]*(?:[:.][*_\`]*[ \\t]*(.*))?$`, "i").exec(item);
  for (const [i, item] of lineas.entries()) {
    const celdas = /^[ \t>]*\|/.test(item) ? item.split("|").map((celda) => celda.trim()).filter(Boolean) : [];
    if (plano(celdas[0] ?? "") === plano(id)) { const dada = celdas.slice(1).filter((celda) => vale(celda, textos)); if (dada.length) return dada.join(" · "); }
    const sola = nombra(item, id);
    if (!sola || sola[1] !== undefined && sola[1].trim() !== "" && !textos.has(plano(sola[1]))) continue;
    const debajo = lineas.slice(i + 1).find((otra) => otra.trim() !== "");
    if (debajo !== undefined && !/^[ \t]*(?:#|\|)/.test(debajo) && !ids.some((cual) => nombra(debajo, cual)) && vale(debajo, textos)) return debajo.trim();
  }
  return null;
};

// Quita los comentarios HTML como los lee un navegador: cada uno va de «<!--» al primer «-->» que le sigue, y lo que queda fuera se ve.
// Da exactamente lo mismo que `texto.replace(/<!--[\s\S]*?-->/g, "")`, en un recorrido y sin expresión regular. Lo que los restos de dos
// comentarios armen entre sí no se vuelve a quitar: en la página eso es texto a la vista, y el resultado no se usa como HTML.
export function sinComentarios(texto) {
  const entero = String(texto);
  let salida = "", desde = 0;
  for (;;) {
    const abre = entero.indexOf("<!--", desde);
    const cierra = abre < 0 ? -1 : entero.indexOf("-->", abre + 4);
    if (cierra < 0) return salida + entero.slice(desde);
    salida += entero.slice(desde, abre);
    desde = cierra + 3;
  }
}

/** Qué respondió la entrega a cada criterio. Lo que trae `answers` lo declara quien coordina, para una entrega que no es prosa. */
export function criteriaAnswers(criteria, { content = "", answers = null } = {}) {
  if (answers !== null && (typeof answers !== "object" || Array.isArray(answers))) throw new Error("answers must be an object: criterion id to its answer");
  const ajenos = Object.keys(answers ?? {}).filter((id) => !criteria.some((item) => item.id === id));
  if (ajenos.length > 0) throw new Error(`answers names ${ajenos.join(", ")}, which this task does not have; it has: ${criteria.map(({ id }) => id).join(", ") || "none"}`);
  const visible = sinComentarios(content.replace(/^\uFEFF/, "")), textos = new Set(criteria.map(({ text }) => plano(text)));
  const dadas = criteria.map(({ id, text }) => {
    const propia = respuestaEn(visible, { id }, textos, criteria.map((item) => item.id));
    if (propia !== null) return { id, answer: propia, source: "delivery" };
    return texto(answers?.[id]) ? { id, answer: answers[id].trim(), source: "coordinator" } : { id, text, answer: null };
  });
  return { answered: dadas.filter(({ answer }) => answer !== null), missing: dadas.filter(({ answer }) => answer === null).map(({ id, text }) => ({ id, text })) };
}

/** Los criterios que un encargo escrito a mano no trae, cada uno con su identificador seguido de su texto. */
export function criteriaNotIn(content, criteria) {
  const escrito = ` ${plano(content)} `;
  return (criteria ?? []).filter(({ id, text }) => !escrito.includes(` ${plano(`${id}: ${text}`)} `));
}

/** Archivos o carpetas que la tarea puede escribir, relativos a la raíz de la operación o absolutos. Undefined si no viene. */
export function declaredWritablePaths(paths) {
  if (paths === undefined || paths === null) return undefined;
  if (!Array.isArray(paths) || paths.length === 0 || !paths.every(texto)) throw new Error("writable_paths must be a non-empty list of files or folders");
  const conComodin = paths.find((path) => /[*?\r\n]/.test(path));
  if (conComodin !== undefined) throw new Error(`writable_paths takes files or folders, not patterns: ${JSON.stringify(conComodin)}`);
  // Aquí nadie expande la ruta como lo haría una terminal: quedaría una carpeta que se llama así.
  const sinExpandir = paths.find((path) => /^~|\$|%\w+%/.test(path.trim()));
  if (sinExpandir !== undefined) throw new Error(`writable_paths takes the real path, not ${JSON.stringify(sinExpandir)}: ~ and variables are not expanded`);
  const varias = paths.find((path) => path.includes(","));
  if (varias !== undefined) throw new Error(`writable_paths takes one path per element: ${JSON.stringify(varias)}`);
  return [...new Set(paths.map((path) => path.trim()))];
}
