const test = require('node:test');
const assert = require('node:assert/strict');
const { create, resolve } = require('../content/auto-chat-width');
const qhd = { width: 2560, height: 1440 };
const uhd = { width: 3072, height: 1728 };
const tick = () => new Promise(resolve => setImmediate(resolve));

test('split QHD, maximized QHD, scaled UHD and portrait HD match the reference layouts', () => {
  const widths = [resolve(1280, qhd, 1, 1), resolve(2560, qhd, 1, 1),
    resolve(3072, uhd, 1.25, 1), resolve(1080, { width: 1080, height: 1920 }, 1, 1)];
  for (const [i, expected] of [295, 433, 433, 316].entries()) {
    assert.ok(Math.abs(widths[i] - expected) < 20, widths.join(','));
  }
  assert.equal(resolve(580, qhd, 1, 1), 260);
});

test('same physical width across panels and zoom levels, with no resize jumps', () => {
  for (const [screen, scale, density] of [[qhd, 1, 2560/59.5], [uhd, 1.25, 3840/70]]) {
    for (const zoom of [0.9, 1, 1.1]) {
      const ratio = scale * zoom;
      const px = resolve(Math.round(50 * density / ratio), screen, ratio, zoom);
      assert.ok(Math.abs(px * ratio / density - 9.5) < 0.1);
      let previous = 240;
      for (let i = 560; i <= screen.width; i++) {
        const width = resolve(i, screen, ratio, zoom);
        assert.ok(width >= previous && width <= previous + 1);
        previous = width;
      }
    }
  }
});

test('drag is scoped to one tab and clears on width changes, display moves or explicit reset', async () => {
  const win = { innerWidth: 1280, screen: qhd, devicePixelRatio: 1 };
  const a = create(win, () => 1, () => {});
  const b = create(win, () => 1, () => {});
  const original = a.width();
  a.set(550);
  assert.equal(a.width(), 550);
  assert.equal(b.width(), original);
  win.innerWidth = 2560;
  assert.notEqual(a.width(), 550);
  a.set(550);
  win.screen = uhd;
  win.devicePixelRatio = 1.25;
  assert.notEqual(a.width(), 550);
  a.set(550);
  a.reset();
  assert.equal(a.width(), b.width());
  await tick();
});

test('late zoom response after a monitor change cannot overwrite the current scale', async () => {
  const win = { innerWidth: 2000, screen: qhd, devicePixelRatio: 1 };
  let finish;
  const old = new Promise(resolve => { finish = resolve; });
  let calls = 0;
  const tab = create(win, () => ++calls === 1 ? old : 1.1, () => {});
  tab.width();
  win.devicePixelRatio = 1.1;
  tab.width();
  await tick();
  finish(1.5);
  await tick();
  assert.equal(tab.width(), resolve(2000, qhd, 1.1, 1.1));
  assert.equal(calls, 2);
});

test('manager switches modes without committing automatic adjustments to shared settings', () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const constants = require('../shared/constants');
  const events = {};
  const commits = [];
  let handle;
  const props = {};
  const element = () => ({
    classList: { contains: name => name === 'right-column--theatre', toggle() {}, add() {}, remove() {} },
    style: { setProperty(k,v) { props[k] = v; }, removeProperty() {} },
    addEventListener(k,fn) { events[k] = fn; }, appendChild() {}, isConnected: true
  });
  const column = { ...element(), getBoundingClientRect: () => ({
    width: parseInt(props['--tcc-chat-width']) || 340, height: 600, left: 960, top: 0
  }) };
  const context = vm.createContext({
    location: { hostname: 'www.twitch.tv', pathname: '/test' },
    window: { screen: qhd, devicePixelRatio: 1, innerWidth: 1280, addEventListener() {} },
    chrome: { runtime: { sendMessage: () => Promise.resolve(1) } },
    document: { documentElement: element(), createElement: element, body: { appendChild(el) { handle = el; } },
      querySelector: s => s === '.right-column' ? column : null },
    MutationObserver: class { observe() {} }, setInterval() {}, setTimeout() {}
  });
  for (const file of ['auto-chat-width','chat-width']) {
    vm.runInContext(fs.readFileSync(require.resolve('../content/' + file), 'utf8'), context);
  }
  const manager = context.TCC.createChatWidthManager(constants, { onWidthCommit: patch => commits.push(patch) });
  const settings = unit => ({ enabled: true, width: { enabled: true, showResizeHandle: true,
    chatWidthUnit: unit, chatWidthPx: 370, chatWidthPct: 25 } });
  manager.init(settings('px'));
  const width = () => props['--tcc-chat-width'];
  assert.equal(width(), '370px');
  manager.applySettings(settings('auto'));
  assert.equal(width(), '302px');
  assert.equal(handle.style.display, 'block');
  const event = { button: 0, clientX: 960, preventDefault() {}, stopPropagation() {} };
  events.pointerdown(event);
  events.pointermove({ clientX: 900 });
  events.pointerup(event);
  assert.equal(width(), '362px');
  events.dblclick(event);
  assert.equal(width(), '302px');
  const calibrated = settings('auto');
  calibrated.width.autoPoints = [{ windowCm: 1280 * 59.5 / 2560, chatCm: 9 }];
  manager.applySettings(calibrated);
  assert.equal(width(), '387px');
  assert.deepEqual(commits, []);
  manager.applySettings(settings('%'));
  assert.equal(width(), '320px');
  manager.applySettings(settings('px'));
  assert.equal(width(), '370px');
});

test('demo samples round trip across displays and zoom, including narrow preferences', () => {
  const { density, upsert } = require('../content/auto-chat-width');
  const points = upsert([], 29.75, 260 / density(qhd, 1, 1));
  assert.equal(resolve(1280, qhd, 1, 1, points), 260);
  for (const zoom of [0.9, 1, 1.25]) {
    const d = density(uhd, 1.25 * zoom, zoom);
    const px = resolve(Math.round(29.75 * d), uhd, 1.25 * zoom, zoom, points);
    assert.equal(px, Math.max(240, Math.round(d * points[0].chatCm)));
  }
  assert.equal(resolve(2560, qhd, 1, 1, points), resolve(2560, qhd, 1, 1));
});

test('updating a nearby point preserves distant points and smoothly blends between them', () => {
  const { upsert, normalize } = require('../content/auto-chat-width');
  const points = upsert(upsert(upsert([], 59.5, 11), 30, 8), 29.75, 7);
  assert.equal(points.length, 2);
  assert.equal(resolve(1920, qhd, 1, 1, points), Math.round(9 * 2560 / 59.5));
  assert.deepEqual(normalize([null, {}, {windowCm: 20, chatCm: -1}]), []);
  assert.equal(resolve(1280, qhd, 1, 1, {}), 302);
  assert.equal(resolve(580, qhd, 1, 1, points), 260);
});
