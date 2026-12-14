# SPDX-License-Identifier: GPL-3.0-or-later
# Aurgus.  A C11 compiler and nothing else.  No -march here on purpose: the
# bitstream is a format constant, and `make check` proves a vectorised build
# writes the same bytes.
CC     ?= cc
CFLAGS ?= -O2
CFLAGS += -std=c11 -Wall -Wextra -D_POSIX_C_SOURCE=200809L
SRC     = aurgus.c aurgus_prior.c

aurgus: $(SRC) aurgus_cli.c aurgus.h
	$(CC) $(CFLAGS) -o $@ $(SRC) aurgus_cli.c

libaurgus.a: $(SRC) aurgus.h
	$(CC) $(CFLAGS) -c $(SRC)
	ar rcs $@ aurgus.o aurgus_prior.o

check: aurgus
	sh tests/test-all.sh

clean:
	rm -f aurgus libaurgus.a *.o tests/aurgus-*

.PHONY: check clean
