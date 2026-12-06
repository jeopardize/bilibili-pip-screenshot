(() => {
  if (window.__pipShotLoaded) return;
  window.__pipShotLoaded = true;

  let pipVideo = null;
  let panel = null;
  let panelDismissed = false;
  let toast = null;
  let toastTimer = 0;
  let toastUrl = null;
  let lastBlob = null;
  let lastDataUrl = null;

  /* ---------- 工具 ---------- */

  function safeSend(msg) {
    try {
      const p = chrome.runtime.sendMessage(msg);
      if (p && p.catch) p.catch(() => {});
    } catch {}
  }

  function pageTitle() {
    try {
      return window.top.document.title || document.title;
    } catch {
      return document.title;
    }
  }

  function makeFilename() {
    const clean = pageTitle()
      .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const ts =
      d.getFullYear() +
      p(d.getMonth() + 1) +
      p(d.getDate()) +
      '_' +
      p(d.getHours()) +
      p(d.getMinutes()) +
      p(d.getSeconds());
    return `B站截图_${clean || '视频'}_${ts}.png`;
  }

  function anchorDownload(dataUrl) {
    try {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = makeFilename();
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {}
  }

  /* ---------- 画中画状态跟踪 ---------- */

  const watched = new WeakSet();

  function watch(video) {
    if (!video || watched.has(video)) return;
    watched.add(video);
    video.addEventListener('enterpictureinpicture', updatePipState);
    video.addEventListener('leavepictureinpicture', updatePipState);
  }

  function updatePipState() {
    const video =
      typeof document.pictureInPictureElement === 'undefined'
        ? null
        : document.pictureInPictureElement;

    if (video) {
      watch(video);
      if (pipVideo !== video) {
        pipVideo = video;
        panelDismissed = false;
        showPanel();
        safeSend({ type: 'PIP_ENTER' });
      }
    } else if (pipVideo) {
      pipVideo = null;
      hidePanel();
      safeSend({ type: 'PIP_LEAVE' });
    }
  }

  let scanQueued = false;
  function scheduleScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(() => {
      scanQueued = false;
      scan();
    }, 300);
  }

  function scan() {
    try {
      document.querySelectorAll('video').forEach(watch);
    } catch {}
    updatePipState();
  }

  try {
    new MutationObserver(scheduleScan).observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  } catch {}
  setInterval(scan, 800);
  scan();

  /* ---------- 悬浮面板 ---------- */

  function ensurePanel() {
    if (panel) return;
    panel = document.createElement('div');
    panel.id = 'pip-shot-panel';
    panel.innerHTML = [
      '<span class="pip-dot"></span>',
      '<span class="pip-label">画中画播放中</span>',
      '<button id="pip-shot-btn" type="button">截图</button>',
      '<button id="pip-shot-close" type="button" title="隐藏面板">×</button>',
    ].join('');
    document.documentElement.appendChild(panel);
    makeDraggable(panel);
    panel.querySelector('#pip-shot-btn').addEventListener('click', () => captureNow(false));
    panel.querySelector('#pip-shot-close').addEventListener('click', () => {
      panelDismissed = true;
      hidePanel();
    });
  }

  function showPanel() {
    if (panelDismissed) return;
    ensurePanel();
    panel.classList.remove('pip-hidden');
  }

  function hidePanel() {
    if (panel) panel.classList.add('pip-hidden');
  }

  function makeDraggable(el) {
    let sx = 0;
    let sy = 0;
    let ox = 0;
    let oy = 0;
    let dragging = false;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      const r = el.getBoundingClientRect();
      ox = r.left;
      oy = r.top;
      el.style.left = ox + 'px';
      el.style.top = oy + 'px';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      try {
        el.setPointerCapture(e.pointerId);
      } catch {}
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const x = Math.max(0, Math.min(window.innerWidth - 60, ox + e.clientX - sx));
      const y = Math.max(0, Math.min(window.innerHeight - 40, oy + e.clientY - sy));
      el.style.left = x + 'px';
      el.style.top = y + 'px';
    });
    const stop = () => {
      dragging = false;
    };
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  }

  /* ---------- 截图 ---------- */

  let lastCaptureAt = 0;

  async function captureNow(silent) {
    const video = pipVideo || document.pictureInPictureElement || null;
    if (!video) {
      if (!silent) showToast(null, '当前没有处于画中画中的视频', false);
      return;
    }
    if (!video.videoWidth) {
      if (!silent) showToast(null, '视频尚未就绪，稍后再试', false);
      return;
    }
    if (Date.now() - lastCaptureAt < 800) return;
    lastCaptureAt = Date.now();

    let dataUrl = null;
    let blob = null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL('image/png');
      blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    } catch {
      if (!silent) showToast(null, '截图失败：该视频画面受跨域保护', false);
      return;
    }
    if (!dataUrl) {
      if (!silent) showToast(null, '截图失败，请重试', false);
      return;
    }

    lastBlob = blob;
    lastDataUrl = dataUrl;

    snapButtonPulse();
    const saved = await sendForDownload(dataUrl);
    showToast(blob, saved ? '已保存到「下载」文件夹' : '点击图片可保存', true);
  }

  function sendForDownload(dataUrl) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        resolve(ok);
      };
      try {
        chrome.runtime.sendMessage(
          { type: 'PIP_CAPTURE', dataUrl, title: pageTitle() },
          (res) => {
            const err = chrome.runtime.lastError;
            finish(!err && res && res.ok);
          }
        );
      } catch {
        anchorDownload(dataUrl);
        finish(false);
        return;
      }
      setTimeout(() => finish(false), 2500);
    });
  }

  function snapButtonPulse() {
    const btn = panel ? panel.querySelector('#pip-shot-btn') : null;
    if (!btn) return;
    btn.classList.remove('snap');
    void btn.offsetWidth;
    btn.classList.add('snap');
  }

  /* ---------- Toast ---------- */

  function showToast(blob, text, withActions) {
    hideToast();
    toast = document.createElement('div');
    toast.id = 'pip-shot-toast';
    const thumb = blob ? '<div class="pip-toast-thumb"><img alt="截图预览"></div>' : '';
    toast.innerHTML =
      thumb +
      '<div class="pip-toast-body">' +
      '<div class="pip-toast-text"></div>' +
      '<div class="pip-toast-actions"></div>' +
      '</div>' +
      '<button class="pip-toast-close" type="button" title="关闭">×</button>';
    toast.querySelector('.pip-toast-text').textContent = text;

    if (blob) {
      const img = toast.querySelector('img');
      toastUrl = URL.createObjectURL(blob);
      img.src = toastUrl;
      img.title = '点击保存图片';
      img.addEventListener('click', () => anchorDownload(lastDataUrl));
    }
    if (blob && withActions) {
      const actions = toast.querySelector('.pip-toast-actions');
      const copyBtn = document.createElement('button');
      copyBtn.className = 'pip-toast-btn';
      copyBtn.type = 'button';
      copyBtn.textContent = '复制图片';
      copyBtn.addEventListener('click', copyLast);
      actions.appendChild(copyBtn);
    }
    toast.querySelector('.pip-toast-close').addEventListener('click', hideToast);
    document.documentElement.appendChild(toast);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 6000);
  }

  function hideToast() {
    clearTimeout(toastTimer);
    if (toastUrl) {
      URL.revokeObjectURL(toastUrl);
      toastUrl = null;
    }
    if (!toast) return;
    toast.remove();
    toast = null;
  }

  async function copyLast() {
    if (!lastBlob) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': lastBlob })]);
      setToastText('已复制到剪贴板');
    } catch {
      setToastText('复制失败，请点击图片保存');
    }
  }

  function setToastText(t) {
    if (toast) toast.querySelector('.pip-toast-text').textContent = t;
  }

  /* ---------- 接收快捷键触发 ---------- */

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === 'PIP_TRIGGER') {
      sendResponse({ ok: !!pipVideo });
      captureNow(true);
    }
  });

  /* ---------- 页面内快捷键兜底（Command/Ctrl + Shift + S） ---------- */

  document.addEventListener(
    'keydown',
    (e) => {
      if (!pipVideo) return;
      if (e.code !== 'KeyS') return;
      if (!e.shiftKey) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      captureNow(false);
    },
    true
  );
})();
