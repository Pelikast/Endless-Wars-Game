"""Minimal Nintendo DS ROM reader: ARM9 main module and ARM9 overlays.

Only what the rules extraction needs. Handles the backward-LZ ("BLZ")
compression the SDK applies to the ARM9 binary and to overlays.
"""
import struct


def blz_decompress(data: bytes) -> bytes:
    """Decompresses a BLZ-compressed module (footer at the end of `data`)."""
    if len(data) < 8:
        return data
    end_info, extra = struct.unpack_from("<II", data, len(data) - 8)
    header_len = end_info >> 24
    comp_len = end_info & 0xFFFFFF
    if header_len < 8 or comp_len > len(data):
        return data
    out_len = len(data) + extra
    out = bytearray(data) + bytearray(extra)
    src = len(data) - header_len
    dst = out_len
    limit = len(data) - comp_len
    while src > limit:
        src -= 1
        flags = data[src]
        for _ in range(8):
            if src <= limit:
                break
            if flags & 0x80:
                src -= 2
                pair = data[src] | (data[src + 1] << 8)
                length = (pair >> 12) + 3
                disp = (pair & 0x0FFF) + 3
                for _ in range(length):
                    dst -= 1
                    out[dst] = out[dst + disp]
            else:
                src -= 1
                dst -= 1
                out[dst] = data[src]
            flags = (flags << 1) & 0xFF
    return bytes(out)


class NdsRom:
    def __init__(self, path: str):
        with open(path, "rb") as f:
            self.rom = f.read()
        r = self.rom
        self.game_code = r[0x0C:0x10].decode("ascii")
        arm9_off, _entry, arm9_ram, arm9_size = struct.unpack_from("<IIII", r, 0x20)
        fat_off, _fat_size, ovt_off, ovt_size = struct.unpack_from("<IIII", r, 0x48)
        self.fat = [struct.unpack_from("<II", r, fat_off + i * 8) for i in range(_fat_size // 8)]
        # The static ARM9 is compressed when its module params say so; trying
        # the footer is enough since an uncompressed module has no valid one.
        arm9 = r[arm9_off:arm9_off + arm9_size]
        self.modules = {"main": (arm9_ram, self._maybe_blz(arm9, arm9_ram))}
        for i in range(ovt_size // 32):
            ov_id, ram, ram_size, _bss, _s0, _s1, file_id, flags = struct.unpack_from("<8I", r, ovt_off + i * 32)
            start, end = self.fat[file_id]
            raw = r[start:end]
            if flags & 0x01000000:
                raw = blz_decompress(raw)
            self.modules[f"ov{ov_id:03d}"] = (ram, raw)

    @staticmethod
    def _maybe_blz(data: bytes, ram: int) -> bytes:
        # Module params (NitroCode) hold the compressed-end address at +0x14
        # of the params block, found through the 0x2106C0DE magic after it.
        magic = data.find(struct.pack("<II", 0x2106C0DE, 0xDEC00621))
        if magic < 0x1C:
            return data
        comp_end = struct.unpack_from("<I", data, magic - 0x1C + 0x14)[0]
        if comp_end == 0:
            return data
        cut = comp_end - ram
        return blz_decompress(data[:cut]) + data[cut:]

    def read(self, module: str, addr: int, size: int) -> bytes:
        base, data = self.modules[module]
        off = addr - base
        assert 0 <= off and off + size <= len(data), (module, hex(addr), size)
        return data[off:off + size]

    def find_module(self, addr: int, prefer: list[str]) -> str | None:
        for name in prefer:
            base, data = self.modules[name]
            if base <= addr < base + len(data):
                return name
        return None
