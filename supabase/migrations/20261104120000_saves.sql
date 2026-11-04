-- Cloud saves: each player's progress (the game in progress, mission records), one row per slot.
--
-- Who may write what (row level security):
--   * each person reads, creates and overwrites their own rows; nobody reads anyone else's;
--   * no delete: a slot is overwritten, never removed (an emptied game slot holds `{"game":null}`).
--
-- The payload is only ever read back by its owner's own client, which validates every field
-- (and replays the saved game with the engine) before using it; the table bounds what can be
-- stored: known slots, a JSON object under 4 MiB, a positive revision, a known format.
--
-- A write must carry a revision above the stored one: an older or equal one is skipped by the
-- trigger (the upsert then returns no row), and the client reconciles with what is stored. The
-- trigger also stamps `updated_at` and limits writes to 600 an hour per slot.

create table public.saves (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  slot text not null check (slot in ('game', 'records')),
  revision bigint not null check (revision between 1 and 9007199254740991),
  format smallint not null check (format between 1 and 100),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 4194304),
  updated_at timestamptz not null default now(),
  -- Rate limit: start of the current hour-long window and the writes counted in it.
  window_start timestamptz not null default now(),
  window_writes integer not null default 1,
  primary key (user_id, slot)
);

alter table public.saves enable row level security;
create policy "read your saves" on public.saves for select using (user_id = auth.uid());
create policy "create your saves" on public.saves for insert with check (user_id = auth.uid());
create policy "overwrite your saves" on public.saves for update using (user_id = auth.uid()) with check (user_id = auth.uid());
-- No delete policy, and no delete grant: saves are overwritten, never removed by a client.

revoke all on public.saves from anon, authenticated;
grant select on public.saves to authenticated;
-- The upsert the client sends (on_conflict=user_id,slot) sets every column of its body.
grant insert (user_id, slot, revision, format, data) on public.saves to authenticated;
grant update (user_id, slot, revision, format, data) on public.saves to authenticated;

create function public.check_save_write() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.window_start := now();
    new.window_writes := 1;
    return new;
  end if;
  if new.user_id <> old.user_id or new.slot <> old.slot then
    raise exception 'slot' using errcode = '42501';
  end if;
  -- Stale: another device saved a newer revision first; the client reads it and reconciles.
  if new.revision <= old.revision then return null; end if;
  if old.window_start < now() - interval '1 hour' then
    new.window_start := now();
    new.window_writes := 1;
  else
    new.window_start := old.window_start;
    new.window_writes := old.window_writes + 1;
    -- PostgREST answers a PT429 code with HTTP 429 (the client's "tooMany").
    if new.window_writes > 600 then raise exception 'tooMany' using errcode = 'PT429'; end if;
  end if;
  return new;
end $$;

create trigger save_written before insert or update on public.saves
  for each row execute function public.check_save_write();
