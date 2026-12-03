# hzQR

**Få in långt mer i en QR-kod än den borde rymma.**

Den största QR-kod som finns rymmer 2 953 byte. Det är inte mycket. En
lunchmeny, en tågbiljett med byte, en månads timvisa temperaturavläsningar —
alla spränger taket i samma stund du skriver dem som JSON.

hzQR får igenom en tiopotens mer, genom att släppa antagandet att en kod måste
stå för sig själv. Om avläsaren redan vet vilken *sorts* sak den ska läsa
behöver koden bara bära det som är unikt för just den här.

---

## Idén i ett stycke

Två dokument av samma sort — två menyer, två fakturor, två recept — delar
nästan allt. Samma nycklar, samma standardfraser, samma ordförråd, samma form.
Bara värdena skiljer. Alltså: kom överens om formen en gång, i förväg, och låt
koden bära skillnaden. Den överenskommelsen är en **profil**, och den består av
två lager som gör ganska olika saker.

---

## Lager ett: schemat

Schemat är en delad beskrivning av dokumentets form. Eftersom båda ändarna har
den **skickas nycklarna aldrig alls**, och värden som kommer ur en känd
uppsättning skickas som en siffra i stället för ett ord.

Här är ett verkligt svenskt kvitto, före och efter:

```
före   1 066 tecken minifierad JSON
efter    414 tecken
```

Vad schemat gjorde med det:

```
[409188, 0, ["Hemköp Storgatan","556914-3302","Storgatan 31","Härnösand"],
 30004902, "Kassa 4", [[25,1240],[12,3108]], 0, [[1,"Arla Mellanmjölk…
```

Varje nyckel är borta — positionen bär den betydelsen nu. `"KV-409188"` blev
`409188`, för schemat vet att kvittonumret alltid ser ut som `KV-{n}`. Fältet
`type` blev `0`, ett index i en tabell av kända värden. Tidsstämpeln blev
`30004902`, minuter sedan epoken. Beloppen blev heltal: öre i stället för
kronor, så inget decimaltecken och inga avslutande nollor.

Fälttyperna är `const`, `int`, `number`, `string`, `bool`, `enum`,
`datetimeMin`, `decimal2`, `pattern`, `object` och `array`.

**Schemat är ett kontrakt, inte ett filter.** Om ett dokument har en nyckel
schemat inte beskriver, eller saknar en det kräver, vägras kodningen. Det låter
obevekligt tills man ser alternativet: en tidigare version kastade tyst okända
nycklar, så en 41 kB biljettlista "komprimerades" till 16 byte och avkodades
till någonting helt annat. Ett schema som inte beskriver ditt dokument hör till
en annan profil.

---

## Lager två: ordboken

Kompression fungerar genom att hitta upprepning. Ett enda litet dokument har
nästan ingen — det är därför en 1 kB JSON-fil knappt komprimeras. Men över
hundra dokument av samma sort är upprepningen enorm, och den ligger på fel
ställe: i de *andra* dokumenten, som avkodaren aldrig får se.

En **delad ordbok** löser det. Både brotli och zstd kan få ett block byte innan
kompressionen börjar och behandla det som om det vore text som kom precis före
den riktiga indatan. Allt i det blocket kan refereras i stället för att skrivas
ut.

En ordbok här är alltså inte en ordlista. Den är **bokstavligen ett par
exempeldokument, hopfogade**. Så här börjar en av dem på riktigt:

```
{"venue":"Luleå lunch","menu":"lunch","validFrom":"2026-02-21",
 "currency":"SEK","address":{"street":"Nattviksgatan 24","city":"Östersund"},
 "type":"menu-lunch-sv","lang":"sv","items":[{"no":1,"name":"Ärtsoppa",…
```

När en ny meny komprimeras mot den skrivs `"currency":"SEK","address":` inte
ut — det blir en kort bakåtreferens. Det blir `"Ärtsoppa"` också, och varje
annan fras exemplen råkade innehålla.

### Så byggs en ordbok

