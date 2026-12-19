#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""E28, part one: Argus against DaVinci and the usual codecs, file by file.

    files.py ARGUS DAVINCI HZ NAME=DIR [NAME=DIR ...]    writes results-files.json

Every file in each directory is packed with each codec at its strongest
ordinary setting.  The two context mixers are unpacked again by a separate
process and compared with the file; the others are trusted to their own
frame checks.  Argus and DaVinci run at their default level 6.

E28_JOBS sets the number of files in flight (default 6): the context mixers
take up to 0.8 GB each on a 100 MB file.
"""
import json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ARGUS, DAVINCI, HZ = sys.argv[1:4]
CODECS = {
    'zstd-19': ['zstd', '-19', '-q', '-c'],
    'zstd-22-long': ['zstd', '--ultra', '-22', '--long=31', '-q', '-c'],
    'xz-9e': ['xz', '-9e', '-c'],
    'brotli-11': ['brotli', '-q', '11', '-c'],
    'brotli-11-lw30': ['brotli', '-q', '11', '--large_window=30', '-c'],
    'hzcm': [HZ, 'hzcm', 'pack'],
    'davinci': [DAVINCI, 'pack'],
    'argus': [ARGUS, 'pack'],
}
BACK = {'davinci': [DAVINCI, 'unpack'], 'argus': [ARGUS, 'unpack']}


def one(path):
    data = Path(path).read_bytes()
    r = {'bytes': len(data)}
    for k, argv in CODECS.items():
        out = subprocess.run(argv, input=data, capture_output=True, check=True).stdout
        if k in BACK:
            back = subprocess.run(BACK[k], input=out, capture_output=True, check=True).stdout
            if back != data:
                raise SystemExit(f'{k}: round trip failed on {path}')
        r[k] = len(out)
    # the parser is in the stream: header byte 10
    names = ['none', 'json', 'xml', 'lines', 'csv', 'csv-semicolon', 'tsv', 'csv-pipe']
    r['parser'] = names[out[10]] if out[10] < len(names) else str(out[10])
    return path, r


def main():
    res = {}
    for arg in sys.argv[4:]:
        name, d = arg.split('=', 1)
        files = sorted(str(p) for p in Path(d).iterdir() if p.is_file())
        with ThreadPoolExecutor(int(os.environ.get('E28_JOBS', '6'))) as ex:
            rows = dict(ex.map(one, files))
        # file names of a public corpus are kept; anything else is a checksum
        res[name] = {Path(p).name: r for p, r in rows.items()}
        tot = {k: sum(r[k] for r in rows.values()) for k in ['bytes'] + list(CODECS)}
        print(name, len(rows), 'files', tot, flush=True)
        (HERE / 'results-files.json').write_text(json.dumps(res, indent=1, sort_keys=True) + '\n')


if __name__ == '__main__':
    main()
