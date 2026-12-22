/* ewmgba: headless, scriptable mGBA harness for differential tests of the
 * Endless Wars AI against the real Advance Wars ROMs.
 *
 * Licence: GPL-3.0 (Endless Wars). Links against libmgba (MPL-2.0). The ROMs,
 * saves and states it reads are never copied into the repository. */
#include "sgm.h"
#include "trace.h"
#include "units.h"

#include <mgba-util/vfs.h>
#include <mgba/core/core.h>
#include <mgba/core/log.h>
#include <mgba/core/serialize.h>
#include <mgba/gba/core.h>
#include <mgba/internal/arm/arm.h>
#include <mgba/internal/gba/input.h>

#include <ctype.h>
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_ITEMS 32
#define DEFAULT_HOLD 4

struct Range {
	uint32_t address;
	uint32_t length;
	const char* file; /* NULL: print as hex */
};

struct Press {
	uint32_t frame;
	uint32_t keys;
	uint32_t hold;
};

/* A byte written into memory just before frame `frame` runs. */
struct Poke {
	uint32_t frame;
	uint32_t address;
	uint8_t value;
};

struct Options {
	const char *rom, *sav, *state, *inputFile, *screenshot, *saveState, *logFile;
	struct Press presses[256];
	int pressCount;
	struct Poke pokes[MAX_ITEMS];
	int pokeCount;
	uint32_t frames;
	bool untilChange;
	uint32_t changeAddress, changeSize;
	struct Range watches[MAX_ITEMS], dumps[MAX_ITEMS];
	int watchCount, dumpCount;
	uint32_t breaks[MAX_ITEMS];
	int breakCount;
	uint32_t words[TRACE_MAX_WORDS];
	int wordCount;
	uint64_t maxHits;
	bool units, unitsOnHit;
	struct ShotAt {
		uint32_t frame;
		const char* file;
	} shots[MAX_ITEMS];
	int shotCount;
};

static void die(const char* fmt, ...) {
	va_list ap;
	va_start(ap, fmt);
	fprintf(stderr, "ewmgba: ");
	vfprintf(stderr, fmt, ap);
	fputc('\n', stderr);
	va_end(ap);
	exit(1);
}

static void usage(void) {
	puts("ewmgba - headless mGBA harness (Endless Wars research tool)\n"
	     "\n"
	     "  ewmgba --rom FILE.gba [options]\n"
	     "\n"
	     "Loading\n"
	     "  --rom FILE           GBA ROM (required)\n"
	     "  --sav FILE           battery save, read only (never written back)\n"
	     "  --state FILE         .sgm (VisualBoyAdvance) or mGBA .ss* state; an .sgm\n"
	     "                       also supplies the battery data when --sav is absent\n"
	     "Running\n"
	     "  --frames N           frames to run after loading (default 60)\n"
	     "  --press F:KEYS[:H]   hold KEYS (A,B,SELECT,START,RIGHT,LEFT,UP,DOWN,R,L joined\n"
	     "                       by '+') from frame F for H frames (default 4); repeatable\n"
	     "  --input FILE         same, one 'F:KEYS[:H]' per line; '#' starts a comment\n"
	     "  --poke F:A:V         write the byte V at address A before frame F; repeatable\n"
	     "  --until-change A:S   stop when the S-byte (1, 2 or 4) value at address A changes\n"
	     "  --stop-after-hits N  stop after N watchpoint/breakpoint hits\n"
	     "Tracing (one log line per hit; the run continues)\n"
	     "  --watch-write A[:L]  log writes to [A, A+L), L defaults to 1 (max 4096)\n"
	     "  --break A            log registers when the instruction at A is about to run\n"
	     "  --log-words A,B,..   extra 32-bit words logged at every hit\n"
	     "  --units-on-hit       also print the unit table at every hit\n"
	     "Output\n"
	     "  --units              print the unit table when the run ends (AW1 US; see\n"
	     "                       --units-base for other ROMs)\n"
	     "  --units-base ADDR    address of the 12-byte unit records (army 1, slot 0)\n"
	     "  --dump A:L[:FILE]    at the end write L bytes from A to FILE, or print hex\n"
	     "  --screenshot FILE    PNG of the final frame\n"
	     "  --screenshot-at F:FILE  PNG at frame F; repeatable\n"
	     "  --save-state FILE    write an mGBA state (PNG-wrapped, loadable in mGBA itself)\n"
	     "  --log FILE           send the log lines to FILE instead of stdout\n"
	     "Numbers accept 0x hex. Frame numbers count from the first frame after loading.");
}

