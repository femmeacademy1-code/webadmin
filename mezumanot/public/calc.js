/* Pure money maths, shared by the page and the tests. */
const sum = (rows, f) => rows.reduce((a, r) => a + f(r), 0);
const monthly = (e) => (e.type === 'annual' ? e.amount / 12 : e.amount);
export const SCENARIOS = { safe: ['ביטחון קודם', [0.68, 0.2, 0.12]], balanced: ['מאוזן', [0.48, 0.32, 0.2]], goal: ['יעד קודם', [0.32, 0.52, 0.16]] };
export const empty = () => ({ kind: 'salaried', months: 3, tax: 0, incomes: [], expenses: [], debts: [], goals: [], assets: { cash: 0, emergency: 0, invest: 0, study: 0, pension: 0 }, scenario: '', history: [] });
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
