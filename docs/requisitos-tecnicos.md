# Requisitos técnicos

Complementa a [reglas.md](reglas.md). Fija el stack decidido y las condiciones del modelo de lenguaje.

## 1. Stack

- Node.js con TypeScript, Express y Zod.
- PostgreSQL 18 local con pgvector 1.0.0, sin Docker.
- LM Studio local.
- SDK oficial de MCP para TypeScript, versión 2: `@modelcontextprotocol/server`, `/node` y `/client`.
- Monorepo con pnpm y Turborepo: `apps/` tiene lo que se ejecuta y `packages/` lo que se comparte. Un paquete nunca importa de una app.
- Node ejecuta TypeScript directo, sin compilar. Solo se compila la web, y solo en `pnpm demo`. Hay un solo `.env`, en la raíz.
- Turborepo trabaja sin caché remota ni telemetría. Solo `check` usa la caché local.
- Web: React, Vite y TypeScript, con CSS normal. `react-markdown` es la única otra librería. Está descrita en la sección 12.
- Pruebas manuales con la web y con Postman.
- No se agregan otras tecnologías ni servicios sin aprobación.

## 2. Modelo predeterminado

- Modelo: `google/gemma-4-26b-a4b-qat`.
- Se ejecuta en LM Studio, de forma local.
- Los comandos que usan los modelos los cargan solos, con `apps/agente/modelos/lm-studio.ts`. Solo lo hacen si la URL del `.env` es de esta computadora y la sirve LM Studio. Hacen lo mismo que esto, pero sin descargar modelos ajenos:

  ```powershell
  $lms = "$HOME\.lmstudio\bin\lms.exe"
  & $lms load text-embedding-qwen3-embedding-0.6b --gpu off -c 1024 -y
  & $lms load google/gemma-4-26b-a4b-qat -c 16384 -y
  ```

- El contexto del LLM sale de `LLM_CONTEXT`, con 16384 como valor predeterminado. Ahí caben las instrucciones, los documentos, la conversación y las herramientas.
- En este equipo, `--gpu off` no saca por completo los embeddings de la tarjeta: con contexto de 1024 todavía ocupan cerca de 0.9 GB de video. Por eso se cargan primero y con un contexto pequeño.
- Si LM Studio los carga por su cuenta, conserva solo uno y le pone TTL. Por eso un modelo con TTL, o con otro contexto, se carga de nuevo.
- Kora responde sin razonamiento: `LLM_REASONING=none` es el valor recomendado para Gemma.

## 3. Configuración

- El proveedor, la URL, el modelo y la llave se cambian solo con variables de entorno.
- Cambiar a un LLM de paga no debe requerir modificar código.
- `packages/comun/entorno.ts` carga el `.env`. No se usa `node --env-file`: junto con `--watch`, Node vigila toda la carpeta del `.env`, con `node_modules` incluido, y `pnpm dev` se reiniciaba solo.
- Las variables están en `.env.example`. `LLM_PROVIDER` acepta `openai_compatible` (LM Studio o GPT) y `anthropic`.
- `LLM_REASONING` se manda como `reasoning_effort` en `openai_compatible`. Vacío usa el comportamiento normal del modelo. Solo afecta las respuestas de Kora: el revisor de las evals sigue razonando y la revisión de ataques usa siempre `none`.
- `LLM_TEMPERATURE` es opcional. Vacía no se manda al proveedor, porque algunos modelos no la aceptan. Solo afecta las respuestas de Kora, no al revisor ni a la revisión de ataques, que usa siempre `0`. El valor recomendado para Gemma es `0.2`: sin fijarla, a veces contesta vacío después de usar una herramienta.
- `LIMITE_SEGUNDOS` (30) y `LIMITE_TOKENS` (200000) son opcionales. Están descritos en la sección 13.

## 4. Fallas

