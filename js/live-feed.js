// js/live-feed.js
// Berlangganan update real-time dari Supabase (mt5_accounts & market_quotes).
(function () {
  const cfg = window.FHRYDL_CONFIG;
  if (!cfg || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || !window.supabase) return;

  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  function fmtMoney(v) {
    return '$' + Number(v || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function setFeedBadge(isLive) {
    const pills = document.querySelectorAll('.pill.demo, .pill.live');
    pills.forEach(el => {
      el.classList.toggle('demo', !isLive);
      el.classList.toggle('live', isLive);
      el.innerHTML = `<span class="dot"></span>${isLive ? 'LIVE FEED' : 'DEMO FEED'}`;
    });
  }

  function renderAccount(acc) {
    if (!acc) return;
    setFeedBadge(true);

    const map = {
      'mt5-balance': fmtMoney(acc.balance),
      'mt5-equity': fmtMoney(acc.equity),
      'mt5-margin': fmtMoney(acc.margin),
      'mt5-free-margin': fmtMoney(acc.free_margin),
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
              <td>${p.ticket ?? '-'}</td>
              <td>${p.symbol ?? '-'}</td>
              <td>${p.type ?? '-'}</td>
              <td>${p.volume ?? 0}</td>
              <td>${p.open_price ?? '-'}</td>
              <td>${p.current_price ?? '-'}</td>
              <td style="color:${Number(p.profit) >= 0 ? '#16a34a' : '#dc2626'}">${fmtMoney(p.profit)}</td>
            </tr>`).join('')
        : '<tr><td colspan="7">Tidak ada posisi terbuka.</td></tr>';
    }

    window.dispatchEvent(new CustomEvent('fhrydl:mt5-update', { detail: acc }));
  }

  function renderQuote(q) {
    if (!q || !q.symbol) return;
    setFeedBadge(true);

    const el = document.querySelector(`[data-live-symbol="${q.symbol}"]`);
    if (el) {
      el.textContent = Number(q.bid).toFixed(q.digits || 5);
    }
    window.dispatchEvent(new CustomEvent('fhrydl:quote-update', { detail: q }));
  }

  async function initLiveFeed() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return;

    // Ambil snapshot awal akun MT5 terbaru
    const { data: accounts } = await sb
      .from('mt5_accounts')
      .select('*')
      .order('updated_at', { ascending: false })
      .limit(1);

    if (accounts && accounts[0]) renderAccount(accounts[0]);

    // Ambil snapshot awal harga pasar
    const { data: quotes } = await sb.from('market_quotes').select('*');
    if (quotes && quotes.length) quotes.forEach(renderQuote);

    // Dengarkan perubahan real-time dari Supabase
    sb.channel('fhrydl-live-channel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mt5_accounts' }, payload => {
        if (payload.new) renderAccount(payload.new);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'market_quotes' }, payload => {
        if (payload.new) renderQuote(payload.new);
      })
      .subscribe();
  }

  document.addEventListener('DOMContentLoaded', initLiveFeed);
})();
