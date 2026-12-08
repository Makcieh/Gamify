alter table public.profiles
  drop constraint profiles_workspace_schema_version_check,
  alter column workspace_schema_version set default 9,
  add column workspace_revision bigint not null default 0 check (workspace_revision between 0 and 9007199254740991);
update public.profiles set workspace_schema_version = 9;
alter table public.profiles add constraint profiles_workspace_schema_version_check check (workspace_schema_version = 9);

create table public.workspace_receipts (
  id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.workspace_receipts enable row level security;
revoke all on public.workspace_receipts from public, anon, authenticated;
grant select, insert, delete on public.workspace_receipts to authenticated;
create policy select_own on public.workspace_receipts for select to authenticated using (user_id = (select auth.uid()));
create policy insert_own on public.workspace_receipts for insert to authenticated with check (user_id = (select auth.uid()));
create policy delete_own on public.workspace_receipts for delete to authenticated using (user_id = (select auth.uid()));
create index workspace_receipts_expiry_idx on public.workspace_receipts (user_id, created_at);
create trigger stamp_row before insert on public.workspace_receipts
for each row execute function gamify_private.stamp_row();

create function public.gamify_read_workspace(account_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  workspace_version integer;
  workspace_revision bigint;
begin
  if auth.uid() is null or account_id is distinct from auth.uid() then
    raise exception 'Sign in to the requested workspace' using errcode = '42501';
  end if;
  select p.workspace_schema_version, p.workspace_revision into workspace_version, workspace_revision
  from public.profiles p where p.user_id = account_id;
  if workspace_version is distinct from 9 then
    raise exception 'The cloud workspace needs its current migration and a profile' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'version', workspace_version, 'revision', workspace_revision,
    'games', coalesce((select jsonb_agg(to_jsonb(g) order by g.created_at desc, g.id) from public.games g where g.user_id = account_id), '[]'::jsonb),
    'anime', coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc, a.id) from public.anime a where a.user_id = account_id), '[]'::jsonb),
    'projects', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object(
      'tasks', coalesce((select jsonb_agg(to_jsonb(t) order by t.position) from public.project_tasks t
        where t.user_id = account_id and t.project_id = p.id), '[]'::jsonb),
      'activity', coalesce((select jsonb_agg(to_jsonb(a) order by a.position) from public.project_activity a
        where a.user_id = account_id and a.project_id = p.id), '[]'::jsonb)
    ) order by p.created_at desc, p.id) from public.projects p where p.user_id = account_id), '[]'::jsonb),
    'saved_lists', coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at, s.id) from public.saved_lists s where s.user_id = account_id), '[]'::jsonb)
  );
end;
$$;

create function public.gamify_apply_workspace(account_id uuid, operation_id uuid, changes jsonb, expected_revision bigint default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  change jsonb;
  relation text;
  row_id uuid;
  record_data jsonb;
  expected_at timestamptz;
  column_names text;
  changed_rows integer;
  current_revision bigint;
  workspace_version integer;
begin
  if auth.uid() is null or account_id is distinct from auth.uid() then
    raise exception 'Sign in to the requested workspace' using errcode = '42501';
  end if;
  if operation_id is null or jsonb_typeof(changes) is distinct from 'array' then
    raise exception 'An operation ID and list of changes are required' using errcode = '22023';
  end if;

  -- Serialize batches for this owner. RLS remains active for every table operation.
  select p.workspace_schema_version, p.workspace_revision into workspace_version, current_revision
  from public.profiles p where p.user_id = account_id for update;
  if workspace_version is distinct from 9 then
    raise exception 'The cloud workspace needs its current migration and a profile' using errcode = '22023';
  end if;
  if exists (select 1 from public.workspace_receipts r where r.user_id = account_id and r.id = operation_id) then
    return public.gamify_read_workspace(account_id);
  end if;
  if expected_revision is not null and current_revision <> expected_revision then
    raise exception 'The cloud workspace changed. Review the replacement again.' using errcode = '40001';
  end if;

  for change in select value from jsonb_array_elements(changes)
  loop
    relation := change ->> 'table';
    if relation is null or relation not in ('games', 'anime', 'projects', 'saved_lists') then
      raise exception 'Unsupported workspace table' using errcode = '22023';
    end if;
    row_id := (change ->> 'id')::uuid;
    expected_at := (change ->> 'expected_at')::timestamptz;
    record_data := change -> 'row';
    if row_id is null or jsonb_typeof(record_data) is null or jsonb_typeof(record_data) not in ('object', 'null') then
      raise exception 'Invalid workspace row' using errcode = '22023';
    end if;
    if record_data = 'null'::jsonb then
      execute format('delete from public.%I where user_id = $1 and id = $2 and updated_at = $3', relation)
        using account_id, row_id, expected_at;
    else
      select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into column_names
      from pg_attribute a where a.attrelid = to_regclass('public.' || relation) and a.attnum > 0 and not a.attisdropped
        and a.attname not in ('id', 'user_id', 'created_at', 'updated_at');
      if expected_at is null then
        execute format('insert into public.%1$I (user_id, id, %2$s)
          select $2, $3, %2$s from jsonb_populate_record(null::public.%1$I, $1)', relation, column_names)
          using record_data, account_id, row_id;
      else
        execute format('update public.%1$I set (%2$s) =
          (select %2$s from jsonb_populate_record(null::public.%1$I, $1))
          where user_id = $2 and id = $3 and updated_at = $4', relation, column_names)
          using record_data, account_id, row_id, expected_at;
      end if;
    end if;
    get diagnostics changed_rows = row_count;
    if changed_rows <> 1 then
      raise exception 'An entry changed in the cloud. Your edit can be reviewed and reapplied.' using errcode = '40001';
    end if;

    if relation = 'projects' and record_data <> 'null'::jsonb then
      if jsonb_typeof(change -> 'tasks') is distinct from 'array' or jsonb_array_length(change -> 'tasks') > 80
        or jsonb_typeof(change -> 'activity') is distinct from 'array' or jsonb_array_length(change -> 'activity') > 50 then
        raise exception 'Invalid project checklist or activity' using errcode = '22023';
      end if;
      delete from public.project_tasks where user_id = account_id and project_id = row_id;
      insert into public.project_tasks (user_id, project_id, legacy_id, title, done, position)
      select account_id, row_id, t.legacy_id, t.title, t.done, t.position
      from jsonb_to_recordset(change -> 'tasks') as t(legacy_id text, title text, done boolean, position integer);
      delete from public.project_activity where user_id = account_id and project_id = row_id;
      insert into public.project_activity (user_id, project_id, occurred_at, message, position)
      select account_id, row_id, a.occurred_at, a.message, a.position
      from jsonb_to_recordset(change -> 'activity') as a(occurred_at timestamptz, message text, position integer);
    end if;
  end loop;

  insert into public.workspace_receipts (user_id, id) values (account_id, operation_id);
  delete from public.workspace_receipts where user_id = account_id and created_at < now() - interval '30 days';
  update public.profiles p set workspace_revision = p.workspace_revision + 1 where p.user_id = account_id;
  return public.gamify_read_workspace(account_id);
end;
$$;

revoke all on function public.gamify_read_workspace(uuid) from public, anon;
revoke all on function public.gamify_apply_workspace(uuid, uuid, jsonb, bigint) from public, anon;
grant execute on function public.gamify_read_workspace(uuid) to authenticated;
grant execute on function public.gamify_apply_workspace(uuid, uuid, jsonb, bigint) to authenticated;
