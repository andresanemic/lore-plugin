<a id="english"></a>

# Lore Plugin 2.6.0-rc.5 — Catch missing context before continuing

> [README](../README.md) · [Español](#español)

This update strengthens the return to work after compaction. Claude Code checks whether the agent read the local project and area files, asks for one correction when they are missing, and reports any remaining gap. Codex's doctor checks approval of the installed plugin content. Concurrent operation updates wait for the preceding writer.

The agent still has to use the criteria it reads. The Claude Code check covers full local reads, but cannot certify task-routed sibling trees or a response truncated by the host. In Codex, `/hooks` remains the place to review runtime approval. See [the reference](./REFERENCE_en.md) for host behavior and [executed verification](./VERIFICATION-EXECUTION.md) for receipt limits.

Tested in local fixtures, the three adapters and operation writer pass. Native compact-and-read sessions passed in Codex and OpenCode with the preceding package. The update is installed locally in three hosts. Restart is required; Codex hook trust and the Claude Code run remain open. The tests establish neither a behavioral benchmark nor scientific validation of LUS.

---

<a id="español"></a>

# Lore Plugin 2.6.0-rc.5 — Detectar el contexto faltante antes de seguir

> [README](../README.md) · [English](#english)

Esta versión refuerza la vuelta al trabajo después de compactar. Claude Code comprueba si el agente leyó los archivos locales del proyecto y del área, pide una corrección cuando faltan y comunica la brecha que persista. El diagnóstico de Codex comprueba la aprobación del contenido instalado. Las actualizaciones concurrentes de una operación esperan al escritor anterior.

El agente todavía debe aplicar el criterio que lee. La comprobación de Claude Code cubre lecturas locales completas, pero no acredita árboles hermanos enrutados por tarea ni respuestas truncadas por el host. En Codex, `/hooks` sigue siendo el lugar para revisar la aprobación en ejecución. Véanse [la referencia](./REFERENCE_es.md) y [la verificación ejecutada](./VERIFICATION-EXECUTION.md).

La prueba local pasó en los tres adaptadores y el escritor de operaciones. Codex y OpenCode pasaron sesiones nativas de compactación y lectura con el paquete anterior. La versión está instalada en los tres hosts. Se requiere reiniciarlos; falta aprobar el hook de Codex y completar la prueba nueva en Claude Code. Las pruebas no establecen un benchmark conductual ni validación científica de LUS.
