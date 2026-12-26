# BC7215 Gen2 單 USB-C 一體板

硬體修訂版 JLC-1.0-0.3（2026-12-11）。搭配本專案的 [Gen2 韌體與使用說明](../../README.md)。硬體及韌體各自編號。

**[下載 PCB 與 SMT 打樣包](https://github.com/shihkefa/BC7215_ESP32C3_ESPhome/raw/refs/heads/main/hardware/Gen2/Gen2-PCB-SMT.zip)**　包含製板檔、貼片用料與座標、裝配圖、原理圖 PDF、加工說明及 SHA-256 校驗清單。詢價可提供整包。若板廠只收 Gerber，請先解壓縮，選取下面列出的製板 ZIP。

| 用途 | 檔案 |
| --- | --- |
| 編輯設計 | [KiCad 專案與本地元件庫](KiCad/) · [電路圖](KiCad/esp32_bc7215_v2.kicad_sch) · [PCB 佈局](KiCad/esp32_bc7215_v2.kicad_pcb) |
| 看圖 | [原理圖 PDF](schematic.pdf) · [正面裝配圖](SMT/top-assembly.svg) · [背面裝配圖](SMT/bottom-assembly.svg) |
| 製板 | [Gerber 與鑽孔 ZIP](PCB/BC7215-Gen2-Gerber-Drill.zip) · [IPC-D-356 電測檔](PCB/electrical-test.d356) |
| 雙面貼片 | [BOM 零件表](SMT/SMT_BOM.xlsx) · [CPL 貼片座標](SMT/SMT_CPL.xlsx) |
| 全板備料 | [Excel](BOM.xlsx) · [CSV](BOM.csv) · [四顆插件接收頭座標](PCB/through-hole-placement-mm.csv) |
| 列印外殼 | [AirLED 裝配說明](Case/README.md) · [底殼、上蓋與 USB-C 框 3MF](Case/Gen2-A-AirLED.3mf) · [OpenSCAD](Case/OpenSCAD/) |
| 列印支架 | [單關節支架說明](Stand/README.md) · [全套五件 3MF](Stand/02_Complete_5pcs.3mf) · [標準緊配托盤](Stand/01_Grip_Tray.3mf) · [OpenSCAD](Stand/Source/grip_stand.scad) |

編輯時請下載[完整專案](https://github.com/shihkefa/BC7215_ESP32C3_ESPhome/archive/refs/heads/main.zip)，解壓後以 KiCad 10 開啟 `hardware/Gen2/KiCad/esp32_bc7215_v2.kicad_pro`，保留同層的元件庫、封裝庫及設定表。請安裝 KiCad 標準庫。部分外部 3D 模型需另行安裝。

## 貼裝與自焊分工

**每片共裝 72 個位號，其中工廠貼裝 67 個，另有 5 個需自行焊接。** 全板 BOM 供自行備料，含手焊件及用量為 0 的預留位置。送廠貼片請使用 `SMT/` 內的兩份表格，核對已確認的工程稿。U7 和四顆接收頭均已從貼片表及座標排除。

全板 BOM 的按鍵與燈號名稱沿用硬體設計標示。實際操作請看[當前韌體說明](../../README.md)。

| 作業 | 位號或數量 | 說明 |
| --- | --- | --- |
| 工廠雙面貼片 | 每片 67 個位號 | 正面 63、背面 4，共 30 組物料。工廠以 SMT_BOM.xlsx 和 SMT_CPL.xlsx 為準。 |
| 自行焊接 | U7 | 今閃小超人拆機的米家 12G 模組 MHCB12G-B。工廠保留焊盤，免採購、免上錫膏、免貼裝及補焊。製作鋼網時請確認 U7 不開口。 |
| 自行焊接 | U2、U9、U10、U11 | 四顆 TSOP38438 插件接收頭，由使用者備料及安裝，接收面分別朝向四角。 |
| 本版不裝 | D9、D10、LED1、LED2、R3、R5、R12、R13 | 保留空焊盤，無需補件。 |
| 預設導通 | JP1、JP2 | 板上銅箔已連通，無須另裝跳線帽或加錫短接。 |
| 確認供料 | U3、U13 | BC7215A（SOIC-8）與 PCA9554PWR（TSSOP-16）已列入 67 個位號。若缺料，先確認客供或自行補焊，並同步調整貼片表及座標。 |
| 另核對補焊 | J1 | USB-C 訊號腳為貼片，四個屏蔽殼固定腳為穿孔，需與板廠確認是否包含補焊。 |

## 製板與貼片

- FR-4 雙層，板厚 1.6 mm，兩面各 1 oz 銅，霧黑阻焊、白色絲印、沉金、過孔蓋油。單片最大外形約 55 × 65 mm。12G 天線會伸出板邊，裝殼時須留空間。
- 最小內槽寬 1.0 mm，銅至外框及內槽至少 0.30 mm。保留天線缺口、隔熱槽與四個固定孔。金屬化孔及非金屬化孔分別使用 PTH、NPTH 鑽孔檔。
- 座標為單片 KiCad 原點，單位 mm，Y 座標可為負值。若拼板，請依工程稿轉換每一片的位置和角度，核對正反面、極性及數量後再生產。背面裝配圖從板底看。
- D3～D6 為 940 nm 側射紅外線發射頭，確認極性及四角朝向。背面 R4、R6、R7、R8 為 20 Ω、1 W、2512。此為打樣值，峰值電流可能超出發射頭額定值，量產前須量測並依元件規格確認。
- U6 為 SHT40。採免清洗製程，感測孔避開洗板液、塗覆、膠與分板粉塵，組裝時保持通風。拼板連接點應避開天線、感測孔和紅外線元件。

## 外殼與支架

![AirLED 上蓋、底殼與風道](Case/AirLED-Views.png)

AirLED 的 SHT40 進氣口在 LED 側面，底殼與上蓋必須成對列印。建議先試裝一組，準備四片 26 × 10.7 × 0.95 mm 紅外線透光片。上蓋與底殼成對使用。鎖螺絲前，請確認兩顆按鍵能回彈，並逐角測試紅外線接收。支架使用列印的轉軸與旋鈕，第一次組裝選五件組，已有相容底座的使用者可以單獨列印托盤。外殼和支架的列印檔另附於上表連結，PCB 打樣包只含電路板相關資料。

## 工程檢查

本次硬體修訂保留 KiCad 10.0.6 的[原理圖 ERC 報告](checks/ERC.rpt)與 [PCB DRC 報告](checks/board-drc.json)。兩者均為 0 錯誤，未連線 0 項，原理圖與 PCB 不一致 0 項。DRC 保留 7 項警告，其中 6 項為 U1、U3、C3 絲印靠近板邊或開槽，另 1 項為 D4 封裝與庫圖形差異。請在板廠工程稿確認絲印與 D4 方向。首件仍需確認供電、USB、紅外線收發與溫濕度讀值。

## 硬體來源

本設計改自 [Tim 的 universal_ac_controller](https://github.com/timj-code/universal_ac_controller/tree/0da2b16bbf9845fa15c8a90b172876ec0e3efa4f)，保留[原作 MIT 授權與版權聲明](LICENSE-upstream.txt)。米家 12G 模組的韌體和身分資料未隨附。
