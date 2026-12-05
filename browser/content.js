// Сценарий страницы с адресом, оканчивающимся на .drakon. Если браузер показывает файл текстом
// (ссылка на файл как есть — raw — или локальный файл), страница просмотра расширения
// (viewer.html) показывает его схемой во фрейме поверх текста. Текст файла уходит фрейму
// сообщением document после сообщения ready от фрейма; кнопка «{ }» фрейма возвращает текст, кнопка
// «Схема» поверх текста — схему.
(function () {
    "use strict"

    var protocol = "drakon-flowcharts"
    // Типы содержимого, которые браузер показывает текстом
    var textTypes = ["text/plain", "application/json"]

    if (window.top !== window || textTypes.indexOf(document.contentType) < 0 || !document.body
        || document.documentElement.hasAttribute("data-drakon-flowcharts")) {
        return
    }
    document.documentElement.setAttribute("data-drakon-flowcharts", "")

    var viewerUrl = chrome.runtime.getURL("viewer.html")
    var viewerOrigin = new URL(viewerUrl).origin
    var source = document.querySelector("body > pre")
    var text = source ? source.textContent : document.body.innerText
    var original = Array.prototype.slice.call(document.body.children)

    var frame = document.createElement("iframe")
    frame.src = viewerUrl
    frame.title = chrome.i18n.getMessage("extName")
    frame.style.cssText = "position: fixed; inset: 0; width: 100%; height: 100%; border: 0; " +
        "margin: 0; z-index: 2147483646; background: transparent; color-scheme: normal"

    var button = document.createElement("button")
    button.type = "button"
    button.textContent = chrome.i18n.getMessage("showDiagram")
    button.title = chrome.i18n.getMessage("showDiagramTitle")
    button.style.cssText = "position: fixed; top: 10px; right: 20px; z-index: 2147483647; height: 28px; " +
        "padding: 0 14px; border: 0; border-radius: 2px; color: #ffffff; background: #005fb8; " +
        "font: 13px system-ui, sans-serif; cursor: pointer"
    button.addEventListener("click", function () { showDiagram(true) })

    window.addEventListener("message", function (evt) {
        var data = evt.data
        if (evt.source !== frame.contentWindow || evt.origin !== viewerOrigin || !data || data.source !== protocol) {
            return
        }
        if (data.type === "ready") {
            frame.contentWindow.postMessage({
                source: protocol,
                type: "document",
                text: text,
                fileName: fileName(),
                url: location.href
            }, viewerOrigin)
        } else if (data.type === "showText") {
            showDiagram(false)
        }
    })

    document.body.appendChild(frame)
    document.body.appendChild(button)
    showDiagram(true)

    function showDiagram(visible) {
        original.forEach(function (element) {
            element.style.display = visible ? "none" : ""
        })
        frame.style.display = visible ? "" : "none"
        button.style.display = visible ? "none" : ""
        if (visible) {
            frame.focus()
        }
    }

    function fileName() {
        var segments = location.pathname.split("/")
        try {
            return decodeURIComponent(segments[segments.length - 1])
        } catch (ex) {
            return segments[segments.length - 1]
        }
    }
})()
