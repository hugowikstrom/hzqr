// SPDX-License-Identifier: GPL-3.0-or-later
/*
 * sp.c - Aurgus: a structure-aware context-mixing coder for documents of
 * at most 8 kB that are meant to fit in one QR code.
 *
 * Three ideas, each of which can be switched off to be measured:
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
 * Written from scratch for this experiment; no code is taken from DaVinci.
 *
 *   sp c [-f n|j|x|l] [-D prior] < in > out
 *   sp d [-D prior] < in > out
 *   sp batch [-f fmt] [-D prior] [-v] [-j N] < list-of-paths
 *
 * Parameters can be overridden with SP_PARAMS="name=value,..." (see P[]).
 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <math.h>
#include <sys/wait.h>

typedef uint8_t U8;
typedef uint16_t U16;
typedef uint32_t U32;
typedef uint64_t U64;

/* ------------------------------------------------------------ parameters */
enum { P_TBITS, P_LIMIT, P_LR, P_W0, P_LR2, P_MINLEN, P_MASK, P_APM, P_COL,
       P_STRUCT, P_MMAX, P_CAL, P_APMR, P_DET, P_SEL, P_WLIM, P_MIN2, P_FAST, P_N };
static const char *PNAME[P_N] = { "tbits", "limit", "lr", "w0", "lr2", "minlen",
    "mask", "apm", "col", "struct", "mmax", "cal", "apmr", "det", "sel", "wlim", "min2", "fast" };
static int P[P_N] = { 24, 8, 12, 8000, 1, 4, 0xB1FFFF, 3, 1, 1, 48, 1, 4, 1, 0x3f, 255, 12, 1 };

static void params_from_env(void) {
    const char *e = getenv("SP_PARAMS");
    if (!e) return;
    char *s = strdup(e), *save = NULL;
    for (char *t = strtok_r(s, ",", &save); t; t = strtok_r(NULL, ",", &save)) {
        char *eq = strchr(t, '=');
        if (!eq) continue;
        *eq = 0;
        int ok = 0;
        for (int i = 0; i < P_N; i++)
            if (!strcmp(t, PNAME[i])) { P[i] = (int)strtol(eq + 1, NULL, 0); ok = 1; }
        if (!ok) { fprintf(stderr, "sp: unknown parameter %s\n", t); exit(2); }
    }
    free(s);
}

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
        RATE[n] = (int)(65536.0 / (m + 1.5));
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

typedef struct {
    int fmt;
    /* what the model reads */
    U32 K, Pth, tokh, sib, ptok;
    int kind, tokpos, depth;
    int seed; U32 seedid;
    /* JSON */
    int in_str, esc, is_key;
    struct { U8 type, expect_key; U32 path, key, prevkey, pkey; } st[DEPTH];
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
    typeof(p->st[0]) *f = &p->st[p->sp];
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
    typeof(p->st[0]) *f = &p->st[p->sp];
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
#define HISTMAX (1 << 23)
#define SEEDBITS 20
#define MTBITS 22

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
} Model;

static Model M;

static void *xcalloc(size_t n, size_t s) {
    void *p = calloc(n, s);
    if (!p) { fprintf(stderr, "sp: out of memory\n"); exit(1); }
    return p;
}

