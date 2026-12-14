-- ==========================================================================
-- CuadrillaOS — CORRECCIÓN MÍNIMA E IDEMPOTENTE: get_people_admin() (2026-12-14)
-- ==========================================================================
-- ⚠️  Ejecutar SOLO si VERIFICAR-carga-admin-2026-12-14.sql muestra que get_people_admin falta,
--     no tiene grant para authenticated, o la API responde PGRST202. NO toca datos, tablas,
--     RLS, grants de tablas, save_people ni el candado anti-borrado.
--
-- Copia EXACTA de supabase/schema.sql §9d (un test lo verifica) + sus grants + recarga del
-- esquema de PostgREST. Re-ejecutable sin efectos adicionales.
--
-- Si existe una get_people_admin() viva con OTRO tipo de retorno, «create or replace» falla con
-- 42P13 y NO cambia nada: en ese caso, reportar el resultado de VERIFICAR (bloque 1) antes de
-- decidir (no se hace drop aquí a propósito).
-- Si VERIFICAR (bloque 1) muestra sobrecargas con argumentos (PGRST203), también reportarlo.
-- ==========================================================================

begin;

-- >>> inicio copia de schema.sql §9d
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
-- <<< fin copia de schema.sql §9d

commit;

-- Que la API (PostgREST) vea la función de inmediato.
notify pgrst, 'reload schema';

-- Verificación rápida (read-only): debe dar authenticated=true, anon=false.
select has_function_privilege('authenticated', 'public.get_people_admin()', 'execute') as authenticated,
       has_function_privilege('anon', 'public.get_people_admin()', 'execute')          as anon;
