// Todo lo que un archivo alcanza por importaciones relativas, estáticas o dinámicas con ruta literal.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'`])(\.{1,2}\/[^"'`$]+)\1/g;
// Una sola pasada es lo correcto: en JavaScript un comentario de bloque termina en el primer `*/` y no se anida. Repetirla borraría código.
const sinComentarios = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Rutas relativas a `raiz`, con barras y ordenadas. Incluye la entrada; un destino que no existe también se devuelve. */
export function cierreDeImports(entrada, { raiz }) {
  const vistos = new Set();
  const porMirar = [resolve(raiz, entrada)];
  while (porMirar.length) {
    const archivo = porMirar.pop();
    if (vistos.has(archivo)) continue;
    vistos.add(archivo);
    if (!existsSync(archivo) || !/\.(?:mjs|js)$/.test(archivo)) continue;
    for (const [, , destino] of sinComentarios(readFileSync(archivo, "utf8")).matchAll(IMPORT)) porMirar.push(join(dirname(archivo), destino));
  }
  return [...vistos].map((archivo) => relative(raiz, archivo).replaceAll("\\", "/")).sort();
}