1. **Samla prov** av en sorts dokument — fem räcker för att börja.
2. **Schemakoda dem** först, så ordboken lär sig den kompakta formen kodaren
   faktiskt kommer att producera, inte den utförliga JSON-texten.
3. **Foga ihop** och behåll de sista 32 kB.
4. **Mät ärligt** på ett prov som hållits utanför ordboken.

Det sista steget betyder mer än det låter. Att mäta ett dokument mot en ordbok
som innehåller det dokumentet är meningslöst — kompressorn pekar bara på det.
En gång gav det **14 byte** där den sanna siffran var **881**.

### Varför 32 kB

Brotli tillåter en ordbok upp till 110 kB, så taket är ett val. Svept över 100
typer, mätt på ett dokument som ingen ordbok vid något tak hade sett:

| Ordbokstak | Andel av oordbokat |
|---|---:|
| 110 kB | 54,5 % |
| **32 kB** | **54,5 %** |
| 16 kB | 54,6 % |
| 8 kB | 57,6 % |

110 kB och 32 kB blir **identiska**, vilket ser förvånande ut tills man märker
att medianordboken är 8,3 kB. Fem prov av en typ summerar sällan till 32 kB
över huvud taget, så för det mesta av katalogen biter taket aldrig och de två
inställningarna ger exakt samma fil. 16 kB kostar en tiondels enhet. Först vid
8 kB, under den typiska ordboken, börjar avhuggningen kasta bort
träningsmaterial som gjorde nytta.

Så 32 kB är valt som punkten där taket fortfarande är ett verkligt tak för de
största typerna samtidigt som det inte kostar något mätbart för resten.

### Varför ordböcker versioneras och aldrig redigeras

En rå brotli-ordbok är ett LZ-prefix: bakåtreferensernas avstånd räknas från
datats början. Lägg till en enda byte i en ordbok och **varje avstånd
förskjuts**, vilket tyst förstör varenda kod som redan tryckts mot den.

Därför är ordböcker oföränderliga. Att utöka en profil med nya prov bygger en
*ny version*; den gamla behålls för alltid. Payloaden namnger den version den
packades med, och en kod som trycks i dag går fortfarande att avkoda om tio år.

---

## De fem payloadtyperna

| Typ | Koden bär | Kräver | Vem kan läsa den ur koden | Vem får veta att du läst den |
|---|---|---|---|---|
| **Standard** | texten rakt av | vilken skanner som helst | **vem som helst** | ingen |
| **Packad** | komprimerat data, självbärande | en hzQR-avkodare | **vem som helst med en avkodare** | ingen |
| **Profil** | profil-id + komprimerat data | avkodaren plus den profilen | **vem som helst med avkodaren och profilen** | ingen |
| **Krypterad, fetch-fri** | kodek, profil, ett salt och krypterat data | avkodaren, profilen och **lösenordet** | **ingen utan lösenordet** | **ingen** |
| **Krypterad, med nyckelpost** | ett nyckel-id + krypterat data | avkodaren, nyckelposten och **lösenordet** | **ingen utan lösenordet** | **servern, varje läsning** |
| **Länk** | en kort adress | uppkoppling + servern | servern, och den den berättar för | **servern, varje skanning** |

De två sista kolumnerna är de folk hoppar över, och de svarar på olika frågor.
Tre av de fem typerna är självbärande, så innehållet lämnar aldrig koden och
ingen får veta att du läst den — **men självbärande betyder inte privat.**
Komprimering är inte kryptering. Den som skannar en packad kod och kör en
avkodare läser allt, och en profilkod kräver bara profilen, som är publicerad.

Länktypen är en pekare, och den som driver servern har ditt innehåll i
klartext. Den köper obegränsad storlek och en liten kod; den kostar integritet
och varaktighet.

### Den krypterade typen, och exakt vad den ger och inte ger

Kryptering är numera inkopplad, inte bara designad, och **kroppen kostar
ingenting**: chiffret är längdbevarande, så Base45-kroppen är tecken för
tecken lika lång som i klartext. Bara huvudet ändras, och det finns två
former med motsatta avvägningar.

