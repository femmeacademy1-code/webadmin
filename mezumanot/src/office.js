/* The agency's clients and offsets. A Durable Object, so two admins and bulk saves never overwrite each other.
 * Access is checked by the Worker before a request gets here. */
const PATH = /^(clients|entries|fixed|settlements|settings)\/[A-Za-z0-9_-]{1,80}$/;
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const plain = (d) => d && typeof d === 'object' && !Array.isArray(d) && JSON.stringify(d).length <= 20000;

export class Office {
  constructor(state) { this.store = state.storage; }

  async fetch(req) {
    if (req.method === 'POST') {
      const { op, path, data } = await req.json().catch(() => ({}));
      if (!PATH.test(path || '') || !['set', 'update', 'delete'].includes(op) || (op !== 'delete' && !plain(data))) return json({ error: 'בקשה לא תקינה' }, 400);
      if (op === 'delete') await this.store.delete(path);
      else if (op === 'set') await this.store.put(path, data);
      else {
        const old = await this.store.get(path);
        if (!old) return json({ error: 'לא נמצא' }, 404);
        await this.store.put(path, { ...old, ...data });
      }
    }
    const all = { clients: {}, entries: {}, fixed: {}, settlements: {}, settings: {} };
    let from;
    for (;;) {
      const page = await this.store.list({ limit: 1000, ...(from ? { startAfter: from } : {}) });
      for (const [key, value] of page) { const [col, id] = key.split('/'); all[col][id] = value; from = key; }
      if (page.size < 1000) return json(all);
    }
  }
}
