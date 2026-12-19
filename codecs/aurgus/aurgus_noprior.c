// SPDX-License-Identifier: GPL-2.0-or-later
/* For builds without the built-in prior (measurement only). */
#include "aurgus.h"
const uint8_t *au_builtin_prior(size_t *n) { if (n) *n = 0; return NULL; }