**Den fetch-fria formen, `HZ1:F`, behöver ingen server, någonsin.** Kodek,
profil och ett salt per kod ligger i huvudet, så en läsare med profilen och
lösenordet öppnar koden offline — med den här servern borta, så länge
papperet finns. Den kostar sex tecken mot en packad kod och sju mot en
profilkod; kroppen är oförändrad.

**Den hämtande formen, `HZ1:E`, döljer mer och beror på servern.** Nyckel-id:t
ersätter både kodekbokstaven och profil-id:t, så huvudet är tolv tecken där
ett profilhuvud är tretton — en krypterad profilkod **ett tecken kortare** än
den läsbara. Ingenting på papperet säger vad för slags dokument det är.

**Etiketten `HZ1:E` behålls om inte utrymmet behövs.** Etiketten är det som
gör att vem som helst kan bygga en läsare: den säger vad koden är och var
nyckel-id:t sitter. Med sitt kolon är den sex tecken, och en QR-kods kapacitet
ökar i steg, så för ungefär en kod av tolv (8,7 % av 427 uppmätta) kostar de
sex tecknen en hel QR-version. Bara för de koderna utelämnar servern etiketten
och skriver det bara nyckel-id:t följt av kroppen; en läsare känner igen den
på att nyckeln finns. Priset sägs rakt ut: en bar kod säger ingenting till en
läsare som inte känner formatet, och när dess nyckel återkallats går den inte
att skilja från vanlig text. Den fetch-fria formen `HZ1:F` behåller alltid
sitt huvud, eftersom den inte har någon nyckelpost att fråga.

En FHIR-bunt, mätt här, samma dokument i alla tre former:

| | tecken |
|---|--:|
| profilkod, läsbar | 318 |
| samma, krypterad med nyckelpost | **317** |
| samma, krypterad fetch-fri | 325 |

De två formerna svarar alltså på olika frågor, och valet är verkligt:

| | `HZ1:F` fetch-fri | `HZ1:E` med nyckelpost |
|---|---|---|
| behöver servern | **aldrig** | varje läsning |
| överlever att servern försvinner | **ja** | nej |
| dokumenttypen syns | ja | **nej** |
| går att återkalla | nej | **ja** |
| huvudets kostnad | +6 eller +7 tecken | −1 tecken |

I den hämtande formen lämnar profil-id:t koden, så den som står bredvid med en
telefon inte kan skilja en förskrivning från en tågbiljett; i den fetch-fria
är det tillbaka, och då kan de. Kvar i båda syns prefixet och **längden** —
och längden avslöjar hur stort dokumentet är och hur väl det passade sin
ordbok. Den utskrivna symbolens QR-version avslöjar lika mycket helt utan
skanner. Kroppen går inte att skilja från slumptal; kuvertet och längden gör
det, och kan inte göras om till det utan att växa.

### Lösenordet hör till profilen, inte till koden

Ett apotek får lösenordet för `prescriptions` en gång, lägger in det i sin
läsare och skannar sedan hela dagen utan att skriva något. Det är därför den
dyra halvan av nyckelhärledningen är kopplad till *profilen*: scrypt körs en
gång per profil och cachas, och varje enskild kod kostar en HMAC i stället för
ytterligare 150–400 millisekunder på en telefon. Sajtens avkodare och skanner
minns båda ett lösenord per profil i webbläsaren och frågar bara första gången
de möter den profilen.

En delad härledning per profil är ingen försvagning. Varje kod i en profil har
ändå samma lösenord, så att knäcka en knäcker redan alla — en härledning per
kod hade inte köpt något mot den angriparen och kostat cachningen. Lösenordets
egen entropi och scrypts kostnad är fortfarande hela försvaret.

**Kryptering ligger inte i profilen.** En profil är publik, delad och
oföränderlig; en nyckel hör till en enda kod, är hemlig och går att återkalla.
Att lägga en nyckel i en profil skulle betyda antingen en hemlighet publicerad
för alla eller en profil ingen annan kan använda. Den enda kopplingen går åt
ett håll: en profil får *kräva* kryptering, och då vägrar kodaren göra en
läsbar kod av den.

