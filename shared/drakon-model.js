// Модель файла .drakon: перенос правок DrakonWidget в файл и запись файла в прежнем оформлении.
//
// Виджет не отдаёт схему целиком: о каждой правке он вызывает pushEdit со списком изменений
// элементов { id, op: insert | update | delete, fields }; изменение без id относится к свойствам
// самой схемы (name, params, style). Изменения применяются к объекту, разобранному из файла:
// у изменённого элемента ключи остаются на прежних местах, новые добавляются в конец, поля,
// которых виджет не знает (hint), сохраняются. Поэтому правка текста одной иконки даёт в git
// изменение одной строки.
//
// Модуль используют веб-панель расширения и тестовая страница; без зависимостей, проверяется в
// Node.
(function (root) {
    "use strict"

    var defaultFormat = { indent: "  ", newline: "\n", finalNewline: true }

    // Оформление текста файла: отступ, перевод строки, перевод строки в конце. Файл в одну строку
    // записывается тоже в одну строку
    function detectFormat(text) {
        var newline = text.indexOf("\r\n") >= 0 ? "\r\n" : "\n"
        if (text.indexOf("\n") < 0) {
            return { indent: "", newline: newline, finalNewline: false }
        }
        var match = /\n([ \t]+)\S/.exec(text)
        return {
            indent: match ? match[1] : defaultFormat.indent,
            newline: newline,
            finalNewline: /\n$/.test(text)
        }
    }

    function serialize(diagram, format) {
        var f = format || defaultFormat
        var text = f.indent ? JSON.stringify(diagram, null, f.indent) : JSON.stringify(diagram)
        if (f.newline !== "\n") {
            text = text.replace(/\n/g, f.newline)
        }
        return f.finalNewline ? text + f.newline : text
    }

    // convertField(name, value) переводит значение поля от виджета в вид файла (текст HTML или
    // обычный текст); без него поля записываются как есть
    function applyEdit(diagram, edit, convertField) {
        var changes = (edit && edit.changes) || []
        for (var i = 0; i < changes.length; i++) {
            var change = changes[i]
            var fields = convertFields(change.fields || {}, convertField)
            if (change.id) {
                applyItemChange(diagram, change.id, change.op, fields)
            } else {
                Object.assign(diagram, fields)
                removeEmptyFields(diagram, fields)
            }
        }
    }

    function convertFields(fields, convertField) {
        var result = {}
        for (var name in fields) {
            result[name] = convertField ? convertField(name, fields[name]) : fields[name]
        }
        return result
    }

    function applyItemChange(diagram, id, op, fields) {
        if (!diagram.items || typeof diagram.items !== "object") {
            diagram.items = {}
        }
        var items = diagram.items
        switch (op) {
            case "insert":
                delete fields.id
                items[id] = fields
                removeEmptyFields(items[id], fields)
                break
            case "update":
                if (!items[id] || typeof items[id] !== "object") {
                    items[id] = {}
                }
                Object.assign(items[id], fields)
                removeEmptyFields(items[id], fields)
                break
            case "delete":
                delete items[id]
                break
            default:
                throw new Error("Unknown edit operation: " + op)
        }
    }

    // Виджет снимает поле значением "" или null; в файле такое поле не хранится
    function removeEmptyFields(target, fields) {
        for (var name in fields) {
            if (fields[name] === "" || fields[name] === null || fields[name] === undefined) {
                delete target[name]
            }
        }
    }

    root.DrakonModel = {
        detectFormat: detectFormat,
        serialize: serialize,
        applyEdit: applyEdit
    }
})(typeof window !== "undefined" ? window : globalThis)
