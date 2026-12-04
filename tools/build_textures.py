"""Build the block texture layers into public/tex from tools/texture_sources.json.

Every layer gets <name>_a (albedo sRGB; png with alpha for cutouts), <name>_n (GL normal) and <name>_m
(R ao, G roughness, B height), 512 px and tileable. public/tex/layers.json lists them; a layer's index in
the texture arrays is its position in that list (src/blocks/textures.js and the mesher worker rely on it).

  python tools/build_textures.py                 build every layer
  python tools/build_textures.py --only a,b      rebuild some layers (others keep their files)
  python tools/build_textures.py --sheet         also write shots/tex_sheet.png to look at
"""
import argparse
import json
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
sys.dont_write_bytecode = True  # keep __pycache__ out of the repo

from texlib.core import grade, save_layer, SIZE  # noqa: E402
from texlib.scan import load_scan  # noqa: E402
from texlib.recipes import RECIPES  # noqa: E402
from texlib.sheet import contact_sheet  # noqa: E402

SOURCES = ROOT / 'tools' / 'texture_sources.json'
REGISTRY = ROOT / 'src' / 'blocks' / 'registry.js'
OUT = ROOT / 'public' / 'tex'
SHEET = ROOT / 'shots' / 'tex_sheet.png'
GEN_PREFIX = 'gen:'


def registry_layers():
    """Every texture name the block registry uses (its tex fields)."""
    text = REGISTRY.read_text(encoding='utf8')
    names = set()
    for tex in re.findall(r"tex:\s*('[^']+'|\{[^}]*\})", text):
        names.update(re.findall(r"'([^']+)'", tex))
    return names


class Context:
    """Builds layers on demand so generated recipes can start from other layers (ores from stone...)."""

    def __init__(self, sources):
        self.layers = sources['layers']
        self.classes = sources['classes']
        self.cache = {}

    def get(self, name):
        if name not in self.cache:
            self.cache[name] = self._build(name)
        return self.cache[name]

    def scan(self, mid, **spec):
        return load_scan({'src': mid, **spec}, SIZE)

    def _build(self, name):
        spec = self.layers[name]
        src = spec['src']
        if src.startswith(GEN_PREFIX):
            mat = RECIPES[src[len(GEN_PREFIX):]](self, spec)
        else:
            mat = load_scan(spec, SIZE)
        lum = self.classes[spec['class']] if 'class' in spec else spec.get('lum')
        if lum is not None or 'sat' in spec or 'tint' in spec:
            mat.albedo = grade(mat.albedo, lum, spec.get('sat', 1.0), spec.get('tint'), mat.alpha)
        return mat


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', default='')
    ap.add_argument('--sheet', action='store_true')
    args = ap.parse_args()

    sources = json.loads(SOURCES.read_text(encoding='utf8'))
    names = list(sources['layers'])
    missing = registry_layers() - set(names)
    if missing:
        sys.exit(f'texture_sources.json lacks registry layers: {sorted(missing)}')
    unused = set(names) - registry_layers()
    if unused:
        print(f'note: layers not used by the registry: {sorted(unused)}')

    OUT.mkdir(parents=True, exist_ok=True)
    listing = OUT / 'layers.json'
    only = set(filter(None, args.only.split(',')))
    previous = {e['name']: e for e in json.loads(listing.read_text(encoding='utf8'))} if only else {}
    ctx = Context(sources)
    entries = []
    for name in names:
        if only and name not in only:
            entries.append(previous[name])
            continue
        t = time.time()
        entry = save_layer(ctx.get(name), OUT, name)
        if sources['layers'][name].get('emissive'):
            entry['emissive'] = True
        entries.append(entry)
        print(f'{name:16s} {time.time() - t:5.1f}s')
    listing.write_text(json.dumps(entries, indent=1), encoding='utf8')
    total = sum(f.stat().st_size for f in OUT.iterdir())
    print(f'{len(entries)} layers, public/tex {total / 1e6:.1f} MB')
    if args.sheet:
        SHEET.parent.mkdir(exist_ok=True)
        contact_sheet(OUT, entries, SHEET)
        print(f'sheet: {SHEET}')


if __name__ == '__main__':
    main()
