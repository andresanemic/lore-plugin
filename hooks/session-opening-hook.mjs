import { contextFor, resolveLoreRoot } from "./session-opening-context.mjs";
import { readCompactMark, readSessionRoot } from "./lore-state.mjs";

let input = "";
for await (const chunk of process.stdin) {
  input += chunk;
  if (Buffer.byteLength(input, "utf8") > 1_048_576) process.exit(0);
}
try {
  const { cwd, session_id: sessionId, source } = JSON.parse(input || "{}");
  const reopened = source === "compact" || source === "resume";
  const markedRoot = source === "compact" ? readCompactMark(sessionId)?.raiz : null;
  const root = reopened
    ? markedRoot ?? readSessionRoot(sessionId) ?? cwd
    : cwd;
  const owner = resolveLoreRoot(root) ?? root;
  const additionalContext = contextFor(reopened ? owner : root, { absolute: reopened, compacted: reopened });
  if (additionalContext) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
} catch {
  // Un hook de apertura no bloquea la sesión si la entrada está dañada.
}
