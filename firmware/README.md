# AFR01-JS 韌體 v2.2.29

適用於 **Gen2 單 USB-C、四角紅外線、ESP32-C3 4 MB** 一體板。手工板與 Gen2B 的接腳、電路不同，請勿混刷。AFR01-JS 是專案名稱，檔名、熱點及裝置識別沿用 Gen2。

| 用途 | 映像 | 使用方式 |
|---|---|---|
| 空白板首次燒錄 | [Factory 完整映像](bin/bc7215-gen2-v2.2.29.factory.bin) | 從位址 `0x0` 寫入，包含開機程式、分割表和應用程式 |
| 已使用中的相容裝置 | [OTA 應用程式](bin/bc7215-gen2-v2.2.29.ota.bin) | 確認分割表相同且支援 ESPHome OTA 後，透過該機制更新 |

升級前請先備份。**不要把 OTA 映像寫到 `0x0`，也不要用 Factory 映像升級已配對的裝置。** [SHA-256 校驗清單](bin/SHA256SUMS.txt) 可用於核對下載檔案。

## 首次燒錄

1. 按住 SW1（單槽鍵），用 USB-C 資料線接上電腦。電腦辨識到序列埠後放開按鍵。
2. 開啟 [ESPHome Web](https://web.esphome.io/)，連接該序列埠，選取下載的 Factory 映像並完成安裝。
3. 放開兩顆按鍵再重新上電。白色電源燈亮起後，依下方說明配網，在控制網頁核對版本為 **2.2.29**。

## 配網熱點

未儲存網路時，初次開機會開放熱點 15 分鐘。手機連上 `bc7215-gen2-xxxxxx`，預設密碼 `12345678`。如提示無法上網，請保持連線。瀏覽器開啟 [配網頁面](http://192.168.4.1/wifi)，選取家中 2.4 GHz Wi-Fi 並儲存。手機連回同一網路後，從路由器查詢主機 IP，再以 HTTP 開啟控制網頁。

- **SW1** 快速連按 10 下開始配對。將原廠遙控器設為冷房 25°C，對準主機角窗短按一次風速鍵。右側燈恆綠後試調溫度，確認空調有反應。
- **SW2**（雙槽鍵）快速連按 10 下重新開啟熱點，連按 3 下切換 Wi-Fi 並記住開關狀態。
- 微信藍牙以低功率常開，附近手機可隨時發起配對。請在可信環境使用，避免把控制網頁或 OTA 服務開放至網際網路。

## 原始碼與編譯

主設定為 [bc7215-gen2.yaml](bc7215-gen2.yaml)。於本目錄複製 [secrets.example.yaml](secrets.example.yaml) 為本機的 `secrets.yaml`，請勿提交私人網路資料。要讓裝置首次開機自行配網，請保留範例內的佔位值。

在本目錄使用 ESPHome 2026.8.2 執行下列命令。首次編譯需要下載工具鏈和 SDK。

```sh
python web/build_assets.py
esphome compile bc7215-gen2.yaml
```

在本目錄執行 `python tools/verify_images.py` 可離線核對隨附的兩份映像、分割表及雜湊值。每個應用程式分區大小為 `0x1C0000`，起點分別為 `0x10000` 和 `0x1D0000`，NVS 起點為 `0x390000`。Factory 檔案不含個別裝置的 NVS 備份。

進階操作見 [遙控器學碼與量產](學碼與量產操作.md)。硬體相關測試位於 [tests](tests/)。第三方元件各自保留其授權及聲明，請參閱 [BC7215](components/bc7215a/LICENSE)、[Matter](components/matter/LICENSE)、[SHT4x](components/sht4x/LICENSE) 與 [網頁元件](web/THIRD_PARTY.md)。
