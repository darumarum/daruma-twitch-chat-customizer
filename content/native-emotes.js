// Only forward emote fields from Twitch's own responses.
(() => {
  const original = window.fetch;
  const channel = 'TCC_BRIDGE_V1';
  const pending = new Map();
  let ready = false;
  const pick = (obj, keys) => Object.fromEntries(keys.filter(k =>
    ['string', 'number', 'boolean'].includes(typeof obj?.[k])).map(k => [k, obj[k]]));
  const profile = o => pick(o, ['id','login','displayName','profileImageURL']);
  const flags = ['id','isUnlocked','isLocked','isAvailable','isEnabled','isAccessible','isUsable','locked'];
  function sets(list) {
    return list.filter(s => Array.isArray(s?.emotes)).map(s => ({
      ...pick(s, flags),
      ...(s.owner !== undefined ? { owner: s.owner ? profile(s.owner) : null } : {}),
      emotes: s.emotes.filter(Boolean).map(e => pick(e, [...flags,'token','assetType','setID']))
    }));
  }
  function publish(path, key, data, complete = false) {
    const msg = {channel, type:'GQL_RESPONSE', path, payload:{data}, completeViewerSnapshot:complete};
    if (ready) window.postMessage(msg, location.origin);
    else pending.set(key, msg);
  }
  function consume(item, path) {
    if (path !== location.pathname || item?.errors?.length || !item?.data) return;
    const {currentUser, channel:ch, user} = item.data;
    function full(list) {
      return list.length > 0 && list.every(s => Array.isArray(s?.emotes) &&
        s.emotes.every(e => e?.id && e.token)) && list.some(s => s.emotes.length);
    }
    for (const owner of [ch,user]) {
      if (!owner?.id) continue;
      const info = profile(owner);
      for (const key of ['localEmoteSets','followerEmoteSets']) {
        if (Array.isArray(owner[key])) info[key] = sets(owner[key]);
      }
      const list = owner.self?.availableEmoteSets;
      if (Array.isArray(list)) info.self = { availableEmoteSets: sets(list) };
      if (info.self || info.localEmoteSets || info.followerEmoteSets || info.login) {
        publish(path, info.self ? 'viewer' : info.localEmoteSets || info.followerEmoteSets ? 'local' : 'profile',
          {channel:info}, !!info.self && full(list));
      }
    }
    for (const key of ['availableEmotesForChannel','emoteSets']) {
      const list = currentUser?.[key];
      if (Array.isArray(list)) publish(path, key, {currentUser:{[key]:sets(list)}},
        key === 'availableEmotesForChannel' && full(list));
    }
  }
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.channel !== channel || event.data.type !== 'EMOTES_READY') return;
    ready = true;
    for (const msg of pending.values()) if (msg.path === location.pathname) window.postMessage(msg, location.origin);
    pending.clear();
  });
  window.fetch = function(input, init) {
    const result = original.apply(this, arguments);
    const url = typeof input === 'string' ? input : input?.url;
    if (/^https:\/\/gql\.twitch\.tv\/gql(?:[?#]|$)/.test(url) &&
        typeof init?.body === 'string' && /emote|chatroom|chatuser/i.test(init.body)) {
      const path = location.pathname;
      result.then(async response => {
        if (!response.ok) return;
        const body = await response.clone().json();
        for (const item of Array.isArray(body) ? body : [body]) consume(item, path);
      }).catch(() => {});
    }
    return result;
  };
})();
