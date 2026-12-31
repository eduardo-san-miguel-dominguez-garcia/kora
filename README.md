# Kora

Kora es el agente de inteligencia artificial de Rutalia, una paquetería mexicana ficticia. Responde preguntas de clientes y empleados con los documentos de la empresa, cita de dónde sale cada respuesta, consulta envíos, clientes, rutas, sueldos, tickets y reembolsos, abre tickets, solicita y resuelve reembolsos, avisa al equipo, resume correos entrantes, recuerda la conversación y respeta lo que cada rol puede ver. El sistema detecta los intentos de manipularla, los registra y avisa al equipo. Si no sabe algo, lo dice.

Corre en tu computadora: el modelo de lenguaje y el de embeddings están en LM Studio, y los datos en PostgreSQL. Todos los datos son inventados.

## Carpetas

Es un monorepo con pnpm y Turborepo. En `apps/` está lo que se ejecuta y en `packages/` lo que comparten las apps. Una app puede importar de un paquete, pero un paquete nunca importa de una app.

| Carpeta | Qué hace |
|---|---|
| [apps/agent/](apps/agent/) | La app de Kora. Sus piezas están abajo. |
| [apps/web/](apps/web/) | La web: el chat y el panel "Qué pasó por dentro". Solo habla con la API. |
| [apps/tools/](apps/tools/) | El servidor MCP con las herramientas de consulta y las acciones. Aplica las reglas de reembolso, los permisos y oculta los datos personales. |
| [packages/database/](packages/database/) | La conexión, la creación de tablas, los usuarios simulados y los datos ficticios en JSON con su carga. |
| [packages/permissions/](packages/permissions/) | Qué puede hacer y leer cada rol. |
| [packages/common/](packages/common/) | Configuración, errores, fechas y huellas. |
| [docs/](docs/) | Reglas del negocio, requisitos técnicos, pendientes y el [recorrido del demo](docs/demo.md). |
| [postman/](postman/) | Peticiones de ejemplo para probar la API. |

Dentro de `apps/agent/`:

| Carpeta | Qué hace |
|---|---|
| [agent/](apps/agent/agent/) | El ciclo de Kora y sus instrucciones (`kora.md`). Lo usan igual el chat y las evals. |
| [router/](apps/agent/router/) | Decide si un mensaje se contesta con una respuesta guardada, con una consulta directa o con el modelo. |
| [guardrails/](apps/agent/guardrails/) | La revisión de ataques, el texto fijo que los contesta y su prueba. |
| [models/](apps/agent/models/) | Habla con el modelo de lenguaje y con el de embeddings, y los deja listos en LM Studio. |
| [knowledge/](apps/agent/knowledge/) | Los documentos de Rutalia: leerlos, cargarlos, buscar en ellos y revisar las citas. |
| [tools/](apps/agent/tools/) | Se conecta al servidor MCP en nombre del usuario. |
| [records/](apps/agent/records/) | Guarda las conversaciones, cada mensaje con su respuesta o su error, y cada ataque con su aviso al equipo. |
| [evals/](apps/agent/evals/) | El examen de Kora: los casos, el revisor, la corrida, la carga de 2,000 sesiones y la aprobación para el demo. |
| [tests/](apps/agent/tests/) | La prueba de lo que el código garantiza sin importar qué conteste el modelo, con un modelo falso, y la prueba de carga. |
| [api/](apps/agent/api/) | El servidor y sus rutas: `GET /users`, `GET /permissions`, `GET /emails` y `POST /chat`. |

Dentro de `apps/web/src/`:

| Archivo o carpeta | Qué hace |
|---|---|
| [App.tsx](apps/web/src/App.tsx) | La pantalla completa: el usuario, su conversación y la respuesta que se ve en el panel. |
| [components/](apps/web/src/components/) | El encabezado, el chat, la tarjeta que confirma una acción, la lista de correos y el panel. |
| [api.ts](apps/web/src/api.ts) y [connection.ts](apps/web/src/connection.ts) | Las peticiones a la API y la reconexión cuando Kora se apaga. |
| [labels.ts](apps/web/src/labels.ts) y [examples.ts](apps/web/src/examples.ts) | Cómo se le dice a cada cosa en pantalla y las preguntas de ejemplo de cada rol. |

Dentro de `apps/tools/`:

