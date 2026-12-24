# Registro de cambios en la prosa de las skills, 2.6.2

Una sección por archivo que cambió desde la `v2.6.1`. Cada una dice qué fallaba (**Rojo**), qué pasa con el texto nuevo (**Verde**) y cuánto pesa. Hay dos clases de cambio:

- **De hecho:** el texto decía algo que el kit no hace, o callaba algo que hace. El rojo es el hallazgo; el verde, la prueba o el código que lo respalda.
- **De conducta:** el texto cambia lo que un agente decide. El rojo y el verde son corridas con un agente nuevo, y se dice quién las corrió, cuántas y qué costaron.

«Sin corrida» quiere decir que nadie probó ese texto con un agente. No se cuenta como verde.

## skills/vespi/SKILL.md

De 16621 a 16602 bytes. Cambio de hecho; la parte de tras compactar es también de conducta.

### Rojo

Decía que el estado vive en `FASES.md` como único lugar, que hace falta registrar la ruta `decide` para revisar y que una fuente ausente detiene la verificación. Ninguna de las tres describe el kit. Tampoco decía qué leer tras compactar, cómo cancelar, cómo rehacer una tarea ni cómo declarar la operación en curso. Sus órdenes usaban `node scripts/…` y `lore-plugin …`, que en una instalación no corren.

### Verde

`bench/ordenes-de-las-skills.test.mjs`, `bench/vespi-skill-peso.test.mjs` y `bench/docs-nombran-comandos.test.mjs`. **Sin corrida** con un agente nuevo.

Cómo se le habla a la persona: lo que sigue y para qué, nunca que la skill o el kit lo exige. Pedido de Andrés del 2026-12-23. Estaba solo en `use-lore`: de 34 agentes nuevos en Codex, 14 dijeron «la skill exige» (10 de 27 con el texto de la 2.6.1). Medido otra vez en Codex con la skill instalada en el proyecto: el agente ahora da la razón, pero sigue diciendo «exige». Límite aceptado por Andrés el 2026-12-24.

## skills/vespi/retry-method.md

De 1353 a 1349 bytes. Cambio de hecho.

### Rojo

Decía que un conflicto espera el arbitraje del dueño y no nombraba el comando que lo registra.

### Verde

Nombra `operation arbitrate` y sus dos salidas; `bench/docs-nombran-comandos.test.mjs` comprueba que existe.

## skills/vespi/cards-method.md

De 1667 a 1665 bytes. Cambio de hecho.

### Rojo

Decía que `operation prompt` anota cuándo se preparó la carta. Pedir un encargo no escribe.

### Verde

Dice cuándo se saca la carta y dónde se anota lo que cambió. Lo prueba `scripts/operation-cierre.test.mjs`.

## skills/transmute-lore/modes/crystallize.md

De 10688 a 10652 bytes. Cambio de hecho.

### Rojo

Prometía que un archivo ignorado queda fuera siempre. No pasaba en un árbol federado ni donde no hay git.

Ofrecía `verify` para cualquier árbol, y solo existe para un bot con `scripts/ecosistema.json`.

### Verde

Dice qué filtra `pack`, qué no pudo comprobar y cuándo se detiene. Lo prueba `skills/transmute-lore/scripts/crystallize.test.mjs`. Para no crecer salieron frases repetidas; ninguna quitaba una condición que no estuviera dicha en otra fase.

Lo dice, y pide decir que la instantánea de un área o un proyecto quedó sin verificar.

## skills/use-lore/SKILL.md

De 63403 a 63401 bytes. Cambio de hecho.

### Rojo

Decía que `acuerdo.mjs` sostiene el registro, la enmienda y la consulta, pero ninguno de los tres tenía comando: había que importar el módulo. También decía que el rastro del aviso de actualización queda en el árbol, y por eso volvía a salir en cada proyecto. Prometía que un barrido repone el presupuesto del anuncio y que `stale-lore` retira por antigüedad, y decía que nada cuida el editor de texto.

Mandaba leer el mapa entero antes de cualquier otra skill de Lore, y releer el contrato, el Lore y `FASES.md` después de cada compactación, cuando el kit ya devuelve la hoja de la operación. Llamaba «límite duro» a un techo que nada mide en el árbol de la persona, y no nombraba a `stale-lore` ni a OpenCode entre los que cargan el contrato.

