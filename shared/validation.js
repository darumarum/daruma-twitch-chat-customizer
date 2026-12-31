((root) => {
  'use strict';
  const constants = root.TCC?.constants || require('./constants.js');
  const maxBytes = 8 * 1024 * 1024;
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v) &&
    Object.getPrototypeOf(v) === Object.prototype;
  const text = (v, limit = 256) => typeof v === 'string' && v.length <= limit && !/[\x00-\x1f\x7f]/.test(v);
  const id = v => text(v,128) && /^[\w-]+$/.test(v) && !Object.hasOwn(Object.prototype,v) && v !== 'prototype';
  const token = v => text(v,128) && v.length && !/\s/.test(v) && !v.startsWith('/');
  const list = (a, n, check) => Array.isArray(a) && a.length <= n && a.every(v => check(v));
  const only = (o, keys) => record(o) && Object.keys(o).every(k => keys.includes(k));
  const optional = (v, check) => v === undefined || check(v);
  function avatar(url) {
    if (!text(url,2048) || !/^https:\/\/(?:static-cdn|static|images)\.jtvnw\.net\//.test(url)) return false;
    try {
      const u = new URL(url);
      return !u.username && !u.password && !u.port && !url.includes('\\');
    } catch { return false; }
  }

  // Validate before recursive parsing. Never traverse arbitrary objects as emote data.
  function catalogMessage(message) {
    const data = message.payload?.data;
    if (!only(message.payload,['data']) || !only(data,['channel','currentUser']) ||
        Boolean(data.channel) === Boolean(data.currentUser)) return false;
    const profile = ['id','login','displayName','profileImageURL'];
    const flags = ['isUnlocked','isLocked','isAvailable','isEnabled','isAccessible','isUsable','locked'];
    const hasFlags = o => flags.every(k => o[k] === undefined || typeof o[k] === 'boolean');
    const profileOK = o => record(o) && optional(o.id,id) && optional(o.login,v=>text(v,64)) &&
      optional(o.displayName,text) && optional(o.profileImageURL,v=>!v || avatar(v));
    let count = 0;
    function validSet(s) {
      if (!only(s,['id','owner','emotes',...flags]) || !optional(s.id,id) || !hasFlags(s) ||
          (s.owner != null && (!only(s.owner,profile) || !profileOK(s.owner)))) return false;
      return list(s.emotes,10000,e=> ++count <= 20000 &&
        only(e,['id','token','assetType','setID',...flags]) && id(e.id) && token(e.token) &&
        optional(e.assetType,v=>text(v,32)) && optional(e.setID,id) && hasFlags(e));
    }
    const sets = a => list(a,2000,validSet);
    const ch = data.channel, user = data.currentUser;
    if (ch) {
      if (!only(ch,[...profile,'self','localEmoteSets','followerEmoteSets']) || !id(ch.id) || !profileOK(ch) ||
          !optional(ch.localEmoteSets,sets) || !optional(ch.followerEmoteSets,sets) ||
          (ch.self !== undefined && (!only(ch.self,['availableEmoteSets']) || !sets(ch.self.availableEmoteSets)))) return false;
    } else if (!only(user,['availableEmotesForChannel','emoteSets']) || Object.keys(user).length !== 1 ||
               !sets(user.availableEmotesForChannel ?? user.emoteSets)) return false;
    const viewer = ch?.self?.availableEmoteSets || user?.availableEmotesForChannel;
    return message.completeViewerSnapshot === false ||
      (message.completeViewerSnapshot === true && !!viewer?.some(s=>s.emotes.length));
  }

  function validSettings(value, defaults) {
    if (!record(value)) return false;
    const limits = {chatWidthPx:[240,800],chatWidthPct:[12,50],pickerWidthPx:[320,1200],
      pickerWidthPct:[1,85],pickerHeightPx:[360,850],widthPx:[280,900],widthPct:[15,75],heightPx:[300,850]};
    return Object.entries(value).every(([key,v])=>{
      // Unknown legacy settings are ignored when building the import.
      if (!Object.hasOwn(defaults,key)) return true;
      if (record(defaults[key])) return validSettings(v,defaults[key]);
      if (key === 'autoPoints') return list(v,500,p=>only(p,['windowCm','chatCm']) &&
        Number.isFinite(p.windowCm) && Number.isFinite(p.chatCm) && p.chatCm > 0 &&
        p.windowCm > p.chatCm && p.windowCm <= 1000);
      if (Object.hasOwn(limits,key)) return Number.isFinite(v) && v >= limits[key][0] && v <= limits[key][1];
      if (key.endsWith('Unit')) return ['px','%'].includes(v) || (key === 'chatWidthUnit' && v === 'auto');
      if (key.endsWith('Size')) return ['small','medium','large'].includes(v);
      return typeof v === 'boolean';
    });
  }
  function knownSettings(input, defaults) {
    return Object.fromEntries(Object.keys(defaults).filter(k=>Object.hasOwn(input,k)).map(k=>
      [k,record(defaults[k]) ? knownSettings(input[k],defaults[k]) : input[k]]));
  }
  function backup(data) {
    function check(ok) { if (!ok) throw new Error('バックアップの形式、容量、画像の保存先を確認してください。'); }
    let remaining = 220000;
    function bounded(v, depth) {
      if (--remaining < 0 || depth > 10) return false;
      if (typeof v === 'string') return text(v,2048);
      if (typeof v === 'number') return Number.isFinite(v);
      if (!v || typeof v !== 'object') return v === null || typeof v === 'boolean';
      return (record(v) || Array.isArray(v)) && Object.keys(v).every(k=>text(k) &&
        !['__proto__','constructor','prototype'].includes(k) && bounded(v[k],depth+1));
    }
    check(record(data) && bounded(data,0) && (data.version === undefined || data.version === 1));
    check(new TextEncoder().encode(JSON.stringify(data)).length <= maxBytes);
    if (data.settings !== undefined) {
      check(validSettings(data.settings,constants.DEFAULT_SETTINGS));
      data = {...data,settings:knownSettings(data.settings,constants.DEFAULT_SETTINGS)};
    }
    const names = a => list(a,20000,v=>text(v) && v.length);
    const emote = e => record(e) && id(e.id) && token(e.token) && optional(e.setId,v=>text(v,128)) &&
      optional(e.groupId,text) && optional(e.ownerName,text) && optional(e.channelOnlyId,id) &&
      optional(e.globallyUsable,v=>typeof v === 'boolean') && optional(e.assetType,v=>['ANIMATED','STATIC'].includes(v));
    check(optional(data.favorites,a=>list(a,10000,emote)));
    check(data.customFavoriteOrder == null || names(data.customFavoriteOrder));
    check(optional(data.favoriteSortMode,v=>['name','channel','custom'].includes(v)));
    check(optional(data.groupOrder,names) && optional(data.collapsedGroups,names));
    if (data.catalog !== undefined) {
      const c = data.catalog;
      check(record(c) && record(c.groups) && Object.keys(c.groups).length <= 2000);
      let total = 0;
      for (const [key,g] of Object.entries(c.groups)) {
        check(record(g) && g.groupId === key && ['global','channel'].includes(g.type) &&
          optional(g.ownerId,v=>v === '' || id(v)) && optional(g.displayName,text) && optional(g.login,text) &&
          (g.avatarUrl === undefined || g.avatarUrl === '' || avatar(g.avatarUrl)) && optional(g.setIds,names) && list(g.emotes,10000,emote));
        total += g.emotes.length;
        check(total <= 20000);
      }
      check(optional(c.channelOnlyEmotes,v=>record(v) && Object.entries(v).every(([k,val])=>id(k) && id(val))));
      check(optional(c.allowedEmoteIds,a=>list(a,20000,id)) && optional(c.globallyUsableEmoteIds,a=>list(a,20000,id)));
      check(optional(c.permissionChannelId,v=>v === '' || id(v)) && optional(c.updatedAt,Number.isFinite));
      // A file cannot certify the current user's permissions. Request a native refresh on open.
      data = {...data,catalog:{...c,permissionsUpdatedAt:0}};
    }
    return data;
  }
  root.TCC = root.TCC || {};
  root.TCC.validation = {maxBytes,avatar,backup,catalogMessage};
  if (typeof module !== 'undefined') module.exports = root.TCC.validation;
})(globalThis);
