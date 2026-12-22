"""Test the tools in a running InDesign, on documents this script builds in a new folder.

It opens and closes only its own documents, without a window. Name the InDesign version, so that
the test cannot start or use another one:

    $env:INDESIGN_PROGID = "InDesign.Application.2027"
    uv run python tests\\live_test.py C:\\some\\new\\folder
"""
import base64
import hashlib
import json
import os
import sys
from pathlib import Path

if not os.environ.get("INDESIGN_PROGID"):
    sys.exit("Set INDESIGN_PROGID first, for example InDesign.Application.2027")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "server"))
import server as s  # noqa: E402
from mcp.server.mcpserver.exceptions import ToolError  # noqa: E402

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC")

BUILD = r"""
function newDoc() {
    var doc = app.documents.add(false), p = doc.documentPreferences;
    p.facingPages = false; p.pagesPerDocument = 2; p.pageWidth = 595; p.pageHeight = 842;
    p.documentBleedUniformSize = true; p.documentBleedTopOffset = 9;
    p.documentSlugUniformSize = false; p.slugBottomOffset = 60;
    return doc;
}
function frame(where, b, text) { var f = where.textFrames.add({geometricBounds: b}); f.contents = text; return f; }
function saved(doc, name, ids) { doc.save(File(OUT + "/" + name)); var r = {}; for (var k in ids) r[k] = ids[k].id; return r; }
function main() {
    var doc = newDoc(), result = {}, ids = {}, p1 = doc.pages[0], p2 = doc.pages[1], i;
    try {
        // geometricBounds = [top, left, bottom, right]. Page is 0..595 x 0..842.
        var body = frame(p1, [50, 50, 200, 300], "Body text on page one.");
        ids.pg_body = body;
        ids.pg_rect = p2.rectangles.add({geometricBounds: [50, 50, 100, 100]});
        ids.pg_edge = p1.rectangles.add({geometricBounds: [300, 590, 340, 700]});
        ids.pg_sliver = p1.rectangles.add({geometricBounds: [400, 594.5, 440, 700]});
        ids.pg_group = p1.groups.add([p1.rectangles.add({geometricBounds: [500, 50, 520, 70]}), p1.ovals.add({geometricBounds: [500, 90, 520, 110]})]);
        var a = body.insertionPoints[5].rectangles.add({geometricBounds: [0, 0, 20, 20]});
        ids.pg_anchored = a;
        var over = frame(p1, [600, 50, 615, 90], "Overset text that does not fit in this small frame at all, not even close.");
        ids.pg_anchored_overset = over.parentStory.insertionPoints[-1].rectangles.add();

        // Anchored in page text, positioned off the page.
        var side = body.insertionPoints[9].rectangles.add({geometricBounds: [0, 0, 20, 20]}), ao = side.anchoredObjectSettings;
        ao.anchoredPosition = AnchorPosition.ANCHORED; ao.spineRelative = false; ao.pinPosition = false;
        ao.anchorPoint = AnchorPoint.TOP_RIGHT_ANCHOR; ao.horizontalAlignment = HorizontalAlignment.LEFT_ALIGN;
        ao.horizontalReferencePoint = AnchoredRelativeTo.PAGE_EDGE; ao.anchorXoffset = 60;
        ids.pg_anchored_off_page = side; doc.recompose(); result.sideNoteOffPage = side.parentPage === null;

        ids.del_note = frame(p1, [50, -250, 90, -50], "Old draft note \u65e5\u672c");
        ids.del_oval = p1.ovals.add({geometricBounds: [100, -250, 140, -210]});
        ids.del_line = p1.graphicLines.add({geometricBounds: [150, -250, 150, -100]});
        ids.del_image = p1.rectangles.add({geometricBounds: [160, -250, 200, -210]}); ids.del_image.place(File(IMAGE));
        ids.del_group = p1.groups.add([p1.rectangles.add({geometricBounds: [210, -250, 230, -200]}), frame(p1, [235, -250, 255, -200], "label")]);
        ids.del_spread2 = frame(p2, [50, 700, 90, 800], "Second spread");
        ids.del_table = frame(p1, [270, -250, 330, -50], "T"); ids.del_table.insertionPoints[-1].tables.add({bodyRowCount: 1, columnCount: 2}).cells[1].contents = "cell text";
        ids.del_with_anchor = frame(p1, [340, -250, 400, -50], "Anchor holder"); ids.del_with_anchor.insertionPoints[3].rectangles.add({geometricBounds: [0, 0, 10, 10]});
        ids.del_wrap = p1.rectangles.add({geometricBounds: [410, -250, 450, -210]}); ids.del_wrap.textWrapPreferences.textWrapMode = TextWrapModes.BOUNDING_BOX_TEXT_WRAP;
        var ms = doc.masterSpreads[0], last = ms.pages[-1];
        ids.del_parent = last.rectangles.add({geometricBounds: [50, 1400, 90, 1500]}); // the parent spread can have two pages

        ids.keep_bleed = p1.rectangles.add({geometricBounds: [700, -60, 740, -5]});
        ids.keep_slug = frame(p1, [860, 100, 890, 300], "Job 1234");
        ids.keep_locked = frame(p1, [460, -250, 480, -200], "locked"); ids.keep_locked.locked = true;
        var ly = doc.layers.add({name: "Locked layer"}), hid = doc.layers.add({name: "Hidden layer"}), art = doc.layers[-1];
        ids.keep_locked_layer = frame(p1, [490, -250, 510, -200], "on locked layer"); ids.keep_locked_layer.itemLayer = ly; 
        ids.keep_hidden_layer = frame(p1, [520, -250, 540, -200], "on hidden layer"); ids.keep_hidden_layer.itemLayer = hid;
        ly.locked = true; hid.visible = false; doc.activeLayer = art;
        ids.keep_hidden = frame(p1, [550, -250, 570, -200], "hidden"); ids.keep_hidden.visible = false;
        ids.keep_threaded = p1.textFrames.add({geometricBounds: [580, -250, 600, -200]});
        ids.pg_thread_start = frame(p1, [640, 50, 655, 200], "Story that starts on the page"); ids.pg_thread_start.nextTextFrame = ids.keep_threaded;
        var t2 = p1.textFrames.add({geometricBounds: [610, -250, 630, -200]});
        ids.pg_thread2 = frame(p1, [660, 50, 675, 200], "Second story that starts on the page"); ids.pg_thread2.nextTextFrame = t2;
        ids.keep_group_threaded = p1.groups.add([t2, p1.rectangles.add({geometricBounds: [635, -250, 655, -200]})]);
        ids.keep_target = frame(p1, [660, -250, 680, -200], "Target"); doc.hyperlinkTextDestinations.add(ids.keep_target.insertionPoints[0], {name: "anchor"});
        var shared = doc.numberingLists.add({name: "Figures", continueNumbersAcrossStories: true});
        function numbered(t) { var r = t.paragraphs[0]; r.bulletsAndNumberingListType = ListType.NUMBERED_LIST; r.appliedNumberingList = shared; }
        ids.keep_numbered = frame(p1, [690, -250, 710, -200], "Figure"); numbered(ids.keep_numbered);
        ids.pg_numbered = frame(p1, [700, 300, 730, 500], "Figure on the page"); numbered(ids.pg_numbered);
        ids.keep_button = p1.buttons.add({geometricBounds: [720, -250, 740, -200]});
        ids.keep_xml = frame(p1, [750, -250, 770, -200], "tagged"); doc.xmlElements[0].xmlElements.add(doc.xmlTags.add("note"), ids.keep_xml);
        result.main = saved(doc, "main.indd", ids);
        result.parentPageOfParentItem = ids.del_parent.parentPage === null ? null : ids.del_parent.parentPage.name;
    } finally { doc.close(SaveOptions.NO); }

    doc = newDoc(); ids = {};
    try { ids.pg_body = frame(doc.pages[0], [50, 50, 200, 300], "Nothing on the pasteboard."); result.empty = saved(doc, "empty.indd", ids); }
    finally { doc.close(SaveOptions.NO); }

    // Page text that runs out over the pasteboard, pushed by an object with text wrap.
    doc = newDoc(); ids = {};
    try {
        ids.pg_body = frame(doc.pages[0], [50, -200, 100, 300], new Array(40).join("Text that runs around the object. "));
        ids.del_wrap = doc.pages[0].rectangles.add({geometricBounds: [50, -180, 90, -60]});
        ids.del_wrap.textWrapPreferences.textWrapMode = TextWrapModes.BOUNDING_BOX_TEXT_WRAP;
        ids.del_plain = doc.pages[0].rectangles.add({geometricBounds: [300, -180, 340, -60]});
        result.wrap = saved(doc, "wrap.indd", ids);
    } finally { doc.close(SaveOptions.NO); }
    return result;
}
"""

