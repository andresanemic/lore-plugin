import { contextFor, resolveLoreRoot } from "./session-opening-context.mjs";
import { readCompactMark, readSessionRoot } from "./lore-state.mjs";

let input = "";
for await (const chunk of process.stdin) {
  input += chunk;
  if (Buffer.byteLength(input, "utf8") > 1_048_576) process.exit(0);
}
try {
  const { cwd, session_id: sessionId, source } = JSON.parse(input || "{}");
  const compacted = source === "compact";
  const root = compacted
    ? readCompactMark(sessionId)?.raiz ?? readSessionRoot(sessionId) ?? cwd
    : cwd;
  const owner = resolveLoreRoot(root) ?? root;
  const additionalContext = contextFor(compacted ? owner : root, { absolute: compacted, compacted });
  if (additionalContext) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
} catch {
  // Un hook de apertura no bloquea la sesión si la entrada está dañada.
}
