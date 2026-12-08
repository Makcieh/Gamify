-- Run after both workspace migrations. All fixtures and mutations are rolled back.
begin;

do $$
declare
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
begin
  perform set_config('gamify_test.owner_a', owner_a::text, true);
  perform set_config('gamify_test.owner_b', owner_b::text, true);
  insert into auth.users (id, email)
  values (owner_a, owner_a || '@example.invalid'), (owner_b, owner_b || '@example.invalid');
  insert into public.games (user_id, title) values (owner_b, 'Outside this account');
  insert into public.workspace_receipts (user_id, id) values (owner_b, gen_random_uuid());
end;
$$;

set local role authenticated;

do $$
declare
  owner_a uuid := current_setting('gamify_test.owner_a')::uuid;
  owner_b uuid := current_setting('gamify_test.owner_b')::uuid;
  project public.projects;
  game_id uuid := gen_random_uuid();
  operation uuid := gen_random_uuid();
  draft jsonb;
  result jsonb;
begin
  perform set_config('request.jwt.claim.sub', owner_a::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a, 'role', 'authenticated')::text, true);
  if jsonb_array_length(public.gamify_read_workspace(owner_a) -> 'games') <> 0 then
    raise exception 'Read exposed a foreign account';
  end if;
  begin
    perform public.gamify_read_workspace(owner_b);
    raise exception 'Read accepted another owner';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.gamify_apply_workspace(owner_b, operation, '[]');
    raise exception 'Write accepted another owner';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from public.workspace_receipts where user_id = owner_b) then
    raise exception 'Read exposed another owner''s operation receipt';
  end if;
  begin
    insert into public.workspace_receipts (user_id, id) values (owner_b, operation);
    raise exception 'Write accepted another owner''s operation receipt';
  exception when insufficient_privilege then null;
  end;

  insert into public.projects (title) values ('Project') returning * into project;
  draft := jsonb_build_array(
    jsonb_build_object('table', 'games', 'id', game_id, 'row', jsonb_build_object(
      'title', 'Game from sync', 'status', 'backlog', 'notes', '', 'tags', '[]'::jsonb, 'platform', '',
      'hours', 0, 'replay_count', 0, 'steam_hours_tracked', false, 'play_seconds_by_month', '{}'::jsonb, 'user_id', owner_b
    )),
    jsonb_build_object('table', 'projects', 'id', project.id, 'expected_at', project.updated_at,
      'row', to_jsonb(project) || jsonb_build_object('title', 'Edited Project'),
      'tasks', '[{"legacy_id":"task-a","title":"Test","done":true,"position":0}]'::jsonb,
      'activity', '[{"occurred_at":"2026-12-08T00:00:00Z","message":"Updated","position":0}]'::jsonb)
  );
  result := public.gamify_apply_workspace(owner_a, operation, draft, 0);
  if result ->> 'revision' <> '1' or result ->> 'version' <> '9'
    or result #>> '{games,0,user_id}' <> owner_a::text
    or result #>> '{projects,0,tasks,0,legacy_id}' <> 'task-a'
    or result #>> '{projects,0,activity,0,message}' <> 'Updated' then
    raise exception 'The atomic write or saved snapshot is incorrect: %', result;
  end if;
  result := public.gamify_apply_workspace(owner_a, operation, draft, 0);
  if result ->> 'revision' <> '1' or jsonb_array_length(result -> 'games') <> 1 then
    raise exception 'Retrying a committed operation applied it twice';
  end if;

  begin
    perform public.gamify_apply_workspace(owner_a, gen_random_uuid(), '[]', 0);
    raise exception 'Stale replacement revision was accepted';
  exception when serialization_failure then null;
  end;
  begin
    perform public.gamify_apply_workspace(owner_a, gen_random_uuid(), jsonb_build_array(
      (draft -> 0) || jsonb_build_object('expected_at', result #>> '{games,0,updated_at}',
        'row', (draft #> '{0,row}') || '{"title":"Must roll back"}'::jsonb),
      draft -> 1
    ));
    raise exception 'Stale project edit was accepted';
  exception when serialization_failure then null;
  end;
  result := public.gamify_read_workspace(owner_a);
  if result #>> '{games,0,title}' <> 'Game from sync' or result ->> 'revision' <> '1' then
    raise exception 'A stale edit failed to roll back the batch';
  end if;
  result := public.gamify_apply_workspace(owner_a, gen_random_uuid(), jsonb_build_array(jsonb_build_object(
    'table', 'projects', 'id', project.id, 'expected_at', result #>> '{projects,0,updated_at}', 'row', null
  )));
  if result ->> 'revision' <> '2' or jsonb_array_length(result -> 'projects') <> 0
    or exists (select 1 from public.project_tasks where project_id = project.id)
    or exists (select 1 from public.project_activity where project_id = project.id) then
    raise exception 'Project deletion did not cascade';
  end if;
end;
$$;

set local role anon;
do $$
begin
  begin
    perform public.gamify_read_workspace(current_setting('gamify_test.owner_a')::uuid);
    raise exception 'Anonymous users can call the workspace read';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.gamify_apply_workspace(current_setting('gamify_test.owner_a')::uuid, gen_random_uuid(), '[]');
    raise exception 'Anonymous users can call the workspace write';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
do $$
declare
  owner_a uuid := current_setting('gamify_test.owner_a')::uuid;
  owner_b uuid := current_setting('gamify_test.owner_b')::uuid;
begin
  if not exists (select 1 from public.workspace_receipts where user_id = owner_a) then
    raise exception 'No receipt was created for the account being deleted';
  end if;
  delete from auth.users where id = owner_a;
  if exists (select 1 from auth.users where id = owner_a)
    or exists (select 1 from public.workspace_receipts where user_id = owner_a)
    or exists (select 1 from public.games where user_id = owner_a) then
    raise exception 'Account deletion left Auth data, sync receipts or games';
  end if;
  if not exists (select 1 from auth.users where id = owner_b)
    or not exists (select 1 from public.workspace_receipts where user_id = owner_b)
    or not exists (select 1 from public.games where user_id = owner_b) then
    raise exception 'Account deletion removed another owner''s data';
  end if;
end;
$$;

select 'Workspace transaction, ownership, replay and account deletion tests passed' as result;
rollback;
