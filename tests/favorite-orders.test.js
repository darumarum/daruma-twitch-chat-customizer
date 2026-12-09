const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../shared/storage.js');
const { STORAGE_KEYS: keys } = require('../shared/constants.js');
const favorites = ['a', 'b', 'c'].map(id => ({ id, token: id }));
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

test('legacy favorites become the default order without data loss', async () => withStorage(async () => {
  const state = await storage.loadAll();
  assert.deepEqual(state.favorites, favorites);
  assert.deepEqual(state.favoriteOrders, { activeId: 'default', items: [
    { id: 'default', name: '標準', order: ['a', 'b', 'c'] }
  ] });
}));

test('multiple orders persist independent edits and mirror selection to the picker favorites key', async () => withStorage(async values => {
  const created = await storage.updateFavoriteOrder({ type: 'create', name: '配信用' });
  const alternateId = created.favoriteOrders.activeId;
  await storage.saveFavorites([...favorites].reverse());
  await storage.updateFavoriteOrder({ type: 'select', id: 'default' });
  assert.deepEqual(ids(values[keys.FAVORITES]), ['a', 'b', 'c']);
  await storage.updateFavoriteOrder({ type: 'select', id: alternateId });
  assert.deepEqual(ids(values[keys.FAVORITES]), ['c', 'b', 'a']);
  assert.equal((await storage.loadAll()).favoriteOrders.activeId, alternateId);
  await storage.updateFavoriteOrder({ type: 'rename', name: '普段用' });
  assert.equal((await storage.loadAll()).favoriteOrders.items[1].name, '普段用');
}));

test('membership stays shared and expired favorites keep their positions across order switches', async () => withStorage(async values => {
  await storage.updateFavoriteOrder({ type: 'create' });
  await storage.saveFavorites([favorites[2], favorites[0], { id: 'd', token: 'D' }]);
  values[keys.CATALOG] = { allowedEmoteIds: ['a', 'd'] };
  const selected = await storage.updateFavoriteOrder({ type: 'select', id: 'default' });
  assert.deepEqual(ids(selected.favorites), ['a', 'c', 'd']);
  assert.deepEqual(ids(storage.visibleFavorites(selected.favorites, values[keys.CATALOG])), ['a', 'd']);
  values[keys.CATALOG] = { allowedEmoteIds: ['a', 'c', 'd'] };
  assert.deepEqual(ids(storage.visibleFavorites(selected.favorites, values[keys.CATALOG])), ['a', 'c', 'd']);
}));

test('backup round trip restores all orders; old backups replace stale order presets', async () => withStorage(async () => {
  const created = await storage.updateFavoriteOrder({ type: 'create', name: '別の並び' });
  await storage.saveFavorites([...favorites].reverse());
  const backup = await storage.exportData();
  await storage.importData({ favorites: [] });
  const restored = await storage.importData(backup);
  assert.equal(restored.favoriteOrders.activeId, created.favoriteOrders.activeId);
  assert.equal(restored.favoriteOrders.items.length, 2);
  assert.deepEqual(ids(restored.favorites), ['c', 'b', 'a']);
  const legacy = await storage.importData({ favorites });
  assert.equal(legacy.favoriteOrders.items.length, 1);
  assert.deepEqual(ids(legacy.favorites), ['a', 'b', 'c']);
}));

test('delete selects a remaining order, never removes favorites, and protects the last order', async () => withStorage(async values => {
  await assert.rejects(storage.updateFavoriteOrder({ type: 'delete' }));
  await storage.updateFavoriteOrder({ type: 'create' });
  await storage.saveFavorites([...favorites].reverse());
  const result = await storage.updateFavoriteOrder({ type: 'delete' });
  assert.equal(result.favoriteOrders.activeId, 'default');
  assert.deepEqual(values[keys.FAVORITES], favorites);
  await assert.rejects(storage.updateFavoriteOrder({ type: 'select', id: 'missing' }));
}));

test('queued saves and switches preserve both order snapshots', async () => withStorage(async values => {
  const alternate = await storage.updateFavoriteOrder({ type: 'create', name: '別' });
  await Promise.all([
    storage.saveFavorites([...favorites].reverse()),
    storage.updateFavoriteOrder({ type: 'select', id: 'default' })
  ]);
  assert.deepEqual(ids(values[keys.FAVORITES]), ['a', 'b', 'c']);
  const selected = await storage.updateFavoriteOrder({ type: 'select', id: alternate.favoriteOrders.activeId });
  assert.deepEqual(ids(selected.favorites), ['c', 'b', 'a']);
}));
