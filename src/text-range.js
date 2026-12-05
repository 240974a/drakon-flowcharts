// Изменившаяся часть текста: общие начало и конец старого и нового текста остаются на месте.
//
// Модуль не зависит от vscode и проверяется в Node (test/run-tests.js).
"use strict"

// Границы в единицах UTF-16: в старом тексте заменяется [start, oldEnd), в новом ей
// соответствует [start, newEnd). Граница не разрезает суррогатную пару
function changedRange(oldText, newText) {
    let start = 0
    const limit = Math.min(oldText.length, newText.length)
    while (start < limit && oldText.charCodeAt(start) === newText.charCodeAt(start)) {
        start++
    }
    if (start > 0 && isHighSurrogate(oldText.charCodeAt(start - 1))) {
        start--
    }
    let oldEnd = oldText.length
    let newEnd = newText.length
    while (oldEnd > start && newEnd > start && oldText.charCodeAt(oldEnd - 1) === newText.charCodeAt(newEnd - 1)) {
        oldEnd--
        newEnd--
    }
    if (oldEnd < oldText.length && isLowSurrogate(oldText.charCodeAt(oldEnd)) && oldEnd > start) {
        oldEnd++
        newEnd++
    }
    return { start, oldEnd, newEnd }
}

function isHighSurrogate(code) {
    return code >= 0xd800 && code <= 0xdbff
}

function isLowSurrogate(code) {
    return code >= 0xdc00 && code <= 0xdfff
}

module.exports = { changedRange }
