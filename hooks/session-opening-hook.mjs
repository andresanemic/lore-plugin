import { readFileSync } from "node:fs";
import { hostOf, logHook } from "./hook-log.mjs";
import { contextFor, insideExited, reopenContext, resolveLoreRoot } from "./session-opening-context.mjs";
import { compactLimitOf, readCompactMark, readSessionRoot, writeReopenAsk } from "./lore-state.mjs";

// El registro de la sesión, si el host lo nombra y se puede leer. Al abrir tras compactar todo lo que trae es anterior a este aviso.
const sessionEntries = (path) => {
  if (typeof path !== "string" || !path) return [];
  try {
    return readFileSync(path, "utf8").split(/\r?\n/).flatMap((line) => {
      try { const entry = JSON.parse(line); return entry && typeof entry === "object" ? [entry] : []; } catch { return []; }
    });
  } catch { return []; }
};

let data = null;
const registra = (result, cause = null) => logHook({ hook: "session-opening-hook.mjs", event: "session_start", root: data?.cwd ?? null, host: hostOf(data), result, cause, ms: Math.round(performance.now()) });

let input = "";
for await (const chunk of process.stdin) {
  input += chunk;
  if (Buffer.byteLength(input, "utf8") > 1_048_576) { registra("omitió", "entrada-mayor-que-1-MiB"); process.exit(0); }
}
try {
  data = JSON.parse(input || "{}");
  const { cwd, session_id: sessionId, source, transcript_path: transcriptPath } = data;
  const reopened = source === "compact" || source === "resume";
  const markedRoot = source === "compact" ? readCompactMark(sessionId)?.raiz : null;
  const root = reopened
    ? markedRoot ?? readSessionRoot(sessionId) ?? cwd
    : cwd;
  // Tras compactar o reanudar no se listan las rutas de apertura: se entrega la hoja de la operación o se dice qué leer.
  let additionalContext;
  if (reopened) {
    const entries = sessionEntries(transcriptPath);
    const { text, payload } = await reopenContext({ root: resolveLoreRoot(root) ?? root, entries, source, sessionId });
    additionalContext = text;
    // Al compactar se guarda lo que este aviso pidió leer, con el límite de compactación: el guardia del cierre del turno exige eso
    // mismo y no vuelve a calcular (enmienda 3, punto 5). Al reanudar no hay un límite nuevo y no se guarda nada.
    if (source === "compact" && payload) {
      const limit = compactLimitOf(entries, transcriptPath);
      writeReopenAsk({ sessionId, limit, limits: limit?.count ?? 0, require: payload.require, operation: payload.operation, servedBy: payload.servedBy });
    }
  } else additionalContext = contextFor(root);
  if (additionalContext) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
  if (!additionalContext && insideExited(root)) registra("omitió", "árbol-que-salió-de-lore");
  else registra(additionalContext ? "habló" : "calló");
} catch (error) {
  // Un hook de apertura no bloquea la sesión si la entrada está dañada.
  registra("falló", error?.name ?? "Error");
}
