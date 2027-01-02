# BENSOL · Control de obra

PWA de control de obra de BENSOL Ingeniería y Construcción (Palma de Mallorca): visitas y toma de datos, citas, presupuestos, firma del cliente, obras con fases, partes, planillas y horas. Producción en https://app.bensolic.es.

Idioma de trabajo: español. Respuestas concisas y directas.

## Dónde vive cada cosa

| Pieza | Dato |
|---|---|
| Web | Este repositorio, rama `main`, publicado con GitHub Pages desde la raíz (`CNAME` = app.bensolic.es). Publica en 1-2 minutos tras el push. |
| Backend | Supabase, proyecto `qmlweijcckzdtnebhbdj` (Postgres con RLS, Storage, Edge Functions en Deno, pg_cron) |
| Correo | Resend, remitente `noreply@bensolic.es`, respuesta a `info@bensolic.es` |
| DNS | Hostalia (lo gestiona el dueño) |

**Este repositorio es público.** No subir nunca claves, PIN, datos de clientes, bases de precios de pago (archivos BC3 del colegio) ni precios propios o de terceros. Los secretos van solo en Supabase → Edge Functions → Secrets, y nunca se piden por chat.

Las migraciones SQL y el código de las Edge Functions **no están en este repositorio**: se aplican y despliegan con el conector de Supabase. Para ver el estado real, usar `list_migrations`, `list_edge_functions` y `get_edge_function` (el código desplegado manda).

## Arquitectura de la web

- `index.html`: SPA en un solo archivo (~15.000 líneas, ~1 MB) con `<script type="module">`. No leerlo entero: localizar con `grep -n` y leer tramos.
  - Las acciones se disparan con atributos `data-a`. **`A.ag(a,d,e)` solo atiende acciones que empiezan por `ag_`**; cualquier otra acción nueva hay que añadirla a la cadena principal `if (a === '...')`, si no, no hace nada.
  - Escapar todo dato que se pinte con `esc()`.
  - No usar `alert`, `confirm` ni `prompt`: confirmaciones en pantalla.
  - Los `<input type="file">` deben estar añadidos al DOM (si no, fallan en iPhone).
- `sw.js`: service worker. **Subir la versión de caché en cada cambio web** (`bensol-vN` → `N+1`; ahora `bensol-v33`). El código se sirve red-primero; imágenes y `vendor/` desde caché. Todo archivo listado en el precaché tiene que existir (un 404 rompe la instalación).
- `supabase-client.js` (cliente, supabase-js fijado a una versión exacta), `supabase-auth.js` (login por perfil y PIN), `supabase-db.js` (acceso a datos, exporta `Bensol.db`).
- `visitas-schemas.js` (tipos de visita y esquemas de toma de datos, con `loQueFalta`, condiciones `si: {campo, incluye}`, `capitulosDeFicha`), `visitas-form.js`, `visitas-db.js`.
- `presu-idiomas.js`: textos del presupuesto en es / en / ca / de.
- `bc3-import.js`: lector de BC3 (FIEBDC-3) para importar bases de precios desde la app. `partidas-calc.js`: precio de una partida con exclusión de materiales («sin suministro»).
- `firmar.html`: página pública donde el cliente ve y firma el presupuesto (por token en la URL).
- `vendor/`: html2canvas, jsPDF y pdf-lib autoalojados (sin CDN).
- `admin/`: **panel de Administración** (app.bensolic.es/admin, escritorio, solo rol `admin`). Vite + Preact: código en `admin/src/`, build publicado en `admin/index.html` + `admin/assets/` (se sube al repo; Pages no compila). Usa el mismo `supabase-client.js` (misma sesión) y los módulos `tesoreria.js` y `facturas-recibidas.js`, que se empaquetan: si cambian, `cd admin && npm ci && npm run build` y subir el resultado (la Action `panel-admin.yml` lo comprueba en cada PR). **Todo lo nuevo del ERP va al panel, no a `index.html`.**

