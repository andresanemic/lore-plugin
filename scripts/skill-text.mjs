import { existsSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

// A skill with a `modes/` directory keeps SKILL.md as a lean dispatcher and moves each mode's
// full procedure to its own file, loaded on demand by the agent (not preloaded — see the SDO
// section of writing-skills). Tests that check a mode's content still need to see it as one body,
// in the same order the dispatcher lists it (some tests slice between two mode headers) — so this
// reads SKILL.md, finds every `modes/<name>.md` reference in the order it appears there, and
// appends those files in that order. A modes/*.md file the dispatcher does not reference is
// appended last (alphabetically), so it is never silently dropped from a content check.
// Las pruebas escriben sus regex contra `\n`, y en Windows `core.autocrlf` deja los archivos con
// `\r\n` en el working copy — asi que un patron que cruza un salto de linea deja de matchear en un
// clon recien hecho, sin que nada haya cambiado en la skill. Se normaliza aca, que es por donde
// pasan todas: arreglarlo regex por regex deja el siguiente sin cubrir.
const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

export function skillText(skillDir) {
  const head = read(join(skillDir, "SKILL.md"));
  const modesDir = join(skillDir, "modes");
  if (!existsSync(modesDir)) return head;

  const referenced = [...head.matchAll(/modes\/([a-z0-9-]+)\.md/g)].map((m) => m[1]);
  const onDisk = readdirSync(modesDir).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, ""));
  const seen = new Set();
  const order = [];
  for (const name of referenced) {
    if (onDisk.includes(name) && !seen.has(name)) { order.push(name); seen.add(name); }
  }
  for (const name of onDisk.sort()) {
    if (!seen.has(name)) { order.push(name); seen.add(name); }
  }

  let text = head;
  for (const name of order) text += "\n\n" + read(join(modesDir, `${name}.md`));
  return text;
}

// The physical files a skill is made of, as paths relative to `root` — `skills/<name>/SKILL.md`
// plus every `modes/*.md` it has, if any. For a full-corpus sweep (a test grepping every live
// artifact for a retired name) `join("skills", name, "SKILL.md")` alone silently skips a mode's
// content once it has moved out of SKILL.md; this is the list that does not skip it.
export function skillFiles(root, name) {
  const skillDir = join(root, "skills", name);
  const files = [join("skills", name, "SKILL.md")];
  const modesDir = join(skillDir, "modes");
  if (existsSync(modesDir)) {
    for (const f of readdirSync(modesDir).filter((f) => f.endsWith(".md")).sort()) {
      files.push(join("skills", name, "modes", f));
    }
  }
  return files;
}

// Los comandos que la prosa de las skills ORDENA CORRER, leídos del paquete real y no de un
// fixture: un fixture repetiría el defecto que produjo esta lista — certificar el mecanismo
// bajo las condiciones que su autor imaginó (RC de 2.4.8 en Codex, 2026-09-03).
//
// `lore-plugin` es la entrada de la vía npm/marketplace; `lore-cli` es la entrada local que
// instala cada host. La prosa puede nombrar cualquiera de las dos, y lo que se afirma es que
// el comando ordenado exista en lo INSTALADO, no cuál de los dos nombres usa la frase.
//
// Vuelve como mapa `comando -> [subcomandos]`, y no como una lista plana de palabras: lo que la
// entrada local delega lo anuncia por su comando, y sus subcomandos los explica la copia completa.
//
// Vive acá y no en una prueba porque hay dos guardas que lo necesitan —la que mira las
// entradas instaladas y la que mira las del repo— y dos extractores serían dos verdades
// sobre la misma prosa: el segundo se queda viejo y no lo dice.
export function comandosOrdenados(root) {
  const pares = new Map();
  const agregar = (comando, sub) => {
    const subs = pares.get(comando) ?? [];
    if (sub && !subs.includes(sub)) subs.push(sub);
    pares.set(comando, subs);
  };
  const skills = join(root, "skills");
  for (const entry of readdirSync(skills, { recursive: true })) {
    const name = String(entry);
    if (!name.endsWith(".md")) continue;
    const prosa = read(join(skills, name));
    for (const [, comando, sub] of prosa.matchAll(/(?:lore-plugin|lore-cli|"\$(?:env:)?LORE_CLI")\s+([a-z][a-z-]*)(?:\s+([a-z][a-z-]*))?/g)) {
      agregar(comando, sub);
    }
  }
  return pares;
}

/** Las órdenes que no corren como están escritas: el nombre desnudo del programa, que un plugin no pone en el PATH, y las rutas
 *  relativas al kit. No cuentan los comentarios, los textos de uso ni `node "…/lore-plugin.mjs" …`. */
export function ordenesDesnudas(texto, { codigo = false } = {}) {
  const lineas = texto.split(/\r?\n/).filter((linea) => !(codigo && /^\s*(?:\/\/|\/?\*)/.test(linea)) && !/Usage: |^\s*(?:console\.log\()?["`] {7}lore-(?:plugin|cli) /.test(linea));
  return lineas.flatMap((linea) => [
    ...(linea.match(/(?<![\w./-])lore-plugin (?:install|doctor|statusline|nivel|crystallize|hygiene|vigilante|fases|operation|opencode-permissions|opencode-sandbox|mycelium|evidencia|nota|destino|acuerdo)\b/g) ?? []),
    ...(linea.match(/node (?:scripts|skills)\/[\w/.-]+\.mjs/g) ?? []), ...(linea.match(/<ruta-del-kit>/g) ?? []),
  ]);
}

// Lo que una entrada ANUNCIA: su `--help`. No se lee el archivo buscando el token, porque en
// el archivo la palabra aparece también en los comentarios, y una guarda que busca
// substrings no distingue código de explicación. La fricción se encontró leyendo la ayuda, así
// que la guarda mira la ayuda: es la superficie que la persona ve antes de correr nada.
export function ayudaDe(entrada) {
  const r = spawnSync(process.execPath, [entrada, "--help"], { encoding: "utf8" });
  return String(r.stdout ?? "") + String(r.stderr ?? "");
}
