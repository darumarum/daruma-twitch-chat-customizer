(() => {
  'use strict';
  const curve = TCC.autoChatWidth;
  const { STORAGE_KEYS, deepMergeSettings } = TCC.constants;
  const key = STORAGE_KEYS.SETTINGS;
  const el = id => document.getElementById(id);
  const divider = el('divider');
  const save = el('save');
  const status = el('status');
  const local = globalThis.chrome?.storage?.local;
  const cm = n => n.toFixed(1) + ' cm';
  let points = [], zoom = 1, density, windowCm, px, drag, lastDisplay;
  let writing = false;

  let selected = null;
  function graph() {
    TCC.drawWidthChart(el('chart'), { points, windowCm, chatCm:px / density, selected, density, zoom }, select);
  }
  function select(point) {
    selected = point;
    el('edit').hidden = !point;
    el('selection').textContent = point
      ? cm(point.windowCm) + ' → ' + cm(point.chatCm)
      : '保存した点を選んで編集';
    graph();
  }
  el('edit').onclick = async () => {
    const point = selected;
    el('edit').disabled = true;
    try {
      const fits = await TCC.restoreWidth(point.windowCm, () => ({
        viewport: innerWidth, density:curve.density(screen, devicePixelRatio, zoom), zoom
      }));
      detect();
      if (fits && points.includes(point)) {
        show(point.chatCm * density);
        status.textContent = '境界を動かして更新';
      } else {
        status.textContent = 'この画面では幅を再現できません';
      }
    } catch {
      status.textContent = '窓幅を変更できませんでした';
    } finally {
      el('edit').disabled = false;
    }
  };

  function show(requested) {
    px = curve.clamp(innerWidth, requested);
    document.body.style.setProperty('--chat', px + 'px');
    el('chatSize').textContent = cm(px / density);
    graph();
    divider.setAttribute('aria-valuemin', '240');
    divider.setAttribute('aria-valuemax', curve.clamp(innerWidth, 800));
    divider.setAttribute('aria-valuenow', px);
    divider.setAttribute('aria-valuetext', cm(px / density));
  }

  function layout() {
    density = curve.density(screen, devicePixelRatio, zoom);
    windowCm = innerWidth / density;
    el('windowSize').textContent = cm(windowCm);
    if (selected && !points.includes(selected)) select(null);
    show(curve.resolve(innerWidth, screen, devicePixelRatio, zoom, points));
    save.textContent = points.some(p => curve.nearby(p, windowCm)) ? '保存した幅を更新' : 'この幅を保存';
    save.disabled = writing || innerWidth < 560;
    status.textContent = innerWidth < 560 ? '窓を広げてください' : '';
    const list = el('points');
    list.replaceChildren();
    if (!points.length) list.textContent = '標準の自動幅を使用中';
    for (const point of points) {
      const chip = document.createElement('div');
      chip.classList.toggle('near', curve.nearby(point, windowCm));
      const choose = document.createElement('button');
      choose.textContent = cm(point.windowCm) + ' → ' + cm(point.chatCm);
      choose.onclick = () => select(point);
      chip.append(choose);
      const remove = document.createElement('button');
      remove.textContent = '×';
      remove.setAttribute('aria-label', cm(point.windowCm) + ' の基準点を削除');
      remove.onclick = () => update(items => items.filter(p => p.windowCm !== point.windowCm), '削除しました');
      chip.append(remove);
      list.append(chip);
    }
  }

  async function update(change, message) {
    if (writing) return;
    writing = save.disabled = true;
    try {
      const settings = (await local.get(key))[key] || {};
      const next = change(curve.normalize(settings.width?.autoPoints));
      await local.set({ [key]: deepMergeSettings(settings, { width: { autoPoints: next } }) });
      points = next;
      writing = false;
      layout();
      status.textContent = message;
      el('points').querySelector('.near')?.scrollIntoView({ block:'nearest', inline:'nearest' });
    } catch {
      writing = false;
      save.disabled = innerWidth < 560;
      status.textContent = '保存できませんでした';
    }
  }

  save.onclick = () => {
    const w = windowCm, c = px / density;
    update(items => curve.upsert(items, w, c), '保存しました');
  };
  divider.onpointerdown = e => {
    if (e.button !== 0 || drag) return;
    divider.setPointerCapture(e.pointerId);
    drag = { x:e.clientX, px, id:e.pointerId };
    document.body.classList.add('drag');
    status.textContent = '';
  };
  divider.onpointermove = e => {
    if (drag?.id === e.pointerId) show(drag.px + drag.x - e.clientX);
  };
  divider.onlostpointercapture = () => {
    drag = null;
    document.body.classList.remove('drag');
  };
  divider.ondblclick = layout;
  divider.onkeydown = e => {
    if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    status.textContent = '';
    show(px + (e.key === 'ArrowLeft' ? 1 : -1) * (e.shiftKey ? 10 : 1));
  };

  // A monitor change can leave the viewport dimensions unchanged.
  function detect() {
    const id = [innerWidth, screen.width, screen.height, devicePixelRatio].join('/');
    if (lastDisplay === id) return;
    lastDisplay = id;
    layout();
    globalThis.chrome?.tabs?.getZoom().then(value => {
      if (id === lastDisplay && value > 0 && zoom !== value) {
        zoom = value;
        layout();
      }
    }).catch(() => {});
  }
  async function init() {
    if (local) {
      const data = await local.get(key);
      el('modeHint').hidden = data[key]?.width?.chatWidthUnit === 'auto';
      points = curve.normalize(data[key]?.width?.autoPoints);
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes[key] || writing) return;
        el('modeHint').hidden = changes[key].newValue?.width?.chatWidthUnit === 'auto';
        const next = curve.normalize(changes[key].newValue?.width?.autoPoints);
        if (JSON.stringify(next) === JSON.stringify(points)) return;
        points = next;
        layout();
      });
    }
    detect();
    window.addEventListener('resize', detect);
    setInterval(detect, 400);
  }
  init().catch(() => { status.textContent = '設定を読み込めませんでした'; });
})();
