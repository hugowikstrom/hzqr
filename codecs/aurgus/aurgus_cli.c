// SPDX-License-Identifier: GPL-2.0-or-later
/*
 * aurgus - command line for the Aurgus coder.
 *
 *   aurgus c [-f n|j|x|l] < document > stream
 *   aurgus d              < stream   > document
 *   aurgus modelset                      the model set this build writes
 *   aurgus batch [-v] [-j N] < paths     one line per file: size, ok, path
 *
 *   -p FILE    prime with FILE instead of the built-in prior.  The stream is
 *              then NOT a model-set stream: only the same file decodes it.
 *   -C DIR     where the primed model is cached (default $AURGUS_CACHE, else
 *              $XDG_CACHE_HOME/aurgus, else ~/.cache/aurgus)
 *   -n         no cache: prime from scratch every time
 */
#include "aurgus.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

static void die(const char *s) { fprintf(stderr, "aurgus: %s\n", s); exit(1); }

static uint8_t *slurp(FILE *f, size_t *n) {
    size_t cap = 1 << 16, len = 0;
    uint8_t *b = malloc(cap);
    if (!b) die("out of memory");
    for (;;) {
        size_t r = fread(b + len, 1, cap - len, f);
        len += r;
        if (r == 0) break;
        if (len == cap) { cap *= 2; b = realloc(b, cap); if (!b) die("out of memory"); }
    }
    *n = len;
    return b;
}
static int fmt_of(const char *s) {
    switch (s[0]) { case 'j': return AU_JSON; case 'x': return AU_XML; case 'l': return AU_LINES;
                    case 'n': return AU_NONE; }
    die("format is n, j, x or l");
    return 0;
}
static void mkdirs(char *p) {
    for (char *s = p + 1; *s; s++)
        if (*s == '/') { *s = 0; mkdir(p, 0700); *s = '/'; }
    mkdir(p, 0700);
}
static const char *default_cache(void) {
    static char d[4000];
    const char *e = getenv("AURGUS_CACHE"), *x = getenv("XDG_CACHE_HOME"), *h = getenv("HOME");
    if (e && *e) snprintf(d, sizeof d, "%s", e);
    else if (x && *x) snprintf(d, sizeof d, "%s/aurgus", x);
    else if (h && *h) snprintf(d, sizeof d, "%s/.cache/aurgus", h);
    else return NULL;
    mkdirs(d);
    return d;
}

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: aurgus c|d|modelset|batch [-f fmt] [-p prior] [-C dir] [-n]\n"); return 2; }
    const char *mode = argv[1], *pfile = NULL, *cache = NULL;
    int fmt = AU_AUTO, verify = 0, jobs = 8, nocache = 0;
    for (int i = 2; i < argc; i++) {
        if (!strcmp(argv[i], "-p") && i + 1 < argc) pfile = argv[++i];
        else if (!strcmp(argv[i], "-C") && i + 1 < argc) cache = argv[++i];
        else if (!strcmp(argv[i], "-f") && i + 1 < argc) fmt = fmt_of(argv[++i]);
        else if (!strcmp(argv[i], "-n")) nocache = 1;
        else if (!strcmp(argv[i], "-v")) verify = 1;
        else if (!strcmp(argv[i], "-j") && i + 1 < argc) jobs = atoi(argv[++i]);
        else die("bad argument");
    }
    if (!strcmp(mode, "modelset")) { printf("%d\n", AURGUS_MODELSET); return 0; }
    if (!cache && !nocache) cache = default_cache();
    if (nocache) cache = NULL;

    uint8_t *prior = NULL; size_t pn = 0;
    if (pfile) {
        FILE *f = fopen(pfile, "rb");
        if (!f) { perror(pfile); return 1; }
        prior = slurp(f, &pn);
        fclose(f);
    } else if (!au_builtin_prior(&pn)) die("this build has no built-in prior; give one with -p");
    AuModel *m = au_open(prior, pn, cache);
    if (!m) die("cannot prime the model (bad prior, or out of memory)");

    if (!strcmp(mode, "c") || !strcmp(mode, "d")) {
        size_t n, on;
        uint8_t *in = slurp(stdin, &n), *out;
        int r = mode[0] == 'c' ? au_encode(m, fmt, in, n, &out, &on) : au_decode(m, in, n, &out, &on);
        if (r == 1) die("a document is 1 to 8192 bytes");
        if (r) die(mode[0] == 'c' ? "cannot encode" : "not an Aurgus stream");
        if (fwrite(out, 1, on, stdout) != on || fflush(stdout)) die("write failed");
        return 0;
    }
    if (!strcmp(mode, "batch")) {
        /* measurement: the model is primed once and every file gets a fork of
         * it; with -v the stream is decoded in a different process from the
         * one that made it */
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
                size_t n, on = 0;
                uint8_t *in = slurp(f, &n), *out = NULL;
                int ok = 1;
                if (verify) {
                    int pfd[2];
                    if (pipe(pfd)) _exit(1);
                    pid_t kid = fork();
                    if (kid == 0) {
                        close(pfd[0]);
                        if (au_encode(m, fmt, in, n, &out, &on)) _exit(1);
                        size_t w = 0;
                        while (w < on) { ssize_t r = write(pfd[1], out + w, on - w); if (r <= 0) _exit(1); w += (size_t)r; }
                        _exit(0);
                    }
                    close(pfd[1]);
                    uint8_t *cb = malloc(1 << 16);
                    for (;;) { ssize_t r = read(pfd[0], cb + on, (1 << 16) - on); if (r <= 0) break; on += (size_t)r; }
                    int st = 0;
                    waitpid(kid, &st, 0);
                    uint8_t *back = NULL; size_t bn = 0;
                    ok = st == 0 && !au_decode(m, cb, on, &back, &bn) && bn == n && !memcmp(back, in, n);
                } else if (au_encode(m, fmt, in, n, &out, &on)) ok = 0;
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
    die("unknown mode");
    return 2;
}
