-- ==========================================================================
-- CuadrillaOS — VERIFICACIÓN READ-ONLY de la carga admin (incidente 2026-12-14)
-- ==========================================================================
-- Síntoma: login admin OK, observador OK, pero el tablero admin mostraba «Sin conexión —
-- datos de las --:--» y 0 personas. El cliente de PR #9 carga admin/owner SOLO por la RPC
-- get_people_admin(); cualquier error suyo se disfrazaba de «sin conexión».
--
-- SOLO LECTURA. No escribe nada: consultas al catálogo + una simulación de la sesión de
-- Ricardo dentro de una transacción que termina en ROLLBACK. Ejecutar en el SQL Editor
-- (rol postgres), bloque por bloque o todo junto, y leer cada resultado.
-- ==========================================================================

-- 1) ¿Existe get_people_admin? ¿Cuántas versiones (sobrecargas ⇒ PGRST203)? ¿Firma, tipo, dueño?
--    Esperado: EXACTAMENTE 1 fila: args '' · returns jsonb · security_definer true · retset false.
select p.oid::regprocedure                      as funcion,
       pg_get_function_identity_arguments(p.oid) as args,
       format_type(p.prorettype, null)           as returns,
       p.proretset                               as retset,
       p.prosecdef                               as security_definer,
       p.provolatile                             as volatilidad,
       pg_get_userbyid(p.proowner)               as owner,
       p.proconfig                               as config
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('get_people_admin', 'save_people', 'get_my_role', 'get_people_public')
 order by p.proname;

-- 2) Grants de ejecución. Esperado: authenticated true; anon false (get_people_admin / save_people).
select f as funcion,
       has_function_privilege('authenticated', f, 'execute') as authenticated,
       has_function_privilege('anon', f, 'execute')          as anon
  from (values ('public.get_people_admin()'),
               ('public.save_people(bigint, jsonb, text[], integer)'),
               ('public.get_my_role()')) v(f)
 where to_regprocedure(f) is not null;

-- 3) Grants de tabla del respaldo de lectura del cliente. Esperado: people SELECT (y nada de
--    insert/update/delete); data_version SELECT.
select table_name, privilege_type
  from information_schema.role_table_grants
 where grantee = 'authenticated' and table_schema = 'public'
   and table_name in ('people', 'data_version')
 order by 1, 2;

-- 4) Policies vivas de people / data_version (deben ser las de schema.sql §6).
select tablename, policyname, cmd, roles, qual
  from pg_policies
 where schemaname = 'public' and tablename in ('people', 'data_version')
 order by 1, 2;

-- 5) Estado de datos. Esperado: 1 fila en data_version (id 1) y 69 en people.
select (select count(*) from data_version)                as filas_data_version,
       (select version from data_version where id = 1)    as version,
       (select count(*) from people)                      as people,
       (select count(*) from people where jsonb_typeof(certs) is distinct from 'array') as certs_no_arreglo,
       (select count(*) from people where title is null)  as title_null;

-- 6) Perfil de Ricardo (sin contraseñas ni tokens). Esperado: rol admin, activo true.
select u.id, u.email, pr.rol, pr.activo
  from auth.users u left join profiles pr on pr.user_id = u.id
 where u.email = 'ricardopinto@usuarios.ricardocuadrilla.com';

-- 7) SIMULACIÓN de la llamada del cliente como Ricardo (authenticated + JWT sub).
--    Todo dentro de una transacción con ROLLBACK: no queda nada.
--    Esperado: get_my_role = 'admin', version = la de (5), personas = 69.
--    Si falla, el código/mensaje de error ES la causa (p. ej. 42501, 42883, 42804…).
begin;
select set_config('request.jwt.claims',
                  json_build_object('sub', (select id from auth.users where email = 'ricardopinto@usuarios.ricardocuadrilla.com'),
                                    'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub',
                  (select id::text from auth.users where email = 'ricardopinto@usuarios.ricardocuadrilla.com'), true);
set local role authenticated;
select auth.uid()                                         as uid,
       get_my_role()                                      as get_my_role,
       (get_people_admin() ->> 'version')                 as version,
       jsonb_array_length(get_people_admin() -> 'people') as personas;
-- Respaldo del cliente (mismas consultas que PostgREST): debe dar 1 fila y 69.
select version from data_version where id = 1;
select count(*) as people_visibles from people;
rollback;

-- 8) Si (1)–(7) están bien y la app sigue fallando, la API (PostgREST) puede tener la caché de
--    esquema vieja (error PGRST202 en la consola del navegador: «[cuadrilla:load:get_people_admin]»).
--    Eso se corrige con supabase/manual/APLICAR-get_people_admin-2026-12-14.sql (incluye
--    NOTIFY pgrst, 'reload schema').