- `medicion.html` + `medicion.js`: **obra por medición** (etapa237), página propia del rol `jefe_obra`, aislada de BENSOL (marca `TUCUMAN` = espacio de permisos, no empresa; tablas `med_*`; ve enteras, con precios, solo las obras que tiene en `med_obra_jefes`). Administración la lleva en el panel, «Obra por medición» (`admin/src/medicion.jsx`). No mezclar con `obras` ni con los informes.

## Roles

`admin` (Administración), `jefe` (Encargado), `jefe_obra` (Jefe de obra: solo `medicion.html`), `presupuestos`, `colaborador` (solo sus clientes asignados). Las políticas RLS usan funciones auxiliares (`es_admin()`, `es_jefe()`, `es_motor()`…). Obras por persona (etapa 119): `ve_todas_obras()` (admin, presupuestos) y `ve_obra(obra)` (asignado en `obra_empleados` o planificado); solo Administración asigna.

## Marca (nov-2026)

Negro `#1A1A1A`; amarillo `#FABF10` solo en acentos y TOTAL; gris de etiquetas `#F2F2F2`; títulos en Arial Narrow negrita en mayúsculas, texto en Arial. **Sin fondos negros** (se imprimen): títulos de sección en blanco con línea negra fina; correos con cabecera blanca y logo en color. Ningún rastro de Sysefen (empresa de la que procede el código, con permiso) en textos, nombres ni comentarios.

## Cómo trabajar

1. **Web**: cambios mínimos, sin refactorizar ni reformatear (producción con usuarios reales). Antes de publicar:
   - extraer el `<script type="module">` de `index.html` a un archivo `.mjs` y ejecutar `node --check`; igual con cada `.js` tocado;
   - revisar el `git diff` completo;
   - subir la caché de `sw.js`;
   - commit en español y push a `main` (nunca `--force`).
2. **Base de datos**: migración nueva `etapaNNN_descripcion` (aplicadas hasta la 133; la siguiente libre es la 134; la `etapa124_facturas_imap.sql` de la rama `facturas-imap` choca con la 124 aplicada (externos): renumerarla a 128 antes de aplicarla; comprobar siempre con `list_migrations`), aditiva, con cabecera que explique qué hace y cómo revertir; aplicar con `apply_migration`. Revisar RLS y permisos (`anon` no debe tener acceso nuevo). Probar con SQL dentro de una transacción con `ROLLBACK`.
3. **Edge Functions**: leer el código desplegado, cambio mínimo, comprobar sintaxis (`deno check` o `esbuild`), desplegar con `verify_jwt: false` (validan la sesión y el rol dentro del código), y revisar logs tras el despliegue. Guardar copia de la versión anterior.
4. **Comprobar antes de dar algo por hecho**: SQL, logs de Supabase, estado en Resend (si pone «delivered» y no llega, mirar spam).
5. Al cerrar un tema, resumir en 3-5 líneas qué cambia en «Pendiente».

## Estado (23-11-2026)

- Tipo de visita único: «Visita de obra - Instalaciones» (clave `obra`), con toma de datos guiada por capítulos (demoliciones, movimiento de tierras, estructura, albañilería, tabiquería, instalaciones por tipo, acabados). Los tipos heredados (solar, aerotermia, aire, electricidad) están ocultos pero se conservan para registros antiguos.
- Categorías de obra de BENSOL con sus fases: RI reforma integral, ON obra nueva, RF rehabilitación de fachada, IN instalaciones, MT mantenimiento (+ OT otro). Las heredadas se muestran solo si la obra ya las tiene.
- Presupuestos: «Nuevo presupuesto» arranca en `obra` en modo libre. Catálogo de partidas (tablas `partida_*`), importador BC3 en Ajustes → Bases de precios, buscador por pasos (capítulo → tipo de instalación → familia → subcapítulo), «Añadir partida de la base» con opción sin suministro, presupuesto agrupado por capítulos con subtotales y ajustes de precio (indirectos, GG+BI, coeficiente de reforma; por defecto 0).
- El motor de presupuestos heredado sigue en el código pero no se alcanza desde la interfaz.

## Pendiente

