const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { isDrop, countDrops, filterSocketMessage } = require('../content/drops-notifications');
const source = fs.readFileSync(require.resolve('../content/drops-notifications'), 'utf8');
const DROP = 'user_drop_reward_reminder_notification';
const old = '2026-12-01T00:00:00Z';
const now = '2026-12-31T00:00:00Z';
const summary = () => ({ unseenCount: 2, lastSeenAt: '2026-12-30T00:00:00Z',
  viewerUnreadSummary: { unreadCount: 3, lastReadAllAt: old }, creatorUnreadSummary: { unreadCount: 4 } });
const node = (id, type = DROP, createdAt = now, isRead = false) => ({ id, type, createdAt, isRead });
const envelope = payload => JSON.stringify({ type: 'notification', notification: { type: 'pubsub', pubsub: JSON.stringify(payload) } });

test('Drops identification uses the native type, never words in other messages', () => {
  assert.equal(isDrop(node('1')), true);
  assert.equal(isDrop({ type: 'subscription', body: 'Drops' }), false);
  assert.equal(isDrop({ type: 'future_notification' }), false);
  assert.equal(isDrop(null), false);
  assert.deepEqual(countDrops([node('1'), node('2', 'subscription'), node('3', DROP, old), node('4', DROP, now, true), node('5', 'badge_granted')], summary()),
    { unseen: 2, unread: 1 });
  assert.equal(countDrops([node('1')], { lastSeenAt: null }).unseen, 0);
  assert.deepEqual(countDrops([{ ...node('mobile'), isMobileOnly: true }], summary()), { unseen: 0, unread: 0 });
  assert.equal(countDrops([node('1')], { lastSeenAt: String(Date.parse(old) / 1000) }).unseen, 1);
});

test('live counters remove only Drops destinations while retaining other notification categories', () => {
  const section = (drops, other) => ({ count: drops + other, count_by_md: {
    'destination:DropsInventory': drops, 'destination:ChannelPage': other } });
  const original = { unseen_view_count: 4, viewer_unread_count: 8, creator_unread_count: 5,
    summaries_by_display_type: { VIEWER: { unseen_summary: section(3, 1), unread_summary: section(6, 2) },
      CREATOR: { unread_summary: section(0, 5) } } };
  const text = envelope({ type: 'update-summary', data: { summary: original } });
  const filtered = JSON.parse(JSON.parse(filterSocketMessage(text, { unseen: 3, unread: 6 })).notification.pubsub).data.summary;
  assert.equal(filtered.unseen_view_count, 1);
  assert.equal(filtered.viewer_unread_count, 2);
  assert.equal(filtered.creator_unread_count, 5);
  assert.equal(filtered.summaries_by_display_type.VIEWER.unseen_summary.count, 1);
  assert.equal(filtered.summaries_by_display_type.VIEWER.unread_summary.count_by_md['destination:ChannelPage'], 2);
  assert.deepEqual(filtered.summaries_by_display_type.CREATOR, original.summaries_by_display_type.CREATOR);
  const dropsOnly = JSON.parse(JSON.parse(filterSocketMessage(envelope({ type: 'update-summary', data: { summary: {
    unseen_view_count: 1, summaries_by_display_type: { VIEWER: { unseen_summary: section(1, 0) } }
  } } }), { unseen: 1, unread: 0 })).notification.pubsub);
  assert.equal(dropsOnly.data.summary.unseen_view_count, 0);
});

test('only confirmed single Drops events are suppressed; unknown, mixed and non-notification events survive', () => {
  assert.equal(filterSocketMessage(envelope({ type: 'add-notification', data: { notification: node('1') } })), null);
  for (const text of ['PING', '{bad json', envelope({ type: 'add-notification', data: { notification: node('2', 'subscription') } }),
    envelope({ type: 'add-notification', data: { notifications: [node('1'), node('2', 'subscription')] } }),
    envelope({ type: 'update-summary', data: { summary: { unseen_view_count: 3 } } })]) {
    assert.equal(filterSocketMessage(text), text);
  }
});