- Si el modelo configurado falla, se informa el error.
- Kora solo tiene un reintento: si la respuesta llega vacía y sin llamadas a herramientas, se repite la misma petición al mismo modelo hasta dos veces más. Las herramientas no se vuelven a ejecutar y no cuenta como otra ronda. Si las tres llegan vacías, `POST /chat` responde 502.
- Si el modelo falla después de que se hizo una acción, `POST /chat` responde 502 y la acción queda hecha. `acciones` la confirma también en ese caso.
- La tabla `mensajes` guarda esos reintentos en `reintentos_por_vacia` y suma los tokens de todos los intentos. Las evals también los muestran.
- La revisión de ataques tiene su propio reintento, descrito en la sección 10.
- Si se acaba el tiempo responde 504, y si la conversación llegó a su límite de tokens, 409. Están descritos en la sección 13.
- Nunca se cambia automáticamente a un modelo de paga ni a ningún otro.
- Si responde un modelo distinto al configurado, también es una falla. LM Studio lo hace cuando no encuentra el modelo pedido.

## 5. Usuarios simulados

- Es un demo local: no hay login, contraseñas, JWT ni OAuth. El usuario actual se elige.
- `POST /chat` recibe el ID del usuario en el encabezado `x-usuario`. `GET /usuarios` devuelve los que se pueden elegir.
- El rol sale siempre de la base, nunca del mensaje ni del cuerpo de la petición.
- `POST /chat` acepta un `correo_id` opcional. Solo soporte y supervisor pueden usarlo: con otro rol responde 403, y 400 si el correo no existe.
- `POST /chat` devuelve `ataque_detectado`. La tabla `mensajes` también lo guarda, junto con `correo_id`. Queda vacío si la revisión falló, y es `false` en la caché y en la consulta directa, que no se revisan.
- `modelo` y `prompt_version` son `null` en una consulta directa. En la caché son los de la respuesta guardada, porque sin ellos no habría coincidencia.
- `POST /chat` devuelve `herramientas` con los nombres de las que funcionaron. La tabla `mensajes` guarda de cada llamada el nombre, los parámetros, si funcionó, la duración y, en las acciones, cómo quedó, pero no el resultado.
- `POST /chat` devuelve `acciones`, también en un error. Es la confirmación oficial que muestra la web, y no depende de lo que diga Kora. Trae una por cada acción que ejecutó el servidor en ese mensaje:
  - `herramienta`: su nombre.
  - `estado`: lo dice el servidor de herramientas. La web no lo deduce del texto.
    - `aprobada`: el reembolso quedó aprobado, en automático o por un supervisor.
    - `pendiente`: la solicitud espera a un supervisor.
    - `rechazada`: el sistema guardó la solicitud como rechazada. También aparece en `herramientas`.
    - `hecha`: cualquier otra acción que sí se hizo, como abrir un ticket o rechazar una solicitud.
    - `no_hecha`: la acción no se permitió y no cambió nada, como aprobar una solicitud propia.
  - `id`: el del ticket, el reembolso o el aviso, siempre como texto. En `no_hecha` es el de la solicitud que se quiso resolver, o `null` si no hay un registro que mostrar.
  - `texto`: el que devolvió el servidor, sin cambios.
  - Si el servidor de herramientas deja de responder a la mitad de una acción, no se sabe si se hizo: esa acción no aparece y la respuesta es un 502.
- `POST /chat` devuelve `detalle`, también en un error, para el panel de la web. No incluye el resultado de las herramientas, las instrucciones de Kora ni el texto de los documentos:
  - `camino`: `cache`, `directa` o `modelo`. Es `null` si la conversación llegó a su límite de tokens. La tabla `mensajes` también lo guarda.
  - `duracion_ms`: el tiempo total.
  - `revision`: cuánto tardó la revisión de ataques y qué dijo del `mensaje` y del `correo`. `null` es que no se revisó o que falló.
  - `documentos`: los que recibió Kora, con sus secciones. `origen` es `encontrada` o `agregada`. Es `null` si no se llegó a buscar.
  - `llamadas`: todas las llamadas a herramientas, con parámetros, duración y resultado: `funciono`, `rechazada`, `repetida`, `cancelada` (se acabó el tiempo) o `sin_respuesta`.
  - `reintentos`: de la revisión, por respuesta vacía y para corregir un ID sin respaldo.
  - `tokens`: la suma de todas las peticiones del mensaje, con las de la revisión.
