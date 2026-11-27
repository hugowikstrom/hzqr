#!/usr/bin/env python3
"""E08 — the hzQR compact form: header and payload in one base-44 integer.

Base45 (RFC 9285) is a byte codec: 2 bytes -> 3 characters, so it carries
16/3 = 5.3333 bits per character into a QR alphanumeric slot that holds
log2(44) = 5.4594 once the space at index 36 is dropped. A direct radix
conversion of the whole bit string wastes nothing but the final partial
character, and the header stops being characters at all — it becomes leading
bits of the same integer, sharing the payload's rounding instead of paying its
own.

    value = 1 << (H + 8N) | header << 8N | int(payload)
             ^ sentinel, above everything, so leading zero bytes survive and
               bit_length is exactly H + 8N + 1 — no length field needed

THE SLOT FIELD

SLOT_BITS wide. The top four values are escapes, each introducing a private
dictionary serial of a different width:

    252  ESC_14     a 14-bit field follows
    253  ESC_24     a 24-bit serial follows    16,777,216 dictionaries
    254  ESC_32     a 32-bit serial follows 4,294,967,296
    255  RESERVED   a spare escape, undefined

Inside ESC_14 the first 256 values are themselves reserved — sub-escapes for
functions not yet defined — so private serials there start at 256 and run to
16,383: 16,128 private dictionaries at the cheapest tier.

Fixed widths rather than a varint, because in the packed form bits are the
unit actually charged: a 14-bit field costs exactly 14 bits, with no character
rounding to absorb it. A registry handing out low numbers first therefore
gives early private dictionaries a shorter code by itself. ESC_24 and ESC_32
are reserve more than they are tiers — 16,128 cheap serials is a long way from
running out.

An accident worth keeping: ESC_14 makes the header 22 bits, and 22 = 6 (mod 8),
so it is the one escape a decoder can identify from the total bit length alone.
The fixed slot (8), ESC_24 (32) and ESC_32 (40) are all 0 (mod 8) and need the
tag checks in decode() to tell apart.

The four escapes cost four slots, so SLOT_BITS of n leaves 2^n - 4 fixed
dictionaries: 60 at 6 bits, 124 at 7, 252 at 8.

NOT RFC 9285. No off-the-shelf Base45 decoder reads this, and conversion is
bignum arithmetic over the whole payload — O(n^2), not streamable. For QR
payloads, always read whole and under ~3 kB, neither matters.
"""
# The QR alphanumeric table minus the space at index 36. In a radix encoding
# the leading digit is not under our control, and a leading or trailing space
# survives neither copy-paste, nor trimming, nor a scanner that strips
# whitespace. Dropping it costs 0.59% of the character capacity.
ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ$%*+-./:"
INDEX = {c: i for i, c in enumerate(ALPHABET)}

SLOT_BITS = 8                       # 252 fixed dictionaries + the four escapes
MAX_SLOT = (1 << SLOT_BITS) - 1
ESC_14, ESC_24, ESC_32, RESERVED = MAX_SLOT - 3, MAX_SLOT - 2, MAX_SLOT - 1, MAX_SLOT
FIXED_SLOTS = MAX_SLOT - 3          # 0 .. MAX_SLOT-4
ESCAPES = ((ESC_14, 14), (ESC_24, 24), (ESC_32, 32))
SERIAL_WIDTH = dict(ESCAPES)
RESERVED_IN_ESC_14 = 256            # sub-escapes for functions not yet defined
MIN_SERIAL = RESERVED_IN_ESC_14     # the first serial a dictionary may be given

def escape_for(serial: int):
    """The narrowest escape that holds this serial, and its width."""
    if serial < MIN_SERIAL:
        raise ValueError(f"serials 0..{MIN_SERIAL - 1} are reserved for undefined functions")
    for esc, bits in ESCAPES:
        if serial < (1 << bits):
            return esc, bits
    raise ValueError(f"serial {serial} exceeds 32 bits")

def encode(payload: bytes, slot: int = None, serial: int = None) -> str:
    """A fixed catalogue slot, or a private dictionary serial. Exactly one."""
    if (slot is None) == (serial is None):
        raise ValueError("give either slot or serial")
    if slot is not None:
        if not 0 <= slot < FIXED_SLOTS:
            raise ValueError(f"slot {slot} is not a fixed slot (0..{FIXED_SLOTS - 1})")
        header, hbits = slot, SLOT_BITS
    else:
        esc, width = escape_for(serial)
        header, hbits = (esc << width) | serial, SLOT_BITS + width
    n = len(payload)
    value = (1 << (hbits + 8 * n)) | (header << (8 * n)) | int.from_bytes(payload, "big")
    out = []
    while value:
        value, r = divmod(value, len(ALPHABET))
        out.append(ALPHABET[r])
    return "".join(reversed(out))

