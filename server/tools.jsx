// InDesign side of the indesign-pasteboard-mcp server. ExtendScript, ASCII only.
// The caller prepends "var ARGS = {...};".
// Objects are only ever removed from a new copy that this script made. The original document
// is read and never edited. Never uses app.activeDocument.

// ---------- JSON out ----------

function pbEsc(s) {
    var out = '"';
    s = String(s);
    for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c === 34) out += '\\"';
        else if (c === 92) out += '\\\\';
        else if (c === 10 || c === 13) out += '\\n';
        else if (c === 9) out += '\\t';
        else if (c < 32 || c > 126) {
            var h = c.toString(16);
            out += '\\u' + '0000'.substring(h.length) + h;
        } else out += s.charAt(i);
    }
    return out + '"';
}

function pbJSON(v) {
    if (v === null || v === undefined) return 'null';
    var t = typeof v, i;
    if (t === 'number') return isFinite(v) ? String(v) : 'null';
    if (t === 'boolean') return v ? 'true' : 'false';
    if (t === 'string') return pbEsc(v);
    if (v instanceof Array) {
        var a = [];
        for (i = 0; i < v.length; i++) a.push(pbJSON(v[i]));
        return '[' + a.join(',') + ']';
    }
    var o = [];
    for (var k in v) if (v.hasOwnProperty(k)) o.push(pbEsc(k) + ':' + pbJSON(v[k]));
    return '{' + o.join(',') + '}';
}

// ---------- errors ----------

function pbFail(msg) {
    var e = new Error(msg);
    e.pbMessage = true;
    return e;
}

function pbErrorText(e) {
    if (e === null || e === undefined) return 'The script stopped without an error message.';
    return String(e.message || e) + (e.pbMessage || !e.line ? '' : ' (script line ' + e.line + ')');
}

// ---------- documents ----------

function pbPath(d) {
    try { return d.fullName.fsName; } catch (e) { return ''; } // never saved
}

function pbSame(a, b) { return String(a).toLowerCase() === String(b).toLowerCase(); }

function pbDocList() {
    var out = [];
    for (var i = 0; i < app.documents.length; i++) {
        var d = app.documents[i];
        out.push({name: d.name, path: pbPath(d) || null, unsaved_changes: d.modified, pages: d.pages.length});
    }
    return out;
}

function pbNames() {
    var n = [];
    for (var i = 0; i < app.documents.length; i++) n.push(app.documents[i].name);
    return n.join(', ');
}

function pbGetDoc() {
    var want = ARGS.document ? String(ARGS.document) : '', docs = app.documents, i;
    if (!want) {
        if (docs.length === 1) return {doc: docs[0], opened: false};
        if (!docs.length) throw pbFail('No document is open in InDesign. Open one, or pass the path of an .indd file.');
        throw pbFail('More than one document is open. Name one of: ' + pbNames());
    }
    var f = File(want), hits = [];
    for (i = 0; i < docs.length; i++) {
        var p = pbPath(docs[i]);
        if ((p && pbSame(p, f.fsName)) || pbSame(docs[i].name, want)) hits.push(docs[i]);
    }
    if (hits.length === 1) return {doc: hits[0], opened: false};
    if (hits.length > 1) throw pbFail('More than one open document is called ' + want + '. Pass the full path instead.');
    if (!f.exists || !/\.indd$/i.test(f.name)) {
        throw pbFail('Not open in InDesign and not found as an .indd file: ' + want + '. Open documents: ' + (pbNames() || 'none'));
    }
    return {doc: app.open(f, false), opened: true};
}

function pbWithDoc(fn) {
    var got = pbGetDoc(), data, err = null, failed = false, note = '';
    var name = got.opened ? File(ARGS.document).name : got.doc.name;
    try { data = fn(got.doc, got.opened); } catch (e) { err = e; failed = true; }
    if (got.opened) {
        try { got.doc.close(SaveOptions.NO); }
        catch (e2) { note = 'The original was opened for this call and could not be closed (' + pbErrorText(e2) + '). Close it in InDesign without saving.'; }
    }
    if (failed) throw pbFail(pbErrorText(err) + (note ? ' ' + note : ''));
    data.document = name;
    data.opened_for_this_call = got.opened;
    if (note) data.warning = note;
    return data;
}

// ---------- geometry (points, spread coordinates, independent of rulers) ----------

