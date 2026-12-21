#!/usr/bin/env python3
"""Generate animation test inputs locally from credited NASA and synthetic stills."""
from pathlib import Path
import hashlib
import json
import sys
from PIL import Image, ImageDraw, ImageOps

source = Path(__file__).resolve().parent.parent / 'public/assets/sample-earth.jpg'
out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
n = 144
earth = ImageOps.fit(Image.open(source).convert('RGB'), (n, n))
stage = Image.new('RGB', (n, n), (24, 142, 108))
ImageDraw.Draw(stage).rounded_rectangle((15, 15, n-20, n-20), 22, fill=(255, 113, 18), outline=(240, 255, 240), width=5)
other = Image.new('RGB', (n, n), (27, 44, 183))
ImageDraw.Draw(other).ellipse((23, 7, n-24, n-8), fill=(253, 220, 43), outline=(254, 247, 155), width=5)
materials = [stage, other]
earth.save(out / 'poster.png')
stage.save(out / 'opening.png')
options = {'duration': [67, 83], 'save_all': True, 'loop': 0}
earth.save(out / 'poster.apng', append_images=materials, default_image=True, disposal=[0, 0], blend=[0, 0], **options)
earth.save(out / 'first.apng', append_images=[stage], default_image=False, disposal=[0, 0], blend=[0, 0], **options)
earth.save(out / 'first.webp', append_images=[stage], lossless=True, quality=100, **options)
earth.save(out / 'first.gif', append_images=[other], disposal=2, **options)
with Image.open(out / 'first.gif') as im:
    assert im.n_frames == 2
    im.seek(0)
    im.convert('RGB').save(out / 'gif-first.png')

rows = []
cases = [
    ('poster.apng', 'image/png', 'poster.png', 3),
    ('first.apng', 'image/png', 'poster.png', 2),
    ('first.webp', 'image/webp', 'poster.png', 2),
    ('first.gif', 'image/gif', 'gif-first.png', 2),
]
if len(sys.argv) > 2:
    cactus = Path(sys.argv[2])
    manifest = Path(__file__).resolve().parent / 'matte-motif-holdout-photos.json'
    expected = next(f for f in json.loads(manifest.read_text()) if f['id'] == 'cactus')
    assert hashlib.sha256(cactus.read_bytes()).hexdigest() == expected['sha256']
    source_alpha = ImageOps.fit(Image.open(cactus).convert('RGBA'), (n, n))
    assert source_alpha.getchannel('A').getextrema() == (0, 255)
    source_alpha.save(out / 'matte-poster.png')
    source_alpha.save(out / 'matte-poster.apng', append_images=[stage.convert('RGBA'), other.convert('RGBA')],
                      default_image=True, disposal=[0, 0], blend=[0, 0], **options)
    cases.append(('matte-poster.apng', 'image/png', 'matte-poster.png', 3))
for name, mime, still, frames in cases:
    f = out / name
    with Image.open(f) as image, Image.open(out / still) as fixed:
        assert image.n_frames == frames and image.size == fixed.size and image.convert('RGBA').tobytes() == fixed.convert('RGBA').tobytes()
    rows.append(dict(file=name, mime=mime, still=still, sha256=hashlib.sha256(f.read_bytes()).hexdigest()))
(out / 'broken.png').write_bytes((out / 'poster.apng').read_bytes()[:33])
(out / 'cases.json').write_text(json.dumps(rows, indent=2)+'\n')
print('four distinct actual animation containers and their static controls')
