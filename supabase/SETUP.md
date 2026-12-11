# Configuración de CuadrillaOS en Supabase

## Pasos

1. **Crear proyecto en Supabase.** Ir a [supabase.com](https://supabase.com) → New Project. Anotar la URL del proyecto y la anon key en Settings → API.

2. **Crear el esquema.** Ir a SQL Editor, pegar el contenido de `schema.sql` y ejecutar.

3. **Datos de demo (opcional).** Pegar el contenido de `seed.sql` y ejecutar. Solo útil para pruebas.

4. **Crear el primer usuario owner.**
   - Authentication → Users → Invite User → email del owner.
   - En SQL Editor:
     ```sql
     INSERT INTO profiles (user_id, nombre, rol)
     VALUES ('<uuid del user>', 'Nombre', 'owner');
     ```

5. **Variables de entorno en Vercel.** En Settings → Environment Variables agregar:
   - `VITE_SUPABASE_URL` = URL del proyecto
   - `VITE_SUPABASE_ANON_KEY` = anon key

6. **Redesplegar.** Push a main o redesplegar manualmente desde Vercel.

7. **Crear usuarios viewer/admin.** El owner usa el panel de usuarios dentro de la app.

8. **Exportación semanal.** El owner usa "Exportar respaldo" semanalmente. El plan gratis de Supabase pausa proyectos por inactividad; tener respaldo local mitiga pérdida de datos.

9. **Keep-alive.** El cron en `vercel.json` hace un ping diario al proyecto Supabase para evitar la pausa automática por inactividad.

10. **Email de Ricardo.** Una vez que Ricardo confirme, el owner le crea cuenta admin desde el panel de usuarios.

## Qué NO hacer

- **Nunca commitear secretos.** Ni la URL ni la anon key van en el código. Solo en variables de entorno.
- **Nunca compartir la anon key públicamente.** Va en variables de entorno del hosting, no en repos públicos ni mensajes.
- **Nunca desactivar RLS.** Row Level Security está configurada en `schema.sql`. Desactivarla expone todos los datos a cualquier usuario autenticado.
