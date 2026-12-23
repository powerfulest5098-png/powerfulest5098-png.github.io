/* 계산기 묶음 - 계산만 하는 순수 함수 (화면과 분리).
 *
 * 세율·한도는 전부 rules.js 에서 읽는다. 금액은 원(정수), 비율은 0.15 같은 소수.
 * 원 단위 미만은 버린다(국세 원 단위 미만 절사). 이자 원천징수는 10원 미만 절사(금융회사 관행).
 * 브라우저에서는 window.ToolCalc, node 에서는 require("./calc.js").
 * 참고용 계산 - 실제 세액은 국세청 기준.
 */
(function (root) {
  "use strict";

  var Rules = (typeof module === "object" && module.exports) ? require("./rules.js") : root.ToolRules;
  var v = Rules.val;

  function num(x) {
    var n = typeof x === "number" ? x : parseFloat(String(x == null ? "" : x).replace(/,/g, ""));
    return isFinite(n) ? n : 0;
  }
  function floor(x) { return Math.floor(x + 1e-9); }
  function floor10(x) { return Math.floor((x + 1e-9) / 10) * 10; }
  function pct(x) { return num(x) / 100; }

  /* 종합소득세 기본세율 (과세표준 -> 소득세) */
  function progressiveTax(base) {
    base = Math.max(0, num(base));
    var b = v("incomeTaxBrackets");
    for (var i = 0; i < b.length; i++) {
      if (base <= b[i][0]) return floor(base * b[i][1] - b[i][2]);
    }
    return 0;
  }

  /* (1) 해외주식 양도소득세
   * trades: [{sell, buy, fee, sellFx, buyFx}] - sell·buy·fee 는 외화(예: 달러), fx 는 원/외화.
   * 수수료는 매도일 환율로 환산. 한 해 손익을 모두 합쳐(손실 상계) 250만 원 공제 뒤 20% + 지방 10%. */
  function overseasStockTax(input) {
    var trades = (input && input.trades) || [];
    var rows = trades.map(function (t) {
      var sellKrw = floor(num(t.sell) * num(t.sellFx));
      var buyKrw = floor(num(t.buy) * num(t.buyFx));
      var feeKrw = floor(num(t.fee) * num(t.sellFx));
      return { sellKrw: sellKrw, buyKrw: buyKrw, feeKrw: feeKrw, gain: sellKrw - buyKrw - feeKrw };
    });
    var gain = rows.reduce(function (s, r) { return s + r.gain; }, 0);
    var deduction = Math.min(Math.max(gain, 0), v("overseasBasicDeduction"));
    var taxable = Math.max(0, gain - deduction);
    var incomeTax = floor(taxable * v("overseasRate"));
    var localTax = floor(incomeTax * v("localTaxRatio"));
    var total = incomeTax + localTax;
    return {
      rows: rows, gain: gain, deduction: deduction, taxable: taxable,
      incomeTax: incomeTax, localTax: localTax, total: total,
      afterTax: gain - total,
      effectiveRate: gain > 0 ? total / gain : 0
    };
  }

  /* (2) 배당·이자 - 원천징수와 금융소득종합과세 2천만 원 안내
   * domestic: 국내 이자·배당 합계(세전), foreign: 해외 배당 합계(세전, 원화),
   * otherBase: 금융소득 뺀 다른 종합소득 과세표준(근로·사업 등, 공제 뒤).
   * 2천만 원 넘으면 비교과세(소득세법 제62조): max(종합과세식, 분리과세식).
   * Gross-up(배당가산)·외국납부세액공제 한도·고배당 분리과세는 넣지 않은 대략치. */
  function dividendTax(input) {
    var domestic = Math.max(0, num(input.domestic));
    var foreign = Math.max(0, num(input.foreign));
    var other = Math.max(0, num(input.otherBase));
    var w = v("withholdingRate"), th = v("financialIncomeThreshold"), lr = v("localTaxRatio");
    var domesticTax = floor10(domestic * w);
    var domesticLocal = floor10(domesticTax * lr);
    var foreignWithheld = floor(foreign * v("usDividendWithholding"));
    var koreaExtraOnForeign = floor10(foreign * Math.max(0, w - v("usDividendWithholding")));
    var fin = domestic + foreign;
    var over = fin > th;
    var extraTax = 0, methodA = 0, methodB = 0;
    var baseOther = progressiveTax(other);
    if (over) {
      methodA = progressiveTax(other + (fin - th)) + floor(th * w);   // 넘는 부분만 합산
      methodB = baseOther + floor(fin * w);                          // 전부 14% 분리
      extraTax = Math.max(0, Math.max(methodA, methodB) - baseOther - floor(fin * w));
    }
    var extraLocal = floor(extraTax * lr);
    return {
      financialIncome: fin, threshold: th, over: over, overBy: Math.max(0, fin - th),
      room: Math.max(0, th - fin),
      domesticTax: domesticTax, domesticLocal: domesticLocal,
      foreignWithheld: foreignWithheld, koreaExtraOnForeign: koreaExtraOnForeign,
      methodA: methodA, methodB: methodB,
      extraTax: extraTax, extraLocal: extraLocal, extraTotal: extraTax + extraLocal
    };
  }

  /* (3) 적금·예금 이자
   * kind: "installment"(적금, 매달 amount) | "deposit"(예금, 처음 amount)
   * method: "simple"(단리) | "monthly"(월복리), rate: 연 % (예 3.6), months: 개월
   * tax: "normal"(15.4%) | "free"(비과세) | "custom"(customRate %, 지방세 포함 한 숫자) */
  function savingsInterest(input) {
    var amount = Math.max(0, num(input.amount));
    var n = Math.max(0, Math.floor(num(input.months)));
    var r = pct(input.rate) / 12;
    var kind = input.kind === "deposit" ? "deposit" : "installment";
    var monthly = input.method === "monthly";
    var interest = 0, principal = 0;
    if (kind === "installment") {
      principal = amount * n;
      if (monthly) {
        for (var k = 1; k <= n; k++) interest += amount * (Math.pow(1 + r, k) - 1);
      } else {
        interest = amount * r * n * (n + 1) / 2;
      }
    } else {
      principal = amount;
      interest = monthly ? amount * (Math.pow(1 + r, n) - 1) : amount * r * n;
    }
    interest = floor(interest);
    var incomeTax = 0, localTax = 0;
    if (input.tax === "free") {
      incomeTax = 0;
    } else if (input.tax === "custom") {
      incomeTax = floor10(interest * pct(input.customRate));
    } else {
      incomeTax = floor10(interest * v("withholdingRate"));
      localTax = floor10(incomeTax * v("localTaxRatio"));
    }
    var tax = incomeTax + localTax;
    return {
      principal: principal, interest: interest, incomeTax: incomeTax, localTax: localTax,
      tax: tax, afterTax: interest - tax, total: principal + interest - tax
    };
  }

  /* (4) 연금저축·IRP 세액공제
   * salary: 총급여(근로소득만 있을 때), incomeKind: "salary" | "other"(근로소득 없음 → otherIncome = 종합소득금액)
   * savings: 연금저축 납입, irp: IRP(퇴직연금) 납입 */
  function pensionCredit(input) {
    var savings = Math.max(0, num(input.savings));
    var irp = Math.max(0, num(input.irp));
    var sLimit = v("pensionSavingsLimit"), tLimit = v("pensionTotalLimit");
    var savingsBase = Math.min(savings, sLimit);
    var base = Math.min(savingsBase + irp, tLimit);
    var high = input.incomeKind === "other"
      ? num(input.otherIncome) <= v("pensionIncomeCut")
      : num(input.salary) <= v("pensionSalaryCut");
    var rate = high ? v("pensionRateHigh") : v("pensionRateLow");
    var credit = floor(base * rate);
    var local = floor(credit * v("localTaxRatio"));
    var room = tLimit - base;
    return {
      base: base, savingsBase: savingsBase, irpBase: base - savingsBase,
      overLimit: Math.max(0, savings + irp - base),
      rate: rate, rateWithLocal: rate * (1 + v("localTaxRatio")),
      credit: credit, localCredit: local, total: credit + local,
      room: room, roomGain: floor(room * rate) + floor(floor(room * rate) * v("localTaxRatio")),
      maxTotal: floor(tLimit * rate) + floor(floor(tLimit * rate) * v("localTaxRatio"))
    };
  }

  /* (5) 장병내일준비적금 만기
   * monthly: 월 납입, months: 기간, rate: 은행 연 금리 %(우대 포함, 단리), matchRatio: 정부 매칭 % (예 100)
   * 이자 비과세(조세특례제한법 제91조의19). 매칭지원금 = 납입원금 × 매칭 비율. */
  function soldierSavings(input) {
    var monthly = Math.max(0, num(input.monthly));
    var n = Math.max(0, Math.floor(num(input.months)));
    var r = pct(input.rate) / 12;
    var principal = monthly * n;
    var interest = floor(monthly * r * n * (n + 1) / 2);
    var match = floor(principal * pct(input.matchRatio));
    return {
      principal: principal, interest: interest, match: match,
      total: principal + interest + match,
      overMonthlyMax: monthly > v("soldierMonthlyMax"),
      monthlyMax: v("soldierMonthlyMax")
    };
  }

  var api = {
    num: num, progressiveTax: progressiveTax,
    overseasStockTax: overseasStockTax, dividendTax: dividendTax,
    savingsInterest: savingsInterest, pensionCredit: pensionCredit, soldierSavings: soldierSavings
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ToolCalc = api;
})(this);
