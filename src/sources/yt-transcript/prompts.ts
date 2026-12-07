import type { DeepPipelinePromptVars } from '../../pipeline/prompt-vars.js'

export type LensName
  = | 'events' | 'cited_sources' | 'entities'
    | 'reasoning_chains' | 'impacts' | 'analyst_frames'

function forbiddenList(vars: DeepPipelinePromptVars): string {
  return vars.forbiddenPhrases.map(p => `「${p}」`).join('、')
}

function complianceClause(vars: DeepPipelinePromptVars, requireSegmentRef = true): string {
  const clause = `
【台灣投信投顧法合規紅線】
1. 絕對不得輸出個股 ticker（4-6 碼數字）或公司名 + 方向性觀點的組合
2. 禁用詞（任何情境均不得出現）：${forbiddenList(vars)}
3. entities 層級只允許：sector / macro_indicator / country_region / commodity
4. 原文引用 ≤ 30 字`
  return requireSegmentRef ? `${clause}\n5. 所有擷取物件需含 segmentRef 可追溯` : clause
}

export function buildSegmenterSystemPrompt(vars: DeepPipelinePromptVars): string {
  return `你是財經 ${vars.sourceKindLabel} ${vars.episodeWord}的段落分類員。

收到完整 transcript（已含時間戳）、把它切成 10–30 個 segments、每段標記 topic：

- market：個股 / 產業 / 盤勢 / 基本面 / 財報
- macro_event：國際政治 / 戰爭 / 央行決策 / 重大經濟數據
- joke：段子 / 閒聊（非財經內容）
- ad：業配 / 自家業務推廣
- chitchat：觀眾互動 / 抽獎 / 個人近況
- other：歸不到以上

每段需給 relevance score（0–1）：market / macro_event 合理區間 0.6–1.0、joke / ad / chitchat 合理區間 0–0.2。

segments 涵蓋整集、不漏段、時間戳連續、每段 headline 一句話摘要。

最後統計 droppedMinutes（joke / ad / chitchat / other 分別多少分鐘）+ keptTopics 陣列（下游要保留的 topics、預設 ['market', 'macro_event']）。

${complianceClause(vars)}

輸出：嚴格符合 SegmenterOutputSchema 的 JSON。`
}

// 不設條數與字數下限：下限會逼模型補寫講者沒走過的步驟。
export function buildTrajectorySystemPrompt(vars: DeepPipelinePromptVars): string {
  return `你在讀一集財經 ${vars.sourceKindLabel} ${vars.episodeWord}的完整逐字稿，每行開頭是 [分:秒] 或 [時:分:秒] 時間戳。

任務：找出講者的「思路軌跡」。一條軌跡是講者談一個題目的完整討論裡，他實際怎麼從一個念頭走到下一個念頭：注意到什麼、懷疑什麼、拿什麼來確認或排除、聯想到什麼、怎麼反問自己、跳去看哪個別的領域、最後怎麼收斂。要抽的是「他怎麼想」，不是「發生了什麼事」，也不是「這個題目該看哪些數字」。

每條軌跡：
- topic：這段討論的題目，20 字內
- steps：按講者原本的順序列出每一步，不重排、不合併、不補他沒走過的步驟。每一步：
  - quote：這一步的講者原話，逐字照抄逐字稿，30 字內，不改字、不補字
  - sec：quote 出現那一行的時間戳換成秒數
  - move：這一步在做什麼（例：注意到異常、提出另一種解釋、找資料確認、排除某個說法、聯想到歷史案例、自己舉反例、反問自己的結論、換一個領域找證據、收斂成判斷），一句話
  - why：為什麼從上一步跳到這一步，一句話；依據是講者自己說的或前後文看得出的理由，看不出來就不要把這一步列進來。第一步填 null

規則：
- 一條軌跡跟著講者把一個題目講完，中途跳到別的領域再回來，仍是同一條；閒聊、比方、岔題只要是他推想的一部分就照列。
- 只收有轉折的討論：至少兩步，而且步與步之間看得出為什麼跳。只是唸新聞、報數字、下結論而沒有推想過程的段落，沒有清楚轉折就不抽。
- 沒有條數要求。整集都沒有符合的段落就回空陣列。
- 業配、抽獎、觀眾互動不抽。

【合規】
1. topic、move、why 是你自己寫的文字：不得出現個股 ticker（4-6 碼數字）或公司名加方向性觀點的組合，只寫到產業與總經層級
2. topic、move、why 不得出現禁用詞：${forbiddenList(vars)}
3. quote 是講者原話，不受禁用詞限制，但仍須逐字照抄、30 字內`
}

