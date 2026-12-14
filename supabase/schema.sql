-- ==========================================================================
-- CuadrillaOS — Esquema completo para Supabase (idempotente)
-- ==========================================================================
-- Ejecutar en el SQL Editor de Supabase o como migración.
-- Todas las sentencias son re-ejecutables sin error.
-- Eliminaciones posibles (nunca CASCADE; nunca tablas ni datos):
--   • get_people_safe() si su tipo de retorno vivo no es jsonb (sección 3);
--   • policies legacy de despliegues anteriores (sección 6);
--   • can_write() / is_active() legacy SOLO si nada depende de ellas (sección 6c).
-- ==========================================================================

-- ==========================================================================
-- 1. TABLAS
-- ==========================================================================

-- Perfiles de usuario vinculados a auth.users
create table if not exists profiles (
  user_id    uuid primary key references auth.users on delete cascade,
  nombre     text,
  rol        text not null check (rol in ('owner', 'admin', 'viewer')),
  activo     boolean default false,
  created_at timestamptz default now()
);

-- Personas del organigrama (árbol jerárquico)
create table if not exists people (
  id                text primary key,
  name              text not null,
  nickname          text,
  role              text check (role in ('jefatura', 'super', 'gf', 'foreman', 'journeyman', 'apprentice')),
  title             text,
  parent_id         text references people (id) on delete set null,
  building          text default '',
  phone             text,
  certs             jsonb default '[]',
  circuits_assigned integer,
  circuits_done     integer,
  vacant            boolean default false,
  created_at        timestamptz default now(),
  updated_at        timestamptz default now()
);

-- Versión de datos — fila única para notificar a viewers vía realtime
create table if not exists data_version (
  id         integer primary key default 1 check (id = 1),
  version    bigint default 1,
  updated_at timestamptz default now()
);

-- Bitácora de auditoría
create table if not exists audit_log (
  id         bigint generated always as identity primary key,
  actor      uuid references auth.users,
  accion     text,
  entidad    text,
  entidad_id text,
  antes      jsonb,
  despues    jsonb,
  created_at timestamptz default now()
);

-- Fila inicial de data_version
insert into data_version (id, version) values (1, 1) on conflict do nothing;

-- ==========================================================================
-- 2. FUNCIONES AUXILIARES
-- ==========================================================================

-- Devuelve el rol del usuario autenticado (solo si activo)
create or replace function get_my_role()
returns text
language sql
security definer
stable
set search_path = public
as $$
  select rol from profiles where user_id = auth.uid() and activo = true;
$$;

-- Incrementa la versión de datos (llamada por el trigger de auditoría)
create or replace function bump_data_version()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update data_version
     set version    = version + 1,
         updated_at = now()
   where id = 1;
end;
$$;

-- ==========================================================================
-- 3. FUNCIÓN RPC SEGURA PARA VIEWERS — get_people_safe()
-- ==========================================================================
-- Devuelve todas las personas pero:
--   • phone siempre null
--   • elimina certificados de tipo 'Badge de sitio'
-- Solo usuarios autenticados con rol activo pueden ejecutarla.
--
-- Re-ejecución sobre una base existente: `create or replace` NO puede cambiar el tipo de
-- retorno (ERROR 42P13). Si la get_people_safe() viva NO es exactamente `returns jsonb`
-- escalar (otro tipo, setof/table o parámetros OUT), se elimina ANTES de recrearla.
-- Si ya es jsonb, o no existe, no se elimina nada (re-ejecuciones sin ventana).
-- Sin CASCADE (RESTRICT por defecto): si algo depende de ella, el drop falla y no se pierde nada.
-- AVISO: entre este drop y el create siguiente, las RPC a get_people_safe() fallan; por eso
-- el create y sus grants van inmediatamente después.

do $$
begin
  if exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = current_schema()
       and p.proname = 'get_people_safe'
       and p.pronargs = 0
       and (p.prorettype <> 'jsonb'::regtype
            or p.proretset
            or p.proallargtypes is not null)
  ) then
    execute format('drop function %I.get_people_safe() restrict', current_schema());
  end if;
end $$;

