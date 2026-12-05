// Страница показа файла .drakon в Gitea: хозяин веб-панели webview/viewer.js вместо VS Code.
//
// Страницу выводит программа показа (gitea/render.sh) по запросу Gitea. Gitea показывает её во
// фрейме на странице файла (RENDER_CONTENT_MODE = iframe) и вставляет в неё свой
// сценарий-помощник (external-render-helper, window.giteaExternalRenderHelper). Помощник подгоняет
// высоту фрейма под высоту страницы и передаёт странице файла ссылки, которые надо открыть: фрейм
// изолирован (sandbox без allow-same-origin и allow-top-navigation) и сам перейти на другую
// страницу Gitea не может.
//
// Сценарий загружается раньше сценариев веб-панели и подменяет то, что веб-панель получает от
// VS Code:
// - acquireVsCodeApi: сообщения веб-панели обрабатывает этот сценарий;
// - язык интерфейса (data-language) — язык браузера;
// - класс темы body (vscode-light, vscode-dark) — по теме Gitea: страница файла передаёт её в
//   адресе фрейма (gitea-is-dark-theme). Без этого параметра — по теме системы, со сменой на ходу.
//   Переменные --vscode-* задаёт shared/host-theme.css, фон схемы — цвет страницы Gitea вокруг
//   фрейма (--gitea-iframe-bgcolor от помощника);
// - цветовая тема схемы (data-color-theme) — выбор на панели инструментов. Изолированному фрейму
//   localStorage недоступен, поэтому без него выбор действует до ухода со страницы.
//
// Текст файла программа показа кладёт в <textarea id="drakon-gitea-document">. Ссылки действий
// открываются от адреса файла в Gitea: относительная — на этой же вкладке, как ссылка Gitea,
// абсолютная — на новой. Кнопка «{ }» открывает текст файла в Gitea (?display=source).
//
// Схема показывается без правки: data-editable="false".
(function () {
    "use strict"

    var colorThemeKey = "drakonFlowcharts.colorTheme"
    var body = document.body
    var helper = window.giteaExternalRenderHelper
    var params = helper ? helper.queryParams : new URLSearchParams(location.search)
    // Страница во фрейме Gitea: ссылки открывает страница файла
    var framed = !!helper && window.parent !== window && params.has("gitea-iframe-id")
    var language = navigator.language || "en"
    var darkScheme = window.matchMedia("(prefers-color-scheme: dark)")
    var sourceUrl = fileSourceUrl()
    var source = document.getElementById("drakon-gitea-document")
    var viewerState

    document.documentElement.lang = language
    body.dataset.language = language
    body.dataset.colorTheme = readColorTheme()
    body.dataset.editable = "false"
    applyScheme()
    if (!params.has("gitea-is-dark-theme")) {
        darkScheme.addEventListener("change", applyScheme)
    }
    applyBackground()

    window.acquireVsCodeApi = function () {
        return {
            postMessage: onViewerMessage,
            getState: function () { return viewerState },
            setState: function (value) { viewerState = value }
        }
    }

    // Веб-панель принимает сообщения только от этой страницы: обработчик зарегистрирован раньше
    // обработчика веб-панели и останавливает остальные сообщения
    window.addEventListener("message", function (evt) {
        if (evt.source !== window) {
            evt.stopImmediatePropagation()
        }
    })

    function onViewerMessage(message) {
        switch (message && message.type) {
            case "ready":
                window.postMessage({ type: "update", text: source ? source.value : "", fileName: fileName() }, "*")
                break
            case "openLink":
                openLink(String(message.link || ""))
                break
            case "openAsText":
                openInGitea(sourceUrl + "?display=source", false)
                break
            case "setColorTheme":
                writeColorTheme(String(message.id || ""))
                break
        }
    }

    function applyScheme() {
        var value = params.get("gitea-is-dark-theme")
        var dark = value === null ? darkScheme.matches : value === "true"
        body.classList.toggle("vscode-dark", dark)
        body.classList.toggle("vscode-light", !dark)
    }

    // Помощник Gitea задаёт --gitea-iframe-bgcolor, только если цвет страницы передан и проверен
    function applyBackground() {
        var color = getComputedStyle(document.documentElement).getPropertyValue("--gitea-iframe-bgcolor").trim()
        if (color) {
            body.style.setProperty("--vscode-editor-background", color)
        }
    }

    function readColorTheme() {
        try {
            return localStorage.getItem(colorThemeKey) || ""
        } catch (ex) {
            return ""
        }
    }

    function writeColorTheme(id) {
        try {
            localStorage.setItem(colorThemeKey, id)
        } catch (ex) {
            // Изолированный фрейм: выбор действует до ухода со страницы
        }
    }

    // Адрес файла в Gitea: страница показа — <подкаталог>/<владелец>/<репозиторий>/render/<ссылка>,
    // страница файла — то же с src вместо render
    function fileSourceUrl() {
        var url = new URL(location.href)
        url.search = ""
        url.hash = ""
        url.pathname = url.pathname.replace(/^(.*?\/[^/]+\/[^/]+)\/render\//, "$1/src/")
        return url.href
    }

    function fileName() {
        var segments = new URL(sourceUrl).pathname.split("/")
        try {
            return decodeURIComponent(segments[segments.length - 1])
        } catch (ex) {
            return segments[segments.length - 1]
        }
    }

    // Ссылка действия: адрес http, https или mailto; относительная ссылка — от адреса файла
    function openLink(link) {
        var trimmed = link.trim()
        if (!trimmed) {
            return
        }
        var url
        try {
            url = new URL(trimmed, sourceUrl)
        } catch (ex) {
            return
        }
        if (url.protocol === "mailto:") {
            window.open(url.href, "_blank", "noopener")
        } else if (/^https?:$/.test(url.protocol)) {
            var absolute = /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(trimmed)
            openInGitea(url.href, absolute)
        }
    }

    // Во фрейме адрес открывает страница файла Gitea: помощник передаёт ей команду open-link
    function openInGitea(url, newTab) {
        if (framed) {
            helper.postIframeMsg("open-link", { openLink: url, anchorTarget: newTab ? "_blank" : null })
        } else if (newTab) {
            window.open(url, "_blank", "noopener")
        } else {
            location.href = url
        }
    }
})()
