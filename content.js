(() => {
  if (window.__pipShotLoaded) return;
  window.__pipShotLoaded = true;

  let pipVideo = null; // 系统画中画中的视频
  let docPip = null; // 自建画中画窗口信息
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

  /* ---------- 视频扫描与系统画中画跟踪 ---------- */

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
        safeSend({ type: 'PIP_ENTER' });
      }
    } else if (pipVideo) {
      pipVideo = null;
      safeSend({ type: 'PIP_LEAVE' });
    }
    refreshPanel();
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
    refreshPanel();
  }

  try {
    new MutationObserver(scheduleScan).observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  } catch {}
  setInterval(scan, 800);
  scan();

  /* ---------- 主视频选择 ---------- */

  function pickMainVideo() {
    let best = null;
    let bestArea = 0;
    try {
      document.querySelectorAll('video').forEach((v) => {
        if (!v.isConnected) return;
        if (!v.videoWidth || !v.videoHeight) return;
        if (v.videoWidth < 480 || v.videoHeight < 270) return;
        const r = v.getBoundingClientRect();
        const area = Math.max(v.videoWidth * v.videoHeight, (r.width || 1) * (r.height || 1));
        if (area > bestArea) {
          bestArea = area;
          best = v;
        }
      });
    } catch {}
    return best;
  }

  /* ---------- 悬浮面板 ---------- */

  function ensurePanel() {
    if (panel) return;
    panel = document.createElement('div');
    panel.id = 'pip-shot-panel';
    panel.innerHTML = [
      '<span class="pip-dot"></span>',
      '<button id="pip-shot-open" type="button">画中画</button>',
      '<button id="pip-shot-btn" type="button">截图</button>',
      '<button id="pip-shot-close" type="button" title="隐藏面板">×</button>',
    ].join('');
    document.documentElement.appendChild(panel);
    makeDraggable(panel);
    panel.querySelector('#pip-shot-open').addEventListener('click', () => openDocPip());
    panel.querySelector('#pip-shot-btn').addEventListener('click', () => captureNow(false));
    panel.querySelector('#pip-shot-close').addEventListener('click', () => {
      panelDismissed = true;
      hidePanel();
    });
  }

  function refreshPanel() {
    const active = !!(pipVideo || docPip);
    const hasVideo = active || !!pickMainVideo();
    if (!hasVideo || panelDismissed) {
      hidePanel();
      return;
    }
    ensurePanel();
    panel.classList.remove('pip-hidden');
    panel.classList.toggle('pip-active', active);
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

  function captureTarget() {
    if (docPip && docPip.video && docPip.video.isConnected) return docPip.video;
    if (pipVideo) return pipVideo;
    const el =
      typeof document.pictureInPictureElement === 'undefined'
        ? null
        : document.pictureInPictureElement;
    if (el) return el;
    return pickMainVideo();
  }

  async function captureNow(silent) {
    const video = captureTarget();
    if (!video) {
      if (!silent) showToast(null, '页面上没有可用的视频', false);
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

    if (docPip && docPip.win && !docPip.win.closed) {
      pipFlash();
      const saved = await sendForDownload(dataUrl);
      if (!saved) anchorDownload(dataUrl);
      pipMiniToast('已保存截图');
    } else {
      snapButtonPulse();
      const saved = await sendForDownload(dataUrl);
      showToast(blob, saved ? '已保存到「下载」文件夹' : '点击图片可保存', true);
    }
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

  /* ---------- 自建画中画窗口（Document PiP） ---------- */

  const PIP_DOC_CSS = `
html,body{margin:0;padding:0;height:100%;background:#000;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;}
video{width:100%;height:100%;object-fit:contain;background:#000;display:block;}
#pip-bar{position:fixed;left:0;right:0;bottom:0;display:flex;align-items:center;gap:8px;padding:8px 12px 12px;background:linear-gradient(180deg,rgba(0,0,0,0) 0%,rgba(0,0,0,.75) 60%);transition:opacity .25s ease;}
#pip-bar.pip-bar-hidden{opacity:0;}
.pip-btn{appearance:none;border:none;border-radius:6px;padding:6px 12px;font-size:12px;line-height:1;color:#fff;background:rgba(255,255,255,.18);cursor:pointer;white-space:nowrap;}
.pip-btn:hover{background:rgba(255,255,255,.3);}
.pip-btn.primary{background:#fb7299;font-weight:600;}
.pip-btn.primary:hover{background:#ff8fac;}
#pip-progress{flex:1;height:4px;border-radius:2px;background:rgba(255,255,255,.25);cursor:pointer;position:relative;margin:0 4px;}
#pip-progress-fill{position:absolute;left:0;top:0;height:100%;width:0;background:#fb7299;border-radius:2px;}
#pip-flash{position:fixed;inset:0;background:#fff;opacity:0;pointer-events:none;transition:opacity .18s ease;}
#pip-flash.on{opacity:.7;}
#pip-mini-toast{position:fixed;left:50%;top:14px;transform:translateX(-50%);background:rgba(20,21,25,.92);color:#fff;font-size:12px;padding:6px 12px;border-radius:8px;opacity:0;pointer-events:none;transition:opacity .2s ease;}
#pip-mini-toast.show{opacity:1;}
`;

  async function openDocPip() {
    if (!('documentPictureInPicture' in window)) {
      showToast(null, '需要 Chrome 116+ 才能使用画中画窗口', false);
      return;
    }
    if (window.documentPictureInPictureWindow) {
      try {
        window.documentPictureInPictureWindow.focus();
      } catch {}
      return;
    }
    const video = pickMainVideo();
    if (!video) {
      showToast(null, '页面上没有可用的视频', false);
      return;
    }
    if (document.pictureInPictureElement === video) {
      try {
        await document.exitPictureInPicture();
      } catch {}
    }

    const ratio = video.videoHeight ? video.videoHeight / video.videoWidth : 0.5625;
    const height = Math.round(Math.min(768, Math.max(240, 640 * ratio)));
    let win;
    try {
      win = await documentPictureInPicture.requestWindow({ width: 640, height });
    } catch {
      showToast(null, '画中画窗口开启失败', false);
      return;
    }

    const prevParent = video.parentNode;
    const prevNext = video.nextSibling;
    const prevStyle = video.getAttribute('style');
    const placeholder = document.createComment('pip-shot-placeholder');
    if (prevParent) prevParent.insertBefore(placeholder, video);

    const doc = win.document;
    doc.title = 'B站画中画截图';
    const styleEl = doc.createElement('style');
    styleEl.textContent = PIP_DOC_CSS;
    doc.head.appendChild(styleEl);

    video.setAttribute(
      'style',
      'width:100%;height:100%;object-fit:contain;background:#000;display:block;'
    );
    doc.body.appendChild(video);

    const bar = doc.createElement('div');
    bar.id = 'pip-bar';
    bar.innerHTML = [
      '<button class="pip-btn primary" id="pip-doc-shot" type="button" title="截图 (S)">截图</button>',
      '<button class="pip-btn" id="pip-doc-play" type="button" title="播放/暂停 (空格)">暂停</button>',
      '<div id="pip-progress"><div id="pip-progress-fill"></div></div>',
      '<button class="pip-btn" id="pip-doc-close" type="button" title="返回页面">×</button>',
    ].join('');
    doc.body.appendChild(bar);

    const flash = doc.createElement('div');
    flash.id = 'pip-flash';
    doc.body.appendChild(flash);
    const mini = doc.createElement('div');
    mini.id = 'pip-mini-toast';
    doc.body.appendChild(mini);

    docPip = {
      win,
      video,
      placeholder,
      prevParent,
      prevNext,
      prevStyle,
      timer: 0,
    };

    const shotBtn = doc.getElementById('pip-doc-shot');
    const playBtn = doc.getElementById('pip-doc-play');
    const closeBtn = doc.getElementById('pip-doc-close');
    const progress = doc.getElementById('pip-progress');
    const fill = doc.getElementById('pip-progress-fill');

    shotBtn.addEventListener('click', () => captureNow(false));
    playBtn.addEventListener('click', togglePlay);
    closeBtn.addEventListener('click', () => win.close());
    progress.addEventListener('click', (e) => {
      const r = progress.getBoundingClientRect();
      if (video.duration) {
        video.currentTime = video.duration * ((e.clientX - r.left) / r.width);
      }
    });

    doc.addEventListener('keydown', (e) => {
      if (e.code === 'KeyS') {
        e.preventDefault();
        captureNow(false);
      } else if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft' && video.currentTime > 5) {
        video.currentTime -= 5;
      } else if (e.code === 'ArrowRight' && video.duration - video.currentTime > 5) {
        video.currentTime += 5;
      }
    });

    let hideTimer = 0;
    const showBar = () => {
      bar.classList.remove('pip-bar-hidden');
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        if (!video.paused) bar.classList.add('pip-bar-hidden');
      }, 2000);
    };
    win.addEventListener('mousemove', showBar);
    showBar();

    docPip.timer = setInterval(() => {
      if (!docPip || docPip.win !== win) return;
      if (video.duration) {
        fill.style.width = ((video.currentTime / video.duration) * 100).toFixed(2) + '%';
      }
      playBtn.textContent = video.paused ? '播放' : '暂停';
    }, 250);

    win.addEventListener(
      'pagehide',
      () => {
        restoreFromDocPip();
      },
      { once: true }
    );

    safeSend({ type: 'PIP_ENTER' });
    refreshPanel();
  }

  function togglePlay() {
    const video = docPip ? docPip.video : null;
    if (!video) return;
    if (video.paused) {
      const p = video.play();
      if (p && p.catch) p.catch(() => {});
    } else {
      video.pause();
    }
  }

  function restoreFromDocPip() {
    if (!docPip) return;
    const { video, placeholder, prevParent, prevNext, prevStyle, timer } = docPip;
    docPip = null;
    if (timer) clearInterval(timer);

    if (prevStyle == null) video.removeAttribute('style');
    else video.setAttribute('style', prevStyle);

    let placed = false;
    try {
      if (placeholder && placeholder.parentNode) {
        placeholder.parentNode.insertBefore(video, placeholder);
        placeholder.remove();
        placed = true;
      } else if (prevParent && prevParent.isConnected && !prevParent.querySelector('video')) {
        prevParent.insertBefore(
          video,
          prevNext && prevNext.parentNode === prevParent ? prevNext : null
        );
        placed = true;
      } else {
        const wrap = document.querySelector('.bpx-player-video-wrap, #bilibiliPlayer, #playerWrap');
        if (wrap && !wrap.querySelector('video')) {
          wrap.insertBefore(video, wrap.firstChild);
          placed = true;
        }
      }
    } catch {}
    if (!placed) {
      try {
        video.pause();
      } catch {}
    }

    safeSend({ type: 'PIP_LEAVE' });
    refreshPanel();
  }

  function pipFlash() {
    if (!docPip) return;
    const f = docPip.win.document.getElementById('pip-flash');
    if (!f) return;
    f.classList.add('on');
    setTimeout(() => f.classList.remove('on'), 180);
  }

  function pipMiniToast(text) {
    if (!docPip) return;
    const m = docPip.win.document.getElementById('pip-mini-toast');
    if (!m) return;
    m.textContent = text;
    m.classList.add('show');
    setTimeout(() => m.classList.remove('show'), 1600);
  }

  /* ---------- Toast（源页面） ---------- */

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
      sendResponse({ ok: !!(pipVideo || docPip) });
      captureNow(true);
    }
  });

  /* ---------- 页面内快捷键兜底（Command/Ctrl + Shift + S） ---------- */

  document.addEventListener(
    'keydown',
    (e) => {
      if (!pipVideo && !docPip) return;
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