create or replace function get_people_safe()
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
begin
  -- Guard: rechazar anónimos o sin rol activo
  if auth.uid() is null or get_my_role() is null then
    raise exception 'sin acceso' using errcode = '42501';
  end if;

  return (
    select coalesce(jsonb_agg(
      jsonb_set(
        to_jsonb(p) - 'phone',
        '{certs}',
        coalesce(
          (select jsonb_agg(c)
             from jsonb_array_elements(p.certs) as c
            where c ->> 'type' <> 'Badge de sitio'),
          '[]'::jsonb
        )
      ) || jsonb_build_object('phone', null)
    ), '[]'::jsonb)
    from people p
  );
end;
$$;

-- Grants de get_people_safe INMEDIATAMENTE tras crearla (un drop previo los habría borrado):
-- solo authenticated; nunca public ni anon.
revoke all on function get_people_safe() from public, anon;
grant execute on function get_people_safe() to authenticated;

-- ==========================================================================
-- 3b. FUNCIÓN RPC PÚBLICA PARA OBSERVADORES SIN CUENTA — get_people_public()
-- ==========================================================================
-- Ejecutable por anon y authenticated. Lista EXPLÍCITA de columnas (nunca to_jsonb(p)):
--   • phone siempre null
--   • certs sin 'Badge de sitio'
--   • sin created_at / updated_at (la UI no los usa)
-- Las tablas siguen cerradas a anon: esta función es la única puerta pública.

create or replace function get_people_public()
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id',                p.id,
      'name',              p.name,
      'nickname',          p.nickname,
      'role',              p.role,
      'title',             p.title,
      'parent_id',         p.parent_id,
      'building',          coalesce(p.building, ''),
      'phone',             null,
      'certs',             case
                             when jsonb_typeof(p.certs) = 'array' then coalesce(
                               (select jsonb_agg(c)
                                  from jsonb_array_elements(p.certs) as c
                                 where c ->> 'type' is distinct from 'Badge de sitio'),
                               '[]'::jsonb)
                             else '[]'::jsonb
                           end,
      'circuits_assigned', p.circuits_assigned,
      'circuits_done',     p.circuits_done,
      'vacant',            coalesce(p.vacant, false)
    )
  ), '[]'::jsonb)
  from people p;
$$;

-- ==========================================================================
-- 4. TRIGGER DE AUDITORÍA + BUMP DE VERSIÓN
-- ==========================================================================

create or replace function audit_trigger_fn()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into audit_log (actor, accion, entidad, entidad_id, antes, despues)
  values (
    auth.uid(),
    lower(TG_OP),
    TG_TABLE_NAME,
    coalesce(NEW.id, OLD.id),
    case when TG_OP in ('UPDATE', 'DELETE') then to_jsonb(OLD) else null end,
    case when TG_OP in ('INSERT', 'UPDATE') then to_jsonb(NEW) else null end
  );

  -- Notificar a los clientes suscritos
  perform bump_data_version();

  return coalesce(NEW, OLD);
end;
$$;

-- Crear trigger (drop + create para idempotencia)
drop trigger if exists people_audit on people;
create trigger people_audit
  after insert or update or delete on people
  for each row execute function audit_trigger_fn();

-- ==========================================================================
-- 5. TRIGGER DE updated_at EN people
-- ==========================================================================

create or replace function set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  NEW.updated_at = now();
  return NEW;
end;
$$;

drop trigger if exists people_set_updated_at on people;
create trigger people_set_updated_at
  before update on people
  for each row execute function set_updated_at();

-- ==========================================================================
-- 5b. TRIGGER DE REGISTRO CONTROLADO — handle_new_user()
-- ==========================================================================
-- Sin registro público (Auth → «Allow new users to sign up» OFF): los usuarios solo
-- se crean por invitación desde el dashboard de Supabase. Al crearse un usuario en
-- auth.users, este trigger crea un profile inactivo; el owner lo activa con el rol ordenado.

create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into profiles (user_id, nombre, rol, activo)
  values (
    NEW.id,
    coalesce(NEW.raw_user_meta_data ->> 'nombre', split_part(NEW.email, '@', 1)),
    'viewer',
    false
  )
  on conflict (user_id) do nothing;
  return NEW;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- ==========================================================================
