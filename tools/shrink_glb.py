"""Shrinks a GLB for the web: downscales embedded images, re-encodes them and repacks the binary chunk.

Pure python + PIL. Also converts the retired KHR_materials_pbrSpecularGlossiness extension to plain
metallic-roughness, since three.js no longer reads it.

    python tools/shrink_glb.py IN.glb OUT.glb [--max 1024] [--quality 88]
"""
import argparse
import io
import json
import struct

from PIL import Image

GLB_MAGIC = 0x46546C67
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942
ALIGN = 4
SPEC_GLOSS = 'KHR_materials_pbrSpecularGlossiness'
# Images this small (flat colour swatches) are copied as they are.
KEEP_BELOW_BYTES = 4096


def read_glb(path):
    data = open(path, 'rb').read()
    magic, _version, _length = struct.unpack_from('<III', data, 0)
    if magic != GLB_MAGIC:
        raise ValueError(f'{path} is not a GLB')
    offset = 12
    doc = None
    binary = b''
    while offset < len(data):
        size, kind = struct.unpack_from('<II', data, offset)
        body = data[offset + 8:offset + 8 + size]
        if kind == CHUNK_JSON:
            doc = json.loads(body)
        elif kind == CHUNK_BIN:
            binary = body
        offset += 8 + size
    return doc, binary


def pad(blob, filler):
    extra = (-len(blob)) % ALIGN
    return blob + filler * extra


def write_glb(path, doc, binary):
    text = pad(json.dumps(doc, separators=(',', ':')).encode('utf-8'), b' ')
    binary = pad(binary, b'\0')
    total = 12 + 8 + len(text) + 8 + len(binary)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', GLB_MAGIC, 2, total))
        f.write(struct.pack('<II', len(text), CHUNK_JSON))
        f.write(text)
        f.write(struct.pack('<II', len(binary), CHUNK_BIN))
        f.write(binary)


def alpha_images(doc):
    """Images that must keep their alpha: base colours of blended or masked materials."""
    texture_image = {i: t.get('source') for i, t in enumerate(doc.get('textures', []))}
    alpha = set()
    for m in doc.get('materials', []):
        if m.get('alphaMode', 'OPAQUE') == 'OPAQUE':
            continue
        pbr = m.get('pbrMetallicRoughness', {})
        ref = pbr.get('baseColorTexture') or m.get('extensions', {}).get(SPEC_GLOSS, {}).get('diffuseTexture')
        if ref:
            alpha.add(texture_image[ref['index']])
    return alpha


def encode(raw, max_size, quality, keep_alpha):
    img = Image.open(io.BytesIO(raw))
    img.load()
    if max(img.size) > max_size:
        scale = max_size / max(img.size)
        size = (max(1, round(img.width * scale)), max(1, round(img.height * scale)))
        img = img.resize(size, Image.LANCZOS)
    out = io.BytesIO()
    if keep_alpha and img.mode in ('RGBA', 'LA', 'P'):
        img.convert('RGBA').save(out, 'PNG', optimize=True)
        return out.getvalue(), 'image/png'
    img.convert('RGB').save(out, 'JPEG', quality=quality, optimize=True)
    return out.getvalue(), 'image/jpeg'


def convert_spec_gloss(doc):
    for m in doc.get('materials', []):
        sg = m.get('extensions', {}).pop(SPEC_GLOSS, None)
        if sg is None:
            continue
        pbr = m.setdefault('pbrMetallicRoughness', {})
        pbr['baseColorFactor'] = sg.get('diffuseFactor', [1, 1, 1, 1])
        if 'diffuseTexture' in sg:
            pbr['baseColorTexture'] = sg['diffuseTexture']
        pbr['metallicFactor'] = 0.0
        pbr['roughnessFactor'] = 1.0 - sg.get('glossinessFactor', 0.0)
        if not m['extensions']:
            del m['extensions']
    for key in ('extensionsUsed', 'extensionsRequired'):
        if key in doc:
            doc[key] = [e for e in doc[key] if e != SPEC_GLOSS]
            if not doc[key]:
                del doc[key]


def shrink(doc, binary, max_size, quality):
    alpha = alpha_images(doc)
    replaced = {}
    for i, image in enumerate(doc.get('images', [])):
        view = doc['bufferViews'][image['bufferView']]
        start = view.get('byteOffset', 0)
        raw = binary[start:start + view['byteLength']]
        if len(raw) < KEEP_BELOW_BYTES:
            continue
        blob, mime = encode(raw, max_size, quality, i in alpha)
        replaced[image['bufferView']] = blob
        image['mimeType'] = mime

    # Rebuild the binary chunk view by view, keeping every view 4-byte aligned.
    out = bytearray()
    for index, view in enumerate(doc['bufferViews']):
        start = view.get('byteOffset', 0)
        blob = replaced.get(index, binary[start:start + view['byteLength']])
        out += b'\0' * ((-len(out)) % ALIGN)
        view['byteOffset'] = len(out)
        view['byteLength'] = len(blob)
        out += blob
    doc['buffers'] = [{'byteLength': len(out)}]
    return bytes(out)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('src')
    parser.add_argument('dst')
    parser.add_argument('--max', type=int, default=1024, help='longest image side in pixels')
    parser.add_argument('--quality', type=int, default=88, help='JPEG quality')
    args = parser.parse_args()

    doc, binary = read_glb(args.src)
    convert_spec_gloss(doc)
    packed = shrink(doc, binary, args.max, args.quality)
    write_glb(args.dst, doc, packed)
    before = len(binary) / 1e6
    after = len(packed) / 1e6
    print(f'{args.dst}: binary {before:.1f} MB -> {after:.1f} MB, {len(doc.get("images", []))} images')


if __name__ == '__main__':
    main()
