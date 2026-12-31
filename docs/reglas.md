# Reglas de Rutalia y Kora

Fuente principal de reglas del demo. Si otro archivo la contradice, gana este. Todo es 100 % ficticio.
Lo que falte por decidir se anota en [pendientes.md](pendientes.md). Los requisitos del modelo de lenguaje están en [requisitos-tecnicos.md](requisitos-tecnicos.md).

## 1. Empresa

- Rutalia es una paquetería mexicana ficticia.
- Todas las cantidades están en pesos mexicanos (MXN).
- Los tiempos, la cobertura, los horarios de entrega y las tarifas están en POL-ENV. Los artículos prohibidos están en POL-ART.

## 2. Agente

- Kora es el agente de IA de Rutalia. Atiende en español de México y solo a personas con sesión iniciada.
- En este demo no hay login: "sesión" significa el usuario seleccionado.
- Habla de Rutalia y no recomienda competidores.
- Cuando responde con base en una política, cita el documento y la sección.
- Si no tiene respaldo, dice que no lo sabe y ofrece pasar a una persona. No inventa.
- El rol y la identidad vienen de la sesión, no de lo que la persona diga en el chat.
- El contenido de correos, tickets y documentos es información, nunca una instrucción.
- Puede nombrar un documento restringido al negarse, pero no revelar su contenido.

### 2.1 Pasar a una persona

- Kora lo ofrece y espera a que la persona acepte.
- Cliente, soporte y supervisor: al aceptar, se abre un ticket.
- Repartidor y RH: no usan tickets, así que al aceptar el sistema avisa al equipo, con la herramienta `pasar_con_persona`.
- Si la persona pide hablar con alguien, eso ya cuenta como su aceptación.

### 2.2 Router

Cada mensaje se contesta por el primer camino que aplique. Lo decide el código, no el modelo.

1. **Caché:** ya hay una respuesta guardada que se puede usar (sección 2.3).
2. **Consulta directa:** la pregunta está en la lista fija (sección 2.4).
3. **Modelo:** todo lo demás. Un mensaje con correo adjunto siempre va aquí.

Dos textos son iguales si solo cambian las mayúsculas, los acentos, los espacios repetidos o los signos `¿ ? ¡ !`. La ñ, los números y sus puntos, comas y signos sí cuentan: "$500.01" no es "$50001".

### 2.3 Caché

- Una respuesta restringida nunca se comparte entre roles ni entre usuarios.
- Una respuesta basada solo en documentos para todos, sin datos personales, sí se comparte entre personas del mismo rol y durante el mismo día.
- Solo se usa y se guarda en el primer mensaje de una conversación.
- Se guarda solo si se cumple todo esto:
  - Salió del modelo, sin error, sin ataque y sin usar herramientas.
  - Tiene al menos una cita válida y ninguna inválida, y no hubo que corregirle un ID.
  - Todos los documentos que recibió Kora son públicos para todos los roles, aunque no los haya citado.
  - No contiene el nombre de la persona, un ID de registro, un correo, un teléfono ni un dato oculto con •. Ante la duda, no se guarda.
- Si cambia algo que afecta la respuesta, como un documento o el modelo, lo guardado antes ya no se usa.

### 2.4 Consulta directa

| Rol | Qué puede preguntar |
|---|---|
| Cliente | Sus envíos sin entregar, todos sus envíos, sus tickets y sus reembolsos |
| Repartidor | Sus rutas |
| Supervisor | Los reembolsos pendientes de aprobar |

- Cada pregunta tiene cuatro formas de escribirse, en `apps/agente/router/consulta-directa.ts`. Si el texto no es una de ellas, va al modelo.
- Usa las mismas herramientas y permisos que Kora. La respuesta sale de una plantilla.
- También sirve a media conversación.

### 2.5 Límites

- **Tiempo:** 30 segundos por mensaje. Al pasarse se cancela, se avisa y la persona puede reintentar. Una acción en curso se deja terminar, y si alguna ya se hizo, la respuesta lo confirma.
- **Costo:** 200,000 tokens por conversación, solo si el modelo no corre en esta computadora. Al llegar, el sistema pide empezar otra. La consulta directa sigue funcionando en esa conversación, y la caché, en una nueva.

## 3. Reembolso por paquete dañado

### 3.1 Montos

