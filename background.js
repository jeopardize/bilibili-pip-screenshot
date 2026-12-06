let pipTabId = null;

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

  chrome.tabs.sendMessage(target, { type: 'PIP_TRIGGER' }, () => {
    void chrome.runtime.lastError;
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === pipTabId) pipTabId = null;
});
