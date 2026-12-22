# 貢獻指南

讀者：要提交程式碼或文件的貢獻者（人與 AI coding agent）
型別：流程

一個改動從開分支到合併走五步：開 issue、開分支、小步 commit、開 PR 進 `main`、CI 綠燈後由維護者合併。程式碼規則見 [程式碼規則](docs/rules/coding.md)。

## 流程

1. 先有 issue；只改文件或只升級依賴的 PR 可以不開，理由寫在 PR 說明。改動範圍、驗收條件寫在 issue 裡；要換 Tech Stack 或碰設計依據〈不做的事〉的項目，先在 issue 討論。
2. 先 `git fetch`，再從 `origin/main` 開分支。
3. 小而頻繁地 commit，structural 與 behavioral 分開（見〈Commit〉）。
4. 本機跑〈檢查〉的指令，先排掉會讓 CI 紅的問題。
5. push 分支、開 PR 進 `main`，說明寫清楚改了什麼、怎麼驗的、關聯的 issue（有的話）。CI 的 `ci` 與 `gitleaks` 兩個 check 都綠，維護者 review 後合併，agent 不自行 merge。

## Commit

commit 分兩種，同一個 commit 只放一種：

| 種類 | 內容 | tag |
|---|---|---|
| structural | 不改行為的整理：改名、搬檔、抽函式、調整格式 | `[STRUCTURAL]` |
| behavioral | 改變程式行為：功能、修 bug、改設定值 | `[BEHAVIORAL]` |

兩者都要改時，先 commit structural、跑測試確認沒壞，再 commit behavioral。從 suanomics 或其他 repo 搬檔時，第一個 commit 原樣搬、標 `[STRUCTURAL]`，改寫放在之後的 commit。

commit message 用英文、Conventional Commits 格式，由 husky 的 commit-msg hook 跑 commitlint 檢查：

- type 限 `feat`、`fix`、`refactor`、`chore`、`docs`、`test`、`build`、`ci`。
- 標題上限 72 字元。
- 標題或內文要含 `[STRUCTURAL]` 或 `[BEHAVIORAL]`。

```text
refactor: extract caption quote window helpers [STRUCTURAL]

fix: drop trajectories whose quote is not in the transcript [BEHAVIORAL]
```

pre-commit hook 跑 gitleaks 擋金鑰，要先裝好 gitleaks（macOS：`brew install gitleaks`）。兩個 hook 擋下時修正內容再 commit，不用 `--no-verify`。

## 檢查

哪些改動要先寫測試、哪些可以先做再補，見 [程式碼規則的〈開發紀律〉](docs/rules/coding.md#開發紀律)。每個 PR 與 `main` 的 push 會跑兩個 check。`ci`（`.github/workflows/ci.yml`）跑下面四條、〈文件〉的兩條、zizmor、workflow 寫入權限與 emoji 檢查。`gitleaks`（`.github/workflows/security.yml`）掃整段 git history。`main` 的 ruleset 要求兩者通過才能合併，進 `main` 的 commit 要簽章。開 PR 前在本機先跑：

```bash
pnpm lint
pnpm type-check
pnpm test
pnpm knip
```

測試不呼叫真的 LLM，也不需要 API key。要花錢的只有不帶 `--dry-run` 的 `pnpm distill` 與 `pnpm gap`，規則見 [程式碼規則的〈LLM 與花費〉](docs/rules/coding.md#llm-與花費)。

改 `src/sources/yt-transcript/prompts.ts` 後 `pnpm test` 會因 baseline fixture 不符而失敗；確認是刻意的改動後重產 fixture，fixture 的 diff 與 prompt 改動放同一個 commit：

```bash
pnpm exec tsx scripts/regen-prompts-baseline.ts
```

## 文件

長存文件（README、本檔、`AGENTS.md`、`docs/**`）寫完跑：

```bash
python3 tools/agents-guideline/check_docs.py --repo .
```

最後一行要是 `RESULT PASS`。設定在根目錄 `.writing-principles.conf`，排除的檔與理由寫在該檔註解。

改了 [程式碼規則](docs/rules/coding.md) 的 `###` 標題後，重跑產生指令讓 `AGENTS.md` 的規則清單同步：

```bash
python3 tools/agents-guideline/rules_index.py --repo . --config docs/rules/agent-rules.conf
```

`tools/agents-guideline/` 的兩支腳本從 suanomics 原樣複製，要改先改 suanomics 那份再複製過來。

## 授權

本 repo 以 Apache-2.0 授權。新增 dependency 前確認它的授權與 Apache-2.0 相容。
