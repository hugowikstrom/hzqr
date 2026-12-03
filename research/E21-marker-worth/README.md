# E21 — How often does the `HZ1:E` label cost a QR version?

## Claim

The label that says "this is an encrypted hZqr code" is six characters:
`HZ1:E` in front of the key id and a colon behind it. QR capacity moves in
steps, so six characters usually cost nothing and sometimes cost a whole
version. Measured by asking the server about every example document it offers:

| | codes | fit in a QR code | label costs a version |
|---|--:|--:|--:|
| **all** | 608 | 427 | **37 — 8.7 %** |
| ECC L | 152 | 122 | 8 — 6.6 % |
| ECC M | 152 | 114 | 10 — 8.8 % |
| ECC Q | 152 | 103 | 9 — 8.7 % |
| ECC H | 152 | 88 | 10 — 11.4 % |
| packed | 320 | 226 | 17 — 7.5 % |
| profile | 288 | 201 | 20 — 10.0 % |

**About one code in twelve.** For the other eleven the label is free: the
code is the same size with it or without it, and with it any reader — one
written by someone who has never seen this server — knows what it is holding.

So the rule the server now follows is the one the numbers suggest: **keep the
label, and drop it only for a code where it costs a version.** 26 of the 80
documents hit that at one error-correction level or another, which is why it
is decided per code and not per document or per deployment.

## What dropping it never did

**In no case was the label the difference between fitting and not fitting.**
181 codes fit in no QR code at all, and every one of them fails with the label
and without it. The `only-way-to-fit` branch exists in the server and is
tested by construction, but across this corpus it fired zero times. Six
characters do not rescue a document that is too big; they shave one version
off one that already fits.

## What the bare form costs

A version is four modules a side — at the median version here, 21, that is
101 modules against 97. That is the whole gain. Against it:

- **A reader that does not know the format learns nothing from the code.**
  The bare form is six characters of key id and then Base45; nothing says
  hZqr, nothing says encrypted.
- **A revoked bare code cannot be told from text.** Revoking deletes the
  record, and the record was the only thing that identified the code. The
  server answers "plain text — but if this is an encrypted code, its key is
  gone", which is the most it can truthfully say. A labelled code that is
  revoked still says exactly what happened.
- **A reader has to ask.** Recognising a bare code means sending its first
  six characters to the key server. For a real code that is the key id, which
  the reader would fetch anyway. For a string that only *looks* like one, it
  is six characters of somebody's text sent to a server — which is why both
  command-line tools try every local interpretation first and ask last.

`HZ1:F`, the fetch-free form, keeps its header always. It has no record to
ask, so without the label a reader could only try the password and see —
and then "wrong password" and "not an hZqr code" would be the same answer.

## Method

`measure.py` starts its own server and encodes every example document as a
packed code and, where a profile fits, as a profile code, under suite L at all
four error-correction levels. Each response carries `markerVersions`: the QR
version qrencode gave both spellings of that very code. Nothing is estimated
from lengths.

```sh
python3 research/E21-marker-worth/measure.py
```

## What this does not show

- **81 documents chosen as examples, not sampled from use.** The rate depends
  on how payload lengths fall against the capacity steps, and should sit near
  six characters divided by the average step — but the corpus is what it is,
  and a deployment with one fixed document shape could see 0 % or 100 %.
- **Suite L only.** K and P produce bodies of the same length, so the
  versions are the same; that was argued, not run.
- **One document of the 81 is not in the table at all**: it exceeds the
  cipher's 16,320-byte ceiling and is refused before any QR question arises.
  36 profile encodes were skipped because no profile beats plain compression
  for those documents.
- **Nothing about scanning.** A version smaller is easier to scan at a given
  print size; by how much was not measured here.

## A mistake the first run made

The first run revoked each key through the API and left 578 key records in
the store. Revocation is rate-limited to 30 writes an hour per address, the
script ignored the 429s, and minting — which is *not* limited — carried on.
The records were identified by count (608 minted − 30 revoked), suite, read
count and creation time before being removed, and the script now removes
its records from disk. The asymmetry it tripped over is real and is noted in
the report: **anyone can mint key records without limit, and only revoking
them is throttled.**
