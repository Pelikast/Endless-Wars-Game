-- Ranked games record the computer player's revision (AI_REVISION of packages/ai) they are
-- played against, so the submit-run function replays each one with its own computer: runs
-- started before this column existed were played against revision 0 (Dual Strike's AI at every
-- level); from revision 1 the Normal level of AW1 and AW2 maps plays the GBA games' own AI.
-- Clients send their revision to start_run; older clients send none and get 0.
alter table public.runs add column if not exists ai_revision smallint not null default 0 check (ai_revision between 0 and 100);

-- The function gains a parameter (with a default, so a call with two arguments still works) and
-- returns the revision: its signature changes, so the old one is replaced.
drop function public.start_run(uuid, text);
create function public.start_run(p_map uuid, p_level text, p_ai_revision smallint default 0)
returns table (run_id uuid, map_id uuid, version integer, seed integer, level text, ai_revision smallint)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  v integer;
  r public.runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  select m.version into v from public.maps m where m.id = p_map and not m.hidden;
  if v is null then raise exception 'notFound' using errcode = 'P0002'; end if;
  if (select count(*) from public.runs x where x.user_id = me and x.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'tooMany' using errcode = '54000';
  end if;
  insert into public.runs (map_id, map_version, user_id, level, seed, ai_revision)
    values (p_map, v, me, p_level, (floor(random() * 2147483647))::integer, coalesce(p_ai_revision, 0))
    returning * into r;
  return query select r.id, r.map_id, r.map_version, r.seed, r.level, r.ai_revision;
end $$;

revoke execute on function public.start_run(uuid, text, smallint) from anon, public;
grant execute on function public.start_run(uuid, text, smallint) to authenticated;
