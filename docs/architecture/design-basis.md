# 設計依據

讀者：維護者、在本 repo 工作的 AI coding agent
型別：說明

本頁描述 baguanomics 由哪些部分組成、每個部分為什麼長這樣、邊界在哪裡。怎麼跑、參數與輸出檔的清單在 [README](../../README.md)，本頁不重列。

## 目標與讀者

baguanomics 是 suanomics 的 prompt 研究工具：把逐字稿蒸餾成講者的思路軌跡與方法，把 skill markdown 與文字檔蒸餾成分析框架、用詞與紅線，再對照 suanomics 各 agent 的現行 prompt 產出項目總表、候選 prompt 與 diff。使用者是維護 suanomics prompt 的人，由他手動從命令列執行。

四個設計約束決定了後面的選擇：

| 約束 | 內容 |
|---|---|
| 介面是檔案 | 與 suanomics 之間沒有 package 依賴；輸入是 suanomics 產生的規格檔，輸出是本 repo 自己目錄下的候選與 diff |
| 人決定併入 | 工具只產候選，不改 suanomics；要不要採用由人在項目總表上逐條決定 |
| 合規 | 投信投顧法禁用語來自規格檔；沒有禁用語清單時 distill 與 gap 拒絕執行，帶禁用語的框架、術語與方法不進候選與項目 |
| 花費 | 開跑前估算呼叫數與尖峰並行，執行中累計花費達上限就停 |

