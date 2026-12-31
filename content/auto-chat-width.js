(function (root) {
  'use strict';

  // Approximate active panel dimensions in cm. The two QHD displays
  // differ by 1 cm, so use their midpoint. No display identifiers needed.
  const panels = new Map([
    ['3840x2160', [70, 39]],
    ['2560x1440', [59.5, 33.5]],
    ['1920x1080', [59, 33]]
  ]);

  function density(screen, ratio, zoom) {
    const scale = ratio / zoom;
    const w = Math.round(screen.width * scale);
    const h = Math.round(screen.height * scale);
    // Chrome rounds screen dimensions to whole CSS pixels.
    const panel = [...panels].find(([size]) => {
      const [long, short] = size.split('x').map(Number);
      return Math.abs(Math.max(w, h) - long) <= 2 && Math.abs(Math.min(w, h) - short) <= 2;
    })?.[1];
    return panel ? w / panel[Number(h > w)] / ratio : 96 / 2.54 / zoom;
  }

  function normalize(points) {
    if (!Array.isArray(points)) return [];
    return points.filter(p => Number.isFinite(p?.windowCm) && p.windowCm > 0 &&
      Number.isFinite(p.chatCm) && p.chatCm > 0 && p.chatCm < p.windowCm)
      .sort((a, b) => a.windowCm - b.windowCm);
  }

  function nearby(point, cm) {
    return Math.abs(point.windowCm - cm) <= 0.5;
  }

  function upsert(points, windowCm, chatCm) {
    const nearest = points.filter(p => nearby(p, windowCm))
      .sort((a, b) => Math.abs(a.windowCm - windowCm) - Math.abs(b.windowCm - windowCm))[0];
    return normalize([...points.filter(p => p !== nearest), { windowCm, chatCm }]);
  }

  function clamp(viewport, px) {
    return Math.min(Math.max(240, viewport - 320), 800, Math.max(240, Math.round(px)));
  }

  function smooth(t) {
    return t * t * (3 - 2 * t);
  }

  function resolve(viewport, screen, ratio, zoom, points) {
    const pxPerCm = density(screen, ratio, zoom);
    const cm = viewport / pxPerCm;
    const base = Math.max(300, -10.2 * Math.expm1(-Math.pow(cm / 27, 1.6)) * pxPerCm);
    const sorted = normalize(points);
    if (!sorted.length) return clamp(viewport, base);

    // Blend in physical units between samples. Fade the outermost samples
    // into the original curve so a small-window edit leaves large screens alone.
    const i = sorted.findIndex(p => p.windowCm >= cm);
    if (i > 0) {
      const a = sorted[i - 1], b = sorted[i];
      const t = smooth((cm - a.windowCm) / (b.windowCm - a.windowCm));
      return clamp(viewport, (a.chatCm + t * (b.chatCm - a.chatCm)) * pxPerCm);
    }
    const edge = sorted[i === 0 ? 0 : sorted.length - 1];
    const weight = smooth(Math.max(0, 1 - Math.abs(cm - edge.windowCm) / 16));
    return clamp(viewport, base + weight * (edge.chatCm * pxPerCm - base));
  }

  function create(win, readZoom, refresh) {
    let zoom = 1;
    let displayKey = '';
    let override = null;
    let generation = 0;
    function width(points) {
      const { innerWidth, screen, devicePixelRatio: ratio } = win;
      const key = [screen.width, screen.height, ratio].join('/');
      if (key !== displayKey) {
        displayKey = key;
        override = null;
        const request = ++generation;
        Promise.resolve().then(readZoom).then(value => {
          if (request !== generation || !Number.isFinite(value) || value <= 0 || value === zoom) return;
          zoom = value;
          refresh();
        }).catch(() => {});
      }
      if (override?.viewport !== innerWidth) override = null;
      return override?.px ?? resolve(innerWidth, screen, ratio, zoom, points);
    }
    return {
      width,
      set(px) { override = { viewport: win.innerWidth, px }; },
      reset() { override = null; displayKey = ''; generation++; }
    };
  }

  const api = { create, resolve, density, clamp, normalize, nearby, upsert };
  if (typeof module !== 'undefined') module.exports = api;
  else Object.assign(root.TCC ||= {}, { autoChatWidth: api, createAutoChatWidth: create });
})(globalThis);
