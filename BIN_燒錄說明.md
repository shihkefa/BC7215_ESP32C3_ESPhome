# v2.2.2 安裝與升級

此版適用 ESP32-C3-MINI-1 雙 Type-C 4 MB 手工接線版。先核對[接線圖](接線圖.png)和 [SHA-256 校驗碼](firmware/SHA256SUMS.txt)。壓縮檔請先解壓縮。

## 已有相容韌體

1. 請先備份原機，記下控制頁的配對識別碼及候選序號。確認分區與本專案相同，且裝置可從目前網路存取。v2.2.2 的應用映像大小為 1,793,632 bytes，單一應用分區為 1,835,008 bytes。
2. 下載 [OTA BIN](firmware/BC7215A_v2.2.2_DualUSB_WeChatBLE_ota.bin)，使用支援 ESPHome OTA 的工具更新。保留 NVS，勿擦除 Flash，勿將 OTA BIN 寫到 0x0。
3. 裝置重開後，重新整理控制首頁，核對頁尾 v2.2.2 及原有遙控器識別碼。學碼子頁仍有舊版頁尾字樣，請以控制首頁為準。

## 全新開發板

1. 下載 [Factory BIN](firmware/BC7215A_v2.2.2_DualUSB_WeChatBLE_factory.bin)，用可傳輸資料的 USB 線連接 C3。選對連接埠，將完整映像寫入 ESP32-C3 的 0x0。
2. 重新啟動。若未連上 Wi-Fi，連接 `bc7215a-c3-xxxxxx` 設定熱點，密碼 `12345678`。開啟 `http://192.168.4.1/`，選擇 2.4 GHz Wi-Fi 並儲存。手機回到家用網路後，用裝置 IP 或管理頁列出的 .local 網址開啟控制頁。
3. 依[使用說明](README.md)完成原廠遙控器配對。有 12G 時，顯示「待配網」後直接用米家 App 新增。已加入米家家庭的裝置不需重新配網。

兩個 BIN 都只用於 ESP32-C3。請勿寫入 12G 模組。安裝前可在 firmware 資料夾用 PowerShell 執行 `Get-FileHash -Algorithm SHA256 *.bin`，逐檔比對校驗碼。
