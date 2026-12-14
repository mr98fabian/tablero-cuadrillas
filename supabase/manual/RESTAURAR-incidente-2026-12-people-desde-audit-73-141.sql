-- ==========================================================================
-- CuadrillaOS — RESTAURACIÓN MANUAL del incidente de borrado masivo (dic-2026)
-- ==========================================================================
-- ⚠️  NO ES UNA MIGRACIÓN. NO forma parte de schema.sql ni de mcp.sql. NO se ejecuta sola.
--     Ejecutar UNA vez, a mano, en el SQL Editor de Supabase (rol postgres), DESPUÉS de
--     aplicar el schema.sql con los guards (ver «Orden» abajo).
--
-- Qué hace: re-inserta las 69 personas borradas, tomadas del snapshot `antes` de
-- audit_log ids 73..141 (69 filas, accion = 'delete', entidad = 'people'), preservando ids,
-- jefes (parent_id), teléfonos, certs y created_at/updated_at originales. Todo en UNA transacción:
-- si cualquier verificación falla, RAISE aborta y no queda nada escrito.
--
-- Abortará si:
--   • people NO está vacía (estado esperado del incidente: 0 filas);
--   • audit_log 73..141 no son exactamente 69 filas 'delete' de 'people' con 69 ids distintos;
--   • algún snapshot `antes` falta, no es objeto, o no trae id/name/role válidos, o su id no
--     coincide con entidad_id;
--   • algún parent_id no nulo apunta fuera del conjunto restaurado, o hay ciclos de jefes;
--   • tras el insert, alguna columna NOT NULL REAL de people (leída del catálogo) tiene nulls,
--     el conteo no es 69, o hay huérfanos.
--
-- Mapeo de columnas: jsonb_populate_record(null::people, antes) usa las columnas REALES de la
-- tabla viva (antes = to_jsonb(OLD) del trigger de auditoría, mismas claves). Defaults seguros
-- para NOT NULL conocidos: title '' (el insert del incidente falló por title null), building '',
-- certs '[]', vacant false. name/role/id nunca se inventan: si faltan, aborta.
--
-- Jefes: los 69 deletes son contiguos en audit_log (73..141) y todos 'delete'; el FK
-- parent_id ON DELETE SET NULL no registró updates intermedios, así que `antes.parent_id` es el
-- jefe ORIGINAL. El insert es UNA sola sentencia: el FK (no diferible) se verifica al final de la
-- sentencia, así que el orden padre/hijo dentro del lote no importa.
--
-- data_version / auditoría: NO se tocan a mano. El trigger people_audit registra 69 'insert'
-- (rastro de la restauración) y sube data_version 69 veces; eso hace que las apps abiertas
-- recarguen y que cualquier guardado preparado contra la versión vacía sea RECHAZADO (40001).
-- Es lo que el diseño exige; no hace falta más.
--
-- ── Cómo ejecutar ──────────────────────────────────────────────────────────
--   0. Respaldo: Dashboard → Database → Backups (o pg_dump de people y audit_log).
--   1. ENSAYO: cambia el «commit;» final por «rollback;», ejecuta, lee los NOTICE
--      (deben decir 69 restauradas, 0 huérfanos). No queda nada escrito.
--   2. REAL: deja «commit;» y ejecuta el archivo completo una sola vez.
--   3. Verifica: select count(*) from people;  -- 69
--                select max(id), count(*) from audit_log where accion = 'insert' and id > 141;
--   Si falla: el mensaje dice qué verificación; no hay nada que deshacer (transacción abortada).
--
-- ── Rollback después de un COMMIT exitoso (solo si se restauró algo erróneo) ──
--   La app ya no permite vaciar el tablero sin confirmación. A mano, en una transacción:
--     begin;
--     select set_config('cuadrilla.mass_delete_ok', '69', true);  -- guard 9c de schema.sql
--     delete from people where id in (select entidad_id from audit_log where id between 73 and 141);
--     commit;
--   (Revisa antes que nadie haya editado esas filas después: audit_log id > 141.)
-- ==========================================================================

begin;

set local lock_timeout = '10s';
set local statement_timeout = '60s';

-- Nadie escribe people mientras restauramos (las lecturas siguen).
lock table people in share row exclusive mode;

-- ---------- 1. Verificaciones previas ----------
do $$
declare
  v_people   integer;
  v_rows     integer;
  v_deletes  integer;
  v_distinct integer;
  v_bad      text;