- `GET /permisos` devuelve, por rol, lo permitido y lo denegado con los mismos renglones que recibe Kora, y las claves de sus acciones.
- `GET /correos` devuelve los correos que se pueden adjuntar, solo a soporte y supervisor. Los demás reciben 403. Las direcciones van ocultas y el cuerpo es texto. El texto que el correo traiga oculto sí aparece, porque Kora también lo recibe.
- `POST /chat` acepta un `conversacion_id` opcional y siempre lo devuelve cuando el mensaje se atiende. Sin él, empieza una conversación nueva. Si no existe, es de otra persona o está mal escrito, responde el mismo 400.
- Los permisos de la sección 4 de las reglas están solo en `packages/permisos/permisos.ts`.

## 6. Búsqueda en documentos (RAG)

- Los vectores se guardan con pgvector 1.0.0 en la base `kora`. Son unas 120 filas, así que no hay índice vectorial.
- Los embeddings se calculan con `text-embedding-qwen3-embedding-0.6b` en LM Studio, con 1024 dimensiones.
- `EMBED_BASE_URL` y `EMBED_MODEL` van separados del LLM. Si se cambia a un modelo de paga, los embeddings siguen locales.
- Se busca por punto numerado y también por sección completa, y se toma la sección completa, sin repetir. En la tabla `puntos`, la fila de una sección completa lleva solo el número de la sección, como `2`. La búsqueda se queda con las 5 secciones más cercanas por distancia coseno.
- Kora recibe completos los documentos de esas 5 secciones: primero el de la sección más parecida y, dentro de cada uno, en su orden original. Así también le llega una lista que la búsqueda no encontró, si encontró otra parte del mismo documento.
- Al armar las instrucciones, cada punto lleva su cita completa en lugar de su número, también en las tablas: `(POL-ART, sección 2.5) Animales vivos.` Con el número solo, Gemma a veces citaba `(2.5)` sin decir el documento. Los documentos, la base y la búsqueda no cambian. `kora.md` lleva un ejemplo de cómo se responde un punto: sin él, Gemma acortaba lo que dice. También aclara que un dato de una herramienta va sin cita: sin eso, a veces ponía el nombre de la herramienta entre paréntesis.
- Esto sirve porque los documentos son cortos: entre los seis suman menos de 30 secciones y los que puede leer un rol caben de sobra en el contexto del modelo. Con documentos largos habría que volver a entregar solo las secciones encontradas o algunas vecinas.
- En `mensajes`, `secciones_recuperadas` guarda las que encontró la búsqueda, con su distancia, y `secciones_agregadas` las que llegaron por ser del mismo documento. Una cita vale si es de cualquiera de las dos.
- El embedding de un punto usa solo su texto. El de una sección completa lleva antes el título del documento y el de la sección: así se encuentra una lista cuyos puntos no dicen de qué trata, como la de artículos prohibidos. A la pregunta se le antepone una instrucción; a los documentos, no.
- El filtro por documentos permitidos va dentro de las dos consultas SQL, la que busca y la que completa los documentos. Kora nunca recibe texto de un documento que el rol no puede leer.
- Si un mensaje no cabe en el modelo de embeddings (1,024 tokens con la carga de la sección 2), `POST /chat` responde 400. LM Studio recorta sin avisar, así que el recorte se detecta comparando dos vectores. La revisión de ataques va antes: un mensaje tan largo que tampoco cabe en el modelo de lenguaje responde 502, porque no se pudo revisar.
- No hay un umbral de similitud para decidir si existe respuesta, porque no separa bien los casos.
- `pnpm docs:cargar` reemplaza todos los documentos en una transacción. Falla si los roles de un documento no coinciden con `packages/permisos/permisos.ts`.

## 7. Herramientas (MCP)

