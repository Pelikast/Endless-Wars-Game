/* Write watchpoints and execution breakpoints on top of libmgba's debugger,
 * logging one line per hit instead of stopping. */
#ifndef EW_TRACE_H
#define EW_TRACE_H

#include <mgba/core/core.h>
#include <mgba/debugger/debugger.h>

#include <stdint.h>
#include <stdio.h>

#define TRACE_MAX_WORDS 16

struct Trace {
	struct mCore* core;
	struct mDebugger debugger;
	FILE* out;
	uint32_t words[TRACE_MAX_WORDS]; /* extra addresses logged at every hit */
	int wordCount;
	uint32_t frame; /* frames run since the run started, for the log */
	uint64_t hits;
	uint64_t maxHits; /* 0 = unlimited */
	bool stop; /* set once maxHits is reached */
	bool active; /* a watchpoint or breakpoint exists */
	void (*onHit)(struct Trace*, void* context);
	void* hitContext;
};

void traceInit(struct Trace* trace, struct mCore* core, FILE* out);
/* Watch every byte of [address, address + length). Returns false when the
 * range is too long (each byte costs a comparison on every memory access). */
bool traceWatchWrite(struct Trace* trace, uint32_t address, uint32_t length);
void traceBreak(struct Trace* trace, uint32_t address);
/* Runs one video frame, or less when maxHits is reached. */
void traceRunFrame(struct Trace* trace);

#endif