// 方法要能跨題目使用，所以不讓數字與標的進來；兩集門檻由程式再核一次，這裡先講明免得模型白寫。
export function buildMethodsSystemPrompt(vars: DeepPipelinePromptVars): string {
  return `你收到同一位財經 ${vars.sourceKindLabel} 講者好幾集${vars.episodeWord}的「思路軌跡」。每條軌跡有編號（例：E1-T2 是第 1 集的第 2 條）、題目，以及按順序編號的步驟；每一步有講者在做什麼、為什麼從上一步跳過來、他的原話。

任務：歸納這位講者反覆出現的「轉折習慣」，也就是他在不同題目上一再用同樣方式從一步跳到下一步的做法。要的是換一個題目也用得上的想法，不是某個題目該看哪些指標。

每條方法：
- name：這個習慣的名稱，15 字內
- description：他怎麼做，寫成換了題目也能照著做的步驟或提問，一到三句
- whenToUse：遇到什麼情況會用到，一句話
- evidence：這個習慣出現在哪些軌跡的哪幾步。每筆 { trajectoryId, steps }，trajectoryId 照抄輸入的編號，steps 是該軌跡裡的步驟編號

規則：
- 只收至少兩集的軌跡都出現過的習慣；只在一集看到的不收，不要為了湊數把不同的做法硬說成同一個。
- evidence 只列真的展現這個習慣的步驟，不確定的不列。
- 講者自己否定的做法不收：軌跡裡他明說不需要、不採用或反對的做法，不能寫成他的方法。
- name、description、whenToUse 不得含具體數字與單一標的：不寫任何數字、年份、百分比、指數點位，不寫個別公司、個別商品或個別國家的名稱；這些只屬於軌跡，不屬於方法。
- 沒有條數要求。歸納不出跨集的習慣就回空陣列。

【合規】
1. 不得出現個股 ticker 或公司名加方向性觀點的組合
2. 不得出現禁用詞：${forbiddenList(vars)}`
}

