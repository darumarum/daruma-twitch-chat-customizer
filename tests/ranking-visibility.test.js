const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../content/main.js'), 'utf8');
const apply = source.slice(source.indexOf('  function applyRankingVisibility()'), source.indexOf('  function setupStorageSync()'));

test('ranking visibility is reversible, independent of width, and never enabled in Stream Manager', () => {
  for (const hostname of ['www.twitch.tv', 'dashboard.twitch.tv']) {
    const classes = new Set();
    const context = { location: {hostname}, state: { settings: { enabled:true, hideRankings:true, chatEnabled:false } },
      document: { documentElement: { classList: { toggle(name, on) { if(on) classes.add(name); else classes.delete(name); } } } } };
    vm.runInNewContext(apply + '\napplyRankingVisibility();', context);
    assert.equal(classes.has('tcc-hide-rankings'), hostname === 'www.twitch.tv');
    context.state.settings.hideRankings = false;
    vm.runInNewContext('applyRankingVisibility();', context);
    assert.equal(classes.has('tcc-hide-rankings'), false);
    context.state.settings.hideRankings = true;
    context.state.settings.enabled = false;
    vm.runInNewContext('applyRankingVisibility();', context);
    assert.equal(classes.has('tcc-hide-rankings'), false);
  }
});
