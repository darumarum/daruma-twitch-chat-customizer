(() => {
  const selector = '[data-a-target="emote-picker"], .emote-picker';
  let active;
  async function run(click, scan) {
    const button = document.querySelector('[data-a-target="emote-picker-button"]');
    if (!button || button.disabled) return { ok:false };
    const expanded = () => button.getAttribute('aria-expanded') === 'true';
    const panel = () => document.querySelector(selector);
    const own = !panel() && !expanded();
    const previous = document.activeElement;
    const path = location.pathname;
    const html = document.documentElement;
    let touched = false;
    const interrupt = () => { touched = true; };
    try {
      if (own) {
        html.classList.add('tcc-reading-emotes');
        document.addEventListener('pointerdown', interrupt, true);
        document.addEventListener('keydown', interrupt, true);
        click(button);
      }
      let last = 0;
      for (let i = 0; i < 50; i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        if (touched || !button.isConnected || path !== location.pathname) break;
        const count = panel()?.querySelectorAll('img[src*="jtvnw.net/emoticons"]').length || 0;
        if (count && last === count) return { ok: !!(await scan()) };
        last = count;
      }
      return { ok:false };
    } finally {
      if (own) {
        document.removeEventListener('pointerdown', interrupt, true);
        document.removeEventListener('keydown', interrupt, true);
        try {
          if (button.isConnected && (expanded() || panel())) click(button);
        } finally {
          html.classList.remove('tcc-reading-emotes');
          if (!touched && previous?.isConnected && previous !== document.body) previous.focus({preventScroll:true});
        }
      }
    }
  }
  globalThis.TCC.syncNativeEmotes = (click, scan) => {
    if (!active) active = run(click, scan).catch(() => ({ok:false})).finally(() => { active = null; });
    return active;
  };
})();
