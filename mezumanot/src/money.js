/* A student's financial record: rebuilt from an allow-list, then stored encrypted. */
const enc = new TextEncoder();
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n * 100) / 100, 1e9) : 0; };
const text = (v) => (typeof v === 'string' ? v.trim().slice(0, 80) : '');
const rows = (v, f) => (Array.isArray(v) ? v.slice(0, 80).map((r) => f(r || {})) : []);

export function cleanMoney(d) {
  d = d || {};
  const a = d.assets || {};
  return {
    kind: d.kind === 'self' ? 'self' : 'salaried',
    months: Math.min(24, Math.max(1, Math.round(num(d.months)) || 3)),
    tax: num(d.tax),
    incomes: rows(d.incomes, (r) => ({ name: text(r.name), amount: num(r.amount) })),
    expenses: rows(d.expenses, (r) => ({ name: text(r.name), amount: num(r.amount), type: ['fixed', 'variable', 'annual'].includes(r.type) ? r.type : 'fixed', essential: !!r.essential })),
    debts: rows(d.debts, (r) => ({ name: text(r.name), balance: num(r.balance), monthly: num(r.monthly), rate: Math.min(num(r.rate), 100) })),
    goals: rows(d.goals, (r) => ({ name: text(r.name), target: num(r.target), saved: num(r.saved), monthly: num(r.monthly) })),
    assets: { cash: num(a.cash), emergency: num(a.emergency), invest: num(a.invest), study: num(a.study), pension: num(a.pension) },
    scenario: ['safe', 'balanced', 'goal'].includes(d.scenario) ? d.scenario : '',
    history: (Array.isArray(d.history) ? d.history.slice(-60) : []).filter((h) => h && /^\d{4}-\d{2}$/.test(h.month))
      .map((h) => ({ month: h.month, income: num(h.income), expenses: num(h.expenses), free: Number(h.free) || 0, net: Number(h.net) || 0, netPension: Number(h.netPension) || 0 })),
  };
}

const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const key = async (secret) => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(secret)), 'AES-GCM', false, ['encrypt', 'decrypt']);
/* The username is bound into the ciphertext, so one student's record cannot be moved under another's name. */
export async function seal(secret, username, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  let bin = '';
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(username) }, await key(secret), enc.encode(JSON.stringify(data))));
  for (const c of out) bin += String.fromCharCode(c);
  return JSON.stringify({ iv: b64(iv), data: btoa(bin) });
}
export async function open(secret, username, stored) {
  const { iv, data } = JSON.parse(stored);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: enc.encode(username) }, await key(secret), unb64(data));
  return JSON.parse(new TextDecoder().decode(plain));
}
