// Снимки VS Code со схемой для описания расширения: media/screenshot-<снимок>-<язык>.png. Английские
// снимки — для README.md (страница расширения), русские — для README.ru.md.
//
//   test/vscode/docker.sh screenshots     # в контейнере, как проверка расширения
//   xvfb-run -a node test/vscode/screenshots.js
//
// Перед запуском собрать пакет: npm run package. Сценарий ставит пакет и русский языковой пакет
// VS Code в отдельный каталог расширений (.vscode-test/screenshots/), запускает VS Code через
// playwright (Electron) с английским или русским интерфейсом и снимает окно. Пакет ставится, а не подключается
// как расширение в разработке: так в заголовке окна нет пометки Extension Development Host.
//
// Перечень языковых пакетов (languagepacks.json в каталоге данных пользователя) VS Code
// составляет при запуске, уже после открытия окна, и первый запуск с русским языком остаётся
// английским. Поэтому
// сначала VS Code запускается один раз вхолостую, и составленный перечень копируется в каталог
// данных каждого снимка. Схема открывается быстрым переходом (Ctrl+P) после загрузки окна: файл
// из командной строки VS Code открывает раньше, чем узнаёт о редакторе схем, и показывает текстом.
"use strict"

const childProcess = require("child_process")
const fs = require("fs")
const path = require("path")
const { _electron: electron } = require("playwright-core")
const { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath } = require("@vscode/test-electron")

const root = path.resolve(__dirname, "..", "..")
const samples = path.join(root, "samples")
const mediaDir = path.join(root, "media")
const workDir = path.join(root, ".vscode-test", "screenshots")
const extensionsDir = path.join(workDir, "extensions")
const languagePack = "MS-CEINTL.vscode-language-pack-ru"
const windowSize = { width: 1440, height: 900 }

// Что снимать: тема VS Code, открываемая схема (samples/<язык>/), сколько раз уменьшить масштаб
// кнопкой «−» (100% → 90% → 75% → 67% → 50%), скрыть ли боковую панель, показать ли рядом текст
// файла. Каждый снимок снимается на обоих языках
const languages = ["en", "ru"]
const shots = [
    {
        name: "screenshot-light",
        colorTheme: "Default Light Modern",
        file: "atm-withdrawal.drakon",
        zoomOut: 3,
        hideSideBar: true
    },
    {
        name: "screenshot-dark",
        colorTheme: "Default Dark Modern",
        file: "sensor-polling.drakon",
        zoomOut: 2,
        hideSideBar: true
    },
    {
        name: "screenshot-split",
        colorTheme: "Default Dark Modern",
        file: "atm-withdrawal.drakon",
        zoomOut: 3,
        hideSideBar: true,
        split: true
    }
]

function packagePath() {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
    const file = path.join(root, `${pkg.name}-${pkg.version}.vsix`)
    if (!fs.existsSync(file)) {
        throw new Error(`package not found: ${file} (run npm run package)`)
    }
    return file
}

function installExtensions(vscodePath) {
    const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(vscodePath)
    const args = [...cliArgs, "--extensions-dir", extensionsDir, "--force",
        "--install-extension", packagePath(), "--install-extension", languagePack]
    childProcess.execFileSync(cli, args, { stdio: "inherit" })
}

function writeSettings(userDataDir, colorTheme) {
    const userDir = path.join(userDataDir, "User")
    fs.mkdirSync(userDir, { recursive: true })
    const settings = {
        "workbench.colorTheme": colorTheme,
        "workbench.startupEditor": "none",
        "workbench.tips.enabled": false,
        "workbench.secondarySideBar.defaultVisibility": "hidden",
        "chat.disableAIFeatures": true,
        "window.titleBarStyle": "custom",
        "window.commandCenter": false,
        "editor.minimap.enabled": false,
        "update.mode": "none",
        "telemetry.telemetryLevel": "off",
        "extensions.ignoreRecommendations": true,
        "security.workspace.trust.enabled": false,
        "drakonFlowcharts.colorTheme": "semantic"
    }
    fs.writeFileSync(path.join(userDir, "settings.json"), JSON.stringify(settings, null, 2))
}

// Схему рисует веб-панель во вложенных iframe; кадры со схемой ищутся по тексту иконок и
// упорядочиваются слева направо. Скрытая вкладка со схемой сохраняет свой кадр
// (retainContextWhenHidden); VS Code скрывает элемент iframe, и такой кадр пропускается
async function isFrameShown(frame) {
    for (let current = frame; current.parentFrame(); current = current.parentFrame()) {
        const element = await current.frameElement().catch(() => null)
        if (!element || !(await element.isVisible())) {
            return false
        }
    }
    return true
}

async function diagramFrames(window) {
    const found = []
    for (const frame of window.frames()) {
        const count = await frame.locator(".drakon-icon-content").count().catch(() => 0)
        if (count > 0 && await isFrameShown(frame)) {
            const box = await frame.locator("#toolbar").boundingBox().catch(() => null)
            found.push({ frame, x: box ? box.x : 0 })
        }
    }
    return found.sort((a, b) => a.x - b.x).map((item) => item.frame)
}

async function waitForDiagrams(window, expected = 1, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        const frames = await diagramFrames(window)
        if (frames.length >= expected) {
            return frames
        }
        await window.waitForTimeout(250)
    }
    throw new Error("diagram did not appear")
}