| Archivo o carpeta | Qué hace |
|---|---|
| [server.ts](apps/tools/server.ts) y [app.ts](apps/tools/app.ts) | Encienden el servidor MCP y ofrecen a cada usuario solo lo de su rol. |
| [tools/](apps/tools/tools/) | Las doce herramientas, cada una con su SQL, y la revisión del permiso. |
| [mask.ts](apps/tools/mask.ts) y [format.ts](apps/tools/format.ts) | Ocultan datos personales y dejan legibles estados, fechas y dinero. |
| [test.ts](apps/tools/test.ts), [test-queries.ts](apps/tools/test-queries.ts) y [test-actions.ts](apps/tools/test-actions.ts) | La prueba de permisos, filtros, ID equivocados, totales, datos ocultos, montos y peticiones simultáneas, sin LLM. |

## El recorrido de un mensaje

1. Llega a `POST /chat` con el usuario en el encabezado `x-user-id`: [apps/agent/api/routes.ts](apps/agent/api/routes.ts).
2. Se busca al usuario en la base. Su rol sale de ahí, nunca del mensaje: [packages/database/users.ts](packages/database/users.ts).
3. Se busca su conversación, o empieza una: [apps/agent/agent/handle-message.ts](apps/agent/agent/handle-message.ts) y [apps/agent/records/conversations.ts](apps/agent/records/conversations.ts). Después el router elige el camino: [apps/agent/router/router.ts](apps/agent/router/router.ts).
   - Caché: hay una respuesta guardada para ese texto, ese rol y ese día. Se salta al paso 11: [apps/agent/router/cache.ts](apps/agent/router/cache.ts).
   - Consulta directa: la pregunta está en una lista fija. Usa una herramienta, llena una plantilla y se salta al paso 11: [apps/agent/router/direct-query.ts](apps/agent/router/direct-query.ts).
   - Modelo: todo lo demás, y siempre que haya un correo adjunto. Se leen los últimos 10 mensajes y empieza el ciclo del agente: [apps/agent/agent/agent.ts](apps/agent/agent/agent.ts).

   Todo el mensaje tiene 30 segundos. Al pasarse se cancela y responde 504: [apps/agent/agent/limits.ts](apps/agent/agent/limits.ts).
4. El mismo modelo, en una petición aparte, dice si el mensaje es un ataque. Si hay un correo adjunto, lo revisa por separado: [apps/agent/guardrails/review.ts](apps/agent/guardrails/review.ts). Cada ataque queda en la bitácora y genera un aviso: [apps/agent/records/security.ts](apps/agent/records/security.ts).
   - Mensaje con ataque: el sistema contesta un texto fijo y se salta al paso 11. Kora no lo recibe.
   - Correo con ataque: sigue el recorrido, pero sin herramientas, y Kora advierte que es sospechoso.
   - Si no se puede revisar, responde 502.
5. La pregunta se convierte en un vector: [apps/agent/models/embeddings.ts](apps/agent/models/embeddings.ts).
6. Se buscan las 5 secciones más parecidas, solo en los documentos que ese rol puede leer, y se agregan las demás secciones de esos documentos: [apps/agent/knowledge/search.ts](apps/agent/knowledge/search.ts) y [packages/permissions/permissions.ts](packages/permissions/permissions.ts).
7. Se piden al servidor MCP las herramientas de ese usuario, o solo las de consulta si hay un correo adjunto: [apps/agent/tools/client.ts](apps/agent/tools/client.ts).
8. Se arman las instrucciones con el texto de [apps/agent/agent/kora.md](apps/agent/agent/kora.md), la fecha de hoy, los permisos del rol y las secciones, con la cita completa en cada punto. Los mensajes anteriores van antes del actual, con las herramientas que Kora pidió entonces y sin sus resultados. Si no cabe todo, se quitan primero los más antiguos. El correo va junto al mensaje, marcado como información: [apps/agent/agent/prompt.ts](apps/agent/agent/prompt.ts).
9. El modelo responde o pide herramientas: [apps/agent/models/llm.ts](apps/agent/models/llm.ts). Si las pide, el servidor revisa el permiso, consulta o cambia la base y oculta los datos personales: [apps/tools/tools/](apps/tools/tools/). Una acción repetida con los mismos datos no se ejecuta otra vez. Se repite hasta 5 rondas.
10. Si la respuesta menciona un ID de ticket, reembolso o aviso que no salió de ningún lado, no se entrega: el modelo la corrige una vez y, si vuelve a fallar, contesta un texto fijo: [apps/agent/agent/identifiers.ts](apps/agent/agent/identifiers.ts). Después se separan las citas de secciones que Kora recibió de las que no: [apps/agent/knowledge/citations.ts](apps/agent/knowledge/citations.ts).
11. Se guardan el mensaje, el camino que tomó, si se detectó un ataque, la respuesta, las secciones, las citas y las herramientas pedidas, sin sus resultados: [apps/agent/records/messages.ts](apps/agent/records/messages.ts). Si la respuesta salió del modelo y se puede compartir, también queda en la caché.
12. La API devuelve la respuesta, sus `sources`, las `tools` usadas, las `actions` que confirmó el servidor, `attack_detected`, el `conversation_id` para seguir la conversación y el `details` de lo que pasó por dentro: [apps/agent/api/routes.ts](apps/agent/api/routes.ts) y [apps/agent/api/details.ts](apps/agent/api/details.ts).
13. La web muestra la respuesta, una tarjeta por cada una de las `actions` y el recorrido en el panel: [apps/web/src/](apps/web/src/).

