// Веб-панель просмотра схемы ДРАКОН: DrakonWidget в режиме чтения.
//
// Текст файла присылает расширение (сообщение update) при открытии и после каждой правки
// документа. Цветовую тему схемы выбирают на панели инструментов или в настройке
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
            widgetFailed: "Схему не удалось показать: "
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
            widgetFailed: "Failed to show the flowchart: "
        }

    // Ступени масштаба — те же, что у виджета для Ctrl + колесо мыши
    var zoomLevels = [3300, 5000, 6700, 7500, 9000, 10000, 11000, 12000, 15000, 20000, 25000, 30000]
    var defaultZoom = 10000
    var linkIconSize = 20
    // Сдвиг мыши с нажатой левой кнопкой, после которого щелчок становится перетаскиванием
    var panThreshold = 4
    // Полосы прокрутки виджет рисует у правого и нижнего края; там левая кнопка остаётся его
    var scrollBarZone = 20

    var widgets
    var drakon
    // Иконка под указателем: виджет сообщает о ней через getCursorForItem при движении мыши
    var hoveredItem = null
    var saved = vscodeApi.getState() || {}
    var state = {
        text: null,
        diagram: null,
        fileName: "",
        // Формат текста иконок для виджета: plain или html (webview/drakon-text.js)
        textFormat: "plain",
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
        initPanning()
        initTooltips()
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
        }
    }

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
        openDiagram()
    }

    function openDiagram() {
        hideMessage()
        var prepared = DrakonText.prepareForWidget(state.diagram)
        state.textFormat = prepared.textFormat
        renderWidget()
        var copy = prepared.diagram
        copy.access = "read"
        // Правок в режиме чтения нет, но setDiagram требует получателя правок
        var sender = { pushEdit: function () { }, stop: function () { } }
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
            startEditContent: showContent,
            startEditSecondary: showSecondary,
            startEditLink: showLink,
            startEditStyle: function () { },
            startEditDiagramStyle: function () { },
            showContextMenu: function (x, y, items, options) {
                widgets.showContextMenu(x, y, items, options)
            },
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

    function onThemeChanged() {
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
    // Чтение текста, ссылки
    // ---------------------------------------------------------------------------------------

    // Текст HTML окно показывает обычным текстом
    function showContent(prim) {
        widgets.largeBoxRo(prim.left, prim.top, "", widgetTextToPlain(prim.content))
    }

    function showSecondary(prim) {
        widgets.largeBoxRo(prim.left, prim.top, "", widgetTextToPlain(prim.secondary))
    }

    function widgetTextToPlain(value) {
        return DrakonText.toPlain(DrakonText.fromWidget(value, state.textFormat))
    }

    function showLink(prim) {
        widgets.largeBoxRo(prim.left, prim.top, "", prim.link)
    }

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

    // Схему двигают левой кнопкой мыши. Виджет в режиме чтения на перетаскивание левой
    // кнопкой рисует рамку выделения, а схему двигает средней кнопкой. Поэтому панель
    // перехватывает нажатие левой кнопки раньше виджета: если мышь сдвинулась больше порога,
    // виджет получает нажатие средней кнопки в точке исходного нажатия и дальше двигает схему
    // сам; если кнопку отпустили без сдвига, виджет получает нажатие левой кнопки и
    // отпускание — обычный щелчок.
    function initPanning() {
        var area = get("editor-area")
        var press = null

        area.addEventListener("pointerdown", function (evt) {
            // Нажатие, которое панель передаёт виджету сама, проходит без изменений
            if (!evt.isTrusted) {
                return
            }
            press = null
            if (evt.pointerType !== "mouse" || evt.button !== 0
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

        // Над пустым местом виджет ставит обычный указатель; схему можно взять и там
        area.addEventListener("pointermove", function (evt) {
            var style = evt.target.style
            if (style && style.cursor === "default") {
                style.cursor = "grab"
            }
        })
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
    // Панель масштаба и сообщения
    // ---------------------------------------------------------------------------------------

    function initToolbar() {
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
    }

    function hideMessage() {
        get("message").hidden = true
        get("toolbar").hidden = false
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
