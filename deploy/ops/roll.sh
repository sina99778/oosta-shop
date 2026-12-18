#!/usr/bin/env bash
# Run from a fresh release: bash deploy/ops/roll.sh OLD_RELEASE API_IMAGE WEB_IMAGE
# Backward-compatible releases only. Never run two instances of the workers.
set -Eeuo pipefail
exec 9>/run/oosta-roll.lock
flock -n 9
base=/opt/oostaAI
old=$(readlink -f "$base/current")
new=$(pwd -P)
[[ "$old" == "$base/releases/$1" && "$new" == "$base/releases/"* && "$new" != "$old" ]]
diff -qr "$old/apps/api/prisma/migrations" apps/api/prisma/migrations
site=$(readlink -f /etc/nginx/sites-enabled/oostaai.store)
[[ "$site" == /etc/nginx/sites-available/oostaai.store ]]
nginx -t
! grep -q oosta-transition "$site" || exit 1
for part in api web; do
  test "$(docker inspect -f '{{.Image}}' oosta-$part-1)" = "$(docker image inspect -f '{{.Id}}' oosta-$part)"
  if docker inspect oosta-next-$part &>/dev/null; then exit 1; fi
done
tmp=$(mktemp -d "$base/shared/oosta-transition.XXXXXX")
echo "Transition directory $tmp"
cp -p "$site" "$tmp/original"
dc=(docker compose -p oosta -f docker-compose.prod.yml -f docker-compose.vps.yml --env-file "$base/shared/.env.production")
api=$(docker image inspect -f '{{.Id}}' "$2")
web=$(docker image inspect -f '{{.Id}}' "$3")
for part in api web; do docker tag "oosta-$part" "oosta-$part:before-$(basename "$new")"; done
# Keep previous fingerprinted chunks for tabs opened before the switch.
static=/app/apps/web/.next/static
mkdir -m 755 "$tmp/static"
for img in oosta-web "$web"; do
  id=$(docker create "$img")
  docker cp "$id:$static/." "$tmp/static/"
  docker rm "$id" >/dev/null
done
cat > "$tmp/next.yml" <<EOF
services:
  api:
    image: "$2"
  web:
    image: "$3"
EOF
next=("${dc[@]}" -f "$tmp/next.yml" run --no-deps --pull never -d)
probe(){
  local a=$1 w=$2
  curl -fsS --max-time 4 "http://127.0.0.1:$a/health/db" | grep -q connected &&
  curl -fsS --max-time 4 "http://127.0.0.1:$a/health/ready" | grep -q '"status":"ok"' &&
  curl -fsS --max-time 8 "http://127.0.0.1:$w/fa/products/chatgpt" -o "$tmp/product" &&
  grep -q '<h1' "$tmp/product" &&
  curl -fsS --max-time 8 "http://127.0.0.1:$w/fa/currency-payment" -o "$tmp/fx" &&
  grep -q 'USD' "$tmp/fx"
}
ready(){
  for n in {1..35}; do
    if probe "$@" 2>/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
stop_next(){
  for part in web api; do
    if docker inspect oosta-next-$part &>/dev/null; then
      docker stop -t 45 oosta-next-$part >/dev/null && docker rm oosta-next-$part >/dev/null
    fi
  done
}
trap stop_next EXIT
"${next[@]}" --name oosta-next-api -p 127.0.0.1:4401:4000 api node dist/standby.js
"${next[@]}" --name oosta-next-web -p 127.0.0.1:3401:3000 -v "$tmp/static:$static:ro" -e API_INTERNAL_URL=http://oosta-next-api:4000 web
ready 4401 3401
echo 'Replica ready'
docker exec oosta-next-web cat /app/apps/web/.next/BUILD_ID; echo
if [[ "${PREVIEW_ONLY:-0}" == 1 ]]; then exit 0; fi

# Generate a temporary site from the installed site, including every route-specific file.
rewrite(){
  sed -E 's@127\.0\.0\.1:3400@127.0.0.1:3401@g;s@127\.0\.0\.1:4400@127.0.0.1:4401@g' "$1"
}
for file in /etc/nginx/oosta-*.conf; do
  rewrite "$file" > "$tmp/$(basename "$file")"
done
rewrite "$tmp/original" | sed "s@include /etc/nginx/oosta-@include $tmp/oosta-@g" > "$tmp/bridge"
grep -q '127.0.0.1:3401' "$tmp/bridge"
grep -q '127.0.0.1:4401' "$tmp/bridge"
apply_site(){
  install -m 600 "$1" "$site.next" && mv -f "$site.next" "$site" && nginx -t
}
switch(){
  local master workers
  master=$(cat /run/nginx.pid) || return 1
  workers=$(pgrep -P "$master" -x nginx) || return 1
  apply_site "$1" && systemctl reload nginx || return 1
  for n in {1..60}; do
    if ! ps -p "$(echo "$workers" | paste -sd,)" -o pid= >/dev/null &&
       pgrep -P "$master" -x nginx >/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
public(){
  curl -fsS --resolve oostaai.store:443:127.0.0.1 --max-time 10 https://oostaai.store/fa/products/chatgpt -o "$tmp/live" &&
  grep -q '<h1' "$tmp/live" &&
  curl -fsS --resolve oostaai.store:443:127.0.0.1 --max-time 8 https://oostaai.store/api/health -o "$tmp/health" &&
  grep -q '"status":"ok"' "$tmp/health"
}
replace_primary(){
  "${dc[@]}" up -d --no-deps --no-build --force-recreate api </dev/null &&
  "${dc[@]}" up --no-start --no-deps --no-build --force-recreate web </dev/null &&
  docker cp "$tmp/static/." "oosta-web-1:$static/" &&
  docker start oosta-web-1 >/dev/null &&
  ready 4400 3400
}

# From here on never tear down a replica unless the primary is serving again.
cmp "$site" "$tmp/original"
build=$(docker exec oosta-next-web cat "$static/../BUILD_ID")
trap - EXIT
if ! switch "$tmp/bridge" || ! public || ! grep -Fq -- "$build" "$tmp/live"; then
  switch "$tmp/original" && public && stop_next
  exit 1
fi
echo "Serving verified replica"
docker tag "$api" oosta-api
docker tag "$web" oosta-web
if ! replace_primary || ! grep -Fq -- "$build" "$tmp/product"; then
  echo "Restoring primary while traffic stays on replica" >&2
  for part in api web; do docker tag "oosta-$part:before-$(basename "$new")" "oosta-$part"; done
  cd "$old"
  replace_primary
  switch "$tmp/original"
  public
  stop_next
  exit 1
fi
if ! switch "$tmp/original" || ! public || ! grep -Fq -- "$build" "$tmp/live"; then
  switch "$tmp/bridge"
  echo "Replica retained for investigation" >&2
  exit 1
fi
ln -s "$new" "$base/current.next"
mv -Tf "$base/current.next" "$base/current"
stop_next
echo "Primary ready $build"
