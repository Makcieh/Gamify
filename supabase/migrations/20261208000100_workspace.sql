create schema gamify_private;
revoke all on schema gamify_private from public, anon, authenticated;

create table public.profiles (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  display_name text not null default '' check (char_length(display_name) <= 100),
  avatar_url text check (char_length(avatar_url) <= 2048 and avatar_url ~* '^https?://[^[:space:]]+$'),
  workspace_schema_version integer not null default 8 check (workspace_schema_version = 8),
  primary key (user_id, id),
  unique (user_id)
);
alter table public.profiles enable row level security;

create table public.games (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  legacy_id text check (legacy_id ~ '^[a-z0-9-]{1,64}$'),
  steam_app_id bigint check (steam_app_id between 1 and 9999999999),
  playnite_id text check (playnite_id ~ '^[a-z0-9-]{1,48}$'),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  status text not null default 'backlog' check (status in ('playing', 'replaying', 'backlog', 'completed', 'paused', 'wishlist')),
  notes text not null default '' check (char_length(notes) <= 2000),
  tags text[] not null default '{}' check (cardinality(tags) <= 20 and array_position(tags, null) is null),
  art text check (art in ('astral', 'ember', 'neon', 'skybound', 'midnight')),
  cover_url text check (char_length(cover_url) <= 2048
    and cover_url ~* '^https://shared[.]fastly[.]steamstatic[.]com/store_item_assets/steam/apps/[0-9]+/([a-f0-9]{40}/)?[a-z0-9_-]+[.](jpg|jpeg|webp|png)$'),
  platform text not null default '' check (char_length(platform) <= 50),
  hours double precision not null default 0 check (hours between 0 and 100000),
  rating smallint check (rating between 1 and 10),
  start_date date,
  finish_date date,
  replay_count bigint not null default 0 check (replay_count between 0 and 9007199254740991),
  activity_at timestamptz,
  last_played_at timestamptz,
  steam_hours_tracked boolean not null default false,
  play_seconds_by_month jsonb not null default '{}' check (jsonb_typeof(play_seconds_by_month) = 'object'),
  primary key (user_id, id),
  unique (user_id, legacy_id),
  unique (user_id, steam_app_id),
  unique (user_id, playnite_id),
  check (steam_app_id is null or playnite_id is null)
);
alter table public.games enable row level security;

