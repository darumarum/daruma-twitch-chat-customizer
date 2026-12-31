(() => {
  // Chrome window bounds use device-independent pixels, innerWidth uses CSS pixels.
  async function restoreWidth(targetCm, measure, windows = chrome.windows) {
    const current = await windows.getCurrent();
    if (current.type !== 'popup') return false;
    const wait = () => new Promise(resolve => setTimeout(resolve, 140));
    if (current.state !== 'normal') {
      await windows.update(current.id, { state: 'normal' });
      await wait();
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const { density, zoom, viewport } = measure();
      const delta = Math.round((targetCm * density - viewport) * zoom);
      if (Math.abs(delta) <= 1) return true;
      const win = await windows.get(current.id);
      const width = Math.min(screen.availWidth, Math.max(300, win.width + delta));
      const left = Math.max(screen.availLeft, Math.min(win.left, screen.availLeft + screen.availWidth - width));
      if (win.width === width) break;
      await windows.update(current.id, { width, left });
      await wait();
    }
    const { viewport, density } = measure();
    return Math.abs(viewport / density - targetCm) < 0.1;
  }
  TCC.restoreWidth = restoreWidth;
})();
