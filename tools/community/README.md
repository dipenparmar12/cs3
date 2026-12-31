# Community source ratings: owner setup

**Done on 2026-12-27** for this repository: the project runs and both variables are set. The steps stay here for a new project or an update of the schema.

The app side is built (issue #38, `desktop/electron/cs3/community/`). Without the two values below a build keeps every rating on the viewer's computer, and the Settings switches say so. About ten minutes, once.

## 1. Create the Supabase project

1. https://supabase.com/dashboard → **New project**. Free plan. Name it e.g. `cs3-community`. Pick the region closest to most viewers. Save the database password in your password manager (the app never needs it).
2. The free plan allows two active projects; paused ones don't count. A project with no API calls for 7 days is paused; the app calls it every few hours while anyone shares or uses ratings, so it stays awake once released.

## 2. Create the tables and functions

1. Dashboard → **SQL Editor** → New query.
2. Paste the whole of [`supabase/schema.sql`](supabase/schema.sql) → **Run**. It is safe to run again after an update. Supabase warns about "destructive operations": the script replaces its own view, no table.
3. Dashboard → **Database → Extensions**: make sure `pg_cron` is on (the script tries to enable it). If you had to switch it on by hand, run `schema.sql` once more so it schedules the daily refresh.

Check: **Table Editor** → schema `community` shows `daily` and `batches` (empty).

## 3. Give the build the URL and key

Dashboard → **Project Settings → API keys**: copy the **publishable** key (`sb_publishable_…`; the legacy `anon` key also works). Never use the `service_role`/secret key: it bypasses every rule. Project URL is `https://<ref>.supabase.co`.

Both are compiled into the app and are safe to publish: the key can only call `submit_feedback` and `get_provider_ratings`.

```powershell
gh variable set CS3_COMMUNITY_URL --repo dipenparmar12/cs3 --body "https://<ref>.supabase.co"
gh variable set CS3_COMMUNITY_KEY --repo dipenparmar12/cs3 --body "sb_publishable_..."
```

For a local build: set the same two environment variables before `bun run build` / `bun run dev`.

## 4. See what arrives

- Raw rows: Table Editor → `community.daily`.
- Per-provider report: SQL Editor → `select * from community.provider_report order by installs desc;`
- The view refreshes daily at 00:20 UTC; to refresh now: `refresh materialized view community.provider_ratings;`

## Checking the schema without Supabase

`bash tools/community/supabase/verify.sh` runs `schema.sql` on a throwaway local PostgreSQL 15+ as Supabase's `anon` role and checks validation, caps, idempotency and that raw rows can't be read.
