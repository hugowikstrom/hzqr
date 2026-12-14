// SPDX-License-Identifier: GPL-2.0-or-later
/*
 * aurgus.c - see aurgus.h.
 *
 * Three ideas:
 *
 *  1. The bytes are never rewritten.  A tolerant parser (JSON, XML, or
 *     line-oriented text such as YAML/INI/CSV) runs beside the coder in both
 *     directions and only supplies CONTEXT: which key we are under, how far
 *     into the value we are, and where the previous value of the same field
 *     began.  A parser that guesses wrong costs bits, never correctness.
 *  2. A "column" predictor: at the start of every token the coder looks up
 *     where the last token with the same structural address started and
 *     predicts that the same bytes follow.
 *  3. A prior: text the model reads before the document, so that it does not
 *     start cold.  The history buffer includes it, so matches reach into it.
 *
 * Integer arithmetic only, no libm, no dependence on vector width: every
 * build must emit the same bytes.  tests/ checks that it does.
 *
 * This is research/E26-smart-pack/src/sp.c made into a library.  Built with
 * the research table sizes it emits the research coder's bytes exactly.
 */
#include "aurgus.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#if !defined(_WIN32)
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#define AU_HAVE_MMAP 1
#endif

typedef uint8_t U8;
typedef uint16_t U16;
typedef uint32_t U32;
typedef uint64_t U64;

/* ------------------------------------------------------------ parameters */
/* Table sizes.  Part of the model set: changing one changes the bytes. */
#ifndef AU_TBITS
#define AU_TBITS 22         /* context slots: 2^22 * 8 B = 32 MiB */
#endif
#ifndef AU_HISTBITS
#define AU_HISTBITS 20      /* prior + document, 1 MiB */
#endif
#ifndef AU_MTBITS
#define AU_MTBITS 18        /* match tables, 2 * 2^18 * 4 B */
#endif
#ifndef AU_SEEDBITS
#define AU_SEEDBITS 16      /* column predictor, 2 * 2^16 * 4 B */
#endif
enum { P_TBITS, P_LIMIT, P_LR, P_W0, P_LR2, P_MINLEN, P_MASK, P_APM, P_COL,
       P_STRUCT, P_MMAX, P_CAL, P_APMR, P_DET, P_SEL, P_WLIM, P_MIN2, P_FAST, P_N };
static const int P[P_N] = { AU_TBITS, 8, 12, 8000, 1, 4, 0xB1FFFF, 3, 1, 1, 48, 1, 4, 1,
                            0x3f, 255, 12, 1 };

/* ------------------------------------------------------------ primitives */
static inline U32 H2(U32 a, U32 b) {
    U32 h = a * 0x2F0B3A55u ^ (b + 0x9E3779B9u) * 0x85EBCA6Bu;
    h ^= h >> 15; h *= 0x2C1B3C6Du; h ^= h >> 13;
    return h;
}
static inline U32 H3(U32 a, U32 b, U32 c) { return H2(H2(a, b), c); }

static short STRETCH[4096];
static inline int squash(int d) {
    static const int t[33] = { 1, 2, 3, 6, 10, 16, 27, 45, 73, 120, 194, 310, 488, 747,
        1101, 1546, 2047, 2549, 2994, 3348, 3607, 3785, 3901, 3975, 4022, 4050, 4068,
        4079, 4085, 4089, 4092, 4093, 4094 };
    if (d > 2047) return 4095;
    if (d < -2047) return 0;
    int w = d & 127;
    d = (d >> 7) + 16;
    return (t[d] * (128 - w) + t[d + 1] * w + 64) >> 7;
}
static void init_tables(void) {
    int pi = 0;
    for (int x = -2047; x <= 2047; x++) {
        int v = squash(x);
        for (int i = pi; i <= v; i++) STRETCH[i] = (short)x;
        pi = v + 1;
    }
    for (int i = pi; i < 4096; i++) STRETCH[i] = 2047;
}
static inline int stretch(int p) { return STRETCH[p]; }

/* A probability with its own learning rate: 1/(n+1.5) until n hits a limit. */
static int RATE[256];
static void init_rate(void) {
    for (int n = 0; n < 256; n++) {
        int m = n < P[P_LIMIT] ? n : P[P_LIMIT];
        RATE[n] = 131072 / (2 * m + 3);
    }
}
typedef struct { U16 chk; U8 n; U8 pad; U16 p; U16 pf; } Slot;
static inline void slot_update(Slot *s, int bit) {
    int target = bit ? 65535 : 0;
    s->p = (U16)(s->p + (((target - (int)s->p) * RATE[s->n]) >> 16));
    s->pf = (U16)(s->pf + ((target - (int)s->pf) >> 2));
    if (s->n < 255) s->n++;
}

/* --------------------------------------------------------------- parsers */
enum { F_NONE, F_JSON, F_XML, F_LINES };
enum { X_TEXT, X_LT, X_NAME, X_INTAG, X_ANAME, X_AEQ, X_AVAL, X_CLOSE, X_SPECIAL };
#define DEPTH 48

typedef struct { U8 type, expect_key; U32 path, key, prevkey, pkey; } JFrame;
typedef struct {
    int fmt;
    /* what the model reads */
    U32 K, Pth, tokh, sib, ptok;
    int kind, tokpos, depth;
    int seed; U32 seedid;
    /* JSON */
    int in_str, esc, is_key;
    JFrame st[DEPTH];
    int sp;
    /* XML */
    int xs, quote, selfclose, dash;
    U32 xtag[DEPTH], xpath[DEPTH], xsib[DEPTH], curattr, prevattr;
    /* lines */
    int in_indent, indent, seen_sep, field, comment, prevind;
    U32 keyh, prevkey, base;
    struct { int indent; U32 path; } is[DEPTH];
    int isp;
} Parser;

static void parser_reset(Parser *p, int fmt) {
    memset(p, 0, sizeof *p);
    p->fmt = fmt;
    p->in_indent = 1;
    p->st[0].path = 0x5EED;
    p->xpath[0] = 0x7A6;
    p->seed = 1; p->seedid = 0xD0C + (U32)fmt;
}
static inline void seed(Parser *p, U32 id) { p->ptok = p->tokh; p->seed = 1; p->seedid = id; p->tokh = 0; p->tokpos = 0; }
static inline void tok(Parser *p, U8 c) { p->tokh = H2(p->tokh, c); if (p->tokpos < 255) p->tokpos++; }

