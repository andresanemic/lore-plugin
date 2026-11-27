#!/usr/bin/env node
import { lstatSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

if (!process.env.PLUGIN_ROOT) process.exit(0);

let input = "";
process.stdin.setEncoding("utf8");
try {
  for await (const chunk of process.stdin) {
    input += chunk;
    if (Buffer.byteLength(input, "utf8") > 1_048_576) process.exit(0);
  }
  const { cwd } = JSON.parse(input || "{}");
  if (typeof cwd !== "string" || !cwd) process.exit(0);
  const project = resolve(cwd);
  const projects = dirname(project);
  if (basename(projects) !== "proyectos") process.exit(0);
  try { if (!lstatSync(project).isDirectory()) process.exit(0); } catch { process.exit(0); }
  const area = dirname(projects);
  const isRegularFile = (path) => {
    try { return lstatSync(path).isFile(); } catch { return false; }
  };
  if (![["AGENTS.md", "CLAUDE.md"].some((name) => isRegularFile(join(area, name))), isRegularFile(join(area, "lore", "index.md"))].every(Boolean)) process.exit(0);

  const paths = ["../../AGENTS.md", "../../CLAUDE.md", "../../lore/index.md", "../../FASES.md"]
    .filter((path) => isRegularFile(resolve(project, path)));
  const additionalContext = [
    ...paths,
    "Los módulos del índice están en ../../lore/.",
    "Abre estos archivos antes de decidir.",
  ].join("\n");
  const output = JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } });
  if (Buffer.byteLength(output, "utf8") <= 1024) process.stdout.write(output);
} catch {
  // Hook de contexto: los errores de entrada o del sistema de archivos fallan en silencio.
}
