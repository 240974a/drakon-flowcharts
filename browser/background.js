// Фоновый сценарий расширения: кнопка расширения на панели браузера открывает страницу просмотра
// во вкладке; файл .drakon выбирают на ней или перетаскивают на неё.
"use strict"

chrome.action.onClicked.addListener(function () {
    chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") })
})
