-- A limit on map publication (docs/RELEASE.md, lot 5): one account could publish without end.
--
-- Each publication (a new map, or a new version of one) is logged in `map_publications`, whatever
-- becomes of the map afterwards: publishing then removing a map still counts, which the old count of
-- recently updated maps (in the `publish-map` function) missed, as it missed many versions of one map.
--
-- The limits live in `publish_refusal` only. The `publish-map` edge function asks it before running
-- the engine's checks (they cost far more than the count), and the trigger on `maps` asks it again on
-- the write itself, so no writer goes past it; both answer with the reason the client shows.
--
-- Who may read or write the log: nobody but the service role and the trigger (no policy, no grant).

create table public.map_publications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- No foreign key: a removed map's publication still counts.
  map_id uuid not null,
  -- true: a new map; false: a new version of an existing one.
  new_map boolean not null,
  created_at timestamptz not null default now()
);

create index map_publications_user on public.map_publications (user_id, created_at desc);

alter table public.map_publications enable row level security;
revoke all on public.map_publications from anon, authenticated;

-- Why a publication is refused now (the reason the client shows), or null when it is allowed.
-- New maps and new versions are counted apart: improving one's map should not use up the right to
-- publish another. The day limit is named first: it is the longer wait.
create function public.publish_refusal(p_owner uuid, p_new boolean) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  -- The limits: 5 new maps an hour and 15 a day; 10 new versions an hour and 30 a day.
  per_hour constant integer := case when p_new then 5 else 10 end;
  per_day constant integer := case when p_new then 15 else 30 end;
  last_hour bigint;
  last_day bigint;
begin
  select count(*) filter (where p.created_at > now() - interval '1 hour'), count(*) into last_hour, last_day
  from public.map_publications p
  where p.user_id = p_owner and p.new_map = p_new and p.created_at > now() - interval '1 day';
  if last_day >= per_day then return 'publishDay'; end if;
  if last_hour >= per_hour then return 'publishHour'; end if;
  return null;
end $$;

revoke execute on function public.publish_refusal(uuid, boolean) from public, anon, authenticated;
grant execute on function public.publish_refusal(uuid, boolean) to service_role;

-- Logs a publication, refused past the limits. PostgREST answers PT429 with HTTP 429; the message is
-- the reason the client shows. Rows older than a day no longer count anything and are dropped.
create function public.log_map_publication() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  refusal text;
begin
  -- An authorless map (its author deleted their account) gets no new version: nothing to count.
  if new.owner is null then return new; end if;
  refusal := public.publish_refusal(new.owner, tg_op = 'INSERT');
  if refusal is not null then raise exception '%', refusal using errcode = 'PT429'; end if;
  delete from public.map_publications where user_id = new.owner and created_at < now() - interval '1 day';
  insert into public.map_publications (user_id, map_id, new_map) values (new.owner, new.id, tg_op = 'INSERT');
  return new;
end $$;

-- A new version is the only update that is a publication (marks, plays and moderation change other columns).
create trigger map_published before insert on public.maps
  for each row execute function public.log_map_publication();
create trigger map_version_published before update of version on public.maps
  for each row when (new.version is distinct from old.version) execute function public.log_map_publication();
