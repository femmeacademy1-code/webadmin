/* Pure money maths, shared by the page and the tests. */
const sum = (rows, f) => rows.reduce((a, r) => a + f(r), 0);
const monthly = (e) => (e.type === 'annual' ? e.amount / 12 : e.amount);
export const SCENARIOS = { safe: ['ביטחון קודם', [0.68, 0.2, 0.12]], balanced: ['מאוזן', [0.48, 0.32, 0.2]], goal: ['יעד קודם', [0.32, 0.52, 0.16]] };
export const empty = () => ({ kind: 'salaried', months: 3, tax: 0, incomes: [], expenses: [], debts: [], goals: [], assets: { cash: 0, emergency: 0, invest: 0, study: 0, pension: 0 }, scenario: '', history: [],
  pensions: [], holdings: [], risk: ['', '', '', ''], check: {}, planStart: '',
  dep: { salary: 0, income: 0 }, study: { since: '', salary: 0, income: 0 },
  fees: { deposit: 2000, years: 30, ret: 4, aDep: 1, aBal: 0.22, bDep: 6, bBal: 0.5 } });
export function totals(d) {
  const income = sum(d.incomes, (r) => r.amount);
  const expenses = sum(d.expenses, monthly);
  const debtPay = sum(d.debts, (r) => r.monthly);
  const goalPay = sum(d.goals, (r) => r.monthly);
  const tax = d.kind === 'self' ? d.tax : 0;
  const free = income - expenses - debtPay - goalPay - tax;
  const essential = sum(d.expenses.filter((e) => e.essential), monthly) + debtPay;
  const owed = sum(d.debts, (r) => r.balance);
  const a = d.assets;
  const goalSaved = sum(d.goals, (r) => r.saved);
  const net = a.cash + a.emergency + a.invest + a.study + goalSaved - owed;
  return { income, expenses, debtPay, goalPay, tax, free, essential, emergencyGoal: essential * d.months, owed, net, netPension: net + a.pension };
}

/* Figures that change each year. An admin updates them on the management screen. */
export const RATES = { year: 2026, depEmployee: 6, depEmployer: 6.5, depSeverance: 6, selfLow: 4.45, selfHigh: 12.55, selfStep: 82614, selfCap: 165228,
  studyEmployer: 7.5, studyEmployee: 2.5, studySalaryCap: 15712, studyDeduct: 4.5, studyDeductMax: 13203, studyExemptCap: 20566, gemelCap: 83641 };
export function salariedDeposit(salary, r) {
  const rows = [['תגמולים שלך', r.depEmployee], ['תגמולי מעסיק', r.depEmployer], ['פיצויים', r.depSeverance]].map(([n, p]) => [n, p, (salary * p) / 100]);
  return { rows, total: sum(rows, (x) => x[2]) };
}
export function selfDeposit(income, r) {
  const counted = Math.min(income, r.selfCap);
  return (Math.min(counted, r.selfStep) * r.selfLow) / 100 + (Math.max(0, counted - r.selfStep) * r.selfHigh) / 100;
}
/* Fees in percent: on each deposit, and yearly on the balance. The return is an assumption, not a promise. */
export function pensionValue(deposit, years, ret, feeDeposit, feeBalance) {
  const growth = ((1 + ret / 100) * (1 - feeBalance / 100)) ** (1 / 12);
  let balance = 0;
  for (let i = 0; i < Math.min(years, 60) * 12; i++) balance = balance * growth + deposit * (1 - feeDeposit / 100);
  return balance;
}
export const studyDeduction = (income, r) => Math.min((income * r.studyDeduct) / 100, r.studyDeductMax);
