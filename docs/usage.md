# 使用指南

讀者：要用 baguanomics 產項目總表與候選 prompt 的 suanomics 維護者
型別：接入指南

從安裝到拿到項目總表與候選 prompt 的 diff 共六步，前三步不花錢。來源參數、花費控制與輸出檔的完整清單在 [README](../README.md)；各段在做什麼見 [設計依據](architecture/design-basis.md)。

## 前置條件

- Node 26 與 pnpm（版本見 `package.json` 的 `packageManager`）。
- 本機有 suanomics 的 clone，下面以 `<suanomics>` 代表它的路徑；要用的是它的 `docs/prompt-specs/agents` 目錄。
- 一把 LLM 的 API key。`.env.example` 列出各家 provider 的變數名稱，只要填你要用的那一家；用 `--rss` 時另外要 Google 付費層的 key（`GOOGLE_GENERATIVE_AI_API_KEY`），語音轉文字固定用 Google。
- 素材五選一：有字幕的 YouTube 影片網址、YouTube 頻道的直播頁網址、音檔是 MP3 的 podcast RSS feed、GitHub 上的 skill markdown、本機文字檔。

## 步驟

1. 安裝依賴。

   ```bash
   pnpm install --frozen-lockfile
   ```

2. 建立 `.env`，選 model 並填入它那一家的 API key。

   ```bash
   cp .env.example .env
   ```

   `BAGUANOMICS_MODEL` 留空時用 `src/llm.ts` 的 `DEFAULT_MODEL`。要換 model 就把它設成 `src/llm.ts` 的 `MODEL_PRICING` 列出的任一個，單價表的 `provider` 欄寫著它屬於哪一家，填那一家的 key 即可；換 model 不必改程式。第 3 步輸出的 `model` 欄位會顯示實際使用的 model。各 model 的單價差很多，換之前先對照單價表；`BAGUANOMICS_MAX_USD` 的上限不會跟著 model 調整。

3. 用 `--dry-run` 看估算。這一步不呼叫 LLM，只印出會跑哪些來源、每支影片抓不抓得到字幕、最壞情況的呼叫數與尖峰並行。檢查字幕會向 YouTube 逐支抓字幕，所以要連得到 YouTube；直播頁抓不到時以 1 結束，不印估算。

   ```bash
   pnpm distill --specs <suanomics>/docs/prompt-specs/agents \
     --url 'https://www.youtube.com/watch?v=<影片 id>' --dry-run
   ```

   網址要加引號，否則 zsh 會把 `?` 當成萬用字元而報 `no matches found`。輸出是一段 JSON，`captions` 逐支列出 `hasCaptions` 與抓到的語系 `language`（抓不到時改列原因 `reason`），`estimated_calls` 是呼叫數上限，`peak` 是尖峰並行：

   ```json
   {
     "model": "<使用的 model>",
     "forbiddenPhrases": 45,
     "specs": [{ "slug": "adhoc-youtube", "kind": "yt-transcript", "pipeline": "deep" }],
     "captions": [
       { "slug": "adhoc-youtube", "videoId": "<影片 id>", "url": "<影片網址>", "hasCaptions": true, "language": "zh-TW" }
     ],
     "estimated_calls": 2,
     "peak": 1
   }
   ```

   有影片沒有字幕或檢查時請求失敗，stderr 另外列出這些影片與真跑會停下的原因。加 `--skip-no-captions` 時 `skipped` 列出會跳過的影片，`estimated_calls` 只算其餘影片。

   直播頁選集後一集都沒有時，`emptySources` 列出該來源的 slug 與原因，`estimated_calls` 不算它，stderr 提醒真跑會停下。

4. 拿掉 `--dry-run` 真跑。stderr 的最後印出呼叫次數與花費，stdout 的最後一行是 run 目錄的路徑。YouTube 與 podcast 來源每集抽一次思路軌跡，兩集以上再歸納一次方法。

   ```bash
   pnpm distill --specs <suanomics>/docs/prompt-specs/agents \
     --url 'https://www.youtube.com/watch?v=<影片 id>'
   ```

   跑完後 run 目錄有下列檔案，`<slug>` 是第 3 步輸出的 `specs[].slug`，`E<n>` 的 n 是這一集在本次 run 的序號：

   | 檔（相對 run 目錄） | 內容 |
   |---|---|
   | `per-source/<slug>.json` | 這個來源的 digest |
   | `per-source/<slug>/transcripts/E<n>.txt` | 第 n 集送進模型的逐字稿 |
   | `per-source/<slug>/trajectories/E<n>.json` | 第 n 集通過核對的軌跡 |
   | `per-source/<slug>/methods.json` | 跨集歸納出的方法 |
   | `per-source/<slug>/dropped.json` | 被丟掉的軌跡與方法，以及每條被丟的原因 |
   | `merged-analyzer-prompt-draft.md`、`merged-analyzer-prompt-draft.json` | 合併後的草稿，第 5 步讀 `.json` |
   | `llm-usage.json` | 每次 LLM 呼叫的 stage、token 與花費 |
   | `run-log.jsonl` | 抽軌跡與歸納方法的事件紀錄 |

   `per-source/<slug>/` 目錄與 `run-log.jsonl` 只有 YouTube 與 podcast 來源會產生。

