<a id="english"></a>

# Lore Plugin 2.6.0-rc.1 — Keep the garden open across hosts

> [README](../README.md) · [Español](#español)

This release brings session opening, compact continuation, and delegation checks to a shared contract across Claude Code, Codex, and OpenCode. Opening preserves the project contract, index, and state while trimming optional references when context is long.

Native Codex delegation reads the task message and validates its exact operation reference. Shell delegation recognizes the garden's Bash, PowerShell, and cmd launch forms. OpenCode refreshes opening context for each request, and its doctor distinguishes missing configuration from unreadable configuration.

Regression behavior is tested in the three adapters with local fixtures; existing installations need a new package copy to receive these changes. `LORE_NIVEL=off` disables the per-turn reminder, while opening and delegation remain active.

---

<a id="español"></a>

# Lore Plugin 2.6.0-rc.1 — Mantener abierto el jardín entre hosts

> [README](../README.md) · [English](#english)

Esta versión lleva la apertura de sesión, la continuidad tras compactar y la puerta de delegación a un contrato compartido en Claude Code, Codex y OpenCode. La apertura conserva el contrato, el índice y el estado del proyecto, y recorta referencias opcionales cuando el contexto es extenso.

La delegación nativa de Codex lee el mensaje de la tarea y valida su referencia exacta de operación. La puerta reconoce los lanzadores del jardín en Bash, PowerShell y cmd. OpenCode renueva el contexto de apertura para cada petición, y su diagnóstico distingue entre configuración ausente e ilegible.

La prueba de regresión se ejecuta en los tres adaptadores con fixtures locales; las instalaciones existentes requieren actualizar el paquete para recibir estos cambios. `LORE_NIVEL=off` desactiva el recordatorio por turno; la apertura y la puerta siguen activas.
