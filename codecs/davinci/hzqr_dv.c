// SPDX-License-Identifier: GPL-2.0-or-later
/*
 * davinci.c is a standalone program whose functions are all static, so it is
 * included whole with its main() renamed away, and two entry points are
 * exposed - the same way hz links it (src/cpp/cwrap_davinci.c there).
 */
#include "hzqr_dv.h"
#define main hzqr_dv_unused_main
#include "src/davinci.c"
#undef main

#if DV_MODELSET != HZQR_DV_MODELSET
#error "codec letter D means DaVinci model set 2; this source is another one"
#endif

static void hzqr_dv_init(void) {
    static int done;
    if (done) return;
    dv_build_stretch(); dv_build_rates(); dv_crc_init();
    done = 1;
}

int hzqr_dv_pack(const uint8_t *in, size_t n, const uint8_t *dict, size_t dictn,
                 uint8_t **out, size_t *on) {
    hzqr_dv_init();
    DvBuf b = { 0, 0, 0, 0 };
    if (!dv_raw_pack(in, n, 1, &b, dictn ? dict : NULL, dictn)) { dv_buf_free(&b); return 1; }
    *out = b.d; *on = b.n;
    return 0;
}

int hzqr_dv_unpack(const uint8_t *in, size_t n, const uint8_t *dict, size_t dictn,
                   uint64_t max, uint8_t **out, size_t *on, const char **err) {
    hzqr_dv_init();
    DvBuf b = { 0, 0, 0, 0 };
    const char *e = dv_raw_unpack(in, n, 1, &b, dictn ? dict : NULL, dictn, max);
    if (e) { if (err) *err = e; dv_buf_free(&b); return 1; }
    *out = b.d ? b.d : malloc(1); *on = b.n;
    return 0;
}