Tre sviter, som skiljer sig i vad som går att ta tillbaka:

| Svit | Vad som skyddar | Vad den köper |
|---|---|---|
| **Bara lösenord, fetch-fri** | lösenordet ensamt | ingenting lagras någonstans alls. Ingen nyckelpost, ingen hämtning, ingen server — läsaren behöver papperet och lösenordet. |
| **Bara lösenord, med post** | lösenordet ensamt | ingenting *hemligt* lagras, så en stulen serverdatabas avslöjar inget; posten måste ändå hämtas. |
| **Lösenord + servernyckel** | lösenordet plus 32 byte som ligger här | **återkallelse** — att radera nyckelposten tar varje kod under den ur bruk för gott |
| **Lösenord + engångsmatris** | lösenordet plus en matris lika lång som just den payloaden | ovillkorlig sekretess mot den som aldrig får matrisen, och matrisen kan förstöras vid första läsningen |

**Lösenordet är det som skyddar innehållet, och den meningen är värd att läsa
två gånger.** Nyckelposten är publik, för varje avkodare måste kunna slå upp
den — annars går ingen krypterad kod någonsin att läsa. Så servernyckeln och
matrisen håller inte innehållet borta från den som skannat koden och har
nätverk. Utan lösenord är kryptering obfuskering plus återkallelse — och
därför vägrar sajten kryptera utan ett. Lösenordet är den enda hemlighet
servern aldrig ser.

**Vad den fortfarande inte ger: bevis på vem som skrivit koden.** Den som har
nyckeln kan också tillverka en kod som avkodas perfekt, så ett apotek kan inte
skilja en förfalskning från en äkta förskrivning. Det kräver en signatur, och
en signatur är icke-komprimerbart bevis som måste sändas — den kan inte vara
gratis. Räkningen finns under [vad vi mätte](/results).

Två följder till av att växa med noll byte, båda ärliga snarare än olyckliga:

- **Fel lösenord och en skadad kod går inte att skilja åt.** Att skilja dem åt
  kräver en autentiseringstagg, och en tagg kostar byte. Det som avvisar ett
  felaktigt lösenord är dokumentets egen redundans — mätt till ≥16,9 bitar,
  där 0 av 40 000 slumpsträngar överlevde dekomprimering.
- **Ett förlorat lösenord är ett förlorat dokument.** Det finns ingen
  återställning och ingen rotation: för en utskriven kod *är* nyckeln dess
  läsbarhet.

En gräns som överraskar: hZqr-E1 vägrar payloads under 16 byte, och en profil
vars ordbok passar ett dokument ovanligt väl kan komprimera det under den
gränsen. Ordboken som gör sitt bästa lämnar för lite kvar att kryptera.

**Bara profiltypen kräver JSON**, för bara den har ett schema att uppfylla.
Standard, Packad, Krypterad och Länk tar vad du än ger dem — en iCalendar-fil, en CSV, ett
vCard, en logg, löptext. JSON minifieras före packning, vilket är gratis; allt
annat packas precis som det skrevs, för i vanligt innehåll är varje byte
innehåll. En 13 kB kalenderfil med 80 poster packas till en payload på 747
tecken och en kod i version 15, helt utan profil.

Payloadgrammatiken:

```
HZ1:P<K>:<Base45>            packad      K: B = brotli, Z = zstd
HZ1:R<K><ID>[.<V>]:<Base45>  profil      ID = 6 tecken, V = ordboksversion
HZ1:E<NYCKELID>:<Base45>     krypterad   NYCKELID = 6 tecken; kodek, profil
                                         och ordbok ligger i nyckelposten
<NYCKELID><Base45>           samma kod utan etikett — skrivs bara när
                                         etiketten kostar en QR-version
HZ1:F<K><SALT>:<Base45>      krypterad, fetch-fri — ingen profil
HZ1:F<K><ID>[.<V>].<SALT>:   krypterad, fetch-fri — SALT = 6 tecken, per kod
https://värd/r/<id>          länk
```