static void json_ctx(Parser *p) {
    JFrame *f = &p->st[p->sp];
    p->depth = p->sp;
    if (p->kind == 1 || (f->type == '{' && f->expect_key)) {
        p->K = H2(f->pkey, 1); p->Pth = H2(f->pkey, f->prevkey); p->sib = f->prevkey;
    } else {
        p->K = f->key;
        p->Pth = f->type == '{' ? H2(f->path, f->key) : H2(f->path, 0xA11A);
        p->sib = f->prevkey;
    }
}
static void json_byte(Parser *p, U8 c) {
    JFrame *f = &p->st[p->sp];
    if (p->in_str) {
        if (p->esc) p->esc = 0;
        else if (c == '\\') p->esc = 1;
        else if (c == '"') {
            p->in_str = 0;
            if (p->is_key) f->key = p->tokh;
            p->kind = 0;
            json_ctx(p);
            return;
        }
        tok(p, c);
        return;
    }
    switch (c) {
    case '"':
        p->in_str = 1;
        p->is_key = f->type == '{' && f->expect_key;
        p->kind = p->is_key ? 1 : 2;
        p->tokh = 0; p->tokpos = 0;
        break;
    case '{': case '[': {
        U32 path = f->type == '{' ? H2(f->path, f->key) : H2(f->path, 0xA11A);
        U32 pkey = f->key;
        if (p->sp < DEPTH - 1) p->sp++;
        f = &p->st[p->sp];
        f->type = c; f->path = path; f->pkey = pkey; f->prevkey = 0;
        f->key = c == '[' ? pkey : 0;
        f->expect_key = c == '{';
        p->kind = c == '{' ? 0 : 3;
        seed(p, c == '{' ? H3(path, 0, 1) : H2(path, 0xA11A));
        break;
    }
    case '}': case ']':
        if (p->sp > 0) p->sp--;
        p->kind = 0;
        break;
    case ':':
        f->expect_key = 0;
        p->kind = 3;
        seed(p, H2(f->path, f->key));
        break;
    case ',':
        if (f->type == '{') {
            f->prevkey = f->key; f->expect_key = 1; p->kind = 0;
            seed(p, H3(f->path, f->prevkey, 1));
        } else {
            p->kind = 3;
            seed(p, H2(f->path, 0xA11A));
        }
        break;
    case ' ': case '\n': case '\r': case '\t':
        break;
    default:
        p->kind = 3;
        tok(p, c);
    }
    json_ctx(p);
}

static void xml_push(Parser *p, U32 tag) {
    if (p->sp < DEPTH - 1) p->sp++;
    p->xtag[p->sp] = tag;
    p->xpath[p->sp] = H2(p->xpath[p->sp - 1], tag);
    p->xsib[p->sp] = 0;
}
static void xml_pop(Parser *p) {
    if (p->sp > 0) { U32 t = p->xtag[p->sp]; p->sp--; p->xsib[p->sp] = t; }
}
static void xml_text(Parser *p, U32 why) {
    p->xs = X_TEXT; p->kind = 0;
    p->K = p->xtag[p->sp]; p->Pth = p->xpath[p->sp]; p->sib = p->xsib[p->sp];
    seed(p, H3(p->xpath[p->sp], p->xsib[p->sp], why));
}
static void xml_byte(Parser *p, U8 c) {
    int ws = c == ' ' || c == '\n' || c == '\t' || c == '\r';
    switch (p->xs) {
    case X_TEXT:
        if (c == '<') {
            p->xs = X_LT; p->kind = 1;
            p->K = p->xtag[p->sp]; p->Pth = H2(p->xpath[p->sp], p->xsib[p->sp]);
            seed(p, H3(p->xpath[p->sp], p->xsib[p->sp], 2));
        } else tok(p, c);
        break;
    case X_LT:
        if (c == '/') p->xs = X_CLOSE;
        else if (c == '!' || c == '?') { p->xs = X_SPECIAL; p->kind = 4; p->dash = 0; }
        else { p->xs = X_NAME; tok(p, c); }
        break;
    case X_NAME:
        if (ws || c == '>' || c == '/') {
            U32 tag = p->tokh;
            xml_push(p, tag);
            p->prevattr = 0; p->selfclose = 0;
            if (c == '>') xml_text(p, 4);
            else {
                p->xs = X_INTAG; p->kind = 2; p->K = tag; p->Pth = H2(tag, 0);
                if (c == '/') p->selfclose = 1;
                seed(p, H3(tag, 0, 3));
            }
        } else tok(p, c);
        break;
    case X_INTAG:
        if (ws) break;
        if (c == '/') p->selfclose = 1;
        else if (c == '>') {
            if (p->selfclose) { xml_pop(p); xml_text(p, 6); } else xml_text(p, 4);
        } else { p->xs = X_ANAME; p->tokh = 0; p->tokpos = 0; tok(p, c); }
        break;
    case X_ANAME:
        if (c == '=' || ws) { p->curattr = p->tokh; p->xs = X_AEQ; }
        else tok(p, c);
        break;
    case X_AEQ:
        if (c == '"' || c == '\'') {
            p->quote = c; p->xs = X_AVAL; p->kind = 3;
            p->K = H2(p->xtag[p->sp], p->curattr);
            p->Pth = H2(p->xpath[p->sp], p->curattr);
            seed(p, H3(p->xpath[p->sp], p->curattr, 5));
        } else if (c == '>') xml_text(p, 4);
        break;
    case X_AVAL:
        if (c == p->quote) {
            p->xs = X_INTAG; p->kind = 2; p->prevattr = p->curattr;
            p->K = p->xtag[p->sp]; p->Pth = H2(p->xtag[p->sp], p->prevattr);
            seed(p, H3(p->xtag[p->sp], p->prevattr, 3));
        } else tok(p, c);
        break;
    case X_CLOSE:
        if (c == '>') { xml_pop(p); xml_text(p, 6); }
        break;
    case X_SPECIAL:
        if (c == '>' ) xml_text(p, 7);
        else tok(p, c);
        break;
    }
    p->depth = p->sp;
}

