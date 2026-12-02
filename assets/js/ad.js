/*!
 * ad.js — 黑洞加速器 · 全站广告位控制
 *
 * 需求：
 *   1. 每次打开页面都弹窗（含首次访问、搜索落地、直接输入网址）
 *   2. 每次刷新（F5 / Ctrl+R / Shift+刷新 / 地址栏回车）都重新弹
 *   3. 从 bfcache 返回（前进后退）也重新弹
 *   4. 符合 SEO：不写 storage/cookie，不需要「关一次不再弹」的记忆 →
 *      正文与内链在 HTML 里首屏就完整输出，弹窗在首屏渲染后再延迟挂载，
 *      不阻塞 LCP/FCP，不遮挡爬虫抓取。
 *
 * 实现要点：
 *   - 全程不写 localStorage / sessionStorage / document.cookie / IndexedDB，
 *     没有跨文档记忆，刷新即产生新文档实例，自然重弹。
 *   - 弹窗在 HTML 内为 [hidden]，脚本到 DOMContentLoaded 后延迟触发。
 *   - 关闭只作用于当前文档实例。
 *   - 键盘可达：Esc 关闭、Tab 焦点锁在弹窗内、关闭后焦点还原。
 *   - 无 JS 时 <noscript> 内联样式兜底显示，同样满足「每次打开都弹」。
 *   - 埋点只用 window.dataLayer（若业务侧已接入），不做任何本地持久化。
 */