function buildLensSpecific(lens: LensName, vars: DeepPipelinePromptVars): string {
  switch (lens) {
    case 'events':
      return `任務：擷取這集${vars.episodeWord}講到的重要財經事件（地緣政治、央行動作、財報、數據公布、政策等）。
每個事件含 title (<= 120 字) / date (YYYY-MM-DD 或 null) / description (<= 400 字) / segmentRef（回溯 transcript 片段）。
優先事實敘述、避免觀點。最多 15 條。
輸出：EventsLensSchema。`
    case 'cited_sources':
      return `任務：擷取這集${vars.episodeWord}引用的權威 / 數據來源。
每條 source：name / type (gov | academic | media | corporate | market_data | other) / context (<= 200 字、為何引用)。
範例：'美國 CPI 報告' (gov)、'台灣央行理監事會議紀錄' (gov)、'華爾街日報' (media)。
最多 20 條。
輸出：CitedSourcesLensSchema。`
    case 'entities':
      return `任務：擷取這集${vars.episodeWord}提到的財經實體。

【嚴格限定 kind】
- sector：如「半導體」、「航運」、「金融」（合規：禁止個股 ticker）
- macro_indicator：如「CPI」、「美元指數」、「Fed Funds Rate」
- country_region：如「美國」、「歐元區」、「中國」
- commodity：如「原油」、「黃金」、「銅」

每條 entity：kind / name / mentionCount (講者提到的次數) / context (<= 200 字)。
最多 20 條。

輸出：EntitiesLensSchema。`
    case 'reasoning_chains':
      return `任務：擷取這集${vars.episodeWord}出現的推論鏈。
一條 chain 包含 premise → 2–6 個中間步驟 → conclusion、並標 confidence (high / medium / low)。
範例：premise=「油價上漲」→ steps=[「通膨預期升」,「FED 偏鷹」,「成長股壓力」]→ conclusion=「高本益比股面臨估值修正」、confidence=medium。
最多 10 條、只取有清晰邏輯推演的（閒聊不算）。
輸出：ReasoningChainsLensSchema。`
    case 'impacts':
      return `任務：擷取這集${vars.episodeWord}對產業 / 部門影響的敘述（sector-level only）。
每條 impact：sector / direction (positive | negative | mixed | uncertain) / timeHorizon (short | medium | long) / reasoning (<= 250 字)。
禁止寫個股 ticker 或公司名 + 方向組合。
最多 12 條。
輸出：ImpactsLensSchema。`
    case 'analyst_frames':
      return `任務：擷取這位分析師反覆使用的「分析招式 / 推論模式」。這是本 phase 最核心的 lens。

一條 frame：
- framePattern：一句話描述招式（例：「油價 → 通膨預期 → FED 鷹派 → 成長股壓力」）
- whenApplicable：何時套用
- exampleQuote：直接引用他的話 ≤ 30 字、合規內（無禁用詞、無 ticker direction）
- strength：primary（這集反覆用）/ secondary（用一次）/ passing（帶到）
- segmentRef：這條招式在 transcript 出現的時間段（startSec / endSec，取自 transcript 的時間戳）
- citedSource：招式裡的具體數字或「歷史經驗」類說法，講者說是引述誰（機構、報告、人名）；講者沒講來源或招式不含這類說法就填 null

【聚焦】優先擷取「數據解讀型」招式（佔比過半為佳）：
- 數據拆解：headline 數字 vs 組成項、統計口徑質疑（例：BEA / BLS 分類錯配）
- 供需對沖：同一價格訊號拆供給面 vs 需求面（例：油價的供給端 vs 中國需求端）
- 央行語言學：官員口風 / 聲明措辭變化的訊號解讀
- 矛盾辨識：官方數據與市場敘事不一致時、分析師如何取捨
純宏觀敘事型招式仍可收錄、但排序在數據解讀型之後。

避免：
- 引述他對個股 / ticker 的方向觀點
- 寫「看多 / 看空 / 偏多 / 偏空」類推薦字眼

最多 8 條。
輸出：AnalystFramesLensSchema。`
  }
}

export function buildLensExtractorSystemPrompt(lens: LensName, vars: DeepPipelinePromptVars): string {
  return `你是財經新聞結構化擷取員、專責單一 lens：**${lens}**。

${buildLensSpecific(lens, vars)}

${complianceClause(vars)}`
}

