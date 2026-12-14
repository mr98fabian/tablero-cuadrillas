-- ==========================================================================
-- CuadrillaOS — MCP remoto (tokens personales, rate limit, auditoría). IDEMPOTENTE.
-- ==========================================================================
-- ORDEN: ejecutar DESPUÉS de schema.sql (usa profiles, people y set_updated_at).
-- Todo aquí es SOLO para el servidor (service_role): RLS activada SIN policies y sin
-- privilegios para anon/authenticated. Ni la app ni el observador pueden ver estas tablas.
-- Los tokens se guardan SOLO como hash SHA-256 (hex); el token en claro nunca toca la DB.
-- ==========================================================================

create extension if not exists pgcrypto;

-- ==========================================================================
-- 1. TABLAS
-- ==========================================================================

create table if not exists mcp_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users on delete cascade,
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  hint         text check (hint is null or char_length(hint) <= 8),
  label        text check (label is null or char_length(label) <= 80),
  scopes       text[] not null default array['read']::text[]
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
-- service_role no se toca.
do $$
declare
  seq text := pg_get_serial_sequence(format('%I.mcp_audit', current_schema()), 'id');
begin
  if seq is not null then
    execute format('revoke all on sequence %s from public, anon, authenticated', seq);
  end if;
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