5. 用上一步印出的 run 目錄編譯候選。這一步不呼叫 LLM，可以重複跑。

   ```bash
   pnpm compile --run <run 目錄> --specs <suanomics>/docs/prompt-specs/agents
   ```

6. 讀結果。先看 `<run 目錄>/compiled/summary.json` 確認產了哪些候選、濾掉幾條、幾條出處不明，再打開 `<run 目錄>/compiled/items.md` 項目總表。每列一個項目，連到 `compiled/items/<編號>.md`，寫著來源 slug 與適用的 agent；同一個項目適用多個 agent 也只出現一次。五種類型各自怎麼讀見下方〈讀項目總表〉。

   ```bash
   cat <run 目錄>/compiled/summary.json
   cat <run 目錄>/compiled/items.md
   ```

## 讀項目總表

總表的「類型」欄有五種，編號的字首對應類型。YouTube 與 podcast 來源只產方法與軌跡，skill markdown 與文字檔只產框架、用詞與紅線。

| 類型 | 編號 | 項目檔的內容 | 讀的時候看什麼 |
|---|---|---|---|
| 框架 | `F01`… | 出處、whenToApply、description、questions | 「數字來源：出處不明」表示框架裡的數字或經驗法則，素材沒講是引述誰 |
| 用詞 | `T01`… | 建議用詞、避免用詞、理由 | 用詞在適用的 agent 是否貼切 |
| 紅線 | `R01`… | 一條「不得這樣寫」的規則 | 只適用 synthesizer 樣式的 agent |
| 方法 | `M01`… | description、whenToUse，以及「依據：」下每筆軌跡編號、步驟與影片連結 | 點依據的連結回影片，確認講者在至少兩集真的這樣想 |
| 軌跡 | `J01`… | 一個題目的討論按原順序列出每一步：時間戳連結、這一步在做什麼、括號裡是從上一步跳過來的理由、引號裡是講者原話 | 點時間戳回影片確認順序與原話；有「注意：引句含禁用語」那一行時，引句不能原樣搬進 prompt |

軌跡項目名稱開頭的 `E<n>-T<條序>` 是軌跡編號，方法的依據用同一組編號指回軌跡；`E<n>` 對到 `per-source/<slug>/trajectories/E<n>.json`。影片連結的網址帶 `t` 參數，點了跳到那一段。

框架、用詞與紅線另外排成整段接在現行 prompt 後面，候選在 `compiled/candidates/`、diff 在 `compiled/diffs/`，想看整段效果時再看。方法與軌跡不排進候選；總表只有這兩類時，候選與現行 prompt 相同、diff 是空檔，compile 會在 stderr 與 `summary.json` 的 `notes` 說明。

## 換成其他來源

把第 3、4 步的 `--url …` 換成下表任一列，其餘步驟相同。

| 來源 | 參數 |
|---|---|
| 多支 YouTube 影片 | 重複給 `--url '<網址>'` |
| 頻道直播頁的前幾集 | `--playlist '<直播頁網址>' --count <集數>` |
| podcast 依發布時間由新到舊的前幾集 | `--rss '<feed 網址>' --count <集數>` |
| GitHub 上的 skill markdown | `--skill <owner>/<repo>:<檔案路徑>` |
| 本機文字檔 | `--file <路徑>` |

用 `--rss` 時第 3 步不檢查字幕，改成抓 feed 選集；輸出多一個 `transcribe` 欄位，列集數、分鐘數與語音轉文字的 USD 估算。

## 其他參數

| 參數 | 作用 |
|---|---|
| `--out <目錄>` | run 目錄建在哪裡，預設 `out` |
| `--kind <類型>` | 確認來源類型是 `yt-transcript`、`podcast-rss`、`skill-markdown` 或 `custom-text` 其中指定的那一類，不符時真跑在開跑前停下 |
| `--yes` | 估算超過 500 次呼叫或尖峰並行超過 10 時仍然執行 |
| `--skip-no-captions` | 跳過開跑前確定沒有字幕的影片，只跑其餘影片；真跑時跳過的影片印在 stderr，dry-run 列在 `skipped` |

