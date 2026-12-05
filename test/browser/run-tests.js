// Проверки расширения для браузера: сборка (browser/build.js), файл как есть (raw) — схемой на
// странице просмотра, страница просмотра во вкладке, язык, тема и цветовая тема.
//
//   npm run test:browser
//
// Расширение собирается заново и загружается в полный Chromium из кэша playwright (оболочка
// headless_shell расширений не загружает) или в браузер из CHROMIUM_PATH. Файлы .drakon отдаёт
// локальный http-сервер с разными типами содержимого; файл как есть он отдаёт, как Gitea и GitHub,
// с заголовком Content-Security-Policy: sandbox.
"use strict"

const fs = require("fs")
const http = require("http")
const os = require("os")
const path = require("path")
const zlib = require("zlib")
const { chromium } = require("playwright-core")
const { build } = require("../../browser/build")

const root = path.resolve(__dirname, "..", "..")
const sampleEn = fs.readFileSync(path.join(root, "samples", "en", "atm-withdrawal.drakon"), "utf8")
const sampleRu = fs.readFileSync(path.join(root, "samples", "ru", "atm-withdrawal.drakon"), "utf8")
const otherDiagram = JSON.stringify({ name: "Injected", items: { a1: { type: "action", content: "Injected text" } } })

const plain = "text/plain; charset=utf-8"
const rawCsp = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

// Адрес → тип содержимого, текст и заголовок Content-Security-Policy
const routes = {
    "/files/atm-withdrawal.drakon": [plain, sampleEn, rawCsp],
    "/files/ru/atm-withdrawal.drakon": [plain, sampleRu, rawCsp],
    "/files/query.drakon": [plain, sampleEn, rawCsp],
    "/files/broken.drakon": [plain, "{ not json", rawCsp],
    "/files/atm-withdrawal.txt": [plain, sampleEn, rawCsp],
    "/plain/atm-withdrawal.drakon": [plain, sampleEn, ""],
    "/json/atm-withdrawal.drakon": ["application/json; charset=utf-8", sampleEn, ""],
    "/html/page.drakon": ["text/html; charset=utf-8", "<!DOCTYPE html><title>page</title><pre>{}</pre>", ""]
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

function findChromium() {
    if (process.env.CHROMIUM_PATH) {
        return process.env.CHROMIUM_PATH
    }
    const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), ".cache", "ms-playwright")
    const found = []
    for (const dir of fs.existsSync(cache) ? fs.readdirSync(cache) : []) {
        const match = /^chromium-(\d+)$/.exec(dir)
        if (!match) {
            continue
        }
        for (const binary of [["chrome-linux64", "chrome"], ["chrome-linux", "chrome"], ["chrome-win", "chrome.exe"]]) {
            const file = path.join(cache, dir, ...binary)
            if (fs.existsSync(file)) {
                found.push({ revision: Number(match[1]), file })
            }
        }
    }
    if (!found.length) {
        throw new Error("Chromium not found: install it with 'npx playwright install chromium' or set CHROMIUM_PATH")
    }
    found.sort((a, b) => b.revision - a.revision)
    return found[0].file
}

function startServer() {
    const server = http.createServer((request, response) => {
        const pathname = new URL(request.url, "http://localhost").pathname
        // Значок вкладки браузер запрашивает сам; ответ 404 он отметил бы ошибкой в консоли
        if (pathname === "/favicon.ico") {
            response.writeHead(204)
            response.end()
            return
        }
        const route = routes[pathname]
        if (!route) {
            response.writeHead(404)
            response.end()
            return
        }
        const headers = { "Content-Type": route[0] }
        if (route[2]) {
            headers["Content-Security-Policy"] = route[2]
        }
        response.writeHead(200, headers)
        response.end(route[1])
    })
    return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)))
}

