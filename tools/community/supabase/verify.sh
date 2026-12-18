#!/usr/bin/env bash
# Checks schema.sql against a throwaway local PostgreSQL, playing the part of
# Supabase's `anon` role (the publishable key). Needs PostgreSQL 15+ binaries
# (initdb, pg_ctl, psql). Creates nothing outside a temp directory.
#
#   bash tools/community/supabase/verify.sh
#
# When run as root it re-runs itself as the `postgres` user, because initdb
# refuses root.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
if [ "$(id -u)" = "0" ]; then
  copy="$(mktemp -d)"
  cp "$here/schema.sql" "$here/verify.sh" "$copy/"
  chown -R postgres "$copy"
  exec su postgres -s /bin/bash -c "bash '$copy/verify.sh'"
fi

bin="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
[ -x "$bin/initdb" ] || { echo "initdb not found; set PG_BIN" >&2; exit 2; }

work="$(mktemp -d)"
trap '"$bin/pg_ctl" -D "$work/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
"$bin/initdb" -D "$work/data" -U postgres --locale=C.UTF-8 --encoding=UTF8 >/dev/null
"$bin/pg_ctl" -D "$work/data" -o "-k $work -c listen_addresses=''" -l "$work/log" -w start >/dev/null

psql_() { PGOPTIONS="-c client_min_messages=warning" psql -h "$work" -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

# Supabase's API roles, as far as these checks need them.
psql_ -c "create role anon nologin; create role authenticated nologin; grant usage on schema public to anon, authenticated;"

psql_ -f "$here/schema.sql" >/dev/null
psql_ -f "$here/schema.sql" >/dev/null   # the script must be safe to run twice
echo "ok - schema applies, and applies again"

day="$(date -u +%F)"
a="11111111-1111-4111-8111-111111111111"
b="22222222-2222-4222-8222-222222222222"
c="33333333-3333-4333-8333-333333333333"

batch() { # id install rows-json
  printf '{"schema":1,"id":"%s","install":"%s","appVersion":"1.2.3","platform":"win32","rows":%s}' "$1" "$2" "$3"
}
submit() { psql_ -At -c "set role anon; select public.submit_feedback('$1'::jsonb);"; }
expect() { # name expected actual
  if [ "$2" = "$3" ]; then echo "ok - $1"; else echo "not ok - $1: expected [$2], got [$3]" >&2; exit 1; fi
}
expect_error() { # name sql
  if psql_ -c "set role anon; $2" >/dev/null 2>&1; then echo "not ok - $1: no error" >&2; exit 1; fi
  echo "ok - $1"
}

expect_error "anon cannot read the daily table" "select * from community.daily"
expect_error "anon cannot read the batches table" "select * from community.batches"
expect_error "anon cannot read the developer report" "select * from community.provider_report"
expect_error "anon cannot insert directly" "insert into community.daily (day, install, provider, signal, count) values (current_date, '$a', 'X', 'up', 1)"
expect_error "anon cannot refresh the aggregate" "refresh materialized view community.provider_ratings"

rows='[{"day":"'$day'","provider":"HiAnime","extension":"HiAnimeProvider","repository":"raw.githubusercontent.com/x/y/builds/repo","signal":"up","count":5,"title":"Some Film"},
       {"day":"'$day'","provider":"HiAnime","signal":"search_success","count":3},
       {"day":"'$day'","provider":"HiAnime","signal":"made_up","count":3},
       {"day":"'$day'","provider":"<script>","signal":"search_success","count":3},
       {"day":"2001-01-01","provider":"HiAnime","signal":"search_success","count":3},
       {"day":"'$day'","provider":"HiAnime","signal":"up","reason":"advert","count":1}]'
id1="aaaaaaaa-0000-4000-8000-000000000001"
expect "valid batch accepted" "accepted" "$(submit "$(batch "$id1" "$a" "$rows")")"
expect "same batch id is a duplicate" "duplicate" "$(submit "$(batch "$id1" "$a" "$rows")")"
expect "only the two valid rows were stored" "2" "$(psql_ -At -c "select count(*) from community.daily")"
expect "a vote counts once per install and day" "1" "$(psql_ -At -c "select count from community.daily where signal = 'up'")"
expect "nothing but the known fields is stored" "f" "$(psql_ -At -c "select exists (select 1 from community.daily d where row_to_json(d)::text like '%Some Film%')")"

