import type { DeepPipelinePromptVars } from '../../pipeline/prompt-vars.js'

function forbiddenList(vars: DeepPipelinePromptVars): string {
  return vars.forbiddenPhrases.map(p => `「${p}」`).join('、')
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