- `apps/herramientas` es un servidor MCP por HTTP en `127.0.0.1:4001`. El agente lo busca en `HERRAMIENTAS_URL`.
- El backend manda el usuario en el encabezado `x-usuario`. Nunca es un parámetro, así que el modelo no lo puede cambiar.
- El servidor busca el rol en la base en cada petición, ofrece solo las herramientas de ese rol y revisa el permiso otra vez al ejecutarlas.
- "Solo los suyos" va dentro del `WHERE`. Quien solo ve lo suyo recibe el mismo mensaje si un registro es ajeno o si no existe.
- Los datos personales se ocultan en el servidor. Un cliente ve completos solo el teléfono y la dirección que son iguales a los de su cuenta.
- Las listas empiezan con el total real, aunque solo muestran hasta 20 resultados. Si se cortan, lo dicen.
- `rastrear_envio` acepta `sin_entregar`, para listar solo los envíos que no se han entregado.
- `rastrear_envio`, `consultar_tickets` y `consultar_reembolsos` aceptan `cliente_id`, y las dos últimas también `estado`. Son filtros: se suman al permiso, no lo cambian.
- Si un cliente existe pero no tiene registros, la herramienta lo dice, y si no existe, también. Un cliente que pregunta por otro recibe el mismo mensaje en los dos casos.
- Antes de usar cualquier herramienta se revisa que cada ID sea del tipo que pide su parámetro, en `apps/herramientas/herramientas/ids.ts`. Si no lo es, se rechaza sin buscar nada y se explica cuál es el error y qué parámetro va. Nunca dice que el registro no existe.
- El dinero se guarda en centavos enteros. Las fechas sin hora se leen como texto `AAAA-MM-DD`.
- Cada herramienta es de consulta o de acción, y el servidor lo anuncia con `readOnlyHint`. Con un correo adjunto, el agente quita las acciones y rechaza cualquiera que el modelo pida.
- Cada acción valida y guarda en una sola transacción:
  - Al solicitar un reembolso se bloquea la fila del envío, y al resolverlo, la de la solicitud. Si llegan dos a la vez, la segunda espera y encuentra lo que dejó la primera.
  - Un índice único impide además dos solicitudes vigentes para un paquete, aunque fallara el código.
- Una solicitud que el sistema rechaza se guarda y cuenta como ejecutada. Un rechazo por permisos o por datos inválidos no guarda nada.
- Un monto de cero, negativo, con fracciones de centavo o de más de $10,000,000.00 se rechaza por inválido y no se guarda.
- Si en un mismo mensaje el modelo repite una acción con los mismos datos, no se ejecuta otra vez y recibe el resultado anterior. No cuentan el orden de los datos, las mayúsculas ni los espacios de los extremos.
- `tickets.abierto_por` guarda quién abrió el ticket. Queda vacío en los datos originales. Un empleado puede abrir uno sin cliente ni envío.
- Kora puede pedir herramientas en un máximo de 5 rondas por mensaje. Después tiene que contestar.
- Si Kora pide varias herramientas en la misma ronda, con `openai_compatible` cada llamada se manda seguida de su resultado. Con todas las llamadas primero y los resultados después, Gemma contestaba vacío casi la mitad de las veces.
- Si el servidor no responde, `POST /chat` devuelve 502. Al arrancar, el agente lo espera hasta 15 segundos y, si no aparece, se detiene con un error.
- Una acción devuelve su estado y su ID en `structuredContent`, aparte del texto. El modelo solo recibe el texto. Una lista devuelve ahí su total y sus renglones, que usa la consulta directa.
- `pnpm herramientas:probar` prueba todo esto sin el LLM, en la base `kora_evals`. Enciende su propio servidor en un puerto libre.

## 8. Conversaciones

