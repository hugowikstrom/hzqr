# hzQR

**Få in mycket mer i en QR-kod än den egentligen rymmer.**

Den största QR-kod som finns rymmer 2 953 byte. Det är inte mycket. En
lunchmeny, en tågbiljett med byte eller en månads temperaturer timme för timme
blir för stora så fort du skriver dem som JSON.

hzQR får in ungefär tio gånger mer. Det går eftersom koden inte behöver klara
sig på egen hand. Om läsaren redan vet vilken *sorts* dokument den ska läsa
räcker det att koden bär det som är unikt för just det här dokumentet.

Tre korta filmer visar hur det går till: [se filmerna](/demo#filmer).

---

## Idén i korthet

Två dokument av samma sort, till exempel två menyer, två fakturor eller två
recept, har nästan allt gemensamt. De har samma nycklar, samma standardfraser,
samma ordförråd och samma form. Bara värdena skiljer sig. Därför kommer vi
överens om formen en gång, i förväg, och låter koden bära skillnaden. Den
överenskommelsen kallas en **profil**. Den har två lager som gör olika saker.

---

## Lager ett: schemat

Schemat beskriver dokumentets form, och både den som skriver och den som läser
har det. Därför **skickas nycklarna aldrig**. Värden som kommer ur en känd
uppsättning skickas som en siffra i stället för ett ord.

Här är ett riktigt svenskt kvitto, före och efter:

```
före   1 066 tecken minifierad JSON
efter    414 tecken
```

Så här ser det ut efter schemat:

```
[409188, 0, ["Hemköp Storgatan","556914-3302","Storgatan 31","Härnösand"],
 30004902, "Kassa 4", [[25,1240],[12,3108]], 0, [[1,"Arla Mellanmjölk…
```

Alla nycklar är borta. Platsen i listan talar om vad varje värde betyder.
`"KV-409188"` blev `409188`, eftersom schemat vet att kvittonumret alltid ser ut
som `KV-{n}`. Fältet `type` blev `0`, ett index i en tabell med kända värden.
Tidsstämpeln blev `30004902`, minuter sedan epoken. Beloppen blev heltal i öre
i stället för kronor. Då behövs varken decimaltecken eller avslutande nollor.

Fälttyperna är `const`, `int`, `number`, `string`, `bool`, `enum`,
`datetimeMin`, `decimal2`, `pattern`, `object` och `array`.

**Schemat är ett kontrakt, inte ett filter.** Om dokumentet har en nyckel som
schemat inte beskriver, eller saknar en som schemat kräver, kodas det inte.
Det kan verka strängt, men alternativet är sämre. En tidigare version kastade
okända nycklar utan att säga något. En biljettlista på 41 kB "komprimerades"
då till 16 byte och avkodades till något helt annat. Om schemat inte beskriver
ditt dokument hör dokumentet till en annan profil.

---

## Lager två: ordboken

Komprimering går ut på att hitta upprepningar. Ett enda litet dokument har
nästan inga, och därför krymper en JSON-fil på 1 kB knappt alls. Hundra
dokument av samma sort har däremot massor av upprepningar sinsemellan. Men de
ligger på fel ställe: i de *andra* dokumenten, som avkodaren aldrig får se.

En **delad ordbok** löser det. Både brotli och zstd kan ta emot ett block byte
innan komprimeringen börjar. De behandlar blocket som text som kom precis före
de riktiga indata. Allt som finns i blocket kan de hänvisa till i stället för
att skriva ut det.

En ordbok är alltså ingen ordlista här. Den är **helt enkelt några
exempeldokument som lagts efter varandra**. Så här börjar en av dem:

```
{"venue":"Luleå lunch","menu":"lunch","validFrom":"2026-02-21",
 "currency":"SEK","address":{"street":"Nattviksgatan 24","city":"Östersund"},
 "type":"menu-lunch-sv","lang":"sv","items":[{"no":1,"name":"Ärtsoppa",…
```

När en ny meny komprimeras mot ordboken skrivs `"currency":"SEK","address":`
inte ut. Det blir en kort hänvisning bakåt. Samma sak gäller `"Ärtsoppa"` och
alla andra fraser som råkade finnas i exemplen.

### Så byggs en ordbok

1. **Samla exempel** av en sorts dokument. Fem räcker för att börja.
2. **Koda dem med schemat** först. Då lär sig ordboken den kompakta form som
   kodaren faktiskt skriver, inte den långa JSON-texten.
3. **Lägg dem efter varandra** och behåll de sista 32 kB.
4. **Mät ärligt**, på ett exempel som inte ingår i ordboken.

Det sista steget är viktigare än det låter. Det är meningslöst att mäta ett
dokument mot en ordbok som innehåller samma dokument, för då pekar
komprimeringen bara på det. En gång gav det **14 byte** när den riktiga siffran
var **881**.

### Varför ordboken är högst 32 kB

Brotli tillåter ordböcker på upp till 110 kB, så gränsen är ett val. Vi provade
olika gränser på 100 typer. Mätningen gjordes på ett dokument som ingen av
ordböckerna hade sett, oavsett gräns:

| Största ordbok | Andel av storleken utan ordbok |
|---|---:|
| 110 kB | 54,5 % |
| **32 kB** | **54,5 %** |
| 16 kB | 54,6 % |
| 8 kB | 57,6 % |

110 kB och 32 kB ger **samma resultat**. Det ser konstigt ut tills man ser att
medianordboken är 8,3 kB. Fem exempel av en typ blir sällan 32 kB tillsammans. För
större delen av katalogen nås gränsen därför aldrig, och de två inställningarna
ger exakt samma fil. 16 kB kostar en tiondels procentenhet. Först vid 8 kB, som
är mindre än en typisk ordbok, kapas träningsmaterial som gjorde nytta.

32 kB är alltså den punkt där gränsen fortfarande begränsar de största typerna
men inte kostar något mätbart för de övriga.

### Varför en ordbok får nya versioner men aldrig ändras

En rå brotli-ordbok är ett LZ-prefix. Hänvisningarna bakåt anger ett avstånd,
och avståndet räknas från början av datat. Om du lägger till en enda byte i en
ordbok **flyttas alla avstånd**. Då går ingen kod som redan är tryckt mot den
ordboken att läsa, och inget varnar för det.

Därför ändras en ordbok aldrig. När en profil utökas med nya exempel byggs en *ny
version*, och den gamla sparas för alltid. Kodtexten anger vilken version den
packades med. En kod som trycks i dag går därför att avkoda även om tio år.

---

## De fem kodtyperna

| Typ | Koden bär | Kräver | Vem kan läsa den ur koden | Vem får veta att du läst den |
|---|---|---|---|---|
| **Standard** | texten som den är | vilken skanner som helst | **vem som helst** | ingen |
| **Packad** | komprimerat data, fristående | en hzQR-avkodare | **vem som helst med en avkodare** | ingen |
| **Profil** | profil-id + komprimerat data | avkodaren och den profilen | **vem som helst med avkodaren och profilen** | ingen |
| **Krypterad, serverlös** | kodek, profil, ett salt och krypterat data | avkodaren, profilen och **lösenordet** | **ingen utan lösenordet** | **ingen** |
| **Krypterad, med nyckelpost** | ett nyckel-id + krypterat data | avkodaren, nyckelposten och **lösenordet** | **ingen utan lösenordet** | **servern, vid varje läsning** |
| **Länk** | en kort adress | uppkoppling + servern | servern, och den som servern berättar för | **servern, vid varje skanning** |

Krypterad finns i två former, så de fem typerna blir sex rader. De två sista
kolumnerna hoppar många över, och de svarar på olika frågor. På de fyra första
raderna lämnar innehållet aldrig koden, och ingen får veta att du har läst
den. **Men fristående betyder inte privat.** Komprimering är inte kryptering. Den som skannar en packad kod och kör en
avkodare kan läsa allt. En profilkod kräver bara profilen, och den är
publicerad.

Länktypen är en pekare, och den som driver servern har ditt innehåll i
klartext. Du får obegränsad storlek och en liten kod. Du betalar med
integritet och hållbarhet.

### Den krypterade typen: vad den ger och vad den inte ger

Krypteringen finns inte längre bara på papper. Den är inbyggd och fungerar, och
**kroppen kostar ingenting**. Chiffret behåller längden, så Base45-kroppen är
tecken för tecken lika lång som i klartext. Bara huvudet ändras. Det finns två
former, och de har motsatta för- och nackdelar.

**Den serverlösa formen, `HZ1:F`, behöver aldrig någon server.** Kodek, profil
och ett salt per kod ligger i huvudet. En läsare som har profilen och
lösenordet öppnar koden utan nät, även om den här servern är borta, så länge
papperet finns kvar. Huvudet kostar sex tecken jämfört med en packad kod och
sju jämfört med en profilkod. Kroppen är oförändrad.

**Formen med nyckelpost, `HZ1:E`, döljer mer men är beroende av servern.**
Nyckel-id:t ersätter både kodekbokstaven och profil-id:t. Huvudet blir tolv
tecken där ett profilhuvud är tretton. En krypterad profilkod är alltså **ett
tecken kortare** än den läsbara. Ingenting på papperet visar vilken sorts
dokument det är.

**Etiketten `HZ1:E` står kvar om utrymmet inte behövs.** Det är etiketten som
gör att vem som helst kan bygga en läsare. Den talar om vad koden är och var
nyckel-id:t står. Med sitt kolon är den sex tecken. En QR-kods kapacitet ökar
stegvis, så för ungefär en kod av tolv (8,7 % av 427 uppmätta) kostar de sex
tecknen en hel QR-version. Bara för de koderna utelämnar servern etiketten.
Koden består då av nyckel-id:t direkt följt av kroppen, och en läsare känner
igen den på att nyckeln finns. Det har ett pris. En kod utan etikett säger
ingenting till en läsare som inte känner formatet. När nyckeln har spärrats
går koden inte att skilja från vanlig text. Den serverlösa formen `HZ1:F`
behåller alltid sitt huvud, eftersom den inte har någon nyckelpost att fråga
efter.

En FHIR-bunt, uppmätt här. Det är samma dokument i alla tre former:

| | tecken |
|---|--:|
| profilkod, läsbar | 318 |
| samma, krypterad med nyckelpost | **317** |
| samma, krypterad serverlös | 325 |

De två formerna löser alltså olika problem, och du måste välja:

| | `HZ1:F` serverlös | `HZ1:E` med nyckelpost |
|---|---|---|
| behöver servern | **aldrig** | vid varje läsning |
| fungerar om servern försvinner | **ja** | nej |
| dokumenttypen syns | ja | **nej** |
| går att spärra | nej | **ja** |
| vad huvudet kostar | +6 eller +7 tecken | −1 tecken |

I formen med nyckelpost står profil-id:t inte i koden. Den som står bredvid med
en telefon kan då inte skilja ett recept från en tågbiljett. I den serverlösa
formen står profil-id:t där igen, och då går det. I båda formerna syns prefixet
och **längden**. Längden avslöjar hur stort dokumentet är och hur väl det
passade sin ordbok. QR-versionen på den utskrivna symbolen avslöjar lika mycket,
helt utan skanner. Kroppen går inte att skilja från slumptal. Det gör däremot
kuvertet och längden, och det går inte att ändra på utan att koden växer.

### Lösenordet hör till profilen, inte till koden

Ett apotek får lösenordet för `prescriptions` en gång och lägger in det i sin
läsare. Sedan skannar de hela dagen utan att skriva något. Därför är den dyra
halvan av nyckelhärledningen knuten till *profilen*. scrypt körs en gång per
profil och resultatet sparas. Varje enskild kod kostar sedan en HMAC i stället
för ytterligare 150–400 millisekunder på en telefon. Sajtens avkodare och
skanner kommer båda ihåg ett lösenord per profil i webbläsaren. De frågar bara
första gången de möter en profil.

En gemensam härledning per profil gör inte skyddet svagare. Alla koder i en
profil har ändå samma lösenord, så den som knäcker en kod har redan knäckt
alla. En härledning per kod hade inte hjälpt mot den angriparen, och den hade
gjort det omöjligt att spara resultatet. Skyddet består fortfarande helt av
lösenordets entropi och kostnaden för scrypt.

**Krypteringen ligger inte i profilen.** En profil är offentlig, delad och
oföränderlig. En nyckel hör till en enda kod, är hemlig och går att spärra.
En nyckel i en profil skulle antingen vara en hemlighet som publiceras för alla
eller ge en profil som ingen annan kan använda. Kopplingen går bara åt ett
håll: en profil får *kräva* kryptering, och då vägrar kodaren att göra en
läsbar kod av den.

Det finns fyra sviter. De skiljer sig i vad som går att ta tillbaka:

| Svit | Vad som skyddar | Vad du får |
|---|---|---|
| **Bara lösenord, serverlös** | enbart lösenordet | ingenting lagras någonstans. Ingen nyckelpost, ingen hämtning, ingen server. Läsaren behöver papperet och lösenordet. |
| **Bara lösenord, med post** | enbart lösenordet | ingenting *hemligt* lagras, så en stulen serverdatabas avslöjar inget. Posten måste ändå hämtas. |
| **Lösenord + servernyckel** | lösenordet och 32 byte som ligger här | **spärr**. När nyckelposten raderas slutar alla koder under den att fungera, för gott |
| **Lösenord + engångsmatris** | lösenordet och en matris som är lika lång som just den kodtexten | ovillkorlig sekretess mot den som aldrig får matrisen, och matrisen kan förstöras vid första läsningen |

**Det är lösenordet som skyddar innehållet. Läs gärna den meningen två
gånger.** Nyckelposten är offentlig, eftersom varje avkodare måste kunna slå
upp den. Annars skulle ingen krypterad kod gå att läsa. Servernyckeln och
matrisen stoppar därför inte den som har skannat koden och har nät. Utan
lösenord gör krypteringen bara koden svårläst, med möjlighet att spärra den. Därför
vägrar sajten att kryptera utan lösenord. Lösenordet är den enda hemlighet som
servern aldrig ser.

**Det här ger den fortfarande inte: bevis för vem som har skrivit koden.** Den
som har nyckeln kan också göra en kod som avkodas felfritt. Ett apotek kan
alltså inte skilja ett förfalskat recept från ett äkta. Det kräver en signatur.
En signatur är bevis som inte går att komprimera och som måste skickas med, så
den kan inte vara gratis. Uträkningen finns under [vad vi mätte](/results).

Att koden växer med noll byte får två följder till. Båda är avsiktliga val,
inte misstag:

- **Det går inte att skilja fel lösenord från en skadad kod.** För det krävs
  en autentiseringstagg, och en sådan kostar byte. Det som avvisar ett felaktigt
  lösenord är dokumentets egen redundans. Den är uppmätt till ≥16,9 bitar, och
  0 av 40 000 slumpsträngar klarade dekomprimeringen.
- **Ett förlorat lösenord är ett förlorat dokument.** Lösenordet går varken
  att återställa eller byta. För en utskriven kod *är* nyckeln det som gör den
  läsbar.

En gräns som brukar överraska: hZqr-E1 vägrar kryptera mindre än 16 byte. En
profil vars ordbok passar ett dokument ovanligt bra kan komprimera det till mindre än
så. När ordboken gör sitt allra bästa blir det alltså för lite kvar att
kryptera.

**Bara profiltypen kräver JSON**, eftersom bara den har ett schema att uppfylla.
Standard, Packad, Krypterad och Länk tar emot vad som helst: en iCalendar-fil,
en CSV, ett vCard, en logg eller löpande text. JSON minifieras före packningen,
och det kostar ingenting. Allt annat packas precis som det är skrivet, eftersom
varje byte i vanligt innehåll är innehåll. En kalenderfil på 13 kB med 80
poster blir en kodtext på 747 tecken och en kod i version 15, helt utan profil.

Så här är kodtexten uppbyggd:

```
HZ1:P<K>:<Base45>            packad      K: B = brotli, Z = zstd
HZ1:R<K><ID>[.<V>]:<Base45>  profil      ID = 6 tecken, V = ordboksversion
HZ1:E<NYCKELID>:<Base45>     krypterad   NYCKELID = 6 tecken; kodek, profil
                                         och ordbok ligger i nyckelposten
<NYCKELID><Base45>           samma kod utan etikett — skrivs bara när
                                         etiketten kostar en QR-version
HZ1:F<K><SALT>:<Base45>      krypterad, serverlös — ingen profil
HZ1:F<K><ID>[.<V>].<SALT>:   krypterad, serverlös — SALT = 6 tecken, per kod
https://värd/r/<id>          länk
```

Base45 (RFC 9285) är det sista steget. Det är samma kodning som EU:s covidbevis
använde. Alfabetet är exakt QR-kodens alfanumeriska teckenuppsättning, som
kostar 5,5 bitar per tecken i stället för 8 i byteläget.

Skälet till valet är värt att få rätt, eftersom den förklaring som ligger
närmast till hands är fel. Base45 ger **inte** mer plats än rå binärdata. I
version 40/L rymmer en QR-kod 4 296 alfanumeriska tecken eller 2 953 byte. Båda
siffrorna är bekräftade med mätning. Det ger:

| Kodning | Ryms i version 40/L | |
|---|---:|---:|
| Råa byte, byteläge | 2 953 B | — |
| Base45, alfanumeriskt läge | 2 864 B | −3 % |
| Base64, byteläge | 2 214 B | −25 % |

Base45 kostar 3 %. I gengäld är kodtexten fortfarande vanlig text som går att
skriva ut. Den klarar vilken skanner, vilket urklipp och vilken textkanal som
helst, och ingenting behöver hantera binärdata. Base64 skulle ge samma sak för
25 %. Dess små bokstäver finns inte i den alfanumeriska uppsättningen, och då
måste hela koden skrivas i byteläge.

---

## Katalogen

Du behöver inte träna egna ordböcker. **81 ordböcker följer med färdiga**, och
tillsammans är de **2,5 MB**. De har inte namn efter dokumenttyper. Vi hittade
dem genom att gruppera dokument efter vad de faktiskt innehåller. Sedan behöll
eller strök vi var och en efter hur mycket den mätbart sparade på dokument som
den aldrig hade sett.

| | |
|---|---|
| Ordböcker | 81 |
| Alla tillsammans | **2,5 MB** |
| Vad en avkodare hämtar | en ordbok, **aldrig mer än 32 kB** |
| Med en strukturtransform | 30, var och en vald efter mätning |
| Dokumentfamiljer som täcks | 33 |
| Kodtextens median, på undanhållna dokument | 920 B → **728 B** |

### Varför de inte har namn efter typer

En tidigare katalog hade det: 1 000 profiler, 25 familjer × 8 undertyper ×
5 språk, 9,3 MB. Den byttes ut eftersom namngivning gav sämre resultat än
mätning.

På samma undanhållna dokument nådde 71 ordböcker, grupperade efter innehåll, en
median på **330 byte** för kodtexten. De 1 000 med typnamn nådde **662**, och de tog fyra
gånger så mycket plats. Ännu tydligare är att de innehållsgrupperade vann även
på den gamla katalogens hemmaplan, alltså på de dokument vars typer namnen var
valda för: **486 byte mot 590**.

Förklaringen är att ett typnamn är en gissning om vilka dokument som liknar
varandra, och gissningen slår ofta fel åt båda hållen. "JSON" är inte en enda
sak. En FHIR-resurs, en väderprognos och ett paketmanifest har bara
klammerparenteserna gemensamt. Samtidigt har dokument från helt olika familjer
ibland mycket gemensamt. Gruppering efter innehåll hittar de likheter som
finns. Namn hittar på likheter som inte finns.

### Vad en ordbok är värd, och när den inte är värd något

Alla sorters dokument har inte nytta av en ordbok. Vinsten beror på hur stor
del av dokumentet som är gemensam struktur och hur stor del som är unikt
innehåll:

| | besparing |
|---|---:|
| Klinisk FHIR-JSON | 69 % |
| Wikipedia-sammanfattningar | 41 % |
| OpenAPI-beskrivningar | 29 % |
| XML, båda varianterna | 18–42 % |
| Markdown-dokumentation | 8–11 % |
| Ren löptext | ~0 % |

Vid löptext tar det stopp. Ett dokument som mest består av unika meningar har
inget gemensamt ordförråd att hänvisa till, och det hjälper inte att träna mer.

### Två fel vi gjorde här, och rättade

De första mätningarna av katalogen var **sex procentenheter för bra**.
Dubbletter hade aldrig rensats ur den insamlade korpusen. Dokument som var
nästan identiska med sitt eget träningsmaterial låg därför på båda sidor om
uppdelningen. När det rättades föll en familj från 90,7 % till 8,3 %, och en
annan gick inte längre att mäta alls. Siffrorna ovan gäller efter rättningen.

En ordbok måste dessutom vara *generell*. En ordbok som är bästa valet för ett
enda dokument har lärt sig det dokumentet utantill och ingenting annat. En
kandidat måste därför numera fungera för många orelaterade dokument innan den
får en plats.

---

## Vad det faktiskt sparar

Det här brukar texter om komprimering vara otydliga med. Därför: ett tal, mätt
på ett sätt, på tre grupper av dokument. Talet är den färdiga kodtextens längd i
tecken, delad med längden på samma dokument som vanlig packad kodtext helt utan
ordbok. Lägre är bättre. Inget av de mätta dokumenten fanns i någon ordbok.

| Mätt på | Dokument | Medianstorlek | Andel av storleken utan ordbok |
|---|---:|---:|---:|
| Syntetiska katalogdokument, nytt slumpfrö | 167 | 2,9 kB | **56,9 %** |
| Handskriven uppsättning, skriven först | 11 | 1,1 kB | **75,6 %** |
| Handskriven uppsättning, aldrig använd för att rätta något | 15 | 0,9 kB | **74,6 %** |

Har du riktiga data är det de två sista raderna som gäller: **en katalogprofil
sparar ungefär en fjärdedel.** De två uppsättningarna skiljer sig med mindre än
en procentenhet, och det är därför siffran går att lita på. Den andra skrevs
först när alla fel som den första hade avslöjat redan var rättade. Systemet kan
alltså inte ha anpassats efter den.

### Varför den syntetiska siffran är så mycket bättre, och varför du ska bortse från den

56,9 % mot 75 % är en stor skillnad. Det ligger nära till hands att misstänka
storleken. De syntetiska dokumenten är tre gånger större, och större dokument
beter sig annorlunda. Men storleken förklarar ingenting av skillnaden. Så här
ser det ut om vi bara jämför dokument i samma storleksklass, 1–3 kB:

| Dokument på 1–3 kB | Andel av storleken utan ordbok |
|---|---:|
| Syntetiska | **51,6 %** |
| Handskrivna | **77,7 %** |

Samma storlek, och ändå 26 procentenheter emellan. Skillnaden är verklig och
kommer från generatorn. Syntetiska dokument hämtar sin text ur ett begränsat
förråd av fraser. En ordbok som är byggd av fem sådana dokument har därför
redan sett det mesta av vad det sjätte kommer att innehålla. Riktig text
fungerar inte så. **Se 56,9 % som en övre gräns som inget verkligt material
kommer att nå.**

### Storleken spelar också roll, åt andra hållet

Oberoende av allt detta minskar nyttan när dokumenten växer. Ett långt dokument
har tillräckligt med egna upprepningar för att komprimeras bra på egen hand, så
ordboken har mindre att tillföra:

| Syntetiska dokument | Andel av storleken utan ordbok |
|---|---:|
| 1–3 kB | 51,6 % |
| 3–10 kB | 61,7 % |
| över 10 kB | 79,8 % |

De handskrivna uppsättningarna visar samma mönster. Under 1 kB hamnar de på
64–67 %, och vid 1–3 kB på 78–80 %. **En profil gör störst nytta på just de
dokument som behöver den mest.** Det är de små, där en QR-kod över huvud taget
är ett rimligt sätt att bära dem.

### Bäst och sämst

Mönstret är detsamma i alla uppsättningar. Strukturerade poster vinner mest och
löptext minst. Här är kodtextens längd i tecken för riktiga handskrivna dokument:

| Dokument | Ingen ordbok | Med sin profil |
|---|---:|---:|
| `ticket-train-en` | 457 | **267** (58 %) |
| `contact-emergency-es` | 453 | **280** (62 %) |
| `receipt-retail-sv` | 646 | **412** (64 %) |
| `report-audit-es` | 1 039 | **877** (84 %) |
| `contract-nda-en` | 1 317 | **1 189** (90 %) |

En biljett består nästan bara av struktur som ordboken redan kan. Ett
sekretessavtal består av unika meningar, och ingen ordbok kan hitta på
upprepningar som inte finns.

### Referensfallet

Det här är fallet som allt byggdes för. En orderlista på 35 kB, långt över
varje gräns en QR-kod har:

| | Kodtext | Minsta QR-kod som rymmer den |
|---|---:|---|
| Vanlig komprimering | 4 251 tecken | version 40/L, den största kod som finns |
| Med en profil | **2 719 tecken** | **version 32/L** |

35 126 byte JSON blir 1 804 komprimerade byte, och det avkodade resultatet är
identiskt bit för bit.

---

## Implementationer

Formatet finns i tre implementationer. Alla nio kombinationer av kodare och
avkodare är kontrollerade med samma dokument, fram och tillbaka. Varje
implementation läser det som någon av de andra har skrivit.

De ger inte kodtexter som är identiska byte för byte. De tre brotli-bindningarna
gör lite olika val. För ett testdokument gav Python-kodaren 402 tecken, medan
de två andra gav 385. Det är väntat och inget problem. Kravet är att varje
avkodare läser det som varje kodare skriver, och det gör de.

| | Var | Anmärkningar |
|---|---|---|
| JavaScript | servern och webbgränssnittet | inga beroenden |
| C++ | kommandoradsverktyget och kärnan i Android-appen | brotli + zstd via systembiblioteken; för krypterade koder även libcrypto och ICU |
| Python | en fil för läsbara koder, tre små moduler bredvid | zstd kräver inga installationer på Python 3.14 |

| Del | Filer | Rader |
|---|---:|---:|
| Server | 13 | 3 387 |
| C++-kärna, chiffer och CLI | 5 | 1 583 |
| Python | 4 | 2 205 |
| Webbgränssnitt, enbart skript | 5 | 1 645 |
| Android, Kotlin | 5 | 767 |
| Android, JNI-skal | 1 | 196 |

Räknat den 3 december 2026, utan tester.

Bara egen kod räknas. Skannersidan har dessutom en inlånad QR-*läsare*. Den är
någon annans 10 000 rader och är inte med här.

### På telefonen

Android-appen har **hela katalogen med i installationen**, alla 81 ordböcker.
De packas upp ur APK:n vid första starten. När du skannar en katalogkod görs
inget nätanrop alls. Det är kontrollerat i flygplansläge. Bara en länkkod går
ut på nätet, och appen visar vid varje resultat vilket av de två som hände.

Det finns också en webbapp för mobilen på `/scan`. Den är en PWA som går att
installera och fungerar på både Android och iPhone. Den kan skanna med kameran,
avkoda ett foto och ta emot inklistrad text.

### Att läsa en kod som är svår att läsa

En bild som inte går att läsa är sällan hopplös. Den är brusig, mörk eller
ojämnt belyst, eller så rörde sig handen. Varje fel har sin egen åtgärd, och
den åtgärd som räddar en bild förstör en annan. Därför fortsätter båda
skannrarna att läsa och växlar mellan sex behandlingar: bilden som den är,
medelvärdet av flera bilder, sträckt kontrast, ett 3×3-medianfilter mot
prickbrus, en hård Otsu-tröskel och en lokal adaptiv tröskel för ojämnt ljus.

Medelvärdet är den behandling som verkligen kräver mer än ett foto, och den är
starkast. Sensorbruset är olika i varje bild, men koden är densamma. Medelvärdet
tar därför bort bruset och lämnar koden kvar. Vi mätte på 12 syntetiska fall
där **ingen enskild bild gick att läsa** (gaussiskt brus, σ 70 till 120).
Medelvärde plus median plus kontraststräckning läste koden i **alla 12**.
Enbart medelvärde klarade 5. Sex bilder gav bättre resultat än fyra, så
skannern sparar de sex senaste. En bild som togs medan kameran rörde sig kastas
och räknas inte in i medelvärdet.

Behandlingarna hjälper också på ett enda stillbildsfoto. På testbilder som
försämrats med avsikt lästes kraftigt prickbrus **bara** med medianfiltret, och
en urblekt kod **bara** efter kontraststräckning. I båda fallen gick den
obehandlade bilden inte att läsa med någon metod.

---

## Att bjuda in någon

En instans kan öppnas med inbjudan. **En länk släpper in fem olika klienter,
men inte en sjätte.**

```sh
hzqr-invite create --note "vem den är till"   # skriver ut länken och inget annat
hzqr-invite create --uses 12                  # valfritt antal från 1 till 100
hzqr-invite list                              # vad som finns kvar på varje länk
```

| | |
|---|---|
| vad en klient är | en webbläsare. Varje webbläsare som tackar ja får en egen signerad kaka som gäller i ett år |
| vad som förbrukar en plats | ett tryck på knappen på inbjudningssidan. Att öppna länken förbrukar aldrig något, så en förhandsvisning i mejl eller chatt kan inte tömma den |
| vad som sparas | ett slumpat id och en tidpunkt per klient. Inget namn, ingen adress, inget konto |
| att ta tillbaka en plats | `hzqr-invite revoke <grant-id>`, en klient i taget |
| vad den sjätte klienten ser | en sida som säger att länken är förbrukad |

Allt detta kontrolleras av ett test som körs vid varje bygge. Fem separata
klienter släpps in genom en länk, en sjätte nekas, åtta förhandsvisningar
förbrukar ingenting och en förfalskad kaka avvisas.

**Två saker att känna till innan du förlitar dig på inbjudningar.** En
inbjudningslänk fungerar som en nyckel för den som har den. Alla som har
adressen kan förbruka en plats. Fem platser är dessutom fem webbläsare, inte
fem personer. Samma person på telefon och dator räknas som två. Länken
*betyder* också bara något när instansen är stängd för alla andra. Det styrs av
en separat inställning, `HZQR_INVITE_ONLY`, som är avstängd från början. En
stängd publik instans är nämligen stängd även för den som har en tryckt kod i
handen och vill läsa den. `hzqr-invite gate` visar vilket läge en instans är i.

En stängd instans kan också öppnas med ett gemensamt lösenord, som sätts med
`hzqr-invite password`. Då visar spärrsidan ett lösenordsfält. Den webbläsare
som skriver rätt får samma åtkomst som en inbjudningslänk ger, och kan bli av
med den på samma sätt. Bara en hash av lösenordet sparas, och efter fem
felaktiga försök från samma adress stängs fältet för den adressen i en kvart.

Källkodens repo är privat. På sidan [/access](/access) lämnar man sitt
användarnamn på GitHub och säger om man vill hämta koden eller bidra till den.
Ägaren ser förfrågningarna på en adminsida, eller med `hzqr-access list`, och
lägger till personen som medarbetare från något av ställena.

## Manualsidorna

Varje kommando har en manualsida. Avsnittet CAVEATS på sidan säger vad
kommandot inte gör. Sidorna är på engelska.

| | |
|---|---|
| [hzqr(1)](/man-hzqr.html) | Python-verktyget: varje steg i kedjan som ett eget kommando |
| [hzqr-cli(1)](/man-hzqr-cli.html) | C++-verktyget: samma koder, kompilerat, även de krypterade formerna |
| [hzqr-keys(1)](/man-hzqr-keys.html) | nyckelposter för krypterade koder: lista, granska, spärra |
| [hzqr-invite(1)](/man-hzqr-invite.html) | inbjudningslänkar: skapa, lista, återkalla |

## Begränsningar, rakt sagt

- **En profil hjälper bara om den passar.** En ordbok som är tränad på svenska
  menyer gör inte mycket för en tysk faktura. Schemat avvisar den dessutom helt
  i stället för att förvanska den.
- **Data med hög entropi går inte att hjälpa.** Slumpade identifierare, hashar
  och UUID:n har inga upprepningar att hitta. En testfil på 26 kB med slumpade
  identifierare kräver fortfarande en kodtext på 14 000 tecken. Det är 3,3 gånger
  vad den största QR-koden rymmer, och ingen ordbok kan ändra på det.
- **Katalogens siffror är en övre gräns**, av skälet ovan.
- **Länkkoder är inte privata**, och de slutar fungera om servern försvinner.
- **En ordbok får aldrig ändras**, bara få nya versioner.
- **Tal kommer tillbaka med samma värde, inte med samma text.** Ett `88.0` som
  har en typ i schemat avkodas som `88`. Om en avslutande nolla betyder något i
  dina data ska värdet vara en sträng.

---

## Var siffrorna kommer ifrån

Alla siffror på den här sidan är mätta på dokument som ordböckerna aldrig har
tränats på. Den mängd som användes för att *välja* vad som skulle följa med är
skild från den som användes för att *betygsätta* det.

- **[Vad vi mätte](/results)**: hZqr jämfört med EU:s digitala covidbevis och
  SMART Health Cards, de fyra dimensionerna i designen och varför de inte går
  att lägga ihop, samt sådant som låter rätt men inte är det.
- **[Arbetsrapport](/report)**: vad som har mätts, vad som är trasigt just nu
  och vad som står på tur.
- **[Uppsatsen](/paper)**: den resonerande versionen, med hot mot validiteten
  och de negativa resultaten i sin helhet.

---

*Källkod och avkodare: katalogen ligger öppet på
[hugowikstrom/hzqr-catalog](https://github.com/hugowikstrom/hzqr-catalog)
under CC0.*
