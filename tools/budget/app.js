/* 화면·저장 (계산은 calc.js). 서버 없음: 브라우저 localStorage + JSON 파일 내보내기/가져오기. */
(function () {
  "use strict";
  var C = window.BudgetCalc;
  var KEY = "budget-webapp-v1";
  var state, editing = -1, usingExample = false;

  /* ---------- 저장 ---------- */
  function load() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { /* 저장 막힌 브라우저 */ }
    if (raw) {
      try {
        var d = JSON.parse(raw);
        if (C.validate(d).length === 0) return d;
      } catch (e) { /* 깨진 자료면 예시로 */ }
    }
    usingExample = true;
    return C.example();
  }
  function save() {
    usingExample = false;
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { notice("이 브라우저는 저장이 막혀 있습니다. 내보내기로 파일을 받아 두세요."); }
  }

  /* ---------- 작은 도구 ---------- */
  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === "text") e.textContent = attrs[k];
      else if (k === "cls") e.className = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return e;
  }
  function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); }
  function won(n) { return C.won(n) + "원"; }
  function pct(x) { return (Math.round(x * 1000) / 10).toFixed(1) + "%"; }
  function statusKey(s) { return { "여유": "ok", "주의": "warn", "초과": "over", "수입 기다림": "wait" }[s]; }
  function notice(msg) { var n = $("notice"); n.textContent = msg; n.hidden = !msg; }
  function intVal(v) { var n = Math.round(Number(v)); return isFinite(n) ? n : 0; }

  /* 기준일: 주소에 ?today=YYYY-MM-DD 가 있으면 그 날 (미리보기·시험용), 아니면 오늘 */
  function today() {
    var m = /[?&]today=(\d{4}-\d{2}-\d{2})/.exec(location.search);
    if (m && C.isDate(m[1])) return m[1];
    var d = new Date();
    return C.dayStr(Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000));
  }

  /* ---------- 이번 주 ---------- */
  function renderWeek() {
    var s = state.settings, plan = C.weeklyPlan(state), t = C.todayLeft(state, today());
    var cur = plan[t.week - 1];
    $("hero-week").textContent = "(" + t.week + "주차)";
    $("hero-left").textContent = won(t.left);
    $("hero-left").className = "hero-num" + (t.left < 0 ? " neg" : "");
    $("hero-sub").textContent = cur ? "한도 " + won(cur.limit) + " 중 " + won(cur.spent) + " 씀 · " + cur.status : "";
    $("f-period").textContent = s.start + " ~ " + C.monthEnd(s.start);
    $("f-weeks").textContent = C.weeksInMonth(s.start) + "주";
    $("f-reserve").textContent = won(C.fixedTotal(state.fixed) + (+s.save || 0) + (+s.cushion || 0));
    var box = $("week-list");
    clear(box);
    plan.forEach(function (p) {
      var k = statusKey(p.status);
      var used = p.limit > 0 ? Math.min(100, p.spent / p.limit * 100) : (p.spent > 0 ? 100 : 0);
      var meter = el("div", { cls: "meter" }, [el("i")]);
      meter.firstChild.style.width = used.toFixed(0) + "%";
      box.appendChild(el("div", { cls: "card s-" + k + (p.week === t.week ? " now" : ""), "data-week": p.week }, [
        el("div", { cls: "card-top" }, [
          el("b", { text: p.week + "주차 · " + p.from.slice(5) + "~" + p.to.slice(5) }),
          el("span", { cls: "badge s-" + k, text: p.status })
        ]),
        meter,
        el("dl", {}, [
          el("dt", { text: "이번 주 한도" }), el("dd", { cls: "limit", text: won(p.limit) }),
          el("dt", { text: "이번 주 쓴 돈" }), el("dd", { text: won(p.spent) }),
          el("dt", { text: "남은 한도" }), el("dd", { cls: "left" + (p.left < 0 ? " neg" : ""), text: won(p.left) }),
          el("dt", { text: "받은 돈 누계" }), el("dd", { text: won(p.received) }),
          el("dt", { text: "지난주까지 쓴 생활비" }), el("dd", { text: won(p.spent_before) }),
          el("dt", { text: "나눠 쓸 돈 / 남은 주" }), el("dd", { text: won(p.free) + " / " + p.weeks_left })
        ])
      ]));
    });
  }

  /* ---------- 기록 ---------- */
  function fillCats(kind, selected) {
    var sel = document.querySelector("#row-form [name=cat]");
    clear(sel);
    (kind === "수입" ? C.INCOME_CATS : C.SPEND_CATS).forEach(function (c) {
      sel.appendChild(el("option", { value: c, text: c }));
    });
    if (selected) sel.value = selected;
  }
  function renderRows() {
    var box = $("row-list"), start = state.settings.start;
    clear(box);
    $("row-count").textContent = state.rows.length + " / " + C.MAX_ROWS + "줄";
    var order = state.rows.map(function (r, i) { return i; });
    order.sort(function (a, b) { return state.rows[b].date < state.rows[a].date ? -1 : state.rows[b].date > state.rows[a].date ? 1 : b - a; });
    if (!order.length) box.appendChild(el("div", { cls: "empty", text: "아직 기록이 없습니다." }));
    order.forEach(function (i) {
      var r = state.rows[i], w = C.weekOf(r.date, start);
      var edit = el("button", { type: "button", text: "고치기" });
      var del = el("button", { type: "button", cls: "danger", text: "지우기" });
      edit.onclick = function () { startEdit(i); };
      del.onclick = function () {
        if (!confirm(r.date + " " + (r.memo || r.cat) + " 기록을 지울까요?")) return;
        state.rows.splice(i, 1); editing = -1; save(); render();
      };
      box.appendChild(el("div", { cls: "item" }, [
        el("div", { cls: "main" }, [
          el("div", { cls: "t1", text: (r.memo || r.cat) }),
          el("div", { cls: "t2", text: r.date + " · " + r.cat + (w >= 1 ? " · " + w + "주차" : " · 이번 달 전") })
        ]),
        el("span", { cls: "amt" + (r.kind === "수입" ? " in" : ""), text: (r.kind === "수입" ? "+" : "-") + won(r.amount) }),
        edit, del
      ]));
    });
  }
  function resetForm() {
    var f = $("row-form");
    editing = -1;
    f.reset();
    f.date.value = today();
    fillCats("지출");
    $("row-form-title").textContent = "기록 넣기";
    $("row-submit").textContent = "넣기";
    $("row-cancel").hidden = true;
  }
  function startEdit(i) {
    var f = $("row-form"), r = state.rows[i];
    editing = i;
    f.querySelector("[value='" + r.kind + "']").checked = true;
    fillCats(r.kind, r.cat);
    f.date.value = r.date; f.amount.value = r.amount; f.memo.value = r.memo || "";
    $("row-form-title").textContent = "기록 고치기";
    $("row-submit").textContent = "고친 내용 저장";
    $("row-cancel").hidden = false;
    f.scrollIntoView({ behavior: "smooth" });
  }

  /* ---------- 월 마감 ---------- */
  function renderClose() {
    var m = C.monthClose(state);
    $("c-period").textContent = m.period;
    var facts = $("close-facts");
    clear(facts);
    [
      ["지난달에서 넘어온 돈", won(m.carry)],
      ["이번 달 받은 수입", won(m.income)],
      ["수입 들어온 횟수", m.income_count + "번"],
      ["고정 지출 (실제 낸 돈)", won(m.fixed_paid)],
      ["고정 지출 계획과 차이", won(m.fixed_gap)],
      ["생활비 (고정비 뺀 지출)", won(m.living)],
      ["남은 돈", won(m.left), "big"],
      ["저축 목표", won(m.save)],
      ["저축 목표 달성", m.save_status],
      ["다음 달 넘길 돈 (저축 뺀 생활비)", won(m.next_carry), "big"],
      ["한도 넘긴 주 수", m.over_weeks + "주"]
    ].forEach(function (x) {
      facts.appendChild(el("li", { cls: x[2] || "" }, [el("span", { text: x[0] }), el("b", { text: x[1] })]));
    });
    var bars = $("cat-list");
    clear(bars);
    m.cats.forEach(function (c) {
      var tr = el("div", { cls: "track" }, [el("i")]);
      tr.firstChild.style.width = (c.share * 100).toFixed(1) + "%";
      bars.appendChild(el("div", { cls: "bar" }, [el("span", { text: c.cat }), tr, el("span", { cls: "v", text: won(c.amount) + " · " + pct(c.share) })]));
    });
    bars.appendChild(el("div", { cls: "bar" }, [el("b", { text: "합계" }), el("span"), el("b", { cls: "v", text: won(m.cat_total) + " · " + pct(m.share_total) })]));
  }

  /* ---------- 설정 ---------- */
  function renderSettings() {
    var f = $("settings-form"), s = state.settings;
    ["start", "carry", "save", "cushion", "cap"].forEach(function (k) { f[k].value = s[k]; });
    $("fixed-total").textContent = "합계 " + won(C.fixedTotal(state.fixed)) + " · " + state.fixed.length + "/" + C.MAX_FIXED;
    var box = $("fixed-list");
    clear(box);
    if (!state.fixed.length) box.appendChild(el("div", { cls: "empty", text: "고정 지출이 없습니다." }));
    state.fixed.forEach(function (x, i) {
      var del = el("button", { type: "button", cls: "danger", text: "지우기" });
      del.onclick = function () { state.fixed.splice(i, 1); save(); render(); };
      box.appendChild(el("div", { cls: "item" }, [el("div", { cls: "main" }, [el("div", { cls: "t1", text: x.name })]),
        el("span", { cls: "amt", text: won(x.amount) }), del]));
    });
    $("fixed-form").hidden = state.fixed.length >= C.MAX_FIXED;
  }

  function render() {
    renderWeek(); renderRows(); renderClose(); renderSettings();
    if (usingExample) notice("지금 보이는 숫자는 가상 예시입니다. '설정 > 모두 지우기' 뒤 내 값으로 시작하세요.");
    else notice("");
  }

  /* ---------- 이벤트 ---------- */
  function go(tab) {
    document.querySelectorAll(".tab").forEach(function (s) { s.hidden = s.getAttribute("data-tab") !== tab; });
    document.querySelectorAll(".tabs button").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-go") === tab); });
    window.scrollTo(0, 0);
  }

  function wire() {
    document.querySelectorAll(".tabs button").forEach(function (b) {
      b.onclick = function () { go(b.getAttribute("data-go")); };
    });
    var rf = $("row-form");
    rf.querySelectorAll("[name=kind]").forEach(function (r) { r.onchange = function () { fillCats(r.value); }; });
    rf.onsubmit = function (ev) {
      ev.preventDefault();
      var row = {
        date: rf.date.value, kind: rf.querySelector("[name=kind]:checked").value,
        cat: rf.cat.value, memo: rf.memo.value.trim(), amount: intVal(rf.amount.value)
      };
      if (!C.isDate(row.date) || row.amount <= 0) { alert("날짜와 금액(0보다 큰 수)을 적어 주세요."); return; }
      if (editing >= 0) state.rows[editing] = row;
      else {
        if (state.rows.length >= C.MAX_ROWS) { alert("기록은 " + C.MAX_ROWS + "줄까지입니다. 월 마감 뒤 새 달을 시작하세요."); return; }
        state.rows.push(row);
      }
      save(); resetForm(); render();
    };
    $("row-cancel").onclick = resetForm;

    var sf = $("settings-form");
    sf.onchange = function () {
      if (!C.isDate(sf.start.value)) { alert("시작일을 골라 주세요."); renderSettings(); return; }
      state.settings = {
        start: sf.start.value, carry: intVal(sf.carry.value), save: intVal(sf.save.value),
        cushion: intVal(sf.cushion.value), cap: intVal(sf.cap.value)
      };
      save(); render();
    };
    sf.onsubmit = function (ev) { ev.preventDefault(); };
    var ff = $("fixed-form");
    ff.onsubmit = function (ev) {
      ev.preventDefault();
      if (state.fixed.length >= C.MAX_FIXED) return;
      state.fixed.push({ name: ff.elements.namedItem("name").value.trim(), amount: intVal(ff.elements.namedItem("amount").value) });
      ff.reset(); save(); render();
    };

    $("new-month").onclick = function () {
      var m = C.monthClose(state);
      var next = C.dayStr(C.dayNum(C.monthEnd(state.settings.start)) + 1);
      if (!confirm("새 달(" + next + ")을 시작할까요?\n넘어온 돈 " + won(m.next_carry) + "으로 바뀌고 기록 " + state.rows.length + "줄은 지워집니다.\n먼저 내보내기를 했는지 확인하세요.")) return;
      state.settings.start = next;
      state.settings.carry = m.next_carry;
      state.rows = [];
      save(); render(); go("week");
    };

    $("export").onclick = function () {
      var blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      var a = el("a", { href: URL.createObjectURL(blob), download: "가계부-" + state.settings.start + ".json" });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    };
    $("import").onchange = function (ev) {
      var file = ev.target.files[0];
      if (!file) return;
      var rd = new FileReader();
      rd.onload = function () {
        var d;
        try { d = JSON.parse(rd.result); } catch (e) { alert("JSON 파일이 아닙니다."); return; }
        var errs = C.validate(d);
        if (errs.length) { alert("가져올 수 없습니다:\n" + errs.slice(0, 5).join("\n")); return; }
        if (!confirm("지금 자료를 이 파일(기록 " + d.rows.length + "줄)로 바꿀까요?")) return;
        state = { version: 1, settings: d.settings, fixed: d.fixed, rows: d.rows };
        save(); resetForm(); render();
      };
      rd.readAsText(file);
      ev.target.value = "";
    };
    $("load-example").onclick = function () {
      if (!confirm("지금 자료를 가상 예시로 바꿀까요?")) return;
      state = C.example(); save(); usingExample = true; resetForm(); render();
    };
    $("clear-all").onclick = function () {
      if (!confirm("기록·고정 지출을 모두 지우고 이번 달부터 새로 시작할까요?")) return;
      var t = today();
      state = { version: 1, settings: { start: t.slice(0, 8) + "01", carry: 0, save: 0, cushion: 0, cap: 0 }, fixed: [], rows: [] };
      save(); resetForm(); render(); go("settings");
    };
  }

  state = load();
  wire();
  resetForm();
  render();
  var tab = /[?&]tab=(\w+)/.exec(location.search);
  if (tab && document.querySelector("[data-tab='" + tab[1] + "']")) go(tab[1]);
})();
