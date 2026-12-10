# 量產型號碼包

每個已在冷氣實測的遙控器型號在此保存一份 `*.bc7215.json`。在專案根目錄執行 `python tools/build_factory_library.py --require-complete`，即可用全部型號重新產生同層元件的 `factory_learned_codes.h`，再編譯量產 BIN。型號的固定識別來自碼包的 `remote_id`。同一型號的修訂請更新原檔案。
