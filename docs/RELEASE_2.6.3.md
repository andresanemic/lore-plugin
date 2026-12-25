<a id="english"></a>

# Lore Plugin 2.6.3 — A README that shows the kit working, and five security alerts closed

> [README](../README.md) · [Español](#español)

The README opens with what the kit does: correct your AI once, keep it for every session, project and model. Right below it says what the kit cannot guarantee. A four-panel strip and a short example show it working before anything is installed, the installation gives the commands for the three hosts first and folds the rest, and each kind of reader has a row that says where to start. The 90-second guide is retired, because the README now does that job.

Five code-scanning alerts on 2.6.2 are closed, together with the other places of the same kind found while fixing them. None of these changes alters what the kit does: each function returns what it returned in 2.6.2, compared case by case. What changes is how long they take with unusual input. A command with several wildcards against a long file name could hold a guard for close to a minute and now takes milliseconds, and so does a delivery with thousands of HTML comments left open.

The automated suite passes, and this version is tested on Windows, Linux and macOS. No action is required beyond updating: restart the host afterwards, approve the guards again in `/hooks` if Codex asks, and in OpenCode stop the service before installing and start it again. No installer and no skill text changes in this version, and it was not run again host by host before publishing.

Two limits stay as they were in 2.6.2. An HTML comment left open does not hide what follows it, although a browser would; closing that would make any report that mentions `<!--` lose its answers. A command of tens of thousands of characters that repeats many variables can still take seconds in a guard.

<a id="español"></a>

# Lore Plugin 2.6.3 — Un README que muestra el kit funcionando, y cinco alertas de seguridad cerradas

> [README](../README.md) · [English](#english)

El README abre con lo que el kit hace: corrige a tu IA una vez y consérvalo en cada sesión, proyecto y modelo. Justo debajo dice lo que el kit no puede garantizar. Una tira de cuatro cuadros y un ejemplo corto lo muestran funcionando antes de instalar nada, la instalación da primero los comandos de los tres hosts y pliega el resto, y cada tipo de lector tiene una fila que dice por dónde empezar. La guía de 90 segundos se retira, porque ese trabajo lo hace ahora el README.

Se cierran cinco alertas del análisis de código sobre la 2.6.2, junto con los otros lugares de la misma clase que aparecieron al corregirlas. Ninguno de estos cambios altera lo que el kit hace: cada función devuelve lo que devolvía en la 2.6.2, comparado caso por caso. Lo que cambia es cuánto tardan con una entrada rara. Un comando con varios comodines contra un nombre de archivo largo podía retener una guardia cerca de un minuto y ahora tarda milisegundos, igual que una entrega con miles de comentarios HTML sin cerrar.

La suite automática pasa, y esta versión está probada en Windows, Linux y macOS. No requiere ninguna acción fuera de actualizar: reinicia el host después, aprueba otra vez las guardias en `/hooks` si Codex lo pide, y en OpenCode detén el servicio antes de instalar y vuelve a iniciarlo. En esta versión no cambia ningún instalador ni el texto de ninguna skill, y no se volvió a correr host por host antes de publicar.

Dos límites quedan como estaban en la 2.6.2. Un comentario HTML sin cerrar no esconde lo que le sigue, aunque un navegador sí lo haría; cerrarlo haría que cualquier informe que mencione `<!--` pierda sus respuestas. Un comando de decenas de miles de caracteres que repite muchas variables todavía puede tardar segundos en una guardia.
