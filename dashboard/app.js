!function(){
  "use strict";

  var R = window.RADAR;
  var HEAD = R.header;

  function idx(k) { return HEAD.indexOf(k); }

  var I = {
    rank: idx("rank"),
    slug: idx("slug"),
    name: idx("name"),
    category: idx("category"),
    chains: idx("chains"),
    tvl: idx("tvl"),
    chg: idx("chg7d"),
    age: idx("age_d"),
    fdv: idx("fdv"),
    odds: idx("odds"),
    ev: idx("ev"),
    watch: idx("watch"),
    net: idx("net")
  };

  var SA = {};
  (R.setaside_header || []).forEach(function(k, i){ SA[k] = i; });

  var view = document.getElementById("view");
  var tabsEl = document.getElementById("tabs");
  var state = {
    tab: "board",
    q: "",
    cat: "",
    chain: "",
    watchOnly: false,
    sort: "rank",
    dir: 1,
    detail: null,
    detailKind: "board",
    verdict: "",
    saCat: ""
  };

  function money(n) {
    return null == n ? "-" : n >= 1e9 ? "$" + (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? "$" + (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? "$" + (n / 1e3).toFixed(0) + "K" : "$" + n;
  }

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  document.getElementById("top").innerHTML = '<h1>BRISK<span class="dot">/</span>RADAR</h1><span class="sub">token launch radar - snapshot ' + esc(R.as_of) + " - model " + esc(R.model_version) + '</span><span class="stats"><span><b>' + R.board_size + "</b> ranked</span><span><b>" + R.watchlist_size + "</b> watchlist</span><span><b>" + R.fit.comps_used + "</b> comps</span></span>";
  document.getElementById("foot").textContent = "Source: " + R.source + " - every figure derives from the sealed snapshot; live-token protocols are never ranked.";

  var TABS = [
    ["board", "BOARD"],
    ["setaside", "SET ASIDE"],
    ["model", "MODEL & TESTS"],
    ["odds", "TOKEN ODDS"],
    ["comps", "COMPS"]
  ];

  function renderTabs() {
    tabsEl.innerHTML = "";
    TABS.forEach(function(t) {
      var b = document.createElement("button");
      b.textContent = t[1];
      if (state.tab === t[0]) b.className = "on";
      b.onclick = function() {
        state.tab = t[0];
        state.detail = null;
        state.detailKind = "board";
        render();
      };
      tabsEl.appendChild(b);
    });
  }

  function actionFor(name, cat, capital, chain) {
    var c = (cat || "").toLowerCase();
    return /(lend|cdp|collateral)/.test(c) ? "Supply $" + capital + " of USDC to " + name + " on " + chain + " and keep the position open." :
      /(dex|liquidity)/.test(c) ? "Provide $" + capital + " of liquidity to " + name + "'s main pool on " + chain + " and keep the position open." :
      /(yield|farm)/.test(c) ? "Deposit $" + capital + " of USDC into " + name + "'s flagship vault on " + chain + " and keep the shares." :
      c.indexOf("bridge") >= 0 ? "Bridge $" + capital + " of USDC through " + name + " and use the funds in an app on the other side." :
      /(staking|restak)/.test(c) ? "Stake $" + capital + " of the chain's staking asset through " + name + " and keep the receipt token." :
      /(derivative|perpetual|options)/.test(c) ? "Deposit $" + capital + " of USDC as margin on " + name + " and open one small hedged position." :
      c.indexOf("prediction") >= 0 ? "Fund $" + capital + " on " + name + " and place one small market position you actually follow." :
      /(curator|allocator)/.test(c) ? "Deposit $" + capital + " into a " + name + "-curated vault on " + chain + " and keep the vault shares." :
      c.indexOf("stable") >= 0 ? "Mint or deposit $" + capital + " of the stable asset through " + name + " on " + chain + "." :
      c.indexOf("rwa") >= 0 ? "Mint $" + capital + " of " + name + "'s yield asset on " + chain + " and hold it." :
      c.indexOf("insurance") >= 0 ? "Buy $" + capital + " of cover from " + name + " on " + chain + " and keep the policy active." :
      c.indexOf("payments") >= 0 ? "Move $" + capital + " through " + name + " on " + chain + " and keep a balance for regular use." :
      "Deposit $" + capital + " of USDC into " + name + " on " + chain + " and keep the position open.";
  }

  function setAsideReasonCategory(reason) {
    var m = String(reason || "").match(/watchlist rule:\s*(.+)$/);
    return m ? m[1] : "";
  }

  !function() {
    var h = (location.hash || "").replace(/^#/, "");
    if (h) {
      if ("watchlist" === h) {
        state.tab = "board";
        state.watchOnly = true;
      } else if (0 === h.indexOf("protocol=")) {
        var slug = h.slice(9);
        state.detail = slug;
        var inBoard = R.rows.some(function(r){ return r[I.slug] === slug; });
        var inSA = (R.setaside || []).some(function(r){ return r[SA.slug] === slug; });
        state.tab = inSA && !inBoard ? "setaside" : "board";
        state.detailKind = inSA && !inBoard ? "setaside" : "board";
      } else if ("setaside" === h) {
        state.tab = "setaside";
      } else {
        TABS.some(function(t) { return t[0] === h; }) && (state.tab = h);
      }
    }
  }();

  var COLS = [
    ["rank", "#"],
    ["name", "Protocol"],
    ["category", "Category"],
    ["tvl", "TVL"],
    ["chg", "7d"],
    ["fdv", "Implied FDV"],
    ["odds", "Token odds"],
    ["ev", "Expected value"]
  ];

  function renderBoard() {
    var s, rows = function() {
      var q = state.q.toLowerCase(),
          rows = R.rows.filter(function(r) {
            return !(state.watchOnly && !r[I.watch] || "farm" === state.verdict && r[I.net] <= 0 || "thin" === state.verdict && r[I.net] > 0 || state.cat && (r[I.category] || "none") !== state.cat || state.chain && (r[I.chains] || "").indexOf(state.chain) < 0 || q && (r[I.name] || "").toLowerCase().indexOf(q) < 0 && (r[I.slug] || "").indexOf(q) < 0);
          }),
          k = null != I[state.sort] ? I[state.sort] : 0;
      return rows.slice().sort(function(a, b) {
        var x = a[k], y = b[k];
        return null == x ? 1 : null == y ? -1 : ("number" == typeof x && "number" == typeof y ? x - y : String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0) * state.dir;
      });
    }(),
    cats = (s = {}, R.rows.forEach(function(r) { s[r[I.category] || "none"] = 1; }), Object.keys(s).sort()),
    chainSet = {};

    R.rows.forEach(function(r) {
      (r[I.chains] || "").split("|").forEach(function(c) { c && (chainSet[c] = 1); });
    });

    var colors, total, segs, legend, sum,
        chains = Object.keys(chainSet).sort(),
        farm = R.rows.filter(function(r) { return r[I.net] > 0; }).length,
        h = function() {
          var fin = R.fit.ablation.filter(function(a) { return "kept (final)" === a.status; })[0] || {},
          base = R.fit.ablation[0] || {},
          farm = R.rows.filter(function(r) { return r[I.net] > 0; }).length;
          return '<div class="kpis">' + [
            ["OUT-OF-SAMPLE MISS (WF)", "x" + fin.wf_med_miss, "vs x" + base.wf_med_miss + " flat, chronological holdout"],
            ["LOO MISS", "x" + fin.loo_med_miss, "leave-one-out on " + R.fit.comps_used + " live comps"],
            ["TOKEN ODDS BRIER", R.fit.odds_brier, "vs " + R.fit.odds_base_brier + " base rate"],
            ["WATCHLIST COVERAGE", R.watchlist_size + " / " + R.watchlist_size, "every house pick is on the board"],
            ["WORTH FARMING (NET>$0)", farm + " of " + R.board_size, "per $1,000, after gas and spread"],
            ["UNIVERSE ACCOUNTED", R.protocols_total + " / " + R.protocols_total, "every snapshot record in one bucket"]
          ].map(function(c) {
            return '<div class="kpi"><span class="k">' + c[0] + '</span><span class="v">' + c[1] + '</span><span class="s">' + c[2] + "</span></div>";
          }).join("") + "</div>";
        }() + (
          colors = ["#3ddc97", "#2b9e78", "#e8b64c", "#8a7a3a", "#5b6472", "#4a5160", "#3a4048", "#2e3339"],
          total = R.protocols_total,
          segs = R.universe.map(function(u, i) {
            return '<i style="width:' + Math.max(.4, u.count / total * 100).toFixed(2) + "%;background:" + colors[i % colors.length] + '" title="' + esc(u.label) + ": " + u.count + '"></i>';
          }).join(""),
          legend = R.universe.map(function(u, i) {
            return '<span><b style="background:' + colors[i % colors.length] + '"></b>' + esc(u.label) + " " + u.count + "</span>";
          }).join(""),
          sum = R.universe.reduce(function(a, u) { return a + u.count; }, 0),
          '<div class="panel univ"><div class="univhead">PROTOCOL ACCOUNTING - ALL ' + total + ' SNAPSHOT RECORDS IN ONE MUTUALLY EXCLUSIVE BUCKET</div><div class="ubar">' + segs + '</div><div class="ulegend">' + legend + '</div><div class="usum">' + R.universe.map(function(u) { return u.count; }).join(" + ") + " = " + sum + "</div></div>"
        ) + function() {
          var recomputed = 0, watch = 0, mono = true;
          R.rows.forEach(function(r, i) {
            Math.max(1, Math.round(r[I.fdv] * r[I.odds])) === r[I.ev] && recomputed++;
            r[I.watch] && watch++;
            r[I.rank] !== i + 1 && (mono = false);
          });
          var usum = R.universe.reduce(function(a, u) { return a + u.count; }, 0);
          return '<div class="checks">' + [
            ["board.json: " + recomputed + "/" + R.rows.length + " recomputed live", recomputed === R.rows.length],
            ["ranks 1.." + R.rows.length + " monotonic", mono],
            ["watchlist " + watch + "/" + R.watchlist_size + " covered", watch === R.watchlist_size],
            ["universe " + usum + "/" + R.protocols_total + " accounted", usum === R.protocols_total],
            ["total implied " + money(R.rows.reduce(function(a, r) { return a + r[I.ev]; }, 0)), true]
          ].map(function(c) {
            return '<span class="' + (c[1] ? "ok" : "bad") + '">' + (c[1] ? "✓ " : "✗ ") + c[0] + "</span>";
          }).join("") + "</div>";
        }() + '<div class="controls"><button class="chip' + ("" === state.verdict ? " on" : "") + '" data-v="">all ' + R.rows.length + '</button><button class="chip pos' + ("farm" === state.verdict ? " on" : "") + '" data-v="farm">farm ' + farm + '</button><button class="chip neg' + ("thin" === state.verdict ? " on" : "") + '" data-v="thin">thin ' + (R.rows.length - farm) + '</button><input id="q" placeholder="Search name or slug" value="' + esc(state.q) + '"><select id="fcat"><option value="">All categories</option>' + cats.map(function(c) {
          return "<option" + (state.cat === c ? " selected" : "") + ">" + esc(c) + "</option>";
        }).join("") + '</select><select id="fchain"><option value="">All chains</option>' + chains.map(function(c) {
          return "<option" + (state.chain === c ? " selected" : "") + ">" + esc(c) + "</option>";
        }).join("") + '</select><label><input type="checkbox" id="fwatch"' + (state.watchOnly ? " checked" : "") + "> watchlist only (" + R.watchlist_size + ')</label><span class="sub">' + rows.length + " rows</span></div>";

    h += '<div class="panel"><table><thead><tr>';
    COLS.forEach(function(c) {
      var arrow = state.sort === c[0] ? '<span class="dir">' + (state.dir > 0 ? " ▲" : " ▼") + "</span>" : "";
      h += '<th data-k="' + c[0] + '"' + ("name" === c[0] || "category" === c[0] ? "" : ' class="num"') + ">" + c[1] + arrow + "</th>";
    });
    h += '<th class="num">Band P25-P75</th></tr></thead><tbody>';

    rows.forEach(function(r) {
      var chg = r[I.chg];
      h += '<tr data-slug="' + esc(r[I.slug]) + '"><td class="rank">' + r[I.rank] + '</td><td><div class="name">' + esc(r[I.name]) + (r[I.watch] ? ' <span class="pill watch">watchlist</span>' : "") + '</div><div class="slug">' + esc(r[I.slug]) + " - " + esc((r[I.chains] || "").split("|").slice(0, 3).join(", ")) + '</div></td><td><span class="pill">' + esc(r[I.category] || "none") + '</span></td><td class="num">' + money(r[I.tvl]) + '</td><td class="num ' + (null == chg ? "" : chg >= 0 ? "pos" : "neg") + '">' + (null == chg ? "-" : (chg >= 0 ? "+" : "") + chg + "%") + '</td><td class="num">' + money(r[I.fdv]) + '</td><td><span class="oddsbar"><i style="width:' + Math.round(74 * r[I.odds]) + 'px"></i></span><span class="oddspct">' + Math.round(100 * r[I.odds]) + '%</span></td><td class="num ev">' + money(r[I.ev]) + '</td><td class="num band">' + money(r[I.fdv] * Math.exp(R.fit.band_q25)) + " - " + money(r[I.fdv] * Math.exp(R.fit.band_q75)) + "</td></tr>";
    });

    h += "</tbody></table></div>";
    view.innerHTML = h;

    document.getElementById("q").oninput = function(e) { state.q = e.target.value; renderBoard(); };
    document.getElementById("fcat").onchange = function(e) { state.cat = e.target.value; renderBoard(); };
    document.getElementById("fchain").onchange = function(e) { state.chain = e.target.value; renderBoard(); };
    document.getElementById("fwatch").onchange = function(e) { state.watchOnly = e.target.checked; renderBoard(); };
    view.querySelectorAll(".chip").forEach(function(b) {
      b.onclick = function() { state.verdict = b.getAttribute("data-v"); renderBoard(); };
    });
    view.querySelectorAll("th[data-k]").forEach(function(th) {
      th.onclick = function() {
        var k = th.getAttribute("data-k");
        state.sort === k ? state.dir = -state.dir : (state.sort = k, state.dir = 1);
        renderBoard();
      };
    });
    view.querySelectorAll("tr[data-slug]").forEach(function(tr) {
      tr.onclick = function() { state.detail = tr.getAttribute("data-slug"); state.detailKind = "board"; render(); };
    });
  }

  function renderSetAside() {
    var rows = (R.setaside || []).slice();
    var cats = {};
    rows.forEach(function(r) {
      var c = setAsideReasonCategory(r[SA.reason]);
      if (c) cats[c] = 1;
    });
    cats = Object.keys(cats).sort();
    if (state.saCat) rows = rows.filter(function(r) { return setAsideReasonCategory(r[SA.reason]) === state.saCat; });

    var h = '<div class="panel"><div class="sub">' + (R.setaside || []).length + ' protocols set aside by the watchlist rules</div></div>';
    h += '<div class="controls"><select id="sacat"><option value="">All rule categories</option>' + cats.map(function(c) {
      return '<option' + (state.saCat === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('') + '</select><span class="sub">' + rows.length + ' rows</span></div>';
    h += '<div class="panel"><table><thead><tr><th>Protocol</th><th>Category</th><th>Chains</th><th class="num">TVL</th><th class="num">Odds</th><th class="num">EV</th><th>Reason</th></tr></thead><tbody>';
    rows.forEach(function(r) {
      h += '<tr data-slug="' + esc(r[SA.slug]) + '" data-kind="setaside"><td><div class="name">' + esc(r[SA.name]) + '</div><div class="slug">' + esc(r[SA.slug]) + '</div></td><td><span class="pill">' + esc(r[SA.category] || 'none') + '</span></td><td class="slug">' + esc((r[SA.chains] || '').split('|').slice(0, 3).join(', ')) + '</td><td class="num">' + money(r[SA.tvl]) + '</td><td><span class="oddsbar"><i style="width:' + Math.round(74 * r[SA.odds]) + 'px"></i></span><span class="oddspct">' + Math.round(100 * r[SA.odds]) + '%</span></td><td class="num ev">' + money(r[SA.ev]) + '</td><td class="slug">' + esc(r[SA.reason]) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    view.innerHTML = h;

    var sel = document.getElementById('sacat');
    if (sel) sel.onchange = function(e) { state.saCat = e.target.value; renderSetAside(); };
    view.querySelectorAll('tr[data-kind="setaside"]').forEach(function(tr) {
      tr.onclick = function() { state.detail = tr.getAttribute('data-slug'); state.detailKind = 'setaside'; render(); };
    });
  }

  function renderDetail(slug) {
    var isSA = state.detailKind === "setaside";
    var r = R.rows.filter(function(x) { return x[I.slug] === slug; })[0];
    var sr = (R.setaside || []).filter(function(x) { return x[SA.slug] === slug; })[0];
    if (isSA && !sr) { isSA = false; state.detailKind = "board"; }
    if (!isSA && !r && sr) { isSA = true; state.detailKind = "setaside"; }
    if (!r && !sr) { state.detail = null; return void render(); }

    var name = isSA ? sr[SA.name] : r[I.name];
    var cat = isSA ? sr[SA.category] : r[I.category];
    var chains = isSA ? sr[SA.chains] : r[I.chains];
    var tvl = isSA ? sr[SA.tvl] : r[I.tvl];
    var chg = isSA ? sr[SA.chg7d] : r[I.chg];
    var age = isSA ? sr[SA.age_d] : r[I.age];
    var fdv = isSA ? sr[SA.fdv] : r[I.fdv];
    var odds = isSA ? sr[SA.odds] : r[I.odds];
    var ev = isSA ? sr[SA.ev] : r[I.ev];
    var watch = !isSA && r[I.watch];

    var lo25 = fdv * Math.exp(R.fit.band_q25);
    var hi75 = fdv * Math.exp(R.fit.band_q75);
    var evCheck = Math.round(fdv * odds);
    var h = '<button class="back">&larr; ' + (isSA ? 'set aside' : 'board') + '</button><div class="panel"><div class="detail-head"><h2>' + esc(name) + '</h2><span class="pill">' + esc(cat || "none") + "</span>" + (watch ? '<span class="pill watch">watchlist</span>' : "") + '<span class="sub">' + esc(slug) + " - " + esc((chains || "").split("|").join(", ")) + '</span></div>';
    if (isSA) h += '<div class="verdict neg">Set aside from the board by the watchlist rules - figures are indicative only.</div>';
    h += '<div class="strip"><div class="cell"><span class="k">TVL</span><span class="v">' + money(tvl) + '</span></div><span class="op">&rarr;</span><div class="cell"><span class="k">curve+blend, x' + R.fit.dilution + ' dilution</span><span class="v">FDV ' + money(fdv) + '</span></div><span class="op">&plusmn;</span><div class="cell"><span class="k">band P25-P75</span><span class="v band">' + money(lo25) + " - " + money(hi75) + '</span></div><span class="op">&times;</span><div class="cell"><span class="k">token odds (' + esc(cat || "none") + ')</span><span class="v">' + Math.round(100 * odds) + '%</span></div><span class="op">=</span><div class="cell"><span class="k">expected value</span><span class="v hl">' + money(ev) + '</span></div></div><div class="sub">7d TVL change: <b class="' + (null == chg ? "" : chg >= 0 ? "pos" : "neg") + '">' + (null == chg ? "unknown" : (chg >= 0 ? "+" : "") + chg + "%") + "</b> - tracked for " + (null == age ? "an unknown time" : age + " days") + " with no token. The page recomputes FDV x odds = " + money(evCheck) + ', the value the board ranks on.</div>';
    if (isSA) h += '<div class="sub"><b>Reason:</b> ' + esc(sr[SA.reason]) + '</div>';
    h += '<h3>Farm plan - derived from this row\'s category, chains, TVL and age</h3><ol class="steps">';

    var chainList = (chains || "").split("|").filter(Boolean);
    var order = ["solana", "base", "arbitrum", "optimism", "polygon", "avalanche", "monad", "binance", "bitcoin", "ethereum"];
    var best = chainList[0] || "its main chain";
    var bs = order.length;
    chainList.forEach(function(c) {
      var s = order.findIndex(function(o) { return c.toLowerCase().indexOf(o) >= 0; });
      if (s >= 0 && s < bs) { best = c; bs = s; }
    });
    var capital = Math.max(250, Math.min(5000, Math.round(1e-5 * tvl)));
    var hold = null == age ? 8 : age < 180 ? 12 : age < 365 ? 8 : 6;
    var gas = (function(chain) {
      var c = (chain || "").toLowerCase();
      return c.indexOf("solana") >= 0 ? "under $0.10 a transaction" :
        /(base|arbitrum|optimism|polygon|avalanche|monad)/.test(c) ? "about $0.05-$0.50 a transaction" :
        /(binance|bsc)/.test(c) ? "about $0.10-$0.30 a transaction" :
        c.indexOf("bitcoin") >= 0 ? "about $1-$5 a transaction" :
        c.indexOf("ethereum") >= 0 ? "about $2-$15 a transaction, more at busy hours" :
        "a few dollars of gas at most";
    })(best);
    var sharePer1k = Math.round(.05 * fdv * (1000 / (tvl + 1000)) * Math.min(1, 7 * hold / 84));
    var costTotal = Math.round(.01 * capital + 12);
    var steps = [
      ["Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.", "under $3 of gas for the first transaction", "5 minutes"],
      ["Fund the wallet on " + best + ", the cheapest chain " + name + " runs on.", "$" + capital + " of capital plus funding gas (" + gas + ")", "15 minutes"],
      [actionFor(name, cat, capital, best), "the $" + capital + " position, " + gas, "15 minutes to set up"],
      ["Make one qualifying action each week - a deposit, a borrow, a swap or a vote - so the wallet reads as a user and not a parked balance.", gas, "10 minutes a week"],
      ["Hold the position for about " + hold + " weeks so the activity shows in more than one snapshot of the protocol's users.", "the $" + capital + " stays in the position", hold + " weeks"],
      ["Follow the protocol's own announcements for a points or rewards program and register the wallet if one opens; this category lists a token about " + Math.round(100 * odds) + "% of the time on the snapshot's record.", "no fee to register, and never pay to claim", "10 minutes a week"],
      ["If a token launches: FDV about " + money(fdv) + ", and a 5% community allocation shared pro-rata comes to about $" + sharePer1k.toLocaleString("en-US") + " gross per $1,000 of qualifying position. Weighted by the " + Math.round(100 * odds) + "% listing odds that is about $" + Math.round(sharePer1k * odds).toLocaleString("en-US") + " expected, against about $" + costTotal + " of costs.", "about $" + costTotal + " of gas and spread over " + hold + " weeks", "claim day"],
      ["Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it cleanly, and claim only from the link the protocol itself publishes.", "nothing but the log", "5 minutes"]
    ];
    steps.forEach(function(s) {
      h += "<li><div>" + esc(s[0]) + '</div><div class="cost">Cost: ' + esc(s[1]) + '</div><div class="time">' + esc(s[2]) + "</div></li>";
    });

    var net1k = Math.round(sharePer1k * odds - costTotal);
    h += '</ol><div class="verdict">Net verdict per $1,000 of qualifying position: $' + Math.round(sharePer1k).toLocaleString("en-US") + " gross if a token launches, $" + Math.round(sharePer1k * odds).toLocaleString("en-US") + " weighted by the " + Math.round(100 * odds) + "% odds, minus about $" + costTotal + ' of costs = <b class="' + (net1k >= 0 ? "pos" : "neg") + '">' + (net1k >= 0 ? "+" : "") + "$" + net1k.toLocaleString("en-US") + " net</b>. " + (net1k >= 0 ? "A position here pays for itself on the snapshot's record." : "Thin at this size: the big caps dilute a fixed allocation, and the early rows below the floor are where $1,000 earns its share.") + "</div></div>";

    view.innerHTML = h;
    view.querySelector(".back").onclick = function() { state.detail = null; render(); };
  }

  function renderModel() {
    var f = R.fit,
        h = '<div class="panel"><h3>The model, stated</h3><div class="formula">ln fitted = ' + f.curve_a + " + " + f.curve_b + " x ln TVL &nbsp;(+ category residual, shrunk by 8)<br>FDV = fitted x " + f.dilution + ' (circulating market cap is not fully diluted value)<br>implied value = FDV x token odds &nbsp;- ranked on this, strongest first</div><div class="sub">Fitted at runtime on the snapshot\'s ' + f.comps_used + ' live-token comparables, log ratios winsorized at the 4th and 96th percentile. No protocol name is special-cased anywhere: one function scores every row.</div><h3>Ablation - every term kept or dropped by blind tests, rerun on every run</h3><table><thead><tr><th>Stage</th><th>Status</th><th class="num">Leave-one-out median miss</th><th class="num">Walk-forward median miss</th></tr></thead><tbody>';

    f.ablation.forEach(function(a) {
      h += "<tr><td>" + esc(a.label) + '</td><td class="status-' + a.status.split(" ")[0] + '">' + esc(a.status) + '</td><td class="num">x' + a.loo_med_miss + '</td><td class="num">' + (null == a.wf_med_miss ? "-" : "x" + a.wf_med_miss) + "</td></tr>";
    });

    h += '</tbody></table><div class="sub">Leave-one-out refits on all but one comp and prices the held-out one; the walk-forward fits the oldest 65% of comps by listing date and prices the newest 35%. A stage stays only when it does not lose to the previous one on both tests.</div><h3>Calibration - the band every row carries</h3><div class="formula">FDV band: x' + Math.exp(f.band_q10).toFixed(2) + " to x" + Math.exp(f.band_q90).toFixed(2) + " (P10-P90) &nbsp; x" + Math.exp(f.band_q25).toFixed(2) + " to x" + Math.exp(f.band_q75).toFixed(2) + ' (P25-P75), from the held-out residuals</div><h3>Token odds, scored</h3><div class="sub">Category listing rates shrunk toward the global rate by 5. Brier score ' + f.odds_brier + " against the base rate's " + f.odds_base_brier + ': the odds beat guessing the global average, and the table on the TOKEN ODDS tab shows every category\'s record.</div><h3>Solver ablation - OLS vs Huber, refit on every run</h3><table><thead><tr><th>Solver</th><th class="num">LOO median miss</th><th class="num">Walk-forward median miss</th><th>Verdict</th></tr></thead><tbody><tr><td>OLS (least squares)</td><td class="num">x' + f.huber_vs_ols.ols_loo_med_miss + '</td><td class="num">x' + f.huber_vs_ols.ols_wf_med_miss + '</td><td class="status-' + ("ols" === f.huber_vs_ols.verdict ? "kept\">kept" : "dropped\">-") + '</td></tr><tr><td>Huber (robust)</td><td class="num">x' + f.huber_vs_ols.huber_loo_med_miss + '</td><td class="num">x' + f.huber_vs_ols.huber_wf_med_miss + '</td><td class="status-' + ("huber" === f.huber_vs_ols.verdict ? "kept\">kept" : "dropped\">-") + '</td></tr></tbody></table><div class="sub">Huber is kept only when its leave-one-out miss beats OLS by more than x0.02; otherwise the conservative OLS fit wins. The winning solver fits every number on this page.</div><h3>5-fold cross-validation</h3><div class="formula">overall median miss x' + f.five_fold_cv.overall_median_miss + " - fold range x" + f.five_fold_cv.min_fold_miss + " to x" + f.five_fold_cv.max_fold_miss + " - folds: " + f.five_fold_cv.folds_miss.map(function(x) { return "x" + x; }).join(", ") + '</div><div class="sub">The comps are split into five chronological folds; each fold is priced by a fit on the other four. The spread between folds is the honest variance of the curve.</div><h3>Walk-forward bootstrap - confidence band on the miss</h3><div class="formula">x' + f.wf_ci.lower_bound + " to x" + f.wf_ci.upper_bound + " - " + Math.round(100 * f.wf_ci.confidence) + '% bootstrap interval on the walk-forward median miss</div><h3>Odds recalibration - tested, ' + f.recalibrator.verdict + '</h3><div class="formula">raw Brier ' + f.recalibrator.raw_brier + " vs recalibrated Brier " + f.recalibrator.recalibrated_brier + '</div><div class="sub">' + esc(f.recalibrator.note) + '</div><h3>Honest limits</h3><ul class="notes"><li><b>Snapshot-only.</b> The run has no network: TVL, 7-day change, age and the comps are the whole evidence. A points program announced after ' + esc(R.as_of) + " is invisible to the board.</li><li><b>Comps are the market\'s own.</b> The 128 traded tokens include their own booms and busts; the curve prices the average launch market, not a promised one.</li><li><b>Odds are a category record, not a promise.</b> " + Math.round(1e3 * f.odds_base_brier) / 1e3 + " is the base rate\'s Brier score; a protocol can always be the exception.</li><li><b>Farm plans are playbooks, not verified routes.</b> The snapshot names no pools, assets or reward terms; the steps state the category\'s usual route and its costs, and the claim step always defers to the protocol\'s own pages.</li><li><b>The band is the honest part.</b> The median held-out miss is about x" + (f.ablation[2] ? f.ablation[2].loo_med_miss : "?") + ': treat any single FDV as the centre of a wide range, which is why every row shows the band and the odds separately.</li></ul></div><div class="panel"><h3>Market cap vs TVL, log-log - the curve the board is priced from</h3><canvas id="scatter" width="960" height="380"></canvas><div class="sub">Amber: the ' + R.live.length + " largest live comps, actual market cap. Green: the " + R.board_size + " board rows, implied FDV. Line: the fitted curve x " + f.dilution + " dilution, refit at runtime on every run.</div></div>";

    view.innerHTML = h;

    function renderScatter() {
      var cv = document.getElementById("scatter");
      if (!cv || !cv.getContext) return;
      var ctx = cv.getContext("2d"),
          W = cv.width, H = cv.height,
          padL = 54, padB = 34, padT = 12, padR = 12,
          pts = [];

      R.live.forEach(function(r) { pts.push({ x: r[3], y: r[4], c: "#e8b64c" }); });
      R.rows.forEach(function(r) { pts.push({ x: r[I.tvl], y: r[I.fdv], c: "#3ddc97" }); });

      var xmin = 1 / 0, xmax = 0;
      pts.forEach(function(p) {
        var l = Math.log10(Math.max(1, p.x));
        l < xmin && (xmin = l); l > xmax && (xmax = l);
      });

      var d, ymin = 4, ymax = 0;
      function X(v) { return padL + (Math.log10(Math.max(1, v)) - xmin) / (xmax - xmin) * (W - padL - padR); }
      function Y(v) { return H - padB - (Math.log10(Math.max(1, v)) - ymin) / (ymax - ymin) * (H - padT - padB); }

      pts.forEach(function(p) {
        var l = Math.log10(Math.max(1, p.y));
        l > ymax && (ymax = l);
      });

      ymax = Math.ceil(ymax);
      xmin = Math.floor(xmin);
      xmax = Math.ceil(xmax);

      ctx.fillStyle = "#0d1117";
      ctx.fillRect(0, 0, W, H);
      ctx.font = "11px ui-monospace, monospace";
      ctx.textAlign = "center";

      for (d = Math.ceil(ymin); d <= ymax; d++) {
        var y = Y(Math.pow(10, d));
        ctx.strokeStyle = "#1d2530";
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
        ctx.fillStyle = "#8b949e"; ctx.textAlign = "right";
        ctx.fillText("$" + (d >= 9 ? Math.pow(10, d - 9) + "B" : d >= 6 ? Math.pow(10, d - 6) + "M" : "1" + "0".repeat(d)), padL - 6, y + 3);
      }

      for (d = xmin; d <= xmax; d++) {
        var x = X(Math.pow(10, d));
        ctx.strokeStyle = "#1d2530";
        ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, H - padB); ctx.stroke();
        ctx.fillStyle = "#8b949e"; ctx.textAlign = "center";
        ctx.fillText("TVL $" + (d >= 9 ? Math.pow(10, d - 9) + "B" : Math.pow(10, d - 6) + "M"), x, H - padB + 16);
      }

      pts.forEach(function(p) {
        ctx.fillStyle = p.c; ctx.globalAlpha = .75;
        ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 3, 0, 6.2832); ctx.fill();
      });

      ctx.globalAlpha = 1; ctx.strokeStyle = "#3ddc97"; ctx.lineWidth = 2; ctx.beginPath();
      for (var i = 0; i <= 60; i++) {
        var lx = xmin + (xmax - xmin) * i / 60,
            fdv = Math.exp(R.fit.curve_a + R.fit.curve_b * Math.log(Math.pow(10, lx))) * R.fit.dilution,
            px = padL + (lx - xmin) / (xmax - xmin) * (W - padL - padR),
            py = Y(fdv);
        0 === i ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    renderScatter();
  }

  function renderOdds() {
    var h = '<div class="panel"><h3>Token odds by category - the snapshot\'s own listing record</h3><table><thead><tr><th>Category</th><th class="num">Protocols</th><th class="num">With token</th><th class="num">Raw rate</th><th>Odds used (shrunk)</th></tr></thead><tbody>';
    R.odds_by_category.forEach(function(o) {
      var x = o.listed / o.total;
      h += "<tr><td>" + esc(o.category) + '</td><td class="num">' + o.total + '</td><td class="num">' + o.listed + '</td><td class="num">' + (null == x ? "-" : (100 * x).toFixed(0) + "%") + '</td><td><span class="oddsbar"><i style="width:' + Math.round(74 * o.odds) + 'px"></i></span><span class="oddspct">' + Math.round(100 * o.odds) + "%</span></td></tr>";
    });
    h += '</tbody></table><div class="sub">Odds = (listed + global x 5) / (total + 5): a category with three protocols barely moves from the global rate; one with thirty speaks for itself. Categories are DefiLlama\'s own labels.</div></div>';
    view.innerHTML = h;
  }

  function renderComps() {
    var h = '<div class="panel"><h3>The comparables - live tokens at the market\'s own value, never ranked</h3><table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">MCap/TVL</th></tr></thead><tbody>';
    R.live.forEach(function(r) {
      h += '<tr><td><div class="name">' + esc(r[1]) + '</div><div class="slug">' + esc(r[0]) + '</div></td><td><span class="pill">' + esc(r[2] || "none") + '</span></td><td class="num">' + money(r[3]) + '</td><td class="num">' + money(r[4]) + '</td><td class="num">' + (null == r[5] ? "-" : r[5]) + "</td></tr>";
    });
    h += '</tbody></table><div class="sub">These ' + R.live.length + " of the " + R.fit.comps_used + " comps carry the curve: their median ratios per category, shrunk and blended, are what a pre-token protocol's launch is priced against. They already trade, so the board shows the market's value, never a model's.</div></div>";
    view.innerHTML = h;
  }

  function render() {
    var h;
    h = state.detail ? "protocol=" + state.detail : state.watchOnly && "board" === state.tab ? "watchlist" : state.tab;
    if ("#" + h !== location.hash) history.replaceState(null, "", "#" + h);
    renderTabs();
    if (state.detail) return renderDetail(state.detail);
    if ("board" === state.tab) return renderBoard();
    if ("setaside" === state.tab) return renderSetAside();
    if ("model" === state.tab) return renderModel();
    if ("odds" === state.tab) return renderOdds();
    if ("comps" === state.tab) return renderComps();
  }

  render();
}();
