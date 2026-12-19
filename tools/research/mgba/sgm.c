/* VisualBoyAdvance(-M) ".sgm" save-state reader and converter to mGBA.
 *
 * File layout (little-endian, gzip-compressed), as established from the
 * format's documented structure and checked against the researcher's states:
 *
 *   i32 version           10 for the supplied states (VBA 1.8 / VBA-M)
 *   u8  title[16]         ROM header bytes 0xA0..0xAF
 *   i32 usesBios
 *   u32 reg[45]           r0-r15, CPSR, SPSR, then banked registers
 *   77 x u16              I/O registers kept as named variables (see kRegs)
 *   113 bytes of scalars  hold state, LCD ticks, timers, DMA, CPU flags, ...
 *   i32 stopState, i32 irqTicks
 *   [v11+: DMA bookkeeping, v12+: one more i32]
 *   IWRAM 32K, PRAM 1K, EWRAM 256K, VRAM 128K, OAM 1K, pixel buffer, I/O 1K
 *   EEPROM block, flash block, sound, cheats, RTC (the tail is ignored)
 */
#include "sgm.h"

#include <mgba/core/core.h>
#include <mgba/internal/gba/gba.h>
#include <mgba/internal/gba/io.h>
#include <mgba/internal/gba/serialize.h>
#include <mgba/internal/gba/timer.h>

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <zlib.h>

#define SIZE_IWRAM 0x8000u
#define SIZE_PRAM 0x400u
#define SIZE_EWRAM 0x40000u
#define SIZE_VRAM_VBA 0x20000u
#define SIZE_OAM_VBA 0x400u
#define SIZE_IO 0x400u
#define SIZE_FLASH_MAX 0x20000u
#define LAST_VERIFIED_VERSION 10u
#define LAST_KNOWN_VERSION 13u

/* I/O offsets of the first 77 saved fields, in file order. */
static const uint16_t kRegs[77] = {
	0x00, 0x04, 0x06, 0x08, 0x0A, 0x0C, 0x0E, 0x10, 0x12, 0x14, 0x16, 0x18, 0x1A, 0x1C, 0x1E,
	0x20, 0x22, 0x24, 0x26, 0x28, 0x2A, 0x2C, 0x2E, 0x30, 0x32, 0x34, 0x36, 0x38, 0x3A, 0x3C, 0x3E,
	0x40, 0x42, 0x44, 0x46, 0x48, 0x4A, 0x4C, 0x50, 0x52, 0x54,
	/* DMA 0-3: source lo/hi, destination lo/hi, count, control */
	0xB0, 0xB2, 0xB4, 0xB6, 0xB8, 0xBA, 0xBC, 0xBE, 0xC0, 0xC2, 0xC4, 0xC6,
	0xC8, 0xCA, 0xCC, 0xCE, 0xD0, 0xD2, 0xD4, 0xD6, 0xD8, 0xDA, 0xDC, 0xDE,
	/* timers 0-3: counter, control */
	0x100, 0x102, 0x104, 0x106, 0x108, 0x10A, 0x10C, 0x10E,
	0x130, 0x200, 0x202, 0x208,
};

struct Reader {
	const uint8_t* data;
	size_t size;
	size_t pos;
	bool overrun;
};

static void failf(char* err, size_t len, const char* fmt, ...) {
	va_list ap;
	va_start(ap, fmt);
	vsnprintf(err, len, fmt, ap);
	va_end(ap);
}

static const uint8_t* take(struct Reader* r, size_t n) {
	if (r->pos + n > r->size) {
		r->overrun = true;
		return NULL;
	}
	const uint8_t* p = r->data + r->pos;
	r->pos += n;
	return p;
}

static uint32_t takeUint(struct Reader* r, unsigned bytes) {
	const uint8_t* p = take(r, bytes);
	uint32_t v = 0;
	for (unsigned i = 0; p && i < bytes; ++i) {
		v |= (uint32_t) p[i] << (8 * i);
	}
	return v;
}

static uint8_t* takeCopy(struct Reader* r, size_t n) {
	const uint8_t* p = take(r, n);
	if (!p) {
		return NULL;
	}
	uint8_t* copy = malloc(n);
	if (copy) {
		memcpy(copy, p, n);
	}
	return copy;
}

static uint8_t* inflateFile(const char* path, size_t* size) {
	gzFile f = gzopen(path, "rb");
	if (!f) {
		return NULL;
	}
	size_t cap = 1 << 22, len = 0;
	uint8_t* buf = malloc(cap);
	int n;
	while (buf && (n = gzread(f, buf + len, (unsigned) (cap - len))) > 0) {
		len += (size_t) n;
		if (len == cap) {
			cap *= 2;
			buf = realloc(buf, cap);
		}
	}
	gzclose(f);
	*size = len;
	return buf;
}