static void lines_byte(Parser *p, U8 c) {
    if (c == '\n') {
        if (!p->seen_sep) p->keyh = p->tokh;
        p->prevkey = p->keyh; p->prevind = p->indent;
        p->in_indent = 1; p->indent = 0; p->seen_sep = 0; p->field = 0; p->comment = 0;
        p->keyh = 0; p->kind = 0;
        p->K = p->prevkey; p->Pth = H2(p->prevkey, (U32)p->prevind);
        seed(p, H3(p->prevkey, (U32)p->prevind, 8));
        return;
    }
    if (c == '\r') return;
    if (p->in_indent) {
        if (c == ' ' || c == '\t' || c == '-') { p->indent++; tok(p, c); return; }
        p->in_indent = 0;
        while (p->isp > 0 && p->is[p->isp].indent >= p->indent) p->isp--;
        p->base = p->isp > 0 ? p->is[p->isp].path : 0;
        if (c == '#' || c == ';') { p->comment = 1; p->kind = 3; }
        else p->kind = 1;
        p->K = p->base; p->Pth = H2(p->base, (U32)p->indent);
        p->tokh = 0; p->tokpos = 0;
        tok(p, c);
        return;
    }
    if (p->comment) { tok(p, c); return; }
    if (!p->seen_sep && p->field == 0 && (c == ':' || c == '=' || c == ' ' || c == '\t')) {
        p->seen_sep = 1; p->keyh = p->tokh;
        if (p->isp < DEPTH - 1) p->isp++;
        p->is[p->isp].indent = p->indent;
        p->is[p->isp].path = H2(p->base, p->keyh);
        p->kind = 2; p->K = p->keyh; p->Pth = H2(p->base, p->keyh);
        seed(p, H3(p->base, p->keyh, 9));
        return;
    }
    if (c == ',' || c == ';' || c == '|' || c == '\t') {
        p->field++;
        if (!p->seen_sep) p->kind = 2;
        p->K = H2(p->keyh, (U32)p->field); p->Pth = H3(p->base, p->keyh, (U32)p->field);
        seed(p, H3(H2(p->base, p->keyh), (U32)p->field, 10));
        return;
    }
    tok(p, c);
}

static void parser_byte(Parser *p, U8 c) {
    switch (p->fmt) {
    case F_JSON: json_byte(p, c); break;
    case F_XML: xml_byte(p, c); break;
    case F_LINES: lines_byte(p, c); break;
    default: break;
    }
}

/* ----------------------------------------------------------------- model */
#define NCTX 24                 /* hashed contexts */
#define NIN (NCTX * 3 + 6)      /* + match, column, order-0, bias ... */
#define NMIX 7
#define HISTMAX (1u << AU_HISTBITS)
#define HMASK (HISTMAX - 1)
#define SEEDBITS AU_SEEDBITS
#define MTBITS AU_MTBITS

typedef struct { U16 p[33]; } Apm;

typedef struct {
    Slot *T; U32 tmask;
    U8 *hist; U32 pos;
    Parser ps;
    U32 ctx[NCTX];
    Slot *sl[NCTX]; U32 line[NCTX];
    int nctx;
    /* bitwise state */
    U32 c0; int bitpos;
    U32 c4;
    /* word */
    U32 word, prevword, prev2word, lc4;
    U8 *ind; U32 line0, line1;
    /* match */
    U32 *mt; U32 mptr; int mlen;
    U32 *mt2; U32 mptr2; int mlen2;
    U16 mm[64][2], mm2[64][2];
    /* column */
    U32 *seedid, *seedpos; U32 cptr; int crun, cmiss, cvalid;
    U16 cm[16][4][8][2];
    /* order 0 by kind */
    U16 o0[8][256];
    /* calibration: per input, per count bucket, 33 points over stretch(p) */
    U16 (*cal)[8][33];
    /* mixers */
    int *w[NMIX]; int nw[NMIX];
    int w2[8][NMIX + 1];
    int x[NIN]; int nx; int nzi[NIN]; int nnz;
    int sel[NMIX]; int pm[NMIX]; int pmix; int sel2;
    /* apm */
    U16 (*a1)[33]; U16 (*a2)[33]; U16 (*a3)[33];
    int a1i, a2i, a1w, a2w, pa1, pa2, a3i, a3w, pa3;
    int pr;
    int expbyte, cexp;
    /* for calibration update */
    int cidx[NCTX], cw[NCTX], cn[NCTX];
    int err, mapped;
    size_t arena;                       /* bytes, this struct included */
} Model;

/* One allocation holds everything, so a primed model can be written to a file
 * and mapped back.  The pointers are offsets from the base, set by fixup(). */
static const int MIXSIZE[NMIX] = { 64 * 4, 8 * 16 * 4, 256 * 8, 16 * 3 * 4, 1024, 256 * 8, 1024 };
#define ALIGN(x) (((x) + 63u) & ~(size_t)63u)
static size_t layout(Model *m, U8 *base) {
    size_t o = ALIGN(sizeof(Model));
#define PART(field, bytes) do { if (m) m->field = (void *)(base + o); o += ALIGN(bytes); } while (0)
    PART(T, ((size_t)1 << P[P_TBITS]) * sizeof(Slot));
    PART(hist, HISTMAX);
    PART(mt, ((size_t)1 << MTBITS) * sizeof(U32));
    PART(mt2, ((size_t)1 << MTBITS) * sizeof(U32));
    PART(ind, 65536);
    PART(seedid, ((size_t)1 << SEEDBITS) * sizeof(U32));
    PART(seedpos, ((size_t)1 << SEEDBITS) * sizeof(U32));
    PART(cal, NCTX * sizeof *((Model *)0)->cal);
    for (int j = 0; j < NMIX; j++) PART(w[j], (size_t)MIXSIZE[j] * NIN * sizeof(int));
    PART(a1, (size_t)65536 * sizeof *((Model *)0)->a1);
    PART(a2, (size_t)65536 * sizeof *((Model *)0)->a2);
    PART(a3, (size_t)65536 * sizeof *((Model *)0)->a3);
#undef PART
    return o;
}
static void fixup(Model *m) {
    layout(m, (U8 *)m);
    for (int i = 0; i < NCTX; i++) m->sl[i] = NULL;     /* transient, set by predict() */
}

static void model_init(Model *m, size_t arena) {
    memset(m, 0, arena);
    m->arena = arena;
    fixup(m);
    m->tmask = (1u << P[P_TBITS]) - 1;
    m->pos = 16;                        /* 0 means "nowhere" */
    for (int i = 0; i < 64; i++)
        for (int b = 0; b < 2; b++) {
            int v = b ? 65535 - 32768 / (i + 2) : 32768 / (i + 2);
            m->mm[i][b] = m->mm2[i][b] = (U16)v;
        }
    for (int a = 0; a < 16; a++) for (int b = 0; b < 4; b++) for (int k = 0; k < 8; k++) {
        m->cm[a][b][k][0] = 20000; m->cm[a][b][k][1] = 45000;
    }
    for (int k = 0; k < 8; k++) for (int i = 0; i < 256; i++) m->o0[k][i] = 32768;
    for (int i = 0; i < NCTX; i++) for (int n = 0; n < 8; n++) for (int j = 0; j < 33; j++)
        m->cal[i][n][j] = (U16)(squash((j - 16) * 128) * 16);
    for (int j = 0; j < NMIX; j++) {
        m->nw[j] = MIXSIZE[j];
        for (int i = 0; i < MIXSIZE[j] * NIN; i++) m->w[j][i] = P[P_W0];
    }
    for (int k = 0; k < 8; k++) for (int j = 0; j <= NMIX; j++) m->w2[k][j] = 65536 / NMIX;
    for (int i = 0; i < 65536; i++) for (int j = 0; j < 33; j++)
        m->a1[i][j] = m->a2[i][j] = m->a3[i][j] = (U16)(squash((j - 16) * 128) * 16);
    m->c0 = 1;
    m->pr = 2048;
}