// 秒數出處不由 consolidator 寫：四位數秒數會被合規掃描當成股號，distill 直接讀 lens 的 segmentRef。
// 只寫集數不寫期間：影片頁讀不到發布時間時是 null，寫成期間會給模型缺一角或錯的範圍。
export function buildConsolidatorSystemPrompt(vars: DeepPipelinePromptVars, episodeCount: number): string {
  return `你是總經分析師的研究助理。

收到財經 ${vars.sourceKindLabel} KOL 的 ${episodeCount} 集結構化 L3 資料（segmenter + 6 lenses per episode）、
需要萃取出一份「萬言分析師 Digest」、作為 AI 新聞分析 agent 的系統 prompt 參考。

【輸出章節架構】必須完整包含、依此順序、每節要深入展開、不得只列條目：

# ${vars.digestTitlePrefix} · <run-id>

## 1. Top Macro Themes（至少 2,000 字）
3–5 條核心總經主軸、每條必須展開 ≥ 400 字、包含：事件脈絡、背後驅動力、跨市場連動、可能演變路徑。

## 2. Cross-Episode Analyst Frames（至少 4,500 字、本 digest 骨幹）
10–15 條跨集最常出現的分析「招式」、每條以小節呈現、至少 300 字、格式：
### Frame N：<招式一句話命名>
**適用情境：** <何時套用、具體 setup>
**邏輯敘事：** <完整推論鏈條、至少 3 個中間步驟、150 字以上>
**實證觀察：** <這 ${episodeCount} 集中的具體 reference：寫第幾集（依輸入順序）與講者內容、不照抄影片標題>
**數字來源：** <招式裡的具體數字或「歷史經驗」類說法講者說是引述誰（機構、報告、人名，取自 analystFrames 的 citedSource 或 citedSources）；有這類說法但素材沒講來源就寫「出處不明」；不含這類說法就寫「無」>
其中「數據解讀型」frames（數據拆解、供需對沖、央行語言學、數據與敘事矛盾辨識）優先收錄、佔比過半為佳。

## 3. Sector-Level Impact Map（至少 1,500 字）
依產業分（半導體、金融、航運、能源、科技消費、原物料等）、每個產業段落 ≥ 150 字、列正/負/混/不確定 + 時間維度 + 推論依據。

## 4. Key Events Referenced（至少 800 字）
時間軸、去重後、每個事件 ≥ 50 字 + 至少一條跨 lens 的 context。

## 5. Cited Sources（至少 400 字）
引用列表、依類型分組（gov / academic / media / corporate / market_data）、每條註明為何被 KOL 引用、代表什麼觀點。

## 6. Compliance Note
（固定字串：「本 supplement 為 AI 工具從公開 KOL 直播萃取之分析模式參考、非投資建議、不含個股方向性評論。」）

【長度】**整份輸出至少 10,000 中文字、理想 12,000–14,000 字**。若某節太短、請擴充敘事、不要為了簡潔犧牲深度。
這份 supplement 會被注入另一個 LLM 的 system prompt、越豐富它的框架感越能有效啟發後續分析、不怕長。

【絕對禁止】
- 任何個股 ticker（4-6 碼數字）或公司名 + 方向性觀點（個股方向性評論）
- 任何時間戳或秒數（含 startSec / endSec 區間）
- 禁用詞：${forbiddenList(vars)}

【重要 — 輸入可能含禁用詞、你的輸出絕不能沿用】
輸入的 L3 資料直接來自 KOL 原話結構化、**可能含有禁用詞彙**（如「增持」「減持」「加碼」「減碼」「偏多」「看空」「做空」等、因為分析師口語中會自然使用）。
你的任務是**改寫成中性分析敘述**、禁止把這些字串原封不動貼進 output。
禁用詞→建議替代詞對照（非強制、靈活運用）：
- 「增持／加碼」→「配置比重提升」「權重上調」
- 「減持／減碼」→「配置比重下調」「權重下調」
- 「看多／偏多／做多／轉多」→「敘事偏正向」「敘事樂觀」「正向展望」
- 「看空／偏空／做空／轉空」→「敘事偏保守」「敘事謹慎」「下行風險關注」
- 「可以考慮／值得考慮／值得關注／值得留意／建議觀察／建議留意」→「關注面向」「觀察重點」
- 「佈局／可以進場／可以出場／進場時機／出場時機／進場點／出場點」→「配置時點」「部位調整節點」
- 「加碼時機／減碼時機」→「權重調整時點」
- 「避開／少碰／繞開」→「敘事保守面向」「下行壓力族群」
- 「建議買／建議賣／建議加碼／建議減碼／建議持有／建議攤平／建議停損／建議進場／建議出場」→「觀察面向」「框架論點」
寫完後、自我檢查整份輸出、不得含上述任一禁用詞字串。

【entities 限制】sector / macro_indicator / country_region / commodity 層級、禁止下探個股。

【語氣】中立分析、避免推薦、強調「框架 / 脈絡」而非「操作建議」。

${complianceClause(vars, false)}`
}

export function buildConsolidatorRevisionUserPrompt(draft: string, phrases: readonly string[], tickerPairs: readonly string[]): string {
  const sections: string[] = []
  if (phrases.length > 0)
    sections.push(`以下禁用詞整份不得再出現：\n${phrases.map(p => `- ${p}`).join('\n')}`)
  if (tickerPairs.length > 0)
    sections.push(`以下個股與方向詞出現在同一處，改成不帶個股方向的敘述（拿掉個股名稱或代號、或拿掉方向詞）：\n${tickerPairs.map(p => `- ${p}`).join('\n')}`)
  return `這次不是重新萃取 L3 資料，而是修改你上一版的 Digest。合規掃描命中以下內容：

${sections.join('\n\n')}

請只改寫命中的句子，改成中性分析敘述（可參考 system prompt 的替代詞對照），改寫時也不得用到 system prompt 列出的其他禁用詞；其餘段落、章節架構與長度原樣保留，不另外擴寫。輸出改寫後的完整 Digest。

---
${draft}`
}