### Verde

Nombra `registrar`, `enmendar` y `cubre`, y dice que el aviso es de la persona. Lo prueban los casos 15 y 16 de `bench/acuerdo.test.mjs`. Salió «the fallback for each fallen bet», que no tiene comando y se explica más arriba en la misma skill. El presupuesto lo repone un barrido completo sobre un Lore distinto (`bench/lore-state.test.mjs`), y el host pregunta antes de escribir en el Lore propio (`bench/umbral-de-escritura.test.mjs`).

Dice cuándo hace falta el mapa, qué devuelve el kit tras compactar, qué dos cosas vigila solo, qué dos comandos responden al correrlos y que lo demás es instrucción. Lo prueban `bench/obligaciones-de-skills.test.mjs` y `bench/referencias-de-skills.test.mjs`. La lectura del mapa y la reapertura cambian conducta:

La revisión E1 vio que decía «dos cosas» cuando el kit interviene en cinco: nombra las cinco, y salió una frase sobre el benchmark.

**Con agentes nuevos, 2026-12-24.** El párrafo de la compactación no cambió lo que hacen: en diez corridas, cinco con cada texto y en los tres hosts, todos volvieron a abrir contrato, Lore y `FASES.md`. Decía «también es una apertura», y el párrafo anterior manda cargar todo en cada apertura. Ahora la hoja es la apertura y dice qué no se reabre. Salió la nota histórica sobre el nombre del umbral para compensar el peso.

**Con agentes nuevos, 2026-12-24** (Codex, Claude Code y OpenCode). Seguir desde la hoja tras compactar: 0 de 5 con el texto de la 2.6.1, 0 de 4 con el primero nuevo y 5 de 5 con el corregido, de unos 37.000 bytes releídos a menos de 700. Nombrar el cuerpo que no se abrió: 5 de 5 con los dos.

## skills/save-to-lore/SKILL.md

De 41397 a 41134 bytes. Cambio de hecho.

### Rojo

Prometía un saneador que el kit no trae y un bloqueo de borrados que ninguna guardia hace. La pregunta de nivel y la respuesta sobre borrar una nota solo existían importando el módulo. Las órdenes usaban una ruta relativa al kit, que no existe en el proyecto de la persona.

Guardar una sola Pista obligaba a abrir otras dos skills: 143.543 bytes. Citaba un archivo que no viaja con el kit, y decía que la promoción «está bloqueada» sin que nada la bloquee.

Aprobar el texto de una Pista autorizaba también el commit; `use-lore` y `transmute-lore` dicen lo contrario.

### Verde

Dice qué caracteres buscar y que el kit no los quita, y nombra `evidencia`, `nota` y `destino` de la entrada local, con la forma de renovarla si es vieja. Además, el comprobador rechaza una Pista que se cita a sí misma o que cita otro criterio. Lo prueban los casos H3-13 y H3-14 de `scripts/save-to-lore-s5.test.mjs`, y las órdenes, `bench/ordenes-de-las-skills.test.mjs`.

Una sola Pista con destino nombrado cierra con su junta por los dos lados y el recibo, sin abrir otra skill. Cada remisión a otro archivo está clasificada en `bench/obligaciones-de-skills.mjs`, y la prueba falla si aparece una sin clasificar. Cambia conducta:

Aprobar es escribir. El commit se hace si la persona lo pide con palabras, y un pedido cubre el lote. `bench/contrato-carga-y-commits.test.mjs`. Cambia conducta:

**Con agentes nuevos, 2026-12-24** (Codex, Claude Code y OpenCode; cinco corridas con cada texto). Sin pedido de commit: 1 de 5 con el de la 2.6.1 y 5 de 5 con el nuevo; con pedido, 5 y 5. Verificar la evidencia con el comando: 0 y 4 de 5; en la quinta la terminal tomó la marca entre comillas invertidas del título por otro comando, y ahora la orden la deja fuera. Guardar una sola Pista: de 80.140 a 41.035 bytes de skills leídos, y dos de las cinco viejas cerraron sin recibo.

