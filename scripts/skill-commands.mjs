// Los comandos que las skills ordenan y que no son MYCELIUM: la evidencia de una Pista, por qué una nota se queda, adónde va lo que
// sale del área y el acuerdo. Una sola implementación para las dos entradas; cada módulo solo importa piezas de Node, así viaja.
import { lineaDeComandos as acuerdo } from "../skills/use-lore/scripts/acuerdo.mjs";
import { lineaDeComandos as guardar } from "../skills/save-to-lore/scripts/save-to-lore.mjs";

export const SKILL_COMMANDS_HELP = [
  'evidencia --pista <pista.md> [--base <dir>] [--seccion "<encabezado>" | --lineas A-B]',
  "nota --borrar <nota.md>        por qué esa nota no se borra (sale 1: nunca lo autoriza)",
  "destino [respuesta]            la pregunta, o adónde va lo que sirve fuera del área",
  "acuerdo primera-vez|aviso|registrar|registrar-escrito|enmendar|enmendar-prosa|cubre --raiz <dir>",
];

/** Corre uno de esos comandos y devuelve `{ code, out, err }`, o null si `command` no es de aquí. */
export function runSkillCommand(command, rest) {
  if (command === "evidencia") return guardar(rest.includes("--pista") ? rest : ["--pista"]);
  if (command === "nota") return guardar(["--nota", ...(rest[0] === "--borrar" ? rest.slice(1) : [])]);
  if (command === "destino") return guardar(["--nivel", ...(rest.length ? [rest.join(" ")] : [])]);
  if (command === "acuerdo") { const { ok, salida } = acuerdo(rest); return { code: ok ? 0 : 1, out: JSON.stringify(salida, null, 2), err: "" }; }
  return null;
}

/** Lo escribe donde corresponde y sale; no hace nada si `command` no es de aquí. */
export function exitWithSkillCommand(command, rest) {
  const result = runSkillCommand(command, rest);
  if (result === null) return;
  if (result.out) console.log(result.out);
  if (result.err) console.error(result.err);
  process.exit(result.code);
}
