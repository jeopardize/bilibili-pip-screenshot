let pipTabId = null;
const routeRequesters = new Map(); // pipTabId -> 发起路由的标签页

function sanitizeTitle(t) {
  return (t || '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return (
    d.getFullYear() +
    p(d.getMonth() + 1) +
    p(d.getDate()) +
    '_' +
    p(d.getHours()) +
    p(d.getMinutes()) +
    p(d.getSeconds())
  );
}

function setBadge(tabId, text) {
  if (tabId == null) return;
  try {
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#fb7299' });
    chrome.action.setBadgeText({ tabId, text });
  } catch {}
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;

  if (msg.type === 'PIP_ENTER') {
    pipTabId = sender.tab ? sender.tab.id : null;
    setBadge(pipTabId, 'PiP');
    return false;
  }

  if (msg.type === 'PIP_LEAVE') {
    if (sender.tab && sender.tab.id === pipTabId) {
      setBadge(pipTabId, '');
      pipTabId = null;
    }
    return false;
  }

  if (msg.type === 'PIP_CAPTURE') {
    const title = sanitizeTitle(msg.title) || 'B站视频';
    chrome.downloads.download(
      {
        url: msg.dataUrl,
        filename: `B站截图_${title}_${timestamp()}.png`,
        conflictAction: 'uniquify',
        saveAs: false,
      },
      (downloadId) => {
        const failed = chrome.runtime.lastError || downloadId === undefined;
        sendResponse({ ok: !failed });
      }
    );
    return true;
  }

  if (msg.type === 'PIP_ROUTE') {
    if (pipTabId == null) {
      sendResponse({ ok: false, reason: 'no-pip' });
      return false;
    }
    const requester = sender.tab ? sender.tab.id : null;
    routeRequesters.set(pipTabId, requester);
    chrome.tabs.sendMessage(
      pipTabId,
      { type: 'PIP_TRIGGER', action: msg.action === 'copy' ? 'copy' : 'shot' },
      (res) => {
        void chrome.runtime.lastError;
        sendResponse({ ok: !!(res && res.ok) });
      }
    );
    return true;
  }

  if (msg.type === 'PIP_RESULT') {
    const pipTab = sender.tab ? sender.tab.id : null;
    const dest = pipTab != null ? routeRequesters.get(pipTab) : null;
    if (pipTab != null) routeRequesters.delete(pipTab);
    if (dest != null) {
      chrome.tabs.sendMessage(
        dest,
        {
          type: 'PIP_RESULT',
          ok: !!msg.ok,
          copied: !!msg.copied,
          action: msg.action,
        },
        () => {
          void chrome.runtime.lastError;
        }
      );
    }
    return false;
  }

  return false;
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'pip-screenshot') return;

  let target = pipTabId;
  if (target == null) {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    target = tab ? tab.id : null;
  }
  if (target == null) return;

  chrome.tabs.sendMessage(target, { type: 'PIP_TRIGGER', action: 'shot' }, () => {
    void chrome.runtime.lastError;
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === pipTabId) pipTabId = null;
  if (routeRequesters.has(tabId)) routeRequesters.delete(tabId);
  for (const [k, v] of routeRequesters) {
    if (v === tabId) routeRequesters.delete(k);
  }
});
