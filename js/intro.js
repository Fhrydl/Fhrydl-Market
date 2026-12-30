// FHRYDL MARKET — First-Entry GIF Intro Controller
(function () {
  const SESSION_KEY = 'fm_intro_seen_v4';
  const DURATION_MS = 7500;

  function finishIntro(overlay) {
    if (!overlay || overlay.dataset.done === '1') return;
    overlay.dataset.done = '1';
    try { sessionStorage.setItem(SESSION_KEY, '1'); } catch (e) {}
    overlay.classList.add('fm-intro-exit');
    document.body.classList.remove('fm-intro-locked');
    setTimeout(function () {
      overlay.classList.add('fm-intro-gone');
    }, 600);
  }

  function initIntro(force) {
    const overlay = document.getElementById('fmIntroOverlay');
    const gif = document.getElementById('fmIntroGif');
    if (!overlay || !gif) return;

    let alreadySeen = false;
    try { alreadySeen = sessionStorage.getItem(SESSION_KEY) === '1'; } catch (e) {}
    if (alreadySeen && !force) {
      overlay.classList.add('fm-intro-gone');
      return;
    }

    if (force) {
      const baseSrc = gif.getAttribute('data-src') || gif.getAttribute('src') || 'assets/intro.webp';
      gif.setAttribute('data-src', baseSrc);
      gif.src = '';
      gif.src = baseSrc;
    }

    overlay.dataset.done = '0';
    overlay.classList.remove('fm-intro-gone', 'fm-intro-exit', 'is-playing');
    document.body.classList.add('fm-intro-locked');
    void overlay.offsetWidth;
    overlay.classList.add('is-playing');

    clearTimeout(overlay._fmTimer);
    overlay._fmTimer = setTimeout(function () {
      finishIntro(overlay);
    }, DURATION_MS);
  }

  window.FHRYDL_INTRO = {
    play: function () { initIntro(true); },
    skip: function () { finishIntro(document.getElementById('fmIntroOverlay')); }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { initIntro(false); });
  } else {
    initIntro(false);
  }
})();