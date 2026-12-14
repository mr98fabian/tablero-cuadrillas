-- ==========================================================================
-- CuadrillaOS — MCP remoto (tokens personales, rate limit, auditoría). IDEMPOTENTE.
-- ==========================================================================
-- ORDEN: ejecutar DESPUÉS de schema.sql (usa profiles, people y set_updated_at).
-- Todo aquí es SOLO para el servidor (service_role): RLS activada SIN policies y sin
-- privilegios para anon/authenticated. Ni la app ni el observador pueden ver estas tablas.
-- Los tokens se guardan SOLO como hash SHA-256 (hex); el token en claro nunca toca la DB.
--
-- Funciona en DOS escenarios y se puede correr N veces:
--   (a) instalación fresca: crea las tablas con el diseño del repo;
--   (b) esquema vivo heredado (mcp_tokens/mcp_audit creadas antes con otro diseño, p. ej.
--       columnas nombre/creado_por o args/resultado/detalle/ip, y una tabla mcp_proposals):
--       NO borra tablas, columnas, filas ni tokens. Solo AÑADE columnas que la API necesita,
--       pone defaults donde faltan, quita NOT NULL a columnas heredadas que la API no escribe
--       y añade constraints/índices solo si las filas existentes ya los cumplen.
-- Si un tipo heredado es incompatible con la API, el paso 0 aborta ANTES de cambiar nada,
-- con un mensaje que dice qué columna y qué tipo. Todo va en una transacción (begin/commit).
-- ==========================================================================

begin;

create extension if not exists pgcrypto;

-- ==========================================================================
-- 0. PREFLIGHT (solo lectura): tipos heredados compatibles con la API. Aborta sin tocar nada.
-- ==========================================================================
do $$
declare
  r        record;
  v_rel    regclass;
  v_typ    text;
  v_mod    integer;
  problems text[] := '{}';
begin
  if to_regclass(format('%I.people', current_schema())) is null
     or to_regclass(format('%I.profiles', current_schema())) is null then
    raise exception 'mcp.sql: faltan people/profiles. Ejecuta supabase/schema.sql antes.';
  end if;

  -- Columnas que la API (funciones de abajo, server/mcp, scripts/mcp-token.mjs) lee o escribe.
  -- Solo se comprueban si la tabla y la columna YA existen (si no, se crean más abajo).
  for r in
    select * from (values
      ('mcp_tokens', 'id',           array['uuid'],                                                  null::integer),
      ('mcp_tokens', 'user_id',      array['uuid'],                                                  null),
      ('mcp_tokens', 'token_hash',   array['text', 'character varying'],                             64),
      ('mcp_tokens', 'hint',         array['text', 'character varying'],                             8),
      ('mcp_tokens', 'label',        array['text', 'character varying'],                             80),
      ('mcp_tokens', 'scopes',       array['text[]'],                                                null),
      ('mcp_tokens', 'expires_at',   array['timestamp with time zone'],                              null),
      ('mcp_tokens', 'revoked_at',   array['timestamp with time zone'],                              null),
      ('mcp_tokens', 'last_used_at', array['timestamp with time zone', 'timestamp without time zone'], null),
      ('mcp_tokens', 'created_at',   array['timestamp with time zone', 'timestamp without time zone'], null),
      ('mcp_rate',   'token_id',     array['uuid'],                                                  null),
      ('mcp_rate',   'window_start', array['timestamp with time zone'],                              null),
      ('mcp_rate',   'hits',         array['integer'],                                               null),
      ('mcp_audit',  'token_id',     array['uuid'],                                                  null),
      ('mcp_audit',  'user_id',      array['uuid'],                                                  null),
      ('mcp_audit',  'tool',         array['text', 'character varying'],                             64),
      ('mcp_audit',  'entidad',      array['text', 'character varying'],                             6),
      ('mcp_audit',  'entidad_id',   array['text', 'character varying'],                             64),
      ('mcp_audit',  'antes',        array['jsonb'],                                                 null),
      ('mcp_audit',  'despues',      array['jsonb'],                                                 null),
      ('mcp_audit',  'created_at',   array['timestamp with time zone', 'timestamp without time zone'], null)
    ) as v(tbl, col, tipos, minlen)
  loop
    v_rel := to_regclass(format('%I.%I', current_schema(), r.tbl));
    continue when v_rel is null;
    select format_type(a.atttypid, null), a.atttypmod into v_typ, v_mod
      from pg_attribute a
     where a.attrelid = v_rel and a.attname = r.col and a.attnum > 0 and not a.attisdropped;
    continue when not found;
    if not (v_typ = any (r.tipos)) then
      problems := problems || format('%s.%s es %s; la API necesita %s', r.tbl, r.col, v_typ, array_to_string(r.tipos, ' o '));
    elsif v_typ = 'character varying' and r.minlen is not null and v_mod <> -1 and v_mod - 4 < r.minlen then
      problems := problems || format('%s.%s es varchar(%s); la API escribe hasta %s caracteres', r.tbl, r.col, v_mod - 4, r.minlen);
    end if;
  end loop;

  -- mcp_rate referencia mcp_tokens(id): id debe tener un índice único simple (PK o unique).
  v_rel := to_regclass(format('%I.mcp_tokens', current_schema()));
  if v_rel is not null and not exists (
    select 1
      from pg_index i
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
     where i.indrelid = v_rel and i.indisunique and i.indnkeyatts = 1 and i.indpred is null
       and a.attname = 'id'
  ) then
    problems := problems || 'mcp_tokens.id no es primary key ni unique (mcp_rate/mcp_audit lo referencian)'::text;
  end if;

  -- mcp_rate_hit hace "on conflict (token_id, window_start)": exige índice único en ese par.
  v_rel := to_regclass(format('%I.mcp_rate', current_schema()));
  if v_rel is not null and not exists (
    select 1
      from pg_index i
     where i.indrelid = v_rel and i.indisunique and i.indnkeyatts = 2 and i.indpred is null
       and (select array_agg(a.attname::text order by a.attname)
              from pg_attribute a
             where a.attrelid = i.indrelid and a.attnum = any (i.indkey)) = array['token_id', 'window_start']
  ) then
    problems := problems || 'mcp_rate existe sin primary key/unique (token_id, window_start)'::text;
  end if;

  if cardinality(problems) > 0 then
    raise exception 'mcp.sql abortado sin cambios. Esquema MCP heredado incompatible: %', array_to_string(problems, '; ')
      using hint = 'Revisa los tipos con la consulta de verificación del reporte; no se convierte nada automáticamente.';
  end if;
