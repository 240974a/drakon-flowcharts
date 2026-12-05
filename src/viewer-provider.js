// Редактор просмотра файлов .drakon: веб-панель с DrakonWidget в режиме чтения.
//
// Источник данных — текстовый документ VS Code (CustomTextEditorProvider): правка файла как
// текста, git checkout или замена файла на диске сразу перерисовывают схему.
"use strict"

const path = require("path")
const vscode = require("vscode")
const { buildViewerHtml, resourceRoots } = require("./viewer-html")

const viewType = "drakonFlowcharts.viewer"
const configSection = "drakonFlowcharts"
const colorThemeKey = "colorTheme"

// Задержка перерисовки после правки текста: при наборе схема не перестраивается на каждый символ
const updateDelayMs = 150

class DrakonViewerProvider {
    /** @param {vscode.ExtensionContext} context */
    constructor(context) {
        this.context = context
    }

    /** @param {vscode.ExtensionContext} context */
    static register(context) {
        return vscode.window.registerCustomEditorProvider(viewType, new DrakonViewerProvider(context), {
            // Схема не строится заново при каждом переключении вкладок
            webviewOptions: { retainContextWhenHidden: true },
            supportsMultipleEditorsPerDocument: true
        })
    }

    /**
     * @param {vscode.TextDocument} document
     * @param {vscode.WebviewPanel} panel
     */
    resolveCustomTextEditor(document, panel) {
        const root = this.context.extensionUri
        const webview = panel.webview
        webview.options = {
            enableScripts: true,
            localResourceRoots: resourceRoots.map((dir) => vscode.Uri.joinPath(root, dir))
        }
        webview.html = buildViewerHtml({
            resource: (file) => webview.asWebviewUri(vscode.Uri.joinPath(root, ...file.split("/"))).toString(),
            cspSource: webview.cspSource,
            language: vscode.env.language,
            colorTheme: readColorTheme()
        })

        const sendDocument = () => {
            webview.postMessage({
                type: "update",
                text: document.getText(),
                fileName: path.posix.basename(document.uri.path)
            })
        }

        let timer
        const changeSubscription = vscode.workspace.onDidChangeTextDocument((event) => {
            if (event.document.uri.toString() === document.uri.toString()) {
                clearTimeout(timer)
                timer = setTimeout(sendDocument, updateDelayMs)
            }
        })

        const configSubscription = vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration(`${configSection}.${colorThemeKey}`)) {
                webview.postMessage({ type: "colorTheme", id: readColorTheme() })
            }
        })

        const messageSubscription = webview.onDidReceiveMessage((message) => {
            switch (message && message.type) {
                case "ready":
                    sendDocument()
                    break
                case "openLink":
                    openLink(String(message.link || ""), document.uri)
                    break
                case "openAsText":
                    vscode.commands.executeCommand("vscode.openWith", document.uri, "default")
                    break
                case "setColorTheme":
                    writeColorTheme(String(message.id || ""))
                    break
                default:
                    break
            }
        })

        panel.onDidDispose(() => {
            clearTimeout(timer)
            changeSubscription.dispose()
            configSubscription.dispose()
            messageSubscription.dispose()
        })
    }
}

function readColorTheme() {
    return vscode.workspace.getConfiguration(configSection).get(colorThemeKey, "semantic")
}

// Выбор на панели схемы записывается туда, где настройка задана сейчас: в настройки рабочей
// области, если она задана там, иначе в настройки пользователя
function writeColorTheme(id) {
    const config = vscode.workspace.getConfiguration(configSection)
    if (!id || config.get(colorThemeKey) === id) {
        return
    }
    const inspected = config.inspect(colorThemeKey)
    const target = inspected && inspected.workspaceValue !== undefined
        ? vscode.ConfigurationTarget.Workspace
        : vscode.ConfigurationTarget.Global
    config.update(colorThemeKey, id, target).then(undefined, (error) => {
        vscode.window.showErrorMessage(String(error && error.message ? error.message : error))
    })
}

// Ссылка действия: адрес http, https или mailto открывается во внешней программе (VS Code
// сам спрашивает подтверждение для незнакомых сайтов), остальное — путь к файлу относительно
// каталога схемы
function openLink(link, documentUri) {
    const trimmed = link.trim()
    if (!trimmed) {
        return
    }

    if (/^(https?|mailto):/i.test(trimmed)) {
        vscode.env.openExternal(vscode.Uri.parse(trimmed, true))
        return
    }

    const target = path.isAbsolute(trimmed)
        ? vscode.Uri.file(trimmed)
        : vscode.Uri.joinPath(documentUri, "..", ...trimmed.split(/[\\/]/))
    vscode.commands.executeCommand("vscode.open", target)
}

module.exports = { DrakonViewerProvider, viewType }