(function () {
  'use strict';

  var POPUP_DELAY = 900;    // 首屏渲染完成后再弹，避免抢占 LCP
  var CORNER_DELAY = 2400;  // 侧边悬浮广告稍后出现
  var STICKY_DELAY = 3200;  // 移动端底部贴片稍后出现
  var TOP_DELAY = 300;      // 返回顶部按钮的滚动阈值绑定

  function ready(fn) {
    if (document.readyState !== 'loading') { fn(); return; }
    document.addEventListener('DOMContentLoaded', fn, { once: true });
  }

  /* ------------------------------------------------------------ 弹窗广告 */
  function initPopup() {
    var mask = document.getElementById('ad-popup');
    if (!mask) { return; }

    var box = mask.querySelector('.popup-content');
    var closeBtn = mask.querySelector('.popup-close');
    var opened = false;
    var lastFocus = null;
    var timer = null;

    function onKeydown(e) {
      if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab' || !box) { return; }
      var focusables = box.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusables.length) { return; }
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    }

    function onMaskClick(e) {
      if (e.target === mask) { close(); }
    }

    function open() {
      if (opened) { return; }
      opened = true;
      lastFocus = document.activeElement;
      mask.hidden = false;
      mask.removeAttribute('aria-hidden');
      void mask.offsetWidth;                       // 强制重排，让过渡生效
      mask.classList.add('is-open');
      document.body.classList.add('is-locked');
      if (closeBtn) { closeBtn.focus({ preventScroll: true }); }
      document.addEventListener('keydown', onKeydown);
      mask.addEventListener('click', onMaskClick);
      pushEvent('ad_view', 'popup');
    }

    function close() {
      if (!opened) { return; }
      opened = false;
      mask.classList.remove('is-open');
      mask.hidden = true;
      mask.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('is-locked');
      document.removeEventListener('keydown', onKeydown);
      mask.removeEventListener('click', onMaskClick);
      if (lastFocus && typeof lastFocus.focus === 'function') {
        try { lastFocus.focus({ preventScroll: true }); } catch (err) { /* noop */ }
      }
      pushEvent('ad_close', 'popup');
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        close();
      });
    }

    timer = window.setTimeout(open, POPUP_DELAY);

    // bfcache 返回：页面被整体恢复时脚本不会重跑，这里手动重置再弹一次
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) {
        window.clearTimeout(timer);
        opened = false;
        mask.classList.remove('is-open');
        mask.hidden = true;
        mask.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('is-locked');
        document.removeEventListener('keydown', onKeydown);
        mask.removeEventListener('click', onMaskClick);
        timer = window.setTimeout(open, 400);
      }
    });

    // 兜底：极个别浏览器 pageshow 缺失时，用 load 事件再校验一次
    window.addEventListener('load', function () {
      if (!opened) { window.clearTimeout(timer); timer = window.setTimeout(open, POPUP_DELAY); }
    }, { once: true });

    // 广告主图兜底：极端情况下 WebP/主图不可用时回退到同目录 PNG
    var img = mask.querySelector('.popup-image');
    if (img) {
      img.addEventListener('error', function () {
        if (img.dataset.fallbackApplied === '1') { return; }
        img.dataset.fallbackApplied = '1';
        var fb = img.getAttribute('data-fallback');
        if (fb && !img.src.endsWith(fb.split('/').pop())) { img.src = fb; }
      });
    }

    // 广告点击埋点（不拦截跳转）
    var links = mask.querySelectorAll('a[href]');
    Array.prototype.forEach.call(links, function (a) {
      a.addEventListener('click', function () {
        pushEvent('ad_click', 'popup', a.href);
      });
    });
  }

  /* -------------------------------------------------------- 侧边悬浮广告 */
  function initCorner() {
    var corner = document.getElementById('corner-ad');
    if (!corner) { return; }

    var btn = corner.querySelector('.corner-close');
    var timer = window.setTimeout(function () {
      corner.hidden = false;
      pushEvent('ad_view', 'corner');
    }, CORNER_DELAY);

    if (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        window.clearTimeout(timer);
        corner.hidden = true;
      });
    }
  }

  /* ------------------------------------------------------ 底部悬浮贴片 */
  function initSticky() {
    var bar = document.getElementById('sticky-ad');
    if (!bar) { return; }

    var btn = bar.querySelector('.sa-close');
    var timer = window.setTimeout(function () {
      bar.hidden = false;
      document.body.classList.add('has-sticky-ad');
      pushEvent('ad_view', 'sticky');
    }, STICKY_DELAY);

    if (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        window.clearTimeout(timer);
        bar.hidden = true;
        document.body.classList.remove('has-sticky-ad');
      });
    }
  }

  /* -------------------------------------------------------- 正文广告位埋点 */
  function initSlots() {
    var slots = document.querySelectorAll('.ad-slot a[href], .ad-rail a[href], .topstrip[href]');
    Array.prototype.forEach.call(slots, function (a) {
      a.addEventListener('click', function () {
        pushEvent('ad_click', 'inline', a.href);
      });
    });
  }

  /* ------------------------------------------------------------ 返回顶部 */
  function initToTop() {
    var btn = document.querySelector('.to-top');
    if (!btn) { return; }

    function onScroll() {
      btn.classList.toggle('is-visible', window.scrollY > 620);
    }

    btn.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    window.addEventListener('scroll', onScroll, { passive: true });
    window.setTimeout(onScroll, TOP_DELAY);
  }

  /* ---------------------------------------------------------------- 导航 */
  function initNav() {
    var toggle = document.querySelector('.nav-toggle');
    var links = document.getElementById('nav-links');
    if (!toggle || !links) { return; }

    toggle.addEventListener('click', function () {
      var open = links.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? '收起导航菜单' : '展开导航菜单');
    });
  }

  /* -------------------------------------------------------------- 埋点桥 */
  function pushEvent(name, slot, href) {
    if (typeof window.ga === 'function') {
      try { window.ga('send', 'event', 'ad', name, slot); } catch (err) { /* noop */ }
    }
    if (window.dataLayer && typeof window.dataLayer.push === 'function') {
      var payload = { event: name, ad_slot: slot };
      if (href) { payload.ad_href = href; }
      window.dataLayer.push(payload);
    }
  }

  ready(function () {
    initPopup();
    initCorner();
    initSticky();
    initSlots();
    initToTop();
    initNav();
  });
})();