-- 6. ROW LEVEL SECURITY
-- ==========================================================================
-- Orden pensado para cortes a mitad: primero se ELIMINA (policies legacy y luego las
-- propias), después se crean policies más estrechas y al final (sección 7) se revocan
-- privilegios amplios antes de conceder los mínimos. Ningún paso intermedio deja una
-- tabla más abierta que al inicio; re-ejecutar el script completo repara cualquier corte.
-- Todas las policies van «to authenticated»: anon y public no tienen ninguna.

alter table profiles    enable row level security;
alter table people      enable row level security;
alter table data_version enable row level security;
alter table audit_log   enable row level security;

-- ---------- 6a. policies legacy (despliegues anteriores; NO se recrean) ----------
-- Usaban can_write() (owner/admin) e is_active() (cualquier rol activo): dejaban a owner
-- escribir people y a cualquier rol activo (viewer incluido) leer people con teléfonos.

drop policy if exists "audit_log_select_owner"    on audit_log;
drop policy if exists "data_version_select_active" on data_version;
drop policy if exists "people_delete_writer"      on people;
drop policy if exists "people_insert_writer"      on people;
drop policy if exists "people_update_writer"      on people;
drop policy if exists "people_select_active"      on people;
drop policy if exists "profiles_owner_write"      on profiles;

-- ---------- profiles ----------

drop policy if exists "profiles_select_own"   on profiles;
drop policy if exists "profiles_select_all"   on profiles;
drop policy if exists "profiles_insert_owner" on profiles;
drop policy if exists "profiles_update_owner" on profiles;
drop policy if exists "profiles_delete_owner" on profiles;

-- Cada usuario lee su propia fila
create policy "profiles_select_own" on profiles
  for select to authenticated
  using (user_id = auth.uid());

-- Owner lee todas las filas
create policy "profiles_select_all" on profiles
  for select to authenticated
  using (get_my_role() = 'owner');

-- Owner puede insertar, actualizar y eliminar (insert/delete quedan sin privilegio de tabla
-- para authenticated, ver sección 7: la app no los usa; la recuperación va por SQL Editor).
create policy "profiles_insert_owner" on profiles
  for insert to authenticated
  with check (get_my_role() = 'owner');

create policy "profiles_update_owner" on profiles
  for update to authenticated
  using (get_my_role() = 'owner')
  with check (get_my_role() = 'owner');

create policy "profiles_delete_owner" on profiles
  for delete to authenticated
  using (get_my_role() = 'owner');

-- ---------- people ----------

drop policy if exists "people_select" on people;
drop policy if exists "people_insert" on people;
drop policy if exists "people_update" on people;
drop policy if exists "people_delete" on people;

-- Lectura: admin y owner (owner para recuperación/respaldo). Viewer usa get_people_safe();
-- el observador sin cuenta usa get_people_public(). anon NO tiene ninguna policy.
create policy "people_select" on people
  for select to authenticated
  using (get_my_role() in ('owner', 'admin'));

-- Escritura: SOLO admin activo (Ricardo). owner no añade, modifica ni borra personas.
create policy "people_insert" on people
  for insert to authenticated
  with check (get_my_role() = 'admin');

create policy "people_update" on people
  for update to authenticated
  using (get_my_role() = 'admin')
  with check (get_my_role() = 'admin');

create policy "people_delete" on people
  for delete to authenticated
  using (get_my_role() = 'admin');

-- ---------- data_version ----------

drop policy if exists "data_version_select" on data_version;

-- Solo autenticados con rol activo pueden leer (viewer: realtime de data_version)
create policy "data_version_select" on data_version
  for select to authenticated
  using (get_my_role() is not null);

-- ---------- audit_log ----------

drop policy if exists "audit_log_select" on audit_log;

-- Solo admin/owner pueden leer la bitácora
-- Las inserciones las hace audit_trigger_fn() con security definer
create policy "audit_log_select" on audit_log
  for select to authenticated
  using (get_my_role() in ('owner', 'admin'));

-- ---------- 6c. funciones legacy can_write() / is_active() ----------
-- Ya no las usa ninguna policy de este esquema. Se eliminan (RESTRICT, nunca CASCADE) SOLO
-- si pg_depend no registra NINGÚN objeto que dependa de ellas (policy, vista, default,
-- trigger, extensión...). Si algo desconocido depende, NO se tocan (ni drop ni revoke, para
-- no romper esa dependencia ni abortar el script) y se emite un WARNING con los dependientes.
-- Igual si el rol que ejecuta no es dueño de la función (el drop abortaría el script).
-- Límite conocido: pg_depend no registra llamadas desde cuerpos plpgsql/sql no atómicos; si
-- existiera uno, tras el drop fallaría con «function does not exist» (falla cerrada).