Base45 (RFC 9285) är sista steget, samma kodning som EU:s covidbevis använde.
Dess alfabet är exakt QR:s alfanumeriska teckenuppsättning, som kostar 5,5 bitar
per tecken i stället för byteslägets 8.

Det är värt att vara noggrann med varför, för den självklara förklaringen är
fel: Base45 är **ingen** kapacitetsvinst mot rå binärdata. Vid version 40/L
rymmer en QR-kod 4 296 alfanumeriska tecken eller 2 953 byte, bådadera
bekräftade genom mätning, alltså:

| Kodning | Ryms vid version 40/L | |
|---|---:|---:|
| Råa byte, byteläge | 2 953 B | — |
| Base45, alfanumeriskt läge | 2 864 B | −3 % |
| Base64, byteläge | 2 214 B | −25 % |

Base45 kostar 3 %. Det den köper är att payloaden förblir skrivbar text: den
överlever vilken skanner som helst, vilket urklipp som helst, vilken textkanal
som helst, utan binärhantering någonstans. Base64 skulle köpa samma sak för
25 %, eftersom dess gemener faller utanför den alfanumeriska uppsättningen och
tvingar hela koden in i byteläge.

---

## Katalogen

I stället för att låta var och en träna sina egna följer **81 ordböcker med
färdiga**, tillsammans **2,5 MB**. De är inte namngivna efter dokumenttyper.
De hittades genom att klustra dokument på vad de faktiskt innehåller, och
behölls eller förkastades sedan efter hur mycket var och en mätbart sparade på
dokument den aldrig sett.

| | |
|---|---|
| Ordböcker | 81 |
| Alla tillsammans | **2,5 MB** |
| Vad en avkodare hämtar | en ordbok — **aldrig mer än 32 kB** |
| Med en strukturtransform | 30, var och en vald genom mätning |
| Dokumentfamiljer som täcks | 33 |
| Median-payload, undanhållen | 920 B → **728 B** |

### Varför de inte är namngivna efter typer

En tidigare katalog var det: 1 000 profiler, 25 familjer × 8 undertyper ×
5 språk, 9,3 MB. Den byttes ut för att namngivning förlorade mot mätning.

Mot samma undanhållna dokument nådde 71 innehållsklustrade ordböcker en
median-payload på **330 byte där de 1 000 typnamngivna nådde 662**, på en
fjärdedel av lagringen. Mer talande: de vann även på den typnamngivna
katalogens egen hemmaplan — dokumenten vars typer namnen valdes för —
**486 byte mot 590**.

Skälet är att ett typnamn är en gissning om vilka dokument som liknar
varandra, och gissningen slår ofta fel åt båda hållen. "JSON" är inte en sak:
en FHIR-resurs, en väderprognos och ett paketmanifest delar bara
klammerparenteserna. Samtidigt delar dokument från obesläktade familjer ibland
en hel del. Klustring hittar de verkliga grannskapen; namngivning påtvingar
inbillade.

### Vad en ordbok är värd, och när den är värd noll

Alla dokumentslag kan inte använda en. Vinsten följer hur mycket av ett
dokument som är delad struktur snarare än unikt innehåll:

| | besparing |
|---|---:|
| Klinisk FHIR-JSON | 69 % |
| Wikipedia-sammanfattningar | 41 % |
| OpenAPI-beskrivningar | 29 % |
| XML, båda varianterna | 18–42 % |
| Markdown-dokumentation | 8–11 % |
| Ren prosa | ~0 % |

Vid prosa tar det slut. Ett dokument som mest består av unika meningar har
inget delat ordförråd att peka på, och ingen träning uppfinner något.

### Två saker vi hade fel om här, och rättade

De första katalogmätningarna var **sex procentenheter för bra**, eftersom den
skördade korpusen aldrig deduplicerades: dokument som var närkopior av sin
egen träningsdata låg på båda sidor av uppdelningen. En familj föll från
90,7 % till 8,3 % när det rättades, och en annan gick inte längre att mäta
alls. Siffrorna ovan är efter korrigeringen.

