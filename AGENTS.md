# AGENTS.md

讀者：在本 repo 工作的 AI coding agent
型別：規則

本檔每個 session 全文載入，只放判斷規則適用性所需的一行標題、鎖定的選型與指令；規則的理由在 [程式碼規則](docs/rules/coding.md)。開分支、commit、開 PR 的流程在 [CONTRIBUTING.md](CONTRIBUTING.md)，人與 agent 都照做。

## 專案是什麼

baguanomics 是 [suanomics](https://github.com/FatJohn/suanomics) 的 prompt 研究工具：把財經素材（YouTube 逐字稿、podcast 音檔轉成的逐字稿、skill markdown、本機文字檔）蒸餾成可逐條審的項目（逐字稿產出講者的思路軌跡與跨集歸納的方法，skill 與文字檔產出分析框架、用詞與紅線），再依 suanomics 的目標 prompt 規格檔產出項目總表、候選 prompt 與 diff；方法與軌跡只列在項目總表，不進候選 prompt。系統是四支手動執行的 CLI（`pnpm distill`、`pnpm compile`、`pnpm metrics`、`pnpm gap`），沒有 server、排程與資料庫。它只讀 suanomics 的規格檔與公開網站的報告頁、只寫自己的輸出目錄；候選要不要併進 suanomics 由人在項目總表上逐條決定。架構與邊界見 [設計依據](docs/architecture/design-basis.md)，用法見 [使用指南](docs/usage.md)。

## 指令

```bash
pnpm install --frozen-lockfile
pnpm lint         # ESLint
pnpm type-check   # tsc --noEmit
pnpm test         # vitest，不呼叫真的 LLM
pnpm knip         # 未使用的檔案、export 與依賴
python3 tools/agents-guideline/check_docs.py --repo .   # 長存文件
python3 tools/agents-guideline/rules_index.py --repo . --config docs/rules/agent-rules.conf --check   # 規則清單同步

# 不花錢：只印估算的呼叫數與尖峰並行
pnpm distill --specs <suanomics>/docs/prompt-specs/agents --url '<YouTube 影片網址>' --dry-run
# 不呼叫 LLM：從既有 run 目錄產候選與 diff
pnpm compile --run <run 目錄> --specs <suanomics>/docs/prompt-specs/agents
# 不呼叫 LLM：從 run 目錄與已填決定欄的項目總表算採用率與花費
pnpm metrics --run <run 目錄> --items <run 目錄>/review/items.md
# 不花錢：讀報告頁與字幕，只印估算；拿掉 --dry-run 會花 LLM 費用
pnpm gap --specs <suanomics>/docs/prompt-specs/agents --date <報告日 YYYY-MM-DD> --url '<當天節目的 YouTube 影片網址>' --dry-run
```

CI（`.github/workflows/ci.yml`）在每個 PR 與 `main` 的 push 跑上面六條檢查與〈機械守門〉列的其他 CI 檢查。CI 不跑 distill 與 gap，不需要 LLM 的 API key。不帶 `--dry-run` 的 `pnpm distill` 與 `pnpm gap` 會花 LLM 費用，規則見下方〈LLM 與花費〉。

## Tech Stack（已鎖定，要換先開 issue）

選型比照 suanomics，決策紀錄在 suanomics 的 `docs/adr/`。

| 層 | 選型 |
|---|---|
| 語言 | TypeScript，`strict`；以 `tsx` 直接執行，不 build |
| Node | 26（`.nvmrc`、`engines`） |
| Package manager | pnpm，版本由 `package.json` 的 `packageManager` 鎖定；不用 npm、yarn、bun |
| 專案結構 | 單一 package，不是 workspace |
| LLM 呼叫層 | Vercel AI SDK（`ai` 加 provider 套件），不用 agent 框架；不綁定特定 provider，接哪一家只寫在 `src/llm.ts` |
| Schema 驗證 | Zod |
| YouTube 字幕 | `youtube-transcript-plus` |
| 測試 | vitest |
| Lint | ESLint（`@antfu/eslint-config`）、commitlint、knip |

## 機械守門

下列規則由工具擋下，違反時跑對應指令就會看到錯誤，不另寫成規則：

| 守什麼 | 工具 |
|---|---|
| commit message：Conventional Commits、type 限 `feat`／`fix`／`refactor`／`chore`／`docs`／`test`／`build`／`ci`、標題上限 72 字元、必須含 `[STRUCTURAL]` 或 `[BEHAVIORAL]` | husky commit-msg 跑 commitlint（`commitlint.config.js`） |
| 金鑰不進 repo | husky pre-commit 與 CI 各跑 gitleaks |
| 單檔 300 行（不含空行與註解，測試檔除外） | ESLint `max-lines` error |
| 不用 `any`、不用非空斷言 `!`，型別 import 用 `import type` | ESLint `ts/no-explicit-any`、`ts/no-non-null-assertion`、`ts/consistent-type-imports` |
| 不 import `@anthropic-ai/sdk`、`@google/genai`、`openai`，也不 import `ai` 的 `generateObject`（只涵蓋靜態 import） | ESLint `no-restricted-imports` |
| `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes` | `tsconfig.json`，`pnpm type-check` |
| `BAGUANOMICS_MODEL` 指定的 model 在 `MODEL_PRICING` 要有價格 | `src/llm.ts` 的 `resolveModel` 執行時丟錯 |
| 改了 `src/sources/yt-transcript/prompts.ts` 而沒重產 baseline fixture | `pnpm test`（`prompts.test.ts`）；重產指令 `pnpm exec tsx scripts/regen-prompts-baseline.ts` |
| lint、type-check、測試、knip 全部通過 | CI `Lint`、`Type check`、`Test`、`Knip` |
| workflow 的 action 釘 commit SHA、`permissions` 只給讀取、不用 `pull_request_target`（job 層的寫入權限只涵蓋值不加引號的區塊寫法） | CI `Audit workflows`（zizmor）、`Check workflow permissions` |
| `src/`、`scripts/`（含隱藏檔）不放 emoji 與 pictographic 符號（`\p{Extended_Pictographic}`、U+FE0F） | CI `Check emoji` |
| 長存文件通過 `check_docs.py`，本檔規則清單與 `docs/rules/coding.md` 同步 | CI `Check docs`、`Check rules index`（`tools/agents-guideline/`） |
| `main` 要走 PR、`ci` 與 `gitleaks` 兩個 check 通過、commit 要簽章、禁 force push 與刪除 | GitHub ruleset |

CI 的檢查在 PR 與 `main` 的 push 自動跑，本機要先看結果時手動執行；husky 的兩個 hook 在每次 commit 自動跑。

## 規則

每行是一條規則的完整判斷依據，理由在 [程式碼規則](docs/rules/coding.md) 的同名標題下。

<!-- BEGIN GENERATED RULES -->

### 程式碼規則（[完整說明與範例](docs/rules/coding.md)）

**開發紀律**
- 新增或修改 Zod schema、prompt builder、規格檔解析、合規過濾、合併去重、花費估算與上限或任何純函式時，先寫會紅的測試再寫實作（HIGH）
- 改 `src/cli/` 的參數解析與入口接線時可以先做再補測試，但 PR 說明要附手動跑過的指令與輸出（MEDIUM）
- 同一個 commit 不同時含 structural 變更（改名、搬檔、抽函式等不改行為的整理）與 behavioral 變更（改行為）；兩者都要時先 commit structural、跑測試確認沒壞，再 commit behavioral（HIGH）
- 從 suanomics 或其他 repo 搬檔時，第一個 commit 原樣搬並標 `[STRUCTURAL]`，改寫放在之後的 commit；搬進 `src/` 的檔在檔頭註解寫出來源路徑（HIGH）
- 不用 `--no-verify` 或任何方式跳過 husky 的 pre-commit 與 commit-msg hook；hook 擋下時修正內容再 commit（CRITICAL）
- 不更換 `AGENTS.md`〈Tech Stack〉表裡的選型，也不引入表外的同類替代品；要換先開 issue（HIGH）
- 實作碰到設計依據〈不做的事〉列出的項目（寫入 suanomics、自動併入候選、依賴 suanomics 的 package、對 frame-style `none` 的 agent 產候選、agent 框架與繞過 `ai` 套件的 LLM SDK）時，停下來開 issue 或問維護者（HIGH）
- agent 不 merge PR，也不 push 到 `main`，全域工作流的「條件式 merge」授權在本 repo 也不適用；PR 開進 `main`，由維護者合併（HIGH）
**與 suanomics 的邊界**
- 程式只寫 `--out` 指定的輸出目錄與 distill 的 run 目錄，不寫入 `--specs` 指向的目錄或 suanomics 的任何檔案（CRITICAL）
- 合規檢查用的禁用語清單、抽象評價贅詞、agent 名稱與現行 prompt 只從 `--specs` 的規格檔讀，不在 `src/` 另寫一份清單；測試用的樣本放 `__fixtures__/`（HIGH）
- 規格檔格式要變時，先改 suanomics 的產生器與它的 `docs/prompt-specs/README.md`〈格式〉，再改 `src/spec/parse-spec.ts`；解析器認不出的結構丟錯，不猜（HIGH）
**LLM 與花費**
- 呼叫 LLM 只經 `src/llm.ts` 的 `callStructured` 與 `callTranscribe`，不在別處直接呼叫 `ai` 套件的 `generateText` 或 `transcribe`（HIGH）
- 新增 LLM 呼叫路徑（新 stage、新來源類型、多一層重試或並行）時，同步更新 `src/cli/lib/prompt-research-distill-estimate.ts`，讓 `--dry-run` 的呼叫數與尖峰並行涵蓋它（HIGH）
- 真跑 distill 或 gap（不帶 `--dry-run`）前先跑一次 `--dry-run` 看估算；加 `--yes`、調高 `BAGUANOMICS_MAX_USD` 或把 `BAGUANOMICS_MODEL` 改成單價較高的 model 都要維護者當次同意（HIGH）
- 新增來源類型前，確認素材的授權或條款允許送進 LLM 與改寫，條款連結附在 PR 說明（HIGH）
**依賴與設定**
- 新增 dependency 前確認授權與 Apache-2.0 相容（例如 AGPL 不相容）（MEDIUM）
- 能用 Node 原生 API（`fetch`、`node:*` 模組）解決的，不引入第三方套件（LOW）
- 新增或改名環境變數時，同步更新根目錄 `.env.example` 與 README 的〈花費控制〉，`.env.example` 只寫 key 名不寫值（MEDIUM）
- eslint 的函式行數上限 80 行 warn 是刻意設定，不要改成 50 行或 error；寫函式時仍以 50 行為目標（LOW）
**程式碼與文件風格**
- 文件與註解用繁體中文（台灣用語），程式碼 identifier 用英文（LOW）
- 註解寫為什麼這樣做，不重述程式在做什麼（LOW）

<!-- END GENERATED RULES -->

## 要細節時去哪讀

| 情境 | 檔案 |
|---|---|
| 系統長什麼樣、為什麼這樣設計、不做什麼 | [設計依據](docs/architecture/design-basis.md) |
| 從安裝到拿到 diff 的完整步驟、結束碼 | [使用指南](docs/usage.md) |
| 來源參數、花費控制、輸出檔的清單 | [README](README.md) |
| 規則的理由 | [程式碼規則](docs/rules/coding.md) |
| 分支、commit、PR 流程與文件檢查 | [CONTRIBUTING.md](CONTRIBUTING.md) |
| 規格檔的格式與產生方式 | suanomics 的 [目標 prompt 規格](https://github.com/FatJohn/suanomics/blob/main/docs/prompt-specs/README.md) |
| 為什麼拆成獨立 repo | suanomics 的 [Prompt 研究工具拆成獨立 repo，介面是檔案](https://github.com/FatJohn/suanomics/blob/main/docs/adr/0008-split-prompt-research.md) |
| 進度與待辦 | GitHub Issues |