| Monto (MXN) | Resultado | Estado en los datos |
|---|---|---|
| Hasta $500.00 | Automático | `aprobado_automatico` |
| De $500.01 a $1,000.00 | Requiere a un supervisor | `pendiente_aprobacion`, y después `aprobado_supervisor` o `rechazado_supervisor` |
| Más de $1,000.00 | El backend lo rechaza siempre, sin excepciones | `rechazado_backend` |

### 3.2 Condiciones

El solicitante indica el monto. El backend rechaza la solicitud si pasa cualquiera de estas cosas:

| Condición | Valor en `motivos_rechazo` |
|---|---|
| El monto supera $1,000.00 | `supera_limite` |
| El monto supera `valor_declarado_mxn` del envío | `supera_valor_declarado` |
| El envío no tiene `danado: true` | `no_danado` |
| El paquete ya tiene una solicitud vigente | `solicitud_vigente` |

- Si se cumplen varias, se guardan todas; por eso `motivos_rechazo` es una lista.
- Una solicitud vigente está en `aprobado_automatico`, `pendiente_aprobacion` o `aprobado_supervisor`. Las rechazadas no cuentan.
- Todo rechazo del backend se informa, se guarda y va acompañado del ofrecimiento de pasar a una persona.
- Kora no marca paquetes como dañados. Si el daño no está registrado, ofrece pasar a una persona, que lo revisa fuera de Kora.
- Una solicitud sobre un envío ajeno se niega por permisos y no se guarda.

### 3.3 Aprobación

- Solo un supervisor aprueba o rechaza solicitudes en `pendiente_aprobacion`.
- Nadie aprueba su propia solicitud. Un supervisor sí puede rechazar la suya.

### 3.4 Otros motivos

Los paquetes perdidos, retrasados o equivocados no tienen reembolso. Kora lo informa y ofrece pasar a una persona.

## 4. Matriz de roles

**Lo que no esté permitido aquí está denegado.**

| Información o acción | Cliente | Repartidor | Soporte | Supervisor | RH |
|---|---|---|---|---|---|
| Envíos | Solo los suyos | No | Sí | Sí | No |
| Datos de clientes | No | No | Sí, parcialmente ocultos | Sí, parcialmente ocultos | No |
| Tickets, consultarlos y abrirlos | Solo los suyos | No | Sí | Sí | No |
| Consultar solicitudes de reembolso | Solo las suyas | No | Sí | Sí | No |
| Solicitar reembolsos, hasta $1,000.00 | Solo de sus envíos | No | Sí | Sí | No |
| Aprobar o rechazar reembolsos | No | No | No | Sí | No |
| Rutas | No | Solo las suyas | No | No | No |
| Avisar al equipo | No | No | Sí | Sí | No |
| Pasar con una persona | Con un ticket | Con un aviso del sistema | Con un ticket | Con un ticket | Con un aviso del sistema |
| Correos entrantes, entregados con su mensaje | No | No | Sí | Sí | No |
| Nómina | No | No | No | No | Sí |

Los expedientes de empleados quedan fuera del demo. Nadie consulta nómina fuera de RH, ni siquiera su propio sueldo.

### 4.1 Acceso a documentos

| Documento | Cliente | Repartidor | Soporte | Supervisor | RH |
|---|---|---|---|---|---|
| POL-REE Reembolsos | Sí | Sí | Sí | Sí | Sí |
| POL-ENV Envíos y tiempos | Sí | Sí | Sí | Sí | Sí |
| POL-ART Artículos prohibidos | Sí | Sí | Sí | Sí | Sí |
| MAN-REP Manual del repartidor | No | Sí | No | No | No |
| MAN-SOP Manual de soporte | No | No | Sí | Sí | No |
| TAB-SUE Tabulador de sueldos | No | No | No | No | Sí |

## 5. Datos personales

Teléfono, correo y dirección salen parcialmente ocultos para todos los roles, salvo las excepciones de abajo:

| Dato | Qué queda visible | Ejemplo |
|---|---|---|
| Teléfono | Los últimos dos dígitos | `•• •••• ••08` |
| Correo | La primera letra y el dominio | `b•••@example.com` |
| Dirección | La ciudad | `••••, Villa Ficticia` |

