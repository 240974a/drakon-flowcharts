// Запуск проверки расширения в настоящем VS Code (скачивается в .vscode-test/).
//
//   npm run test:vscode                        # Linux с графическим сеансом
//   xvfb-run -a npm run test:vscode            # Linux без экрана
//   VSCODE_VERSION=1.75.0 npm run test:vscode  # нижняя версия из engines.vscode
//
// В контейнере без привилегий песочница Chromium не запускается: VSCODE_NO_SANDBOX=1
// запускает тестовый VS Code с --no-sandbox (test/vscode/docker.sh задаёт её сам).
"use strict"

const path = require("path")
const { runTests } = require("@vscode/test-electron")

async function main() {
    const root = path.resolve(__dirname, "..", "..")
    await runTests({
        version: process.env.VSCODE_VERSION || "stable",
        extensionDevelopmentPath: root,
        extensionTestsPath: path.join(__dirname, "suite.js"),
        launchArgs: [
            path.join(root, "samples"),
            "--disable-extensions",
            "--disable-workspace-trust",
            "--skip-welcome",
            "--skip-release-notes",
            ...(process.env.VSCODE_NO_SANDBOX ? ["--no-sandbox", "--disable-gpu"] : [])
        ]
    })
}

main().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
