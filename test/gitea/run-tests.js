// Проверки модуля показа для Gitea: сборка (gitea/build.js), программа показа и страница показа
// на настоящем Gitea.
//
//   node test/gitea/run-tests.js    # сборка и программа показа, без Gitea
//   npm run test:gitea              # то же и проверки на Gitea в Docker (test/gitea/gitea.sh)
//
// Проверки на Gitea идут, если заданы GITEA_URL, GITEA_USER и GITEA_PASSWORD: их передаёт
// test/gitea/gitea.sh, который запускает Gitea в контейнере и ставит в него модуль по README.
// Пользователь — администратор Gitea; сценарий заводит ему репозиторий со схемами через API Gitea
// и открывает страницы файлов в браузере. Программа показа без Gitea запускается здешними sh и
// sed, на Gitea — sh и sed образа Gitea (BusyBox).
//
// Снимки страницы файла в светлой и тёмной теме — test/output/gitea-<браузер>-<тема>.png.
//
// Браузер — TEST_BROWSER: chromium (по умолчанию; CHROMIUM_PATH, иначе кэш playwright) или
// firefox. С PLAYWRIGHT_WS сценарий подключается к серверу playwright (playwright run-server) по
// этому адресу, а не запускает браузер сам: так test/gitea/gitea.sh запускает Firefox в контейнере
// Playwright, где есть нужные ему системные библиотеки.
"use strict"

const childProcess = require("child_process")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { chromium, firefox } = require("playwright-core")
const { build } = require("../../gitea/build")

const root = path.resolve(__dirname, "..", "..")
const outputDir = path.join(root, "test", "output")
const sampleEn = fs.readFileSync(path.join(root, "samples", "en", "atm-withdrawal.drakon"), "utf8")
const sampleRu = fs.readFileSync(path.join(root, "samples", "ru", "atm-withdrawal.drakon"), "utf8")
const sensorEn = fs.readFileSync(path.join(root, "samples", "en", "sensor-polling.drakon"), "utf8")
const otherDiagram = JSON.stringify({ name: "Injected", items: { a1: { type: "action", content: "Injected text" } } })

// Текст, который не должен выйти из <textarea>: закрывающий тег (в том числе с пробелом и косой
// чертой после имени: такой тег начинается и без знака >), сценарий, ссылки на символы,
// комментарий, строки CRLF, нет перевода строки в конце
const trickyText = JSON.stringify({
    name: "Escaping",
    items: {
        a1: { type: "action", content: "</textarea><script>document.title = 'INJECTED'</script>" },
        a2: { type: "action", content: "&amp; &lt; & <!-- comment --> @ASSETS@ Ёлка ✓" },
        a3: { type: "action", content: "</TEXTAREA title=x> </textarea/> after" }
    }
}, null, 2).replace(/\n/g, "\r\n")

let failures = 0

function check(condition, description) {
    if (condition) {
        console.log("  ok   " + description)
    } else {
        failures++
        console.log("  FAIL " + description)
    }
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

const browserName = process.env.TEST_BROWSER || "chromium"

function launchBrowser() {
    const type = { chromium, firefox }[browserName]
    if (!type) {
        throw new Error(`Unknown TEST_BROWSER: ${browserName}`)
    }
    if (process.env.PLAYWRIGHT_WS) {
        return type.connect(process.env.PLAYWRIGHT_WS)
    }
    return type.launch(browserName === "chromium" ? { executablePath: findChromium() } : {})
}

function listFiles(dir, prefix = "") {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
        ? listFiles(path.join(dir, entry.name), prefix + entry.name + "/")
        : [prefix + entry.name]).sort()
}

let renderPath

function render(input, args = []) {
    return childProcess.spawnSync("sh", [renderPath, ...args], { input, encoding: "utf8" })
}

// Адреса сценариев и стилей в разметке страницы показа
function pageResources(html) {
    return Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g), (match) => match[1])
}

// -------------------------------------------------------------------------------------------
// Без Gitea: сборка и программа показа
// -------------------------------------------------------------------------------------------

