// El registro de los hooks: una línea por ejecución, para que un hook que se rompió no se vea igual que uno que no tuvo nada que decir.
//
// No importa ningún otro archivo del kit y nunca lanza. Un hook al que le falta un archivo entero no llega a escribir aquí, porque Node
// se detiene antes de su primera línea: eso lo mira el doctor, archivo por archivo. Nunca lanza: un hook decide lo mismo con el registro
// imposible de escribir. Guarda qué hook corrió, en qué evento, en qué árbol, en qué host y cómo terminó. No guarda la entrada, ni
// comandos, ni encargos, ni el mensaje de un error —Node cita ahí la entrada—: de un error queda su clase.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const HOOK_LOG_LIMIT_BYTES = 1_048_576;
export const HOOK_RESULTS = ["calló", "habló", "negó", "preguntó", "bloqueó", "anotó", "omitió", "falló"];
const ARCHIVO = "hooks.jsonl";
const ANTERIOR = "hooks.1.jsonl";

export function hookLogPath(env = process.env) {
  return env.LORE_HOOK_LOG_DIR || join(env.LORE_ESTADO_DIR || homedir(), ".lore-plugin");
}

/** El host, por la ruta del registro de sesión que trae la carga; null si no se puede saber. */
export function hostOf(data) {
  const ruta = typeof data?.transcript_path === "string" ? data.transcript_path.replaceAll("\\", "/") : "";
  return ruta.includes("/.claude/") ? "claude-code" : ruta.includes("/.codex/") ? "codex" : null;
}

/**
 * Devuelve el turno al agente con algo por hacer. Claude Code (desde la 2.1.163) tiene una salida para eso que no se muestra como error
 * del hook; los demás, y cuando no se sabe cuál es, `decision: "block"`.
 */
export function returnToAgent(data, text) {
  return hostOf(data) === "claude-code"
    ? { hookSpecificOutput: { hookEventName: data.hook_event_name === "SubagentStop" ? "SubagentStop" : "Stop", additionalContext: text } }
    : { decision: "block", reason: text };
}

const linea = (texto) => String(texto).replace(/\s+/g, " ").trim().slice(0, 200);

function terminaEnSalto(archivo) {
  let abierto; try { abierto = openSync(archivo, "r"); const { size } = statSync(archivo), letra = Buffer.alloc(1); return size === 0 || (readSync(abierto, letra, 0, 1, size - 1), letra[0] === 10); } catch { return true; } finally { if (abierto !== undefined) closeSync(abierto); }
}

export function logHook({ hook, event, root = null, host = null, result, cause = null, ms = null }, env = process.env) {
  try {
    const carpeta = hookLogPath(env);
    const archivo = join(carpeta, ARCHIVO);
    const entrada = `${JSON.stringify({ at: new Date().toISOString(), hook, event: event ?? null, root: typeof root === "string" && root ? resolve(root) : null, host, result, cause: cause === null ? null : linea(cause), ms })}\n`;
    let bytes = 0;
    try { bytes = statSync(archivo).size; } catch { mkdirSync(carpeta, { recursive: true }); }
    // Una sola copia anterior. Si otro proceso rotó primero, el renombrado falla o mueve un archivo corto, y se sigue escribiendo.
    if (bytes + Buffer.byteLength(entrada, "utf8") > HOOK_LOG_LIMIT_BYTES) {
      try { renameSync(archivo, join(carpeta, ANTERIOR)); } catch { /* lo tiene abierto otro proceso: rota el siguiente */ }
    }
    // Si la última línea quedó a medias (un corte de luz, el disco lleno), la nueva empieza en la suya y se salva.
    appendFileSync(archivo, terminaEnSalto(archivo) ? entrada : `\n${entrada}`, { mode: 0o600 });
  } catch { /* el registro no cambia lo que el hook decide */ }
}

/** Las últimas `limit` ejecuciones, de la más vieja a la más nueva. Una línea dañada se salta. */
export function readHookLog({ env = process.env, limit = 200 } = {}) {
  const carpeta = hookLogPath(env);
  return [ANTERIOR, ARCHIVO].flatMap((nombre) => {
    const ruta = join(carpeta, nombre);
    if (!existsSync(ruta)) return [];
    // Un registro que no se puede leer no detiene a quien lo cuenta: se lee lo que haya en el otro.
    let guardado; try { guardado = readFileSync(ruta, "utf8"); } catch { return []; }
    return guardado.split("\n").flatMap((texto) => { try { const entrada = JSON.parse(texto || "null"); return entrada && typeof entrada === "object" ? [entrada] : []; } catch { return []; } });
  }).slice(-limit);
}
