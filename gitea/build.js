// Сборка модуля показа для Gitea: каталог dist/gitea/ и архив
// dist/drakon-flowcharts-gitea-<версия>.tar.gz. Архив распаковывают в каталог настроек Gitea
// ($GITEA_CUSTOM):
//   public/assets/drakon-flowcharts/          файлы страницы показа: Gitea отдаёт их по адресу
//                                             /assets/drakon-flowcharts/
//   drakon-flowcharts/drakon-gitea-render     программа показа (RENDER_COMMAND)
//   drakon-flowcharts/app.ini                 раздел [markup.drakon] для app.ini
//
//   node gitea/build.js            # или: npm run build:gitea
//
// Страницу показа собирает src/viewer-html.js, как и разметку веб-панели VS Code; программа
// показа — gitea/render.sh с этой разметкой внутри. К адресам сценариев и стилей добавляется
// ?v=<версия>: Gitea разрешает браузеру хранить файлы /assets/ 6 часов, и после обновления модуля
// браузер не возьмёт старые файлы из кэша. Архив собирается без внешних программ; время записей
// одинаковое, поэтому одинаковые файлы дают одинаковый архив.
"use strict"

const fs = require("fs")
const path = require("path")
const zlib = require("zlib")
const { buildViewerHtml, styles, scripts, imagesDir } = require("../src/viewer-html")

const root = path.resolve(__dirname, "..")
const distDir = path.join(root, "dist")
const outDir = path.join(distDir, "gitea")

const assetsDir = "public/assets/drakon-flowcharts"
const moduleDir = "drakon-flowcharts"
const renderName = moduleDir + "/drakon-gitea-render"
const hostStyles = ["shared/host-theme.css"]
const hostScripts = ["gitea/host.js"]

// Место текста файла в разметке и адрес файлов страницы: их подставляет программа показа
const documentMarker = "@DOCUMENT@"
const assetsMarker = "@ASSETS@"
const pageStart = "@PAGE_START@"
const pageEnd = "@PAGE_END@"

// Файлы страницы показа; пути — от корня репозитория и в каталоге assetsDir одинаковые
function assetFiles() {
    const images = fs.readdirSync(path.join(root, imagesDir))
        .filter((name) => name.endsWith(".png"))
        .map((name) => imagesDir + "/" + name)
    return ["LICENSE", "vendor/drakonwidget/LICENSE"].concat(hostStyles, hostScripts, styles, scripts, images)
}

// Разметка страницы показа до текста файла и после него
function buildPage(version) {
    const html = buildViewerHtml({
        resource: (file) => `${assetsMarker}/${file}` + (/\.(js|css)$/.test(file) ? `?v=${version}` : ""),
        cspSource: "'self'",
        language: "en",
        editable: false,
        nonce: null,
        hostStyles,
        hostScripts,
        bodyStart: `<textarea id="drakon-gitea-document" hidden>${documentMarker}</textarea>`
    })
    const parts = html.split(documentMarker)
    if (parts.length !== 2) {
        throw new Error("The page must contain one document marker")
    }
    return { start: parts[0], end: parts[1].replace(/\n$/, "") }
}

function buildRenderScript(version) {
    const template = fs.readFileSync(path.join(root, "gitea", "render.sh"), "utf8")
    const page = buildPage(version)
    for (const part of [page.start, page.end]) {
        if (/^DRAKON_PAGE_(START|END)$/m.test(part)) {
            throw new Error("The page contains a here-document delimiter")
        }
    }
    const lines = template.split("\n")
    for (const marker of [pageStart, pageEnd]) {
        if (lines.filter((line) => line === marker).length !== 1) {
            throw new Error(`gitea/render.sh must contain one line ${marker}`)
        }
    }
    return lines.map((line) => line === pageStart ? page.start : line === pageEnd ? page.end : line).join("\n")
}

function build() {
    const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version
    fs.rmSync(outDir, { recursive: true, force: true })

    const entries = []
    function add(name, data, mode = 0o644) {
        const target = path.join(outDir, ...name.split("/"))
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, data)
        fs.chmodSync(target, mode)
        entries.push({ name, data: Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8"), mode })
    }

    add(renderName, buildRenderScript(version), 0o755)
    add(moduleDir + "/app.ini", fs.readFileSync(path.join(root, "gitea", "app.ini")))
    for (const file of assetFiles()) {
        add(`${assetsDir}/${file}`, fs.readFileSync(path.join(root, ...file.split("/"))))
    }

    const archivePath = path.join(distDir, `drakon-flowcharts-gitea-${version}.tar.gz`)
    fs.writeFileSync(archivePath, zlib.gzipSync(createTar(entries), { level: 9 }))
    console.log(`${path.relative(root, outDir)}/ (${entries.length} files)`)
    console.log(path.relative(root, archivePath))
    return { outDir, archivePath, version, renderPath: path.join(outDir, ...renderName.split("/")), assetsDir, renderName }
}

// -------------------------------------------------------------------------------------------
// Архив tar (ustar): каталоги и файлы, владелец root, время 1980-01-01 00:00 UTC
// -------------------------------------------------------------------------------------------

const tarTime = 315532800

function createTar(entries) {
    const blocks = []
    const dirs = new Set()
    for (const { name, data, mode } of entries) {
        const segments = name.split("/")
        for (let i = 1; i < segments.length; i++) {
            const dir = segments.slice(0, i).join("/") + "/"
            if (!dirs.has(dir)) {
                dirs.add(dir)
                blocks.push(tarHeader(dir, 0, 0o755, "5"))
            }
        }
        blocks.push(tarHeader(name, data.length, mode, "0"), data)
        const padding = (512 - (data.length % 512)) % 512
        if (padding) {
            blocks.push(Buffer.alloc(padding))
        }
    }
    blocks.push(Buffer.alloc(1024))
    return Buffer.concat(blocks)
}

function tarHeader(name, size, mode, type) {
    const header = Buffer.alloc(512)
    let prefix = ""
    let shortName = name
    // Имя длиннее 100 байт делится по косой черте: начало — в поле prefix (до 155 байт)
    if (Buffer.byteLength(name) > 100) {
        const cut = name.lastIndexOf("/", name.length - 2)
        prefix = name.slice(0, cut)
        shortName = name.slice(cut + 1)
        if (cut < 0 || Buffer.byteLength(prefix) > 155 || Buffer.byteLength(shortName) > 100) {
            throw new Error(`The name is too long for tar: ${name}`)
        }
    }
    header.write(shortName, 0, 100, "utf8")
    writeOctal(header, mode, 100, 8)
    writeOctal(header, 0, 108, 8)
    writeOctal(header, 0, 116, 8)
    writeOctal(header, size, 124, 12)
    writeOctal(header, tarTime, 136, 12)
    header.fill(" ", 148, 156)
    header.write(type, 156, 1, "ascii")
    header.write("ustar\u000000", 257, 8, "ascii")
    header.write("root", 265, 32, "ascii")
    header.write("root", 297, 32, "ascii")
    header.write(prefix, 345, 155, "utf8")
    let sum = 0
    for (const byte of header) {
        sum += byte
    }
    header.write(sum.toString(8).padStart(6, "0") + "\u0000 ", 148, 8, "ascii")
    return header
}

function writeOctal(header, value, offset, length) {
    header.write(value.toString(8).padStart(length - 1, "0") + "\u0000", offset, length, "ascii")
}

if (require.main === module) {
    build()
}

module.exports = { build, buildPage, createTar }