static uint32_t parseNum(const char* s, const char* what) {
	char* end = NULL;
	errno = 0;
	unsigned long v = strtoul(s, &end, 0);
	if (errno || end == s || (*end && *end != ':' && *end != ',')) {
		die("bad %s: '%s'", what, s);
	}
	return (uint32_t) v;
}

static const char* skipField(const char* s) {
	const char* c = strchr(s, ':');
	return c ? c + 1 : NULL;
}

static uint32_t parseKeys(const char* s) {
	static const char* const names[] = { "A", "B", "SELECT", "START", "RIGHT", "LEFT", "UP", "DOWN", "R", "L" };
	uint32_t mask = 0;
	char buf[64];
	snprintf(buf, sizeof(buf), "%s", s);
	for (char* tok = strtok(buf, "+,"); tok; tok = strtok(NULL, "+,")) {
		for (char* c = tok; *c; ++c) {
			*c = (char) toupper((unsigned char) *c);
		}
		int key = -1;
		for (int i = 0; i < GBA_KEY_MAX; ++i) {
			if (strcmp(tok, names[i]) == 0) {
				key = i;
			}
		}
		if (key < 0) {
			die("unknown key '%s'", tok);
		}
		mask |= 1u << key;
	}
	return mask;
}

static void addPress(struct Options* o, const char* spec) {
	if (o->pressCount >= 256) {
		die("too many key presses");
	}
	const char* keys = skipField(spec);
	if (!keys) {
		die("bad press '%s' (expected F:KEYS[:H])", spec);
	}
	struct Press* p = &o->presses[o->pressCount++];
	p->frame = parseNum(spec, "press frame");
	const char* hold = skipField(keys);
	char keyBuf[64];
	snprintf(keyBuf, sizeof(keyBuf), "%.*s", hold ? (int) (hold - keys - 1) : (int) strlen(keys), keys);
	p->keys = parseKeys(keyBuf);
	p->hold = hold ? parseNum(hold, "press hold") : DEFAULT_HOLD;
}

static void addPoke(struct Options* o, const char* spec) {
	const char* address = skipField(spec);
	const char* value = address ? skipField(address) : NULL;
	if (!value || o->pokeCount >= MAX_ITEMS) {
		die("bad --poke '%s' (expected F:ADDR:VALUE)", spec);
	}
	struct Poke* p = &o->pokes[o->pokeCount++];
	p->frame = parseNum(spec, "poke frame");
	p->address = parseNum(address, "poke address");
	p->value = (uint8_t) parseNum(value, "poke value");
}

static void loadInputFile(struct Options* o, const char* path) {
	FILE* f = fopen(path, "r");
	if (!f) {
		die("cannot open input file %s", path);
	}
	char line[256];
	while (fgets(line, sizeof(line), f)) {
		char* hash = strchr(line, '#');
		if (hash) {
			*hash = 0;
		}
		char* s = line;
		while (isspace((unsigned char) *s)) {
			++s;
		}
		size_t n = strlen(s);
		while (n && isspace((unsigned char) s[n - 1])) {
			s[--n] = 0;
		}
		if (n) {
			addPress(o, s);
		}
	}
	fclose(f);
}

static void addRange(struct Range* list, int* count, const char* spec, bool wantFile) {
	if (*count >= MAX_ITEMS) {
		die("too many ranges");
	}
	struct Range* r = &list[(*count)++];
	r->address = parseNum(spec, "address");
	const char* len = skipField(spec);
	r->length = len ? parseNum(len, "length") : 1;
	const char* file = len ? skipField(len) : NULL;
	r->file = wantFile ? file : NULL;
}

static const char* needArg(int argc, char** argv, int* i) {
	if (*i + 1 >= argc) {
		die("%s needs a value", argv[*i]);
	}
	return argv[++*i];
}

