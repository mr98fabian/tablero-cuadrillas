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

## Observador público (sin cuenta)

- La app llama a la RPC `get_people_public()` (ejecutable por `anon`): lista explícita de columnas, `phone` siempre `null`, sin certificados «Badge de sitio». Las tablas están cerradas a `anon` (sin policies y con `revoke` de tabla).
- No usa realtime (no se suscribe a `people`): refresca por RPC cada 60 s con la pestaña visible y al volver a la pestaña.
- Tiene su propia caché offline (`people:public`), separada de la de editor/viewer, y al entrar nunca lee la de editor.

## Orden de despliegue

1. Ejecutar `schema.sql` completo en el SQL Editor (idempotente).
2. Apagar «Allow new users to sign up» en Auth.
3. Merge/deploy del front.
4. Verificación anónima (ventana privada, sin sesión): «Entrar como observador» muestra el organigrama sin teléfonos/badges; en consola `fetch` a `/rest/v1/people` con la anon key devuelve 401/403 o `[]`; `rpc/get_people_public` devuelve datos sin `phone` ni badges; intentar `signUp` devuelve error.

## Qué NO hacer

- **Nunca commitear secretos.** Ni la URL ni la anon key van en el código. Solo en variables de entorno.
- **Nunca compartir la anon key públicamente.** Va en variables de entorno del hosting, no en repos públicos ni mensajes.
- **Nunca desactivar RLS.** Row Level Security está configurada en `schema.sql`. Desactivarla expone todos los datos a cualquier usuario autenticado.
- **Nunca usar service_role desde el cliente.** Todo funciona con la anon key y RLS/security definer.