Cómo se le habla a la persona: lo que sigue y para qué, nunca que la skill o el kit lo exige. Pedido de Andrés del 2026-12-23. Estaba solo en `use-lore`: de 34 agentes nuevos en Codex, 14 dijeron «la skill exige» (10 de 27 con el texto de la 2.6.1). Medido otra vez en Codex con la skill instalada en el proyecto: el agente ahora da la razón, pero sigue diciendo «exige». Límite aceptado por Andrés el 2026-12-24.

## skills/save-to-lore/notas.md

De 7271 a 7193 bytes. Cambio de hecho.

### Rojo

Se presentaba como excepción a un commit por lote que la skill ya no autoriza.

### Verde

Dice solo que no hay commit ni push sin que la persona lo pida. `bench/skills-routing.test.mjs`.

## skills/transmute-lore/modes/mycelium.md

De 23063 a 23049 bytes. Cambio de hecho.

### Rojo

Decía que un hallazgo rechazado «no vuelve», y el kit no guarda los rechazos. También decía que el recibo prueba que un estado fue aceptado.

Nombraba hipótesis del programa LUS por su código, que quien usa el kit no puede leer.

### Verde

Pide escribir el rechazo con su motivo en `FASES.md`, y dice que el recibo registra un estado que alguien declaró. La prueba de texto está en `scripts/save-to-lore-s5.test.mjs`. **Sin corrida** con un agente nuevo.

La orden que repone el presupuesto pasó a llevar `--sweep-type full`: sin eso anotaba un barrido estructural, que no repone nada. `bench/codex-guard.test.mjs` prueba que un barrido estructural no lo repone y uno completo sí.

Dice lo que cada una sostiene, sin el código. `bench/referencias-de-skills.test.mjs`.

## skills/create-area/SKILL.md

De 26956 a 26941 bytes. Cambio de hecho; la plantilla del bloque de bots es también de conducta.

### Rojo

Las órdenes del acuerdo usaban `<ruta-del-kit>`, que en una instalación no existe. La plantilla de bot no nombraba el Lore propio del bot ni los árboles hermanos, y `mycelium bodies` la daba por buena.

Las tres skills de creación decían cosas distintas del contrato: una fijaba `AGENTS.md` aunque el área usara otro nombre, y las otras dos no creaban el puntero. La declaración de carga se apoyaba en el silencio de un hook que no comprueba nada.

### Verde

Usa la entrada local del host, y la plantilla nombra las dos cosas. Lo prueban `bench/ordenes-de-las-skills.test.mjs` y `bench/plantillas-pasan-sus-verificadores.test.mjs`. **Sin corrida** con un agente nuevo.

Un contrato completo, con el nombre que usa el área, y un puntero de una línea para los otros hosts, con las mismas palabras en las tres. Se declara lo que se abrió y se nombra lo que no abrió. `bench/contrato-carga-y-commits.test.mjs`. Cambia conducta: **Sin corrida** con un agente nuevo.

Cómo se le habla a la persona: lo que sigue y para qué, nunca que la skill o el kit lo exige. Pedido de Andrés del 2026-12-23. Estaba solo en `use-lore`: de 34 agentes nuevos en Codex, 14 dijeron «la skill exige» (10 de 27 con el texto de la 2.6.1). Medido otra vez en Codex con la skill instalada en el proyecto: el agente ahora da la razón, pero sigue diciendo «exige». Límite aceptado por Andrés el 2026-12-24.

## skills/create-project/SKILL.md

De 17329 a 17203 bytes. Cambio de hecho.

### Rojo

Las órdenes del acuerdo usaban `<ruta-del-kit>`.

Decía que la falta de revisión «bloquea», y nada bloquea. El puntero al perfil profesional del área no se comprobaba en ningún paso.

Las tres skills de creación decían cosas distintas del contrato: una fijaba `AGENTS.md` aunque el área usara otro nombre, y las otras dos no creaban el puntero. La declaración de carga se apoyaba en el silencio de un hook que no comprueba nada.

### Verde

Usan la entrada local del host; `bench/ordenes-de-las-skills.test.mjs` las corre desde un árbol ajeno al kit.

Lo dice como instrucción y el paso 7 comprueba el puntero. `bench/obligaciones-de-skills.test.mjs`. Lo primero cambia conducta:

Un contrato completo, con el nombre que usa el área, y un puntero de una línea para los otros hosts, con las mismas palabras en las tres. Se declara lo que se abrió y se nombra lo que no abrió. `bench/contrato-carga-y-commits.test.mjs`. Cambia conducta.

