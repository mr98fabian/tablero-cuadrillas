# Configuración de CuadrillaOS en Supabase

## Pasos

1. **Crear proyecto en Supabase.** Ir a [supabase.com](https://supabase.com) → New Project. Anotar la URL del proyecto y la anon key en Settings → API.

2. **Crear el esquema.** Ir a SQL Editor, pegar el contenido de `schema.sql` y ejecutar. Es idempotente: se puede re-ejecutar sin error.

3. **Configurar Auth.**
   - Authentication → Providers → Email: asegurar que **Enable Email Signup** esté ON y **Confirm email** ON.
   - Authentication → URL Configuration:
     - Site URL: `https://ricardocuadrilla.com` (o el dominio final).
     - Redirect URLs (agregar las tres):
       - `https://ricardocuadrilla.com`
       - `https://tablero-cuadrillas.vercel.app`
       - `http://localhost:5173`

4. **Datos de demo (opcional).** Pegar el contenido de `seed.sql` y ejecutar. Solo útil para pruebas.

5. **Crear el primer usuario owner.**
   - El owner se registra desde la app (pantalla "Crear cuenta").
   - El trigger `handle_new_user` crea automáticamente un profile inactivo.
   - En SQL Editor, activar como owner:
     ```sql
     UPDATE profiles
     SET rol = 'owner', activo = true
     WHERE user_id = (SELECT id FROM auth.users WHERE email = 'correo-del-owner@ejemplo.com');
     ```
   - Después de esto, el owner entra a la app y puede activar a otros usuarios desde el panel.

6. **Variables de entorno en Vercel.** En Settings → Environment Variables agregar:
   - `VITE_SUPABASE_URL` = URL del proyecto
   - `VITE_SUPABASE_ANON_KEY` = anon key

7. **Redesplegar.** Push a main o redesplegar manualmente desde Vercel.

8. **Flujo de Ricardo.** Ricardo se registra en "Crear cuenta", confirma su correo y espera a que el owner lo active como admin desde el panel de usuarios.

9. **Exportación semanal.** El owner usa "Exportar respaldo" semanalmente. El plan gratis de Supabase pausa proyectos por inactividad; tener respaldo local mitiga pérdida de datos.

10. **Keep-alive.** El cron en `vercel.json` hace un ping diario al proyecto Supabase para evitar la pausa automática por inactividad.

## Qué NO hacer

- **Nunca commitear secretos.** Ni la URL ni la anon key van en el código. Solo en variables de entorno.
- **Nunca compartir la anon key públicamente.** Va en variables de entorno del hosting, no en repos públicos ni mensajes.
- **Nunca desactivar RLS.** Row Level Security está configurada en `schema.sql`. Desactivarla expone todos los datos a cualquier usuario autenticado.
- **Nunca usar service_role desde el cliente.** Todo funciona con la anon key y RLS/security definer.