function pbCorner(o, anchor) {
    var r = o.resolve([anchor, BoundingBoxLimits.OUTER_STROKE_BOUNDS, CoordinateSpaces.SPREAD_COORDINATES],
                      CoordinateSpaces.SPREAD_COORDINATES)[0];
    return r;
}

function pbBox(o) {
    var a = pbCorner(o, AnchorPoint.TOP_LEFT_ANCHOR), b = pbCorner(o, AnchorPoint.BOTTOM_RIGHT_ANCHOR);
    return {x1: Math.min(a[0], b[0]), y1: Math.min(a[1], b[1]), x2: Math.max(a[0], b[0]), y2: Math.max(a[1], b[1])};
}

function pbTouch(a, b) {
    return a.x1 <= b.x2 && a.x2 >= b.x1 && a.y1 <= b.y2 && a.y2 >= b.y1;
}

// The page boxes of each spread, grown by the larger of bleed and slug on each side. Inside and
// outside swap between left and right pages, so both sides get the larger one. Parent pages also
// grow by the difference to the largest page in the document, because a parent page can be
// applied to a page of another size.
function pbPageBoxes(doc) {
    var p = doc.documentPreferences, cache = {}, maxW = 0, maxH = 0, i, b;
    var side = Math.max(p.documentBleedInsideOrLeftOffset, p.documentBleedOutsideOrRightOffset,
                        p.slugInsideOrLeftOffset, p.slugRightOrOutsideOffset);
    var top = Math.max(p.documentBleedTopOffset, p.slugTopOffset);
    var bottom = Math.max(p.documentBleedBottomOffset, p.slugBottomOffset);
    for (i = 0; i < doc.pages.length; i++) {
        b = pbBox(doc.pages[i]);
        maxW = Math.max(maxW, b.x2 - b.x1);
        maxH = Math.max(maxH, b.y2 - b.y1);
    }
    return function (spread) {
        var key = String(spread.id);
        if (cache[key]) return cache[key];
        var out = [], parent = spread.constructor.name === 'MasterSpread';
        for (var j = 0; j < spread.pages.length; j++) {
            var page = spread.pages[j], q = pbBox(page), w = 0, h = 0;
            if (parent) {
                w = Math.max(0, maxW - (q.x2 - q.x1));
                h = Math.max(0, maxH - (q.y2 - q.y1));
            }
            out.push({name: page.name, page: q,
                      keep: {x1: q.x1 - side - w, x2: q.x2 + side + w, y1: q.y1 - top - h, y2: q.y2 + bottom + h}});
        }
        cache[key] = out;
        return out;
    };
}

function pbWhere(box, pages) {
    var best = null, cx = (box.x1 + box.x2) / 2, cy = (box.y1 + box.y2) / 2;
    for (var i = 0; i < pages.length; i++) {
        var q = pages[i].page;
        var dx = cx < q.x1 ? cx - q.x1 : (cx > q.x2 ? cx - q.x2 : 0);
        var dy = cy < q.y1 ? cy - q.y1 : (cy > q.y2 ? cy - q.y2 : 0);
        var d = dx * dx + dy * dy;
        if (!best || d < best.d) {
            var word = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left of' : 'right of') : (dy < 0 ? 'above' : 'below');
            best = {d: d, text: word + ' page ' + pages[i].name};
        }
    }
    return best ? best.text : null;
}

// ---------- which objects are on the pasteboard ----------

// Same two checks as CleanupPasteboardItems.jsx: on no page, and not inside another object.
// The third check is for an object anchored in the text of a pasteboard frame. Its parent is a
// Character, which has no parentPage property. It belongs to that frame.
function pbOnPasteboard(item) {
    if (!item || !item.isValid) return false;
    if (item.parentPage !== null) return false;
    try {
        var parent = item.parent;
        if (parent && parent.hasOwnProperty('parentPage')) return false;
        if (parent && parent.constructor.name !== 'Spread' && parent.constructor.name !== 'MasterSpread') return false;
    } catch (e) {}
    return true;
}

// ---------- reasons to leave an object alone ----------

var PB_TYPES = {TextFrame: 1, Rectangle: 1, Oval: 1, Polygon: 1, GraphicLine: 1, Group: 1};
var PB_GRAPHICS = {Image: 1, PDF: 1, EPS: 1, WMF: 1, PICT: 1, Graphic: 1, ImportedPage: 1};

