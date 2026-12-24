// Se importa primero. El kit guarda sus marcas de sesión en la carpeta temporal del sistema, y dos archivos de prueba que corren a la
// vez se borraban los pedidos el uno al otro. Con esto cada proceso de prueba, y los que lance, usan una carpeta suya. El registro de
// los hooks también va ahí: ninguna prueba escribe en el de quien la corre.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const propia = mkdtempSync(join(tmpdir(), "lore-prueba-"));
for (const nombre of ["TEMP", "TMP", "TMPDIR"]) process.env[nombre] = propia;
process.env.LORE_HOOK_LOG_DIR = join(propia, "registro-de-hooks");
// Quien corre las pruebas puede ser un agente, y su marca cambia lo que el kit hace: la prueba que la necesita la pone ella.
for (const nombre of ["CLAUDECODE", "CODEX_TOOL_CALL_ID", "OPENCODE_SESSION_ID"]) delete process.env[nombre];
process.on("exit", () => { try { rmSync(propia, { recursive: true, force: true }); } catch { /* un hijo todavía la usa */ } });