Och en ordbok måste vara *generell*. En som är bästa val för ett enda dokument
har memorerat det, inte lärt sig något, så en kandidat måste numera betjäna
många obesläktade dokument innan den förtjänar en plats.

---

## Vad det faktiskt sparar

Det här är delen de flesta kompressionstexter slingrar sig kring, så: ett tal,
mätt på ett sätt, över tre populationer. Talet är den färdiga payloadens längd
i tecken, delad med samma dokuments längd som vanlig packad payload utan ordbok
alls. Lägre är bättre. Inget av det som mäts fanns i någon ordbok.

| Mätt på | Dokument | Medianstorlek | Andel av oordbokat |
|---|---:|---:|---:|
| Syntetiska katalogdokument, osedd seed | 167 | 2,9 kB | **56,9 %** |
| Handskriven uppsättning, skriven först | 11 | 1,1 kB | **75,6 %** |
| Handskriven uppsättning, aldrig använd för att rätta något | 15 | 0,9 kB | **74,6 %** |

Rubriksiffran för den som har verkligt data är de två sista: **en katalogprofil
sparar ungefär en fjärdedel.** Att de två uppsättningarna är överens inom en
enhet är vad som gör det trovärdigt — den andra skrevs först efter att varje
bugg den första avslöjat redan var rättad, så den kan inte ha trimmats mot.

### Varför den syntetiska siffran är så mycket bättre, och varför man ska bortse från den

56,9 % mot 75 % är ett stort gap, och den uppenbara misstanken är storlek: de
syntetiska dokumenten är tre gånger större, och större dokument beter sig
annorlunda. Det visar sig förklara ingenting. Jämför man bara dokument i samma
1–3 kB-fack:

| Dokument på 1–3 kB | Andel av oordbokat |
|---|---:|
| Syntetiska | **51,6 %** |
| Handskrivna | **77,7 %** |

Samma storlek, 26 enheter isär. Gapet är verkligt och det är generatorn:
syntetiska dokument hämtar sin text ur en begränsad fraspool, så en ordbok
byggd av fem av dem har genuint sett det mesta av vad den sjätte kommer att
säga. Verklig text fungerar inte så. **Betrakta 56,9 % som en övre gräns som
inget verkligt material kommer att nå.**

### Storlek spelar roll också, åt andra hållet

Skilt från allt det där krymper nyttan när dokumenten växer — ett långt
dokument innehåller nog med intern upprepning för att komprimeras bra på egen
hand, så ordboken har mindre kvar att bidra med:

| Syntetiska dokument | Andel av oordbokat |
|---|---:|
| 1–3 kB | 51,6 % |
| 3–10 kB | 61,7 % |
| över 10 kB | 79,8 % |

De handskrivna uppsättningarna visar samma lutning: under 1 kB hamnar de på
64–67 %, vid 1–3 kB på 78–80 %. **En profil är värd mest på precis de dokument
som behöver den mest** — de små, där en QR-kod över huvud taget är en rimlig
behållare.

### Bäst och sämst

Inom varje uppsättning samma mönster: strukturerade poster vinner mest, löptext
minst. Payloadtecken för verkliga handskrivna dokument:

| Dokument | Ingen ordbok | Med sin profil |
|---|---:|---:|
| `ticket-train-en` | 457 | **267** (58 %) |
| `contact-emergency-es` | 453 | **280** (62 %) |
| `receipt-retail-sv` | 646 | **412** (64 %) |
| `report-audit-es` | 1 039 | **877** (84 %) |
| `contract-nda-en` | 1 317 | **1 189** (90 %) |

En biljett är nästan bara struktur som ordboken redan kan. Ett sekretessavtal
är unika meningar, och ingen ordbok kan uppfinna redundans som inte finns.

### Referensfallet

Det som det här byggdes för. En orderlista på 35 kB, som ligger långt bortom
varje gräns en QR-kod har:

| | Payload | Minsta QR som rymmer den |
|---|---:|---|
| Vanlig kompression | 4 251 tecken | version 40/L — den största kod som finns |
| Med en profil | **2 719 tecken** | **version 32/L** |

35 126 byte JSON ned till 1 804 komprimerade byte, och den avkodas identisk
bit för bit.

---

## Implementationer

Formatet finns i tre exemplar. Alla nio kombinationer av kodare och avkodare är
verifierade att rundgå samma dokument: varje implementation läser vad någon av
de andra skrev.

De producerar inte byteidentiska payloads — de tre brotli-bindningarna gör lite
olika val, så Python-kodarens utdata blev 402 tecken mot de andra tvås 385 för
ett testdokument. Det är i sin ordning och väntat. Det som måste hålla är att
varje avkodare läser varje kodare, och det gör den.

| | Var | Noteringar |
|---|---|---|
| JavaScript | servern och webbgränssnittet | inga beroenden |
| C++ | kommandoradsverktyget, och Android-kärnan | brotli + zstd via systembiblioteken; för krypterade koder även libcrypto och ICU |
| Python | en fil för läsbara koder, tre små moduler bredvid | zstd kräver inga installationer på Python 3.14 |

| Del | Filer | Rader |
|---|---:|---:|
| Server | 13 | 3 387 |
| C++-kärna, chiffer och CLI | 5 | 1 583 |
| Python | 4 | 2 205 |
| Webbgränssnitt, enbart skript | 5 | 1 645 |
| Android, Kotlin | 5 | 767 |
| Android, JNI-skal | 1 | 196 |

Räknat den 3 december 2026, tester undantagna.

Bara egen kod. Skannersidan bär dessutom en inlånad QR-*läsare*, som är någon
annans 10 000 rader och inte räknas här.

### På telefonen

Android-appen bär **hela katalogen inuti installationen** — alla 81
profiler, uppackade ur APK:n vid första starten. Att skanna en katalogkod gör
inget nätanrop alls; verifierat i flygplansläge. Bara en länkkod sträcker sig
utåt, och appen säger vilket som hände vid varje resultat.

Det finns också en mobil webbapp på `/scan` — en installerbar PWA som fungerar
på både Android och iPhone, med kameraskanning, fotoavkodning och inklistring.

### Att läsa en kod som inte vill läsas

En bild som misslyckas är sällan oläsbar — den är brusig, mörk, ojämnt
belyst, eller så rörde sig handen. Var och en har sin egen bot, och den som
räddar en viss bild förstör en annan, så båda skannrarna fortsätter läsa och
växlar mellan sex behandlingar: bilden som den kom, flera bilder i medelvärde,
kontraststräckt, en 3×3-median mot prickbrus, en hård Otsu-tröskel, och en
lokal adaptiv tröskel för ojämnt ljus.

Medelvärdet är det som genuint kräver mer än ett foto, och det är starkast.
Sensorbruset skiljer sig i varje bild medan koden inte gör det, så medelvärdet
tar bort bruset och lämnar koden. Mätt över 12 syntetiska fall där **ingen
enskild bild gick att läsa alls** (gaussiskt brus, σ 70 till 120) läste
medelvärde plus median plus sträckning koden i **alla 12**; enbart medelvärde
klarade 5. Sex bilder slog fyra, så historiken är sex djup. En bild tagen medan
kameran rörde sig kastas i stället för att vägas in.

Botemedlen lönar sig på ett enskilt stillbildsfoto också. På avsiktligt
försämrade testbilder lästes kraftigt prickbrus **bara** av medianpasset, och
en urblekt kod **bara** efter kontraststräckning — i båda fallen gick den
orörda bilden inte att läsa med någonting.

---

## Att bjuda in någon

En instans kan öppnas genom inbjudan. **En länk släpper in fem olika
klienter, och inte en sjätte.**

```sh
hzqr-invite create --note "vem den är till"   # skriver ut länken och inget annat
hzqr-invite create --uses 12                  # valfritt antal från 1 till 100
hzqr-invite list                              # vad som finns kvar på varje länk
```

