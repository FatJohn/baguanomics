# 程式碼規則

讀者：在本 repo 寫程式碼、測試、prompt 與文件的 AI coding agent 與貢獻者
型別：規則

本頁是本 repo 程式碼規則的唯一來源，`AGENTS.md` 的規則清單從本頁的 `###` 標題產生；改規則只改本頁，再照〈規則清單怎麼維護〉重跑產生指令。已有工具機械擋下的規則不寫在本頁，清單在 `AGENTS.md` 的〈機械守門〉。

## 開發紀律

### 新增或修改 Zod schema、prompt builder、規格檔解析、合規過濾、合併去重、花費估算與上限或任何純函式時，先寫會紅的測試再寫實作（HIGH）

這幾類的錯誤不會在型別或 lint 層出現，只會變成帶禁用語的候選 prompt、解析錯的規格檔或超支的 run；先寫測試才能確定測試真的抓得到錯。測試要先跑一次看到紅，再寫實作看到綠。

### 改 `src/cli/` 的參數解析與入口接線時可以先做再補測試，但 PR 說明要附手動跑過的指令與輸出（MEDIUM）

入口接線的行為要真的從命令列跑才看得出來。能不花錢驗的用 `--dry-run`；手動跑過的證據放在 PR 說明，讓 reviewer 能重跑。

### 開 PR 前在本機跑 `pnpm lint`、`pnpm type-check`、`pnpm test`、`pnpm knip` 四條，全部以 0 結束，輸出摘要貼進 PR 說明（HIGH）

本 repo 沒有 CI，husky 只在 commit 時檢查 commit message 與金鑰；lint、型別與測試沒有人替你跑，PR 上的證據就是這四條的輸出。

### 同一個 commit 不同時含 structural 變更（改名、搬檔、抽函式等不改行為的整理）與 behavioral 變更（改行為）；兩者都要時先 commit structural、跑測試確認沒壞，再 commit behavioral（HIGH）

分開 commit，review 時才能把「沒改行為」的部分快速看過、把注意力留給行為變更；出問題時也能單獨 revert。commit message 的 `[STRUCTURAL]`／`[BEHAVIORAL]` tag 由 commitlint 強制，但 tag 與內容是否相符只能靠人判斷。

### 從 suanomics 或其他 repo 搬檔時，第一個 commit 原樣搬並標 `[STRUCTURAL]`，改寫放在之後的 commit；搬進 `src/` 的檔在檔頭註解寫出來源路徑（HIGH）

原樣搬的 commit 讓 reviewer 能對照搬來的內容與改寫的差異。兩個 repo 沒有 package 依賴，共用的程式只能複製；檔頭的來源路徑是日後回頭比對 suanomics 版本的唯一線索，`src/vendor/` 的檔都照這個寫法。`tools/agents-guideline/` 要與 suanomics 那份逐字相同，不加檔頭，來源寫在 `CONTRIBUTING.md` 的〈文件〉。

### 不用 `--no-verify` 或任何方式跳過 husky 的 pre-commit 與 commit-msg hook；hook 擋下時修正內容再 commit（CRITICAL）

pre-commit 跑 gitleaks 擋金鑰，commit-msg 跑 commitlint；跳過就等於讓金鑰或不合格式的 commit 進 repo。repo 是 public，金鑰進 history 就要整把換掉。

### 不更換 `AGENTS.md`〈Tech Stack〉表裡的選型，也不引入表外的同類替代品；要換先開 issue（HIGH）

選型比照 suanomics，兩邊一致才能互相搬程式、共用同一套 lint 與 commit 規則。表格見 `AGENTS.md`。

### 實作碰到設計依據〈不做的事〉列出的項目（寫入 suanomics、自動併入候選、依賴 suanomics 的 package、對 frame-style `none` 的 agent 產候選、agent 框架與繞過 `ai` 套件的 LLM SDK、接回 podcast-rss 來源）時，停下來開 issue 或問維護者（HIGH）