async function launch(extensionDir, language) {
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "drakon-browser-test-"))
    const context = await chromium.launchPersistentContext(userDir, {
        executablePath: findChromium(),
        headless: true,
        locale: language,
        viewport: { width: 1280, height: 800 },
        args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, `--lang=${language}`]
    })
    let [worker] = context.serviceWorkers()
    if (!worker) {
        worker = await context.waitForEvent("serviceworker")
    }
    // Для адресов chrome-extension: URL в Node.js возвращает origin "null": схема не из списка
    // специальных
    const extensionOrigin = worker.url().split("/").slice(0, 3).join("/")
    return {
        context,
        extensionOrigin,
        viewerUrl: extensionOrigin + "/viewer.html",
        close: async () => {
            await context.close()
            fs.rmSync(userDir, { recursive: true, force: true })
        }
    }
}

// Страница с учётом ошибок и предупреждений в консоли, в том числе во фрейме расширения
async function openPage(browser, url, options = {}) {
    const page = await browser.context.newPage()
    const errors = []
    page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") {
            errors.push(message.type() + ": " + message.text())
        }
    })
    page.on("pageerror", (error) => errors.push("pageerror: " + error.message))
    if (options.colorScheme) {
        await page.emulateMedia({ colorScheme: options.colorScheme })
    }
    if (url) {
        await page.goto(url)
    }
    return { page, errors }
}

async function waitFor(page, condition) {
    for (let i = 0; i < 50; i++) {
        const result = await condition().catch(() => null)
        if (result) {
            return result
        }
        await page.waitForTimeout(100)
    }
    return null
}

// Страница просмотра во вкладке: адрес и иконка с текстом
async function waitForViewer(browser, page, text) {
    return waitFor(page, async () => page.url().startsWith(browser.viewerUrl)
        && (await page.locator(".drakon-icon-content", { hasText: text }).count()) > 0)
}


async function isVisible(locator) {
    return (await locator.count()) > 0 && locator.first().isVisible()
}

function reportErrors(errors) {
    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
}

// -------------------------------------------------------------------------------------------

function testBuild(result) {
    console.log("Сборка (browser/build.js)")
    const manifest = JSON.parse(fs.readFileSync(path.join(result.outDir, "manifest.json"), "utf8"))
    const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version
    check(manifest.manifest_version === 3 && manifest.version === version, `манифест MV3 с версией из package.json (${manifest.version})`)
    const missing = [].concat(
        Object.values(manifest.icons),
        Object.values(manifest.action.default_icon),
        [manifest.background.service_worker],
        ...manifest.content_scripts.map((script) => script.js),
        ["viewer.html", "_locales/en/messages.json", "_locales/ru/messages.json"]
    ).filter((file) => !fs.existsSync(path.join(result.outDir, file)))
    check(missing.length === 0, "файлы манифеста есть в сборке" + (missing.length ? ": " + missing.join(", ") : ""))

    const html = fs.readFileSync(path.join(result.outDir, "viewer.html"), "utf8")
    const referenced = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1])
    check(referenced.length > 0 && referenced.every((file) => fs.existsSync(path.join(result.outDir, file))),
        "файлы, на которые ссылается viewer.html, есть в сборке")
    check(html.includes("script-src 'self'") && !html.includes("nonce"), "viewer.html: сценарии только из расширения, без разового ключа")
    check(html.indexOf("browser/host.js") >= 0 && html.indexOf("browser/host.js") < html.indexOf("webview/viewer.js"),
        "browser/host.js загружается раньше веб-панели")

    // Архив: имена и содержимое записей совпадают с каталогом сборки
    const zip = fs.readFileSync(result.zipPath)
    const entries = readZip(zip)
    const files = listFiles(result.outDir)
    check(entries.length === files.length && entries.every((entry) => files.includes(entry.name)),
        `в архиве те же файлы, что в каталоге сборки (${entries.length})`)
    check(entries.every((entry) => entry.data.equals(fs.readFileSync(path.join(result.outDir, entry.name)))),
        "содержимое записей архива совпадает с файлами")
    check(entries.length > 0 && entries[0].name === "manifest.json", "manifest.json — в корне архива")
}

