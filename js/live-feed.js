// js/live-feed.js
// Mengambil harga pasar live dari /api/live-quotes (Twelve Data via Vercel)
// dan tetap mendukung update real-time akun MT5 dari Supabase.
(function () {
  function fmtMoney(v) {
    return '$' + Number(v || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function setFeedBadge(isLive) {
    document.querySelectorAll('.pill.demo, .pill.live').forEach(el => {
      el.classList.toggle('demo', !isLive);
      el.classList.toggle('live', isLive);
      el.innerHTML = `<span class="dot"></span>${isLive ? 'LIVE FEED' : 'DEMO FEED'}`;
    });
  }

  function renderQuote(q) {
    if (!q || !q.symbol || q.bid == null) return;
    setFeedBadge(true);

    const priceText = Number(q.bid).toFixed(q.digits ?? 5);
    document.querySelectorAll(`[data-live-symbol="${q.symbol}"]`).forEach(el => {
      el.textContent = priceText;
    });

    window.dispatchEvent(new CustomEvent('fhrydl:quote-update', { detail: q }));
  }

  async function loadLiveQuotes() {
    try {
      const res = await fetch('/api/live-quotes');
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !Array.isArray(data.quotes) || !data.quotes.length) return;

      data.quotes.forEach(renderQuote);

      const updatedEl = document.getElementById('mt5-updated');
      if (updatedEl && data.updated_at) {
        updatedEl.textContent = new Date(data.updated_at).toLocaleTimeString('id-ID');
      }
    } catch (err) {
      console.warn('Gagal memuat live quotes:', err);
    }
  }

  function renderAccount(acc) {
    if (!acc) return;
    setFeedBadge(true);

    const map = {
      mt5Bal: fmtMoney(acc.balance),
      mt5Eq: fmtMoney(acc.equity),
      mt5Margin: fmtMoney(acc.margin),
      mt5Free: fmtMoney(acc.free_margin),
      'mt5-updated': acc.updated_at ? new Date(acc.updated_at).toLocaleTimeString('id-ID') : '-'
    };

    Object.entries(map).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    });

    const posEl = document.getElementById('mt5-positions-body');
    if (posEl && Array.isArray(acc.positions)) {
      posEl.innerHTML = acc.positions.length
        ? acc.positions.map(p => `
            <tr>
              <td>${esc(p.ticket ?? '-')}</td>
              <td>${esc(p.symbol ?? '-')}</td>
              <td>${esc(p.type ?? '-')}</td>
              <td>${esc(p.volume ?? 0)}</td>
              <td>${esc(p.open_price ?? '-')}</td>
              <td>${esc(p.current_price ?? '-')}</td>
              <td style="color:${Number(p.profit) >= 0 ? '#16a34a' : '#dc2626'}">${fmtMoney(p.profit)}</td>
            </tr>`).join('')
        : '<tr><td colspan="7">Tidak ada posisi terbuka.</td></tr>';
    }

    window.dispatchEvent(new CustomEvent('fhrydl:mt5-update', { detail: acc }));
  }

  async function initSupabaseRealtime() {
    const cfg = window.FHRYDL_CONFIG;
    if (!cfg || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || !window.supabase) return;

    const sb = (window.FHRYDL_AUTH && window.FHRYDL_AUTH.sb)
      ? window.FHRYDL_AUTH.sb
      : window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

    const { data: { session } } = await sb.auth.getSession();
    if (!session) return;

    const { data: accounts } = await sb
      .from('mt5_accounts')
      .select('*')
      .order('updated_at', { ascending: false })
      .limit(1);

    if (accounts && accounts[0]) renderAccount(accounts[0]);

    sb.channel('fhrydl-live-channel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mt5_accounts' }, payload => {
        if (payload.new) renderAccount(payload.new);
      })
      .subscribe();
  }

  document.addEventListener('DOMContentLoaded', () => {
    loadLiveQuotes();
    setInterval(loadLiveQuotes, 60000);
    initSupabaseRealtime();
  });
})();
