// Расширение VS Code: просмотр и правка схем ДРАКОН из файлов .drakon (формат DrakonHub).
"use strict"

const vscode = require("vscode")
const { DrakonEditorProvider, viewType } = require("./viewer-provider")

/** @param {vscode.ExtensionContext} context */
function activate(context) {
    context.subscriptions.push(
        DrakonEditorProvider.register(context),
        vscode.commands.registerCommand("drakonFlowcharts.openAsText", (uri) => reopenWith(uri, "default")),
        vscode.commands.registerCommand("drakonFlowcharts.openDiagram", (uri) => reopenWith(uri, viewType))
    )
}

function deactivate() {}

// Из заголовка редактора команда получает адрес файла аргументом, из палитры команд — нет;
// тогда берётся файл активной вкладки
function reopenWith(uri, editorViewType) {
    const target = uri instanceof vscode.Uri ? uri : activeTabUri()
    if (target) {
        return vscode.commands.executeCommand("vscode.openWith", target, editorViewType)
    }
    return undefined
}

function activeTabUri() {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab
    const input = tab && tab.input
    return input && input.uri instanceof vscode.Uri ? input.uri : undefined
}

module.exports = { activate, deactivate }
