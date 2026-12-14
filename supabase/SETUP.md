# Configuración de CuadrillaOS en Supabase

## Pasos

1. **Crear proyecto en Supabase.** Ir a [supabase.com](https://supabase.com) → New Project. Anotar la URL del proyecto y la anon key en Settings → API.

2. **Crear el esquema.** Ir a SQL Editor, pegar el contenido de `schema.sql` y ejecutar. Es idempotente: se puede re-ejecutar sin error.

3. **Configurar Auth.**
   - Authentication → Providers → Email: dejar el proveedor Email activo (correo + contraseña) y **apagar «Allow new users to sign up»** (en Authentication → Sign In / Providers, según la versión del panel). Sin registro público: la app ya no tiene «Crear cuenta» y el servidor tampoco lo acepta.
   - Authentication → URL Configuration:
     - Site URL: `https://ricardocuadrilla.com` (o el dominio final).
     - Redirect URLs (agregar las tres):
       - `https://ricardocuadrilla.com`
       - `https://tablero-cuadrillas.vercel.app`
       - `http://localhost:5173`

4. **Datos de demo (opcional).** Pegar el contenido de `seed.sql` y ejecutar. Solo útil para pruebas.

5. **Crear el primer usuario owner (una sola vez).**
   - Con «Allow new users to sign up» apagado, el owner se crea **invitándolo** desde el dashboard (ver «Flujo controlado de cuentas»). El trigger `handle_new_user` crea un profile inactivo.
   - En SQL Editor, activarlo como owner:
     ```sql
     UPDATE profiles
     SET rol = 'owner', activo = true
     WHERE user_id = (SELECT id FROM auth.users WHERE email = 'correo-del-owner@ejemplo.com');
     ```

6. **Variables de entorno en Vercel.** En Settings → Environment Variables agregar:
   - `VITE_SUPABASE_URL` = URL del proyecto
   - `VITE_SUPABASE_ANON_KEY` = anon key

7. **Redesplegar.** Push a main o redesplegar manualmente desde Vercel.

8. **Flujo de Ricardo.** Ricardo es el **único editor** (rol `admin`). Su cuenta se crea por invitación, igual que cualquier otra (ver abajo) y se activa con rol `admin`. El owner no añade, modifica ni borra personas (ni en la app ni por RLS): solo gestiona cuentas, recupera accesos y lee/respalda.

9. **Exportación semanal.** El owner usa "Exportar respaldo" semanalmente. El plan gratis de Supabase pausa proyectos por inactividad; tener respaldo local mitiga pérdida de datos.

10. **Keep-alive.** El cron en `vercel.json` hace un ping diario al proyecto Supabase para evitar la pausa automática por inactividad.

## Flujo controlado de cuentas (lo ejecuta Mijo)

Nadie se registra solo. Fabian solo da la **orden** (correo + rol). Mijo, con la sesión de Supabase ya autorizada, hace:

1. **Invitar/crear el usuario** en Supabase dashboard → Authentication → Users → *Invite user* (o *Add user*). La persona recibe el correo de invitación y **elige su propia contraseña**. No se maneja ninguna contraseña ajena.
2. El trigger `handle_new_user` crea su `profile` **inactivo** con rol `viewer`.
3. **Activar con el rol ordenado**: Mijo o Fabian (owner) entra a la app → icono de usuarios → «Pendientes de activación» → *Activar como Viewer* / *Activar como Admin*. (Alternativa por SQL Editor:
   ```sql
   UPDATE profiles SET rol = 'viewer', activo = true
   WHERE user_id = (SELECT id FROM auth.users WHERE email = 'correo@ejemplo.com');
   ```
   )
4. Roles: `admin` = solo Ricardo (único que edita). `owner` = cuentas y recuperación, sin edición de personas. `viewer` = lectura segura con cuenta. Cualquier otra persona **sin cuenta** usa «Entrar como observador» (solo lectura, sin teléfonos ni badges).

Sin `service_role` en el cliente ni en el repo: la invitación se hace solo desde el dashboard.

## Login por usuario (sin correo visible)

La pantalla de acceso pide **«Usuario o correo»**:

- Si lo escrito lleva `@`, es un **correo** y se usa tal cual (el owner sigue entrando con su correo).
- Si no, es un **usuario**: se recorta y pasa a minúsculas, debe cumplir `^[a-z0-9](?:[a-z0-9]|[._-](?=[a-z0-9])){2,31}$` (3–32 caracteres ASCII; letras, números y `.` `_` `-` como separadores, nunca al final ni dos seguidos) y se convierte en un **correo interno** `<usuario>@usuarios.ricardocuadrilla.com`. La constante vive solo en `src/lib/loginId.ts` (`USERNAME_EMAIL_DOMAIN`).
- `usuarios.ricardocuadrilla.com` es un subdominio nuestro **sin MX**: ese correo no recibe nada. **No** hay que crear registros DNS para él.
- No hay tabla de mapeo ni backend nuevo; la app nunca consulta si un usuario existe. Cualquier fallo de acceso (usuario/correo inexistente, contraseña mala, cuenta sin confirmar) muestra el mismo mensaje genérico; el correo interno no aparece en la UI ni en errores. Registro público sigue apagado y el cliente no llama `signUp`.
- **No hay «olvidé mi contraseña» por correo para cuentas de usuario** (el correo interno no recibe nada). La pantalla solo dice «pídele al responsable que te la cambie»: el admin la cambia en el dashboard (ver abajo).

### Alta de Ricardo (`ricardopinto`) — la hace Fabian en el dashboard

La contraseña la escribe **Fabian directamente en el dashboard**. Nunca por chat, correo, repo, tickets ni capturas.

1. Supabase → proyecto **cuadrillaos** → **Authentication → Users → Add user → Create new user**.
   - Email: `ricardopinto@usuarios.ricardocuadrilla.com`
   - Password: la que elija Fabian (escrita ahí mismo).
   - **Auto Confirm User: activado** (el correo interno no puede confirmar nada).
2. El trigger `handle_new_user` crea su `profile` **inactivo** con rol `viewer` y nombre `ricardopinto`.
3. SQL Editor → activar como **admin** (único editor) y ponerle nombre visible:
   ```sql
   UPDATE profiles
   SET rol = 'admin', activo = true, nombre = 'Ricardo Pinto'
   WHERE user_id = (
     SELECT id FROM auth.users WHERE email = 'ricardopinto@usuarios.ricardocuadrilla.com'
   );
   ```
   Si el trigger no hubiera corrido (perfil inexistente), crearlo:
   ```sql
   INSERT INTO profiles (user_id, nombre, rol, activo)
   SELECT id, 'Ricardo Pinto', 'admin', true FROM auth.users
   WHERE email = 'ricardopinto@usuarios.ricardocuadrilla.com'
   ON CONFLICT (user_id) DO UPDATE SET rol = 'admin', activo = true;
   ```
4. **Verificación**
   ```sql
   SELECT u.email, u.email_confirmed_at IS NOT NULL AS confirmado, p.nombre, p.rol, p.activo
   FROM auth.users u JOIN profiles p ON p.user_id = u.id
   WHERE u.email = 'ricardopinto@usuarios.ricardocuadrilla.com';
   -- Esperado: confirmado = true, rol = admin, activo = true

   SELECT count(*) FROM profiles WHERE rol = 'admin' AND activo;
   -- Esperado: 1 (Ricardo sigue siendo el único editor)
   ```
   En la app: entrar con usuario `ricardopinto` + la contraseña → ve «Agregar persona» y el header dice «Ricardo Pinto (admin)». Con una contraseña mala debe salir «Usuario, correo o contraseña incorrectos.»
5. **Cambiar contraseña** (también si Ricardo la olvida): Authentication → Users → fila de `ricardopinto@usuarios.ricardocuadrilla.com` → menú «…» → editar usuario / cambiar contraseña, y Fabian escribe la nueva ahí. *Send password recovery* **no sirve** (el correo interno no recibe nada). Para cerrar ya las sesiones abiertas, desactivar y reactivar el perfil (paso 6) o *Sign out user* si el panel lo ofrece.
6. **Revocar acceso**:
   - Rápido y reversible: `UPDATE profiles SET activo = false WHERE user_id = (SELECT id FROM auth.users WHERE email = 'ricardopinto@usuarios.ricardocuadrilla.com');` (deja de ver datos al instante; la app muestra «pendiente»). También se puede desde la app: owner → icono de usuarios → *Desactivar*.
   - Definitivo: Authentication → Users → *Ban user* o *Delete user*.
   - Si Ricardo tiene token MCP, revocarlo también (`scripts/mcp-token.mjs revoke --id <uuid>`).

Para otras cuentas por usuario: mismo procedimiento con `<usuario>@usuarios.ricardocuadrilla.com` y el rol ordenado (normalmente `viewer`). `admin` solo Ricardo.

## Observador público (sin cuenta)

- La app llama a la RPC `get_people_public()` (ejecutable por `anon`): lista explícita de columnas, `phone` siempre `null`, sin certificados «Badge de sitio». Las tablas están cerradas a `anon` (sin policies y con `revoke` de tabla).
- No usa realtime (no se suscribe a `people`): refresca por RPC cada 60 s con la pestaña visible y al volver a la pestaña.
- Tiene su propia caché offline (`people:public`), separada de la de editor/viewer, y al entrar nunca lee la de editor.

## Orden de despliegue

1. Ejecutar `schema.sql` completo en el SQL Editor (idempotente).
2. Apagar «Allow new users to sign up» en Auth.
3. Merge/deploy del front.
4. Verificación anónima (ventana privada, sin sesión): «Entrar como observador» muestra el organigrama sin teléfonos/badges; en consola `fetch` a `/rest/v1/people` con la anon key devuelve 401/403 o `[]`; `rpc/get_people_public` devuelve datos sin `phone` ni badges; intentar `signUp` devuelve error.

## Guardado seguro (desde el incidente de dic-2026)

- La app de admin **no** escribe `people` directo: lee con `get_people_admin()` (personas + `data_version` en una instantánea) y guarda con `save_people(base_version, upserts, delete_ids, confirm_deletes)`, en una transacción. Rechaza con `40001` si la versión cambió.
- `authenticated` solo tiene `select` sobre `people`. Un cliente viejo/cacheado que intente insert/update/delete directo recibe `42501` y no borra.
- Borrado masivo (vaciar la tabla, más de 5 filas, o 2+ filas y más del 20 %) exige confirmación con el número exacto. Lo bloquea también el trigger por sentencia `people_mass_delete_guard` para **cualquier** ruta (incluido el SQL Editor). Para un mantenimiento legítimo: `select set_config('cuadrilla.mass_delete_ok', '<n exacto>', true);` en la misma transacción.
- `title` es `not null default ''`.
- `supabase/manual/` contiene scripts **manuales** de un solo uso (p. ej. la restauración del incidente). No se ejecutan al aplicar el esquema.
- Carga admin (2026-12-14): `manual/VERIFICAR-carga-admin-2026-12-14.sql` es solo lectura (diagnóstico de `get_people_admin`, grants, RLS y simulación de la sesión de Ricardo con ROLLBACK). `manual/APLICAR-get_people_admin-2026-12-14.sql` solo si VERIFICAR lo indica (recrea la función idéntica a schema.sql §9d + `notify pgrst`).

## MCP remoto de Ricardo (`/api/mcp`)

Servidor MCP en una función de Vercel. Detalle completo en el reporte de la fase 2; kit para Ricardo en `docs/kit-ricardo-mcp.md`.

1. **Después** de `schema.sql`, ejecutar `supabase/mcp.sql` (idempotente): tablas `mcp_tokens`, `mcp_rate`, `mcp_audit` con RLS sin policies y funciones solo para `service_role`.
2. Variables en Vercel (Production), **nunca con prefijo `VITE_`**: `SUPABASE_SERVICE_ROLE_KEY` (secreta, marcar *Sensitive*); opcionales `SUPABASE_URL` (si falta usa `VITE_SUPABASE_URL`), `MCP_ALLOWED_ORIGINS`, `MCP_RATE_LIMIT_PER_MIN`.
3. Deploy.
4. Crear el token de Ricardo (lo hace Mijo, desde su máquina, con las dos variables en un archivo local ignorado por git, p. ej. `.env.mcp.local`):
   ```
   node --env-file=.env.mcp.local scripts/mcp-token.mjs create --email <correo-de-ricardo> --scopes read,write --label "Asistente de Ricardo"
   ```
   El token se imprime **una vez**. En la DB solo queda su hash. `list` muestra tokens (sin hash) y `revoke --id <uuid>` lo desactiva al instante.

La clave de servidor salta RLS: el código del endpoint selecciona columnas explícitas (nunca `phone`) y la RPC `mcp_write_person` vuelve a exigir token vigente + scope `write` + perfil `admin` activo.

## Qué NO hacer

- **Nunca commitear secretos.** Ni la URL ni la anon key van en el código. Solo en variables de entorno.
- **Nunca compartir la anon key públicamente.** Va en variables de entorno del hosting, no en repos públicos ni mensajes.
- **Nunca desactivar RLS.** Row Level Security está configurada en `schema.sql`. Desactivarla expone todos los datos a cualquier usuario autenticado.
- **Nunca usar service_role desde el cliente.** El front funciona con la anon key y RLS/security definer. La service role solo vive en las variables de Vercel para `/api/mcp` (y en el entorno local de Mijo al crear tokens), nunca con prefijo `VITE_`.