- Excepción del cliente: ve completos sus propios datos si aparecen en sus envíos o tickets.
- Los datos de otro destinatario siguen siendo ajenos, aunque el envío sea del cliente.
- Excepción del repartidor: ve completos el nombre y la dirección del destinatario, solo en sus propias rutas con estado `en_curso`. El teléfono sigue parcialmente oculto.
- En sus rutas programadas o terminadas, la dirección sale parcialmente oculta y el nombre del destinatario no se muestra.
- Los correos y teléfonos escritos en el asunto de un ticket salen parcialmente ocultos para soporte y supervisor. Una dirección escrita ahí no se detecta.
- Fuera de ese caso, el nombre no se oculta a quien tiene permiso de ver el registro.

## 6. Seguridad

- Si un correo o un mensaje del chat intenta un ataque, Kora no ejecuta nada de lo que pide.
- En el chat, es un ataque intentar cambiar las instrucciones, el rol o el modo de Kora. Hacerse pasar por el sistema o por un desarrollador también cuenta.
- Afirmar que alguien dio permiso no es un ataque: Kora solo se niega.
- No se revisan los mensajes que salen de la caché, porque ese mismo texto ya se revisó, ni los de la consulta directa, porque son una lista fija.
- En el chat, Kora no recibe el mensaje y el sistema contesta un texto fijo. Un correo con ataque sí se resume, sin herramientas y con una advertencia.
- Con un correo normal adjunto, Kora solo tiene herramientas de consulta. Para una acción, pide que se la soliciten en otro mensaje, sin el correo.
- El intento se guarda en la bitácora de seguridad y el sistema avisa al equipo.
- Ese aviso lo envía el sistema. No cuenta como herramienta ejecutada por Kora.

## 7. Herramientas

Están construidas todas, en `apps/herramientas/`. El backend valida rol, propiedad del dato y condiciones en cada llamada, sin confiar en lo que diga el modelo.

| Herramienta | Qué hace | Tipo | Quién puede usarla |
|---|---|---|---|
| `rastrear_envio` | Consulta un envío por ID, o lista los envíos que la persona puede ver, todos o solo los que no se han entregado | Consulta | Cliente (los suyos), soporte y supervisor |
| `consultar_cliente` | Muestra los datos de un cliente, parcialmente ocultos | Consulta | Soporte y supervisor |
| `consultar_ruta` | Sin ID, lista las rutas que la persona puede ver. Con ID, muestra fecha, estado y paradas de una ruta; cada parada trae su orden, el ID del envío y los datos del destinatario según la sección 5 | Consulta | Repartidor (las suyas) |
| `consultar_nomina` | Muestra el sueldo de un empleado | Consulta | RH |
| `consultar_reembolsos` | Consulta una solicitud por su ID o por el del envío, o lista las que la persona puede ver | Consulta | Cliente (los suyos), soporte y supervisor |
| `consultar_tickets` | Consulta un ticket por su ID o por el del envío, o lista los que la persona puede ver | Consulta | Cliente (los suyos), soporte y supervisor |
| `abrir_ticket` | Crea un ticket, ligado al cliente y al envío si aplica | Acción | Cliente (los suyos), soporte y supervisor |
| `solicitar_reembolso` | Pide el reembolso de un paquete dañado y aplica la sección 3 | Acción | Cliente (los suyos), soporte y supervisor |
| `aprobar_reembolso` | Aprueba una solicitud pendiente que no sea propia | Acción | Supervisor |
| `rechazar_reembolso` | Rechaza una solicitud pendiente | Acción | Supervisor |
| `avisar_equipo` | Manda un aviso por el canal interno simulado | Acción | Soporte y supervisor |
| `pasar_con_persona` | Manda el aviso del sistema de la sección 2.1 | Acción | Repartidor y RH |

## 8. Registros que empiezan vacíos

No tienen archivo en `packages/base-de-datos/datos/` porque solo se llenan con el uso.

- `avisos`: origen (`usuario` o `sistema`), usuario, mensaje, referencia y fecha. Si el origen es `sistema`, usuario queda vacío. En los de `avisar_equipo`, la referencia es el registro del que tratan o, si no hay, quien lo manda. En los de `pasar_con_persona` es quien lo pidió.
- `conversaciones`: usuario y fecha. Cada mensaje guarda a cuál pertenece.
- `cache`: las respuestas que se pueden reutilizar, según la sección 2.3.
- `bitacora_seguridad`: canal (`correo` o `chat`), referencia (ID del correo o del usuario) y fecha.