## 結束碼與常見狀況

| 狀況 | 表現 | 處理 |
|---|---|---|
| 估算超過門檻又沒加 `--yes` | distill 印出逐項估算後以 3 結束，沒有呼叫 LLM | 少給幾個 `--url` 或調低 `--count`；確定要跑才加 `--yes` |
| 累計花費達 `BAGUANOMICS_MAX_USD` | 下一次呼叫前丟錯，以 1 結束；`llm-usage.json` 仍會寫出 | 看 `llm-usage.json` 哪一段花得多，再決定縮小素材或調高上限 |
| 有影片沒有字幕 | 開跑前列出全部沒字幕的影片，以 1 結束，沒有呼叫 LLM | 換掉這些影片，或加 `--skip-no-captions` 跳過 |
| 檢查字幕時請求失敗 | 開跑前列出請求失敗的影片，以 1 結束，沒有呼叫 LLM；`--skip-no-captions` 不跳過這些影片 | 多半是被 YouTube 限流或網路中斷，稍後再試 |
| 直播頁選集後一集都沒有 | 開跑前丟錯「沒有可蒸餾的來源」並列出來源 slug 與原因，以 1 結束，沒有呼叫 LLM | 檢查直播頁網址，或確認頁面上有直播影片 |
| `--rss` 的網址連不上、逾時或回非 2xx | 開跑前印出「抓不到 RSS feed」加狀態（HTTP 狀態碼、連線失敗的錯誤碼或逾時秒數）與 feed 網址，以 1 結束，沒有建 run 目錄、沒有呼叫 LLM（含 `--dry-run`）；開跑後才抓不到時訊息不寫「沒有呼叫 LLM」，已花的錢記在 `llm-usage.json` | 檢查 feed 網址，或稍後再試 |
| 有軌跡或方法被丟 | stderr 印出丟掉的軌跡與方法條數與紀錄檔路徑，其餘照常輸出；`per-source/<slug>/dropped.json` 記每條的原始內容與原因 | 讀紀錄檔的 `reasons`：軌跡多半是引句在秒數附近的逐字稿找不到、引句超過 30 字或只有一步；方法多半是依據只涵蓋一集、依據指到不存在的軌跡或文字含數字 |
| 全部集數都沒有抽出軌跡 | stderr 警告這個來源沒有產出，distill 照常完成；項目總表寫「這次 compile 沒有產出任何項目。」 | 讀 `dropped.json` 看是模型沒回軌跡還是全被丟；換素材或重跑 |
| 只有一集有軌跡 | 不歸納方法、不呼叫 LLM，`methods.json` 是空陣列；`run-log.jsonl` 的 `methods.skipped` 事件記原因 | 要方法就給兩集以上 |
| 抽軌跡或歸納方法的輸出連兩次不符格式 | distill 以 1 結束；`run-log.jsonl` 的 `retry` 事件記是哪一段、哪一集；已抽完的集數留在 `trajectories/` | 重跑一次，或換素材 |
| feed 上沒有帶音檔的集數 | 開跑前丟錯「沒有可蒸餾的來源」並列出來源 slug，以 1 結束，沒有呼叫 LLM | 檢查 feed 網址 |
| 語音轉文字估算超過 `BAGUANOMICS_MAX_USD` | 開跑前寫出估算金額、集數、分鐘數與上限，以 1 結束，沒有呼叫 LLM；`--dry-run` 在 stderr 提醒真跑會停下 | 調低 `--count` |
| 選到的集數有不是 MP3 的 | 開跑前列出這些集數的音檔網址與格式，以 1 結束，沒有呼叫 LLM | 調整 `--count` 避開這些集數，或換 feed |
| 加了 `--skip-no-captions` 但全部影片都抓不到字幕 | 丟錯「沒有剩下可跑的來源」，以 1 結束，沒有呼叫 LLM | 換有字幕的影片 |
| `BAGUANOMICS_MODEL` 指定了沒有單價的 model | 丟錯並列出可用的 model 與它的 provider | 改用列出的 model，並在 `.env` 填那一家的 API key |
| 規格檔格式不符 | 丟錯並指出哪個檔缺哪個段落 | 在 suanomics 重產規格檔 |
| distill 沒給 `--url`、`--playlist`、`--rss`、`--skill`、`--file` 任何一個，或值只有空白 | 印出用法後以 2 結束，沒有呼叫 LLM（含 `--dry-run`） | 補上一個來源參數 |
| distill 同時給了 `--url`、`--playlist`、`--rss`、`--skill`、`--file` 其中兩個以上 | 印出收到的來源參數與用法後以 2 結束，沒有呼叫 LLM（含 `--dry-run`） | 只留一個來源參數，其餘分開跑 |
| `--kind` 跟來源的類型不符，濾掉了全部來源 | 開跑前丟錯並寫出來源類型與 `--kind` 的值，以 1 結束，沒有建 run 目錄、沒有呼叫 LLM；`--dry-run` 在 stderr 提醒真跑會停下 | 拿掉 `--kind` 或改成來源的類型 |
| compile 缺 `--run` 或 `--specs` | 印出用法後以 2 結束 | 補上參數 |
| metrics 缺 `--run` 或 `--items` | 印出用法後以 2 結束 | 補上參數 |
| metrics 的總表有決定欄留空的列 | 印出花費與未決定的編號，不印採用率，以 1 結束 | 填完那些列的決定欄再跑 |
| metrics 的總表決定欄不是三個合法值之一，或類型欄不是框架／用詞／紅線／方法／軌跡 | 丟錯並指出第幾行、哪個編號，以 1 結束 | 改成「採用」「改寫後採用」「不採用」其中之一 |

