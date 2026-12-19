#!/usr/bin/env python3
"""Compares an ewmgba screenshot with the frame stored inside a VBA .sgm state.

The state keeps the last rendered frame (32-bit pixels, 241 per row, one
leading row), so a loader that restores VRAM, palette, OAM and I/O registers
correctly reproduces it after a single emulated frame:

    ewmgba --rom R --state X.sgm --frames 1 --screenshot shot.png
    compare_frame.py X.sgm shot.png        # prints the share of matching pixels
"""
import gzip
import struct
import sys
import zlib


def pix_offset(state):
    version = struct.unpack_from("<i", state, 0)[0]
    # version, title[16], usesBios, reg[45], 267 bytes of named variables,
    # stopState, irqTicks, then (v11+) DMA bookkeeping, then the memory blocks.
    off = 4 + 16 + 4 + 180 + 267 + 8
    if version >= 11:
        off += 32
    if version >= 12:
        off += 4
    return version, off + 0x8000 + 0x400 + 0x40000 + 0x20000 + 0x400


def read_png(path):
    data = open(path, "rb").read()
    pos, idat = 8, b""
    while pos < len(data):
        size, kind = struct.unpack(">I4s", data[pos:pos + 8])
        chunk = data[pos + 8:pos + 8 + size]
        pos += 12 + size
        if kind == b"IHDR":
            width, height, _, colour = struct.unpack(">IIBB", chunk[:10])
        elif kind == b"IDAT":
            idat += chunk
    bpp = {2: 3, 6: 4}[colour]
    raw, stride = zlib.decompress(idat), width * bpp
    rows, prev, pos = [], bytearray(stride), 0
    for _ in range(height):
        ftype, line = raw[pos], bytearray(raw[pos + 1:pos + 1 + stride])
        pos += 1 + stride
        for i in range(stride):
            a = line[i - bpp] if i >= bpp else 0
            b = prev[i]
            c = prev[i - bpp] if i >= bpp else 0
            if ftype == 1:
                line[i] = (line[i] + a) & 255
            elif ftype == 2:
                line[i] = (line[i] + b) & 255
            elif ftype == 3:
                line[i] = (line[i] + ((a + b) >> 1)) & 255
            elif ftype == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[i] = (line[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(bytes(line))
        prev = line
    return width, height, bpp, rows


def main():
    state = gzip.open(sys.argv[1]).read()
    version, off = pix_offset(state)
    pix = state[off:off + 4 * 241 * 162]
    width, height, bpp, rows = read_png(sys.argv[2])
    same = 0
    for y in range(160):
        for x in range(240):
            o = ((y + 1) * 241 + x) * 4
            ours = rows[y][x * bpp:x * bpp + 3]
            if all(abs(pix[o + k] - ours[k]) <= 8 for k in range(3)):
                same += 1
    ratio = same / (240 * 160)
    print("state v%d: %.1f%% of the pixels match" % (version, 100 * ratio))
    sys.exit(0 if ratio >= 0.97 else 1)


main()