/* a bucket of four slots; the least-seen one is replaced */
static inline Slot *lookup(Model *m, U32 h) {
    U32 i = (h & m->tmask) & ~3u;
    U16 chk = (U16)(h >> 16) | 1;       /* never 0, so an empty slot never matches */
    Slot *b = m->T + i;
    for (int j = 0; j < 4; j++) if (b[j].chk == chk) return b + j;
    int v = 0;
    for (int j = 1; j < 4; j++) if (b[j].n < b[v].n) v = j;
    b[v].chk = chk; b[v].n = 0; b[v].p = 32768; b[v].pf = 32768;
    return b + v;
}

/* the contexts are fixed for the eight bits of a byte */
static void set_contexts(Model *m) {
    Parser *q = &m->ps;
    U32 c4 = m->c4;
    U32 c1 = c4 & 0xff, c2 = c4 & 0xffff, c3 = c4 & 0xffffff;
    U32 pos = m->pos;
    int i = 0;
    int st = P[P_STRUCT];
    U32 kind = st ? (U32)q->kind : 0, K = st ? q->K : 0, Pt = st ? q->Pth : 0;
    U32 tokh = st ? q->tokh : 0, tp = st ? (U32)q->tokpos : 0;
    m->ctx[i++] = H2(1, c1);
    m->ctx[i++] = H2(2, c2);
    m->ctx[i++] = H2(3, c3);
    m->ctx[i++] = H2(4, c4);
    m->ctx[i++] = H3(5, c4, m->hist[(pos - 5) & HMASK]);
    m->ctx[i++] = H3(6, c4, m->hist[(pos - 5) & HMASK] | (U32)m->hist[(pos - 6) & HMASK] << 8);
    m->ctx[i++] = H2(7, m->word);
    m->ctx[i++] = H3(8, m->word, m->prevword);
    m->ctx[i++] = H3(9, kind, H2(K, tokh));
    m->ctx[i++] = H3(10, Pt, tokh);
    m->ctx[i++] = H3(11, kind, H2(K, c1));
    m->ctx[i++] = H3(12, kind, H2(tp < 15 ? tp : 15, c1));
    /* column: what stood here in the previous token with the same address */
    int e = m->cvalid ? m->hist[(m->cptr) & HMASK] : 256;
    m->expbyte = e;
    m->ctx[i++] = H3(13, (U32)e, H2(kind, c1));
    m->ctx[i++] = H3(14, (U32)e, K);
    int me = m->mlen ? m->hist[(m->mptr) & HMASK] : 256;
    m->ctx[i++] = H3(15, (U32)me, (U32)(m->mlen < 16 ? m->mlen : 16) | (U32)e << 8);
    m->ctx[i++] = H3(16, Pt, c2);
    m->ctx[i++] = H3(17, K, m->word);
    m->ctx[i++] = H3(18, m->word, H2(m->prevword, m->prev2word));
    m->ctx[i++] = H2(19, m->lc4);
    m->ctx[i++] = H3(20, m->lc4 & 0xffffff, m->prevword);
    m->ctx[i++] = H3(21, m->ind[c2], c1);
    {
        U32 col = pos - m->line1, ab = m->line0 + col;
        U32 above = ab < m->line1 ? m->hist[(ab) & HMASK] : 0;
        m->ctx[i++] = H3(22, above, H2(c1, col < 255 ? col : 255));
    }
    m->ctx[i++] = H3(23, m->prevword, c2);
    m->ctx[i++] = H3(24, K, tp);
    m->nctx = i;
}

static inline int apm_p(U16 (*t)[33], int ctx, int pr, int *idx, int *wt) {
    int s = stretch(pr) + 2048;
    int lo = s >> 7, w = s & 127;
    *idx = lo; *wt = w;
    return (t[ctx][lo] * (128 - w) + t[ctx][lo + 1] * w) >> 11;
}
static inline void apm_u(U16 (*t)[33], int ctx, int idx, int wt, int bit, int rate) {
    int g = bit ? 65535 : 0;
    t[ctx][idx] = (U16)(t[ctx][idx] + (((g - t[ctx][idx]) * (128 - wt)) >> (rate + 7)));
    t[ctx][idx + 1] = (U16)(t[ctx][idx + 1] + (((g - t[ctx][idx + 1]) * wt) >> (rate + 7)));
}

