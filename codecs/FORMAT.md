# Codec letters A and D, and the binary frame

This is the contract every hZqr implementation (Python, Node server, C++ tool,
Android) follows. `testdata/codec-ad-vectors.json` holds the vectors.

## Letters

| letter | codec | dictionary | where it is valid |
|---|---|---|---|
| `B` | brotli -q 11 | profile dictionary | everywhere |
| `Z` | zstd -19 | profile dictionary | everywhere |
| `D` | DaVinci, **model set 2**, raw mode, level 1 | profile dictionary primes the model | everywhere `B` is |
| `A` | Aurgus, **model set 1** | none: its prior is built in | packed forms only: `HZ1:PA:` and `HZ1:FA<salt>:` |

`A` with a profile (`R`, the profile form of `F`, or a key record that names
a profile) is an error at encode time and an unknown payload at decode time.
A profile's schema and dictionary are what Aurgus replaces.

An Aurgus document is 1 to 8192 bytes. Longer input is refused with a message
that says so; it is never silently packed with another codec.

A DaVinci raw stream carries its own length and nothing else, so the decoder
is always given a limit: 1 MiB (`1 << 20`).

Both letters pin a model set. A new model set gets a new letter.

## Text forms (unchanged grammar, two more letters)

    HZ1:P<K>:<Base45>                    K in B Z D A
    HZ1:R<K><ID>[.<V>]:<Base45>          K in B Z D
    HZ1:F<K><SALT>:<Base45>              K in B Z D A
    HZ1:F<K><ID>.[<V>.]<SALT>:<Base45>   K in B Z D

## Under encryption: two more bytes for A and D

hZqr-E1 has no authentication tag. A wrong password is rejected because
garbage does not decompress, which holds for brotli and zstd and does not
hold for a context mixer: it turns any bits into text its model finds likely.
Measured without a check, 18 of 180 wrong passwords were accepted with `A`
and 1 of 180 with `D`.

So in every encrypted form (`F`, and a key record), and only there, the
plaintext handed to the cipher for codec `A` or `D` is

    <codec stream> <CRC-16/CCITT-FALSE of the codec's INPUT bytes, high byte first>

(polynomial 0x1021, initial value 0xFFFF, no reflection, no final XOR; the
check of `123456789` is 0x29B1). The decoder removes the two bytes, decodes
the stream and compares; a mismatch is "wrong password, or the code was
damaged". `B` and `Z` are unchanged. Unencrypted forms carry no check.

## Binary frame

For a QR code in byte mode: no Base45, the codec's bytes as they are. One
marker byte, then the body.

| first byte | means | then |
|---|---|---|
| `0xA1` | `HZ1:PA:` | the Aurgus stream |
| `0xB1` | `HZ1:PB:` | the brotli stream |
| `0xC1` | `HZ1:PZ:` | the zstd frame |
| `0xD2` | `HZ1:PD:` | the DaVinci raw stream |
| `0xFA` `0xFB` `0xFC` `0xFD` | `HZ1:F<K><SALT>:` with K = A, B, Z, D | 6 salt characters from `A-Z2-9`, then the ciphertext |

The low digit of the first four is the model set where there is one. The
frame is an exact re-packaging of the text form: `to_binary(text)` and
`from_binary(bytes)` are inverses, the body is the Base45-decoded body, and
everything else (decoding, decryption, limits) happens on the text form.
Profile forms and key-record forms have no binary frame.

No hZqr text payload starts with a byte >= 0x80, so the first byte tells the
two apart. A scanner must hand over the symbol's BYTES (jsQR `binaryData`,
ZXing `BYTE_SEGMENTS`); a scanner that only offers a string has already
re-encoded them and cannot read a binary code.

A frame is one byte-mode segment. Encode it with 8-bit mode forced
(`qrencode -8`): an encoder that optimises segments may put a run of digit
bytes in numeric mode, and a scanner's byte segments are then incomplete.

A marker with no body is refused, and so is an `F` frame shorter than eight
bytes. `to_binary` ignores trailing line ends on the text it is given.

`A` under a key record that names no profile is valid (the record holds the
codec letter); under one that names a profile it is not.
