// Проверка веб-панели схемы в Chromium без VS Code: просмотр и правка.
//
// Тест собирает ту же разметку, что и расширение (src/viewer-html.js), с политикой
// безопасности (CSP), раздаёт файлы расширения своим http-сервером, подменяет
// acquireVsCodeApi и шлёт панели сообщения так же, как расширение.
//
// Подписи и перевод из shared/drakon-common.js проверяются отдельно, в Node: подписи «Да» и
// «Нет» виджет рисует на canvas, и в тексте страницы их нет.
//
// Браузер: переменная CHROMIUM_PATH, иначе сборка, которую ждёт playwright-core, иначе самая
// новая сборка Chromium в кэше playwright (~/.cache/ms-playwright, Linux).
// Снимки экрана — в test/output/.
"use strict"

const fs = require("fs")
const http = require("http")
const os = require("os")
const path = require("path")
const vm = require("vm")
const { chromium } = require("playwright-core")
const { buildViewerHtml } = require("../src/viewer-html")

const root = path.resolve(__dirname, "..")
const outputDir = path.join(__dirname, "output")
const samplePath = path.join(root, "samples", "ru", "atm-withdrawal.drakon")

// Переменные темы, которые VS Code передаёт веб-панели (подмножество, нужное панели)
const themes = {
    light: {
        bodyClass: "vscode-light",
        vars: {
            "--vscode-font-family": "system-ui, sans-serif",
            "--vscode-font-size": "13px",
            "--vscode-foreground": "#3b3b3b",
            "--vscode-editor-foreground": "#3b3b3b",
            "--vscode-editor-background": "#ffffff",
            "--vscode-editorWidget-background": "#f8f8f8",
            "--vscode-editorWidget-border": "#c8c8c8",
            "--vscode-descriptionForeground": "#717171",
            "--vscode-toolbar-hoverBackground": "rgba(184, 184, 184, 0.31)",
            "--vscode-errorForeground": "#f85149"
        }
    },
    dark: {
        bodyClass: "vscode-dark",
        vars: {
            "--vscode-font-family": "system-ui, sans-serif",
            "--vscode-font-size": "13px",
            "--vscode-foreground": "#cccccc",
            "--vscode-editor-foreground": "#d4d4d4",
            "--vscode-editor-background": "#1e1e1e",
            "--vscode-editorWidget-background": "#252526",
            "--vscode-editorWidget-border": "#454545",
            "--vscode-descriptionForeground": "#9d9d9d",
            "--vscode-toolbar-hoverBackground": "rgba(90, 93, 94, 0.31)",
            "--vscode-errorForeground": "#f48771"
        }
    }
}

const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".png": "image/png",
    ".drakon": "application/json; charset=utf-8"
}

function viewerPage(themeName, language, colorTheme, editable) {
    const theme = themes[themeName]
    const html = buildViewerHtml({
        resource: (file) => "/" + file,
        cspSource: "'self'",
        language: language,
        colorTheme: colorTheme,
        editable: editable
    })
    const vars = Object.entries(theme.vars).map(([name, value]) => `${name}: ${value};`).join(" ")
    return html
        .replace("</head>", `<style>:root { ${vars} }</style>\n</head>`)
        .replace("<body ", `<body class="${theme.bodyClass}" `)
}

function startServer() {
    const server = http.createServer((request, response) => {
        const url = new URL(request.url, "http://localhost")
        if (url.pathname === "/viewer.html") {
            const html = viewerPage(url.searchParams.get("theme") || "light", url.searchParams.get("lang") || "ru",
                url.searchParams.get("colorTheme") || "", url.searchParams.get("editable") === "1")
            response.writeHead(200, { "Content-Type": contentTypes[".html"] })
            response.end(html)
            return
        }

        const file = path.normalize(path.join(root, decodeURIComponent(url.pathname)))
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
            response.writeHead(404)
            response.end()
            return
        }
        response.writeHead(200, { "Content-Type": contentTypes[path.extname(file)] || "application/octet-stream" })
        fs.createReadStream(file).pipe(response)
    })

    return new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve(server))
    })
}

// Подмена API веб-панели VS Code: сообщения панели копятся в window.__sent
function vscodeApiStub() {
    window.__sent = []
    window.__state = undefined
    window.acquireVsCodeApi = function () {
        return {
            postMessage: function (message) { window.__sent.push(message) },
            getState: function () { return window.__state },
            setState: function (value) { window.__state = value }
        }
    }
}

let failures = 0

function check(condition, description) {
    if (condition) {
        console.log("  ok   " + description)
    } else {
        failures++
        console.log("  FAIL " + description)
    }
}

async function openViewer(browser, baseUrl, themeName, language, colorTheme = "", editable = false) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
    const errors = []
    page.on("console", (message) => {
        // Ответ HTTP с ошибкой учитывает обработчик response: он видит адрес запроса
        const isHttpError = message.text().startsWith("Failed to load resource: the server responded")
        if ((message.type() === "error" || message.type() === "warning") && !isHttpError) {
            errors.push(message.type() + ": " + message.text())
        }
    })
    page.on("pageerror", (error) => errors.push("pageerror: " + error.message))
    page.on("requestfailed", (request) => errors.push("requestfailed: " + request.url()))
    // Значок вкладки браузер запрашивает сам; в веб-панели VS Code такого запроса нет
    page.on("response", (response) => {
        if (response.status() >= 400 && !response.url().endsWith("/favicon.ico")) {
            errors.push(`HTTP ${response.status()}: ${response.url()}`)
        }
    })
    await page.addInitScript(vscodeApiStub)
    await page.goto(`${baseUrl}/viewer.html?theme=${themeName}&lang=${language}&colorTheme=${colorTheme}` +
        `&editable=${editable ? 1 : 0}`)
    await page.waitForFunction(() => window.__sent.some((m) => m.type === "ready"))
    return { page, errors }
}

async function postUpdate(page, text, fileName) {
    await page.evaluate(([content, name]) => {
        window.postMessage({ type: "update", text: content, fileName: name }, "*")
    }, [text, fileName])
    await page.waitForTimeout(700)
}