// Разбор архива по центральному каталогу; записи сжаты deflate
function readZip(buffer) {
    const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    const count = buffer.readUInt16LE(end + 10)
    let offset = buffer.readUInt32LE(end + 16)
    const entries = []
    for (let i = 0; i < count; i++) {
        const compressedSize = buffer.readUInt32LE(offset + 20)
        const nameLength = buffer.readUInt16LE(offset + 28)
        const extraLength = buffer.readUInt16LE(offset + 30)
        const commentLength = buffer.readUInt16LE(offset + 32)
        const localOffset = buffer.readUInt32LE(offset + 42)
        const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength)
        const localNameLength = buffer.readUInt16LE(localOffset + 26)
        const localExtraLength = buffer.readUInt16LE(localOffset + 28)
        const start = localOffset + 30 + localNameLength + localExtraLength
        const data = zlib.inflateRawSync(buffer.subarray(start, start + compressedSize))
        entries.push({ name, data })
        offset += 46 + nameLength + extraLength + commentLength
    }
    return entries
}

function listFiles(dir, prefix = "") {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
        ? listFiles(path.join(dir, entry.name), prefix + entry.name + "/")
        : [prefix + entry.name])
}

async function testRawPage(browser, baseUrl) {
    console.log("Файл как есть (raw) с заголовком CSP sandbox")
    const fileUrl = `${baseUrl}/files/atm-withdrawal.drakon`
    const { page, errors } = await openPage(browser, fileUrl)
    check(await waitForViewer(browser, page, "Take the card"), "вкладка переходит на страницу просмотра со схемой")
    const url = new URL(page.url())
    check(url.searchParams.get("src") === fileUrl && url.hash.startsWith("#document%3A"),
        `в адресе страницы просмотра — адрес файла и ключ (${page.url().slice(browser.viewerUrl.length)})`)
    const info = await page.evaluate(() => ({
        bodyClass: document.body.className,
        language: document.body.dataset.language,
        editable: document.body.dataset.editable,
        palette: document.getElementById("palette").hidden,
        start: document.getElementById("host-start").hidden,
        title: document.title,
        themeName: document.getElementById("color-theme-select").selectedOptions[0].textContent
    }))
    check(info.bodyClass.includes("vscode-light"), `светлая тема системы — светлый вариант (${info.bodyClass})`)
    check(info.language.startsWith("en") && info.themeName === "By meaning", `язык интерфейса — язык браузера (${info.language}, ${info.themeName})`)
    check(info.editable === "false" && info.palette, "схема без правки: панели вставки нет")
    check(info.start, "приглашения открыть файл нет")
    check(info.title === "atm-withdrawal.drakon", `заголовок вкладки — имя файла (${info.title})`)

    // Переход на страницу просмотра заменяет запись истории файла
    await page.goBack()
    check(page.url() === "about:blank", `«Назад» ведёт на страницу до файла (${page.url()})`)
    await page.goForward()
    check(await waitForViewer(browser, page, "Take the card"), "«Вперёд» снова показывает схему")

    // Кнопка «{ }» открывает текст файла, кнопка «Flowchart» поверх него — схему
    await page.locator("#open-text-button").click()
    const textShown = await waitFor(page, async () => page.url() === fileUrl + "#drakon-text"
        && await page.locator("body > pre").isVisible())
    check(textShown, `кнопка «{ }» открывает текст файла (${page.url()})`)
    const back = page.locator("button", { hasText: "Flowchart" })
    check(await isVisible(back), "поверх текста — кнопка «Flowchart»")
    if (await isVisible(back)) {
        await back.click()
    }
    check(await waitForViewer(browser, page, "Take the card"), "кнопка «Flowchart» возвращает схему")

    reportErrors(errors)
    await page.close()
}

