// Веб-панель схемы ДРАКОН: DrakonWidget, просмотр и правка.
//
// Текст файла присылает расширение (сообщение update) при открытии и после каждой правки
// документа. Правку на схеме виджет сообщает списком изменений (pushEdit); панель переносит его в
// свою модель файла (shared/drakon-model.js) и отправляет расширению новый текст файла
// (сообщение edit). Отмену и повтор выполняет VS Code над текстовым документом: после них панель
// получает update и загружает схему заново. Файл только для чтения (data-editable="false")
// показывается без правки.
//
// Цветовую тему схемы выбирают на панели инструментов или в настройке
// drakonFlowcharts.colorTheme (webview/color-themes.js); шрифт и светлый или тёмный вариант
// темы берутся из VS Code и меняются вместе с ним.
(function () {
    "use strict"

    var vscodeApi = acquireVsCodeApi()
    var body = document.body
    var language = body.dataset.language || "en"
    var imagesPath = body.dataset.images || ""
    var translate = DrakonCommon.createTranslator(language)
    var text = DrakonCommon.isRussian(language)
        ? {
            zoomOut: "Уменьшить (Ctrl + колесо мыши)",
            zoomReset: "Масштаб 100%",
            zoomIn: "Увеличить (Ctrl + колесо мыши)",
            colorTheme: "Цветовая тема схемы",
            openAsText: "Открыть как текст",
            notJson: "Файл не разобран как JSON: ",
            notDiagram: "В файле нет поля items: это не схема ДРАКОН в формате DrakonHub.",
            empty: "Файл пуст.",
            widgetFailed: "Схему не удалось показать: ",
            undo: "Отменить (Ctrl+Z)",
            redo: "Повторить (Ctrl+Y)",
            silhouette: "Силуэт или примитив",
            icons: {
                action: "Действие (A)", question: "Вопрос (Q)", select: "Выбор (S)", "case": "Вариант (C)",
                foreach: "Цикл ДЛЯ (L)", branch: "Ветка силуэта (B)", insertion: "Вставка", comment: "Комментарий",
                shelf: "Полка", simpleinput: "Простой ввод", simpleoutput: "Простой вывод", input: "Ввод",
                output: "Вывод", parblock: "Параллельные процессы", par: "Добавить процесс", timer: "Таймер",
                pause: "Пауза", duration: "Длительность", process: "Процесс"
            },
            diagramName: "Название схемы",
            nameEmpty: "Название не может быть пустым",
            iconText: "Текст иконки",
            secondaryText: "Верхний текст",
            htmlSuffix: " (HTML)",
            link: "Ссылка",
            hint: "Подсказка над иконкой",
            hintMenu: "Подсказка…",
            description: "Описание схемы",
            descriptionMenu: "Описание схемы…",
            iconFormat: "Формат иконки",
            diagramFormat: "Формат схемы",
            styleFields: {
                iconBack: "Заливка", iconBorder: "Рамка", color: "Текст", internalLine: "Линия внутри иконки",
                background: "Фон", lines: "Линии", borderWidth: "Толщина рамки", textAlign: "Выравнивание текста"
            },
            byDefault: "по умолчанию",
            alignLeft: "слева",
            alignCenter: "по центру",
            alignRight: "справа",
            apply: "Применить",
            cancel: "Отмена"
        }
        : {
            zoomOut: "Zoom out (Ctrl + mouse wheel)",
            zoomReset: "Zoom 100%",
            zoomIn: "Zoom in (Ctrl + mouse wheel)",
            colorTheme: "Flowchart color theme",
            openAsText: "Open as Text",
            notJson: "The file is not valid JSON: ",
            notDiagram: "The file has no items field: it is not a DRAKON flowchart in DrakonHub format.",
            empty: "The file is empty.",
            widgetFailed: "Failed to show the flowchart: ",
            undo: "Undo (Ctrl+Z)",
            redo: "Redo (Ctrl+Y)",
            silhouette: "Silhouette or primitive",
            icons: {
                action: "Action (A)", question: "Question (Q)", select: "Choice (S)", "case": "Case (C)",
                foreach: "FOR loop (L)", branch: "Silhouette branch (B)", insertion: "Insertion", comment: "Comment",
                shelf: "Shelf", simpleinput: "Simple input", simpleoutput: "Simple output", input: "Input",
                output: "Output", parblock: "Parallel processes", par: "Add a process", timer: "Timer",
                pause: "Pause", duration: "Duration", process: "Process"
            },
            diagramName: "Flowchart name",
            nameEmpty: "The name cannot be empty",
            iconText: "Icon text",
            secondaryText: "Upper text",
            htmlSuffix: " (HTML)",
            link: "Link",
            hint: "Tooltip over the icon",
            hintMenu: "Tooltip…",
            description: "Flowchart description",
            descriptionMenu: "Flowchart description…",
            iconFormat: "Icon format",
            diagramFormat: "Flowchart format",
            styleFields: {
                iconBack: "Fill", iconBorder: "Border", color: "Text", internalLine: "Line inside the icon",
                background: "Background", lines: "Lines", borderWidth: "Border width", textAlign: "Text alignment"
            },
            byDefault: "default",
            alignLeft: "left",
            alignCenter: "center",
            alignRight: "right",
            apply: "Apply",
            cancel: "Cancel"
        }

    // Ступени масштаба — те же, что у виджета для Ctrl + колесо мыши
    var zoomLevels = [3300, 5000, 6700, 7500, 9000, 10000, 11000, 12000, 15000, 20000, 25000, 30000]
    var defaultZoom = 10000
    var linkIconSize = 20
    // Сдвиг мыши с нажатой левой кнопкой, после которого щелчок становится перетаскиванием
    var panThreshold = 4
    // Полосы прокрутки виджет рисует у правого и нижнего края; там левая кнопка остаётся его
    var scrollBarZone = 20

    // Панель вставки: картинка из vendor/drakonwidget/images, тип иконки виджета, физическая
    // клавиша (KeyboardEvent.code). Пустая запись — промежуток между группами
    var palette = [
        { image: "action.png", type: "action", code: "KeyA" },
        { image: "question.png", type: "question", code: "KeyQ" },
        { image: "select.png", type: "select", code: "KeyS" },
        { image: "case.png", type: "case", code: "KeyC" },
        { image: "foreach.png", type: "foreach", code: "KeyL" },
        null,
        { image: "silhouette.png", command: "silhouette" },
        { image: "branch.png", type: "branch", code: "KeyB" },
        null,
        { image: "insertion.png", type: "insertion" },
        { image: "comment.png", type: "comment" },
        { image: "shelf.png", type: "shelf" },
        { image: "sinput.png", type: "simpleinput" },
        { image: "soutput.png", type: "simpleoutput" },
        { image: "input.png", type: "input" },
        { image: "output.png", type: "output" },
        { image: "parblock.png", type: "parblock" },
        { image: "par.png", type: "par" },
        { image: "timer.png", type: "timer" },
        { image: "pause.png", type: "pause" },
        { image: "duration.png", type: "duration" },
        { image: "process.png", type: "process" }
    ]

    // Поля стиля в окне формата: цвет, толщина рамки, выравнивание текста
    var iconStyleFields = ["iconBack", "iconBorder", "color", "internalLine", "borderWidth", "textAlign"]
    var diagramStyleFields = ["background", "lines", "iconBack", "iconBorder", "color"]
    var colorFields = { iconBack: true, iconBorder: true, color: true, internalLine: true, background: true, lines: true }

    var widgets
    var drakon
    // Иконка под указателем: виджет сообщает о ней через getCursorForItem при движении мыши
    var hoveredItem = null
    // Указатель стоит над тем, что виджет перетаскивает или нажимает сам: «уши» ветки, маркер,
    // место вставки
    var widgetOwnsPress = false
    var saved = vscodeApi.getState() || {}
    var state = {
        text: null,
        diagram: null,
        fileName: "",
        // Оформление текста файла: отступ, перевод строки (shared/drakon-model.js)
        format: null,
        // Формат текста иконок для виджета: plain или html (webview/drakon-text.js)
        textFormat: "plain",
        editable: body.dataset.editable === "true",
        // Буфер обмена схем, общий для всех открытых схем; текст иконок в нём — в виде файла
        clipboard: undefined,
        zoom: saved.zoom || defaultZoom,
        colorTheme: DrakonColorThemes.isTheme(body.dataset.colorTheme)
            ? body.dataset.colorTheme
            : DrakonColorThemes.defaultId
    }

    function main() {
        widgets = createSimpleWidgets()
        widgets.init(translate)
        drakon = createDrakonWidget()

        initToolbar()
        initPalette()
        initPanning()
        initTooltips()
        initShortcuts()
        window.addEventListener("message", onMessage)
        window.addEventListener("resize", debounce(onResize, 200))

        // VS Code меняет класс body (vscode-light, vscode-dark, vscode-high-contrast) при смене
        // темы; переменные --vscode-* меняются вместе с ним
        new MutationObserver(onThemeChanged).observe(body, { attributes: true, attributeFilter: ["class"] })

        vscodeApi.postMessage({ type: "ready" })
    }

    function onMessage(evt) {
        var message = evt.data
        if (!message) {
            return
        }
        if (message.type === "update") {
            showText(String(message.text), String(message.fileName || ""))
        } else if (message.type === "colorTheme") {
            applyColorTheme(String(message.id))
        } else if (message.type === "clipboard") {
            state.clipboard = message.clipboard
        }
    }

    // Текст, совпадающий с последним известным панели, схему не перезагружает: так расширение
    // подтверждает правку, сделанную на схеме
    function showText(content, fileName) {
        if (content === state.text && fileName === state.fileName) {
            return
        }
        state.text = content
        state.fileName = fileName

        if (!content.trim()) {
            showMessage(text.empty)
            return
        }

        var diagram
        try {
            diagram = JSON.parse(content)
        } catch (ex) {
            showMessage(text.notJson + ex.message)
            return
        }

        if (!diagram || typeof diagram !== "object" || !diagram.items || typeof diagram.items !== "object") {
            showMessage(text.notDiagram)
            return
        }

        state.diagram = diagram
        state.format = DrakonModel.detectFormat(content)
        openDiagram()
    }

    function openDiagram() {
        hideMessage()
        var prepared = DrakonText.prepareForWidget(state.diagram)
        state.textFormat = prepared.textFormat
        renderWidget()
        var copy = prepared.diagram
        copy.access = state.editable ? "write" : "read"
        var sender = { pushEdit: onWidgetEdit, stop: function () { } }
        // Идентификатор схемы — имя файла: по нему виджет хранит прокрутку, и повторная загрузка
        // того же файла (после отмены правки или правки текста) прокрутку сохраняет
        drakon.setDiagram(state.fileName || "diagram", copy, sender, false)
            .then(function () {
                // Масштаб хранится в самом виджете; после перезагрузки панели — восстановить
                if (drakon.getZoom() !== state.zoom) {
                    drakon.setZoom(state.zoom)
                }
                updateZoomLabel()
            })
            .catch(function (ex) {
                console.error(ex)
                showMessage(text.widgetFailed + ex.message)
            })
    }

    // ---------------------------------------------------------------------------------------
    // Правка
    // ---------------------------------------------------------------------------------------

    // Правка от виджета: текст иконок переводится из вида виджета в вид файла
    function onWidgetEdit(edit) {
        DrakonModel.applyEdit(state.diagram, edit, function (name, value) {
            return DrakonText.formattedFields.indexOf(name) >= 0
                ? DrakonText.fromWidget(value, state.textFormat)
                : value
        })
        commitModel()
    }

    // Новый текст файла уходит расширению. Правка, после которой в схеме появился первый текст
    // HTML или пропал последний, меняет формат текста схемы: тогда схема загружается заново
    function commitModel() {
        var newText = DrakonModel.serialize(state.diagram, state.format)
        if (newText === state.text) {
            return
        }
        state.text = newText
        vscodeApi.postMessage({ type: "edit", text: newText })
        if ((state.textFormat === "html") !== DrakonText.usesHtml(state.diagram)) {
            openDiagram()
        }
    }

    function startEditContent(prim, readOnly) {
        if (readOnly) {
            widgets.largeBoxRo(prim.left, prim.top, "", widgetTextToPlain(prim.content))
            return
        }
        // Название схемы виджет всегда выводит обычным текстом
        if (prim.type === "header") {
            widgets.inputBox(prim.left, prim.top, text.diagramName, prim.content, nameNotEmpty)
                .then(function (name) {
                    if (name && name !== prim.content) {
                        drakon.setContent(prim.id, name)
                        drakon.redraw()
                    }
                })
            return
        }
        editFormatted(prim, prim.content, text.iconText, function (value) {
            drakon.setContent(prim.id, value)
        })
    }

    function startEditSecondary(prim, readOnly) {
        if (readOnly) {
            widgets.largeBoxRo(prim.left, prim.top, "", widgetTextToPlain(prim.secondary))
            return
        }
        editFormatted(prim, prim.secondary, text.secondaryText, function (value) {
            drakon.setSecondary(prim.id, value)
        })
    }

    // Окно правки показывает текст в виде файла (DrakonText.editForm); новый текст виджет
    // получает в своём виде
    function editFormatted(prim, widgetValue, title, apply) {
        var form = DrakonText.editForm(DrakonText.fromWidget(widgetValue || "", state.textFormat))
        widgets.largeBox(prim.left, prim.top, form.html ? title + text.htmlSuffix : title, form.text)
            .then(function (value) {
                if (value !== undefined && value !== form.text) {
                    apply(DrakonText.toWidget(value, state.textFormat))
                }
            })
    }

    function startEditLink(prim, readOnly) {
        if (readOnly) {
            widgets.largeBoxRo(prim.left, prim.top, "", prim.link)
            return
        }
        widgets.largeBox(prim.left, prim.top, text.link, prim.link || "")
            .then(function (value) {
                if (value !== undefined && value !== (prim.link || "")) {
                    drakon.setLink(prim.id, value.trim())
                }
            })
    }

    function nameNotEmpty(value) {
        return (value || "").trim() ? undefined : text.nameEmpty
    }

    // Текст HTML окно просмотра показывает обычным текстом
    function widgetTextToPlain(value) {
        return DrakonText.toPlain(DrakonText.fromWidget(value, state.textFormat))
    }

    // Подсказку (hint) и описание схемы (description) виджет не знает: их правка меняет только
    // модель файла
    function editHint(id, x, y) {
        var item = state.diagram.items[id]
        if (!item || typeof item !== "object") {
            return
        }
        var old = typeof item.hint === "string" ? item.hint : ""
        widgets.largeBox(x, y, text.hint, old).then(function (value) {
            if (value === undefined || value === old) {
                return
            }
            if (value.trim()) {
                item.hint = value
            } else {
                delete item.hint
            }
            commitModel()
        })
    }

    function editDescription(x, y) {
        var form = DrakonText.editForm(state.diagram.description)
        widgets.largeBox(x, y, form.html ? text.description + text.htmlSuffix : text.description, form.text)
            .then(function (value) {
                if (value === undefined || value === form.text) {
                    return
                }
                if (value.trim()) {
                    state.diagram.description = value
                } else {
                    delete state.diagram.description
                }
                commitModel()
            })
    }

    // Пункты меню, которых нет у виджета: подсказка у иконки, описание у заголовка
    function showContextMenu(x, y, items, prim) {
        var menu = items.slice()
        if (state.editable && prim) {
            if (prim.type === "header") {
                menu.push({ type: "separator" })
                menu.push({ type: "item", text: text.descriptionMenu, action: function () { editDescription(x, y) } })
            } else if (prim.id && state.diagram.items[prim.id]) {
                menu.push({ type: "separator" })
                menu.push({ type: "item", text: text.hintMenu, action: function () { editHint(prim.id, x, y) } })
            }
        }
        widgets.showContextMenu(x, y, menu, prim)
    }

    // Формат иконок: стиль каждой иконки — её собственный стиль из файла с полями из окна.
    // Поля, которых нет в окне (шрифт, тень из DrakonHub), сохраняются
    function startEditStyle(ids, oldStyle, x, y, accepted) {
        var fields = iconStyleFields.filter(function (name) { return accepted && accepted[name] })
        var first = parseStyle(itemStyle(ids[0]))
        showStyleDialog(x, y, text.iconFormat, fields, first, function (changes) {
            ids.forEach(function (id) {
                var style = applyStyleChanges(parseStyle(itemStyle(id)), changes)
                drakon.setStyle([id], isEmpty(style) ? "" : style)
            })
        })
    }

    function startEditDiagramStyle(oldStyle, x, y) {
        var current = parseStyle(state.diagram.style)
        showStyleDialog(x, y, text.diagramFormat, diagramStyleFields, current, function (changes) {
            var style = applyStyleChanges(current, changes)
            drakon.setDiagramStyle(isEmpty(style) ? "" : style)
        })
    }

    function itemStyle(id) {
        var item = state.diagram.items[id]
        return item && typeof item === "object" ? item.style : undefined
    }

    function parseStyle(value) {
        if (value && typeof value === "object") {
            return Object.assign({}, value)
        }
        if (typeof value === "string" && value.trim()) {
            try {
                var parsed = JSON.parse(value)
                return parsed && typeof parsed === "object" ? parsed : {}
            } catch (ex) {
                return {}
            }
        }
        return {}
    }

    // changes: поле → значение; значение undefined снимает поле
    function applyStyleChanges(style, changes) {
        var result = Object.assign({}, style)
        for (var name in changes) {
            if (changes[name] === undefined) {
                delete result[name]
            } else {
                result[name] = changes[name]
            }
        }
        return result
    }

    function isEmpty(object) {
        return Object.keys(object).length === 0
    }

    // Окно формата: у каждого поля переключатель «по умолчанию» и значение
    function showStyleDialog(x, y, title, fields, current, apply) {
        closeStyleDialog()
        var overlay = document.createElement("div")
        overlay.id = "style-dialog-overlay"
        var dialog = document.createElement("div")
        dialog.id = "style-dialog"
        dialog.setAttribute("role", "dialog")
        dialog.setAttribute("aria-label", title)
        var heading = document.createElement("div")
        heading.className = "style-dialog-title"
        heading.textContent = title
        dialog.appendChild(heading)

        var controls = fields.map(function (name) {
            return addStyleRow(dialog, name, current[name])
        })

        var buttons = document.createElement("div")
        buttons.className = "style-dialog-buttons"
        var applyButton = createDialogButton(text.apply, "primary")
        var cancelButton = createDialogButton(text.cancel, "")
        buttons.appendChild(applyButton)
        buttons.appendChild(cancelButton)
        dialog.appendChild(buttons)

        applyButton.addEventListener("click", function () {
            var changes = {}
            controls.forEach(function (control) {
                changes[control.name] = control.read()
            })
            closeStyleDialog()
            apply(changes)
        })
        cancelButton.addEventListener("click", closeStyleDialog)
        overlay.addEventListener("pointerdown", function (evt) {
            if (evt.target === overlay) {
                closeStyleDialog()
            }
        })
        dialog.addEventListener("keydown", function (evt) {
            if (evt.key === "Escape") {
                evt.stopPropagation()
                closeStyleDialog()
            }
        })

        overlay.appendChild(dialog)
        body.appendChild(overlay)
        var rect = dialog.getBoundingClientRect()
        dialog.style.left = Math.max(4, Math.min(x, window.innerWidth - rect.width - 4)) + "px"
        dialog.style.top = Math.max(4, Math.min(y, window.innerHeight - rect.height - 4)) + "px"
        applyButton.focus()
    }

    function addStyleRow(dialog, name, value) {
        var row = document.createElement("label")
        row.className = "style-dialog-row"
        var caption = document.createElement("span")
        caption.textContent = text.styleFields[name] || name
        row.appendChild(caption)

        var input
        var read
        if (colorFields[name]) {
            var useDefault = document.createElement("input")
            useDefault.type = "checkbox"
            input = document.createElement("input")
            input.type = "color"
            var hex = toHexColor(value)
            useDefault.checked = !hex
            input.value = hex || "#808080"
            input.disabled = !hex
            useDefault.addEventListener("change", function () { input.disabled = useDefault.checked })
            var defaultLabel = document.createElement("span")
            defaultLabel.className = "style-dialog-default"
            defaultLabel.appendChild(useDefault)
            defaultLabel.appendChild(document.createTextNode(text.byDefault))
            row.appendChild(input)
            row.appendChild(defaultLabel)
            read = function () { return useDefault.checked ? undefined : input.value }
        } else {
            input = document.createElement("select")
            var options = name === "borderWidth"
                ? [["", text.byDefault], ["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"]]
                : [["", text.byDefault], ["left", text.alignLeft], ["center", text.alignCenter], ["right", text.alignRight]]
            options.forEach(function (option) {
                var element = document.createElement("option")
                element.value = option[0]
                element.textContent = option[1]
                input.appendChild(element)
            })
            input.value = value === undefined || value === null ? "" : String(value)
            row.appendChild(input)
            read = function () {
                if (!input.value) {
                    return undefined
                }
                return name === "borderWidth" ? Number(input.value) : input.value
            }
        }
        input.setAttribute("aria-label", text.styleFields[name] || name)
        dialog.appendChild(row)
        return { name: name, read: read }
    }

    function createDialogButton(caption, kind) {
        var button = document.createElement("button")
        button.type = "button"
        button.textContent = caption
        if (kind) {
            button.className = kind
        }
        return button
    }

    function closeStyleDialog() {
        var overlay = document.getElementById("style-dialog-overlay")
        if (overlay) {
            overlay.remove()
        }
    }

    // Цвет CSS в виде #rrggbb для поля выбора цвета; пустое значение — undefined
    function toHexColor(value) {
        if (typeof value !== "string" || !value.trim()) {
            return undefined
        }
        var context = document.createElement("canvas").getContext("2d")
        context.fillStyle = "#000000"
        context.fillStyle = value
        var color = context.fillStyle
        return /^#[0-9a-f]{6}$/i.test(color) ? color : undefined
    }

    // Буфер обмена: виджет кладёт в него копию иконок, текст которых переводится в вид файла.
    // Расширение рассылает буфер всем открытым схемам, поэтому иконки можно перенести из одной
    // схемы в другую, в том числе между схемами с обычным текстом и с HTML
    function setClipboard(type, content) {
        state.clipboard = { type: type, content: convertClipboard(content, DrakonText.fromWidget) }
        vscodeApi.postMessage({ type: "setClipboard", clipboard: state.clipboard })
    }

    function getClipboard() {
        if (!state.clipboard) {
            return undefined
        }
        return {
            type: state.clipboard.type,
            content: convertClipboard(state.clipboard.content, DrakonText.toWidget)
        }
    }

    function convertClipboard(content, convert) {
        var copy = JSON.parse(JSON.stringify(content || {}))
        var items = Array.isArray(copy.items) ? copy.items : []
        items.forEach(function (item) {
            DrakonText.formattedFields.forEach(function (field) {
                if (item && typeof item[field] === "string") {
                    item[field] = convert(item[field], state.textFormat)
                }
            })
        })
        // Названия веток, на которые ведут адреса скопированной ветки
        if (copy.targets && typeof copy.targets === "object") {
            for (var id in copy.targets) {
                if (typeof copy.targets[id] === "string") {
                    copy.targets[id] = convert(copy.targets[id], state.textFormat)
                }
            }
        }
        return copy
    }

    // ---------------------------------------------------------------------------------------
    // Панель вставки и клавиши
    // ---------------------------------------------------------------------------------------

    function initPalette() {
        var panel = get("palette")
        if (!state.editable) {
            return
        }
        addPaletteButton(panel, "undo.png", text.undo, function () { vscodeApi.postMessage({ type: "undo" }) })
        addPaletteButton(panel, "redo.png", text.redo, function () { vscodeApi.postMessage({ type: "redo" }) })
        addPaletteSpace(panel)
        palette.forEach(function (entry) {
            if (!entry) {
                addPaletteSpace(panel)
            } else if (entry.command === "silhouette") {
                addPaletteButton(panel, entry.image, text.silhouette, function () { drakon.toggleSilhouette() })
            } else {
                addPaletteButton(panel, entry.image, text.icons[entry.type], function () {
                    drakon.showInsertionSockets(entry.type)
                })
            }
        })
    }

    function addPaletteButton(panel, image, title, action) {
        var button = document.createElement("button")
        button.type = "button"
        button.title = title
        button.setAttribute("aria-label", title)
        button.dataset.image = image
        var picture = document.createElement("img")
        picture.src = imagesPath + image
        picture.alt = ""
        button.appendChild(picture)
        // Щелчок по кнопке не забирает фокус: клавиши правки остаются за схемой
        button.addEventListener("mousedown", function (evt) { evt.preventDefault() })
        button.addEventListener("click", function () {
            if (state.diagram && get("message").hidden) {
                action()
            }
        })
        panel.appendChild(button)
    }

    function addPaletteSpace(panel) {
        var space = document.createElement("div")
        space.className = "palette-space"
        panel.appendChild(space)
    }

    // Клавиши правки работают, когда фокус на схеме, а не в поле ввода или окне. Буквы вставки и
    // сочетания с Ctrl сверяются по физической клавише (KeyboardEvent.code): в русской раскладке
    // клавиша A даёт «ф». Escape убирает места вставки.
    //
    // Ctrl+C, Ctrl+X и Ctrl+V (Cmd на macOS) веб-панель обрабатывает сама и не передаёт VS Code:
    // буфер обмена у схем свой, а событие paste по Ctrl+V до веб-панели без поля ввода не доходит.
    // События copy, cut и paste (меню «Правка» VS Code) обрабатываются так же. Ctrl+Z, Ctrl+Y и
    // Ctrl+S уходят VS Code: отмену, повтор и сохранение выполняет он. Отмена и повтор в поле ввода
    // окна правки текста относятся к самому полю: такое нажатие не доходит до обработчика VS Code
    // на window, и браузер отменяет набор в поле
    function initShortcuts() {
        var keys = {
            Delete: function () { drakon.deleteSelection() },
            Backspace: function () { drakon.deleteSelection() },
            Enter: function () { drakon.editContent() },
            Escape: function () { drakon.redraw() },
            ArrowUp: function () { drakon.arrowUp() },
            ArrowDown: function () { drakon.arrowDown() },
            ArrowLeft: function () { drakon.arrowLeft() },
            ArrowRight: function () { drakon.arrowRight() }
        }
        var codes = {}
        palette.forEach(function (entry) {
            if (entry && entry.code) {
                codes[entry.code] = function () { drakon.showInsertionSockets(entry.type) }
            }
        })
        // Сочетания с Ctrl: действие и признак «только при правке»
        var clipboardCodes = {
            KeyC: { editOnly: false, run: function () { drakon.copySelection() } },
            KeyX: { editOnly: true, run: function () { drakon.cutSelection() } },
            KeyV: { editOnly: true, run: function () { drakon.showPaste() } }
        }

        document.addEventListener("keydown", function (evt) {
            if (isUndoRedoKey(evt) && isTextField(evt.target)) {
                evt.stopPropagation()
                return
            }
            if (evt.altKey || !canUseKeys(evt)) {
                return
            }
            if (evt.ctrlKey || evt.metaKey) {
                var command = evt.shiftKey ? undefined : clipboardCodes[evt.code]
                if (command && (state.editable || !command.editOnly)) {
                    evt.preventDefault()
                    evt.stopPropagation()
                    command.run()
                }
                return
            }
            if (!state.editable) {
                return
            }
            var action = keys[evt.key] || codes[evt.code]
            if (action) {
                evt.preventDefault()
                action()
            }
        })
        document.addEventListener("copy", function (evt) {
            if (canUseKeys(evt)) {
                evt.preventDefault()
                drakon.copySelection()
            }
        })
        document.addEventListener("cut", function (evt) {
            if (state.editable && canUseKeys(evt)) {
                evt.preventDefault()
                drakon.cutSelection()
            }
        })
        document.addEventListener("paste", function (evt) {
            if (state.editable && canUseKeys(evt)) {
                evt.preventDefault()
                drakon.showPaste()
            }
        })
    }

    function canUseKeys(evt) {
        if (!state.diagram || !get("message").hidden || hasPopup()) {
            return false
        }
        var target = evt.target
        var tag = target && target.tagName ? target.tagName.toLowerCase() : ""
        return !(isTextField(target) || tag === "select")
    }

    function isTextField(target) {
        var tag = target && target.tagName ? target.tagName.toLowerCase() : ""
        return tag === "input" || tag === "textarea" || !!(target && target.isContentEditable)
    }

    // Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z (Cmd на macOS) в любой раскладке
    function isUndoRedoKey(evt) {
        return (evt.ctrlKey || evt.metaKey) && !evt.altKey && (evt.code === "KeyZ" || evt.code === "KeyY")
    }

    function hasPopup() {
        return (widgets.popups && widgets.popups.length > 0) || !!document.getElementById("style-dialog-overlay")
    }

    // ---------------------------------------------------------------------------------------
    // Виджет и тема
    // ---------------------------------------------------------------------------------------

    function renderWidget() {
        var area = get("editor-area")
        var rect = area.getBoundingClientRect()
        area.innerHTML = ""
        area.appendChild(drakon.render(rect.width, rect.height, buildConfig()))
    }

    function buildConfig() {
        var fontFamily = cssVar("--vscode-font-family") || "Arial, sans-serif"
        var config = {
            theme: buildTheme(),
            font: "14px " + fontFamily,
            headerFont: "bold 18px " + fontFamily,
            branchFont: "bold 14px " + fontFamily,
            canvasLabels: "14px " + fontFamily,
            maxWidth: 300,
            imagePath: imagesPath,
            textFormat: state.textFormat,
            canvasIcons: false,
            canSelect: true,
            centerContent: false,
            drawZones: false,
            translate: translate,
            startEditContent: startEditContent,
            startEditSecondary: startEditSecondary,
            startEditLink: startEditLink,
            startEditStyle: startEditStyle,
            startEditDiagramStyle: startEditDiagramStyle,
            showContextMenu: showContextMenu,
            getClipboard: getClipboard,
            setClipboard: setClipboard,
            onItemClick: onItemClick,
            getCursorForItem: getCursorForItem,
            onZoomChanged: onZoomChanged
        }
        return DrakonCommon.applyLabels(config, language)
    }

    function buildTheme() {
        return DrakonColorThemes.buildTheme(state.colorTheme, {
            dark: isDarkTheme(),
            cssVar: cssVar
        })
    }

    // VS Code ставит body класс темы: vscode-light, vscode-dark, vscode-high-contrast
    // (тёмная высокой контрастности) или vscode-high-contrast-light
    function isDarkTheme() {
        var classes = body.classList
        return classes.contains("vscode-dark")
            || (classes.contains("vscode-high-contrast") && !classes.contains("vscode-high-contrast-light"))
    }

    function cssVar(name) {
        return getComputedStyle(body).getPropertyValue(name).trim()
    }

    // Свои классы оформления (dark-theme, editing) панель ставит элементу html, а не body: за
    // классами body следит наблюдатель смены темы VS Code
    function onThemeChanged() {
        document.documentElement.classList.toggle("dark-theme", isDarkTheme())
        refreshDiagram()
    }

    function applyColorTheme(id) {
        if (!DrakonColorThemes.isTheme(id) || id === state.colorTheme) {
            return
        }
        state.colorTheme = id
        get("color-theme-select").value = id
        refreshDiagram()
    }

    // Новые цвета и шрифт без повторной загрузки схемы: масштаб и прокрутка сохраняются
    function refreshDiagram() {
        if (state.diagram && get("message").hidden) {
            renderWidget()
            drakon.redraw()
        }
    }

    function onResize() {
        refreshDiagram()
    }

    // ---------------------------------------------------------------------------------------
    // Ссылки
    // ---------------------------------------------------------------------------------------

    // Значок ссылки у действия открывает её средствами VS Code
    function onItemClick(prim, pos) {
        if (prim.type === "action" && prim.link && onLinkHotspot(prim, pos)) {
            vscodeApi.postMessage({ type: "openLink", link: prim.link })
        }
    }

    function getCursorForItem(prim, pos) {
        hoveredItem = prim
        if (prim.type === "action" && prim.link && onLinkHotspot(prim, pos)) {
            return "pointer"
        }
        return "grab"
    }

    function onLinkHotspot(prim, pos) {
        var padding = 10
        return pos.x > prim.diagramLeft
            && pos.x < prim.diagramLeft + linkIconSize + padding * 2
            && pos.y > prim.diagramTop
            && pos.y < prim.diagramTop + prim.diagramHeight
    }

    // ---------------------------------------------------------------------------------------
    // Перетаскивание схемы
    // ---------------------------------------------------------------------------------------

    // Схему двигают левой кнопкой мыши. Виджет на перетаскивание левой кнопкой по фону рисует
    // рамку выделения, а схему двигает средней кнопкой. Поэтому панель перехватывает нажатие
    // левой кнопки раньше виджета: если мышь сдвинулась больше порога, виджет получает нажатие
    // средней кнопки в точке исходного нажатия и дальше двигает схему сам; если кнопку
    // отпустили без сдвига, виджет получает нажатие левой кнопки и отпускание — обычный щелчок.
    // Нажатие с Shift, Ctrl, Alt остаётся виджету: Shift + перетаскивание рисует рамку
    // выделения. Над «ушами» ветки, маркером и местом вставки нажатие тоже остаётся виджету: их
    // он перетаскивает и нажимает сам.
    function initPanning() {
        var area = get("editor-area")
        var press = null

        area.addEventListener("pointerdown", function (evt) {
            // Нажатие, которое панель передаёт виджету сама, проходит без изменений
            if (!evt.isTrusted) {
                return
            }
            press = null
            if (evt.pointerType !== "mouse" || evt.button !== 0 || widgetOwnsPress
                || evt.ctrlKey || evt.shiftKey || evt.altKey || evt.metaKey || onScrollBar(area, evt)) {
                return
            }
            evt.stopPropagation()
            press = { target: evt.target, pointerId: evt.pointerId, x: evt.clientX, y: evt.clientY, panning: false }
        }, true)

        area.addEventListener("pointermove", function (evt) {
            if (!press || !evt.isTrusted || press.panning) {
                return
            }
            if (Math.abs(evt.clientX - press.x) <= panThreshold && Math.abs(evt.clientY - press.y) <= panThreshold) {
                evt.stopPropagation()
                return
            }
            press.panning = true
            area.classList.add("panning")
            replayPress(press, 1)
        }, true)

        area.addEventListener("pointerup", function (evt) {
            if (!press || !evt.isTrusted) {
                return
            }
            if (!press.panning) {
                replayPress(press, 0)
            }
            area.classList.remove("panning")
            press = null
        }, true)

        area.addEventListener("pointercancel", function () {
            area.classList.remove("panning")
            press = null
        }, true)

        // Указатель после обработки движения виджетом: над иконкой его задаёт getCursorForItem
        // (hoveredItem), над пустым местом виджет ставит обычный указатель, над «ушами», маркером
        // и местом вставки — свой. Над пустым местом схему можно взять, указатель — «рука»
        area.addEventListener("pointermove", function (evt) {
            if (press) {
                return
            }
            var style = evt.target.style
            var cursor = style ? style.cursor : ""
            widgetOwnsPress = !hoveredItem && cursor !== "" && cursor !== "default"
            if (style && cursor === "default") {
                style.cursor = "grab"
            }
        })
    }

    function replayPress(press, button) {
        press.target.dispatchEvent(new PointerEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: press.pointerId,
            pointerType: "mouse",
            isPrimary: true,
            button: button,
            buttons: button === 1 ? 4 : 1,
            clientX: press.x,
            clientY: press.y
        }))
    }

    function onScrollBar(area, evt) {
        var rect = area.getBoundingClientRect()
        return rect.right - evt.clientX <= scrollBarZone || rect.bottom - evt.clientY <= scrollBarZone
    }

    // ---------------------------------------------------------------------------------------
    // Всплывающие подсказки
    // ---------------------------------------------------------------------------------------

    // Над заголовком схемы — описание схемы (поле description файла), над иконкой — её поле
    // hint. Поле hint — расширение формата: DrakonWidget его не показывает и не правит,
    // DrakonHub при правке иконки сохраняет. Описание, написанное в DrakonHub, хранится как
    // HTML и выводится обычным текстом. Подсказка — атрибут title элемента под
    // указателем. Виджет обрабатывает движение мыши на своём элементе: до него панель
    // сбрасывает запомненную иконку, после него ставит подсказку по иконке, которую виджет
    // передал в getCursorForItem
    function initTooltips() {
        var area = get("editor-area")
        area.addEventListener("pointermove", function () {
            hoveredItem = null
        }, true)
        area.addEventListener("pointermove", function (evt) {
            var tooltip = tooltipFor(hoveredItem)
            if (evt.target.title !== tooltip) {
                evt.target.title = tooltip
            }
        })
    }

    function tooltipFor(prim) {
        if (!prim || !state.diagram) {
            return ""
        }
        var source = prim.type === "header"
            ? state.diagram.description
            : hintOf(state.diagram.items[prim.id])
        return DrakonText.toPlain(source).trim()
    }

    // Иконку под указателем виджет называет идентификатором элемента items файла
    function hintOf(item) {
        return item && typeof item === "object" ? item.hint : undefined
    }

    // ---------------------------------------------------------------------------------------
    // Панель масштаба и сообщения
    // ---------------------------------------------------------------------------------------

    function initToolbar() {
        document.documentElement.classList.toggle("dark-theme", isDarkTheme())
        var select = get("color-theme-select")
        DrakonColorThemes.themeNames(language).forEach(function (theme) {
            var option = document.createElement("option")
            option.value = theme.id
            option.textContent = theme.name
            select.appendChild(option)
        })
        select.value = state.colorTheme
        select.title = text.colorTheme
        select.setAttribute("aria-label", text.colorTheme)
        select.addEventListener("change", function () {
            var id = select.value
            if (id === state.colorTheme) {
                return
            }
            applyColorTheme(id)
            // Расширение записывает выбор в настройку drakonFlowcharts.colorTheme, и тема меняется
            // во всех открытых схемах
            vscodeApi.postMessage({ type: "setColorTheme", id: id })
        })

        setButton("zoom-out-button", text.zoomOut, function () { stepZoom(-1) })
        setButton("zoom-reset-button", text.zoomReset, function () { setZoom(defaultZoom) })
        setButton("zoom-in-button", text.zoomIn, function () { stepZoom(1) })
        setButton("open-text-button", text.openAsText, openAsText)
        var messageButton = get("message-open-text-button")
        messageButton.textContent = text.openAsText
        messageButton.addEventListener("click", openAsText)
    }

    function setButton(id, title, action) {
        var button = get(id)
        button.title = title
        button.setAttribute("aria-label", title)
        button.addEventListener("click", action)
    }

    function openAsText() {
        vscodeApi.postMessage({ type: "openAsText" })
    }

    function stepZoom(direction) {
        var current = drakon.getZoom()
        var next = current
        if (direction > 0) {
            for (var i = 0; i < zoomLevels.length; i++) {
                if (zoomLevels[i] > current) {
                    next = zoomLevels[i]
                    break
                }
            }
        } else {
            for (var j = zoomLevels.length - 1; j >= 0; j--) {
                if (zoomLevels[j] < current) {
                    next = zoomLevels[j]
                    break
                }
            }
        }
        setZoom(next)
    }

    function setZoom(zoom) {
        if (!state.diagram) {
            return
        }
        drakon.setZoom(zoom)
        onZoomChanged(zoom)
    }

    function onZoomChanged(zoom) {
        state.zoom = zoom
        vscodeApi.setState({ zoom: zoom })
        updateZoomLabel()
    }

    function updateZoomLabel() {
        get("zoom-reset-button").textContent = Math.round(state.zoom / 100) + "%"
    }

    function showMessage(message) {
        get("editor-area").innerHTML = ""
        get("message-text").textContent = message
        get("message").hidden = false
        get("toolbar").hidden = true
        get("palette").hidden = true
        document.documentElement.classList.remove("editing")
    }

    function hideMessage() {
        get("message").hidden = true
        get("toolbar").hidden = false
        get("palette").hidden = !state.editable
        document.documentElement.classList.toggle("editing", state.editable)
    }

    function get(id) {
        var element = document.getElementById(id)
        if (!element) {
            throw new Error("Element not found: " + id)
        }
        return element
    }

    function debounce(action, delay) {
        var timer
        return function () {
            clearTimeout(timer)
            timer = setTimeout(action, delay)
        }
    }

    main()
})()
