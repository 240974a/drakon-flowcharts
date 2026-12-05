// Цветовые темы схемы для DrakonWidget.
//
// Тема «По смыслу» окрашивает иконки по их роли в алгоритме, так что вид схемы подсказывает,
// где алгоритм ветвится, повторяется, обращается к другой схеме или ждёт:
// - каркас (заголовок, конец, ветка, адрес) — серо-синий;
// - действия — без цвета: их больше всего, и на их фоне выделяется остальное;
// - вопрос, выбор, вариант — жёлтый: здесь алгоритм разветвляется;
// - циклы — фиолетовый;
// - вставка (обращение к другой схеме) — зелёный;
// - полка, ввод, вывод (обмен с другими участниками) — голубой;
// - время и параллельные процессы — розовый;
// - комментарии — бледно-серый, текст приглушён.
// Оттенки различимы и при нарушениях цветового зрения: пары «красный — зелёный» нет, а
// форма иконки и так называет её тип, цвет лишь дублирует его. У каждой группы светлый и
// тёмный вариант; вариант выбирается по теме VS Code. Контраст текста с заливкой — не ниже
// 7:1 (WCAG AAA), у приглушённого текста комментариев — не ниже 4,5:1 (WCAG AA).
(function () {
    "use strict"

    var ids = ["semantic", "vscode", "paper", "classic"]

    var names = {
        ru: {
            semantic: "По смыслу",
            vscode: "Цвета VS Code",
            paper: "Чёрно-белая",
            classic: "Классическая"
        },
        en: {
            semantic: "By meaning",
            vscode: "VS Code colors",
            paper: "Black and white",
            classic: "Classic"
        }
    }

    // Группы иконок по роли; имена — типы элементов DrakonWidget
    var groups = {
        structure: ["header", "end", "branch", "address"],
        action: ["action", "params"],
        decision: ["question", "select", "case"],
        loop: ["loopbegin", "loopend"],
        insertion: ["insertion"],
        exchange: ["shelf", "input", "output", "simpleinput", "simpleoutput"],
        time: ["timer", "pause", "duration", "ctrlstart", "ctrlend", "group-duration", "process"],
        comment: ["comment", "callout"]
    }

    // Заливка и рамка каждой группы; текст — общий для варианта, у комментариев свой
    var semanticPalettes = {
        light: {
            background: "#ffffff",
            text: "#1f2328",
            lines: "#57606a",
            groups: {
                structure: { fill: "#dfe6f0", border: "#5a6b85" },
                action: { fill: "#ffffff", border: "#8b95a5" },
                decision: { fill: "#fff0c4", border: "#b7860b" },
                loop: { fill: "#ebe3ff", border: "#7457c9" },
                insertion: { fill: "#d7f3ea", border: "#23856a" },
                exchange: { fill: "#dbeeff", border: "#2f74c9" },
                time: { fill: "#fde3ec", border: "#b94d70" },
                comment: { fill: "#f2f3f5", border: "#a3aab6", text: "#57606a" }
            }
        },
        dark: {
            background: "#1e1e1e",
            text: "#e6edf3",
            lines: "#a0a8b4",
            groups: {
                structure: { fill: "#334055", border: "#8fa3c2" },
                action: { fill: "#262b33", border: "#6b7584" },
                decision: { fill: "#4d3c0c", border: "#d9a521" },
                loop: { fill: "#362a5c", border: "#a08af0" },
                insertion: { fill: "#123f33", border: "#3dbb93" },
                exchange: { fill: "#14365a", border: "#58a0f0" },
                time: { fill: "#4f1d30", border: "#e5809f" },
                comment: { fill: "#23272e", border: "#59616d", text: "#a9b2be" }
            }
        }
    }

    function isTheme(id) {
        return ids.indexOf(id) >= 0
    }

    function themeNames(language) {
        var table = /^ru\b/i.test(language || "") ? names.ru : names.en
        return ids.map(function (id) { return { id: id, name: table[id] } })
    }

    /**
     * Тема для config.theme виджета.
     * @param {string} id одна из ids; неизвестная — «По смыслу»
     * @param {object} host сведения о VS Code
     * @param {boolean} host.dark тёмная тема VS Code (в том числе тёмная высокой контрастности)
     * @param {(name: string) => string} host.cssVar значение переменной --vscode-*, "" — нет
     */
    function buildTheme(id, host) {
        switch (id) {
            case "vscode":
                return vscodeTheme(host)
            case "paper":
                return paperTheme()
            case "classic":
                return classicTheme(host)
            default:
                return semanticTheme(host)
        }
    }

    function semanticTheme(host) {
        var palette = host.dark ? semanticPalettes.dark : semanticPalettes.light
        var theme = {
            lineWidth: 1,
            borderWidth: 1,
            shadowColor: "",
            background: host.cssVar("--vscode-editor-background") || palette.background,
            iconBack: palette.groups.action.fill,
            iconBorder: palette.groups.action.border,
            internalLine: palette.groups.action.border,
            color: palette.text,
            lines: palette.lines,
            backText: palette.lines,
            commentBack: palette.groups.comment.border,
            icons: {}
        }
        for (var group in groups) {
            var colors = palette.groups[group]
            groups[group].forEach(function (type) {
                theme.icons[type] = {
                    iconBack: colors.fill,
                    iconBorder: colors.border,
                    // Разделитель внутри иконки (полка, верхний текст) — цветом рамки
                    internalLine: colors.border,
                    color: colors.text || palette.text
                }
            })
        }
        return withScrollBars(theme, host)
    }

    // Одноцветная схема из переменных темы VS Code; незаданная переменная не передаётся
    // виджету, и он берёт своё значение по умолчанию
    function vscodeTheme(host) {
        var foreground = host.cssVar("--vscode-editor-foreground") || host.cssVar("--vscode-foreground")
        var border = host.cssVar("--vscode-contrastBorder")
            || host.cssVar("--vscode-editorWidget-border")
            || host.cssVar("--vscode-panel-border")
            || foreground
        var iconBack = host.cssVar("--vscode-editorWidget-background") || host.cssVar("--vscode-editor-background")
        var theme = {
            lineWidth: 1,
            shadowColor: "",
            background: host.cssVar("--vscode-editor-background"),
            iconBack: iconBack,
            iconBorder: border,
            // По умолчанию у виджета разделитель внутри иконки чёрный
            internalLine: border,
            color: foreground,
            lines: foreground,
            backText: host.cssVar("--vscode-descriptionForeground") || foreground,
            // Рамка комментария; по умолчанию у виджета она голубая
            commentBack: border,
            icons: {}
        }
        // Иконкам времени виджет по умолчанию даёт жёлтую заливку; здесь она общая для всех
        if (iconBack) {
            groups.time.forEach(function (type) { theme.icons[type] = { iconBack: iconBack } })
        }
        return withScrollBars(dropEmpty(theme), host)
    }

    // Как на бумаге: чёрное на белом при любой теме VS Code
    function paperTheme() {
        var theme = {
            lineWidth: 1,
            shadowColor: "",
            background: "#ffffff",
            iconBack: "#ffffff",
            iconBorder: "#000000",
            internalLine: "#000000",
            color: "#000000",
            lines: "#000000",
            backText: "#000000",
            commentBack: "#a0a0a0",
            scrollBar: "rgba(0, 0, 0, 0.3)",
            scrollBarHover: "rgba(0, 0, 0, 0.6)",
            icons: {}
        }
        groups.time.forEach(function (type) { theme.icons[type] = { iconBack: "#ffffff" } })
        return theme
    }

    // Цвета DrakonWidget по умолчанию: голубой фон, белые иконки, светло-жёлтые иконки времени
    function classicTheme(host) {
        return withScrollBars({}, host)
    }

    function withScrollBars(theme, host) {
        var scrollBar = host.cssVar("--vscode-scrollbarSlider-background")
        var scrollBarHover = host.cssVar("--vscode-scrollbarSlider-hoverBackground")
        if (scrollBar) {
            theme.scrollBar = scrollBar
        }
        if (scrollBarHover) {
            theme.scrollBarHover = scrollBarHover
        }
        return theme
    }

    function dropEmpty(theme) {
        for (var key in theme) {
            if (theme[key] === "") {
                delete theme[key]
            }
        }
        return theme
    }

    window.DrakonColorThemes = {
        ids: ids,
        defaultId: "semantic",
        isTheme: isTheme,
        themeNames: themeNames,
        buildTheme: buildTheme,
        groups: groups
    }
})()