## 下一步

依項目總表逐條處理。重跑 compile 會整個重建 `compiled/` 並重新編號，填在原檔的決定會消失，所以先複製一份：`cp -R <run 目錄>/compiled <run 目錄>/review`。在 `review/items.md` 讀每列連到的項目檔，於決定欄填「採用」「改寫後採用」或「不採用」，五種類型填法相同。填完後，把採用與改寫後採用的項目手動寫進對應 agent 的 suanomics prompt 常數；要寫進哪些 agent 看總表的「適用 agent」欄。方法與軌跡沒有候選可以對照，寫進 prompt 的哪一段由你決定。改完再照 suanomics 的 [目標 prompt 規格的〈一致性怎麼維持〉](https://github.com/FatJohn/suanomics/blob/main/docs/prompt-specs/README.md#一致性怎麼維持) 重產規格檔。

## 衡量一次 run

決定欄填完後，用 `pnpm metrics` 算這次 run 的採用率與花費，格式固定，可以貼進 issue 和上一次比。它不呼叫 LLM、不寫任何檔案，結果只印在 stdout：

```bash
pnpm metrics --run <run 目錄> --items <run 目錄>/review/items.md
```

- 採用率：決定為「採用」或「改寫後採用」的項目數 ÷ 總表項目數，框架、用詞、紅線、方法、軌跡分開算，另給合計；總表沒有方法或軌跡項目時不列那一類。有任一列決定欄留空時，只列出未決定的編號、不算採用率，以 1 結束。
- 花費：`llm-usage.json` 的總花費、呼叫次數與 token；集數是 `run-log.jsonl` 的 `trajectory.done` 筆數，只跑 skill 或本機檔的 run 沒有這個檔，算 0 集；每集花費、每個採用項目花費，以及各 stage 的次數、花費與占比。

數字的定義與為什麼這樣算見 [#11 的結論留言](https://github.com/FatJohn/baguanomics/issues/11)。

## 對照節目與當日報告

`pnpm gap` 列出當天節目分析了、suanomics 報告沒提到或方向相反的面向，落差成因由你判斷，要改 prompt 就在 suanomics 開票。

1. 先看估算，不花錢；這一步會讀報告頁與字幕，任一取不到就以 1 結束：

   ```bash
   pnpm gap --specs <suanomics>/docs/prompt-specs/agents --date <報告日 YYYY-MM-DD> --url '<當天節目的 YouTube 影片網址>' --dry-run
   ```

2. 拿掉 `--dry-run` 真跑，完成後最後一行印出輸出目錄。
3. 讀輸出目錄的 `gaps.md`：每條落差有面向、節目說法、節目原話與帶秒數的影片網址，以及報告原文片段或「沒提到」。

| 狀況 | 表現 | 處理 |
|---|---|---|
| 該日沒有報告（非交易日或尚未發布） | 丟錯並寫出網站回的 canonical 網址，以 1 結束，沒有呼叫 LLM | 改用有報告的日期 |
| 估算超過門檻又沒加 `--yes` | 印出逐項估算後以 3 結束，沒有呼叫 LLM | 少給幾個 `--url`；確定要跑才加 `--yes` |
| 報告頁回非 2xx | 丟錯並寫出狀態碼，以 1 結束，沒有呼叫 LLM | 稍後再試 |
| 報告頁缺重點、導讀或詳解段 | 丟錯並寫出缺的段落，以 1 結束，沒有呼叫 LLM | 網站改了頁面結構，要改 `src/gap/report-page.ts` |
| 缺 `--date`、`--url` 或 `--specs` | 印出用法後以 2 結束 | 補上參數 |
