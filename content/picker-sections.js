(function (root) {
  const signatures = new WeakMap();
  function sections(area) {
    const existing = new Map(Array.from(area.children, el => [el.dataset.sectionId, el]));
    const next = [];
    return {
      reuse(id, data) {
        const old = existing.get(String(id));
        const key = JSON.stringify(data);
        if (old && signatures.get(old) === key) {
          next.push(old);
          return true;
        }
        next.push({ key });
        return false;
      },
      append(el) {
        signatures.set(el, next.at(-1).key);
        next[next.length - 1] = el;
      },
      commit(extra) {
        if (extra) next.push(extra);
        const keep = new Set(next);
        for (const child of Array.from(area.children)) if (!keep.has(child)) child.remove();
        next.forEach((child, i) => {
          if (area.children[i] !== child) area.insertBefore(child, area.children[i] || null);
        });
      }
    };
  }
  if (typeof module !== 'undefined') module.exports = sections;
  else (root.TCC ||= {}).pickerSections = sections;
})(globalThis);
