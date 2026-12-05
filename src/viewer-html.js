// Разметка веб-панели схемы ДРАКОН: просмотр и правка.
//
// Модуль не зависит от vscode: тест собирает ту же разметку с адресами ресурсов обычного
// http-сервера и проверяет её в браузере вместе с политикой безопасности (CSP).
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
 * @param {string} [params.nonce] разовый ключ для тегов script
 * @returns {string}
 */
function buildViewerHtml({ resource, cspSource, language, colorTheme = "", editable = false, nonce = createNonce() }) {
    // DrakonWidget и simplewidgets создают теги <style> из кода, поэтому style-src включает
    // 'unsafe-inline'; скрипты разрешены только с разовым ключом
    const csp = [
        "default-src 'none'",
        `img-src ${cspSource} data: blob:`,
        `style-src ${cspSource} 'unsafe-inline'`,
        `font-src ${cspSource}`,
        `script-src 'nonce-${nonce}'`
    ].join("; ")

    const links = styles
        .map((path) => `    <link rel="stylesheet" href="${escapeAttr(resource(path))}" />`)
        .join("\n")
    const scriptTags = scripts
        .map((path) => `    <script nonce="${nonce}" src="${escapeAttr(resource(path))}"></script>`)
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
    <div id="editor-area"></div>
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

module.exports = { buildViewerHtml, resourceRoots }
