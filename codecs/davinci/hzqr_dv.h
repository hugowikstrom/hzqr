/* SPDX-License-Identifier: GPL-2.0-or-later */
/* DaVinci as hZqr uses it: raw mode, level 1, model set 2 (codec letter D). */
#ifndef HZQR_DV_H
#define HZQR_DV_H
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
#define HZQR_DV_MODELSET 2
/* *out is malloc'd.  0 on success.  dict may be NULL. */
int hzqr_dv_pack(const uint8_t *in, size_t n, const uint8_t *dict, size_t dictn,
                 uint8_t **out, size_t *on);
/* max is the most bytes the caller will accept; a raw stream has no magic and
 * no checksum, so its length field is whatever was scanned.  *err, if not
 * NULL, gets a static message on failure. */
int hzqr_dv_unpack(const uint8_t *in, size_t n, const uint8_t *dict, size_t dictn,
                   uint64_t max, uint8_t **out, size_t *on, const char **err);
#ifdef __cplusplus
}
#endif
#endif
