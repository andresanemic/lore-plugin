// Lo que los tres doctores comparten: la entrada local, que es una copia aparte del plugin y se queda atrás cuando
// el gestor del host actualiza solo el plugin, y la línea final con el código de salida.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cierreDeImports } from "./cierre-de-imports.mjs";
import { anterior } from "./copia-completa.mjs";
import { LOCAL_CHAIN, localEntryPaths } from "./installer.mjs";

export { anterior };

const lee = (ruta) => { try { const { version } = JSON.parse(readFileSync(ruta, "utf8")); return typeof version === "string" ? version : null; } catch { return null; } };

/** La copia de `~/.lore-plugin/entry/<host>/`, con su versión; `null` si no está. */
export function entradaLocal({ home, host }) {
  const ruta = resolve(dirname(localEntryPaths({ home })[host]), "..");
  return { ruta, version: lee(join(ruta, "package.json")) };
}

/** Lo que a la entrada le falta para correr: su lista, si es de la versión de este kit; si no, lo que sus archivos importan. */
function faltaEnLaEntrada({ ruta, version }) {
  const propia = lee(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"));
  const lista = version === propia ? LOCAL_CHAIN : cierreDeImports("scripts/lore-cli.mjs", { raiz: ruta });
  return lista.filter((rel) => !existsSync(join(ruta, ...rel.split("/"))));
}

export const ordenDeEntrada = ({ host, raizDelPlugin, soloEntrada = true }) =>
  `node "${join(raizDelPlugin, "scripts", "lore-plugin.mjs").replaceAll("\\", "/")}" install --target ${host}${soloEntrada ? " --entry-only" : ""}`;

/** Las líneas sobre la entrada local; anota en `hallazgos` si falta o si quedó en otra versión que el plugin. */
export function informeDeEntrada({ host, entrada, version, raizDelPlugin, hallazgos }) {
  // Sin plugin que comparar no hay versión a la que llevarla: se arregla primero lo otro.
  if (!version || !raizDelPlugin) return [`Entrada local ${entrada.version ?? "ausente"} (${entrada.ruta}); sin la versión del plugin no se puede comparar.`];
  const falta = entrada.version === version ? faltaEnLaEntrada(entrada) : [];
  if (entrada.version === version && !falta.length) return [`Entrada local ${entrada.version}, igual que el plugin (${entrada.ruta}).`];
  if (falta.length) hallazgos.ausente.push(...falta.map((rel) => `${rel} de la entrada local`));
  else hallazgos[entrada.version ? "desfasado" : "ausente"].push("la entrada local");
  // Si el kit que tiene la orden es otra versión que la instalada, renovar solo la entrada la dejaría otra vez distinta.
  const kit = lee(join(raizDelPlugin, "package.json"));
  // Un kit más viejo que lo instalado igualaría las dos copias llevando el plugin hacia atrás.
  if (kit !== null && anterior(kit, version)) return [`Entrada local ${entrada.version ?? "ausente"}, plugin ${version} (${entrada.ruta}). Este kit es ${kit}, anterior al plugin: para igualarlas sin bajar de versión, corre este mismo diagnóstico desde el kit ${version} o posterior.`];
  const soloEntrada = kit === version;
  if (falta.length) return [`Entrada local ${entrada.version}, incompleta (${entrada.ruta}). Para reponerla: ${ordenDeEntrada({ host, raizDelPlugin, soloEntrada })}`];
  return [`Entrada local ${entrada.version ?? "ausente"}, plugin ${version} (${entrada.ruta}). Para igualarlas: ${ordenDeEntrada({ host, raizDelPlugin, soloEntrada })}`];
}

/** Lo ausente pesa más que lo desfasado, y lo desfasado más que lo que no se pudo mirar. */
export function resultado(hallazgos, { contenido = false } = {}) {
  const motivo = ["ausente", "desfasado", "duplicado", "no comprobable"].find((clave) => hallazgos[clave]?.length) ?? null;
  return { ok: motivo === null, motivo, linea: motivo ? `Resultado: ${motivo}: ${hallazgos[motivo].join(", ")}.` : `Resultado: completo en disco${contenido ? ", con el contenido que dejó la instalación" : "; el contenido de cada archivo no se comprueba"}.` };
}
