"""Genera un único HTML que se abre con doble clic, con los iconos de iconos/ dentro.

Uso: python empaquetar.py [salida.html]
"""
import base64, json, mimetypes, pathlib, sys

base = pathlib.Path(__file__).parent
salida = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else base / 'planificador-stationeers.html'
iconos = {}
for f in sorted((base / 'iconos').glob('*')):
    tipo = mimetypes.guess_type(f.name)[0] or ''
    if tipo.startswith('image/'):
        iconos[f.name] = f'data:{tipo};base64,' + base64.b64encode(f.read_bytes()).decode()

def cambia(texto, viejo, nuevo):
    assert texto.count(viejo) == 1, viejo
    return texto.replace(viejo, nuevo)

html = (base / 'index.html').read_text('utf-8')
html = cambia(html, '<link rel="manifest" href="manifest.webmanifest">\n', '')
html = cambia(html, '<link rel="icon" href="icono.svg">\n', '')
for nombre in ('datos.js', 'vista3d.js', 'app.js'):
    js = (base / nombre).read_text('utf-8')
    assert '</script' not in js
    if nombre == 'datos.js':
        js += 'globalThis.ICONOS = ' + json.dumps(iconos) + ';\n'
    html = cambia(html, f'<script src="{nombre}"></script>', '<script>\n' + js + '</script>')
salida.write_text(html, 'utf-8')
print(f'{salida}: {len(iconos)} iconos incluidos')