// Масштаб виджет меняет относительно середины панели; перед снимком схема перетаскивается
// мышью так, чтобы её левый верхний угол оказался у края панели, под панелью инструментов
async function panToTopLeft(window, frame) {
    const marginLeft = 40
    const marginTop = 56
    const area = await frame.locator("#editor-area").boundingBox()
    const corners = await frame.locator(".drakon-icon-content").evaluateAll((items) =>
        items.map((item) => [item.getBoundingClientRect().left, item.getBoundingClientRect().top]))
    const dx = Math.round(marginLeft - Math.min(...corners.map((corner) => corner[0])))
    const dy = Math.round(marginTop - Math.min(...corners.map((corner) => corner[1])))
    const startX = Math.round(area.x + area.width / 2)
    const startY = Math.round(area.y + area.height / 2)
    await window.mouse.move(startX, startY)
    await window.mouse.down()
    await window.mouse.move(startX + dx, startY + dy, { steps: 15 })
    await window.mouse.up()
    await window.waitForTimeout(300)
}

async function zoomOut(frame, steps) {
    for (let i = 0; i < steps; i++) {
        await frame.click("#zoom-out-button")
        await frame.waitForTimeout(200)
    }
}

function launch(vscodePath, userDataDir, language) {
    return electron.launch({
        executablePath: vscodePath,
        args: [
            samples,
            `--user-data-dir=${userDataDir}`,
            `--extensions-dir=${extensionsDir}`,
            `--locale=${language}`,
            "--skip-welcome",
            "--skip-release-notes",
            "--disable-workspace-trust",
            ...(process.env.VSCODE_NO_SANDBOX ? ["--no-sandbox", "--disable-gpu"] : [])
        ]
    })
}

// Холостой запуск: VS Code составляет перечень языковых пакетов
async function prepareLanguagePacks(vscodePath) {
    const userDataDir = path.join(workDir, "user-data-warmup")
    fs.rmSync(userDataDir, { recursive: true, force: true })
    writeSettings(userDataDir, "Default Light Modern")
    const file = path.join(userDataDir, "languagepacks.json")
    const app = await launch(vscodePath, userDataDir, "ru")
    try {
        await app.firstWindow()
        const deadline = Date.now() + 60000
        while (!(fs.existsSync(file) && fs.readFileSync(file, "utf8").includes("\"ru\""))) {
            if (Date.now() > deadline) {
                throw new Error("VS Code did not register the Russian language pack")
            }
            await new Promise((resolve) => setTimeout(resolve, 500))
        }
    } finally {
        await app.close()
    }
    return file
}

async function openFile(window, fileName) {
    await window.waitForSelector(".monaco-workbench .part.editor", { timeout: 60000 })
    await window.waitForTimeout(1500)
    await window.keyboard.press("Control+P")
    await window.waitForTimeout(500)
    await window.keyboard.type(fileName)
    // Enter до появления найденного файла быстрый переход пропускает
    await window.waitForSelector(".quick-input-widget .monaco-list-row", { timeout: 30000 })
    await window.waitForTimeout(300)
    await window.keyboard.press("Enter")
}

async function takeShot(vscodePath, languagePacks, shot, language) {
    const name = `${shot.name}-${language}`
    const userDataDir = path.join(workDir, "user-data-" + name)
    fs.rmSync(userDataDir, { recursive: true, force: true })
    writeSettings(userDataDir, shot.colorTheme)
    fs.copyFileSync(languagePacks, path.join(userDataDir, "languagepacks.json"))

    const app = await launch(vscodePath, userDataDir, language)
    try {
        const window = await app.firstWindow()
        await app.evaluate(({ BrowserWindow }, size) => {
            const [win] = BrowserWindow.getAllWindows()
            win.setSize(size.width, size.height)
            win.center()
        }, windowSize)
        await openFile(window, `${language}/${shot.file}`)
        let frames
        try {
            frames = await waitForDiagrams(window)
        } catch (error) {
            // Что было на экране и какие кадры были в окне — для разбора
            await window.screenshot({ path: path.join(workDir, name + "-failed.png") })
            console.error("frames:\n  " + window.frames().map((frame) => frame.url()).join("\n  "))
            throw error
        }

        if (shot.hideSideBar) {
            await window.keyboard.press("Control+B")
            await window.waitForTimeout(800)
        }

        if (shot.split) {
            // Вторая группа редакторов с той же схемой; в ней кнопка «{ }» открывает текст файла
            await window.keyboard.press("Control+Backslash")
            frames = await waitForDiagrams(window, 2)
            await frames[1].click("#open-text-button")
            await window.waitForTimeout(1500)
            frames = await waitForDiagrams(window)
        }

        await zoomOut(frames[0], shot.zoomOut || 0)
        await panToTopLeft(window, frames[0])

        // Время на раскладку схемы и уведомления о запуске
        await window.waitForTimeout(2500)
        const file = path.join(mediaDir, name + ".png")
        await window.screenshot({ path: file })
        console.log("  saved " + path.relative(root, file))
    } finally {
        await app.close()
    }
}

async function main() {
    const vscodePath = await downloadAndUnzipVSCode(process.env.VSCODE_VERSION || "stable")
    // Каталог расширений — с нуля: расширение, оставшееся от прежних прогонов (например, под
    // прежним именем), тоже открывало бы .drakon, и VS Code показал бы на снимке вопрос о выборе
    // редактора
    fs.rmSync(extensionsDir, { recursive: true, force: true })
    fs.mkdirSync(extensionsDir, { recursive: true })
    installExtensions(vscodePath)
    const languagePacks = await prepareLanguagePacks(vscodePath)
    fs.mkdirSync(mediaDir, { recursive: true })
    for (const language of languages) {
        for (const shot of shots) {
            await takeShot(vscodePath, languagePacks, shot, language)
        }
    }
}

main().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