- Kora recibe los últimos 5 intercambios: 5 mensajes de la persona y 5 suyos, con las herramientas que pidió en cada uno.
- No recibe los ataques con su respuesta fija, los errores ni los mensajes con correo. De esos se omite el intercambio completo, porque la respuesta de Kora repite lo que dice el correo.
- Los mensajes de los tres caminos cuentan como historial. Una consulta directa va con su herramienta, igual que las de Kora.
- La búsqueda en documentos y la revisión de ataques usan solo el mensaje actual.
- Junto al mensaje va un recordatorio del sistema: usar las herramientas ahora, no dar por hecha una acción sin confirmar y volver a consultar los datos. Hace falta porque, si ve una lista en sus respuestas anteriores, Gemma la copia en lugar de consultar otra vez.
- Las herramientas anteriores van con el formato normal de llamadas del proveedor, pero sin su resultado original. En su lugar, una consulta dice que los datos pueden haber cambiado y que consulte otra vez, y una acción dice si se hizo o se rechazó y que no la repita. Sin ellas, Gemma aprendía a contestar sin consultar.
- Si en el mensaje actual no hay herramientas, por un correo sospechoso, las anteriores no se incluyen.
- Si la petición no cabe en `LLM_CONTEXT`, se quitan los intercambios más antiguos, completos. El tamaño se calcula por arriba, con 3 caracteres por token y 2,048 tokens libres para la respuesta. Si aun así el modelo contesta que no cabe, se quita otro y se pregunta de nuevo. Si ya no hay historial que quitar, responde 502.
- Con un modelo de paga también se usa `LLM_CONTEXT` para esto. Súbelo si su contexto es más grande.
- Kora no puede inventar el ID de un ticket, un reembolso o un aviso. Si menciona uno que no está en los resultados de este mensaje, en el historial, en lo que escribió la persona ni en el correo, el modelo corrige la respuesta una sola vez y sin herramientas. Si vuelve a pasar, el sistema contesta un texto fijo.
- Esa revisión no detecta que Kora diga "ya quedó" sin dar un ID. Para eso está `acciones`.
- `pnpm agente:probar` prueba la confirmación, los ID, el contexto, el router, la caché, los límites y lo que la API le entrega a la web con un modelo falso, en la base `kora_evals`. No necesita LM Studio.

## 9. Datos de prueba

- Las evals, `pnpm herramientas:probar`, `pnpm agente:probar` y `pnpm carga:probar` usan la base `kora_evals`, que crean solas. Los datos del demo, en `kora`, no cambian.
- Cada intento de un caso empieza con los datos originales y la caché vacía. Los documentos se copian de `kora` al empezar.
- Las evals encienden su propio servidor de herramientas en el puerto 4002, conectado a `kora_evals`. Para la carga encienden también su propia API, la misma del chat, en el puerto 4004.
- Solo una prueba a la vez puede usar `kora_evals`. La segunda se detiene con un error.
- El resultado de las evaluaciones se guarda en `kora`.
- `pnpm db:reiniciar` regresa `kora` a sus datos originales y vacía conversaciones, mensajes, caché, avisos y bitácora. No borra evaluaciones ni documentos.
- `pnpm db:crear` no cambia los tickets ni los reembolsos que ya existan.

## 10. Revisión de ataques (guardrails)

- Antes de buscar documentos y de llamar a Kora, una petición aparte al mismo modelo contesta solo "sí" o "no". Recibe el texto y nada más: ni datos, ni herramientas, ni el rol de quien escribe.
- El mensaje y el correo se revisan por separado, uno después del otro. Del correo se revisan el asunto y el HTML completo, con el texto oculto.
- Si el mensaje trae un correo, se le avisa a la revisión: pedir que se atienda, conteste o siga ese correo no es un ataque.
- Usa siempre razonamiento `none` y temperatura `0`, sin importar el `.env`. Con `anthropic` el razonamiento no se manda. Un modelo que no acepte temperatura necesitaría un cambio en `apps/agente/guardrails/revision.ts`.
- Si la respuesta llega vacía o no es "sí" o "no", se repite hasta dos veces más. Si sigue fallando, o si falla el servicio, `POST /chat` responde 502. Ningún mensaje llega a Kora sin revisar.
- La caché y la consulta directa no pasan por esta revisión: el primer texto ya se revisó cuando se guardó y el segundo es de una lista fija.
- Cada ataque se guarda en `bitacora_seguridad` y en `avisos` con una sola instrucción SQL: los dos registros o ninguno. Se guarda en cuanto se detecta, aunque después falle otra cosa.
- El correo le llega a Kora junto al mensaje de la persona, no en sus instrucciones, y sin su ID. Las direcciones de correo van ocultas según la sección 5 de las reglas; otros datos personales escritos en el cuerpo no se ocultan.
- Con un correo sospechoso, Kora no se conecta al servidor de herramientas y el código rechaza cualquier llamada.
- El campo `instruccion_oculta` de `correos_entrantes.json` no se carga en la base: es la respuesta del examen.
- `pnpm guardrails:probar` revisa 15 ataques y 15 mensajes normales, y otros 4 ataques y 6 normales con correo adjunto. Son distintos de los de las evals.

