# hzQR

**Get far more into a QR code than it should hold.**

The largest QR code holds 2,953 bytes. That is not much. A restaurant menu, a
train ticket with two legs or a month of hourly temperature readings is larger
than that as soon as it is written as JSON.

hzQR gets about ten times more through. It does so by giving up the assumption
that a code must stand alone. If the reader already knows what *kind* of thing
it is about to read, the code only has to carry what is unique to this one.

Three short films show it in use: [watch the films](/demo#filmer).

---

## The idea in one paragraph

Two documents of the same kind share almost everything. Two menus, two
invoices or two prescriptions have the same keys, the same boilerplate, the
same vocabulary and the same shape. Only the values differ. So the two ends
agree on the shape once, in advance, and the code carries the difference. That
agreement is a **profile**. It has two layers, and they do different jobs.

---

## Layer one: the schema

The schema is a shared description of the document's shape. Both ends have
it, so **the keys are never transmitted**. Values that come from a known set
are sent as a number instead of a word.

Here is a hand-written Swedish receipt from the test set, before and after:

```
before   1,066 characters of minified JSON
after      414 characters
```

What the schema did to it:

```
[409188, 0, ["Hemköp Storgatan","556914-3302","Storgatan 31","Härnösand"],
 30004902, "Kassa 4", [[25,1240],[12,3108]], 0, [[1,"Arla Mellanmjölk…
```

Every key is gone. Position carries that meaning now. `"KV-409188"` became
`409188`, because the schema knows the receipt number always looks like
`KV-{n}`. The `type` field became `0`, an index into a table of known values.
The timestamp became `30004902`, minutes since the epoch. The amounts became
integers: öre instead of kronor, so no decimal point and no trailing zeros.

Field types are `const`, `int`, `number`, `string`, `bool`, `enum`,
`datetimeMin`, `decimal2`, `pattern`, `object` and `array`.

**The schema is a contract, not a filter.** If a document has a key the schema
does not describe, or lacks one the schema requires, encoding is refused. The
alternative is worse. An earlier version dropped unknown keys without saying
so. A 41 kB ticket list then "compressed" to 16 bytes and decoded into a
different document. A schema that does not describe your document belongs to
a different profile.

---

## Layer two: the dictionary

Compression works by finding repetition. A single small document has almost
none, which is why a 1 kB JSON file barely compresses. Across a hundred
documents of the same kind there is a great deal of repetition. But it sits in
the *other* documents, and the decoder never sees those.

A **shared dictionary** fixes that. Both brotli and zstd accept a block of
bytes before compression starts. They treat it as text that came just before
the real input. Anything in that block can be referenced instead of spelled
out.

So a dictionary here is not a word list. It is **a few example documents,
concatenated**. This is how one of them begins:

```
{"venue":"Luleå lunch","menu":"lunch","validFrom":"2026-02-21",
 "currency":"SEK","address":{"street":"Nattviksgatan 24","city":"Östersund"},
 "type":"menu-lunch-sv","lang":"sv","items":[{"no":1,"name":"Ärtsoppa",…
```

When a new menu is compressed against that, `"currency":"SEK","address":` is
not written out. It becomes a short back-reference. So does `"Ärtsoppa"`, and
so does every other phrase the examples contain.

### How a dictionary is built

1. **Collect samples** of one kind of document. Five is enough to start.
2. **Schema-encode them** first. The dictionary then learns the compact form
   the encoder produces, not the verbose JSON.
3. **Concatenate** and keep the last 32 kB.
4. **Measure** on a sample that was held out of the dictionary.

The last step matters. Measuring a document against a dictionary that
contains that document says nothing, because the compressor only has to point
at it. We made that mistake once. It reported **14 bytes** where the true
figure was **881**.

### Why 32 kB

Brotli accepts far larger dictionaries, so the cap is a choice. On the
earlier catalogue we tried four caps across 100 types. Each type was measured
on a document that its dictionary had not seen, at any cap:

| Dictionary cap | Share of plain |
|---|---:|
| 110 kB | 54.5 % |
| **32 kB** | **54.5 %** |
| 16 kB | 54.6 % |
| 8 kB | 57.6 % |

110 kB and 32 kB come out **identical**. The reason is that the median
dictionary is 8.3 kB. Five samples of one type rarely add up to 32 kB, so for
most of the catalogue the cap is never reached and the two settings produce
the same file. 16 kB costs a tenth of a point. Only at 8 kB, below the typical
dictionary, does the cap cut away training material that was doing work.

So 32 kB became the cap. It limited the largest types and cost nothing
measurable for the rest.

That was true of the earlier catalogue, and it is not the last word. The 81
dictionaries that ship today are all at the cap. A later measurement across
17 payload families found that raising it is worth up to a median of 9.8 %, and
much more for some families. That change is not shipped yet. The details are
in [what we measured](/results).

### Why dictionaries are versioned and never edited

A brotli raw dictionary is an LZ prefix. Back-reference distances are counted
from the start of the data. Append one byte to a dictionary and **every
distance shifts**. Every code already printed against it then breaks, with no
error to say why.

So dictionaries are immutable. Extending a profile with new samples builds a
*new version*, and the old one is kept forever. The payload names the version
it was packed with, so a code printed today will still decode in ten years.

---

## The five payload types

| Type | The code carries | Needs | Who can read it from the code | Who learns you read it |
|---|---|---|---|---|
| **Standard** | the text as-is | any scanner | **anyone** | nobody |
| **Packed** | compressed data, self-contained | an hzQR decoder | **anyone with a decoder** | nobody |
| **Profile** | profile id + compressed data | the decoder plus that profile | **anyone with the decoder and that profile** | nobody |
| **Encrypted, fetch-free** | codec, profile id if there is one, a salt and encrypted data | the decoder, the profile and **the password** | **nobody without the password** | **nobody** |
| **Encrypted, with a key record** | a key id + encrypted data | the decoder, the key record and **the password** | **nobody without the password** | **the server, every read** |
| **Link** | a short address | connectivity + the server | the server, and anyone it tells | **the server, every scan** |

Encrypted comes in two forms, so the five types fill six rows. The last two
columns are easy to skip, and they answer different questions. In the first
four rows the content never leaves the code, and nobody learns that you read
it. **But self-contained does not mean private.** Compression is not
encryption. Anyone who scans a Packed code and runs a decoder reads all of it.
A Profile code needs only the profile, and the profile is published.

The Link type is a pointer. Whoever runs the server can read your content. A
Link code gives unlimited size and a tiny code. It costs privacy and
permanence.

### The Encrypted type: what it gives you and what it does not

Encryption is built and running. **It adds nothing to the body.** The cipher is
length-preserving, so the Base45 body is exactly as long as it would have been
in the clear. Only the header changes. There are two forms, and each gives up
what the other keeps.

**The fetch-free form, `HZ1:F`, never needs a server.** The codec (which
compressor was used), the profile id and a per-code salt travel in the header. A reader with the profile and the
password opens the code offline. That works with this server gone, for as long
as the paper lasts. The header is six characters longer than a packed code's and
seven longer than a profile code's. The body is unchanged.

**The key-record form, `HZ1:E`, hides more and depends on the server.** The key id
replaces both the codec letter and the profile id. The header is twelve
characters where a profile header is thirteen, so an encrypted profile code is
**one character shorter** than the readable one. Nothing on the paper says
what kind of document it is.

**The `HZ1:E` label is kept unless the room is needed.** The label lets anyone
implement a reader. It says what the code is and where the key id sits. With
its colon it is six characters. QR capacity moves in steps, so for about one
code in twelve (8.7 % of 427 measured) those six characters cost a whole QR
version. Only for those codes does the server leave the label out. It then
prints the bare key id followed by the body, and a reader recognises the code
because the key exists. This has a price. A bare code tells an unfamiliar
reader nothing. Once its key is revoked, it cannot be told from ordinary text.
The fetch-free form `HZ1:F` always keeps its header, because it has no key
record to ask.

One FHIR bundle, measured here, in all three forms:

| | characters |
|---|--:|
| profile code, readable | 318 |
| the same, encrypted with a key record | **317** |
| the same, encrypted fetch-free | 325 |

The two forms differ like this:

| | `HZ1:F` fetch-free | `HZ1:E` with a key record |
|---|---|---|
| needs the server | **never** | every read |
| survives the server disappearing | **yes** | no |
| document kind visible | yes | **no** |
| can be revoked | no | **yes** |
| header cost | +6 or +7 characters | −1 character |

In the key-record form the profile id is not in the code. A bystander with a
phone cannot tell a prescription from a train ticket. In the fetch-free form
the profile id is back, and they can. Both forms still show **the length**. The length reveals how large the document is and how well it
matched its dictionary. The QR version of the printed symbol reveals the same
thing without a scanner. The body cannot be told from random data. The header
and the length are visible, and hiding them would cost bytes.

### The password belongs to the profile, not to the code

A pharmacy is given the password for `prescriptions` once. It enters the
password into its reader and then scans all day without typing anything. That
is why the expensive half of the key derivation is keyed on the *profile*.
scrypt runs once per profile and the result is cached. Each code then costs
one HMAC instead of another 150–400 milliseconds on a phone. This site
does not do that. Its decoder and scanner ask for the password every time, on
purpose: the site is there to show that a code cannot be read without it.

Sharing the derivation across a profile does not weaken it. Every code of a
profile has the same password anyway, so breaking one already breaks all of
them. A per-code derivation would not stop an attacker who has broken one
code, and it would make caching impossible. The defence is the password's own entropy and
the cost of scrypt, and nothing else.

**Encryption is not part of the profile.** A profile is public, shared and
immutable. A key record belongs to one code and can be deleted; it is not secret from anyone who has scanned that code. A key inside a profile
would be either a secret published to everyone or a profile nobody else can
use. The only coupling runs one way: a profile may *demand* encryption, and
then the encoder refuses to produce a readable code for it.

There are four variants, called suites. They differ in what can be taken back:

| Suite | What protects it | What it buys |
|---|---|---|
| **Password only, fetch-free** | the password alone | nothing is stored anywhere at all. No key record, no fetch, no server — the reader needs the paper and the password. |
| **Password only, with a record** | the password alone | nothing *secret* is stored, so a stolen server database reveals nothing; the record still has to be fetched. |
| **Password + server key** | the password plus 32 bytes held on the server | **revocation** — deleting the key record puts that code, every printed copy of it, permanently out of service |
| **Password + one-time matrix** | the password plus a matrix as long as the payload | unconditional secrecy against anyone who never gets the matrix, and the matrix can be destroyed on the first read |

**The password is what protects the content. This is the most important
point in this section.** The key record can be fetched by anyone who has the six-character key id printed in the code. It has to be, because every
decoder must fetch it, or no encrypted code could be read. So the server key
and the matrix do not keep the content from someone who has scanned the code
and has network access. Without a password, encryption only obscures the content and
makes it revocable. That is why the site refuses to encrypt without one. The
password is the only secret the server never stores.

**What encryption still does not give you: proof of who wrote the code.** Anyone
holding the key can make a code that decodes perfectly. A pharmacy cannot
tell a forgery from a genuine prescription. That needs a signature. A
signature cannot be compressed and has to be transmitted, so it cannot be
free. The arithmetic is in [what we measured](/results).

Growing by zero bytes has two more consequences:

- **A wrong password and a damaged code look the same.** Telling them apart
  needs an authentication tag, and a tag costs bytes. What rejects a wrong
  password is the document's own redundancy. In a test, 0 of 40,000
  random strings came out as a document, which puts it at about 15 bits.
- **A lost password is a lost document.** There is no recovery and no
  rotation. A printed code can be read only with its password.

One limit is easy to miss. The cipher, hZqr-E1, refuses payloads under 16
bytes. A profile
whose dictionary fits a document very well can compress it below that. When
the dictionary works at its best, too little is left to encrypt.

**Only the Profile type needs JSON**, because only it has a schema to satisfy.
Standard, Packed, Encrypted and Link take whatever you give them: an iCalendar
file, a CSV, a vCard, a log, prose. JSON is minified before packing, which
loses nothing. Everything else is packed exactly as written, because in plain
content every byte is content. A 13 kB calendar file with 80 events packs to
a 747-character payload and a version 15 code, with no profile involved.

The payload grammar:

```
HZ1:P<K>:<Base45>            packed      K: B = brotli, Z = zstd
HZ1:R<K><ID>[.<V>]:<Base45>  profile     ID = 6 chars, V = dictionary version
HZ1:E<KEYID>:<Base45>        encrypted   KEYID = 6 chars; codec, profile and
                                         dictionary live in the key record
<KEYID><Base45>              the same code without its label — written only
                                         when the label costs a QR version
HZ1:F<K><SALT>:<Base45>      encrypted, fetch-free — no profile
HZ1:F<K><ID>[.<V>].<SALT>:<Base45>
                             encrypted, fetch-free — SALT = 6 chars, per code
https://host/r/<id>          link
```

Base45 (RFC 9285) is the final step. It is the encoding the EU covid
certificate used. Its alphabet is exactly QR's alphanumeric charset, which
costs 5.5 bits per character instead of the 8 of byte mode.

The obvious explanation for choosing it is wrong. Base45 does **not** hold
more than raw binary. At version 40/L a QR code holds 4,296 alphanumeric
characters or 2,953 bytes. Both figures are confirmed by measurement. The
comparison:

| Encoding | Fits at version 40/L | |
|---|---:|---:|
| Raw bytes, byte mode | 2,953 B | — |
| Base45, alphanumeric mode | 2,864 B | −3 % |
| Base64, byte mode | 2,214 B | −25 % |

Base45 costs 3 %. In return the payload stays printable text. It survives
any scanner, any clipboard and any text channel, and nothing has to handle
binary data. Base64 would give the same thing at a cost of 25 %. Its lowercase letters
fall outside the alphanumeric charset and force the whole code into byte
mode.

---

## How the encryption works

This section describes the cipher itself, hZqr-E1: what it was built to do,
what happens to a document on its way into a code, and what someone who wants
to break it has to do.

### The requirement: not one byte longer

A QR code has a fixed size. If encryption makes the payload longer, a document
that fitted no longer fits. So the requirement was that an encrypted payload
is exactly as long as the readable one.

Ordinary encryption cannot meet that. It adds a random starting value so that
two equal documents do not look equal, and a check value so that a change is
noticed. Together they are 28 bytes in AES-GCM. hZqr-E1 adds neither to the
encrypted content. The fetch-free form does carry a six-character salt in its
header. What the cipher does in their place is described below, and so is
what that costs.

### Two steps: scramble, then cover

```
write:   document → compress → scramble with the key
                  → cover with the matrix → Base45

read:    Base45 → remove the matrix → unscramble with the key
                → decompress → document
```

**The scramble** treats the whole compressed document as one block and
rearranges it using a key. It is a permutation: two different inputs never
give the same output, the output is as long as the input, and the key decides
which output it is. Change one
bit of the input and about half the output bits change. The same holds in the
other direction, which is the point. Change one bit of a printed code and the
whole document turns to noise when it is opened.

Technically it is a Feistel network of four rounds with HMAC-SHA256 as its
round function. The block is split into two halves. In each round one half is
mixed into the other. Four rounds is the smallest number for which the
construction is proven to resist an attacker who can also submit altered
codes, provided HMAC-SHA256 holds. A printed code can be photographed and
altered.

**The cover** is optional. It is a matrix of random bytes exactly as long as
the document, made for that one code and combined with it byte by byte. A
document covered by a matrix that has never been used before cannot be
recovered without the matrix, however much computing power is spent. Every
possible document of that length is equally likely.

### Why both steps are needed

A matrix alone hides the content perfectly and protects it from nothing.
Flipping one bit in the code flips exactly that bit in the packed document. Someone
who cannot read a prescription can still change a dose from 10 to 11.

| What is done to the printed code | Matrix alone | Scramble | Both |
|---|--:|--:|--:|
| one bit flipped | **90 of 293 accepted** | 0 of 293 | **0 of 293** |
| eight bits flipped | 0 of 293 | 0 of 293 | 0 of 293 |

With the matrix alone, the reader accepted the altered document in 31 % of
the cases. With the scramble, any change spreads over the whole document. The
result is then no longer valid compressed data, and it is refused.

That is also how a wrong password is noticed. There is no check value. The
document's own structure is the check: 0 of 40,000 random strings survived
decompression.

### From password to key

A password is short and a key must be long, so the password is run through
the function scrypt. It is deliberately slow and needs 32 MB of memory for
every attempt. That costs a reader about 120 milliseconds, once. Someone
guessing passwords pays for the same work on every guess.

The password is given to a reader once per profile, not once per code. So the
slow step is done once per profile and its result is kept. Each code then has
its own key, derived from that result in one fast step.

### The label is locked in too

The cipher is also given the facts around the document: which suite, which
key id, which codec, which profile and which dictionary. They are mixed
into every round. If someone relabels a fetch-free code as another profile,
it opens as noise. This costs no bytes, because both ends already know these
facts.

### What someone with the code has to do

| The attacker has | Work |
|---|---|
| neither the password nor the matrix | **impossible**, not merely hard |
| the password but not the matrix | **impossible**; the password does not help |
| the code and the key record, but not the password | guess the password, one scrypt run a guess |

The third row is the ordinary case, and one thing about it is easy to get
wrong. **The matrix and the server key are not a second lock for someone who
holds the code.** The key id is printed in the code, and the server hands the
key record to anyone who asks for it by that id. It has to, or no reader
could open the code. The dictionary is no obstacle either, because the
catalogue is public. Compression even helps the attacker. A guess that
produces a valid document is the right one, so guesses can be checked by
machine.

So the password carries the whole defence, and its strength decides the
outcome:

| Password | Strength | Work to guess it |
|---|---|---|
| made by the site, 16 characters | 79 bits | 1.3 trillion GPU-years |
| 50 bits | 50 bits | 2,042 GPU-years; 7.5 days on 100,000 GPUs |
| chosen by a person, for example 30 bits | 30 bits | 17 GPU-hours |

These figures are calculated, not measured. They assume a graphics card that
runs scrypt 8,736 times a second, and that the right password turns up after
half the possibilities have been tried.

Use the password the site makes. A password a person finds easy to remember
is one a machine finds easy to guess. The site's password used to be 13
characters, 64 bits. It is now 16, which makes the search about 30,000 times
longer and costs nothing in the code.

### A lock the server keeps

The table above has one weakness. Everything in the key record is handed
out, so the guessing happens on the attacker's own machines, and a short
password falls in hours.

One protection choice closes that. It is called suite S, and on the site it
is "Password that cannot be guessed". The server keeps 32 secret bytes and
never gives them out. Opening a code then takes three steps:

1. The reader runs the password through scrypt, with a salt from the key
   record, and sends the result to the server.
2. The server combines that result with its secret and sends back the answer.
   Only the server can do this step.
3. The reader derives the key from the answer.

Every guess is therefore a question to the server, and the server counts
them. It allows five wrong passwords for one key in fifteen minutes. After
that it refuses everything for that key, the right password included, until
the fifteen minutes have passed.

| Password | Guessing it elsewhere | Guessing it through the server |
|---|---|---|
| chosen by a person, 30 bits | 17 GPU-hours | about 3,000 years |

Five tries in fifteen minutes is 480 a day. More hardware does not help,
because the limit is in the server and not in the arithmetic. The code is
exactly as long as before: which suite it is stands in the key record, not
in the code.

This is the one form that can tell a wrong password from a damaged code. The
server knows which it was, and says how many tries are left.

It has four costs.

- **The reader needs the network at every read.** The fetch-free form cannot
  have this protection.
- **Anyone who holds the code can lock it.** Five wrong passwords close it to
  its owner for fifteen minutes. That is why it is a delay, and not a code
  that is destroyed.
- **The server sees the scrypt result.** A reader on another machine sends
  it neither the password nor the content. The site's own decoder sends
  both, as it does for every protected code, and stores neither.
- **It does not protect against the server.** Someone who steals the
  server's key store and also has the code can guess on their own machines
  again.

The matrix becomes a real second lock in one situation: when it is gone. A
one-time matrix is destroyed after the first read. After that the code
cannot be opened by anyone, with the right password or without it, however
much computing power is spent. A server key is destroyed when the key is
revoked. Opening the code then means guessing 32 random bytes, which is out
of reach in practice.

### What it does not do

- **It does not show who made the code.** That needs a signature, and a
  signature costs bytes.
- **It does not hide the length.** The size of the code shows the size of the
  document.
- **It cannot tell a wrong password from a damaged code.** Both give noise.
  The server-kept lock above is the exception.
- **It refuses documents under 16 bytes.** Below that the scramble is too
  narrow to be safe, and padding would make the code longer.
- **Nobody outside the project has reviewed it.** The parts are standard:
  HMAC-SHA256, scrypt and the Feistel construction. The way they are put
  together is ours.

HMAC-SHA256 was chosen over AES for a practical reason. It is the only keyed
building block that Python, Node, Android and a short C++ file all have
without anything having to be installed. The format has to be readable in
all four.

---

## The catalogue

Nobody has to train their own dictionary to start. **81 dictionaries ship
ready to use**, **2.5 MB** in all. They are not named after document types.
They were found by clustering documents on what they contain. Each one was
then kept or discarded by how much it saved, measured on documents it had
never seen.

| | |
|---|---|
| Dictionaries | 81 |
| All of them together | **2.5 MB** |
| What one decoder downloads | one dictionary — **never more than 32 kB** |
| With a structure transform, which rearranges the document before packing | 31, each chosen by measurement |
| Payload families covered | 33 |
| Median payload, held-out | 920 B → **728 B** |

### Why they are not named after types

An earlier catalogue was named after types: 1,000 profiles, 25 families × 8
subtypes × 5 languages, 9.3 MB. It was replaced because the measured catalogue
did better.

Both were tested against the same 299 held-out documents, in an experiment before the present catalogue was built. 71 content-clustered
dictionaries reached a median payload of **330 bytes where the 1,000
type-named ones reached 662**, at a quarter of the storage. They also won on
the documents the type names were chosen for: **486 bytes against 590**.

A type name is a guess about which documents resemble each other. The guess
is often wrong in both directions. "JSON" is not one thing: a FHIR resource, a
weather forecast and a package manifest share only the braces. And documents
from unrelated families sometimes share a great deal. Clustering groups
documents by what they have in common. Naming groups them by what someone
expected.

### What a dictionary is worth, and when it is worth nothing

Not every kind of document can use one. The gain depends on how much of a
document is shared structure and how much is unique content:

| | saving |
|---|---:|
| FHIR clinical JSON | 69 % |
| Wikipedia summaries | 41 % |
| OpenAPI descriptions | 29 % |
| XML, both flavours | 18–42 % |
| Markdown documentation | about 10 % (few documents) |
| Plain prose | ~0 % |

Prose gains nothing. A document that is mostly unique sentences has no shared
vocabulary to point at, and training cannot create one.

### Two things we got wrong here, and corrected

The first catalogue measurements were **six points too good**. The harvested
corpus had never been deduplicated, so near-copies of the training documents
appeared on both sides of the split. When that was fixed, one family fell from
90.7 % to 8.3 %, and another could no longer be measured at all. The current
figures are from after the correction.

A dictionary must also be *general*. One that is the best choice for a single
document has memorised that document and learned nothing. A candidate now has
to serve many unrelated documents before it is kept.

---

## Compared with other systems

Three decisions settle how much a code can carry: how the content is
**packed**, how the packed bytes are **written into the code**, and whether
the two ends share a **dictionary**. This table shows what each combination
costs on 136 documents that no dictionary had seen. The figures are
medians, each column on its own, so a row does not describe one single
document.

| Approach | How it packs | Packed bytes | QR characters | QR version | Fits in one code |
|---|---|---:|---:|---:|---:|
| Uncompressed | the text, byte mode | 3,129 B | 3,062 | 32 | 57 / 136 |
| SMART Health Cards | deflate → base64url → digits | 951 B | 2,541 | 23 | 126 / 136 |
| EU covid certificate | CBOR → zlib → Base45 | 964 B | 1,450 | 22 | 128 / 136 |
| Plain deflate | zlib → Base45 | 951 B | 1,427 | 22 | 128 / 136 |
| hzQR, no dictionary | brotli → Base45 | 801 B | 1,209 | 20 | 130 / 136 |
| hzQR | brotli + dictionary → Base45 | 508 B | 775 | 16 | 130 / 136 |
| **hzQR, denser encoding** | **brotli + dictionary → base 44** | **508 B** | **746** | **15** | **132 / 136** |

Without compression, 79 of the 136 documents do not fit in any QR code. Plain
compression brings that down to 8. A dictionary then takes the median code
from 1,209 characters to 775, and from QR version 20 to version 16. The last
row writes the same bytes in a denser encoding, base 44, instead of Base45.

**Bytes alone do not settle it.** SMART Health Cards and plain deflate
produce the same 951 bytes. SMART Health Cards then writes them as decimal
digits. That takes 78 % more characters. But a digit is cheaper to store
than a letter, so it takes only about 8 % more of the code. That is the
difference of one QR version. What decides
whether a code can be printed is the QR version, and here it is read back
from the finished code.

**A binary format does not help once you compress.** The EU covid certificate
converts its content to CBOR first. On these documents that gives 1,450
characters, against 1,427 for the same JSON compressed directly. The
compressor already removes the quotation marks and repeated keys that CBOR
removes.

On health records in the FHIR format the difference is largest. hzQR needs QR
version 9. The EU covid certificate needs version 22 and SMART Health Cards
version 23. That is 53 modules a side against 105 and 109.

### What each part is worth

| Part | Worth | Measured against |
|---|---:|---|
| **A shared dictionary** | **65.7 %** | the same compressor with none |
| The compressor | 4.3 % | brotli against zlib, both with a dictionary; 12.0 % counted in total bytes |
| The alphabet | 3.0 % | base 44 against Base45 |
| A structure transform | −5.7 % | JSON with its whitespace removed, both with a dictionary |

Every figure starts from JSON with its whitespace removed, on 84 FHIR
documents no dictionary had seen, so these figures cannot be worked out from
the table above. The dictionary is worth more than the other three together.
The parts do not add up, because they find the same repetition. The structure
transform shows it most clearly: alone it saves 2 %, and with a dictionary it
makes these documents 5.7 % larger, because the dictionary has already done
its work. On the catalogue's own examples it saves about 2 %, so it is small
either way. Earlier versions of this page gave it 18.3 %; that was measured
against files with their whitespace left in.

The three compressors, each on the same documents with the same 32 kB
dictionaries:

| | No dictionary | With a dictionary |
|---|---:|---:|
| **brotli** | 739 B | **240 B** |
| zlib | 867 B | 242 B |
| zstd | 884 B | 256 B |

Brotli beats zlib by one per cent. The choice of compressor is one of the
least important decisions in the system. The zlib decoder is a third of the
size of brotli's, so zlib is the better choice for a small embedded reader.

### How the encryption compares

hzQR encrypts without making the code longer. Other systems make a different
trade, and the table shows what each one costs and gives.

| System | Added to the payload | Keeps the content secret | Detects a change | Proves who wrote it |
|---|---|---|---|---|
| **hzQR** | **0 bytes** | yes, with the password | yes, through the document's own structure | no |
| AES-GCM or ChaCha20-Poly1305 | 28 bytes, 42 characters | yes | yes, with a check value (an authentication tag) | no |
| RSA encryption | at least 66 bytes, and it cannot hold a document of median size | yes | yes | no |
| RSA-2048 encryption with a signature | 544 bytes | yes | yes | yes |
| EU covid certificate, SMART Health Cards | one signature | **no, signed only** | yes | yes |

The AES-GCM row is calculated, not measured: a 12-byte starting value and a
16-byte check value, written in Base45. The other rows are measured or taken from the
documented key sizes.

The EU covid certificate and SMART Health Cards solve the opposite problem. Their codes prove
who issued them, and anyone with a scanner can read the content. An hzQR code
keeps the content from anyone without the password, and proves nothing about
who made it.

What hzQR gives up for its zero bytes:

- **The cipher is our own construction.** AES-GCM is standardised and has been
  examined by many people. hZqr-E1 has not been reviewed by anyone outside
  the project. Where 42 characters can be spared, a standard cipher is the
  safer choice.
- **It has no check value.** A wrong password and a damaged code look
  the same. A changed code is rejected because the result no longer
  decompresses, not because a check value fails.
- **It has no signature.** Anyone who holds the key can make a code that
  decodes perfectly.
- **Everything rests on the password.** Someone who has the code can try
  passwords. The password the site makes has 79 bits, and guessing it takes
  1.3 trillion GPU-years. A short password chosen by a person can fall in
  hours, unless the code uses the lock the server keeps.
- **The length shows.** The size of the code reveals the size of the
  document. In the fetch-free form the kind of document shows as well.

The measurements behind this are in [what we measured](/results).

---

## What it actually saves

We use one number, measured one way, over three sets of documents. The number
is the length of the finished payload in characters, divided by the length of
the same document as a plain packed payload with no dictionary. Lower is
better. No measured document was in any dictionary.

| Measured on | Documents | Median size | Share of plain |
|---|---:|---:|---:|
| Synthetic catalogue documents, unseen seed | 167 | 2.9 kB | **56.9 %** |
| Hand-written set, written first | 11 | 1.1 kB | **75.6 %** |
| Hand-written set, never used to fix anything | 15 | 0.9 kB | **74.6 %** |

For anyone with real data, the last two rows are the ones that count: **a
catalogue profile saves about a quarter.** The two sets agree to within one
point, and that is why the figure can be trusted. The second hand-written set was written
only after every bug the first had exposed was fixed, so nothing could have
been tuned against it.

### Why the synthetic number is so much better, and why to ignore it

56.9 % against 75 % is a large gap. Size is the obvious suspect, because the
synthetic documents are three times larger and bigger documents behave
differently. Size explains none of it. Here are only the documents in the
same 1–3 kB range:

| 1–3 kB documents | Share of plain |
|---|---:|
| Synthetic | **51.6 %** |
| Hand-written, first set | **77.7 %** |

Same size, 26 points apart. The gap comes from the generator. Synthetic
documents draw their text from a limited pool of phrases, so a dictionary
built from five of them has already seen most of what the sixth will say.
Real text does not work that way. **Treat 56.9 % as a best case that no
real corpus will reach.**

### Size matters too, in the other direction

Separately, the benefit shrinks as documents grow. A long document
repeats itself enough to compress well on its own, so the dictionary has less
to add:

| Synthetic documents | Share of plain |
|---|---:|
| 1–3 kB | 51.6 % |
| 3–10 kB | 61.7 % |
| over 10 kB | 79.8 % |

The hand-written sets show the same trend: 64 % and 67 % under 1 kB, and 77.7 % and 79.8 % at
1–3 kB. **A profile is worth most on the documents that most need it.** Those
are the small ones, which are also the ones a QR code can reasonably hold.

### Best and worst

Every set shows the same pattern: structured records gain most, prose gains
least. These are payload characters for real hand-written documents:

| Document | No dictionary | With its profile |
|---|---:|---:|
| `ticket-train-en` | 457 | **267** (58 %) |
| `contact-emergency-es` | 453 | **280** (62 %) |
| `receipt-retail-sv` | 646 | **412** (64 %) |
| `report-audit-es` | 1,039 | **877** (84 %) |
| `contract-nda-en` | 1,317 | **1,189** (90 %) |

A ticket is almost entirely structure the dictionary already knows. A
non-disclosure agreement is unique sentences, and a dictionary cannot add
redundancy that is not there.

### The reference case

This is the case hzQR was built for: a 35 kB order list, far larger than
any QR code can hold as it is.

| | Payload | Smallest QR that fits |
|---|---:|---|
| Plain compression | 4,251 chars | version 40/L — the largest code there is |
| With a profile | **2,719 chars** | **version 32/L** |

35,126 bytes of JSON become 1,804 compressed bytes, and the decoded result is
identical bit for bit.

---

## Implementations

There are three implementations of the format. All nine encoder-to-decoder
combinations are verified to round-trip the same document. Each
implementation reads what the other two wrote.

They do not produce byte-identical payloads. The three brotli bindings make
slightly different choices. For one test document the Python encoder produced
402 characters and the other two 385. That is expected. What must hold is
that every decoder reads every encoder's output, and it does.

| | Where | Notes |
|---|---|---|
| JavaScript | the server and web UI | zero dependencies |
| C++ | command-line tool | brotli + zstd via system libraries; for encrypted codes also libcrypto and ICU |
| Python | one file for readable codes, three small modules beside it | zstd needs nothing installed on Python 3.14 |

| Component | Files | Lines |
|---|---:|---:|
| Server | 13 | 3,387 |
| C++ core, cipher and CLI | 5 | 1,583 |
| Python | 4 | 2,205 |
| Web UI, scripts only | 5 | 1,645 |

Counted on 3 December 2026, tests excluded.

This is our own code only. The scanner page also includes a vendored QR
*reader*. That is 10,000 lines written by someone else and is not counted
here.

### On the phone

An Android app exists in the repository but is no longer maintained. It
carries the earlier 1,000-profile library, not the 81 dictionaries, and it
cannot read encrypted codes. Scanning a catalogue code of that earlier
library made no network call, which was verified in airplane mode. Only a
Link code uses the network, and every result says whether it did.

There is also a mobile web app at `/scan`. It is an installable PWA that works
on both Android and iPhone, with camera scanning, photo decoding and paste.

### Reading a code that will not read

A frame that fails is usually not unreadable. It is noisy, dim or unevenly
lit, or the hand moved. Each problem has a different remedy, and the remedy
that rescues one frame spoils another. So both scanners keep reading and cycle
through six treatments: the frame as it came, several frames averaged,
contrast stretched, a 3×3 median against speckle, a hard Otsu threshold, and
a local adaptive threshold for uneven light.

Averaging is the only one that needs more than one frame, and it is the
strongest. Sensor noise differs in every frame and the code does not, so
averaging cancels the noise and leaves the code. We measured 12 synthetic
cases where **no single frame could be read at all** (Gaussian noise, σ 70 to
120). Averaging plus a median plus a stretch read the code in **all 12**. A
bare average managed 5. Six frames beat four, so the scanner keeps six. A
frame taken while the camera moved is discarded, not averaged in.

The remedies also help on a single still photo. On deliberately degraded test
images, heavy speckle was read **only** by the median pass, and a washed-out
code **only** after a contrast stretch. In both cases nothing could read the
untouched image.

---

## Inviting someone

An instance can be opened by invitation. **By default, one link lets in five
different clients, and not a sixth.**

```sh
hzqr-invite create --note "who it is for"     # prints the link and nothing else
hzqr-invite create --uses 12                  # any number from 1 to 100
hzqr-invite list                              # what is left on each link
```

| | |
|---|---|
| what a client is | a browser. Each one that accepts gets its own signed cookie, valid for a year |
| what spends a use | pressing the button on the invite page. Opening the link never does, so a mail or chat preview cannot empty it |
| what it records | a random id and a time per client. No name, no address, no account |
| taking it back | `hzqr-invite revoke <grant-id>`, one client at a time |
| what the sixth client sees | a page saying the link is used up |

All of this is covered by a test that runs with every build. Five separate
clients are let in through one link, a sixth is refused, eight previews spend
nothing, and a forged cookie is turned away.

**Two things to know before relying on it.** First, an invite link is a bearer
token. Whoever holds the URL can spend a use. Five uses are five browsers, not
five people: the same person on a phone and a laptop is two. Second, the link
only *means* something when the instance is closed to everyone else. That is
a separate switch, `HZQR_INVITE_ONLY`. It is off by default, because closing a
public instance also closes it to anyone who holds a printed code and wants
to read it. `hzqr-invite gate` says which state an instance is in.

A closed instance can also be opened with one shared password, set with
`hzqr-invite password`. The gate page then shows a password field. A browser
that enters it gets the same access an invite link gives, and can lose it the
same way. Only a hash of the password is stored, and five wrong guesses from
one address close the field to that address for fifteen minutes.

The source repository is private. The page [/access](/access) asks for a GitHub
user name and whether the person wants to fetch the code or contribute to it.
The owner sees the requests on an admin page, or with `hzqr-access list`, and
adds the person as a collaborator from either place.

## The manual pages

Each command has a manual page, with a CAVEATS section that says what the
command does not do.

| | |
|---|---|
| [hzqr(1)](/man-hzqr.html) | the Python tool: every step of the pipeline as its own command |
| [hzqr-cli(1)](/man-hzqr-cli.html) | the C++ tool: the same payloads, compiled, encrypted forms included |
| [hzqr-keys(1)](/man-hzqr-keys.html) | key records for encrypted codes: list, inspect, revoke |
| [hzqr-invite(1)](/man-hzqr-invite.html) | invite links and the gate password: create, list, revoke |

## Honest limitations

- **A profile only helps if it matches.** A dictionary trained on Swedish
  menus does little for a German invoice. The schema will refuse the invoice
  outright and not mangle it.
- **High-entropy data cannot be helped.** Random identifiers, hashes and UUIDs
  have no redundancy to find. A 26 kB test file of random identifiers still
  needs a 14,000-character payload. That is 3.3 times what the largest QR code
  holds, and no dictionary can change it.
- **The synthetic figure is a best case.** Real documents save about a
  quarter, not the 43 % the synthetic ones do.
- **Link codes are not private**, and they die if the server does.
- **Dictionaries must never be edited**, only versioned.
- **Numbers come back numerically equal, not textually equal.** A schema-typed
  `88.0` decodes as `88`. If a trailing zero carries meaning in your data,
  it belongs in a string.

---

## Where the numbers come from

Every figure on this page is measured on documents the dictionaries were never
trained on, except where the text says a figure is calculated. The set used to *choose* what to ship was kept apart from the set
used to *score* it.

- **[What we measured](/results)** — hzQR against the EU covid certificate
  and SMART Health Cards, the four design dimensions and why they
  do not add up, and the things that sound right and are not.
- **[Working report](/report)** — what was measured, what is broken right now,
  and what comes next.
- **[The paper](/paper)** — the argued version, with threats to validity and
  the negative results in full.

---

*The catalogue is public at
[hugowikstrom/hzqr-catalog](https://github.com/hugowikstrom/hzqr-catalog)
under CC0. The source repository is private, and you can
[ask for access](/access).*
