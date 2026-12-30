// FHRYDL MARKET — Shared UI & Page Controllers
(function () {
  let PAGE = document.body.dataset.page || 'login';
  let LAST_APP_PAGE = 'login';
  let ROUTE_PARAMS = new URLSearchParams();
  let newsRenderTimer = null;
  let newsLoadTimer = null;
  let mt5ListenerBound = false;
  let calcMt5ListenerBound = false;
  let histListenerBound = false;

  const PAGE_META = {
    login: { title: 'Login — FHRYDL MARKET', heading: 'Login', view: 'login', protected: false },
    register: { title: 'Buat Akun — FHRYDL MARKET', heading: 'Buat Akun', view: 'login', protected: false },
    forgot: { title: 'Lupa Sandi — FHRYDL MARKET', heading: 'Lupa Sandi', view: 'login', protected: false },
    'reset-password': { title: 'Password Baru — FHRYDL MARKET', heading: 'Password Baru', view: 'login', protected: false },
    'verify-email': { title: 'Verifikasi Email — FHRYDL MARKET', heading: 'Verifikasi Email', view: 'login', protected: false },
    dashboard: { title: 'Dashboard — FHRYDL MARKET', heading: 'Dashboard', view: 'app', protected: true },
    signals: { title: 'Sinyal Live — FHRYDL MARKET', heading: 'Sinyal Live', view: 'app', protected: true },
    symbols: { title: 'Simbol MT5 — FHRYDL MARKET', heading: 'Simbol MT5', view: 'app', protected: true },
    news: { title: 'News — FHRYDL MARKET', heading: 'News', view: 'app', protected: true },
    indicators: { title: 'Indikator MTF — FHRYDL MARKET', heading: 'Indikator MTF', view: 'app', protected: true },
    mt5: { title: 'Tautkan Akun MT5 — FHRYDL MARKET', heading: 'Tautkan Akun MT5', view: 'app', protected: true },
    bot: { title: 'Bot Trading AI — FHRYDL MARKET', heading: 'Bot Trading AI', view: 'app', protected: true },
    history: { title: 'Riwayat & Stats — FHRYDL MARKET', heading: 'Riwayat & Stats', view: 'app', protected: true },
    calculator: { title: 'Kalkulator Lot — FHRYDL MARKET', heading: 'Kalkulator Lot', view: 'app', protected: true },
    settings: { title: 'Pengaturan — FHRYDL MARKET', heading: 'Pengaturan', view: 'app', protected: true },
    terms: { title: 'Syarat dan Ketentuan — FHRYDL MARKET', heading: 'Syarat dan Ketentuan', view: 'legal', protected: false },
    agreement: { title: 'Persetujuan Pengguna — FHRYDL MARKET', heading: 'Persetujuan Pengguna', view: 'legal', protected: false },
    privacy: { title: 'Kebijakan Privasi — FHRYDL MARKET', heading: 'Kebijakan Privasi', view: 'legal', protected: false },
    faq: { title: 'FAQ — FHRYDL MARKET', heading: 'FAQ', view: 'legal', protected: false }
  };

  function parseRouteFromLocation() {
    let rawHash = (window.location.hash || '').replace(/^#/, '');
    let pagePart = rawHash;
    let queryPart = '';
    const qIdx = rawHash.indexOf('?');
    if (qIdx !== -1) {
      pagePart = rawHash.slice(0, qIdx);
      queryPart = rawHash.slice(qIdx + 1);
    }
    const clean = pagePart.replace(/^\/+/, '').replace(/\.html$/i, '').toLowerCase();
    const params = new URLSearchParams(queryPart || window.location.search.replace(/^\?/, ''));
    // Support legacy pathname like /dashboard or /dashboard.html
    let finalPage = PAGE_META[clean] ? clean : '';
    if (!finalPage) {
      const pathClean = (window.location.pathname || '').replace(/^\/+/, '').replace(/\.html$/i, '').toLowerCase();
      if (pathClean && pathClean !== 'index' && PAGE_META[pathClean]) {
        finalPage = pathClean;
      } else {
        finalPage = 'login';
      }
    }
    return { page: finalPage, params };
  }

  function buildHashUrl(page, params) {
    const qs = params ? new URLSearchParams(params).toString() : '';
    return '#' + page + (qs ? '?' + qs : '');
  }
  const TIMEFRAMES = ['M15','H1','H4','D1'];
  const SYM_CATS = ['ALL','Major','Minor','Exotic','Metals','Energy','Indices','Crypto','Stocks'];

  function seeded(idx, salt = 1) {
    const x = Math.sin(idx * 12.9898 + salt * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }
  function lsGet(k, fb = null) {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; }
  }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function fmtPrice(p, d) { return Number(p).toFixed(d); }

  const symbols = (window.RAW_SYMBOLS || []).map((r, i) => {
    const [symbol, cat, price, digits, pip, spread] = r;
    const chg = Number(((seeded(i, 2) - 0.46) * 2.4).toFixed(2));
    const rsi = Math.round(28 + seeded(i, 3) * 48);
    const macd = seeded(i, 4) > 0.48 ? 'BULLISH' : 'BEARISH';
    const emaTrend = chg > 0.25 ? 'UPTREND' : (chg < -0.25 ? 'DOWNTREND' : 'SIDEWAYS');
    let signal = 'WAIT', conf = Math.round(52 + seeded(i, 5) * 42);
    if (rsi < 44 && macd === 'BULLISH') { signal = 'BUY'; conf = Math.max(conf, 76); }
    else if (rsi > 56 && macd === 'BEARISH') { signal = 'SELL'; conf = Math.max(conf, 76); }
    else if (chg > 0.4 && macd === 'BULLISH') { signal = 'BUY'; conf = Math.max(conf, 72); }
    else if (chg < -0.4 && macd === 'BEARISH') { signal = 'SELL'; conf = Math.max(conf, 72); }
    else conf = Math.min(conf, 66);
    const slPips = cat === 'Crypto' ? 85 : cat === 'Indices' ? 60 : cat === 'Metals' ? 45 : 28;
    const dir = signal === 'SELL' ? -1 : 1;
    return {
      symbol, cat, price, digits, pip, spread, change: chg, rsi, macd, emaTrend, signal, conf,
      tf: TIMEFRAMES[i % TIMEFRAMES.length],
      entry: price, sl: price - dir * slPips * pip,
      tp1: price + dir * slPips * 1.2 * pip,
      tp2: price + dir * slPips * 2.0 * pip,
      tp3: price + dir * slPips * 3.0 * pip,
      slPips, adx: Math.round(18 + seeded(i, 6) * 28),
      stoch: Math.round(15 + seeded(i, 7) * 70),
      atr: Number((slPips * 0.6 * pip).toFixed(digits))
    };
  });

  const state = {
    symbols,
    news: (window.DEFAULT_NEWS || []).map(n => ({ ...n })),
    history: [],
    symCat: 'ALL',
    liveTick: true,
    masterNewsAlert: true,
    mt5: null,
    liveCandles: []
  };
  window.FHRYDL_APP = { symbols, state };

  function applyLiveQuote(q) {
    if (!q || !q.symbol || q.bid == null) return;
const symName = (window.FHRYDL_LIVE && window.FHRYDL_LIVE.normalizeSymbol)
      ? window.FHRYDL_LIVE.normalizeSymbol(q.symbol)
      : String(q.symbol).toUpperCase().replace(/(\.[A-Za-z0-9]{1,8}|_[A-Za-z0-9]{1,6}|-[A-Za-z0-9]{1,6}|\+)$/, '');
    const s = state.symbols.find(x => x.symbol === symName);
    if (!s) return;
    const price = Number(q.bid);
    if (!Number.isFinite(price) || price <= 0) return;

    s.price = price;
    s.bid = price;
    s.ask = q.ask != null && Number(q.ask) > 0 ? Number(q.ask) : price;
    if (q.spread != null && Number.isFinite(Number(q.spread))) {
      s.spread = Number(q.spread);
    } else if (s.ask > s.bid && s.pip > 0) {
      s.spread = Number(((s.ask - s.bid) / s.pip).toFixed(1));
    }
    if (q.change != null && Number.isFinite(Number(q.change))) {
      s.change = Number(q.change);
    }
    s.isLive = true;
    s.source = q.source || 'live';

    const dir = s.signal === 'SELL' ? -1 : 1;
    s.entry = price;
    s.sl = price - dir * s.slPips * s.pip;
    s.tp1 = price + dir * s.slPips * 1.2 * s.pip;
    s.tp2 = price + dir * s.slPips * 2.0 * s.pip;
    s.tp3 = price + dir * s.slPips * 3.0 * s.pip;
  }

  let uiRefreshTimer = null;
  function scheduleLiveUiRefresh() {
    if (uiRefreshTimer) return;
    uiRefreshTimer = setTimeout(() => {
      uiRefreshTimer = null;
      renderTicker();
      if (PAGE === 'symbols' && window.renderSymbols) {
        window.renderSymbols();
      } else if (PAGE === 'indicators' && window.renderIndicatorsLiveTick) {
        window.renderIndicatorsLiveTick();
      }
    }, 350);
  }

  window.refreshIcons = function () {
    if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
  };
  window.showToast = function (msg, type = 'ok') {
    let wrap = document.getElementById('toastWrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'toastWrap';
      wrap.className = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  };
  window.openModal = function (id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  };
  window.closeModal = function (id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  };
  window.openDonateModal = function () { openModal('donateModal'); };
  window.copyText = function (txt, label = 'Disalin') {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => showToast(label, 'ok')).catch(() => fallbackCopy(txt, label));
    } else fallbackCopy(txt, label);
  };
  function fallbackCopy(txt, label) {
    const ta = document.createElement('textarea');
    ta.value = txt; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); showToast(label, 'ok'); } catch (e) {}
    ta.remove();
  }
  window.toggleSidebar = function (force) {
    const sb = document.getElementById('sidebar');
    const bd = document.getElementById('sidebarBackdrop');
    if (!sb || !bd) return;
    const open = typeof force === 'boolean' ? force : !sb.classList.contains('open');
    sb.classList.toggle('open', open);
    bd.classList.toggle('show', open);
  };

  function footerHtml() {
    return `
      <footer class="page-footer">
        <div class="footer-legal-links">
          <a class="footer-link" href="#terms" onclick="return navigateTo('terms', null, event)">Syarat dan Ketentuan</a>
          <a class="footer-link" href="#agreement" onclick="return navigateTo('agreement', null, event)">Persetujuan Pengguna</a>
          <a class="footer-link" href="#privacy" onclick="return navigateTo('privacy', null, event)">Kebijakan Privasi</a>
          <a class="footer-link" href="#faq" onclick="return navigateTo('faq', null, event)">FAQ</a>
        </div>
        <p class="footer-copy">© 2026 Fahriyadhil Uhya. Hak cipta dilindungi.</p>
        <p class="info-sent"><small>Created by Fhrydl · Fhrydlmarket.my.id</small></p>
        <div class="footer-socials" aria-label="Media sosial">
          <a class="social-link" href="https://instagram.com/hyyfhri" target="_blank" rel="noopener noreferrer" title="Instagram: @hyyfhri" aria-label="Instagram @hyyfhri">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/></svg>
          </a>
          <a class="social-link" href="https://wa.me/62882016233203" target="_blank" rel="noopener noreferrer" title="WhatsApp: 62882016233203" aria-label="WhatsApp">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
          </a>
          <a class="social-link" href="https://t.me/Fhrydl" target="_blank" rel="noopener noreferrer" title="Telegram: @Fhrydl" aria-label="Telegram">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.665 3.717l-17.73 6.837c-1.21.486-1.203 1.161-.222 1.462l4.552 1.42 10.532-6.645c.498-.303.953-.14.579.192l-8.533 7.701h-.002l.002.001-.314 4.692c.46 0 .663-.211.921-.46l2.211-2.15 4.599 3.397c.848.467 1.457.227 1.668-.785l3.019-14.228c.309-1.239-.473-1.8-1.282-1.434z"/></svg>
          </a>
          <a class="social-link" href="https://discord.gg/fJA8KKxD" target="_blank" rel="noopener noreferrer" title="Discord: @fhrydl_" aria-label="Discord">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>
          </a>
          <a class="social-link" href="https://github.com/Fhrydl" target="_blank" rel="noopener noreferrer" title="GitHub: Fhrydl" aria-label="GitHub">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>
          </a>
        </div>
        <button type="button" class="btn-donate" onclick="openDonateModal()">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/></svg>
          <span>Donasi</span>
        </button>
      </footer>
      `;
  }

  function injectFooter() {
    document.querySelectorAll('.footer-slot').forEach(slot => {
      slot.innerHTML = footerHtml();
    });
    const singleSlot = document.getElementById('footerSlot');
    if (singleSlot) singleSlot.innerHTML = footerHtml();
  }

  function injectShell() {
    const shellSlot = document.getElementById('sidebarSlot');
    if (!shellSlot) return;
    const activeCount = state.symbols.filter(s => s.signal !== 'WAIT').length;
    const highNews = state.news.filter(n => n.impact === 'HIGH').length;
    const item = (href, key, icon, label, badge) =>
      `<a class="nav-item ${PAGE === key ? 'active' : ''}" data-nav="${key}" href="#${key}" onclick="return navigateTo('${key}', null, event)" style="text-decoration:none"><span class="nav-icon"><i data-lucide="${icon}"></i></span><span>${label}</span>${badge ? `<span class="nav-badge">${badge}</span>` : ''}</a>`;

    shellSlot.innerHTML = `
      <aside class="sidebar" id="sidebar" aria-label="Menu navigasi">
        <div class="sidebar-brand">
          <div class="sidebar-logo"> 
          <img src="/assets/logo-fm.jpg" alt="Logo FM" class="sidebar-logo-img" /> </div>
          <div class="sidebar-brand-text">
            <strong>FHRYDL MARKET</strong>
            <span>MT5 Signal Hub</span>
          </div>
        </div>
        <nav class="sidebar-nav">
          <div>
            <div class="nav-group-label">Utama</div>
            <div class="nav-list">
              ${item('#dashboard','dashboard','layout-dashboard','Dashboard')}
              ${item('#signals','signals','zap','Sinyal Live',activeCount)}
              ${item('#symbols','symbols','globe','Simbol MT5',state.symbols.length)}
              ${item('#news','news','newspaper','News & Prediksi',highNews)}
            </div>
          </div>
          <div>
            <div class="nav-group-label">Analisa</div>
            <div class="nav-list">
              ${item('#indicators','indicators','trending-up','Indikator MTF')}
              ${item('#mt5','mt5','link-2','Akun MT5')}
              ${item('#bot','bot','bot','Bot AI Auto','Soon')}
              ${item('#history','history','history','Riwayat & Stats')}
              ${item('#calculator','calculator','calculator','Kalkulator Lot')}
            </div>
          </div>
          <div>
            <div class="nav-group-label">Akun</div>
            <div class="nav-list">
              ${item('#settings','settings','settings','Pengaturan')}
              <button type="button" class="nav-item" onclick="window.FHRYDL_AUTH.logout()"><span class="nav-icon"><i data-lucide="log-out"></i></span><span>Logout</span></button>
            </div>
          </div>
        </nav>
      </aside>
      <div class="sidebar-backdrop" id="sidebarBackdrop" onclick="toggleSidebar(false)"></div>
    `;
  }

  function renderTicker() {
    const el = document.getElementById('tickerTrack');
    if (!el) return;
    const featured = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'USOIL', 'US30', 'NAS100', 'BTCUSD', 'ETHUSD', 'SOLUSD'];
    const items = featured
      .map(sym => state.symbols.find(s => s.symbol === sym))
      .filter(Boolean);
    const list = items.length ? items : state.symbols.slice(0, 10);
    const html = list.map(s => {
      const up = Number(s.change || 0) >= 0;
      const cls = up ? 'tick-up' : 'tick-dn';
      const sign = up ? '+' : '';
      return `<span class="tick-item" onclick="navigateTo('indicators',{sym:'${s.symbol}'})"><strong>${s.symbol}</strong><span>${fmtPrice(s.price, s.digits)}</span><span class="${cls}">${sign}${Number(s.change || 0).toFixed(2)}%</span></span>`;
    }).join('');
    el.innerHTML = html + html;
  }

    function getMarketStatus(cat, now = new Date()) {
    const c = String(cat || '').toLowerCase();
    if (c === 'crypto') {
      return { open: true, label: 'BUKA 24/7', note: 'Aktif nonstop' };
    }

    const day = now.getUTCDay(); // 0=Min, 1=Sen, ..., 5=Jum, 6=Sab
    const mins = now.getUTCHours() * 60 + now.getUTCMinutes();

    if (c === 'stocks') {
      const isWeekday = day >= 1 && day <= 5;
      const isOpen = isWeekday && mins >= (14 * 60 + 30) && mins < (21 * 60);
      return isOpen
        ? { open: true, label: 'BUKA', note: 'Sesi reguler AS aktif' }
        : { open: false, label: 'TUTUP', note: 'Di luar jam bursa saham AS (Sen–Jum)' };
    }

    const closedWeekend =
      (day === 5 && mins >= 22 * 60) ||
      day === 6 ||
      (day === 0 && mins < 22 * 60);

    if (closedWeekend) {
      return { open: false, label: 'TUTUP', note: 'Libur akhir pekan (buka Senin pagi WIB)' };
    }

    return { open: true, label: 'BUKA', note: 'Pasar aktif' };
  }

  function updateClock() {
    const pill = document.getElementById('clockPill');
    const now = new Date();
    const wib = new Date(now.getTime() + (now.getTimezoneOffset() + 420) * 60000);
    const h = wib.getHours();
    if (pill) pill.textContent = `${String(h).padStart(2,'0')}:${String(wib.getMinutes()).padStart(2,'0')} WIB`;
    const sg = document.getElementById('sessionGrid');
    if (sg) {
      const fxOpen = getMarketStatus('Major', now).open;
      const sessions = [
        { name:'Sydney', range:'04:00-13:00', open: fxOpen && h>=4 && h<13 },
        { name:'Tokyo', range:'06:00-15:00', open: fxOpen && h>=6 && h<15 },
        { name:'London', range:'14:00-23:00', open: fxOpen && h>=14 && h<23 },
        { name:'New York', range:'19:00-04:00', open: fxOpen && (h>=19 || h<4) }
      ];
      sg.innerHTML = sessions.map(s => `<div class="session-box ${s.open?'open':''}"><div style="display:flex;justify-content:space-between;align-items:center"><strong>${s.name}</strong><span class="badge ${s.open?'buy':'wait'}">${s.open?'OPEN':'TUTUP'}</span></div><div class="muted" style="margin-top:4px;font-size:0.65rem">${s.range} WIB${fxOpen?'':' · Akhir pekan'}</div></div>`).join('');
    }
  }

    function signalCardHtml(s) {
    const cCls = s.signal==='BUY'?'buy-card':s.signal==='SELL'?'sell-card':'wait-card';
    const bCls = s.signal==='BUY'?'buy':s.signal==='SELL'?'sell':'wait';
    const fCls = s.signal==='BUY'?'high':s.signal==='SELL'?'sell':'';
    const mkt = getMarketStatus(s.cat);
    const mktBadge = `<span class="badge ${mkt.open?'buy':'sell'}">${mkt.open?'PASAR BUKA':'PASAR TUTUP'}</span>`;
    return `<div class="signal-card ${cCls} ${mkt.open?'':'is-closed'}">
      <div class="signal-top"><div><div class="sym-name">${s.symbol}</div><div class="muted">${s.cat} · ${s.tf} · RSI ${s.rsi}</div></div><div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px"><span class="badge ${bCls}">${s.signal}</span>${mktBadge}</div></div>
      ${mkt.open?'':`<div class="market-closed-note">Pasar sedang tutup — ${mkt.note}.</div>`}
      <div class="price-grid">
        <div><span>ENTRY</span><strong>${fmtPrice(s.entry,s.digits)}</strong></div>
        <div><span>STOP LOSS</span><strong class="text-bad">${fmtPrice(s.sl,s.digits)}</strong></div>
        <div><span>TP 1</span><strong class="text-good">${fmtPrice(s.tp1,s.digits)}</strong></div>
        <div><span>TP 2</span><strong class="text-good">${fmtPrice(s.tp2,s.digits)}</strong></div>
      </div>
      <div><div style="display:flex;justify-content:space-between;font-size:0.68rem;font-weight:700;margin-bottom:4px"><span>Skor Indikator</span><span>${s.conf}%</span></div><div class="conf-bar"><div class="conf-fill ${fCls}" style="width:${s.conf}%"></div></div></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <a class="btn sm" href="#indicators?sym=${s.symbol}" onclick="return navigateTo('indicators',{sym:'${s.symbol}'},event)">Chart</a>
        <button type="button" class="sm secondary" onclick="copySignal('${s.symbol}')">Salin</button>
        <a class="btn sm amber" href="#calculator?sym=${s.symbol}&sl=${s.slPips}" onclick="return navigateTo('calculator',{sym:'${s.symbol}',sl:'${s.slPips}'},event)">Lot</a>
      </div>
    </div>`;
  }
  
  window.copySignal = function (sym) {
    const s = state.symbols.find(x => x.symbol === sym);
    if (!s) return;
    copyText(`FHRYDL MARKET | ${s.symbol} (${s.tf})\nArah: ${s.signal} (${s.conf}%)\nEntry: ${fmtPrice(s.entry,s.digits)}\nSL: ${fmtPrice(s.sl,s.digits)}\nTP1: ${fmtPrice(s.tp1,s.digits)}\nTP2: ${fmtPrice(s.tp2,s.digits)}`, `Sinyal ${s.symbol} disalin`);
  };

  function drawEquity() {
    const canvas = document.getElementById('equityCanvas');
    if (!canvas) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(260, rect.width), h = Math.max(180, rect.height);
    canvas.width = w * dpr; canvas.height = h * dpr;
    const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
    const pts = [0,38,72,54,118,165,142,227,312,284,369,454,488];
    const pad = { l:42, r:16, t:18, b:26 }, maxV = Math.max(...pts)*1.1;
    ctx.strokeStyle = '#e5e9ef'; ctx.lineWidth = 1;
    for (let i=0;i<=4;i++){
      const y = pad.t + (h-pad.t-pad.b)*(i/4);
      ctx.beginPath(); ctx.moveTo(pad.l,y); ctx.lineTo(w-pad.r,y); ctx.stroke();
      ctx.fillStyle='#5b6472'; ctx.font='600 10px "IBM Plex Mono",monospace';
      ctx.fillText('+'+Math.round(maxV*(1-i/4)), 6, y+3);
    }
    const xs = (w-pad.l-pad.r)/(pts.length-1);
    const yp = v => pad.t + (h-pad.t-pad.b)*(1-v/maxV);
    ctx.beginPath(); ctx.moveTo(pad.l, yp(0));
    pts.forEach((v,i)=>ctx.lineTo(pad.l+i*xs, yp(v)));
    ctx.lineTo(pad.l+(pts.length-1)*xs, h-pad.b); ctx.closePath();
    ctx.fillStyle='rgba(133,211,223,0.28)'; ctx.fill();
    ctx.beginPath();
    pts.forEach((v,i)=>{ const x=pad.l+i*xs, y=yp(v); i?ctx.lineTo(x,y):ctx.moveTo(x,y); });
    ctx.strokeStyle='#1e1e1e'; ctx.lineWidth=2.5; ctx.stroke();
  }

  function initPage() {
    state.aiSignals = state.aiSignals || {};
    const AI_SIGNAL_PAIRS = [
      { symbol: 'EURUSD', cat: 'Major', label: 'EUR/USD' },
      { symbol: 'GBPUSD', cat: 'Major', label: 'GBP/USD' },
      { symbol: 'USDJPY', cat: 'Major', label: 'USD/JPY' },
      { symbol: 'AUDUSD', cat: 'Major', label: 'AUD/USD' },
      { symbol: 'XAUUSD', cat: 'Metals', label: 'XAU/USD (Gold)' },
      { symbol: 'XAGUSD', cat: 'Metals', label: 'XAG/USD (Silver)' },
      { symbol: 'USOIL',  cat: 'Energy', label: 'USOIL (WTI)' },
      { symbol: 'UKOIL',  cat: 'Energy', label: 'UKOIL (Brent)' },
      { symbol: 'US30',   cat: 'Indices', label: 'US30 (Dow Jones)' },
      { symbol: 'NAS100', cat: 'Indices', label: 'NAS100' },
      { symbol: 'SPX500', cat: 'Indices', label: 'SPX500' },
      { symbol: 'BTCUSD', cat: 'Crypto', label: 'BTC/USDT' },
      { symbol: 'ETHUSD', cat: 'Crypto', label: 'ETH/USDT' },
      { symbol: 'SOLUSD', cat: 'Crypto', label: 'SOL/USDT' },
      { symbol: 'AAPL',   cat: 'Stocks', label: 'AAPL (Apple)' },
      { symbol: 'NVDA',   cat: 'Stocks', label: 'NVDA (NVIDIA)' }
    ];

    async function fetchAiSignal(symbol, tf = 'H1', force = false) {
      const key = `${symbol}_${tf}`;
      if (!force && state.aiSignals[key] && Date.now() - state.aiSignals[key]._ts < 120000) {
        return state.aiSignals[key];
      }
      const res = await fetch(`/api/ai-signal?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}${force ? '&force=1' : ''}`);
      const data = await res.json();
      if (data && data.ok) {
        data._ts = Date.now();
        state.aiSignals[key] = data;
        // Sinkronkan harga & indikator ke state.symbols
        const s = state.symbols.find(x => x.symbol === symbol);
        if (s) {
          s.price = data.price;
          s.entry = data.entry;
          s.sl = data.sl;
          s.tp1 = data.tp1;
          s.tp2 = data.tp2;
          s.signal = data.signal;
          s.conf = data.confidence;
          if (data.indicators) {
            s.rsi = data.indicators.rsi14;
            s.emaTrend = data.indicators.emaTrend;
            s.macd = data.indicators.macd?.trend || s.macd;
          }
        }
        return data;
      }
      return null;
    }

    function aiCardHtml(item, tf, data) {
      const base = state.symbols.find(x => x.symbol === item.symbol) || { digits: 4, pip: 0.0001, slPips: 30, price: 0, entry: 0, sl: 0, tp1: 0, tp2: 0, rsi: '-', signal: 'WAIT', conf: 50, cat: item.cat };
      const sig = data ? data.signal : base.signal;
      const conf = data ? data.confidence : base.conf;
      const digits = data ? data.digits : base.digits;
      const entry = data ? data.entry : base.entry;
      const sl = data ? data.sl : base.sl;
      const tp1 = data ? data.tp1 : base.tp1;
      const tp2 = data ? data.tp2 : base.tp2;
      const rsi = data?.indicators?.rsi14 ?? base.rsi;
      const cCls = sig === 'BUY' ? 'buy-card' : sig === 'SELL' ? 'sell-card' : 'wait-card';
      const bCls = sig === 'BUY' ? 'buy' : sig === 'SELL' ? 'sell' : 'wait';
      const fCls = sig === 'BUY' ? 'high' : sig === 'SELL' ? 'sell' : '';
      const mkt = getMarketStatus(item.cat);
      const mktBadge = `<span class="badge ${mkt.open ? 'buy' : 'sell'}">${mkt.open ? 'PASAR BUKA' : 'TUTUP'}</span>`;
      const providerLabel = data ? (data.aiLabel || 'AI Gratis') : 'Memuat analisa AI...';
      const sourceLabel = data ? String(data.source || '').toUpperCase() : 'LIVE';
      const summary = data ? data.summary : 'Mengambil OHLCV real-time & menghitung indikator teknikal...';
      return `<div class="signal-card ${cCls} ${mkt.open ? '' : 'is-closed'}" data-ai-card="${item.symbol}_${tf}">
        <div class="signal-top">
          <div>
            <div class="sym-name">${item.label || item.symbol}</div>
            <div class="muted">${item.cat} · ${tf} · RSI ${rsi}</div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
            <span class="badge ${bCls}">${sig}</span>
            ${mktBadge}
          </div>
        </div>
        <div class="price-grid">
          <div><span>ENTRY</span><strong>${fmtPrice(entry, digits)}</strong></div>
          <div><span>STOP LOSS</span><strong class="text-bad">${fmtPrice(sl, digits)}</strong></div>
          <div><span>TP 1</span><strong class="text-good">${fmtPrice(tp1, digits)}</strong></div>
          <div><span>TP 2</span><strong class="text-good">${fmtPrice(tp2, digits)}</strong></div>
        </div>
        <div>
          <div style="display:flex;justify-content:space-between;font-size:0.68rem;font-weight:700;margin-bottom:4px">
            <span>Skor Keyakinan AI</span><span>${conf}%</span>
          </div>
          <div class="conf-bar"><div class="conf-fill ${fCls}" style="width:${conf}%"></div></div>
        </div>
        <div class="ai-note">${summary}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <a class="btn sm" href="#indicators?sym=${item.symbol}" onclick="return navigateTo('indicators',{sym:'${item.symbol}'},event)">Chart</a>
          <button type="button" class="sm secondary" onclick="refreshOneAiSignal('${item.symbol}','${tf}')">Analisa AI</button>
          <button type="button" class="sm secondary" onclick="copySignal('${item.symbol}')">Salin</button>
          <a class="btn sm amber" href="#calculator?sym=${item.symbol}&sl=${base.slPips || 30}" onclick="return navigateTo('calculator',{sym:'${item.symbol}',sl:'${base.slPips || 30}'},event)">Lot</a>
        </div>
      </div>`;
    }

    function renderAiSignalGrid(gridEl, pairs, tf, force = false) {
      if (!gridEl) return;
      if (!pairs.length) {
        gridEl.innerHTML = '<p class="muted">Tidak ada simbol sesuai filter.</p>';
        return;
      }
      gridEl.innerHTML = pairs.map(item => aiCardHtml(item, tf, state.aiSignals[`${item.symbol}_${tf}`] || null)).join('');
      pairs.forEach(item => {
        fetchAiSignal(item.symbol, tf, force).then(data => {
          if (!data) return;
          const card = gridEl.querySelector(`[data-ai-card="${item.symbol}_${tf}"]`);
          if (card) {
            const tmp = document.createElement('div');
            tmp.innerHTML = aiCardHtml(item, tf, data);
            card.replaceWith(tmp.firstElementChild);
          }
          if (PAGE === 'dashboard') updateDashboardKpis();
        }).catch(() => {});
      });
    }

    window.refreshOneAiSignal = async function (symbol, tf = 'H1') {
      if (window.showToast) showToast(`Menganalisa ${symbol} (${tf}) dengan AI...`, 'ok');
      const data = await fetchAiSignal(symbol, tf, true).catch(() => null);
      if (!data) {
        if (window.showToast) showToast(`Gagal menganalisa ${symbol}`, 'err');
        return;
      }
      const card = document.querySelector(`[data-ai-card="${symbol}_${tf}"]`);
      const item = AI_SIGNAL_PAIRS.find(p => p.symbol === symbol) || { symbol, cat: 'Major', label: symbol };
      if (card) {
        const tmp = document.createElement('div');
        tmp.innerHTML = aiCardHtml(item, tf, data);
        card.replaceWith(tmp.firstElementChild);
      }
      if (window.showToast) showToast(`Sinyal ${symbol}: ${data.signal} (${data.confidence}%)`, 'ok');
    };

    window.refreshAllAiSignals = function () {
      if (PAGE === 'signals' && window.renderSignals) {
        window.renderSignals(true);
      }
    };

    function updateDashboardKpis() {
      const vals = Object.values(state.aiSignals || {});
      const buyCount = vals.filter(v => v.signal === 'BUY').length;
      const sellCount = vals.filter(v => v.signal === 'SELL').length;
      const activeEl = document.getElementById('kpiActiveSignals');
      const subEl = document.getElementById('kpiBuySellSub');
      if (activeEl) activeEl.textContent = vals.length ? String(buyCount + sellCount) : String(state.symbols.filter(s => s.signal !== 'WAIT').length);
      if (subEl) subEl.textContent = vals.length ? `${buyCount} BUY · ${sellCount} SELL` : 'Live Market';
    }

    if (PAGE === 'dashboard') {
      updateDashboardKpis();
      document.getElementById('kpiHighImpact').textContent = `${state.news.filter(n => n.impact === 'HIGH').length} High Impact`;
      document.getElementById('kpiSymbols').textContent = state.symbols.length;
      const updateDashMt5 = (acc) => {
        const el = document.getElementById('kpiMt5Status');
        if (!el) return;
        if (acc && acc.connected !== false) {
          const bal = Number(acc.balance || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          el.textContent = `${acc.account_type || 'REAL'} ${acc.login} · $${bal}`;
        } else {
          el.textContent = 'MT5 Belum Tertaut';
        }
      };
      updateDashMt5(state.mt5);
      if (!mt5ListenerBound) { mt5ListenerBound = true; window.addEventListener('fhrydl:mt5-update', e => updateDashMt5(e.detail)); }
      const n0 = state.news[0];
      const newsEl = document.getElementById('dashNextNews');
      if (newsEl && n0) newsEl.textContent = `${n0.time} · ${n0.cur} ${n0.event} (${n0.pred})`;

      const dashGrid = document.getElementById('dashTopSignals');
      if (dashGrid && dashGrid.dataset.aiMounted !== '1') {
        dashGrid.dataset.aiMounted = '1';
        renderAiSignalGrid(dashGrid, AI_SIGNAL_PAIRS.slice(0, 6), 'H1', false);
      }
      drawEquity(); updateClock();
    }
    if (PAGE === 'signals') {
      window.renderSignals = function (force = false) {
        const q = (document.getElementById('sigSearch').value || '').toUpperCase().trim();
        const cat = document.getElementById('sigCatFilter').value;
        const dirEl = document.getElementById('sigDirFilter');
        const dir = dirEl ? dirEl.value : 'ALL';
        const tf = document.getElementById('sigTfFilter').value;
        const stEl = document.getElementById('sigStatusFilter');
        const st = stEl ? stEl.value : 'ALL';
        const activeTf = tf === 'ALL' ? 'H1' : tf;

        const list = AI_SIGNAL_PAIRS.filter(item => {
          const isOpen = getMarketStatus(item.cat).open;
          const cached = state.aiSignals[`${item.symbol}_${activeTf}`];
          const curDir = cached ? cached.signal : (state.symbols.find(x => x.symbol === item.symbol)?.signal || 'WAIT');
          return (!q || item.symbol.includes(q) || item.label.toUpperCase().includes(q)) &&
            (cat === 'ALL' || item.cat === cat) &&
            (dir === 'ALL' || curDir === dir) &&
            (st === 'ALL' || (st === 'OPEN' ? isOpen : !isOpen));
        });

        renderAiSignalGrid(document.getElementById('signalsGrid'), list, activeTf, force);
      };
      renderSignals(false);
    }
    if (PAGE === 'symbols') {
      const tabsEl = document.getElementById('symCatTabs');
      const tbodyEl = document.getElementById('symbolsBody');
      const countEl = document.getElementById('symFilteredCount');

      if (tabsEl) {
        tabsEl.innerHTML = SYM_CATS.map(c => `<button type="button" class="tab-btn ${state.symCat === c ? 'active' : ''}" onclick="setSymCat('${c}')">${c}</button>`).join('');
      }
      window.setSymCat = function (cat) {
        state.symCat = cat;
        if (tabsEl) {
          tabsEl.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.textContent === cat);
          });
        }
        renderSymbols();
      };
      window.renderSymbols = function () {
        if (!tbodyEl) return;
        const q = (document.getElementById('symSearch')?.value || '').toUpperCase().trim();
        const sort = document.getElementById('symSort')?.value || 'name';
        let list = state.symbols.filter(s =>
          (state.symCat === 'ALL' || s.cat === state.symCat) &&
          (!q || s.symbol.includes(q) || s.cat.toUpperCase().includes(q))
        );
        if (sort === 'conf') list = list.slice().sort((a, b) => (b.conf || 0) - (a.conf || 0));
        else if (sort === 'change') list = list.slice().sort((a, b) => (b.change || 0) - (a.change || 0));
        else list = list.slice().sort((a, b) => a.symbol.localeCompare(b.symbol));

        if (countEl) countEl.textContent = String(list.length);
        tbodyEl.innerHTML = list.map(s => {
          const mkt = getMarketStatus(s.cat);
          const bid = s.bid != null ? s.bid : s.price;
          const ask = s.ask != null ? s.ask : s.price;
          const chg = Number(s.change || 0);
          const chgCls = chg >= 0 ? 'text-good' : 'text-bad';
          const bCls = s.signal === 'BUY' ? 'buy' : s.signal === 'SELL' ? 'sell' : 'wait';
          return `<tr>
            <td><strong>${s.symbol}</strong>${s.isLive ? ' <span class="badge buy" style="font-size:0.55rem;padding:1px 5px">LIVE</span>' : ''}</td>
            <td><span class="badge cat">${s.cat}</span></td>
            <td><span class="badge ${mkt.open ? 'buy' : 'sell'}">${mkt.open ? 'BUKA' : 'TUTUP'}</span></td>
            <td>${fmtPrice(bid, s.digits)} / ${fmtPrice(ask, s.digits)}</td>
            <td>${s.spread}</td>
            <td class="${chgCls}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</td>
            <td>${s.rsi}</td>
            <td>${s.emaTrend}</td>
            <td><span class="badge ${bCls}">${s.signal}</span></td>
            <td>${s.conf}%</td>
            <td><a class="btn sm" href="#indicators?sym=${s.symbol}" onclick="return navigateTo('indicators',{sym:'${s.symbol}'},event)">Chart</a></td>
          </tr>`;
        }).join('') || '<tr><td colspan="11" class="muted">Tidak ada simbol sesuai filter.</td></tr>';
      };
      renderSymbols();
    }
    if (PAGE === 'news') {
      const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
      const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

      function toWibDate(d) {
        return new Date(d.getTime() + (d.getTimezoneOffset() + 420) * 60000);
      }

      function formatNewsSchedule(n) {
        const now = new Date();
        const target = new Date(now);
        if (n.date) {
          target.setTime(new Date(n.date).getTime());
        } else {
          target.setDate(now.getDate() + (n.dayOffset || 0));
          target.setHours(n.hour ?? 0, n.minute ?? 0, 0, 0);
        }

        const wib = toWibDate(target);
        const dayLabel = `${HARI[wib.getDay()]}, ${wib.getDate()} ${BULAN[wib.getMonth()]}`;
        const timeStr = `${String(wib.getHours()).padStart(2, '0')}:${String(wib.getMinutes()).padStart(2, '0')} WIB`;

        const diffMs = target.getTime() - now.getTime();
        const diffMin = Math.round(diffMs / 60000);
        let countdown = '';
        if (diffMin > 0) {
          const d = Math.floor(diffMin / 1440);
          const h = Math.floor((diffMin % 1440) / 60);
          const m = diffMin % 60;
          if (d > 0) countdown = `${d} hari ${h} jam lagi`;
          else if (h > 0) countdown = `${h} jam ${m} mnt lagi`;
          else countdown = `${m} mnt lagi`;
        } else if (diffMin >= -15) {
          countdown = 'Sedang rilis';
        } else {
          const ago = Math.abs(diffMin);
          const d = Math.floor(ago / 1440);
          const h = Math.floor((ago % 1440) / 60);
          const m = ago % 60;
          if (d > 0) countdown = `Lewat ${d} hari ${h} jam`;
          else countdown = h > 0 ? `Lewat ${h} jam ${m} mnt` : `Lewat ${m} mnt`;
        }

        return {
          dayTime: `${dayLabel} · ${timeStr}`,
          countdown,
          isSoon: diffMin >= -15 && diffMin <= 180,
          isPast: diffMin < -15
        };
      }

      async function loadLiveNews() {
        const badge = document.getElementById('newsSourceBadge');
        if (badge) {
          badge.className = 'pill demo';
          badge.textContent = 'Memuat berita...';
        }
        try {
          const r = await fetch('/api/live-news?force=0', { cache: 'no-store' });
          const data = await r.json();
          if (data && data.ok && Array.isArray(data.items) && data.items.length) {
            state.news = data.items;
            if (badge) {
              badge.className = 'pill live';
              badge.innerHTML = '<span class="dot"></span>LIVE NEWS';
            }
            renderNews();
            return;
          }
          throw new Error((data && data.error) || 'Data kosong');
        } catch (err) {
          if (badge) {
            badge.className = 'pill err';
            badge.textContent = 'Feed live sibuk — tampil data cadangan';
          }
          renderNews();
        }
      }

      window.renderNews = function () {
        const imp = document.getElementById('newsImpactFilter').value;
        const cur = document.getElementById('newsCurFilter').value;
        const list = state.news
          .filter(n => (imp === 'ALL' || n.impact === imp) && (cur === 'ALL' || n.cur === cur))
          .slice()
          .sort((a, b) => {
            const ta = a.date ? new Date(a.date).getTime() : 0;
            const tb = b.date ? new Date(b.date).getTime() : 0;
            return tb - ta;
          });

        const tbody = document.getElementById('newsBody');
        if (!list.length) {
          tbody.innerHTML = '<tr><td colspan="11" class="muted">Tidak ada berita untuk filter ini.</td></tr>';
          return;
        }

        tbody.innerHTML = list.map(n => {
          const sch = formatNewsSchedule(n);
          const act = n.action || 'WAIT';
          const actClass = act === 'BUY' ? 'buy' : act === 'SELL' ? 'sell' : 'wait';
          const actLabel = n.actionPair ? `${act} ${n.actionPair}` : act;
          return `<tr style="${sch.isPast ? 'opacity:0.6' : ''}">
            <td class="num"><strong>${sch.dayTime}</strong></td>
            <td class="${sch.isSoon ? 'text-warn' : 'muted'}"><strong>${sch.countdown}</strong></td>
            <td><span class="badge cat">${n.cur}</span></td>
            <td><span class="badge ${n.impact==='HIGH'?'high':n.impact==='MED'?'med':'low'}">${n.impact}</span></td>
            <td><strong>${n.event}</strong></td>
            <td><span class="badge ${actClass}">${actLabel}</span></td>
            <td class="num">${n.prev}</td>
            <td class="num">${n.forecast}</td>
            <td class="num text-good">${n.acc}%</td>
            <td>${n.source || 'Forex Factory'}</td>
            <td><button type="button" class="sm ${n.alert?'amber':'secondary'}" onclick="toggleNewsAlert('${n.id}')">${n.alert?'ON':'OFF'}</button></td>
          </tr>`;
        }).join('');
      };

      window.toggleNewsAlert = function (id) {
        const n = state.news.find(x => x.id === id);
        if (n) {
          n.alert = !n.alert;
          renderNews();
          showToast(`${n.event}: Alert ${n.alert ? 'ON' : 'OFF'}`, 'news');
        }
      };

      renderNews();
      loadLiveNews();
      if (newsRenderTimer) clearInterval(newsRenderTimer);
      if (newsLoadTimer) clearInterval(newsLoadTimer);
      newsRenderTimer = setInterval(() => { if (PAGE === 'news') renderNews(); }, 60000);
      newsLoadTimer = setInterval(() => { if (PAGE === 'news') loadLiveNews(); }, 15 * 60 * 1000);
    }
    if (PAGE === 'indicators') {
      const sel = document.getElementById('indSymbolSelect');
      const tfSel = document.getElementById('indTfSelect');
      sel.innerHTML = state.symbols.map(s => `<option value="${s.symbol}">${s.symbol} (${s.cat})</option>`).join('');
      const qSym = ROUTE_PARAMS.get('sym');
      sel.value = (qSym && state.symbols.some(s => s.symbol === qSym)) ? qSym : 'XAUUSD';

      let lwChart = null;

      window.renderIndicatorsLiveTick = function () {
        // Harga live otomatis disegarkan saat user mengganti simbol/TF atau menekan Analisa AI
      };

      function renderIndTable(ind) {
        const tbody = document.getElementById('indTableBody');
        if (!tbody || !ind) return;
        const rows = [
          ['EMA 20 / EMA 50', `${ind.ema20} / ${ind.ema50}`, ind.emaTrend],
          ['RSI (14)', `${ind.rsi14}`, ind.rsi14 < 35 ? 'OVERSOLD (BUY)' : ind.rsi14 > 65 ? 'OVERBOUGHT (SELL)' : 'NETRAL'],
          ['MACD (12,26,9)', `${ind.macd.value} (sig ${ind.macd.signal})`, ind.macd.trend],
          ['Stochastic (14)', `${ind.stoch14}`, ind.stoch14 < 25 ? 'OVERSOLD' : ind.stoch14 > 75 ? 'OVERBOUGHT' : 'NETRAL'],
          ['Bollinger Bands', `${ind.bollinger.lower} — ${ind.bollinger.upper}`, `Mid ${ind.bollinger.middle}`],
          ['ATR (14)', `${ind.atr14}`, 'Volatilitas'],
          ['Pivot Point', `P ${ind.pivot.p}`, `S1 ${ind.pivot.s1} · R1 ${ind.pivot.r1}`]
        ];
        tbody.innerHTML = rows.map(([k, v, sig]) => {
          const cls = /BULL|UPTREND|BUY|OVERSOLD/.test(sig) ? 'buy' : /BEAR|DOWNTREND|SELL|OVERBOUGHT/.test(sig) ? 'sell' : 'wait';
          return `<tr><td><strong>${k}</strong></td><td>${v}</td><td><span class="badge ${cls}">${sig}</span></td></tr>`;
        }).join('');
      }

      function renderAiBox(ai, digits) {
        const vb = document.getElementById('indVerdictBadge');
        const box = document.getElementById('indPivotBox');
        if (vb) {
          const sig = ai ? ai.signal : 'WAIT';
          vb.className = 'badge ' + (sig === 'BUY' ? 'buy' : sig === 'SELL' ? 'sell' : 'wait');
          vb.textContent = ai ? `${sig} · ${ai.confidence}%` : 'MEMUAT AI...';
        }
        if (box) {
          if (!ai) {
            box.innerHTML = '<div style="grid-column:1/-1" class="muted">Memuat analisa...</div>';
            return;
          }
          box.innerHTML = `
            <div><span>ENTRY</span><strong>${fmtPrice(ai.entry, digits)}</strong></div>
            <div><span>STOP LOSS</span><strong class="text-bad">${fmtPrice(ai.sl, digits)}</strong></div>
            <div><span>TP 1</span><strong class="text-good">${fmtPrice(ai.tp1, digits)}</strong></div>
            <div><span>TP 2</span><strong class="text-good">${fmtPrice(ai.tp2, digits)}</strong></div>
            <div style="grid-column:1/-1;text-align:left"><div class="ai-note">${ai.summary}</div></div>
          `;
        }
      }

      window.runIndicatorAi = async function (force = false) {
        const s = state.symbols.find(x => x.symbol === sel.value) || state.symbols[0];
        if (!s) return;
        const tf = tfSel ? tfSel.value : 'H1';
        renderAiBox(null, s.digits);
        const ai = await fetchAiSignal(s.symbol, tf, force).catch(() => null);
        if (ai) {
          renderAiBox(ai, ai.digits);
          if (ai.indicators) renderIndTable(ai.indicators);
        } else {
          const box = document.getElementById('indPivotBox');
          if (box) box.innerHTML = '<div style="grid-column:1/-1" class="muted">Gagal memuat analisa AI untuk simbol ini.</div>';
        }
      };

      window.renderIndicators = async function () {
        const s = state.symbols.find(x => x.symbol === sel.value) || state.symbols[0];
        if (!s) return;
        const tf = tfSel ? tfSel.value : 'H1';
        const chartEl = document.getElementById('indCandleChart');
        if (chartEl) {
          chartEl.innerHTML = '<div class="muted" style="padding:18px">Memuat candlestick real-time...</div>';
        }
        renderAiBox(null, s.digits);

        try {
          const r = await fetch(`/api/live-candles?symbol=${encodeURIComponent(s.symbol)}&tf=${encodeURIComponent(tf)}&limit=120`);
          const data = await r.json();
          if (data && data.ok && Array.isArray(data.candles) && data.candles.length && chartEl && window.LightweightCharts) {
            chartEl.innerHTML = '';
            if (lwChart) { try { lwChart.remove(); } catch (e) {} lwChart = null; }
            lwChart = LightweightCharts.createChart(chartEl, {
              width: chartEl.clientWidth || 640,
              height: 420,
              layout: { background: { color: '#ffffff' }, textColor: '#1e1e1e', fontFamily: 'IBM Plex Mono, monospace' },
              grid: { vertLines: { color: '#eef2f6' }, horzLines: { color: '#eef2f6' } },
              timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#d8e0ea' },
              rightPriceScale: { borderColor: '#d8e0ea' }
            });
            const candleSeries = lwChart.addCandlestickSeries({
              upColor: '#10b981', downColor: '#ef4444',
              borderUpColor: '#10b981', borderDownColor: '#ef4444',
              wickUpColor: '#10b981', wickDownColor: '#ef4444'
            });
            candleSeries.setData(data.candles.map(c => ({
              time: Math.floor(c.time / 1000),
              open: c.open, high: c.high, low: c.low, close: c.close
            })));
            if (data.indicators?.ema20Series) {
              const e20 = lwChart.addLineSeries({ color: '#0ea5e9', lineWidth: 2, title: 'EMA20' });
              e20.setData(data.indicators.ema20Series.map(p => ({ time: Math.floor(p.time / 1000), value: p.value })));
            }
            if (data.indicators?.ema50Series) {
              const e50 = lwChart.addLineSeries({ color: '#f59e0b', lineWidth: 2, title: 'EMA50' });
              e50.setData(data.indicators.ema50Series.map(p => ({ time: Math.floor(p.time / 1000), value: p.value })));
            }
            lwChart.timeScale().fitContent();
            if (data.indicators) renderIndTable(data.indicators);
            window.addEventListener('resize', () => {
              if (lwChart && chartEl) lwChart.applyOptions({ width: chartEl.clientWidth || 640 });
            });
          } else if (chartEl) {
            chartEl.innerHTML = `<div class="muted" style="padding:18px">${data?.message || 'Data candlestick belum tersedia untuk simbol ini.'}</div>`;
          }
        } catch (err) {
          if (chartEl) chartEl.innerHTML = '<div class="muted" style="padding:18px">Gagal mengambil data candle.</div>';
        }

        window.runIndicatorAi(false);
      };

      renderIndicators();
    }
    if (PAGE === 'mt5') {
      function setMt5Progress(pct, label, show = true) {
        const wrap = document.getElementById('mt5ProgressWrap');
        const bar = document.getElementById('mt5ProgressBar');
        const pctEl = document.getElementById('mt5ProgressPct');
        const lblEl = document.getElementById('mt5ProgressLabel');
        if (!wrap) return;
        wrap.classList.toggle('hidden', !show);
        if (bar) bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
        if (pctEl) pctEl.textContent = `${Math.round(pct)}%`;
        if (lblEl && label) lblEl.textContent = label;
      }

      window.connectMt5 = async function (e) {
        e.preventDefault();
        const login = document.getElementById('mt5Login').value.trim();
        const server = document.getElementById('mt5Server').value.trim();
        const passEl = document.getElementById('mt5Investor');
        const password = passEl ? passEl.value.trim() : '';
        const btn = document.getElementById('mt5SubmitBtn');
        if (!window.FHRYDL_LIVE) return;
        const msgEl = document.getElementById('mt5StatusMsg');
        if (msgEl) { msgEl.className = 'status hidden'; msgEl.textContent = ''; }
        
        if (btn) btn.disabled = true;
        let pct = 5;
        setMt5Progress(pct, 'Mengirim kredensial ke server broker...', true);

        const ticker = setInterval(() => {
          if (pct < 88) {
            pct = Math.min(88, pct + 3);
            setMt5Progress(pct, pct < 30 ? 'Mendaftarkan terminal cloud MT5...' : pct < 65 ? 'Menghubungkan ke server broker...' : 'Mengambil saldo & posisi asli...', true);
          }
        }, 700);

        try {
          const res = await window.FHRYDL_LIVE.connectMt5(login, server, password);
          let ready = Boolean(res.ready);
          let attempts = 0;

          while (!ready && attempts < 20) {
            attempts++;
            await new Promise(r => setTimeout(r, 2000));
            const checkRes = await window.FHRYDL_LIVE.refreshAccount(login, true);
            if (checkRes && checkRes.ready) {
              ready = true;
              break;
            }
          }

          clearInterval(ticker);
          if (ready) {
            setMt5Progress(100, 'Berhasil terhubung! Akun otomatis tersimpan.', true);
            showToast('Akun MT5 asli berhasil terhubung & tersimpan!', 'ok');
          } else {
            setMt5Progress(100, 'Akun tersimpan! Sinkronisasi broker aktif.', true);
            showToast('Akun MT5 berhasil disimpan.', 'ok');
          }
          document.getElementById('mt5Login').value = '';
          document.getElementById('mt5Server').value = '';
          if (passEl) passEl.value = '';
        } catch (err) {
          clearInterval(ticker);
          setMt5Progress(0, '', false);
          const msgEl = document.getElementById('mt5StatusMsg');
          if (msgEl) {
            msgEl.className = 'status err';
            msgEl.textContent = err.message || 'Gagal menautkan akun MT5';
          }
          showToast(err.message || 'Gagal menautkan akun MT5', 'err');
        } finally {
          if (btn) btn.disabled = false;
        }
      };
      window.disconnectMt5 = async function () {
        if (!window.FHRYDL_LIVE) return;
        try {
          await window.FHRYDL_LIVE.disconnectMt5();
          showToast('Akun MT5 diputuskan', 'ok');
        } catch (err) {
          showToast(err.message || 'Gagal memutuskan akun MT5', 'err');
        }
      };
      if (window.FHRYDL_LIVE) window.FHRYDL_LIVE.refreshAccount();
    }
    if (PAGE === 'history') {
      let histLoading = false;
      let histError = false;

      const fmtHistMoney = (val, cur = 'USD') => {
        const n = Number(val || 0);
        const sym = cur === 'EUR' ? '€' : cur === 'GBP' ? '£' : '$';
        return `${n < 0 ? '-' : ''}${sym}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      };

      window.renderHistory = function () {
        const f = (document.getElementById('histFilter') || {}).value || 'ALL';
        const acc = (window.FHRYDL_LIVE && window.FHRYDL_LIVE.state && window.FHRYDL_LIVE.state.account) || state.mt5 || null;
        const isConnected = Boolean(acc && acc.connected && acc.login);
        const cur = (acc && acc.currency) || 'USD';

        const pill = document.getElementById('histMt5Pill');
        if (pill) {
          if (isConnected) {
            pill.className = 'pill live';
            pill.textContent = `MT5 #${acc.login}${acc.server ? ' · ' + acc.server : ''}`;
          } else {
            pill.className = 'pill err';
            pill.textContent = 'BELUM TERHUBUNG';
          }
        }

        const sourceList = isConnected && Array.isArray(state.history) ? state.history : [];
        const rows = sourceList.filter(h => f === 'ALL' || h.status === f);
        const totalPips = Number(sourceList.reduce((a, b) => a + Number(b.pips || 0), 0).toFixed(1));
        const totalProfit = sourceList.reduce((a, b) => a + Number(b.profit || 0), 0);
        const wins = sourceList.filter(h => Number(h.profit || 0) >= 0 && (Number(h.profit || 0) > 0 || Number(h.pips || 0) > 0));

        const pipsEl = document.getElementById('histTotalPips');
        if (pipsEl) pipsEl.textContent = (totalPips >= 0 ? '+' : '') + totalPips;
        const profitEl = document.getElementById('histTotalProfit');
        if (profitEl) profitEl.textContent = fmtHistMoney(totalProfit, cur);
        const wrEl = document.getElementById('histWinRate');
        if (wrEl) wrEl.textContent = sourceList.length ? Math.round((wins.length / sourceList.length) * 100) + '%' : '0%';
        const cntEl = document.getElementById('histCount');
        if (cntEl) cntEl.textContent = sourceList.length;

        const tbody = document.getElementById('historyBody');
        if (!tbody) return;

        if (!isConnected) {
          tbody.innerHTML = '<tr><td colspan="9" class="muted">Akun MT5 belum ditautkan. <a href="#mt5" onclick="return navigateTo(\'mt5\', null, event)">Tautkan akun MT5</a> untuk melihat riwayat &amp; statistik asli.</td></tr>';
          return;
        }
        if (histLoading) {
          tbody.innerHTML = `<tr><td colspan="9" class="muted">Memuat riwayat transaksi dari akun MT5 #${acc.login}...</td></tr>`;
          return;
        }
        if (histError && !rows.length) {
          tbody.innerHTML = `<tr><td colspan="9" class="muted">Gagal memuat riwayat dari akun MT5 #${acc.login}. Klik <strong>Refresh</strong> untuk mencoba lagi.</td></tr>`;
          return;
        }
        if (!rows.length) {
          tbody.innerHTML = `<tr><td colspan="9" class="muted">Belum ada riwayat transaksi tertutup (90 hari terakhir) pada akun MT5 #${acc.login}.</td></tr>`;
          return;
        }
        tbody.innerHTML = rows.map(h => {
          const symLabel = h.symbol + (h.raw_symbol && h.raw_symbol !== h.symbol ? ` <span class="muted" style="font-size:0.72em">(${h.raw_symbol})</span>` : '');
          const pNum = Number(h.pips || 0);
          const profNum = Number(h.profit || 0);
          const lotVal = Number(h.volume || 0) > 0 ? Number(h.volume).toFixed(2) : '-';
          return `<tr><td class="num">${h.date}</td><td><strong>${symLabel}</strong></td><td><span class="badge ${h.dir==='BUY'?'buy':'sell'}">${h.dir}</span></td><td class="num">${lotVal}</td><td class="num">${h.entry}</td><td class="num">${h.exit}</td><td class="num ${pNum>=0?'text-good':'text-bad'}">${pNum>=0?'+':''}${pNum}</td><td class="num ${profNum>=0?'text-good':'text-bad'}">${fmtHistMoney(profNum, cur)}</td><td><span class="badge ${h.status==='TP HIT'?'buy':'sell'}">${h.status}</span></td></tr>`;
        }).join('');
      };

      window.refreshMt5History = async function () {
        if (!window.FHRYDL_LIVE || !window.FHRYDL_LIVE.loadMt5History) return;
        const btn = document.getElementById('histRefreshBtn');
        if (btn) btn.disabled = true;
        try {
          if (window.FHRYDL_LIVE.refreshAccount) await window.FHRYDL_LIVE.refreshAccount();
          await window.FHRYDL_LIVE.loadMt5History('', true);
        } finally {
          if (btn) btn.disabled = false;
        }
      };

      if (!histListenerBound) {
        histListenerBound = true;
        window.addEventListener('fhrydl:mt5-history', e => {
          const detail = e.detail;
          if (Array.isArray(detail)) {
            state.history = detail;
            histLoading = false;
            histError = false;
          } else if (detail && typeof detail === 'object') {
            if (Array.isArray(detail.history)) state.history = detail.history;
            histLoading = Boolean(detail.loading);
            histError = Boolean(detail.error);
          }
          if (PAGE === 'history' && window.renderHistory) renderHistory();
        });
        window.addEventListener('fhrydl:mt5-update', e => {
          state.mt5 = e.detail || null;
          if (PAGE === 'history' && window.renderHistory) renderHistory();
        });
      }

      if (window.FHRYDL_LIVE && window.FHRYDL_LIVE.state) {
        const activeAcc = window.FHRYDL_LIVE.state.account;
        if (activeAcc) state.mt5 = activeAcc;
        if (activeAcc && window.FHRYDL_LIVE.state.historyLoaded && window.FHRYDL_LIVE.state.historyLogin === String(activeAcc.login)) {
          state.history = window.FHRYDL_LIVE.state.history;
        } else {
          state.history = [];
        }
      }

      renderHistory();
      if (window.FHRYDL_LIVE && window.FHRYDL_LIVE.refreshAccount) {
        window.FHRYDL_LIVE.refreshAccount().then(() => {
          if (window.FHRYDL_LIVE.loadMt5History) window.FHRYDL_LIVE.loadMt5History();
        });
      } else if (window.FHRYDL_LIVE && window.FHRYDL_LIVE.loadMt5History) {
        window.FHRYDL_LIVE.loadMt5History();
      }
    }
    if (PAGE === 'calculator') {
      const sel = document.getElementById('calcSymbol');
      sel.innerHTML = state.symbols.map(s=>`<option value="${s.symbol}">${s.symbol} (${s.cat})</option>`).join('');
      const params = ROUTE_PARAMS;
      if (params.get('sym')) sel.value = params.get('sym');
      if (params.get('sl')) document.getElementById('calcSlPips').value = params.get('sl');
      window.runLotCalc = function () {
        const s = state.symbols.find(x=>x.symbol===sel.value);
        const bal = Math.max(1, parseFloat(document.getElementById('calcBalance').value)||0);
        const rp = Math.max(0.1, parseFloat(document.getElementById('calcRiskPct').value)||0);
        const sl = Math.max(1, parseFloat(document.getElementById('calcSlPips').value)||1);
        const rr = Math.max(0.1, parseFloat(document.getElementById('calcRr').value)||1);
        const pipVal = s ? (s.symbol.endsWith('JPY') ? 6.5 : (s.cat==='Indices'||s.cat==='Crypto'||s.cat==='Stocks') ? 1 : 10) : 10;
        const risk = bal * (rp/100);
        document.getElementById('resLot').textContent = Math.max(0.01, risk/(sl*pipVal)).toFixed(2);
        document.getElementById('resRisk').textContent = '$'+risk.toFixed(2);
        document.getElementById('resReward').textContent = '$'+(risk*rr).toFixed(2);
        document.getElementById('resPipVal').textContent = '$'+pipVal.toFixed(2);
      };
      runLotCalc();
      if (!calcMt5ListenerBound) {
        calcMt5ListenerBound = true;
        window.addEventListener('fhrydl:mt5-update', e => {
          const acc = e.detail;
          if (acc && Number(acc.balance) > 0) {
            const balInput = document.getElementById('calcBalance');
            if (balInput) {
              balInput.value = Number(acc.balance).toFixed(2);
              if (window.runLotCalc) runLotCalc();
            }
          }
        });
      }
    }
    if (PAGE === 'settings') {
      window.savePrefs = function () {
        lsSet('fhrydl_prefs', {
          tf: document.getElementById('prefDefaultTf').value,
          risk: document.getElementById('prefDefaultRisk').value,
          sound: document.getElementById('prefSound').checked
        });
        showToast('Preferensi trading disimpan','ok');
      };
    }
    if (PAGE === 'faq') {
      const faqs = [
        ['Kapan waktu terbaik untuk trading Forex?', 'Volatilitas terbaik biasanya terjadi saat sesi London (14:00–23:00 WIB) dan overlap London–New York (19:00–23:00 WIB).'],
        ['Bagaimana cara membaca skor sinyal?', 'Skor dihitung dari keselarasan indikator EMA, RSI, MACD, Stochastic, dan ADX. Semakin tinggi skor, semakin kuat konfirmasi tren.'],
        ['Berapa risiko ideal per transaksi?', 'Disarankan 1%–2% dari total balance per posisi. Gunakan Kalkulator Lot sebelum membuka posisi di MT5.'],
        ['Bagaimana menghadapi news High Impact?', 'Spread bisa melebar tajam saat NFP, CPI, atau FOMC. Pantau menu News & Prediksi dan selalu pasang Stop Loss.']
      ];
      document.getElementById('faqList').innerHTML = faqs.map((f,i)=>`<div class="faq-item ${i===0?'open':''}"><button type="button" class="faq-q" onclick="this.parentElement.classList.toggle('open')"><span>${f[0]}</span><span>▾</span></button><div class="faq-a">${f[1]}</div></div>`).join('');
    }
  }

  window.addEventListener('fhrydl:quote-update', e => {
    applyLiveQuote(e.detail);
    scheduleLiveUiRefresh();
  });

  window.addEventListener('fhrydl:quotes-batch', e => {
    if (Array.isArray(e.detail)) {
      e.detail.forEach(applyLiveQuote);
      scheduleLiveUiRefresh();
    }
  });

  window.addEventListener('fhrydl:mt5-update', e => {
    state.mt5 = e.detail || null;
  });

  async function showRoute(targetPage, paramsObj, updateHash = true) {
    const meta = PAGE_META[targetPage] || PAGE_META.login;
    const params = paramsObj instanceof URLSearchParams ? paramsObj : new URLSearchParams(paramsObj || {});

    if (meta.protected && window.FHRYDL_AUTH) {
      const user = await window.FHRYDL_AUTH.requireAuth(true);
      if (!user) {
        return showRoute('login', { auth: 'required' }, true);
      }
    }

    if ((targetPage === 'login' || targetPage === 'register' || targetPage === 'forgot') && window.FHRYDL_AUTH && !params.get('auth')) {
      const hasSession = await window.FHRYDL_AUTH.sb?.auth.getSession().then(r => Boolean(r?.data?.session)).catch(() => false);
      if (hasSession) {
        return showRoute('dashboard', null, true);
      }
    }

    if (PAGE && PAGE_META[PAGE] && PAGE_META[PAGE].view === 'app') {
      LAST_APP_PAGE = PAGE;
    } else if (PAGE === 'login') {
      LAST_APP_PAGE = 'login';
    }

    PAGE = targetPage;
    ROUTE_PARAMS = params;
    document.body.dataset.page = PAGE;
    document.title = meta.title;

    if (updateHash) {
      const nextHash = buildHashUrl(PAGE, params);
      if (window.location.hash !== nextHash) {
        window.history.pushState(null, '', nextHash);
      }
    }

    const vLogin = document.getElementById('view-login');
    const vApp = document.getElementById('view-app');
    const vLegal = document.getElementById('view-legal');
    if (vLogin) vLogin.classList.toggle('hidden', meta.view !== 'login');
    if (vApp) vApp.classList.toggle('hidden', meta.view !== 'app');
    if (vLegal) vLegal.classList.toggle('hidden', meta.view !== 'legal');

    document.querySelectorAll('.page-view').forEach(sec => {
      sec.classList.toggle('hidden', sec.dataset.route !== PAGE);
    });

    const topTitle = document.getElementById('topbarTitle');
    if (topTitle && meta.view === 'app') topTitle.textContent = meta.heading;

    document.querySelectorAll('.sidebar-nav .nav-item[data-nav]').forEach(el => {
      el.classList.toggle('active', el.dataset.nav === PAGE);
    });

    if (typeof window.toggleSidebar === 'function') window.toggleSidebar(false);

    if (meta.view === 'login' && window.FHRYDL_AUTH_UI) {
      window.FHRYDL_AUTH_UI.showAuthPanel(targetPage);
      if (targetPage === 'login') {
        window.FHRYDL_AUTH_UI.updateAuthNotice(params.get('auth'));
      }
    } else if (targetPage === 'login' && window.updateAuthNotice) {
      window.updateAuthNotice(params.get('auth'));
    }

    initPage();
    const bootScreen = document.getElementById('authBootScreen');
    if (bootScreen) bootScreen.classList.add('hidden');
    refreshIcons();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  window.navigateTo = function (page, params, ev) {
    if (ev) ev.preventDefault();
    const clean = String(page || 'login').replace(/^#/, '').replace(/\.html$/i, '');
    showRoute(clean, params || null, true);
    return false;
  };

  window.goBackFromLegal = function (ev) {
    if (ev) ev.preventDefault();
    const back = (LAST_APP_PAGE && PAGE_META[LAST_APP_PAGE]) ? LAST_APP_PAGE : 'login';
    showRoute(back, null, true);
    return false;
  };

  window.addEventListener('hashchange', () => {
    const r = parseRouteFromLocation();
    showRoute(r.page, r.params, false);
  });

  document.addEventListener('DOMContentLoaded', async () => {
    const bootScreen = document.getElementById('authBootScreen');
    // Jaga agar layar loading tidak pernah menggantung terlalu lama
    const bootSafety = setTimeout(() => {
      if (bootScreen) bootScreen.classList.add('hidden');
    }, 6000);

    const hasCb = window.FHRYDL_AUTH && window.FHRYDL_AUTH.inspectAuthCallback && window.FHRYDL_AUTH.inspectAuthCallback().isCallback;
    if (bootScreen && !hasCb && window.FHRYDL_AUTH && window.FHRYDL_AUTH.hasLocalSession()) {
      bootScreen.classList.remove('hidden');
    }
    if (window.FHRYDL_LIVE && window.FHRYDL_LIVE.state) {
      window.FHRYDL_LIVE.state.quotes.forEach(applyLiveQuote);
      if (window.FHRYDL_LIVE.state.account) state.mt5 = window.FHRYDL_LIVE.state.account;
    }
    injectFooter();
    injectShell();
    renderTicker();
    updateClock();
    setInterval(updateClock, 30000);

    try {
      // Prioritaskan callback dari link Email Verifikasi / Reset Password / Google OAuth
      if (hasCb && window.FHRYDL_AUTH_UI && typeof window.FHRYDL_AUTH_UI.handleAuthCallbackIfPresent === 'function') {
        const handled = await window.FHRYDL_AUTH_UI.handleAuthCallbackIfPresent();
        if (handled) {
          refreshIcons();
          return;
        }
      }
      const initial = parseRouteFromLocation();
      if (initial.page === 'login' && !initial.params.get('auth') && window.FHRYDL_AUTH && window.FHRYDL_AUTH.hasLocalSession()) {
        await showRoute('dashboard', null, true);
      } else {
        await showRoute(initial.page, initial.params, false);
      }
    } catch (err) {
      await showRoute('login', null, false);
    } finally {
      clearTimeout(bootSafety);
      if (bootScreen) bootScreen.classList.add('hidden');
    }

    window.addEventListener('resize', () => {
      if (PAGE === 'dashboard') drawEquity();
      if (PAGE === 'indicators' && window.renderIndicatorsLiveTick) window.renderIndicatorsLiveTick();
    });
  });
})();

/* ---------- Auto Label Tabel Responsif (Mobile Card View) ---------- */
(function () {
  function applyTableLabels() {
    document.querySelectorAll('.table-wrap table').forEach((table) => {
      const headers = Array.from(table.querySelectorAll('thead th')).map((th) =>
        th.textContent.trim()
      );
      if (!headers.length) return;

      table.querySelectorAll('tbody tr').forEach((tr) => {
        tr.querySelectorAll('td').forEach((td, i) => {
          if (td.hasAttribute('colspan')) return;
          if (headers[i] && td.getAttribute('data-label') !== headers[i]) {
            td.setAttribute('data-label', headers[i]);
          }
        });
      });
    });
  }

  function initResponsiveTables() {
    applyTableLabels();
    const observer = new MutationObserver(() => applyTableLabels());
    document.querySelectorAll('.table-wrap tbody').forEach((tbody) => {
      observer.observe(tbody, { childList: true, subtree: true });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initResponsiveTables);
  } else {
    initResponsiveTables();
  }
})();