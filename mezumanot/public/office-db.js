/* The small database interface office.js expects, over /api/admin/office. */
(() => {
  let state = null;
  const listeners = [];
  const call = async (body) => {
    const res = await fetch('/api/admin/office', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
    if (res.status === 401 || res.status === 403) { location.href = '/'; throw new Error(res.status); }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.status);
    state = await res.json();
    listeners.forEach((fire) => fire());
  };
  const meta = { fromCache: false };
  const listen = (fire, fail) => {
    listeners.push(fire);
    if (state) fire(); else loading.catch(fail);
  };
  const loading = Promise.resolve().then(() => call());
  const doc = (path) => {
    const [col, id] = path.split('/');
    return {
      id,
      set: (data) => call({ op: 'set', path, data }),
      update: (data) => call({ op: 'update', path, data }),
      delete: () => call({ op: 'delete', path }),
      onSnapshot: (cb, fail) => listen(() => { const d = state[col][id]; cb({ exists: !!d, data: () => d, metadata: meta }); }, fail),
    };
  };
  const collection = (col) => ({
    doc: (id) => doc(col + '/' + (id || crypto.randomUUID().replaceAll('-', '').slice(0, 20))),
    onSnapshot: (cb, fail) => listen(() => cb({ docs: Object.entries(state[col]).map(([id, d]) => ({ id, data: () => d })), metadata: meta }), fail),
  });
  window.claude = { use: async () => ({ doc, collection }) };
  // The partner may have changed something while this tab was in the background.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) call().catch(() => {}); });
  document.getElementById('logout').addEventListener('click', async (e) => {
    e.preventDefault();
    await fetch('/api/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    location.href = '/';
  });
  document.getElementById('backup').addEventListener('click', () => {
    if (!state) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' }));
    a.download = 'clients-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
  });
})();
