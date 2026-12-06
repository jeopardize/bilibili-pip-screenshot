chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'OFFSCREEN_CLIPBOARD_WRITE') return;
  void (async () => {
    try {
      const blob = await (await fetch(msg.dataUrl)).blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      sendResponse({ ok: true });
    } catch (err) {
      sendResponse({
        ok: false,
        error: String((err && (err.name || '') + ' ' + (err.message || err)) || err),
      });
    }
  })();
  return true;
});
