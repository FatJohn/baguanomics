# baguanomics

讀者：維護 suanomics prompt 的開發者
型別：入口

baguanomics 把財經素材蒸餾成分析框架，再依 suanomics 的目標 prompt 規格檔產出候選 prompt 與 diff。素材來源與蒸餾產物見下方表格。它只寫自己的輸出目錄，不改 suanomics 的任何檔案；要不要把候選內容併進 suanomics，由人在項目總表上逐條決定。

## 快速開始

1. 安裝依賴：`pnpm install --frozen-lockfile`（Node 26、pnpm 版本見 `package.json` 的 `packageManager`）。
2. 複製 `.env.example` 為 `.env`，填入 LLM 的 API key。
3. 先看估算不花錢：`pnpm distill --specs <suanomics>/docs/prompt-specs/agents --url '<YouTube 影片網址>' --dry-run`。
4. 真跑蒸餾：拿掉 `--dry-run`，完成後最後一行印出 run 目錄。
5. 編譯候選：`pnpm compile --run <run 目錄> --specs <suanomics>/docs/prompt-specs/agents`。
6. 審完項目總表後算衡量數字：`pnpm metrics --run <run 目錄> --items <run 目錄>/review/items.md`，見 [使用指南〈衡量一次 run〉](docs/usage.md#衡量一次-run)。

## 輸入：目標 prompt 規格檔

規格檔是 suanomics 的 `docs/prompt-specs/agents/<agent>.md`，由 suanomics 的測試從程式常數產生。baguanomics 從中讀四樣東西，格式不符就丟錯；規格檔其他的段落（例如 `### 走向暗示詞`）不讀：

| 內容 | 用途 |
|---|---|
| `- agent:`、`- frame-style:` | 決定研究素材怎麼排；`none` 的 agent 不產候選 |
| `## 現行 prompt` 下每個 prompt 全文 | 候選 prompt 的起點，diff 的基準 |
| `### 禁用語` | distill 的合規清單，也用來濾掉帶禁用語的框架與術語 |
| `### 抽象評價贅詞` | 有的話加一行禁止固定贅尾，且不把這些詞當術語推薦 |

## distill 的來源參數

| 參數 | 來源 |
|---|---|
| `--url <網址>`（可重複） | 指定的 YouTube 影片 |
| `--playlist <直播頁網址>` | 頻道直播頁的前 `--count` 集，預設 5 集 |
| `--rss <feed 網址>` | podcast RSS feed 依發布時間由新到舊的前 `--count` 集，預設 5 集；音檔只支援 MP3 |
| `--skill owner/repo:path` | GitHub 上的 skill markdown |
| `--file <路徑>` | 本機文字檔 |

五個參數一次只給一個（`--url` 可重複）。都不給或值只有空白（例如 `--url "$URL"` 而 `URL` 沒設定）時印出用法，給了兩個以上時另外印出收到的來源參數，都以 2 結束，不呼叫 LLM（含 `--dry-run`）。

YouTube 與 podcast 來源走 segmenter、6 個 lens、consolidator、distill 四段；skill 與文字檔只走 distill。

開跑前（含 `--dry-run`）會向 YouTube 逐支抓字幕，不呼叫 LLM；真跑時抓逐字稿會再抓一次。有影片沒有字幕時，真跑在任何 LLM 呼叫之前停下，並列出全部沒字幕的影片。加 `--skip-no-captions` 則跳過它們，估算也只算其餘影片。檢查時請求失敗（例如被限流）判斷不了有沒有字幕，一律停下，不會被跳過。

podcast 來源開跑前（含 `--dry-run`）只抓 feed 選集，不下載音檔、不呼叫 LLM；選到的集數有不是 MP3 的，真跑在任何 LLM 呼叫之前停下並列出。真跑時逐集下載音檔（單集上限 200 MB），用 Google 的 `gemini-3.5-transcribe` 轉成逐字稿，所以不論 `BAGUANOMICS_MODEL` 選哪一家，都要填 `GOOGLE_GENERATIVE_AI_API_KEY`。Google 免費層的內容會被拿去改善產品，付費層不會，要用付費層的 key（[Gemini API 價目](https://aistudio.google.com/docs/pricing)）。

## 花費控制

- 開跑前估算最壞呼叫數與尖峰並行，超過 500 次或尖峰超過 10 時要加 `--yes` 才跑。
- 每次 LLM 呼叫記帳，累計達 `BAGUANOMICS_MAX_USD`（預設 1 美元）就在下一次呼叫前停下。檢查發生在送出前，已在並行中的呼叫（最多 9 個）仍會完成並計入，總額可能超過上限。
- 語音轉文字按音檔長度每分鐘 US$0.005 記進同一本帳；這段的花費送出前就知道，加上已花的會超過 `BAGUANOMICS_MAX_USD` 就不送。估算的呼叫數每段轉寫算一次，`--dry-run` 另印 `transcribe`：集數、分鐘數與 USD；feed 沒給片長的集數不計入分鐘數與 USD，數量記在 `episodesWithoutDuration`。轉寫估算本身就超過 `BAGUANOMICS_MAX_USD` 時，真跑在任何 LLM 呼叫之前停下。
- 單價表標了長輸入加價的模型，單次輸入超過門檻時帳本整筆以加價後的單價記，寧可高估。
- run 目錄的 `llm-usage.json` 記每次呼叫的 stage、token 與花費，失敗的 run 也會寫。
- 模型用 `BAGUANOMICS_MODEL` 指定，只能選 `src/llm.ts` 的 `MODEL_PRICING` 有單價的；不指定時用該檔的 `DEFAULT_MODEL`。單價表每筆標了 provider，選了哪個 model 就送到哪一家，只要在 `.env` 填那一家的 API key（變數名稱列在 `.env.example`）。指定了沒有單價的 model 時丟錯，並列出可用的 model 與它的 provider。

## 輸出

| 路徑（相對 run 目錄） | 內容 |
|---|---|
| `per-source/<slug>.json` | 每個來源的 digest |
| `<slug>-consolidated.md` | YouTube 與 podcast 來源的跨集彙整 |
| `merged-analyzer-prompt-draft.{md,json}` | 合併後的框架、用詞與紅線；每條框架帶出處、講者引述的來源與「出處不明」標記 |
| `llm-usage.json` | 每次 LLM 呼叫的 stage、token 與花費 |
| `run-log.jsonl` | YouTube 與 podcast 來源 segmenter、lens、consolidator 三段的事件紀錄（完成、重試、截斷） |
| `compiled/candidates/<agent>.<PROMPT>.txt` | 候選 prompt：現行全文加「研究素材補充」段，每條框架附出處連結 |
| `compiled/diffs/<agent>.<PROMPT>.diff` | 候選對現行 prompt 的 unified diff |
| `compiled/items.md` | 項目總表：每條框架（`F01`…）、用詞（`T01`…）與紅線（`R01`…）一行，列來源 slug、適用 agent，留空的決定欄；重跑 compile 會重產 |
| `compiled/items/<編號>.md` | 單一項目的全文：框架含出處、whenToApply、description、questions；用詞含避免用詞與理由；紅線只給 synthesizer 樣式的 agent |
| `compiled/summary.json` | 跳過的 agent、每份候選的新增行數、被濾掉的框架數、出處不明的框架數（`unsourcedFrames`），與每個項目的編號、類型、來源、適用 agent、檔案（`items`） |

## 開發

```bash
pnpm test        # vitest
pnpm lint        # ESLint
pnpm type-check  # tsc
pnpm knip        # 未使用的檔案、export 與依賴
```

改 `src/sources/yt-transcript/prompts.ts` 後跑 `pnpm exec tsx scripts/regen-prompts-baseline.ts`，fixture 的 diff 與 prompt 改動放同一個 commit。

## 文件

| 情境 | 檔案 |
|---|---|
| 從安裝到拿到 diff 的完整步驟、其他參數、結束碼 | [使用指南](docs/usage.md) |
| 系統由哪些部分組成、與 suanomics 的邊界、不做什麼 | [設計依據](docs/architecture/design-basis.md) |
| 分支、commit、PR 流程與文件檢查 | [CONTRIBUTING.md](CONTRIBUTING.md) |
| 程式碼規則與理由 | [程式碼規則](docs/rules/coding.md) |
| AI coding agent 的入口 | [AGENTS.md](AGENTS.md) |

## 授權

Apache-2.0，見 `LICENSE`。
