// Проверки расширения для браузера: сборка (browser/build.js), схема на странице файла .drakon,
// страница просмотра во вкладке, язык, тема и цветовая тема.
//
//   npm run test:browser
//
// Расширение собирается заново и загружается в полный Chromium из кэша playwright (оболочка
// headless_shell расширений не загружает) или в браузер из CHROMIUM_PATH. Файлы .drakon отдаёт
// локальный http-сервер с разными типами содержимого.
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

// Адрес → тип содержимого и текст
const routes = {
    "/files/atm-withdrawal.drakon": ["text/plain; charset=utf-8", sampleEn],
    "/files/ru/atm-withdrawal.drakon": ["text/plain; charset=utf-8", sampleRu],
    "/files/query.drakon": ["text/plain; charset=utf-8", sampleEn],
    "/json/atm-withdrawal.drakon": ["application/json; charset=utf-8", sampleEn],
    "/files/broken.drakon": ["text/plain; charset=utf-8", "{ not json"],
    "/files/atm-withdrawal.txt": ["text/plain; charset=utf-8", sampleEn],
    "/html/page.drakon": ["text/html; charset=utf-8", "<!DOCTYPE html><title>page</title><pre>{}</pre>"]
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
        response.writeHead(200, { "Content-Type": route[0] })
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

function viewerFrame(page, extensionOrigin) {
    return page.frames().find((frame) => frame.url().startsWith(extensionOrigin + "/viewer.html"))
}

// Фрейм просмотра на странице файла: ждёт, пока в нём появятся иконки схемы
async function waitForDiagram(page, extensionOrigin, text) {
    for (let i = 0; i < 50; i++) {
        const frame = viewerFrame(page, extensionOrigin)
        if (frame && (await frame.locator(".drakon-icon-content", { hasText: text }).count().catch(() => 0)) > 0) {
            return frame
        }
        await page.waitForTimeout(100)
    }
    return null
}

async function isVisible(locator) {
    return (await locator.count()) > 0 && locator.first().isVisible()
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
    check(html.indexOf("browser/host.js") < html.indexOf("webview/viewer.js"), "browser/host.js загружается раньше веб-панели")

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
    console.log("Страница файла .drakon")
    const { page, errors } = await openPage(browser, `${baseUrl}/files/atm-withdrawal.drakon`)
    const frame = await waitForDiagram(page, browser.extensionOrigin, "Take the card")
    check(!!frame, "текст файла показан схемой во фрейме расширения")
    if (!frame) {
        await page.close()
        return
    }
    check(!(await page.locator("body > pre").isVisible()), "текст файла скрыт")
    const info = await frame.evaluate(() => ({
        bodyClass: document.body.className,
        language: document.body.dataset.language,
        editable: document.body.dataset.editable,
        palette: document.getElementById("palette").hidden,
        title: document.title,
        theme: document.getElementById("color-theme-select").value,
        themeName: document.getElementById("color-theme-select").selectedOptions[0].textContent
    }))
    check(info.bodyClass.includes("vscode-light"), `светлая тема системы — светлый вариант (${info.bodyClass})`)
    check(info.language.startsWith("en") && info.themeName === "By meaning", `язык интерфейса — язык браузера (${info.language}, ${info.themeName})`)
    check(info.editable === "false" && info.palette, "схема без правки: панели вставки нет")
    check(info.title === "atm-withdrawal.drakon", `заголовок страницы просмотра — имя файла (${info.title})`)

    // Сообщение update от страницы файла веб-панель не получает: текст приходит только
    // сообщением document через browser/host.js
    await page.evaluate((text) => {
        document.querySelector("iframe").contentWindow.postMessage({ type: "update", text: text, fileName: "x.drakon" }, "*")
    }, otherDiagram)
    await page.waitForTimeout(400)
    check((await frame.locator(".drakon-icon-content", { hasText: "Injected text" }).count()) === 0
        && (await frame.locator(".drakon-icon-content", { hasText: "Take the card" }).count()) > 0,
    "сообщение update от страницы файла не меняет схему")

    // Кнопка «{ }» возвращает текст файла, кнопка «Схема» — схему
    await frame.locator("#open-text-button").click()
    await page.waitForTimeout(200)
    const back = page.locator("button", { hasText: "Flowchart" })
    check(await page.locator("body > pre").isVisible() && !(await page.locator("iframe").isVisible()),
        "кнопка «{ }» показывает текст файла")
    check(await isVisible(back), "поверх текста — кнопка «Flowchart»")
    if (await isVisible(back)) {
        await back.click()
    } else {
        await page.evaluate(() => document.querySelector("iframe").contentWindow.focus())
    }
    await page.waitForTimeout(200)
    check(await page.locator("iframe").isVisible() && !(await page.locator("body > pre").isVisible()) && !(await back.isVisible()),
        "кнопка «Flowchart» возвращает схему")

    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

async function testOtherPages(browser, baseUrl) {
    console.log("Другие адреса и типы содержимого")
    for (const [url, text, description] of [
        ["/json/atm-withdrawal.drakon", "Take the card", "файл с типом application/json показан схемой"],
        ["/files/query.drakon?raw=1", "Take the card", "адрес с параметрами после .drakon показан схемой"]
    ]) {
        const { page } = await openPage(browser, baseUrl + url)
        check(!!(await waitForDiagram(page, browser.extensionOrigin, text)), description)
        await page.close()
    }
    for (const [url, description] of [
        ["/files/atm-withdrawal.txt", "адрес не на .drakon: фрейма нет"],
        ["/html/page.drakon", "страница HTML с адресом на .drakon: фрейма нет"]
    ]) {
        const { page } = await openPage(browser, baseUrl + url)
        await page.waitForTimeout(500)
        check(!viewerFrame(page, browser.extensionOrigin) && (await page.locator("iframe").count()) === 0, description)
        await page.close()
    }

    // Файл не JSON: веб-панель сообщает об ошибке, её кнопка возвращает текст файла
    const { page } = await openPage(browser, `${baseUrl}/files/broken.drakon`)
    let frame = null
    for (let i = 0; i < 50 && !frame; i++) {
        const candidate = viewerFrame(page, browser.extensionOrigin)
        if (candidate && await candidate.locator("#message").isVisible().catch(() => false)) {
            frame = candidate
        } else {
            await page.waitForTimeout(100)
        }
    }
    check(!!frame && (await frame.locator("#message-text").textContent()).startsWith("The file is not valid JSON"),
        "файл не JSON: сообщение об ошибке")
    if (frame) {
        await frame.locator("#message-open-text-button").click()
        await page.waitForTimeout(200)
        check(await page.locator("body > pre").isVisible(), "кнопка сообщения показывает текст файла")
    }
    await page.close()
}

async function testColorScheme(browser, baseUrl) {
    console.log("Тёмная тема и цветовая тема схемы")
    const { page, errors } = await openPage(browser, `${baseUrl}/files/atm-withdrawal.drakon`, { colorScheme: "dark" })
    const frame = await waitForDiagram(page, browser.extensionOrigin, "Take the card")
    check(!!frame && (await frame.evaluate(() => document.body.className)).includes("vscode-dark"),
        "тёмная тема системы — тёмный вариант")
    if (!frame) {
        await page.close()
        return
    }
    await page.emulateMedia({ colorScheme: "light" })
    await page.waitForTimeout(300)
    check(!!frame && (await frame.evaluate(() => document.body.className)).includes("vscode-light"),
        "смена темы системы меняет вариант без перезагрузки")

    // Цветовая тема, выбранная на одной странице, переходит на открытые и новые страницы
    const second = await openPage(browser, `${baseUrl}/files/atm-withdrawal.drakon`)
    const secondFrame = await waitForDiagram(second.page, browser.extensionOrigin, "Take the card")
    await secondFrame.locator("#color-theme-select").selectOption("paper")
    await page.waitForTimeout(400)
    check((await frame.locator("#color-theme-select").inputValue()) === "paper", "выбор цветовой темы переходит на открытую страницу")
    const third = await openPage(browser, `${baseUrl}/files/atm-withdrawal.drakon`)
    const thirdFrame = await waitForDiagram(third.page, browser.extensionOrigin, "Take the card")
    check((await thirdFrame.locator("#color-theme-select").inputValue()) === "paper", "и на новую страницу")
    await thirdFrame.locator("#color-theme-select").selectOption("semantic")
    await page.waitForTimeout(300)

    for (const item of [{ page, errors }, second, third]) {
        check(item.errors.length === 0, "ошибок в консоли нет" + (item.errors.length ? ": " + item.errors.join("; ") : ""))
        await item.page.close()
    }
}

async function testLinks(browser, baseUrl) {
    console.log("Ссылки действий")
    const { page } = await openPage(browser, `${baseUrl}/files/atm-withdrawal.drakon`)
    const frame = await waitForDiagram(page, browser.extensionOrigin, "Take the card")
    check(!!frame, "схема показана")
    if (!frame) {
        await page.close()
        return
    }
    // Сообщение openLink веб-панели: относительная ссылка — от адреса файла
    const opened = browser.context.waitForEvent("page", { timeout: 3000 }).catch(() => null)
    await frame.evaluate(() => acquireVsCodeApi().postMessage({ type: "openLink", link: "../json/atm-withdrawal.drakon" }))
    const tab = await opened
    if (tab) {
        await tab.waitForLoadState().catch(() => { })
    }
    check(!!tab && tab.url() === `${baseUrl}/json/atm-withdrawal.drakon`, `относительная ссылка открывается от адреса файла (${tab && tab.url()})`)
    if (tab) {
        await tab.close()
    }
    const blocked = browser.context.waitForEvent("page", { timeout: 1000 }).catch(() => null)
    await frame.evaluate(() => acquireVsCodeApi().postMessage({ type: "openLink", link: "javascript:alert(1)" }))
    check(!(await blocked), "ссылка javascript: не открывается")
    await page.close()
}

async function testTab(browser) {
    console.log("Страница просмотра во вкладке")
    const { page, errors } = await openPage(browser, `${browser.extensionOrigin}/viewer.html`)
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

    check(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.join("; ") : ""))
    await page.close()
}

async function testRussian(extensionDir, baseUrl) {
    console.log("Русский интерфейс")
    const browser = await launch(extensionDir, "ru")
    try {
        const { page, errors } = await openPage(browser, `${baseUrl}/files/ru/atm-withdrawal.drakon`)
        const frame = await waitForDiagram(page, browser.extensionOrigin, "Принять карту")
        check(!!frame, "схема на русском показана")
        if (frame) {
            const info = await frame.evaluate(() => ({
                language: document.body.dataset.language,
                themeName: document.getElementById("color-theme-select").selectedOptions[0].textContent,
                openTitle: document.getElementById("open-text-button").title
            }))
            check(info.language.startsWith("ru") && info.themeName === "По смыслу" && info.openTitle === "Открыть как текст",
                `интерфейс веб-панели на русском (${info.language}, ${info.themeName})`)
            await frame.locator("#open-text-button").click()
            await page.waitForTimeout(200)
            check(await isVisible(page.locator("button", { hasText: "Схема" })), "кнопка «Схема» поверх текста")
        }
        const tab = await openPage(browser, `${browser.extensionOrigin}/viewer.html`)
        check((await tab.page.locator("#host-start-text").textContent()).startsWith("Откройте файл .drakon"),
            "приглашение во вкладке на русском")
        for (const item of [{ page, errors }, tab]) {
            check(item.errors.length === 0, "ошибок в консоли нет" + (item.errors.length ? ": " + item.errors.join("; ") : ""))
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