async function testOtherPages(browser, baseUrl) {
    console.log("Другие адреса и типы содержимого")
    for (const [url, description] of [
        ["/plain/atm-withdrawal.drakon", "файл без заголовка CSP показан схемой"],
        ["/json/atm-withdrawal.drakon", "файл с типом application/json показан схемой"],
        ["/files/query.drakon?raw=1", "адрес с параметрами после .drakon показан схемой"]
    ]) {
        const { page } = await openPage(browser, baseUrl + url)
        check(await waitForViewer(browser, page, "Take the card"), description)
        await page.close()
    }
    for (const [url, description] of [
        ["/files/atm-withdrawal.txt", "адрес не на .drakon остаётся текстом"],
        ["/html/page.drakon", "страница HTML с адресом на .drakon остаётся собой"]
    ]) {
        const { page } = await openPage(browser, baseUrl + url)
        await page.waitForTimeout(700)
        check(page.url() === baseUrl + url && (await page.locator("iframe").count()) === 0, description)
        await page.close()
    }

    // Файл не JSON: веб-панель сообщает об ошибке, её кнопка открывает текст файла
    const { page } = await openPage(browser, `${baseUrl}/files/broken.drakon`)
    const message = await waitFor(page, async () => page.url().startsWith(browser.viewerUrl)
        && await page.locator("#message").isVisible() && page.locator("#message-text").textContent())
    check(!!message && message.startsWith("The file is not valid JSON"), "файл не JSON: сообщение об ошибке")
    if (message) {
        await page.locator("#message-open-text-button").click()
        check(await waitFor(page, async () => page.url().endsWith("/files/broken.drakon#drakon-text")
            && await page.locator("body > pre").isVisible()), "кнопка сообщения открывает текст файла")
    }
    await page.close()

    // Страница просмотра во фрейме чужой страницы: веб-панель получает сообщения только от
    // browser/host.js, сообщение update от страницы схему не меняет
    const outer = await openPage(browser, `${baseUrl}/html/page.drakon`)
    await outer.page.evaluate((url) => {
        const frame = document.createElement("iframe")
        frame.src = url
        document.body.appendChild(frame)
    }, browser.viewerUrl)
    const frame = await waitFor(outer.page, async () => {
        const found = outer.page.frames().find((item) => item.url().startsWith(browser.viewerUrl))
        return found && await found.locator("#host-start").isVisible() ? found : null
    })
    if (frame) {
        await outer.page.evaluate((text) => {
            document.querySelector("iframe").contentWindow.postMessage({ type: "update", text: text, fileName: "x.drakon" }, "*")
        }, otherDiagram)
        await outer.page.waitForTimeout(400)
    }
    check(!!frame && (await frame.locator(".drakon-icon-content", { hasText: "Injected text" }).count()) === 0
        && await frame.locator("#host-start").isVisible(), "сообщение update от чужой страницы не меняет схему")
    await outer.page.close()
}

async function testViewerAddress(browser, baseUrl) {
    console.log("Адрес страницы просмотра")
    // Ключа в хранилище нет (браузер перезапущен): файл открывается заново по адресу
    const fileUrl = `${baseUrl}/files/atm-withdrawal.drakon`
    const { page, errors } = await openPage(browser, `${browser.viewerUrl}?src=${encodeURIComponent(fileUrl)}#document%3Amissing`)
    check(await waitForViewer(browser, page, "Take the card") && !page.url().includes("missing"),
        "ключа нет в хранилище — файл открывается заново и показан схемой")
    reportErrors(errors)
    await page.close()

    // Адрес файла не http, https или file: страница его не берёт, даже если ключ есть в хранилище
    const holder = await openPage(browser, browser.viewerUrl)
    const key = (await holder.page.evaluate(() => chrome.runtime.sendMessage({
        type: "store", text: "{}", fileName: "stored.drakon", url: ""
    }))).key
    await holder.page.close()
    for (const src of ["javascript:alert(1)", "data:text/plain,{}"]) {
        const item = await openPage(browser, `${browser.viewerUrl}?src=${encodeURIComponent(src)}#${encodeURIComponent(key)}`)
        await item.page.waitForTimeout(700)
        check(item.page.url().startsWith(browser.viewerUrl) && await item.page.locator("#host-start").isVisible()
            && (await item.page.title()) !== "stored.drakon",
            `адрес ${src.split(":")[0]}: не открывается, на странице — приглашение`)
        await item.page.close()
    }

    // В хранилище остаются последние 20 файлов. Записи сохраняются с паузой: порядок записей
    // фоновый сценарий определяет по времени сохранения
    const tab = await openPage(browser, browser.viewerUrl)
    const stored = await tab.page.evaluate(async () => {
        const keys = []
        for (let i = 0; i < 25; i++) {
            const response = await chrome.runtime.sendMessage({ type: "store", text: "{}", fileName: `f${i}.drakon`, url: "" })
            keys.push(response.key)
            await new Promise((resolve) => setTimeout(resolve, 3))
        }
        const items = await chrome.storage.session.get(null)
        const names = Object.keys(items).filter((name) => name.startsWith("document:"))
        return { count: names.length, kept: keys.slice(5).every((key) => names.includes(key)), dropped: keys.slice(0, 5).some((key) => names.includes(key)) }
    })
    check(stored.count === 20 && stored.kept && !stored.dropped, `в хранилище — последние 20 файлов (${stored.count})`)
    await tab.page.close()
}

