"""Bundle the controller UI and all three offline locales. Python 3.9+."""
from pathlib import Path
import json
root=Path(__file__).resolve().parent
def read(name):
    return (root/name).read_text(encoding='utf-8')
messages=json.loads(read("translations.json"))
assert all(len(pair)==2 and all(isinstance(v,str) and v for v in pair) for pair in messages.values())
payload="const BC_MESSAGES="+json.dumps(messages,ensure_ascii=False,separators=(',',':'))+";"
js="\n".join([read("qrcodegen.js"), payload, read("language.js"), read("ir_compat.js"), read("dashboard.js"), read("learning.js")])
(root/"dashboard.bundle.js").write_bytes(js.encode("utf-8"))
print("Built offline dashboard with",len(messages),"localized messages")
