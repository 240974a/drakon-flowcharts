#!/bin/sh
# Программа показа файлов .drakon для Gitea: внешний модуль показа (раздел [markup.drakon] в
# app.ini, RENDER_CONTENT_MODE = iframe).
#
#   drakon-gitea-render [адрес файлов страницы]
#
# Gitea передаёт текст файла на стандартный ввод. Программа выводит страницу просмотра схемы:
# разметку веб-панели и текст файла внутри <textarea id="drakon-gitea-document">. В тексте символы
# &, < и > заменены ссылками &amp;, &lt; и &gt;: текст не может закрыть <textarea>, а браузер
# возвращает его без изменений. Сценарии и стили страницы лежат в
# $GITEA_CUSTOM/public/assets/drakon-flowcharts/, Gitea отдаёт их по адресу
# <подкаталог ROOT_URL>/assets/drakon-flowcharts. Этот адрес — аргумент программы; по умолчанию
# /assets/drakon-flowcharts, для Gitea без подкаталога в ROOT_URL.
#
# Нужны только sh и sed. Файл собирает gitea/build.js из gitea/render.sh: строки
# @PAGE_START@ и @PAGE_END@ заменяются разметкой страницы до текста файла и после него.
set -eu

assets=${1:-/assets/drakon-flowcharts}
# Адрес подставляется в разметку и в выражение sed: только символы адреса без кавычек, пробелов,
# &, | и обратной косой черты
case $assets in
    "" | *[!A-Za-z0-9/._~:%-]*)
        echo "drakon-gitea-render: invalid assets URL: $assets" >&2
        exit 2
        ;;
esac
assets=${assets%/}

page() {
    sed "s|@ASSETS@|$assets|g"
}

page <<'DRAKON_PAGE_START'
@PAGE_START@
DRAKON_PAGE_START
LC_ALL=C sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
page <<'DRAKON_PAGE_END'
@PAGE_END@
DRAKON_PAGE_END