async function testColorScheme(browser, baseUrl) {
    console.log("Тёмная тема и цветовая тема схемы")
    const fileUrl = `${baseUrl}/files/atm-withdrawal.drakon`
    const { page, errors } = await openPage(browser, fileUrl, { colorScheme: "dark" })
    await waitForViewer(browser, page, "Take the card")
    check((await page.evaluate(() => document.body.className)).includes("vscode-dark"), "тёмная тема системы — тёмный вариант")
    await page.emulateMedia({ colorScheme: "light" })
    await page.waitForTimeout(300)
    check((await page.evaluate(() => document.body.className)).includes("vscode-light"),
        "смена темы системы меняет вариант без перезагрузки")

    // Цветовая тема, выбранная на одной странице, переходит на открытые и новые страницы
    const second = await openPage(browser, fileUrl)
    await waitForViewer(browser, second.page, "Take the card")
    await second.page.locator("#color-theme-select").selectOption("paper")
    await page.waitForTimeout(400)
    check((await page.locator("#color-theme-select").inputValue()) === "paper", "выбор цветовой темы переходит на открытую страницу")
    const third = await openPage(browser, fileUrl)
    await waitForViewer(browser, third.page, "Take the card")
    check((await third.page.locator("#color-theme-select").inputValue()) === "paper", "и на новую страницу")
    await second.page.locator("#color-theme-select").selectOption("semantic")
    await page.waitForTimeout(300)

    for (const item of [{ page, errors }, second, third]) {
        reportErrors(item.errors)
        await item.page.close()
    }
}

async function testLinks(browser, baseUrl) {
    console.log("Ссылки действий")
    const { page } = await openPage(browser, `${baseUrl}/files/atm-withdrawal.drakon`)
    check(await waitForViewer(browser, page, "Take the card"), "схема показана")
    // Сообщение openLink веб-панели: относительная ссылка — от адреса файла
    const opened = browser.context.waitForEvent("page", { timeout: 3000 }).catch(() => null)
    await page.evaluate(() => acquireVsCodeApi().postMessage({ type: "openLink", link: "atm-withdrawal.txt" }))
    const tab = await opened
    if (tab) {
        await tab.waitForLoadState().catch(() => { })
    }
    check(!!tab && tab.url() === `${baseUrl}/files/atm-withdrawal.txt`, `относительная ссылка открывается от адреса файла (${tab && tab.url()})`)
    if (tab) {
        await tab.close()
    }
    const blocked = browser.context.waitForEvent("page", { timeout: 1000 }).catch(() => null)
    await page.evaluate(() => acquireVsCodeApi().postMessage({ type: "openLink", link: "javascript:alert(1)" }))
    check(!(await blocked), "ссылка javascript: не открывается")
    await page.close()
}