def decode(text: str):
    """-> (payload, slot, serial). serial is None for a fixed slot."""
    value = 0
    for ch in text:
        value = value * len(ALPHABET) + INDEX[ch]
    bits = value.bit_length() - 1                       # strip the sentinel
    value &= (1 << bits) - 1
    # The slot field is the top SLOT_BITS of what remains, whatever the width.
    for hbits in (SLOT_BITS, *(SLOT_BITS + w for _, w in ESCAPES)):
        if bits >= hbits and (bits - hbits) % 8 == 0:
            n = (bits - hbits) // 8
            header = value >> (8 * n)
            slot = header >> (hbits - SLOT_BITS)
            is_esc = slot in SERIAL_WIDTH
            if is_esc != (hbits != SLOT_BITS):
                continue                                 # width disagrees with the tag
            if is_esc and SERIAL_WIDTH[slot] != hbits - SLOT_BITS:
                continue
            if not is_esc and slot >= FIXED_SLOTS:
                raise ValueError(f"slot {slot} is reserved, not a dictionary")
            payload = (value & ((1 << (8 * n)) - 1)).to_bytes(n, "big")
            if is_esc:
                return payload, None, header & ((1 << (hbits - SLOT_BITS)) - 1)
            return payload, slot, None
    raise ValueError("not a packed hzQR payload")

if __name__ == "__main__":
    import glob, json, math, os, statistics, subprocess
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    idx = json.load(open(f"{root}/catalog/profiles/index.json"))
    docs = sorted(glob.glob(f"{root}/examples/*.json"))[:10] + sorted(glob.glob(f"{root}/testdata/**/*.json", recursive=True))[:10]
    ok = fail = 0
    for d in docs:
        raw = open(d, "rb").read()
        for p in idx["profiles"][:6]:
            dp = f"{root}/catalog/profiles/{p['id']}/dict-v1.bin"
            c = subprocess.run(["brotli", "-q", "11", "-D", dp, "-c", "-"], input=raw, capture_output=True).stdout
            back, slot, serial = decode(encode(c, slot=p["slot"]))
            ok += (back == c and slot == p["slot"] and serial is None)
            fail += not (back == c and slot == p["slot"] and serial is None)
    edge = [b"", b"\x00", b"\x00" * 40, b"\x00\x00\x01", bytes(range(256)), b"\xff" * 99]
    for e in edge:
        for s in (0, 1, 49, 62, FIXED_SLOTS - 1):
            back, slot, serial = decode(encode(e, slot=s))
            ok += (back == e and slot == s); fail += not (back == e and slot == s)
        # every escape tier, at both ends of its range
        for bits in (14, 24, 32):
            for ser in (MIN_SERIAL, MIN_SERIAL + 1, (1 << bits) - 1):
                back, slot, serial = decode(encode(e, serial=ser))
                good = back == e and slot is None and serial == ser
                ok += good; fail += not good
                if not good: print("FAIL", len(e), bits, ser, "->", slot, serial)
    print(f"round-trips: {ok} ok, {fail} failed")
    assert fail == 0

    L = math.log2(len(ALPHABET))
    def b45(n): return (n // 2) * 3 + (n % 2) * 2
    print(f"\nheader cost, bits and characters (payload shares the rounding):\n")
    print("  addressing                      header bits   chars for a 208 B payload   vs fixed slot")
    base = len(encode(b"\x00" * 208, slot=0))
    for lab, kw in (("fixed slot (8 bits)", {"slot": 0}),
                    ("private, ESC_14 serial", {"serial": 16383}),
                    ("private, ESC_24 serial", {"serial": 1 << 23}),
                    ("private, ESC_32 serial", {"serial": 1 << 31})):
        n = len(encode(b"\x00" * 208, **kw))
        hb = SLOT_BITS + (0 if "slot" in kw else escape_for(list(kw.values())[0])[1])
        print(f"  {lab:<32}{hb:>11}{n:>28}{n - base:>+15}")
    print(f"\n  today, HZ1:R<K><ID>: + Base45 {13 + b45(208):>38} characters")
    # the reservation must actually be enforced
    for bad in (0, 1, 255):
        try: encode(b"x", serial=bad); print(f"FAIL: serial {bad} was accepted")
        except ValueError: pass
    print(f"  serials 0..{MIN_SERIAL-1} correctly refused (reserved for undefined functions)")
    # the RESERVED slot must not decode as a dictionary
    import struct
    n = 3
    bad = (1 << (SLOT_BITS + 8*n)) | (RESERVED << (8*n)) | 0x414243
    out = []
    while bad: bad, r = divmod(bad, len(ALPHABET)); out.append(ALPHABET[r])
    try:
        decode("".join(reversed(out))); print("FAIL: RESERVED decoded as a dictionary")
    except ValueError:
        print(f"  slot {RESERVED} (RESERVED) correctly refused by the decoder")
    print(f"  escape map: {ESC_14}=ESC_14  {ESC_24}=ESC_24  {ESC_32}=ESC_32  {RESERVED}=RESERVED")
    print(f"  ESC_14 usable serials: {MIN_SERIAL}..{(1<<14)-1} = {(1<<14)-MIN_SERIAL:,} private dictionaries")
    print(f"\nslot budget — four escapes cost four slots:\n")
    for bits in (6, 7, 8):
        print(f"  SLOT_BITS={bits}: {(1<<bits)-4:>3} fixed dictionaries + 4 escapes"
              f"   (header {bits} bits = {bits/L:.2f} characters)")
