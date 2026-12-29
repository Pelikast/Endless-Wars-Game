# Security

Endless Wars has an online service (accounts by e-mail code, published maps, ranked scores, cloud
saves). If you find a way to read or change another player's data, to forge a ranked score, to bypass
the server's checks or its limits, or any other vulnerability:

- **Do not open a public issue.**
- Write to **endlesswars.thegame@gmail.com** with what you found and how to reproduce it, or use
  GitHub's private vulnerability reporting on this repository if it is enabled.
- Please do not test against other players' accounts or data, and do not degrade the service.

Only the latest version, the one served at https://endless-wars.netlify.app, is supported: fixes are not
brought back to earlier versions.

You will get an answer as soon as the maintainer can; this is a hobby project with no bounty.

The Supabase URL and `anon` key in `apps/web/.env.production` are public by design: the database is
protected by row-level security and by the checks of the edge functions, not by that key.
