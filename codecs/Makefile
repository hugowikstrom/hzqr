# The two context-mixing codecs hZqr carries in source: DaVinci (letter D) and
# Aurgus (letter A).  `make` builds the two programs the Python tool and the
# server run; the C++ tool and the Android app link the libraries instead.
all:
	$(MAKE) -C davinci davinci
	$(MAKE) -C aurgus aurgus
clean:
	$(MAKE) -C davinci clean
	$(MAKE) -C aurgus clean
.PHONY: all clean