/* The 77 register-like fields, then the scalar block. */
static void readVariables(struct Reader* r, struct VbaState* s) {
	for (size_t i = 0; i < sizeof(kRegs) / sizeof(kRegs[0]); ++i) {
		s->io[kRegs[i] >> 1] = (uint16_t) takeUint(r, 2);
	}
	for (int t = 0; t < 4; ++t) {
		s->timerCounter[t] = s->io[(0x100 + 4 * t) >> 1];
	}
	s->holdState = takeUint(r, 1);
	takeUint(r, 4); /* holdType */
	s->lcdTicks = (int32_t) takeUint(r, 4);
	for (int t = 0; t < 4; ++t) {
		takeUint(r, 1); /* on: redundant with the control register */
		s->timerTicks[t] = (int32_t) takeUint(r, 4);
		s->timerReload[t] = (uint16_t) takeUint(r, 4);
		takeUint(r, 4); /* clock shift: redundant with the control register */
	}
	for (int d = 0; d < 4; ++d) {
		s->dmaSource[d] = takeUint(r, 4);
		s->dmaDest[d] = takeUint(r, 4);
	}
	takeUint(r, 2); /* fxOn, windowOn */
	s->flagN = takeUint(r, 1);
	s->flagC = takeUint(r, 1);
	s->flagZ = takeUint(r, 1);
	s->flagV = takeUint(r, 1);
	s->armState = takeUint(r, 1);
	s->armIrqEnable = takeUint(r, 1);
	s->armNextPC = takeUint(r, 4);
	s->armMode = takeUint(r, 4);
	s->saveType = (int32_t) takeUint(r, 4);
}

static bool readFlash(struct Reader* r, struct VbaState* s, uint32_t version) {
	if (version < 7) {
		return true; /* older layouts carry a fixed 64K chip: not needed */
	}
	takeUint(r, 4); /* flash state machine: idle in every sample we have */
	takeUint(r, 4);
	uint32_t size = takeUint(r, 4);
	takeUint(r, 4); /* bank */
	s->flash = takeCopy(r, SIZE_FLASH_MAX);
	s->flashSize = (size == 0x10000 || size == 0x20000) ? (int32_t) size : 0;
	return s->flash != NULL;
}

static bool readBlocks(struct Reader* r, struct VbaState* s, uint32_t version) {
	takeUint(r, 4); /* stopState */
	takeUint(r, 4); /* irqTicks */
	if (version >= 11) {
		take(r, 16 + 16);
	}
	if (version >= 12) {
		takeUint(r, 4);
	}
	s->iwram = takeCopy(r, SIZE_IWRAM);
	s->pram = takeCopy(r, SIZE_PRAM);
	s->wram = takeCopy(r, SIZE_EWRAM);
	s->vram = takeCopy(r, SIZE_VRAM_VBA);
	s->oam = takeCopy(r, SIZE_OAM_VBA);
	take(r, version < 6 ? 4 * 240 * 160 : 4 * 241 * 162);
	const uint8_t* ioMem = take(r, SIZE_IO);
	if (!s->iwram || !s->pram || !s->wram || !s->vram || !s->oam || !ioMem) {
		return false;
	}
	/* Sound, link and other registers exist only in the raw I/O block; the
	 * named variables read earlier override it afterwards. */
	uint16_t named[0x200];
	memcpy(named, s->io, sizeof(named));
	memcpy(s->io, ioMem, SIZE_IO);
	for (size_t i = 0; i < sizeof(kRegs) / sizeof(kRegs[0]); ++i) {
		s->io[kRegs[i] >> 1] = named[kRegs[i] >> 1];
	}
	take(r, 16 + 1 + 512 + 16); /* EEPROM scalars and buffers */
	if (version >= 3) {
		take(r, 4 + 8192);
	}
	return readFlash(r, s, version) && !r->overrun;
}