- Facturas: `factura-recibida` v8 (visibilidad por obra + subcarpeta por proveedor + llamada del sistema). El correo de bensolconstrucciones.es está en Hostalia, no en Google. Plan: (1) el dueño crea facturas@bensolic.es (Workspace) y reenvía allí facturas@, bgonzalez@ e info@ de Hostalia; (2) Playground con esa cuenta (cliente OAuth «BENSOL Gmail facturas», proyecto «My First Project», Internal, gmail.readonly) → secretos `GMAIL_CLIENT_ID`/`_SECRET`/`GMAIL_REFRESH_TOKEN`; (3) atrasado jul-dic 2025 por IMAP (rama `facturas-imap`, commit d4436f4, sin desplegar; OK del dueño ya dado): aplicar `sql/etapa124_facturas_imap.sql` (renumerar a 128: la 124 ya es externos) + rellenar ajuste `facturas_correo_buzones`, desplegar `facturas-correo`, secretos `IMAP_HOST` (Hostalia: `imap.servidor-correo.net`, 993; confirmar), `IMAP_PASS_1..3`; probar un día con Sonnet, medir coste y lanzar por meses. Riesgo: confirmar que Supabase deja salir al 993 y que empaqueta el `import()` de `npm:imapflow`. Excluye `martinquintana.com`. El conector de Supabase no guarda secretos ahora: se meten a mano en el panel. Falta probar «Subir factura» con un encargado.
- Paquete gestoría (etapa123, `paquete-gestoria` v1, cron día 5 de ene/abr/jul/oct): secreto `DRIVE_CARPETA_GESTORIA` guardado (carpeta fija «04 CONTABILIDAD/03 Gestoría»); falta una primera ejecución manual desde la app revisando logs.
- Cron: todos usan la misma clave (Vault `avisos_clave` = secreto `AVISOS_CLAVE`, cabecera `x-clave`).
- Corregir parte y externos (03-12): etapas 124 externos, 125 editar parte, 126 reglas (firmado y enviado solo Administración, presupuestos no, reparto) y 127 (`actualizar_parte` sin leer `importe`) aplicadas; `parte-drive` v5 desplegada (`sustituir`). Falta fusionar la PR #20 (web) tras probarla en el móvil.
- Decidir: retención IRPF en facturas recibidas (columna + lectura IA + Excel).
- Precios solo para quien ve costes: etapa116 aplicada. Pendiente de decidir: el colaborador sigue viendo importes de sus presupuestos.
- Etapas 110, 117, 118, 119 y 120 aplicadas. Queda: desplegar `presupuesto-cliente` con la propuesta de `supabase/functions/presupuesto-cliente/index.ts` (comparar antes con `get_edge_function`); `enviar-parte` aún pone «cliente no presente» cuando no hay firma (usar `datos.conformidad`); fichaje sin red: hora del servidor o del móvil (decidir).
- Drive: las carpetas por obra que crean `parte-drive`/`factura-recibida` quedan sueltas en la raíz de partes (p. ej. «Finca limonada»); decidir estructura.

- Tesorería (solo Administración; rama `claude/tesoreria`): `etapa133_tesoreria` **aplicada** (14-12; tablas `teso_*`), `tesoreria.js` (lector .xlsx en el navegador + clasificación) y pantalla en el menú de perfil. Falta: fusionar la PR #25 (web) con el OK del dueño; probar con un extracto real; PR 2 con adelantos (apunte manual al hacer la transferencia), cuenta corriente del socio y coste de tesorería en `v_obra_margen`.
- Importar la base de precios del colegio (COAATMCA 2026) desde la app y probar un presupuesto completo de principio a fin.
- Probar en uso real: firma de presupuesto, envío de presupuesto y de parte, visita nueva con la toma de datos por capítulos, obra nueva con categorías BENSOL.
- Precargar el buscador de partidas con los capítulos de la visita (`capitulosDeFicha`).
- Datos del dueño: IBAN de BENSOL (`PRESU_IBAN`), teléfono en correos, correos reales de avisos, Google Drive.
- Seguridad: reforzar el login por PIN y alta de usuarios por función de servidor (propuesta G1/G3 enviada; pendiente de OK).
- Limpieza: tareas cron heredadas inactivas, tabla `tl_oauth`, columnas `tl_*` y `drive_*` sin uso.
