const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../shared/storage.js');
const { STORAGE_KEYS: keys } = require('../shared/constants.js');
const favorites = ['c', 'a', 'b'].map(id => ({ id, token: id }));
const ids = list => list.map(f => f.id);
async function withStorage(run) {
  const previous = global.chrome;
  const values = { [keys.FAVORITES]: structuredClone(favorites) };
  global.chrome = { storage: { local: {
    get(names, cb) { cb(Object.fromEntries(names.map(k => [k, values[k]]))); },
    set(updates, cb) { Object.assign(values, structuredClone(updates)); cb(); }
  } } };
  try { await run(values); } finally { global.chrome = previous; }
}

test('successive automatic sorts preserve the original custom order across reloads', async () => withStorage(async () => {
  const sorted = [...favorites].sort((a,b) => a.id.localeCompare(b.id));
  await storage.saveFavorites(sorted, { sorted: true });
  await storage.saveFavorites([...sorted].reverse(), { sorted: true });
  assert.deepEqual((await storage.loadAll()).customFavoriteOrder, ['c','a','b']);
  assert.deepEqual(ids(await storage.restoreCustomFavoriteOrder()), ['c','a','b']);
}));

test('restore retains new favorites and cannot resurrect deleted favorites or use stale tokens', async () => withStorage(async () => {
  await storage.saveFavorites([...favorites].reverse(), { sorted: true });
  await storage.saveFavorites([{ id: 'b', token: 'renamed' }, favorites[0], { id: 'd', token: 'D' }]);
  const restored = await storage.restoreCustomFavoriteOrder();
  assert.deepEqual(ids(restored), ['c','b','d']);
  assert.equal(restored[1].token, 'renamed');
}));

test('manual drag replaces the custom baseline and expired favorites retain their saved slots', async () => withStorage(async values => {
  await storage.saveFavorites([...favorites].reverse(), { sorted: true });
  await storage.saveFavorites([favorites[1],favorites[0],favorites[2]], { manualOrder: true });
  await storage.saveFavorites([...favorites].reverse(), { sorted: true });
  values[keys.CATALOG] = { allowedEmoteIds: ['a','b'] };
  const restored = await storage.restoreCustomFavoriteOrder();
  assert.deepEqual(ids(restored), ['a','c','b']);
  assert.deepEqual(ids(storage.visibleFavorites(restored, values[keys.CATALOG])), ['a','b']);
}));

test('custom order survives backup restore; older preset backups retain their active favorites', async () => withStorage(async () => {
  await storage.saveFavorites([...favorites].reverse(), { sorted: true });
  const backup = await storage.exportData();
  await storage.importData({ favorites: [] });
  await storage.importData(backup);
  assert.deepEqual(ids(await storage.restoreCustomFavoriteOrder()), ['c','a','b']);
  await storage.importData({ favorites: [...favorites].reverse(), favoriteOrders: { activeId: 'old' } });
  assert.deepEqual(ids(await storage.restoreCustomFavoriteOrder()), ['b','a','c']);
}));

test('history can restore the custom baseline together with favorites', async () => withStorage(async () => {
  await storage.saveFavorites([...favorites].reverse(), { manualOrder: true });
  await storage.saveFavorites(favorites, { customOrder: null });
  await storage.saveFavorites([...favorites].reverse(), { sorted: true });
  assert.deepEqual(ids(await storage.restoreCustomFavoriteOrder()), ['c','a','b']);
}));

test('custom is the default selected sort mode; sorting, dragging and restoring persist their selection', async () => withStorage(async () => {
  assert.equal((await storage.loadAll()).favoriteSortMode, 'custom');
  await storage.saveFavorites([...favorites].reverse(), { sorted: 'name' });
  assert.equal((await storage.loadAll()).favoriteSortMode, 'name');
  await storage.saveFavorites(favorites, { sorted: 'channel' });
  assert.equal((await storage.loadAll()).favoriteSortMode, 'channel');
  await storage.restoreCustomFavoriteOrder();
  assert.equal((await storage.loadAll()).favoriteSortMode, 'custom');
  await storage.saveFavorites(favorites, { sorted: 'name' });
  await storage.saveFavorites([...favorites].reverse(), { manualOrder: true });
  assert.equal((await storage.loadAll()).favoriteSortMode, 'custom');
}));

test('management catalog excludes scoped followers and expired emotes while retaining globally usable followers', () => {
  const catalog = { allowedEmoteIds: ['local','sub','unlocked'], channelOnlyEmotes: { local: 'fufu', unlocked: 'viva' },
    globallyUsableEmoteIds: ['unlocked'], groups: {
      'channel:fufu': { groupId:'channel:fufu', type:'channel', emotes:[{id:'local',token:'Fufu'}] },
      'channel:other': { groupId:'channel:other', type:'channel', emotes:[{id:'sub',token:'Sub'},{id:'expired',token:'Old'}] },
      'channel:viva': { groupId:'channel:viva', type:'channel', emotes:[{id:'unlocked',token:'vivahLicense'}] }
    } };
  const groups = storage.managementGroups(catalog, ['channel:fufu','channel:other','channel:viva']);
  assert.deepEqual(groups.map(g => g.groupId), ['channel:other','channel:viva']);
  assert.deepEqual(groups.flatMap(g => ids(g.emotes)), ['sub','unlocked']);
  assert.equal(catalog.groups['channel:other'].emotes.length, 2);
});
