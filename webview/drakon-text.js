// Текст иконок в двух видах: обычный текст и HTML.
//
// DrakonHub хранит текст, исправленный в его редакторе, как HTML (<p>…</p>, <strong>, <ul>), а
// файлы, написанные вручную, — обычным текстом со строками через \n. Виджету задаётся один
// формат на всю схему (textFormat), поэтому схема, где есть хоть одна иконка с HTML, выводится в
// формате html, а обычный текст остальных иконок экранируется. Экранированный текст DrakonWidget
// разбирает в один текстовый узел и делит на строки так же, как в формате plain.
//
// HTML из файла перед показом очищается: остаются только теги разметки текста, без атрибутов.
// Виджет сам переносит в схему только имена тегов, но пропускает <style>, а он изменил бы
// оформление всей панели.
(function () {
    "use strict"

    // Теги разметки текста; b и i заменяются на strong и em: ширину жирного и курсивного
    // текста виджет измеряет только для strong и em
    var allowedTags = {
        p: "p", br: "br", div: "div", span: "span",
        strong: "strong", b: "strong", em: "em", i: "em",
        u: "u", s: "s", strike: "s", del: "s", sub: "sub", sup: "sup", code: "code", pre: "pre",
        ul: "ul", ol: "ol", li: "li", blockquote: "blockquote",
        h1: "h1", h2: "h2", h3: "h3", h4: "h4", h5: "h5", h6: "h6", a: "a"
    }
    // Элементы, которые выбрасываются вместе с содержимым
    var droppedTags = {
        script: true, style: true, template: true, noscript: true, iframe: true, object: true,
        embed: true, svg: true, math: true, textarea: true, select: true, head: true, title: true
    }
    // Блочные элементы: в обычном тексте каждый начинается с новой строки
    var blockTags = {
        p: true, div: true, li: true, pre: true, blockquote: true, ul: true, ol: true,
        h1: true, h2: true, h3: true, h4: true, h5: true, h6: true
    }
    // Теги, которые только делят текст на строки
    var simpleTags = { p: true, br: true, div: true, span: true }
    // Поля элементов, которые виджет выводит в формате схемы
    var formattedFields = ["content", "secondary"]
    var htmlStart = /^\s*<(p|div|span|strong|b|em|i|u|s|ul|ol|li|h[1-6]|pre|blockquote|code|br)(\s[^>]*)?\/?>/i

    // Текст начинается с тега разметки текста: так начинается любой текст из редактора DrakonHub
    function isHtml(text) {
        return typeof text === "string" && htmlStart.test(text)
    }

    function escapeHtml(text) {
        return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    }

    function parse(html) {
        return new DOMParser().parseFromString(html, "text/html").body
    }

    function sanitizeHtml(html) {
        var doc = document.implementation.createHTMLDocument("")
        var target = doc.createElement("div")
        copyChildren(parse(html), target, doc)
        return target.innerHTML
    }

    function copyChildren(source, target, doc) {
        for (var node = source.firstChild; node; node = node.nextSibling) {
            if (node.nodeType === Node.TEXT_NODE) {
                target.appendChild(doc.createTextNode(node.nodeValue))
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                var name = node.nodeName.toLowerCase()
                if (droppedTags[name]) {
                    continue
                }
                if (allowedTags[name]) {
                    var copy = doc.createElement(allowedTags[name])
                    target.appendChild(copy)
                    copyChildren(node, copy, doc)
                } else {
                    // Незнакомый тег снимается, его текст остаётся
                    copyChildren(node, target, doc)
                }
            }
        }
    }

    // Обычный текст из HTML: блоки и <br> — с новой строки, пункт списка — с маркера
    function htmlToText(html) {
        var lines = [""]
        appendText(parse(html), lines)
        return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()
    }

    function appendText(source, lines) {
        for (var node = source.firstChild; node; node = node.nextSibling) {
            if (node.nodeType === Node.TEXT_NODE) {
                lines[lines.length - 1] += node.nodeValue
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                var name = node.nodeName.toLowerCase()
                if (droppedTags[name]) {
                    continue
                }
                if (name === "br") {
                    lines.push("")
                    continue
                }
                var block = blockTags[name]
                if (block && lines[lines.length - 1] !== "") {
                    lines.push("")
                }
                if (name === "li") {
                    lines[lines.length - 1] += "• "
                }
                appendText(node, lines)
                if (block) {
                    lines.push("")
                }
            }
        }
    }

    // Текст для подсказки или окна просмотра: HTML переводится в обычный текст
    function toPlain(text) {
        if (typeof text !== "string") {
            return ""
        }
        return isHtml(text) ? htmlToText(text) : text
    }

    // Текст для окна правки. HTML только из абзацев и переносов строк правится обычным текстом и
    // записывается обратно обычным текстом: DrakonHub выводит его так же. HTML с оформлением
    // (жирный, списки) правится как HTML, чтобы оформление не потерялось
    function editForm(value) {
        var text = typeof value === "string" ? value : ""
        if (!isHtml(text)) {
            return { text: text, html: false }
        }
        if (isSimpleHtml(parse(text))) {
            return { text: htmlToText(text), html: false }
        }
        return { text: text, html: true }
    }

    function isSimpleHtml(source) {
        for (var node = source.firstChild; node; node = node.nextSibling) {
            if (node.nodeType === Node.ELEMENT_NODE) {
                if (!simpleTags[node.nodeName.toLowerCase()] || !isSimpleHtml(node)) {
                    return false
                }
            }
        }
        return true
    }

    function usesHtml(diagram) {
        var items = diagram.items
        for (var id in items) {
            var item = items[id]
            if (item && typeof item === "object") {
                for (var i = 0; i < formattedFields.length; i++) {
                    if (isHtml(item[formattedFields[i]])) {
                        return true
                    }
                }
            }
        }
        return false
    }

    // Копия схемы для виджета и формат её текста. В схеме без HTML текст не меняется
    function prepareForWidget(diagram) {
        var copy = JSON.parse(JSON.stringify(diagram))
        if (!usesHtml(diagram)) {
            return { diagram: copy, textFormat: "plain" }
        }
        for (var id in copy.items) {
            var item = copy.items[id]
            if (item && typeof item === "object") {
                formattedFields.forEach(function (field) {
                    if (typeof item[field] === "string") {
                        item[field] = toWidget(item[field], "html")
                    }
                })
            }
        }
        return { diagram: copy, textFormat: "html" }
    }

    // Значение поля из файла в том виде, в каком его выводит виджет
    function toWidget(value, textFormat) {
        if (textFormat !== "html") {
            return value
        }
        return isHtml(value) ? sanitizeHtml(value) : escapeHtml(value)
    }

    // Значение поля от виджета в том виде, в каком оно хранится в файле: HTML без разметки —
    // обычный текст, HTML с разметкой — как есть
    function fromWidget(value, textFormat) {
        if (textFormat !== "html" || typeof value !== "string") {
            return value
        }
        var body = parse(value)
        if (!body.firstChild) {
            return ""
        }
        if (body.childNodes.length === 1 && body.firstChild.nodeType === Node.TEXT_NODE) {
            return body.firstChild.nodeValue
        }
        return value
    }

    window.DrakonText = {
        formattedFields: formattedFields,
        isHtml: isHtml,
        escapeHtml: escapeHtml,
        sanitizeHtml: sanitizeHtml,
        htmlToText: htmlToText,
        toPlain: toPlain,
        editForm: editForm,
        usesHtml: usesHtml,
        prepareForWidget: prepareForWidget,
        toWidget: toWidget,
        fromWidget: fromWidget
    }
})()
