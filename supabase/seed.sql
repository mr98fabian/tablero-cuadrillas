-- ==========================================================================
-- CuadrillaOS — Semilla demo (105 personas ficticias)
-- ==========================================================================
-- Genera exactamente los mismos datos que makeSampleData() en
-- src/data/sampleData.ts. Las fechas de certificaciones son relativas
-- a la fecha de ejecución para que las alertas sigan funcionando.
-- ==========================================================================

-- Helper: fecha relativa a hoy (igual que day(offset) en el TS)
CREATE OR REPLACE FUNCTION _seed_day(offset_days integer)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(current_date + offset_days * interval '1 day', 'YYYY-MM-DD');
$$;

-- Limpiar datos existentes
TRUNCATE people CASCADE;

-- ==========================================================================
-- Bloque principal: replica makeSampleData() línea por línea
-- ==========================================================================
DO $$
DECLARE
  _first text[] := ARRAY[
    'Juan','Mike','Carlos','James','Luis','David','Miguel','Chris',
    'José','Brian','Pedro','Kevin','Andrés','Tyler','Ramón','Josh',
    'Héctor','Ryan','Sergio','Marcus','Iván','Derek','Óscar','Travis',
    'Raúl','Sarah','María','Ana','Jake','Rubén','Cody','Emilio'
  ]; -- 32 elementos (índice 1..32 en PG)

  _last text[] := ARRAY[
    'Pérez','Carter','Ruiz','Miller','Gómez','Johnson','Morales','Davis',
    'Castillo','Brooks','Herrera','Walker','Mendoza','Hayes','Vargas',
    'Bennett','Ríos','Foster','Delgado','Price','Navarro','Cole',
    'Fuentes','Reed','Salazar','Parker','Cruz','Sullivan','Ortega',
    'Lawson','Ibarra'
  ]; -- 31 elementos (índice 1..31 en PG)

  _nicks text[] := ARRAY['Juancho','Chato','Güero','Flaco','Tex','Moe'];

  EXTRA text[] := ARRAY['Lift','LOTO','Forklift','Confined Space','NCCER','Qualified Person'];

  -- Contadores (equivalentes a n y nameSeed del TS, base 0)
  _n        integer := 0;
  _ns       integer := 0;  -- nameSeed

  _used     text[] := '{}';
  _name     text;
  _fname    text;
  _lname    text;

  -- IDs guardados por capa
  _super_ids text[]; -- 4
  _gf_ids    text[]; -- 8
  _fm_ids    text[]; -- 16 foremen en orden de CREWS

  -- crewOf: array bidimensional simulado como arrays de arrays de ids
  -- Usamos _crew_ids[f] = text[] de ids de crew bajo foreman f (0-based)
  _crew_ids  text[][] := ARRAY[]::text[][]; -- se llenará como _crew_ids[f+1]

  -- Variables de iteración
  _i        integer;
  _id       text;
  _pid      text;
  _bldg     text;
  _certs    jsonb;
  _role     text;
  _phone    text;

  -- CREWS array (transpuesto a columnas para iterar)
  _cr_gf    integer[] := ARRAY[0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7];
  _cr_size  integer[] := ARRAY[13,3,12,3,11,4,2,3,2,3,2,3,3,3,3,3];
  _cr_ratio text[]    := ARRAY['3:1','1:1','2:1','1:1','2:1','1:1','1:1','none','1:1','2:1','1:1','2:1','2:1','1:1','2:1','1:1'];
  _cr_asgn  integer[] := ARRAY[60,18,50,10,44,16,8,24,14,20,12,22,18,26,30,16];
  _cr_done  integer[] := ARRAY[40,12,38,2,18,12,1,22,9,19,7,13,6,20,24,10];
  _cr_bldg  text[]    := ARRAY[NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'301',NULL];

  NO_CPR    integer := 5;
  _vacant_in integer[] := ARRAY[6,10,14];

  _sup_bldg text[] := ARRAY['301','302','301','302'];
  _gf_bldg  text[] := ARRAY['301','301','302','302','301','302','302','302'];

  _f        integer; -- crew/foreman index
  _g        integer; -- gf index
  _k        integer;
  _s        integer;
  _apr      boolean;
  _no_cpr   boolean;
  _crew_row text[];
  _jm_list  text[]; -- journeymen del crew actual (para setCert / nicknames)

  -- Para setCert / nicknames al final
  _all_crew_ids  text[][];  -- [f+1] = array de ids
  _all_crew_roles text[][]; -- [f+1] = array de roles

  -- Acumuladores para las pasadas post-loop
  _target_id text;
  _jm_nth    integer;
  _cert_type text;
  _offset    integer;

