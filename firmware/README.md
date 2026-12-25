# BC7215 Gen2 v2.2.7 韌體下載與燒錄

**僅供單 USB-C、ESP32-C3-MINI-1、4 MB 的 Gen2 一體板。** 已安裝 v2.2.7 的成品可直接看[配網與操作說明](../README.md)。這兩個檔案只更新 ESP32-C3，不能刷入米家 12G、BC7215A 或雙 USB-C 手工板。

## 選擇檔案

| 使用情況 | 下載 | 檔案大小 |
|---|---|---:|
| 空白 Gen2 首次安裝 | [Factory BIN](bc7215-gen2-v2.2.7.factory.bin) | 1,836,176 bytes |
| 已有相容 Gen2 韌體，透過 ESPHome OTA 升級 | [OTA BIN](bc7215-gen2-v2.2.7.ota.bin) | 1,770,640 bytes |

點進 BIN 後選「Download raw file」。從專案 ZIP 解壓縮時，兩個檔案都在 `firmware/`。用 [SHA-256 校驗碼](SHA256SUMS.txt) 比對下載內容。Windows 可在檔案所在的資料夾開啟 PowerShell，執行 `Get-FileHash -Algorithm SHA256 .\*.bin`。

### 新板首次安裝

1. 確認板型和供電，按住靠近銀色電容的 **SW1**，用支援資料傳輸的 USB-C 線接上電腦。電腦辨識到序列埠後放開。
2. 在 Chrome 或 Edge 開啟 [ESPHome Web](https://web.esphome.io/)，按 **CONNECT**，選取新出現的序列埠。
3. 按 **INSTALL**，選擇 `bc7215-gen2-v2.2.7.factory.bin`，等候完成。若使用 esptool，完整 Factory 映像從 `0x0` 寫入。
4. 放開兩鍵，再拔插電源。確認 PWR 白燈亮起。開機約 30 秒仍未連上 Wi-Fi 時，連接 `bc7215-gen2-xxxxxx`，密碼 `12345678`，開啟 [Wi-Fi 設定](http://192.168.4.1/wifi)。選擇家中 2.4 GHz Wi-Fi 並儲存。
5. 手機切回家中網路後，用裝置 IP 開啟管理頁。核對首頁版本為 **Gen2 v2.2.7**，再依[使用說明](../README.md)配對原廠遙控器。

### 已有配對資料的 Gen2 升級

1. 先備份，確認裝置使用相同分割表並支援 ESPHome OTA。每個應用程式分割區容量為 1,835,008 bytes，這版映像使用約 96.49%。
2. 以支援 ESPHome OTA 的工具，向正確的裝置 IP 上傳 `bc7215-gen2-v2.2.7.ota.bin`。**勿把 OTA BIN 寫到 `0x0`，也不要用 Factory 映像覆蓋已有配對的板子。**
3. 完成後重新整理管理頁，核對版本、配對狀態和溫濕度。韌體會優先使用現有 Wi-Fi 設定，必要時嘗試移轉舊版 Gen2 設定。若未連線，請使用配網熱點。
4. 若必須經 USB 保留資料升級，先備份整片 Flash 並核對目前的啟動分割區，僅更新應用程式區。請勿直接套用其他裝置的寫入位址，不要清除 NVS。實驗板的做法見[驗證紀錄](../驗證紀錄.md)。

## USB 開機診斷

即使未配網也可檢查 SHT40。以 115200 開啟 USB 序列監視器，重新啟動裝置，找出 `[SHT40]`。以下是這版的實測訊息。

```text
[SHT40] serial OK crc=2/2 attempt=1 wait_us=10003
[SHT40] sample=1 ms=1054 T=23.32 RH=37.74 crc=2/2 serial_ok=1
```

- `attempt=1` 表示第一次就讀取成功。`wait_us=10003` 代表等了 10.003 ms。兩段資料都通過校驗才會顯示 `crc=2/2`。診斷訊息不列出實際序號。
- `T` 是攝氏溫度，`RH` 是相對濕度百分比。開機後只輸出前三筆有效量測，之後仍每 30 秒取樣。
- `serial_ok=0` 表示開機三次都沒取得序號。若溫濕度也持續無法更新，先斷電，再檢查 SHT40 的焊點、電源及共用 I²C 線路。

## 接腳與首次通電檢查

| 介面 | Gen2 的 ESP32-C3 端 |
|---|---|
| BC7215A | TX GPIO3、RX GPIO4、MOD GPIO6、BUSY GPIO5，19200 8N2 |
| 米家 12G | TX GPIO0、RX GPIO1，115200 8N1 |
| SHT40 與 PCA9554 | SDA GPIO7、SCL GPIO2，100 kHz，位址分別為 `0x44`、`0x20` |
| 狀態燈 | PCA9554 的 P0～P3 依序為 WIFI 紅、WIFI 綠、IR 紅、IR 綠，低電位點亮 |
| 按鍵 | SW1 GPIO9、SW2 GPIO10，低電位按下。GPIO8 保留上拉。 |
| USB | 原生 USB Serial/JTAG。兩組硬體 UART 都已使用。 |

- 手焊板請先斷電檢查 U3、U13、U7 的方向及連錫、四顆接收頭、USB-C 固定腳，以及 5 V 和 3.3 V 對地是否短路。首板以限流電源驗證供電，斷電後再單獨接電腦。
- JP1 為 USB 供電路徑，JP2 為紅外發射路徑，兩者在本版 PCB 預設已閉合。正常不需加錫或跳線帽。
- 找不到序列埠時，先換一條資料線，按住 SW1 再接上電腦。仍無反應時，核對 USB-C 資料腳與[樂鑫 ESP32-C3-MINI-1 啟動設定](https://documentation.espressif.com/esp32-c3-mini-1_datasheet_en.pdf#page=13)。
- 四路接收由 U12 合併，四角發射共用訊號。R4、R6、R7、R8 的 20 Ω 為試驗值，長時間發射前請先驗證實際峰值電流符合所用紅外線 LED 的額定條件。
