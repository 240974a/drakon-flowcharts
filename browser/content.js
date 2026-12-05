// Сценарий страниц с адресом, оканчивающимся на .drakon, если браузер показывает файл текстом
// (типы text/plain и application/json): ссылка на файл как есть (raw) и локальный файл.
//
// Сценарий передаёт текст фоновому сценарию (browser/background.js), тот сохраняет его в
// chrome.storage.session, и вкладка переходит на страницу просмотра расширения
// viewer.html?src=<адрес файла>#<ключ>; переход заменяет запись истории, и кнопка «Назад» ведёт
// на страницу до файла. Фрейм здесь не годится: Gitea и GitHub отдают такие файлы с заголовком
// Content-Security-Policy: sandbox, и во фрейме на такой странице сценарии запрещены. Адрес с
// #drakon-text страница просмотра открывает кнопкой «{ }»: текст остаётся, поверх него — кнопка
// «Схема».
(function () {
    "use strict"

    var textHash = "#drakon-text"
    // Типы содержимого, которые браузер показывает текстом
    var textTypes = ["text/plain", "application/json"]

    if (window.top !== window || !document.body || textTypes.indexOf(document.contentType) < 0
        || document.documentElement.hasAttribute("data-drakon-flowcharts")) {
        return
    }
    document.documentElement.setAttribute("data-drakon-flowcharts", "")
    var viewerUrl = chrome.runtime.getURL("viewer.html")

    var source = document.querySelector("body > pre")
    var text = source ? source.textContent : document.body.innerText
    if (location.hash === textHash) {
        var button = pageButton(message("showDiagram"), message("showDiagramTitle"))
        button.addEventListener("click", function () { openViewer(text) })
        document.body.appendChild(button)
    } else {
        openViewer(text)
    }

    function openViewer(text) {
        var url = location.href.split("#")[0]
        chrome.runtime.sendMessage({ type: "store", text: text, fileName: fileName(url), url: url }, function (response) {
            if (chrome.runtime.lastError || !response || !response.key) {
                console.warn("DRAKON Flowcharts: the file text was not stored: " +
                    (chrome.runtime.lastError ? chrome.runtime.lastError.message : response && response.error))
                return
            }
            location.replace(viewerUrl + "?src=" + encodeURIComponent(url) + "#" + encodeURIComponent(response.key))
        })
    }

    // Кнопка поверх текста файла; стили — свойствами элемента: страница файла стилей не имеет
    function pageButton(label, title) {
        var button = document.createElement("button")
        button.type = "button"
        button.textContent = label
        button.title = title
        button.style.cssText = "position: fixed; top: 10px; right: 20px; z-index: 2147483647; height: 28px; " +
            "padding: 0 14px; border: 0; border-radius: 2px; color: #ffffff; background: #005fb8; " +
            "font: 13px system-ui, sans-serif; cursor: pointer"
        return button
    }

    function fileName(url) {
        var segments = new URL(url).pathname.split("/")
        try {
            return decodeURIComponent(segments[segments.length - 1])
        } catch (ex) {
            return segments[segments.length - 1]
        }
    }

    function message(name) {
        return chrome.i18n.getMessage(name)
    }
})()