static void parseWords(struct Options* o, const char* list) {
	char buf[256];
	snprintf(buf, sizeof(buf), "%s", list);
	for (char* tok = strtok(buf, ","); tok; tok = strtok(NULL, ",")) {
		if (o->wordCount >= TRACE_MAX_WORDS) {
			die("too many --log-words");
		}
		o->words[o->wordCount++] = parseNum(tok, "word address");
	}
}

static void parseArgs(struct Options* o, int argc, char** argv) {
	o->frames = 60;
	for (int i = 1; i < argc; ++i) {
		const char* a = argv[i];
		if (!strcmp(a, "--help") || !strcmp(a, "-h")) {
			usage();
			exit(0);
		} else if (!strcmp(a, "--rom")) {
			o->rom = needArg(argc, argv, &i);
		} else if (!strcmp(a, "--sav")) {
			o->sav = needArg(argc, argv, &i);
		} else if (!strcmp(a, "--state")) {
			o->state = needArg(argc, argv, &i);
		} else if (!strcmp(a, "--frames")) {
			o->frames = parseNum(needArg(argc, argv, &i), "frame count");
		} else if (!strcmp(a, "--press")) {
			addPress(o, needArg(argc, argv, &i));
		} else if (!strcmp(a, "--input")) {
			loadInputFile(o, needArg(argc, argv, &i));
		} else if (!strcmp(a, "--poke")) {
			addPoke(o, needArg(argc, argv, &i));
		} else if (!strcmp(a, "--until-change")) {
			const char* v = needArg(argc, argv, &i);
			o->untilChange = true;
			o->changeAddress = parseNum(v, "address");
			const char* size = skipField(v);
			o->changeSize = size ? parseNum(size, "size") : 1;
			if (o->changeSize != 1 && o->changeSize != 2 && o->changeSize != 4) {
				die("--until-change size must be 1, 2 or 4");
			}
		} else if (!strcmp(a, "--stop-after-hits")) {
			o->maxHits = parseNum(needArg(argc, argv, &i), "hit count");
		} else if (!strcmp(a, "--watch-write")) {
			addRange(o->watches, &o->watchCount, needArg(argc, argv, &i), false);
		} else if (!strcmp(a, "--break")) {
			if (o->breakCount >= MAX_ITEMS) {
				die("too many --break");
			}
			o->breaks[o->breakCount++] = parseNum(needArg(argc, argv, &i), "address");
		} else if (!strcmp(a, "--log-words")) {
			parseWords(o, needArg(argc, argv, &i));
		} else if (!strcmp(a, "--units")) {
			o->units = true;
		} else if (!strcmp(a, "--units-base")) {
			unitsSetBase(parseNum(needArg(argc, argv, &i), "address"));
		} else if (!strcmp(a, "--units-on-hit")) {
			o->unitsOnHit = true;
		} else if (!strcmp(a, "--dump")) {
			addRange(o->dumps, &o->dumpCount, needArg(argc, argv, &i), true);
		} else if (!strcmp(a, "--screenshot")) {
			o->screenshot = needArg(argc, argv, &i);
		} else if (!strcmp(a, "--screenshot-at")) {
			const char* v = needArg(argc, argv, &i);
			const char* file = skipField(v);
			if (!file || o->shotCount >= MAX_ITEMS) {
				die("bad --screenshot-at '%s' (expected F:FILE)", v);
			}
			o->shots[o->shotCount].frame = parseNum(v, "frame");
			o->shots[o->shotCount++].file = file;
		} else if (!strcmp(a, "--save-state")) {
			o->saveState = needArg(argc, argv, &i);
		} else if (!strcmp(a, "--log")) {
			o->logFile = needArg(argc, argv, &i);
		} else {
			die("unknown option '%s' (try --help)", a);
		}
	}
	if (!o->rom) {
		die("--rom is required (try --help)");
	}
}

/* ---- core set-up ----------------------------------------------------- */

struct Machine {
	struct mCore* core;
	color_t* pixels;
	unsigned width, height;
};

/* mGBA logs every DMA and BIOS call at INFO level; keep only the problems. */
static void quietLog(struct mLogger* logger, int category, enum mLogLevel level, const char* format, va_list args) {
	(void) logger;
	if (level & (mLOG_FATAL | mLOG_ERROR | mLOG_WARN)) {
		fprintf(stderr, "mgba[%s]: ", mLogCategoryName(category));
		vfprintf(stderr, format, args);
		fputc('\n', stderr);
	}
}