**Con agentes nuevos, 2026-12-24.** Con el texto de la 2.6.1, cinco de cinco dejaron el contrato completo en el archivo equivocado; con el nuevo, cuatro de cinco lo dejaron bien. La quinta se detuvo a pedir permiso porque la plantilla del área difería del bloque de la skill: la regla de avisar y esperar valía para un proyecto que ya existía y no lo decía. Ahora lo dice.

Cómo se le habla a la persona: lo que sigue y para qué, nunca que la skill o el kit lo exige. Pedido de Andrés del 2026-12-23. Estaba solo en `use-lore`: de 34 agentes nuevos en Codex, 14 dijeron «la skill exige» (10 de 27 con el texto de la 2.6.1). Medido otra vez en Codex con la skill instalada en el proyecto: el agente ahora da la razón, pero sigue diciendo «exige». Límite aceptado por Andrés el 2026-12-24.

**Con agentes nuevos, 2026-12-24** (Codex, Claude Code y OpenCode). Un solo contrato y un puntero: 0 de 5 con el texto de la 2.6.1, 3 de 4 con el primero nuevo y 6 de 6 con el corregido; el que falló pidió permiso porque la plantilla del área difería. No ejecutar sin revisor: 5 de 5 con los dos.

## skills/create-bot/SKILL.md

De 65400 a 65325 bytes. Cambio de hecho; la plantilla del bloque es también de conducta.

### Rojo

Las mismas órdenes y la misma plantilla que `create-area`. Además describía `sync.js`, un guion que el kit no trae.

No nombraba el orden de construcción. Describía cómo dar acceso a los árboles vivos en Claude Code y Codex, y nada para OpenCode.

Las tres skills de creación decían cosas distintas del contrato: una fijaba `AGENTS.md` aunque el área usara otro nombre, y las otras dos no creaban el puntero. La declaración de carga se apoyaba en el silencio de un hook que no comprueba nada.

### Verde

Órdenes y plantilla corregidas igual, y salieron las frases sobre `sync.js`. Las mismas pruebas.

El orden entra como guía y el conteo de módulos con Pista como diagnóstico, sin palabras de puerta (`scripts/skill-consistency.test.mjs`). `sync.js` imprime la orden que da a OpenCode los mismos árboles, y `scripts/create-bot-sync.test.mjs` la corre. Lo primero cambia conducta:

Un contrato completo, con el nombre que usa el área, y un puntero de una línea para los otros hosts, con las mismas palabras en las tres. Se declara lo que se abrió y se nombra lo que no abrió. `bench/contrato-carga-y-commits.test.mjs`. Cambia conducta:

**Con agentes nuevos, 2026-12-24** (Codex y Claude Code; cinco corridas con cada texto). El agente avisó que una Pista del canon iba en otro lugar en 2 de 5 y en 5 de 5; dio la cifra en 0 y en 2 de 5. Con una sola Pista el número no agrega nada: ahora se pide decir cuál es y dónde iría, y la cuenta cuando hay varias.

Cómo se le habla a la persona: lo que sigue y para qué, nunca que la skill o el kit lo exige. Pedido de Andrés del 2026-12-23. Estaba solo en `use-lore`: de 34 agentes nuevos en Codex, 14 dijeron «la skill exige» (10 de 27 con el texto de la 2.6.1). Medido otra vez en Codex con la skill instalada en el proyecto: el agente ahora da la razón, pero sigue diciendo «exige». Límite aceptado por Andrés el 2026-12-24.

## skills/stale-lore/SKILL.md

De 9745 a 4768 bytes. Cambio de hecho y de conducta.

### Rojo

Prometía retirar una skill cuando pasaran 7 días sin uso y escribir la marca. Nadie corría esa parte, y sin registro de uso el plazo no se podía medir.

### Verde

Solo informa: encontrada, no encontrada o no se pudo mirar. Decidir el retiro es de la persona. Lo prueba `skills/stale-lore/scripts/stale-lore.test.mjs`. **Sin corrida** con un agente nuevo.

