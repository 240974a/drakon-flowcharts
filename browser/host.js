// Страница просмотра расширения для браузера (viewer.html): хозяин веб-панели webview/viewer.js
// вместо VS Code. Сценарий загружается раньше сценариев веб-панели и подменяет то, что веб-панель
// получает от VS Code:
// - acquireVsCodeApi: сообщения веб-панели обрабатывает этот сценарий;
// - язык интерфейса (data-language) — язык браузера;
// - класс темы body (vscode-light, vscode-dark) — по светлой или тёмной теме системы, переменные
//   --vscode-* задаёт browser/host.css;
// - цветовая тема схемы (data-color-theme) — выбор на панели инструментов, общий для всех
//   страниц просмотра (localStorage расширения).
//
// Страница работает в двух видах:
// - во фрейме на странице файла .drakon (browser/content.js): текст файла присылает
//   сценарий страницы сообщением document, кнопка «{ }» возвращает текст файла;
// - во вкладке (кнопка расширения): файл выбирают кнопкой или перетаскивают на страницу.
//
// Схема показывается без правки: data-editable="false".
(function () {
    "use strict"

    var protocol = "drakon-flowcharts"
    var colorThemeKey = "drakonFlowcharts.colorTheme"
    var body = document.body
    var embedded = window.top !== window
    var language = chrome.i18n.getUILanguage() || "en"
    var darkScheme = window.matchMedia("(prefers-color-scheme: dark)")
    var viewerState
    var documentUrl = ""
    var documentText = null
    var elements = {}

    document.documentElement.lang = language
    body.dataset.language = language
    body.dataset.colorTheme = readColorTheme()
    body.dataset.editable = "false"
    applyScheme()
    darkScheme.addEventListener("change", applyScheme)

    window.acquireVsCodeApi = function () {
        return {
            postMessage: onViewerMessage,
            getState: function () { return viewerState },
            setState: function (value) { viewerState = value }
        }
    }

    // Веб-панель принимает сообщения только от этой страницы: обработчик зарегистрирован раньше
    // обработчика веб-панели и останавливает остальные сообщения. Текст файла от страницы файла
    // приходит сообщением document и передаётся веб-панели сообщением update
    window.addEventListener("message", function (evt) {
        if (evt.source === window) {
            return
        }
        evt.stopImmediatePropagation()
        var data = evt.data
        if (embedded && evt.source === window.parent && data && data.source === protocol && data.type === "document") {
            showDocument(String(data.text), String(data.fileName || ""), String(data.url || ""))
        }
    })

    // Цветовую тему выбрали на другой странице просмотра
    window.addEventListener("storage", function (evt) {
        if (evt.key === colorThemeKey && evt.newValue) {
            window.postMessage({ type: "colorTheme", id: evt.newValue }, "*")
        }
    })

    if (!embedded) {
        initTab()
    }

    function onViewerMessage(message) {
        switch (message && message.type) {
            case "ready":
                if (embedded) {
                    window.parent.postMessage({ source: protocol, type: "ready" }, "*")
                }
                break
            case "openLink":
                openLink(String(message.link || ""))
                break
            case "openAsText":
                if (embedded) {
                    window.parent.postMessage({ source: protocol, type: "showText" }, "*")
                } else {
                    showSource(true)
                }
                break
            case "setColorTheme":
                writeColorTheme(String(message.id || ""))
                break
        }
    }

    function showDocument(text, fileName, url) {
        documentText = text
        documentUrl = url
        if (fileName) {
            document.title = fileName
        }
        window.postMessage({ type: "update", text: text, fileName: fileName }, "*")
    }

    function applyScheme() {
        body.classList.toggle("vscode-dark", darkScheme.matches)
        body.classList.toggle("vscode-light", !darkScheme.matches)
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
            console.warn("Color theme not saved: " + ex.message)
        }
    }

    // Ссылка действия: адрес http, https, mailto или file; относительная ссылка — от адреса файла
    function openLink(link) {
        var trimmed = link.trim()
        if (!trimmed) {
            return
        }
        var url
        try {
            url = new URL(trimmed, documentUrl || undefined)
        } catch (ex) {
            return
        }
        if (url.protocol === "mailto:") {
            window.open(url.href, "_blank", "noopener")
        } else if (/^(https?|file):$/.test(url.protocol)) {
            chrome.tabs.create({ url: url.href })
        }
    }

    // ---------------------------------------------------------------------------------------
    // Вкладка: выбор файла, перетаскивание, текст файла
    // ---------------------------------------------------------------------------------------

    function initTab() {
        document.title = message("extName")
        elements.input = createElement("input", { id: "host-file-input", type: "file", accept: ".drakon,application/json" })
        elements.input.hidden = true
        elements.input.addEventListener("change", function () {
            if (elements.input.files.length) {
                openFile(elements.input.files[0])
            }
            elements.input.value = ""
        })

        elements.start = createElement("div", { id: "host-start" })
        elements.start.appendChild(createElement("img", { id: "host-start-icon", src: "browser/icons/icon-128.png", alt: "" }))
        elements.start.appendChild(createElement("h1", { id: "host-start-title" }, message("extName")))
        elements.prompt = createElement("p", { id: "host-start-text" }, message("openPrompt"))
        elements.startButton = createElement("button", { id: "host-start-button", type: "button" }, message("openButton"))
        elements.startButton.addEventListener("click", chooseFile)
        elements.start.appendChild(elements.prompt)
        elements.start.appendChild(elements.startButton)

        elements.openButton = createElement("button", { id: "host-open-button", type: "button" }, message("openButton"))
        elements.openButton.title = message("openButtonTitle")
        elements.openButton.addEventListener("click", chooseFile)
        document.getElementById("toolbar").appendChild(elements.openButton)

        elements.source = createElement("div", { id: "host-source" })
        elements.source.hidden = true
        elements.sourceText = createElement("pre", { id: "host-source-text" })
        elements.sourceClose = createElement("button", { id: "host-source-close", type: "button" }, message("showDiagram"))
        elements.sourceClose.title = message("showDiagramTitle")
        elements.sourceClose.addEventListener("click", function () { showSource(false) })
        elements.source.appendChild(elements.sourceText)
        elements.source.appendChild(elements.sourceClose)

        body.appendChild(elements.input)
        body.appendChild(elements.start)
        body.appendChild(elements.source)

        document.addEventListener("dragover", function (evt) {
            if (hasFiles(evt)) {
                evt.preventDefault()
                evt.dataTransfer.dropEffect = "copy"
            }
        })
        document.addEventListener("drop", function (evt) {
            if (hasFiles(evt)) {
                evt.preventDefault()
                openFile(evt.dataTransfer.files[0])
            }
        })
    }

    function chooseFile() {
        elements.input.click()
    }

    function openFile(file) {
        file.text().then(function (text) {
            elements.start.hidden = true
            showSource(false)
            showDocument(text, file.name, "")
        }, function (ex) {
            elements.start.hidden = false
            elements.prompt.textContent = message("readFailed", [ex.message])
        })
    }

    function showSource(visible) {
        if (visible && documentText === null) {
            return
        }
        elements.sourceText.textContent = visible ? documentText : ""
        elements.source.hidden = !visible
    }

    function hasFiles(evt) {
        return !!evt.dataTransfer && Array.prototype.indexOf.call(evt.dataTransfer.types, "Files") >= 0
    }

    function message(name, substitutions) {
        return chrome.i18n.getMessage(name, substitutions) || name
    }

    function createElement(tag, attributes, textContent) {
        var element = document.createElement(tag)
        Object.keys(attributes).forEach(function (name) {
            element.setAttribute(name, attributes[name])
        })
        if (textContent !== undefined) {
            element.textContent = textContent
        }
        return element
    }
})()
