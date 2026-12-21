"""Build temporary synthetic transfer encodings of pinned public photographs.
No fixture written under the product, and no file download by this script."""
import hashlib
import json
import struct
import sys
import zlib
from pathlib import Path

import numpy as np
from PIL import Image


def chunk(tag, body):
    payload = tag + body
    return struct.pack(">I", len(body)) + payload + struct.pack(">I", zlib.crc32(payload))


def png16(code, color):
    h, w, dims = code.shape
    assert dims == 3
    data = b"".join(b"\0" + row.astype(">u2").tobytes() for row in code)
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 16, 2, 0, 0, 0))
            + chunk(b"cICP", bytes(color))
            + chunk(b"IDAT", zlib.compress(data, 9))
            + chunk(b"IEND", b""))


def structure(data):
    assert data.startswith(b"\x89PNG\r\n\x1a\n")
    out = []
    p = 8
    while p < len(data):
        length = struct.unpack_from(">I", data, p)[0]
        tag = data[p + 4:p + 8]
        stop = p + 8 + length
        body = data[p + 8:stop]
        assert len(body) == length and zlib.crc32(tag + body) == struct.unpack_from(">I", data, stop)[0]
        out.append((tag, body))
        p = stop + 4
    assert p == len(data) and out[0][0] == b"IHDR" and out[-1][0] == b"IEND"
    return out


def xyz_basis(primaries):
    p = np.asarray(primaries, np.float64).T
    white = np.array([0.3127 / 0.3290, 1, (1 - 0.3127 - 0.3290) / 0.3290])
    cols = np.array([p[0] / p[1], np.ones(3), (1 - p[0] - p[1]) / p[1]])
    return cols * np.linalg.solve(cols, white)


def encode_pq(srgb):
    a = np.asarray(srgb, np.float64) / 255
    linear = np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
    s = xyz_basis(((.640, .330), (.300, .600), (.150, .060)))
    u = xyz_basis(((.708, .292), (.170, .797), (.131, .046)))
    transfer = np.linalg.solve(u, s)
    assert np.max(np.abs(transfer.sum(axis=1) - 1)) < 2e-14
    normalized = np.clip(linear @ transfer.T, 0, 1) * (203.0 / 10000.0)
    m1, m2, c1, c2, c3 = 2610 / 16384, 2523 / 32, 3424 / 4096, 2413 / 128, 2392 / 128
    y = normalized ** m1
    pq = ((c1 + c2 * y) / (1 + c3 * y)) ** m2
    norm_white = 203.0 / 10000.0
    assert 0.57 < ((c1 + c2 * norm_white ** m1) / (1 + c3 * norm_white ** m1)) ** m2 < 0.59
    return np.rint(pq * 65535).astype(np.uint16)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def main():
    folder, earth, canid = map(Path, sys.argv[1:])
    images = [
        ("earth", earth, "NASA Apollo 17 AS17-148-22727 existing bundled copy", "demo"),
        ("canid", canid, "National Park Service public source as in tools/symmetric-assembly-photos.json",
         "04d02f30cbdcea90342ffb93c1e91e0f726737f680ee6641f9d41efec74de2b0"),
    ]
    entries = []
    for cluster, image, credit, target in images:
        source = digest(image.read_bytes())
        if target != "demo":
            assert source == target
        with Image.open(image) as im:
            im = im.convert("RGB")
            size = (192, round(im.height / im.width * 192))
            px = np.asarray(im.resize(size, Image.Resampling.LANCZOS))
        sdr = px.astype(np.uint16) * 257
        pq = encode_pq(px)
        modes = [("sdr16", sdr, [1, 13, 0, 1]), ("pq16", pq, [9, 16, 0, 1]),
                 ("pq-retagged-control", pq, [1, 13, 0, 1])]
        made = {}
        for key, values, tag in modes:
            data = png16(values, tag)
            named = f"{cluster}-{key}.png"
            (folder / named).write_bytes(data)
            made[key] = dict(structure(data))
            entries.append(dict(id=f"{cluster}-{key}", file=named, size=size, sample=[list(tag)],
                                sha256=digest(data), source=source, credit=credit, real=True, mode=key))
        assert made["pq16"][b"IDAT"] == made["pq-retagged-control"][b"IDAT"]
        assert made["pq16"][b"cICP"] != made["pq-retagged-control"][b"cICP"]
    sources = [
        ("official-p3", "cicp-p3.png", "49a7ec0f74fc88cd89e8c7ea90a331bba1c061f70678608a373eb1eef91429c6"),
        ("official-pq", "pq-mastering.png", "41950ec189bf40fa355d37947a18e8595c5faa296a3cbc5b0b99d4840319afbf"),
    ]
    for key, name, expected in sources:
        p = folder / "official" / name
        b = p.read_bytes()
        assert digest(b) == expected
        meta = dict(structure(b))
        with Image.open(p) as im:
            size = im.size
        if b"cICP" in meta:
            signal, code = "PNG cICP", meta[b"cICP"]
        else:
            # This one official PQ control uses iCCP and mastering chunks.
            # Inflate the *pinned research fixture* offline, not arbitrary
            # user photo input; a proposed app notice stays cICP-only.
            signal, packed = "ICC cICP plus mastering metadata", meta[b"iCCP"]
            mark = packed.index(0)
            assert packed[mark + 1] == 0
            profile = zlib.decompress(packed[mark + 2:])
            tags = dict()
            for i in range(struct.unpack_from(">I", profile, 128)[0]):
                kind, offset, length = struct.unpack_from(">4sII", profile, 132 + 12 * i)
                tags[kind] = profile[offset:offset + length]
            assert tags[b"cicp"][:8] == b"cicp\0\0\0\0"
            code = tags[b"cicp"][8:]
            assert code == bytes([9, 16, 0, 1]) and b"mDCV" in meta and b"cLLI" in meta
        entries.append(dict(id=key, file="official/" + name, size=size, sha256=expected,
                            sample=[list(code)], signal=signal, credit="Upstream WPT; test only", real=False, mode=key))
    (folder / "manifest.json").write_text(json.dumps(entries, indent=2) + "\n")


if __name__ == "__main__":
    main()
