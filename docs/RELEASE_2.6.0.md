<a id="english"></a>

# Lore Plugin 2.6.0 — Keep project context through the work

> [README](../README.md) · [Español](#español) · **Draft for review; not published**

Lore Plugin 2.6 gives agents paths to reopen the project's contract, Lore index and state when a session starts or resumes after compaction. Delegated work keeps the original commission and destination in the operation record. The agent still needs to read the files and apply their criteria.

For a first use, a person can ask: “Prepare a report from these sources using our project criteria.” The agent should open the project and area files; the coordinator reviews delegated results. Codex's doctor detects content needing renewed approval in `/hooks`. See [the reference](./REFERENCE_en.md) and [executed verification](./VERIFICATION-EXECUTION.md).

Local QA: 1,446 pass, 0 fail, 7 skip, 0 TODO (1,453 tests; [suite](../../../evidencia/rc5-suite-concurrencia.log)). Test-driven development and QA cover code paths; independent host review and the behavioral benchmark remain open. Codex and OpenCode passed native compact-and-read on RC4. This package needs host acceptance, including a complete Claude Code run. Daily use remains a release gate.

---

<a id="español"></a>

# Lore Plugin 2.6.0 — Conservar el contexto del proyecto durante el trabajo

> [README](../README.md) · [English](#english) · **Borrador para revisión; sin publicar**

Lore Plugin 2.6 da al agente rutas para volver a abrir el contrato, el índice de Lore y el estado del proyecto al iniciar sesión o retomar tras compactar. El trabajo delegado conserva el encargo original y el destino en el registro de la operación. El agente todavía debe leer los archivos y aplicar sus criterios.

Como primer uso, una persona puede pedir: «Prepara un informe con estas fuentes y los criterios del proyecto». El agente debe abrir los archivos del proyecto y del área; el coordinador revisa lo delegado. El diagnóstico de Codex detecta contenido que requiere nueva aprobación en `/hooks`. Véanse [la referencia](./REFERENCE_es.md) y [la verificación ejecutada](./VERIFICATION-EXECUTION.md).

QA local: 1.446 aprobadas, 0 fallidas, 7 omitidas, 0 TODO (1.453 pruebas; [suite](../../../evidencia/rc5-suite-concurrencia.log)). El desarrollo guiado por pruebas y QA cubren código; faltan revisión en hosts y benchmark conductual. Codex y OpenCode pasaron compactación y lectura en RC4. Este paquete requiere aceptación y una ejecución completa en Claude Code. El uso diario sigue pendiente.
