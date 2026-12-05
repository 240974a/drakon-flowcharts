#!/usr/bin/env bash
# Запуск тестовой страницы: статический сервер на 127.0.0.1.
# Через http страница сама открывает образец samples/ru/atm-withdrawal.drakon;
# другой файл проекта — параметром ?file=, путь относительно test-page/.
#
#   ./serve.sh [порт]        # по умолчанию 8765
#   http://127.0.0.1:8765/test-page/
#   http://127.0.0.1:8765/test-page/?file=../samples/<язык>/<имя>.drakon
#
# С другой машины — через проброс порта ssh: ssh -L 8765:127.0.0.1:8765 <машина>
set -euo pipefail
port="${1:-8765}"
cd "$(dirname "$0")"
echo "http://127.0.0.1:${port}/test-page/"
exec python3 -m http.server "${port}" --bind 127.0.0.1
