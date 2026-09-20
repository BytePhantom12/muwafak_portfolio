// A single portfolio document backs every public page view, so the read path is the hottest
// query in the app. Warm serverless instances reuse this cache and skip MongoDB entirely; the
// TTL bounds how long a *different* instance can serve content an admin has already changed.
const TTL_MS = 30000;

let cached = null; // { payload, etag, storedAt }

const getCached = () => {
  if (!cached) return null;
  if (Date.now() - cached.storedAt > TTL_MS) {
    cached = null;
    return null;
  }
  return cached;
};

const setCached = (payload, etag) => {
  cached = { payload, etag, storedAt: Date.now() };
};

// Called by every write path. Only clears this instance's copy — other instances fall off
// their own TTL, which is why TTL_MS is short.
const invalidateCache = () => {
  cached = null;
};

module.exports = { getCached, setCached, invalidateCache, TTL_MS };