| | |
|---|---|
| vad en klient är | en webbläsare. Var och en som tackar ja får en egen signerad kaka, giltig i ett år |
| vad som förbrukar en plats | att trycka på knappen på inbjudningssidan — aldrig att öppna länken, så en förhandsvisning i mejl eller chatt kan inte tömma den |
| vad som sparas | ett slumpat id och en tidpunkt per klient. Inget namn, ingen adress, inget konto |
| att ta tillbaka | `hzqr-invite revoke <grant-id>`, en klient i taget |
| vad den sjätte klienten ser | en sida som säger att länken är förbrukad |

Allt detta är ett test som körs vid varje bygge: fem separata klienter släpps
in genom en länk, en sjätte nekas, åtta förhandsvisningar förbrukar ingenting,
och en förfalskad kaka avvisas.

**Två saker att veta innan man litar på den.** En inbjudningslänk är en
bärarnyckel: den som har adressen kan förbruka en plats, och fem platser är
fem webbläsare, inte fem personer — samma person på telefon och dator är två.
Och länken *betyder* bara något när instansen är stängd för alla andra. Det
är ett separat reglage, `HZQR_INVITE_ONLY`, och det är av som standard,
eftersom en stängd publik instans också stängs för den som håller en tryckt
kod och vill läsa den. `hzqr-invite gate` visar vilket läge en instans är i.

## Manualsidorna

Varje kommando har en, med ett avsnitt CAVEATS som säger vad det inte gör.
Sidorna är på engelska.

| | |
|---|---|
| [hzqr(1)](/man-hzqr.html) | Python-verktyget: varje steg i kedjan som ett eget kommando |
| [hzqr-cli(1)](/man-hzqr-cli.html) | C++-verktyget: samma koder, kompilerat, även de krypterade formerna |
| [hzqr-keys(1)](/man-hzqr-keys.html) | nyckelposter för krypterade koder: lista, granska, återkalla |
| [hzqr-invite(1)](/man-hzqr-invite.html) | inbjudningslänkar: skapa, lista, återkalla |

## Ärliga begränsningar

- **En profil hjälper bara om den passar.** En ordbok tränad på svenska menyer
  gör föga för en tysk faktura, och schemat vägrar den rakt av i stället för
  att förvanska den.
- **Högentropidata går inte att hjälpa.** Slumpmässiga identifierare, hashar
  och UUID:n har ingen redundans att hitta. En testfil på 26 kB med slumpade
  identifierare kräver fortfarande en payload på 14 000 tecken — 3,3 gånger vad
  den största QR-koden rymmer — och ingen ordbok kommer någonsin att ändra det.
- **Katalogens siffror är en övre gräns**, av skälet ovan.
- **Länkkoder är inte privata**, och de dör om servern gör det.
- **Ordböcker får aldrig redigeras**, bara versioneras.
- **Tal kommer tillbaka numeriskt lika, inte textuellt lika.** Ett schematypat
  `88.0` avkodas som `88`. Om en avslutande nolla bär betydelse i ditt data hör
  den hemma i en sträng.

---

## Var siffrorna kommer ifrån

Varje siffra på den här sidan är mätt på dokument som ordböckerna aldrig
tränats på, med mängden som användes för att *välja* vad som skulle levereras
skild från den som användes för att *betygsätta* det.

- **[Vad vi mätte](/results)** — hZqr mot EU:s digitala covidcertifikat och
  SMART Health Cards, de fyra designdimensionerna och varför de inte summerar,
  och det som låter rätt men inte är det.
- **[Arbetsrapport](/report)** — vad som mättes, vad som är trasigt just nu,
  och vad som står näst.
- **[Pappret](/paper)** — den argumenterade versionen, med hot mot validiteten
  och de negativa resultaten i sin helhet.

---

*Källkod och avkodare: katalogen är publik på
[hugowikstrom/hzqr-catalog](https://github.com/hugowikstrom/hzqr-catalog)
under CC0.*