test('badge notifications sharing the Drops inventory destination retain their counts', () => {
  const text = envelope({ type: 'update-summary', data: { summary: { unseen_view_count: 2, viewer_unread_count: 2,
    summaries_by_display_type: { VIEWER: {
      unseen_summary: { count: 2, count_by_md: { 'destination:DropsInventory': 2 } },
      unread_summary: { count: 2, count_by_md: { 'destination:DropsInventory': 2 } }
    } } } } });
  const filtered = JSON.parse(JSON.parse(filterSocketMessage(text, { unseen: 1, unread: 1 })).notification.pubsub).data.summary;
  assert.equal(filtered.unseen_view_count, 1);
  assert.equal(filtered.viewer_unread_count, 1);
  assert.equal(filtered.summaries_by_display_type.VIEWER.unseen_summary.count_by_md['destination:DropsInventory'], 1);
});

function install(fetch, hostname = 'www.twitch.tv') {
  const listeners = new Map();
  const classes = new Set();
  const rows = [];
  const document = { documentElement: { lang: 'ja', classList: { toggle(k, on) { if (on) classes.add(k); else classes.delete(k); } } },
    querySelectorAll: () => rows, addEventListener() {} };
  const root = { location: { hostname }, fetch, WebSocket: class extends EventTarget {},
    addEventListener: (name, fn) => listeners.set(name, fn) };
  root.top = root;
  vm.runInNewContext(source, { window: root, document, MutationObserver: class { observe() {} },
    Headers, Response, AbortController, MessageEvent, setTimeout, clearTimeout });
  return { root, rows, classes, settings(enabled) { listeners.get('message')({ source: root,
    data: { channel: 'TCC_BRIDGE_V1', type: 'DROPS_NOTIFICATION_SETTINGS', enabled } }); } };
}

test('startup badge correction pages read-only notifications, deduplicates IDs and preserves batched emote data', async () => {
  const operations = [];
  const payload = [{ data: { currentUser: { notifications: { summary: summary() } } } },
    { data: { user: { emotes: [{ id: 'emote', name: 'Drops' }] } } }];
  const original = new Response(JSON.stringify(payload));
  let pages = 0;
  const app = install(async (_input, init) => {
    const operation = JSON.parse(init.body);
    operations.push(operation);
    if (Array.isArray(operation)) return original;
    pages++;
    assert.equal(operation.operationName, 'OnsiteNotifications_ListNotifications');
    assert.equal(operation.variables.displayType, 'VIEWER');
    assert.equal(operation.variables.cursor, pages === 1 ? '' : 'next');
    const edges = pages === 1
      ? [{ cursor: 'drop', node: node('1') }, { cursor: 'next', node: node('2', 'subscription') }]
      : [{ cursor: 'duplicate', node: node('1') }, { cursor: 'last', node: node('3', DROP, '2026-12-20T00:00:00Z') }];
    return new Response(JSON.stringify({ data: { currentUser: { notifications: { edges, pageInfo: { hasNextPage: pages === 1 } } } } }));
  });
  const result = await app.root.fetch('https://gql.twitch.tv/gql', { method: 'POST',
    headers: { 'Client-Id': 'test-client' }, body: JSON.stringify([{ operationName: 'OnsiteNotifications_Summary' }, { operationName: 'Emotes' }]) });
  const transformed = await result.clone().json();
  assert.equal(transformed[0].data.currentUser.notifications.summary.unseenCount, 1);
  assert.equal(transformed[0].data.currentUser.notifications.summary.viewerUnreadSummary.unreadCount, 1);
  assert.deepEqual(transformed[0].data.currentUser.notifications.summary.creatorUnreadSummary, { unreadCount: 4 });
  assert.deepEqual(transformed[1], payload[1]);
  assert.equal(JSON.parse(await result.text())[0].data.currentUser.notifications.summary.unseenCount, 1);
  assert.deepEqual(await original.json(), payload);
  assert.equal(operations.length, 3);
});