end $$;

-- ==========================================================================
-- 1. TABLAS (instalación fresca). Si ya existen, NO se tocan aquí: ver §1b.
-- ==========================================================================

create table if not exists mcp_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users on delete cascade,
  token_hash   text not null constraint mcp_tokens_token_hash_key unique
               constraint mcp_tokens_token_hash_hex check (token_hash ~ '^[0-9a-f]{64}$'),
  hint         text constraint mcp_tokens_hint_len check (hint is null or char_length(hint) <= 8),
  label        text constraint mcp_tokens_label_len check (label is null or char_length(label) <= 80),
  scopes       text[] not null default array['read']::text[]
               constraint mcp_tokens_scopes_valid
               check (cardinality(scopes) > 0 and scopes <@ array['read', 'write']::text[]),
  created_at   timestamptz not null default now(),
  expires_at   timestamptz,
  revoked_at   timestamptz,
  last_used_at timestamptz
);
-- token_hash unique ⇒ índice: la búsqueda es por hash indexado.

create table if not exists mcp_rate (
  token_id     uuid not null references mcp_tokens (id) on delete cascade,
  window_start timestamptz not null,
  hits         integer not null default 0,
  primary key (token_id, window_start)
);

-- Auditoría de cada escritura MCP. antes/después con columnas explícitas: SIN phone y SIN certs.
create table if not exists mcp_audit (
  id         bigint generated always as identity primary key,
  token_id   uuid references mcp_tokens (id) on delete set null,
  user_id    uuid,
  tool       text not null,
  entidad    text not null,
  entidad_id text,
  antes      jsonb,
  despues    jsonb,
  created_at timestamptz not null default now()
);

-- ==========================================================================
-- 1b. RECONCILIACIÓN con tablas preexistentes (no destructiva).
--     CREATE TABLE IF NOT EXISTS no añade columnas a una tabla que ya existe: se añaden aquí,
--     NULLABLE (una columna NOT NULL nueva fallaría con filas existentes). En instalación
--     fresca todas existen y cada sentencia es un no-op.
-- ==========================================================================

