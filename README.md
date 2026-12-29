# AFR01-JS

**通用型智慧遙控器**　·　Gen2 單 USB-C 一體板　·　韌體 **v2.2.29**

用原廠紅外線遙控器配對，即可從手機控制冷氣。主機收到並辨識原廠遙控器的指令後，也會把最近一次設定同步到米家。紅外線無法讀回冷氣的實際運轉狀態，請確保角窗沒有被遮住。

**[一次下載全部資料（完整離線包 ZIP，約 124 MB）](https://github.com/shihkefa/AFR01-JS/releases/download/v2.2.29/AFR01-JS-v2.2.29.zip)**

內含 PCB、BOM、SMT 打樣包、原理圖、接線圖、外殼與支架、韌體、原始碼、使用說明書及繁簡兩版教學影片。解壓縮後，開啟 `AFR01-JS/README.md` 查看操作說明，或到 `videos/` 播放教學影片。

[分項下載](https://github.com/shihkefa/AFR01-JS/releases/latest) · [圖文說明書](docs/AFR01-JS-zh-TW.pdf) · [繁簡教學影片和字幕](videos/) · [下載原始檔（不含影片）](https://github.com/shihkefa/AFR01-JS/archive/refs/heads/main.zip)

![AFR01-JS 的指示燈、單槽鍵、雙槽鍵、紅外線角窗與 USB-C 插座](docs/controls.png)

## 第一次使用

1. **擺放和供電**　讓主機角窗朝向冷氣，四角保持通暢。放開兩顆按鍵，接上 USB-C 5 V 電源，左側白燈亮起。
2. **配對原廠遙控器**　把遙控器調到冷房 25°C。快速連按單槽鍵 SW1 十下，等右燈紅綠交替閃爍，再對準主機一角短按一次風速鍵。右燈恆綠後，試著調溫，確認冷氣有反應。
3. **選擇平台**　下列三個平台可以分別設定。只用米家時，主機無須另配 Wi-Fi。

| 平台 | 準備與操作 |
| --- | --- |
| Matter／Apple 家庭 | 將主機連上家中 Wi-Fi，在控制頁開啟 Matter。用 iPhone「家庭」加入配件，掃描主機提供的配對碼或輸入手動碼。影片以 HomePod mini 作為家庭中樞。 |
| 米家 | 手機開啟藍牙，靠近主機，在米家新增「今閃空調控制器」。未綁定時，配網逾時會自動重開。外出控制需有已連網、能涵蓋主機的米家藍牙 Mesh 網關。 |
| Home Assistant | HA 主機與遙控器連到同一個區域網路。在「設定 → 裝置與服務」新增已探索到的 ESPHome 裝置。 |

**設定 Wi-Fi**　首次開機尚無網路設定時，主機會開放熱點 15 分鐘。連上 `bc7215-gen2-xxxxxx`（預設密碼 `12345678`），開啟 [http://192.168.4.1/wifi](http://192.168.4.1/wifi)，選擇家中的 2.4 GHz 網路並儲存。手機連回家中 Wi-Fi 後，從路由器查詢主機 IP，以 HTTP 開啟控制頁。

| 按鍵 | 快速連按 3 下 | 快速連按 10 下 | 長按 10 秒 |
| --- | --- | --- | --- |
| SW1 單槽 | 下一個匹配 | 開始配對遙控器 | 配對中則中止，已配對則清除遙控器配對，保留學碼 |
| SW2 雙槽 | 切換 Wi-Fi，重啟後記住狀態 | 開啟配網熱點，最長 15 分鐘 | Wi-Fi 已啟用時開放 Matter 配對 |

中間燈熄滅代表兩者都未連接，恆紅代表主機 Wi-Fi 已連線，恆綠代表米家已配網，紅綠交替呼吸代表兩者皆有。若在網頁關閉狀態燈，中燈和右燈平時會熄滅。完整燈號見[說明書第 4 頁](docs/AFR01-JS-zh-TW.pdf#page=4)。

微信藍牙低功率常開，附近手機可直接發起配對。配對成功即可控制冷氣和變更設定，請在可信環境使用。

## 製作與開發

本專案只提供 **Gen2 硬體 JLC-1.0-0.3** 與配套韌體。請勿把這些映像刷入手工板或 Gen2B。AFR01-JS 是專案名稱，板上絲印、KiCad 工程、配網熱點及米家裝置名稱沿用實物和韌體識別。

| 用途 | 檔案 |
| --- | --- |
| 查看電路 | [原理圖 PDF](hardware/schematic.pdf) · [板內接線圖 SVG](hardware/wiring.svg) · [KiCad 工程](hardware/KiCad/) |
| 製板 | [製作與裝配說明](hardware/) · [PCB 和 SMT 打樣包](https://github.com/shihkefa/AFR01-JS/releases/download/v2.2.29/AFR01-JS-PCB-SMT.zip) · [原始 Gerber、鑽孔與電測](hardware/PCB/) |
| 備料與貼片 | [完整 BOM](hardware/BOM.xlsx) · [CSV](hardware/BOM.csv) · [SMT BOM](hardware/SMT/SMT_BOM.xlsx) · [CPL 座標](hardware/SMT/SMT_CPL.xlsx) · [正面](hardware/SMT/top-assembly.svg) · [背面](hardware/SMT/bottom-assembly.svg) |
| 列印與裝配 | [三件外殼 3MF](enclosure/AFR01-JS-case.3mf) · [五件支架 3MF](enclosure/AFR01-JS-stand.3mf) · [STL、OpenSCAD 與裝配圖](enclosure/) |
| 韌體 v2.2.29 | [首次燒錄 Factory](firmware/bin/bc7215-gen2-v2.2.29.factory.bin) · [相容分區 OTA](firmware/bin/bc7215-gen2-v2.2.29.ota.bin) · [校驗值](firmware/bin/SHA256SUMS.txt) · [燒錄與編譯](firmware/) |
| 開發 | [ESPHome 設定](firmware/bc7215-gen2.yaml) · [元件](firmware/components/) · [三語網頁](firmware/web/) · [微信藍牙介面](firmware/wechat.md) · [學碼與量產](firmware/學碼與量產操作.md) |
| 使用說明 | [手機閱讀 PDF](docs/AFR01-JS-zh-TW.pdf) · [A4 雙面對折 PDF](docs/AFR01-JS-zh-TW-A4.pdf) · [可編輯 Word](docs/AFR01-JS-zh-TW.docx) · [兩種語言的影片](videos/) |

**送廠前請確認**　每片 67 顆 SMT，U7 米家 12G 模組與四顆紅外線接收頭由使用者自焊。發布頁的打樣包已移除 U7 的 35 個鋼網開口。若自行使用原始 Gerber，請改用[排除 U7 的頂層鋼網](hardware/SMT/Stencil-Top-No-U7.gtp)。U3 和 U13 已列入 SMT，板廠缺料要改成自焊時，須另行調整清單和鋼網。

**刷機前請確認**　Factory 從 `0x0` 寫入，供空白板使用。既有裝置請先備份，核對分區後使用 OTA。請勿將 OTA 檔直接寫到 `0x0`。

## 來源與授權

硬體來源及打樣限制見[硬體說明](hardware/)與[原設計授權](hardware/LICENSE-upstream.txt)。軟體元件各有授權，包含 [BC7215](firmware/components/bc7215a/LICENSE)、[Matter](firmware/components/matter/LICENSE)、[SHT4x](firmware/components/sht4x/LICENSE) 和 [QR 產生器](firmware/web/THIRD_PARTY.md)。使用或轉發時請一併保留對應聲明。
