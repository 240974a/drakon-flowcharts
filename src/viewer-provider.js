// Редактор файлов .drakon: веб-панель с DrakonWidget, просмотр и правка схемы.
//
// Источник данных — текстовый документ VS Code (CustomTextEditorProvider): правка файла как
// текста, git checkout или замена файла на диске сразу перерисовывают схему. Правку на схеме
// веб-панель присылает новым текстом файла (сообщение edit); провайдер заменяет в документе
// только изменившуюся часть текста. Отмену и повтор, сохранение и восстановление несохранённых
// правок после перезапуска VS Code выполняет сам, как для любого текстового документа.
"use strict"

const path = require("path")
const vscode = require("vscode")
const { changedRange } = require("./text-range")
const { buildViewerHtml, resourceRoots } = require("./viewer-html")

const viewType = "drakonFlowcharts.editor"
const configSection = "drakonFlowcharts"
const colorThemeKey = "colorTheme"

// Задержка перерисовки после правки текста: при наборе схема не перестраивается на каждый символ
const updateDelayMs = 150

class DrakonEditorProvider {
    /** @param {vscode.ExtensionContext} context */
    constructor(context) {
        this.context = context
        // Буфер обмена схем: иконки, скопированные в одной схеме, вставляются в любую другую
        this.clipboard = undefined
        /** @type {Set<vscode.Webview>} */
        this.webviews = new Set()
    }

    /** @param {vscode.ExtensionContext} context */
    static register(context) {
        return vscode.window.registerCustomEditorProvider(viewType, new DrakonEditorProvider(context), {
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
        const editable = isEditable(document)
        webview.options = {
            enableScripts: true,
            localResourceRoots: resourceRoots.map((dir) => vscode.Uri.joinPath(root, dir))
        }
        webview.html = buildViewerHtml({
            resource: (file) => webview.asWebviewUri(vscode.Uri.joinPath(root, ...file.split("/"))).toString(),
            cspSource: webview.cspSource,
            language: vscode.env.language,
            colorTheme: readColorTheme(),
            editable
        })
        this.webviews.add(webview)

        const sendDocument = () => {
            webview.postMessage({
                type: "update",
                text: document.getText(),
                fileName: path.posix.basename(document.uri.path)
            })
        }

        // Тексты, которые прислала веб-панель и которые ещё не дошли до документа. Изменение
        // документа на такой текст панели не пересылается: схема у неё уже такая
        const sentTexts = []
        let queue = Promise.resolve()

        let timer
        const changeSubscription = vscode.workspace.onDidChangeTextDocument((event) => {
            if (event.document.uri.toString() !== document.uri.toString() || event.contentChanges.length === 0) {
                return
            }
            const index = sentTexts.indexOf(document.getText())
            if (index >= 0) {
                sentTexts.splice(0, index + 1)
                return
            }
            sentTexts.length = 0
            clearTimeout(timer)
            timer = setTimeout(sendDocument, updateDelayMs)
        })

        const configSubscription = vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration(`${configSection}.${colorThemeKey}`)) {
                webview.postMessage({ type: "colorTheme", id: readColorTheme() })
            }
        })

        const applyFromWebview = (text) => {
            sentTexts.push(text)
            queue = queue
                .then(() => {
                    if (document.getText() === text) {
                        dropText(sentTexts, text)
                        return true
                    }
                    return replaceDocumentText(document, text)
                })
                .then((applied) => {
                    if (!applied) {
                        dropText(sentTexts, text)
                        sendDocument()
                        vscode.window.showErrorMessage(vscode.l10n.t("The flowchart change was not written to the file."))
                    }
                }, (error) => {
                    dropText(sentTexts, text)
                    sendDocument()
                    vscode.window.showErrorMessage(String(error && error.message ? error.message : error))
                })
        }

        const messageSubscription = webview.onDidReceiveMessage((message) => {
            switch (message && message.type) {
                case "ready":
                    if (this.clipboard) {
                        webview.postMessage({ type: "clipboard", clipboard: this.clipboard })
                    }
                    sendDocument()
                    break
                case "edit":
                    if (editable && typeof message.text === "string") {
                        applyFromWebview(message.text)
                    }
                    break
                case "undo":
                case "redo":
                    vscode.commands.executeCommand(message.type)
                    break
                case "setClipboard":
                    this.clipboard = message.clipboard
                    for (const other of this.webviews) {
                        if (other !== webview) {
                            other.postMessage({ type: "clipboard", clipboard: this.clipboard })
                        }
                    }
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
            this.webviews.delete(webview)
            changeSubscription.dispose()
            configSubscription.dispose()
            messageSubscription.dispose()
        })
    }
}

// Файл с диска только для чтения (например, версия из истории git) показывается без правки
function isEditable(document) {
    return vscode.workspace.fs.isWritableFileSystem(document.uri.scheme) !== false
}

function dropText(texts, text) {
    const index = texts.indexOf(text)
    if (index >= 0) {
        texts.splice(index, 1)
    }
}

// Замена в документе только изменившейся части: общие начало и конец старого и нового текста
// остаются на месте, поэтому курсор и выделение в открытом рядом тексте файла не сбрасываются,
// а отмена правки возвращает ровно её
function replaceDocumentText(document, text) {
    const range = changedRange(document.getText(), text)
    const edit = new vscode.WorkspaceEdit()
    edit.replace(
        document.uri,
        new vscode.Range(document.positionAt(range.start), document.positionAt(range.oldEnd)),
        text.slice(range.start, range.newEnd)
    )
    return vscode.workspace.applyEdit(edit)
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

module.exports = { DrakonEditorProvider, viewType, isEditable, replaceDocumentText }