static void openCore(struct Machine* m, const char* rom) {
	static struct mLogger logger = { .log = quietLog };
	mLogSetDefaultLogger(&logger);
	m->core = GBACoreCreate();
	if (!m->core || !m->core->init(m->core)) {
		die("cannot create the GBA core");
	}
	mCoreInitConfig(m->core, NULL);
	if (!mCoreLoadFile(m->core, rom)) {
		die("cannot load ROM %s", rom);
	}
	m->core->desiredVideoDimensions(m->core, &m->width, &m->height);
	m->pixels = calloc((size_t) m->width * m->height, sizeof(color_t));
	m->core->setVideoBuffer(m->core, m->pixels, m->width);
}

static void loadBatteryFile(struct mCore* core, const char* path) {
	struct VFile* vf = VFileOpen(path, O_RDONLY);
	if (!vf) {
		die("cannot open save %s", path);
	}
	/* Temporary: the file in roms/ must never be modified. */
	if (!core->loadTemporarySave(core, vf)) {
		die("cannot use save %s", path);
	}
}

static void loadBatteryData(struct mCore* core, const uint8_t* data, size_t size) {
	struct VFile* vf = VFileMemChunk(data, size);
	if (!vf || !core->loadTemporarySave(core, vf)) {
		die("cannot use the save data embedded in the state");
	}
}

static bool hasSuffix(const char* s, const char* suffix) {
	size_t a = strlen(s), b = strlen(suffix);
	return a >= b && strcasecmp(s + a - b, suffix) == 0;
}

static void loadState(struct Machine* m, const struct Options* o) {
	char err[256];
	struct VbaState vba;
	bool isSgm = o->state && hasSuffix(o->state, ".sgm");
	if (isSgm && !vbaStateRead(o->state, &vba, err, sizeof(err))) {
		die("%s", err);
	}
	if (o->sav) {
		loadBatteryFile(m->core, o->sav);
	} else if (isSgm) {
		size_t size = 0;
		const uint8_t* data = vbaStateSaveData(&vba, &size);
		if (data) {
			loadBatteryData(m->core, data, size);
		}
	}
	m->core->reset(m->core);
	/* One frame so that every subsystem is initialised before it is replaced. */
	m->core->runFrame(m->core);
	if (isSgm) {
		if (!vbaStateApply(m->core, &vba, err, sizeof(err))) {
			die("%s", err);
		}
		vbaStateFree(&vba);
	} else if (o->state) {
		struct VFile* vf = VFileOpen(o->state, O_RDONLY);
		int flags = SAVESTATE_RTC | (o->sav ? 0 : SAVESTATE_SAVEDATA);
		if (!vf || !mCoreLoadStateNamed(m->core, vf, flags)) {
			die("cannot load state %s", o->state);
		}
		vf->close(vf);
	}
}

/* ---- run ------------------------------------------------------------- */

static void writeScreenshot(struct Machine* m, const char* path) {
	struct VFile* vf = VFileOpen(path, O_WRONLY | O_CREAT | O_TRUNC);
	if (!vf || !mCoreTakeScreenshotVF(m->core, vf)) {
		die("cannot write screenshot %s", path);
	}
	vf->close(vf);
}

static uint32_t readSized(struct mCore* core, uint32_t address, uint32_t size) {
	switch (size) {
	case 1:
		return core->rawRead8(core, address, -1);
	case 2:
		return core->rawRead16(core, address, -1);
	default:
		return core->rawRead32(core, address, -1);
	}
}

static uint32_t keysForFrame(const struct Options* o, uint32_t frame) {
	uint32_t keys = 0;
	for (int i = 0; i < o->pressCount; ++i) {
		if (frame >= o->presses[i].frame && frame < o->presses[i].frame + o->presses[i].hold) {
			keys |= o->presses[i].keys;
		}
	}
	return keys;
}