static int predict(Model *m) {
    Parser *q = &m->ps;
    int nx = 0;
    int hits = 0;
    U32 c0 = m->c0;
    U32 mask = (U32)P[P_MASK];
    for (int i = 0; i < m->nctx; i++) {
        if (!(mask >> i & 1)) { m->sl[i] = NULL; m->x[nx++] = 0; m->x[nx++] = 0; m->x[nx++] = 0; continue; }
        Slot *s = lookup(m, H2(m->ctx[i], c0));
        m->sl[i] = s;
        if (s->n) {
            int stp = stretch(s->p >> 4);
            if (P[P_CAL]) {
                int nb = s->n < 4 ? s->n - 1 : s->n < 8 ? 3 : s->n < 16 ? 4 : s->n < 32 ? 5 : 6;
                int v = stp + 2048, lo = v >> 7, w = v & 127;
                int pc = (m->cal[i][nb][lo] * (128 - w) + m->cal[i][nb][lo + 1] * w) >> 11;
                m->cidx[i] = lo; m->cw[i] = w; m->cn[i] = nb;
                m->x[nx++] = stretch(pc);
            } else m->x[nx++] = stp;
            /* deterministic so far: a second, bolder vote */
            if (P[P_DET] && (s->p > 65535 - 65536 / (s->n + 2) || s->p < 65536 / (s->n + 2)))
                m->x[nx++] = s->p > 32768 ? 256 + 64 * (s->n < 12 ? s->n : 12)
                                          : -256 - 64 * (s->n < 12 ? s->n : 12);
            else m->x[nx++] = 0;
            m->x[nx++] = P[P_FAST] && s->n > 1 ? (stretch(s->pf >> 4) - stp) >> 1 : 0;
            if (i >= 1 && i <= 5) hits++;
        } else { m->x[nx++] = 0; m->x[nx++] = 0; m->x[nx++] = 0; m->cn[i] = -1; }
    }
    /* match models */
    int mexp = -1;
    if (m->mlen) {
        int e = m->hist[(m->mptr) & HMASK] | 256;
        if ((U32)(e >> (8 - m->bitpos)) == c0) {
            mexp = e >> (7 - m->bitpos) & 1;
            int l = m->mlen < 32 ? m->mlen : 32 + (m->mlen >> 3 < 31 ? m->mlen >> 3 : 31);
            m->x[nx++] = stretch(m->mm[l][mexp] >> 4);
        } else m->x[nx++] = 0;
    } else m->x[nx++] = 0;
    int mexp2 = -1;
    if (m->mlen2) {
        int e = m->hist[(m->mptr2) & HMASK] | 256;
        if ((U32)(e >> (8 - m->bitpos)) == c0) {
            mexp2 = e >> (7 - m->bitpos) & 1;
            int l = m->mlen2 < 32 ? m->mlen2 : 32 + (m->mlen2 >> 3 < 31 ? m->mlen2 >> 3 : 31);
            m->x[nx++] = stretch(m->mm2[l][mexp2] >> 4);
        } else m->x[nx++] = 0;
    } else m->x[nx++] = 0;
    /* column */
    int cexp = -1;
    if (P[P_COL] && m->cvalid) {
        int e = m->expbyte | 256;
        if ((U32)(e >> (8 - m->bitpos)) == c0) {
            cexp = e >> (7 - m->bitpos) & 1;
            int r = m->crun < 15 ? m->crun : 15, ms = m->cmiss < 3 ? m->cmiss : 3;
            m->x[nx++] = stretch(m->cm[r][ms][q->kind & 7][cexp] >> 4);
        } else m->x[nx++] = 0;
    } else m->x[nx++] = 0;
    m->cexp = cexp;
    /* order 0 by kind */
    m->x[nx++] = stretch(m->o0[q->kind & 7][c0] >> 4);
    m->x[nx++] = 256;
    m->nx = nx;
    { int k = 0; for (int i = 0; i < nx; i++) if (m->x[i]) m->nzi[k++] = i; m->nnz = k; }

    /* mixer selectors */
    int ml = m->mlen == 0 ? 0 : m->mlen < 8 ? 1 : m->mlen < 16 ? 2 : m->mlen < 32 ? 3 : 4;
    int tp = q->tokpos < 3 ? q->tokpos : q->tokpos < 6 ? 3 : q->tokpos < 12 ? 4
           : q->tokpos < 24 ? 5 : q->tokpos < 48 ? 6 : 7;
    int cs = cexp < 0 ? 0 : 1 + (m->crun > 0) + (m->crun > 3);
    int ms = mexp < 0 ? 0 : 1 + mexp;
    m->sel[0] = (ml * 3 + ms) * 4 + cs;                      /* < 60 */
    m->sel[1] = ((q->kind & 7) * 8 + tp) * 8 + m->bitpos;    /* < 512 */
    m->sel[2] = (int)c0 + 256 * (q->kind & 7);               /* < 2048 */
    m->sel[3] = (hits * 3 + (cexp + 1)) * 4 + (m->cmiss < 3 ? m->cmiss : 3);  /* < 72 */
    m->sel[4] = (int)(H2(q->K, (U32)m->bitpos) & 1023);
    m->sel[5] = (int)(m->c4 & 0xff) * 8 + m->bitpos;
    m->sel[6] = (int)(H2(q->Pth, (U32)m->bitpos) & 1023);
    int dot2 = 0, nm = 0;
    for (int j = 0; j < NMIX; j++) {
        if (!(P[P_SEL] >> j & 1)) { m->pm[j] = 0; continue; }
        int *w = m->w[j] + (size_t)(m->sel[j] % m->nw[j]) * NIN;
        int64_t dot = 0;
        for (int k = 0; k < m->nnz; k++) { int i = m->nzi[k]; dot += (int64_t)m->x[i] * w[i]; }
        int d = (int)(dot >> 16);
        if (d > 2047) d = 2047;
        if (d < -2047) d = -2047;
        m->pm[j] = d;
        nm++;
    }
    m->sel2 = q->kind & 7;
    for (int j = 0; j < NMIX; j++) dot2 += m->pm[j] * (m->w2[m->sel2][j] >> 2);
    int d = dot2 >> 14;
    if (d > 2047) d = 2047;
    if (d < -2047) d = -2047;
    m->pmix = squash(d);
    int pr = m->pmix;
    if (P[P_APM]) {
        m->a1i = (int)(c0 | (m->c4 & 0xff) << 8);
        m->a2i = (int)((H2(q->K, (U32)q->kind) & 0xff) << 8 | c0);
        int me = m->mlen ? m->hist[(m->mptr) & HMASK] : 0, ce = m->cvalid ? m->expbyte & 255 : 0;
        m->a3i = (int)((H2((U32)me, (U32)ce | (U32)(m->mlen ? 256 : 0) | (U32)(m->cvalid ? 512 : 0)) & 0xff) << 8 | c0);
        int p1 = apm_p(m->a1, m->a1i, pr, &m->pa1, &m->a1w);
        int p2 = apm_p(m->a2, m->a2i, pr, &m->pa2, &m->a2w);
        int p3 = apm_p(m->a3, m->a3i, pr, &m->pa3, &m->a3w);
        int sum = 2 * pr, cnt = 2;
        if (P[P_APM] & 1) { sum += p1; cnt++; }
        if (P[P_APM] & 2) { sum += p2; cnt++; }
        if (P[P_APM] & 4) { sum += 2 * p3; cnt += 2; }
        pr = (sum + cnt / 2) / cnt;
    }
    if (pr < 1) pr = 1;
    if (pr > 4094) pr = 4094;
    m->pr = pr;
    return pr;
}

static void byte_done(Model *m, U8 c);

