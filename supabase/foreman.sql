-- ==========================================================================
-- Bitácora del Foreman (ruta secreta /f/) — tablas fb_* y bucket fb-media. IDEMPOTENTE.
-- ==========================================================================
-- ORDEN: ejecutar DESPUÉS de schema.sql (no depende de sus tablas; solo comparte proyecto).
-- Se puede correr N veces: create ... if not exists / create or replace / on conflict.
--
-- Acceso (INVESTIGACION-TECNICA C3): TODO es solo para el servidor (service_role).
--   * RLS activada y SIN policies en todas las tablas fb_*.
--   * revoke all a public/anon/authenticated; service_role solo SELECT + INSERT (sin update/delete:
--     los registros son append-only; corregir = registro/evento nuevo).
--   * El cliente nunca habla con estas tablas: pasa por api/fb/* (cookie firmada + clave de servidor).
--     La anon key viaja en el bundle público: si estas tablas se le abrieran, el token sería decorativo.
--
-- Catálogo (zonas, equipos, secuencias, pasos): vive SOLO en src/data/ del repo. Aquí solo se
-- referencia por equipment_key / sequence_key / revision / orden. No hay tablas de catálogo.
--
-- Ids: UUID generado en el cliente (crypto.randomUUID()); es la llave de idempotencia del sync:
-- insert ... on conflict (id) do nothing ⇒ reintentar nunca duplica ni pisa.
-- Datos 100% ficticios / de práctica. Nada de nómina, horas, tarifas ni costos.
-- ==========================================================================

begin;

create extension if not exists pgcrypto;

-- Cursor global del servidor para el pull del segundo dispositivo.
create sequence if not exists fb_seq;

-- --------------------------------------------------------------------------
-- 1. Tablas append-only
-- --------------------------------------------------------------------------

-- Una corrida por energización de un equipo. Su estado (abierta/completada/abortada) se DERIVA
-- de sus marcas y de fb_state_events; la fila no se actualiza nunca (finished_at queda como dato
-- informativo opcional enviado por el cliente al crearla).
create table if not exists fb_sequence_runs (
  id            uuid primary key,
  sequence_key  text not null check (sequence_key ~ '^[a-z0-9-]{1,40}$'),
  equipment_key text not null check (equipment_key ~ '^[a-z0-9-]{1,40}$'),
  revision      integer not null check (revision between 1 and 10000),
  started_at    timestamptz not null,
  lead_name     text check (char_length(lead_name) <= 80),
  finished_at   timestamptz,
  device_name   text check (char_length(device_name) <= 80),
  created_at    timestamptz not null,
  received_at   timestamptz not null default now(),
  srv_seq       bigint not null default nextval('fb_seq')
);

-- Marca de un paso (o su desmarque, que es otra fila: accion = 'desmarcar').
create table if not exists fb_step_marks (
  id            uuid primary key,
  run_id        uuid not null,
  sequence_key  text not null check (sequence_key ~ '^[a-z0-9-]{1,40}$'),
  revision      integer not null check (revision between 1 and 10000),
  orden         integer not null check (orden between 1 and 200),
  accion        text not null default 'marcar' check (accion in ('marcar', 'desmarcar')),
  done_at       timestamptz not null,
  by_name       text check (char_length(by_name) <= 80),
  nota          text check (char_length(nota) <= 1000),
  device_name   text check (char_length(device_name) <= 80),
  created_at    timestamptz not null,
  received_at   timestamptz not null default now(),
  srv_seq       bigint not null default nextval('fb_seq')
);

create table if not exists fb_log_entries (
  id            uuid primary key,
  created_at    timestamptz not null,
  tipo          text not null check (tipo in ('hecho', 'problema', 'idea', 'foto', 'voz')),
  texto         text check (char_length(texto) <= 4000),
  transcripcion text check (char_length(transcripcion) <= 8000),
  chips         text[] not null default '{}' check (cardinality(chips) <= 12),
  zone_key      text check (zone_key ~ '^[a-z0-9-]{1,40}$'),
  equipment_key text check (equipment_key ~ '^[a-z0-9-]{1,40}$'),
  run_id        uuid,
  auto          boolean not null default false,
  client_day    date not null,
  by_name       text check (char_length(by_name) <= 80),
  device_name   text check (char_length(device_name) <= 80),
  received_at   timestamptz not null default now(),
  srv_seq       bigint not null default nextval('fb_seq')
);

-- Cambios de estado como EVENTOS (C8): problema resuelto/reabierto, estado de idea, corrida
-- completada/abortada. El estado vigente = último evento por created_at (desempate por id).
create table if not exists fb_state_events (
  id            uuid primary key,
  created_at    timestamptz not null,
  entidad       text not null check (entidad in ('problema', 'idea', 'corrida')),
  target_id     uuid not null,
  evento        text not null check (evento in (
                  'problema_resuelto', 'problema_reabierto',
                  'idea_vista', 'idea_planeada', 'idea_hecha',
                  'corrida_completada', 'corrida_abortada')),
  nota          text check (char_length(nota) <= 1000),
  by_name       text check (char_length(by_name) <= 80),
  device_name   text check (char_length(device_name) <= 80),
  received_at   timestamptz not null default now(),
  srv_seq       bigint not null default nextval('fb_seq')
);

-- Media: el binario vive en Storage (bucket privado fb-media) en una ruta DETERMINISTA.
create table if not exists fb_media (
  id            uuid primary key,
  entry_id      uuid not null references fb_log_entries (id),
  kind          text not null check (kind in ('foto', 'audio')),
  mime          text not null check (mime in ('image/jpeg', 'image/webp', 'audio/mp4', 'audio/webm')),
  storage_path  text not null unique,
  taken_at      timestamptz not null,
  bytes         integer not null check (bytes between 1 and 10485760),
  duration_ms   integer check (duration_ms between 0 and 600000),
  device_name   text check (char_length(device_name) <= 80),
  created_at    timestamptz not null,
  received_at   timestamptz not null default now(),
  srv_seq       bigint not null default nextval('fb_seq'),
  constraint fb_media_path_determinista
    check (storage_path ~ ('^fb/[0-9]{4}/[0-9]{2}/' || id::text || '\.(jpg|webp|m4a|webm)$'))
);
create index if not exists fb_media_entry_idx on fb_media (entry_id);

-- Resumen compactado del día. Regenerar = fila nueva con version mayor (nunca se sobrescribe).
create table if not exists fb_day_summaries (
  id            uuid primary key,
  day           date not null,
  version       integer not null check (version between 1 and 1000),
  generated_at  timestamptz not null,
  by_name       text check (char_length(by_name) <= 80),
  secciones     jsonb not null,
  texto         text not null check (char_length(texto) <= 60000),
  entry_count   integer not null check (entry_count >= 0),
  device_name   text check (char_length(device_name) <= 80),
  created_at    timestamptz not null,
  received_at   timestamptz not null default now(),
  srv_seq       bigint not null default nextval('fb_seq')
);

-- Contador de intentos FALLIDOS en la puerta /f/ (respaldo del WAF). key = SHA-256 de la IP + secreto.
create table if not exists fb_gate_fails (
  key           text not null check (key ~ '^[0-9a-f]{64}$'),
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (key, window_start)
);

create index if not exists fb_log_entries_day_idx on fb_log_entries (client_day);
create index if not exists fb_runs_seq_idx on fb_sequence_runs (srv_seq);
create index if not exists fb_marks_seq_idx on fb_step_marks (srv_seq);
create index if not exists fb_entries_seq_idx on fb_log_entries (srv_seq);
create index if not exists fb_events_seq_idx on fb_state_events (srv_seq);
create index if not exists fb_media_seq_idx on fb_media (srv_seq);
create index if not exists fb_summaries_seq_idx on fb_day_summaries (srv_seq);

-- --------------------------------------------------------------------------
-- 2. RLS activada SIN policies + permisos mínimos
-- --------------------------------------------------------------------------
alter table fb_sequence_runs enable row level security;
alter table fb_step_marks    enable row level security;
alter table fb_log_entries   enable row level security;
alter table fb_state_events  enable row level security;
alter table fb_media         enable row level security;
alter table fb_day_summaries enable row level security;
alter table fb_gate_fails    enable row level security;

revoke all on table fb_sequence_runs, fb_step_marks, fb_log_entries, fb_state_events, fb_media,
  fb_day_summaries, fb_gate_fails from public, anon, authenticated;
-- En Supabase los privilegios por defecto dan ALL a service_role sobre tablas nuevas: se recorta.
revoke update, delete, truncate, references, trigger on table fb_sequence_runs, fb_step_marks,
  fb_log_entries, fb_state_events, fb_media, fb_day_summaries, fb_gate_fails from service_role;
grant select, insert on table fb_sequence_runs, fb_step_marks, fb_log_entries, fb_state_events,
  fb_media, fb_day_summaries to service_role;
grant select on table fb_gate_fails to service_role;

revoke all on sequence fb_seq from public, anon, authenticated;
grant usage on sequence fb_seq to service_role;

-- --------------------------------------------------------------------------
-- 3. Bucket privado de media (binarios por URL firmada; sin policies para anon/authenticated)
-- --------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fb-media', 'fb-media', false, 10485760,
        array['image/jpeg', 'image/webp', 'audio/mp4', 'audio/webm'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- --------------------------------------------------------------------------
-- 4. Funciones (security definer, search_path fijo; ejecutables SOLO por service_role)
-- --------------------------------------------------------------------------

-- Tamaño del objeto en Storage (null si no existe). Lo usa media-sign para tratar «ya existe» como éxito.
create or replace function fb_media_object_size(p_path text) returns bigint
language sql stable security definer set search_path = public, pg_temp as $$
  select (o.metadata ->> 'size')::bigint
    from storage.objects o
   where o.bucket_id = 'fb-media' and o.name = p_path
   limit 1
$$;

-- Lote de sync. UNA transacción: entrada + su media entran juntas o no entra ninguna.
-- Devuelve accepted (nuevos + ya existentes: idempotente) y deferred (reintentar más tarde).
-- Un dato inválido (check/tipo) levanta error de clase 22/23: el servidor aísla ese registro.
create or replace function fb_sync_batch(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_skip     uuid[] := '{}';
  v_deferred jsonb  := '[]'::jsonb;
  v_ids      uuid[] := '{}';
  m          record;
  e          record;
begin
  -- 4.1 media: el binario debe existir YA en Storage y su entrada debe existir o venir en el lote.
  for m in
    select x.id, x.entry_id, x.storage_path
      from jsonb_to_recordset(coalesce(p -> 'media', '[]'::jsonb)) as x(id uuid, entry_id uuid, storage_path text)
  loop
    if not exists (select 1 from storage.objects o where o.bucket_id = 'fb-media' and o.name = m.storage_path) then
      v_deferred := v_deferred || jsonb_build_object('id', m.id, 'code', 'media_missing');
      v_skip := v_skip || m.id || m.entry_id;
    elsif not exists (select 1 from fb_log_entries le where le.id = m.entry_id)
      and not exists (select 1 from jsonb_array_elements(coalesce(p -> 'entries', '[]'::jsonb)) pe
                       where (pe ->> 'id')::uuid = m.entry_id) then
      v_deferred := v_deferred || jsonb_build_object('id', m.id, 'code', 'entry_missing');
      v_skip := v_skip || m.id;
    end if;
  end loop;

  -- Entradas que se difieren porque a su media le falta el binario (atomicidad entrada+media).
  for e in
    select (pe ->> 'id')::uuid as id from jsonb_array_elements(coalesce(p -> 'entries', '[]'::jsonb)) pe
  loop
    if e.id = any (v_skip) and not (v_deferred @> jsonb_build_array(jsonb_build_object('id', e.id))) then
      v_deferred := v_deferred || jsonb_build_object('id', e.id, 'code', 'media_missing');
    end if;
  end loop;

  insert into fb_sequence_runs (id, sequence_key, equipment_key, revision, started_at, lead_name, finished_at, device_name, created_at)
  select r.id, r.sequence_key, r.equipment_key, r.revision, r.started_at, r.lead_name, r.finished_at, r.device_name, r.created_at
    from jsonb_populate_recordset(null::fb_sequence_runs, coalesce(p -> 'runs', '[]'::jsonb)) r
  on conflict (id) do nothing;

  insert into fb_step_marks (id, run_id, sequence_key, revision, orden, accion, done_at, by_name, nota, device_name, created_at)
  select r.id, r.run_id, r.sequence_key, r.revision, r.orden, coalesce(r.accion, 'marcar'), r.done_at, r.by_name, r.nota, r.device_name, r.created_at
    from jsonb_populate_recordset(null::fb_step_marks, coalesce(p -> 'marks', '[]'::jsonb)) r
  on conflict (id) do nothing;

  insert into fb_log_entries (id, created_at, tipo, texto, transcripcion, chips, zone_key, equipment_key, run_id, auto, client_day, by_name, device_name)
  select r.id, r.created_at, r.tipo, r.texto, r.transcripcion, coalesce(r.chips, '{}'), r.zone_key, r.equipment_key, r.run_id,
         coalesce(r.auto, false), r.client_day, r.by_name, r.device_name
    from jsonb_populate_recordset(null::fb_log_entries, coalesce(p -> 'entries', '[]'::jsonb)) r
   where not (r.id = any (v_skip))
  on conflict (id) do nothing;

  insert into fb_state_events (id, created_at, entidad, target_id, evento, nota, by_name, device_name)
  select r.id, r.created_at, r.entidad, r.target_id, r.evento, r.nota, r.by_name, r.device_name
    from jsonb_populate_recordset(null::fb_state_events, coalesce(p -> 'events', '[]'::jsonb)) r
  on conflict (id) do nothing;

  insert into fb_media (id, entry_id, kind, mime, storage_path, taken_at, bytes, duration_ms, device_name, created_at)
  select r.id, r.entry_id, r.kind, r.mime, r.storage_path, r.taken_at, r.bytes, r.duration_ms, r.device_name, r.created_at
    from jsonb_populate_recordset(null::fb_media, coalesce(p -> 'media', '[]'::jsonb)) r
   where not (r.id = any (v_skip))
  on conflict (id) do nothing;

  insert into fb_day_summaries (id, day, version, generated_at, by_name, secciones, texto, entry_count, device_name, created_at)
  select r.id, r.day, r.version, r.generated_at, r.by_name, r.secciones, r.texto, r.entry_count, r.device_name, r.created_at
    from jsonb_populate_recordset(null::fb_day_summaries, coalesce(p -> 'summaries', '[]'::jsonb)) r
  on conflict (id) do nothing;

  -- Aceptados = todo id del lote que no se difirió (insertado ahora o ya existente).
  select coalesce(array_agg(distinct (x ->> 'id')::uuid), '{}') into v_ids
    from (
      select jsonb_array_elements(coalesce(p -> k, '[]'::jsonb)) as x
        from unnest(array['runs', 'marks', 'entries', 'events', 'media', 'summaries']) as k
    ) s
   where not ((x ->> 'id')::uuid = any (v_skip))
     and not (v_deferred @> jsonb_build_array(jsonb_build_object('id', x ->> 'id')));

  return jsonb_build_object('accepted', to_jsonb(v_ids), 'deferred', v_deferred);
end;
$$;

-- Pull por cursor (srv_seq) para ver lo de otro dispositivo. Máximo 1000 filas por página.
create or replace function fb_pull(p_since bigint, p_limit integer) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with u as (
    select 'runs' as t, srv_seq as seq, to_jsonb(r) - 'srv_seq' - 'received_at' as d from fb_sequence_runs r where srv_seq > p_since
    union all
    select 'marks', srv_seq, to_jsonb(r) - 'srv_seq' - 'received_at' from fb_step_marks r where srv_seq > p_since
    union all
    select 'entries', srv_seq, to_jsonb(r) - 'srv_seq' - 'received_at' from fb_log_entries r where srv_seq > p_since
    union all
    select 'events', srv_seq, to_jsonb(r) - 'srv_seq' - 'received_at' from fb_state_events r where srv_seq > p_since
    union all
    select 'media', srv_seq, to_jsonb(r) - 'srv_seq' - 'received_at' from fb_media r where srv_seq > p_since
    union all
    select 'summaries', srv_seq, to_jsonb(r) - 'srv_seq' - 'received_at' from fb_day_summaries r where srv_seq > p_since
  ), pg as (
    select * from u order by seq limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  )
  select jsonb_build_object(
    'rows', coalesce(jsonb_agg(jsonb_build_object('t', t, 'seq', seq, 'row', d) order by seq), '[]'::jsonb),
    'cursor', coalesce(max(seq), p_since))
  from pg
$$;

-- Limitador de la puerta: ventana fija.
create or replace function fb_gate_fail(p_key text, p_window_s integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_w timestamptz := to_timestamp(floor(extract(epoch from now()) / greatest(p_window_s, 10)) * greatest(p_window_s, 10));
begin
  insert into fb_gate_fails (key, window_start, hits) values (p_key, v_w, 1)
  on conflict (key, window_start) do update set hits = fb_gate_fails.hits + 1;
  delete from fb_gate_fails where window_start < now() - interval '1 day';
end;
$$;

create or replace function fb_gate_blocked(p_key text, p_window_s integer, p_limit integer) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select f.hits from fb_gate_fails f
     where f.key = p_key
       and f.window_start = to_timestamp(floor(extract(epoch from now()) / greatest(p_window_s, 10)) * greatest(p_window_s, 10))
  ), 0) >= p_limit
$$;

revoke all on function fb_media_object_size(text), fb_sync_batch(jsonb), fb_pull(bigint, integer),
  fb_gate_fail(text, integer), fb_gate_blocked(text, integer, integer) from public, anon, authenticated;
grant execute on function fb_media_object_size(text), fb_sync_batch(jsonb), fb_pull(bigint, integer),
  fb_gate_fail(text, integer), fb_gate_blocked(text, integer, integer) to service_role;

commit;