static void dumpRanges(struct Machine* m, const struct Options* o) {
	for (int i = 0; i < o->dumpCount; ++i) {
		const struct Range* r = &o->dumps[i];
		uint8_t* buf = malloc(r->length);
		for (uint32_t b = 0; b < r->length; ++b) {
			buf[b] = (uint8_t) m->core->rawRead8(m->core, r->address + b, -1);
		}
		if (r->file) {
			FILE* f = fopen(r->file, "wb");
			if (!f || fwrite(buf, 1, r->length, f) != r->length) {
				die("cannot write %s", r->file);
			}
			fclose(f);
		} else {
			for (uint32_t b = 0; b < r->length; ++b) {
				if (b % 16 == 0) {
					printf("%s%08X:", b ? "\n" : "", r->address + b);
				}
				printf(" %02X", buf[b]);
			}
			putchar('\n');
		}
		free(buf);
	}
}

static void onHitPrintUnits(struct Trace* trace, void* context) {
	(void) context;
	(void) unitsPrint(trace->core, trace->out);
}

static void setupTrace(struct Trace* t, struct Machine* m, const struct Options* o, FILE* out) {
	traceInit(t, m->core, out);
	t->maxHits = o->maxHits;
	t->wordCount = o->wordCount;
	memcpy(t->words, o->words, sizeof(o->words));
	if (o->unitsOnHit) {
		t->onHit = onHitPrintUnits;
	}
	for (int i = 0; i < o->watchCount; ++i) {
		if (!traceWatchWrite(t, o->watches[i].address, o->watches[i].length)) {
			die("--watch-write length must be 1..4096");
		}
	}
	for (int i = 0; i < o->breakCount; ++i) {
		traceBreak(t, o->breaks[i]);
	}
}

int main(int argc, char** argv) {
	struct Options o;
	memset(&o, 0, sizeof(o));
	parseArgs(&o, argc, argv);
	FILE* out = o.logFile ? fopen(o.logFile, "w") : stdout;
	if (!out) {
		die("cannot open log file %s", o.logFile);
	}
	struct Machine m;
	openCore(&m, o.rom);
	loadState(&m, &o);

	struct Trace trace;
	bool tracing = o.watchCount || o.breakCount;
	if (tracing) {
		setupTrace(&trace, &m, &o, out);
	}
	uint32_t before = o.untilChange ? readSized(m.core, o.changeAddress, o.changeSize) : 0;
	uint32_t frame = 0;
	for (; frame < o.frames; ++frame) {
		m.core->setKeys(m.core, keysForFrame(&o, frame));
		for (int p = 0; p < o.pokeCount; ++p) {
			if (o.pokes[p].frame == frame) {
				m.core->rawWrite8(m.core, o.pokes[p].address, -1, o.pokes[p].value);
			}
		}
		for (int s = 0; s < o.shotCount; ++s) {
			if (o.shots[s].frame == frame) {
				writeScreenshot(&m, o.shots[s].file);
			}
		}
		if (tracing) {
			trace.frame = frame;
			traceRunFrame(&trace);
			if (trace.stop) {
				fprintf(out, "stopped: %llu hits at frame %u\n", (unsigned long long) trace.hits, frame);
				break;
			}
		} else {
			m.core->runFrame(m.core);
		}
		if (o.untilChange) {
			uint32_t now = readSized(m.core, o.changeAddress, o.changeSize);
			if (now != before) {
				fprintf(out, "changed: frame=%u [0x%08X] 0x%X -> 0x%X\n", frame, o.changeAddress, before, now);
				break;
			}
		}
	}
	fprintf(out, "ran %u frames (core frame counter %u)\n", frame < o.frames ? frame + 1 : frame,
	        m.core->frameCounter(m.core));
	struct ARMCore* cpu = m.core->cpu;
	fprintf(out, "final pc=0x%08X cpsr=0x%08X\n", cpu->gprs[ARM_PC] - (cpu->cpsr.t ? 2 : 4), cpu->cpsr.packed);
	if (o.units) {
		(void) unitsPrint(m.core, out);
	}
	fflush(out);
	dumpRanges(&m, &o);
	if (o.screenshot) {
		writeScreenshot(&m, o.screenshot);
	}
	if (o.saveState) {
		struct VFile* vf = VFileOpen(o.saveState, O_WRONLY | O_CREAT | O_TRUNC);
		if (!vf || !mCoreSaveStateNamed(m.core, vf, SAVESTATE_ALL)) {
			die("cannot write state %s", o.saveState);
		}
		vf->close(vf);
	}
	if (out != stdout) {
		fclose(out);
	}
	m.core->deinit(m.core);
	return 0;
}
