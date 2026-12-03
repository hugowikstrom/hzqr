# hzqr-cli — standalone encoder/decoder for hzQR payloads.
# Dependencies: libbrotli-dev, libzstd-dev, and for encrypted codes libssl-dev
# (HMAC-SHA256, scrypt) and libicu-dev (NFKC). curl at runtime for `fetch`.

CXX      ?= g++
CXXFLAGS ?= -O2 -std=c++17 -Wall -Wextra
PKGS      = libbrotlienc libbrotlidec libzstd libcrypto icu-uc
CFLAGS_PK = $(shell pkg-config --cflags $(PKGS))
LIBS_PK   = $(shell pkg-config --libs $(PKGS))

hzqr-cli: hzqr.cpp hzqr_core.cpp hzqr_core.h hzqr_crypt.cpp hzqr_crypt.h vendor/json.hpp
	$(CXX) $(CXXFLAGS) $(CFLAGS_PK) -o $@ hzqr.cpp hzqr_core.cpp hzqr_crypt.cpp $(LIBS_PK)

clean:
	rm -f hzqr-cli

.PHONY: clean
