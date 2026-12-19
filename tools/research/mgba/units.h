/* Reads Advance Wars 1's live unit table out of the emulated RAM. */
#ifndef EW_UNITS_H
#define EW_UNITS_H

#include <mgba/core/core.h>

#include <stdbool.h>
#include <stdio.h>

/* Overrides the table address (0 = pick it from the ROM's game code). */
void unitsSetBase(uint32_t address);
/* One line per live unit, preceded by a header per army. Returns false when
 * the ROM is not one whose layout is known and no base address was given. */
bool unitsPrint(struct mCore* core, FILE* out);

#endif