alter table mcp_tokens add column if not exists user_id      uuid;
alter table mcp_tokens add column if not exists token_hash   text;
alter table mcp_tokens add column if not exists hint         text;
alter table mcp_tokens add column if not exists label        text;
alter table mcp_tokens add column if not exists scopes       text[] default array['read']::text[];
alter table mcp_tokens add column if not exists created_at   timestamptz default now();
alter table mcp_tokens add column if not exists expires_at   timestamptz;
alter table mcp_tokens add column if not exists revoked_at   timestamptz;
alter table mcp_tokens add column if not exists last_used_at timestamptz;

alter table mcp_rate add column if not exists token_id     uuid;
alter table mcp_rate add column if not exists window_start timestamptz;
alter table mcp_rate add column if not exists hits         integer default 0;

alter table mcp_audit add column if not exists token_id   uuid;
alter table mcp_audit add column if not exists user_id    uuid;
alter table mcp_audit add column if not exists tool       text;
alter table mcp_audit add column if not exists entidad    text;
alter table mcp_audit add column if not exists entidad_id text;
alter table mcp_audit add column if not exists antes      jsonb;
alter table mcp_audit add column if not exists despues    jsonb;
alter table mcp_audit add column if not exists created_at timestamptz default now();

-- Defaults de las columnas que los INSERT de la API omiten (id, created_at) y, para columnas
-- HEREDADAS que la API no escribe (nombre, creado_por, args, resultado, detalle, ip, …):
-- si son NOT NULL sin default romperían mcp_issue_token/mcp_write_person. Como su tipo vivo
-- no está confirmado, NO se inventan valores: solo se quita el NOT NULL (no borra datos,
-- las filas existentes quedan iguales). Columnas identity/generadas/con default no se tocan.
do $$
declare
  r      record;
  v_rel  regclass;
  v_seq  text;
begin
  -- id sin default: uuid ⇒ gen_random_uuid(); entero ⇒ identity continuando tras el máximo.
  for r in
    select c.oid::regclass as rel, c.relname::text as tbl, format_type(a.atttypid, null) as typ, a.attnotnull
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = current_schema()
       and c.relname in ('mcp_tokens', 'mcp_audit')
       and a.attname = 'id' and a.attnum > 0 and not a.attisdropped
       and a.attidentity = '' and a.attgenerated = '' and not a.atthasdef
  loop
    if r.typ = 'uuid' then
      execute format('alter table %s alter column id set default gen_random_uuid()', r.rel);
    elsif r.tbl = 'mcp_audit' and r.typ in ('bigint', 'integer', 'smallint') and r.attnotnull then
      execute format('alter table %s alter column id add generated by default as identity', r.rel);
      v_seq := pg_get_serial_sequence(r.rel::text, 'id');
      execute format('select setval(%L, coalesce((select max(id) from %s), 0) + 1, false)', v_seq, r.rel);
    else
      raise exception 'mcp.sql: %.id (%) no tiene default y no se puede generar de forma segura', r.tbl, r.typ;
    end if;
  end loop;

  -- created_at sin default ⇒ now().
  for r in
    select c.oid::regclass as rel
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = current_schema()
       and c.relname in ('mcp_tokens', 'mcp_audit')
       and a.attname = 'created_at' and a.attnum > 0 and not a.attisdropped
       and a.attidentity = '' and a.attgenerated = '' and not a.atthasdef
  loop
    execute format('alter table %s alter column created_at set default now()', r.rel);
  end loop;

  -- Columnas NOT NULL sin default que la API NO escribe ⇒ drop not null.
  -- Las listas son EXACTAMENTE las columnas de los INSERT de mcp_issue_token,
  -- mcp_rate_hit y mcp_write_person (tests/mcp-sql.test.ts lo comprueba).
  for r in
    select c.oid::regclass as rel, c.relname::text as tbl, a.attname::text as col,
           exists (select 1 from pg_index i
                    where i.indrelid = c.oid and i.indisprimary and a.attnum = any (i.indkey)) as en_pk
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = current_schema()
       and c.relname in ('mcp_tokens', 'mcp_rate', 'mcp_audit')
       and a.attnum > 0 and not a.attisdropped
       and a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = ''
       and not (
            (c.relname = 'mcp_tokens' and a.attname in ('user_id', 'token_hash', 'hint', 'label', 'scopes', 'expires_at'))
         or (c.relname = 'mcp_rate'   and a.attname in ('token_id', 'window_start', 'hits'))
         or (c.relname = 'mcp_audit'  and a.attname in ('token_id', 'user_id', 'tool', 'entidad', 'entidad_id', 'antes', 'despues'))
       )
  loop
    if r.en_pk then
      raise exception 'mcp.sql: %.% es parte de la primary key heredada y la API no la escribe', r.tbl, r.col;
    end if;
    raise notice 'mcp.sql: %.% (heredada) deja de ser NOT NULL para que la API pueda insertar', r.tbl, r.col;
    execute format('alter table %s alter column %I drop not null', r.rel, r.col);
  end loop;