# Reads a document without the code under test.
DUMP = r"""
function main() {
    var doc = app.open(File(PATH), false), out = {};
    try {
        var all = doc.allPageItems;
        for (var i = 0; i < all.length; i++) {
            var v = all[i].constructor.name;
            try { v += " " + all[i].geometricBounds.join(" "); } catch (e) {}
            if (v.indexOf("TextFrame") === 0) v += " " + pbCode(all[i].contents) + " " + all[i].overflows;
            out[String(all[i].id)] = v;
        }
        if (PICTURES) {
            app.pngExportPreferences.pngExportRange = PNGExportRangeEnum.EXPORT_ALL;
            app.pngExportPreferences.exportResolution = 72;
            doc.exportFile(ExportFormat.PNG_FORMAT, File(PICTURES), false);
        }
    } finally { doc.close(SaveOptions.NO); }
    return out;
}
"""
WRAP = r"""
(function () {
    var p = app.scriptPreferences, level = p.userInteractionLevel, unit = p.measurementUnit;
    try {
        p.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT; p.measurementUnit = MeasurementUnits.POINTS;
        return pbJSON({ok: true, data: main()});
    } catch (e) { return pbJSON({ok: false, error: String(e) + " line " + e.line}); }
    finally { p.userInteractionLevel = level; p.measurementUnit = unit; }
})();
"""
HELPERS = s.TOOLS[: s.TOOLS.index("// ---------- errors")] + s.TOOLS[s.TOOLS.index("function pbCode"): s.TOOLS.index("function pbScan")]

