import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const DESTINATIONS = new Map([
  ["hooks/codex-guard.mjs", "session-temp-log"],
  ["hooks/lore-guard.mjs", "session-temp-log"],
  ["hooks/opencode-plugin.js", "session-temp-log"],
  ["hooks/lore-state.mjs", "tree-or-session-temp"],
  ["hooks/lore-turno.mjs", "person-level-choice"],
  // La guardia de reapertura deja una marca vacía en el temporal del sistema por cada compactación, para bloquear una sola vez.
  ["hooks/postcompact-read-guard.mjs", "system-temp-once-per-compaction-marker"],
  ["hooks/delivery-observer.mjs", "session-cwd-delivery-fingerprints"],
  ["hooks/delegation-guard.mjs", "operation-root-single-use-exception-ledger"],
  ["scripts/build-worker-agent.mjs", "explicit-kit-build"],
  ["scripts/installer.mjs", "explicit-host-install"],
  // 2.5.2: el vigilante escribe su recibo en la raíz que se le pide (`--escribir`); el pre-commit solo
  // añade una línea de constancia al saltar la regla; `lore-plugin` instala el hook en un repo que
  // la persona nombra. Ninguno escribe sin orden o sin un commit en curso.
  ["scripts/vigilante.mjs", "explicit-root-receipt"],
  ["scripts/fases-pre-commit.mjs", "repo-root-skip-log"],
  ["scripts/lore-plugin.mjs", "explicit-repo-hook-install"],
  ["skills/vespi/core/verification-execution.mjs", "commissioned-proof-output-and-person-execution-key"],
  ["scripts/install-claude-statusline.mjs", "explicit-host-install"],
  ["scripts/rc8-verificar-hosts.mjs", "explicit-user-output"],
  ["scripts/opencode-permissions.mjs", "explicit-project-config"],
  // Vendorizar el kernel escribe dentro del propio repositorio del kit, y solo cuando alguien lo
  // ordena con --source y --ref. No toca nada de quien lo corre ni de los hosts instalados.
  ["scripts/vendor-kernel.mjs", "explicit-kit-vendoring"],
  ["skills/create-bot/plantillas/sync.js", "created-bot-tree"],
  ["skills/transmute-lore/scripts/crystallize.mjs", "explicit-user-output"],
  ["skills/use-lore/scripts/acuerdo.mjs", "approved-agreement-at-tree-root"],
  ["skills/stale-lore/scripts/stale-lore.mjs", "explicit-user-output"],
]);
const WRITE = /\b(?:writeFileSync|appendFileSync|renameSync|copyFileSync|cpSync|mkdirSync|rmSync|unlinkSync)\s*\(/;

function sourceFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!["bench", "node_modules", ".git"].includes(entry.name)) walk(full);
      } else if (/\.(?:mjs|js)$/.test(entry.name) && !/\.test\.(?:mjs|js)$/.test(entry.name)) {
        files.push(full);
      }
    }
  };
  for (const dir of ["hooks", "scripts", "skills"]) walk(join(root, dir));
  return files;
}

export function inventoryWrites(root) {
  return sourceFiles(root)
    .filter((file) => WRITE.test(readFileSync(file, "utf8")))
    .map((file) => {
      const path = relative(root, file).replaceAll("\\", "/");
      return { path, destination: DESTINATIONS.get(path) ?? null };
    });
}

export function countPostConvergenceSparks(events) {
  const start = events.findIndex((event) => event?.type === "convergence");
  if (start === -1) return 0;
  const count = events.slice(start + 1).filter((event) => event?.type === "spark").length;
  if (count > 2) throw new Error(`Chispas posteriores a convergencia: ${count}; techo de 2`);
  return count;
}