// Stories that hold a text anchor or a cross-reference target.
function pbTargetStories(doc) {
    var out = {}, sets = [doc.hyperlinkTextDestinations, doc.paragraphDestinations];
    for (var s = 0; s < sets.length; s++) {
        for (var i = 0; i < sets[s].length; i++) {
            try { out[String(sets[s][i].destinationText.parentStory.id)] = true; } catch (e) {}
        }
    }
    return out;
}

// Story objects shown by an item, its text paths included.
function pbStories(item) {
    var out = [], i;
    if (item.constructor.name === 'TextFrame') out.push(item.parentStory);
    if (item.hasOwnProperty('textPaths')) {
        for (i = 0; i < item.textPaths.length; i++) out.push(item.textPaths[i].parentStory);
    }
    return out;
}

// True when a paragraph uses a list that continues across stories (tables included): deleting
// it would renumber text on the pages.
function pbSharedNumbering(text) {
    var i, j, p = text.paragraphs;
    for (i = 0; i < p.length; i++) {
        if (p[i].bulletsAndNumberingListType == ListType.NUMBERED_LIST &&
            p[i].appliedNumberingList.continueNumbersAcrossStories) return true;
    }
    for (i = 0; i < text.tables.length; i++) {
        var cells = text.tables[i].cells;
        for (j = 0; j < cells.length; j++) if (pbSharedNumbering(cells[j])) return true;
    }
    return false;
}

function pbKeepReason(item, box, pages, targets) {
    var inside = item.allPageItems, all = [item], i, j;
    for (i = 0; i < pages.length; i++) {
        if (pbTouch(box, pages[i].keep)) return 'it touches the page, bleed or slug area of page ' + pages[i].name;
    }
    if (item.itemLayer.locked) return 'its layer is locked';
    if (!item.itemLayer.visible) return 'its layer is hidden';
    for (i = 0; i < inside.length; i++) all.push(inside[i]);
    for (i = 0; i < all.length; i++) {
        var it = all[i], type = it.constructor.name, who = i ? 'an object inside it' : 'it';
        if (i && PB_GRAPHICS[type]) continue;
        if (!PB_TYPES[type]) return who + ' is of a type this tool does not delete (' + type + ')';
        if (it.locked) return who + ' is locked';
        if (!it.visible) return who + ' is hidden';
        if (it.associatedXMLElement !== null) return who + ' is tagged in the XML structure';
        var stories = pbStories(it);
        for (j = 0; j < stories.length; j++) {
            var st = stories[j];
            if (st.textContainers.length > 1) return who + ' is part of a threaded story';
            if (targets[String(st.id)]) return who + ' holds a text anchor or cross-reference target';
            if (st.endnotes.length) return who + ' holds endnote references';
            if (pbSharedNumbering(st)) return who + ' has numbered text in a list that continues across stories';
        }
    }
    return null;
}

// ---------- listing ----------

function pbRound(n) { return Math.round(n * 100) / 100; }

function pbLinkName(o) {
    try { return o.itemLink ? o.itemLink.name : null; } catch (e) { return null; }
}

function pbTableText(text) {
    var out = '';
    for (var i = 0; i < text.tables.length; i++) {
        var cells = text.tables[i].cells;
        for (var j = 0; j < cells.length; j++) out += '\t' + cells[j].contents + pbTableText(cells[j]);
    }
    return out;
}

// Text of the item and everything in it, linked file names, and a string that changes when any of them does.
function pbContent(item) {
    var all = [item], inside = item.allPageItems, texts = [], links = [], marks = [], types = {}, i, j;
    for (i = 0; i < inside.length; i++) all.push(inside[i]);
    for (i = 0; i < all.length; i++) {
        var it = all[i], type = it.constructor.name;
        marks.push(type + '#' + it.id);
        if (i) types[type] = (types[type] || 0) + 1;
        if (PB_GRAPHICS[type]) {
            var ln = pbLinkName(it);
            if (ln) links.push(ln);
            continue;
        }
        var stories = pbStories(it);
        for (j = 0; j < stories.length; j++) texts.push(String(stories[j].contents) + pbTableText(stories[j]));
        if (it.hasOwnProperty('graphics') && type !== 'Group') {
            for (j = 0; j < it.graphics.length; j++) {
                var g = pbLinkName(it.graphics[j]);
                marks.push('graphic#' + it.graphics[j].id);
                if (g) links.push(g);
            }
        }
    }
    var names = [], seen = {};
    for (i = 0; i < links.length; i++) if (!seen['$' + links[i]]) { seen['$' + links[i]] = true; names.push(links[i]); }
    return {text: texts.join('\n'), links: names, inside: types, inside_count: inside.length, mark: marks.join(',')};
}