function testBuild(result) {
    console.log("Сборка (gitea/build.js)")
    const files = listFiles(result.outDir)
    const assets = files.filter((file) => file.startsWith(result.assetsDir + "/"))
    check(files.includes(result.renderName) && (fs.statSync(result.renderPath).mode & 0o777) === 0o755,
        "программа показа — исполняемый файл " + result.renderName)
    const appIni = fs.readFileSync(path.join(result.outDir, "drakon-flowcharts", "app.ini"), "utf8")
    check(appIni === fs.readFileSync(path.join(root, "gitea", "app.ini"), "utf8")
        && appIni.includes(`\nRENDER_COMMAND = /data/gitea/${result.renderName}\n`)
        && /\nRENDER_CONTENT_MODE = iframe\n/.test(appIni),
    "app.ini: RENDER_COMMAND — путь программы показа в каталоге настроек образа Gitea, режим iframe")

    const html = render(sampleEn).stdout
    const prefix = "/assets/drakon-flowcharts/"
    const missing = pageResources(html).filter((url) => !url.startsWith(prefix)
        || !fs.existsSync(path.join(result.outDir, result.assetsDir, url.slice(prefix.length).split("?")[0])))
    check(missing.length === 0, "файлы, на которые ссылается страница показа, есть в сборке" + (missing.length ? ": " + missing.join(", ") : ""))
    const versioned = pageResources(html).filter((url) => /\.(js|css)\?/.test(url))
    check(versioned.length > 0 && versioned.every((url) => url.endsWith("?v=" + result.version)),
        `к адресам сценариев и стилей добавлено ?v=${result.version}`)
    check(assets.includes(result.assetsDir + "/LICENSE") && assets.includes(result.assetsDir + "/vendor/drakonwidget/LICENSE"),
        "в сборке — лицензии расширения и DrakonWidget")

    // Архив распаковывает здешний tar: те же файлы, то же содержимое, те же права
    const extracted = fs.mkdtempSync(path.join(os.tmpdir(), "drakon-gitea-"))
    try {
        const tar = childProcess.spawnSync("tar", ["-xzf", result.archivePath, "-C", extracted], { encoding: "utf8" })
        check(tar.status === 0, "архив распаковывается программой tar" + (tar.stderr ? ": " + tar.stderr.trim() : ""))
        const archived = listFiles(extracted)
        check(JSON.stringify(archived) === JSON.stringify(files), `в архиве те же файлы, что в каталоге сборки (${archived.length})`)
        check(archived.every((file) => fs.readFileSync(path.join(extracted, file)).equals(fs.readFileSync(path.join(result.outDir, file)))
            && (fs.statSync(path.join(extracted, file)).mode & 0o777) === (fs.statSync(path.join(result.outDir, file)).mode & 0o777)),
        "содержимое и права файлов архива совпадают с каталогом сборки")
    } finally {
        fs.rmSync(extracted, { recursive: true, force: true })
    }
}

async function testRender(browser, result) {
    console.log("Программа показа (sh и sed этой машины)")
    const output = render(sampleEn)
    check(output.status === 0 && output.stdout.startsWith("<!DOCTYPE html>"), "выводит страницу HTML")
    check(output.stdout.split("<head>").length === 2, "в разметке один тег <head>: Gitea вставляет свой сценарий после него")
    const subPath = render(sampleEn, ["/git/assets/drakon-flowcharts/"]).stdout
    check(pageResources(subPath).filter((url) => url.startsWith("/git/assets/drakon-flowcharts/") && !url.includes("//", 1)).length
        === pageResources(output.stdout).length, "адрес файлов страницы из аргумента: подкаталог ROOT_URL, косая черта в конце отброшена")
    for (const bad of ["a b", "x\"y", "a|b", "a&b", "a\\b", "<x>"]) {
        const refused = render(sampleEn, [bad])
        check(refused.status === 2 && refused.stdout === "" && refused.stderr.includes("invalid assets URL"),
            `адрес ${JSON.stringify(bad)} отклонён, страница не выводится`)
    }

    // Браузер получает из <textarea> исходный текст; сценарии страницы здесь не загружаются
    const context = await browser.newContext()
    const page = await context.newPage()
    for (const [text, description] of [
        [trickyText, "закрывающий тег, сценарий, ссылки на символы, CRLF, без перевода строки в конце"],
        ["\n" + sampleRu, "русский текст и перевод строки в начале"]
    ]) {
        const html = render(text).stdout
        await page.route("**/*", (route) => route.request().url() === "http://drakon.test/page"
            ? route.fulfill({ contentType: "text/html; charset=utf-8", body: html })
            : route.abort())
        await page.goto("http://drakon.test/page")
        const value = await page.evaluate(() => document.getElementById("drakon-gitea-document").value)
        const expected = text.replace(/\r\n/g, "\n")
        check(value === expected || value === expected + "\n", "текст файла в <textarea> не меняется: " + description)
        check((await page.title()) !== "INJECTED" && (await page.locator("textarea").count()) === 1, "текст не выходит из <textarea>")
        await page.unrouteAll()
    }
    await context.close()
}

