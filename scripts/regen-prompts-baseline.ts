// 重生 yt-prompts-baseline.json（byte-for-byte fixture）。
// prompts.ts 有意圖的改動後跑這支、fixture diff 與 prompt diff 同 commit。
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIXTURE_FORBIDDEN_PHRASES } from '../src/__fixtures__/forbidden-phrases.js'
import { YT_PROMPT_VARS } from '../src/pipeline/prompt-vars.js'
import { buildMethodsSystemPrompt, buildTrajectorySystemPrompt } from '../src/sources/yt-transcript/prompts.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const vars = { ...YT_PROMPT_VARS, forbiddenPhrases: FIXTURE_FORBIDDEN_PHRASES }
const out = { trajectory: buildTrajectorySystemPrompt(vars), methods: buildMethodsSystemPrompt(vars) }
writeFileSync(
  resolve(__dirname, '../src/pipeline/__fixtures__/yt-prompts-baseline.json'),
  `${JSON.stringify(out, null, 2)}\n`,
)
