<a id="english"></a>

# Lore Plugin 2.6.1 — Reopen the project after compaction without the noise

> [README](../README.md) · [Español](#español)

After a session is compacted, the reopening check asks only for what is essential in each tree: the contract, the index, the state and the routing. Identity, principles and modules open per task from the index. A file counts as read when its first 100 lines or more come back, even if the host cuts the rest. The check blocks the end of the turn once per compaction and does not repeat in later turns, so it cannot loop. The check also reads Codex session records, where a file counts as read when a read command finished successfully; a partial read, a patch or a diff that only names the file does not.

`FASES.md` stops growing without limit. `operation migrate` moves the operation blocks out of `FASES.md` into `OPERACIONES.md` next to it, so reopening a session no longer pays for their JSON. `operation compact` moves the finished tasks of a live operation to `FASES-archivo/` with a SHA-256 of the archive, leaves a summary in `FASES.md` and never reuses a task number. It keeps what the closing still needs: the last integrated task, any task that composes a declared final output and any task another live task, obligation or final output cites by its full id. Closing a pruned operation keeps the archive manifest. When a write leaves `FASES.md` above 100 KB, the command line says so and names the command.

Tested on Claude Code, Codex and OpenCode: the automated suite passes, the Codex reader was checked against real Codex session records, and an independent review found four problems that are fixed here. The block on Codex has not been observed in a live Codex session yet, because Codex hooks do not run in its non-interactive mode. Restart the host after updating and, in Codex, approve the changed hooks in `/hooks`; no other action is required, and `operation migrate` and `operation compact` run only when you ask for them.

---

<a id="español"></a>

# Lore Plugin 2.6.1 — Reabrir el proyecto tras compactar sin ruido

> [README](../README.md) · [English](#english)

Después de compactar una sesión, la comprobación de reapertura pide solo lo imprescindible de cada árbol: el contrato, el índice, el estado y el enrutamiento. La identidad, los principios y los módulos se abren por tarea desde el índice. Un archivo cuenta como leído cuando vuelven sus primeras 100 líneas o más, aunque el host corte el resto. La comprobación bloquea el cierre del turno una vez por compactación y no se repite en los turnos siguientes, así que no puede entrar en un bucle. La comprobación también lee los registros de sesión de Codex, donde un archivo cuenta como leído cuando un comando de lectura terminó bien; una lectura parcial, un parche o un diff que solo nombra el archivo no lo acreditan.

`FASES.md` deja de crecer sin límite. `operation migrate` saca los bloques de operación de `FASES.md` a `OPERACIONES.md`, junto a él, y la reapertura de una sesión ya no paga su JSON. `operation compact` mueve a `FASES-archivo/` las tareas terminadas de una operación viva, con el SHA-256 del archivo, deja un resumen en `FASES.md` y no reutiliza ningún número de tarea. Conserva lo que el cierre aún necesita: la última tarea integrada, cualquier tarea que componga una salida final declarada y cualquier tarea que otra tarea viva, una obligación o una salida final cite por su id completo. Cerrar una operación podada conserva el manifiesto del archivo. Cuando una escritura deja `FASES.md` sobre 100 KB, la línea de comandos lo avisa y nombra el comando.

Probado en Claude Code, Codex y OpenCode: la suite automática pasa, el lector de Codex se contrastó con registros de sesión reales de Codex y una revisión independiente encontró cuatro problemas que quedan corregidos aquí. El bloqueo en Codex aún no se observó en una sesión real de Codex, porque sus hooks no se ejecutan en su modo no interactivo. Reinicia el host después de actualizar y, en Codex, aprueba los hooks modificados en `/hooks`; no se requiere otra acción, y `operation migrate` y `operation compact` solo corren cuando los pides.
