#!/usr/bin/env python3
"""Run several parameter settings side by side and print one line each.

    sweep.py PRIOR_DIR name=k=v,k=v name2= ...   [--sets dev,td-dev] [--fmt a]

A line shows the total bytes per set and the change against the first setting.
Results are appended to results/sweeps.jsonl.
"""
import json, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import ev

HERE = Path(__file__).resolve().parent


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    opts = dict(a[2:].split('=', 1) for a in sys.argv[1:] if a.startswith('--'))
    sets = opts.get('sets', 'dev,td-dev').split(',')
    fmt = opts.get('fmt', 'a')
    prior = args[0] if args[0] != '-' else None
    jobs = [(a.split('=', 1)[0], a.split('=', 1)[1] if '=' in a else '') for a in args[1:]]
    rows = {s: ev.load_set(s) for s in sets}

    def one(job):
        name, params = job
        pd = prior
        if params.startswith('@'):            # name=@prior_dir[:params]
            pd, _, params = params[1:].partition(':')
        out = {}
        for s in sets:
            res = ev.measure(rows[s], fmt, None, pd, params or None)
            out[s] = sum(res.values())
            out[s + '/by'] = {}
            for r in rows[s]:
                out[s + '/by'][r[3]] = out[s + '/by'].get(r[3], 0) + res[r[0]]
        return out
    with ThreadPoolExecutor(int(opts.get('par', 4))) as ex:
        outs = list(ex.map(one, jobs))
    ref = outs[0]
    with open(HERE / 'results' / 'sweeps.jsonl', 'a') as f:
        for (name, params), o in zip(jobs, outs):
            f.write(json.dumps({'t': time.strftime('%F %T'), 'prior': prior, 'name': name,
                                'params': params, 'fmt': fmt, **o}) + '\n')
            print(f"{name:<22}" + ''.join(
                f"{o[s]:>9}{100 * (o[s] / ref[s] - 1):>+7.2f}%" for s in sets))
    if opts.get('by'):
        for (name, _), o in zip(jobs, outs):
            print(name, {s: o[s + '/by'] for s in sets})


if __name__ == '__main__':
    main()