async function testDiagram(browser, baseUrl, themeName) {
    console.log(`Схема, тема ${themeName}`)
    const sample = fs.readFileSync(samplePath, "utf8")
    const { page, errors } = await openViewer(browser, baseUrl, themeName, "ru")
    await postUpdate(page, sample, "atm-withdrawal.drakon")

    const iconCount = await page.locator(".drakon-icon-content").count()
    check(iconCount > 10, `текст иконок выведен (${iconCount} блоков)`)

    const margins = await page.$$eval(".drakon-icon-content p", (items) =>
        items.map((p) => getComputedStyle(p).marginTop + " " + getComputedStyle(p).marginBottom))
    check(margins.length > 0 && margins.every((m) => m === "0px 0px"), "у строк текста иконок нет отступов абзаца")

    const toolbarVisible = await page.isVisible("#toolbar")
    const messageHidden = await page.isHidden("#message")
    check(toolbarVisible && messageHidden, "панель масштаба видна, сообщения об ошибке нет")

    await page.screenshot({ path: path.join(outputDir, `viewer-${themeName}.png`) })
    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

async function testUpdatesAndControls(browser, baseUrl) {
    console.log("Правка документа, масштаб, кнопки")
    const sample = fs.readFileSync(samplePath, "utf8")
    const { page, errors } = await openViewer(browser, baseUrl, "light", "ru")
    await postUpdate(page, sample, "sample.drakon")

    const edited = sample.replace("Принять карту", "Принять карту (изменено)")
    await postUpdate(page, edited, "sample.drakon")
    const text = await page.evaluate(() => document.body.innerText)
    check(text.includes("(изменено)"), "после правки документа схема показывает новый текст")

    await page.click("#zoom-in-button")
    await page.waitForTimeout(200)
    check((await page.textContent("#zoom-reset-button")) === "110%", "кнопка «+» увеличивает масштаб до 110%")
    check(await page.evaluate(() => window.__state && window.__state.zoom === 11000),
        "масштаб сохранён в состоянии панели")

    await page.click("#zoom-reset-button")
    await page.waitForTimeout(200)
    check((await page.textContent("#zoom-reset-button")) === "100%", "кнопка масштаба возвращает 100%")

    await page.click("#open-text-button")
    check(await page.evaluate(() => window.__sent.some((m) => m.type === "openAsText")),
        "кнопка «{ }» просит открыть файл как текст")

    await postUpdate(page, "{ not json", "sample.drakon")
    check(await page.isVisible("#message"), "испорченный JSON: показано сообщение")
    check((await page.textContent("#message-text")).startsWith("Файл не разобран как JSON"),
        "сообщение объясняет, что файл не JSON")
    check(await page.isHidden("#toolbar"), "испорченный JSON: панель масштаба скрыта")

    await postUpdate(page, "{\"name\": \"x\"}", "sample.drakon")
    check((await page.textContent("#message-text")).includes("нет поля items"), "JSON без items: сообщение о формате")

    await postUpdate(page, sample, "sample.drakon")
    check(await page.isHidden("#message"), "исправленный файл снова показан схемой")

    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

// Цвет точки холста виджета в формате #rrggbb (координаты — от левого верхнего угла холста)
async function canvasPixel(page, x, y) {
    return page.evaluate(([px, py]) => {
        const canvas = document.querySelector("#editor-area canvas")
        const factor = canvas.width / canvas.getBoundingClientRect().width
        // Чтение идёт из копии холста: многократное getImageData с холста виджета Chromium
        // отмечает в консоли предупреждением о willReadFrequently
        const copy = document.createElement("canvas")
        copy.width = canvas.width
        copy.height = canvas.height
        const context = copy.getContext("2d", { willReadFrequently: true })
        context.drawImage(canvas, 0, 0)
        const data = context.getImageData(Math.round(px * factor), Math.round(py * factor), 1, 1).data
        return "#" + [data[0], data[1], data[2]].map((v) => v.toString(16).padStart(2, "0")).join("")
    }, [x, y])
}

// Положение текста первой иконки на странице: по нему видно, сдвинулась ли схема
async function firstIconPosition(page) {
    const box = await page.locator(".drakon-icon-content").first().boundingBox()
    return { x: Math.round(box.x), y: Math.round(box.y) }
}

// Середина иконки, целиком видимой в окне, ниже панели инструментов
async function visibleIconCenter(page) {
    return page.$$eval(".drakon-icon-content", (items) => {
        for (const item of items) {
            const r = item.getBoundingClientRect()
            if (r.width > 30 && r.left > 30 && r.top > 60 && r.right < innerWidth - 40 && r.bottom < innerHeight - 40) {
                return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
            }
        }
        return null
    })
}

async function testColorThemes(browser, baseUrl, themeName) {
    console.log(`Цветовые темы, тема VS Code ${themeName}`)
    const sample = fs.readFileSync(samplePath, "utf8")
    const { page, errors } = await openViewer(browser, baseUrl, themeName, "ru")
    await postUpdate(page, sample, "sample.drakon")

    const options = await page.$$eval("#color-theme-select option", (items) => items.map((o) => o.value + ":" + o.textContent))
    check(options.join(",") === "semantic:По смыслу,vscode:Цвета VS Code,paper:Чёрно-белая,classic:Классическая",
        "в списке тем четыре темы с русскими названиями")
    check((await page.inputValue("#color-theme-select")) === "semantic", "без настройки выбрана тема «По смыслу»")

    const editorBackground = themes[themeName].vars["--vscode-editor-background"]
    const backgrounds = { semantic: editorBackground, vscode: editorBackground, paper: "#ffffff", classic: "#97d3e1" }
    for (const id of ["semantic", "vscode", "paper", "classic"]) {
        await page.selectOption("#color-theme-select", id)
        await page.waitForTimeout(300)
        const background = await canvasPixel(page, 5, 5)
        check(background === backgrounds[id], `тема ${id}: фон схемы ${backgrounds[id]} (${background})`)
        await page.screenshot({ path: path.join(outputDir, `theme-${themeName}-${id}.png`) })
    }
    const requested = await page.evaluate(() => window.__sent.filter((m) => m.type === "setColorTheme").map((m) => m.id))
    check(requested.join(",") === "vscode,paper,classic", `выбор темы передаётся расширению (setColorTheme: ${requested.join(",")})`)

    await page.evaluate(() => window.postMessage({ type: "colorTheme", id: "semantic" }, "*"))
    await page.waitForTimeout(300)
    check((await page.inputValue("#color-theme-select")) === "semantic", "тема из настройки (сообщение colorTheme) отмечена в списке")
    const appliedBackground = await canvasPixel(page, 5, 5)
    check(appliedBackground === editorBackground, `тема из настройки применена к схеме (${appliedBackground})`)

    await page.click("#zoom-in-button")
    await page.selectOption("#color-theme-select", "paper")
    await page.waitForTimeout(300)
    check((await page.textContent("#zoom-reset-button")) === "110%", "смена темы сохраняет масштаб")

    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

async function testInitialColorTheme(browser, baseUrl) {
    console.log("Тема из настройки при открытии")
    const sample = fs.readFileSync(samplePath, "utf8")
    const { page, errors } = await openViewer(browser, baseUrl, "light", "ru", "classic")
    await postUpdate(page, sample, "sample.drakon")
    check((await page.inputValue("#color-theme-select")) === "classic", "тема из разметки панели выбрана в списке")
    check((await canvasPixel(page, 5, 5)) === "#97d3e1", "схема открыта сразу в теме из настройки")
    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

async function testPanning(browser, baseUrl) {
    console.log("Перетаскивание схемы")
    const sample = fs.readFileSync(samplePath, "utf8")
    const { page, errors } = await openViewer(browser, baseUrl, "light", "ru")
    await postUpdate(page, sample, "sample.drakon")

    // Пустое место левее схемы
    const before = await firstIconPosition(page)
    await page.mouse.move(40, 500)
    await page.mouse.down()
    await page.mouse.move(60, 400, { steps: 5 })
    await page.mouse.move(80, 300, { steps: 5 })
    await page.mouse.up()
    await page.waitForTimeout(200)
    const afterEmpty = await firstIconPosition(page)
    check(afterEmpty.x - before.x === 40 && afterEmpty.y - before.y === -200,
        `схема сдвигается вслед за мышью с пустого места (${afterEmpty.x - before.x}, ${afterEmpty.y - before.y})`)

    // Схему можно взять и за иконку
    const start = await visibleIconCenter(page)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 10, start.y + 50, { steps: 5 })
    await page.mouse.move(start.x + 20, start.y + 100, { steps: 5 })
    await page.mouse.up()
    await page.waitForTimeout(200)
    const afterIcon = await firstIconPosition(page)
    check(afterIcon.x - afterEmpty.x === 20 && afterIcon.y - afterEmpty.y === 100,
        `схема сдвигается, если тащить за иконку (${afterIcon.x - afterEmpty.x}, ${afterIcon.y - afterEmpty.y})`)
    check(!(await page.evaluate(() => document.getElementById("editor-area").classList.contains("panning"))),
        "после отпускания кнопки перетаскивание закончено")

    await page.selectOption("#color-theme-select", "paper")
    await page.waitForTimeout(300)
    const afterTheme = await firstIconPosition(page)
    check(afterTheme.x === afterIcon.x && afterTheme.y === afterIcon.y,
        `смена темы сохраняет положение схемы (${afterTheme.x - afterIcon.x}, ${afterTheme.y - afterIcon.y})`)

    // Щелчок без сдвига по-прежнему доходит до виджета: двойной щелчок показывает текст иконки
    const target = await visibleIconCenter(page)
    await page.mouse.dblclick(target.x, target.y)
    await page.waitForTimeout(300)
    const popupText = await page.evaluate(() => document.getElementById("popup-root").innerText.trim())
    check(popupText.length > 0, "двойной щелчок по иконке показывает её текст в окне")
    const unmoved = await firstIconPosition(page)
    check(unmoved.x === afterIcon.x && unmoved.y === afterIcon.y, "щелчок без сдвига схему не двигает")

    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

// Подсказка элемента, над которым стоит указатель (атрибут title)
async function tooltipAt(page, text) {
    const box = await page.locator(".drakon-icon-content", { hasText: text }).first().boundingBox()
    const x = Math.round(box.x + box.width / 2)
    const y = Math.round(box.y + box.height / 2)
    await page.mouse.move(x - 3, y - 3)
    await page.mouse.move(x, y)
    return page.evaluate(([px, py]) => document.elementFromPoint(px, py).title, [x, y])
}

async function testTooltips(browser, baseUrl) {
    console.log("Подсказки")
    const sample = fs.readFileSync(samplePath, "utf8")
    const diagram = JSON.parse(sample)
    const { page, errors } = await openViewer(browser, baseUrl, "light", "ru")
    await postUpdate(page, sample, "atm-withdrawal.drakon")

    const header = diagram.name
    check((await tooltipAt(page, header)) === diagram.description, "над заголовком — описание схемы")
    check((await tooltipAt(page, "Принять карту")) === diagram.items.a1.hint, "над действием — его подсказка hint")
    check((await tooltipAt(page, "Карта прочитана?")) === diagram.items.q1.hint, "над вопросом — его подсказка hint")
    check((await tooltipAt(page, "Проверка PIN-кода")) === diagram.items.sh1.hint, "над полкой — её подсказка hint")
    check((await tooltipAt(page, "Попыток ввода PIN-кода")) === "", "над иконкой без hint подсказки нет")
    check((await tooltipAt(page, header)) === diagram.description, "над заголовком снова описание")

    // Правка файла меняет и подсказки; hint не строкой и схема без описания подсказки не дают
    const edited = JSON.parse(sample)
    edited.items.a1.hint = "Новая подсказка"
    edited.items.sh1.hint = 42
    delete edited.description
    await postUpdate(page, JSON.stringify(edited), "atm-withdrawal.drakon")
    check((await tooltipAt(page, "Принять карту")) === "Новая подсказка", "после правки файла — новая подсказка")
    check((await tooltipAt(page, "Проверка PIN-кода")) === "", "hint не строкой: подсказки нет")
    check((await tooltipAt(page, header)) === "", "схема без описания: над заголовком подсказки нет")

    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

// Схема из DrakonHub: часть текста — HTML, остальное — обычный текст
async function testHtmlText(browser, baseUrl) {
    console.log("Текст HTML из DrakonHub")
    const diagram = JSON.parse(fs.readFileSync(samplePath, "utf8"))
    diagram.description = "<p>Первая строка</p><p>Вторая <strong>строка</strong></p>"
    diagram.items.a1.content = "<p>Принять <strong>карту</strong> <b>сразу</b></p>" +
        "<style>body { display: none }</style><script>window.__injected = 1</script>"
    diagram.items.sh1.secondary = "<p onclick=\"window.__injected = 2\">банкомат → банк</p>"
    diagram.items.a3.content = "x < y & z\nвторая строка"
    const { page, errors } = await openViewer(browser, baseUrl, "light", "ru")
    await postUpdate(page, JSON.stringify(diagram), "atm-withdrawal.drakon")

    const a1 = await page.evaluate(() => {
        const icon = [...document.querySelectorAll(".drakon-icon-content")].find((e) => e.innerText.includes("Принять"))
        return icon && { text: icon.innerText.trim(), strong: icon.querySelectorAll("strong").length,
            style: icon.querySelectorAll("style, script").length }
    })
    check(a1 && a1.text === "Принять карту сразу", `текст HTML выведен без тегов (${a1 && a1.text})`)
    check(a1 && a1.strong === 2, "жирный текст выведен, <b> заменён на <strong>")
    check(a1 && a1.style === 0, "теги <style> и <script> из файла в схему не попали")
    check(await page.evaluate(() => getComputedStyle(document.body).display !== "none" && window.__injected === undefined),
        "стили и скрипты из файла не действуют")

    const a3 = await page.evaluate(() => {
        const icon = [...document.querySelectorAll(".drakon-icon-content")].find((e) => e.innerText.includes("x <"))
        return icon && [...icon.querySelectorAll("p")].map((line) => line.textContent)
    })
    check(a3 && a3.join("|") === "x < y & z|вторая строка", `обычный текст со знаками < и & выведен как есть (${a3 && a3.join("|")})`)
    check(!(await page.evaluate(() => document.getElementById("editor-area").innerText.includes("<p>"))),
        "в схеме нет тегов текстом")

    check((await tooltipAt(page, diagram.name)) === "Первая строка\nВторая строка",
        "описание из HTML в подсказке — обычным текстом")

    const target = await page.locator(".drakon-icon-content", { hasText: "Принять" }).first().boundingBox()
    await page.mouse.dblclick(target.x + target.width / 2, target.y + target.height / 2)
    await page.waitForTimeout(300)
    const popupText = await page.evaluate(() => {
        const area = document.querySelector("#popup-root textarea")
        return area ? area.value : ""
    })
    check(popupText === "Принять карту сразу", `окно текста иконки показывает текст без тегов (${popupText})`)

    // Обратное преобразование: от виджета в файл возвращается тот же текст
    const roundTrip = await page.evaluate(() => {
        const samples = ["x < y & z", "a\nb", "&lt;не тег&gt;", "<<подпрограмма>>", "<p>абзац</p>"]
        return samples.map((value) => DrakonText.fromWidget(DrakonText.toWidget(value, "html"), "html") === value)
    })
    check(roundTrip.every(Boolean), `текст после показа виджетом возвращается в файл без изменений (${roundTrip.join(",")})`)

    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

async function testEnglish(browser, baseUrl) {
    console.log("Английский интерфейс")
    const sample = fs.readFileSync(samplePath, "utf8")
    const { page, errors } = await openViewer(browser, baseUrl, "light", "en")
    await postUpdate(page, sample, "sample.drakon")
    check((await page.getAttribute("#open-text-button", "title")) === "Open as Text", "подсказка кнопки на английском")
    check((await page.textContent("#color-theme-select option[value=semantic]")) === "By meaning",
        "названия цветовых тем на английском")
    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

function testCommon() {
    console.log("Подписи и перевод (shared/drakon-common.js)")
    const sandbox = { window: {} }
    vm.runInNewContext(fs.readFileSync(path.join(root, "shared", "drakon-common.js"), "utf8"), sandbox)
    const common = sandbox.window.DrakonCommon

    const ru = common.applyLabels({}, "ru")
    check(ru.yes === "Да" && ru.no === "Нет" && ru.end === "Конец", "русский интерфейс: «Да», «Нет», «Конец»")
    const en = common.applyLabels({}, "en")
    check(en.yes === undefined && en.no === undefined, "английский интерфейс: подписи виджета по умолчанию")
    check(common.isRussian("ru-RU") && !common.isRussian("en") && !common.isRussian("rue"),
        "язык ru и ru-RU считается русским, en и rue — нет")

    const tr = common.createTranslator("ru")
    check(tr("Delete") === "Удалить" && tr("Accept") === "Принять", "строки меню и окон переводятся")
    check(tr("Unknown string") === "Unknown string", "строка без перевода остаётся как есть")
    check(common.createTranslator("en")("Delete") === "Delete", "в английском интерфейсе меню не переводится")
}

// ---------------------------------------------------------------------------------------
// Правка схемы
// ---------------------------------------------------------------------------------------

// Тексты файла, которые панель отправила расширению (сообщения edit)
async function sentEdits(page) {
    return page.evaluate(() => window.__sent.filter((m) => m.type === "edit").map((m) => m.text))
}

async function lastEditedDiagram(page) {
    const edits = await sentEdits(page)
    return edits.length ? JSON.parse(edits[edits.length - 1]) : null
}

// Строки, которыми текст файла отличается от исходного (тексты одинаковой длины в строках)
function changedLines(before, after) {
    const a = before.split("\n")
    const b = after.split("\n")
    if (a.length !== b.length) {
        return -1
    }
    return a.filter((line, i) => line !== b[i]).length
}

async function iconCenter(page, text) {
    const box = await page.locator(".drakon-icon-content", { hasText: text }).first().boundingBox()
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
}

// Места вставки виджет рисует на холсте жёлтым (#ffff00); в чёрно-белой теме других жёлтых
// точек на схеме нет
async function socketPoints(page) {
    return page.evaluate(() => {
        const canvas = document.querySelector("#editor-area canvas")
        const rect = canvas.getBoundingClientRect()
        const factor = canvas.width / rect.width
        // Чтение из копии холста, как в canvasPixel
        const copy = document.createElement("canvas")
        copy.width = canvas.width
        copy.height = canvas.height
        const context = copy.getContext("2d", { willReadFrequently: true })
        context.drawImage(canvas, 0, 0)
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data
        const points = []
        for (let y = 0; y < canvas.height; y += 2) {
            for (let x = 0; x < canvas.width; x += 2) {
                const i = (y * canvas.width + x) * 4
                if (data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 0) {
                    points.push({ x: Math.round(rect.left + x / factor), y: Math.round(rect.top + y / factor) })
                }
            }
        }
        return points
    })
}

// Место вставки, ближайшее к точке
async function clickSocketNear(page, target) {
    const points = await socketPoints(page)
    if (!points.length) {
        return false
    }
    points.sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y))
    await page.mouse.click(points[0].x, points[0].y)
    await page.waitForTimeout(300)
    return true
}

async function contextMenuItems(page, point) {
    await page.mouse.click(point.x, point.y, { button: "right" })
    await page.waitForTimeout(300)
    return page.$$eval("#popup-root .context-menu-item", (items) => items.map((item) => item.innerText.trim()))
}

async function clickMenuItem(page, text) {
    await page.locator("#popup-root .context-menu-item", { hasText: text }).first().click()
    await page.waitForTimeout(300)
}

// Окно правки текста simplewidgets: заголовок, поле, кнопка «Принять» (элемент div.generic-button)
async function editBox(page) {
    return page.evaluate(() => {
        const field = document.querySelector("#popup-root textarea, #popup-root input")
        if (!field) {
            return null
        }
        const dialog = field.parentElement
        return { title: dialog.firstElementChild.innerText.trim(), value: field.value }
    })
}

async function acceptEditBox(page, value) {
    await page.fill("#popup-root textarea, #popup-root input", value)
    await page.locator("#popup-root .generic-button", { hasText: "Принять" }).first().click()
    await page.waitForTimeout(400)
}

// Нажатие клавиши событием keydown с заданными key и code: так проверяется другая раскладка
async function pressKey(page, init) {
    await page.evaluate((options) => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", Object.assign({ bubbles: true, cancelable: true }, options)))
    }, init)
    await page.waitForTimeout(300)
}

async function testEditing(browser, baseUrl) {
    console.log("Правка схемы")
    const sample = fs.readFileSync(samplePath, "utf8")
    const { page, errors } = await openViewer(browser, baseUrl, "light", "ru", "paper", true)
    await postUpdate(page, sample, "atm-withdrawal.drakon")

    check(await page.isVisible("#palette"), "панель вставки показана")
    check((await page.locator("#palette button").count()) === 22, "на панели отмена, повтор и 20 кнопок вставки")
    const areaLeft = await page.$eval("#editor-area", (area) => area.getBoundingClientRect().left)
    check(areaLeft === 40, `схема начинается правее панели вставки (${areaLeft})`)
    const iconCount = await page.locator(".drakon-icon-content").count()

    // Вставка с панели: место вставки над «Принять карту»
    await page.click('#palette button[data-image="action.png"]')
    await page.waitForTimeout(300)
    const accept = await iconCenter(page, "Принять карту")
    check(await clickSocketNear(page, { x: accept.x, y: accept.y - 40 }), "кнопка «Действие» показывает места вставки")
    let edits = await sentEdits(page)
    check(edits.length === 1, `вставка иконки отправляет расширению новый текст файла (${edits.length})`)
    let diagram = JSON.parse(edits[0])
    const inserted = Object.keys(diagram.items).filter((id) => !(id in JSON.parse(sample).items))
    check(inserted.length === 1 && diagram.items[inserted[0]].type === "action" &&
        diagram.items[inserted[0]].one === "a1" && diagram.items.b1.one === inserted[0],
        `новое действие стоит перед «Принять карту» (${inserted.join(",")})`)
    check(diagram.items.a1.hint === JSON.parse(sample).items.a1.hint, "подсказки иконок (hint) сохраняются")
    check(edits[0].endsWith("}\n") && edits[0].includes("\n  \"items\": {"), "файл записан с прежним отступом и переводом строки в конце")

    // Расширение подтверждает правку тем же текстом: схема не загружается заново
    await page.evaluate(() => { document.querySelector("#editor-area canvas").__marker = 1 })
    await postUpdate(page, edits[0], "atm-withdrawal.drakon")
    check(await page.evaluate(() => document.querySelector("#editor-area canvas").__marker === 1),
        "текст, совпадающий с отправленным, схему не перезагружает")

    // Отмена в VS Code: расширение присылает прежний текст, следующая правка идёт от него
    await page.click('#palette button[data-image="undo.png"]')
    await page.click('#palette button[data-image="redo.png"]')
    const history = await page.evaluate(() => window.__sent.filter((m) => m.type === "undo" || m.type === "redo").map((m) => m.type))
    check(history.join(",") === "undo,redo", `кнопки отмены и повтора передают команду VS Code (${history.join(",")})`)
    await postUpdate(page, sample, "atm-withdrawal.drakon")
    check((await page.locator(".drakon-icon-content").count()) === iconCount,
        "прежний текст от расширения (отмена) возвращает схему без вставленной иконки")

    // Правка текста двойным щелчком
    const icon = await iconCenter(page, "Принять карту")
    await page.mouse.dblclick(icon.x, icon.y)
    await page.waitForTimeout(300)
    let box = await editBox(page)
    check(box && box.title === "Текст иконки" && box.value === "Принять карту", `двойной щелчок открывает правку текста (${box && box.title})`)
    await acceptEditBox(page, "Взять карту")
    edits = await sentEdits(page)
    let text = edits[edits.length - 1]
    diagram = JSON.parse(text)
    check(diagram.items.a1.content === "Взять карту", "новый текст иконки записан в файл")
    check(changedLines(sample, text) === 1, `после отмены правка идёт от прежнего текста, в файле изменилась одна строка (${changedLines(sample, text)})`)

    // Удаление: щелчок выделяет иконку, Delete удаляет
    const pin = await iconCenter(page, "Попыток ввода PIN-кода")
    await page.mouse.click(pin.x, pin.y)
    await page.waitForTimeout(200)
    await page.keyboard.press("Delete")
    await page.waitForTimeout(300)
    diagram = await lastEditedDiagram(page)
    check(!("a2" in diagram.items) && diagram.items.q1.one === "b2", "клавиша Delete удаляет выделенную иконку")

    // Клавиша вставки, Escape; в русской раскладке клавиша A даёт «ф»
    await page.keyboard.press("q")
    await page.waitForTimeout(300)
    check((await socketPoints(page)).length > 0, "клавиша Q показывает места вставки вопроса")
    await page.keyboard.press("Escape")
    await page.waitForTimeout(300)
    check((await socketPoints(page)).length === 0, "Escape убирает места вставки")
    await pressKey(page, { key: "ф", code: "KeyA" })
    check((await socketPoints(page)).length > 0, "клавиша вставки работает в русской раскладке")
    await page.keyboard.press("Escape")
    await page.waitForTimeout(300)

    // Название схемы
    const header = await iconCenter(page, "Выдача наличных")
    await page.mouse.dblclick(header.x, header.y)
    await page.waitForTimeout(300)
    box = await editBox(page)
    check(box && box.value === "Выдача наличных в банкомате", `двойной щелчок по заголовку открывает правку названия (${box && box.value})`)
    await acceptEditBox(page, "Банкомат: выдача наличных")
    diagram = await lastEditedDiagram(page)
    check(diagram.name === "Банкомат: выдача наличных", "новое название схемы записано в файл")

    // Подсказка из контекстного меню
    const takeCard = await iconCenter(page, "Взять карту")
    const menu = await contextMenuItems(page, takeCard)
    check(menu.includes("Изменить текст") && menu.includes("Подсказка…"), `в меню иконки есть «Подсказка…» (${menu.join(" | ")})`)
    await clickMenuItem(page, "Подсказка…")
    box = await editBox(page)
    check(box && box.value === JSON.parse(sample).items.a1.hint, "окно подсказки показывает текущую подсказку")
    await acceptEditBox(page, "Новая подсказка")
    diagram = await lastEditedDiagram(page)
    check(diagram.items.a1.hint === "Новая подсказка", "новая подсказка записана в файл")
    check((await tooltipAt(page, "Взять карту")) === "Новая подсказка", "новая подсказка показывается над иконкой")
    await contextMenuItems(page, takeCard)
    await clickMenuItem(page, "Подсказка…")
    await acceptEditBox(page, "")
    diagram = await lastEditedDiagram(page)
    check(!("hint" in diagram.items.a1), "пустая подсказка убирает поле hint")

    // Описание схемы из меню заголовка
    const headerMenu = await contextMenuItems(page, await iconCenter(page, "Банкомат: выдача"))
    check(headerMenu.includes("Описание схемы…"), "в меню заголовка есть «Описание схемы…»")
    await clickMenuItem(page, "Описание схемы…")
    await acceptEditBox(page, "Новое описание")
    diagram = await lastEditedDiagram(page)
    check(diagram.description === "Новое описание", "новое описание схемы записано в файл")

    await page.screenshot({ path: path.join(outputDir, "editing.png") })
    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

async function testStyleDialog(browser, baseUrl) {
    console.log("Окно формата")
    const sample = fs.readFileSync(samplePath, "utf8")
    const { page, errors } = await openViewer(browser, baseUrl, "light", "ru", "paper", true)
    await postUpdate(page, sample, "atm-withdrawal.drakon")

    const accept = await iconCenter(page, "Принять карту")
    await page.mouse.click(accept.x, accept.y)
    await page.waitForTimeout(200)
    const menu = await contextMenuItems(page, accept)
    check(menu.includes("Формат"), "в меню иконки есть «Формат»")
    await clickMenuItem(page, "Формат")
    check(await page.isVisible("#style-dialog"), "«Формат» открывает окно формата")
    const rows = await page.$$eval("#style-dialog .style-dialog-row > span:first-child", (items) => items.map((i) => i.textContent))
    check(rows.join(",") === "Заливка,Рамка,Текст,Толщина рамки,Выравнивание текста", `поля формата действия (${rows.join(",")})`)

    await page.locator("#style-dialog .style-dialog-row", { hasText: "Заливка" }).locator("input[type=checkbox]").uncheck()
    await page.locator("#style-dialog .style-dialog-row", { hasText: "Заливка" }).locator("input[type=color]").fill("#ff0000")
    await page.locator("#style-dialog .style-dialog-row", { hasText: "Толщина рамки" }).locator("select").selectOption("3")
    await page.click("#style-dialog button.primary")
    await page.waitForTimeout(300)
    let diagram = await lastEditedDiagram(page)
    const style = diagram && JSON.parse(diagram.items.a1.style || "{}")
    check(style.iconBack === "#ff0000" && style.borderWidth === 3 && Object.keys(style).length === 2,
        `стиль иконки записан в файл (${diagram && diagram.items.a1.style})`)
    const fill = await canvasPixel(page, accept.x - 40 - 100, accept.y - 8)
    check(fill === "#ff0000", `иконка залита выбранным цветом (${fill})`)

    // Снова «Формат»: поле показывает записанный цвет, «по умолчанию» убирает стиль
    await contextMenuItems(page, accept)
    await clickMenuItem(page, "Формат")
    const color = await page.locator("#style-dialog .style-dialog-row", { hasText: "Заливка" }).locator("input[type=color]").inputValue()
    check(color === "#ff0000", "окно формата показывает стиль иконки")
    await page.locator("#style-dialog .style-dialog-row", { hasText: "Заливка" }).locator("input[type=checkbox]").check()
    await page.locator("#style-dialog .style-dialog-row", { hasText: "Толщина рамки" }).locator("select").selectOption("")
    await page.click("#style-dialog button.primary")
    await page.waitForTimeout(300)
    diagram = await lastEditedDiagram(page)
    check(!("style" in diagram.items.a1), "стиль по умолчанию убирает поле style")

    // Escape закрывает окно без правки
    const before = (await sentEdits(page)).length
    await contextMenuItems(page, accept)
    await clickMenuItem(page, "Формат")
    await page.keyboard.press("Escape")
    check(await page.isHidden("#style-dialog") && (await sentEdits(page)).length === before, "Escape закрывает окно формата без правки")

    // Формат схемы — из меню пустого места
    const diagramMenu = await contextMenuItems(page, { x: 600, y: 860 })
    check(diagramMenu.includes("Формат схемы"), `в меню пустого места есть «Формат схемы» (${diagramMenu.join(" | ")})`)
    await clickMenuItem(page, "Формат схемы")
    await page.locator("#style-dialog .style-dialog-row", { hasText: "Фон" }).locator("input[type=checkbox]").uncheck()
    await page.locator("#style-dialog .style-dialog-row", { hasText: "Фон" }).locator("input[type=color]").fill("#ffeecc")
    await page.click("#style-dialog button.primary")
    await page.waitForTimeout(300)
    diagram = await lastEditedDiagram(page)
    check(JSON.parse(diagram.style || "{}").background === "#ffeecc", `стиль схемы записан в файл (${diagram.style})`)

    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

async function testClipboard(browser, baseUrl) {
    console.log("Буфер обмена")
    const sample = fs.readFileSync(samplePath, "utf8")
    const first = await openViewer(browser, baseUrl, "light", "ru", "paper", true)
    await postUpdate(first.page, sample, "atm-withdrawal.drakon")
    const accept = await iconCenter(first.page, "Принять карту")
    await first.page.mouse.click(accept.x, accept.y)
    await first.page.waitForTimeout(200)
    // Нажатия, дошедшие до window: там их забирает VS Code
    await first.page.evaluate(() => {
        window.__windowKeys = []
        window.addEventListener("keydown", (evt) => window.__windowKeys.push(evt.code + (evt.ctrlKey ? "+ctrl" : "")))
    })
    await first.page.keyboard.press("Control+KeyC")
    await first.page.waitForTimeout(200)
    const clipboards = () => first.page.evaluate(() => window.__sent.filter((m) => m.type === "setClipboard").map((m) => m.clipboard))
    let copies = await clipboards()
    const clipboard = copies.length ? copies[copies.length - 1] : null
    check(clipboard && clipboard.content.items.some((item) => item.content === "Принять карту"),
        "Ctrl+C передаёт расширению иконку для других схем")
    check(!(await first.page.evaluate(() => window.__windowKeys.includes("KeyC+ctrl"))), "Ctrl+C не доходит до VS Code")
    check((await sentEdits(first.page)).length === 0, "копирование файл не меняет")
    // После копирования виджет показывает места вставки и снимает выделение: иконку выделить заново
    await first.page.keyboard.press("Escape")
    await first.page.waitForTimeout(200)
    await first.page.mouse.click(accept.x, accept.y)
    await first.page.waitForTimeout(200)
    await first.page.evaluate(() => document.body.dispatchEvent(new Event("copy", { bubbles: true, cancelable: true })))
    copies = await clipboards()
    check(copies.length === 2, `событие copy (меню «Правка» VS Code) тоже копирует (${copies.length})`)

    // Вторая схема с HTML: вставленный текст выводится как текст и записывается обычным текстом
    const second = await openViewer(browser, baseUrl, "light", "ru", "paper", true)
    const other = JSON.parse(sample)
    other.items.a2.content = "<p>Попыток ввода <strong>PIN-кода</strong>: 3</p>"
    await postUpdate(second.page, JSON.stringify(other, null, 2) + "\n", "other.drakon")
    await second.page.evaluate((value) => window.postMessage({ type: "clipboard", clipboard: value }, "*"), clipboard)
    await second.page.waitForTimeout(100)
    await second.page.evaluate(() => document.body.dispatchEvent(new Event("paste", { bubbles: true, cancelable: true })))
    await second.page.waitForTimeout(300)
    check((await socketPoints(second.page)).length > 0, "событие paste (меню «Правка» VS Code) показывает места вставки")
    await second.page.keyboard.press("Escape")
    await second.page.waitForTimeout(300)
    // Ctrl+V в русской раскладке: клавиша V даёт «м»
    await pressKey(second.page, { key: "м", code: "KeyV", ctrlKey: true })
    const target = await iconCenter(second.page, "Карта прочитана?")
    check(await clickSocketNear(second.page, { x: target.x, y: target.y + 40 }), "Ctrl+V показывает места вставки и в русской раскладке")
    const diagram = await lastEditedDiagram(second.page)
    const pasted = diagram && Object.keys(diagram.items).filter((id) => !(id in other.items))
    check(pasted && pasted.length === 1 && diagram.items[pasted[0]].content === "Принять карту",
        `иконка из другой схемы вставлена с тем же текстом (${pasted && pasted.map((id) => diagram.items[id].content)})`)

    for (const { page, errors } of [first, second]) {
        check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
        await page.close()
    }
}

async function testEditingHtml(browser, baseUrl) {
    console.log("Правка текста HTML")
    const diagram = JSON.parse(fs.readFileSync(samplePath, "utf8"))
    diagram.items.a1.content = "<p>Принять карту</p>"
    diagram.items.q1.content = "<p>Карта <strong>прочитана</strong>?</p>"
    const { page, errors } = await openViewer(browser, baseUrl, "light", "ru", "paper", true)
    await postUpdate(page, JSON.stringify(diagram, null, 2) + "\n", "atm-withdrawal.drakon")

    // Абзацы без оформления правятся обычным текстом
    let point = await iconCenter(page, "Принять карту")
    await page.mouse.dblclick(point.x, point.y)
    await page.waitForTimeout(300)
    let box = await editBox(page)
    check(box && box.title === "Текст иконки" && box.value === "Принять карту", `HTML без оформления правится обычным текстом (${box && box.value})`)
    await acceptEditBox(page, "Взять карту\nсразу")
    let saved = await lastEditedDiagram(page)
    check(saved.items.a1.content === "Взять карту\nсразу", "и записывается обычным текстом")

    // HTML с оформлением правится как HTML
    point = await iconCenter(page, "Карта прочитана?")
    await page.mouse.dblclick(point.x, point.y)
    await page.waitForTimeout(300)
    box = await editBox(page)
    check(box && box.title === "Текст иконки (HTML)" && box.value === diagram.items.q1.content,
        `HTML с оформлением правится как HTML (${box && box.title})`)
    await acceptEditBox(page, "<p>Карта <em>прочитана</em>?</p>")
    saved = await lastEditedDiagram(page)
    check(saved.items.q1.content === "<p>Карта <em>прочитана</em>?</p>", "исправленный HTML записан в файл")

    // Последний HTML убран: схема переходит на обычный текст, знак < выводится как есть
    await page.mouse.dblclick(point.x, point.y)
    await page.waitForTimeout(300)
    await acceptEditBox(page, "x < y?")
    saved = await lastEditedDiagram(page)
    check(saved.items.q1.content === "x < y?", "обычный текст со знаком < записан как есть")
    check((await page.locator(".drakon-icon-content", { hasText: "x < y?" }).count()) === 1, "и выведен как есть")

    // Первый HTML в схеме с обычным текстом: схема переходит на HTML
    point = await iconCenter(page, "Взять карту")
    await page.mouse.dblclick(point.x, point.y)
    await page.waitForTimeout(300)
    await acceptEditBox(page, "<p>Взять <strong>карту</strong></p>")
    await page.waitForTimeout(400)
    const strong = await page.evaluate(() => {
        const icon = [...document.querySelectorAll(".drakon-icon-content")].find((e) => e.innerText.includes("Взять"))
        return icon ? icon.querySelectorAll("strong").length : -1
    })
    check(strong === 1, "текст HTML, введённый в схеме без HTML, выводится с оформлением")

    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

async function testReadOnly(browser, baseUrl) {
    console.log("Файл только для чтения")
    const sample = fs.readFileSync(samplePath, "utf8")
    const { page, errors } = await openViewer(browser, baseUrl, "light", "ru", "paper", false)
    await postUpdate(page, sample, "atm-withdrawal.drakon")
    check(await page.isHidden("#palette"), "панели вставки нет")
    const point = await iconCenter(page, "Принять карту")
    await page.mouse.click(point.x, point.y)
    await page.keyboard.press("Delete")
    await page.keyboard.press("a")
    await page.waitForTimeout(300)
    check((await socketPoints(page)).length === 0, "клавиши вставки не действуют")
    const menu = await contextMenuItems(page, point)
    check(!menu.includes("Подсказка…") && !menu.includes("Удалить"), `в меню нет правки (${menu.join(" | ")})`)
    await page.keyboard.press("Escape")
    check((await sentEdits(page)).length === 0, "файл не меняется")
    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

function testModel() {
    console.log("Модель файла (shared/drakon-model.js)")
    const sandbox = {}
    vm.runInNewContext(fs.readFileSync(path.join(root, "shared", "drakon-model.js"), "utf8"), sandbox)
    const model = sandbox.DrakonModel
    const sample = fs.readFileSync(samplePath, "utf8")

    const format = model.detectFormat(sample)
    check(format.indent === "  " && format.newline === "\n" && format.finalNewline, "оформление образца: два пробела, \\n, перевод строки в конце")
    check(model.serialize(JSON.parse(sample), format) === sample, "образец записывается без изменений")
    const tabs = JSON.stringify(JSON.parse(sample), null, "\t").replace(/\n/g, "\r\n")
    check(model.serialize(JSON.parse(tabs), model.detectFormat(tabs)) === tabs, "табуляция и CRLF без перевода строки в конце сохраняются")
    const compact = JSON.stringify(JSON.parse(sample))
    check(model.serialize(JSON.parse(compact), model.detectFormat(compact)) === compact, "файл в одну строку остаётся в одну строку")

    let diagram = JSON.parse(sample)
    const keys = Object.keys(diagram.items.a1).join(",")
    model.applyEdit(diagram, { changes: [{ id: "a1", op: "update", fields: { content: "Взять карту" } }] })
    const text = model.serialize(diagram, format)
    check(Object.keys(diagram.items.a1).join(",") === keys && diagram.items.a1.hint === JSON.parse(sample).items.a1.hint,
        "изменение элемента сохраняет порядок полей и поле hint")
    check(changedLines(sample, text) === 1, "правка текста одной иконки меняет одну строку файла")

    diagram = JSON.parse(sample)
    model.applyEdit(diagram, { changes: [
        { id: "n1", op: "insert", fields: { id: "n1", type: "action", content: "Новое", secondary: "", one: "q1" } },
        { id: "a1", op: "update", fields: { one: "n1", hint: "" } },
        { id: "a2", op: "delete" },
        { op: "update", fields: { name: "Другое название", description: null } }
    ] })
    check(JSON.stringify(diagram.items.n1) === JSON.stringify({ type: "action", content: "Новое", one: "q1" }),
        "вставка: элемент без поля id и пустых полей")
    check(diagram.items.a1.one === "n1" && !("hint" in diagram.items.a1), "пустое значение убирает поле")
    check(!("a2" in diagram.items), "удаление элемента")
    check(diagram.name === "Другое название" && !("description" in diagram), "изменение без id меняет свойства схемы")

    diagram = JSON.parse(sample)
    model.applyEdit(diagram, { changes: [{ id: "a1", op: "update", fields: { content: "x", one: "q1" } }] },
        (name, value) => (name === "content" ? "[" + value + "]" : value))
    check(diagram.items.a1.content === "[x]" && diagram.items.a1.one === "q1", "поля переводятся функцией convertField")

    let thrown = false
    try {
        model.applyEdit(JSON.parse(sample), { changes: [{ id: "a1", op: "move", fields: {} }] })
    } catch (error) {
        thrown = true
    }
    check(thrown, "неизвестная операция правки — исключение")
}

function testTextRange() {
    console.log("Изменившаяся часть текста (src/text-range.js)")
    const { changedRange } = require("../src/text-range")
    const apply = (oldText, newText) => {
        const r = changedRange(oldText, newText)
        return oldText.slice(0, r.start) + newText.slice(r.start, r.newEnd) + oldText.slice(r.oldEnd)
    }
    const r = changedRange("abcdef", "abXYef")
    check(r.start === 2 && r.oldEnd === 4 && r.newEnd === 4, "заменяется только середина")
    const same = changedRange("abc", "abc")
    check(same.start === 3 && same.oldEnd === 3 && same.newEnd === 3, "одинаковые тексты: пустая замена")
    const emoji = changedRange("a\u{1F600}b", "a\u{1F603}b")
    check(emoji.start === 1 && emoji.oldEnd === 3 && emoji.newEnd === 3, "суррогатная пара с общей первой половиной не разрезается")
    const tail = changedRange("x😀", "y🈀")
    check(tail.oldEnd === 3 && tail.newEnd === 3, "суррогатная пара с общей второй половиной не разрезается")

    const alphabet = ["a", "b", "\n", "\u{1F600}", "\u{1F603}", "\u{1F4A9}", "я"]
    const random = (n) => Array.from({ length: n }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("")
    let ok = true
    for (let i = 0; i < 2000 && ok; i++) {
        const a = random(Math.floor(Math.random() * 12))
        const b = random(Math.floor(Math.random() * 12))
        const range = changedRange(a, b)
        const splits = (text, at) => at > 0 && at < text.length &&
            text.charCodeAt(at - 1) >= 0xd800 && text.charCodeAt(at - 1) <= 0xdbff
        ok = apply(a, b) === b && !splits(a, range.start) && !splits(a, range.oldEnd) && !splits(b, range.newEnd)
    }
    check(ok, "на случайных текстах замена даёт новый текст и не разрезает пары")
}

// Сборка Chromium, которую ждёт playwright-core, может быть не скачана: тогда берётся самая
// новая из кэша
function findChromium() {
    if (process.env.CHROMIUM_PATH) {
        return process.env.CHROMIUM_PATH
    }
    const expected = chromium.executablePath()
    if (fs.existsSync(expected)) {
        return expected
    }

    const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), ".cache", "ms-playwright")
    const layouts = [
        { prefix: "chromium_headless_shell-", binary: ["chrome-headless-shell-linux64", "chrome-headless-shell"] },
        { prefix: "chromium-", binary: ["chrome-linux64", "chrome"] }
    ]
    const found = []
    for (const dir of fs.existsSync(cache) ? fs.readdirSync(cache) : []) {
        for (const layout of layouts) {
            if (dir.startsWith(layout.prefix)) {
                const binary = path.join(cache, dir, ...layout.binary)
                if (fs.existsSync(binary)) {
                    found.push({ revision: Number(dir.slice(layout.prefix.length)), binary })
                }
            }
        }
    }
    found.sort((a, b) => b.revision - a.revision)
    if (!found.length) {
        throw new Error("Chromium not found: set CHROMIUM_PATH or run `npx playwright-core install chromium-headless-shell`")
    }
    return found[0].binary
}

async function main() {
    fs.mkdirSync(outputDir, { recursive: true })
    testCommon()
    testModel()
    testTextRange()

    const server = await startServer()
    const baseUrl = `http://127.0.0.1:${server.address().port}`
    const browser = await chromium.launch({ executablePath: findChromium() })
    try {
        await testDiagram(browser, baseUrl, "light")
        await testDiagram(browser, baseUrl, "dark")
        await testUpdatesAndControls(browser, baseUrl)
        await testColorThemes(browser, baseUrl, "light")
        await testColorThemes(browser, baseUrl, "dark")
        await testInitialColorTheme(browser, baseUrl)
        await testPanning(browser, baseUrl)
        await testTooltips(browser, baseUrl)
        await testHtmlText(browser, baseUrl)
        await testEnglish(browser, baseUrl)
        await testEditing(browser, baseUrl)
        await testStyleDialog(browser, baseUrl)
        await testClipboard(browser, baseUrl)
        await testEditingHtml(browser, baseUrl)
        await testReadOnly(browser, baseUrl)
    } finally {
        await browser.close()
        server.close()
    }

    console.log(failures ? `Не прошло проверок: ${failures}` : "Все проверки прошли")
    process.exitCode = failures ? 1 : 0
}

main().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
