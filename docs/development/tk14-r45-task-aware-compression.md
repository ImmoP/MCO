# TK-14/R45 — aufgabenbewusste Aggregation: zwei Zahlen statt 180 Zeilen

**Datum:** 23.11.2026
**Grundlage:** `docs/development/tk14-r43-selective-compression-report.md`,
`docs/development/tk14-r44-live-benchmark-preparation.md`
**Zweck:** MCO V1 soll die R44-Aufgabe lösen, **ohne** das Original
wiederherzustellen — indem es aus einer Tabelle genau die zwei Zahlen bildet,
nach denen die Aufgabe fragt.

**Das Ergebnis in einem Satz:** Die Aggregation ist **deterministisch**, über
den **echten nativen OMP-Host** bewiesen, löst die R44-Aufgabe **ohne
Restore-Turn** (2 Requests, 0 Restore-Aufrufe, 5986 → 233 Byte), und jede
Verweigerung lässt das Original byte-identisch stehen.

---

## 0. Der Auftrag in einem Satz

Die R44-Aufgabe verlangt zwei Zahlen über 180 Zeilen (Anzahl der Dienste,
Summe der Fehler). Der selektive Pfad konnte sie nicht liefern: der Ausschnitt
(734 Byte, 14 von 181 Zeilen) trägt **keine** der beiden Zahlen, und deshalb
war der Restore **notwendig** — ein dritter Request, dessen Kosten den Gewinn
auffraßen. R45 ändert die **Transformation**, nicht die Aufgabe.

---

## 1. Die sieben Antworten