end $$;

-- Constraints e índices del diseño: en tablas heredadas solo se añaden si TODAS las filas
-- existentes ya los cumplen. Un CHECK "not valid" no sirve: Postgres lo vuelve a evaluar en
-- cada UPDATE, y un token heredado que no lo cumpla ya no se podría revocar. Si no se cumplen,
-- se omiten con NOTICE (la API funciona igual: las funciones validan hash/scopes por su cuenta).
do $$
declare
  v_rel regclass := format('%I.mcp_tokens', current_schema())::regclass;
begin
  if not exists (
    select 1
      from pg_index i
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
     where i.indrelid = v_rel and i.indisunique and i.indnkeyatts = 1 and i.indpred is null
       and a.attname = 'token_hash'
  ) then
    if exists (select 1 from mcp_tokens where token_hash is not null group by token_hash having count(*) > 1) then
      raise notice 'mcp.sql: token_hash con duplicados heredados; se omite el índice único';
    else
      create unique index if not exists mcp_tokens_token_hash_key on mcp_tokens (token_hash);
    end if;
  end if;

  if not exists (select 1 from pg_constraint where conrelid = v_rel and conname = 'mcp_tokens_token_hash_hex') then
    if exists (select 1 from mcp_tokens where not (token_hash ~ '^[0-9a-f]{64}$')) then
      raise notice 'mcp.sql: hay token_hash heredados que no son SHA-256 hex; se omite el check (esos tokens no autentican)';
    else
      alter table mcp_tokens add constraint mcp_tokens_token_hash_hex check (token_hash ~ '^[0-9a-f]{64}$');
    end if;
  end if;

  if not exists (select 1 from pg_constraint where conrelid = v_rel and conname = 'mcp_tokens_scopes_valid') then
    if exists (select 1 from mcp_tokens
                where not (cardinality(scopes) > 0 and scopes <@ array['read', 'write']::text[])) then
      raise notice 'mcp.sql: hay scopes heredados fuera de read/write; se omite el check';
    else
      alter table mcp_tokens add constraint mcp_tokens_scopes_valid
        check (cardinality(scopes) > 0 and scopes <@ array['read', 'write']::text[]);
    end if;
  end if;

  if not exists (select 1 from pg_constraint where conrelid = v_rel and conname = 'mcp_tokens_hint_len') then
    if exists (select 1 from mcp_tokens where char_length(hint) > 8) then
      raise notice 'mcp.sql: hint heredado de más de 8 caracteres; se omite el check';
    else
      alter table mcp_tokens add constraint mcp_tokens_hint_len check (hint is null or char_length(hint) <= 8);
    end if;
  end if;

  if not exists (select 1 from pg_constraint where conrelid = v_rel and conname = 'mcp_tokens_label_len') then
    if exists (select 1 from mcp_tokens where char_length(label) > 80) then
      raise notice 'mcp.sql: label heredado de más de 80 caracteres; se omite el check';
    else
      alter table mcp_tokens add constraint mcp_tokens_label_len check (label is null or char_length(label) <= 80);
    end if;
  end if;
end $$;

create index if not exists mcp_audit_created_idx on mcp_audit (created_at desc);

-- ==========================================================================
-- 2. RLS: activada y sin policies ⇒ anon/authenticated no ven nada. Revoke de tablas.
-- ==========================================================================

alter table mcp_tokens enable row level security;
alter table mcp_rate   enable row level security;
alter table mcp_audit  enable row level security;

