# indesign-pasteboard-mcp

A Claude Code plugin with a local MCP server that lists the objects on the pasteboard of an InDesign document and saves a copy without the ones you choose. The original file is not changed.

Old notes, spare pictures and draft frames on the pasteboard stay in the document when you hand it off. Ask Claude "what is on the pasteboard of this document?", read the list, and say which objects can go.

| Tool | What it does | Changes |
|---|---|---|
| `list_pasteboard_objects` | Lists each object: type, position, layer, text excerpt, linked files, and whether it can be deleted | Nothing |
| `save_cleaned_copy` | Saves a copy and deletes the objects you chose from the copy | Writes one new .indd |
| `list_open_documents` | Open documents with path, unsaved changes and page count | Nothing |

For a script that works on the open document without Claude, see [indesign-pasteboard-cleaner](https://github.com/linguist-coder/indesign-pasteboard-cleaner). For read-only checks before export, see [indesign-document-checks](https://github.com/linguist-coder/indesign-document-checks).

## What you need

- Windows with InDesign running. Tested with InDesign 2027 (22.0) and InDesign 2026 (21.6). The server talks to InDesign through Windows COM, so it does not work on a Mac.
- [Claude Code](https://code.claude.com/docs/en/overview) 2.1.275 or later
- [uv](https://docs.astral.sh/uv/) (`winget install astral-sh.uv`). Open a new PowerShell window afterwards, check `uv --version`, and start Claude Code from there. The first start installs `mcp`, `pywin32` and their dependencies.
- With two versions of InDesign installed, the server talks to the one registered as `InDesign.Application`. Starting another version can change that. To pick one, set `INDESIGN_PROGID` (for example `InDesign.Application.2027`) before you start Claude Code.

## Install

In Claude Code, type:

```
/plugin install indesign-pasteboard-mcp --marketplace linguist-coder/idml-precheck
```

Then ask, for example:

- "What is on the pasteboard of the open document?"
- "List the pasteboard objects in C:\Jobs\manual.indd."
- After the list: "Delete the two draft notes and the old photo. Keep the rest."

## How the copy is made

1. You see the list first. Claude is told to ask which objects to delete.
2. `save_cleaned_copy` needs the ids and a code from that list. If a pasteboard object changed in the meantime, the code no longer matches and nothing is written.
3. InDesign saves a copy next to the original, `<name>-pasteboard-cleaned.indd` unless you give another path. An existing file is never overwritten. If the document is open, the copy includes your unsaved changes.
4. The objects are deleted in the copy. The server then compares the copy before and after: every other object must still be there, in the same position, and every text frame must hold the same amount of text. If not, the copy is deleted and you get an error.

To go back, use the original. There is nothing to undo in it.

A document that is not open is opened without a window and closed without saving. It has to be an .indd file.

## What counts, and what is kept

An object counts as a pasteboard object when InDesign gives it no page and it is not inside another object. A group counts as one object. Objects on the pasteboard of a parent page are listed too, with `on_parent_page`.

The list shows these objects with the reason, and `save_cleaned_copy` refuses to delete them:

- objects that touch the bleed or slug area (an object that touches a page is not listed at all)
- locked or hidden objects, and objects on a locked or hidden layer
- frames of a threaded story
- text with a text anchor, a cross-reference target or endnote references
- numbered text in a list that continues across stories, because deleting it can renumber the pages
- objects tagged in the XML structure
- buttons, form fields, media and other types apart from frames, shapes, lines and groups

A group is kept when any object in it has one of these reasons. Anchored objects in text are not listed. They go only when the pasteboard frame that holds them goes.

## What Claude sees

The tools send Claude the list above, not the document: up to 100 characters of text per object, layer names, names of linked files, and paths of documents. No page images are made. Use it only with documents you may share with your AI provider.

## Limits

- The comparison looks at positions and amounts of text. It does not compare effects. If the shadow of a pasteboard object falls on a page, the object counts as off the page.
- Buttons on a page, articles and other documents that refer to a pasteboard object are not checked, except for text anchors and cross-reference targets.
- Tested on test documents only. A 100-page document with 2,000 text frames and 300 pasteboard objects took about 2 seconds to list and 7 seconds to clean.

## Tests

`tests/offline_test.js` runs the rules and refusals against a small stand-in for InDesign, and `tests/protocol_test.py` starts the server and checks the tool list. Neither needs InDesign. `tests/live_test.py` builds its own documents in a new folder and runs the tools on them in InDesign.

```powershell
node tests\offline_test.js
uv run python tests\protocol_test.py
$env:INDESIGN_PROGID = "InDesign.Application.2027"
uv run python tests\live_test.py C:\some\new\folder
```

## License

MIT