static void update(Model *m, int bit) {
    Parser *q = &m->ps;
    /* mixers */
    {
        int err2 = ((bit << 12) - m->pmix) * P[P_LR2];
        for (int j = 0; j < NMIX; j++) {
            if (!(P[P_SEL] >> j & 1)) continue;
            int *w = m->w[j] + (size_t)(m->sel[j] % m->nw[j]) * NIN;
            int err = ((bit << 12) - squash(m->pm[j])) * P[P_LR];
            for (int k = 0; k < m->nnz; k++) { int i = m->nzi[k]; w[i] += (m->x[i] * err + 0x2000) >> 14; }
            m->w2[m->sel2][j] += (m->pm[j] * err2 + 0x2000) >> 14;
        }
    }
    if (P[P_APM]) {
        apm_u(m->a1, m->a1i, m->pa1, m->a1w, bit, P[P_APMR]);
        apm_u(m->a2, m->a2i, m->pa2, m->a2w, bit, P[P_APMR]);
        apm_u(m->a3, m->a3i, m->pa3, m->a3w, bit, P[P_APMR]);
    }
    for (int i = 0; i < m->nctx; i++) {
        Slot *s = m->sl[i];
        if (!s) continue;
        if (P[P_CAL] && s->n && m->cn[i] >= 0) {
            U16 *t = m->cal[i][m->cn[i]];
            int g = bit ? 65535 : 0, lo = m->cidx[i], w = m->cw[i];
            t[lo] = (U16)(t[lo] + (((g - t[lo]) * (128 - w)) >> 13));
            t[lo + 1] = (U16)(t[lo + 1] + (((g - t[lo + 1]) * w) >> 13));
        }
        slot_update(s, bit);
    }
    U32 c0 = m->c0;
    if (m->mlen) {
        int e = m->hist[(m->mptr) & HMASK] | 256;
        if ((U32)(e >> (8 - m->bitpos)) == c0) {
            int x = e >> (7 - m->bitpos) & 1;
            int l = m->mlen < 32 ? m->mlen : 32 + (m->mlen >> 3 < 31 ? m->mlen >> 3 : 31);
            U16 *t = &m->mm[l][x];
            *t = (U16)(*t + (((bit ? 65535 : 0) - *t) >> 6));
        }
    }
    if (m->mlen2) {
        int e = m->hist[(m->mptr2) & HMASK] | 256;
        if ((U32)(e >> (8 - m->bitpos)) == c0) {
            int x = e >> (7 - m->bitpos) & 1;
            int l = m->mlen2 < 32 ? m->mlen2 : 32 + (m->mlen2 >> 3 < 31 ? m->mlen2 >> 3 : 31);
            U16 *t = &m->mm2[l][x];
            *t = (U16)(*t + (((bit ? 65535 : 0) - *t) >> 6));
        }
    }
    if (m->cexp >= 0) {
        int r = m->crun < 15 ? m->crun : 15, ms = m->cmiss < 3 ? m->cmiss : 3;
        U16 *t = &m->cm[r][ms][q->kind & 7][m->cexp];
        *t = (U16)(*t + (((bit ? 65535 : 0) - *t) >> 5));
    }
    {
        U16 *t = &m->o0[q->kind & 7][c0];
        *t = (U16)(*t + (((bit ? 65535 : 0) - *t) >> 4));
    }
    m->c0 = c0 << 1 | (U32)bit;
    if (++m->bitpos == 8) {
        byte_done(m, (U8)m->c0);
        m->c0 = 1; m->bitpos = 0;
    }
}

static inline U32 hash_back(Model *m, int n) {
    U32 h = (U32)n;
    for (int i = 1; i <= n; i++) h = H2(h, m->hist[(m->pos - (U32)i) & HMASK]);
    return h >> (32 - MTBITS);
}
static void match_step(Model *m, U32 *mt, U32 *mptr, int *mlen, int minlen, U8 c) {
    if (*mlen && m->hist[(*mptr) & HMASK] == c) { if (*mlen < 65535) (*mlen)++; (*mptr)++; }
    else *mlen = 0;
    if (m->pos > (U32)minlen) {
        U32 h = hash_back(m, minlen);
        if (!*mlen) {
            U32 cand = mt[h];
            if (cand) {
                int l = 0;
                while (l < 255 && cand > (U32)l + 1 && m->hist[(cand - 1 - (U32)l) & HMASK] == m->hist[(m->pos - 1 - (U32)l) & HMASK]) l++;
                if (l >= minlen) { *mlen = l; *mptr = cand; }
            }
        }
        mt[h] = m->pos;
    }
}

static void byte_done(Model *m, U8 c) {
    Parser *q = &m->ps;
    if (m->pos >= HISTMAX - 8) { m->err = 1; return; }
    /* column pointer follows, right or wrong */
    if (m->cvalid) {
        if (m->hist[(m->cptr) & HMASK] == c) { if (m->crun < 255) m->crun++; }
        else { m->crun = 0; if (m->cmiss < 255) m->cmiss++; }
        m->cptr++;
        if (m->cptr >= m->pos) m->cvalid = 0;
    }
    m->ind[m->c4 & 0xffff] = c;
    m->hist[(m->pos++) & HMASK] = c;
    m->c4 = m->c4 << 8 | c;
    if (c == '\n') { m->line0 = m->line1; m->line1 = m->pos; }
    /* words: letters and bytes above ASCII */
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c >= 128)
        m->word = H2(m->word, c >= 'A' && c <= 'Z' ? c + 32u : c);
    else if (m->word) { m->prev2word = m->prevword; m->prevword = m->word; m->word = 0; }
    m->lc4 = m->lc4 << 8 | (c >= 'A' && c <= 'Z' ? c + 32u : c);
    match_step(m, m->mt, &m->mptr, &m->mlen, P[P_MINLEN], c);
    match_step(m, m->mt2, &m->mptr2, &m->mlen2, P[P_MIN2], c);
    if (m->mlen > P[P_MMAX] * 100) m->mlen = P[P_MMAX] * 100;
    parser_byte(q, c);
    if (q->seed) {
        q->seed = 0;
        U32 id = q->seedid | 1, s = H2(id, 77) >> (32 - SEEDBITS);
        if (m->seedid[s] == id) { m->cptr = m->seedpos[s]; m->cvalid = 1; }
        else m->cvalid = 0;
        m->crun = 0; m->cmiss = 0;
        m->seedid[s] = id; m->seedpos[s] = m->pos;
    }
    set_contexts(m);
}

/* start of a prior section or of the document */
static void model_section(Model *m, int fmt) {
    parser_reset(&m->ps, fmt);
    m->ps.seed = 0;
    m->c0 = 1; m->bitpos = 0;
    m->cvalid = 0; m->mlen = 0; m->mlen2 = 0;
    m->word = 0;
    /* a section break in the history, so contexts do not straddle it */
    if (m->pos >= HISTMAX - 8) { m->err = 1; return; }
    m->hist[(m->pos++) & HMASK] = 0;
    m->c4 = 0;
    m->line0 = m->line1 = m->pos;
    U32 id = (0xD0C00 + (U32)fmt) | 1, s = H2(id, 77) >> (32 - SEEDBITS);
    if (m->seedid[s] == id) { m->cptr = m->seedpos[s]; m->cvalid = 1; }
    m->crun = 0; m->cmiss = 0;
    m->seedid[s] = id; m->seedpos[s] = m->pos;
    set_contexts(m);
}