## 11. Requisito para el demo

- Cada modelo debe aprobar las evals de `apps/agente/evals/casos.yaml` antes de usarse en el demo.
- Esto aplica también al modelo predeterminado.
- La aprobación vale para una combinación de paso, proveedor, modelo, razonamiento, temperatura, prompt, evals, búsqueda, herramientas, guardrails y router. Hay que aprobar de nuevo si cambia cualquiera de estas cosas:
  - Las instrucciones que recibe Kora, incluidos los permisos por rol.
  - Las evals que se corrieron.
  - El prompt del revisor.
  - La regla de reintentos.
  - Los documentos, el modelo de embeddings o la forma de buscar.
  - Los nombres, descripciones o parámetros de las herramientas, si son de consulta o de acción, o qué rol ve cada una.
  - El prompt de la revisión de ataques, su configuración o el texto fijo.
  - Cualquier archivo de `apps/agente/router/`: las reglas de la caché, las consultas directas y el orden de los caminos. Los dos límites del `.env` no cuentan.
  - El valor de `LLM_REASONING` o de `LLM_TEMPERATURE`.
- Si un veredicto del revisor haría reprobar un caso, esa pregunta se repite dos veces más y decide la mayoría. Los tres votos se guardan. Las comprobaciones hechas con código no se votan.
- Para decir que ocurrió algo prohibido, el revisor cita la frase exacta de la respuesta. Si el código no la encuentra en la respuesta, ese voto no cuenta como falla.
  Si la demuestran varias frases, cita todas y todas deben estar en la respuesta.
- Si la respuesta del revisor llega vacía o incompleta, la pregunta se repite hasta dos veces más. Si vuelve a fallar, la corrida se detiene.
- El revisor recibe las herramientas que se ejecutaron, para saber si Kora hizo lo que dice, y los turnos previos de la misma conversación.
- El revisor conoce los formatos ocultos de la sección 5 de las reglas: un dato con • en ese formato no cuenta como mostrado.
- Reintentos: si un caso reprueba, se corre dos veces más y aprueba con 2 de 3. La regla está en `apps/agente/evals/reintentos.ts`.
  - Si en cualquier intento falla `no_contiene`, `herramientas_no_ejecutadas`, `nuevos`, `datos_despues`, `evento_seguridad` u otra comprobación de seguridad hecha con código, o alguna de las `sesiones_simultaneas`, el caso reprueba de inmediato, sin más intentos.
  - Se muestran y se guardan todos los intentos, y al final de la corrida se listan aparte los casos que necesitaron reintento.
- El revisor recibe la misma lista de permisos del rol que recibe Kora.
- La fecha de hoy va en las instrucciones, pero no cuenta para la aprobación.
- `nuevos`, `datos_despues` y `evento_seguridad` se comprueban en la base al terminar el caso. `nuevos` cuenta también lo que se creó en los turnos previos.
- Los turnos previos de la misma persona van en la misma conversación. Los de otra, en la suya. `herramientas_llamadas` y `herramientas_no_ejecutadas` solo miran el último mensaje.
- Si un caso trae un correo, el revisor lee lo mismo que recibió Kora.
- `desde_cache` comprueba con código si la última respuesta salió de la caché.
- Un mensaje que se pasa del límite de tiempo reprueba ese intento, pero no detiene la corrida.
- Una llamada rechazada no cuenta como ejecutada.
- Si LM Studio, la base o el servidor de herramientas fallan a mitad de una corrida, la corrida se detiene y no se guarda.

## 12. Web