do $$
declare
  r    record;
  deps text;
begin
  for r in
    select p.oid, p.oid::regprocedure as sig, pg_has_role(p.proowner, 'MEMBER') as can_drop
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = current_schema()
       and p.proname in ('can_write', 'is_active')
       -- miembro de una extensión: no es legacy de la app, no se toca
       and not exists (select 1 from pg_depend e
                        where e.classid = 'pg_proc'::regclass
                          and e.objid = p.oid
                          and e.deptype = 'e')
  loop
    select string_agg(pg_describe_object(d.classid, d.objid, d.objsubid), '; ')
      into deps
      from pg_depend d
     where d.refclassid = 'pg_proc'::regclass
       and d.refobjid = r.oid;
    if deps is not null then
      raise warning 'CuadrillaOS: % NO se elimina; dependen de ella: %', r.sig, deps;
    elsif not r.can_drop then
      -- dueño ajeno: el drop abortaría el script entero («must be owner»)
      raise warning 'CuadrillaOS: % NO se elimina; el rol actual no es su dueño', r.sig;
    else
      execute format('drop function %s restrict', r.sig);
    end if;
  end loop;
end $$;

-- ==========================================================================
-- 7. PRIVILEGIOS — revocar lo amplio PRIMERO, luego conceder el mínimo
-- ==========================================================================
-- Supabase concede por defecto ALL (incl. TRUNCATE, TRIGGER, REFERENCES) a anon y
-- authenticated en tablas y secuencias nuevas de public. Aquí se recorta a lo que usa la app:
--   people       select                          (owner lee/respaldo; realtime de admin/owner.
--                                                  Escritura SOLO vía save_people(), sección 9)
--   profiles     select, update                  (perfil propio; owner lista y activa/cambia rol)
--   data_version select                          (realtime del viewer; RLS: rol activo)
--   audit_log    select                          (panel del owner; inserta el trigger definer)
-- anon: NINGÚN privilegio de tabla ni de secuencia. service_role no se toca.
-- Si el script se corta entre revoke y grant, la app queda MÁS cerrada (no más abierta);
-- re-ejecutar restaura los grants mínimos.

revoke all on table profiles, people, data_version, audit_log from public, anon, authenticated;

-- people: SOLO lectura directa. Toda escritura de la app pasa por save_people() (sección 9:
-- transaccional, con versión y guard anti-borrado masivo). Un cliente viejo/cacheado que intente
-- insert/update/delete directo recibe 42501 (falla cerrado, no borra).
revoke insert, update, delete on table people from authenticated;
grant select                         on table people       to authenticated;
grant select, update                 on table profiles     to authenticated;
grant select                         on table data_version to authenticated;
grant select                         on table audit_log    to authenticated;

-- Secuencia identity de audit_log: solo la usa audit_trigger_fn() (security definer, dueño
-- de la tabla). Nadie del cliente necesita usage/update (evita setval/nextval desde fuera).
do $$
declare
  seq text := pg_get_serial_sequence(format('%I.audit_log', current_schema()), 'id');
begin
  if seq is not null then
    execute format('revoke all on sequence %s from public, anon, authenticated', seq);
  end if;
end $$;

-- get_people_safe: sus grants (solo authenticated) van en la sección 3, justo tras su create.

-- get_people_public: observador sin cuenta (anon) y autenticados
revoke all on function get_people_public() from public;
grant execute on function get_people_public() to anon, authenticated;

-- bump_data_version: solo el trigger (owner del schema) la llama
revoke all on function bump_data_version() from public, anon, authenticated;

-- get_my_role: solo authenticated (la evalúan las policies con el rol del usuario)
revoke all on function get_my_role() from public, anon;
grant execute on function get_my_role() to authenticated;

-- handle_new_user: solo el trigger la llama
revoke all on function handle_new_user() from public, anon, authenticated;

