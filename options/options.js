(function () {
  'use strict';

  const { constants, storage } = globalThis.TCC || {};
  if (!constants || !storage) return;

  const { DEFAULT_SETTINGS, STORAGE_KEYS, deepMergeSettings, getEmoteImageUrl } = constants;

  let state = {
    settings: DEFAULT_SETTINGS,
    catalog: { groups: {}, updatedAt: 0 },
    favorites: [],
    groupOrder: [],
    collapsedGroups: []
  };

  let activeTab = 'favorites';
  let favSearch = '';
  let browseSearch = '';
  let browseChannelFilter = '';
  let browseOnlyFav = false;
  let undoStack = [];
  let redoStack = [];
  let historyBusy = false;
  let toastTimer = null;
  let previewPicker = null;

  const els = {
    extVersion: document.getElementById('ext-version'),
    btnUndo: document.getElementById('btn-undo'),
    sizeBtns: Array.from(document.querySelectorAll('.size-btn')),
    tabBtns: Array.from(document.querySelectorAll('.tab-btn')),
    panels: {
      favorites: document.getElementById('panel-favorites'),
      channels: document.getElementById('panel-channels'),
      browse: document.getElementById('panel-browse')
    },
    favSearch: document.getElementById('fav-search'),
    favSearchClear: document.getElementById('fav-search-clear'),
    favHintBar: document.getElementById('fav-hint-bar'),
    favGrid: document.getElementById('fav-grid'),
    btnSortFavName: document.getElementById('btn-sort-fav-name'),
    btnSortFavOwner: document.getElementById('btn-sort-fav-owner'),
    btnCustomFavOrder: document.getElementById('btn-custom-fav-order'),
    previewSelection: document.getElementById('preview-selection'),
    optPinCurrentChannel: document.getElementById('opt-pin-current-channel'),
    btnResetChannelOrder: document.getElementById('btn-reset-channel-order'),
    channelList: document.getElementById('channel-list'),
    browseSearch: document.getElementById('browse-search'),
    browseSearchClear: document.getElementById('browse-search-clear'),
    browseChannelFilter: document.getElementById('browse-channel-filter'),
    browseOnlyFav: document.getElementById('browse-only-fav'),
    browseSections: document.getElementById('browse-sections'),
    toast: document.getElementById('toast')
  };

  function showToast(msg) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('show');
    }, 2200);
  }

  function getAvatarColor(name) {
    const palette = ['#9147ff', '#00a8fc', '#e91916', '#00c7ac', '#ff7b00', '#d946ef', '#10b981'];
    let hash = 0;
    const str = String(name || '?');
    for (let i = 0; i < str.length; i++) {
      hash = (hash * 31 + str.charCodeAt(i)) | 0;
    }
    return palette[Math.abs(hash) % palette.length];
  }

  function createEmoteImage(id, altText, className) {
    const img = document.createElement('img');
    img.className = className;
    img.src = getEmoteImageUrl(id, 'dark', '3.0');
    img.alt = altText || '';
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      if (!img.dataset.step) {
        img.dataset.step = '2';
        img.src = getEmoteImageUrl(id, 'dark', '2.0');
      } else if (img.dataset.step === '2') {
        img.dataset.step = '1';
        img.src = getEmoteImageUrl(id, 'dark', '1.0');
      }
    });
    return img;
  }

  function createAvatarElement(group, imgClass, fallbackClass) {
    if (group.type === 'global') {
      const span = document.createElement('span');
      span.className = fallbackClass;
      span.style.background = '#53535f';
      const svgSize = imgClass === 'channel-avatar' ? 24 : 16;
      span.innerHTML = `
        <svg width="${svgSize}" height="${svgSize}" viewBox="0 0 20 20" fill="currentColor">
          <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM4.332 8.027a6.012 6.012 0 011.912-2.706C6.512 5.73 6.974 6 7.5 6A1.5 1.5 0 019 7.5V8a2 2 0 004 0 2 2 0 011.523-1.943A5.977 5.977 0 0116 10c0 .34-.028.675-.083 1H15a2 2 0 00-2 2v2.197A5.973 5.973 0 0110 16v-2a2 2 0 00-2-2 2 2 0 01-2-2 2 2 0 00-1.668-1.973z" clip-rule="evenodd"/>
        </svg>
      `;
      return span;
    }

    const label = String(group.displayName || group.login || '?');
    const makeFallback = () => {
      const fb = document.createElement('span');
      fb.className = fallbackClass;
      fb.style.background = getAvatarColor(label);
      fb.textContent = label.slice(0, 1).toUpperCase();
      return fb;
    };

    if (globalThis.TCC.validation.avatar(group.avatarUrl)) {
      const img = document.createElement('img');
      img.className = imgClass;
      img.referrerPolicy = 'no-referrer';
      img.src = group.avatarUrl;
      img.alt = label;
      img.loading = 'lazy';
      img.addEventListener('error', () => {
        const fb = makeFallback();
        if (img.parentNode) img.parentNode.replaceChild(fb, img);
      });
      return img;
    }

    return makeFallback();
  }

  function historySnapshot(kind, value = state[kind]) {
    return { kind, value: structuredClone(value), sortMode: state.favoriteSortMode || 'custom',
      customOrder: kind === 'favorites' ? structuredClone(state.customFavoriteOrder || null) : null };
  }

  function pushUndo(kind, snapshot) {
    undoStack.push(historySnapshot(kind, snapshot));
    if (undoStack.length > 30) undoStack.shift();
    redoStack = [];
    updateUndoButton();
  }

  function updateUndoButton() {
    if (els.btnUndo) els.btnUndo.disabled = historyBusy || undoStack.length === 0;
  }

  async function stepHistory(redo = false) {
    const from = redo ? redoStack : undoStack;
    const to = redo ? undoStack : redoStack;
    if (historyBusy || !from.length) return;
    historyBusy = true;
    const entry = from.pop();
    const current = historySnapshot(entry.kind);
    to.push(current);
    updateUndoButton();
    try {
      if (entry.kind === 'favorites') {
        state.favorites = await storage.saveFavorites(entry.value, { customOrder: entry.customOrder, sortMode: entry.sortMode });
        state.customFavoriteOrder = entry.customOrder;
        state.favoriteSortMode = entry.sortMode;
      } else {
        await storage.saveGroupOrder(entry.value);
        state.groupOrder = entry.value;
      }
      renderAll();
      showToast(redo ? '1つやり直しました' : '1つ戻しました');
    } catch (error) {
      to.pop(); from.push(entry);
      showToast(error.message);
    } finally {
      historyBusy = false;
      updateUndoButton();
    }
  }

  function performUndo() { return stepHistory(); }
  function performRedo() { return stepHistory(true); }

  function handleHistoryKeyDown(e) {
    if ((!e.ctrlKey && !e.metaKey) || e.altKey || e.key.toLowerCase() !== 'z' || e.isComposing) return;
    const target = document.activeElement;
    if (target?.matches('input, textarea, select') || target?.isContentEditable) return;
    e.preventDefault();
    if (e.shiftKey) performRedo(); else performUndo();
  }

  function maybeAutoScroll(clientY) {
    const margin = 72;
    if (clientY < margin) {
      window.scrollBy(0, -14);
    } else if (clientY > window.innerHeight - margin) {
      window.scrollBy(0, 14);
    }
  }


  // --- Tab 1: Favorites Reorder ---
  async function moveFavorite(fromIdx, toIdx, label, visible = state.favorites) {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= visible.length) return;
    pushUndo('favorites', state.favorites);
    const nextFavs = storage.reorderVisibleFavorites(state.favorites, visible, fromIdx, toIdx);
    state.favorites = nextFavs;
    renderFavoritesTab();
    await storage.saveFavorites(nextFavs, { manualOrder: true });
    showToast(label || 'お気に入りの順番を保存しました');
  }

  async function removeFavorite(id, token) {
    pushUndo('favorites', state.favorites);
    const nextFavs = state.favorites.filter((f) => f.id !== id);
    state.favorites = nextFavs;
    renderAll();
    await storage.saveFavorites(nextFavs);
    showToast(`「${token}」をお気に入りから外しました`);
  }

  function attachFavCardDrag(cardEl, fav, index, visible) {
    cardEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || favSearch.trim() !== '' || visible.length < 2) return;
      if (e.target && e.target.closest && e.target.closest('button')) return;

      const startX = e.clientX;
      const startY = e.clientY;
      let dragging = false;
      let ghost = null;
      let hoveredIdx = index;
      let placeAfter = false;

      function clearIndicators() {
        const cards = els.favGrid.querySelectorAll('.fav-card');
        for (let i = 0; i < cards.length; i++) {
          cards[i].classList.remove('drop-before', 'drop-after');
        }
      }

      function updateTarget(clientX, clientY) {
        clearIndicators();
        const cards = Array.from(els.favGrid.querySelectorAll('.fav-card[data-fav-index]'));
        let bestCard = null;
        let bestDist = Infinity;

        for (let i = 0; i < cards.length; i++) {
          const r = cards[i].getBoundingClientRect();
          if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
            bestCard = cards[i];
            break;
          }
          const d = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2));
          if (d < bestDist) {
            bestDist = d;
            bestCard = cards[i];
          }
        }

        if (!bestCard) return;
        const targetIdx = Number(bestCard.getAttribute('data-fav-index'));
        const rect = bestCard.getBoundingClientRect();
        placeAfter = clientX > rect.left + rect.width / 2;
        hoveredIdx = targetIdx;
        if (targetIdx !== index) {
          bestCard.classList.add(placeAfter ? 'drop-after' : 'drop-before');
        }
      }

      function onMove(ev) {
        if (!dragging) {
          const distance = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (distance < 6) return;
          dragging = true;
          cardEl.classList.add('dragging-source');

          ghost = document.createElement('div');
          ghost.className = 'drag-ghost';
          const img = createEmoteImage(fav.id, fav.token, 'card-img');
          img.style.width = '44px';
          img.style.height = '44px';
          const lbl = document.createElement('span');
          lbl.textContent = fav.token;
          lbl.style.fontWeight = '700';
          ghost.appendChild(img);
          ghost.appendChild(lbl);
          document.body.appendChild(ghost);
        }

        if (ghost) {
          ghost.style.left = `${ev.clientX}px`;
          ghost.style.top = `${ev.clientY}px`;
        }
        maybeAutoScroll(ev.clientY);
        updateTarget(ev.clientX, ev.clientY);
      }

      function cleanup() {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onEnd, true);
        window.removeEventListener('pointercancel', onEnd, true);
        cardEl.classList.remove('dragging-source');
        clearIndicators();
        if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
      }

      function onEnd(ev) {
        cleanup();
        if (!dragging || (ev && ev.type === 'pointercancel')) return;
        let toIdx = hoveredIdx;
        if (placeAfter && toIdx < index) toIdx += 1;
        if (!placeAfter && toIdx > index) toIdx -= 1;
        toIdx = Math.max(0, Math.min(visible.length - 1, toIdx));
        if (toIdx !== index) {
          moveFavorite(index, toIdx, 'お気に入りの順番を保存しました', visible);
        }
      }

      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onEnd, true);
      window.addEventListener('pointercancel', onEnd, true);
    });
  }

  function renderFavoritesTab() {
    if (!els.favGrid) return;
    const mode = state.favoriteSortMode || 'custom';
    for (const [button, value] of [[els.btnSortFavName, 'name'], [els.btnSortFavOwner, 'channel'], [els.btnCustomFavOrder, 'custom']]) {
      button.setAttribute('aria-pressed', String(mode === value));
    }
    const query = favSearch.trim().toLowerCase();
    const usableIds = new Set(storage.visibleFavorites(state.favorites, state.catalog).map(f => f.id));
    const isFiltering = query.length > 0;

    if (els.favHintBar) {
      els.favHintBar.hidden = !isFiltering;
      els.favHintBar.textContent = isFiltering ? '検索を解除すると並べ替えできます。' : '';
    }

    const list = (isFiltering
      ? state.favorites
          .map((fav, originalIndex) => ({ fav, originalIndex }))
          .filter(
            ({ fav }) =>
              fav.token.toLowerCase().includes(query) ||
              String(fav.ownerName || '').toLowerCase().includes(query)
          )
      : state.favorites.map((fav, originalIndex) => ({ fav, originalIndex })))
      .filter(({ fav }) => usableIds.has(fav.id));

    els.favGrid.innerHTML = '';

    if (state.favorites.length === 0) {
      els.favGrid.style.display = 'block';
      const empty = document.createElement('div');
      empty.className = 'empty-box';
      empty.innerHTML = `
        <h3>お気に入りスタンプがまだありません</h3>
        <p style="margin:0;">「スタンプ一覧」タブから追加するか、Twitchチャットのスタンプピッカーでスタンプを右クリックして登録できます。</p>
      `;
      els.favGrid.appendChild(empty);
      return;
    }

    if (list.length === 0) {
      els.favGrid.style.display = 'block';
      const empty = document.createElement('div');
      empty.className = 'empty-box';
      const heading = document.createElement('h3');
      heading.textContent = isFiltering ? `「${favSearch}」に一致するお気に入りがありません`
        : '使用できるお気に入りスタンプがありません';
      empty.appendChild(heading);
      els.favGrid.appendChild(empty);
      return;
    }

    els.favGrid.style.display = '';
    const visible = list.map(({ fav }) => fav);
    for (let i = 0; i < list.length; i++) {
      const { fav, originalIndex } = list[i];
      const card = document.createElement('div');
      card.className = 'fav-card' + (isFiltering ? ' no-drag' : '');
      card.setAttribute('data-fav-index', String(i));

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'card-remove';
      removeBtn.textContent = '×';
      removeBtn.title = 'お気に入りから外す';
      removeBtn.addEventListener('click', () => removeFavorite(fav.id, fav.token));

      const imgWrap = document.createElement('div');
      imgWrap.className = 'card-img-wrap';
      imgWrap.appendChild(createEmoteImage(fav.id, fav.token, 'card-img'));

      const token = document.createElement('div');
      token.className = 'card-token';
      token.textContent = fav.token;
      token.title = fav.token;

      const owner = document.createElement('div');
      owner.className = 'card-owner';
      owner.textContent = fav.ownerName || 'Twitch';
      owner.title = fav.ownerName || 'Twitch';

      card.appendChild(removeBtn);
      card.appendChild(imgWrap);
      card.appendChild(token);
      card.appendChild(owner);

      if (!isFiltering) {
        attachFavCardDrag(card, fav, i, visible);
      }
      els.favGrid.appendChild(card);
    }
  }

  // --- Tab 2: Channel Order Reorder ---
  function retainHiddenChannelOrder(visibleOrder) {
    const all = Array.from(new Set([...state.groupOrder,
      ...storage.computeOrderedGroups(state.catalog.groups, []).map(g => g.groupId)]));
    const visible = new Set(visibleOrder);
    let index = 0;
    return all.map(id => visible.has(id) ? visibleOrder[index++] : id);
  }

  async function moveChannelGroup(orderedGroups, fromIdx, toIdx, label) {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= orderedGroups.length) return;
    pushUndo('groupOrder', state.groupOrder);
    const ids = orderedGroups.map((g) => g.groupId);
    const nextOrder = retainHiddenChannelOrder(storage.reorderList(ids, fromIdx, toIdx));
    state.groupOrder = nextOrder;
    renderChannelsTab();
    renderBrowseTab();
    await storage.saveGroupOrder(nextOrder);
    showToast(label || '配信者の順番を保存しました');
  }

  function attachChannelRowDrag(rowEl, group, index, orderedGroups) {
    rowEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || orderedGroups.length < 2) return;
      if (e.target && e.target.closest && e.target.closest('button')) return;

      const startX = e.clientX;
      const startY = e.clientY;
      let dragging = false;
      let ghost = null;
      let hoveredIdx = index;
      let placeAfter = false;

      function clearIndicators() {
        const rows = els.channelList.querySelectorAll('.channel-row');
        for (let i = 0; i < rows.length; i++) {
          rows[i].classList.remove('drop-before', 'drop-after');
        }
      }

      function updateTarget(clientY) {
        clearIndicators();
        const rows = Array.from(els.channelList.querySelectorAll('.channel-row[data-ch-index]'));
        let bestRow = null;
        let bestDist = Infinity;

        for (let i = 0; i < rows.length; i++) {
          const r = rows[i].getBoundingClientRect();
          if (clientY >= r.top && clientY <= r.bottom) {
            bestRow = rows[i];
            break;
          }
          const d = Math.abs(clientY - (r.top + r.height / 2));
          if (d < bestDist) {
            bestDist = d;
            bestRow = rows[i];
          }
        }

        if (!bestRow) return;
        const targetIdx = Number(bestRow.getAttribute('data-ch-index'));
        const rect = bestRow.getBoundingClientRect();
        placeAfter = clientY > rect.top + rect.height / 2;
        hoveredIdx = targetIdx;
        if (targetIdx !== index) {
          bestRow.classList.add(placeAfter ? 'drop-after' : 'drop-before');
        }
      }

      function onMove(ev) {
        if (!dragging) {
          const distance = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (distance < 6) return;
          dragging = true;
          rowEl.classList.add('dragging-source');

          ghost = document.createElement('div');
          ghost.className = 'drag-ghost';
          ghost.appendChild(createAvatarElement(group, 'browse-sec-avatar', 'browse-sec-fallback'));
          const lbl = document.createElement('span');
          lbl.textContent = group.displayName || group.login;
          lbl.style.fontWeight = '700';
          ghost.appendChild(lbl);
          document.body.appendChild(ghost);
        }

        if (ghost) {
          ghost.style.left = `${ev.clientX}px`;
          ghost.style.top = `${ev.clientY}px`;
        }
        maybeAutoScroll(ev.clientY);
        updateTarget(ev.clientY);
      }

      function cleanup() {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onEnd, true);
        window.removeEventListener('pointercancel', onEnd, true);
        rowEl.classList.remove('dragging-source');
        clearIndicators();
        if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
      }

      function onEnd(ev) {
        cleanup();
        if (!dragging || (ev && ev.type === 'pointercancel')) return;
        let toIdx = hoveredIdx;
        if (placeAfter && toIdx < index) toIdx += 1;
        if (!placeAfter && toIdx > index) toIdx -= 1;
        toIdx = Math.max(0, Math.min(orderedGroups.length - 1, toIdx));
        if (toIdx !== index) {
          moveChannelGroup(
            orderedGroups,
            index,
            toIdx,
            `「${group.displayName}」を #${toIdx + 1} に移動しました`
          );
        }
      }

      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onEnd, true);
      window.addEventListener('pointercancel', onEnd, true);
    });
  }

  function renderChannelsTab() {
    if (!els.channelList) return;
    if (els.optPinCurrentChannel) {
      els.optPinCurrentChannel.checked = state.settings.picker.pinCurrentChannel !== false;
    }

    const ordered = storage.managementGroups(state.catalog, state.groupOrder);
    els.channelList.innerHTML = '';

    if (ordered.length === 0) {
      els.channelList.innerHTML = `
        <div class="empty-box">
          <h3>配信者スタンプがまだ同期されていません</h3>
          <p style="margin:0;">Twitch またはクリエイターダッシュボードのスタンプ欄を開いて「↻」で同期してください。</p>
        </div>
      `;
      return;
    }

    for (let i = 0; i < ordered.length; i++) {
      const g = ordered[i];
      const row = document.createElement('div');
      row.className = 'channel-row';
      row.setAttribute('data-ch-index', String(i));

      const grip = document.createElement('span');
      grip.className = 'channel-grip';
      grip.textContent = '⋮⋮';

      const avatar = createAvatarElement(g, 'channel-avatar', 'channel-avatar-fallback');

      const meta = document.createElement('div');
      meta.className = 'channel-meta';
      const name = document.createElement('div');
      name.className = 'channel-name';
      name.textContent = g.displayName || g.login || g.groupId;
      const sub = document.createElement('div');
      sub.className = 'channel-sub';
      sub.textContent = `${g.emotes.length}個のスタンプ` + (g.login && g.login !== g.displayName ? ` ・ @${g.login}` : '');
      meta.appendChild(name);
      meta.appendChild(sub);

      const previews = document.createElement('div');
      previews.className = 'channel-previews';
      const previewCount = Math.min(10, g.emotes.length);
      for (let p = 0; p < previewCount; p++) {
        previews.appendChild(createEmoteImage(g.emotes[p].id, g.emotes[p].token, 'channel-preview-img'));
      }
      if (g.emotes.length > previewCount) {
        const more = document.createElement('span');
        more.className = 'channel-preview-more';
        more.textContent = `+${g.emotes.length - previewCount}`;
        previews.appendChild(more);
      }

      row.appendChild(grip);
      row.appendChild(avatar);
      row.appendChild(meta);
      row.appendChild(previews);

      attachChannelRowDrag(row, g, i, ordered);
      els.channelList.appendChild(row);
    }
  }

  // --- Tab 3: Browse All Emotes & Add Favorites ---
  async function toggleEmoteFavoriteFromBrowse(emote, ownerName) {
    if (storage.channelOnlyId(emote, state.catalog) || !storage.canUseEmote(emote, {}, state.catalog)) return;
    pushUndo('favorites', state.favorites);
    const prevLen = state.favorites.length;
    const nextFavs = storage.toggleFavorite(state.favorites, emote, ownerName, state.catalog);
    state.favorites = nextFavs;
    renderAll();
    await storage.saveFavorites(nextFavs);
    if (nextFavs.length > prevLen) {
      showToast(`「${emote.token}」をお気に入りに追加しました`);
    } else {
      showToast(`「${emote.token}」をお気に入りから外しました`);
    }
  }

  function renderBrowseTab() {
    if (!els.browseSections) return;
    const ordered = storage.managementGroups(state.catalog, state.groupOrder);
    const favIds = new Set(state.favorites.map((f) => f.id));

    // Sync channel dropdown options
    if (els.browseChannelFilter) {
      const prevVal = browseChannelFilter;
      els.browseChannelFilter.innerHTML = '<option value="">すべてのチャンネル</option>';
      for (let i = 0; i < ordered.length; i++) {
        const opt = document.createElement('option');
        opt.value = ordered[i].groupId;
        opt.textContent = `${ordered[i].displayName} (${ordered[i].emotes.length})`;
        els.browseChannelFilter.appendChild(opt);
      }
      if (ordered.some((g) => g.groupId === prevVal)) {
        els.browseChannelFilter.value = prevVal;
      } else {
        browseChannelFilter = '';
        els.browseChannelFilter.value = '';
      }
    }

    els.browseSections.innerHTML = '';

    if (ordered.length === 0) {
      els.browseSections.innerHTML = `
        <div class="empty-box">
          <h3>スタンプがまだ同期されていません</h3>
          <p style="margin:0;">Twitch またはクリエイターダッシュボードのスタンプ欄を開いて同期するとここに一覧表示されます。</p>
        </div>
      `;
      return;
    }

    const query = browseSearch.trim().toLowerCase();
    let renderedCount = 0;

    for (let i = 0; i < ordered.length; i++) {
      const g = ordered[i];
      if (browseChannelFilter && g.groupId !== browseChannelFilter) continue;

      const groupMatches = query && String(g.displayName || g.login || '').toLowerCase().includes(query);
      const emotes = g.emotes.filter((em) => {
        if (browseOnlyFav && !favIds.has(em.id)) return false;
        if (query && !groupMatches && !em.token.toLowerCase().includes(query)) return false;
        return true;
      });

      if (emotes.length === 0) continue;
      renderedCount++;

      const sec = document.createElement('div');

      const head = document.createElement('div');
      head.className = 'browse-section-head';
      head.appendChild(createAvatarElement(g, 'browse-sec-avatar', 'browse-sec-fallback'));
      const title = document.createElement('span');
      title.className = 'browse-sec-title';
      title.textContent = g.displayName || g.login || g.groupId;
      const count = document.createElement('span');
      count.className = 'browse-sec-count';
      count.textContent = `${emotes.length}個`;
      head.appendChild(title);
      head.appendChild(count);
      sec.appendChild(head);

      const grid = document.createElement('div');
      grid.className = 'browse-grid';

      for (let j = 0; j < emotes.length; j++) {
        const em = emotes[j];
        const isFav = favIds.has(em.id);
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'browse-card' + (isFav ? ' is-fav' : '');
        card.title = isFav ? 'クリックでお気に入りから外す' : 'クリックでお気に入りに追加';

        const badge = document.createElement('span');
        badge.className = 'browse-star-badge';
        badge.textContent = isFav ? '★' : '☆';

        const imgWrap = document.createElement('div');
        imgWrap.className = 'card-img-wrap';
        imgWrap.appendChild(createEmoteImage(em.id, em.token, 'card-img'));

        const token = document.createElement('div');
        token.className = 'card-token';
        token.textContent = em.token;

        card.appendChild(badge);
        card.appendChild(imgWrap);
        card.appendChild(token);
        card.addEventListener('click', () => {
          toggleEmoteFavoriteFromBrowse(
            {
              ...em,
              id: em.id,
              token: em.token,
              groupId: g.groupId,
              assetType: em.assetType
            },
            g.displayName || g.login
          );
        });

        grid.appendChild(card);
      }

      sec.appendChild(grid);
      els.browseSections.appendChild(sec);
    }

    if (renderedCount === 0) {
      els.browseSections.innerHTML = '<div class="empty-box"><h3>条件に一致するスタンプがありません</h3></div>';
    }
  }

  function renderAll() {
    const scrollY = window.scrollY;
    renderFavoritesTab();
    renderChannelsTab();
    renderBrowseTab();
    previewPicker?.updateState(getPreviewState());
    window.scrollTo(window.scrollX, scrollY);
  }

  function switchTab(tabName) {
    const valid = ['favorites', 'channels', 'browse'];
    activeTab = valid.includes(tabName) ? tabName : 'favorites';

    for (let i = 0; i < els.tabBtns.length; i++) {
      const b = els.tabBtns[i];
      const active = b.dataset.tab === activeTab;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
      b.tabIndex = active ? 0 : -1;
    }
    for (const key of Object.keys(els.panels)) {
      if (els.panels[key]) {
        els.panels[key].classList.toggle('active', key === activeTab);
      }
    }
    if (location.hash !== '#' + activeTab) {
      history.replaceState(null, '', '#' + activeTab);
    }
  }

  function bindEvents() {
    for (let i = 0; i < els.tabBtns.length; i++) {
      els.tabBtns[i].addEventListener('click', () => switchTab(els.tabBtns[i].dataset.tab));
      els.tabBtns[i].addEventListener('keydown', (event) => {
        let target;
        if (event.key === 'ArrowRight') target = els.tabBtns[(i + 1) % els.tabBtns.length];
        if (event.key === 'ArrowLeft') target = els.tabBtns[(i + els.tabBtns.length - 1) % els.tabBtns.length];
        if (event.key === 'Home') target = els.tabBtns[0];
        if (event.key === 'End') target = els.tabBtns[els.tabBtns.length - 1];
        if (target) {
          event.preventDefault();
          switchTab(target.dataset.tab);
          target.focus();
        }
      });
    }

    for (let i = 0; i < els.sizeBtns.length; i++) {
      const btn = els.sizeBtns[i];
      btn.addEventListener('click', () => {
        const size = btn.dataset.size || 'large';
        document.body.setAttribute('data-card-size', size);
        for (let j = 0; j < els.sizeBtns.length; j++) {
          els.sizeBtns[j].classList.toggle('active', els.sizeBtns[j] === btn);
        }
      });
    }

    els.btnUndo.addEventListener('click', performUndo);
    document.addEventListener('keydown', handleHistoryKeyDown);

    // Favorites toolbar
    els.favSearch.addEventListener('input', () => {
      favSearch = els.favSearch.value;
      els.favSearchClear.classList.toggle('visible', favSearch.length > 0);
      renderFavoritesTab();
    });
    els.favSearchClear.addEventListener('click', () => {
      favSearch = '';
      els.favSearch.value = '';
      els.favSearchClear.classList.remove('visible');
      renderFavoritesTab();
    });

    els.btnSortFavName.addEventListener('click', async () => {
      if (state.favorites.length < 2) return;
      pushUndo('favorites', state.favorites);
      const sorted = state.favorites
        .slice()
        .sort((a, b) => a.token.localeCompare(b.token, 'ja'));
      state.favorites = sorted;
      state.favoriteSortMode = 'name';
      renderFavoritesTab();
      await storage.saveFavorites(sorted, { sorted: 'name' });
      showToast('お気に入りを名前順に並べ替えました');
    });

    els.btnSortFavOwner.addEventListener('click', async () => {
      if (state.favorites.length < 2) return;
      pushUndo('favorites', state.favorites);
      const sorted = state.favorites
        .slice()
        .sort(
          (a, b) =>
            String(a.ownerName || '').localeCompare(String(b.ownerName || ''), 'ja') ||
            a.token.localeCompare(b.token, 'ja')
        );
      state.favorites = sorted;
      state.favoriteSortMode = 'channel';
      renderFavoritesTab();
      await storage.saveFavorites(sorted, { sorted: 'channel' });
      showToast('お気に入りを配信者順に並べ替えました');
    });

    els.btnCustomFavOrder.addEventListener('click', async () => {
      pushUndo('favorites', state.favorites);
      state.favorites = await storage.restoreCustomFavoriteOrder();
      state.favoriteSortMode = 'custom';
      renderFavoritesTab();
      showToast('カスタム順に切り替えました');
    });

    // Channels toolbar
    els.optPinCurrentChannel.addEventListener('change', async () => {
      const merged = await storage.saveSettings({
        picker: { pinCurrentChannel: els.optPinCurrentChannel.checked }
      });
      state.settings = merged;
      showToast('現在チャンネルの表示設定を更新しました');
    });

    els.btnResetChannelOrder.addEventListener('click', async () => {
      const orderedDefault = storage.managementGroups(state.catalog, []);
      if (orderedDefault.length === 0) return;
      pushUndo('groupOrder', state.groupOrder);
      const nextOrder = retainHiddenChannelOrder(orderedDefault.map((g) => g.groupId));
      state.groupOrder = nextOrder;
      renderChannelsTab();
      renderBrowseTab();
      await storage.saveGroupOrder(nextOrder);
      showToast('配信者の並び順を名前順にリセットしました');
    });

    // Browse toolbar
    els.browseSearch.addEventListener('input', () => {
      browseSearch = els.browseSearch.value;
      els.browseSearchClear.classList.toggle('visible', browseSearch.length > 0);
      renderBrowseTab();
    });
    els.browseSearchClear.addEventListener('click', () => {
      browseSearch = '';
      els.browseSearch.value = '';
      els.browseSearchClear.classList.remove('visible');
      renderBrowseTab();
    });
    els.browseChannelFilter.addEventListener('change', () => {
      browseChannelFilter = els.browseChannelFilter.value;
      renderBrowseTab();
    });
    els.browseOnlyFav.addEventListener('change', () => {
      browseOnlyFav = els.browseOnlyFav.checked;
      renderBrowseTab();
    });

    storage.onChanged((changes) => {
      if (changes[STORAGE_KEYS.SETTINGS]) {
        state.settings = deepMergeSettings(
          DEFAULT_SETTINGS,
          changes[STORAGE_KEYS.SETTINGS].newValue || {}
        );
      }
      if (changes[STORAGE_KEYS.CATALOG]) {
        state.catalog = changes[STORAGE_KEYS.CATALOG].newValue || { groups: {}, updatedAt: 0 };
      }
      if (changes[STORAGE_KEYS.FAVORITES]) {
        state.favorites = Array.isArray(changes[STORAGE_KEYS.FAVORITES].newValue)
          ? changes[STORAGE_KEYS.FAVORITES].newValue
          : [];
      }
      if (changes[STORAGE_KEYS.FAVORITE_CUSTOM_ORDER]) {
        state.customFavoriteOrder = changes[STORAGE_KEYS.FAVORITE_CUSTOM_ORDER].newValue;
      }
      if (changes[STORAGE_KEYS.FAVORITE_SORT_MODE]) {
        state.favoriteSortMode = changes[STORAGE_KEYS.FAVORITE_SORT_MODE].newValue || 'custom';
      }
      if (changes[STORAGE_KEYS.GROUP_ORDER]) {
        state.groupOrder = Array.isArray(changes[STORAGE_KEYS.GROUP_ORDER].newValue)
          ? changes[STORAGE_KEYS.GROUP_ORDER].newValue
          : [];
      }
      renderAll();
    });
  }

  function renderVersion() {
    const ver =
      typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest
        ? chrome.runtime.getManifest().version
        : '';
    if (els.extVersion && ver) {
      els.extVersion.textContent = ` · v${ver}`;
    }
  }

  function getPreviewState() {
    const groups = Object.fromEntries(storage.managementGroups(state.catalog, state.groupOrder).map(g => [g.groupId, g]));
    return { ...state, catalog: { ...state.catalog, groups },
      settings: { ...state.settings, enabled: true, picker: { ...state.settings.picker, enabled: true } } };
  }

  function initPreview() {
    previewPicker = globalThis.TCC.createEmotePickerManager({
      constants, storage, preview: true,
      onInsertEmote: async emote => {
        const image = createEmoteImage(emote.id, emote.token, 'preview-emote');
        const label = document.createElement('span');
        label.textContent = emote.token;
        els.previewSelection.replaceChildren(image, label);
        els.previewSelection.hidden = false;
        return { ok: true };
      },
      onFavoritesChange: async (favorites, options) => {
        pushUndo('favorites', state.favorites);
        state.favorites = await storage.saveFavorites(favorites, options);
        renderAll();
      },
      onGroupOrderChange: async order => {
        pushUndo('groupOrder', state.groupOrder);
        state.groupOrder = await storage.saveGroupOrder(retainHiddenChannelOrder(order));
        renderAll();
      },
      onCollapsedChange: async groups => { state.collapsedGroups = await storage.saveCollapsedGroups(groups); },
      onSizeCommit: async size => { state.settings = await storage.saveSettings({ picker: size }); }
    });
    previewPicker.init(getPreviewState());
  }

  async function init() {
    renderVersion();
    const initialTab = location.hash ? location.hash.replace(/^#/, '') : 'favorites';
    switchTab(initialTab);
    bindEvents();
    state = await storage.loadAll();
    initPreview();
    renderAll();
  }

  init();
})();
