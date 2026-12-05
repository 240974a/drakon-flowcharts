// Тестовая страница DrakonWidget: открыть файл .drakon, показать и править диаграмму, сохранить.
//
// Страница проверяет то, на чём будет держаться расширение VS Code:
// - виджет понимает наши файлы .drakon без перевода формата;
// - правки виджет сообщает списком изменений элементов (pushEdit), и по ним модель файла
//   обновляется без перестроения всего JSON: порядок ключей сохраняется, diff в git остаётся
//   коротким.
(function () {
    "use strict"

    var imagesPath = "../vendor/drakonwidget/images/"
    var defaultSample = "../samples/ru/atm-withdrawal.drakon"
    var linkIconSize = 20
    var language = "ru"
    var translate = DrakonCommon.createTranslator(language)

    // Темы виджета; набор ключей — как в примере DrakonWidget (js/themes.js)
    var themes = [
        {
            id: "strict",
            name: "Строгая",
            maxWidth: 300,
            theme: {
                lineWidth: 1,
                background: "#afddfa",
                iconBorder: "#b0c0e0",
                iconBack: "white",
                shadowColor: "rgba(0, 0, 50, 0.15)"
            }
        },
        {
            id: "classic",
            name: "Классическая",
            maxWidth: 300,
            theme: {
                lineWidth: 1,
                background: "#97D3E1",
                iconBorder: "black",
                iconBack: "white",
                shadowColor: ""
            }
        },
        {
            id: "dark",
            name: "Тёмная (как VS Code)",
            maxWidth: 300,
            theme: {
                lineWidth: 1,
                background: "#1e1e1e",
                lines: "#c8c8c8",
                iconBorder: "#6e6e6e",
                // Разделитель внутри иконки (полка, верхний текст); по умолчанию у виджета чёрный
                internalLine: "#6e6e6e",
                iconBack: "#2d2d30",
                color: "#d4d4d4",
                // Текст на фоне диаграммы: подписи «Да» и «Нет» у вопросов
                backText: "#d4d4d4",
                shadowColor: "",
                icons: {
                    question: { iconBack: "#264f78" },
                    select: { iconBack: "#264f78" },
                    branch: { iconBack: "#3a3d41" },
                    end: { iconBack: "#3a3d41" },
                    header: { iconBack: "#3a3d41" }
                }
            }
        }
    ]

    var widgets
    var drakon

    // Модель открытого файла: её и сохраняем; виджету передаётся глубокая копия
    var state = {
        diagram: null,
        fileName: "",
        diagramId: "",
        dirty: false,
        mode: "write",
        themeId: "strict",
        zoom: 10000
    }

    function main() {
        widgets = createSimpleWidgets()
        widgets.init(translate)
        drakon = createDrakonWidget()

        initTopBar()
        initLeftToolbar()
        initShortcuts()
        initDragAndDrop()
        window.addEventListener("resize", debounce(onResize, 300))
        window.addEventListener("beforeunload", function (evt) {
            if (state.dirty) {
                evt.preventDefault()
                evt.returnValue = ""
            }
        })

        loadInitialDiagram()
    }

    // ---------------------------------------------------------------------------------------
    // Загрузка и сохранение
    // ---------------------------------------------------------------------------------------

    // Через http страница открывает образец (или файл из параметра ?file=); при открытии
    // через file:// браузер запрещает fetch, и файл выбирается кнопкой «Открыть…»
    function loadInitialDiagram() {
        var params = new URLSearchParams(location.search)
        var path = params.get("file") || defaultSample
        if (location.protocol === "file:") {
            showEmpty("Откройте файл .drakon кнопкой «Открыть…» или перетащите его на страницу")
            return
        }

        fetch(path)
            .then(function (response) {
                if (!response.ok) {
                    throw new Error("HTTP " + response.status)
                }
                return response.text()
            })
            .then(function (text) {
                openText(text, path.split("/").pop())
            })
            .catch(function (ex) {
                console.error(ex)
                showEmpty("Не удалось загрузить " + path + ": " + ex.message)
            })
    }

    function openText(text, fileName) {
        var diagram
        try {
            diagram = JSON.parse(text)
        } catch (ex) {
            widgets.showErrorSnack("Файл " + fileName + " — не JSON: " + ex.message)
            return
        }

        if (!diagram || typeof diagram !== "object" || !diagram.items) {
            widgets.showErrorSnack("В файле " + fileName + " нет поля items: это не диаграмма .drakon")
            return
        }

        state.diagram = diagram
        state.fileName = fileName
        state.diagramId = fileName
        setDirty(false)
        get("edit-log").textContent = ""
        openDiagram()
    }

    function openDiagram() {
        renderWidget()
        var copy = JSON.parse(JSON.stringify(state.diagram))
        copy.access = state.mode
        // canReuseUndo = false: после повторного открытия файла старый список отмены не нужен.
        // setDiagram асинхронный (ждёт загрузки картинок); масштаб хранится в самом виджете
        // и переживает render, поэтому здесь он не задаётся
        drakon.setDiagram(state.diagramId, copy, createEditSender(), false)
            .then(updateJsonView)
            .catch(function (ex) {
                console.error(ex)
                widgets.showErrorSnack("Виджет не открыл диаграмму: " + ex.message)
            })
    }

    function saveDiagram() {
        if (!state.diagram) {
            return
        }

        var blob = new Blob([serialize(state.diagram)], { type: "application/json" })
        var link = document.createElement("a")
        link.href = URL.createObjectURL(blob)
        link.download = state.fileName || "diagram.drakon"
        document.body.appendChild(link)
        link.click()
        link.remove()
        setTimeout(function () { URL.revokeObjectURL(link.href) }, 1000)
        setDirty(false)
    }

    // Отступ в два пробела — как в образцах samples/
    function serialize(diagram) {
        return JSON.stringify(diagram, null, 2) + "\n"
    }

    function showEmpty(message) {
        var area = get("editor-area")
        area.innerHTML = ""
        var hint = document.createElement("div")
        hint.style.padding = "40px"
        hint.style.color = "#555"
        hint.textContent = message
        area.appendChild(hint)
        setStatus("")
    }

    // ---------------------------------------------------------------------------------------
    // Правки от виджета
    // ---------------------------------------------------------------------------------------

    function createEditSender() {
        return {
            pushEdit: pushEdit,
            stop: function () { }
        }
    }

    // Правка — список изменений: { id, op: insert | update | delete, fields }.
    // Изменение без id относится к свойствам самой диаграммы (name, params, style)
    function pushEdit(edit) {
        appendLog(edit)
        for (var change of edit.changes) {
            if (change.id) {
                applyItemChange(state.diagram, change)
            } else {
                Object.assign(state.diagram, change.fields)
            }
        }
        setDirty(true)
        updateJsonView()
    }

    // Object.assign сохраняет позицию существующих ключей, новые ключи добавляются в конец
    function applyItemChange(diagram, change) {
        if (!diagram.items) {
            diagram.items = {}
        }

        switch (change.op) {
            case "insert":
                diagram.items[change.id] = change.fields
                break
            case "update":
                if (!diagram.items[change.id]) {
                    diagram.items[change.id] = {}
                }
                Object.assign(diagram.items[change.id], change.fields)
                removeEmptyFields(diagram.items[change.id], change.fields)
                break
            case "delete":
                delete diagram.items[change.id]
                break
            default:
                widgets.showErrorSnack("Неизвестная операция правки: " + change.op)
        }
    }

    // Виджет снимает поле значением "" или null; в файле такое поле не хранится
    function removeEmptyFields(item, fields) {
        for (var key in fields) {
            if (fields[key] === "" || fields[key] === null || fields[key] === undefined) {
                delete item[key]
            }
        }
    }

    function appendLog(edit) {
        var log = get("edit-log")
        var time = new Date().toLocaleTimeString("ru-RU")
        log.textContent += "// " + time + "\n" + JSON.stringify(edit, null, 2) + "\n\n"
        log.scrollTop = log.scrollHeight
        console.log("pushEdit", edit)
    }

    function updateJsonView() {
        if (get("side-panel").classList.contains("visible") && state.diagram) {
            get("json-view").textContent = serialize(state.diagram)
        }
    }

    function setDirty(dirty) {
        state.dirty = dirty
        setStatus(state.fileName)
    }

    function setStatus(text) {
        var status = get("file-status")
        status.textContent = text
        status.title = text
        status.classList.toggle("dirty", state.dirty && !!text)
    }

    // ---------------------------------------------------------------------------------------
    // Виджет
    // ---------------------------------------------------------------------------------------

    function renderWidget() {
        var area = get("editor-area")
        var rect = area.getBoundingClientRect()
        area.innerHTML = ""
        var element = drakon.render(rect.width, rect.height, buildConfig())
        area.appendChild(element)
    }

    function buildConfig() {
        var theme = findTheme(state.themeId)
        var config = JSON.parse(JSON.stringify(theme))
        config.startEditContent = startEditContent
        config.startEditSecondary = startEditSecondary
        config.startEditLink = startEditLink
        config.startEditStyle = startEditStyle
        config.startEditDiagramStyle = startEditDiagramStyle
        config.showContextMenu = showContextMenu
        config.onItemClick = onItemClick
        config.getCursorForItem = getCursorForItem
        config.translate = translate
        config.canSelect = true
        config.canvasIcons = false
        config.centerContent = false
        config.drawZones = false
        config.textFormat = "plain"
        // Картинки пунктов контекстного меню виджет берёт по этому пути
        config.imagePath = imagesPath
        return DrakonCommon.applyLabels(config, language)
    }

    function findTheme(id) {
        for (var theme of themes) {
            if (theme.id === id) {
                return theme
            }
        }
        return themes[0]
    }

    // Окно ввода текста поверх иконки; виджет только сообщает, что текст надо править
    function startEditContent(prim, readOnly) {
        var title = prim.type === "header" ? "Имя диаграммы" : ""
        if (readOnly) {
            widgets.largeBoxRo(prim.left, prim.top, title, prim.content)
            return
        }

        if (prim.type === "header") {
            widgets.inputBox(prim.left, prim.top, title, prim.content, nameNotEmpty)
                .then(function (text) {
                    if (text && text !== prim.content) {
                        drakon.setContent(prim.id, text)
                        drakon.redraw()
                    }
                })
            return
        }

        widgets.largeBox(prim.left, prim.top, title, prim.content)
            .then(function (text) {
                if (text !== undefined && text !== prim.content) {
                    drakon.setContent(prim.id, text)
                }
            })
    }

    function startEditSecondary(prim, readOnly) {
        if (readOnly) {
            widgets.largeBoxRo(prim.left, prim.top, "", prim.secondary)
            return
        }

        widgets.largeBox(prim.left, prim.top, "", prim.secondary)
            .then(function (text) {
                if (text !== undefined && text !== prim.secondary) {
                    drakon.setSecondary(prim.id, text)
                }
            })
    }

    function startEditLink(prim, readOnly) {
        if (readOnly) {
            widgets.largeBoxRo(prim.left, prim.top, "Ссылка", prim.link)
            return
        }

        widgets.largeBox(prim.left, prim.top, "Ссылка", prim.link)
            .then(function (text) {
                if (text !== undefined && text !== prim.link) {
                    drakon.setLink(prim.id, text)
                }
            })
    }

    function startEditStyle(ids, oldStyle, x, y) {
        editJson(x, y, oldStyle, function (style) { drakon.setStyle(ids, style) })
    }

    function startEditDiagramStyle(oldStyle, x, y) {
        editJson(x, y, oldStyle, function (style) { drakon.setDiagramStyle(style) })
    }

    function editJson(x, y, oldValue, apply) {
        widgets.largeBox(x, y, "Стиль (JSON)", JSON.stringify(oldValue, null, 4))
            .then(function (text) {
                if (text === undefined) {
                    return
                }
                try {
                    apply(text ? JSON.parse(text) : "")
                } catch (ex) {
                    widgets.showErrorSnack("Ошибка в JSON: " + ex.message)
                }
            })
    }

    function showContextMenu(x, y, items, options) {
        widgets.showContextMenu(x, y, items, options)
    }

    // Иконка-ссылка у действия открывается в новой вкладке
    function onItemClick(prim, pos) {
        if (prim.type === "action" && prim.link && onLinkHotspot(prim, pos)) {
            window.open(prim.link, "_blank")
        }
    }

    function getCursorForItem(prim, pos) {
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

    function nameNotEmpty(text) {
        return (text || "").trim() ? undefined : "Имя не может быть пустым"
    }

    // ---------------------------------------------------------------------------------------
    // Панели и клавиши
    // ---------------------------------------------------------------------------------------

    function initTopBar() {
        get("file-input").addEventListener("change", function (evt) {
            var file = evt.target.files[0]
            evt.target.value = ""
            if (file) {
                readFile(file)
            }
        })
        onClick("save-button", saveDiagram)
        onClick("undo-button", function () { drakon.undo() })
        onClick("redo-button", function () { drakon.redo() })
        onClick("panel-button", toggleSidePanel)
        onClick("clear-log-button", function () { get("edit-log").textContent = "" })
        onClick("copy-json-button", copyJson)

        var zoom = get("zoom-select")
        zoom.addEventListener("change", function () {
            state.zoom = parseInt(zoom.value, 10)
            drakon.setZoom(state.zoom)
        })

        var mode = get("mode-select")
        mode.addEventListener("change", function () {
            state.mode = mode.value
            reopen()
        })

        var themeSelect = get("theme-select")
        for (var theme of themes) {
            var option = document.createElement("option")
            option.value = theme.id
            option.textContent = theme.name
            themeSelect.appendChild(option)
        }
        themeSelect.value = state.themeId
        themeSelect.addEventListener("change", function () {
            state.themeId = themeSelect.value
            reopen()
        })
    }

    // Смена режима или темы требует нового render; правки уже записаны в state.diagram
    function reopen() {
        if (state.diagram) {
            openDiagram()
        }
    }

    function toggleSidePanel() {
        var panel = get("side-panel")
        panel.classList.toggle("visible")
        get("panel-button").classList.toggle("active", panel.classList.contains("visible"))
        updateJsonView()
        onResize()
    }

    function copyJson() {
        if (!state.diagram) {
            return
        }
        // Буфер обмена доступен только на 127.0.0.1, localhost и https
        navigator.clipboard.writeText(serialize(state.diagram)).catch(function (ex) {
            widgets.showErrorSnack("Не удалось скопировать: " + ex.message)
        })
    }

    function initLeftToolbar() {
        var toolbar = get("left-toolbar")
        addInsertButton(toolbar, "action.png", "action", "Действие (A)", "a")
        addInsertButton(toolbar, "question.png", "question", "Вопрос (Q)", "q")
        addInsertButton(toolbar, "select.png", "select", "Выбор (S)", "s")
        addInsertButton(toolbar, "case.png", "case", "Вариант (C)", "c")
        addInsertButton(toolbar, "foreach.png", "foreach", "Цикл ДЛЯ (L)", "l")
        addSpace(toolbar)
        addIconButton(toolbar, "silhouette.png", function () { drakon.toggleSilhouette() },
            "Силуэт / примитив")
        addInsertButton(toolbar, "branch.png", "branch", "Ветка силуэта (B)", "b")
        addSpace(toolbar)
        addInsertButton(toolbar, "insertion.png", "insertion", "Вставка")
        addInsertButton(toolbar, "comment.png", "comment", "Комментарий")
        addInsertButton(toolbar, "shelf.png", "shelf", "Полка")
        addInsertButton(toolbar, "sinput.png", "simpleinput", "Простой ввод")
        addInsertButton(toolbar, "soutput.png", "simpleoutput", "Простой вывод")
        addInsertButton(toolbar, "parblock.png", "parblock", "Параллельные процессы")
        addInsertButton(toolbar, "par.png", "par", "Добавить процесс")
        addInsertButton(toolbar, "timer.png", "timer", "Таймер")
        addInsertButton(toolbar, "pause.png", "pause", "Пауза")
        addInsertButton(toolbar, "duration.png", "duration", "Длительность")
        addInsertButton(toolbar, "process.png", "process", "Процесс")
        addInsertButton(toolbar, "input.png", "input", "Ввод")
        addInsertButton(toolbar, "output.png", "output", "Вывод")
    }

    function addInsertButton(toolbar, image, type, tooltip, shortcut) {
        var action = function () { drakon.showInsertionSockets(type) }
        addIconButton(toolbar, image, action, tooltip)
        if (shortcut) {
            Mousetrap.bind(shortcut, action, "keydown")
        }
    }

    function addIconButton(toolbar, image, action, tooltip) {
        var button = widgets.createIconButton(imagesPath + image, action, tooltip)
        button.style.marginBottom = "3px"
        toolbar.appendChild(button)
        toolbar.appendChild(document.createElement("br"))
    }

    function addSpace(toolbar) {
        var space = document.createElement("div")
        space.style.height = "8px"
        toolbar.appendChild(space)
    }

    function initShortcuts() {
        bindKey(["ctrl+c", "command+c"], function () { drakon.copySelection() })
        bindKey(["ctrl+v", "command+v"], function () { drakon.showPaste() })
        bindKey(["ctrl+x", "command+x"], function () { drakon.cutSelection() })
        bindKey(["ctrl+z", "command+z"], function () { drakon.undo() })
        bindKey(["ctrl+y", "command+y", "ctrl+shift+z"], function () { drakon.redo() })
        bindKey(["ctrl+s", "command+s"], saveDiagram)
        bindKey(["del", "backspace"], function () { drakon.deleteSelection() })
        bindKey("enter", function () { drakon.editContent() })
        bindKey("up", function () { drakon.arrowUp() })
        bindKey("down", function () { drakon.arrowDown() })
        bindKey("left", function () { drakon.arrowLeft() })
        bindKey("right", function () { drakon.arrowRight() })
    }

    function bindKey(keys, action) {
        Mousetrap.bind(keys, function (evt) {
            evt.preventDefault()
            action()
        }, "keydown")
    }

    function initDragAndDrop() {
        var hint = get("drop-hint")
        var depth = 0
        document.addEventListener("dragenter", function (evt) {
            evt.preventDefault()
            depth++
            hint.classList.add("visible")
        })
        document.addEventListener("dragleave", function () {
            depth = Math.max(0, depth - 1)
            if (depth === 0) {
                hint.classList.remove("visible")
            }
        })
        document.addEventListener("dragover", function (evt) {
            evt.preventDefault()
        })
        document.addEventListener("drop", function (evt) {
            evt.preventDefault()
            depth = 0
            hint.classList.remove("visible")
            var file = evt.dataTransfer.files[0]
            if (file) {
                readFile(file)
            }
        })
    }

    function readFile(file) {
        if (state.dirty && !confirm("Несохранённые правки будут потеряны. Открыть другой файл?")) {
            return
        }
        file.text().then(function (text) { openText(text, file.name) })
    }

    function onResize() {
        if (!state.diagram) {
            return
        }
        renderWidget()
        drakon.redraw()
    }

    function onClick(id, action) {
        get(id).addEventListener("click", action)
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
