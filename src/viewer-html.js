// Разметка веб-панели схемы ДРАКОН: просмотр и правка.
//
// Модуль не зависит от vscode: тест собирает ту же разметку с адресами ресурсов обычного
// http-сервера и проверяет её в браузере вместе с политикой безопасности (CSP). Сборки
// расширения для браузера (browser/build.js) и модуля показа для Gitea (gitea/build.js) получают
// из него страницу просмотра со своими стилями и сценарием, который подменяет API веб-панели
// VS Code.
"use strict"

const crypto = require("crypto")

// Файлы, которые загружает веб-панель; пути — от корня расширения
const styles = ["shared/drakon-host.css", "webview/viewer.css"]
const scripts = [
    "vendor/drakonwidget/drakonwidget.js",
    "vendor/drakonwidget/simplewidgets.js",
    "shared/drakon-common.js",
    "shared/drakon-model.js",
    "webview/color-themes.js",
    "webview/drakon-text.js",
    "webview/viewer.js"
]
const imagesDir = "vendor/drakonwidget/images"

// Каталоги расширения, из которых веб-панели разрешено читать файлы
const resourceRoots = ["vendor", "shared", "webview"]

function createNonce() {
    return crypto.randomBytes(16).toString("base64")
}

function escapeAttr(value) {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
}

/**
 * @param {object} params
 * @param {(path: string) => string} params.resource адрес файла расширения внутри веб-панели
 * @param {string} params.cspSource источник ресурсов веб-панели (webview.cspSource)
 * @param {string} params.language язык интерфейса VS Code (vscode.env.language)
 * @param {string} [params.colorTheme] цветовая тема схемы (настройка drakonFlowcharts.colorTheme)
 * @param {boolean} [params.editable] схему можно править: файл не только для чтения
 * @param {string|null} [params.nonce] разовый ключ для тегов script; null — скрипты разрешены по
 *     источнику cspSource (статическая страница расширения для браузера)
 * @param {string[]} [params.hostStyles] стили страницы-хозяина, после стилей веб-панели
 * @param {string[]} [params.hostScripts] сценарии страницы-хозяина, до сценариев веб-панели
 * @param {string} [params.bodyStart] разметка страницы-хозяина в начале body, вставляется как есть
 * @returns {string}
 */
function buildViewerHtml({
    resource, cspSource, language, colorTheme = "", editable = false, nonce = createNonce(),
    hostStyles = [], hostScripts = [], bodyStart = ""
}) {
    // DrakonWidget и simplewidgets создают теги <style> из кода, поэтому style-src включает
    // 'unsafe-inline'; скрипты разрешены только с разовым ключом либо только из cspSource
    const csp = [
        "default-src 'none'",
        `img-src ${cspSource} data: blob:`,
        `style-src ${cspSource} 'unsafe-inline'`,
        `font-src ${cspSource}`,
        nonce === null ? `script-src ${cspSource}` : `script-src 'nonce-${nonce}'`
    ].join("; ")
    const nonceAttr = nonce === null ? "" : ` nonce="${nonce}"`

    const links = styles.concat(hostStyles)
        .map((path) => `    <link rel="stylesheet" href="${escapeAttr(resource(path))}" />`)
        .join("\n")
    const scriptTags = hostScripts.concat(scripts)
        .map((path) => `    <script${nonceAttr} src="${escapeAttr(resource(path))}"></script>`)
        .join("\n")

    return `<!DOCTYPE html>
<html lang="${escapeAttr(language)}">

<head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${escapeAttr(csp)}" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
${links}
</head>

<body data-language="${escapeAttr(language)}" data-color-theme="${escapeAttr(colorTheme)}"
    data-editable="${editable ? "true" : "false"}" data-images="${escapeAttr(resource(imagesDir) + "/")}">
${bodyStart ? "    " + bodyStart + "\n" : ""}    <div id="editor-area"></div>
    <div id="palette" hidden></div>
    <div id="toolbar">
        <select id="color-theme-select"></select>
        <button id="zoom-out-button" type="button">−</button>
        <button id="zoom-reset-button" type="button">100%</button>
        <button id="zoom-in-button" type="button">+</button>
        <button id="open-text-button" type="button">{ }</button>
    </div>
    <div id="message" hidden>
        <p id="message-text"></p>
        <button id="message-open-text-button" type="button"></button>
    </div>
    <div id="snack-root"></div>
    <div id="question-root"></div>
    <div id="popup-root"></div>
${scriptTags}
</body>

</html>
`
}

module.exports = { buildViewerHtml, resourceRoots, styles, scripts, imagesDir }
