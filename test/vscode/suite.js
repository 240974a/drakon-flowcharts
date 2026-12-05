// Проверки внутри VS Code: какой редактор открывает .drakon и как работают команды
// переключения между схемой и текстом. Показ самой схемы проверяет test/run-tests.js.
"use strict"

const assert = require("assert")
const path = require("path")
const vscode = require("vscode")

const viewType = "drakonFlowcharts.viewer"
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

    if (failures) {
        throw new Error(`${failures} check(s) failed`)
    }
}

module.exports = { run }
