# 琉璃旱海 Glass Drought

[![make.fun](https://make.fun/badge/best-open-world-game-20261224-0000.svg)](https://make.fun/competitions/best-open-world-game-20261224-0000)
[![rank](https://make.fun/badge/best-open-world-game-20261224-0000/chen91789178/glass-drought-liuli-hanhai/rank.svg)](https://make.fun/competitions/best-open-world-game-20261224-0000)
[![reward](https://make.fun/badge/best-open-world-game-20261224-0000/chen91789178/glass-drought-liuli-hanhai/reward.svg)](https://make.fun/competitions/best-open-world-game-20261224-0000)

Entered in [Make the best open world game](https://make.fun/competitions/best-open-world-game-20261224-0000) on [make.fun](https://make.fun).

駕駛帆馱車穿越玻璃旱谷，把雨種送到枯白的瓮地，瓮地當場返出釉色。
五座瓮連成一條發光河網；有限世界可離路亂走，不做無限地形。

Drive a sail-cart across a glass canyon. Pick a rain seed at a crystal
cluster, deliver it to the bone-white urn basin, and watch the basin return
to glaze — plants, glass reeds and a ring of light. Five urns, one river.

## 玩法 How to play

- **W A S D** 駕駛帆馱車，滑鼠拖曳看四周
- **F** 上下車：下車步行走進晶簇
- **E** 取雨種（下車步行）/ 把雨種送進瓮心
- **R** 结算後重新開始
- 順序：青瓮 → 赤峽 → 琥珀瓮 → 紫晶埠 → 月白瓮。青瓮醒後玻璃峽口沉下，前路才開。

## 技術

- 手寫 WebGL2，零外部庫、零網絡請求；必須經本地 HTTP 服務開啟（ES module 在 `file://` 下會被瀏覽器 CORS 攔截成空白頁）
- 有限高度圖峽谷（約 2 km）+ 樣條發光河床 + 菲涅爾琉璃崖壁
- Canvas 小地圖（Atlas）與任務牌；WebAudio 合成音效，無音頻文件
- 固定種子 20261224，確定性世界；Storyboard 固定機位 `?shot=1..4`

本機遊玩：在 entry 目錄執行 `node serve.ts`，再打開 http://localhost:8080（不要直接雙擊 `game/index.html`，`file://` 會被 CORS 攔截）

## 致謝

概念原案：Grok（xAI）
