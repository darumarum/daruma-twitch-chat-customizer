(() => {
  const curve = TCC.autoChatWidth;
  function draw(container, { points, windowCm, chatCm, selected, density, zoom }, select) {
    const right = Math.ceil(Math.max(50, windowCm, ...points.map(p => p.windowCm)) / 10) * 10;
    const top = Math.ceil(Math.max(13, curve.clamp(innerWidth,800) / density, chatCm, ...points.map(p => p.chatCm)) + 1);
    const x = cm => cm / right * 100;
    const y = cm => 100 - cm / top * 100;
    const marker = container.querySelector('.current');
    marker.style.left = x(windowCm) + '%';
    marker.style.top = y(chatCm) + '%';
    const key = JSON.stringify([points, selected, density, zoom, right, top]);
    if (container.drawKey === key) return;
    container.drawKey = key;
    const start = 560 / density;
    const path = [];
    for (let i = 0; i <= 180; i++) {
      const w = start + (right - start) * i / 180;
      const h = curve.resolve(w * density, screen, devicePixelRatio, zoom, points) / density;
      path.push((i ? 'L' : 'M') + x(w) + ' ' + y(h));
    }
    container.querySelector('path').setAttribute('d', path.join(' '));
    container.querySelector('.y').textContent = 'チャット ' + top + ' cm';
    container.querySelector('.x').textContent = '窓幅 ' + right + ' cm';
    container.querySelector('.dots').replaceChildren(...points.map(p => {
      const dot = document.createElement('button');
      dot.style.left = x(p.windowCm) + '%';
      dot.style.top = y(p.chatCm) + '%';
      dot.title = p.windowCm.toFixed(1) + ' cm → ' + p.chatCm.toFixed(1) + ' cm';
      dot.setAttribute('aria-label', dot.title);
      dot.setAttribute('aria-pressed', String(p === selected));
      dot.onclick = () => select(p);
      return dot;
    }));
  }
  TCC.drawWidthChart = draw;
})();
