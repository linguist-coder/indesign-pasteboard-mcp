// Runs server/tools.jsx against a small stand-in for the InDesign DOM. No InDesign needed.
// It checks the rules and the refusals, not InDesign's own behavior (see live_test.py for that).
// Usage: node tests/offline_test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'server', 'tools.jsx'), 'utf8');
assert(/^[\x00-\x7f]*$/.test(SRC), 'tools.jsx must be ASCII');

let disk, app, hooks;
const cls = {};
for (const n of ['Spread', 'MasterSpread', 'Page', 'TextFrame', 'Rectangle', 'Oval', 'Group', 'Button', 'Image', 'Character'])
  cls[n] = ({[n]: class { constructor(o) { Object.assign(this, o); } }})[n];

// A document is described by a plain spec, so a "file" is a spec and a copy is a clone of it.
function build(spec, file) {
  const doc = {name: file ? file.split('\\').pop() : 'Untitled-1', modified: !!spec.modified, spec, allPageItems: []};
  Object.defineProperty(doc, 'fullName', {get() { if (!file) throw new Error('not saved'); return {fsName: file}; }});
  const mk = (kind, name, id, boxes) => {
    const s = new cls[kind]({id, name, pages: []});
    s.pages = boxes.map((b, i) => new cls.Page({name: kind === 'Spread' ? String(i + 1) : name, box: b, resolve}));
    return s;
  };
  function resolve(loc) { const b = this.box; return [loc[0] === 'TL' ? [b[0], b[1]] : [b[2], b[3]]]; }
  const spread = mk('Spread', '', 1, spec.pages), master = mk('MasterSpread', 'A-Parent', 2, [spec.masterPage || spec.pages[0]]);
  doc.pages = spread.pages;
  doc.documentPreferences = Object.assign({documentBleedInsideOrLeftOffset: 9, documentBleedOutsideOrRightOffset: 9, documentBleedTopOffset: 9,
    documentBleedBottomOffset: 9, slugInsideOrLeftOffset: 0, slugRightOrOutsideOffset: 0, slugTopOffset: 0, slugBottomOffset: 40}, spec.prefs);
  doc.hyperlinkTextDestinations = [];
  doc.paragraphDestinations = (spec.targets || []).map(id => ({destinationText: {parentStory: {id}}}));
  const layers = {Art: {name: 'Art', locked: false, visible: true}, Notes: {name: 'Notes', locked: true, visible: true}, Off: {name: 'Off', locked: false, visible: false}};
  function item(s, parent) {
    const it = new cls[s.type || 'TextFrame']({id: s.id, box: s.box, isValid: true, locked: !!s.locked, visible: !s.hidden, parent,
      parentPage: s.onPage ? doc.pages[0] : null, itemLayer: layers[s.layer || 'Art'], associatedXMLElement: s.xml ? {} : null, textPaths: [], resolve,
      geometricBounds: s.box, graphics: [], overflows: false});
    if (it.constructor.name === 'TextFrame') {
      const st = {id: s.story || s.id + 1000, contents: s.text || '', textContainers: s.threaded ? [1, 2] : [1], endnotes: [], tables: [],
        paragraphs: [{bulletsAndNumberingListType: s.list ? 'NUM' : 'NONE', appliedNumberingList: {continueNumbersAcrossStories: s.list === 'shared'}}]};
      if (s.table) st.tables = [{cells: [{contents: s.table, paragraphs: st.paragraphs, tables: []}]}];
      it.parentStory = st; it.characters = {length: st.contents.length};
    }
    if (s.link) it.graphics = [new cls.Image({id: s.id + 5000, itemLink: {name: s.link}})];
    it.children = (s.children || []).map(c => item(c, it));
    it.allPageItems = it.children.flatMap(c => [c, ...c.allPageItems]);
    it.remove = () => {
      if (it.locked) throw new Error('Object is locked.');
      const gone = [it, ...it.allPageItems];
      doc.allPageItems = doc.allPageItems.filter(x => !gone.includes(x));
      gone.forEach(g => { g.isValid = false; });
      doc.removed = (doc.removed || []).concat(it.id);
      if (hooks.onRemove) hooks.onRemove(doc, it);
    };
    return it;
  }
  for (const s of spec.items) {
    const it = item(s, s.master ? master : spread);
    doc.allPageItems.push(it, ...it.allPageItems);
  }
  doc.saveACopy = f => { if (hooks.onCopy) hooks.onCopy(); disk[f.fsName] = structuredClone(hooks.copySpec ? hooks.copySpec(structuredClone(spec)) : spec); };
  doc.save = () => { if (hooks.onSave) hooks.onSave(); const ids = new Set(doc.allPageItems.map(x => x.id)); disk[file] = {...spec, items: spec.items.filter(s => ids.has(s.id))}; };
  doc.close = () => { app.documents = app.documents.filter(d => d !== doc); };
  return doc;
}
function File(p) {
  p = p.replace(/\//g, '\\');
  return {fsName: p, name: p.split('\\').pop(), get exists() { return p in disk; }, get parent() { return {exists: p.startsWith('C:\\job\\')}; },
    remove() { delete disk[p]; return true; }};
}
function call(args) {
  const env = {app, File, ARGS: args, SaveOptions: {NO: 0}, BoundingBoxLimits: {}, CoordinateSpaces: {}, ListType: {NUMBERED_LIST: 'NUM'},
    AnchorPoint: {TOP_LEFT_ANCHOR: 'TL', BOTTOM_RIGHT_ANCHOR: 'BR'}, UserInteractionLevels: {NEVER_INTERACT: 'never'}, MeasurementUnits: {POINTS: 'pt'}};
  const at = SRC.lastIndexOf('(function () {');
  return JSON.parse(new Function(...Object.keys(env), SRC.slice(0, at) + 'return ' + SRC.slice(at))(...Object.values(env)));
}
function reset(spec, opt = {}) {
  hooks = {}; disk = {'C:\\job\\a.indd': structuredClone(spec)};
  app = {documents: [], scriptPreferences: {userInteractionLevel: 'all', measurementUnit: 'mm'}, open(f) { const d = build(structuredClone(disk[f.fsName]), f.fsName); app.documents.push(d); return d; }};
  if (opt.open !== false) app.open(File('C:\\job\\a.indd'));
}
const PAGE = [[0, 0, 600, 800]], OFF = [-200, 100, -50, 200];
const SPEC = {pages: PAGE, items: [
  {id: 10, text: 'Old "draft"\r\u65e5\u672c', box: OFF},
  {id: 11, type: 'Group', box: OFF, children: [{id: 12, type: 'Rectangle', box: OFF, link: 'old.psd'}, {id: 13, text: 'label', box: OFF}]},
  {id: 14, box: OFF, master: true, text: 'parent note'},
  {id: 20, box: [10, 10, 90, 90], onPage: true, text: 'body'},
]};
const one = extra => ({pages: PAGE, items: [{id: 10, box: OFF, text: 'x', ...extra}]});
let n = 0;
function test(name, fn) { fn(); n++; console.log('ok   ' + name); }
function list(document = '') { const r = call({action: 'list', document}); assert(r.ok, r.error); return r.data; }
function clean(ids, code, extra = {}) { return call({action: 'clean_copy', document: '', object_ids: ids, list_code: code, output_path: '', ...extra}); }
const OUT = 'C:\\job\\a-pasteboard-cleaned.indd';

test('list: counts a group once, leaves page objects out, escapes text', () => {
  reset(SPEC); const r = list();
  assert.deepEqual(r.objects.map(o => o.id), [10, 11, 14]);
  assert.equal(r.can_delete, 3);
  assert.equal(r.objects[0].text, 'Old "draft" \u65e5\u672c');
  assert.equal(r.objects[0].where, 'left of page 1');
  assert.deepEqual(r.objects[1].linked_files, ['old.psd']);
  assert.deepEqual(r.objects[1].contains, {Rectangle: 1, TextFrame: 1});
  assert.equal(r.objects[2].on_parent_page, true);
  assert.deepEqual(app.scriptPreferences, {userInteractionLevel: 'all', measurementUnit: 'mm'});
});
for (const [name, extra, why] of [
  ['locked', {locked: true}, /it is locked/], ['locked layer', {layer: 'Notes'}, /layer is locked/], ['hidden layer', {layer: 'Off'}, /layer is hidden/],
  ['hidden object', {hidden: true}, /it is hidden/], ['threaded', {threaded: true}, /threaded/], ['in bleed', {box: [-100, 0, -5, 50]}, /bleed/],
  ['in slug', {box: [10, 820, 90, 835]}, /slug/], ['XML', {xml: true}, /XML/], ['button', {type: 'Button'}, /type/],
  ['shared numbering', {list: 'shared'}, /numbered/], ['shared numbering in a table', {list: 'shared', table: 't'}, /numbered/],
  ['locked child', {type: 'Group', children: [{id: 12, box: OFF, locked: true}]}, /inside it is locked/],
  ['threaded child', {type: 'Group', children: [{id: 12, box: OFF, threaded: true}]}, /inside it is part/],
]) test('kept: ' + name, () => {
  reset(one(extra)); const r = list();
  assert.equal(r.objects.length, 1); assert.equal(r.can_delete, 0); assert.match(r.objects[0].kept_because, why);
  const c = clean([10], r.list_code); assert.equal(c.ok, false); assert.match(c.error, /never deleted/); assert(!(OUT in disk));
});
test('kept: cross-reference target', () => { reset({...one({story: 77}), targets: [77]}); assert.match(list().objects[0].kept_because, /cross-reference/); });
test('not kept: list that stays inside one story, object just past the bleed', () => {
  reset(one({list: 'own'})); assert.equal(list().can_delete, 1);
  reset(one({box: [-100, 0, -9.5, 50]})); assert.equal(list().can_delete, 1);
});
test('parent page smaller than a document page: near objects are kept', () => {
  const spec = {pages: PAGE, masterPage: [0, 0, 300, 800], items: [{id: 10, box: [400, 0, 500, 50], master: true}, {id: 11, box: [700, 0, 800, 50], master: true}]};
  reset(spec); assert.deepEqual(list().objects.map(o => o.can_delete), [false, true]);
});
test('object anchored in a pasteboard frame is part of that frame', () => {
  reset(one({})); const d = app.documents[0], c = new cls.Character({});
  d.allPageItems.push(Object.assign(Object.create(Object.getPrototypeOf(d.allPageItems[0])), d.allPageItems[0], {id: 11, parent: c}));
  assert.deepEqual(list().objects.map(o => o.id), [10]);
});
test('unreadable object is reported and kept', () => {
  reset(SPEC); app.documents[0].allPageItems[0].resolve = () => { throw new Error('boom'); };
  const o = list().objects[0]; assert.equal(o.can_delete, false); assert.match(o.kept_because, /boom/);
});
test('clean copy: removes only the chosen ids, original untouched', () => {
  reset(SPEC); const before = JSON.stringify(disk['C:\\job\\a.indd']), r = clean([11], list().list_code);
  assert(r.ok, r.error); assert.equal(r.data.written, OUT); assert.equal(r.data.deleted_count, 1); assert.equal(r.data.left_on_pasteboard, 2);
  assert.deepEqual(disk[OUT].items.map(i => i.id), [10, 14, 20]);
  assert.equal(JSON.stringify(disk['C:\\job\\a.indd']), before);
  assert.equal(app.documents.length, 1); assert.equal(app.documents[0].removed, undefined);
});
test('file that is not open: opened and closed again', () => {
  reset(SPEC, {open: false}); const p = 'C:/job/a.indd', r = clean([10], list(p).list_code, {document: p});
  assert(r.ok, r.error); assert.equal(r.data.opened_for_this_call, true); assert.equal(app.documents.length, 0); assert(OUT in disk);
});
test('refused: wrong code, unknown id, page object id, child id, duplicate, empty', () => {
  reset(SPEC); const code = list().list_code;
  for (const [ids, c, why] of [[[10], 'x', /list_code/], [[99], code, /Not pasteboard/], [[20], code, /Not pasteboard/], [[12], code, /Not pasteboard/], [[10, 10], code, /twice/], [[], code, /empty/]]) {
    const r = clean(ids, c); assert.equal(r.ok, false); assert.match(r.error, why); assert(!(OUT in disk));
  }
});
test('refused: text, position or lock changed after the list', () => {
  for (const change of [d => { d.allPageItems[0].parentStory.contents = 'new'; }, d => { d.allPageItems[0].box = [-201, 100, -50, 200]; }, d => { d.allPageItems[0].locked = true; }]) {
    reset(SPEC); const code = list().list_code; change(app.documents[0]);
    assert.match(clean([11], code).error, /changed after the list/);
  }
});
test('refused: existing file, wrong extension, missing folder', () => {
  reset(SPEC); const code = list().list_code; disk[OUT] = 'mine';
  assert.match(clean([10], code).error, /already exists/); assert.equal(disk[OUT], 'mine');
  assert.match(clean([10], code, {output_path: 'C:\\job\\a.indd'}).error, /already exists/);
  assert.match(clean([10], code, {output_path: 'C:\\job\\b.pdf'}).error, /\.indd/);
  assert.match(clean([10], code, {output_path: 'D:\\none\\b.indd'}).error, /folder/);
});
test('copy discarded when something else moves, disappears, or the copy differs, or save fails', () => {
  for (const [set, why] of [
    [() => { hooks.onRemove = d => { d.allPageItems.find(i => i.id === 20).geometricBounds = [1, 1, 1, 1]; }; }, /moved object 20/],
    [() => { hooks.onRemove = d => { d.allPageItems = d.allPageItems.filter(i => i.id !== 20); }; }, /20 disappeared/],
    [() => { hooks.copySpec = s => { s.items[0].id = 555; return s; }; }, /same pasteboard/],
    [() => { hooks.onSave = () => { throw new Error('disk full'); }; }, /disk full/],
    [() => { hooks.onCopy = () => { throw new Error('no access'); }; }, /no access/],
  ]) {
    reset(SPEC); const code = list().list_code; set(); const r = clean([10], code);
    assert.equal(r.ok, false); assert.match(r.error, why); assert(!(OUT in disk)); assert.equal(app.documents.length, 1);
    assert.equal(app.scriptPreferences.measurementUnit, 'mm');
  }
});
test('documents: none open, two open, same name', () => {
  reset(SPEC, {open: false}); assert.match(call({action: 'list', document: ''}).error, /No document is open/);
  assert.match(call({action: 'list', document: 'C:\\job\\none.indd'}).error, /not found/);
  reset(SPEC); app.open(File('C:\\job\\a.indd')); assert.match(call({action: 'list', document: ''}).error, /More than one/);
  assert.match(call({action: 'list', document: 'a.indd'}).error, /full path/);
});
console.log(n + ' passed');
