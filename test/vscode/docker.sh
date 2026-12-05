#!/usr/bin/env bash
# Проверка расширения в настоящем VS Code внутри контейнера — для машин без графических
# библиотек (GTK, NSS), где VS Code не запускается.
#
#   test/vscode/docker.sh                      # последняя версия VS Code
#   VSCODE_VERSION=1.75.0 test/vscode/docker.sh
#   test/vscode/docker.sh screenshots          # снимки для README (test/vscode/screenshots.js)
#
# Первый запуск собирает локальный образ drakon-flowcharts-vscode-test (ubuntu:24.04, библиотеки
# VS Code, Xvfb); дальше образ берётся из кэша Docker. Проект и Node этой машины подключаются
# в контейнер; тест работает от текущего пользователя, поэтому .vscode-test/ в проекте
# остаётся его. Прокси (HTTP_PROXY, HTTPS_PROXY, NO_PROXY) передаётся в контейнер.
set -euo pipefail

image="drakon-flowcharts-vscode-test"
case "${1:-test}" in
    test) script="test/vscode/run.js" ;;
    screenshots) script="test/vscode/screenshots.js" ;;
    *) echo "usage: $0 [test|screenshots]" >&2; exit 2 ;;
esac
project="$(cd "$(dirname "$0")/../.." && pwd)"
node_bin="$(command -v node)"
node_root="$(cd "$(dirname "$node_bin")/.." && pwd)"

docker build -q -t "$image" \
    --build-arg HTTP_PROXY --build-arg HTTPS_PROXY --build-arg NO_PROXY \
    - >/dev/null <<'EOF'
FROM ubuntu:24.04
ARG HTTP_PROXY
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get -o Acquire::http::Proxy="${HTTP_PROXY:-}" update -qq \
 && apt-get -o Acquire::http::Proxy="${HTTP_PROXY:-}" -o Dpkg::Options::=--force-unsafe-io \
      install -y -qq --no-install-recommends \
      ca-certificates xvfb xauth libgtk-3-0t64 libnss3 libxss1 libasound2t64 libgbm1 \
      libxkbfile1 libsecret-1-0 libdrm2 libx11-xcb1 libxshmfence1 \
 && rm -rf /var/lib/apt/lists/*
EOF

# Xvfb запускается без xvfb-run: xvfb-run ждёт от Xvfb сигнала готовности, и в контейнере
# сигнал может прийти раньше, чем оболочка начнёт его ждать, — тогда прогон висит без конца.
# Готовность Xvfb определяется по появлению его сокета. --init ставит первым процессом
# контейнера init Docker: он передаёт сигналы и забирает завершившиеся процессы. Прогон
# ограничен 10 минутами (вместе со скачиванием VS Code при первом запуске). Окну VS Code с
# несколькими веб-панелями мало /dev/shm по умолчанию (64 МБ): страница окна падает
# («Page crashed»), поэтому --shm-size.
exec docker run --rm --init \
    --shm-size=1g \
    --user "$(id -u):$(id -g)" \
    -e HOME=/tmp \
    -e HTTP_PROXY -e HTTPS_PROXY -e NO_PROXY -e http_proxy -e https_proxy -e no_proxy \
    -e VSCODE_VERSION -e VSCODE_NO_SANDBOX=1 \
    -v "$project:/work" \
    -v "$node_root:/opt/node:ro" \
    -w /work \
    -e SCRIPT="$script" \
    "$image" \
    bash -c '
        Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp >/tmp/xvfb.log 2>&1 &
        for _ in $(seq 100); do [ -S /tmp/.X11-unix/X99 ] && break; sleep 0.1; done
        if [ ! -S /tmp/.X11-unix/X99 ]; then cat /tmp/xvfb.log; echo "Xvfb did not start" >&2; exit 1; fi
        export DISPLAY=:99 PATH=/opt/node/bin:$PATH
        timeout 600 node "$SCRIPT"'
