-- Moderation by the project's owner (docs/RELEASE.md, lot 5): look at the reports, hide, restore or
-- remove a map, look at a player. `scripts/moderate.sh` calls the functions below through the
-- Supabase management API (as the database owner); no client can call them.
--
-- A report is "open" until a moderator decides on its map (hide or restore): only open reports hide a
-- map (5 of them), so a map restored by a moderator is not hidden again by the reports already judged.
-- New reports from other players can still hide it again. A player reports a map once (unique key),
-- judged or not.

alter table public.reports add column if not exists handled_at timestamptz;

create index if not exists reports_open on public.reports (map_id) where handled_at is null;

-- Only the reporter's own columns are theirs to write: a report sent as already judged would not count.
revoke insert, update on public.reports from anon, authenticated;
grant insert (map_id, user_id, reason) on public.reports to authenticated;

create or replace function public.hide_reported_map() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.reports where map_id = new.map_id and handled_at is null) >= 5 then
    update public.maps set hidden = true where id = new.map_id;
  end if;
  return null;
end $$;

-- The moderator's functions: in their own schema, which the API does not expose, and callable only by
-- the database owner (the management API), never by a client.
create schema if not exists moderation;
revoke all on schema moderation from public, anon, authenticated, service_role;

-- The author's name as the tool shows it.
create function moderation.author(p_owner uuid) returns text
language sql stable set search_path = public as $$
  select case when p_owner is null then '(deleted player)' else coalesce((select name from public.profiles where id = p_owner), '?') end
$$;

-- The maps that need a look: those with open reports (most reported first), then the hidden ones.
create function moderation.reports()
returns table (map_id uuid, name text, author text, open_reports bigint, all_reports bigint, reasons text, hidden boolean)
language sql stable set search_path = public as $$
  select m.id, m.name, moderation.author(m.owner),
    count(r.id) filter (where r.handled_at is null),
    count(r.id),
    coalesce(string_agg(distinct nullif(trim(r.reason), ''), ' | ') filter (where r.handled_at is null), ''),
    m.hidden
  from public.maps m
  left join public.reports r on r.map_id = m.id
  group by m.id
  having count(r.id) filter (where r.handled_at is null) > 0 or m.hidden
  order by 4 desc, 5 desc, m.updated_at desc;
$$;

-- One map, field by field, then each report on it.
create function moderation.map(p_map uuid)
returns table (field text, value text)
language plpgsql stable set search_path = public as $$
declare
  m public.maps;
begin
  select * into m from public.maps where id = p_map;
  if not found then raise exception 'no map %', p_map using errcode = 'P0002'; end if;
  return query values
    ('id', m.id::text),
    ('name', m.name),
    ('author', moderation.author(m.owner) || coalesce(' (' || m.owner || ')', '')),
    ('hidden', case when m.hidden then 'yes' else 'no' end),
    ('game', m.base || case when m.custom then ', custom rules' else '' end),
    ('size', m.width || 'x' || m.height || ', ' || m.players || ' armies'),
    ('version', m.version::text),
    ('published', to_char(m.created_at, 'YYYY-MM-DD HH24:MI')),
    ('updated', to_char(m.updated_at, 'YYYY-MM-DD HH24:MI')),
    ('plays', m.plays::text),
    ('marks', m.ratings || ' (score ' || round(m.score::numeric, 2) || ')'),
    ('tags', array_to_string(m.tags, ', ')),
    ('description', m.description);
  return query
    select 'report ' || row_number() over (order by r.created_at),
      to_char(r.created_at, 'YYYY-MM-DD HH24:MI') || ', ' || moderation.author(r.user_id)
        || case when r.handled_at is null then ', open' else ', handled' end
        || ': ' || coalesce(nullif(r.reason, ''), '(no reason)')
    from public.reports r where r.map_id = p_map
    order by r.created_at;
end $$;

-- Hides a map (its author still sees it) and closes its open reports: the decision is taken.
create function moderation.hide(p_map uuid)
returns table (map_id uuid, name text, hidden boolean, reports_closed integer)
language plpgsql set search_path = public as $$
declare
  closed integer;
begin
  update public.reports r set handled_at = now() where r.map_id = p_map and r.handled_at is null;
  get diagnostics closed = row_count;
  return query update public.maps m set hidden = true where m.id = p_map returning m.id, m.name, m.hidden, closed;
  if not found then raise exception 'no map %', p_map using errcode = 'P0002'; end if;
end $$;

-- Shows a map again and closes its open reports, so they do not hide it again.
create function moderation.restore(p_map uuid)
returns table (map_id uuid, name text, hidden boolean, reports_closed integer)
language plpgsql set search_path = public as $$
declare
  closed integer;
begin
  update public.reports r set handled_at = now() where r.map_id = p_map and r.handled_at is null;
  get diagnostics closed = row_count;
  return query update public.maps m set hidden = false where m.id = p_map returning m.id, m.name, m.hidden, closed;
  if not found then raise exception 'no map %', p_map using errcode = 'P0002'; end if;
end $$;

-- Removes a map that breaks the rules, with its marks, reports and leaderboards (the cascades), only
-- when the name typed is exactly the map's: a wrong id copied removes nothing.
create function moderation.remove(p_map uuid, p_name text)
returns table (removed uuid, name text)
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from public.maps m where m.id = p_map) then
    raise exception 'no map %', p_map using errcode = 'P0002';
  end if;
  return query delete from public.maps m where m.id = p_map and m.name = p_name returning m.id, m.name;
  if not found then raise exception 'the name typed is not the map''s name: nothing removed' using errcode = '22023'; end if;
end $$;

-- A player (by name, any case, or by id): their maps and the reports they sent. Names are not unique:
-- every player with that name is listed.
create function moderation.player(p_who text)
returns table (player_id uuid, player text, kind text, map_id uuid, map text, detail text, at timestamptz)
language sql stable set search_path = public as $$
  with who as (
    select p.id, p.name from public.profiles p
    where lower(p.name) = lower(trim(p_who)) or p.id::text = lower(trim(p_who))
  )
  select w.id, w.name, 'map', m.id, m.name,
    'version ' || m.version || case when m.hidden then ', hidden' else '' end
      || ', ' || (select count(*) from public.reports r where r.map_id = m.id and r.handled_at is null) || ' open reports',
    m.updated_at
  from who w join public.maps m on m.owner = w.id
  union all
  select w.id, w.name, 'report', r.map_id, m.name,
    coalesce(nullif(r.reason, ''), '(no reason)') || case when r.handled_at is null then ' (open)' else ' (handled)' end,
    r.created_at
  from who w join public.reports r on r.user_id = w.id join public.maps m on m.id = r.map_id
  order by 2, 1, 3, 7 desc;
$$;

revoke all on all functions in schema moderation from public, anon, authenticated, service_role;
