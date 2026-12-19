#include "trace.h"

#include <mgba/internal/arm/arm.h>

#include <string.h>

#define MAX_WATCH_BYTES 4096

static struct ARMCore* cpuOf(struct Trace* trace) {
	return trace->core->cpu;
}

/* While an instruction executes, r15 already holds its address plus two
 * instruction widths (the pipeline), which is the value the program sees. */
static uint32_t executingPc(struct ARMCore* cpu) {
	return cpu->gprs[ARM_PC] - 2 * (cpu->cpsr.t ? 2 : 4);
}

/* After a step, r15 is one width past the instruction about to run. */
static uint32_t nextPc(struct ARMCore* cpu) {
	return cpu->gprs[ARM_PC] - (cpu->cpsr.t ? 2 : 4);
}

static void logCommon(struct Trace* trace, const char* kind, uint32_t pc) {
	struct ARMCore* cpu = cpuOf(trace);
	fprintf(trace->out, "frame=%u %s pc=0x%08X lr=0x%08X", trace->frame, kind, pc, cpu->gprs[ARM_LR]);
}

static void logWords(struct Trace* trace) {
	for (int i = 0; i < trace->wordCount; ++i) {
		fprintf(trace->out, " [0x%08X]=0x%08X", trace->words[i], trace->core->rawRead32(trace->core, trace->words[i], -1));
	}
	fputc('\n', trace->out);
}

static void onEntered(struct mDebugger* debugger, enum mDebuggerEntryReason reason, struct mDebuggerEntryInfo* info) {
	struct Trace* trace = (struct Trace*) ((char*) debugger - offsetof(struct Trace, debugger));
	struct ARMCore* cpu = cpuOf(trace);
	if (reason == DEBUGGER_ENTER_WATCHPOINT) {
		logCommon(trace, "write", executingPc(cpu));
		fprintf(trace->out, " addr=0x%08X old=0x%X new=0x%X", info->address, info->type.wp.oldValue, info->type.wp.newValue);
	} else if (reason == DEBUGGER_ENTER_BREAKPOINT) {
		logCommon(trace, "break", nextPc(cpu));
		fprintf(trace->out, " r0=0x%X r1=0x%X r2=0x%X r3=0x%X sp=0x%08X", cpu->gprs[0], cpu->gprs[1], cpu->gprs[2],
		        cpu->gprs[3], cpu->gprs[ARM_SP]);
	} else {
		return;
	}
	logWords(trace);
	++trace->hits;
	if (trace->onHit) {
		trace->onHit(trace, trace->hitContext);
	}
	if (trace->maxHits && trace->hits >= trace->maxHits) {
		trace->stop = true;
	}
}

void traceInit(struct Trace* trace, struct mCore* core, FILE* out) {
	memset(trace, 0, sizeof(*trace));
	trace->core = core;
	trace->out = out;
	trace->debugger.type = DEBUGGER_CUSTOM;
	trace->debugger.entered = onEntered;
	mDebuggerAttach(&trace->debugger, core);
}

bool traceWatchWrite(struct Trace* trace, uint32_t address, uint32_t length) {
	if (length == 0 || length > MAX_WATCH_BYTES) {
		return false;
	}
	struct mDebuggerPlatform* platform = trace->debugger.platform;
	for (uint32_t i = 0; i < length; ++i) {
		struct mWatchpoint wp = { .address = address + i, .segment = -1, .type = WATCHPOINT_WRITE };
		platform->setWatchpoint(platform, &wp);
	}
	trace->active = true;
	return true;
}

void traceBreak(struct Trace* trace, uint32_t address) {
	struct mDebuggerPlatform* platform = trace->debugger.platform;
	struct mBreakpoint bp = { .address = address, .segment = -1, .type = BREAKPOINT_HARDWARE };
	platform->setBreakpoint(platform, &bp);
	trace->active = true;
}

void traceRunFrame(struct Trace* trace) {
	struct mDebugger* debugger = &trace->debugger;
	uint32_t frame = trace->core->frameCounter(trace->core);
	do {
		mDebuggerRun(debugger);
	} while (!trace->stop && trace->core->frameCounter(trace->core) == frame);
}
