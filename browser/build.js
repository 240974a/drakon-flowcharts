// Сборка расширения для браузера: каталог dist/browser/ (его загружают в браузер как
// распакованное расширение) и архив dist/drakon-flowcharts-browser-<версия>.zip для каталога
// расширений Opera.
//
//   node browser/build.js            # или: npm run build:browser
//
// В расширение входят файлы веб-панели (webview/, shared/, vendor/drakonwidget/) без изменений и
// файлы browser/. Страницу просмотра viewer.html собирает src/viewer-html.js, как и разметку
// веб-панели VS Code; версия манифеста — из package.json. Архив собирается без внешних программ:
// записи сжаты deflate, время записей одинаковое, поэтому одинаковые файлы дают одинаковый архив.
"use strict"

const fs = require("fs")
const path = require("path")
const zlib = require("zlib")
const { buildViewerHtml, styles, scripts, imagesDir } = require("../src/viewer-html")

const root = path.resolve(__dirname, "..")
const distDir = path.join(root, "dist")
const outDir = path.join(distDir, "browser")

const hostStyles = ["shared/host-theme.css", "browser/host.css"]
const hostScripts = ["browser/host.js"]

// Файлы, которые копируются как есть; пути — от корня репозитория и в расширении одинаковые
function sourceFiles() {
    const images = fs.readdirSync(path.join(root, imagesDir))
        .filter((name) => name.endsWith(".png"))
        .map((name) => imagesDir + "/" + name)
    return [
        "LICENSE",
        "vendor/drakonwidget/LICENSE",
        "browser/background.js",
        "browser/content.js",
        "browser/icons/icon-16.png",
        "browser/icons/icon-32.png",
        "browser/icons/icon-48.png",
        "browser/icons/icon-128.png"
    ].concat(hostStyles, hostScripts, styles, scripts, images)
}

function build() {
    const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version
    fs.rmSync(outDir, { recursive: true, force: true })

    const entries = []
    function add(name, data) {
        const target = path.join(outDir, ...name.split("/"))
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, data)
        entries.push({ name, data })
    }

    const manifest = JSON.parse(fs.readFileSync(path.join(root, "browser", "manifest.json"), "utf8"))
    manifest.version = version
    add("manifest.json", JSON.stringify(manifest, null, 2) + "\n")

    // Переводы манифеста и страницы просмотра браузер ищет в _locales/ в корне расширения
    const localesDir = path.join(root, "browser", "_locales")
    for (const locale of fs.readdirSync(localesDir).sort()) {
        add(`_locales/${locale}/messages.json`, fs.readFileSync(path.join(localesDir, locale, "messages.json")))
    }

    add("viewer.html", buildViewerHtml({
        resource: (file) => file,
        cspSource: "'self'",
        language: "en",
        editable: false,
        nonce: null,
        hostStyles,
        hostScripts
    }))

    for (const file of sourceFiles()) {
        add(file, fs.readFileSync(path.join(root, ...file.split("/"))))
    }

    const zipPath = path.join(distDir, `drakon-flowcharts-browser-${version}.zip`)
    fs.writeFileSync(zipPath, createZip(entries))
    console.log(`${path.relative(root, outDir)}/ (${entries.length} files)`)
    console.log(path.relative(root, zipPath))
    return { outDir, zipPath, version }
}

// -------------------------------------------------------------------------------------------
// Архив ZIP: записи deflate, имена в UTF-8, время 1980-01-01 00:00
// -------------------------------------------------------------------------------------------

const dosTime = 0
const dosDate = (0 << 9) | (1 << 5) | 1

function createZip(entries) {
    const locals = []
    const centrals = []
    let offset = 0
    for (const { name, data } of entries) {
        const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8")
        const nameBytes = Buffer.from(name, "utf8")
        const compressed = zlib.deflateRawSync(bytes, { level: 9 })
        const crc = crc32(bytes)

        const local = Buffer.alloc(30)
        local.writeUInt32LE(0x04034b50, 0)
        local.writeUInt16LE(20, 4)
        local.writeUInt16LE(0x0800, 6)
        local.writeUInt16LE(8, 8)
        local.writeUInt16LE(dosTime, 10)
        local.writeUInt16LE(dosDate, 12)
        local.writeUInt32LE(crc, 14)
        local.writeUInt32LE(compressed.length, 18)
        local.writeUInt32LE(bytes.length, 22)
        local.writeUInt16LE(nameBytes.length, 26)
        local.writeUInt16LE(0, 28)
        locals.push(local, nameBytes, compressed)

        const central = Buffer.alloc(46)
        central.writeUInt32LE(0x02014b50, 0)
        central.writeUInt16LE(20, 4)
        central.writeUInt16LE(20, 6)
        central.writeUInt16LE(0x0800, 8)
        central.writeUInt16LE(8, 10)
        central.writeUInt16LE(dosTime, 12)
        central.writeUInt16LE(dosDate, 14)
        central.writeUInt32LE(crc, 16)
        central.writeUInt32LE(compressed.length, 20)
        central.writeUInt32LE(bytes.length, 24)
        central.writeUInt16LE(nameBytes.length, 28)
        central.writeUInt32LE(offset, 42)
        centrals.push(central, nameBytes)

        offset += local.length + nameBytes.length + compressed.length
    }

    const centralSize = centrals.reduce((sum, part) => sum + part.length, 0)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(entries.length, 8)
    end.writeUInt16LE(entries.length, 10)
    end.writeUInt32LE(centralSize, 12)
    end.writeUInt32LE(offset, 16)
    return Buffer.concat(locals.concat(centrals, [end]))
}

// zlib.crc32 есть в Node.js с версии 22.2; для более ранних — расчёт по таблице
let crcTable
function crc32(bytes) {
    if (typeof zlib.crc32 === "function") {
        return zlib.crc32(bytes) >>> 0
    }
    if (!crcTable) {
        crcTable = new Uint32Array(256)
        for (let n = 0; n < 256; n++) {
            let c = n
            for (let k = 0; k < 8; k++) {
                c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
            }
            crcTable[n] = c >>> 0
        }
    }
    let crc = 0xffffffff
    for (const byte of bytes) {
        crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
    }
    return (crc ^ 0xffffffff) >>> 0
}

if (require.main === module) {
    build()
}

module.exports = { build, createZip }