static void model_init(void) {
    Model *m = &M;
    memset(m, 0, sizeof *m);
    m->tmask = (1u << P[P_TBITS]) - 1;
    m->T = xcalloc((size_t)1 << P[P_TBITS], sizeof(Slot));
    m->hist = xcalloc(HISTMAX, 1);
    m->pos = 16;                        /* 0 means "nowhere" */
    m->mt = xcalloc((size_t)1 << MTBITS, sizeof(U32));
    m->mt2 = xcalloc((size_t)1 << MTBITS, sizeof(U32));
    m->ind = xcalloc(65536, 1);
    m->seedid = xcalloc((size_t)1 << SEEDBITS, sizeof(U32));
    m->seedpos = xcalloc((size_t)1 << SEEDBITS, sizeof(U32));
    for (int i = 0; i < 64; i++)
        for (int b = 0; b < 2; b++) {
            int v = b ? 65535 - 32768 / (i + 2) : 32768 / (i + 2);
            m->mm[i][b] = m->mm2[i][b] = (U16)v;
        }
    for (int a = 0; a < 16; a++) for (int b = 0; b < 4; b++) for (int k = 0; k < 8; k++) {
        m->cm[a][b][k][0] = 20000; m->cm[a][b][k][1] = 45000;
    }
    for (int k = 0; k < 8; k++) for (int i = 0; i < 256; i++) m->o0[k][i] = 32768;
    m->cal = xcalloc(NCTX, sizeof *m->cal);
    for (int i = 0; i < NCTX; i++) for (int n = 0; n < 8; n++) for (int j = 0; j < 33; j++)
        m->cal[i][n][j] = (U16)(squash((j - 16) * 128) * 16);
    static const int sizes[NMIX] = { 64 * 4, 8 * 16 * 4, 256 * 8, 16 * 3 * 4, 1024, 256 * 8, 1024 };
    for (int j = 0; j < NMIX; j++) {
        m->nw[j] = sizes[j];
        m->w[j] = xcalloc((size_t)sizes[j] * NIN, sizeof(int));
        for (int i = 0; i < sizes[j] * NIN; i++) m->w[j][i] = P[P_W0];
    }
    for (int k = 0; k < 8; k++) for (int j = 0; j <= NMIX; j++) m->w2[k][j] = 65536 / NMIX;
    m->a1 = xcalloc(65536, sizeof *m->a1);
    m->a2 = xcalloc(65536, sizeof *m->a2);
    m->a3 = xcalloc(65536, sizeof *m->a3);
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
    m->ctx[i++] = H3(5, c4, m->hist[pos - 5]);
    m->ctx[i++] = H3(6, c4, m->hist[pos - 5] | (U32)m->hist[pos - 6] << 8);
    m->ctx[i++] = H2(7, m->word);
    m->ctx[i++] = H3(8, m->word, m->prevword);
    m->ctx[i++] = H3(9, kind, H2(K, tokh));
    m->ctx[i++] = H3(10, Pt, tokh);
    m->ctx[i++] = H3(11, kind, H2(K, c1));
    m->ctx[i++] = H3(12, kind, H2(tp < 15 ? tp : 15, c1));
    /* column: what stood here in the previous token with the same address */
    int e = m->cvalid ? m->hist[m->cptr] : 256;
    m->expbyte = e;
    m->ctx[i++] = H3(13, (U32)e, H2(kind, c1));
    m->ctx[i++] = H3(14, (U32)e, K);
    int me = m->mlen ? m->hist[m->mptr] : 256;
    m->ctx[i++] = H3(15, (U32)me, (U32)(m->mlen < 16 ? m->mlen : 16) | (U32)e << 8);
    m->ctx[i++] = H3(16, Pt, c2);
    m->ctx[i++] = H3(17, K, m->word);
    m->ctx[i++] = H3(18, m->word, H2(m->prevword, m->prev2word));
    m->ctx[i++] = H2(19, m->lc4);
    m->ctx[i++] = H3(20, m->lc4 & 0xffffff, m->prevword);
    m->ctx[i++] = H3(21, m->ind[c2], c1);
    {
        U32 col = pos - m->line1, ab = m->line0 + col;
        U32 above = ab < m->line1 ? m->hist[ab] : 0;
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
        int e = m->hist[m->mptr] | 256;
        if ((U32)(e >> (8 - m->bitpos)) == c0) {
            mexp = e >> (7 - m->bitpos) & 1;
            int l = m->mlen < 32 ? m->mlen : 32 + (m->mlen >> 3 < 31 ? m->mlen >> 3 : 31);
            m->x[nx++] = stretch(m->mm[l][mexp] >> 4);
        } else m->x[nx++] = 0;
    } else m->x[nx++] = 0;
    int mexp2 = -1;
    if (m->mlen2) {
        int e = m->hist[m->mptr2] | 256;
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
        int me = m->mlen ? m->hist[m->mptr] : 0, ce = m->cvalid ? m->expbyte & 255 : 0;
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
        int e = m->hist[m->mptr] | 256;
        if ((U32)(e >> (8 - m->bitpos)) == c0) {
            int x = e >> (7 - m->bitpos) & 1;
            int l = m->mlen < 32 ? m->mlen : 32 + (m->mlen >> 3 < 31 ? m->mlen >> 3 : 31);
            U16 *t = &m->mm[l][x];
            *t = (U16)(*t + (((bit ? 65535 : 0) - *t) >> 6));
        }
    }
    if (m->mlen2) {
        int e = m->hist[m->mptr2] | 256;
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
    for (int i = 1; i <= n; i++) h = H2(h, m->hist[m->pos - (U32)i]);
    return h >> (32 - MTBITS);
}
static void match_step(Model *m, U32 *mt, U32 *mptr, int *mlen, int minlen, U8 c) {
    if (*mlen && m->hist[*mptr] == c) { if (*mlen < 65535) (*mlen)++; (*mptr)++; }
    else *mlen = 0;
    if (m->pos > (U32)minlen) {
        U32 h = hash_back(m, minlen);
        if (!*mlen) {
            U32 cand = mt[h];
            if (cand) {
                int l = 0;
                while (l < 255 && cand > (U32)l + 1 && m->hist[cand - 1 - (U32)l] == m->hist[m->pos - 1 - (U32)l]) l++;
                if (l >= minlen) { *mlen = l; *mptr = cand; }
            }
        }
        mt[h] = m->pos;
    }
}

static void byte_done(Model *m, U8 c) {
    Parser *q = &m->ps;
    if (m->pos >= HISTMAX - 8) { fprintf(stderr, "sp: history full\n"); exit(1); }
    /* column pointer follows, right or wrong */
    if (m->cvalid) {
        if (m->hist[m->cptr] == c) { if (m->crun < 255) m->crun++; }
        else { m->crun = 0; if (m->cmiss < 255) m->cmiss++; }
        m->cptr++;
        if (m->cptr >= m->pos) m->cvalid = 0;
    }
    m->ind[m->c4 & 0xffff] = c;
    m->hist[m->pos++] = c;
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
    m->hist[m->pos++] = 0;
    m->c4 = 0;
    m->line0 = m->line1 = m->pos;
    U32 id = (0xD0C00 + (U32)fmt) | 1, s = H2(id, 77) >> (32 - SEEDBITS);
    if (m->seedid[s] == id) { m->cptr = m->seedpos[s]; m->cvalid = 1; }
    m->crun = 0; m->cmiss = 0;
    m->seedid[s] = id; m->seedpos[s] = m->pos;
    set_contexts(m);
}

static void model_learn(Model *m, const U8 *buf, size_t n) {
    for (size_t i = 0; i < n; i++)
        for (int b = 7; b >= 0; b--) { predict(m); update(m, buf[i] >> b & 1); }
}

/* a prior is a sequence of sections: 1 byte format, 4 bytes length, bytes */
static void prime(Model *m, const char *path) {
    FILE *f = fopen(path, "rb");
    if (!f) { perror(path); exit(1); }
    U8 h[5];
    while (fread(h, 1, 5, f) == 5) {
        U32 n = (U32)h[1] | (U32)h[2] << 8 | (U32)h[3] << 16 | (U32)h[4] << 24;
        U8 *b = malloc(n ? n : 1);
        if (!b || fread(b, 1, n, f) != n) { fprintf(stderr, "sp: bad prior %s\n", path); exit(1); }
        model_section(m, h[0]);
        model_learn(m, b, n);
        free(b);
    }
    fclose(f);
}

/* ------------------------------------------------------ arithmetic coder */
typedef struct { U32 x1, x2, x; U8 *buf; size_t n, cap, rd; } Coder;

static void put(Coder *k, U8 c) {
    if (k->n == k->cap) { k->cap = k->cap ? k->cap * 2 : 4096; k->buf = realloc(k->buf, k->cap); }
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

static int STATS; static double COST[8]; static int CNT[8];
static size_t encode(Model *m, int fmt, const U8 *in, size_t n, U8 **out) {
    Coder k = { 0, 0xffffffffu, 0, NULL, 0, 0, 0 };
    if (n < 1 || n > 8192) { fprintf(stderr, "sp: 1..8192 bytes\n"); exit(1); }
    U32 hd = (U32)fmt << 13 | (U32)(n - 1);
    put(&k, (U8)(hd >> 8)); put(&k, (U8)hd);
    model_section(m, fmt);
    for (size_t i = 0; i < n; i++)
        for (int b = 7; b >= 0; b--) {
            int bit = in[i] >> b & 1;
            int pp = predict(m);
            if (STATS) { int kd = m->ps.kind & 7; COST[kd] += -log2((bit ? pp : 4096 - pp) / 4096.0); if (b == 7) CNT[kd]++; }
            enc_bit(&k, pp, bit);
            update(m, bit);
        }
    enc_flush(&k);
    *out = k.buf;
    return k.n;
}

static size_t decode(Model *m, const U8 *in, size_t n, U8 **out) {
    if (n < 2) { fprintf(stderr, "sp: truncated\n"); exit(1); }
    Coder k = { 0, 0xffffffffu, 0, (U8 *)in, n, n, 2 };
    U32 hd = (U32)in[0] << 8 | in[1];
    int fmt = (int)(hd >> 13) & 3;
    size_t len = (hd & 8191) + 1;
    U8 *o = malloc(len);
    for (int i = 0; i < 4; i++) k.x = k.x << 8 | get(&k);
    model_section(m, fmt);
    for (size_t i = 0; i < len; i++) {
        int c = 0;
        for (int b = 0; b < 8; b++) {
            int bit = dec_bit(&k, predict(m));
            update(m, bit);
            c = c << 1 | bit;
        }
        o[i] = (U8)c;
    }
    *out = o;
    return len;
}

/* -------------------------------------------------------------------- io */
static U8 *slurp(FILE *f, size_t *n) {
    size_t cap = 1 << 16, len = 0;
    U8 *b = malloc(cap);
    for (;;) {
        size_t r = fread(b + len, 1, cap - len, f);
        len += r;
        if (r == 0) break;
        if (len == cap) { cap *= 2; b = realloc(b, cap); }
    }
    *n = len;
    return b;
}
static int fmt_of(const char *s) {
    switch (s[0]) { case 'j': return F_JSON; case 'x': return F_XML; case 'l': return F_LINES;
                    case 'n': return F_NONE; }
    fprintf(stderr, "sp: format is n, j, x or l\n"); exit(2);
}
static int detect(const U8 *b, size_t n) {
    size_t i = 0;
    while (i < n && (b[i] == ' ' || b[i] == '\n' || b[i] == '\t' || b[i] == '\r' || b[i] >= 0xEF)) i++;
    if (i < n && (b[i] == '{' || b[i] == '[')) return F_JSON;
    if (i < n && b[i] == '<') return F_XML;
    return F_LINES;
}

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: sp c|d|batch [-f fmt] [-D prior] [-v] [-j N]\n"); return 2; }
    params_from_env();
    init_tables();
    init_rate();
    const char *mode = argv[1], *priors[16];
    int np = 0, fmt = -1, verify = 0, jobs = 8;
    for (int i = 2; i < argc; i++) {
        if (!strcmp(argv[i], "-D") && i + 1 < argc) priors[np++] = argv[++i];
        else if (!strcmp(argv[i], "-f") && i + 1 < argc) fmt = fmt_of(argv[++i]);
        else if (!strcmp(argv[i], "-v")) verify = 1;
        else if (!strcmp(argv[i], "-j") && i + 1 < argc) jobs = atoi(argv[++i]);
        else { fprintf(stderr, "sp: bad argument %s\n", argv[i]); return 2; }
    }
    model_init();
    for (int i = 0; i < np; i++) prime(&M, priors[i]);

    if (!strcmp(mode, "c") || !strcmp(mode, "d")) {
        size_t n, on;
        U8 *in = slurp(stdin, &n), *out;
        STATS = getenv("SP_STATS") != NULL;
        if (mode[0] == 'c') {
            on = encode(&M, fmt < 0 ? detect(in, n) : fmt, in, n, &out);
            if (STATS) {
                for (int i = 0; i < 8; i++)
                    if (CNT[i]) fprintf(stderr, "kind %d: %5d bytes -> %7.1f bytes (%.2f bits/byte)\n",
                                        i, CNT[i], COST[i] / 8, COST[i] / CNT[i]);
                return 0;
            }
        } else on = decode(&M, in, n, &out);
        fwrite(out, 1, on, stdout);
        return 0;
    }
    if (!strcmp(mode, "batch")) {
        char line[4096];
        int running = 0;
        fflush(stdout);
        while (fgets(line, sizeof line, stdin)) {
            line[strcspn(line, "\n")] = 0;
            if (!line[0]) continue;
            while (running >= jobs) { wait(NULL); running--; }
            pid_t pid = fork();
            if (pid == 0) {
                FILE *f = fopen(line, "rb");
                if (!f) { perror(line); _exit(1); }
                size_t n, on;
                U8 *in = slurp(f, &n), *out;
                int fm = fmt < 0 ? detect(in, n) : fmt;
                int ok = 1;
                if (verify) {
                    int pfd[2];
                    if (pipe(pfd)) _exit(1);
                    pid_t kid = fork();
                    if (kid == 0) {
                        close(pfd[0]);
                        on = encode(&M, fm, in, n, &out);
                        size_t w = 0;
                        while (w < on) { ssize_t r = write(pfd[1], out + w, on - w); if (r <= 0) _exit(1); w += (size_t)r; }
                        _exit(0);
                    }
                    close(pfd[1]);
                    U8 *cb = malloc(1 << 16); on = 0;
                    for (;;) { ssize_t r = read(pfd[0], cb + on, (1 << 16) - on); if (r <= 0) break; on += (size_t)r; }
                    waitpid(kid, NULL, 0);
                    U8 *back; size_t bn = decode(&M, cb, on, &back);
                    ok = bn == n && !memcmp(back, in, n);
                } else on = encode(&M, fm, in, n, &out);
                char o[4200];
                int l = snprintf(o, sizeof o, "%zu\t%d\t%s\n", on, ok, line);
                if (write(1, o, (size_t)l) != l) _exit(1);
                _exit(0);
            }
            running++;
        }
        while (running-- > 0) wait(NULL);
        return 0;
    }
    fprintf(stderr, "sp: unknown mode %s\n", mode);
    return 2;
}
