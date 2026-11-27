# Untouched holdout set

Fifteen documents written for one purpose: to be measured **once**, having
influenced nothing.

`testdata/catalogue/` is held out from dictionary training, but it is not
innocent — two real bugs were found with it and fixed because of it (the
pattern fallback and the constant threshold). Code tuned against a test set
starts to flatter itself on that set. These files were authored after all of
that was already fixed, cover fifteen **different** catalogue types across all
five languages, and have not been used to change a single line.

## The result

```
document                     orig  plain  profile  ratio  schema  round-trip
catalog-spareparts-de        1189    582      465    80%   yes     OK
certificate-training-sv      1252    611      445    73%   yes     OK
contact-emergency-es          708    297      178    60%   yes     OK
credential-badge-en           782    339      216    64%   yes     OK
form-consent-de               943    398      279    70%   no      OK
inventory-stock-fr            896    404      278    69%   yes     OK
invoice-reminder-es           783    385      258    67%   yes     OK
log-security-en              1238    496      374    75%   yes     OK
manual-troubleshooting-sv    1773    841      716    85%   yes     OK
product-specs-de              806    349      220    63%   yes     OK
program-conference-fr        1202    522      368    70%   yes     OK
report-audit-es              1452    688      576    84%   no      OK
route-hiking-sv               938    458      317    69%   yes     OK
shipping-customs-en           916    402      248    62%   yes     OK
warranty-claim-fr            1155    609      491    81%   yes     OK

TOTAL 5429 / 7381 = 73.6 %   failures: 0
reference — testdata/catalogue: 74.8 %, catalogue's own synthetic: 56 %
```

Two things matter here.

**73.6 % lands almost exactly on the 74.8 % the earlier set reported.** That
agreement is the finding. It says the earlier figure was not an artifact of
having been measured and tuned against repeatedly — real-world text really
does cost roughly three quarters of plain compression through a catalogue
profile, and the catalogue's own 56 % really is the optimistic number that
only synthetic data from the same generator can produce.

**Zero failures, and no profile refused its data.** Both overfitting bugs were
of the kind that rejects valid input: a pattern inferred as `OCR{n}` turning
away a real invoice reference, a constant inferred from five agreeing samples
turning away a sixth that disagreed. Fifteen fresh documents written by
someone not thinking about those fixes would have been a fair chance to trip
them again. Nothing tripped.

The spread is the same shape as everywhere else: short structured records gain
most (`contact-emergency-es` 60 %, `shipping-customs-en` 62 %), long prose
gains least (`manual-troubleshooting-sv` 85 %, `report-audit-es` 84 %).

## What a sweep across every example then found

Measuring all 81 bundled documents through automatic profile selection turned
up something the per-type measurements could not: a 41 kB ticket list
"compressing" to **16 bytes**. It did not round-trip. Schema encoding read the
*schema's* fields out of the document and silently dropped every key the
schema did not know about, so a mismatched profile produced a tiny payload
that decoded into a different document entirely — and automatic selection,
which optimises bytes, preferred it precisely because it was so small.

The schema is now a contract rather than a filter: an unknown key or a missing
one is refused, in all three implementations. Selection additionally verifies
the round-trip rather than trusting size alone. Re-swept afterwards: 70
documents encode through a profile, none loses data, and nothing compresses
implausibly small. The holdout figure is unchanged at 73.6 %, because these
documents always matched their own schema — the bug only ever bit when a
profile was applied to a document it did not describe.

## Keeping it honest

If a future change is made *because of* something these files reveal, they
stop being a holdout set and a new one is needed. That is not a rule about
tidiness; it is the only thing that makes the number mean anything.

All content is fictional and hand-written. Names, companies, addresses and
reference numbers are invented.
