// Общие настройки DrakonWidget для тестовой страницы и расширения VS Code: подписи, которые
// виджет рисует на схеме, и перевод строк контекстного меню и окон ввода.
(function (global) {
    "use strict"

    // Ключи настройки виджета: выходы вопроса, конец схемы, выход, имя новой ветки
    // (виджет добавляет к нему номер: «Ветка 3»)
    var labelsRu = {
        yes: "Да",
        no: "Нет",
        end: "Конец",
        exit: "Выход",
        branch: "Ветка "
    }

    // Строки, которые виджет передаёт в config.translate, а simplewidgets — в init(tr)
    var stringsRu = {
        "Accept": "Принять",
        "Cancel": "Отмена",
        "Close": "Закрыть",
        "Action": "Действие",
        "Add parameters": "Добавить параметры",
        "Add path": "Добавить процесс",
        "Add path to the left": "Добавить процесс слева",
        "Add path to the right": "Добавить процесс справа",
        "Bring to front": "На передний план",
        "Change image": "Заменить картинку",
        "Choice": "Выбор",
        "Comment": "Комментарий",
        "Conclusion": "Вывод",
        "Copy": "Копировать",
        "Cut": "Вырезать",
        "Delete": "Удалить",
        "Delete path": "Удалить процесс",
        "Diagram format": "Формат схемы",
        "Edit aux info": "Изменить пояснение",
        "Edit content": "Изменить текст",
        "Edit link": "Изменить ссылку",
        "Edit upper text": "Изменить верхний текст",
        "Exit selection mode": "Выйти из режима выделения",
        "Flip": "Отразить",
        "FOR Loop": "Цикл ДЛЯ",
        "Format": "Формат",
        "Go to branch": "Перейти к ветке",
        "Horizontal layout": "Горизонтальная раскладка",
        "Idea": "Идея",
        "Idea - rounded": "Идея — скруглённая",
        "Increase margin": "Увеличить отступ",
        "Insert Branch": "Вставить ветку",
        "Insert Branch to the left": "Вставить ветку слева",
        "Insert Branch to the right": "Вставить ветку справа",
        "Insert Branch with End": "Вставить ветку с концом",
        "Insert Case": "Вставить вариант",
        "Insert Case to the left": "Вставить вариант слева",
        "Insert Case to the right": "Вставить вариант справа",
        "Insertion": "Вставка",
        "Paste": "Вставить",
        "Question": "Вопрос",
        "Rename": "Переименовать",
        "Reset margin": "Сбросить отступ",
        "Selection mode": "Режим выделения",
        "Send to back": "На задний план",
        "Swap \"Yes\" and \"No\"": "Поменять местами «Да» и «Нет»",
        "Tree-like layout": "Древовидная раскладка",
        "Vertical layout": "Вертикальная раскладка"
    }

    function isRussian(language) {
        return /^ru\b/i.test(language || "")
    }

    // Строка без перевода показывается как есть
    function createTranslator(language) {
        var strings = isRussian(language) ? stringsRu : {}
        return function (text) {
            return Object.prototype.hasOwnProperty.call(strings, text) ? strings[text] : text
        }
    }

    function applyLabels(config, language) {
        if (isRussian(language)) {
            Object.assign(config, labelsRu)
        }
        return config
    }

    global.DrakonCommon = {
        isRussian: isRussian,
        createTranslator: createTranslator,
        applyLabels: applyLabels
    }
})(window)