bool vbaStateRead(const char* path, struct VbaState* out, char* err, size_t errLen) {
	memset(out, 0, sizeof(*out));
	size_t size = 0;
	uint8_t* data = inflateFile(path, &size);
	if (!data || size < 512) {
		free(data);
		failf(err, errLen, "%s: cannot read as a gzip-compressed VBA state", path);
		return false;
	}
	struct Reader r = { data, size, 0, false };
	out->version = takeUint(&r, 4);
	if (out->version < 7 || out->version > LAST_KNOWN_VERSION) {
		failf(err, errLen, "%s: VBA state version %u is not supported (verified: %u)", path, out->version,
		      LAST_VERIFIED_VERSION);
		free(data);
		return false;
	}
	if (out->version != LAST_VERIFIED_VERSION) {
		fprintf(stderr, "warning: VBA state version %u parsed from the documented layout but never verified\n",
		        out->version);
	}
	memcpy(out->title, take(&r, 16), 16);
	takeUint(&r, 4); /* usesBios */
	for (int i = 0; i < 45; ++i) {
		out->reg[i] = takeUint(&r, 4);
	}
	readVariables(&r, out);
	bool ok = readBlocks(&r, out, out->version);
	free(data);
	if (!ok) {
		vbaStateFree(out);
		failf(err, errLen, "%s: truncated or unexpected VBA state layout", path);
	}
	return ok;
}

void vbaStateFree(struct VbaState* s) {
	free(s->flash);
	free(s->iwram);
	free(s->pram);
	free(s->wram);
	free(s->vram);
	free(s->oam);
	memset(s, 0, sizeof(*s));
}

const uint8_t* vbaStateSaveData(const struct VbaState* s, size_t* size) {
	if (s->saveType == 3 && s->flashSize) { /* VBA: 3 = flash */
		*size = (size_t) s->flashSize;
		return s->flash;
	}
	if (s->saveType == 2) { /* SRAM: the chip image sits at the start of the flash buffer */
		*size = 0x8000;
		return s->flash;
	}
	return NULL;
}

/* ---- conversion into an mGBA state ---------------------------------- */

/* mGBA register-bank slots: 0 user/system, 1 FIQ, 2 IRQ, 3 SVC, 4 ABT, 5 UND. */
static void convertCpu(struct GBASerializedState* st, const struct VbaState* s) {
	for (int i = 0; i < 16; ++i) {
		st->cpu.gprs[i] = (int32_t) s->reg[i];
	}
	uint32_t cpsr = s->armMode | (s->reg[16] & 0x40u);
	cpsr |= s->flagN ? 1u << 31 : 0;
	cpsr |= s->flagZ ? 1u << 30 : 0;
	cpsr |= s->flagC ? 1u << 29 : 0;
	cpsr |= s->flagV ? 1u << 28 : 0;
	cpsr |= s->armIrqEnable ? 0 : 0x80u;
	cpsr |= s->armState ? 0 : 0x20u;
	st->cpu.cpsr.packed = cpsr;
	st->cpu.spsr.packed = s->reg[17];
	/* VBA keeps the live mode's r13/r14 in reg[13..14]; every other bank is
	 * parked in its own slot, which is also how mGBA parks them. */
	static const struct { int bank, sp, lr, spsr; } kBanks[] = {
		{ 0, 26, 27, -1 }, { 1, 42, 43, 44 }, { 2, 18, 19, 20 },
		{ 3, 28, 29, 30 }, { 4, 31, 32, 33 }, { 5, 34, 35, 36 },
	};
	for (size_t b = 0; b < sizeof(kBanks) / sizeof(kBanks[0]); ++b) {
		st->cpu.bankedRegisters[kBanks[b].bank][0] = (int32_t) s->reg[kBanks[b].sp];
		st->cpu.bankedRegisters[kBanks[b].bank][1] = (int32_t) s->reg[kBanks[b].lr];
		if (kBanks[b].spsr >= 0) {
			st->cpu.bankedSPSRs[kBanks[b].bank] = (int32_t) s->reg[kBanks[b].spsr];
		}
	}
	for (int i = 0; i < 5; ++i) {
		st->cpu.bankedRegisters[1][2 + i] = (int32_t) s->reg[37 + i]; /* r8-r12 of FIQ mode */
	}
}

static uint32_t fetchOpcode(struct mCore* core, const struct VbaState* s, uint32_t addr, bool thumb) {
	const uint8_t* p = NULL;
	if (addr >> 24 == 2) {
		p = s->wram + (addr & (SIZE_EWRAM - 1));
	} else if (addr >> 24 == 3) {
		p = s->iwram + (addr & (SIZE_IWRAM - 1));
	}
	if (!p) {
		return thumb ? core->busRead16(core, addr) : core->busRead32(core, addr);
	}
	return thumb ? (uint32_t) (p[0] | p[1] << 8) : (uint32_t) (p[0] | p[1] << 8 | p[2] << 16 | (uint32_t) p[3] << 24);
}

static void convertMemory(struct GBASerializedState* st, const struct VbaState* s) {
	memcpy(st->iwram, s->iwram, SIZE_IWRAM);
	memcpy(st->wram, s->wram, SIZE_EWRAM);
	memcpy(st->pram, s->pram, SIZE_PRAM);
	memcpy(st->oam, s->oam, SIZE_OAM_VBA);
	memcpy(st->vram, s->vram, sizeof(st->vram)); /* mGBA keeps 96 KiB */
	memcpy(st->io, s->io, sizeof(st->io));
}