revoke all on table mcp_tokens, mcp_rate, mcp_audit from public, anon, authenticated;
grant select, insert, update, delete on table mcp_tokens, mcp_rate to service_role;
grant select, insert on table mcp_audit to service_role;

-- Secuencia identity de mcp_audit: Supabase concede por defecto ALL a anon/authenticated en
-- secuencias nuevas de public. Solo inserta mcp_write_person() (security definer): se revoca.
-- service_role no se toca. Si id no es serial/identity (p. ej. uuid), seq es null y se omite.
do $$
declare
  seq text := pg_get_serial_sequence(format('%I.mcp_audit', current_schema()), 'id');
begin
  if seq is not null then
    execute format('revoke all on sequence %s from public, anon, authenticated', seq);
  end if;
end $$;

-- Cualquier OTRA relación mcp_* heredada (p. ej. mcp_proposals, que la API del repo NO usa y
-- por eso no se crea en instalación fresca): se conserva con sus filas, pero queda cerrada al
-- cliente igual que las demás: RLS activada y sin privilegios para public/anon/authenticated
-- (sus policies heredadas, si las hay, no dan acceso sin grant). Lo mismo con sus secuencias.
-- service_role no se toca.
do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as rel, c.relkind
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = current_schema()
       and c.relname like 'mcp\_%'
       and c.relkind in ('r', 'p', 'v', 'm', 'f')
  loop
    if r.relkind in ('r', 'p') then
      execute format('alter table %s enable row level security', r.rel);
    end if;
    execute format('revoke all on table %s from public, anon, authenticated', r.rel);
  end loop;

  for r in
    select distinct s.oid::regclass as seq
      from pg_class s
      join pg_namespace n on n.oid = s.relnamespace
      left join pg_depend d on d.classid = 'pg_class'::regclass and d.objid = s.oid
                           and d.refclassid = 'pg_class'::regclass and d.deptype in ('a', 'i')
      left join pg_class t on t.oid = d.refobjid
     where s.relkind = 'S'
       and n.nspname = current_schema()
       and (s.relname like 'mcp\_%' or t.relname like 'mcp\_%')
  loop
    execute format('revoke all on sequence %s from public, anon, authenticated', r.seq);
  end loop;
end $$;

-- ==========================================================================
-- 3. FUNCIONES (security definer, search_path fijo, solo service_role)
-- ==========================================================================

-- Vista segura de una fila de people para auditoría/respuesta: lista EXPLÍCITA, sin phone ni certs.
create or replace function mcp_person_safe(p people)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'id',                p.id,
    'name',              p.name,
    'nickname',          p.nickname,
    'role',              p.role,
    'title',             p.title,
    'parent_id',         p.parent_id,
    'building',          coalesce(p.building, ''),
    'circuits_assigned', p.circuits_assigned,
    'circuits_done',     p.circuits_done,
    'vacant',            coalesce(p.vacant, false),
    'updated_at',        p.updated_at
  );
$$;

