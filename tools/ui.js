/* 화면 연결 - 입력이 바뀔 때마다 ToolCalc 로 계산해 [data-out] 칸에 적는다.
 * 계산은 calc.js, 세율·한도는 rules.js. 저장·전송 없음(입력은 이 화면에만 있음).
 * 주소 뒤 ?amount=100000&months=12 처럼 붙이면 그 값으로 채워 시작한다.
 */
(function () {
  "use strict";
  var C = window.ToolCalc, RULES = window.ToolRules.RULES;

  function won(n) { return Math.round(n).toLocaleString("ko-KR") + "원"; }
  function pct(x) { return (Math.round(x * 1000) / 10).toLocaleString("ko-KR") + "%"; }
  function fmt(value, kind) {
    if (kind === "pct") return pct(value);
    if (kind === "text") return String(value);
    return won(value);
  }

  function ruleText(r) {
    var x = r.v;
    if (x === null || x === undefined) return "-";
    if (typeof x === "boolean") return x ? "예" : "아니오";
    if (Array.isArray(x)) return pct(x[0][1]) + " ~ " + pct(x[x.length - 1][1]) + " (" + x.length + "구간)";
    if (typeof x === "number") return x >= 1000 ? won(x) : pct(x);
    return String(x);
  }

  /* 근거 표: <table class="rules" data-keys="a,b"> */
  function renderRules() {
    var tables = document.querySelectorAll("table.rules[data-keys]");
    Array.prototype.forEach.call(tables, function (t) {
      var html = "<thead><tr><th>항목</th><th>값</th><th>근거 · 확인일</th></tr></thead><tbody>";
      t.getAttribute("data-keys").split(",").forEach(function (k) {
        var r = RULES[k.trim()];
        if (!r) return;
        var need = r.status !== "확인";
        html += "<tr><td>" + r.label + "</td><td>" + ruleText(r) + "</td><td>" + r.src +
          " · " + r.checked + " <span class=\"badge" + (need ? " need" : "") + "\">" + r.status + "</span></td></tr>";
      });
      t.innerHTML = html + "</tbody>";
    });
  }

  function readAll(form) {
    var out = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || el.closest(".trade")) return;
      if (el.type === "radio" && !el.checked) return;
      out[el.name] = el.value;
    });
    return out;
  }

  function readTrades(form) {
    return Array.prototype.map.call(form.querySelectorAll(".trade"), function (row) {
      var t = {};
      Array.prototype.forEach.call(row.querySelectorAll("[data-f]"), function (el) { t[el.getAttribute("data-f")] = el.value; });
      return t;
    });
  }

  var TOOLS = {
    overseas: function (form) { return C.overseasStockTax({ trades: readTrades(form) }); },
    dividend: function (form) { return C.dividendTax(readAll(form)); },
    savings: function (form) { return C.savingsInterest(readAll(form)); },
    pension: function (form) { return C.pensionCredit(readAll(form)); },
    soldier: function (form) { return C.soldierSavings(readAll(form)); }
  };

  function render(res) {
    Array.prototype.forEach.call(document.querySelectorAll("[data-out]"), function (el) {
      var k = el.getAttribute("data-out");
      if (k in res) el.textContent = fmt(res[k], el.getAttribute("data-fmt"));
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-show-if]"), function (el) {
      var k = el.getAttribute("data-show-if"), neg = k.charAt(0) === "!";
      var on = !!res[neg ? k.slice(1) : k];
      el.hidden = neg ? on : !on;
    });
  }

  function addTrade(form, values) {
    var list = form.querySelector(".trades");
    var tpl = document.getElementById("trade-tpl");
    var node = tpl.content.firstElementChild.cloneNode(true);
    list.appendChild(node);
    if (values) Object.keys(values).forEach(function (k) {
      var el = node.querySelector("[data-f=\"" + k + "\"]");
      if (el) el.value = values[k];
    });
    numberTrades(form);
    return node;
  }

  function numberTrades(form) {
    var rows = form.querySelectorAll(".trade");
    Array.prototype.forEach.call(rows, function (row, i) {
      row.querySelector(".trade-no").textContent = "거래 " + (i + 1);
      row.querySelector(".del").hidden = rows.length === 1;
    });
  }

  function applyDefaults(form) {
    Array.prototype.forEach.call(form.querySelectorAll("[data-default-rule]"), function (el) {
      var r = RULES[el.getAttribute("data-default-rule")];
      var scale = parseFloat(el.getAttribute("data-scale") || "1");
      if (r && el.value === "") el.value = Math.round(r.v * scale * 1000) / 1000;
    });
  }

  function applyQuery(form, tool) {
    var q = new URLSearchParams(location.search);
    var tradeVals = {};
    q.forEach(function (value, key) {
      if (tool === "overseas" && /^(sell|buy|fee|sellFx|buyFx)$/.test(key)) { tradeVals[key] = value; return; }
      var el = form.elements[key];
      if (!el) return;
      if (el.length && el[0] && el[0].type === "radio") {
        Array.prototype.forEach.call(el, function (r) { r.checked = r.value === value; });
      } else {
        el.value = value;
      }
    });
    return tradeVals;
  }

  function start() {
    renderRules();
    var form = document.getElementById("calc");
    if (!form) return;
    var tool = form.getAttribute("data-tool");
    var run = function () {
      var res = TOOLS[tool](form);
      render(res);
      form.setAttribute("data-ready", "1");
    };
    applyDefaults(form);
    var tradeVals = applyQuery(form, tool);
    if (tool === "overseas") {
      addTrade(form, Object.keys(tradeVals).length ? tradeVals : null);
      form.querySelector(".add").addEventListener("click", function () { addTrade(form); run(); });
      form.addEventListener("click", function (e) {
        if (e.target.classList.contains("del")) { e.target.closest(".trade").remove(); numberTrades(form); run(); }
      });
    }
    form.addEventListener("input", run);
    form.addEventListener("change", run);
    form.addEventListener("submit", function (e) { e.preventDefault(); run(); });
    run();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
