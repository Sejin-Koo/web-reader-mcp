// 한글 수식 스크립트 → 한 줄 식(거래소 별표 원본에서 나온 실제 스크립트, 2026-12-26)
const assert = require("assert"); const { eqLine } = require("../lib/hwpeq.js");
const T = [
  ["LEFT [ {365} over {N} LEFT { prod _{i=1} ^{x} LEFT ( 1+ {R _{i}} over {100} TIMES {d _{i}} over {365} RIGHT ) -1 RIGHT } RIGHT ] TIMES 100", "[365/N {∏_{i=1}^x(1 + R_i/100 × d_i/365) - 1}] × 100"],
  ["=`( {DF _{A}} over {DF _{B}} -1) TIMES ` {365} over {D(A,B)}", "= (DF_A/DF_B - 1) × 365/D(A,B)"],
  ["p = {e^{(r times t over 365 times 1 over 49 )} - d} over {u - d}", "p = (e^{r × t/365 × 1/49} - d)/(u - d)"],
  ["5년국채선물````이론가격`=` sum _{i=1} ^{10} {{5} over {2}} over {(1+ {r} over {2} ) ^{i}} + {100} over {(1+ {r} over {2} ) ^{10}}", "5년국채선물 이론가격 = ∑_{i=1}^{10}(5/2)/(1 + r/2)^i + 100/(1 + r/2)^{10}"],
  ["C = e^{(-r times t over 365 )} times sum _{k= 0} ^{49} left [ 49! over(49-k)!k! times p^k right ]", "C = e^{-r × t/365} × ∑_{k=0}^{49}[49!/((49 - k)!k!) × p^k]"],
  ["C=Min LEFT { `` sum _{i=1} ^{m} \\|`k _{i} `\\|,``` sum _{i=1} ^{n} \\|`l _{i} `\\|`` RIGHT }", "C = Min {∑_{i=1}^m|k_i|, ∑_{i=1}^n|l_i|}"],
  ["F _{A,B}^{}", "F_{A,B}"], ["sigma", "σ"], ["hat{beta _{j}}", "β̂_j"], ["D _{i} = {\"Div \" _{i}} over {MC} TIMES 1,000", "D_i = Div_i/MC × 1,000"],
  // 모르는 구조·짝이 안 맞는 식은 원래 스크립트 그대로
  ["f _{eqalign{i# }}", "f _{eqalign{i# }}"], ["{a} over", "{a} over"], ["LEFT ( a", "LEFT ( a"], ["matrix{1&2#3&4}", "matrix{1&2#3&4}"], ["", ""],
];
for (const [a, b] of T) assert.strictEqual(eqLine(a), b);
console.log(`통과 ${T.length}건`);
