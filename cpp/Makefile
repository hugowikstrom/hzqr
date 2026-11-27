# hzqr-cli — standalone encoder/decoder for hzQR payloads.
# Dependencies: libbrotli-dev, libzstd-dev (and curl at runtime for `fetch`).

CXX      ?= g++
CXXFLAGS ?= -O2 -std=c++17 -Wall -Wextra
PKGS      = libbrotlienc libbrotlidec libzstd
CFLAGS_PK = $(shell pkg-config --cflags $(PKGS))
LIBS_PK   = $(shell pkg-config --libs $(PKGS))

hzqr-cli: hzqr.cpp hzqr_core.cpp hzqr_core.h vendor/json.hpp
	$(CXX) $(CXXFLAGS) $(CFLAGS_PK) -o $@ hzqr.cpp hzqr_core.cpp $(LIBS_PK)

clean:
	rm -f hzqr-cli

.PHONY: clean
