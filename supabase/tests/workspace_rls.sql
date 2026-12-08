-- Run as the migration owner against a test database. All fixtures are rolled back.
begin;

do $$
declare
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  relation text;
begin
  perform set_config('gamify_test.owner_a', owner_a::text, true);
  perform set_config('gamify_test.owner_b', owner_b::text, true);
  perform set_config('gamify_test.project_a', gen_random_uuid()::text, true);
  perform set_config('gamify_test.project_b', gen_random_uuid()::text, true);

  insert into auth.users (id, email, raw_user_meta_data)
  values
    (owner_a, 'gamify-test-' || owner_a || '@example.invalid',
     '{"display_name":"User A","avatar_url":"https://example.invalid/a.png"}'),
    (owner_b, 'gamify-test-' || owner_b || '@example.invalid',
     '{"full_name":"User B","avatar_url":"javascript:alert(1)"}');

  if not exists (select 1 from public.profiles where user_id = owner_a
    and display_name = 'User A' and avatar_url = 'https://example.invalid/a.png' and workspace_schema_version >= 8) then
    raise exception 'Signup did not create the expected private profile';
  end if;
  if not exists (select 1 from public.profiles where user_id = owner_b
    and display_name = 'User B' and avatar_url is null) then
    raise exception 'Signup did not handle an invalid avatar URL';
  end if;

  foreach relation in array array['profiles', 'games', 'anime', 'projects', 'project_tasks', 'project_activity', 'saved_lists']
  loop
    if not exists (select 1 from pg_class
      where oid = to_regclass('public.' || relation) and relrowsecurity) then
      raise exception 'RLS is missing on %', relation;
    end if;
    if has_table_privilege('authenticated', 'public.' || relation, 'TRUNCATE') then
      raise exception 'Authenticated users can truncate %', relation;
    end if;
  end loop;
end;
$$;

set local role authenticated;

do $$
declare
  owner_a uuid := current_setting('gamify_test.owner_a')::uuid;
  owner_b uuid := current_setting('gamify_test.owner_b')::uuid;
  project_a uuid := current_setting('gamify_test.project_a')::uuid;
  project_b uuid := current_setting('gamify_test.project_b')::uuid;
  game_id uuid := gen_random_uuid();
  relation text;
  inserted_columns text;
  inserted_values text;
  row_count bigint;
  created_before timestamptz;
  created_after timestamptz;
  updated_before timestamptz;
  updated_after timestamptz;