begin
  select count(*) into v_people from people;
  if v_people <> 0 then
    raise exception 'ABORTA: people tiene % filas; se esperaba 0 (estado del incidente). Revisa antes de restaurar.', v_people;
  end if;

  select count(*),
         count(*) filter (where accion = 'delete' and entidad = 'people'),
         count(distinct entidad_id)
    into v_rows, v_deletes, v_distinct
    from audit_log where id between 73 and 141;
  if v_rows <> 69 or v_deletes <> 69 or v_distinct <> 69 then
    raise exception 'ABORTA: audit_log 73..141 = % filas, % deletes de people, % ids distintos (se esperaba 69/69/69).', v_rows, v_deletes, v_distinct;
  end if;

  select coalesce(entidad_id, '(id null)') into v_bad
    from audit_log
   where id between 73 and 141
     and (antes is null
          or jsonb_typeof(antes) <> 'object'
          or coalesce(antes ->> 'id', '') = ''
          or antes ->> 'id' is distinct from entidad_id
          or coalesce(btrim(antes ->> 'name'), '') = ''
          or coalesce(antes ->> 'role', '') not in ('jefatura', 'super', 'gf', 'foreman', 'journeyman', 'apprentice'))
   limit 1;
  if v_bad is not null then
    raise exception 'ABORTA: snapshot `antes` incompleto o inconsistente para %.', v_bad;
  end if;
end $$;

-- ---------- 2. Conjunto a restaurar (columnas reales de people) ----------
create temp table _restore on commit drop as
  select (jsonb_populate_record(null::people, a.antes)).*
    from audit_log a
   where a.id between 73 and 141;

update _restore set
  title    = coalesce(title, ''),
  building = coalesce(building, ''),
  certs    = case when jsonb_typeof(certs) = 'array' then certs else '[]'::jsonb end,
  vacant   = coalesce(vacant, false);

do $$
declare
  v_bad text;
begin
  -- Jefes: todo parent_id no nulo debe estar dentro del conjunto restaurado (people está vacía).
  select r.id into v_bad
    from _restore r
   where r.parent_id is not null
     and not exists (select 1 from _restore p where p.id = r.parent_id)
   limit 1;
  if v_bad is not null then
    raise exception 'ABORTA: % tiene parent_id fuera del conjunto restaurado.', v_bad;
  end if;

  -- Sin ciclos de jefes (profundidad máx. 64).
  with recursive up (start_id, cur, depth) as (
    select id, parent_id, 1 from _restore where parent_id is not null
    union all
    select u.start_id, p.parent_id, u.depth + 1
      from up u join _restore p on p.id = u.cur
     where p.parent_id is not null and u.depth < 64 and u.cur <> u.start_id
  )
  select start_id into v_bad from up where cur = start_id or depth >= 64 limit 1;
  if v_bad is not null then
    raise exception 'ABORTA: ciclo de jefes en el conjunto restaurado (empieza en %).', v_bad;
  end if;
end $$;

-- ---------- 3. Insert (UNA sentencia: FK de jefes verificado al final) ----------
insert into people select * from _restore;

-- ---------- 4. Verificaciones finales DENTRO de la transacción ----------
do $$
declare
  v_count    integer;
  v_distinct integer;
  v_orphans  integer;
  v_missing  integer;
  c          record;
  v_nulls    bigint;
begin
  select count(*), count(distinct id) into v_count, v_distinct from people;
  if v_count <> 69 or v_distinct <> 69 then
    raise exception 'ABORTA: tras restaurar hay % filas / % ids distintos (se esperaba 69).', v_count, v_distinct;
  end if;

  select count(*) into v_missing
    from audit_log a
   where a.id between 73 and 141
     and not exists (select 1 from people p where p.id = a.entidad_id);
  if v_missing <> 0 then
    raise exception 'ABORTA: % ids del audit no quedaron restaurados.', v_missing;
  end if;

  select count(*) into v_orphans
    from people c2
   where c2.parent_id is not null
     and not exists (select 1 from people p where p.id = c2.parent_id);
  if v_orphans <> 0 then
    raise exception 'ABORTA: % personas con jefe inexistente.', v_orphans;
  end if;

  -- Todas las columnas NOT NULL reales de people (catálogo vivo), sin nulls.
  for c in
    select a.attname
      from pg_attribute a
     where a.attrelid = 'people'::regclass and a.attnum > 0 and not a.attisdropped and a.attnotnull
  loop
    execute format('select count(*) from people where %I is null', c.attname) into v_nulls;
    if v_nulls <> 0 then
      raise exception 'ABORTA: columna NOT NULL % con % nulls.', c.attname, v_nulls;
    end if;
  end loop;

  raise notice 'OK: % personas restauradas, % ids distintos, 0 huérfanos, NOT NULL completos.', v_count, v_distinct;
end $$;

-- ENSAYO: cambiar por «rollback;». REAL: dejar «commit;».
commit;
