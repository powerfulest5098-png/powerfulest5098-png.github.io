/* 변동수입 생활비 가계부 - 계산만 하는 순수 함수 모음 (화면·저장과 분리).
 *
 * 1218-budget-sheet/변동수입_생활비_가계부.xlsx 의 수식을 그대로 옮겼다.
 *   주간 한도 = (넘어온 돈 + 이번 주까지 받은 수입 - 지난주까지 쓴 생활비
 *               - 고정 지출 - 저축 목표 - 비상 여유분) / 남은 주 수
 *               (한 주 최대가 있으면 그 아래로, 0 아래면 0, 100원 단위 내림)
 *
 * 날짜는 "YYYY-MM-DD" 글자로 받는다 (시간대 영향 없도록 UTC 날짜 번호로 계산).
 * 브라우저에서는 window.BudgetCalc, node 에서는 require("./calc.js").
 */
(function (root) {
  "use strict";

  var DAY = 86400000;
  var INCOME_CATS = ["알바", "과외", "용돈", "장학금", "기타수입"];
  var SPEND_CATS = ["식비", "카페·간식", "교통", "생활용품", "여가", "의류·미용", "선물·경조사", "기타지출", "고정비"];
  var MAX_WEEKS = 5;      // 시트 주간 표 5줄
  var MAX_FIXED = 7;      // 시트 고정 지출 7줄 (A19:A25)
  var MAX_ROWS = 500;     // 시트 기록 500줄

  /* "YYYY-MM-DD" -> 1970-01-01 부터 날 수 */
  function dayNum(s) {
    var p = String(s).split("-");
    return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / DAY);
  }

  function dayStr(n) {
    var d = new Date(n * DAY);
    var m = d.getUTCMonth() + 1, dd = d.getUTCDate();
    return d.getUTCFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (dd < 10 ? "0" : "") + dd;
  }

  function isDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
    return dayStr(dayNum(s)) === s;
  }

  /* 엑셀 EDATE(start,1): 한 달 뒤 같은 날 (없으면 그 달 말일) */
  function edate1(start) {
    var p = start.split("-");
    var y = +p[0], m = +p[1], d = +p[2];
    var ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
    var last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    return Math.round(Date.UTC(ny, nm - 1, Math.min(d, last)) / DAY);
  }

  /* 이번 달 끝일 = EDATE(start,1)-1 */
  function monthEnd(start) { return dayStr(edate1(start) - 1); }

  /* 주간 한도!B3 = ROUNDUP((EDATE(start,1)-start)/7,0) */
  function weeksInMonth(start) { return Math.ceil((edate1(start) - dayNum(start)) / 7); }

  /* 입력!F = INT((날짜-start)/7)+1 */
  function weekOf(date, start) { return Math.floor((dayNum(date) - dayNum(start)) / 7) + 1; }

  function sum(list, f) {
    var t = 0;
    for (var i = 0; i < list.length; i++) t += f(list[i]);
    return t;
  }

  function fixedTotal(fixed) {           // 입력!B16
    return sum(fixed || [], function (f) { return +f.amount || 0; });
  }

  function num(x) { return +x || 0; }

  /* 주간 한도 탭 표 (10~14행). 행마다 시트 칸 D~K 와 같은 값. */
  function weeklyPlan(data) {
    var s = data.settings, rows = data.rows || [];
    var start = s.start, n = weeksInMonth(start);
    var reserve = fixedTotal(data.fixed) + num(s.save) + num(s.cushion);   // B4
    var cap = num(s.cap);
    var startN = dayNum(start), endN = edate1(start) - 1;
    var wk = rows.map(function (r) { return weekOf(r.date, start); });
    var out = [];
    for (var w = 1; w <= Math.min(n, MAX_WEEKS); w++) {
      var received = num(s.carry), before = 0, spent = 0;
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i], k = wk[i], a = num(r.amount);
        if (r.kind === "수입" && k >= 1 && k <= w) received += a;                          // D
        if (r.kind === "지출" && r.cat !== "고정비") {
          if (k >= 1 && k < w) before += a;                                                  // E
          if (k === w) spent += a;                                                           // I
        }
      }
      var free = received - before - reserve;                                                // F
      var weeksLeft = n - w + 1;                                                             // G
      var share = free / weeksLeft;
      if (cap > 0) share = Math.min(cap, share);
      var limit = Math.max(0, Math.floor(share / 100) * 100);                                // H
      var left = limit - spent;                                                              // J
      var status = left < 0 ? "초과" : limit === 0 ? "수입 기다림" : spent >= limit * 0.8 ? "주의" : "여유";  // K
      var from = startN + (w - 1) * 7;
      out.push({
        week: w, from: dayStr(from), to: dayStr(Math.min(from + 6, endN)),
        received: received, spent_before: before, free: free, weeks_left: weeksLeft,
        limit: limit, spent: spent, left: left, status: status
      });
    }
    return out;
  }

  /* 주간 한도!B5 = MIN(MAX(INT((오늘-start)/7)+1,1),주 수) */
  function currentWeek(start, today) {
    return Math.min(Math.max(weekOf(today, start), 1), weeksInMonth(start));
  }

  /* 주간 한도!B6 = 오늘 기준 이번 주 남은 돈 */
  function todayLeft(data, today) {
    var plan = weeklyPlan(data);
    var w = currentWeek(data.settings.start, today);
    return { week: w, left: plan[w - 1] ? plan[w - 1].left : 0 };
  }

  function won(n) {                      // TEXT(x,"#,##0")
    var neg = n < 0, s = String(Math.round(Math.abs(n)));
    s = s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (neg ? "-" : "") + s;
  }

  /* 월 마감 탭 (B3~B14 + 분류 표 17~26행) */
  function monthClose(data) {
    var s = data.settings, start = s.start;
    var a = dayNum(start), b = edate1(start);                        // >=start, <EDATE
    var inm = (data.rows || []).filter(function (r) { var d = dayNum(r.date); return d >= a && d < b; });
    var income = sum(inm, function (r) { return r.kind === "수입" ? num(r.amount) : 0; });            // B5
    var incomeCount = inm.filter(function (r) { return r.kind === "수입"; }).length;               // B6
    var fixedPaid = sum(inm, function (r) { return r.kind === "지출" && r.cat === "고정비" ? num(r.amount) : 0; });  // B7
    var living = sum(inm, function (r) { return r.kind === "지출" && r.cat !== "고정비" ? num(r.amount) : 0; });     // B9
    var carry = num(s.carry), save = num(s.save);
    var left = carry + income - fixedPaid - living;                                                 // B10
    var spendAll = fixedPaid + living;
    var cats = SPEND_CATS.map(function (c) {
      var amt = sum(inm, function (r) { return r.kind === "지출" && r.cat === c ? num(r.amount) : 0; });
      return { cat: c, amount: amt, share: spendAll === 0 ? 0 : amt / spendAll };
    });
    var plan = weeklyPlan(data);
    return {
      period: start + " ~ " + monthEnd(start),                                                      // B3
      carry: carry, income: income, income_count: incomeCount,
      fixed_paid: fixedPaid, fixed_gap: fixedPaid - fixedTotal(data.fixed),                         // B8
      living: living, left: left, save: save,
      save_status: left >= save ? "달성" : "미달 " + won(save - left) + "원",                        // B12
      next_carry: Math.max(0, left - save),                                                         // B13
      over_weeks: plan.filter(function (p) { return p.status === "초과"; }).length,                 // B14
      cats: cats,
      cat_total: sum(cats, function (c) { return c.amount; }),
      share_total: sum(cats, function (c) { return c.share; })
    };
  }

  /* 가져오기 파일 검사: 문제 목록 (빈 배열이면 통과) */
  function validate(data) {
    var errs = [];
    if (!data || typeof data !== "object") return ["JSON 객체가 아닙니다"];
    var s = data.settings || {};
    if (!isDate(s.start)) errs.push("시작일이 YYYY-MM-DD 날짜가 아닙니다");
    ["carry", "save", "cushion", "cap"].forEach(function (k) {
      if (typeof s[k] !== "number" || !isFinite(s[k])) errs.push("설정 " + k + " 가 숫자가 아닙니다");
    });
    if (!Array.isArray(data.fixed)) errs.push("고정 지출 목록이 없습니다");
    else if (data.fixed.length > MAX_FIXED) errs.push("고정 지출은 " + MAX_FIXED + "줄까지입니다");
    if (!Array.isArray(data.rows)) errs.push("기록 목록이 없습니다");
    else {
      if (data.rows.length > MAX_ROWS) errs.push("기록은 " + MAX_ROWS + "줄까지입니다");
      data.rows.forEach(function (r, i) {
        if (!isDate(r.date)) errs.push((i + 1) + "번째 기록 날짜가 이상합니다");
        if (r.kind !== "수입" && r.kind !== "지출") errs.push((i + 1) + "번째 기록 구분은 수입/지출이어야 합니다");
        if (typeof r.amount !== "number" || !isFinite(r.amount)) errs.push((i + 1) + "번째 기록 금액이 숫자가 아닙니다");
      });
    }
    return errs;
  }

  /* 시트와 같은 가상 예시 (make_sheet.py EXAMPLE_*) */
  function example() {
    var R = [
      ["2027-03-01", "지출", "식비", "학식", 5500],
      ["2027-03-02", "지출", "카페·간식", "커피", 4300],
      ["2027-03-03", "수입", "알바", "편의점 주급", 180000],
      ["2027-03-04", "지출", "식비", "장보기", 23800],
      ["2027-03-05", "지출", "고정비", "휴대폰 요금", 33000],
      ["2027-03-06", "지출", "여가", "영화", 14000],
      ["2027-03-09", "지출", "생활용품", "세제·휴지", 12900],
      ["2027-03-10", "지출", "식비", "친구랑 저녁", 18000],
      ["2027-03-10", "수입", "알바", "편의점 주급", 150000],
      ["2027-03-12", "지출", "고정비", "월세(가상)", 300000],
      ["2027-03-13", "지출", "교통", "택시", 9800],
      ["2027-03-16", "수입", "과외", "과외비 4회분", 240000],
      ["2027-03-17", "지출", "식비", "배달", 21000],
      ["2027-03-18", "지출", "의류·미용", "미용실", 15000],
      ["2027-03-20", "지출", "고정비", "교통 정기권", 55000],
      ["2027-03-21", "지출", "선물·경조사", "생일 선물", 25000],
      ["2027-03-24", "수입", "알바", "편의점 주급", 120000],
      ["2027-03-25", "지출", "식비", "장보기", 31200],
      ["2027-03-25", "지출", "고정비", "음악 구독", 10900],
      ["2027-03-27", "지출", "카페·간식", "시험기간 간식", 8700],
      ["2027-03-30", "지출", "식비", "학식", 6000]
    ];
    return {
      version: 1,
      settings: { start: "2027-03-01", carry: 400000, save: 80000, cushion: 30000, cap: 70000 },
      fixed: [
        { name: "월세(가상)", amount: 300000 },
        { name: "휴대폰 요금", amount: 33000 },
        { name: "교통 정기권", amount: 55000 },
        { name: "음악 구독", amount: 10900 }
      ],
      rows: R.map(function (r) { return { date: r[0], kind: r[1], cat: r[2], memo: r[3], amount: r[4] }; })
    };
  }

  var api = {
    INCOME_CATS: INCOME_CATS, SPEND_CATS: SPEND_CATS,
    MAX_WEEKS: MAX_WEEKS, MAX_FIXED: MAX_FIXED, MAX_ROWS: MAX_ROWS,
    dayNum: dayNum, dayStr: dayStr, isDate: isDate,
    monthEnd: monthEnd, weeksInMonth: weeksInMonth, weekOf: weekOf, fixedTotal: fixedTotal,
    weeklyPlan: weeklyPlan, currentWeek: currentWeek, todayLeft: todayLeft,
    monthClose: monthClose, validate: validate, example: example, won: won
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BudgetCalc = api;
})(this);
