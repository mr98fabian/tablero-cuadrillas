-- ==========================================================================
-- CuadrillaOS — Esquema completo para Supabase (idempotente)
-- ==========================================================================
-- Ejecutar en el SQL Editor de Supabase o como migración.
-- Todas las sentencias son re-ejecutables sin error.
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
-- Al registrarse un usuario nuevo en auth.users, se crea un profile inactivo.
-- El owner lo activa luego desde el panel de usuarios.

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

alter table profiles    enable row level security;
alter table people      enable row level security;
alter table data_version enable row level security;
alter table audit_log   enable row level security;

-- ---------- profiles ----------

drop policy if exists "profiles_select_own"   on profiles;
drop policy if exists "profiles_select_all"   on profiles;
drop policy if exists "profiles_insert_owner" on profiles;
drop policy if exists "profiles_update_owner" on profiles;
drop policy if exists "profiles_delete_owner" on profiles;

-- Cada usuario lee su propia fila
create policy "profiles_select_own" on profiles
  for select using (user_id = auth.uid());

-- Owner lee todas las filas
create policy "profiles_select_all" on profiles
  for select using (get_my_role() = 'owner');

-- Owner puede insertar, actualizar y eliminar
create policy "profiles_insert_owner" on profiles
  for insert with check (get_my_role() = 'owner');

create policy "profiles_update_owner" on profiles
  for update using (get_my_role() = 'owner');

create policy "profiles_delete_owner" on profiles
  for delete using (get_my_role() = 'owner');

-- ---------- people ----------

drop policy if exists "people_select" on people;
drop policy if exists "people_insert" on people;
drop policy if exists "people_update" on people;
drop policy if exists "people_delete" on people;

-- Solo admin y owner pueden acceder (viewer usa get_people_safe())
create policy "people_select" on people
  for select using (get_my_role() in ('owner', 'admin'));

create policy "people_insert" on people
  for insert with check (get_my_role() in ('owner', 'admin'));

create policy "people_update" on people
  for update using (get_my_role() in ('owner', 'admin'));

create policy "people_delete" on people
  for delete using (get_my_role() in ('owner', 'admin'));

-- ---------- data_version ----------

drop policy if exists "data_version_select" on data_version;

-- Solo autenticados con rol activo pueden leer
create policy "data_version_select" on data_version
  for select using (get_my_role() is not null);

-- ---------- audit_log ----------

drop policy if exists "audit_log_select" on audit_log;

-- Solo admin/owner pueden leer la bitácora
-- Las inserciones las hace audit_trigger_fn() con security definer
create policy "audit_log_select" on audit_log
  for select using (get_my_role() in ('owner', 'admin'));

-- ==========================================================================
-- 7. REVOKES — defensa en profundidad
-- ==========================================================================

-- get_people_safe: solo authenticated
revoke all on function get_people_safe() from public, anon;
grant execute on function get_people_safe() to authenticated;

-- bump_data_version: solo el trigger (owner del schema) la llama
revoke all on function bump_data_version() from public, anon, authenticated;

-- get_my_role: solo authenticated
revoke all on function get_my_role() from public, anon;
grant execute on function get_my_role() to authenticated;

-- handle_new_user: solo el trigger la llama
revoke all on function handle_new_user() from public, anon, authenticated;

-- ==========================================================================
-- 8. REALTIME (idempotente)
-- ==========================================================================

do $$ begin
  alter publication supabase_realtime add table people;
exception when duplicate_object then null;
end $$;

do $$ begin
  alter publication supabase_realtime add table data_version;
exception when duplicate_object then null;
end $$;