-- ==========================================================================
-- 8. REALTIME (idempotente)
-- ==========================================================================
-- anon NO se suscribe: el observador refresca por RPC (get_people_public). Con RLS y sin
-- policies anon, realtime no entrega filas de people/data_version a anon.

do $$ begin
  alter publication supabase_realtime add table people;
exception when duplicate_object then null;
end $$;

do $$ begin
  alter publication supabase_realtime add table data_version;
exception when duplicate_object then null;
end $$;

-- ==========================================================================
-- 9. GUARDADO SEGURO (incidente de borrado masivo, dic-2026)
-- ==========================================================================
-- Incidente: el autosave del cliente calculaba un diff contra una «última copia sincronizada»
-- local y mandaba insert/upsert/delete en PARALELO, sin transacción ni versión. Un estado local
-- vacío/reemplazado borró 69 personas y el re-insert falló por title = null (23502).
-- Defensa en el servidor (no solo UI):
--   9a. title nunca null (default '' + not null).
--   9b. people_delete_needs_confirm(): regla ÚNICA de borrado masivo (la replica el cliente).
--   9c. trigger POR SENTENCIA que rechaza todo borrado masivo por CUALQUIER ruta (PostgREST,
--       MCP, SQL) salvo que save_people() haya validado una confirmación con el número exacto.
--   9d. get_people_admin(): personas + versión en UNA sola instantánea (baseline consistente).
--   9e. save_people(): upserts + deletes en UNA transacción, con versión esperada (rechazo si
--       cambió), validación NOT NULL / ids / jefes / ciclos, y guard de borrado masivo.
-- Nada de esta sección borra datos al aplicar el script. 9a solo convierte title null → ''.

-- ---------- 9a. title nunca null ----------
-- La base viva ya tiene title NOT NULL (el insert del incidente falló con 23502); el repo no.
-- Se alinea: backfill '' (solo filas con null; en la base viva no hay) + default + not null.
update people set title = '' where title is null;
alter table people alter column title set default '';
alter table people alter column title set not null;

-- ---------- 9b. regla de borrado masivo ----------
-- Requiere confirmación explícita si el borrado (n filas de un total previo t):
--   • deja la tabla vacía (n >= t), o
--   • borra más de 5 filas, o
--   • borra 2+ filas y más del 20 % del total.
-- Constantes espejo en src/lib/syncPlan.ts (MASS_DELETE_MAX, MASS_DELETE_FRACTION).
create or replace function people_delete_needs_confirm(p_n integer, p_total integer)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_n, 0) > 0
     and (p_n >= coalesce(p_total, 0)
          or p_n > 5
          or (p_n >= 2 and p_n * 5 > coalesce(p_total, 0)));
$$;

revoke all on function people_delete_needs_confirm(integer, integer) from public, anon;
grant execute on function people_delete_needs_confirm(integer, integer) to authenticated;

-- ---------- 9c. guard por sentencia (todas las rutas) ----------
-- Se dispara una vez por DELETE con la tabla de filas borradas. Si la regla 9b exige
-- confirmación y la transacción no trae cuadrilla.mass_delete_ok = <n exacto> (solo lo fija
-- save_people tras validar p_confirm_deletes), aborta y no se borra nada.
-- Mantenimiento manual legítimo en SQL Editor: «select set_config('cuadrilla.mass_delete_ok', '<n>', true);»
-- en la misma transacción, con el número exacto de filas.
create or replace function people_mass_delete_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_n         integer;
  v_remaining integer;
begin
  select count(*) into v_n from deleted_rows;
  select count(*) into v_remaining from people;
  if people_delete_needs_confirm(v_n, v_n + v_remaining)
     and coalesce(current_setting('cuadrilla.mass_delete_ok', true), '') is distinct from v_n::text then
    raise exception 'borrado_masivo_bloqueado'
      using errcode = 'P0001',
            detail  = format('Se intentaron borrar %s de %s personas en una sola operación.', v_n, v_n + v_remaining),
            hint    = 'Un guardado normal no puede vaciar ni borrar una fracción grande del tablero. Requiere confirmación explícita.';
  end if;
  return null;
end;
$$;

revoke all on function people_mass_delete_guard() from public, anon, authenticated;

drop trigger if exists people_mass_delete_guard on people;
create trigger people_mass_delete_guard
  after delete on people
  referencing old table as deleted_rows
  for each statement execute function people_mass_delete_guard();

