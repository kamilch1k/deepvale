"""Contact sheet of built layers for looking at: albedo, a 2x2 tiled low-sun lit view (shows seams and
relief) and the packed ORM map, per layer."""
import numpy as np
from PIL import Image, ImageDraw

from .core import to_linear, to_srgb, to_u8

TILE = 200
PER_ROW = 3
LABEL = 16
SUN = np.array([-0.55, 0.45, 0.70])
SUN_GAIN = 2.4
AMBIENT = 0.18
CHECKER = 16


def _load(path):
    return np.asarray(Image.open(path), np.float32) / 255


def _small(a, size):
    return np.asarray(Image.fromarray(to_u8(a)).resize((size, size), Image.LANCZOS), np.float32) / 255


def _checker(size):
    yy, xx = np.mgrid[0:size, 0:size] // CHECKER
    return np.where(((yy + xx) % 2)[..., None] == 0, 0.35, 0.55).repeat(3, -1)


def _views(folder, entry):
    albedo = _load(folder / entry['albedo'])
    normal = _load(folder / entry['normal']) * 2 - 1
    orm = _load(folder / entry['orm'])
    alpha = albedo[..., 3] if albedo.shape[-1] == 4 else np.ones(albedo.shape[:2], np.float32)
    rgb = albedo[..., :3]
    sun = SUN / np.linalg.norm(SUN)
    light = np.clip(normal @ sun, 0, 1) * SUN_GAIN + AMBIENT
    lit = to_srgb(to_linear(rgb) * (light * orm[..., 0])[..., None])
    a3 = alpha[..., None]
    flat = rgb * a3 + _checker(rgb.shape[0]) * (1 - a3)
    lit = lit * a3 + _checker(rgb.shape[0]) * (1 - a3)
    return _small(flat, TILE), _small(np.tile(lit, (2, 2, 1)), TILE), _small(orm, TILE)


def contact_sheet(folder, entries, out):
    cols = PER_ROW * 3
    rows = (len(entries) + PER_ROW - 1) // PER_ROW
    sheet = Image.new('RGB', (cols * TILE, rows * (TILE + LABEL)), (24, 24, 24))
    draw = ImageDraw.Draw(sheet)
    for i, entry in enumerate(entries):
        x = (i % PER_ROW) * 3 * TILE
        y = (i // PER_ROW) * (TILE + LABEL)
        for k, view in enumerate(_views(folder, entry)):
            sheet.paste(Image.fromarray(to_u8(view)), (x + k * TILE, y + LABEL))
        draw.text((x + 4, y + 2), f'{i} {entry["name"]}', fill=(255, 230, 0))
    sheet.save(out)
