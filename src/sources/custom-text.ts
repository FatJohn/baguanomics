import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

export interface CustomTextConfig { filePath: string }
export interface CustomTextResult { content: string, localPath: string }

// 出處只留檔名：絕對路徑會帶出家目錄與使用者名稱，相對於執行目錄的路徑在檔案位於執行目錄外時一樣會，且換個目錄跑就變。
export function readCustomText(config: CustomTextConfig): CustomTextResult {
  const abs = resolve(config.filePath)
  const content = readFileSync(abs, 'utf8')
  return { content, localPath: basename(abs) }
}