// -------------------------------------------------------------------------------------------
// Gitea
// -------------------------------------------------------------------------------------------

const gitea = {
    url: (process.env.GITEA_URL || "").replace(/\/$/, ""),
    user: process.env.GITEA_USER,
    password: process.env.GITEA_PASSWORD,
    repo: "drakon-" + Date.now().toString(36)
}

async function api(method, apiPath, body) {
    const response = await fetch(`${gitea.url}/api/v1/${apiPath}`, {
        method,
        headers: {
            "Authorization": "Basic " + Buffer.from(`${gitea.user}:${gitea.password}`).toString("base64"),
            "Content-Type": "application/json"
        },
        body: body === undefined ? undefined : JSON.stringify(body)
    })
    if (!response.ok) {
        throw new Error(`${method} ${apiPath}: ${response.status} ${await response.text()}`)
    }
    return response.status === 204 ? null : response.json()
}

async function createRepository() {
    await api("POST", "user/repos", { name: gitea.repo, auto_init: true, default_branch: "main" })
    const files = {
        "samples/en/atm-withdrawal.drakon": sampleEn,
        "samples/en/sensor-polling.drakon": sensorEn,
        "samples/ru/atm-withdrawal.drakon": sampleRu,
        "samples/broken.drakon": "{ not json",
        "samples/escaping.drakon": trickyText,
        "samples/en/notes.txt": "Notes\n"
    }
    await api("POST", `repos/${gitea.user}/${gitea.repo}/contents`, {
        message: "Add diagrams",
        files: Object.entries(files).map(([file, text]) => ({
            operation: "create", path: file, content: Buffer.from(text, "utf8").toString("base64")
        }))
    })
}

function fileUrl(file) {
    return `${gitea.url}/${gitea.user}/${gitea.repo}/src/branch/main/${file}`
}

async function waitFor(page, condition, timeout = 10000) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
        const value = await condition().catch(() => null)
        if (value) {
            return value
        }
        await page.waitForTimeout(150)
    }
    return null
}

function renderFrame(page) {
    return page.frames().find((frame) => frame.url().includes("/render/branch/"))
}

// Страница файла и фрейм показа с иконкой, в которой есть text
async function openFile(context, file, text) {
    const page = await context.newPage()
    const errors = []
    page.on("console", (message) => {
        if (message.type() === "error") {
            errors.push(message.text())
        }
    })
    page.on("pageerror", (error) => errors.push(error.message))
    await page.goto(fileUrl(file))
    const frame = await waitForDiagram(page, text)
    return { page, frame, errors }
}

async function waitForDiagram(page, text) {
    return waitFor(page, async () => {
        const frame = renderFrame(page)
        return frame && (await frame.locator(".drakon-icon-content", { hasText: text }).count()) > 0 ? frame : null
    })
}

function reportErrors(errors) {
    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
}

