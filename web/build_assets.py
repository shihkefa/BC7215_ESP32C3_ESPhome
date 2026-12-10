"""Bundle the vendored QR encoder and dashboard without external build dependencies."""
from pathlib import Path
root=Path(__file__).resolve().parent
(root/'dashboard.bundle.js').write_text('\n'.join((root/name).read_text(encoding='utf-8') for name in ('qrcodegen.js','dashboard.js','learning.js')),encoding='utf-8')
print('Updated dashboard.bundle.js')
