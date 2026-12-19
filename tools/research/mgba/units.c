/* AW1 (US, game code AWRE) keeps every unit in a flat array of 12-byte
 * records: 4 armies x 64 slots, slot 0 of each army unused, so the address of
 * a unit is BASE + 12 * (64 * army + slot). Established from the AI queue
 * code at 0x08064278 (record = *(0x08282C2C) + 12 * id) and checked against
 * screenshots; see docs/research/emulator.md for the confidence of each field. */
#include "units.h"

#include <string.h>

#define AW1_US_UNIT_BASE 0x02019F34u
#define AW1_US_SETTINGS 0x03004310u
#define RECORD_SIZE 12u
#define SLOTS_PER_ARMY 64u
#define ARMIES 4u

/* Dual Strike numbering, which the GBA games share (packages/rom/src/gba.ts). */
static const char* const kTypeNames[] = {
	"-", "infantry", "mech", "mdTank", "megatank", "tank", "recon", "apc", "neotank", "piperunner",
	"artillery", "rockets", "stealth", "blackBomb", "antiAir", "missiles", "fighter", "bomber",
	"blackBoat", "bCopter", "tCopter", "battleship", "cruiser", "lander", "sub", "carrier", "oozium",
};

static uint32_t gBase;

void unitsSetBase(uint32_t address) {
	gBase = address;
}

static uint32_t baseFor(struct mCore* core) {
	if (gBase) {
		return gBase;
	}
	char code[16] = { 0 };
	core->getGameCode(core, code);
	return strstr(code, "AWRE") ? AW1_US_UNIT_BASE : 0;
}

static void printHeader(struct mCore* core, FILE* out, unsigned army) {
	uint32_t p = army + 1; /* the settings block numbers players from 1 */
	uint32_t s = AW1_US_SETTINGS;
	fprintf(out, "army %u: id=%u controller=%u co=%u team=%u\n", p, core->rawRead8(core, s + 0x33 + p, -1),
	        core->rawRead8(core, s + 0x38 + p, -1), core->rawRead8(core, s + 0x3D + p, -1),
	        core->rawRead8(core, s + 0x42 + p, -1));
}

bool unitsPrint(struct mCore* core, FILE* out) {
	uint32_t base = baseFor(core);
	if (!base) {
		fprintf(out, "units: layout unknown for this ROM, pass --units-base ADDR\n");
		return false;
	}
	for (unsigned army = 0; army < ARMIES; ++army) {
		printHeader(core, out, army);
		for (unsigned slot = 1; slot < SLOTS_PER_ARMY; ++slot) {
			uint32_t at = base + RECORD_SIZE * (SLOTS_PER_ARMY * army + slot);
			uint8_t r[RECORD_SIZE];
			for (unsigned i = 0; i < RECORD_SIZE; ++i) {
				r[i] = (uint8_t) core->rawRead8(core, at + i, -1);
			}
			if (r[0] == 0) {
				continue;
			}
			unsigned word = r[4] | r[5] << 8;
			fprintf(out, "  unit army=%u slot=%u @0x%08X type=%u(%s) x=%u y=%u hp=%u ammoRaw=%u fuel=%u flags=0x%02X "
			             "w4=0x%04X b6=0x%02X svc=0x%02X roll=%u mode=%u\n",
			        army + 1, slot, at, r[0], r[0] < 27 ? kTypeNames[r[0]] : "?", r[2], r[3], word & 0x7F, r[5] & 0x0F,
			        r[6] & 0x7F, r[1], word, r[6], r[9], r[10], r[11]);
		}
	}
	return true;
}
