/** Runs async jobs with at most `size` in flight; preserves result order. */
export async function runPool(items, size, worker) {
  const results = new Array(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(size, items.length)) }, async (_v, lane) => {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i, lane);
    }
  });
  await Promise.all(lanes);
  return results;
}
