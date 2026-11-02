/**
 * cache.mjs —— 内存缓存（替代原项目的文件缓存 / Redis）
 *
 * EdgeOne Cloud Functions 的实例会被复用一小段时间，进程内缓存足以扛住
 * 同一部剧的连续请求；实例回收后缓存自然失效，不影响正确性。
 * 如果以后要跨实例共享，可把 get/set 换成 EdgeOne KV 实现。
 */

const store = new Map(); // key -> { exp: number, val: string }

export function parseDuration(v, fallbackMs = 24 * 3600 * 1000) {
  if (typeof v === 'number') return v;
  const m = /^(\d+)([dhms]?)$/i.exec(String(v || '').trim());
  if (!m) return fallbackMs;
  const n = Number(m[1]);
  switch ((m[2] || 's').toLowerCase()) {
    case 'd': return n * 86400000;
    case 'h': return n * 3600000;
    case 'm': return n * 60000;
    default: return n * 1000;
  }
}

export class Cache {
  constructor({ prefix = '', ttl = 24 * 3600 * 1000, max = 800 } = {}) {
    this.prefix = prefix;
    this.ttl = ttl;
    this.max = max;
  }

  key(k) {
    return this.prefix + k;
  }

  get(k) {
    const full = this.key(k);
    const item = store.get(full);
    if (!item) return '';
    if (item.exp && item.exp < Date.now()) {
      store.delete(full);
      return '';
    }
    // 命中后移到队尾，实现简易 LRU
    store.delete(full);
    store.set(full, item);
    return item.val;
  }

  set(k, val, ttlMs) {
    const full = this.key(k);
    const ttl = ttlMs === undefined || ttlMs === null ? this.ttl : ttlMs;
    store.set(full, { exp: ttl ? Date.now() + ttl : 0, val });
    if (store.size > this.max) {
      const first = store.keys().next().value;
      if (first !== undefined) store.delete(first);
    }
    return true;
  }

  del(k) {
    store.delete(this.key(k));
  }
}

/** 清理过期键，供定时任务调用 */
export function sweep() {
  const now = Date.now();
  for (const [k, v] of store) {
    if (v.exp && v.exp < now) store.delete(k);
  }
  return store.size;
}