async function testFilePage(browser, version) {
    console.log("Страница файла")
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: "light", locale: "en-US" })
    const { page, frame, errors } = await openFile(context, "samples/en/atm-withdrawal.drakon", "Take the card")
    check(!!frame, "на странице файла — схема во фрейме Gitea")
    if (!frame) {
        await context.close()
        return
    }
    const info = await frame.evaluate(() => ({
        mode: document.compatMode,
        bodyClass: document.body.className,
        language: document.body.dataset.language,
        themeName: document.getElementById("color-theme-select").selectedOptions[0].textContent,
        palette: document.getElementById("palette").hidden,
        editable: document.body.dataset.editable,
        background: document.body.style.getPropertyValue("--vscode-editor-background"),
        scripts: Array.from(document.scripts, (script) => script.getAttribute("src") || "")
    }))
    check(info.mode === "CSS1Compat", `разметка без режима совместимости (${info.mode})`)
    check(info.language === "en-US" && info.themeName === "By meaning", `язык интерфейса — язык браузера (${info.language}, ${info.themeName})`)
    check(info.bodyClass.includes("vscode-light"), `светлая тема Gitea — светлый вариант схемы (${info.bodyClass})`)
    const pageBackground = await page.evaluate(() => {
        for (let node = document.querySelector("iframe.external-render-iframe"); node; node = node.parentElement) {
            const color = getComputedStyle(node).backgroundColor
            if (color !== "rgba(0, 0, 0, 0)" && color !== "transparent") {
                return color
            }
        }
        return ""
    })
    check(!!info.background && info.background === pageBackground, `фон схемы — цвет страницы Gitea (${info.background})`)
    check(info.editable === "false" && info.palette, "схема без правки: панели вставки нет")
    check(info.scripts.some((src) => src.includes("external-render-helper"))
        && info.scripts.some((src) => src === `/assets/drakon-flowcharts/gitea/host.js?v=${version}`),
    "на странице показа — помощник Gitea и сценарий модуля из /assets/drakon-flowcharts/")

    // Помощник Gitea подгоняет высоту фрейма под высоту страницы показа; страница занимает
    // высоту фрейма, и она остаётся прежней: 80% окна по стилям Gitea
    await page.waitForTimeout(2500)
    const height = await page.evaluate(() => document.querySelector("iframe.external-render-iframe").offsetHeight)
    const inner = await frame.evaluate(() => ({ height: innerHeight, scroll: document.documentElement.scrollHeight }))
    check(Math.abs(height - 720) <= 1 && inner.height === height && inner.scroll <= inner.height,
        `высота фрейма — 80% окна и не растёт (${height}, страница ${inner.scroll})`)
    await page.screenshot({ path: path.join(outputDir, `gitea-${browserName}-light.png`) })

    // Цветовая тема: изолированному фрейму localStorage недоступен, выбор действует на странице
    await frame.locator("#color-theme-select").selectOption("paper")
    check((await frame.locator("#color-theme-select").inputValue()) === "paper", "цветовая тема выбирается")

    // Сообщение update от страницы Gitea схему не меняет
    await page.evaluate((text) => {
        document.querySelector("iframe.external-render-iframe").contentWindow.postMessage({ type: "update", text: text, fileName: "x.drakon" }, "*")
    }, otherDiagram)
    await page.waitForTimeout(400)
    check((await frame.locator(".drakon-icon-content", { hasText: "Injected text" }).count()) === 0
        && (await frame.locator(".drakon-icon-content", { hasText: "Take the card" }).count()) > 0,
    "сообщение update от страницы Gitea не меняет схему")
    reportErrors(errors)

    // Кнопка «{ }» открывает текст файла в Gitea
    await frame.locator("#open-text-button").click()
    check(!!(await waitFor(page, async () => page.url().endsWith("/samples/en/atm-withdrawal.drakon?display=source")
        && (await page.locator(".file-view .lines-code").count()) > 0)), "кнопка «{ }» открывает текст файла в Gitea (?display=source)")
    await context.close()
}

async function testNavigation(browser) {
    console.log("Переходы и ссылки")
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: "en-US" })
    await context.route("https://example.org/**", (route) => route.fulfill({ contentType: "text/plain", body: "example" }))

    // Дерево файлов Gitea меняет содержимое страницы без перезагрузки
    const page = await context.newPage()
    await page.goto(fileUrl("samples/en/notes.txt"))
    await page.locator("#view-file-tree a.tree-item[title='sensor-polling.drakon']").click()
    const shown = await waitForDiagram(page, "Open the measurement log")
    check(!!shown, "переход по дереву файлов показывает схему")
    if (!shown) {
        await context.close()
        return
    }

    // Ссылки действий: относительная — от адреса файла на этой вкладке, абсолютная — на новой
    let frame = renderFrame(page)
    await frame.evaluate(() => acquireVsCodeApi().postMessage({ type: "openLink", link: "atm-withdrawal.drakon" }))
    check(!!(await waitFor(page, async () => page.url() === fileUrl("samples/en/atm-withdrawal.drakon")))
        && !!(await waitForDiagram(page, "Take the card")), "относительная ссылка открывает файл в Gitea на этой вкладке")
    frame = renderFrame(page)
    const popup = context.waitForEvent("page", { timeout: 5000 }).catch(() => null)
    await frame.evaluate(() => acquireVsCodeApi().postMessage({ type: "openLink", link: "https://example.org/drakon" }))
    const opened = await popup
    if (opened) {
        await opened.waitForLoadState().catch(() => {})
    }
    check(!!opened && opened.url() === "https://example.org/drakon" && page.url() === fileUrl("samples/en/atm-withdrawal.drakon"),
        "абсолютная ссылка открывается на новой вкладке")
    if (opened) {
        await opened.close()
    }
    const blocked = context.waitForEvent("page", { timeout: 1000 }).catch(() => null)
    await frame.evaluate(() => acquireVsCodeApi().postMessage({ type: "openLink", link: "javascript:alert(1)" }))
    check(!(await blocked) && page.url() === fileUrl("samples/en/atm-withdrawal.drakon"), "ссылка javascript: не открывается")
    await context.close()
}

