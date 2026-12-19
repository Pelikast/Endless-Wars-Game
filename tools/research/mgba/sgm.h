/* VisualBoyAdvance(-M) ".sgm" save-state reader, and its conversion into an
 * mGBA save state. Written from the file layout only (no VBA code copied).
 *
 * Licence: GPL-3.0 (Endless Wars). Links against mGBA (MPL-2.0). */
#ifndef EW_SGM_H
#define EW_SGM_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

struct mCore;

/* Everything the loader needs from a VBA state. Big blocks are heap-allocated
 * by vbaStateRead and released by vbaStateFree. */
struct VbaState {
	uint32_t version;
	char title[16]; /* ROM header bytes 0xA0..0xAF: game title and code */
	uint32_t reg[45]; /* r0-r15, CPSR, SPSR, then the banked registers */
	uint16_t io[0x200]; /* I/O register image, rebuilt from VBA's variables */
	bool holdState;
	int32_t lcdTicks;
	bool armState; /* false = Thumb */
	bool armIrqEnable;
	bool flagN, flagC, flagZ, flagV;
	uint32_t armNextPC; /* address of the next instruction to execute */
	uint32_t armMode;
	int32_t saveType;
	uint16_t timerCounter[4]; /* current counter values */
	uint16_t timerReload[4];
	int32_t timerTicks[4]; /* CPU cycles until the next overflow */
	uint32_t dmaSource[4];
	uint32_t dmaDest[4];
	int32_t flashSize; /* 0 when the state carries no flash chip */
	uint8_t* flash;
	uint8_t* iwram; /* 32 KiB */
	uint8_t* pram; /* 1 KiB */
	uint8_t* wram; /* 256 KiB */
	uint8_t* vram; /* 128 KiB (mGBA keeps the first 96 KiB) */
	uint8_t* oam; /* 1 KiB */
};

/* Returns false and fills err when the file is not a state this loader knows. */
bool vbaStateRead(const char* path, struct VbaState* out, char* err, size_t errLen);
void vbaStateFree(struct VbaState* state);

/* Battery data embedded in the state (flash or SRAM image), or NULL. */
const uint8_t* vbaStateSaveData(const struct VbaState* state, size_t* size);

/* Rewrites the running core (ROM loaded, reset, at least one frame run) so
 * that it resumes exactly where the VBA state was taken. */
bool vbaStateApply(struct mCore* core, const struct VbaState* state, char* err, size_t errLen);

#endif
