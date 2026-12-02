<a id="english"></a>

# Lore Plugin 2.6.0 — Keep project context through the work

> [README](../README.md) · [Español](#español) · **Draft for review; not published**

Lore Plugin 2.6 keeps approved lessons available in the files your agents can read. New projects can inherit shared criteria, and bots can find the criteria that apply across projects. Vespi records the original task, its authority and what to verify when you delegate. When a session starts or resumes after compaction, Lore gives the agent paths to the project contract, Lore index and current state. The agent is instructed to continue quietly once it has read the required files.

For a first use, a person can ask: “Prepare a report from these sources using our project criteria.” The agent should open the project and area files; the coordinator reviews delegated results. Codex's doctor detects content needing renewed approval in `/hooks`. See [the reference](./REFERENCE_en.md) and [executed verification](./VERIFICATION-EXECUTION.md).

When you hand work over, `RETOMAR.md` shows what to verify and what to do first. It points to `FASES.md` for the current project state. Before recording a new bot’s first use, check what it delivered against its role, the source that governs the task and its authority.

Vespi’s guide starts with the task and how to check the result. One owner is the default. Run dependent steps in order and parallelize independent outputs when they can be reconciled before the next decision. Set a stopping condition and retry limit for iterative work. Add a specialist for a different capability or an independent judgment. Evidence gathering and technical review can be separate jobs.

Choose a host and model authorized for the task’s data and tools, and use the least effort that can do the work. Start verification with deterministic checks. Add focused QA for changes in behavior and an independent review where risk or a delegated delivery calls for it. If the chosen route is blocked, carry the task and its acceptance check to another authorized route using only sources permitted there. If none qualifies, record what blocked the step.

The seven agent-workflow patterns helped map the available routes. The third-party `GEMINI.md` playbook informed the order of coordination. The study by Kim and colleagues found that the benefits of adding agents depend on how the task can be divided. Google Research’s November report on Antigravity describes parallel exploration, objective verification and review from a fresh context. Lore’s guide draws on those practices and leaves the choice of workflow to the task and its acceptance check. [Towards a Science of Scaling Agent Systems](https://arxiv.org/abs/2512.08296v3) · [Google Research’s Antigravity report](https://research.google/blog/advancing-science-engineering-with-antigravitys-teamwork-feature/).

This release was developed with specialist roles first configured as bots in Grok Bot. We distilled their role descriptions and used them in Codex. Fizz coordinated the work, with Dev, Ciencia and Contenido contributing to building and reviewing 2.6. In the Vespi project, specialists worked in Grok Bot itself with local Lore files and recorded the artifact versions and open decisions for the next session. [Use local project files with Grok Bot](../README.md#grok-bot-with-local-project-files).

The previous RC7 package at `dc15553` passed 1,471 tests, with 7 skipped and zero failures. We exercised RC6 → RC7 → RC6 in isolated local entries for Codex, OpenCode and Claude Code. The Claude Code check covered the local entry. All 80 reopening checks with fixtures passed. Native compaction and reopening were observed in Codex on RC4 and in OpenCode on RC6. The native cross-host handoff, new-bot first use and Claude Code’s end-of-turn check after compaction remain open. Daily use remains a release gate. [RC7 notes](./RELEASE_2.6.0-rc.7.md).

---

<a id="español"></a>

# Lore Plugin 2.6.0 — Conservar el contexto del proyecto durante el trabajo

> [README](../README.md) · [English](#english) · **Borrador para revisión; sin publicar**

Lore Plugin 2.6 deja las lecciones aprobadas en los archivos que tus agentes pueden leer. Un proyecto nuevo puede heredar criterios compartidos, y los bots pueden encontrar los que corresponda aplicar en cada proyecto. Al delegar, Vespi registra el encargo original, su autoridad y qué se debe verificar. Al iniciar o retomar una sesión después de compactar, Lore le da al agente las rutas al contrato, al índice de Lore y al estado vigente del proyecto. La instrucción le pide seguir en silencio cuando haya leído los archivos requeridos.

Como primer uso, una persona puede pedir: «Prepara un informe con estas fuentes y los criterios del proyecto». El agente debe abrir los archivos del proyecto y del área; el coordinador revisa lo delegado. El diagnóstico de Codex detecta contenido que requiere nueva aprobación en `/hooks`. Véanse [la referencia](./REFERENCE_es.md) y [la verificación ejecutada](./VERIFICATION-EXECUTION.md).

Cuando traspasas trabajo, `RETOMAR.md` indica qué comprobar y por dónde seguir. El estado vigente del proyecto se consulta en `FASES.md`. Antes de registrar el estreno de un bot, comprueba su primera entrega frente a su rol, la fuente que gobierna el encargo y su autoridad.

La guía de Vespi parte del encargo y de cómo comprobar su resultado. Por defecto hay un responsable. Los pasos dependientes se hacen en secuencia. Los resultados independientes se pueden trabajar en paralelo si es posible reunirlos antes de la siguiente decisión. Un ciclo de revisión lleva una condición de término y un límite de intentos. Un especialista entra cuando aporta una capacidad distinta o un juicio independiente. La búsqueda de evidencia y la revisión técnica pueden ser encargos separados.

Elige un host y un modelo autorizados para los datos y las herramientas de la tarea, con el menor esfuerzo que permita resolverla. Empieza por las comprobaciones deterministas. Suma una prueba dirigida si cambia la conducta y una revisión independiente cuando lo exijan el riesgo o la entrega delegada. Si la ruta elegida queda bloqueada, lleva el encargo y su comprobación a otra ruta autorizada y usa solo las fuentes permitidas allí. Si ninguna cumple, registra qué impidió seguir.

La lámina de siete patrones de trabajo con agentes sirvió para reconocer las rutas disponibles. El manual de terceros `GEMINI.md` orientó el orden de la coordinación. El estudio de Kim y sus colegas observó que el beneficio de sumar agentes depende de cómo se puede dividir el trabajo. El informe de noviembre de Google Research sobre Antigravity describe la exploración paralela, la verificación objetiva y la revisión desde un contexto limpio. La guía de Lore toma esas prácticas y deja que el encargo y su comprobación determinen el flujo. [Towards a Science of Scaling Agent Systems](https://arxiv.org/abs/2512.08296v3) · [Informe de Google Research sobre Antigravity](https://research.google/blog/advancing-science-engineering-with-antigravitys-teamwork-feature/).

Desarrollamos 2.6 con roles especialistas que configuramos primero como bots en Grok Bot. Destilamos sus fichas y las usamos en Codex. Fizz coordinó y Dev, Ciencia y Contenido participaron en la construcción y la revisión. En el proyecto Vespi, los especialistas trabajaron en el propio Grok Bot con los archivos locales de Lore y dejaron registradas las versiones de los entregables y las decisiones abiertas. [Usar archivos locales con Grok Bot](../README.md#grok-bot-con-archivos-locales).

El paquete anterior de RC7, en `dc15553`, pasó 1.471 pruebas, con 7 omitidas y cero fallos. Probamos la ida y vuelta RC6 → RC7 → RC6 en entradas locales aisladas de Codex, OpenCode y Claude Code. En Claude Code la prueba cubrió la entrada local. Pasaron las 80 pruebas de reapertura con casos preparados. Se observó compactación y reapertura nativas en Codex con RC4 y en OpenCode con RC6. Quedan por comprobar en uso real el traspaso entre hosts, el estreno del bot y la comprobación nativa de Claude Code al cerrar el turno tras compactar. El uso diario sigue siendo una condición de salida. [Notas de RC7](./RELEASE_2.6.0-rc.7.md#español).