failures = []


def js(code, **values):
    head = "".join(f"var {k} = {json.dumps(v)};\n" for k, v in values.items())
    reply = json.loads(s.execute(head + HELPERS + code + WRAP))
    if not reply["ok"]:
        sys.exit("Test script failed: " + reply["error"])
    return reply["data"]


def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + ("" if ok else f"  <- {detail}"))
    if not ok:
        failures.append(name)


def refused(name, words, fn):
    try:
        check(name, False, fn())
    except ToolError as e:
        check(name + " | " + str(e), words in str(e), words)


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def main():
    out = Path(sys.argv[1]).resolve()
    out.mkdir(parents=True)  # must be new
    (out / "photo.png").write_bytes(PNG)
    docs_before = s.list_open_documents()
    built = js(BUILD, OUT=out.as_posix(), IMAGE=(out / "photo.png").as_posix())
    main_doc, copy = out / "main.indd", out / "main-pasteboard-cleaned.indd"
    ids = built["main"]
    names = {v: k for k, v in ids.items()}
    print("parentPage of the parent-page object:", built["parentPageOfParentItem"])
    check("fixture: the side note is on no page", built["sideNoteOffPage"])
    original_hash, original = sha(main_doc), js(DUMP, PATH=main_doc.as_posix(), PICTURES=(out / "a.png").as_posix())

    listed = s.list_pasteboard_objects(str(main_doc))
    print(json.dumps(listed, ensure_ascii=False, indent=1))
    rows = {names.get(o["id"], o["id"]): o for o in listed["objects"]}
    for name in ids:
        if name.startswith("pg_"):
            check(f"{name} is not listed", name not in rows, rows.get(name))
        elif name.startswith("del_"):
            check(f"{name} can be deleted", rows.get(name, {}).get("can_delete") is True, rows.get(name))
        else:
            check(f"{name} is kept | {rows.get(name, {}).get('kept_because')}", rows.get(name, {}).get("can_delete") is False, rows.get(name))
    check("nothing else is listed", all(isinstance(k, str) for k in rows), rows.keys())
    check("the same list gives the same code", s.list_pasteboard_objects(str(main_doc))["list_code"] == listed["list_code"])

    code, everything = listed["list_code"], [v for k, v in ids.items() if k.startswith("del_")]
    refused("kept object refused", "never deleted", lambda: s.save_cleaned_copy([ids["keep_locked"]], code, str(main_doc)))
    refused("page object refused", "Not pasteboard", lambda: s.save_cleaned_copy([ids["pg_body"]], code, str(main_doc)))
    refused("wrong code refused", "list_code", lambda: s.save_cleaned_copy(everything, "1-2-3", str(main_doc)))
    check("no file written so far", not copy.exists())

    some = [ids["del_note"], ids["del_group"]]
    part = s.save_cleaned_copy(some, code, str(main_doc), str(out / "part.indd"))
    left = {o["id"] for o in s.list_pasteboard_objects(part["written"])["objects"]}
    check("only the two chosen objects are gone", left == {o["id"] for o in listed["objects"]} - set(some), left)

    done = s.save_cleaned_copy(everything, code, str(main_doc))
    check("written next to the original", Path(done["written"]) == copy and copy.exists(), done["written"])
    check("deleted count", done["deleted_count"] == len(everything), done["deleted_count"])
    after = js(DUMP, PATH=copy.as_posix(), PICTURES=(out / "b.png").as_posix())
    gone = {int(k) for k in original.keys() - after.keys()}
    check("chosen objects are gone from the copy", set(everything) <= gone, gone)
    extra = {k: original[str(k)] for k in gone - set(everything)}
    print("      gone with their container:", extra)
    check("only contents of deleted objects went with them", len(extra) == 4, extra)  # group 2, image or none, anchored 1
    check("everything else is identical", all(original[k] == v for k, v in after.items()))
    check("original file is byte-identical", sha(main_doc) == original_hash)
    a, b = sorted(out.glob("a*.png")), sorted(out.glob("b*.png"))
    check("page pictures match the original", len(a) == len(b) == 2 and all(sha(x) == sha(y) for x, y in zip(a, b)), (a, b))
    check("control: the two pages differ from each other", sha(a[0]) != sha(a[1]))
    refused("second run does not overwrite", "already exists", lambda: s.save_cleaned_copy(everything, code, str(main_doc)))

    empty = s.list_pasteboard_objects(str(out / "empty.indd"))
    check("control: empty pasteboard lists nothing", empty["pasteboard_objects"] == 0, empty)

    wrap, w = str(out / "wrap.indd"), built["wrap"]
    wcode = s.list_pasteboard_objects(wrap)["list_code"]
    refused("copy discarded when page text would reflow", "text flow", lambda: s.save_cleaned_copy([w["del_wrap"]], wcode, wrap))
    check("discarded copy is not on disk", not (out / "wrap-pasteboard-cleaned.indd").exists())
    check("control: same document, object without wrap", s.save_cleaned_copy([w["del_plain"]], wcode, wrap)["deleted_count"] == 1)

    # An open document with unsaved changes: the copy has them, the original file does not.
    js("function main() { app.open(File(PATH), false).pages[0].textFrames.add({geometricBounds: [800, -250, 820, -200]}).contents = 'unsaved'; return 1; }", PATH=main_doc.as_posix())
    try:
        refused("list from before the change is refused", "changed after the list", lambda: s.save_cleaned_copy(some, code, str(main_doc), str(out / "open.indd")))
        now = s.list_pasteboard_objects(str(main_doc))
        r = s.save_cleaned_copy(some, now["list_code"], str(main_doc), str(out / "open.indd"))
        state = [d for d in s.list_open_documents() if d["path"] and Path(d["path"]) == main_doc]
        check("open original stays open with its unsaved changes", len(state) == 1 and state[0]["unsaved_changes"], state)
        check("open original still has every object", s.list_pasteboard_objects(str(main_doc))["list_code"] == now["list_code"])
        check("copy has the unsaved object", any(o.get("text") == "unsaved" for o in s.list_pasteboard_objects(r["written"])["objects"]))
    finally:
        js("function main() { for (var i = app.documents.length - 1; i >= 0; i--) { var d = app.documents[i], p = ''; try { p = d.fullName.fsName; } catch (e) {} if (p && p === File(PATH).fsName) d.close(SaveOptions.NO); } return 1; }", PATH=main_doc.as_posix())
    check("original file is still byte-identical", sha(main_doc) == original_hash)
    check("open documents are the same as before", s.list_open_documents() == docs_before, s.list_open_documents())
    print(f"{len(failures)} failed" if failures else "all passed")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
