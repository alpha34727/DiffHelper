# DiffHelper — 血液學血球形態辨識與顯微圖譜系統

DiffHelper 是一個零編譯、純靜態的血液形態學（Hematology Morphology）刷題與圖譜系統，設計靈感來自 [GPAHelper](https://github.com/alpha34727/GPAHelper)，專為「顯微抹片實拍圖辨識、英文手打作答、防背圖旋轉縮放，以及手機／平板／桌機跨裝置刷題」打造。

## 主要功能

1. **三種學習與測驗模式**
   - **刷題練習（Practice）**：支援 `血球辨識`、`異常包涵體` 與 `臨床病例判讀`（如 AML / APL / CML / ALL / MM / MDS），題型篩選涵蓋細胞譜系、檢體別（PB / BM）與來源（實驗室實拍 / 課程投影片）。
   - **血球圖譜（Atlas）**：以瀑布卡片式瀏覽全庫血球並附上目標指示點，內建 **盲測遮蔽名稱模式（Blindfold Mode）** 及點擊展開的 **雙欄並排鑑別比較（Differential Compare）**。
   - **隨機跑台考（Spot Exam）**：自訂題數（10–40 題）、抽題範圍與限時倒數，考後產出各血球譜系得分與一鍵專攻錯題功能。

2. **防背圖顯微畫布引擎（Anti-Memorization Microscope Canvas）**
   - 針對每題影像施加隨機 `0–360°` 任意旋轉、水平／垂直翻轉，以及保持成熟紅血球（7–8 μm）相對比例尺的**等比例（Isotropic）縮放**（`1.0–1.32x`）。
   - 旋轉空白邊角自動填補該抹片邊緣血漿色（Wright-Giemsa outer smear tone），多細胞照片中的固定英文字母標記 `(A)–(E)` 已於離線前處理抹除並轉為不隨畫面旋轉的正立動態指示圈。
   - 完整支援電腦滑鼠拖曳／滾輪縮放，以及手機／平板雙指捏合縮放（Pinch-to-Zoom）與雙擊放大。

3. **英文打字拼寫批改引擎**
   - **標準跑台模式**：自動忽略大小寫、連字號／空白、重音符號與單複數差異，並接受課程講義同義詞（例如 `Codocyte` ↔ `Target cell`、`Normoblast` ↔ `NRBC`）。
   - **容許 1 字拼錯模式**（含安全護欄：避免 `myelocyte` 與 `monocyte` 等不同有效答案被誤判通過）。
   - 作答錯誤時呈現逐字元 LCS 差異比對、漸進式首字母提示（Hint）與五維度形態摘要卡。

4. **隱私雙軌架構 & GitHub Private Gist 雲端同步**
   - 原始教學照片與課程 PDF（`data/`、`slides/`、`題庫匯入檔/`、`banks/local.js`、`banks/*/`）預設皆列入 `.gitignore`，保護教學版權與檢體隱私。
   - 公開部署於 GitHub Pages 時，可透過單檔 `hematology-diff.json` 匯入（本機瀏覽器 IndexedDB 持久化儲存），並以個人 **GitHub Private Gist** 雙向合併作答紀錄與自訂題庫。

## 鍵盤快捷鍵（刷題與跑台模式）

- `Enter`：送出英文答案；已顯示解析時再按一次 `Enter` 前往下一題（已相容中文輸入法組字安全防護）
- `R`：重新隨機旋轉／翻轉／縮放目前顯微影像
- `H`：暫時隱藏／顯示細胞指示圈
- `0`：重設使用者縮放與平移視角（`1:1`）
- `←` / `→`：切換上一題／下一題

## 本機建置與驗證指令

若您在本機擁有 `data/` 實拍圖與 `slides/` 上課 PDF，可執行以下腳本重新打包與驗證題庫：

```bash
# 1. 解析實拍抹片、抹除多細胞 A–E 標記、抽取投影片無字圖並生成題庫與單檔匯入 JSON
python tools/build_hematology_bank.py

# 2. 驗證題庫圖片完整性、ID 唯一性、座標界線與殘留黑字檢查
python tools/verify_bank.py

# 3. 執行核心批改器與顯微畫布座標數學單元測試
node tools/test_grader_and_stage.js

# 4. (選用) 由本機 JS 題庫重新匯出單檔 JSON
node tools/export-banks.js
```
