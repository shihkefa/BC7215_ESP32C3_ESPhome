# AFR01-JS 硬體與製造

本資料夾對應 **Gen2 單 USB-C 一體板，硬體修訂 JLC-1.0-0.3**，接線已比對 v2.2.29 韌體。PCB 上的 `BC7215 GEN2 / 12G` 絲印與 KiCad 工程檔名沿用原設計，方便對照手上的板子。

> **鋼網請使用 [Stencil-Top-No-U7.gtp](SMT/Stencil-Top-No-U7.gtp) 作為唯一頂層錫膏檔。** 裸板 Gerber 壓縮檔裡的原始 `F_Paste.gtp` 仍含 U7 的 35 個開口。米家模組由使用者自行焊接，請以新檔取代原始頂層，兩份不要疊加。底層沿用壓縮檔內的 `esp32_bc7215_v2-B_Paste.gbp`。

| 用途 | 檔案 |
| --- | --- |
| 看圖與查腳位 | [原理圖 PDF](schematic.pdf) · [板內接線圖 SVG](wiring.svg) · [正面裝配圖](SMT/top-assembly.svg) · [背面裝配圖](SMT/bottom-assembly.svg) |
| 編輯電路 | [KiCad 10 專案](KiCad/esp32_bc7215_v2.kicad_pro) · [原理圖](KiCad/esp32_bc7215_v2.kicad_sch) · [PCB](KiCad/esp32_bc7215_v2.kicad_pcb) |
| 全板備料 | [BOM 試算表](BOM.xlsx) · [BOM 純文字](BOM.csv)，每片共 72 顆，包含 5 顆自焊件，另列用量為零的位置 |
| 裸板製造 | [單片 Gerber 與鑽孔](PCB/BC7215-Gen2-Gerber-Drill.zip) · [IPC-D-356 電測檔](PCB/electrical-test.d356) |
| 工廠貼片 | [SMT BOM](SMT/SMT_BOM.xlsx) · [CPL 座標](SMT/SMT_CPL.xlsx) · [自焊 U7 專用頂層鋼網](SMT/Stencil-Top-No-U7.gtp) |

請保留整個 [KiCad 資料夾](KiCad/) 的目錄結構，安裝 KiCad 標準元件庫後開啟工程。重新匯出錫膏層時，請再次排除 U7。隨附頂層鋼網僅移除 U7 區塊，35 個座標已與頂層銅箔的 U7 腳 1～35 逐一核對。

## 裝配分工

| 位號 | 怎麼處理 |
| --- | --- |
| 工廠 SMT | 每片 30 組料、67 顆，正面 63 顆，背面 4 顆。貼片用料與座標以 SMT BOM、CPL 為準。 |
| U3、U13 | 分別為 BC7215A 裸晶片（SOIC-8）與 PCA9554PWR（TSSOP-16，非 A 版），均列入 67 顆。板廠缺料時才改為客供或自行補焊。若改自焊，須同步調整 BOM、CPL 及鋼網。 |
| U7 | 米家 MHCB12G-B（12G）自行備料、焊接。板廠保留焊盤，免採購、印膏、貼裝及補焊。 |
| U2、U9、U10、U11 | 四顆 TSOP38438 插件自行焊接，四顆全裝，接收面各朝一個斜角。 |
| J1 | USB-C 訊號腳貼片，四個屏蔽殼固定腳需穿孔焊接，先確認板廠是否承接。 |
| D9、D10、LED1、LED2、R3、R5、R12、R13 | 本版留空，免補件。 |
| JP1、JP2 | PCB 預設導通，無需跳線帽或額外加錫。 |

## 製板與首件

- FR-4 雙層，1.6 mm，雙面各 1 oz 銅，霧黑阻焊、白色絲印、沉金、過孔蓋油。最大板框 55 × 65 mm，保留天線缺口、隔熱槽與固定孔。內槽最小寬度 1.0 mm，銅至外框與內槽最小 0.30 mm。金屬化孔 PTH 與非金屬化孔 NPTH 分開加工。
- CPL 是單片座標，單位 mm。拼板需由板廠轉換位置及旋轉角度，確認正反面及 D3～D6 側射發射頭的極性和朝向。U6 SHT40 感測孔保持開放，避開洗板液、塗層及膠。
- 背面 R4、R6、R7、R8 採 20 Ω、1 W、2512。此為打樣值，紅外線發射峰值電流可能超出元件額定，量產前應實測並依規格確認。
- 既有 KiCad 10.0.6 檢查紀錄顯示 ERC、DRC 均為零錯誤，未連線及原理圖差異均為零。仍有 6 項絲印邊距及 1 項 D4 封裝庫差異警告，需在工程稿確認。

## 板內接線

![AFR01-JS 一體板接線圖](wiring.svg)

硬體衍生自 [Tim 的 universal_ac_controller](https://github.com/timj-code/universal_ac_controller/tree/0da2b16bbf9845fa15c8a90b172876ec0e3efa4f)。保留[原作 MIT 授權及版權聲明](LICENSE-upstream.txt)。
