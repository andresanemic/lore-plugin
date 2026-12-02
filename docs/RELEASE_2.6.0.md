<a id="english"></a>

# Lore Plugin 2.6.0 — Keep project context through the work

> [README](../README.md) · [Español](#español) · **Draft for review; not published**

Lore Plugin 2.6 gives agents paths to reopen the project's contract, Lore index and state when a session starts or resumes after compaction. A successful reopening stays quiet. Delegated work keeps the original commission and destination in the operation record. The agent still needs to read the files and apply their criteria.

For a first use, a person can ask: “Prepare a report from these sources using our project criteria.” The agent should open the project and area files; the coordinator reviews delegated results. Codex's doctor detects content needing renewed approval in `/hooks`. See [the reference](./REFERENCE_en.md) and [executed verification](./VERIFICATION-EXECUTION.md).

When you hand work over, `RETOMAR.md` shows what to verify and what to do first. It points to `FASES.md` for the current project state. Before recording a new bot’s first use, check what it delivered against its role, the source that governs the task and its authority.

Vespi can flag evidence gathering and technical review as separate roles when a task needs both. It uses the host and model authorized for the task, and scales checks to the change and its risk.

In Vespi, specialists in Grok Bot used the project’s local Lore files to coordinate design, writing and verification. They recorded the artifact versions and the decisions still open.

The RC6 suite passed 1,446 tests, with 7 skipped and zero failures. Native compaction and reopening were observed in Codex on RC4 and in OpenCode on RC6. For RC7, the cross-host handoff and first-use checks remain open, as does Claude Code’s native end-of-turn check after compaction. Daily use remains a release gate. [RC7 notes](./RELEASE_2.6.0-rc.7.md).

---

<a id="español"></a>

# Lore Plugin 2.6.0 — Conservar el contexto del proyecto durante el trabajo

> [README](../README.md) · [English](#english) · **Borrador para revisión; sin publicar**

Lore Plugin 2.6 da al agente rutas para volver a abrir el contrato, el índice de Lore y el estado del proyecto al iniciar sesión o retomar tras compactar. Si la reapertura funciona, el trabajo continúa en silencio. El trabajo delegado conserva el encargo original y el destino en el registro de la operación. El agente todavía debe leer los archivos y aplicar sus criterios.

Como primer uso, una persona puede pedir: «Prepara un informe con estas fuentes y los criterios del proyecto». El agente debe abrir los archivos del proyecto y del área; el coordinador revisa lo delegado. El diagnóstico de Codex detecta contenido que requiere nueva aprobación en `/hooks`. Véanse [la referencia](./REFERENCE_es.md) y [la verificación ejecutada](./VERIFICATION-EXECUTION.md).

Cuando traspasas trabajo, `RETOMAR.md` indica qué comprobar y por dónde seguir. El estado vigente del proyecto se consulta en `FASES.md`. Antes de registrar el estreno de un bot, comprueba su primera entrega frente a su rol, la fuente que gobierna el encargo y su autoridad.

Vespi puede señalar por separado la búsqueda de evidencia y la revisión técnica cuando el encargo requiere ambas. Elige un host y un modelo autorizados para la tarea y ajusta las comprobaciones al cambio y a su riesgo.

En Vespi, los especialistas de Grok Bot usaron los archivos locales de Lore para coordinar el diseño, la redacción y la verificación. Dejaron registradas las versiones de los entregables y las decisiones abiertas.

La suite de RC6 pasó 1.446 pruebas, con 7 omitidas y cero fallos. Se observó compactación y reapertura nativas en Codex con RC4 y en OpenCode con RC6. Para RC7 quedan por comprobar el traspaso entre hosts y el estreno del bot, además de la comprobación nativa de Claude Code al cerrar el turno tras compactar. El uso diario sigue siendo una condición de salida. [Notas de RC7](./RELEASE_2.6.0-rc.7.md#español).