create table public.anime (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  legacy_id text check (legacy_id ~ '^[a-z0-9-]{1,64}$'),
  mal_id bigint check (mal_id between 1 and 9999999999),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  status text not null default 'planned' check (status in ('watching', 'rewatching', 'planned', 'completed', 'paused')),
  notes text not null default '' check (char_length(notes) <= 2000),
  tags text[] not null default '{}' check (cardinality(tags) <= 20 and array_position(tags, null) is null),
  art text check (art in ('astral', 'ember', 'neon', 'skybound', 'midnight')),
  cover_url text check (char_length(cover_url) <= 2048
    and cover_url ~* '^https://cdn[.]myanimelist[.]net/images/anime/[a-z0-9_/.-]+[.](jpg|jpeg|webp|png)$'),
  watched integer not null default 0 check (watched between 0 and 10000),
  total integer check (total between 1 and 10000 and total >= watched),
  rating smallint check (rating between 1 and 10),
  favorite boolean not null default false,
  season text check (season in ('Winter', 'Spring', 'Summer', 'Fall')),
  year smallint check (year between 1900 and 9999),
  studio text not null default '' check (char_length(studio) <= 100),
  genres text[] not null default '{}' check (cardinality(genres) <= 20 and array_position(genres, null) is null),
  rewatch_count bigint not null default 0 check (rewatch_count between 0 and 9007199254740991),
  start_date date,
  finish_date date,
  last_watched_date date,
  airing boolean not null default false,
  release_weekday text check (release_weekday in ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')),
  tracked_activity_at timestamptz,
  episodes_by_date jsonb not null default '{}' check (jsonb_typeof(episodes_by_date) = 'object'),
  primary key (user_id, id),
  unique (user_id, legacy_id),
  unique (user_id, mal_id)
);
alter table public.anime enable row level security;

create table public.projects (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  legacy_id text check (legacy_id ~ '^[a-z0-9-]{1,64}$'),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  status text not null default 'planned' check (status in ('planned', 'in_progress', 'blocked', 'completed')),
  notes text not null default '' check (char_length(notes) <= 2000),
  tags text[] not null default '{}' check (cardinality(tags) <= 20 and array_position(tags, null) is null),
  art text check (art in ('astral', 'ember', 'neon', 'skybound', 'midnight')),
  due_date date,
  progress smallint not null default 0 check (progress between 0 and 100),
  manual_progress boolean not null default false,
  next_action text not null default '' check (char_length(next_action) <= 160),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  links jsonb not null default '{}' check (jsonb_typeof(links) = 'object'),
  blocker text not null default '' check (char_length(blocker) <= 300),
  archived boolean not null default false check (not archived or status = 'completed'),
  tracked_created_at timestamptz,
  tracked_activity_at timestamptz,
  completed_at timestamptz,
  primary key (user_id, id),
  unique (user_id, legacy_id)
);
alter table public.projects enable row level security;

create table public.project_tasks (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  project_id uuid not null,
  legacy_id text check (legacy_id ~ '^[a-z0-9-]{1,64}$'),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  done boolean not null default false,
  position integer not null check (position >= 0),
  primary key (user_id, id),
  foreign key (user_id, project_id) references public.projects (user_id, id) on delete cascade,
  unique (user_id, project_id, legacy_id),
  unique (user_id, project_id, position) deferrable initially immediate
);
alter table public.project_tasks enable row level security;

create table public.project_activity (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  project_id uuid not null,
  occurred_at timestamptz not null default now(),
  position integer not null check (position >= 0),
  message text not null check (char_length(btrim(message)) between 1 and 150),
  primary key (user_id, id),
  foreign key (user_id, project_id) references public.projects (user_id, id) on delete cascade,
  unique (user_id, project_id, position) deferrable initially immediate
);
alter table public.project_activity enable row level security;

create table public.saved_lists (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  legacy_id text check (legacy_id ~ '^[a-z0-9-]{1,64}$'),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  category text check (category in ('games', 'anime', 'projects')),
  sort_key text,
  filters jsonb not null default '{}' check (jsonb_typeof(filters) = 'object'),
  settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object'),
  primary key (user_id, id),
  unique (user_id, legacy_id)
);
alter table public.saved_lists enable row level security;

-- The primary and unique keys cover owner and catalog lookups.
create index games_title_idx on public.games (user_id, title);
create index games_status_idx on public.games (user_id, status);
create index games_platform_idx on public.games (user_id, platform);
create index games_hours_idx on public.games (user_id, hours);
create index games_created_idx on public.games (user_id, created_at desc, id);
create index games_tags_idx on public.games using gin (tags);
create index anime_title_idx on public.anime (user_id, title);
create index anime_status_idx on public.anime (user_id, status);
create index anime_progress_idx on public.anime (user_id, total, watched);
create index anime_rating_idx on public.anime (user_id, rating);
create index anime_season_idx on public.anime (user_id, year, season);
create index anime_activity_idx on public.anime (user_id, tracked_activity_at desc);
create index anime_tags_idx on public.anime using gin (tags);
create index anime_genres_idx on public.anime using gin (genres);
create index projects_title_idx on public.projects (user_id, title);
create index projects_due_idx on public.projects (user_id, archived, due_date);
create index projects_status_idx on public.projects (user_id, archived, status);
create index projects_priority_idx on public.projects (user_id, archived, priority);
create index projects_progress_idx on public.projects (user_id, archived, progress);
create index projects_activity_idx on public.projects (user_id, archived, tracked_activity_at desc);
create index projects_tags_idx on public.projects using gin (tags);
create index project_activity_time_idx on public.project_activity (user_id, project_id, occurred_at desc, position);
create index saved_lists_name_idx on public.saved_lists (user_id, category, name);

create function gamify_private.stamp_row()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := clock_timestamp();
    new.updated_at := new.created_at;
  else
    if new.id is distinct from old.id then
      raise exception 'Row IDs cannot be changed' using errcode = '23514';
    end if;
    new.created_at := old.created_at;
    new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  end if;
  return new;
end;
$$;

create function gamify_private.create_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  name text := left(btrim(coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    new.raw_user_meta_data ->> 'name', ''
  )), 100);
  avatar text := btrim(new.raw_user_meta_data ->> 'avatar_url');
begin
  if char_length(avatar) > 2048 or avatar !~* '^https?://[^[:space:]]+$' then
    avatar := null;
  end if;
  insert into public.profiles (user_id, display_name, avatar_url)
  values (new.id, name, avatar)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function gamify_private.stamp_row() from public, anon, authenticated;
revoke all on function gamify_private.create_profile() from public, anon, authenticated;

-- Keep the grants and four ownership policies identical across the exposed tables.
do $$
declare
  relation text;
begin
  foreach relation in array array['profiles', 'games', 'anime', 'projects', 'project_tasks', 'project_activity', 'saved_lists']
  loop
    execute format('revoke all on table public.%I from public, anon, authenticated', relation);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', relation);
    execute format('create policy select_own on public.%I for select to authenticated using (user_id = (select auth.uid()))', relation);
    execute format('create policy insert_own on public.%I for insert to authenticated with check (user_id = (select auth.uid()))', relation);
    execute format('create policy update_own on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', relation);
    execute format('create policy delete_own on public.%I for delete to authenticated using (user_id = (select auth.uid()))', relation);
    execute format('create trigger stamp_row before insert or update on public.%I for each row execute function gamify_private.stamp_row()', relation);
  end loop;
end;
$$;

create trigger gamify_create_profile
after insert on auth.users
for each row execute function gamify_private.create_profile();

-- Accounts already present in a Supabase project also receive a private profile.
insert into public.profiles (user_id)
select id from auth.users
on conflict (user_id) do nothing;
