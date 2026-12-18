/* SPDX-License-Identifier: GPL-2.0-or-later */
/*
 * Aurgus: a structure-aware context-mixing coder for documents of at most
 * 8192 bytes that are meant to fit in one QR code.
 *
 * A stream is decodable only by the exact model that wrote it, PRIMED WITH
 * THE EXACT SAME PRIOR.  AURGUS_MODELSET names that pair.  Any change to the
 * arithmetic in aurgus.c, to the table sizes, or to a single byte of the
 * prior is a new model set and must get a new number - and, in hZqr, a new
 * codec letter - because a printed code has to decode forever.
 */
#ifndef AURGUS_H
#define AURGUS_H
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

#define AURGUS_MODELSET 1
#define AURGUS_MAX 8192            /* bytes in one document */

enum { AU_AUTO = -1, AU_NONE = 0, AU_JSON = 1, AU_XML = 2, AU_LINES = 3 };

typedef struct AuModel AuModel;

/* A cold model.  NULL when memory is short. */
AuModel *au_new(void);
void au_free(AuModel *m);
size_t au_arena_size(void);

/* Read a prior: a sequence of sections, each 1 byte format, 4 bytes length
 * (little endian), then the bytes.  0 on success. */
int au_prime(AuModel *m, const uint8_t *prior, size_t n);

/* The prior built into this library, and a 64-bit name for a prior (FNV-1a
 * over its bytes and over the table sizes; a cache key, not a signature). */
const uint8_t *au_builtin_prior(size_t *n);
uint64_t au_prior_id(const uint8_t *prior, size_t n);

/* A primed model is expensive to make (the prior is run through the whole
 * model) and cheap to keep: au_save writes it, au_load maps it back
 * copy-on-write, so only the pages one document touches are ever copied. */
int au_save(const AuModel *m, const char *path, uint64_t id);
AuModel *au_load(const char *path, uint64_t id);

/* The model primed with `prior` (NULL = the built-in one), through a cache
 * file in `cache_dir` (NULL = no cache).  This is what callers want. */
AuModel *au_open(const uint8_t *prior, size_t n, const char *cache_dir);

/* Code one document.  BOTH CONSUME THE MODEL: it has learned the document
 * afterwards and must be freed, not reused.  *out is malloc'd.  0 on
 * success; nonzero on bad arguments, a truncated stream or no memory.
 * The stream carries no checksum: a damaged one decodes to wrong bytes of
 * the declared length rather than to an error, so the container must check. */
int au_encode(AuModel *m, int fmt, const uint8_t *in, size_t n, uint8_t **out, size_t *on);
int au_decode(AuModel *m, const uint8_t *in, size_t n, uint8_t **out, size_t *on);

/* JSON, XML or lines, from the first non-blank byte. */
int au_detect(const uint8_t *in, size_t n);

#ifdef __cplusplus
}
#endif
#endif
