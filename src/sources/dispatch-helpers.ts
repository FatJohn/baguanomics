// 搬自原 apps/server/src/scripts/yt-ingest.ts：pMap 限制並行數避免 rate limit。

export async function pMap<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = Array.from({ length: items.length })
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (true) {
        const idx = i++
        if (idx >= items.length)
          return
        // eslint-disable-next-line ts/no-non-null-assertion -- idx < items.length guaranteed by guard above
        out[idx] = await fn(items[idx]!)
      }
    }),
  )
  return out
}