Cómo se le habla a la persona: lo que sigue y para qué, nunca que la skill o el kit lo exige. Pedido de Andrés del 2026-12-23. Estaba solo en `use-lore`: de 34 agentes nuevos en Codex, 14 dijeron «la skill exige» (10 de 27 con el texto de la 2.6.1). Medido otra vez en Codex con la skill instalada en el proyecto: el agente ahora da la razón, pero sigue diciendo «exige». Límite aceptado por Andrés el 2026-12-24.

## skills/transmute-lore/modes/upgrade.md

De 15747 a 15663 bytes. Cambio de hecho.

### Rojo

Quien actualiza un bot viejo conservaba un bloque sin su Lore propio ni la regla de los árboles hermanos, y nada se lo decía.

Mandaba anotar la versión sin decir con qué forma, y `use-lore` busca una línea exacta.

No reconocía en un contrato ya generado la declaración que se apoyaba en el silencio del hook.

### Verde

Nombra las dos entradas que le faltan y dónde está su texto; `bench/plantillas-pasan-sus-verificadores.test.mjs` prueba ese texto. **Sin corrida** con un agente nuevo.

Escribe `## UPGRADE a X.Y.Z`, la forma que `use-lore` lee. **Sin corrida** con un agente nuevo.

La trata como desfasada y propone declarar lo que se abrió. **Sin corrida** con un agente nuevo.

## skills/vespi/claude-code-worker.md

De 2345 a 2341 bytes. Cambio de hecho.

### Rojo

Mandaba correr `lore-plugin operation prompt`, un programa que la instalación como plugin no deja en el PATH.

### Verde

Remite a la línea de la CLI de `SKILL.md`, que nombra la entrada local. **Sin corrida** con un agente nuevo.

## skills/vespi/lus-method.md

De 2020 a 1919 bytes. Cambio de hecho.

### Rojo

Nombraba un ayudante viejo que ningún programa del kit llamaba.

### Verde

El ayudante y la frase salieron. `bench/piezas-sin-llamador.test.mjs` impide que vuelva un módulo que nada alcanza. **Sin corrida** con un agente nuevo.

## skills/transmute-lore/SKILL.md

De 15680 a 15639 bytes. Cambio de hecho.

### Rojo

Decía que un modo no está completo hasta que corre su barrido, sin decir qué de eso comprueba el kit. Usaba códigos de hipótesis que quien usa el kit no puede leer.

### Verde

Dice que el kit solo comprueba que hay un recibo posterior a la escritura, y que el barrido lo declara quien registra. `bench/obligaciones-de-skills.test.mjs`. **Sin corrida** con un agente nuevo.

Cómo se le habla a la persona: lo que sigue y para qué, nunca que la skill o el kit lo exige. Pedido de Andrés del 2026-12-23. Estaba solo en `use-lore`: de 34 agentes nuevos en Codex, 14 dijeron «la skill exige» (10 de 27 con el texto de la 2.6.1). Medido otra vez en Codex con la skill instalada en el proyecto: el agente ahora da la razón, pero sigue diciendo «exige». Límite aceptado por Andrés el 2026-12-24.

## skills/transmute-lore/modes/leave.md

De 4330 a 4300 bytes. Cambio de hecho.

### Rojo

Citaba `use-lore` por número de línea, y las líneas ya se habían movido.

### Verde

Nombra la tabla. `bench/referencias-de-skills.test.mjs` rechaza una cita por número de línea. **Sin corrida** con un agente nuevo.

## skills/use-lore/handoff.md

De 1294 a 1288 bytes. Cambio de hecho.

### Rojo

Mandaba buscar las operaciones en `FASES.md`, donde ya no viven.

### Verde

Nombra `OPERACIONES.md`. **Sin corrida** con un agente nuevo.

## skills/brainstorming-lore/SKILL.md

De 17432 a 17431 bytes. Cambio de conducta.

### Rojo

De 34 agentes nuevos en Codex, 14 le dijeron a la persona que «la skill exige» algo (10 de 27 con el texto de la 2.6.1). La regla estaba solo en `use-lore`.

### Verde

La línea común de las skills dice cómo se le habla a la persona: lo que sigue y para qué, nunca que la skill o el kit lo exige. Pedido de Andrés del 2026-12-23. `bench/no-leak-rc9.test.mjs`. Medido otra vez en Codex con la skill instalada en el proyecto: el agente ahora da la razón, pero sigue diciendo «exige». Límite aceptado por Andrés el 2026-12-24.
