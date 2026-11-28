import { contextFor } from "./session-opening-context.mjs";

let input = "";
for await (const chunk of process.stdin) {
  input += chunk;
  if (Buffer.byteLength(input, "utf8") > 1_048_576) process.exit(0);
}
try {
  const { cwd } = JSON.parse(input || "{}");
  const additionalContext = contextFor(cwd);
  if (additionalContext) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
} catch {
  // Un hook de apertura no bloquea la sesión si la entrada está dañada.
}
