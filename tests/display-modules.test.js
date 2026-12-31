const test = require('node:test');
const assert = require('node:assert/strict');
const sections = require('../content/picker-sections');
const vm = require('node:vm');
const fs = require('node:fs');

test('sync keeps unchanged picker grids mounted and removes revoked groups', () => {
  const area = { children: [], insertBefore(el, before) {
    const pos = this.children.indexOf(el);
    if (pos !== -1) this.children.splice(pos, 1);
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, el);
  }};
  function render(groups) {
    const view = sections(area);
    for (const [sectionId, tokens] of groups) {
      if (!view.reuse(sectionId, tokens)) view.append({ dataset:{sectionId}, remove() {
        area.children.splice(area.children.indexOf(this), 1);
      }});
    }
    view.commit();
  }
  render([['a',['1']],['b',['2']]]);
  const [a,b] = area.children;
  render([['a',['1']],['b',['2']]]);
  assert.equal(area.children[0],a);
  assert.equal(area.children[1],b);
  render([['b',['3']],['a',['1']]]);
  assert.equal(area.children[1],a);
  assert.notEqual(area.children[0],b);
  render([['a',['1']]]);
  assert.equal(area.children.length,1);
  assert.equal(area.children[0],a);
});

test('point editing restores the demo width with zoom and window frame on a left monitor', async () => {
  const TCC = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../options/demo-window.js'),'utf8'), {
    screen:{availWidth:2560,availLeft:-2560}, TCC, setTimeout: fn => fn()
  });
  const win = { id:1, width:1016, left:-1100, type:'popup', state:'normal' };
  const windows = {getCurrent:()=>win, get:()=>win, update:(id,data)=>Object.assign(win,data)};
  const measure = () => ({density:40, zoom:1.25, viewport:(win.width-16)/1.25});
  assert.equal(await TCC.restoreWidth(30, measure, windows),true);
  assert.equal(win.width,1516);
  assert.equal(win.left,-1516);
  assert.equal(await TCC.restoreWidth(70, measure, windows),false);
  win.type = 'normal';
  assert.equal(await TCC.restoreWidth(30, measure, windows),false);
});
