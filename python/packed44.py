#!/usr/bin/env python3
"""hZqr v2 payload codec: one integer, one radix conversion, one header field.

    value = 1 << (24 + 8N)  |  id << 8N  |  int.from_bytes(payload, "big")
             ^ sentinel         ^ 24 bits    ^ N compressed bytes

WHY A FIXED WIDTH
The predecessor (research/E08-packed-base45/packed45.py) carried a variable
header and therefore a loop over four candidate widths with two interlocking
tag/width checks, because widths 8, 32 and 40 are all congruent to 0 modulo 8
and a plausible implementation decodes SILENTLY WRONG. One fixed width leaves
a single modulo check and no ambiguity. That is what the extra characters buy.

WHY A SENTINEL
It sits above the id, so bit_length is exactly 24 + 8N + 1. Leading zero bytes
in the payload survive, and the payload length needs no field of its own.

WHY 44 SYMBOLS
The QR alphanumeric table has a space at index 36. In a radix encoding the
leading digit is not under our control, and a leading or trailing space
survives neither trimming, nor copy-paste, nor a scanner that strips
whitespace. Dropping it costs 0.59% of the character capacity.

NOT RFC 9285. No Base45 decoder reads this. Conversion is bignum arithmetic
over the whole message — irrelevant for payloads that are always read whole
and under a few kilobytes, and not irrelevant above that.
"""
ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ$%*+-./:"
INDEX = {c: i for i, c in enumerate(ALPHABET)}
RADIX = len(ALPHABET)

ID_BITS = 24
MAX_ID = (1 << ID_BITS) - 1

# The id space. Ids 0 and 1 are the degenerate profiles — no dictionary, no
# transform — which is what keeps the codec off the wire entirely.
ID_PACKED_BROTLI = 0
ID_PACKED_ZSTD = 1
RESERVED_MAX = 255                  # 2..255 are doors not yet opened
PERMANENT_MIN = 256
EXPERIMENTAL_BIT = 1 << (ID_BITS - 1)
PERMANENT_MAX = EXPERIMENTAL_BIT - 1

def classify(pid: int) -> str:
    if pid in (ID_PACKED_BROTLI, ID_PACKED_ZSTD): return "packed"
    if pid <= RESERVED_MAX: return "reserved"
    if pid & EXPERIMENTAL_BIT: return "experimental"
    return "permanent"

def encode(payload: bytes, profile_id: int) -> str:
    if not 0 <= profile_id <= MAX_ID:
        raise ValueError(f"profile id {profile_id} does not fit in {ID_BITS} bits")
    n = len(payload)
    value = (1 << (ID_BITS + 8 * n)) | (profile_id << (8 * n)) | int.from_bytes(payload, "big")
    out = []
    while value:
        value, r = divmod(value, RADIX)
        out.append(ALPHABET[r])
    return "".join(reversed(out))

def decode(text: str):
    """-> (payload, profile_id). Raises ValueError on anything malformed."""
    value = 0
    for ch in text:
        i = INDEX.get(ch)
        if i is None:
            raise ValueError(f"character {ch!r} is not in the hZqr alphabet")
        value = value * RADIX + i
    if value == 0:
        raise ValueError("empty payload")
    bits = value.bit_length() - 1                 # strip the sentinel
    value &= (1 << bits) - 1
    if bits < ID_BITS or (bits - ID_BITS) % 8:
        raise ValueError("not an hZqr v2 payload: length is not a whole number of bytes")
    n = (bits - ID_BITS) // 8
    pid = value >> (8 * n)
    if classify(pid) == "reserved":
        raise ValueError(f"profile id {pid} is reserved")
    return (value & ((1 << (8 * n)) - 1)).to_bytes(n, "big"), pid