async function testFiles(browser) {
    console.log("Файлы с ошибкой и с разметкой в тексте")
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: "en-US" })
    const page = await context.newPage()
    await page.goto(fileUrl("samples/broken.drakon"))
    const message = await waitFor(page, async () => {
        const frame = renderFrame(page)
        return frame && await frame.locator("#message").isVisible() && frame.locator("#message-text").textContent()
    })
    check(!!message && message.startsWith("The file is not valid JSON"), "файл не JSON: сообщение об ошибке")
    if (message) {
        await renderFrame(page).locator("#message-open-text-button").click()
        check(!!(await waitFor(page, async () => page.url().endsWith("/samples/broken.drakon?display=source"))),
            "кнопка сообщения открывает текст файла в Gitea")
    }

    // Программа показа на Gitea — sh и sed образа Gitea
    const escaping = await openFile(context, "samples/escaping.drakon", "Ёлка")
    const value = escaping.frame && await escaping.frame.evaluate(() => document.getElementById("drakon-gitea-document").value)
    const expected = trickyText.replace(/\r\n/g, "\n")
    check(value === expected || value === expected + "\n", "текст файла доходит до страницы показа без изменений")
    check(!!escaping.frame && (await escaping.frame.title()) !== "INJECTED", "сценарий из текста файла не выполняется")
    await context.close()
}

async function testThemes(browser) {
    console.log("Тема Gitea")
    // Тема gitea-auto (по умолчанию) — по теме системы
    const auto = await browser.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: "dark", locale: "en-US" })
    const autoPage = await openFile(auto, "samples/en/atm-withdrawal.drakon", "Take the card")
    check(!!autoPage.frame && (await autoPage.frame.evaluate(() => document.body.className)).includes("vscode-dark"),
        "тема gitea-auto при тёмной теме системы — тёмный вариант схемы")
    reportErrors(autoPage.errors)
    await auto.close()

    // Тема пользователя gitea-dark при светлой теме системы
    await api("PATCH", "user/settings", { theme: "gitea-dark" })
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: "light", locale: "en-US" })
    const login = await context.newPage()
    await login.goto(`${gitea.url}/user/login`)
    await login.locator("#user_name").fill(gitea.user)
    await login.locator("#password").fill(gitea.password)
    await Promise.all([login.waitForNavigation(), login.locator("#password").press("Enter")])
    await login.close()
    const { page, frame, errors } = await openFile(context, "samples/en/atm-withdrawal.drakon", "Take the card")
    const info = frame && await frame.evaluate(() => ({
        bodyClass: document.body.className,
        background: document.body.style.getPropertyValue("--vscode-editor-background")
    }))
    check(!!info && info.bodyClass.includes("vscode-dark"), "тема пользователя gitea-dark — тёмный вариант схемы")
    await page.screenshot({ path: path.join(outputDir, `gitea-${browserName}-dark.png`) })
    check(!!info && !!info.background && info.background !== "rgb(255, 255, 255)", `фон схемы — тёмный цвет страницы Gitea (${info && info.background})`)
    reportErrors(errors)
    await page.close()
    await api("PATCH", "user/settings", { theme: "gitea-auto" })
    await context.close()
}

async function testRussian(browser) {
    console.log("Русский интерфейс")
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: "ru-RU" })
    const { frame, errors } = await openFile(context, "samples/ru/atm-withdrawal.drakon", "Принять карту")
    const info = frame && await frame.evaluate(() => ({
        language: document.body.dataset.language,
        themeName: document.getElementById("color-theme-select").selectedOptions[0].textContent
    }))
    check(!!info && info.language === "ru-RU" && info.themeName === "По смыслу",
        `схема на русском, интерфейс на русском (${info && info.language}, ${info && info.themeName})`)
    reportErrors(errors)
    await context.close()
}

async function main() {
    fs.mkdirSync(outputDir, { recursive: true })
    const result = build()
    renderPath = result.renderPath
    testBuild(result)

    const browser = await launchBrowser()
    console.log(`Браузер: ${browserName} ${browser.version()}`)
    try {
        await testRender(browser, result)
        if (gitea.url && gitea.user && gitea.password) {
            console.log(`Gitea: ${gitea.url}`)
            await createRepository()
            await testFilePage(browser, result.version)
            await testNavigation(browser)
            await testFiles(browser)
            await testThemes(browser)
            await testRussian(browser)
        } else {
            console.log("Проверки на Gitea пропущены: нет GITEA_URL, GITEA_USER и GITEA_PASSWORD (их задаёт test/gitea/gitea.sh)")
        }
    } finally {
        await browser.close()
    }

    console.log(failures ? `Не прошло проверок: ${failures}` : "Все проверки прошли")
    process.exitCode = failures ? 1 : 0
}

main().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
