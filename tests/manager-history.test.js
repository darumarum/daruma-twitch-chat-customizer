const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const constants = require('../shared/constants.js');
const actualStorage = require('../shared/storage.js');
function setup() {
  const elements = new Map();
  const document = { activeElement: null, querySelectorAll: () => [],
    createElement: () => ({ style: {}, addEventListener() {} }),
    getElementById(id) { if (!elements.has(id)) elements.set(id, { replaceChildren(...children) { this.children=children; } }); return elements.get(id); } };
  const persisted = {};
  const preview = {};
  const context = { document, structuredClone, TCC: { constants,
    createEmotePickerManager(deps) { preview.deps=deps; return { init(state){preview.state=state;} }; }, storage: {
    ...actualStorage,
    async saveFavorites(list, opts) { persisted.favorites=structuredClone(list); persisted.custom=opts?.customOrder; return list; },
    async saveGroupOrder(order) { persisted.groupOrder=[...order]; return order; }
  } } };
  const source = fs.readFileSync(require.resolve('../options/options.js'),'utf8').replace('  init();', `
    renderAll = () => {}; showToast = () => {};
    globalThis.managerTest = { pushUndo, performUndo, performRedo, handleHistoryKeyDown, initPreview, getPreviewState, retainHiddenChannelOrder,
      setState: s => { state=s; }, getState: () => state,
      stacks: () => ({ undo:undoStack.length, redo:redoStack.length }) };
  `);
  vm.runInNewContext(source, context);
  return { api:context.managerTest, document, elements, persisted, preview };
}
test('undo/redo restores favorite removals and custom order; a new operation clears redo', async () => {
  const { api, persisted }=setup();
  const original=[{id:'a'},{id:'b'}];
  api.setState({ favorites:original, customFavoriteOrder:['a','b'] });
  api.pushUndo('favorites', original);
  api.setState({ favorites:[{id:'b'}], customFavoriteOrder:['b'] });
  await api.performUndo();
  assert.deepEqual(persisted.favorites,original);
  assert.deepEqual(persisted.custom,['a','b']);
  await api.performRedo();
  assert.deepEqual(persisted.favorites,[{id:'b'}]);
  await api.performUndo();
  api.pushUndo('favorites', original);
  assert.equal(api.stacks().redo,0);
});
test('Ctrl+Z and Ctrl+Shift+Z dispatch history, while text editing and IME retain native undo', async () => {
  const {api, document, persisted}=setup();
  api.setState({groupOrder:['a','b']});
  api.pushUndo('groupOrder',['b','a']);
  let prevented=0;
  api.handleHistoryKeyDown({ctrlKey:true,key:'z',preventDefault(){prevented++;}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(Array.from(persisted.groupOrder),['b','a']);
  api.handleHistoryKeyDown({ctrlKey:true,shiftKey:true,key:'Z',preventDefault(){prevented++;}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(Array.from(persisted.groupOrder),['a','b']);
  document.activeElement={matches:()=>true};
  api.handleHistoryKeyDown({ctrlKey:true,key:'z',preventDefault(){prevented++;}});
  document.activeElement=null;
  api.handleHistoryKeyDown({ctrlKey:true,key:'z',isComposing:true,preventDefault(){prevented++;}});
  assert.equal(prevented,2);
});

test('management preview configures the picker with scoped emotes excluded and renders selection locally', async () => {
  const {api,preview,elements}=setup();
  api.setState({ settings:{...constants.DEFAULT_SETTINGS, enabled:false}, favorites:[], groupOrder:[],
    catalog:{ allowedEmoteIds:['local','global'], channelOnlyEmotes:{local:'fufu'}, groups:{
      fufu:{groupId:'fufu',type:'channel',emotes:[{id:'local',token:'Fufu'}]},
      global:{groupId:'global',type:'global',emotes:[{id:'global',token:'Global'}]}
    } }
  });
  api.initPreview();
  assert.equal(preview.deps.preview,true);
  assert.equal(preview.state.settings.enabled,true);
  assert.deepEqual(Object.keys(preview.state.catalog.groups),['global']);
  assert.equal('onRequestSync' in preview.deps,false);
  const result=await preview.deps.onInsertEmote({id:'global',token:'Global'});
  assert.equal(result.ok,true);
  const output=elements.get('preview-selection');
  assert.equal(output.hidden,false);
  assert.equal(output.children[1].textContent,'Global');
  assert.match(output.children[0].src,/jtvnw.net/);
});

test('management channel reorder retains hidden channel positions', () => {
  const {api}=setup();
  api.setState({ groupOrder:['a','local','b'], catalog:{groups:{}} });
  assert.deepEqual(Array.from(api.retainHiddenChannelOrder(['b','a'])),['b','local','a']);
});
