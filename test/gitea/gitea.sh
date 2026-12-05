#!/usr/bin/env bash
# Проверки модуля показа для Gitea на настоящем Gitea в контейнере.
#
#   test/gitea/gitea.sh                       # или: npm run test:gitea
#   GITEA_VERSION=1.27.2 test/gitea/gitea.sh
#   GITEA_VERSION=28.4.0-rootless test/gitea/gitea.sh
#   TEST_BROWSERS="chromium firefox" test/gitea/gitea.sh
#
# Сценарий запускает образ gitea/gitea:$GITEA_VERSION (SQLite, установка без мастера, регистрация
# закрыта) на свободном порту 127.0.0.1 и ставит в него модуль так же, как README:
# - обычный образ: архив сборки распаковывается в каталог настроек /data/gitea, раздел
#   [markup.drakon] из архива дописывается в app.ini;
# - образ rootless (тег с -rootless, его ставит приложение Gitea в TrueNAS): каталог настроек —
#   /var/lib/gitea/custom, раздел задают переменные окружения GITEA__markup_0X2E_drakon__*, как
#   поле Additional Environment Variables приложения TrueNAS;
# затем Gitea перезапускается. Затем заводит пользователя tester и запускает test/gitea/run-tests.js с
# GITEA_URL, GITEA_USER и GITEA_PASSWORD в каждом браузере из TEST_BROWSERS (по умолчанию
# chromium). Firefox из кэша playwright требует системных библиотек GTK, которых может не быть,
# поэтому для него сценарий запускает сервер playwright в образе mcr.microsoft.com/playwright той
# же версии, что playwright-core, с сетью хоста, и передаёт его адрес в PLAYWRIGHT_WS; заданный
# PLAYWRIGHT_WS Firefox получает как есть. Контейнеры удаляются при любом исходе прогона.
set -euo pipefail

version="${GITEA_VERSION:-28.4.0}"
if [[ "$version" == *-rootless ]]; then
    custom="/var/lib/gitea/custom"
else
    custom="/data/gitea"
fi
render_command="$custom/drakon-flowcharts/drakon-gitea-render"
project="$(cd "$(dirname "$0")/../.." && pwd)"
container="drakon-flowcharts-gitea-test-$$"
playwright_container="drakon-flowcharts-playwright-$$"
browsers="${TEST_BROWSERS:-chromium}"
user="tester"
password="Tester-12345"

# Адрес 127.0.0.1 — мимо прокси из окружения
export NO_PROXY="127.0.0.1,localhost${NO_PROXY:+,$NO_PROXY}"
export no_proxy="$NO_PROXY"

free_port() {
    node -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close() })'
}
port="$(free_port)"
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

markup_env=()
if [[ "$version" == *-rootless ]]; then
    markup_env=(
        -e GITEA__markup_0X2E_drakon__ENABLED=true
        -e GITEA__markup_0X2E_drakon__FILE_EXTENSIONS=.drakon
        -e GITEA__markup_0X2E_drakon__RENDER_COMMAND="$render_command"
        -e GITEA__markup_0X2E_drakon__IS_INPUT_FILE=false
        -e GITEA__markup_0X2E_drakon__RENDER_CONTENT_MODE=iframe
    )
fi

trap 'docker rm -f "$container" "$playwright_container" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$container" \
    -p "127.0.0.1:$port:3000" \
    -e GITEA__security__INSTALL_LOCK=true \
    -e GITEA__database__DB_TYPE=sqlite3 \
    -e GITEA__server__ROOT_URL="$url/" \
    -e GITEA__service__DISABLE_REGISTRATION=true \
    "${markup_env[@]}" \
    "gitea/gitea:$version" >/dev/null
wait_for_gitea

docker cp "$archive" "$container:/tmp/drakon-flowcharts-gitea.tar.gz"
docker exec -u root "$container" tar -xzf /tmp/drakon-flowcharts-gitea.tar.gz -C "$custom"
if [[ "$version" != *-rootless ]]; then
    docker exec -u root "$container" sh -c "cat $custom/drakon-flowcharts/app.ini >> $custom/conf/app.ini"
fi
docker restart "$container" >/dev/null
wait_for_gitea

# gitea admin не запускается от root; в образе rootless пользователь по умолчанию — git
docker exec -u git "$container" gitea admin user create --username "$user" --password "$password" \
    --email "$user@example.com" --admin --must-change-password=false >/dev/null

# Сервер playwright с Firefox в контейнере; playwright-core из node_modules — тот же, что у проверок
start_firefox_server() {
    local pw_version pw_port
    pw_version="$(node -p 'require("playwright-core/package.json").version')"
    pw_port="$(free_port)"
    docker run -d --rm --init --name "$playwright_container" --network host \
        -v "$project/node_modules/playwright-core:/playwright-core:ro" \
        "mcr.microsoft.com/playwright:v$pw_version-noble" \
        node /playwright-core/cli.js run-server --host 127.0.0.1 --port "$pw_port" >/dev/null
    for _ in $(seq 60); do
        if docker logs "$playwright_container" 2>&1 | grep -q "Listening on"; then
            echo "ws://127.0.0.1:$pw_port/"
            return 0
        fi
        sleep 1
    done
    docker logs "$playwright_container" | tail -20 >&2
    echo "Playwright server did not start" >&2
    exit 1
}

echo "Gitea $version: $url"
status=0
for browser in $browsers; do
    ws=""
    if [ "$browser" = firefox ]; then
        ws="${PLAYWRIGHT_WS:-}"
        if [ -z "$ws" ]; then
            ws="$(start_firefox_server)"
        fi
    fi
    TEST_BROWSER="$browser" PLAYWRIGHT_WS="$ws" GITEA_URL="$url" GITEA_USER="$user" GITEA_PASSWORD="$password" \
        node test/gitea/run-tests.js || status=1
done
exit "$status"