這些項目是刻意排除的範圍，不是漏做。清單見 [設計依據的〈不做的事〉](../architecture/design-basis.md#不做的事)。

### agent 不 merge PR，也不 push 到 `main`；PR 開進 `main`，由維護者合併（HIGH）

合併時機與方式由維護者決定。`main` 沒有 branch protection，直接 push 與 merge 按鈕都擋不住有權限的 agent，只能靠本條。

## 與 suanomics 的邊界

### 程式只寫 `--out` 指定的輸出目錄與 distill 的 run 目錄，不寫入 `--specs` 指向的目錄或 suanomics 的任何檔案（CRITICAL）

候選 prompt 要不要併進 suanomics 由人在項目總表上逐條決定；工具自己動到 suanomics 的檔就跳過了這一步。決策見 suanomics 的 [Prompt 研究工具拆成獨立 repo，介面是檔案](https://github.com/FatJohn/suanomics/blob/main/docs/adr/0008-split-prompt-research.md)。

### 合規檢查用的禁用語清單、抽象評價贅詞、agent 名稱與現行 prompt 只從 `--specs` 的規格檔讀，不在 `src/` 另寫一份清單；測試用的樣本放 `__fixtures__/`（HIGH）

這些內容的唯一來源在 suanomics，由它的測試從程式常數產生規格檔；本 repo 另存一份就會與 suanomics 的現行值漂移，候選 prompt 會帶著過期的合規清單。`src/sources/yt-transcript/prompts.ts` 的 consolidator prompt 內建一張「禁用詞→建議替代詞」對照，兩個 distiller 的 prompt 也舉「建議買／賣／持有」為例；它們是教模型怎麼改寫的範例，不是檢查用的清單，照留，但不拿來擴充成第二份清單。

### 規格檔格式要變時，先改 suanomics 的產生器與它的 `docs/prompt-specs/README.md`〈格式〉，再改 `src/spec/parse-spec.ts`；解析器認不出的結構丟錯，不猜（HIGH）

格式的權威在 suanomics。解析器對認不出的結構靜默放行，候選 prompt 就會少掉 prompt 全文或禁用語而沒有人發現。

## LLM 與花費

### 呼叫 LLM 只經 `src/llm.ts` 的 `callStructured`，不在別處直接呼叫 `ai` 套件的 `generateText`（HIGH）

`callStructured` 是記帳與花費上限的唯一位置，繞過它的呼叫不進 `llm-usage.json`，也不受 `BAGUANOMICS_MAX_USD` 限制。各家 SDK 與 `generateObject` 的 import 由 ESLint 擋下（見 `AGENTS.md`〈機械守門〉）；`generateText` 本身 ESLint 不擋，要靠本條。

### 新增 LLM 呼叫路徑（新 stage、新來源類型、多一層重試或並行）時，同步更新 `src/cli/lib/prompt-research-distill-estimate.ts`，讓 `--dry-run` 的呼叫數與尖峰並行涵蓋它（HIGH）

開跑前的閘門只看估算值；估算漏掉的呼叫不會觸發 500 次與尖峰 10 的門檻。重試上限與並行數從各 stage export 的常數取，不在估算裡另寫數字。

### 真跑 distill（不帶 `--dry-run`）前先跑一次 `--dry-run` 看估算；加 `--yes`、調高 `BAGUANOMICS_MAX_USD` 或把 `BAGUANOMICS_MODEL` 改成單價較高的 model 都要維護者當次同意（HIGH）

`--yes` 與花費上限是給人用的確認，agent 自己加上或調高就失去意義；`src/llm.ts` 的 `MODEL_PRICING` 裡不同 model 的單價差到 20 倍。

### 新增 `src/sources/default-sources.ts` 的預設來源或新的來源類型前，確認素材的授權或條款允許送進 LLM 與改寫，條款連結附在 PR 說明（HIGH）

素材全文會送進 LLM，蒸餾結果會進候選 prompt；條款不允許就不能用。

## 依賴與設定

### 新增 dependency 前確認授權與 Apache-2.0 相容（例如 AGPL 不相容）（MEDIUM）

本 repo 以 Apache-2.0 授權公開，不相容的依賴會讓整個專案無法照現行授權散布。

### 能用 Node 原生 API（`fetch`、`node:*` 模組）解決的，不引入第三方套件（LOW）

每多一個依賴就多一份授權、更新與供應鏈風險要顧，一人維護的專案負擔不起。

### 新增或改名環境變數時，同步更新根目錄 `.env.example` 與 README 的〈花費控制〉，`.env.example` 只寫 key 名不寫值（MEDIUM）

`.env.example` 是需要哪些變數的唯一清單；值放本機的 `.env`。

### eslint 的函式行數上限 80 行 warn 是刻意設定，不要改成 50 行或 error；寫函式時仍以 50 行為目標（LOW）

prompt builder 這類長 helper 合理地超過 50 行，設成 error 只會換來一堆 inline disable。

## 程式碼與文件風格

### 文件與註解用繁體中文（台灣用語），程式碼 identifier 用英文（LOW）

讀者是維護者本人與中文讀者；identifier 用英文與套件 API 一致。

### 註解寫為什麼這樣做，不重述程式在做什麼（LOW）

程式在做什麼看程式就知道；取捨、外部限制、踩過的坑只能寫在註解裡。

## 規則清單怎麼維護

改本頁的 `###` 標題後，在 repo 根目錄跑：

```bash
python3 tools/agents-guideline/rules_index.py --repo . --config docs/rules/agent-rules.conf
```

它把標題清單寫進 `AGENTS.md` 的生成區塊；加 `--check` 只檢查不寫檔，不同步時以 1 結束。標題要讓人只讀這一行就判斷得出適不適用：寫出觸發情境與做法，不寫「依某判準決定」。
