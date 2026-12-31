'use strict';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (_sender.id !== chrome.runtime.id) return false;
  if (msg?.type === 'TCC_CHAT_ZOOM' && _sender.tab?.id != null) {
    chrome.tabs.getZoom(_sender.tab.id).then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (!msg || msg.type !== 'TCC_OPEN_OPTIONS') {
    return false;
  }

  const hash = msg.tab ? '#' + String(msg.tab).replace(/^#/, '') : '';
  const targetUrl = chrome.runtime.getURL('options/options.html' + hash);

  if (chrome.tabs && chrome.tabs.create) {
    chrome.tabs.create({ url: targetUrl }, () => {
      if (chrome.runtime.lastError && chrome.runtime.openOptionsPage) {
        chrome.runtime.openOptionsPage();
      }
      sendResponse({ ok: true });
    });
    return true;
  }

  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage(() => sendResponse({ ok: true }));
    return true;
  }

  sendResponse({ ok: false });
  return false;
});
