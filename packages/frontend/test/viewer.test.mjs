import assert from 'node:assert/strict';
import test from 'node:test';

class MemoryStorage {
  constructor(entries = {}) {
    this.values = new Map(Object.entries(entries));
    this.setCalls = [];
  }

  getItem(key) {
    return this.values.get(key) ?? null;
  }

  setItem(key, value) {
    this.setCalls.push([key, String(value)]);
    this.values.set(key, String(value));
  }

  removeItem(key) {
    this.values.delete(key);
  }
}

test('anonymous viewer is created only for the current browser session', async () => {
  const local = new MemoryStorage({ 'normaldocs.viewerId.v1': 'legacy-viewer-123456' });
  const session = new MemoryStorage();
  globalThis.localStorage = local;
  globalThis.sessionStorage = session;

  const first = await import('../src/lib/viewer.ts?session-scope=first');
  assert.equal(first.peekSessionViewerId(), '');
  assert.equal(local.getItem('normaldocs.viewerId.v1'), null);
  assert.equal(session.getItem('normaldocs.viewerId.v1'), null);

  const viewerId = first.requireSessionViewerId();
  assert.match(viewerId, /^[A-Za-z0-9_-]{16,96}$/);
  assert.equal(session.getItem('normaldocs.viewerId.v1'), viewerId);
  assert.deepEqual(local.setCalls, []);

  const reloaded = await import('../src/lib/viewer.ts?session-scope=reloaded');
  assert.equal(reloaded.peekSessionViewerId(), viewerId);

  const nextSession = new MemoryStorage();
  globalThis.localStorage = new MemoryStorage();
  globalThis.sessionStorage = nextSession;
  const reopened = await import('../src/lib/viewer.ts?session-scope=reopened');
  assert.equal(reopened.peekSessionViewerId(), '');
  const nextViewerId = reopened.requireSessionViewerId();
  assert.match(nextViewerId, /^[A-Za-z0-9_-]{16,96}$/);
  assert.notEqual(nextViewerId, viewerId);
  assert.equal(nextSession.getItem('normaldocs.viewerId.v1'), nextViewerId);
});
