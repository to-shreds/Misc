export function memoryStore() {
  let state, etag = 0;
  return {
    async read() { return state ? { state: structuredClone(state), etag: String(etag) } : null; },
    async write(next, expected) {
      if (expected !== (state ? String(etag) : null)) return false;
      state = structuredClone(next);
      etag++;
      return true;
    },
  };
}