-- Autenticación: busca por hash; devuelve token + perfil. El servidor decide (revocado,
-- expirado, inactivo, scopes). Marca last_used_at solo si el token está vigente.
create or replace function mcp_authenticate(p_token_hash text)
returns table (
  token_id   uuid,
  user_id    uuid,
  scopes     text[],
  expires_at timestamptz,
  revoked_at timestamptz,
  rol        text,
  activo     boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;

  update mcp_tokens t
     set last_used_at = now()
   where t.token_hash = p_token_hash
     and t.revoked_at is null
     and (t.expires_at is null or t.expires_at > now())
     and (t.last_used_at is null or t.last_used_at < now() - interval '1 minute');

  return query
    select t.id, t.user_id, t.scopes, t.expires_at, t.revoked_at, pr.rol, coalesce(pr.activo, false)
      from mcp_tokens t
      left join profiles pr on pr.user_id = t.user_id
     where t.token_hash = p_token_hash;
end;
$$;

-- Rate limit persistente por token y ventana fija. true = permitido.
create or replace function mcp_rate_hit(p_token_id uuid, p_window_seconds integer, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_start timestamptz;
  v_hits  integer;
begin
  if p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400
     or p_limit is null or p_limit < 1 then
    raise exception 'parametros' using errcode = '22023';
  end if;
  v_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into mcp_rate as r (token_id, window_start, hits)
  values (p_token_id, v_start, 1)
  on conflict (token_id, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;

  delete from mcp_rate where token_id = p_token_id and window_start < v_start - interval '1 day';

  return v_hits <= p_limit;
end;
$$;

-- Escritura MCP: vuelve a imponer las reglas en SQL (defensa en profundidad) y audita en la
-- MISMA transacción. Solo campos no sensibles; nunca toca phone ni certs (insert: phone null,
-- certs '[]'). Bloqueo optimista por updated_at.
create or replace function mcp_write_person(
  p_op                  text,
  p_id                  text,
  p_values              jsonb,
  p_expected_updated_at timestamptz,
  p_token_id            uuid,
  p_tool                text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user   uuid;
  v_before people;
  v_after  people;
  v_role   text;
  v_parent people;
begin
  -- Solo token vigente, con scope write, de un perfil admin ACTIVO.
  select t.user_id into v_user
    from mcp_tokens t
    join profiles pr on pr.user_id = t.user_id
   where t.id = p_token_id
     and t.revoked_at is null
     and (t.expires_at is null or t.expires_at > now())
     and 'write' = any (t.scopes)
     and pr.rol = 'admin'
     and pr.activo = true;
  if v_user is null then
    raise exception 'sin acceso' using errcode = '42501';
  end if;

  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,64}$' then
    raise exception 'id' using errcode = '22023';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'valores' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_values) k
     where k not in ('name', 'nickname', 'role', 'title', 'parent_id', 'building',
                     'circuits_assigned', 'circuits_done', 'vacant')
  ) then
    raise exception 'campo no permitido' using errcode = '22023';
  end if;
  if p_values ? 'name' and coalesce(btrim(p_values ->> 'name'), '') = '' then
    raise exception 'nombre' using errcode = '22023';
  end if;

  if p_op = 'insert' then
    v_role := p_values ->> 'role';
    if v_role is null or v_role not in ('super', 'gf', 'foreman', 'journeyman', 'apprentice') then
      raise exception 'rol' using errcode = '22023';
    end if;
    if p_values ->> 'parent_id' is not null then
      select * into v_parent from people where id = p_values ->> 'parent_id';
      if not found or v_parent.role is distinct from
         (case v_role when 'super' then 'jefatura' when 'gf' then 'super' when 'foreman' then 'gf' else 'foreman' end) then
        raise exception 'jefe' using errcode = '22023';
      end if;
    elsif v_role = 'super' then
      raise exception 'jefe' using errcode = '22023';
    end if;

    insert into people (id, name, nickname, role, title, parent_id, building, phone, certs,
                        circuits_assigned, circuits_done, vacant)
    -- title es NOT NULL (default ''): nunca null aunque falte o venga null.
    values (p_id, btrim(p_values ->> 'name'), p_values ->> 'nickname', v_role, coalesce(p_values ->> 'title', ''),
            p_values ->> 'parent_id', coalesce(p_values ->> 'building', ''), null, '[]'::jsonb,
            (p_values ->> 'circuits_assigned')::integer, (p_values ->> 'circuits_done')::integer,
            coalesce((p_values ->> 'vacant')::boolean, false))
    returning * into v_after;

  elsif p_op = 'update' then
    if p_values ? 'role' then
      raise exception 'rol' using errcode = '22023';
    end if;
    select * into v_before from people where id = p_id for update;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
    if p_expected_updated_at is null or v_before.updated_at is distinct from p_expected_updated_at then
      return jsonb_build_object('ok', false, 'reason', 'conflict');
    end if;
    if p_values ? 'parent_id' then
      if v_before.role = 'jefatura' then
        raise exception 'jefe' using errcode = '22023';
      end if;
      if p_values ->> 'parent_id' is null then
        if v_before.role = 'super' then
          raise exception 'jefe' using errcode = '22023';
        end if;
      else
        select * into v_parent from people where id = p_values ->> 'parent_id';
        if not found or v_parent.id = v_before.id or v_parent.role is distinct from
           (case v_before.role when 'super' then 'jefatura' when 'gf' then 'super' when 'foreman' then 'gf' else 'foreman' end) then
          raise exception 'jefe' using errcode = '22023';
        end if;
      end if;
    end if;

    update people set
      name              = case when p_values ? 'name'              then btrim(p_values ->> 'name')                 else name end,
      nickname          = case when p_values ? 'nickname'          then p_values ->> 'nickname'                    else nickname end,
      title             = case when p_values ? 'title'             then coalesce(p_values ->> 'title', '')         else title end,
      parent_id         = case when p_values ? 'parent_id'         then p_values ->> 'parent_id'                   else parent_id end,
      building          = case when p_values ? 'building'          then coalesce(p_values ->> 'building', '')      else building end,
      circuits_assigned = case when p_values ? 'circuits_assigned' then (p_values ->> 'circuits_assigned')::integer else circuits_assigned end,
      circuits_done     = case when p_values ? 'circuits_done'     then (p_values ->> 'circuits_done')::integer     else circuits_done end,
      vacant            = case when p_values ? 'vacant'            then (p_values ->> 'vacant')::boolean            else vacant end
    where id = p_id
    returning * into v_after;
  else
    raise exception 'operacion' using errcode = '22023';
  end if;

  insert into mcp_audit (token_id, user_id, tool, entidad, entidad_id, antes, despues)
  values (p_token_id, v_user, left(coalesce(p_tool, ''), 64), 'people', p_id,
          case when p_op = 'update' then mcp_person_safe(v_before) else null end,
          mcp_person_safe(v_after));

  return jsonb_build_object('ok', true, 'after', mcp_person_safe(v_after));
end;
$$;

-- Emisión de token: SOLO la usa scripts/mcp-token.mjs con la clave de servidor (lo ejecuta Mijo).
-- El endpoint MCP no la llama nunca. Exige perfil ACTIVO; scope write solo para admin.
create or replace function mcp_issue_token(
  p_email      text,
  p_token_hash text,
  p_hint       text,
  p_label      text,
  p_scopes     text[],
  p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
  v_rol  text;
  v_id   uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'hash' using errcode = '22023';
  end if;
  select u.id into v_user from auth.users u where lower(u.email) = lower(btrim(p_email));
  if v_user is null then
    raise exception 'usuario no encontrado' using errcode = '22023';
  end if;
  select pr.rol into v_rol from profiles pr where pr.user_id = v_user and pr.activo = true;
  if v_rol is null then
    raise exception 'perfil inactivo' using errcode = '22023';
  end if;
  if 'write' = any (p_scopes) and v_rol <> 'admin' then
    raise exception 'write solo para admin' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'expiracion' using errcode = '22023';
  end if;

  insert into mcp_tokens (user_id, token_hash, hint, label, scopes, expires_at)
  values (v_user, p_token_hash, p_hint, p_label, p_scopes, p_expires_at)
  returning id into v_id;
  return v_id;
end;
$$;

-- Revocación (inmediata). true si revocó algo.
create or replace function mcp_revoke_token(p_token_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update mcp_tokens set revoked_at = now() where id = p_token_id and revoked_at is null;
  return found;
end;
$$;

-- ==========================================================================
-- 4. PERMISOS DE FUNCIONES: nadie salvo service_role
-- ==========================================================================

revoke all on function mcp_person_safe(people) from public, anon, authenticated;
revoke all on function mcp_authenticate(text) from public, anon, authenticated;
revoke all on function mcp_rate_hit(uuid, integer, integer) from public, anon, authenticated;
revoke all on function mcp_write_person(text, text, jsonb, timestamptz, uuid, text) from public, anon, authenticated;
revoke all on function mcp_issue_token(text, text, text, text, text[], timestamptz) from public, anon, authenticated;
revoke all on function mcp_revoke_token(uuid) from public, anon, authenticated;

grant execute on function mcp_person_safe(people) to service_role;
grant execute on function mcp_authenticate(text) to service_role;
grant execute on function mcp_rate_hit(uuid, integer, integer) to service_role;
grant execute on function mcp_write_person(text, text, jsonb, timestamptz, uuid, text) to service_role;
grant execute on function mcp_issue_token(text, text, text, text, text[], timestamptz) to service_role;
grant execute on function mcp_revoke_token(uuid) to service_role;

-- Funciones mcp_* heredadas de otro diseño (si las hay, con otras firmas): se conservan, pero
-- sin execute para el cliente. Las del repo ya quedaron arriba; esto cubre el resto.
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as fn
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = current_schema()
       and p.proname like 'mcp\_%'
       and p.prokind = 'f'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.fn);
  end loop;
end $$;

commit;
