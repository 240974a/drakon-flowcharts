# Changelog

## 0.3.0 (2026-12-05)

First public release.

### Viewing

- `.drakon` files (the DrakonHub format) open as a DRAKON diagram by default.
- The diagram follows the file: edits in the text editor, `git checkout` and changes on disk redraw
  it immediately.
- Four color themes: **By meaning** (icons colored by their role, light and dark variants),
  **VS Code colors**, **Black and white** and **Classic**; chosen on the diagram toolbar or with the
  `drakonFlowcharts.colorTheme` setting.
- Formatted text from DrakonHub (bold, lists) is shown with its formatting; scripts, styles and
  attributes are removed.
- Tooltips: the diagram `description` over the title, the `hint` field over any other icon.
- Dragging, scrolling and zoom; the **DRAKON: Open as Text** and **DRAKON: Open as Flowchart**
  commands switch between the diagram and its JSON text.
- English and Russian interface, following the VS Code display language.

### Editing

- Icons are inserted from the palette on the left or with the `A`, `Q`, `S`, `C`, `L`, `B` keys;
  `Esc` hides the insertion points. Keys work in any keyboard layout.
- Icon text, upper text, link, diagram name, tooltip (`hint`) and diagram description are edited in
  dialogs; icon and diagram format in a dialog of its own.
- Copy, cut and paste (`Ctrl+C`, `Ctrl+X`, `Ctrl+V`) work within a diagram and between diagrams open
  in VS Code.
- Every change is written to the `.drakon` file at once and touches only its own lines: key order,
  indentation and line endings are kept, so `git diff` stays short.
- Undo, redo and saving belong to VS Code and are shared with the text editor.
- A file from a read-only source, such as a version from git history, opens for viewing only.
