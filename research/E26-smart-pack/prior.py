#!/usr/bin/env python3
"""Build priors: the text the model reads before a document.

A prior file is a sequence of sections (1 byte format, 4 bytes length, bytes).
One prior per target format; the target's own format comes last because what
the model read most recently weighs most.

Sources, never test material:
    sys   the `train` part of corpus.json (files of other packages than dev/test)
    cat   catalog/documents/*.json, the catalogue's generated training documents

    prior.py OUTDIR --sources sys[,cat] --build whole|frag [--cap KB] [--capother KB]
"""
import argparse, hashlib, json, re, struct, sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
FCODE = {'none': 0, 'json': 1, 'xml': 2, 'lines': 3}
WORD = re.compile(r"[^\W\d_]{3,}", re.UNICODE)


def section(fmt, data):
    return bytes([FCODE[fmt]]) + struct.pack('<I', len(data)) + data


VENDOR = {}


def rr(docs, cap):
    """round-robin over vendors, each vendor's smallest file first: the most
    different packages a byte budget can hold"""
    g = {}
    for b in sorted(docs, key=len):
        g.setdefault(VENDOR.get(id(b), '?'), []).append(b)
    out, n, i = [], 0, 0
    while True:
        took = False
        for v in sorted(g):
            if i < len(g[v]) and n + len(g[v][i]) <= cap:
                out.append(g[v][i]); n += len(g[v][i]); took = True
        if not took:
            break
        i += 1
    return out[::-1]


def sources(names):
    """-> {format: [bytes, ...]} in a deterministic shuffled order"""
    out = {'json': [], 'xml': [], 'lines': []}
    if 'sys' in names:
        where = json.loads((HERE / 'corpus.local.json').read_text())
        for r in json.loads((HERE / 'corpus.json').read_text()):
            if r['split'] == 'train':
                b = Path(where[r['sha256']]).read_bytes()
                VENDOR[r['sha256']] = r['vendor']
                out[r['format']].append((r['sha256'], b))
                VENDOR[id(b)] = r['vendor']
    if 'cat' in names:
        for f in sorted((ROOT / 'catalog' / 'documents').glob('*.json')):
            d = json.loads(f.read_bytes())
            b = json.dumps(d, separators=(',', ':'), ensure_ascii=False).encode()
            out['json'].append((hashlib.sha256(b).hexdigest(), b))
    return {k: [b for _, b in sorted(v)] for k, v in out.items()}


def take(docs, cap):
    """whole documents under a byte cap; the smallest first so the cap holds many"""
    out, n = [], 0
    for b in docs:
        if n + len(b) > cap:
            continue
        out.append(b)
        n += len(b)
    return out


def fragments(docs, fmt, cap):
    """Distinct short pieces, most frequent last; no document survives whole.

    A piece is a line (lines), a tag with its attributes or a text run (xml),
    or a "key":value member with a short value (json).  Words go first.
    """
    pieces, words = Counter(), Counter()
    for b in docs:
        t = b.decode('utf-8', 'replace')
        for w in set(WORD.findall(t)):
            words[w] += 1
        if fmt == 'json':
            found = set(re.findall(r'"[^"\\]{1,40}":(?:"[^"\\]{0,40}"|[-0-9.eE]{1,12}|true|false|null|\[|\{)', t))
        elif fmt == 'xml':
            found = set(re.findall(r'<[^<>]{1,120}>', t))
        else:
            found = {l for l in t.split('\n') if 3 <= len(l) <= 120}
        for p in found:
            pieces[p] += 1
    sep = {'json': ',', 'xml': '', 'lines': '\n'}[fmt]
    keep = [p for p, n in sorted(pieces.items(), key=lambda kv: (kv[1], kv[0])) if n >= 2]
    wl = [w for w, n in sorted(words.items(), key=lambda kv: (kv[1], kv[0])) if n >= 2]
    body = sep.join(keep).encode()
    wbody = ' '.join(wl).encode()
    wbody = wbody[-(cap // 4):]
    body = body[-(cap - len(wbody)):]
    return wbody, body


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--sources', default='sys')
    ap.add_argument('--build', default='whole')
    ap.add_argument('--cap', type=int, default=2000)
    ap.add_argument('--capother', type=int, default=2000)
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    src = sources(a.sources.split(','))
    for target in ('json', 'xml', 'lines'):
        blob = b''
        order = [f for f in src if f != target] + [target]
        for f in order:
            cap = (a.cap if f == target else a.capother) * 1000
            if cap <= 0 or not src[f]:
                continue
            if a.build in ('whole', 'rr'):
                for b in (take if a.build == 'whole' else rr)(src[f], cap):
                    blob += section(f, b)
            else:
                w, body = fragments(src[f], f, cap)
                blob += section('none', w) + section(f, body)
        (out / f'{target}.prior').write_bytes(blob)
        print(target, len(blob))


if __name__ == '__main__':
    main()
