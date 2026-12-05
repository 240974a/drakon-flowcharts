// Фоновый сценарий расширения.
//
// - Кнопка расширения на панели браузера открывает страницу просмотра во вкладке; файл .drakon
//   выбирают на ней или перетаскивают на неё.
// - Сообщение store от сценария страницы файла (browser/content.js): текст файла сохраняется в
//   chrome.storage.session под случайным ключом, ответ — ключ. Страница просмотра читает текст по
//   ключу из адреса. Хранилище очищается при закрытии браузера; хранятся последние maxDocuments
//   файлов.
"use strict"

var documentPrefix = "document:"
var maxDocuments = 20

chrome.action.onClicked.addListener(function () {
    chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") })
})

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message || message.type !== "store" || sender.id !== chrome.runtime.id || !sender.tab) {
        return false
    }
    storeDocument({
        text: String(message.text),
        fileName: String(message.fileName || ""),
        url: String(message.url || ""),
        time: Date.now()
    }).then(function (key) {
        sendResponse({ key: key })
    }, function (ex) {
        sendResponse({ error: ex.message })
    })
    return true
})

function storeDocument(entry) {
    var key = documentPrefix + crypto.randomUUID()
    return chrome.storage.session.get(null).then(function (items) {
        var old = Object.keys(items)
            .filter(function (name) { return name.indexOf(documentPrefix) === 0 })
            .sort(function (a, b) { return (items[a].time || 0) - (items[b].time || 0) })
        var excess = old.slice(0, Math.max(0, old.length - (maxDocuments - 1)))
        return excess.length ? chrome.storage.session.remove(excess) : undefined
    }).then(function () {
        var item = {}
        item[key] = entry
        return chrome.storage.session.set(item)
    }).then(function () {
        return key
    })
}
