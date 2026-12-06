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

async function savePipTab(tabId) {
  pipTabId = tabId;
  try {
    if (tabId == null) await chrome.storage.session.remove('pipTab');
    else await chrome.storage.session.set({ pipTab: tabId });
  } catch {}
}

async function getPipTabId() {
  if (pipTabId != null) return pipTabId;
  try {
    const { pipTab } = await chrome.storage.session.get('pipTab');
    if (typeof pipTab === 'number') {
      try {
        await chrome.tabs.get(pipTab);
        pipTabId = pipTab;
        return pipTabId;
      } catch {}
    }
  } catch {}
  try {
    const tabs = await chrome.tabs.query({ url: '*://*.bilibili.com/*' });
    for (const t of tabs) {
      const res = await new Promise((resolve) => {
        chrome.tabs.sendMessage(t.id, { type: 'PIP_QUERY' }, (r) => {
          void chrome.runtime.lastError;
          resolve(r);
        });
      });
      if (res && res.ok) {
        await savePipTab(t.id);
        return t.id;
      }
    }
  } catch {}
  return null;
}

async function ensureOffscreenDocument() {
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
    });
    if (contexts && contexts.length > 0) return;
  } catch {}
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['CLIPBOARD'],
      justification: '将视频截图写入剪贴板',
    });
  } catch {}
}

async function writeClipboardViaOffscreen(dataUrl) {
  if (!dataUrl) return false;
  await ensureOffscreenDocument();
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'OFFSCREEN_CLIPBOARD_WRITE', dataUrl }, (r) => {
          void chrome.runtime.lastError;
          resolve(r);
        });
      } catch {
        resolve(null);
      }
    });
    if (res && res.ok) return true;
    if (res && res.error) console.warn('[pip-shot] offscreen clipboard error:', res.error);
    await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
  }
  return false;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;

  if (msg.type === 'PIP_ENTER') {
    const id = sender.tab ? sender.tab.id : null;
    setBadge(id, 'PiP');
    void savePipTab(id);
    return false;
  }

  if (msg.type === 'PIP_LEAVE') {
    if (sender.tab && sender.tab.id === pipTabId) {
      setBadge(pipTabId, '');
      void savePipTab(null);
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

  if (msg.type === 'CLIPBOARD_WRITE') {
    void (async () => {
      const ok = await writeClipboardViaOffscreen(msg.dataUrl);
      sendResponse({ ok });
    })();
    return true;
  }

  if (msg.type === 'PIP_ROUTE') {
    void (async () => {
      const target = await getPipTabId();
      if (target == null) {
        sendResponse({ ok: false, reason: 'no-pip' });
        return;
      }
      const requester = sender.tab ? sender.tab.id : null;
      routeRequesters.set(target, requester);
      const action = msg.action === 'save' ? 'save' : 'shot';
      chrome.tabs.sendMessage(
        target,
        { type: 'PIP_TRIGGER', action, source: 'route' },
        (res) => {
          void chrome.runtime.lastError;
          sendResponse({ ok: !!(res && res.ok) });
        }
      );
    })();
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
          dataUrl: msg.dataUrl,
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

  let target = await getPipTabId();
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
  if (tabId === pipTabId) {
    pipTabId = null;
    void chrome.storage.session.remove('pipTab').catch(() => {});
  }
  if (routeRequesters.has(tabId)) routeRequesters.delete(tabId);
  for (const [k, v] of routeRequesters) {
    if (v === tabId) routeRequesters.delete(k);
  }
});
