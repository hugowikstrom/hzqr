#!/usr/bin/env python3
"""QR accounting: which version a payload lands on.

Two ways to carry a packed document:

    text    what hZqr does today: "HZ1:P<codec>:" + base45, alphanumeric mode
            (5.5 bits per character, 3 characters per 2 bytes: +3.1 %)
    binary  the bytes themselves in byte mode (8 bits per byte, no surcharge)

Capacities are the standard's tables.  `python3 qr.py --check` compares them
with what qrencode actually produces.
"""
import struct, subprocess, sys

BYTE = {
    'L': [17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367, 425, 458, 520, 586, 644, 718,
          792, 858, 929, 1003, 1091, 1171, 1273, 1367, 1465, 1528, 1628, 1732, 1840, 1952,
          2068, 2188, 2303, 2431, 2563, 2699, 2809, 2953],
    'M': [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560,
          624, 666, 711, 779, 857, 911, 997, 1059, 1125, 1190, 1264, 1370, 1452, 1538, 1628,
          1722, 1809, 1911, 1989, 2099, 2213, 2331],
}
ALNUM = {
    'L': [25, 47, 77, 114, 154, 195, 224, 279, 335, 395, 468, 535, 619, 667, 758, 854, 938, 1046,
          1153, 1249, 1352, 1460, 1588, 1704, 1853, 1990, 2132, 2223, 2369, 2520, 2677, 2840,
          3009, 3183, 3351, 3537, 3729, 3927, 4087, 4296],
    'M': [20, 38, 61, 90, 122, 154, 178, 221, 262, 311, 366, 419, 483, 528, 600, 656, 734, 816,
          909, 970, 1035, 1134, 1248, 1326, 1451, 1542, 1637, 1732, 1839, 1994, 2113, 2238,
          2369, 2506, 2632, 2780, 2894, 3054, 3220, 3391],
}


def version(n, table, ecc='L'):
    """smallest version that holds n units, or None"""
    for v, cap in enumerate(table[ecc], 1):
        if n <= cap:
            return v
    return None


def binary_version(nbytes, ecc='L'):
    return version(nbytes, BYTE, ecc)


def text_version(nbytes, header=7, ecc='L'):
    """today's envelope: header characters + base45 of nbytes"""
    chars = header + 3 * (nbytes // 2) + (2 if nbytes % 2 else 0)
    return version(chars, ALNUM, ecc)


def _qrencode_version(data, ecc, binary):
    cmd = ['qrencode', '-l', ecc, '-m', '0', '-s', '1', '-t', 'PNG', '-o', '-']
    if binary:
        cmd.insert(1, '-8')
    p = subprocess.run(cmd, input=data, capture_output=True)
    if p.returncode:
        return None
    return (struct.unpack('>I', p.stdout[16:20])[0] - 17) // 4


if __name__ == '__main__' and '--check' in sys.argv:
    bad = 0
    for ecc in 'LM':
        for v in range(1, 41):
            for delta in (0, 1):
                n = BYTE[ecc][v - 1] + delta
                got = _qrencode_version(bytes([0xA5]) * n, ecc, True)
                want = binary_version(n, ecc)
                bad += got != want
                n = ALNUM[ecc][v - 1] + delta
                got = _qrencode_version(b'A' * n, ecc, False)
                want = version(n, ALNUM, ecc)
                bad += got != want
    print('mismatches against qrencode:', bad)
