// Quién hace cumplir cada obligación que escriben las skills de Lore, y qué obliga a leer guardar una sola Pista. Son datos para las pruebas
// y para quien edita una skill: `bench/obligaciones-de-skills.test.mjs` ejerce cada guardia y cada comando, y compara el texto con esta lista.
//   guardia      el kit interviene solo, por un hook, cuando la obligación no se cumple
//   comando      una comprobación que sale distinta de cero, solo si alguien la corre
//   instruccion  texto que el agente sigue y que nadie comprueba; `frasesDePuerta` son las palabras que prometían lo contrario
const instruccion = (id, skill, frasesDePuerta = []) => ({ id, etiqueta: null, skill, clase: "instruccion", ejecutor: null, frasesDePuerta });

export const OBLIGACIONES = Object.freeze([
  { id: "umbral", etiqueta: "the threshold", skill: "use-lore", clase: "guardia", ejecutor: { archivo: "hooks/lore-guard.mjs", nombre: "ownLorePaths" }, frasesDePuerta: [] },
  { id: "lore-sin-registrar", etiqueta: "unregistered Lore", skill: "transmute-lore", clase: "guardia", ejecutor: { archivo: "hooks/codex-guard.mjs", nombre: 'event === "stop"' }, frasesDePuerta: [] },
  instruccion("barrido-de-entrada", "transmute-lore"),
  instruccion("aterrizaje-y-junta", "save-to-lore", ["Promotion of that clue is blocked"]),
  instruccion("sin-derrotas-no-entra", "save-to-lore"),
  instruccion("barrido-de-notas", "save-to-lore"),
  { id: "borrado-de-nota", etiqueta: "note deletion", skill: "save-to-lore", clase: "comando", ejecutor: { archivo: "skills/save-to-lore/scripts/save-to-lore.mjs", nombre: "autorizaBorrado" }, frasesDePuerta: ["blocks any delete"] },
  instruccion("techo-del-bloque", "use-lore", ["Hard limit, not guidance"]),
  instruccion("version-del-lore", "use-lore"),
  instruccion("arbol-limpio", "transmute-lore"),
  instruccion("residuo-de-la-poda", "transmute-lore"),
  instruccion("binario-y-transcripcion", "transmute-lore"),
  instruccion("estreno-del-bot", "create-bot"),
  instruccion("destilar-al-cerrar", "create-bot"),
  instruccion("revision-antes-de-ejecutar", "create-project", ["Missing review blocks"]),
  instruccion("puntero-al-perfil", "create-project"),
  { id: "evidencia", etiqueta: "clue evidence", skill: "save-to-lore", clase: "comando", ejecutor: { archivo: "skills/save-to-lore/scripts/save-to-lore.mjs", nombre: "verificaEvidencia" }, frasesDePuerta: [] },
  instruccion("orden-de-construccion", "create-bot"),
]);

const MYCELIUM = ["skills/transmute-lore/SKILL.md", "skills/transmute-lore/modes/mycelium.md"], NOTAS = ["skills/save-to-lore/notas.md"];
/** Cada línea de `save-to-lore` que nombra otro archivo del kit: `siempre` obliga a abrirlo para guardar una sola Pista con destino nombrado. */
export const LECTURAS_DE_SAVE = Object.freeze([
  { frase: "incremental counterpart to the structural skills", archivos: [], clase: "mencion" },
  { frase: "Any larger pass is bracketed by MYCELIUM", archivos: MYCELIUM, clase: "condicional", condicion: "más de una Pista, o un procedimiento tocado" },
  { frase: "open with a scan (`transmute-lore` MYCELIUM)", archivos: MYCELIUM, clase: "condicional", condicion: "el pase grande que se apoya en Lore existente" },
  { frase: "`transmute-lore` TRANSLATE's job", archivos: [], clase: "mencion" },
  { frase: "[`notas.md`](notas.md) before touching the files", archivos: NOTAS, clase: "condicional", condicion: "la fuente es una carpeta de notas" },
  { frase: "Do not load `notas.md` for an ordinary CAPTURE", archivos: [], clase: "mencion" },
  { frase: "this is `transmute-lore` (LEAVE/CLEAN/PRUNE class)", archivos: ["skills/transmute-lore/SKILL.md"], clase: "condicional", condicion: "lo que se toca no es una Pista" },
  { frase: "Check `use-lore` routing table first", archivos: ["skills/use-lore/SKILL.md"], clase: "condicional", condicion: "lo que se toca no es una Pista" },
  { frase: "exact counterpart of `transmute-lore` PRUNE", archivos: [], clase: "mencion" },
  { frase: "running `transmute-lore` in `MYCELIUM` mode over what it left", archivos: MYCELIUM, clase: "condicional", condicion: "más de una Pista, o un procedimiento tocado" },
  { frase: "conditional function in [`notas.md`](notas.md) first", archivos: NOTAS, clase: "condicional", condicion: "la fuente es una carpeta de notas" },
  { frase: "This is not the `notas.md` mining procedure above", archivos: [], clase: "mencion" },
  { frase: "(kit invariant in `use-lore`): the clue's prose", archivos: [], clase: "mencion" },
  { frase: "`MYCELIUM` from either tree can now classify it", archivos: [], clase: "mencion" },
  { frase: "has a free-note inbox, follow [`notas.md`](notas.md)", archivos: NOTAS, clase: "condicional", condicion: "hay un buzón de notas sueltas" },
  { frase: "same reason `transmute-lore` PRUNE forbids", archivos: [], clase: "mencion" },
  { frase: "only by `destilado:` plus archive (`notas.md`)", archivos: [], clase: "mencion" },
  { frase: "Full statement in `use-lore`", archivos: [], clase: "mencion" },
  { frase: "with its MYCELIUM exit scan too", archivos: MYCELIUM, clase: "condicional", condicion: "más de una Pista, o un procedimiento tocado" },
]);