static int model_learn(Model *m, const U8 *buf, size_t n) {
    for (size_t i = 0; i < n && !m->err; i++)
        for (int b = 7; b >= 0; b--) { predict(m); update(m, buf[i] >> b & 1); }
    return m->err;
}

/* ------------------------------------------------------ arithmetic coder */
typedef struct { U32 x1, x2, x; U8 *buf; size_t n, cap, rd; int oom; } Coder;

static void put(Coder *k, U8 c) {
    if (k->n == k->cap) {
        size_t cap = k->cap ? k->cap * 2 : 4096;
        U8 *nb = realloc(k->buf, cap);
        if (!nb) { k->oom = 1; return; }
        k->buf = nb; k->cap = cap;
    }
    k->buf[k->n++] = c;
}
static inline U8 get(Coder *k) { return k->rd < k->n ? k->buf[k->rd++] : 0; }

static void enc_bit(Coder *k, int p1, int bit) {       /* p1 = P(bit==1), 12 bits */
    U32 xmid = k->x1 + (U32)(((U64)(k->x2 - k->x1) * (U32)p1) >> 12);
    if (bit) k->x2 = xmid; else k->x1 = xmid + 1;
    while (((k->x1 ^ k->x2) & 0xff000000u) == 0) {
        put(k, (U8)(k->x2 >> 24));
        k->x1 <<= 8; k->x2 = k->x2 << 8 | 255;
    }
}
static int dec_bit(Coder *k, int p1) {
    U32 xmid = k->x1 + (U32)(((U64)(k->x2 - k->x1) * (U32)p1) >> 12);
    int bit = k->x <= xmid;
    if (bit) k->x2 = xmid; else k->x1 = xmid + 1;
    while (((k->x1 ^ k->x2) & 0xff000000u) == 0) {
        k->x1 <<= 8; k->x2 = k->x2 << 8 | 255;
        k->x = k->x << 8 | get(k);
    }
    return bit;
}
/* the shortest tail such that zero padding decodes inside [x1,x2] */
static void enc_flush(Coder *k) {
    for (int nb = 1; nb <= 4; nb++) {
        U32 sh = (U32)(32 - 8 * nb);
        U32 v = nb == 4 ? k->x1 : ((k->x1 >> sh) + 1) << sh;
        if (nb == 4 || (v >= k->x1 && v <= k->x2 && (k->x1 >> sh) != (0xffffffffu >> sh))) {
            for (int i = 0; i < nb; i++) put(k, (U8)(v >> (24 - 8 * i)));
            break;
        }
    }
    while (k->n > 2 && k->buf[k->n - 1] == 0) k->n--;   /* the decoder pads with zeros */
}

/* ------------------------------------------------------------------- API */
static void init_once(void) {
    static int done;
    if (done) return;
    init_tables();
    init_rate();
    done = 1;
}

struct AuModel { Model m; };

size_t au_arena_size(void) { return layout(NULL, NULL); }

AuModel *au_new(void) {
    init_once();
    size_t a = au_arena_size();
    Model *m = malloc(a);
    if (!m) return NULL;
    model_init(m, a);
    return (AuModel *)m;
}

void au_free(AuModel *am) {
    Model *m = (Model *)am;
    if (!m) return;
#ifdef AU_HAVE_MMAP
    if (m->mapped) { munmap((void *)m, m->arena); return; }
#endif
    free(m);
}

int au_prime(AuModel *am, const uint8_t *prior, size_t n) {
    Model *m = (Model *)am;
    size_t i = 0;
    while (i + 5 <= n) {
        U32 len = (U32)prior[i + 1] | (U32)prior[i + 2] << 8 | (U32)prior[i + 3] << 16
                | (U32)prior[i + 4] << 24;
        int fmt = prior[i];
        i += 5;
        if (fmt > AU_LINES || len > n - i) return 2;
        model_section(m, fmt);
        if (model_learn(m, prior + i, len)) return 3;      /* longer than the history */
        i += len;
    }
    return i == n ? 0 : 2;
}

uint64_t au_prior_id(const uint8_t *prior, size_t n) {
    U64 h = 0xcbf29ce484222325ull;
    const U64 k[] = { AURGUS_MODELSET, AU_TBITS, AU_HISTBITS, AU_MTBITS, AU_SEEDBITS,
                      sizeof(Model), (U64)n };
    for (size_t i = 0; i < sizeof k / sizeof *k; i++)
        for (int b = 0; b < 8; b++) { h ^= (k[i] >> (8 * b)) & 255; h *= 0x100000001b3ull; }
    for (size_t i = 0; i < n; i++) { h ^= prior[i]; h *= 0x100000001b3ull; }
    return h;
}

int au_detect(const uint8_t *b, size_t n) {
    size_t i = 0;
    while (i < n && (b[i] == ' ' || b[i] == '\n' || b[i] == '\t' || b[i] == '\r' || b[i] >= 0xEF)) i++;
    if (i < n && (b[i] == '{' || b[i] == '[')) return AU_JSON;
    if (i < n && b[i] == '<') return AU_XML;
    return AU_LINES;
}

int au_encode(AuModel *am, int fmt, const uint8_t *in, size_t n, uint8_t **out, size_t *on) {
    Model *m = (Model *)am;
    Coder k = { 0, 0xffffffffu, 0, NULL, 0, 0, 0, 0 };
    if (!m || !in || n < 1 || n > AURGUS_MAX) return 1;
    if (fmt == AU_AUTO) fmt = au_detect(in, n);
    if (fmt < AU_NONE || fmt > AU_LINES) return 1;
    U32 hd = (U32)fmt << 13 | (U32)(n - 1);
    put(&k, (U8)(hd >> 8)); put(&k, (U8)hd);
    model_section(m, fmt);
    for (size_t i = 0; i < n && !m->err; i++)
        for (int b = 7; b >= 0; b--) {
            int bit = in[i] >> b & 1;
            enc_bit(&k, predict(m), bit);
            update(m, bit);
        }
    enc_flush(&k);
    if (k.oom || m->err) { free(k.buf); return 3; }
    *out = k.buf; *on = k.n;
    return 0;
}

