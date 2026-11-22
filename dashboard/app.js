/* Brisk Radar's page: renders the board the program wrote, recomputes every derived figure in the
   browser so the page and the model can be checked against each other, and generates each farm plan
   from the protocol's own record. No framework, no fetch, no network: data.js is the whole dataset. */
(function () {
  'use strict';
  var R = window.RADAR;
  var HEAD = R.header;
  function idx(k) { return HEAD.indexOf(k); }
  var I = { rank: idx('rank'), slug: idx('slug'), name: idx('name'), category: idx('category'), chains: idx('chains'), tvl: idx('tvl'), chg: idx('chg7d'), age: idx('age_d'), fdv: idx('fdv'), odds: idx('odds'), ev: idx('ev'), watch: idx('watch') };
  var view = document.getElementById('view');
  var tabsEl = document.getElementById('tabs');
  var state = { tab: 'board', q: '', cat: '', chain: '', watchOnly: false, sort: 'rank', dir: 1, detail: null };
  function syncHash() {
    var h = state.detail ? 'protocol=' + state.detail : state.watchOnly && state.tab === 'board' ? 'watchlist' : state.tab;
    if (('#' + h) !== location.hash) history.replaceState(null, '', '#' + h);
  }

  function money(n) {
    if (n == null) return '-';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n;
  }
  function pct(x, d) { return x == null ? '-' : (x * 100).toFixed(d == null ? 0 : d) + '%'; }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function el(html) { var d = document.createElement('div'); d.innerHTML = html; return d.firstChild; }

  /* ---------- header + tabs ---------- */
  document.getElementById('top').innerHTML =
    '<h1>BRISK<span class="dot">/</span>RADAR</h1>' +
    '<span class="sub">token launch radar - snapshot ' + esc(R.as_of) + ' - model ' + esc(R.model_version) + '</span>' +
    '<span class="stats"><span><b>' + R.board_size + '</b> ranked</span><span><b>' + R.watchlist_size + '</b> watchlist</span><span><b>' + R.fit.comps_used + '</b> comps</span></span>';
  document.getElementById('foot').textContent =
    'Source: ' + R.source + ' - every figure derives from the sealed snapshot; live-token protocols are never ranked.';

  var TABS = [['board', 'BOARD'], ['model', 'MODEL & TESTS'], ['odds', 'TOKEN ODDS'], ['comps', 'COMPS']];
  /* Deep links: #board, #model, #odds, #comps, #protocol=<slug>, #watchlist (the filtered view). */
  (function () {
    var h = (location.hash || '').replace(/^#/, '');
    if (!h) return;
    if (h === 'watchlist') { state.tab = 'board'; state.watchOnly = true; return; }
    if (h.indexOf('protocol=') === 0) { state.tab = 'board'; state.detail = h.slice(9); return; }
    if (TABS.some(function (t) { return t[0] === h; })) state.tab = h;
  })();
  function renderTabs() {
    tabsEl.innerHTML = '';
    TABS.forEach(function (t) {
      var b = el('<button>' + t[1] + '</button>');
      if (state.tab === t[0]) b.className = 'on';
      b.onclick = function () { state.tab = t[0]; state.detail = null; render(); };
      tabsEl.appendChild(b);
    });
  }

  /* ---------- farm plan, generated in the page from the row's own record ---------- */
  function cheapestChain(chains) {
    var order = ['solana', 'base', 'arbitrum', 'optimism', 'polygon', 'avalanche', 'monad', 'binance', 'bitcoin', 'ethereum'];
    var best = chains[0] || 'its main chain', bs = order.length;
    (chains || []).forEach(function (c) {
      var s = order.findIndex(function (o) { return c.toLowerCase().indexOf(o) >= 0; });
      if (s >= 0 && s < bs) { best = c; bs = s; }
    });
    return best;
  }
  function gasFor(chain) {
    var c = (chain || '').toLowerCase();
    if (c.indexOf('solana') >= 0) return 'under $0.10 a transaction';
    if (/(base|arbitrum|optimism|polygon|avalanche|monad)/.test(c)) return 'about $0.05-$0.50 a transaction';
    if (/(binance|bsc)/.test(c)) return 'about $0.10-$0.30 a transaction';
    if (c.indexOf('bitcoin') >= 0) return 'about $1-$5 a transaction';
    if (c.indexOf('ethereum') >= 0) return 'about $2-$15 a transaction, more at busy hours';
    return 'a few dollars of gas at most';
  }
  function actionFor(name, cat, capital, chain) {
    var c = (cat || '').toLowerCase();
    if (/(lend|cdp|collateral)/.test(c)) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (/(dex|liquidity)/.test(c)) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (/(yield|farm)/.test(c)) return 'Deposit $' + capital + ' of USDC into ' + name + "'s flagship vault on " + chain + ' and keep the shares.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC through ' + name + ' and use the funds in an app on the other side.';
    if (/(staking|restak)/.test(c)) return 'Stake $' + capital + " of the chain's staking asset through " + name + ' and keep the receipt token.';
    if (/(derivative|perpetual|options)/.test(c)) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged position.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' on ' + name + ' and place one small market position you actually follow.';
    if (/(curator|allocator)/.test(c)) return 'Deposit $' + capital + ' into a ' + name + '-curated vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return 'Mint $' + capital + ' of ' + name + "'s yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active.';
    if (c.indexOf('payments') >= 0) return 'Move $' + capital + ' through ' + name + ' on ' + chain + ' and keep a balance for regular use.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function farmPlan(row) {
    var chains = (row[I.chains] || '').split('|').filter(Boolean);
    var chain = cheapestChain(chains);
    var capital = Math.max(250, Math.min(5000, Math.round(row[I.tvl] * 0.00001)));
    var age = row[I.age];
    var hold = age == null ? 8 : age < 180 ? 12 : age < 365 ? 8 : 6;
    var gas = gasFor(chain);
    var fdv = row[I.fdv], odds = row[I.odds], ev = row[I.ev];
    var sharePer1k = Math.round(0.05 * fdv * (1000 / (row[I.tvl] + 1000)) * Math.min(1, (hold * 7) / 84));
    var costTotal = Math.round(capital * 0.01 + 12);
    return [
      ['Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', 'under $3 of gas for the first transaction', '5 minutes'],
      ['Fund the wallet on ' + chain + ', the cheapest chain ' + row[I.name] + ' runs on.', '$' + capital + ' of capital plus funding gas (' + gas + ')', '15 minutes'],
      [actionFor(row[I.name], row[I.category], capital, chain), 'the $' + capital + ' position, ' + gas, '15 minutes to set up'],
      ['Make one qualifying action each week - a deposit, a borrow, a swap or a vote - so the wallet reads as a user and not a parked balance.', gas, '10 minutes a week'],
      ['Hold the position for about ' + hold + ' weeks so the activity shows in more than one snapshot of the protocol\'s users.', 'the $' + capital + ' stays in the position', hold + ' weeks'],
      ['Follow the protocol\'s own announcements for a points or rewards program and register the wallet if one opens; this category lists a token about ' + Math.round(odds * 100) + '% of the time on the snapshot\'s record.', 'no fee to register, and never pay to claim', '10 minutes a week'],
      ['If a token launches: FDV about ' + money(fdv) + ', and a 5% community allocation shared pro-rata comes to about $' + sharePer1k.toLocaleString('en-US') + ' gross per $1,000 of qualifying position. Weighted by the ' + Math.round(odds * 100) + '% listing odds that is about $' + Math.round(sharePer1k * odds).toLocaleString('en-US') + ' expected, against about $' + costTotal + ' of costs.', 'about $' + costTotal + ' of gas and spread over ' + hold + ' weeks', 'claim day'],
      ['Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it cleanly, and claim only from the link the protocol itself publishes.', 'nothing but the log', '5 minutes']
    ];
  }

  /* ---------- board ---------- */
  function categories() {
    var s = {};
    R.rows.forEach(function (r) { s[r[I.category] || 'none'] = 1; });
    return Object.keys(s).sort();
  }
  function boardRows() {
    var q = state.q.toLowerCase();
    var rows = R.rows.filter(function (r) {
      if (state.watchOnly && !r[I.watch]) return false;
      if (state.cat && (r[I.category] || 'none') !== state.cat) return false;
      if (state.chain && (r[I.chains] || '').indexOf(state.chain) < 0) return false;
      if (q && (r[I.name] || '').toLowerCase().indexOf(q) < 0 && (r[I.slug] || '').indexOf(q) < 0) return false;
      return true;
    });
    var k = I[state.sort] != null ? I[state.sort] : 0;
    rows = rows.slice().sort(function (a, b) {
      var x = a[k], y = b[k];
      if (x == null) return 1;
      if (y == null) return -1;
      var c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0;
      return c * state.dir;
    });
    return rows;
  }
  var COLS = [
    ['rank', '#'], ['name', 'Protocol'], ['category', 'Category'], ['tvl', 'TVL'], ['chg', '7d'],
    ['fdv', 'Implied FDV'], ['odds', 'Token odds'], ['ev', 'Expected value']
  ];
  function renderBoard() {
    var rows = boardRows();
    var cats = categories();
    var chainSet = {};
    R.rows.forEach(function (r) { (r[I.chains] || '').split('|').forEach(function (c) { if (c) chainSet[c] = 1; }); });
    var chains = Object.keys(chainSet).sort();
    var h = '<div class="controls">' +
      '<input id="q" placeholder="Search name or slug" value="' + esc(state.q) + '">' +
      '<select id="fcat"><option value="">All categories</option>' + cats.map(function (c) { return '<option' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<select id="fchain"><option value="">All chains</option>' + chains.map(function (c) { return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<label><input type="checkbox" id="fwatch"' + (state.watchOnly ? ' checked' : '') + '> watchlist only (' + R.watchlist_size + ')</label>' +
      '<span class="sub">' + rows.length + ' rows</span></div>';
    h += '<div class="panel"><table><thead><tr>';
    COLS.forEach(function (c) {
      var arrow = state.sort === c[0] ? '<span class="dir">' + (state.dir > 0 ? ' ▲' : ' ▼') + '</span>' : '';
      h += '<th data-k="' + c[0] + '"' + (c[0] === 'name' || c[0] === 'category' ? '' : ' class="num"') + '>' + c[1] + arrow + '</th>';
    });
    h += '<th class="num">Band P25-P75</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var chg = r[I.chg];
      h += '<tr data-slug="' + esc(r[I.slug]) + '">' +
        '<td class="rank">' + r[I.rank] + '</td>' +
        '<td><div class="name">' + esc(r[I.name]) + (r[I.watch] ? ' <span class="pill watch">watchlist</span>' : '') + '</div><div class="slug">' + esc(r[I.slug]) + ' - ' + esc((r[I.chains] || '').split('|').slice(0, 3).join(', ')) + '</div></td>' +
        '<td><span class="pill">' + esc(r[I.category] || 'none') + '</span></td>' +
        '<td class="num">' + money(r[I.tvl]) + '</td>' +
        '<td class="num ' + (chg == null ? '' : chg >= 0 ? 'pos' : 'neg') + '">' + (chg == null ? '-' : (chg >= 0 ? '+' : '') + chg + '%') + '</td>' +
        '<td class="num">' + money(r[I.fdv]) + '</td>' +
        '<td><span class="oddsbar"><i style="width:' + Math.round(r[I.odds] * 74) + 'px"></i></span><span class="oddspct">' + Math.round(r[I.odds] * 100) + '%</span></td>' +
        '<td class="num ev">' + money(r[I.ev]) + '</td>' +
        '<td class="num band">' + money(r[I.fdv] * Math.exp(R.fit.band_q25)) + ' - ' + money(r[I.fdv] * Math.exp(R.fit.band_q75)) + '</td>' +
        '</tr>';
    });
    h += '</tbody></table></div>';
    view.innerHTML = h;
    document.getElementById('q').oninput = function (e) { state.q = e.target.value; renderBoard(); };
    document.getElementById('fcat').onchange = function (e) { state.cat = e.target.value; renderBoard(); };
    document.getElementById('fchain').onchange = function (e) { state.chain = e.target.value; renderBoard(); };
    document.getElementById('fwatch').onchange = function (e) { state.watchOnly = e.target.checked; renderBoard(); };
    view.querySelectorAll('th[data-k]').forEach(function (th) {
      th.onclick = function () {
        var k = th.getAttribute('data-k');
        if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'name' || k === 'category' ? 1 : 1; }
        renderBoard();
      };
    });
    view.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.onclick = function () { state.detail = tr.getAttribute('data-slug'); render(); };
    });
  }

  /* ---------- detail ---------- */
  function renderDetail(slug) {
    var r = R.rows.filter(function (x) { return x[I.slug] === slug; })[0];
    if (!r) { state.detail = null; render(); return; }
    var lo25 = r[I.fdv] * Math.exp(R.fit.band_q25), hi75 = r[I.fdv] * Math.exp(R.fit.band_q75);
    var evCheck = Math.round(r[I.fdv] * r[I.odds]);
    var chg = r[I.chg];
    var h = '<button class="back">&larr; board</button>' +
      '<div class="panel"><div class="detail-head"><h2>' + esc(r[I.name]) + '</h2>' +
      '<span class="pill">' + esc(r[I.category] || 'none') + '</span>' +
      (r[I.watch] ? '<span class="pill watch">watchlist</span>' : '') +
      '<span class="sub">' + esc(r[I.slug]) + ' - ' + esc((r[I.chains] || '').split('|').join(', ')) + '</span></div>' +
      '<div class="strip">' +
      '<div class="cell"><span class="k">TVL</span><span class="v">' + money(r[I.tvl]) + '</span></div><span class="op">&rarr;</span>' +
      '<div class="cell"><span class="k">curve+blend, x' + R.fit.dilution + ' dilution</span><span class="v">FDV ' + money(r[I.fdv]) + '</span></div><span class="op">&plusmn;</span>' +
      '<div class="cell"><span class="k">band P25-P75</span><span class="v band">' + money(lo25) + ' - ' + money(hi75) + '</span></div><span class="op">&times;</span>' +
      '<div class="cell"><span class="k">token odds (' + esc(r[I.category] || 'none') + ')</span><span class="v">' + Math.round(r[I.odds] * 100) + '%</span></div><span class="op">=</span>' +
      '<div class="cell"><span class="k">expected value</span><span class="v hl">' + money(r[I.ev]) + '</span></div>' +
      '</div>' +
      '<div class="sub">7d TVL change: <b class="' + (chg == null ? '' : chg >= 0 ? 'pos' : 'neg') + '">' + (chg == null ? 'unknown' : (chg >= 0 ? '+' : '') + chg + '%') + '</b> - tracked for ' + (r[I.age] == null ? 'an unknown time' : r[I.age] + ' days') + ' with no token. The page recomputes FDV x odds = ' + money(evCheck) + ', the value the board ranks on.</div>' +
      '<h3>Farm plan - derived from this row\'s category, chains, TVL and age</h3><ol class="steps">';
    farmPlan(r).forEach(function (s) {
      h += '<li><div>' + esc(s[0]) + '</div><div class="cost">Cost: ' + esc(s[1]) + '</div><div class="time">' + esc(s[2]) + '</div></li>';
    });
    var gross1k = 0.05 * r[I.fdv] * (1000 / (r[I.tvl] + 1000)) * Math.min(1, ((r[I.age] == null ? 8 : r[I.age] < 180 ? 12 : r[I.age] < 365 ? 8 : 6) * 7) / 84);
    var costEst = Math.round(Math.max(250, Math.min(5000, Math.round(r[I.tvl] * 0.00001))) * 0.01 + 12);
    var net1k = Math.round(gross1k * r[I.odds] - costEst);
    h += '</ol><div class="verdict">Net verdict per $1,000 of qualifying position: $' + Math.round(gross1k).toLocaleString('en-US') + ' gross if a token launches, $' + Math.round(gross1k * r[I.odds]).toLocaleString('en-US') + ' weighted by the ' + Math.round(r[I.odds] * 100) + '% odds, minus about $' + costEst + ' of costs = <b class="' + (net1k >= 0 ? 'pos' : 'neg') + '">' + (net1k >= 0 ? '+' : '') + '$' + net1k.toLocaleString('en-US') + ' net</b>. ' +
      (net1k >= 0 ? 'A position here pays for itself on the snapshot\'s record.' : 'Thin at this size: the big caps dilute a fixed allocation, and the early rows below the floor are where $1,000 earns its share.') + '</div></div>';
    view.innerHTML = h;
    view.querySelector('.back').onclick = function () { state.detail = null; render(); };
  }

  /* ---------- model & tests ---------- */
  function renderModel() {
    var f = R.fit;
    var h = '<div class="panel"><h3>The model, stated</h3>' +
      '<div class="formula">ln fitted = ' + f.curve_a + ' + ' + f.curve_b + ' x ln TVL &nbsp;(+ category residual, shrunk by ' + 8 + ')<br>' +
      'FDV = fitted x ' + f.dilution + ' (circulating market cap is not fully diluted value)<br>' +
      'implied value = FDV x token odds &nbsp;- ranked on this, strongest first</div>' +
      '<div class="sub">Fitted at runtime on the snapshot\'s ' + f.comps_used + ' live-token comparables, log ratios winsorized at the 4th and 96th percentile. No protocol name is special-cased anywhere: one function scores every row.</div>' +
      '<h3>Ablation - every term kept or dropped by blind tests, rerun on every run</h3>' +
      '<table><thead><tr><th>Stage</th><th>Status</th><th class="num">Leave-one-out median miss</th><th class="num">Walk-forward median miss</th></tr></thead><tbody>';
    f.ablation.forEach(function (a) {
      h += '<tr><td>' + esc(a.label) + '</td><td class="status-' + a.status.split(' ')[0] + '">' + esc(a.status) + '</td><td class="num">x' + a.loo_med_miss + '</td><td class="num">' + (a.wf_med_miss == null ? '-' : 'x' + a.wf_med_miss) + '</td></tr>';
    });
    h += '</tbody></table><div class="sub">Leave-one-out refits on all but one comp and prices the held-out one; the walk-forward fits the oldest 65% of comps by listing date and prices the newest 35%. A stage stays only when it does not lose to the previous one on both tests.</div>' +
      '<h3>Calibration - the band every row carries</h3>' +
      '<div class="formula">FDV band: x' + Math.exp(f.band_q10).toFixed(2) + ' to x' + Math.exp(f.band_q90).toFixed(2) + ' (P10-P90) &nbsp; x' + Math.exp(f.band_q25).toFixed(2) + ' to x' + Math.exp(f.band_q75).toFixed(2) + ' (P25-P75), from the held-out residuals</div>' +
      '<h3>Token odds, scored</h3>' +
      '<div class="sub">Category listing rates shrunk toward the global rate by 5. Brier score ' + f.odds_brier + ' against the base rate\'s ' + f.odds_base_brier + ': the odds beat guessing the global average, and the table on the TOKEN ODDS tab shows every category\'s record.</div>' +
      '<h3>Honest limits</h3><ul class="notes">' +
      '<li><b>Snapshot-only.</b> The run has no network: TVL, 7-day change, age and the comps are the whole evidence. A points program announced after ' + esc(R.as_of) + ' is invisible to the board.</li>' +
      '<li><b>Comps are the market\'s own.</b> The 128 traded tokens include their own booms and busts; the curve prices the average launch market, not a promised one.</li>' +
      '<li><b>Odds are a category record, not a promise.</b> ' + Math.round(f.odds_base_brier * 1000) / 1000 + ' is the base rate\'s Brier score; a protocol can always be the exception.</li>' +
      '<li><b>Farm plans are playbooks, not verified routes.</b> The snapshot names no pools, assets or reward terms; the steps state the category\'s usual route and its costs, and the claim step always defers to the protocol\'s own pages.</li>' +
      '<li><b>The band is the honest part.</b> The median held-out miss is about x' + (f.ablation[2] ? f.ablation[2].loo_med_miss : '?') + ': treat any single FDV as the centre of a wide range, which is why every row shows the band and the odds separately.</li></ul></div>';
    view.innerHTML = h;
  }

  /* ---------- odds ---------- */
  function renderOdds() {
    var h = '<div class="panel"><h3>Token odds by category - the snapshot\'s own listing record</h3>' +
      '<table><thead><tr><th>Category</th><th class="num">Protocols</th><th class="num">With token</th><th class="num">Raw rate</th><th>Odds used (shrunk)</th></tr></thead><tbody>';
    R.odds_by_category.forEach(function (o) {
      h += '<tr><td>' + esc(o.category) + '</td><td class="num">' + o.total + '</td><td class="num">' + o.listed + '</td><td class="num">' + pct(o.listed / o.total) + '</td>' +
        '<td><span class="oddsbar"><i style="width:' + Math.round(o.odds * 74) + 'px"></i></span><span class="oddspct">' + Math.round(o.odds * 100) + '%</span></td></tr>';
    });
    h += '</tbody></table><div class="sub">Odds = (listed + global x 5) / (total + 5): a category with three protocols barely moves from the global rate; one with thirty speaks for itself. Categories are DefiLlama\'s own labels.</div></div>';
    view.innerHTML = h;
  }

  /* ---------- comps ---------- */
  function renderComps() {
    var h = '<div class="panel"><h3>The comparables - live tokens at the market\'s own value, never ranked</h3>' +
      '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">MCap/TVL</th></tr></thead><tbody>';
    R.live.forEach(function (r) {
      h += '<tr><td><div class="name">' + esc(r[1]) + '</div><div class="slug">' + esc(r[0]) + '</div></td><td><span class="pill">' + esc(r[2] || 'none') + '</span></td><td class="num">' + money(r[3]) + '</td><td class="num">' + money(r[4]) + '</td><td class="num">' + (r[5] == null ? '-' : r[5]) + '</td></tr>';
    });
    h += '</tbody></table><div class="sub">These ' + R.live.length + ' of the ' + R.fit.comps_used + ' comps carry the curve: their median ratios per category, shrunk and blended, are what a pre-token protocol\'s launch is priced against. They already trade, so the board shows the market\'s value, never a model\'s.</div></div>';
    view.innerHTML = h;
  }

  function render() {
    syncHash();
    renderTabs();
    if (state.detail) return renderDetail(state.detail);
    if (state.tab === 'board') return renderBoard();
    if (state.tab === 'model') return renderModel();
    if (state.tab === 'odds') return renderOdds();
    return renderComps();
  }
  render();
})();
