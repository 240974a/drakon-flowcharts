// Страница просмотра расширения для браузера (viewer.html): хозяин веб-панели webview/viewer.js
// вместо VS Code. Сценарий загружается раньше сценариев веб-панели и подменяет то, что веб-панель
// получает от VS Code:
// - acquireVsCodeApi: сообщения веб-панели обрабатывает этот сценарий;
// - язык интерфейса (data-language) — язык браузера;
// - класс темы body (vscode-light, vscode-dark) — по светлой или тёмной теме системы, переменные
//   --vscode-* задаёт shared/host-theme.css;
// - цветовая тема схемы (data-color-theme) — выбор на панели инструментов, общий для всех
//   страниц просмотра (localStorage расширения).
//
// Текст файла страница получает одним из двух способов:
// - во вкладке по адресу viewer.html?src=<адрес файла>#<ключ>: на неё переходит страница файла
//   как есть (browser/content.js), текст лежит в chrome.storage.session под ключом. Если ключа там
//   нет (браузер перезапущен), вкладка снова открывает файл по адресу http или https, и сценарий
//   страницы файла сохраняет текст заново. Кнопка «{ }» открывает файл с #drakon-text;
// - во вкладке без адреса файла (кнопка расширения): файл выбирают кнопкой или перетаскивают на
//   страницу.
//
// Схема показывается без правки: data-editable="false".
(function () {
    "use strict"

    var colorThemeKey = "drakonFlowcharts.colorTheme"
    var textHash = "#drakon-text"
    var body = document.body
    var language = chrome.i18n.getUILanguage() || "en"
    var darkScheme = window.matchMedia("(prefers-color-scheme: dark)")
    var viewerState
    var viewerReady = false
    // Файл для веб-панели до её сообщения ready
    var pending = null
    var current = { text: null, url: "" }
    var params = new URLSearchParams(location.search)
    var sourceUrl = fileUrl(params.get("src"))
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
    // обработчика веб-панели и останавливает остальные сообщения
    window.addEventListener("message", function (evt) {
        if (evt.source !== window) {
            evt.stopImmediatePropagation()
        }
    })

    // Цветовую тему выбрали на другой странице просмотра
    window.addEventListener("storage", function (evt) {
        if (evt.key === colorThemeKey && evt.newValue) {
            window.postMessage({ type: "colorTheme", id: evt.newValue }, "*")
        }
    })

    initTab()
    if (sourceUrl) {
        loadStored(decodeURIComponent(location.hash.slice(1)))
    }

    function onViewerMessage(message) {
        switch (message && message.type) {
            case "ready":
                viewerReady = true
                if (pending) {
                    window.postMessage(pending, "*")
                    pending = null
                }
                break
            case "openLink":
                openLink(String(message.link || ""))
                break
            case "openAsText":
                if (sourceUrl) {
                    openUrl(sourceUrl + textHash, false)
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
        current = { text: text, url: url }
        if (fileName) {
            document.title = fileName
        }
        var update = { type: "update", text: text, fileName: fileName }
        if (viewerReady) {
            window.postMessage(update, "*")
        } else {
            pending = update
        }
    }

    // Текст файла, сохранённый сценарием страницы файла
    function loadStored(key) {
        chrome.storage.session.get(key).then(function (items) {
            var entry = key ? items[key] : undefined
            if (entry && typeof entry.text === "string") {
                showDocument(entry.text, entry.fileName || "", sourceUrl)
            } else if (/^https?:/.test(sourceUrl)) {
                location.replace(sourceUrl)
            } else {
                elements.start.hidden = false
            }
        }, function (ex) {
            console.warn("Stored file not read: " + ex.message)
            elements.start.hidden = false
        })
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

    // Адрес файла из параметра src: только http, https и file
    function fileUrl(value) {
        if (!value) {
            return null
        }
        try {
            var url = new URL(value)
            return /^(https?|file):$/.test(url.protocol) ? url.href.split("#")[0] : null
        } catch (ex) {
            return null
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
            url = new URL(trimmed, current.url || undefined)
        } catch (ex) {
            return
        }
        if (url.protocol === "mailto:") {
            window.open(url.href, "_blank", "noopener")
        } else if (/^(https?|file):$/.test(url.protocol)) {
            openUrl(url.href, true)
        }
    }

    // Адреса file страница расширения открывает через chrome.tabs: переход по ним из страницы
    // браузер не разрешает
    function openUrl(url, newTab) {
        if (newTab) {
            chrome.tabs.create({ url: url })
        } else if (/^file:/.test(url)) {
            chrome.tabs.getCurrent(function (tab) {
                chrome.tabs.update(tab.id, { url: url })
            })
        } else {
            location.href = url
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
        // Пока читается сохранённый текст файла, приглашения нет
        elements.start.hidden = !!sourceUrl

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

    // Выбранный файл заменяет файл из адреса: адрес страницы — без параметров
    function openFile(file) {
        file.text().then(function (text) {
            elements.start.hidden = true
            showSource(false)
            if (sourceUrl) {
                sourceUrl = null
                history.replaceState(null, "", location.pathname)
            }
            showDocument(text, file.name, "")
        }, function (ex) {
            elements.start.hidden = false
            elements.prompt.textContent = message("readFailed", [ex.message])
        })
    }

    function showSource(visible) {
        if (visible && current.text === null) {
            return
        }
        elements.sourceText.textContent = visible ? current.text : ""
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
