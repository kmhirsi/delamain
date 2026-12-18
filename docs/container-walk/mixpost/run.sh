#!/bin/bash
set -euo pipefail
HOST_RECIPE="$(cd "$(dirname "$0")" && pwd)"
W=~/walk/mixpost
SHA=b2d8b5dfa08bc754d05ecd4deffce64fc39859b1
NET=mixnet
WALK_EMAIL=walk@walk.test
WALK_PASSWORD="walk-$(head -c 9 /dev/urandom | base64 | tr -d /+=)"
mkdir -p "$W/out"
T0=$(date +%s)
stamp() { echo "$1 $(( $(date +%s) - T0 ))" >> "$W/out/times.txt"; echo "== $1 at $(( $(date +%s) - T0 ))s"; }
: > "$W/out/times.txt"
docker run --rm -v "$W/out:/o" walk-mixpost-walker rm -rf /o/changes.json /o/walk-done /o/walker /o/stats.jsonl /o/conns.txt /o/cov 2>/dev/null || true

if [ ! -d "$W/src/.git" ]; then git clone -q https://github.com/inovector/MixpostApp.git "$W/src"; fi
git -C "$W/src" checkout -q "$SHA"
cp "$HOST_RECIPE/Dockerfile" "$HOST_RECIPE/Dockerfile.walker" "$W/"
mkdir -p "$W/walk" && cp "$HOST_RECIPE"/walk/* "$W/walk/"
stamp clone

cd "$W"
docker build -q -t walk-mixpost-app -f Dockerfile . > out/build-app.txt 2>&1 || { tail -50 out/build-app.txt; exit 1; }
stamp build-app
docker build -q -t walk-mixpost-walker -f Dockerfile.walker . > out/build-walker.txt 2>&1 || { tail -50 out/build-walker.txt; exit 1; }
stamp build-walker
docker pull -q mysql:8.4 >/dev/null && docker pull -q redis:7-alpine >/dev/null
stamp pull

docker rm -f walk-mysql walk-redis walk-app walk-walker >/dev/null 2>&1 || true
docker network rm "$NET" >/dev/null 2>&1 || true
docker network create --internal "$NET" >/dev/null
docker run -d --name walk-mysql --network "$NET" --network-alias mysql -e MYSQL_ROOT_PASSWORD=walk -e MYSQL_DATABASE=mixpost_db mysql:8.4 >/dev/null
docker run -d --name walk-redis --network "$NET" --network-alias redis redis:7-alpine >/dev/null
for i in $(seq 1 90); do docker exec walk-mysql mysqladmin ping -uroot -pwalk --silent >/dev/null 2>&1 && break; sleep 2; done
sleep 5
stamp services-up

docker run -d --name walk-app --network "$NET" --network-alias mixpost-web walk-mixpost-app >/dev/null
docker exec -e WALK_EMAIL="$WALK_EMAIL" -e WALK_PASSWORD="$WALK_PASSWORD" walk-app sh /opt/walk/setup.sh > out/setup.txt 2>&1 || { tail -40 out/setup.txt; }
stamp seeded
docker restart walk-app >/dev/null
for i in $(seq 1 30); do docker exec walk-app php -r 'exit(@file_get_contents("http://127.0.0.1:8000/up")===false?1:0);' && break; sleep 1; done
docker exec walk-app php -r 'exit(@file_get_contents("http://127.0.0.1:8000/up")===false?1:0);' || { echo "app not up"; docker logs walk-app 2>&1 | tail -20; exit 1; }
stamp app-up

( while docker inspect walk-walker >/dev/null 2>&1 || [ ! -f out/walk-done ]; do
    docker stats --no-stream --format '{{json .}}' walk-app walk-mysql walk-redis >> out/stats.jsonl 2>/dev/null || true
    docker exec walk-app ss -tnH state established >> out/conns.txt 2>/dev/null || true
    [ -f out/walk-done ] && break; sleep 2; done ) &
SAMPLER=$!
docker exec walk-app sh -c 'rm -f /cov/1*.json' || true
mkdir -p out/walker
docker run --name walk-walker --network "$NET" --ipc=host -e WALK_EMAIL="$WALK_EMAIL" -e WALK_PASSWORD="$WALK_PASSWORD" -v "$W/out/walker:/out" walk-mixpost-walker > out/walker.txt 2>&1 || true
touch out/walk-done
wait $SAMPLER || true
stamp walked
docker rm walk-walker >/dev/null 2>&1 || true

rm -rf out/cov && docker cp walk-app:/cov out/cov
docker cp walk-app:/opt/walk/changes.json out/changes.json || echo "[]" > out/changes.json
docker exec walk-app sh -c 'cd /app && git ls-files 2>/dev/null | wc -l; find app routes config database resources -name "*.php" | wc -l' > out/php-files.txt 2>&1 || true
docker exec walk-app sh -c 'find /app/vendor/inovector/mixpost/src -name "*.php" | wc -l' >> out/php-files.txt 2>&1 || true
docker logs walk-app > out/app-log.txt 2>&1 || true
docker exec walk-app sh -c 'tail -200 /app/storage/logs/laravel.log' > out/laravel-log.txt 2>&1 || true
docker image ls --format '{{.Repository}}:{{.Tag}} {{.Size}}' | grep -E 'walk-mixpost|mysql:8.4|redis:7' > out/images.txt
docker exec walk-app sh -c 'getent hosts github.com || echo "no egress: dns failed"; php -r "echo @file_get_contents(\"https://example.com\")===false?\"no egress: http failed\n\":\"EGRESS OPEN\n\";"' > out/egress.txt 2>&1 || true
stamp collected
cat out/walker.txt | tail -3
