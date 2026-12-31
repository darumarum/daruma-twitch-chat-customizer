(function (root) {
  'use strict';

  const DROP_TYPE = 'user_drop_reward_reminder_notification';
  const LIST_HASH = '5d333ee2d2c7746cb9551f4829e31ac3218ca19c63539169acbfeabea14f3fe3';

  function isDrop(node) {
    return Boolean(node && node.type === DROP_TYPE);
  }

  function timestamp(value) {
    if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)) value = Number(value);
    if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function countDrops(nodes, summary) {
    const seen = timestamp(summary.lastSeenAt);
    const read = timestamp(summary.viewerUnreadSummary?.lastReadAllAt);
    let unseen = 0;
    let unread = 0;
    for (const node of nodes) {
      if (!isDrop(node) || node.isMobileOnly === true) continue;
      // Unknown timestamps must never clear an unrelated notification badge.
      if (seen && timestamp(node.createdAt) > seen) unseen++;
      if (node.isRead === false && (!read || timestamp(node.createdAt) > read)) unread++;
    }
    return { unseen, unread };
  }

  function subtract(value, count) {
    return Number.isFinite(value) ? Math.max(0, value - count) : value;
  }

  function filterSocketSummary(summary, counts) {
    const viewer = summary?.summaries_by_display_type?.VIEWER;
    if (!viewer) return false;
    let changed = false;
    for (const [key, aggregate, counter] of [['unseen_summary', 'unseen_view_count', 'unseen'], ['unread_summary', 'viewer_unread_count', 'unread']]) {
      const section = viewer[key];
      const drops = counts?.[counter] || 0;
      if (!section) continue;
      if (!drops) continue;
      // Inventory destinations also contain badge awards. Subtract only the
      // exact native Drops type counted in the read-only notification list.
      const byDestination = section.count_by_md;
      if (Number.isFinite(byDestination?.['destination:DropsInventory'])) {
        byDestination['destination:DropsInventory'] = subtract(byDestination['destination:DropsInventory'], drops);
      }
      section.count = subtract(section.count, drops);
      summary[aggregate] = subtract(summary[aggregate], drops);
      changed = true;
    }
    return changed;
  }

  function parseSocketMessage(text) {
    if (typeof text !== 'string' || !text.includes('pubsub')) return null;
    try {
      const envelope = JSON.parse(text);
      const notification = envelope.notification;
      if (envelope.type !== 'notification' || notification?.type !== 'pubsub') return null;
      const encoded = typeof notification.pubsub === 'string';
      const payload = encoded ? JSON.parse(notification.pubsub) : notification.pubsub;
      return payload && typeof payload === 'object' ? { envelope, notification, encoded, payload } : null;
    } catch (_) { return null; }
  }

  function filterSocketMessage(text, counts) {
    if (typeof text !== 'string' || !text.includes('pubsub')) return text;
    try {
      const parsed = parseSocketMessage(text);
      if (!parsed) return text;
      const { envelope, notification, encoded, payload } = parsed;
      // Drop only a single, positively identified notification event.
      if (isDrop(payload.data?.notification) || isDrop(payload.data)) return null;
      if (payload.type !== 'update-summary' || !filterSocketSummary(payload.data?.summary, counts)) return text;
      notification.pubsub = encoded ? JSON.stringify(payload) : payload;
      return JSON.stringify(envelope);
    } catch (_) {
      return text;
    }
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { isDrop, countDrops, filterSocketSummary, filterSocketMessage };
    return;
  }
  if (root.location.hostname !== 'www.twitch.tv' || root.top !== root || root.__TCC_DROPS_INSTALLED__) return;
  root.__TCC_DROPS_INSTALLED__ = true;

  let enabled = true;
  let cachedScan = null;
  let requestContext = null;
  const nativeFetch = root.fetch;
  const NativeSocket = root.WebSocket;

  // Preserve native pagination and actions; only hide confirmed Drops rows.
  function updateRows() {
    if (!document.documentElement) return;
    document.documentElement.classList.toggle('tcc-hide-drops-notifications', enabled);
    for (const row of document.querySelectorAll('[data-test-selector="persistent-notification"]')) {
      const link = row.querySelector('a[data-test-selector="persistent-notification__click"]');
      const href = link?.getAttribute('href')?.split('?')[0];
      const drops = (href === '/inventory' || href === '/drops/inventory') && /\bDrops\b/i.test(link.textContent || '');
      row.toggleAttribute('data-tcc-drops-notification', drops);
    }
  }

  root.addEventListener('message', event => {
    if (event.source !== root || event.data?.channel !== 'TCC_BRIDGE_V1' || event.data.type !== 'DROPS_NOTIFICATION_SETTINGS') return;
    enabled = event.data.enabled !== false;
    if (!enabled) cachedScan = null;
    updateRows();
  });
  const observer = new MutationObserver(records => {
    if (records.some(record => Array.from(record.addedNodes).some(node => node.nodeType === 1 &&
      (node.matches?.('[data-test-selector="persistent-notification"]') ||
       node.closest?.('[data-test-selector="persistent-notification"]') ||
       node.querySelector?.('[data-test-selector="persistent-notification"]'))))) updateRows();
  });
  observer.observe(document, { subtree: true, childList: true });
  document.addEventListener('DOMContentLoaded', updateRows, { once: true });
  updateRows();

  async function scanDrops(summary, input, init) {
    const key = JSON.stringify([summary.lastSeenAt, summary.unseenCount, summary.viewerUnreadSummary]);
    if (cachedScan?.key === key && Date.now() - cachedScan.at < 30000) return cachedScan.promise;
    const promise = (async () => {
      const nodes = new Map();
      const cursors = new Set();
      let cursor = '';
      const deadline = Date.now() + 3500;
      const cutoffs = [timestamp(summary.lastSeenAt), timestamp(summary.viewerUnreadSummary?.lastReadAllAt)].filter(Boolean);
      const cutoff = cutoffs.length === 2 ? Math.min(...cutoffs) : 0;
      // Read-only requests. No notification is deleted or marked read/viewed.
      for (let page = 0; page < 20; page++) {
        if (Date.now() >= deadline) break;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), Math.min(2500, deadline - Date.now()));
        let data;
        try {
          const headers = new Headers(typeof input === 'object' ? input.headers : undefined);
          new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
          const response = await nativeFetch.call(root, 'https://gql.twitch.tv/gql', {
            method: 'POST', headers, signal: controller.signal,
            body: JSON.stringify({
              operationName: 'OnsiteNotifications_ListNotifications',
              variables: { shouldLoadLastBroadcast: false, limit: 100, cursor, language: document.documentElement?.lang || 'en', displayType: 'VIEWER' },
              extensions: { persistedQuery: { version: 1, sha256Hash: LIST_HASH } }
            })
          });
          if (!response.ok) break;
          data = await response.json();
        } catch (_) { break; }
        finally { clearTimeout(timeout); }
        const connection = data?.data?.currentUser?.notifications;
        if (!Array.isArray(connection?.edges)) break;
        for (const edge of connection.edges) if (edge.node?.id) nodes.set(edge.node.id, edge.node);
        const last = connection.edges.at(-1);
        if (!connection.pageInfo?.hasNextPage || !last?.cursor || cursors.has(last.cursor) ||
            (cutoff && timestamp(last.node?.createdAt) && timestamp(last.node.createdAt) <= cutoff)) break;
        cursors.add(last.cursor);
        cursor = last.cursor;
      }
      return countDrops(nodes.values(), summary);
    })();
    cachedScan = { key, at: Date.now(), promise };
    return promise;
  }

  if (typeof nativeFetch === 'function') {
    root.fetch = function (input, init) {
      const result = nativeFetch.apply(this, arguments);
      const url = typeof input === 'string' ? input : input?.url || '';
      // Do not delay chat, emotes, campaigns or any other GQL operations.
      if (!enabled || !url.includes('gql.twitch.tv/gql') || !/OnsiteNotifications_Summary/.test(init?.body || '')) return result;
      requestContext = { input, init };
      return result.then(async response => {
        if (!enabled || !response.ok) return response;
        try {
          const body = await response.clone().json();
          let changed = false;
          for (const item of Array.isArray(body) ? body : [body]) {
            const summary = item?.data?.currentUser?.notifications?.summary;
            if (!summary || (!summary.unseenCount && !summary.viewerUnreadSummary?.unreadCount)) continue;
            const counts = await scanDrops(summary, input, init);
            if (!enabled) return response;
            if (counts.unseen) { summary.unseenCount = subtract(summary.unseenCount, counts.unseen); changed = true; }
            if (counts.unread && summary.viewerUnreadSummary) {
              summary.viewerUnreadSummary.unreadCount = subtract(summary.viewerUnreadSummary.unreadCount, counts.unread);
              changed = true;
            }
          }
          if (!changed) return response;
          const headers = new Headers(response.headers);
          headers.delete('content-length');
          headers.delete('content-encoding');
          return new Response(JSON.stringify(body), { status: response.status, statusText: response.statusText, headers });
        } catch (_) { return response; }
      });
    };
  }

  if (typeof NativeSocket === 'function') {
    root.WebSocket = class extends NativeSocket {
      constructor(...args) {
        super(...args);
        const replacements = new WeakSet();
        let summaryQueue = Promise.resolve();
        const deliver = (text, original) => {
          if (text === null) return;
          const replacement = new MessageEvent('message', { data: text, origin: original.origin, lastEventId: original.lastEventId });
          replacements.add(replacement);
          this.dispatchEvent(replacement);
        };
        this.addEventListener('message', event => {
          if (!enabled || replacements.has(event)) return;
          const payload = parseSocketMessage(event.data)?.payload;
          const summary = payload?.type === 'update-summary' && payload.data?.summary;
          if (summary && requestContext) {
            event.stopImmediatePropagation();
            summaryQueue = summaryQueue.then(async () => {
              const viewer = summary.summaries_by_display_type?.VIEWER;
              const nativeSummary = { lastSeenAt: summary.last_seen_at, unseenCount: summary.unseen_view_count,
                viewerUnreadSummary: { unreadCount: summary.viewer_unread_count,
                  lastReadAllAt: viewer?.unread_summary?.last_read_all } };
              const counts = await scanDrops(nativeSummary, requestContext.input, requestContext.init);
              console.debug('[TCC] Drops notification counts', counts.unseen, counts.unread);
              deliver(enabled ? filterSocketMessage(event.data, counts) : event.data, event);
            }).catch(() => deliver(event.data, event));
            return;
          }
          const text = filterSocketMessage(event.data);
          if (text === event.data) return;
          event.stopImmediatePropagation();
          deliver(text, event);
        });
      }
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