static void convertTimers(struct GBASerializedState* st, const struct VbaState* s) {
	static const int kPrescaleBits[4] = { 0, 6, 8, 10 };
	for (int t = 0; t < 4; ++t) {
		uint16_t control = s->io[(0x102 + 4 * t) >> 1];
		GBATimerFlags flags = 0;
		flags = GBATimerFlagsSetPrescaleBits(flags, kPrescaleBits[control & 3]);
		flags = GBATimerFlagsTestFillCountUp(flags, t > 0 && (control & 4));
		flags = GBATimerFlagsTestFillDoIrq(flags, control & 0x40);
		flags = GBATimerFlagsTestFillEnable(flags, control & 0x80);
		st->timers[t].reload = s->timerReload[t];
		st->timers[t].flags = flags;
		st->timers[t].lastEvent = 0; /* counter value is "as of now" */
		st->timers[t].nextEvent = s->timerTicks[t] > 0 ? (uint32_t) s->timerTicks[t] : 1;
		st->io[(0x100 + 4 * t) >> 1] = s->timerCounter[t];
	}
}

static void convertDma(struct GBASerializedState* st, const struct VbaState* s) {
	for (int d = 0; d < 4; ++d) {
		/* Waiting (VBlank/HBlank) transfers keep nextCount at zero; mGBA
		 * arms them itself when the trigger comes. */
		st->dma[d].nextSource = s->dmaSource[d];
		st->dma[d].nextDest = s->dmaDest[d];
		st->dma[d].nextCount = 0;
		st->dma[d].when = 0;
	}
}

/* VBA draws for 1008 cycles then rests 224; mGBA draws for 960 then rests 272. */
static void convertVideo(struct GBASerializedState* st, const struct VbaState* s) {
	bool inHblank = s->io[0x04 >> 1] & 2;
	int32_t next = inHblank ? s->lcdTicks : s->lcdTicks - 48;
	st->video.nextEvent = next < 1 ? 1 : next;
	st->video.flags = GBASerializedVideoFlagsSetMode(0, inHblank ? 1 : 2);
}

static void convertMisc(struct GBASerializedState* st, const struct VbaState* s) {
	GBASerializedMiscFlags misc = st->miscFlags;
	misc = GBASerializedMiscFlagsSetHalted(misc, s->holdState);
	uint16_t ie = s->io[0x200 >> 1], iflags = s->io[0x202 >> 1], ime = s->io[0x208 >> 1];
	if ((ie & iflags) && (ime & 1) && s->armIrqEnable) {
		misc = GBASerializedMiscFlagsFillIrqPending(misc);
		st->nextIrq = 1;
	} else {
		misc = GBASerializedMiscFlagsClearIrqPending(misc);
	}
	misc = GBASerializedMiscFlagsClearBlocked(misc);
	st->miscFlags = misc;
}

bool vbaStateApply(struct mCore* core, const struct VbaState* s, char* err, size_t errLen) {
	if (s->armMode == 0x11) {
		failf(err, errLen, "state taken in FIQ mode: not supported");
		return false;
	}
	for (int i = 0; i < 16; ++i) {
		if ((uint8_t) s->title[i] != core->busRead8(core, 0x080000A0 + i)) {
			failf(err, errLen, "this state belongs to another game (title/code bytes differ)");
			return false;
		}
	}
	size_t size = core->stateSize(core);
	struct GBASerializedState* st = malloc(size);
	if (!st || !core->saveState(core, st)) {
		free(st);
		failf(err, errLen, "cannot build the base mGBA state");
		return false;
	}
	convertCpu(st, s);
	convertMemory(st, s);
	convertTimers(st, s);
	convertDma(st, s);
	convertVideo(st, s);
	convertMisc(st, s);
	st->cpu.cycles = 0;
	st->cpu.nextEvent = 0;
	st->masterCycles = 0;
	st->globalCycles = 0;
	st->biosPrefetch = 0;
	st->cpuPrefetch[0] = fetchOpcode(core, s, s->armNextPC, !s->armState);
	st->cpuPrefetch[1] = fetchOpcode(core, s, s->armNextPC + (s->armState ? 4 : 2), !s->armState);
	st->lastPrefetchedPc = s->reg[15];
	bool ok = core->loadState(core, st);
	if (!ok) {
		failf(err, errLen, "mGBA rejected the converted state");
	}
	free(st);
	return ok;
}
