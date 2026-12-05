// Проверка веб-панели просмотра в Chromium без VS Code.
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

function viewerPage(themeName, language, colorTheme) {
    const theme = themes[themeName]
    const html = buildViewerHtml({
        resource: (file) => "/" + file,
        cspSource: "'self'",
        language: language,
        colorTheme: colorTheme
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
                url.searchParams.get("colorTheme") || "")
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

async function openViewer(browser, baseUrl, themeName, language, colorTheme = "") {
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
    await page.goto(`${baseUrl}/viewer.html?theme=${themeName}&lang=${language}&colorTheme=${colorTheme}`)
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
        const data = canvas.getContext("2d").getImageData(Math.round(px * factor), Math.round(py * factor), 1, 1).data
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