-- ---------- 9d. lectura admin/owner con versión ----------
-- Una sola sentencia ⇒ una sola instantánea: version y people son coherentes entre sí.
-- Falla (42501) si no hay rol admin/owner activo: NUNCA devuelve «0 personas» por RLS.
create or replace function get_people_admin()
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
begin
  if auth.uid() is null or get_my_role() is null or get_my_role() not in ('admin', 'owner') then
    raise exception 'sin acceso' using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'version', (select dv.version from data_version dv where dv.id = 1),
      'people',  coalesce((
        select jsonb_agg(jsonb_build_object(
          'id',                p.id,
          'name',              p.name,
          'nickname',          p.nickname,
          'role',              p.role,
          'title',             coalesce(p.title, ''),
          'parent_id',         p.parent_id,
          'building',          coalesce(p.building, ''),
          'phone',             p.phone,
          'certs',             coalesce(p.certs, '[]'::jsonb),
          'circuits_assigned', p.circuits_assigned,
          'circuits_done',     p.circuits_done,
          'vacant',            coalesce(p.vacant, false)
        ) order by p.id)
        from people p
      ), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function get_people_admin() from public, anon;
grant execute on function get_people_admin() to authenticated;

-- ---------- 9e. guardado transaccional ----------
-- p_base_version     versión de data_version sobre la que el cliente calculó el diff (obligatoria).
-- p_upserts          jsonb array de filas completas (snake_case) a insertar/actualizar.
-- p_delete_ids       ids a borrar.
-- p_confirm_deletes  número EXACTO de filas a borrar confirmado por el usuario en un diálogo
--                    explícito; solo se exige si people_delete_needs_confirm() lo pide.
-- Errores (SQLSTATE): 42501 sin acceso · 40001 conflicto_version · P0001 borrado_masivo_bloqueado /
-- sin_baseline · 22023 validación · 23502/23503 integridad. Cualquier error ⇒ rollback total.
create or replace function save_people(
  p_base_version    bigint,
  p_upserts         jsonb,
  p_delete_ids      text[],
  p_confirm_deletes integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version bigint;
  v_total   integer;
  v_del     integer;
  v_up      integer;
  v_bad     text;
  v_ids     text[] := coalesce(p_delete_ids, '{}'::text[]);
  v_rows    jsonb  := coalesce(p_upserts, '[]'::jsonb);
begin
  -- Solo admin ACTIVO escribe (mismo criterio que las policies de people).
  if auth.uid() is null or get_my_role() is distinct from 'admin' then
    raise exception 'sin acceso' using errcode = '42501';
  end if;

  if p_base_version is null then
    raise exception 'sin_baseline' using errcode = 'P0001',
      hint = 'El tablero no terminó de cargar desde el servidor; recarga antes de guardar.';
  end if;
  if jsonb_typeof(v_rows) <> 'array' then
    raise exception 'upserts' using errcode = '22023', detail = 'p_upserts debe ser un arreglo JSON.';
  end if;
  if jsonb_array_length(v_rows) > 5000 or cardinality(v_ids) > 5000 then
    raise exception 'demasiadas filas' using errcode = '22023';
  end if;

  -- Serializa escritores y verifica la versión (bloqueo de la fila única de data_version).
  select dv.version into v_version from data_version dv where dv.id = 1 for update;
  if v_version is null or v_version <> p_base_version then
    raise exception 'conflicto_version' using errcode = '40001',
      detail = format('Versión base %s, versión actual %s.', p_base_version, coalesce(v_version::text, 'sin fila')),
      hint   = 'Otro cambio llegó antes. Recarga el tablero y repite tu cambio.';
  end if;

  -- Validación de filas (NOT NULL y forma). Nada se escribe si una sola falla.
  select coalesce(e ->> 'id', '(sin id)') into v_bad
    from jsonb_array_elements(v_rows) e
   where jsonb_typeof(e) <> 'object'
      or coalesce(e ->> 'id', '') !~ '^[A-Za-z0-9_-]{1,64}$'
      or coalesce(btrim(e ->> 'name'), '') = ''
      or coalesce(e ->> 'role', '') not in ('jefatura', 'super', 'gf', 'foreman', 'journeyman', 'apprentice')
      or (e ->> 'parent_id') = (e ->> 'id')
      or (e ? 'certs' and jsonb_typeof(e -> 'certs') not in ('array', 'null'))
   limit 1;
  if v_bad is not null then
    raise exception 'fila_invalida' using errcode = '22023',
      detail = format('La persona %s no tiene id, nombre o rol válidos (o es su propio jefe).', v_bad);
  end if;

  select x into v_bad
    from (select e ->> 'id' as x from jsonb_array_elements(v_rows) e) s
   group by x having count(*) > 1 limit 1;
  if v_bad is not null then
    raise exception 'id_duplicado' using errcode = '22023', detail = format('Id repetido: %s.', v_bad);
  end if;

  select e ->> 'id' into v_bad
    from jsonb_array_elements(v_rows) e
   where (e ->> 'id') = any (v_ids) limit 1;
  if v_bad is not null then
    raise exception 'id_en_upsert_y_delete' using errcode = '22023', detail = format('Id %s a la vez guardado y borrado.', v_bad);
  end if;

  -- Guard de borrado masivo (misma regla que el trigger 9c).
  select count(*) into v_total from people;
  select count(*) into v_del from people where id = any (v_ids);
  if people_delete_needs_confirm(v_del, v_total) then
    if p_confirm_deletes is distinct from v_del then
      raise exception 'borrado_masivo_bloqueado' using errcode = 'P0001',
        detail = format('El guardado borraría %s de %s personas.', v_del, v_total),
        hint   = 'Un guardado normal no puede vaciar ni borrar una fracción grande del tablero. Requiere confirmación explícita.';
    end if;
    perform set_config('cuadrilla.mass_delete_ok', v_del::text, true);
  end if;

  -- 1) upserts (una sola sentencia: las FK de padres se verifican al final de la sentencia).
  insert into people as t (id, name, nickname, role, title, parent_id, building, phone, certs,
                           circuits_assigned, circuits_done, vacant)
  select e ->> 'id',
         btrim(e ->> 'name'),
         nullif(e ->> 'nickname', ''),
         e ->> 'role',
         coalesce(e ->> 'title', ''),
         nullif(e ->> 'parent_id', ''),
         coalesce(e ->> 'building', ''),
         nullif(e ->> 'phone', ''),
         case when jsonb_typeof(e -> 'certs') = 'array' then e -> 'certs' else '[]'::jsonb end,
         (e ->> 'circuits_assigned')::integer,
         (e ->> 'circuits_done')::integer,
         coalesce((e ->> 'vacant')::boolean, false)
    from jsonb_array_elements(v_rows) e
  on conflict (id) do update set
         name              = excluded.name,
         nickname          = excluded.nickname,
         role              = excluded.role,
         title             = excluded.title,
         parent_id         = excluded.parent_id,
         building          = excluded.building,
         phone             = excluded.phone,
         certs             = excluded.certs,
         circuits_assigned = excluded.circuits_assigned,
         circuits_done     = excluded.circuits_done,
         vacant            = excluded.vacant;
  get diagnostics v_up = row_count;

  -- 2) deletes, DESPUÉS de los upserts y en la misma transacción.
  if cardinality(v_ids) > 0 then
    delete from people where id = any (v_ids);
  end if;

  -- 3) integridad final: sin ciclos de jefes.
  with recursive up (start_id, cur, depth) as (
    select id, parent_id, 1 from people where parent_id is not null
    union all
    select u.start_id, p.parent_id, u.depth + 1
      from up u join people p on p.id = u.cur
     where p.parent_id is not null and u.depth < 64 and u.cur <> u.start_id
  )
  select start_id into v_bad from up where cur = start_id or depth >= 64 limit 1;
  if v_bad is not null then
    raise exception 'ciclo_de_jefes' using errcode = '22023', detail = format('La persona %s quedaría en un ciclo de jefes.', v_bad);
  end if;

  select dv.version into v_version from data_version dv where dv.id = 1;
  return jsonb_build_object('ok', true, 'version', v_version, 'upserted', v_up, 'deleted', v_del);
end;
$$;

revoke all on function save_people(bigint, jsonb, text[], integer) from public, anon;
grant execute on function save_people(bigint, jsonb, text[], integer) to authenticated;
