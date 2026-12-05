// Проверки внутри VS Code: какой редактор открывает .drakon, как работают команды
// переключения между схемой и текстом, как правка схемы попадает в документ и отменяется.
// Показ и правку самой схемы в веб-панели проверяет test/run-tests.js.
"use strict"

const assert = require("assert")
const fs = require("fs")
const os = require("os")
const path = require("path")
const vscode = require("vscode")
const { isEditable, replaceDocumentText } = require("../../src/viewer-provider")

const viewType = "drakonFlowcharts.editor"
const extensionId = "g-iot.drakon-flowcharts"
const sample = vscode.Uri.file(path.resolve(__dirname, "..", "..", "samples", "ru", "atm-withdrawal.drakon"))

function activeInput() {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab
    return tab && tab.input
}

function isViewerActive() {
    const input = activeInput()
    return input instanceof vscode.TabInputCustom && input.viewType === viewType
}

function isTextActive() {
    return activeInput() instanceof vscode.TabInputText
}

async function waitFor(predicate, description, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        if (predicate()) {
            return
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error("timed out waiting for: " + description)
}

async function closeAll() {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors")
}

async function run() {
    let failures = 0
    const step = async (description, action) => {
        try {
            await action()
            console.log("  ok   " + description)
        } catch (error) {
            failures++
            console.log("  FAIL " + description + ": " + error.message)
        }
    }

    console.log(`VS Code ${vscode.version}`)

    await step("файл .drakon по умолчанию открывается схемой", async () => {
        await vscode.commands.executeCommand("vscode.open", sample)
        await waitFor(isViewerActive, "custom editor " + viewType)
    })

    await step("расширение активировано", async () => {
        const extension = vscode.extensions.getExtension(extensionId)
        assert.ok(extension, "extension not found: " + extensionId)
        await waitFor(() => extension.isActive, "extension activation")
    })

    await step("настройка цветовой темы объявлена, по умолчанию «По смыслу»", async () => {
        const config = vscode.workspace.getConfiguration("drakonFlowcharts")
        const inspected = config.inspect("colorTheme")
        assert.ok(inspected, "setting drakonFlowcharts.colorTheme is not declared")
        assert.strictEqual(inspected.defaultValue, "semantic")
    })

    await step("«Открыть как текст» из палитры: текстовый редактор, язык json", async () => {
        await vscode.commands.executeCommand("drakonFlowcharts.openAsText")
        await waitFor(isTextActive, "text editor")
        const editor = vscode.window.activeTextEditor
        assert.ok(editor, "no active text editor")
        assert.strictEqual(editor.document.uri.fsPath, sample.fsPath)
        assert.strictEqual(editor.document.languageId, "json")
    })

    await step("«Открыть как схему» из палитры: снова схема", async () => {
        await vscode.commands.executeCommand("drakonFlowcharts.openDiagram")
        await waitFor(isViewerActive, "custom editor after openDiagram")
    })

    await closeAll()

    await step("команды с адресом файла (кнопки в заголовке редактора)", async () => {
        await vscode.commands.executeCommand("drakonFlowcharts.openAsText", sample)
        await waitFor(isTextActive, "text editor from uri")
        await vscode.commands.executeCommand("drakonFlowcharts.openDiagram", sample)
        await waitFor(isViewerActive, "custom editor from uri")
    })

    await closeAll()

    // Правку схемы веб-панель присылает новым текстом файла; провайдер заменяет изменившуюся
    // часть документа. Копия образца — во временном каталоге: образец не меняется
    const copy = vscode.Uri.file(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "drakon-")), "edit.drakon"))
    fs.copyFileSync(sample.fsPath, copy.fsPath)

    await step("правка схемы записывается в документ одной заменой", async () => {
        await vscode.commands.executeCommand("vscode.openWith", copy, viewType)
        await waitFor(isViewerActive, "custom editor for the copy")
        const document = await vscode.workspace.openTextDocument(copy)
        const original = document.getText()
        const changed = original.replace("Принять карту", "Взять карту")
        const replaced = []
        const subscription = vscode.workspace.onDidChangeTextDocument((event) => {
            if (event.document === document) {
                replaced.push(...event.contentChanges.map((change) => change.text))
            }
        })
        try {
            assert.ok(await replaceDocumentText(document, changed), "applyEdit refused")
        } finally {
            subscription.dispose()
        }
        assert.strictEqual(document.getText(), changed)
        assert.ok(document.isDirty, "document is not dirty")
        // У «Принять» и «Взять» общий конец «ять»: заменяется только «Прин»
        assert.deepStrictEqual(replaced, ["Вз"], "only the changed part is replaced")
    })

    await step("отмена и повтор при открытой схеме меняют документ", async () => {
        const document = await vscode.workspace.openTextDocument(copy)
        const original = fs.readFileSync(copy.fsPath, "utf8")
        const changed = document.getText()
        await vscode.commands.executeCommand("undo")
        await waitFor(() => document.getText() === original, "undo restores the file text")
        await vscode.commands.executeCommand("redo")
        await waitFor(() => document.getText() === changed, "redo repeats the change")
        await vscode.commands.executeCommand("workbench.action.files.revert")
        await waitFor(() => !document.isDirty, "revert")
    })

    await closeAll()
    fs.rmSync(path.dirname(copy.fsPath), { recursive: true, force: true })

    await step("файл с файловой системы только для чтения открывается без правки", async () => {
        const emitter = new vscode.EventEmitter()
        const provider = {
            onDidChangeFile: emitter.event,
            watch: () => new vscode.Disposable(() => { }),
            stat: () => ({ type: vscode.FileType.File, ctime: 0, mtime: 0, size: 0 }),
            readDirectory: () => [],
            createDirectory: () => { },
            readFile: () => new Uint8Array(),
            writeFile: () => { },
            delete: () => { },
            rename: () => { }
        }
        const registration = vscode.workspace.registerFileSystemProvider("drakon-test-ro", provider, { isReadonly: true })
        try {
            // Сведения о новой файловой системе доходят до процесса расширений не сразу
            await waitFor(() => vscode.workspace.fs.isWritableFileSystem("drakon-test-ro") !== undefined,
                "file system info for drakon-test-ro")
            assert.strictEqual(isEditable({ uri: vscode.Uri.parse("drakon-test-ro:/a.drakon") }), false)
            assert.strictEqual(isEditable({ uri: sample }), true)
        } finally {
            registration.dispose()
        }
    })

    if (failures) {
        throw new Error(`${failures} check(s) failed`)
    }
}

module.exports = { run }
