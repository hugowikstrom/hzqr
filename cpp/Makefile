# hzqr-cli — standalone encoder/decoder for hzQR payloads.
# Dependencies: libbrotli-dev, libzstd-dev, and for encrypted codes libssl-dev
# (HMAC-SHA256, scrypt) and libicu-dev (NFKC). curl at runtime for `fetch`.
#
# The two context-mixing codecs, DaVinci (letter D) and Aurgus (letter A), are
# C and are carried in source under ../codecs; they are compiled here and
# linked in. Their bitstreams are format constants, so: no -march, and for
# DaVinci -fwrapv -fno-fast-math, exactly as its own Makefile has it. The
# objects are kept (the Aurgus prior is 1.9 MB of generated C) next to their
# sources, where .gitignore already expects objects.

CXX      ?= g++
CXXFLAGS ?= -O2 -std=c++17 -Wall -Wextra
CC       ?= cc
PKGS      = libbrotlienc libbrotlidec libzstd libcrypto icu-uc
CFLAGS_PK = $(shell pkg-config --cflags $(PKGS))
LIBS_PK   = $(shell pkg-config --libs $(PKGS))

CODECS    = ../codecs
AU        = $(CODECS)/aurgus
DV        = $(CODECS)/davinci
AU_CFLAGS = -O2 -std=c11 -Wall -Wextra -D_POSIX_C_SOURCE=200809L
DV_CFLAGS = -O3 -std=c11 -fwrapv -fno-fast-math
CODEC_OBJ = $(AU)/hzqr-aurgus.o $(AU)/hzqr-aurgus_prior.o $(DV)/hzqr-dv.o

hzqr-cli: hzqr.cpp hzqr_core.cpp hzqr_core.h hzqr_crypt.cpp hzqr_crypt.h vendor/json.hpp \
          $(AU)/aurgus.h $(DV)/hzqr_dv.h $(CODEC_OBJ)
	$(CXX) $(CXXFLAGS) $(CFLAGS_PK) -o $@ hzqr.cpp hzqr_core.cpp hzqr_crypt.cpp \
	    $(CODEC_OBJ) $(LIBS_PK)

$(AU)/hzqr-aurgus.o: $(AU)/aurgus.c $(AU)/aurgus.h
	$(CC) $(AU_CFLAGS) -c -o $@ $<

$(AU)/hzqr-aurgus_prior.o: $(AU)/aurgus_prior.c
	$(CC) $(AU_CFLAGS) -c -o $@ $<

$(DV)/hzqr-dv.o: $(DV)/hzqr_dv.c $(DV)/hzqr_dv.h $(DV)/src/davinci.c $(wildcard $(DV)/src/*.h)
	$(CC) $(DV_CFLAGS) -c -o $@ $<

clean:
	rm -f hzqr-cli $(CODEC_OBJ)

.PHONY: clean
