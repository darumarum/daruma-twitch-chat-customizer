(function (root, factory) {
  const constants =
    (root.TCC && root.TCC.constants) ||
    (typeof require !== 'undefined' ? require('./constants.js') : null);
  const emoteParser =
    (root.TCC && root.TCC.emoteParser) ||
    (typeof require !== 'undefined' ? require('./emote-parser.js') : null);

  const api = factory(constants, emoteParser);
  root.TCC = root.TCC || {};
  root.TCC.storage = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (constants, emoteParser) {
  'use strict';

  const { STORAGE_KEYS, DEFAULT_SETTINGS, deepMergeSettings } = constants;

  function channelOnlyId(emote, catalog) {
    if (catalog?.globallyUsableEmoteIds?.includes(emote?.id) &&
        catalog?.allowedEmoteIds?.includes(emote?.id)) return '';
    return String(emote?.channelOnlyId || catalog?.channelOnlyEmotes?.[emote?.id] || '');
  }

  function filterFavorites(favorites, catalog) {
    return (Array.isArray(favorites) ? favorites : []).filter(emote => emote?.globallyUsable === true || !channelOnlyId(emote, catalog));
  }

  function canUseEmote(emote, currentChannel, catalog) {
    const restrictedTo = channelOnlyId(emote, catalog);
    if (Array.isArray(catalog?.allowedEmoteIds) && !catalog.allowedEmoteIds.includes(emote?.id)) return false;
    return !restrictedTo || restrictedTo === String(currentChannel?.id || '');
  }

  function visibleFavorites(favorites, catalog, currentChannel = {}) {
    return filterFavorites(favorites, catalog).filter(emote => canUseEmote(emote, currentChannel, catalog));
  }

  function reorderVisibleFavorites(favorites, visible, fromIndex, toIndex) {
    const ids = new Set(visible.map(emote => emote.id));
    const reordered = reorderList(favorites.filter(emote => ids.has(emote.id)), fromIndex, toIndex);
    let index = 0;
    return favorites.map(emote => ids.has(emote.id) ? reordered[index++] : emote);
  }

  function toggleFavorite(favorites, emote, ownerName, catalog) {
    const list = Array.isArray(favorites) ? favorites.slice() : [];
    if (!emote || !emote.id) return list;

    const existingIdx = list.findIndex((f) => f && f.id === emote.id);
    if (existingIdx !== -1) {
      list.splice(existingIdx, 1);
      return list;
    }

    if (channelOnlyId(emote, catalog) || !canUseEmote(emote, {}, catalog)) return list;

    list.push({
      id: String(emote.id),
      token: String(emote.token || ''),
      groupId: String(emote.groupId || 'global'),
      ownerName: String(ownerName || emote.ownerName || 'グローバル'),
      assetType: emote.assetType === 'ANIMATED' ? 'ANIMATED' : 'STATIC',
      ...(catalog?.globallyUsableEmoteIds?.includes(emote.id) ? { globallyUsable: true } : {})
    });
    return list;
  }

  function reorderList(list, fromIndex, toIndex) {
    const arr = Array.isArray(list) ? list.slice() : [];
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= arr.length ||
      toIndex >= arr.length
    ) {
      return arr;
    }
    const [moved] = arr.splice(fromIndex, 1);
    arr.splice(toIndex, 0, moved);
    return arr;
  }

  function findCurrentChannelGroupId(groupsMap, currentChannel) {
    if (!groupsMap || typeof groupsMap !== 'object' || !currentChannel) return null;
    const targetId = currentChannel.id != null ? String(currentChannel.id).trim() : '';
    const targetLogin =
      typeof currentChannel.login === 'string' ? currentChannel.login.trim().toLowerCase() : '';

    if (!targetId && !targetLogin) return null;

    if (targetId) {
      const direct = groupsMap[`channel:${targetId}`];
      if (direct && Array.isArray(direct.emotes) && direct.emotes.length > 0) {
        return direct.groupId || `channel:${targetId}`;
      }
      for (const gid of Object.keys(groupsMap)) {
        const g = groupsMap[gid];
        if (
          g &&
          g.type === 'channel' &&
          Array.isArray(g.emotes) &&
          g.emotes.length > 0 &&
          String(g.ownerId || '') === targetId
        ) {
          return gid;
        }
      }
    }

    if (targetLogin) {
      for (const gid of Object.keys(groupsMap)) {
        const g = groupsMap[gid];
        if (
          g &&
          g.type === 'channel' &&
          Array.isArray(g.emotes) &&
          g.emotes.length > 0 &&
          ((g.login && g.login.toLowerCase() === targetLogin) || gid === `channel_login:${targetLogin}`)
        ) {
          return gid;
        }
      }
    }

    return null;
  }

  function computeOrderedGroups(groupsMap, groupOrder, options = {}) {
    if (!groupsMap || typeof groupsMap !== 'object') return [];
    const validGroups = new Map();
    for (const gid of Object.keys(groupsMap)) {
      const g = groupsMap[gid];
      if (g && Array.isArray(g.emotes) && g.emotes.length > 0) {
        const emotes = options.currentChannel
          ? g.emotes.filter(emote => canUseEmote(emote, options.currentChannel, options.catalog))
          : g.emotes;
        if (emotes.length) validGroups.set(gid, { ...g, emotes });
      }
    }

    const ordered = [];
    const used = new Set();
    const orderList = Array.isArray(groupOrder) ? groupOrder : [];

    for (let i = 0; i < orderList.length; i++) {
      const gid = orderList[i];
      if (validGroups.has(gid) && !used.has(gid)) {
        ordered.push(validGroups.get(gid));
        used.add(gid);
      }
    }

    // Remaining groups not yet in groupOrder: channels sorted by displayName, then global last
    const remainingChannels = [];
    let remainingGlobal = null;

    for (const [gid, group] of validGroups.entries()) {
      if (used.has(gid)) continue;
      if (gid === 'global' || group.type === 'global') {
        remainingGlobal = group;
      } else {
        remainingChannels.push(group);
      }
    }

    remainingChannels.sort((a, b) =>
      String(a.displayName || a.login || a.groupId).localeCompare(
        String(b.displayName || b.login || b.groupId),
        'ja'
      )
    );

    ordered.push(...remainingChannels);
    if (remainingGlobal) {
      ordered.push(remainingGlobal);
    }

    if (options && options.pinCurrentChannel && options.currentChannel) {
      const pinnedId = findCurrentChannelGroupId(groupsMap, options.currentChannel);
      if (pinnedId) {
        const idx = ordered.findIndex((g) => g.groupId === pinnedId);
        if (idx > 0) {
          const [pinnedGroup] = ordered.splice(idx, 1);
          ordered.unshift(pinnedGroup);
        }
      }
    }

    return ordered;
  }

  function reorderGroupsWithPinned(
    visibleOrderedIds,
    savedGroupOrder,
    pinnedGroupId,
    fromVisibleIndex,
    toVisibleIndex
  ) {
    const visible = Array.isArray(visibleOrderedIds) ? visibleOrderedIds.slice() : [];
    const saved = Array.isArray(savedGroupOrder) ? savedGroupOrder.slice() : [];

    if (!pinnedGroupId || visible[0] !== pinnedGroupId) {
      return reorderList(visible, fromVisibleIndex, toVisibleIndex);
    }

    if (fromVisibleIndex <= 0 || fromVisibleIndex >= visible.length) {
      const base = [];
      const seen = new Set();
      for (let i = 0; i < saved.length; i++) {
        if (visible.includes(saved[i]) && !seen.has(saved[i])) {
          base.push(saved[i]);
          seen.add(saved[i]);
        }
      }
      for (let i = 0; i < visible.length; i++) {
        if (!seen.has(visible[i])) {
          base.push(visible[i]);
          seen.add(visible[i]);
        }
      }
      return base;
    }

    const clampedTo = Math.max(1, Math.min(visible.length - 1, toVisibleIndex));
    const nonPinned = visible.slice(1);
    const reorderedNonPinned = reorderList(nonPinned, fromVisibleIndex - 1, clampedTo - 1);

    const origIdx = saved.indexOf(pinnedGroupId);
    if (origIdx !== -1) {
      const insertIdx = Math.min(origIdx, reorderedNonPinned.length);
      reorderedNonPinned.splice(insertIdx, 0, pinnedGroupId);
    } else if (
      reorderedNonPinned.length > 0 &&
      reorderedNonPinned[reorderedNonPinned.length - 1] === 'global'
    ) {
      reorderedNonPinned.splice(reorderedNonPinned.length - 1, 0, pinnedGroupId);
    } else {
      reorderedNonPinned.push(pinnedGroupId);
    }

    return reorderedNonPinned;
  }

  function findMissingAvatarOwnerIds(catalog) {
    const groups = (catalog && catalog.groups) || {};
    const ids = [];
    for (const gid of Object.keys(groups)) {
      const g = groups[gid];
      if (g && g.type === 'channel' && g.ownerId && !g.avatarUrl) {
        ids.push(String(g.ownerId));
      }
    }
    return Array.from(new Set(ids));
  }

  function migrateIdList(list, migratedGroupIds) {
    if (!Array.isArray(list) || !migratedGroupIds) return list;
    const result = [];
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const mapped = migratedGroupIds[list[i]] || list[i];
      if (!seen.has(mapped)) {
        seen.add(mapped);
        result.push(mapped);
      }
    }
    return result;
  }

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  function storageGet(keys) {
    if (!hasChromeStorage()) return Promise.resolve({});
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (res) => resolve(res || {}));
    });
  }

  function storageSet(items) {
    if (!hasChromeStorage()) return Promise.resolve();
    return new Promise((resolve) => {
      chrome.storage.local.set(items, () => resolve());
    });
  }

  function normalizeFavoriteOrders(raw, favorites = []) {
    const items = [];
    for (const item of Array.isArray(raw?.items) ? raw.items : []) {
      if (!item || typeof item.id !== 'string' || !item.id || items.some(p => p.id === item.id)) continue;
      items.push({ id: item.id, name: String(item.name || '並び順').slice(0, 40),
        order: Array.from(new Set((Array.isArray(item.order) ? item.order : []).filter(id => typeof id === 'string'))) });
    }
    if (!items.length) items.push({ id: 'default', name: '標準', order: [] });
    const activeId = items.some(p => p.id === raw?.activeId) ? raw.activeId : items[0].id;
    // The existing favorites key remains the active order used by all pickers.
    items.find(p => p.id === activeId).order = favorites.map(f => f.id);
    return { activeId, items };
  }

  function applyFavoriteOrder(favorites, order) {
    const byId = new Map(favorites.map(f => [f.id, f]));
    const result = [];
    for (const id of order) {
      if (byId.has(id)) { result.push(byId.get(id)); byId.delete(id); }
    }
    // Newly added favorites are shared by every order and appended when missing.
    return result.concat(Array.from(byId.values()));
  }

  async function loadAll() {
    const raw = await storageGet([
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.CATALOG,
      STORAGE_KEYS.FAVORITES,
      STORAGE_KEYS.FAVORITE_ORDERS,
      STORAGE_KEYS.GROUP_ORDER,
      STORAGE_KEYS.COLLAPSED_GROUPS
    ]);

    return {
      settings: deepMergeSettings(DEFAULT_SETTINGS, raw[STORAGE_KEYS.SETTINGS] || {}),
      catalog: raw[STORAGE_KEYS.CATALOG] || { groups: {}, updatedAt: 0 },
      favorites: filterFavorites(raw[STORAGE_KEYS.FAVORITES], raw[STORAGE_KEYS.CATALOG]),
      favoriteOrders: normalizeFavoriteOrders(raw[STORAGE_KEYS.FAVORITE_ORDERS],
        filterFavorites(raw[STORAGE_KEYS.FAVORITES], raw[STORAGE_KEYS.CATALOG])),
      groupOrder: Array.isArray(raw[STORAGE_KEYS.GROUP_ORDER]) ? raw[STORAGE_KEYS.GROUP_ORDER] : [],
      collapsedGroups: Array.isArray(raw[STORAGE_KEYS.COLLAPSED_GROUPS])
        ? raw[STORAGE_KEYS.COLLAPSED_GROUPS]
        : []
    };
  }

  async function saveSettings(partialSettings) {
    const raw = await storageGet([STORAGE_KEYS.SETTINGS]);
    const current = deepMergeSettings(DEFAULT_SETTINGS, raw[STORAGE_KEYS.SETTINGS] || {});
    const merged = deepMergeSettings(current, partialSettings || {});
    await storageSet({ [STORAGE_KEYS.SETTINGS]: merged });
    return merged;
  }

  // Serialize catalog merges inside the same execution context to avoid read-modify-write races
  let mergeQueue = Promise.resolve();

  function mergeAndSaveCatalog(extracted, options = {}) {
    const task = mergeQueue.then(async () => {
      const raw = await storageGet([
        STORAGE_KEYS.CATALOG,
        STORAGE_KEYS.GROUP_ORDER,
        STORAGE_KEYS.FAVORITES,
        STORAGE_KEYS.COLLAPSED_GROUPS
      ]);

      const existingCatalog = raw[STORAGE_KEYS.CATALOG] || { groups: {}, updatedAt: 0 };
      const { catalog: nextCatalog, migratedGroupIds } = emoteParser.mergeEmoteCatalog(
        existingCatalog,
        extracted,
        options
      );

      const updates = { [STORAGE_KEYS.CATALOG]: nextCatalog };
      const migratedKeys = Object.keys(migratedGroupIds || {});

      if (migratedKeys.length > 0) {
        if (Array.isArray(raw[STORAGE_KEYS.GROUP_ORDER])) {
          updates[STORAGE_KEYS.GROUP_ORDER] = migrateIdList(raw[STORAGE_KEYS.GROUP_ORDER], migratedGroupIds);
        }
        if (Array.isArray(raw[STORAGE_KEYS.COLLAPSED_GROUPS])) {
          updates[STORAGE_KEYS.COLLAPSED_GROUPS] = migrateIdList(
            raw[STORAGE_KEYS.COLLAPSED_GROUPS],
            migratedGroupIds
          );
        }
        if (Array.isArray(raw[STORAGE_KEYS.FAVORITES])) {
          updates[STORAGE_KEYS.FAVORITES] = raw[STORAGE_KEYS.FAVORITES].map((fav) => {
            if (fav && fav.groupId && migratedGroupIds[fav.groupId]) {
              return { ...fav, groupId: migratedGroupIds[fav.groupId] };
            }
            return fav;
          });
        }
      }

      const favorites = updates[STORAGE_KEYS.FAVORITES] || raw[STORAGE_KEYS.FAVORITES];
      const usableFavorites = filterFavorites(favorites, nextCatalog);
      if (Array.isArray(favorites) && usableFavorites.length !== favorites.length) {
        updates[STORAGE_KEYS.FAVORITES] = usableFavorites;
      }
      await storageSet(updates);
      return nextCatalog;
    });

    mergeQueue = task.catch(() => {});
    return task;
  }

  let favoriteQueue = Promise.resolve();
  function queueFavoriteUpdate(task) {
    const result = favoriteQueue.then(task);
    favoriteQueue = result.catch(() => {});
    return result;
  }

  function saveFavorites(favorites) {
    return queueFavoriteUpdate(async () => {
      const raw = await storageGet([STORAGE_KEYS.CATALOG, STORAGE_KEYS.FAVORITE_ORDERS]);
      const safeList = filterFavorites(favorites, raw[STORAGE_KEYS.CATALOG]);
      const orders = normalizeFavoriteOrders(raw[STORAGE_KEYS.FAVORITE_ORDERS], safeList);
      await storageSet({ [STORAGE_KEYS.FAVORITES]: safeList, [STORAGE_KEYS.FAVORITE_ORDERS]: orders });
      return safeList;
    });
  }

  function updateFavoriteOrder(action) {
    return queueFavoriteUpdate(async () => {
      const raw = await storageGet([STORAGE_KEYS.CATALOG, STORAGE_KEYS.FAVORITES, STORAGE_KEYS.FAVORITE_ORDERS]);
      let favorites = filterFavorites(raw[STORAGE_KEYS.FAVORITES], raw[STORAGE_KEYS.CATALOG]);
      const orders = normalizeFavoriteOrders(raw[STORAGE_KEYS.FAVORITE_ORDERS], favorites);
      const active = orders.items.find(p => p.id === orders.activeId);
      const name = String(action.name || '').trim().slice(0, 40);
      if (action.type === 'create') {
        const id = `order-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        const baseName = name && name !== active.name ? name : `${active.name} コピー`;
        let nextName = baseName;
        let suffix = 2;
        while (orders.items.some(p => p.name === nextName)) nextName = `${baseName} ${suffix++}`;
        orders.items.push({ id, name: nextName, order: favorites.map(f => f.id) });
        orders.activeId = id;
      } else if (action.type === 'select') {
        if (!orders.items.some(p => p.id === action.id)) throw new Error('並び順が見つかりません。');
        orders.activeId = action.id;
      } else if (action.type === 'rename') {
        if (!name) throw new Error('並び順の名前を入力してください。');
        active.name = name;
      } else if (action.type === 'delete') {
        if (orders.items.length === 1) throw new Error('最後の並び順は削除できません。');
        orders.items = orders.items.filter(p => p.id !== orders.activeId);
        orders.activeId = orders.items[0].id;
      } else throw new Error('無効な並び順操作です。');
      const selected = orders.items.find(p => p.id === orders.activeId);
      favorites = applyFavoriteOrder(favorites, selected.order);
      selected.order = favorites.map(f => f.id);
      await storageSet({ [STORAGE_KEYS.FAVORITES]: favorites, [STORAGE_KEYS.FAVORITE_ORDERS]: orders });
      return { favorites, favoriteOrders: orders };
    });
  }

  async function saveGroupOrder(groupOrder) {
    const safeList = Array.isArray(groupOrder) ? groupOrder : [];
    await storageSet({ [STORAGE_KEYS.GROUP_ORDER]: safeList });
    return safeList;
  }

  async function saveCollapsedGroups(collapsedGroups) {
    const safeList = Array.isArray(collapsedGroups) ? collapsedGroups : [];
    await storageSet({ [STORAGE_KEYS.COLLAPSED_GROUPS]: safeList });
    return safeList;
  }

  async function clearCatalog() {
    const empty = { groups: {}, updatedAt: 0 };
    await storageSet({ [STORAGE_KEYS.CATALOG]: empty });
    return empty;
  }

  async function exportData() {
    const state = await loadAll();
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: state.settings,
      favorites: state.favorites,
      favoriteOrders: state.favoriteOrders,
      groupOrder: state.groupOrder,
      collapsedGroups: state.collapsedGroups,
      catalog: state.catalog
    };
  }

  async function importData(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('無効なJSONデータです。');
    }
    const updates = {};
    if (data.settings && typeof data.settings === 'object') {
      updates[STORAGE_KEYS.SETTINGS] = deepMergeSettings(DEFAULT_SETTINGS, data.settings);
    }
    if (Array.isArray(data.favorites)) {
      updates[STORAGE_KEYS.FAVORITES] = data.favorites;
      updates[STORAGE_KEYS.FAVORITE_ORDERS] = normalizeFavoriteOrders(data.favoriteOrders, data.favorites);
    }
    if (Array.isArray(data.groupOrder)) {
      updates[STORAGE_KEYS.GROUP_ORDER] = data.groupOrder;
    }
    if (Array.isArray(data.collapsedGroups)) {
      updates[STORAGE_KEYS.COLLAPSED_GROUPS] = data.collapsedGroups;
    }
    if (data.catalog && typeof data.catalog === 'object' && data.catalog.groups) {
      updates[STORAGE_KEYS.CATALOG] = data.catalog;
    }
    if (Object.keys(updates).length === 0) {
      throw new Error('バックアップデータが見つかりません。');
    }
    await storageSet(updates);
    return loadAll();
  }

  function onChanged(callback) {
    if (!hasChromeStorage() || !chrome.storage.onChanged) return () => {};
    const handler = (changes, areaName) => {
      if (areaName !== 'local') return;
      callback(changes);
    };
    chrome.storage.onChanged.addListener(handler);
    return () => chrome.storage.onChanged.removeListener(handler);
  }

  return {
    channelOnlyId,
    normalizeFavoriteOrders,
    applyFavoriteOrder,
    updateFavoriteOrder,
    filterFavorites,
    visibleFavorites,
    reorderVisibleFavorites,
    canUseEmote,
    toggleFavorite,
    reorderList,
    findCurrentChannelGroupId,
    computeOrderedGroups,
    reorderGroupsWithPinned,
    findMissingAvatarOwnerIds,
    loadAll,
    saveSettings,
    mergeAndSaveCatalog,
    saveFavorites,
    saveGroupOrder,
    saveCollapsedGroups,
    clearCatalog,
    exportData,
    importData,
    onChanged
  };
});