function pbExcerpt(s) {
    // U+FFFC stands for an anchored object, U+FEFF for a text anchor; tables and breaks are control characters
    s = s.replace(/[\ufeff\ufffc]/g, '').replace(/[\u0000-\u001f]+/g, ' ').replace(/^ +| +$/g, '');
    return s.length > 100 ? s.substring(0, 100) + '...' : s;
}

// Two polynomial hashes kept below 2^53, so every step is exact.
function pbCode(s) {
    var a = 7, b = 11;
    for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        a = (a * 31 + c) % 4294967291;
        b = (b * 131 + c) % 4294967279;
    }
    return String(a) + '-' + String(b) + '-' + String(s.length);
}

function pbScan(doc) {
    var items = doc.allPageItems, boxes = pbPageBoxes(doc), targets = pbTargetStories(doc);
    var out = [], byId = {}, marks = [];
    for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!pbOnPasteboard(it)) continue;
        var row = {id: it.id, type: it.constructor.name}, reason = null, box = null, content = null;
        // An object that cannot be read completely is reported and never deleted.
        try {
            var spread = it.parent, pages = boxes(spread);
            box = pbBox(it);
            content = pbContent(it);
            row.where = pbWhere(box, pages);
            row.on_parent_page = spread.constructor.name === 'MasterSpread';
            row.layer = it.itemLayer.name;
            row.size_pt = [pbRound(box.x2 - box.x1), pbRound(box.y2 - box.y1)];
            if (content.text) { row.text = pbExcerpt(content.text); row.text_length = content.text.length; }
            if (content.links.length) row.linked_files = content.links;
            if (content.inside_count) row.contains = content.inside;
            reason = pbKeepReason(it, box, pages, targets);
        } catch (e) {
            reason = 'it could not be read completely: ' + pbErrorText(e);
        }
        row.can_delete = reason === null;
        if (reason !== null) row.kept_because = reason;
        out.push(row);
        byId[String(it.id)] = {item: it, row: row};
        marks.push([it.id, row.type, row.layer, row.can_delete,
                    box ? [pbRound(box.x1), pbRound(box.y1), pbRound(box.x2), pbRound(box.y2)].join(' ') : '',
                    content ? content.mark + '|' + content.links.join('|') + '|' + content.text : ''].join('/'));
    }
    marks.sort();
    return {rows: out, byId: byId, code: pbCode(marks.join('\n'))};
}

function pbList(doc) {
    var scan = pbScan(doc), n = 0;
    for (var i = 0; i < scan.rows.length; i++) if (scan.rows[i].can_delete) n++;
    return {pasteboard_objects: scan.rows.length, can_delete: n, will_be_kept: scan.rows.length - n,
            list_code: scan.code, objects: scan.rows};
}

// ---------- cleaned copy ----------

// Position of every object, and text length and overset state of every text frame.
function pbState(doc) {
    var items = doc.allPageItems, out = {};
    for (var i = 0; i < items.length; i++) {
        var it = items[i], s = it.constructor.name;
        try { s += ' ' + it.geometricBounds.join(' '); } catch (e) { s += ' no position'; }
        if (s.indexOf('TextFrame') === 0) {
            try { s += ' ' + it.characters.length + ' ' + it.overflows; } catch (e2) { s += ' no text'; }
        }
        out[String(it.id)] = s;
    }
    return out;
}

function pbTarget(doc) {
    var target, own = pbPath(doc);
    if (ARGS.output_path) target = File(ARGS.output_path);
    else {
        if (!own) throw pbFail('This document has never been saved. Pass output_path.');
        target = File(own.replace(/\.indd$/i, '') + '-pasteboard-cleaned.indd');
    }
    if (!/\.indd$/i.test(target.name)) throw pbFail('output_path must end in .indd');
    if (target.exists) throw pbFail('A file already exists at ' + target.fsName + '. Nothing was written. Pass another output_path.');
    if (!target.parent || !target.parent.exists) throw pbFail('The folder of output_path does not exist: ' + target.fsName);
    return target;
}

