import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const DESTINATIONS = new Map([
  ["hooks/codex-guard.mjs", "session-temp-log"],
  ["hooks/lore-guard.mjs", "session-temp-log"],
  ["hooks/opencode-plugin.js", "session-temp-log"],
  ["hooks/lore-state.mjs", "tree-or-session-temp"],
  // 2.6.2: huellas del Lore vecino, por sesión, en el temporal del kit.
  ["hooks/protected-files.mjs", "session-temp-neighbour-fingerprints"],
  ["hooks/lore-turno.mjs", "person-level-choice"],
  // 2.6.2: una línea por ejecución de cada hook, en la carpeta del kit del usuario; un archivo de 1 MiB y una copia anterior.
  ["hooks/hook-log.mjs", "person-hook-run-log"],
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
  // 2.6.2: la hoja de la operación se escribe solo con `operation sheet` y se archiva al cerrar, junto al archivo de operaciones.
  ["skills/vespi/core/operation-sheet.mjs", "operation-root-sheet-on-explicit-command"],
  // El estado de la operación: su archivo en la raíz del árbol, el temporal y el cerrojo que lo acompañan. Y, en el temporal del
  // sistema, lo último que el kit escribió de cada bloque: con eso se repone un estado editado a mano.
  ["skills/vespi/core/operation-state.mjs", "operation-root-state-lock-and-system-temp-last-written-copy"],
  // `operation compact` con `apply` guarda las tareas retiradas en la carpeta de archivo, junto al archivo de operaciones.
  ["scripts/operation-cli.mjs", "operation-root-archive-on-explicit-command"],
  // Mantenimiento del kit: escribe `docs/SUITE_RESULT.txt` en el propio repositorio. No viaja en el paquete.
  ["scripts/record-suite.mjs", "explicit-kit-suite-record"],
  ["scripts/test-release.mjs", "suite-own-temp-home-removed-at-end"],
  ["scripts/install-claude-statusline.mjs", "explicit-host-install"],
  ["scripts/rc8-verificar-hosts.mjs", "explicit-user-output"],
  ["scripts/opencode-permissions.mjs", "explicit-project-config"],
  // Vendorizar el kernel escribe dentro del propio repositorio del kit, y solo cuando alguien lo
  // ordena con --source y --ref. No toca nada de quien lo corre ni de los hosts instalados.
  ["scripts/vendor-kernel.mjs", "explicit-kit-vendoring"],
  ["skills/create-bot/plantillas/sync.js", "created-bot-tree"],
  ["skills/transmute-lore/scripts/crystallize.mjs", "explicit-user-output"],
  ["skills/use-lore/scripts/acuerdo.mjs", "approved-agreement-at-tree-root-and-person-notice"],
]);
const WRITE = /\b(?:writeFileSync|appendFileSync|renameSync|copyFileSync|cpSync|mkdirSync|rmSync|unlinkSync)\s*\(/;
// Las asíncronas tienen nombres corrientes («rename», «rm»): se reconocen por importarse de `node:fs` o `node:fs/promises`,
// con nombre, por importación dinámica, o como llamada sobre el módulo entero. `open` y `openSync` también abren para leer: cuentan
// solo si el archivo escribe por el descriptor (`writeSync`, `ftruncateSync`) o abre con una bandera de escritura.
const PRIMITIVE = "(?:writeFile|appendFile|rename|copyFile|cp|mkdir|mkdtemp|rm|rmdir|unlink|truncate|ftruncate|write|writev|symlink|link|createWriteStream)(?:Sync)?";
const FS = "[\"'](?:node:)?fs(?:\\/promises)?[\"']";
const NAMED = new RegExp(`(?:import\\s+(?:\\w+\\s*,\\s*)?\\{([^}]*)\\}\\s*from\\s*${FS})|(?:\\{([^}]*)\\}\\s*=\\s*await\\s+import\\(\\s*${FS}\\s*\\))`, "g");
const WHOLE = new RegExp(`(?:import\\s+(?:\\*\\s*as\\s+)?(\\w+)\\s*(?:,\\s*\\{[^}]*\\}\\s*)?from\\s*${FS})|(?:(?:const|let|var)\\s+(\\w+)\\s*=\\s*await\\s+import\\(\\s*${FS}\\s*\\))`, "g");

const OPENED = /\b(?:open|openSync)\s*\([^;]*?,\s*(?:["'](?:[wa]x?\+?|as\+?|r\+|rs\+)["']|[^;]*\bO_(?:WRONLY|RDWR|APPEND|CREAT)\b)/;

function writes(text) {
  if (WRITE.test(text)) return true;
  if (new RegExp(FS).test(text) && OPENED.test(text)) return true;
  const modules = [];
  for (const match of text.matchAll(NAMED)) {
    for (const item of (match[1] ?? match[2]).split(",")) {
      const [name, alias] = item.trim().split(/\s+as\s+|\s*:\s*/);
      if (new RegExp(`^${PRIMITIVE}$`).test(name)) return true;
      if (name === "promises") modules.push(alias ?? name);
    }
  }
  for (const match of text.matchAll(WHOLE)) modules.push(match[1] ?? match[2]);
  return modules.some((name) => new RegExp(`\\b${name}\\.(?:promises\\.)?${PRIMITIVE}\\s*\\(`).test(text));
}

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
    .filter((file) => writes(readFileSync(file, "utf8")))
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