| # | Frage | Antwort |
|---|---|---|
| 1 | Kann MCO eine Tabelle **deterministisch** aggregieren? | **JA** — reine Funktion, kein Modellaufruf, kein Zufall, keine Uhr; 180 / 365 exakt |
| 2 | Löst OMP die R44-Aufgabe **ohne** Restore? | **JA** — 2 Requests, **0** Restore-Aufrufe, Antwort allein aus dem Aggregat |
| 3 | Sind **beide** Arme korrekt? | **JA** — `services=180 errors=365` in beiden |
| 4 | Welche Byte-Ersparnis ist gemessen? | **5 753 B** am Werkzeugergebnis (96,1 %); **4 691 B** netto nach Schema-Last; **4 820 B** (17,6 %) über alle Requests. **Keine Token-Zahl** |
| 5 | Zusätzliche Requests? | **0** — 2 Requests in beiden Armen (der selektive Pfad brauchte 3) |
| 6 | Welche Grenzen bleiben? | siehe [Abschnitt 6](#6-die-grenzen) |
| 7 | GO/NO-GO für einen später getrennt freigegebenen Live-Lauf? | **GO mit Bedingungen** — siehe [Abschnitt 7](#7-go-no-go) |

---

## 2. Was die Aggregation ist — und was sie nicht ist

### 2.1 Der Unterschied zur Kompression

Die selektive Kompression ist eine **Auswahl**: sie zeigt einen Teil der
Zeilen und verweist auf den Rest. Die Aggregation ist eine **Ableitung**: sie
zeigt **keine** Zeile, sondern ein Ergebnis. Beide sind irreversibel, aber nur
die erste ist ein Ausschnitt.

| | Selektiv (R43) | Aggregat (R45) |
|---|---|---|
| Was das Modell sieht | 14 von 181 Zeilen + Referenz | 2 Zahlen + Kennzeichnung |
| Kann die R44-Aufgabe es beantworten? | **nein** | **ja** |
| Restore nötig? | **ja** (1 Aufruf, 1 Request) | **nein** |
| Store-Schreibung | **ja** | **nein** |
| Byte (R44) | 734 | **233** |

Das Aggregat trägt **keine** Referenz, weil es **nichts** weglässt, was es
ersetzen könnte: es ersetzt die Tabelle durch ihr Ergebnis. Deshalb schreibt
es nichts in den Store, und deshalb gibt es keinen Restore-Pfad, der zu ihm
führt.

### 2.2 Die zwei Zahlen — und warum genau zwei

Die R44-Aufgabe fragt nach **einer Anzahl** und **einer Summe**. Das Aggregat
trägt genau diese beiden:

```
[mco-aggregate v1]
Derived aggregate: computed by MCO from the listed rows. The individual rows and the original table are NOT included.
Records: 180
Sum(ERRORS): 365
Validation: complete
Transformation: deterministic, task-specific
```

**233 Byte.** Die Kennzeichnung ist Teil des Produkts, nicht Dekoration: der
erste Satz sagt, dass die Zeilen **fehlen**, und `Transformation` sagt, dass
eine Ableitung vorliegt. Ein Modell, das diese Zeichenkette für die Tabelle
hält, wird durch sie eines Besseren belehrt.

### 2.3 Wo die Absicht herkommt

Der **einzige** Ort, an dem die Aufgabe steht, ist der vom Host erfasste
Nutzerprompt (`before_agent_start`, `v1.prompt`). Ist er `null`, gibt es keinen
Auftrag und kein Aggregat — Code `MCO_AGGREGATE_BYPASS_NO_TASK`. Es gibt
**keinen** zweiten Weg, eine Absicht zu erraten: kein Dateiname, kein
Werkzeugname, keine Heuristik über den Dateiinhalt.

---

## 3. Die Erkennung — und wie sie scheitert

### 3.1 Erkennung ist Opt-in, Verweigerung ist die Voreinstellung

Ein Prompt wird nur gelesen, wenn er **beides** wörtlich enthält: eine
Zählphrase (`how many …`, `number of …`, `Anzahl der …`, `wie viele …`) und
eine Summenphrase (`total number of …`, `sum of …`, `Summe der …`,
`Gesamtzahl der …`). Alles andere ist kein Auftrag für dieses Produkt.

Die **Summe wird zuerst** gelesen, und ihre Spanne wird **maskiert**, bevor
die Anzahl gesucht wird. Sonst läse „the total number of ERRORS" sich auch als
„the number of ERRORS" — also als Anzahl **und** Summe derselben Größe.

### 3.2 Die zwölf Ausgänge

| Code | Bedeutung |
|---|---|
| `MCO_AGGREGATE_PUBLISH` | Aggregat gebaut und veröffentlicht |
| `BYPASS_NO_TASK` | Kein Prompt, keine Zählphrase oder keine Summenphrase |
| `BYPASS_AMBIGUOUS_TASK` | Zwei Summen, zwei Anzahlen, oder Anzahl = Summennomen |
| `BYPASS_TASK_NEEDS_ROWS` | Die Aufgabe braucht Zeilen, eine Rangfolge, eine Rate, einen Vergleich — oder eine **Gruppierung** („per", „nach …", „je …") |
| `BYPASS_EMPTY` | Leeres Ergebnis |
| `BYPASS_TOO_LARGE` | Über 2 MiB |
| `BYPASS_TOO_SMALL` | Unter dem selektiven Fenster |
| `BYPASS_PARSE_INCOMPLETE` | Krumme Zeile, leere Zeile im Block, keine Tabelle |
| `BYPASS_AMBIGUOUS_TABLE` | Doppelter Spaltenname, doppelter Zeilenschlüssel, unbekannte Spalte |
| `BYPASS_UNSUPPORTED_TYPES` | Dezimalzahl, Vorzeichen, Wort, Zelle außerhalb sicherer Ganzzahlen |
| `BYPASS_UNSAFE_TEXT` | Spaltenname, der wie ein Geheimnis aussieht oder nicht in die Kennung passt |
| `BYPASS_NO_ADVANTAGE` | Das Aggregat ist nicht mindestens 512 B **und** 25 % kleiner |

Die Asymmetrie ist Absicht: ein **falscher Bypass** kostet Bytes, ein
**falsches Aggregat** kostet die richtige Antwort. Jede Unklarheit endet im
Bypass.

### 3.3 Was geparst wird — und was nicht

Nur zwei Formen:

- **Leerraum-ausgerichtet** (`\t+` oder zwei oder mehr Leerzeichen) mit
  einheitlicher Feldzahl je Zeile;
- **Pipe-Tabelle** mit Pflicht-Trennzeile (`| --- |`).

**Nicht** geparst: CSV mit Anführungszeichen, JSON, Fließtext, Tabellen mit
eingebetteten Leerzeilen. Eine erkannte Tabelle ohne einheitliche Feldzahl ist
`BYPASS_PARSE_INCOMPLETE`, keine „beste Näherung".

### 3.4 Die Arithmetik

Nur ganze, nicht-negative Zahlen ohne Vorzeichen gehen in die Summe
(`/^\d+$/` **und** `Number.isSafeInteger`). Kein `parseFloat`, keine
Rundung, keine Lokalisierung. `1.5`, `-3`, `1e3`, `0x10` und die leere Zelle
sind `BYPASS_UNSUPPORTED_TYPES` — eine abgeschnittene Dezimalzahl wäre eine
**andere** Antwort, keine ungenauere.

---

## 4. Die Messung — echter nativer Host, Loopback-Mock

`node scripts/tk14-r45-offline-preflight.mjs --omp <omp.exe>` — **23 von 23
Prüfungen grün**, OMP 19.1.1, Windows. Kein Provider-Request: der einzige
Endpunkt ist ein Mock auf `127.0.0.1`. Der Mock ist das Modell — er antwortet
**aus dem, was er bekommen hat**, und ruft nie ein Restore.

### 4.1 Fall A — die R44-Aufgabe

| | MCO aus | Aggregat an |
|---|---|---|
| Werkzeugergebnis | 5 986 B | **233 B** |
| Requests | 2 | **2** |
| Werkzeugaufrufe | 1 | 1 |
| Restore-Aufrufe | 0 | **0** |
| `[mco-v1` veröffentlicht | 0 | 0 |
| `[mco-aggregate` veröffentlicht | 0 | **1** |
| Antwort | `services=180 errors=365` | `services=180 errors=365` |

Der Mock las seine Zahlen im zweiten Arm **ausschließlich** aus `Records:`
und `Sum(ERRORS):` (`from: 'aggregate'`); das Aggregat trägt keine
`svc-`-Zeile, aus der sich die 365 ableiten ließe.

### 4.2 Fall B — eine andere Tabelle

137 Zeilen, andere Werte, Erwartung **im Preflight gerechnet** (nicht
eingetragen): 370. Antwort: `services=137 errors=370`. Eine fest verdrahtete
Zahl würde eine falsche Summe nicht bemerken; eine gerechnete schon.

### 4.3 Fall C — fünf Verweigerungen

| Fall | Ergebnis | `[mco-aggregate` |
|---|---|---|
| Kein Tabellenergebnis (Prosa) | 69 → 69 B unverändert | **nein** |
| Ungültige Zelle (`n/a`) | Bypass; der selektive Pfad greift | **nein** |
| Zeilenbezogene Aufgabe | Bypass; der selektive Pfad greift | **nein** |
| Gruppierte Aufgabe (`per service type`) | Bypass; der selektive Pfad greift | **nein** |
| Keine erkennbare Aufgabe | Bypass; der selektive Pfad greift | **nein** |

Das Nicht-Tabellen-Ergebnis ist **byte-identisch** durchgereicht — unter dem
selektiven Fenster greift auch der Frame nicht.

### 4.4 Die Byte-Rechnung — getrennt nach Größe

| Größe | Wert | Was sie ist |
|---|---|---|
| Werkzeugergebnis | 5 986 → **233 B** | die einmalige Transformation |
| Ersparnis am Ergebnis | **5 753 B** (96,1 %) | die Zahl, die eine Byte-Betrachtung des Ergebnisses meint |
| Restore-Schema am Draht | **531 B** je Request × 2 | Preis der Architektur, **unverändert** gegenüber R43 |
| **Netto nach Schema** | **4 691 B** | Ersparnis minus Schema-Last |
| Übertragene Requests | 27 360 → **22 540 B** | inkl. Systemprompt, Werkzeugschemata, Konversation |
| **Übertragene Ersparnis** | **4 820 B** (17,6 %) | die Größe, die ein Budget tatsächlich bezahlt |

**Token sind nicht gemessen.** Der Mock meldet eine feste `usage`; es gab
keinen Provider-Request, also gibt es keine Eingabe-/Ausgabetoken-Zahlen. Alle
Zahlen oben sind **Bytes**. Eine Byte-Token-Relation wird **nicht** behauptet.

### 4.5 Der Vergleich mit dem selektiven Pfad

Derselbe Host, dieselbe Aufgabe, derselbe Mock
(`scripts/tk14-r44-offline-preflight.mjs`, beide Arme grün):

| | Selektiv (R44-Arm B) | Aggregat (R45) |
|---|---|---|
| Werkzeugergebnis | 734 B | **233 B** |
| Requests | **3** | **2** |
| Restore-Aufrufe | **1** | **0** |
| Restore-Lieferung | 5 986 B erneut übertragen | entfällt |
| Beantwortbar aus dem Ergebnis | **nein** | **ja** |

Der Restore war im selektiven Arm **notwendig**, nicht dekorativ: der
Ausschnitt trägt keine der beiden Zahlen. Genau dieser Turn entfällt.

---

## 5. Was geändert wurde

### 5.1 Neu

| Datei | Inhalt |
|---|---|
| `packages/mco-adapter-omp/src/tk14-task-aggregate.js` | `parseTaskIntent`, `parseTable`, `buildTaskAggregate`; die zwölf Codes; die reine Entscheidung |
| `packages/mco-adapter-omp/test/tk14-r45-task-aggregate.test.mjs` | 36 Tests, alle grün |
| `scripts/tk14-r45-offline-preflight.mjs` | Fall A / B / C über den echten nativen Host; 23 Prüfungen |

### 5.2 Geändert

| Datei | Änderung |
|---|---|
| `packages/mco-adapter-omp/src/tk14-local-beta-entry.js` | `resolveAggregatePolicy`; Zweig in `handleToolResult` **vor** `v1.publish`; `[mco-aggregate` in `supportedSummaries`; `aggregateCounters` |
| `packages/mco-config/src/index.js` | `v1.aggregate` im Default, im Schema, in `ENV_KEYS` und in der Validierung |
| `packages/mco-config/test/config.test.mjs` | Vier Form-Assertions um `aggregate` ergänzt |
| `test/tk14-r35-local-beta.test.mjs` | R35/1-Form-Assertion um `aggregate` ergänzt |

### 5.3 Der Konfigurationsschlüssel

Die Aggregation ist **aus**, bis ein Nutzer sie einschaltet:

```jsonc
{ "v1": { "enabled": true, "mode": "local-beta", "aggregate": { "enabled": true } } }
```

oder `MCO_V1_AGGREGATE_ENABLED=true`. Der Block ist **geschlossen**: genau ein
Schlüssel, `enabled: boolean`. Alles andere ist ein Validierungsfehler. Der
Schalter sagt nur „dieser Lauf darf es versuchen" — er lockert **keine**
einzige der zwölf Verweigerungen.

### 5.4 Was **nicht** angefasst wurde

`packages/mco-adapter-omp/src/tk14-mco-v1.js` ist in `R31_CODE` und in
`UNTOUCHED_BY_R35` eingefroren; ein Import prüft das per Digest. Der Zweig
sitzt deshalb in `tk14-local-beta-entry.js`, **vor** `v1.publish` — die
Aggregation betritt den Referenz-/Restore-Pfad nie.

---

## 6. Die Grenzen

1. **Die Absicht muss wörtlich im Prompt stehen.** Die Erkennung liest
   Muster, keine Bedeutung: eine Aufgabe, deren Zahl in einer Formulierung
   verlangt wird, die in 3.1 nicht steht, endet im Bypass. Das ist die
   Voreinstellung, nicht der Fehlerfall.
2. **Eine Spalte, eine Summe.** Zwei Summen oder zwei Anzahlen sind
   `BYPASS_AMBIGUOUS_TASK`. Eine **Gruppierung** („per service type",
   „nach Dienstart", „je Dienst") ist `BYPASS_TASK_NEEDS_ROWS`: sie verlangt
   eine Zahl **je Gruppe**, und das Aggregat trägt genau eine Zahl für die
   ganze Tabelle.
3. **Nur ganze Zahlen.** Ein Feld mit Dezimalwerten (etwa `ERROR_RATE`) kann
   nicht summiert werden; eine Tabelle, deren einzige Summenspalte dezimal
   ist, wird umgangen.
4. **Nur zwei Tabellenformen.** CSV mit Quoting, JSON und Fließtext werden
   nicht geparst.
5. **Die Anzahl ist die Zahl der Zeilen**, nicht die Summe einer Zählspalte.
   Eine Tabelle, die 180 Zeilen für 12 Dienste trägt, würde als „180" gezählt.
   Das ist die einzige Stelle, an der die Aggregation eine Annahme über die
   Daten macht — sie ist im Aggregat als `Records` benannt, nicht als
   „Dienste".
6. **Das Restore-Schema bleibt am Draht.** 531 B je Request, unabhängig davon,
   ob die Aufgabe es braucht. Die Aggregation beseitigt den Restore-**Aufruf**,
   nicht die Werkzeugregistrierung.
7. **Sprachliche Abdeckung ist begrenzt.** Erkannt werden die englischen und
   deutschen Formen aus 3.1. Andere Sprachen enden im Bypass — sicher, aber
   ohne Wirkung.
8. **Keine Token-Aussage.** Ohne echten Provider-Request gibt es keine
   Token-Zahlen; die Byte-Zahlen sind die einzige belegte Größe.

---

## 7. GO/NO-GO

**GO — für einen kleinen, getrennt freigegebenen Live-Lauf**, mit Bedingungen:

1. **Ein** Provider, **eine** Aufgabe, **zwei** Arme, **derselbe** Prompt und
   **dieselben** Bytes — der Unterschied ist ausschließlich die
   MCO-Konfiguration.
2. Das Budget wird aus den **beobachteten** Request-Zahlen abgeleitet: **2**
   Requests je Arm, plus ein Antwort-Turn Reserve.
3. Erfolg ist **nicht** die Token-Differenz allein, sondern
   `solved && bytesDown`: beide Arme müssen `180` und `365` liefern.
4. Der Lauf muss die Aggregation **aus** und **an** fahren; ohne den
   Aus-Arm ist die Byte-Ersparnis keine Messung, sondern eine Behauptung.
5. Bei Abweichung gilt `NO-GO` ohne Nachbesserung im selben Lauf.

**NO-GO** ist die Aggregation für alles, was nicht in Abschnitt 6 steht:
Aufgaben mit Zeilenbezug, Dezimalwerten, Gruppierungen oder ohne wörtliche
Summenphrase.

---

## 8. Der Teststand

### 8.1 Gezielt

| Testdatei | Ergebnis |
|---|---|
| `packages/mco-adapter-omp/test/tk14-r45-task-aggregate.test.mjs` | **36 / 36** |
| `packages/mco-adapter-omp/test/*.mjs` + `packages/mco-config/test/*.mjs` + `test/tk14-r35-local-beta.test.mjs` | **887 / 887** |

### 8.2 Echter nativer Host

| Lauf | Requests | Restores | Bytes | Aggregat | Antwort |
|---|---|---|---|---|---|
| A/off | 2 | 0 | 5 986 → 5 986 | nein | `services=180 errors=365` |
| A/aggregate | 2 | 0 | 5 986 → **233** | **ja** | `services=180 errors=365` |
| B/aggregate | 2 | 0 | 4 567 → 233 | ja | `services=137 errors=370` |
| C/not-a-table | 2 | 0 | 69 → 69 | nein | — |
| C/invalid-cell | 2 | 0 | 4 666 → 492 (selektiv) | nein | — |
| C/row-level-task | 2 | 0 | 5 986 → 734 (selektiv) | nein | — |
| C/no-task | 2 | 0 | 5 986 → 734 (selektiv) | nein | — |
| C/grouped-task | 2 | 0 | 5 986 → 734 (selektiv) | nein | — |

Der produktive Store blieb in **jedem** Lauf unberührt; der Beta-Store war in
jedem Lauf der deklarierte, nie der produktive.

### 8.3 Die volle Suite

Die volle Suite (`node --test`, 2 379 Tests) steht auf **2 321 grün / 58
rot**. Die 58 roten Tests zerfallen in drei Klassen, von denen **keine**
von R45 stammt:

1. **42 aus der bekannten Baseline** (R43): verbrauchte R39-/R40-Pins,
   R38-Digests, A5-Referenz-Drift, `tk14-r35-beta-freeze` und
   `tk14-r36-tool-calling` werfen bereits beim Import.
2. **16 R44-Tests aus der verbrauchten R44-v1-Freigabe**: das Artefakt
   `artifacts/tk14-r44/release-pin.json` (`pinnedAt: 2026-11-23T09:49:23`,
   **`authority: e3-human`**, `releaseId: R44-v1`) ist die Pin des heute
   ausgeführten und damit **verbrauchten** Live-Laufs; es liegt in der
   Arbeitskopie, ist aber nicht gitverfolgt (`/artifacts/` ist ignoriert).
   R45 hat es **nicht** angefasst. Seine Existenz macht R44/3
   (Auslieferungszustand ohne Pin) rot, und weil jeder Test-Ersatzpin einen
   anderen Digest trägt als die kanonische Artefaktdatei, verweigern
   R44/2 bis R44/14, R44/17 und R44/18 fail-closed
   (`MCO_R44_LIVE_RELEASE_DIGEST_MISMATCH`). Das ist das **vorgesehene**
   Verhalten der R44-Gates: ein Ersatzartefakt mit anderem Digest wird nicht
   ausgeführt.
3. **Kein einziger** roter Test berührt die R45-Dateien:
   `tk14-task-aggregate.js`, der R45-Test, der R45-Preflight und die vier
   R45-Standard-Formen in `config.test.mjs` sind alle grün.

Die R35-Form-Assertion wurde mitgeführt statt gebrochen; die R44-/R35-Pins
wurden **nicht** angefasst.
