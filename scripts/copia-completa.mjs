// Dónde está la copia completa del kit en cada host. La entrada local trae solo una parte, y para lo demás corre el
// `lore-plugin.mjs` de esa copia. Solo importa piezas de Node: viaja en la cadena local.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Los subcomandos que la entrada local no hace por sí misma. */
export const DELEGADOS = ["install", "doctor", "statusline", "crystallize", "vigilante", "fases", "operation", "opencode-permissions", "opencode-sandbox"];
/** Código de salida cuando no hay copia completa: ni el 2 de «comando desconocido» ni el 1 de una falla del comando. */
export const SIN_COPIA = 3;
/** OpenCode no guarda el paquete: solo sus skills y su plugin. La copia completa la deja el instalador aquí. */
export const opencodeKitRoot = (home) => join(home, ".lore-plugin", "kit", "opencode");

const enCache = (codexHome) => join(resolve(codexHome), "plugins", "cache");
const carpetas = (ruta) => { try { return readdirSync(ruta, { withFileTypes: true }).filter((entrada) => entrada.isDirectory()).map((entrada) => entrada.name).sort(); } catch { return []; } };
const versionDe = (raiz) => { try { return JSON.parse(readFileSync(join(raiz, "package.json"), "utf8")).version; } catch { return undefined; } };

/** `a` es una versión anterior a `b`. Una RC va antes que su versión final. */
export function anterior(a, b) {
  const partes = (version) => { const [numero, previa = null] = version.split(/-(.*)/s); return [...[0, 1, 2].map((at) => Number.parseInt(numero.split(".")[at] ?? "0", 10) || 0), previa]; };
  const [x, y] = [partes(a), partes(b)], at = [0, 1, 2].find((i) => x[i] !== y[i]);
  if (at !== undefined) return x[at] < y[at];
  return x[3] !== y[3] && (y[3] === null || x[3] !== null && x[3].localeCompare(y[3], "en", { numeric: true }) < 0);
}
const porVersion = (a, b) => anterior(a.version, b.version) ? -1 : anterior(b.version, a.version) ? 1 : 0;

/** Las copias de Lore que Codex guarda, una por marketplace y versión. El instalador usa `personal`; el README, `lore-plugin`. */
export function codexInstalledCopies({ home = homedir(), codexHome = process.env.CODEX_HOME || join(home, ".codex") } = {}) {
  const cache = enCache(codexHome);
  return carpetas(cache).flatMap((marketplace) => carpetas(join(cache, marketplace, "lore"))
    .map((version) => ({ marketplace, version, root: join(cache, marketplace, "lore", version) })).filter((copia) => versionDe(copia.root) === copia.version));
}

/** De qué marketplace salió una copia, por la carpeta donde Codex la guarda; fuera de esa carpeta, la del instalador. */
export function marketplaceDe(pluginRoot, { codexHome = process.env.CODEX_HOME || join(homedir(), ".codex") } = {}) {
  const partes = relative(enCache(codexHome), resolve(pluginRoot)).split(/[\\/]/);
  return partes.length === 3 && partes[1] === "lore" && partes[0] !== ".." ? partes[0] : "personal";
}

export function codexCachedPluginRoot({ home = homedir(), codexHome = process.env.CODEX_HOME || join(home, ".codex"), sourceRoot = join(home, ".agents", "plugins", "plugins", "lore") } = {}) {
  const version = versionDe(sourceRoot);
  const copias = codexInstalledCopies({ home, codexHome });
  if (version === undefined) {
    if (copias.length) return masNueva(copias).root;
    throw new Error(`Lore ausente en Codex: ninguna copia en su caché. Instálalo con codex plugin marketplace add andresanemic/lore-plugin y codex plugin add lore@lore-plugin, o con node "${join(dirname(fileURLToPath(import.meta.url)), "lore-plugin.mjs").replaceAll("\\", "/")}" install --target codex.`);
  }
  if (typeof version !== "string" || !/^\d[0-9A-Za-z.+-]*$/.test(version)) {
    throw new Error("Versión fuente de Lore inválida; reinstala el plugin en Codex.");
  }
  const root = join(enCache(codexHome), "personal", "lore", version);
  if (copias.some((copia) => copia.root === root)) return root;
  const deOtro = copias.filter((copia) => copia.marketplace !== "personal");
  if (deOtro.length) return masNueva(deOtro).root;
  throw new Error(`Caché de Lore ${version} ausente o inconsistente en ${root}; ejecuta codex plugin add lore@personal.`);
}

const masNueva = (copias) => copias.toSorted(porVersion).at(-1);

const intenta = (f) => { try { return [f()].flat(); } catch { return []; } };
const claudeManifest = (home) => join(home, ".claude", "plugins", "installed_plugins.json");
/** Las raíces donde cada host guarda el paquete entero, la preferida primero. */
const raices = {
  claude: (home) => {
    const entradas = intenta(() => JSON.parse(readFileSync(claudeManifest(home), "utf8")).plugins["lore@lore-plugin"]);
    return entradas.filter((e) => typeof e?.installPath === "string").map((e) => ({ version: String(versionDe(e.installPath) ?? ""), root: e.installPath }))
      .toSorted((a, b) => porVersion(b, a)).map((e) => e.root);
  },
  codex: (home) => [...intenta(() => codexCachedPluginRoot({ home })), join(home, ".agents", "plugins", "plugins", "lore")],
  opencode: (home) => [opencodeKitRoot(home)],
};
const enScripts = (root) => join(root, "scripts", "lore-plugin.mjs");

/** Las rutas donde puede estar, en orden. Lo que está junto a la entrada va primero: es el clon, o la copia de Codex. */
export const dondeBusca = ({ home = homedir(), host, desde }) => [
  ...(desde ? [join(desde, "lore-plugin.mjs")] : []), ...(raices[host]?.(home) ?? []).map(enScripts),
];

/** La ruta de `lore-plugin.mjs` de la copia completa, o null. `desde` es la carpeta de la entrada que pregunta. */
export const copiaCompleta = (opciones) => dondeBusca(opciones).find((ruta) => existsSync(ruta)) ?? null;
