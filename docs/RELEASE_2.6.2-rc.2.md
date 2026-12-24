<a id="english"></a>

# Lore Plugin 2.6.2-rc.2 — What real use of the first build showed, fixed

> [README](../README.md) · [Español](#español)

The operation sheet now dates its step in progress and says how many tasks changed since it was written, when the session reopens and when a command moves the operation; `operation sheet` takes only what changes. The first operation of a project is born in `OPERACIONES.md`, so an edit by hand is stopped from the start; one that an earlier version left in `FASES.md` is noticed but not stopped until `operation migrate` moves it. The `opencode-sandbox` profile denies the terminal forms of leaving the folder and leaves an `AGENTS.md` there; it is still a list of denied commands, and a program of its own can read and write outside.

A change in the Lore of a project the routing names is told without saying the approval was missing: if the person approved it in the conversation the agent carries on, and if not it tells them. A step the kit asks for at the end of a turn also asks that the final answer stand on its own, with what was delivered and its links. When the guard stops a launch it offers the most recent planned task first and says how to register new work. The weight notice for `OPERACIONES.md` appears when the file crosses a band, `review` takes a list of findings, and an outside relaunch is recorded with `replaces`. The full list of changes, limits and commands is in [the CHANGELOG](../CHANGELOG.md).

This build is tested in Claude Code, Codex and OpenCode with disposable folders before it is installed. A host restart is required after updating; in Codex the guards need approval in `/hooks`, and in OpenCode `opencode service restart`.

---

<a id="español"></a>

# Lore Plugin 2.6.2-rc.2 — Lo que mostró el uso real de la primera compilación, corregido

> [README](../README.md) · [English](#english)

La hoja de la operación ahora fecha su paso en curso y dice cuántas tareas cambiaron desde que se escribió, al reabrir la sesión y cuando un comando mueve la operación; `operation sheet` acepta solo lo que cambia. La primera operación de un proyecto nace en `OPERACIONES.md`, así que una edición a mano se frena desde el principio; la que una versión anterior dejó en `FASES.md` se nota pero no se frena hasta que `operation migrate` la muda. El perfil de `opencode-sandbox` niega por la terminal las formas de salir de la carpeta y deja ahí un `AGENTS.md`; sigue siendo una lista de comandos denegados, y un programa propio puede leer y escribir afuera.

Un cambio en el Lore de un proyecto que el enrutamiento nombra se dice sin afirmar que faltó la aprobación: si la persona lo aprobó en la conversación el agente sigue, y si no, se lo cuenta. Un paso que el kit pide al cerrar el turno pide también que la respuesta final valga sola, con lo entregado y sus enlaces. Cuando la guardia frena un lanzamiento ofrece primero la tarea planificada más reciente y dice cómo registrar un trabajo nuevo. El aviso de peso de `OPERACIONES.md` sale cuando el archivo cruza un tramo, `review` acepta una lista de hallazgos, y un relanzamiento fuera se registra con `replaces`. La lista completa de cambios, límites y comandos está en [el CHANGELOG](../CHANGELOG.md).

Esta compilación se prueba en Claude Code, Codex y OpenCode con carpetas desechables antes de instalarse. Requiere reiniciar el host después de actualizar; en Codex las guardias necesitan aprobación en `/hooks`, y en OpenCode `opencode service restart`.