id2="aaaaaaaa-0000-4000-8000-000000000002"
again='[{"day":"'$day'","provider":"HiAnime","extension":"HiAnimeProvider","repository":"raw.githubusercontent.com/x/y/builds/repo","signal":"up","count":1},{"day":"'$day'","provider":"HiAnime","signal":"search_success","count":4}]'
submit "$(batch "$id2" "$a" "$again")" >/dev/null
expect "repeat vote stays at one" "1" "$(psql_ -At -c "select count from community.daily where signal = 'up'")"
expect "measured counts add up" "7" "$(psql_ -At -c "select count from community.daily where signal = 'search_success'")"

down='[{"day":"'$day'","provider":"HiAnime","extension":"HiAnimeProvider","signal":"down","reason":"wrong_title","count":1}]'
submit "$(batch "bbbbbbbb-0000-4000-8000-000000000001" "$b" "$down")" >/dev/null
submit "$(batch "cccccccc-0000-4000-8000-000000000001" "$c" "$down")" >/dev/null
unicode='[{"day":"'$day'","provider":"Película Latino","signal":"engaged","count":2}]'
submit "$(batch "cccccccc-0000-4000-8000-000000000002" "$c" "$unicode")" >/dev/null
expect "non-ASCII provider names are kept" "1" "$(psql_ -At -c "select count(*) from community.daily where provider = 'Película Latino'")"

expect_error "unknown schema version is refused" "select public.submit_feedback('{\"schema\":2,\"id\":\"$id1\",\"install\":\"$a\",\"appVersion\":\"1\",\"platform\":\"win32\",\"rows\":[]}')"
expect_error "empty batch is refused" "select public.submit_feedback('$(batch "dddddddd-0000-4000-8000-000000000001" "$a" "[]")')"
expect_error "bad platform is refused" "select public.submit_feedback('{\"schema\":1,\"id\":\"dddddddd-0000-4000-8000-000000000002\",\"install\":\"$a\",\"appVersion\":\"1\",\"platform\":\"amiga\",\"rows\":$down}')"

expect_error "anon sees nothing new before a refresh" "select 1/(jsonb_array_length(public.get_provider_ratings() -> 'providers'))"
psql_ -c "refresh materialized view concurrently community.provider_ratings"
ratings="$(psql_ -At -c "set role anon; select public.get_provider_ratings()")"
hi="$(psql_ -At -c "select p from jsonb_array_elements('$ratings'::jsonb -> 'providers') p where p ->> 'extension' = 'HiAnimeProvider'")"
expect "three installs rated the provider" "3" "$(jq -r .installs <<<"$hi")"
expect "one install up" "1" "$(jq -r .up <<<"$hi")"
expect "two installs down" "2" "$(jq -r .down <<<"$hi")"
expect "reasons count installs" "2" "$(jq -r .reasons.wrong_title <<<"$hi")"
expect "repository is carried" "raw.githubusercontent.com/x/y/builds/repo" "$(jq -r .repository <<<"$hi")"
expect "window is 90 days" "90" "$(jq -r .windowDays <<<"$ratings")"
expect "stages are shaped for the app" "0" "$(jq -r .stages.playback.failure <<<"$hi")"
expect "unicode provider in the snapshot" "2" "$(jq -r '.providers[] | select(.provider == "Película Latino") | .engaged' <<<"$ratings")"

for i in $(seq 1 48); do
  submit "$(batch "$(printf 'eeeeeeee-0000-4000-8000-%012d' "$i")" "$b" "$down")" >/dev/null 2>&1 || true
done
expect_error "an install is capped at 48 batches a day" "select public.submit_feedback('$(batch "ffffffff-0000-4000-8000-000000000001" "$b" "$down")')"
expect "a retry after the cap still reads as a duplicate" "duplicate" "$(submit "$(batch "eeeeeeee-0000-4000-8000-000000000001" "$b" "$down")")"

echo "all checks passed"
