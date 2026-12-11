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
  activo     boolean default true,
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

-- Devuelve el rol del usuario autenticado
create or replace function get_my_role()
returns text
language sql
security definer
stable
as $$
  select rol from profiles where user_id = auth.uid();
$$;

-- Incrementa la versión de datos (llamada por el trigger de auditoría)
create or replace function bump_data_version()
returns void
language plpgsql
security definer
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

create or replace function get_people_safe()
returns jsonb
language sql
security definer
stable
as $$
  select coalesce(jsonb_agg(
    jsonb_set(
      to_jsonb(p) - 'phone',              -- quita phone del objeto
      '{certs}',
      coalesce(
        (select jsonb_agg(c)
           from jsonb_array_elements(p.certs) as c
          where c ->> 'type' <> 'Badge de sitio'),
        '[]'::jsonb
      )
    ) || jsonb_build_object('phone', null) -- agrega phone: null explícito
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

-- Todos los autenticados pueden leer; nadie escribe manualmente
create policy "data_version_select" on data_version
  for select using (auth.uid() is not null);

-- ---------- audit_log ----------

drop policy if exists "audit_log_select" on audit_log;

-- Solo admin/owner pueden leer la bitácora
-- Las inserciones las hace audit_trigger_fn() con security definer
create policy "audit_log_select" on audit_log
  for select using (get_my_role() in ('owner', 'admin'));

-- ==========================================================================
-- 7. REALTIME
-- ==========================================================================

alter publication supabase_realtime add table people;
alter publication supabase_realtime add table data_version;