拆成獨立 repo 的理由見 suanomics 的 [Prompt 研究工具拆成獨立 repo，介面是檔案](https://github.com/FatJohn/suanomics/blob/main/docs/adr/0008-split-prompt-research.md)。

## 系統形狀

系統是四支手動執行的 CLI，沒有 server、排程與資料庫。distill、compile、metrics 依序執行，彼此之間靠 run 目錄裡的檔案銜接；gap 獨立執行，不讀也不產生其他三支的檔。

```mermaid
flowchart LR
  SRC["素材<br/>YouTube 逐字稿、podcast 音檔、skill markdown、本機文字檔"] --> D["pnpm distill"]
  SPEC["suanomics 規格檔<br/>docs/prompt-specs/agents/*.md"] -->|禁用語| D
  D -->|AI SDK| LLM["LLM provider"]
  D --> RUN["run 目錄<br/>per-source digest、逐字稿、軌跡、方法、merged draft、llm-usage.json"]
  RUN --> C["pnpm compile"]
  RUN -->|llm-usage.json、run-log.jsonl| M["pnpm metrics"]
  SPEC -->|現行 prompt、frame-style、禁用語、贅詞| C
  C --> OUT["compiled/<br/>items、candidates、diffs、summary.json"]
  OUT --> H["人在項目總表上逐條決定是否併入 suanomics"]
  H -->|填好決定欄的總表| M
  M --> MET["採用率與花費（印在 stdout）"]
  SITE["suanomics 公開網站<br/>報告日的講義頁"] -->|HTTP GET| G["pnpm gap"]
  YT["當天節目的 YouTube 逐字稿"] --> G
  SPEC -->|禁用語| G
  G -->|AI SDK| LLM
  G --> GAP["gap 目錄<br/>落差清單、llm-usage.json"]
  GAP --> H2["人判斷落差成因，要改 prompt 就在 suanomics 開票"]
```

| 部分 | 職責 | 位置 |
|---|---|---|
| distill CLI | 解析來源參數、讀規格檔的禁用語、估算並把關花費、逐一蒸餾來源、合併、寫 run 目錄 | `src/cli/prompt-research-distill.ts` |
| 來源 | 依來源類型取得素材並分派到對應的蒸餾路徑 | `src/sources/` |
| 音檔 | 下載 podcast 音檔、在 MP3 frame 邊界切段、逐段轉寫後拼回帶時間戳的逐字稿 | `src/audio/` |
| deep pipeline | 逐字稿的兩段處理：抽思路軌跡、歸納方法，見〈蒸餾流程〉 | `src/pipeline/`、`src/sources/yt-transcript/` |
| distiller | 把 skill markdown 或文字檔的全文交給 LLM，取回符合 `DigestSchema` 的 digest；`id` 由內容雜湊補上、框架出處由程式填，不讓 LLM 產生 | `src/distillers/` |
| merger | 多個 digest 合併成一份 draft：`whenToApply` 相近的框架歸成一組，用詞與紅線保留來源，方法與軌跡照原樣帶上來源 | `src/merger.ts` |
| 規格檔解析 | 讀 suanomics 規格檔的基本資料、現行 prompt、禁用語與贅詞 | `src/spec/` |
| compile CLI | 規格檔乘上 draft，產出逐條項目與總表，以及每個 prompt 的候選與 unified diff；方法與軌跡只出項目，不排進候選；不呼叫 LLM | `src/cli/prompt-research-compile.ts`、`src/compiler/` |
| metrics CLI | 從填好決定欄的項目總表算採用率，從 `llm-usage.json` 與 `run-log.jsonl` 算花費，只印到 stdout；不呼叫 LLM、不寫檔 | `src/cli/prompt-research-metrics.ts`、`src/metrics/` |
| gap CLI | 讀報告日的講義全文與當天節目的逐字稿，LLM 把報告拆成面向、逐支影片比對，寫出落差清單；報告頁或字幕取不到時在呼叫 LLM 前停下 | `src/cli/gap-diff.ts`、`src/gap/` |
| LLM 呼叫層 | 僅有的兩個 LLM 入口、記帳與花費上限 | `src/llm.ts` |
| 搬來的程式 | 從 suanomics 複製的合規 helper 與批次門檻，檔頭註解記來源路徑 | `src/vendor/` |

## 與 suanomics 的邊界

兩個 repo 只靠規格檔相接，方向是單向的：baguanomics 讀 suanomics 的檔，不寫回去。

| 方向 | 內容 |
|---|---|
| 讀 | `--specs` 指向 suanomics 的 `docs/prompt-specs/agents/`，每個 agent 一份規格檔；讀哪四樣見 [README 的〈輸入：目標 prompt 規格檔〉](../../README.md#輸入目標-prompt-規格檔) |
| 寫 | 只寫 `--out`（預設 `out/`，不進 git）底下的 run 目錄 |
| 讀（gap） | `pnpm gap` 對 suanomics 公開網站的報告頁 `https://suanomics.everbegin.net/d/<報告日>/` 做不帶憑證的 HTTP GET，取講義全文；不讀 suanomics 的資料庫、R2 或 Actions artifact |
| 產出用途（gap） | 落差清單只寫 `--out`，給維護者判斷落差來自 prompt、市場資料序列或語料；要改 prompt 由人在 suanomics 開票，工具不歸因、不發布 |
| 程式 | 沒有 package 依賴；需要共用的程式複製到 `src/vendor/` |

規格檔的格式由 suanomics 決定，寫在它的 [目標 prompt 規格的〈格式〉](https://github.com/FatJohn/suanomics/blob/main/docs/prompt-specs/README.md#格式)。解析器只認那份文件列的結構，認不出就丟錯：缺 `- agent:`、`- frame-style:`、`## 現行 prompt` 段，或 prompt 的 fence 不合規定，都會讓執行失敗，不會帶著殘缺的規格繼續跑。

報告頁的結構由 suanomics 網站決定，解析器只認講義正文的段落：重點、導讀、各篇詳解與正反觀點，不收詞條解釋、出處與線索。有的報告日沒有正反觀點段，缺這一段照樣解析；重點、導讀或詳解缺任一段就丟錯。網站對沒有報告的日期（非交易日、尚未發布）回首頁，頁面的 canonical 網址不是該日就丟錯，不拿日期最晚的一份充數；詞條結構認不出也丟錯。

合規檢查用的禁用語清單、抽象評價贅詞與 agent 清單都是規格檔的內容，本 repo 的 `src/` 不存副本；測試用的樣本在 `src/__fixtures__/`。`src/distillers/skill-to-digest.ts` 的 prompt 文字裡舉了「建議買／賣／持有」當例子，那是給模型的示範，掃描與過濾只用規格檔的清單。

## 蒸餾流程

來源分兩條路徑，由 `SourceSpec` 的 `pipeline` 欄位決定，兩條路徑的產出不重疊。

| 路徑 | 來源類型 | 流程 | 產出 |
|---|---|---|---|
| deep | `yt-transcript`、`podcast-rss` | 每集整份逐字稿抽思路軌跡，全部集數的軌跡再歸納成方法 | 軌跡、方法 |
| light | `skill-markdown`、`custom-text` | 素材全文直接 distill 成 digest | 框架、用詞、紅線 |

podcast 來源先逐集下載音檔、轉成逐字稿，再進同一條 deep 路徑。音檔切成每段 30 分鐘、14 MB 以下：開逐字時間戳時單次轉寫上限 30 分鐘，`@ai-sdk/google` 把音檔 base64 內嵌在請求裡，請求上限 20 MB。切段只認 MP3，不靠 ffmpeg；每行逐字稿標時間戳，格式與 YouTube 字幕相同，抽軌跡與核對引句讀秒數的方式不必分來源。

deep 路徑的兩段各自有輸出不符 schema 時的重試上限，網路錯誤與 429 另由 AI SDK 重試：

| 段 | 做什麼 | 重試上限 | 並行 |
|---|---|---|---|
| 抽軌跡（stage `trajectory`） | 讀一集的完整逐字稿，列出講者談每個題目時實際走過的步驟；每一步有原話引句、秒數、這一步在做什麼、為什麼從上一步跳過來。程式逐條核對，不合的整條丟掉 | `TRAJECTORY_MAX_ATTEMPTS` | 同時處理的集數上限 `EPISODE_CONCURRENCY` |
| 歸納方法（stage `methods`） | 讀這個來源全部集數的軌跡，歸納講者在不同題目上反覆出現的轉折習慣；每條方法的依據指回軌跡編號與步驟。程式逐條核對，不合的整條丟掉 | `METHODS_MAX_ATTEMPTS` | 每個來源一次；有軌跡的集數不到 `METHOD_MIN_EPISODES` 時不呼叫 LLM |

一次 distill 只跑一個來源；尖峰並行是同時抽軌跡的集數，上限 `EPISODE_CONCURRENCY`。兩段的完成、重試與略過事件寫進 run 目錄的 `run-log.jsonl`。送進模型的逐字稿、每集的軌跡、方法與被丟的紀錄都寫在 run 目錄的 `per-source/<slug>/`，每集抽完就寫，後面的集數或歸納方法失敗時已付費的結果還在。light 路徑的 distill 段不寫事件。

### 軌跡與方法為什麼這樣設計

要蒸餾的是講者怎麼想：從一個念頭走到下一個念頭的順序與理由。題目專屬的檢查清單換一個題目就用不上，講者跨題目的聯想才是 prompt 缺的東西。下表每一列是一個為此做的選擇。

| 選擇 | 理由 |
|---|---|
| 抽軌跡吃整集逐字稿，不先切段、不濾閒聊 | 一條軌跡常橫跨好幾個時間段，聯想的那幾步也常落在看似閒聊的地方；先切再抽，跨段的轉折會斷開，被濾掉的那幾步就消失 |
| 軌跡與方法不設條數與字數下限，整集沒有就回空陣列 | 下限會逼模型補寫講者沒走過的步驟；沒有清楚轉折的段落不抽，比湊數的軌跡有用 |
| 軌跡每一步的引句由程式核對 | 引句要在模型給的秒數前 30 秒到後 90 秒的逐字稿裡找得到（忽略空白與標點），且不超過 30 字；任一步對不上就整條丟掉，不修補也不為此重試。模型編的步驟一旦留下，會成為方法的依據 |
| 方法從軌跡歸納，不直接從逐字稿抽 | 方法是講者反覆出現的轉折習慣，要有多條軌跡才看得出來；直接抽得到的是模型對「好方法」的想像 |
| 方法的依據要涵蓋至少兩集，由程式核對 | 只在一集出現的做法分不出是講者的習慣還是那個題目的特例；依據指到不存在的軌跡或步驟、或涵蓋不到兩集，整條丟掉 |
| 方法的文字不得含數字 | 方法要換一個題目也用得上，數字、年份與點位屬於軌跡的引句；程式擋半形與全形數字，單一標的的名稱只靠 prompt 要求 |
| 軌跡編號是 `E<集序>-T<條序>` | 歸納方法時模型要照抄編號，短編號比影片 id 不容易抄錯 |
| 被丟的軌跡與方法留原始內容與原因 | 事後才查得出是模型編的、秒數偏了，還是核對條件太嚴 |
| 方法與軌跡只進項目總表，不進候選 prompt | 規格檔的 frame-style 只規定框架、用詞與紅線怎麼排，沒有放方法與軌跡的位置；怎麼寫進 prompt 由人逐條決定 |

逐字稿來源的 digest 沒有框架、用詞與紅線，所以只有逐字稿來源的 run，候選 prompt 與現行 prompt 相同、diff 是空檔。

## 出處

每個項目都要能點回素材，讓審的人確認它有沒有忠實反映原話。出處的網址由程式填，不讓模型產生。

| 項目 | 出處 |
|---|---|
| 軌跡 | 影片網址（podcast 是集數頁網址，feed 沒給時用音檔網址）與發布日；每一步另有帶 `t` 參數、跳到該秒數的連結 |
| 方法 | 每筆依據一個連結，指向那條軌跡被引用的步驟所在的起訖秒數 |
| 框架 | skill markdown 是檔案網址，文字檔只寫檔名，都不帶秒數與發布日；整份來源共用一個出處 |

文字檔不寫絕對路徑或相對於執行目錄的路徑：前者帶出家目錄與使用者名稱，後者在檔案位於執行目錄外時一樣會，且換個目錄跑就變；代價是不同目錄的同名檔分不出來，要靠審的人自己記得用了哪個檔。發布日讀影片頁的 `datePublished`，podcast 讀 feed 的 `pubDate`，讀不到時出處標「發布時間不明」，不填執行當下的時間。直播頁只有「3 天前」這類相對時間，週、月、年前換算出來的日期誤差太大，只拿來排發布先後、決定 `--count` 選哪幾集，不當發布日。

框架另帶「數字來源」：`citedSource` 是素材說數字引述誰，`unsourcedClaim` 是框架含具體數字或「歷史經驗」類說法、而素材沒講來源；判斷由模型做，不上網查證數字。模型把來源類型代碼（gov、academic、media、corporate、market_data、other，或代碼後接中文，例如「gov類政策文件」）填成引用來源時，程式清掉引用來源、改標出處不明；真名裡剛好含這些字（MediaTek、Corporate Finance Institute）照留。compile 在每條框架列「出處：」與「數字來源：」，出處不明的條數記在 `summary.json` 的 `unsourcedFrames`。

沒有 `sources` 的 merged draft 讀不進 compile，要重跑 distill 才能編譯；沒有方法與軌跡欄位的 merged draft 照樣能編譯，當成兩者都是空的。

## 缺口對照

`pnpm gap` 把 suanomics 一天的報告與當天的財經節目逐面向比對，只列兩種落差：節目分析了、報告沒提到（missing），以及兩邊講同一面向但方向相反（opposite）。解讀來源只用 YouTube 逐字稿，新聞網站與搜尋 API 的條款多半禁止轉載，不接。

| 段 | 做什麼 | 重試上限 | 並行 |
|---|---|---|---|
| report-aspects | 把講義全文拆成面向，每個面向帶報告說法與原文片段 | `REPORT_ASPECTS_MAX_ATTEMPTS` | 每個 run 一次 |
| compare | 報告面向對一支影片的逐字稿，列出落差，每條帶節目原話與秒數 | `COMPARE_MAX_ATTEMPTS` | 同時比對的影片數上限 `COMPARE_CONCURRENCY` |

出處由程式對照，不信模型：報告面向的原文片段要在講義全文裡找得到，節目原話要在模型給的秒數前 30 秒到後 90 秒的字幕裡找得到（都忽略空白）；方向相反的落差要對到存在的報告面向。對不上的項目丟掉，列在落差清單最後，讓讀的人知道清單不是模型輸出的全部。

## 合規

禁用語的檢查分四處，各擋不同的東西：

| 位置 | 做法 |
|---|---|
| distill 開頭 | 各規格檔的禁用語取聯集；聯集為空就丟錯，不在沒有合規清單的情況下跑 |
| 抽軌跡 | 軌跡的題目、每一步的「在做什麼」與「為什麼跳過來」是模型寫的文字，命中禁用語或「個股加方向詞」組合就整條丟掉 |
| 歸納方法 | 方法的名稱、描述與使用時機命中禁用語或「個股加方向詞」組合就整條丟掉 |
| compile | 帶禁用語或個股方向組合的框架與術語整條丟掉，丟掉的數量記在 `summary.json`；規格檔列為抽象評價贅詞的詞不當術語推薦。框架、用詞與方法項目的適用 agent 只列沒擋下它的 agent，每個 agent 都擋下的不出項目 |

軌跡的引句是講者原話，不做合規檢查，也不改寫：改了就對不回逐字稿。引句含禁用語的軌跡照常出項目，compile 在項目檔標出命中的禁用語，提醒審的人不能原樣搬進 prompt。紅線（redFlags）本身是「不得這樣寫」的規則，會引用禁用語，所以 compile 不過濾它。

含走向暗示的框架（預告價格轉折或後續路徑，例如「可能已有見頂風險」）不擋也不標記，照常進候選與項目。蒸餾的產物是給 suanomics 的 prompt 素材，不是給讀者的報告；暗示漲跌的結論句能不能寫進報告，屬於 suanomics 產報告那一層的合規範圍。規格檔仍帶 `### 走向暗示詞` 段時，解析器略過不讀，所以 suanomics 留不留這一段都不影響本工具。

## LLM 呼叫層

所有 LLM 呼叫都經 `src/llm.ts` 的兩個入口：`callStructured` 是 AI SDK 的 `generateText` 加 `Output.object`；`callTranscribe` 是 AI SDK 的 `transcribe`，語音轉文字固定用 Google 的 `gemini-3.5-transcribe`，不跟 `BAGUANOMICS_MODEL` 切換。`callStructured` 不綁定特定 provider：接哪一家、有哪些 model 可選只寫在這個檔，換 provider 不動呼叫端。選這一層的理由比照 suanomics 的 [LLM 呼叫層用 Vercel AI SDK、不用 agent 框架](https://github.com/FatJohn/suanomics/blob/main/docs/adr/0004-ai-sdk-no-agent-framework.md)。

花費控制有兩道，數字與環境變數見 [README 的〈花費控制〉](../../README.md#花費控制)：

| 道 | 時機 | 位置 |
|---|---|---|
| 開跑前的估算閘 | distill 與 gap 開頭，依來源與各段重試上限估最壞呼叫數與尖峰並行，超過門檻要 `--yes` | `src/cli/lib/prompt-research-distill-estimate.ts`、`src/cli/lib/llm-run-budget.ts` |
| 執行中的花費上限 | 每次呼叫送出前比對 process 內帳本的累計花費；語音轉文字的花費按音檔長度送出前就知道，連這一段一起算 | `src/llm.ts` |

帳本只存在單次執行的 process 內，結束時寫成 run 目錄的 `llm-usage.json`；跨次執行的累計量沒有機制會擋。model 只能選 `MODEL_PRICING` 有價格的，沒有價格就無法記帳，`resolveModel` 會丟錯。

## 不做的事

下列項目是刻意排除的範圍，實作碰到時先開 issue 或問維護者：

- 寫入 suanomics 的任何檔案，或自動把候選 prompt 併進 suanomics。
- 以 package 依賴的方式引用 suanomics 的程式。
- 對 frame-style 為 `none` 的 agent 產候選。
- agent 框架，以及繞過 `ai` 套件直接使用某一家的 LLM SDK。
