#!/usr/bin/env bash
# Проверки модуля показа для Gitea на настоящем Gitea в контейнере.
#
#   test/gitea/gitea.sh                       # или: npm run test:gitea
#   GITEA_VERSION=1.27.2 test/gitea/gitea.sh
#
# Сценарий запускает образ gitea/gitea (SQLite, установка без мастера, регистрация закрыта) на
# свободном порту 127.0.0.1 и ставит в него модуль так же, как README: распаковывает архив сборки
# в каталог настроек /data/gitea, дописывает раздел [markup.drakon] из архива в app.ini и
# перезапускает Gitea. Затем заводит пользователя tester и запускает test/gitea/run-tests.js с
# GITEA_URL, GITEA_USER и GITEA_PASSWORD. Контейнер удаляется при любом исходе прогона.
set -euo pipefail

version="${GITEA_VERSION:-1.27.2}"
project="$(cd "$(dirname "$0")/../.." && pwd)"
container="drakon-flowcharts-gitea-test-$$"
user="tester"
password="Tester-12345"

# Адрес 127.0.0.1 — мимо прокси из окружения
export NO_PROXY="127.0.0.1,localhost${NO_PROXY:+,$NO_PROXY}"
export no_proxy="$NO_PROXY"

port="$(node -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close() })')"
url="http://127.0.0.1:$port"

wait_for_gitea() {
    for _ in $(seq 120); do
        if curl -s -o /dev/null -f "$url/api/v1/version"; then
            return 0
        fi
        sleep 1
    done
    docker logs "$container" | tail -20
    echo "Gitea did not start at $url" >&2
    exit 1
}

cd "$project"
archive="$(node gitea/build.js | grep '\.tar\.gz$')"

trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$container" \
    -p "127.0.0.1:$port:3000" \
    -e GITEA__security__INSTALL_LOCK=true \
    -e GITEA__database__DB_TYPE=sqlite3 \
    -e GITEA__server__ROOT_URL="$url/" \
    -e GITEA__service__DISABLE_REGISTRATION=true \
    "gitea/gitea:$version" >/dev/null
wait_for_gitea

docker cp "$archive" "$container:/tmp/drakon-flowcharts-gitea.tar.gz"
docker exec -u root "$container" sh -c \
    'tar -xzf /tmp/drakon-flowcharts-gitea.tar.gz -C /data/gitea && cat /data/gitea/drakon-flowcharts/app.ini >> /data/gitea/conf/app.ini'
docker restart "$container" >/dev/null
wait_for_gitea

docker exec -u git "$container" gitea admin user create --username "$user" --password "$password" \
    --email "$user@example.com" --admin --must-change-password=false >/dev/null

echo "Gitea $version: $url"
GITEA_URL="$url" GITEA_USER="$user" GITEA_PASSWORD="$password" node test/gitea/run-tests.js