begin
  perform set_config('request.jwt.claim.sub', owner_b::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', owner_b, 'role', 'authenticated')::text, true);
  insert into public.games (id, legacy_id, steam_app_id, title) values (game_id, 'steam-570', 570, 'B game');
  insert into public.anime (legacy_id, mal_id, title) values ('mal-21', 21, 'B anime');
  insert into public.projects (id, legacy_id, title) values (project_b, 'project-legacy', 'B project');
  insert into public.project_tasks (project_id, legacy_id, title, position) values (project_b, 'task-legacy', 'B task', 0);
  insert into public.project_activity (project_id, message, position) values (project_b, 'B activity', 0);
  insert into public.saved_lists (legacy_id, name) values ('list-legacy', 'B list');

  perform set_config('request.jwt.claim.sub', owner_a::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a, 'role', 'authenticated')::text, true);
  -- Both accounts can have the same catalog and legacy IDs, and replays can reuse a client UUID.
  insert into public.games (id, legacy_id, steam_app_id, title) values (game_id, 'steam-570', 570, 'A game');
  insert into public.anime (legacy_id, mal_id, title) values ('mal-21', 21, 'A anime');
  insert into public.projects (id, legacy_id, title) values (project_a, 'project-legacy', 'A project');
  insert into public.project_tasks (project_id, legacy_id, title, position) values (project_a, 'task-legacy', 'A task', 0);
  insert into public.project_activity (project_id, message, position) values (project_a, 'A activity', 0);
  insert into public.saved_lists (legacy_id, name) values ('list-legacy', 'A list');

  foreach relation in array array['profiles', 'games', 'anime', 'projects', 'project_tasks', 'project_activity', 'saved_lists']
  loop
    execute format('select count(*) from public.%I', relation) into row_count;
    if row_count <> 1 then raise exception 'User A does not see exactly one row in %', relation; end if;
    execute format('select count(*) from public.%I where user_id = $1', relation) into row_count using owner_b;
    if row_count <> 0 then raise exception 'User A read User B rows in %', relation; end if;

    execute format('update public.%I set created_at = now() where user_id = $1', relation) using owner_b;
    get diagnostics row_count = row_count;
    if row_count <> 0 then raise exception 'User A updated User B rows in %', relation; end if;
    execute format('delete from public.%I where user_id = $1', relation) using owner_b;
    get diagnostics row_count = row_count;
    if row_count <> 0 then raise exception 'User A deleted User B rows in %', relation; end if;

    inserted_columns := case relation
      when 'profiles' then 'display_name'
      when 'project_tasks' then 'project_id, title, position'
      when 'project_activity' then 'project_id, message, position'
      when 'saved_lists' then 'name'
      else 'title'
    end;
    inserted_values := case relation
      when 'project_tasks' then format('%L, %L, 50', project_b, 'Foreign task')
      when 'project_activity' then format('%L, %L, 50', project_b, 'Foreign activity')
      else quote_literal('Foreign row')
    end;
    begin
      execute format('insert into public.%I (user_id, %s) values ($1, %s)', relation, inserted_columns, inserted_values) using owner_b;
      raise exception 'User A inserted a User B row in %', relation;
    exception when insufficient_privilege then
      null;
    end;

    begin
      execute format('update public.%I set user_id = $1 where user_id = $2', relation) using owner_b, owner_a;
      raise exception 'User A reassigned an owned row to User B in %', relation;
    exception when insufficient_privilege then
      null;
    end;

    execute format('select created_at, updated_at from public.%I where user_id = $1', relation)
      into strict created_before, updated_before using owner_a;
    execute format('update public.%I set created_at = $2, updated_at = $2 where user_id = $1 returning created_at, updated_at', relation)
      into strict created_after, updated_after using owner_a, '1900-01-01 UTC'::timestamptz;
    if created_after <> created_before or updated_after <= updated_before then
      raise exception 'Database timestamp protection failed on %', relation;
    end if;
  end loop;

  begin
    insert into public.games (steam_app_id, title) values (570, 'Duplicate game');
    raise exception 'Duplicate Steam ID accepted for the same user';
  exception when unique_violation then null;
  end;
  begin
    insert into public.anime (mal_id, title) values (21, 'Duplicate anime');
    raise exception 'Duplicate MAL ID accepted for the same user';
  exception when unique_violation then null;
  end;

  begin
    insert into public.project_tasks (project_id, title, position) values (project_b, 'Cross-account task', 50);
    raise exception 'User A linked a new task to User B project';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.project_activity (project_id, message, position) values (project_b, 'Cross-account activity', 50);
    raise exception 'User A linked new activity to User B project';
  exception when foreign_key_violation then null;
  end;
  begin
    update public.project_tasks set project_id = project_b where project_id = project_a;
    raise exception 'User A reparented a task to User B project';
  exception when foreign_key_violation then null;
  end;
  begin
    update public.project_activity set project_id = project_b where project_id = project_a;
    raise exception 'User A reparented activity to User B project';
  exception when foreign_key_violation then null;
  end;

  foreach relation in array array['project_tasks', 'project_activity', 'projects', 'games', 'anime', 'saved_lists', 'profiles']
  loop
    execute format('delete from public.%I where user_id = $1', relation) using owner_a;
    get diagnostics row_count = row_count;
    if row_count <> 1 then raise exception 'User A could not delete their own row in %', relation; end if;
  end loop;
  insert into public.profiles (display_name) values ('User A restored profile');

  perform set_config('request.jwt.claim.sub', owner_b::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', owner_b, 'role', 'authenticated')::text, true);
  foreach relation in array array['profiles', 'games', 'anime', 'projects', 'project_tasks', 'project_activity', 'saved_lists']
  loop
    execute format('select count(*) from public.%I where user_id = $1', relation) into row_count using owner_b;
    if row_count <> 1 then raise exception 'User B row was changed or removed in %', relation; end if;
  end loop;
end;
$$;

set local role anon;

do $$
declare
  relation text;
  statement text;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
  foreach relation in array array['profiles', 'games', 'anime', 'projects', 'project_tasks', 'project_activity', 'saved_lists']
  loop
    foreach statement in array array[
      'select 1 from public.%I',
      'insert into public.%I default values',
      'update public.%I set updated_at = now()',
      'delete from public.%I'
    ]
    loop
      begin
        execute format(statement, relation);
        raise exception 'Anonymous access is allowed on %: %', relation, statement;
      exception when insufficient_privilege then null;
      end;
    end loop;
  end loop;
end;
$$;

reset role;

do $$
declare
  owner_b uuid := current_setting('gamify_test.owner_b')::uuid;
  relation text;
  remaining bigint;
begin
  delete from auth.users where id = owner_b;
  foreach relation in array array['profiles', 'games', 'anime', 'projects', 'project_tasks', 'project_activity', 'saved_lists']
  loop
    execute format('select count(*) from public.%I where user_id = $1', relation) into remaining using owner_b;
    if remaining <> 0 then raise exception 'Account deletion left owned data in %', relation; end if;
  end loop;
end;
$$;

select 'Phase A ownership and integrity tests passed on all seven tables' as result;
rollback;