function pbCheckIds(scan, ids) {
    var seen = {}, missing = [], kept = [], i;
    if (!ids.length) throw pbFail('object_ids is empty. Nothing was written.');
    for (i = 0; i < ids.length; i++) {
        var hit = scan.byId[String(ids[i])];
        if (seen[String(ids[i])]) throw pbFail('object_ids has ' + ids[i] + ' twice. Nothing was written.');
        seen[String(ids[i])] = true;
        if (!hit) missing.push(ids[i]);
        else if (!hit.row.can_delete) kept.push(ids[i] + ' (' + hit.row.kept_because + ')');
    }
    if (missing.length) throw pbFail('Not pasteboard objects of this document: ' + missing.join(', ') + '. Nothing was written.');
    if (kept.length) throw pbFail('These objects are never deleted: ' + kept.join('; ') + '. Nothing was written.');
}

function pbRemoveFrom(copy, ids, code) {
    var scan = pbScan(copy), i, k, inside, gone = {}, rows = [];
    if (scan.code !== code) throw pbFail('The copy does not list the same pasteboard objects as the original.');
    pbCheckIds(scan, ids);
    var before = pbState(copy), pages = copy.pages.length;
    for (i = 0; i < ids.length; i++) {
        var hit = scan.byId[String(ids[i])];
        gone[String(ids[i])] = true;
        inside = hit.item.allPageItems;
        for (k = 0; k < inside.length; k++) gone[String(inside[k].id)] = true;
        rows.push(hit.row);
    }
    for (i = 0; i < ids.length; i++) scan.byId[String(ids[i])].item.remove();
    var after = pbState(copy);
    for (k in before) {
        if (!before.hasOwnProperty(k)) continue;
        if (gone[k]) { if (after.hasOwnProperty(k)) throw pbFail('Object ' + k + ' is still there after the deletion.'); }
        else if (!after.hasOwnProperty(k)) throw pbFail('Object ' + k + ' disappeared, but was not on the list.');
        else if (after[k] !== before[k]) throw pbFail('The deletion moved object ' + k + ' or changed its text flow. A text wrap can do this.');
    }
    for (k in after) if (after.hasOwnProperty(k) && !before.hasOwnProperty(k)) throw pbFail('Object ' + k + ' appeared during the deletion.');
    if (copy.pages.length !== pages) throw pbFail('The page count changed.');
    return {deleted: rows, left: scan.rows.length - rows.length};
}

function pbCleanCopy(doc) {
    var scan = pbScan(doc), modified = doc.modified, target, copy = null, made = false, done, notes = [];
    if (scan.code !== String(ARGS.list_code)) {
        throw pbFail('list_code does not match the pasteboard of this document. It changed after the list was made, or the code is from another document. List the objects again. Nothing was written.');
    }
    pbCheckIds(scan, ARGS.object_ids);
    target = pbTarget(doc);
    try {
        made = true;
        doc.saveACopy(target);
        copy = app.open(target, false);
        done = pbRemoveFrom(copy, ARGS.object_ids, scan.code);
        copy.save();
        copy.close(SaveOptions.NO);
        copy = null;
    } catch (e) {
        // Only the copy made by this call is closed and deleted here.
        if (copy) {
            try { copy.close(SaveOptions.NO); }
            catch (e2) { notes.push('The unfinished copy is still open.'); }
        }
        if (made && target.exists && !target.remove()) notes.push('Delete the unfinished copy yourself: ' + target.fsName);
        throw pbFail('No cleaned copy was made. ' + pbErrorText(e) + (notes.length ? ' ' + notes.join(' ') : '') + ' The original was not edited.');
    }
    var out = {written: target.fsName, deleted_count: done.deleted.length, deleted: done.deleted, left_on_pasteboard: done.left};
    if (doc.modified !== modified) out.note = 'InDesign now marks the original as changed. This tool did not edit it.';
    return out;
}

// ---------- run ----------

function pbRun() {
    switch (ARGS.action) {
        case 'list_documents': return pbDocList();
        case 'list': return pbWithDoc(pbList);
        case 'clean_copy': return pbWithDoc(pbCleanCopy);
    }
    throw pbFail('Unknown action: ' + ARGS.action);
}

(function () {
    var prefs = app.scriptPreferences, level = prefs.userInteractionLevel, unit = prefs.measurementUnit;
    try {
        prefs.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
        prefs.measurementUnit = MeasurementUnits.POINTS;
        return pbJSON({ok: true, data: pbRun()});
    } catch (e) {
        return pbJSON({ok: false, error: pbErrorText(e)});
    } finally {
        prefs.userInteractionLevel = level;
        prefs.measurementUnit = unit;
    }
})();
