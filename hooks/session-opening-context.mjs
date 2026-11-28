import { lstatSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

const regular = (path) => { try { return lstatSync(path).isFile(); } catch { return false; } };
const contracts = (root) => ["AGENTS.md", "CLAUDE.md"].filter((name) => regular(resolve(root, name)));
const governed = (root) => contracts(root).length > 0 && regular(resolve(root, "lore", "index.md"));
const stateFile = (root) => ["FASES.md", "PHASES.md"].find((name) => regular(resolve(root, name)));

export function resolveLoreRoot(directory, maxDepth = 12) {
  if (typeof directory !== "string" || !directory) return null;
  let root = resolve(directory);
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    if (governed(root)) return root;
    const parent = dirname(root);
    if (parent === root) return null;
    root = parent;
  }
  return null;
}

const alwaysOnPaths = (root, contract) => {
  const text = readFileSync(resolve(root, contract), "utf8");
  const block = (text.match(/<!-- lore:always-on -->([\s\S]*?)<!-- \/lore:always-on -->/) || [])[1] || "";
  return [...block.matchAll(/`([^`]+\.md)`/g)].map(([, name]) => name)
    .map((name) => [name, resolve(root, name)])
    .filter(([name, path]) => !isAbsolute(name) && !name.includes("\\") && !name.split("/").includes("..")
      && !relative(root, path).startsWith(`..${sep}`) && relative(root, path) !== "..")
    .filter(([, path]) => regular(path)).map(([, path]) => path);
};

export function contextFor(directory, { absolute = false } = {}) {
  const own = resolveLoreRoot(directory);
  if (!own) return "";
  try {
    const projects = dirname(own);
    const area = dirname(projects);
    const roots = [own];
    if (["proyectos", "projects"].includes(basename(projects)) && governed(area)) roots.push(area);
    const essential = [];
    const optional = [];
    const display = (root, path) => absolute ? resolve(root, path) : relative(resolve(directory), resolve(root, path));
    for (const root of roots) {
      const names = contracts(root);
      essential.push(...names.map((name) => display(root, name)));
      essential.push(display(root, "lore/index.md"));
      const state = stateFile(root);
      if (state) essential.push(display(root, state));
      for (const name of names) optional.push(...alwaysOnPaths(root, name).map((path) => absolute ? path : relative(resolve(directory), path)));
      optional.push(`Los módulos del índice están en ${display(root, "lore") || `.${sep}`}${sep}`);
    }
    const footer = "Abre estos archivos y declara el triplete antes de decidir.";
    const lines = [...new Set(essential)];
    for (const line of [...new Set(optional), footer]) {
      if (Buffer.byteLength([...lines, line].join("\n"), "utf8") <= 800 || line === footer) lines.push(line);
    }
    return lines.join("\n").replaceAll("\\", "/");
  } catch {
    return "";
  }
}
