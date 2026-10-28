-- Long ranked replays are finished over several submit-run calls: the
-- function keeps where it stopped (next action and the game state) here.
alter table public.runs add column if not exists checkpoint jsonb;