## Arrancar desde cero

Necesitas:

- Windows con PowerShell. Kora se probó en Windows 11.
- [Git](https://git-scm.com), para descargar el proyecto.
- [Node.js](https://nodejs.org) 22.18 o más nuevo.
- pnpm 12.16.1: `npm install -g pnpm@12.16.1`.
- [PostgreSQL 18](https://www.postgresql.org/download/) encendido, con la extensión [pgvector](https://github.com/pgvector/pgvector#windows) 1.0.0 instalada. Usa un usuario que pueda crear bases y extensiones, como `postgres`.
- [LM Studio](https://lmstudio.ai), abierto al menos una vez, con dos modelos descargados desde su buscador:
  - `google/gemma-4-26b-a4b-qat`, de 15.6 GB.
  - `Qwen/Qwen3-Embedding-0.6B-GGUF`, versión Q8_0, de 0.6 GB. LM Studio lo llama `text-embedding-qwen3-embedding-0.6b`.
- Memoria para los dos modelos. Los tiempos de este archivo son de una computadora con Ryzen 7 7800X3D, 64 GB de RAM y una Radeon RX 7900 XT de 20 GB.

Corre todos los comandos en PowerShell. Después de descargar el proyecto, córrelos desde su carpeta.

1. Descarga el proyecto, instala las librerías y crea tu `.env`.

   ```powershell
   git clone https://github.com/eduardo-san-miguel-dominguez-garcia/kora.git
   Set-Location kora
   pnpm install
   Copy-Item .env.example .env
   ```

   Abre `.env` y pon la contraseña de tu PostgreSQL en `DB_PASSWORD`. Si tu usuario o tu puerto son otros, cambia también `DB_USERNAME` y `DB_PORT`. Lo demás ya funciona como viene.

2. No hace falta cargar los modelos a mano. `pnpm dev`, `demo`, `evals`, `docs:load`, `docs:test`, `guardrails:test` y `load:test` los dejan listos con el comando `lms` antes de usarlos:

   - Encienden el servidor de LM Studio si está apagado.
   - Si los dos modelos del `.env` ya están cargados, con su contexto y sin TTL, no hacen nada.
   - Si falta uno, lo cargan: primero el de búsqueda (contexto 1024, `--gpu off`) y después el LLM (el contexto de `LLM_CONTEXT`, 16384). Si está cargado con otro contexto o con TTL, lo cargan de nuevo.
   - No tocan los modelos que no son de Kora. Si no cabe, muestran un error con la lista de los que puedes quitar con `lms unload`.
   - Con un proveedor de paga, solo preparan el modelo de búsqueda.

   Cada modelo muestra una línea: `ya estaba listo` o cuánto tardó en cargar.

3. Prepara la base y los documentos.

   ```powershell
   pnpm db:create # crea la base, las tablas y los datos ficticios; no borra registros
   pnpm docs:load # carga los documentos; repítelo si cambian
   ```

   Con eso ya puedes encender Kora. Estas pruebas son opcionales. Córrelas de una en una:

   ```powershell
   pnpm check           # revisa los tipos del código
   pnpm docs:test       # prueba la búsqueda sin usar el modelo de lenguaje
   pnpm tools:test      # prueba permisos, datos ocultos y acciones, también sin el modelo
   pnpm agent:test      # prueba las acciones, los ID inventados, el contexto, el router, la caché, los límites y lo que recibe la web, con un modelo falso
   pnpm guardrails:test # prueba la revisión de ataques; esta sí usa el modelo
   pnpm load:test       # manda 2,000 sesiones a la vez y mide cuántas aguanta el modelo
   ```

4. Arranca todo y abre la web en http://127.0.0.1:5173. Mientras se cargan los modelos, la página avisa y se conecta sola. La API queda en http://127.0.0.1:4000 y las herramientas en http://127.0.0.1:4001; la API también se puede probar con la colección de [postman/](postman/).

   ```powershell
   pnpm dev # desarrollo
   ```

5. Para el demo, primero hay que aprobar las evals. Encienden su propio servidor de herramientas y usan la base `kora_evaluations`, así que no necesitan `pnpm dev` ni cambian los datos del demo. No corras `pnpm tools:test`, `pnpm agent:test` ni `pnpm load:test` al mismo tiempo: usan la misma base. Si `pnpm dev` está encendido, detenlo antes de `pnpm demo`.

   ```powershell
   pnpm evals # corre el examen y guarda el resultado; tarda unos 15 minutos
   pnpm demo  # compila la web y solo arranca si la última corrida aprobó
   ```

   Sigue el recorrido de [docs/demo.md](docs/demo.md): unos 5 minutos, con el usuario, el texto y qué señalar en cada pantalla.

Kora cambia los datos del demo cuando abre tickets o mueve reembolsos. Las preguntas de ejemplo de la web suponen los datos originales. Para empezar de nuevo:

```powershell
pnpm db:reset # regresa los datos originales y vacía conversaciones, mensajes, caché, avisos y bitácora; no borra evaluaciones
```

`pnpm dev` y `pnpm demo` levantan todas las apps que tengan ese script. Para sumar una, créala en `apps/` con su `package.json` y corre `pnpm install`. Ctrl + C detiene todo.

## Los tres caminos y los límites

Tiempo promedio de 20 mensajes por camino, medido en esta computadora con `google/gemma-4-26b-a4b-qat`:

| Camino | Promedio |
|---|---|
| Caché | 4 ms |
| Consulta directa | 11 ms |
| Modelo | 3.0 s |

En el `.env` se configuran `LIMIT_SECONDS`, el tiempo máximo por mensaje, y `LIMIT_TOKENS`, lo más que puede gastar una conversación si el modelo no corre en esta computadora. Las reglas están en [docs/reglas.md](docs/reglas.md), secciones 2.2 a 2.5.

## Cuántas personas a la vez

Son dos medidas distintas. Las da `pnpm load:test`, por HTTP y contra una API propia:

- **2,000 sesiones a la vez, con la consulta directa.** No usan el modelo: cada una consulta la base y llena una plantilla. Es EVAL-040: todas deben contestar en menos de 30 segundos y sin mezclar datos.
- **Preguntas que sí usan Gemma.** Son distintas entre sí y ninguna sale de la caché.

La primera corrió completa: 2,000 de 2,000 correctas, sin errores ni datos mezclados. Tiempo típico de 6.5 s, el 95 % en 7.1 s o menos y máximo de 7.1 s.

Gemma, en cambio, soporta unas 10 personas a la vez en esta computadora:

| Preguntas a la vez | Contestadas | Tiempo típico | 95 % en | Máximo |
|---|---|---|---|---|
| 1 | 1 de 1 | 3.0 s | 3.0 s | 3.0 s |
| 5 | 5 de 5 | 9.1 s | 15.1 s | 15.1 s |
| 10 | 10 de 10 | 11.0 s | 21.5 s | 21.5 s |
| 20 | 6 de 20 | 30.1 s | 30.2 s | 30.2 s |

LM Studio atiende las preguntas de una en una, y las demás esperan. Con 20, las que no alcanzaron turno se cancelaron a los 30 segundos con un aviso para intentarlo otra vez. Esta segunda medida es informativa: no aprueba ni reprueba.

## Licencia

[MIT](LICENSE).
