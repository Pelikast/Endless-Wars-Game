-- The first tables kept the rights Supabase gives every new table: all of them, to anyone holding the
-- public key. Row-level security already refuses each write below, but it does not cover TRUNCATE, and a
-- right nobody uses is one policy away from being an opening. What the players keep: reading as before,
-- removing their own maps, their marks, sending a map report, renaming themselves (a column grant).

revoke truncate, references, trigger on public.maps, public.profiles, public.ratings, public.reports, public.runs from anon, authenticated;

-- Written by the edge functions and the database's own functions only.
revoke insert, update, delete on public.runs from anon, authenticated;
revoke insert, update on public.maps from anon, authenticated;
revoke insert, delete on public.profiles from anon, authenticated;
revoke delete on public.reports from anon, authenticated;

-- Signed-in players only.
revoke delete on public.maps from anon;
revoke insert, update, delete on public.ratings from anon;
