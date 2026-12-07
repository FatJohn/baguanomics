import type { Method, Trajectory } from './types.js'
import { sourceLink } from './frame-source.js'
import { formatTimestamp } from './sources/yt-transcript/transcript-fetcher.js'

/** 方法與軌跡給人讀的排版，merged draft 的 markdown 與項目檔共用。 */

export function methodLines(m: Method): string[] {
  return [
    `description: ${m.description}`,
    `whenToUse: ${m.whenToUse}`,
    '依據：',
    ...m.evidence.map(e => `  - ${e.trajectoryId} 第 ${e.steps.join('、')} 步：${sourceLink(e.source)}`),
  ]
}

export function trajectoryLines(t: Trajectory): string[] {
  return t.steps.map((s, i) =>
    `${i + 1}. [${formatTimestamp(s.sec)}] ${s.move}${s.why === null ? '' : `（${s.why}）`}「${s.quote}」`,
  )
}