int au_decode(AuModel *am, const uint8_t *in, size_t n, uint8_t **out, size_t *on) {
    Model *m = (Model *)am;
    if (!m || !in || n < 2) return 2;
    Coder k = { 0, 0xffffffffu, 0, (U8 *)(uintptr_t)in, n, n, 2, 0 };
    U32 hd = (U32)in[0] << 8 | in[1];
    int fmt = (int)(hd >> 13) & 3;
    if (hd >> 15) return 2;                 /* the top bit is reserved */
    size_t len = (hd & 8191) + 1;
    U8 *o = malloc(len);
    if (!o) return 3;
    for (int i = 0; i < 4; i++) k.x = k.x << 8 | get(&k);
    model_section(m, fmt);
    for (size_t i = 0; i < len && !m->err; i++) {
        int c = 0;
        for (int b = 0; b < 8; b++) {
            int bit = dec_bit(&k, predict(m));
            update(m, bit);
            c = c << 1 | bit;
        }
        o[i] = (U8)c;
    }
    if (m->err) { free(o); return 3; }
    *out = o; *on = len;
    return 0;
}

/* -------------------------------------------------------------- snapshot */
/* 4096 bytes of header, then the arena exactly as it lies in memory.  It is a
 * cache for THIS machine and THIS build - byte order and struct layout are in
 * the key - and never a format anybody exchanges. */
#define SNAP_HDR 4096
typedef struct { char magic[8]; U32 modelset, endian; U64 arena, id, sum; } SnapHdr;
static const char SNAP_MAGIC[8] = { 'A', 'U', 'R', 'G', 'U', 'S', 's', '1' };

/* Over the whole arena, eight bytes at a time.  A damaged cache must be
 * rebuilt, not believed: a model that is one bit off writes codes nothing
 * else can read, and says nothing. */
static U64 arena_sum(const void *p, size_t n) {
    const U8 *b = p;
    U64 h = 0x9E3779B97F4A7C15ull, w;
    for (size_t i = 0; i + 8 <= n; i += 8) {
        memcpy(&w, b + i, 8);
        h = (h ^ w) * 0xFF51AFD7ED558CCDull;
        h ^= h >> 29;
    }
    return h;
}

int au_save(const AuModel *am, const char *path, uint64_t id) {
    const Model *m = (const Model *)am;
    char tmp[4200];
    static U8 hdr[SNAP_HDR];
    SnapHdr h;
    memset(&h, 0, sizeof h);
    memcpy(h.magic, SNAP_MAGIC, 8);
    h.modelset = AURGUS_MODELSET; h.endian = 0x01020304u; h.arena = m->arena; h.id = id;
    h.sum = arena_sum(m, m->arena);
    if (snprintf(tmp, sizeof tmp, "%s.tmp%ld", path, (long)
#ifdef AU_HAVE_MMAP
                 getpid()
#else
                 0
#endif
                 ) >= (int)sizeof tmp) return 1;
#ifdef AU_HAVE_MMAP
    int wfd = open(tmp, O_WRONLY | O_CREAT | O_TRUNC, 0600);
    FILE *f = wfd < 0 ? NULL : fdopen(wfd, "wb");
#else
    FILE *f = fopen(tmp, "wb");
#endif
    if (!f) return 1;
    memset(hdr, 0, sizeof hdr);
    memcpy(hdr, &h, sizeof h);
    int ok = fwrite(hdr, 1, SNAP_HDR, f) == SNAP_HDR && fwrite(m, 1, m->arena, f) == m->arena;
    ok = fclose(f) == 0 && ok;
    if (!ok || rename(tmp, path)) { remove(tmp); return 1; }
    return 0;
}

AuModel *au_load(const char *path, uint64_t id) {
    init_once();
    size_t a = au_arena_size();
    SnapHdr h;
    Model *m = NULL;
#ifdef AU_HAVE_MMAP
    int fd = open(path, O_RDONLY);
    if (fd < 0) return NULL;
    struct stat st;
    if (fstat(fd, &st) || (U64)st.st_size != (U64)SNAP_HDR + a
        || read(fd, &h, sizeof h) != (ssize_t)sizeof h) { close(fd); return NULL; }
    if (memcmp(h.magic, SNAP_MAGIC, 8) || h.modelset != AURGUS_MODELSET
        || h.endian != 0x01020304u || h.arena != a || h.id != id) { close(fd); return NULL; }
    void *p = mmap(NULL, a, PROT_READ | PROT_WRITE, MAP_PRIVATE, fd, SNAP_HDR);
    close(fd);
    if (p == MAP_FAILED) return NULL;
    m = p;
    if (m->arena != a || arena_sum(p, a) != h.sum) { munmap(p, a); return NULL; }
    m->mapped = 1;
#else
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    static U8 hdr[SNAP_HDR];
    m = malloc(a);
    if (!m || fread(hdr, 1, SNAP_HDR, f) != SNAP_HDR || fread(m, 1, a, f) != a) {
        fclose(f); free(m); return NULL;
    }
    fclose(f);
    memcpy(&h, hdr, sizeof h);
    if (memcmp(h.magic, SNAP_MAGIC, 8) || h.modelset != AURGUS_MODELSET
        || h.endian != 0x01020304u || h.arena != a || h.id != id || m->arena != a
        || arena_sum(m, a) != h.sum) {
        free(m); return NULL;
    }
    m->mapped = 0;
#endif
    fixup(m);
    /* The file is in the user's own cache, but nothing read from it is
     * trusted as an index: the tables are reached through masks, and the few
     * scalars that are used unmasked are clamped here. */
    m->tmask = (1u << P[P_TBITS]) - 1;
    m->pos &= HMASK;
    if (m->pos < 16) m->pos = 16;
    for (int j = 0; j < NMIX; j++) m->nw[j] = MIXSIZE[j];
    m->err = 0;
    return (AuModel *)m;
}

AuModel *au_open(const uint8_t *prior, size_t n, const char *cache_dir) {
    char path[4096];
    if (!prior) prior = au_builtin_prior(&n);
    if (!prior) return NULL;
    U64 id = au_prior_id(prior, n);
    int have = cache_dir && snprintf(path, sizeof path, "%s/aurgus-%d-%016llx.state", cache_dir,
                                     AURGUS_MODELSET, (unsigned long long)id) < (int)sizeof path;
    if (have) {
        AuModel *m = au_load(path, id);
        if (m) return m;
    }
    AuModel *m = au_new();
    if (!m) return NULL;
    if (au_prime(m, prior, n)) { au_free(m); return NULL; }
    if (have) au_save(m, path, id);         /* best effort: a cache, not a requirement */
    return m;
}
