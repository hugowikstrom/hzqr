# SPDX-License-Identifier: GPL-2.0-or-later
CC     ?= cc
CFLAGS ?= -O3
CFLAGS += -std=c11 -fwrapv -fno-fast-math

davinci: src/davinci.c src/*.h
	$(CC) $(CFLAGS) -o $@ src/davinci.c

libhzqrdv.a: hzqr_dv.c hzqr_dv.h src/davinci.c src/*.h
	$(CC) $(CFLAGS) -c hzqr_dv.c
	ar rcs $@ hzqr_dv.o

clean:
	rm -f davinci libhzqrdv.a *.o

.PHONY: clean
