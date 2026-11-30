# Revisión completa · BENSOL Control de obra (noviembre 2026)

Informe de solo lectura: no se ha cambiado código de la app, ni base de datos, ni funciones. Fecha: 30-11-2026.

| Dato | Valor |
|---|---|
| Código revisado | `main` en `ea981e5` (PR #6 «mejoras visuales» ya fusionado, caché `bensol-v23`) |
| Método | 4 revisiones en paralelo: flujos de obra, oficina/código/rendimiento, visual con Playwright (390 px y 1366 px, datos falsos en memoria, roles admin/jefe/operario/colaborador) y seguridad |
| Referencias `archivo:línea` | Las de diseño (D-xx) son del commit actual. Las de funcionamiento y código se tomaron en `9b6eac3` (justo antes del PR #6): en `index.html` pueden estar desplazadas hasta +58 líneas |
| Capturas | `docs/revision-capturas/` (20 PNG, antes/después) |
| Repositorio público | Los riesgos de seguridad figuran aquí **sin detalle explotable**; el detalle se entrega en privado a Benjamín |

Leyenda: impacto alto/medio/bajo · esfuerzo S (horas) / M (1-3 días) / L (una semana o más) · **C** comprobado en código o medido, **P** probable (depende del servidor o del uso real).

---

## 1. Resumen ejecutivo

1. **La app sirve para el día a día, pero en obra falla donde más duele: sin cobertura.** El fichaje se pierde, la app puede quedar en blanco (depende de un CDN externo) y con una raya de cobertura tarda en abrir. Son arreglos pequeños con mucho retorno.
2. **Los documentos que ve el cliente tienen errores de contenido**: el parte dice «cliente no presente» cuando simplemente no se pidió firma, el presupuesto solo admite IVA 21 % y puede descuadrar 1 céntimo, y un presupuesto firmado se puede modificar o borrar.
3. **Diseño: los PDF parecen de una constructora seria; la app, todavía no.** Conviven 25 tamaños de letra, 13 radios, verde heredado (28 veces más superficie que el amarillo de marca) y el PR #6 dejó una regresión: amarillo usado como texto (contraste 1,5:1).
4. **Seguridad: hay riesgos graves conocidos y aplazados** (acceso por PIN) que conviene cerrar ya, más dos fallos concretos de validación. Ver §2.
5. **Control de costes: las piezas existen pero no están unidas.** Falta pasar el presupuesto aceptado a la obra como objetivo, que las facturas recibidas sumen al coste y una pantalla de desvío por obra y capítulo.

---

## 2. Riesgos de seguridad graves (versión pública)

| ID | Riesgo | Estado | Impacto | Esfuerzo |
|---|---|---|---|---|
| SEG-01 | El acceso por perfil y PIN es demasiado débil para una app con datos de clientes y trabajadores publicada en Internet. Reforzarlo ya estaba en «Pendiente» como aplazado; se recomienda dejar de aplazarlo. | Conocido | Alto | M |
| SEG-02 | Una validación ausente en el flujo «Subir factura» permite a un usuario interno actuar sobre archivos que no son suyos. | Nuevo | Alto | S |
| SEG-03 | Dos datos que se pintan en documentos y pantallas no se validan ni escapan (inyección de contenido por un usuario interno). | Nuevo | Medio | S |
| SEG-04 | La baja de un empleado no revoca su acceso en el servidor de forma inmediata. | Nuevo (latente) | Alto | S |
| SEG-05 | El rol anónimo puede ejecutar funciones internas (ya en «Pendiente» como aplazado); se recomienda cerrarlo ya. | Conocido | Alto | S |
| SEG-06 | Comprobar en el panel de Supabase que el registro público de usuarios está cerrado, y exigir ficha de empleado activa en todas las políticas de lectura. | Por comprobar | Alto si está abierto | S |

Plan por fases para SEG-01: (1) hoy: activar el captcha ya previsto en el código y comprobar los PIN de los perfiles con más permisos; (2) corto plazo: PIN más largo o segundo factor para Administración y Presupuestos, con bloqueo por intentos; (3) ideal: el inicio de sesión pasa por una función de servidor con un secreto que no está en el repositorio.

---

## 3. Tabla priorizada

### 3.1 Arreglar ya

| ID | Área | Problema | Evidencia | Propuesta | Impacto | Esf. |
|---|---|---|---|---|---|---|
| A-01 | Seguridad | SEG-01: acceso por PIN débil | §2 | Fases 1 y 2 de §2 | Alto | M |
| A-02 | Seguridad | SEG-02: validación ausente en «Subir factura» | §2 | Que solo escriba la función de servidor, o validar la ruta del archivo | Alto | S |
| A-03 | Seguridad | SEG-03: datos sin validar ni escapar en parte y planilla | §2 | Validar formato y aplicar `esc()`; restricción en la base | Medio | S |
| A-04 | Fichar / sin cobertura | Sin conexión el fichaje se pierde: solo un aviso rojo de 4 s. No hay cola ni reintento. **C** | `index.html:2590`; `sw.js:51` | Cola local con la hora del móvil y marca «pendiente de enviar»; reenvío al volver la red; estado visible en Hoy | Alto | M |
| A-05 | PWA / sin cobertura | El arranque depende de `supabase-js` servido por un CDN que el service worker no guarda: sin red la app puede quedar en blanco. Las fuentes también son externas (9 peticiones). **C** | `supabase-client.js:6`; `sw.js:52`; `index.html:15-16` | Autoalojar el bundle en `vendor/` y las fuentes (o usar Arial); añadirlos al precaché | Alto | S |
| A-06 | PWA / mala cobertura | El código va «red primero» sin límite de tiempo: con una raya de cobertura la app (1,1 MB) no abre hasta que la petición falla. Además, un `.js` que falla recibe `index.html` como respuesta. **C** | `sw.js:62-67, 79` | Carrera con temporizador de 3-4 s que sirva la caché; respaldo a `index.html` solo en navegaciones | Alto | S |
| A-07 | Partes / guardado | El parte se guarda en 4-7 llamadas sueltas. Si falla una intermedia, queda a medias y reintentar lo duplica. Y tras guardar bien puede salir «No se pudo guardar el parte» por un fallo al repintar: el usuario lo repite. **C** / disparo **P** | `index.html:4222-4227, 4259-4277, 7617-7622` | Una sola función transaccional `crear_parte`; que la pantalla de «guardado» no dependa de la sincronización | Alto | M |
| A-08 | PDF y correo del parte | Un parte guardado sin pedir firma sale como «Cliente no presente en la finalización de los trabajos». El bloque «Encargado · validado digitalmente» lleva el nombre del autor aunque sea un operario y nadie lo haya validado. **C** | `index.html:15357, 15361, 4525` | Tres textos (firmado / cliente ausente / sin firma); rol real del autor | Alto | S |
| A-09 | Presupuestos / heredado | Al guardar un presupuesto se intenta siempre subirlo a Teamleader (genera el PDF, llama a la función y puede dejar aviso rojo). Varios textos de Teamleader siguen visibles en Presupuestos y Agenda. **C** | `index.html:9443, 9449, 9055`; textos en `:11015, :13548, :8081, :8599, :11879` | Condicionar llamada y textos a `HEREDADO` | Alto | S |
| A-10 | Presupuestos / IVA | IVA fijo al 21 %: no se puede aplicar el 10 % de reforma de vivienda ni inversión del sujeto pasivo. El PDF toma el IVA de la primera línea y la página de firma rotula «IVA 21 %» fijo. **C** | `index.html:5132, 9586, 11667`; `firmar.html:40-43` | Campo `iva_pct` por presupuesto (21 / 10 / 0 con nota), leído por PDF y página de firma | Alto | M |
| A-11 | Presupuestos / céntimos | En el PDF, base + IVA puede no coincidir con el total por 1 céntimo (medido: 0,19 % de los importes; p. ej. 3,50 → 0,74 → 4,23). **C** | `index.html:11696-11697` | Redondear la cuota y sumar: `cuota = r2(base·iva/100)`, `total = r2(base + cuota)` | Alto | S |
| A-12 | Estados de carga y error | Un error del servidor se pinta igual que «vacío»: «Sin obras todavía», «0 de 4 fichados». Al abrir, Hoy muestra «Estás fuera · Fichar entrada» aunque la persona esté dentro. **C** | `12-obras-error-390.png`; `index.html:948, 5865, 5665-5676` | Tres estados por lista (cargando / error con «Reintentar» / vacío); botón de fichar desactivado hasta la primera sincronización. Maqueta en `13-obras-error-despues-390.png` | Alto | M |
| A-13 | Diseño / regresión PR #6 | El amarillo `#FABF10` se usa como color de texto y con texto blanco encima: contraste 1,47-1,68:1 («Ahora» en Agenda, insignias «En curso» y «Enviado · esperando», títulos del tablero). **C** medido | `index.html:462, 326`; `10-agenda-390.png` | Amarillo solo como fondo con texto `#1A1A1A`; variable aparte para texto ámbar oscuro (`#7D5410`) | Alto | S |
| A-14 | Presupuestos (móvil) | En la tarjeta de presupuesto la insignia y la fecha se salen (x = 430-478 en pantalla de 390): la fecha no se ve. **C** | `index.html:11020-11023`; `02-presupuestos-390.png` | `flex-wrap` en la fila (CSS en §4.4 A) | Alto | S |
| A-15 | Escritorio | El ancho máximo del PR #6 deja elementos desalineados (títulos y «‹ Volver» en x = 20 frente a x = 303) y encaja el tablero de clientes en 760 px (2,5 columnas de 12). **C** | `index.html:515-522`; `14-clientes-1366.png`, `16-agenda-1366.png` | Limitar con relleno del contenedor y excluir tableros (CSS en §4.4 F) | Alto | S |
| A-16 | Fichar / ajustes | La app dice «Ubicación registrada al fichar» y ofrece ese ajuste, pero no hay ninguna captura de ubicación. Los interruptores «Aviso de fichaje» y «Operarios ven importes» tampoco hacen nada. **C** | `index.html:538, 5681, 7141, 4695` | Retirar textos e interruptores hoy; decidir después si se implementa la ubicación (y reflejarlo en privacidad) | Alto | S |
| A-17 | Ajustes / empresa | Nombre de empresa, CIF y correo de copia se guardan solo en el móvil donde se escriben: en el del encargado los PDF salen sin CIF y los partes no llevan copia. **C** | `index.html:16109, 15312, 7091, 4285` | Guardarlos en la tabla `empresa`, que ya existe (`supabase-db.js:334-339`) | Alto | S |
| A-18 | Obras y empleados | «Guardar» sin bloqueo: dos toques crean dos obras (dos códigos) o dos empleados. **C** | `index.html:2662-2693, 1946-1971` | Bandera de ocupado y `<button disabled>` | Alto | S |
| A-19 | Clientes (tablero) | Mover una tarjeta a «citado» llama a una función que no existe: no pasa nada. **C** | `index.html:12378` (`A.ag_nuevaCita`) | Llamar a `agNuevaCita(id, false)` | Medio | S |
| A-20 | Parte nuevo / regresión PR #6 | La cabecera «Personal y horas / Mismas horas a varios / pasos de 15 min» se parte en 3 columnas de 2 líneas; el contador de pasos es incoherente (1/2, 2/3, 3/3). **C** | `index.html:7411, 7517, 7631`; `20-parte-nuevo-390.png` | Enlace en su propia línea; contador calculado una vez | Medio | S |
| A-21 | PDF registro de jornada | Subtítulo «Nº Noviembre de 2026» (se antepone «Nº» a cualquier referencia); ocupa 1341 px para un A4 de 1123, así que las firmas saltan a una segunda hoja; fines de semana como «Sin fichaje». **C** | `index.html:15344, 7119`; `19-doc-planilla-794.png` | Quitar «Nº» cuando no es número; compactar filas; fin de semana en gris | Medio | S |
| A-22 | Accesibilidad básica | Sin foco visible (`outline:none` global) y zoom bloqueado (`maximum-scale=1`). **C** | `index.html:34, 6` | `:focus-visible{outline:3px solid #1a1a1a;outline-offset:2px}`; quitar `maximum-scale` | Medio | S |

### 3.2 Siguiente

| ID | Área | Problema | Evidencia | Propuesta | Impacto | Esf. |
|---|---|---|---|---|---|---|
| S-01 | Presupuesto firmado | Solo «Modificar» está bloqueado: firmado se puede borrar, renombrar, reasignar de cliente o cambiar la respuesta. **C** en interfaz; base **P** | `index.html:11235, 10136, 10252, 12140, 12043` | Bloqueo en la base (trigger) y ocultar acciones; guardar huella del PDF firmado | Alto | M |
| S-02 | Coherencia PDF ↔ firma | Tres cálculos de totales: servidor, página de firma y PDF (calculado en el móvil). Con descuento global el PDF no desglosa «Suma / Descuento». «Subtotal» sale en castellano en los PDF en inglés, catalán y alemán. **C** | `index.html:11695, 11684, 11944`; `firmar.html:74` | El servidor devuelve base, IVA y total y todos pintan lo mismo; clave `subtotal` en `presu-idiomas.js` | Alto | M |
| S-03 | Presupuestos / guardado | Edición no transaccional (borra, actualiza línea a línea, recalcula): si se corta, quedan líneas nuevas con total antiguo. El origen de cada partida se reconstruye después con una actualización por línea. **C** | `index.html:11336-11380, 9463-9476` | Una sola llamada transaccional con altas, cambios y bajas | Alto | M |
| S-04 | Datos / tope de filas | Ninguna consulta pagina. Con el tope habitual de 1.000 filas se cortarían en silencio los fichajes más recientes. Totales «en la empresa» y «12 meses» se calculan solo con 120 días en memoria. La agenda baja todos los clientes con todo. **C** consultas; corte **P** | `supabase-db.js:419-443`; `visitas-db.js:358-364, 73-80`; `index.html:6973` | Paginar con `.range()`, columnas explícitas, totales agregados en el servidor, etiquetar «últimos 4 meses» | Alto | M |
| S-05 | Partes / estados | Una sola columna mezcla firma y envío: al enviar se pierde si estaba firmado. No hay borrador, validación del encargado ni edición: un parte guardado solo se puede borrar (definitivo, firma incluida). **C** | `index.html:4204, 4546, 4648-4665` | Separar `firma_estado`, `enviado_en`, `validado_por`; flujo borrador → guardado → validado → enviado; edición con historial hasta validar | Alto | M |
| S-06 | Fichajes / olvidos y correcciones | Nada detecta una salida olvidada (jornada de 20 h sin marca). Solo Administración corrige; el operario no puede pedirlo; no queda motivo ni rastro. «Añadir fichaje» no comprueba solapes. **C** | `index.html:6917-6940, 2060, 2142-2176`; `supabase-db.js:345-351` | Aviso al superar el tope; lista «fichajes abiertos»; «Pedir corrección» con motivo y aprobación; tabla de auditoría | Alto | M |
| S-07 | Imputaciones | «Guardar imputación» borra todo el día y reinserta línea a línea: un fallo deja el día vacío o duplicado. **C** | `index.html:1888-1889, 1793-1796` | Función transaccional `reemplazar_imputaciones` | Alto | M |
| S-08 | PDF registro de jornada | Varios tramos se imprimen como primera entrada-última salida sin pausas. Faltan NIF del trabajador, nº de afiliación, CCC, centro de trabajo, totales semanales y horas extra. Un periodo firmado puede cambiarse después sin aviso. **C** | `index.html:6931-6934, 7091-7097, 14294` | Una fila por tramo; campos en `empleados`/`empresa`; marcar «modificado tras la firma» y versionar | Alto | M |
| S-09 | PDF del parte | No incluye zona, capítulo/partida, hora de inicio y fin, NIF del cliente ni fecha de firma. Numeración `PT-MMDD-XXXX` sin año ni correlativo; revisión siempre «00». **C** | `index.html:15334-15371, 991, 15290` | Número correlativo por año (PT-2026-0123) desde la base; añadir zona, partida y horario | Medio | M |
| S-10 | Lista de partes | Sin buscador ni filtros ni detalle (solo PDF); «N en total» siendo 120 días. El operario no tiene «Partes» en su barra ni puede ver lo que envió. Cada tarjeta lleva 5 botones iguales con «Borrar» junto a «Enviar». **C** | `index.html:6153-6225, 14149`; `06-partes-390.png` | Filtros por obra/estado, «Ver anteriores», detalle; 1 acción primaria + 2 secundarias + «⋯» (maqueta `07`) | Medio | M |
| S-11 | Mensajes de error | Unas 169 rutas muestran el error crudo en inglés («JWT expired», «row-level security»); hay jerga interna («no vinculado en Supabase»); el aviso dura 4 s. Unos 62 `catch` silenciosos, algunos en escrituras (motivo de rechazo, guardar cliente, cita a «visitada»). «PIN incorrecto» se ve 0,4 s. **C** | `index.html:1860, 2592, 12078, 12457, 8075, 1414`; `supabase-auth.js:62` | Función única `mensajeHumano(e)` con traducciones; avisos de error que se cierran al tocar; registrar y avisar en escrituras | Medio | M |
| S-12 | Pérdida de lo escrito | Tocar fuera de una hoja la cierra aunque tenga datos o una firma dibujada. «Cancelar» en obra y empleado descarta sin preguntar. Los refrescos en segundo plano repintan toda la pantalla y cierran el teclado. Cambiar la fecha del parte sustituye cuadrilla y horas sin avisar. **C** / foco **P** | `index.html:15429, 6131, 1431, 5462, 3968-3977` | No cerrar por fondo en hojas con formulario; confirmación si hubo cambios; no repintar con un campo enfocado | Medio | S-M |
| S-13 | Diseño / sistema | Sin escala: 25 tamaños de letra, 3 familias, 19 rellenos, 13 radios, 8 sombras, 2.311 estilos en línea. Verde heredado en 160+ usos. 6 variantes de botón y 4 estilos de selector segmentado. **C** medido | §4 | Variables de diseño (6 tamaños, espaciado 4/8/12/16/24/32, radios 4/8/12), retirar verde y monoespaciada. Maqueta `09` | Alto | M |
| S-14 | Accesibilidad estructural | Solo 1-7 de cada 11-26 acciones por pantalla son alcanzables con teclado (son `div`/`span`). Las hojas no atrapan el foco ni cierran con Escape. Sin regiones, encabezados ni avisos en vivo. Campos sin etiqueta asociada. Los filtros de facturas dejaron de ser `<button>` en el PR #6. **C** medido con axe | `index.html:14194, 15388`; §4.5 | `<button>` o `role="button" tabindex="0"`; `role="dialog"`; `<main>`, `<nav>`, `<h1>`; `<label for>` | Medio | M |
| S-15 | Táctil y contraste restantes | Tras el PR #6 quedan ~20 tipos de elemento por debajo de 44 px (filas de planilla 37 px, orden del tablero 19 px, filtros de agenda 22 px, casilla de aceptar en `firmar.html` 13 px). Textos a 2:1 en el parte nuevo y botones deshabilitados. **C** medido | Lista en §4.5 | Subir áreas a 44 px; texto informativo ≥ 4,5:1 | Medio | S |
| S-16 | Negocio / presupuesto → obra | El presupuesto objetivo de la obra se carga a mano desde Excel; al aceptar un presupuesto solo se enlaza la obra. **C** | `index.html:3067, 12089-12122`; `supabase-db.js:237` | Al aceptar o firmar, volcar capítulos y partidas a la obra como línea base congelada | Alto | M |
| S-17 | Negocio / facturas → coste | Las facturas recibidas tienen obra pero no capítulo ni suman al coste de la obra. Faltan tipo de IVA, retención, vencimiento y la comprobación base + IVA = total. **C** | `sql/etapa112…:28-58`; `factura-recibida/index.ts:327-334` | Añadir campos; al confirmar, crear el coste de obra enlazado a la factura | Alto | M |
| S-18 | «Subir factura» robustez | Cualquier fallo de red dice «la función no está subida todavía»; HEIC falla en Android; subidas abandonadas y sus PDF no se limpian; duplicados solo con CIF; sin tope de uso de la IA; respuesta puede cortarse. **C** | `facturas-recibidas.js:87-89, 63`; `index.ts:55, 93, 270-290` | Mensajes por tipo de fallo; limpieza programada a 7 días; tope diario por usuario; más margen de respuesta | Medio | S |
| S-19 | Calidad / CI | Sin pruebas ni comprobación automática: todo el control antes de publicar es manual. **C** | No existe `.github/` | Flujo mínimo: `node --check` de cada módulo, archivos del precaché existen, caché subida, pruebas de `partidas-calc` y `bc3-import` | Alto | S |
| S-20 | RGPD / firma | La página de firma recoge nombre, DNI y firma sin cláusula informativa; `privacidad.html` no está enlazada desde ninguna pantalla y no menciona firma, lectura de facturas con IA ni Drive. El DNI solo se valida por formato (y solo en castellano). **C** | `firmar.html:76-81, 101-103`; `privacidad.html` | Actualizar la política, enlazarla en login y firma, validar letra del DNI/NIE, guardar evidencias de firma en servidor | Medio | S |
| S-21 | Bases de precios (BC3) | Importación no atómica (borra descompuestos y sube por lotes: si se corta, la base queda coja). El lector asume ANSI y los BC3 suelen venir en página 850 (acentos rotos); ignora decimales `~K`. **C** / efecto **P** | `supabase-db.js:147-151`; `bc3-import.js:51-64, 75, 31` | Importar a tablas temporales e intercambiar en una transacción; tabla CP850; probar con el BC3 real antes de importar | Medio | M |
| S-22 | Partes / datos | Materiales en texto libre («50 m») sin unidad ni importe; sugerencias fijas de instalaciones. La rueda de horas llega a 10 h con tope de 12. Si falla la carga del presupuesto, el reparto por partidas desaparece sin aviso. **C** | `index.html:4215-4217, 7354, 7387, 2965` | Cantidad + unidad desde la base de precios o las partidas de la obra; rueda hasta el tope; aviso «Reintentar» | Medio | S-M |
| S-23 | Varios funcionales | Empleados emparejados por nombre (dos iguales se funden). El informe «Horas de obra» no coincide con la pantalla (faltan inactivos y mano extra) e imprime «en_curso». La búsqueda de clientes falla con comas o paréntesis («García, S.L.»). **C** / **P** | `index.html:780-826, 7117`; `visitas-db.js:33` | Emparejar por `empleado_id`; misma lista que la pantalla; escapar el texto de búsqueda | Medio | S |
| S-24 | Documentación | `CLAUDE.md` desfasado: tamaño real, «Subir factura» ya está en `main`, referencias a archivos que no existen. **C** | `CLAUDE.md`; `index.html:511`; `sw.js:2` | Actualizar «Estado» y «Pendiente» | Bajo | S |
| S-25 | Seguridad / base de datos | Mínimo privilegio: retirar permisos por defecto al rol anónimo (hoy la única barrera es RLS, activa en las 68 tablas); limitar la visibilidad de importes a los perfiles que ven costes; alinear permisos de archivos con los de datos; afinar reglas de edición por autor; límites de tamaño y tipo en los almacenes de archivos. **C** | Auditoría de catálogos (solo lectura) | Una migración de endurecimiento | Medio | S-M |
| S-26 | Seguridad / funciones | Restringir destinatarios y volumen de los correos que envía la app; límites de uso en la lectura automática de facturas; caducidad de los enlaces de presupuesto y protección del documento firmado; protección antiabuso del formulario web y separación de servicios entre marcas; sanear datos exportados a hojas de cálculo; validar adjuntos y normalizar mensajes de error. **C** | Código desplegado de las 15 funciones | Cambios pequeños función a función | Medio | S-M |
| S-27 | Seguridad / varios | Revisar custodia y alcance de las copias de seguridad (no incluyen los usuarios de acceso); revisar el historial del repositorio en busca de material sensible (capturas antiguas borradas); aplicar las recomendaciones del analizador de Supabase. **C** / historial **sin abrir** | — | Revisión puntual | Medio | S |
| S-28 | Base de datos / limpieza | 2 tareas programadas heredadas inactivas, 2 disparadores muertos, 10 tablas vacías heredadas, columnas `tl_*` sin valores, el motor de presupuestos heredado sigue desplegado. **C** | Catálogos | Migración de limpieza tras una copia | Bajo | M |

### 3.3 Más adelante

| ID | Área | Problema | Evidencia | Propuesta | Impacto | Esf. |
|---|---|---|---|---|---|---|
| M-01 | Negocio | No hay resumen económico de todas las obras ni desvío por capítulo; el encargado no ve horas previstas frente a reales; sin certificaciones; sin exportación de facturas ni economía; sin tarifas de horas extra o festivas; incidencias sin seguimiento. | `index.html:3640-3700, 1150`; `supabase-db.js:855-866` | Ver §8 | Alto | L |
| M-02 | PDF | Todos los PDF son una imagen por página: texto no seleccionable, más peso y dependen del móvil que los genera. | `index.html:4447, 4492` | PDF con texto real (jsPDF o servidor) | Medio | L |
| M-03 | Código heredado | Unas 2.500-3.000 líneas retirables: legalización (≈450), motor fotovoltaico (≈400), aerotermia (≈156), Teamleader (≈350), lista de la compra (≈200), esquemas antiguos (≈500 en `visitas-schemas.js`), `legalizacion/*.pdf` (476 KB), acciones sin uso (`cambiarRol`, `addUser`, `reenviar`). | Recuento por búsqueda | Retirar por fases tras confirmar que ningún registro lo necesita | Medio | L |
| M-04 | Rendimiento | `index.html` 1,13 MB (298 KB comprimido) en un solo módulo. `listarPartes` baja la firma en base64 de todos los partes en cada sincronización; cada cambio de pestaña vuelve a bajar todo. | `supabase-db.js:438`; `index.html:1431` | Cargar bajo demanda lo de oficina; quitar `firma` del listado; refresco con antigüedad mínima de 30-60 s | Medio | M-L |
| M-05 | Cabeceras y dependencias | Sin política de seguridad de contenido (CSP); jsPDF 2.5.1 (2022) y html2canvas sin actualizar; versiones distintas de `supabase-js` en cliente y función. | `vendor/`; `index.ts:33-34` | CSP primero en `firmar.html`; actualizar jsPDF probando los PDF; anotar versiones | Medio | S-M |
| M-06 | Textos | El mismo documento con tres nombres («Planilla de horas», «Registro de jornada», «Mi registro»); el parte llamado «informe»; «Jefe» / «Jefe de obra» / «Encargado»; «Versión 1.0» fija; «Noviembre De 2026». | `index.html:6787, 7601, 6805, 518, 6597` | Glosario fijo (Parte de trabajo / Registro de jornada / Encargado); versión = número de caché | Bajo | S |
| M-07 | Restos del origen | Identificadores `sysAuth` / `sysDB`; textos de fases «montaje, puesta en marcha, legalización». | `index.html:504-505, 7193` | Renombrar en un cambio aparte | Bajo | S |
| M-08 | Detalles | Manifest sin `id` y con orientación forzada; CSV sin neutralizar fórmulas; fechas con la zona del móvil en vez de Europe/Madrid; fichaje que cruza medianoche cuenta entero en el día de entrada; `esc()` y funciones numéricas duplicadas; «Descargar copia» solo guarda 120 días; importes sin separador de miles («1456,00 €»); animaciones sin `prefers-reduced-motion`; iconos mezclados (caracteres y SVG). | `manifest.webmanifest`; `index.html:8240, 1259, 6924, 4797` | Limpieza agrupada en uno o dos cambios | Bajo | S-M |

---

## 4. Diseño visual

### 4.1 Veredicto

**¿Parece la app de una constructora seria?** Los documentos, sí: cabecera de control con código y revisión, rejilla, Arial, total en amarillo con texto negro. La app, todavía no del todo: es limpia y usable, pero habla otro idioma (fondo crema, pastillas redondas, tarjetas con sombra, etiquetas en monoespaciada, verde como segundo color). **El cambio de mayor retorno es llevar a la app el sistema que ya definen los PDF.**

### 4.2 Medidas (30 pantallas a 390 px)

| Aspecto | Hoy | Propuesta |
|---|---|---|
| Familias | 3: Barlow, IBM Plex Mono, Barlow Semi Condensed | 2: condensada (títulos, etiquetas, cifras) + Barlow o Arial (texto). Fuera la monoespaciada |
| Tamaños de letra | 25 (de 8 a 60 px). El más usado, 11 px; 110 textos ≤ 10,5 px | 12 / 14 / 16 / 20 / 24 / 32 (+44 para el reloj) |
| Pesos | 4, con 66 combinaciones familia/tamaño/peso | 400 / 600 / 700 |
| Relleno y márgenes | 19 y 21 valores (7, 9, 11, 13, 15 px frecuentes) | 4 / 8 / 12 / 16 / 24 / 32 |
| Radios | 13 (de 3 a 99 px) | 4 / 8 / 12 |
| Sombras | 8 | Ninguna: borde de 1 px |
| Fondo general | Crema `#F5F4EF` | Gris de marca `#F2F2F2` |
| Superficie de color | Verde `#206028` + `#3D8F4A`: 0,44 M px². Amarillo `#FABF10`: 0,016 M px² | Verde solo en estados; amarillo como único acento |
| Estilos en línea | 2.311 atributos `style=""` (la causa de que no haya escala) | Clases y variables |

### 4.3 Componentes, estados e iconos

| Elemento | Observación | Propuesta |
|---|---|---|
| Botones | 6 variantes (`.btn`, `.pill`, `.chip`, `.ag-accion`, `.fila-obra`, `div.btn`) con radios 14, 18 y 99 px | 3 niveles: primario negro, secundario con borde, texto. Destructivo separado del principal |
| Selectores | 4 estilos para lo mismo (segmentado, chips, pestañas subrayadas, enlaces «Todas/Mías») | Un solo segmentado |
| Tarjetas | Selección con tres bordes distintos (amarillo, verde, rojo) | Un único estilo de selección |
| Cabeceras | Blanca en listas, negra en detalle, verde al fichar; «Ajustes» y «Clientes» sin marca | Regla única: blanca con línea negra fina, como los documentos |
| Vacío | Tarjeta de texto sin icono ni acción (salvo Partes) | Icono + frase + acción principal |
| Carga | «Cargando…» a 11 px, o un falso «vacío» | Esqueleto de 3 tarjetas |
| Error | Rosa en Presupuestos y Agenda, gris en Facturas, inexistente en Obras e Inicio | Tarjeta única con «Reintentar» (maqueta `13`) |
| Éxito | Aviso negro arriba, sin icono | Añadir ✓ y `role="status"` |
| Iconos | Barra inferior coherente (trazo 1,8). Fuera se mezclan caracteres (‹ ⇅ ⋯ ✎ ↻ ⚠) con SVG. «Perfil» del operario usa el engranaje | Un único juego de trazo |
| Microinteracciones | Solo la pulsación de `.btn` y la subida de la hoja; sin `hover` en escritorio | `hover` y `focus-visible` en todo lo pulsable |
| Marca de agua | Sigue en «Hoy» (40 px, opacidad .28): parece un logo desvaído | Quitarla también ahí (`index.html:161`) |
| Modo oscuro | No existe | No recomendado ahora: prioridad baja y el login ya es oscuro |

### 4.4 Antes y después (maquetas con CSS inyectado, sin tocar el código)

| | Antes | Después | Cambio |
|---|---|---|---|
| A | `02-presupuestos-390.png` | `03-presupuestos-despues-390.png` | Fila de insignias con salto de línea; «esperando» en amarillo con texto negro; resumen en lugar del párrafo de Teamleader |
| B | `04-fichar-390.png` | `05-fichar-despues-390.png` | Pantalla del operario fichado en negro con línea amarilla en vez de verde |
| C | `06-partes-390.png` | `07-partes-despues-390.png` | 1 acción primaria, 2 secundarias y «⋯» |
| D | `08-obras-390.png` | `09-obras-despues-390.png` | Sistema técnico: radios 6-8 px, sin sombra, etiquetas condensadas, fondo `#F2F2F2` |
| E | `10-agenda-390.png` | `11-agenda-despues-390.png` | Amarillo con texto negro; filtros de 44 px |
| F | `14-clientes-1366.png`, `16-agenda-1366.png` | `15-clientes-despues-1366.png` | Escritorio alineado y tablero a todo el ancho |
| G | `12-obras-error-390.png` | `13-obras-error-despues-390.png` | Estado de error con «Reintentar» |

CSS propuesto:

```css
/* A · Presupuestos */
[data-a="presuAbrir"]>.row.g8{flex-wrap:wrap;row-gap:6px}
[data-a="presuAbrir"]>.row.g8>.grow{display:none}
[data-a="presuAbrir"]>.row.g8>.tiny{margin-left:auto;white-space:nowrap}
[data-a="presuAbrir"] .badge{max-width:100%;overflow:hidden;text-overflow:ellipsis}

/* B · Fichar (además: index.html:5699, fondo var(--tinta)) */
.semaforo{background:#1a1a1a;border-bottom:4px solid #fabf10}
.pill-verde,.btn-verde{background:#1a1a1a;color:#fff}

/* C · Partes */
.botonera{display:grid;grid-template-columns:1fr 1fr 1fr 44px;gap:8px}
.botonera [data-a="abrirEnvioParte"]{background:#1a1a1a;color:#fff;order:-1}
.botonera [data-a="verPdf"],.botonera [data-a="compartirParte"]{background:#fff;box-shadow:inset 0 0 0 1.5px #1a1a1a}

/* D · Sistema técnico */
.card{border-radius:8px;box-shadow:none;border:1px solid rgba(26,26,26,.14)}
.pill,.chip,.btn,.inp{border-radius:6px}
.badge{border-radius:3px;font:700 11px/1 var(--cond);letter-spacing:.06em;padding:5px 7px}
.lbl,.tiny{font-family:var(--cond);font-weight:600;font-size:12px;letter-spacing:.07em}
body,.scroll{background:#f2f2f2}

/* E · Agenda */
.ag-cuando.hoy{background:#fabf10;color:#1a1a1a}
[data-a="ag_filtro"]{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border-radius:6px;background:#f2f2f2;color:#1a1a1a;text-decoration:none}
[data-a="ag_filtro"].on{background:#1a1a1a;color:#fff}

/* F · Escritorio */
@media (min-width:900px){
  .hdr>*,.hdr-dark>*,.semaforo>*,.hoja>*,.scroll>*{max-width:none}
  .hdr,.hdr-dark,.semaforo,.hoja,.scroll{padding-left:max(20px,calc(50% - 380px));padding-right:max(20px,calc(50% - 380px))}
  .scroll:has(.tb-wrap),.scroll:has(.pl-wrap){padding-left:32px;padding-right:32px}
}
```

### 4.5 Verificación del PR #6

| # | Mejora | Veredicto | Lo que queda |
|---|---|---|---|
| 1 | Barra con iconos y «Más» | Bien | «Presupuestos» de admin no está en «Más» y marca «Hoy» como activa; destinos no alcanzables con teclado; etiqueta inactiva a 4,38:1 |
| 2 | Marca de agua | Parcial | Sigue en «Hoy» |
| 3 | Táctil 44 px | Mayormente bien | Filas de planilla 350×37; orden del tablero 57×19; «Corregir fichaje» 43×14; «Guardar» empleado 46×16; filtros de agenda 45×22; «Borrar firma» 34×14; título de presupuesto 350×30; en `firmar.html`: casilla 13×13, «Borrar» 82×15 |
| 4 | Contraste | Gran mejora (de 719 a 231 nodos con fallo) | Regresión del amarillo (A-13); textos del parte nuevo a 2:1 |
| 5 | Paleta | Parcial | Verde heredado: `--verde` ×58, `--verde-o` ×68, `pill-verde` ×18; acciones en verde («Planificar semana», «Enviar», «+ Nueva cita», «Fichar entrada») |
| 6 | Botones unificados | Parcial | 6 variantes y 3 radios |
| 7 | Ancho máximo en escritorio | Con fallos | A-15 |
| 8 | Filtros de facturas | Bien a la vista | Ya no son `<button>` (teclado); «Pendiente de revisar» parte en 2 líneas |
| 9 | Desbordes en móvil | No corregido en Presupuestos | A-14 |
| 10 | Legalización FV oculta | Bien | — |

### 4.6 Documentos PDF

| Documento | Captura | Observaciones |
|---|---|---|
| Parte de trabajo | `17-doc-parte-794.png` | Aspecto correcto. Contenido: A-08 y S-09 |
| Presupuesto | `18-doc-presupuesto-794.png` | El pie de empresa aparece en mitad del flujo, antes de «Ambas partes aceptan…» e «Información de pago»; la referencia que encabeza es el código de la visita; subtotales en marrón sobre amarillo pálido, flojos |
| Registro de jornada | `19-doc-planilla-794.png` | A-21 y S-08 |
| Todos | — | Mezcla de fuentes dentro de un documento Arial: cifras en Barlow Semi Condensed y sello «Validado digitalmente» en IBM Plex Mono. Importes sin separador de miles |

---

## 5. Funcionamiento por perfil

Prioridad: lo que ahorra tiempo al encargado en obra.

### 5.1 Operario

| Paso | Qué pasa hoy | Mejora | ID |
|---|---|---|---|
| Abrir la app en obra | Con poca cobertura tarda o queda en blanco | Caché a los 3-4 s y dependencias autoalojadas | A-05, A-06 |
| Ver su estado | «Estás fuera» mientras carga, aunque esté dentro | Estado «Comprobando…» | A-12 |
| Fichar sin cobertura | Se pierde | Cola local y reenvío automático | A-04 |
| Olvidar la salida | Nadie avisa; jornada de 20 h | Aviso al superar el tope | S-06 |
| Corregir un fichaje | No puede pedirlo desde la app | «Pedir corrección» con motivo | S-06 |
| Ver sus partes | No tiene pestaña ni PDF | Lista propia en solo lectura | S-10 |
| PIN incorrecto | Mensaje de 0,4 s | Mensaje fijo hasta la siguiente tecla | S-11 |

### 5.2 Encargado (jefe)

| Paso | Qué pasa hoy | Mejora | ID |
|---|---|---|---|
| Hacer el parte | Reparto por partidas con horas en decimal y máximo 3 partidas; rueda hasta 10 h | Mismo control de rueda; hasta 5-6 partidas; rueda hasta el tope | S-22 |
| Cambiar la fecha del parte | Se sustituyen cuadrilla y horas sin avisar | Recalcular solo si no se han tocado | S-12 |
| Guardar el parte con mala red | Puede quedar a medias o duplicarse | Guardado transaccional | A-07 |
| Enviar el parte | El PDF dice «cliente no presente» si no pidió firma | Texto correcto según el caso | A-08 |
| Corregir un parte | Imposible: solo borrar | Edición hasta validar | S-05 |
| Encontrar un parte | Sin filtros ni detalle | Filtros por obra y estado | S-10 |
| Imputar horas en grupo | Un fallo deja a unos guardados y a otros no | Guardado transaccional | S-07 |
| Materiales | Texto libre sin unidad | Selección desde las partidas de la obra | S-22 |
| Ver cómo va la obra | No ve horas previstas frente a reales | Vista de horas para el encargado (sin importes) | M-01 |
| PDF desde su móvil | Sale sin CIF ni copia a la gestoría | Datos de empresa en servidor | A-17 |

Atajos y automatismos que ahorran más tiempo: precargar el parte con la cuadrilla y la partida del último parte de esa obra (ya se hace en parte: marcar la partida como «sin confirmar»); aviso automático al encargado de fichajes abiertos al final del día; recordatorio «falta el parte de hoy» por obra planificada; envío del parte al cliente al validarlo, sin paso aparte.

### 5.3 Administración

| Paso | Qué pasa hoy | Mejora | ID |
|---|---|---|---|
| Alta de obra o empleado | Dos toques duplican | Bloqueo del botón | A-18 |
| Corregir fichajes | Sin motivo ni rastro; «Añadir fichaje» con dos selectores de fecha y hora a 00:00 | Auditoría; dos campos de hora con fecha fija | S-06 |
| Registro de jornada | PDF sin datos legales completos; en 2 hojas | Completar y compactar | A-21, S-08 |
| Totales de horas | Solo 120 días, sin decirlo | Totales del servidor | S-04 |
| Ajustes | Interruptores que no hacen nada | Retirar | A-16 |
| Subir factura | Mensajes de error engañosos; pendientes sin limpiar | Robustez | S-18 |
| Copia de seguridad | «Descargar copia» solo trae 120 días | Remitir a la copia del servidor | M-08 |

### 5.4 Presupuestos (oficina)

| Paso | Qué pasa hoy | Mejora | ID |
|---|---|---|---|
| Guardar presupuesto | Intenta subir a Teamleader | Quitar | A-09 |
| IVA | Solo 21 % | 21 / 10 / 0 | A-10 |
| Editar con mala red | Puede quedar descuadrado | Guardado transaccional | S-03 |
| Enviar en otro idioma | «Subtotal» en castellano; líneas manuales sin traducir aunque diga «Traduciendo…» | Aviso previo y clave traducida | S-02 |
| Tras la firma | Se puede borrar o cambiar | Bloqueo real | S-01 |
| Aceptado → obra | Hay que importar un Excel | Volcado automático | S-16 |
| Tablero de clientes | Mover a «citado» no hace nada | Arreglo de una línea | A-19 |
| Buscar cliente | Falla con comas | Escapar el texto | S-23 |
| Importar BC3 | Riesgo de acentos rotos y base a medias | Probar con el archivo real antes | S-21 |

---

## 6. Rendimiento

| Medida | Valor |
|---|---|
| `index.html` | 1.138 KB (298 KB comprimido), 16.264 líneas, un solo módulo |
| Arranque propio | 1.322 KB sin comprimir, unos 356 KB comprimido |
| Peticiones al arranque | 21 en login; 35 en Inicio (13 locales, 12 Supabase, 9 de fuentes, 1 CDN) |
| Primera pintura con contenido (local) | 150-190 ms; 308 ms con CPU ×4 |
| `render()` completo | 4,6-7,8 ms con CPU ×4: no es un problema |
| Nodos DOM | 82-318 |
| Precaché del service worker | ≈ 2,5 MB (incluye 1.088 KB de `vendor/` y `index.html` dos veces) |

Lo que está bien: html2canvas, jsPDF y pdf-lib se cargan solo al usarse; imágenes ligeras; ventana de 120 días; instalación atómica del service worker con cartel de actualización.

Mejoras por orden de retorno: (1) A-05 y A-06; (2) quitar `firma` del listado de partes y no refrescar todo en cada cambio de pestaña (M-04); (3) no pedir `empleados`, `ausencias` y `festivos` en la pantalla de login (3 peticiones inútiles) ni pintar el login antes de restaurar la sesión (parpadeo); (4) paginación (S-04); (5) cargar bajo demanda los módulos de oficina (M-04).

---

## 7. Calidad de código

| Tema | Dato |
|---|---|
| Sintaxis | Módulo de `index.html` extraído y `node --check` correcto |
| `alert` / `confirm` / `prompt` | 0 |
| `console.log` residuales | 0 |
| Acciones `data-a` sin manejador | 0 (el único fallo es A-19, una llamada interna) |
| `<input type="file">` fuera del DOM | 0 |
| «Sysefen» | 0 apariciones (quedan `sysAuth` / `sysDB`, M-07) |
| `catch` | 291; unos 62 silenciosos (S-11) |
| Estilos en línea | 2.311 |
| Código heredado retirable | ≈ 2.500-3.000 líneas + 476 KB (M-03) |
| Duplicados | `esc()` ×3; 4 criterios de lectura de decimales; `eur` redefinido |
| Pruebas y CI | No hay (S-19) |
| Datos sensibles en el repositorio | No se han encontrado claves, IBAN, teléfonos ni precios |

---

## 8. Control de costes por obra

Lo que ya existe: coste por hora de cada empleado con histórico, economía por obra con coste real de personal y material, margen y semáforo; albaranes con importe; imputación de horas a partidas; facturas recibidas con obra.

| Paso | Qué falta | ID |
|---|---|---|
| 1. Objetivo | Volcar el presupuesto aceptado a la obra (capítulos, partidas, coste y venta previstos) como línea base congelada | S-16 |
| 2. Coste de mano de obra | La tabla de coste por hora está **sin datos**: hasta cargarla, la mano de obra real sale a 0. Faltan también tarifas de horas extra, festivas y nocturnas y que la planilla marque jornadas anómalas | M-01, S-06 |
| 3. Coste de materiales | Materiales del parte con cantidad, unidad y precio; base imponible obligatoria en albaranes | S-22 |
| 4. Facturas | Capítulo en la factura y alta automática del coste al confirmarla; campos fiscales | S-17 |
| 5. Desvío | Vista por obra y capítulo: previsto frente a real (horas × coste + materiales + facturas), con semáforo | M-01 |
| 6. Resumen | Pantalla «Obras · economía» con todas las obras y exportación a Excel; vista de horas previstas/reales para el encargado | M-01 |
| 7. Ingresos | Certificaciones a origen por partida y facturación emitida | M-01 |

Detalles del modelo: los costes de obra no llevan capítulo; una factura solo admite una obra (falta reparto); el reparto de horas por partida no dice quién las hizo; hay que evitar el doble conteo albarán + material del parte + factura.

Orden recomendado: cargar costes por hora → 1 → 4 → 5 → 6. Con esos cuatro pasos ya se ve el margen real de cada obra.

---

## 9. Seguridad (resumen público)

Auditoría de solo lectura (catálogos, políticas y código desplegado; sin leer datos de clientes ni empleados).

| Aspecto | Resultado |
|---|---|
| RLS | Activa en las 68 tablas; todas las políticas son para usuarios con sesión; las 8 vistas respetan los permisos de quien consulta |
| Almacenes de archivos | Los 8 son privados; solo uno tiene límite de tamaño y tipo |
| Funciones de servidor | 15; todas validan sesión y rol, clave o token dentro del código; sin llamadas a destinos variables |
| Página de firma | Todo lo que llega del servidor se escapa; token con entropía suficiente; firma de un solo uso |
| Secretos en el repositorio | No se han encontrado (ni en el historial, con los patrones habituales) |
| Segundo factor | Ningún usuario lo tiene |
| Analizador de Supabase | Avisos menores de seguridad; de rendimiento, nada urgente con el volumen actual (57 claves foráneas sin índice, 22 índices sin uso) |
| No comprobado | Configuración de acceso en el panel (registro público, captcha, límites de intentos): hay que mirarla a mano. Dos funciones grandes revisadas por muestreo |

Orden recomendado: (1) hoy, sin código: ajustes del panel de acceso (SEG-01 fase 1, SEG-06); (2) una migración pequeña: SEG-04, SEG-05 y S-25; (3) funciones: SEG-02 y S-26; (4) nuevo inicio de sesión (SEG-01 fases 2 y 3).

Desfase detectado entre `CLAUDE.md` y el servidor: las migraciones 111 y 112 **ya están aplicadas** y la función `factura-recibida` **ya está desplegada** (idéntica a la del repositorio); la 110 sigue sin aplicar; existe una migración no documentada (`web_contactos_mares`).

---

## 10. Limitaciones

- No se ha entrado en producción con ninguna cuenta: las pantallas se han revisado con datos falsos en memoria.
- No capturadas: visitas y toma de datos, cita nueva, alta de obra y de cliente, importador BC3 y buscador de partidas, costes de personal, revisión de factura tras la lectura con IA. Revisadas solo en código.
- Los PDF se han revisado como plantilla HTML a 794 px, no como archivo final.
- Los recuentos de código heredado son por búsqueda, no por análisis de alcanzabilidad.
- Los puntos marcados **P** dependen del servidor y hay que confirmarlos allí.