BEGIN
  -- ===========================================================
  -- Funciones inline simuladas como sub-bloques
  -- ===========================================================

  -- nextName(): avanza _ns hasta encontrar un nombre no repetido
  -- (se implementa inline donde se necesita)

  -- ===========================================================
  -- ROOT
  -- ===========================================================
  INSERT INTO people (id, name, role, parent_id, building, phone, certs)
  VALUES ('p-root', 'Héctor', 'jefatura', NULL, '', NULL, '[]'::jsonb);

  -- ===========================================================
  -- SUPERS (n = 0..3)
  -- ===========================================================
  _super_ids := ARRAY[]::text[];
  FOR _i IN 0..3 LOOP
    -- nextName
    LOOP
      _fname := _first[(_ns % 32) + 1];
      _lname := _last[((_ns * 7 + (_ns / 32)) % 31) + 1];
      _name  := _fname || ' ' || _lname;
      _ns    := _ns + 1;
      IF NOT _name = ANY(_used) THEN
        _used := array_append(_used, _name);
        EXIT;
      END IF;
    END LOOP;

    _id    := 'p' || _n;
    _phone := '(325) 555-' || lpad((100 + _n)::text, 4, '0');
    _bldg  := _sup_bldg[_i + 1];

    -- leader(k) + Licencia Master
    _certs := jsonb_build_array(
      jsonb_build_object('type', 'Badge de sitio', 'expires', _seed_day(200 + ((_i * 37) % 300))),
      jsonb_build_object('type', 'OSHA 30',        'expires', null),
      jsonb_build_object('type', 'NFPA 70E',       'expires', _seed_day(300 + ((_i * 53) % 600))),
      jsonb_build_object('type', 'Licencia Master', 'expires', _seed_day(700 + _i * 90))
    );

    INSERT INTO people (id, name, role, parent_id, building, phone, certs)
    VALUES (_id, _name, 'super', 'p-root', _bldg, _phone, _certs);

    _super_ids := array_append(_super_ids, _id);
    _n := _n + 1;
  END LOOP;

  -- ===========================================================
  -- GFs (n = 4..11)
  -- ===========================================================
  _gf_ids := ARRAY[]::text[];
  FOR _i IN 0..7 LOOP
    -- nextName
    LOOP
      _fname := _first[(_ns % 32) + 1];
      _lname := _last[((_ns * 7 + (_ns / 32)) % 31) + 1];
      _name  := _fname || ' ' || _lname;
      _ns    := _ns + 1;
      IF NOT _name = ANY(_used) THEN
        _used := array_append(_used, _name);
        EXIT;
      END IF;
    END LOOP;

    _id    := 'p' || _n;
    _phone := '(325) 555-' || lpad((100 + _n)::text, 4, '0');
    _bldg  := _gf_bldg[_i + 1];
    _pid   := _super_ids[(_i / 2) + 1]; -- floor(g/2)

    -- leader(g + 4) + Qualified Person
    _k := _i + 4;
    _certs := jsonb_build_array(
      jsonb_build_object('type', 'Badge de sitio',   'expires', _seed_day(200 + ((_k * 37) % 300))),
      jsonb_build_object('type', 'OSHA 30',          'expires', null),
      jsonb_build_object('type', 'NFPA 70E',         'expires', _seed_day(300 + ((_k * 53) % 600))),
      jsonb_build_object('type', 'Qualified Person',  'expires', null)
    );

    INSERT INTO people (id, name, role, parent_id, building, phone, certs)
    VALUES (_id, _name, 'gf', _pid, _bldg, _phone, _certs);

    _gf_ids := array_append(_gf_ids, _id);
    _n := _n + 1;
  END LOOP;

  -- ===========================================================
  -- FOREMEN + CREWS (n = 12 .. ~104)
  -- ===========================================================
  _fm_ids := ARRAY[]::text[];
  _all_crew_ids   := ARRAY[]::text[][];
  _all_crew_roles := ARRAY[]::text[][];

  FOR _f IN 0..15 LOOP
    _g      := _cr_gf[_f + 1];
    _bldg   := coalesce(_cr_bldg[_f + 1], (SELECT building FROM people WHERE id = _gf_ids[_g + 1]));
    _no_cpr := (_f = NO_CPR);

    -- === Foreman ===
    LOOP
      _fname := _first[(_ns % 32) + 1];
      _lname := _last[((_ns * 7 + (_ns / 32)) % 31) + 1];
      _name  := _fname || ' ' || _lname;
      _ns    := _ns + 1;
      IF NOT _name = ANY(_used) THEN
        _used := array_append(_used, _name);
        EXIT;
      END IF;
    END LOOP;

    _id    := 'p' || _n;
    _phone := '(325) 555-' || lpad((100 + _n)::text, 4, '0');
    _pid   := _gf_ids[_g + 1];

    -- leader(f + 12) + CPR o Licencia JM
    _k := _f + 12;
    IF _no_cpr THEN
      _certs := jsonb_build_array(
        jsonb_build_object('type', 'Badge de sitio', 'expires', _seed_day(200 + ((_k * 37) % 300))),
        jsonb_build_object('type', 'OSHA 30',        'expires', null),
        jsonb_build_object('type', 'NFPA 70E',       'expires', _seed_day(300 + ((_k * 53) % 600))),
        jsonb_build_object('type', 'Licencia JM',    'expires', _seed_day(500 + _f * 20))
      );
    ELSE
      _certs := jsonb_build_array(
        jsonb_build_object('type', 'Badge de sitio', 'expires', _seed_day(200 + ((_k * 37) % 300))),
        jsonb_build_object('type', 'OSHA 30',        'expires', null),
        jsonb_build_object('type', 'NFPA 70E',       'expires', _seed_day(300 + ((_k * 53) % 600))),
        jsonb_build_object('type', 'CPR',            'expires', _seed_day(150 + _f * 11))
      );
    END IF;

    INSERT INTO people (id, name, role, parent_id, building, phone, certs, circuits_assigned, circuits_done)
    VALUES (_id, _name, 'foreman', _pid, _bldg, _phone, _certs, _cr_asgn[_f + 1], _cr_done[_f + 1]);

    _fm_ids := array_append(_fm_ids, _id);
    _n := _n + 1;

    -- === Crew members ===
    _crew_row := ARRAY[]::text[];
    _jm_list  := ARRAY[]::text[];

    FOR _k IN 0..(_cr_size[_f + 1] - 1) LOOP
      -- isApr
      IF _cr_ratio[_f + 1] = '3:1' THEN
        _apr := (_k % 4 = 3);
      ELSIF _cr_ratio[_f + 1] = '2:1' THEN
        _apr := (_k % 3 = 2);
      ELSIF _cr_ratio[_f + 1] = '1:1' THEN
        _apr := (_k % 2 = 1);
      ELSE -- 'none'
        _apr := false;
      END IF;

      -- nextName
      LOOP
        _fname := _first[(_ns % 32) + 1];
        _lname := _last[((_ns * 7 + (_ns / 32)) % 31) + 1];
        _name  := _fname || ' ' || _lname;
        _ns    := _ns + 1;
        IF NOT _name = ANY(_used) THEN
          _used := array_append(_used, _name);
          EXIT;
        END IF;
      END LOOP;

      _id    := 'p' || _n;
      _phone := '(325) 555-' || lpad((100 + _n)::text, 4, '0');
      _s     := _f * 20 + _k;

      -- Certs
      _certs := jsonb_build_array(
        jsonb_build_object('type', 'Badge de sitio', 'expires', _seed_day(200 + ((_s * 37) % 300))),
        jsonb_build_object('type', 'OSHA 10',        'expires', null)
      );

      IF NOT _apr THEN
        _certs := _certs || jsonb_build_array(
          jsonb_build_object('type', 'Licencia JM', 'expires', _seed_day(380 + ((_s * 41) % 700))),
          jsonb_build_object('type', 'NFPA 70E',    'expires', _seed_day(320 + ((_s * 29) % 650)))
        );
      END IF;

      IF _k = 1 AND NOT _no_cpr THEN
        _certs := _certs || jsonb_build_array(
          jsonb_build_object('type', 'CPR', 'expires', _seed_day(180 + ((_s * 17) % 400)))
        );
      ELSIF jsonb_array_length(_certs) < 5 AND _k % 3 = 0 THEN
        _certs := _certs || jsonb_build_array(
          jsonb_build_object('type', EXTRA[(_s % 6) + 1], 'expires', _seed_day(200 + ((_s * 23) % 500)))
        );
      END IF;

      _role := CASE WHEN _apr THEN 'apprentice' ELSE 'journeyman' END;

      INSERT INTO people (id, name, role, parent_id, building, phone, certs)
      VALUES (_id, _name, _role, _fm_ids[_f + 1], _bldg, _phone, _certs);

      _crew_row := array_append(_crew_row, _id);
      IF _role = 'journeyman' THEN
        _jm_list := array_append(_jm_list, _id);
      END IF;

      _n := _n + 1;
    END LOOP;

    -- Guardar crew y journeymen para post-procesado
    -- Usamos _f+1 como índice (PG arrays 1-based)
    _all_crew_ids   := array_cat(_all_crew_ids, ARRAY[_crew_row]);
    _all_crew_roles := array_cat(_all_crew_roles, ARRAY[_jm_list]);
  END LOOP;

  -- ===========================================================
  -- VACANTES
  -- ===========================================================
  FOR _i IN 1..array_length(_vacant_in, 1) LOOP
    _f := _vacant_in[_i];
    -- El foreman del crew _f es _fm_ids[_f + 1]
    _pid  := _fm_ids[_f + 1];
    _bldg := (SELECT building FROM people WHERE id = _pid);
    INSERT INTO people (id, name, role, parent_id, building, certs, vacant)
    VALUES ('v' || _f, 'Vacante', 'journeyman', _pid, _bldg, '[]'::jsonb, true);
  END LOOP;

  -- ===========================================================
  -- SIN ASIGNAR (4 personas)
  -- ===========================================================
  DECLARE
    _loose_roles text[]  := ARRAY['journeyman','journeyman','apprentice','apprentice'];
    _loose_bldgs text[]  := ARRAY['301','302','301','302'];
    _lk          integer;
  BEGIN
    FOR _i IN 0..3 LOOP
      _lk := _i;

      -- nextName
      LOOP
        _fname := _first[(_ns % 32) + 1];
        _lname := _last[((_ns * 7 + (_ns / 32)) % 31) + 1];
        _name  := _fname || ' ' || _lname;
        _ns    := _ns + 1;
        IF NOT _name = ANY(_used) THEN
          _used := array_append(_used, _name);
          EXIT;
        END IF;
      END LOOP;

      _id    := 'p' || _n;
      _phone := '(325) 555-' || lpad((100 + _n)::text, 4, '0');
      _bldg  := _loose_bldgs[_i + 1];
      _role  := _loose_roles[_i + 1];

      -- badge(900 + k) + OSHA 10 + (Licencia JM si journeyman)
      _s := 900 + _lk;
      _certs := jsonb_build_array(
        jsonb_build_object('type', 'Badge de sitio', 'expires', _seed_day(200 + ((_s * 37) % 300))),
        jsonb_build_object('type', 'OSHA 10',        'expires', null)
      );
      IF _role = 'journeyman' THEN
        _certs := _certs || jsonb_build_array(
          jsonb_build_object('type', 'Licencia JM', 'expires', _seed_day(600 + _lk * 30))
        );
      END IF;

      INSERT INTO people (id, name, role, parent_id, building, phone, certs)
      VALUES (_id, _name, _role, NULL, _bldg, _phone, _certs);

      _n := _n + 1;
    END LOOP;
  END;

  -- ===========================================================
  -- CASOS SEMBRADOS DE CERTIFICACIONES
  -- ===========================================================
  -- jm(f, nth) = nth-ésimo journeyman del crew f
  -- setCert(person, cert_type, offset) = sobreescribe expires de esa cert

  -- Helper: función jm() simulada con UPDATE directo
  -- _all_crew_roles[f+1][nth+1] = id del nth journeyman del crew f

  -- setCert(jm(0,2),  'NFPA 70E',      -40)
  _target_id := _all_crew_roles[1][3];
  UPDATE people SET certs = (
    SELECT jsonb_agg(
      CASE WHEN c->>'type' = 'NFPA 70E'
           THEN jsonb_build_object('type', 'NFPA 70E', 'expires', _seed_day(-40))
           ELSE c END
    ) FROM jsonb_array_elements(certs) c
  ) WHERE id = _target_id;

  -- setCert(jm(5,0),  'Licencia JM',   -10)
  _target_id := _all_crew_roles[6][1];
  UPDATE people SET certs = (
    SELECT jsonb_agg(
      CASE WHEN c->>'type' = 'Licencia JM'
           THEN jsonb_build_object('type', 'Licencia JM', 'expires', _seed_day(-10))
           ELSE c END
    ) FROM jsonb_array_elements(certs) c
  ) WHERE id = _target_id;

  -- setCert(jm(12,0), 'NFPA 70E',      -120)
  _target_id := _all_crew_roles[13][1];
  UPDATE people SET certs = (
    SELECT jsonb_agg(
      CASE WHEN c->>'type' = 'NFPA 70E'
           THEN jsonb_build_object('type', 'NFPA 70E', 'expires', _seed_day(-120))
           ELSE c END
    ) FROM jsonb_array_elements(certs) c
  ) WHERE id = _target_id;

  -- setCert(jm(2,1),  'Badge de sitio', 12)
  _target_id := _all_crew_roles[3][2];
  UPDATE people SET certs = (
    SELECT jsonb_agg(
      CASE WHEN c->>'type' = 'Badge de sitio'
           THEN jsonb_build_object('type', 'Badge de sitio', 'expires', _seed_day(12))
           ELSE c END
    ) FROM jsonb_array_elements(certs) c
  ) WHERE id = _target_id;

  -- setCert(jm(9,0),  'NFPA 70E',       25)
  _target_id := _all_crew_roles[10][1];
  UPDATE people SET certs = (
    SELECT jsonb_agg(
      CASE WHEN c->>'type' = 'NFPA 70E'
           THEN jsonb_build_object('type', 'NFPA 70E', 'expires', _seed_day(25))
           ELSE c END
    ) FROM jsonb_array_elements(certs) c
  ) WHERE id = _target_id;

  -- setCert(jm(7,1),  'Licencia JM',    28)
  _target_id := _all_crew_roles[8][2];
  UPDATE people SET certs = (
    SELECT jsonb_agg(
      CASE WHEN c->>'type' = 'Licencia JM'
           THEN jsonb_build_object('type', 'Licencia JM', 'expires', _seed_day(28))
           ELSE c END
    ) FROM jsonb_array_elements(certs) c
  ) WHERE id = _target_id;

  -- setCert(jm(14,0), 'Badge de sitio',  6)
  _target_id := _all_crew_roles[15][1];
  UPDATE people SET certs = (
    SELECT jsonb_agg(
      CASE WHEN c->>'type' = 'Badge de sitio'
           THEN jsonb_build_object('type', 'Badge de sitio', 'expires', _seed_day(6))
           ELSE c END
    ) FROM jsonb_array_elements(certs) c
  ) WHERE id = _target_id;

  -- setCert(jm(1,0),  'NFPA 70E',       45)
  _target_id := _all_crew_roles[2][1];
  UPDATE people SET certs = (
    SELECT jsonb_agg(
      CASE WHEN c->>'type' = 'NFPA 70E'
           THEN jsonb_build_object('type', 'NFPA 70E', 'expires', _seed_day(45))
           ELSE c END
    ) FROM jsonb_array_elements(certs) c
  ) WHERE id = _target_id;

  -- setCert(jm(11,0), 'Licencia JM',    52)
  _target_id := _all_crew_roles[12][1];
  UPDATE people SET certs = (
    SELECT jsonb_agg(
      CASE WHEN c->>'type' = 'Licencia JM'
           THEN jsonb_build_object('type', 'Licencia JM', 'expires', _seed_day(52))
           ELSE c END
    ) FROM jsonb_array_elements(certs) c
  ) WHERE id = _target_id;

  -- setCert(jm(15,0), 'Badge de sitio', 38)
  _target_id := _all_crew_roles[16][1];
  UPDATE people SET certs = (
    SELECT jsonb_agg(
      CASE WHEN c->>'type' = 'Badge de sitio'
           THEN jsonb_build_object('type', 'Badge de sitio', 'expires', _seed_day(38))
           ELSE c END
    ) FROM jsonb_array_elements(certs) c
  ) WHERE id = _target_id;

  -- ===========================================================
  -- APODOS
  -- ===========================================================
  -- [jm(0,0), jm(4,1), jm(2,3), jm(13,0), jm(8,0), jm(10,0)]
  UPDATE people SET nickname = _nicks[1] WHERE id = _all_crew_roles[1][1];
  UPDATE people SET nickname = _nicks[2] WHERE id = _all_crew_roles[5][2];
  UPDATE people SET nickname = _nicks[3] WHERE id = _all_crew_roles[3][4];
  UPDATE people SET nickname = _nicks[4] WHERE id = _all_crew_roles[14][1];
  UPDATE people SET nickname = _nicks[5] WHERE id = _all_crew_roles[9][1];
  UPDATE people SET nickname = _nicks[6] WHERE id = _all_crew_roles[11][1];

END;
$$;

-- Limpieza
DROP FUNCTION IF EXISTS _seed_day(integer);