test('request errors and disabled mode retain native data; unrelated requests never trigger scanning', async () => {
  const original = new Response(JSON.stringify({ data: { currentUser: { notifications: { summary: summary() } } } }));
  let calls = 0;
  const app = install(async (_url, init) => {
    calls++;
    if (JSON.parse(init.body).operationName === 'OnsiteNotifications_ListNotifications') throw new Error('network error');
    return original;
  });
  const init = { body: JSON.stringify({ operationName: 'OnsiteNotifications_Summary' }) };
  assert.equal(await app.root.fetch('https://gql.twitch.tv/gql', init), original);
  assert.equal(calls, 2);
  app.settings(false);
  assert.equal(await app.root.fetch('https://gql.twitch.tv/gql', init), original);
  assert.equal(calls, 3);
  assert.equal(app.classes.has('tcc-hide-drops-notifications'), false);
  await app.root.fetch('https://gql.twitch.tv/gql', { body: JSON.stringify({ operationName: 'Emotes' }) });
  assert.equal(calls, 4);
});

test('Stream Manager is untouched and native notification pagination is retained', () => {
  const fetch = () => {};
  assert.equal(install(fetch, 'dashboard.twitch.tv').root.fetch, fetch);
  const app = install(fetch);
  const marked = [];
  for (const [href, text] of [['/inventory', 'Dropsを受け取りましょう'], ['/channel', 'Drops配信のお知らせ'], ['/inventory', '別のアイテム']]) {
    app.rows.push({ querySelector: () => ({ getAttribute: () => href, textContent: text }),
      toggleAttribute: (_name, yes) => marked.push(yes) });
  }
  app.settings(true);
  assert.deepEqual(marked, [true, false, false]);
});

test('WebSocket wrapper delivers corrected messages once and leaves other events alone', () => {
  const app = install(() => {});
  const socket = new app.root.WebSocket();
  const received = [];
  socket.addEventListener('message', event => received.push(event.data));
  socket.dispatchEvent(new MessageEvent('message', { data: envelope({ type: 'add-notification', data: node('1') }) }));
  socket.dispatchEvent(new MessageEvent('message', { data: 'PING' }));
  assert.deepEqual(received, ['PING']);
  app.settings(false);
  const drop = envelope({ type: 'add-notification', data: node('1') });
  socket.dispatchEvent(new MessageEvent('message', { data: drop }));
  assert.deepEqual(received, ['PING', drop]);
});

test('live summary delivery uses exact notification types and preserves badge counts', async () => {
  const app = install(async (_url, init) => {
    const operation = JSON.parse(init.body);
    if (operation.operationName === 'OnsiteNotifications_ListNotifications') return new Response(JSON.stringify({
      data: { currentUser: { notifications: { edges: [
        { cursor: 'drop', node: node('drop') }, { cursor: 'badge', node: node('badge', 'badge_granted') }
      ], pageInfo: { hasNextPage: false } } } }
    }));
    return new Response(JSON.stringify({ data: { currentUser: { notifications: { summary: summary() } } } }));
  });
  await app.root.fetch('https://gql.twitch.tv/gql', { body: JSON.stringify({ operationName: 'OnsiteNotifications_Summary' }) });
  const socket = new app.root.WebSocket();
  const received = new Promise(resolve => socket.addEventListener('message', event => resolve(event.data), { once: true }));
  socket.dispatchEvent(new MessageEvent('message', { data: envelope({ type: 'update-summary', data: { summary: {
    unseen_view_count: 2, last_seen_at: '2026-12-30T00:00:00Z', viewer_unread_count: 2,
    summaries_by_display_type: { VIEWER: {
      unseen_summary: { count: 2, count_by_md: { 'destination:DropsInventory': 2 } },
      unread_summary: { count: 2, last_read_all: old, count_by_md: { 'destination:DropsInventory': 2 } }
    } } } } }) }));
  const filtered = JSON.parse(JSON.parse(await received).notification.pubsub).data.summary;
  assert.equal(filtered.unseen_view_count, 1);
  assert.equal(filtered.viewer_unread_count, 1);
  assert.equal(filtered.summaries_by_display_type.VIEWER.unread_summary.count_by_md['destination:DropsInventory'], 1);
});