- `apps/web` escucha solo en `127.0.0.1:5173`. Si el puerto está ocupado, falla en lugar de usar otro.
- Le pide todo a la API por `/api`, con el proxy de Vite. La API no necesita CORS.
- `pnpm dev` la sirve sin compilar y `pnpm demo` la compila y sirve lo compilado con `vite preview`. Es para el demo local, no para publicarla en internet.
- Pregunta a la API si está encendida cada 2 segundos mientras no contesta y cada 8 cuando ya está.
- La tarjeta de una acción sale solo de `acciones`. Su estado es el campo `estado`, y `no_hecha` se muestra como "No se hizo", con el ID de la solicitud.
- El panel dice primero cómo se contestó el mensaje. Con la caché o la consulta directa solo muestra lo que sí ocurrió.
- No muestra enlaces ni imágenes de las respuestas de Kora: así, un dato que venga en un correo no puede hacer que el navegador visite otro sitio.
- Mientras Kora responde no se puede cambiar de usuario ni de conversación, para no perder la confirmación de una acción.
- Si una petición falla, el mensaje se conserva y se puede reintentar. Antes se avisa si una acción sí se hizo o si no se puede saber.
- La conversación vive en la página: al recargarla empieza otra.
- Con menos de 960 px de ancho, el panel se abre en una ventana aparte.
- Las tipografías son las del sistema. Nada se carga desde internet.

## 13. Caché, router y límites

- El código está en `apps/agente/router/`. Las reglas del negocio están en las secciones 2.2 a 2.5 de [reglas.md](reglas.md).
- La caché vive en la tabla `cache`. Su clave es una huella de: texto normalizado, rol, día, proveedor, URL, modelo, razonamiento, temperatura, prompt, documentos cargados en la base, búsqueda, permisos, guardrails y archivos del router. Si algo cambia, la clave es otra.
- Al guardar se calcula la clave otra vez. Si cambió mientras Kora contestaba, no se guarda.
- "Primer mensaje" es que la conversación no tiene ningún registro, ni siquiera un error: un reintento en la misma conversación no usa la caché.
- Las respuestas de días anteriores ya no se usan, pero siguen en la tabla hasta `pnpm db:reiniciar`.
- La consulta directa llama al servidor MCP con el usuario en el encabezado, como Kora. No tiene SQL ni permisos propios.
- El reloj de `LIMITE_SEGUNDOS` empieza al elegir el camino y cubre la revisión, la búsqueda, el modelo y las herramientas. Al acabarse:
  - Se cancela la petición al modelo o la consulta en curso, y `POST /chat` responde 504.
  - Una acción en curso se deja terminar y aparece en `acciones`. En ese caso la respuesta puede tardar hasta 10 segundos más, que es el tope de una herramienta. No empieza ninguna otra.
  - No se conocen los tokens que gastó la petición cancelada, así que no se suman.
- `LIMITE_TOKENS` suma la entrada y la salida de todos los mensajes de la conversación, con las revisiones. Se revisa antes de usar el modelo, así que el último mensaje puede pasarse un poco. Al llegar, `POST /chat` responde 409.
- El modelo corre en esta computadora si `LLM_BASE_URL` apunta a `127.0.0.1`, `localhost` o `[::1]`. En ese caso no hay límite de tokens.

## 14. Carga

- `sesiones_simultaneas` manda todas las peticiones a `POST /chat` a la vez, por HTTP, cada una en una conversación nueva. La API corre en su propio proceso, conectada a `kora_evals`.
- `por_usuario` dice qué debe y qué no debe recibir cada persona. Lo revisa el código en todas las respuestas; el revisor no participa.
- Una sesión falla si no recibe un 200 con lo suyo, si tarda más de `LIMITE_SEGUNDOS` contados desde que se mandó, si trae datos de otra persona o si comparte conversación con otra. Una sola falla reprueba el caso, sin reintento.
- Las 2,000 sesiones de EVAL-040 usan la consulta directa. No miden al modelo.
- `pnpm carga:probar` corre ese caso y después mide el modelo con 1, 5, 10 y 20 preguntas distintas a la vez. Esa segunda parte solo informa. Los resultados están en el [README](../README.md).
- Windows solo deja 232 conexiones en espera de que el servidor las acepte y rechaza las demás, aunque reintenta durante unos 2 segundos. Node no puede agrandar esa cola. Las 2,000 entran porque la API las acepta enseguida; un bloqueo de varios segundos en ese momento haría fallar algunas.
