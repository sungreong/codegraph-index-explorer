const assert = require("node:assert/strict");
const { BoundedTtlCache } = require("../out/boundedCache");

async function run() {
  let now = 1_000;
  let loads = 0;
  const cache = new BoundedTtlCache(2, () => now);
  const load = async (value) => {
    loads += 1;
    return value;
  };

  assert.equal(await cache.getOrCreate("a", 100, () => load("first")), "first");
  assert.equal(await cache.getOrCreate("a", 100, () => load("duplicate")), "first");
  assert.equal(loads, 1, "live cache entries should be reused");

  await cache.getOrCreate("b", 100, () => load("second"));
  await cache.getOrCreate("c", 100, () => load("third"));
  assert.equal(cache.size, 2, "cache should enforce its entry bound");
  assert.equal(await cache.getOrCreate("a", 100, () => load("reloaded")), "reloaded");

  now += 101;
  assert.equal(cache.size, 0, "expired entries should be removed instead of retained");

  await assert.rejects(cache.getOrCreate("failure", 100, async () => {
    throw new Error("expected failure");
  }), /expected failure/);
  assert.equal(cache.size, 0, "failed loads should not remain cached");

  const realTimeCache = new BoundedTtlCache(2);
  await realTimeCache.getOrCreate("short", 10, async () => "value");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(realTimeCache.entries.size, 0, "expiry timer should release entries without another cache access");
}

run().then(() => console.log("boundedCache tests passed"));
