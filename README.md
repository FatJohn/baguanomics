# baguanomics

<!-- 型別：入口 -->

baguanomics 是 [suanomics](https://github.com/FatJohn/suanomics)（台股開盤前總經報告）的 prompt 研究工具：把財經影片、podcast 與文字蒸餾成可逐條審的項目，再產出候選 prompt 與 diff。

**English:** baguanomics is the prompt research tool behind [Suanomics](https://github.com/FatJohn/suanomics), a daily macro briefing for Taiwan stocks. It distills finance videos, podcasts and text into items you can review one by one, then generates candidate LLM prompts and diffs. Nothing is merged automatically; a person decides on each item.

候選 prompt 依 suanomics 的目標 prompt 規格檔產生。YouTube 與 podcast 的逐字稿蒸餾成講者的思路軌跡與跨集歸納的方法，只列在項目總表；skill markdown 與文字檔蒸餾成分析框架、用詞與紅線，同時排進候選 prompt。素材來源與輸出檔見下方表格。它只寫自己的輸出目錄，不改 suanomics 的任何檔案；要不要把項目併進 suanomics，由人在項目總表上逐條決定。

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
| `### 禁用語` | distill 的合規清單，也用來濾掉帶禁用語的框架、術語與方法 |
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

YouTube 與 podcast 來源走兩段：每集整份逐字稿抽思路軌跡，再從全部集數的軌跡歸納方法；skill 與文字檔只走 distill 一段。

開跑前（含 `--dry-run`）會向 YouTube 逐支抓字幕，不呼叫 LLM；真跑時抓逐字稿會再抓一次。有影片沒有字幕時，真跑在任何 LLM 呼叫之前停下，並列出全部沒字幕的影片。加 `--skip-no-captions` 則跳過它們，估算也只算其餘影片。檢查時請求失敗（例如被限流）判斷不了有沒有字幕，一律停下，不會被跳過。

podcast 來源開跑前（含 `--dry-run`）只抓 feed 選集，不下載音檔、不呼叫 LLM；選到的集數有不是 MP3 的，真跑在任何 LLM 呼叫之前停下並列出。真跑時逐集下載音檔（單集上限 200 MB），用 Google 的 `gemini-3.5-transcribe` 轉成逐字稿，所以不論 `BAGUANOMICS_MODEL` 選哪一家，都要填 `GOOGLE_GENERATIVE_AI_API_KEY`。Google 免費層的內容會被拿去改善產品，付費層不會，要用付費層的 key（[Gemini API 價目](https://aistudio.google.com/docs/pricing)）。

## 花費控制

- 開跑前估算最壞呼叫數與尖峰並行，超過 500 次或尖峰超過 10 時要加 `--yes` 才跑。
- 估算以每段都重試到上限計。YouTube 與 podcast 來源每集抽軌跡 1 次、每個來源歸納方法 1 次，兩段的重試上限都是 2 次，N 集估 2N+2 次（十集 22 次）；只有一集時不歸納方法，估 2 次。skill 與文字檔每個來源 distill 1 次，重試上限 3 次，估 3 次。尖峰並行是同時抽軌跡的集數，上限 3。
- 每次 LLM 呼叫記帳，累計達 `BAGUANOMICS_MAX_USD`（預設 3 美元）就在下一次呼叫前停下。以預設 model 蒸餾十集逐字稿約 1.6 美元（已實測（2026-12-08，`claude-sonnet-5-5`，11 次呼叫、沒有重試））。檢查發生在送出前，已在並行中的呼叫（最多 2 個）仍會完成並計入，總額可能超過上限。
- 語音轉文字按音檔長度每分鐘 US$0.005 記進同一本帳；這段的花費送出前就知道，加上已花的會超過 `BAGUANOMICS_MAX_USD` 就不送。估算的呼叫數每段轉寫算一次，`--dry-run` 另印 `transcribe`：集數、分鐘數與 USD；feed 沒給片長的集數不計入分鐘數與 USD，數量記在 `episodesWithoutDuration`。轉寫估算本身就超過 `BAGUANOMICS_MAX_USD` 時，真跑在任何 LLM 呼叫之前停下。
- 單價表標了長輸入加價的模型，單次輸入超過門檻時帳本整筆以加價後的單價記，寧可高估。
- run 目錄的 `llm-usage.json` 記每次呼叫的 stage、token 與花費，失敗的 run 也會寫。
- 模型用 `BAGUANOMICS_MODEL` 指定，只能選 `src/llm.ts` 的 `MODEL_PRICING` 有單價的；不指定時用該檔的 `DEFAULT_MODEL`。單價表每筆標了 provider，選了哪個 model 就送到哪一家，只要在 `.env` 填那一家的 API key（變數名稱列在 `.env.example`）。指定了沒有單價的 model 時丟錯，並列出可用的 model 與它的 provider。

## 輸出

| 路徑（相對 run 目錄） | 內容 |
|---|---|
| `per-source/<slug>.json` | 每個來源的 digest：YouTube 與 podcast 來源帶軌跡與方法，skill 與文字檔帶框架、用詞與紅線 |
| `per-source/<slug>/transcripts/E<n>.txt` | YouTube 與 podcast 來源第 n 集送進模型的逐字稿全文，n 是這一集在本次 run 的序號，從 1 起 |
| `per-source/<slug>/trajectories/E<n>.json` | 第 n 集的集數資訊（id、標題、網址、發布時間）與通過核對的軌跡；每條軌跡編號 `E<n>-T<條序>`，每一步有引句、秒數、在做什麼、為什麼從上一步跳過來 |
| `per-source/<slug>/methods.json` | 這個來源跨集歸納出的方法，每條的依據指回軌跡編號與步驟；只有一集有軌跡時是空陣列 |
| `per-source/<slug>/dropped.json` | 被丟掉的軌跡與方法：模型回的原始內容與每條被丟的原因；沒有被丟的也會寫出兩個空陣列 |
| `merged-analyzer-prompt-draft.{md,json}` | 合併後的框架、用詞、紅線、方法與軌跡；每條框架帶出處、講者引述的來源與「出處不明」標記 |
| `llm-usage.json` | 每次 LLM 呼叫的 stage、token 與花費 |
| `run-log.jsonl` | YouTube 與 podcast 來源才有：抽軌跡與歸納方法兩段的事件紀錄（每集留下與丟掉的軌跡條數、方法條數、重試、沒有歸納方法的原因） |
| `compiled/candidates/<agent>.<PROMPT>.txt` | 候選 prompt：現行全文加「研究素材補充」段，每條框架附出處連結；draft 沒有框架、用詞與紅線時與現行全文相同 |
| `compiled/diffs/<agent>.<PROMPT>.diff` | 候選對現行 prompt 的 unified diff；候選與現行相同時是空檔 |
| `compiled/items.md` | 項目總表：每條框架（`F01`…）、用詞（`T01`…）、紅線（`R01`…）、方法（`M01`…）與軌跡（`J01`…）一行，列來源 slug、適用 agent，留空的決定欄；重跑 compile 會重產 |
| `compiled/items/<編號>.md` | 單一項目的全文：框架含出處、whenToApply、description、questions；用詞含避免用詞與理由；紅線只給 synthesizer 樣式的 agent；方法含 description、whenToUse 與每筆依據的影片連結；軌跡含逐步的時間戳連結、在做什麼、跳過來的理由與引句，引句含禁用語時多一行標註 |
| `compiled/summary.json` | 跳過的 agent、每份候選的新增行數、被濾掉的框架數、出處不明的框架數（`unsourcedFrames`）、給人看的說明（`notes`），與每個項目的編號、類型、來源、適用 agent、檔案（`items`） |

方法與軌跡只列在項目總表，不排進候選 prompt 與 diff。

## 缺口對照：pnpm gap

比對報告日的 suanomics 報告與當天的財經節目，列出節目分析了、報告沒提到或方向相反的面向，每條附節目原話與帶秒數的影片網址，以及報告原文片段或「沒提到」。

```bash
pnpm gap --specs <suanomics>/docs/prompt-specs/agents --date 2026-12-01 --url '<當天節目的 YouTube 影片網址>' --dry-run
```

| 參數 | 作用 |
|---|---|
| `--date <YYYY-MM-DD>` | 報告日，必填 |
| `--url <網址>`（可重複） | 當天節目的 YouTube 影片，必填，要有字幕；同一支影片給兩次只比對一次 |
| `--specs <目錄>` | 規格檔目錄，必填；只讀禁用語，沒有禁用語就拒絕執行 |
| `--out <目錄>` | 輸出建在哪裡，預設 `out` |
| `--dry-run`、`--yes` | 同 distill：只印估算不呼叫 LLM；估算超過門檻仍執行 |

報告從 `https://suanomics.everbegin.net/d/<報告日>/` 以不帶憑證的 HTTP GET 讀取。報告頁取不到、該日沒有報告或解析不出講義全文時丟錯，以 1 結束，不呼叫 LLM；`--dry-run` 也會先讀報告頁與字幕。每個 run 呼叫 report-aspects 一次、每支影片 compare 一次，花費控制與 distill 相同。

輸出在 `<out>/<時間>-gap/`：

| 檔 | 內容 |
|---|---|
| `gaps.md` | 落差清單；出處對不上而丟掉的項目列在最後 |
| `gaps.json` | 同一份結果的結構化版本，含報告面向清單 |
| `report.md` | 讀到的講義全文 |
| `llm-usage.json` | 每次 LLM 呼叫的 stage、token 與花費，失敗的 run 也會寫 |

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