async function testTab(browser) {
    console.log("Страница просмотра во вкладке")
    const { page, errors } = await openPage(browser, browser.viewerUrl)
    check(await page.locator("#host-start").isVisible() && await page.locator("#host-start-button").isVisible(),
        "без файла — приглашение открыть файл")
    check(await page.locator("#toolbar #host-open-button").count() === 1, "на панели инструментов — кнопка открытия файла")
    await page.locator("#host-file-input").setInputFiles(path.join(root, "samples", "en", "atm-withdrawal.drakon"))
    await page.waitForTimeout(800)
    check(!(await page.locator("#host-start").isVisible()), "после выбора файла приглашения нет")
    check((await page.locator(".drakon-icon-content", { hasText: "Take the card" }).count()) > 0, "выбранный файл показан схемой")
    check((await page.title()) === "atm-withdrawal.drakon", `заголовок вкладки — имя файла (${await page.title()})`)

    await page.locator("#open-text-button").click()
    await page.waitForTimeout(200)
    check(await page.locator("#host-source").isVisible() && (await page.locator("#host-source-text").textContent()) === sampleEn,
        "кнопка «{ }» показывает текст файла")
    await page.locator("#host-source-close").click()
    await page.waitForTimeout(200)
    check(!(await page.locator("#host-source").isVisible()), "кнопка «Flowchart» возвращает схему")

    // Другой файл: перетаскивание на страницу
    await page.evaluate((text) => {
        const transfer = new DataTransfer()
        transfer.items.add(new File([text], "dropped.drakon", { type: "application/json" }))
        document.getElementById("editor-area").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }))
    }, otherDiagram)
    await page.waitForTimeout(800)
    check((await page.locator(".drakon-icon-content", { hasText: "Injected text" }).count()) > 0 && (await page.title()) === "dropped.drakon",
        "перетащенный файл показан схемой")

    reportErrors(errors)
    await page.close()
}

async function testRussian(extensionDir, baseUrl) {
    console.log("Русский интерфейс")
    const browser = await launch(extensionDir, "ru")
    try {
        const { page, errors } = await openPage(browser, `${baseUrl}/files/ru/atm-withdrawal.drakon`)
        check(await waitForViewer(browser, page, "Принять карту"), "схема на русском показана")
        const info = await page.evaluate(() => ({
            language: document.body.dataset.language,
            themeName: document.getElementById("color-theme-select").selectedOptions[0].textContent,
            openTitle: document.getElementById("open-text-button").title
        }))
        check(info.language.startsWith("ru") && info.themeName === "По смыслу" && info.openTitle === "Открыть как текст",
            `интерфейс веб-панели на русском (${info.language}, ${info.themeName})`)
        await page.locator("#open-text-button").click()
        check(await waitFor(page, async () => isVisible(page.locator("button", { hasText: "Схема" }))), "кнопка «Схема» поверх текста")

        const tab = await openPage(browser, browser.viewerUrl)
        check((await tab.page.locator("#host-start-text").textContent()).startsWith("Откройте файл .drakon"),
            "приглашение во вкладке на русском")
        for (const item of [{ page, errors }, tab]) {
            reportErrors(item.errors)
        }
    } finally {
        await browser.close()
    }
}

async function main() {
    const result = build()
    testBuild(result)

    const server = await startServer()
    const baseUrl = `http://127.0.0.1:${server.address().port}`
    try {
        const browser = await launch(result.outDir, "en-US")
        try {
            await testRawPage(browser, baseUrl)
            await testOtherPages(browser, baseUrl)
            await testViewerAddress(browser, baseUrl)
            await testColorScheme(browser, baseUrl)
            await testLinks(browser, baseUrl)
            await testTab(browser)
        } finally {
            await browser.close()
        }
        await testRussian(result.outDir, baseUrl)
    } finally {
        server.close()
    }

    console.log(failures ? `Не прошло проверок: ${failures}` : "Все проверки прошли")
    process.exitCode = failures ? 1 : 0
}

main().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
