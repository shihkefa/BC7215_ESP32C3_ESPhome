# v2.1.3 接收 BUSY 穩定性修正

- 已有專案韌體使用 [OTA 映像](firmware/BC7215A_v2.1.3_Matter_Mijia_ota_需配網.bin)；新板使用 [Factory 映像](firmware/BC7215A_v2.1.3_Matter_Mijia_factory_需配網.bin)，起始位址 0x0。
- 不擦除 Flash／NVS，不重設冷氣、Matter 或 12G 配對；分割表維持原樣，不刷寫 12G。
- 應用大小 1,697,488 bytes，OTA 槽 1,835,008 bytes；校驗見 [BIN_SHA256.txt](BIN_SHA256.txt)。
- 相容實機擷取的 6 位元組回傳及原 7 位元組格式；操作見 [米家接線與使用](米家12G接線與使用.md)。
- Wi-Fi 設定移轉保留原記錄，不覆寫新版本已有的有效設定。
- 實機與測試進度見 [驗證紀錄](VALIDATION.md)，UART／發送完成不代表冷氣已執行。

- 本版修正接收模式要求遇到 BUSY 而被鎖成故障的路徑，並保留真正紅外發送逾時保護；實機更新結果見 VALIDATION.md。
