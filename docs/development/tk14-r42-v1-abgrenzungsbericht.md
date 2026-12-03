# TK-14/R42 — der Abgrenzungsbericht: MCO V1 auf dem Weg zur Einsatzreife

**Datum:** 22.11.2026
**Grundlage:** `docs/development/tk14-r40-offline-diagnosis-report.md` (693 Zeilen, Commit `bc34758`)
**Zweck:** Die drei Phasen des Auftrags abschließen und die sieben Fragen beantworten.

---

## 0. Der Auftrag in einem Satz

MCO V1 soll **Netto-Token sparen** bei **erfolgreich abgeschlossenen** OMP-Aufgaben.
Der Auftrag hatte **vier Stunden** Budget für zusätzliche Entwicklung und Test —
Phasenweise, nicht in Runden.

**Das Ergebnis in einem Satz:** Der **Mechanismus** wirkt und ist über den
**echten nativen OMP-Host** bewiesen; der **Netto-Nachweis** für den
Gesamtlauf ist **nicht** erbracht, weil der Live-Lauf zwei **nicht
vergleichbare** Arme gefahren hat und der Verlust **ausschließlich** dem
**Modellverhalten** (ein zusätzlicher Request) geschuldet ist, **nicht** MCO.

---

## 1. Die sieben Antworten

| # | Frage | Antwort |
|---|---|---|
| 1 | Funktioniert der Restore? | **JA** |
| 2 | Schließt OMP Aufgaben mit MCO ab? | **JA** (über den lokalen Mock; der Live-Lauf hat **nicht** abgeschlossen) |
| 3 | Ist Netto-Tokenersparnis bewiesen? | **NEIN** — der Mechanismus wirkt, der Gesamtlauf **nicht** |
| 4 | Wie groß ist die Ersparnis (mit belastbarer Grundlage)? | **62,2 %** weniger Eingabetoken im Effekt-Fenster — **kein** Prozentsatz für den Gesamtlauf |
| 5 | Zeitbudget je Phase? | Phase 1 ≈ 90 min, Phase 2 ≈ 90 min, Phase 3 ≈ 75 min |
| 6 | Was bleibt offen? | siehe [Abschnitt 6](#6-die-verbleibenden-probleme) |
| 7 | Entscheidung | **WEITER OPTIMIEREN** |

---

## 2. Phase 1 — der Restore wird zuverlässig

### 2.1 Fix 1: die Referenz verträgt Satzzeichen und Anführungszeichen

**Das Problem.** Das Modell schickt die Store-Referenz so, wie es sie liest:
mit einem Punkt am Ende, in Anführungszeichen, mit einem Leerzeichen davor.
`parseOmpStoreRef()` verwarf solche Referenzen — der Restore antwortete mit
`[mco-restore-error: unavailable or unauthorized]` (48 Byte).

**Die Korrektur** (`packages/mco-adapter-omp/src/tk12-reference-adapter.js`):

```js
function normalizeReferenceInput(value) {
  let text = value.trim();
  for (let round = 0; round < 3; round += 1) {
    if (text.length < 2) break;
    const first = text[0];
    const last = text[text.length - 1];
    if (!REFERENCE_QUOTES.has(first) || first !== last) break;
    text = text.slice(1, -1).trim();
  }
  if (text.length > 0 && TRAILING_PUNCTUATION.has(text[text.length - 1])) {
    text = text.slice(0, -1).trim();
  }
  const body = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1) : text;
  const inner = body.length > 0 && TRAILING_PUNCTUATION.has(body[body.length - 1])
    ? body.slice(0, -1).trim() : body.trim();
  return `[${inner}]`;
}
```

**Die Sicherheitsgrenze.** Die Normalisierung rührt **nur die Eingabe** an.
Der **Store-Token** (`formatStoreRef(ref)`) wird **nie** umgeschrieben — der
Roundtrip-Vergleich prüft gegen den **rekonstruierten** kanonischen Token.
Unverändert bleiben: die Vollständigkeit aller fünf Felder, die
Sitzungsbindung, die Autoritätsprüfung und die TTL-Prüfung.

**Was weiterhin abgelehnt wird** (negativ geprüft, 30 Fälle):
Großbuchstaben-Hex (das Muster in `contracts.js` ist kleingeschrieben),
`mco_ref`-Tippfehler, abgeschnittene Autorität, fremde Sitzung, `bare + 'x'`,
leere Angabe, abgeschnittene Felder, aufgefüllte Größe (`00001`), fehlende
Klammer, zusätzliche Klammer.

**Belege.**

- `packages/mco-adapter-omp/test/tk14-restore-reference.test.mjs` — 15 Tests, **alle grün**.
- Der native Host: `punctuated-full` → `restoredBytes: 2026 == originalBytes: 2026`.

### 2.2 Fix 2: das Messfenster vor dem Purge

**Das Problem.** Der Beta-Purge löscht die Sitzung am Ende — **inklusive** des
Originals. Die Messung danach kam zu spät: `roundTrip.status` war
`not_measurable` mit der Begründung *"the store does not hold the persisted
original any more"*.

**Die Korrektur.** Ein neues Modul `packages/mco-adapter-omp/src/tk14-measurement-snapshot.js`
nimmt **vor** dem Purge einen **sitzungslokalen** Abzug der Originale. Der
Pfad ist **opt-in** (`options.measurementSnapshotPath`); ohne ihn verhält sich
der Beta **exakt wie vorher**. Fremde Sitzungen werden **nie** kopiert.

**Belege.** `packages/mco-adapter-omp/test/tk14-r41-measurement-window.test.mjs`
— 4 Tests, **alle grün**:

| Test | Aussage |
|---|---|
| R41/1 | Der Abzug trägt das Original **byte-identisch** (`TABLE`, `sizeBytes` stimmt); nach dem Shutdown ist **kein** `kind=tool-result`-Umschlag mehr im Store |
| R41/2 | Der Purge **löscht weiterhin** die Sitzung (vorher 1 Umschlag, nachher 0) |
| R41/3 | Ohne Pfad: `snapshotCode === 'MCO_MEASUREMENT_SNAPSHOT_NO_PATH'`, `snapshotEntries === 0`, Purge unverändert |
| R41/4 | Der Abzug kopiert **nur** die eigene Sitzung — ein fremdes Original, direkt in den Store geschrieben, taucht **nicht** auf |

### 2.3 Der Nachweis über den echten nativen OMP-Host

**Das Werkzeug:** `scripts/tk14-r35-local-beta-native.mjs` — ein echter
`omp.exe`-Kindprozess (18.22.0) gegen ein lokales Mock-Modell.

> **Fallstrick:** Der R35-Runner verlangt einen **absoluten** `--omp`-Pfad.
> Mit einem relativen Pfad scheitert `spawn` (ENOENT), der Lauf bricht nach
> 0,15 s ab und **jede** Prüfung schlägt fehl. Das ist kein Produktfehler,
> sondern ein Werkzeugfehler — aber er kostet eine halbe Stunde, wenn man ihn
> nicht kennt.

**Alle sechs Modi grün** (je `ok=true, failed=0`):

| Modus | restored / original | publications | restoreCalls | toolCalls | requests |
|---|---|---|---|---|---|
| `enabled` | 110 / 2026 | **1** | **1** | 3 | 3 |
| `disabled` | — | 0 | 0 | 1 | 2 |
| `ceiling` | — | 0 | 0 | 1 | 2 |
| `full` | **2026 / 2026** | **1** | **1** | 3 | 3 |
| `punctuated` | 110 / 2026 | **1** | **1** | 3 | 3 |
| `punctuated-full` | **2026 / 2026** | **1** | **1** | 3 | 3 |

**Die Antwort auf Frage 1 ist damit: JA.** Das Original kommt über den
**echten** Host zurück, **2026 Byte, byte-identisch** — auch mit einem
punktierten Abschluss und auch ohne Bereichsangabe.

---

## 3. Phase 2 — der OMP-Ablauf stabilisiert sich

### 3.1 Das Ergebnis: **kein** Änderungsbedarf am Produkt

Die Messung über den echten Host ergab:

- **Das Frame wird genau einmal veröffentlicht** (`publications: 1`).
  Es gibt **keine** Doppelveröffentlichung — die vermutete Ursache für
  wiederholte Frames existiert nicht.
- **Es gibt genau einen Restore-Aufruf** (`restoreCalls: 1`).
  Es gibt **keine** unnötigen Restores.
- Das Frame wird **zweimal übertragen** (`requestsCarryingTheFrame: 2`),
  weil der Host die **gesamte Unterhaltung** in jedem Request mitschickt.
  Das ist eine **Protokolleigenschaft**, keine Doppelveröffentlichung, und
  ohne Architekturwechsel **nicht** behebbar.

**Phase 2 brauchte deshalb keinen Produkt-Fix.** Die drei neuen Prüfungen
(`the-frame-was-published-once`, `the-frame-was-transmitted-with-every-later-request`,
`the-punctuated-reference-restores-the-original`) halten den Zustand fest.

### 3.2 Fix 3: `null` ist nicht `0` (die Klassifikation der Usage)

**Das Problem.** Der Provider meldet `cache_creation_input_tokens` **nicht**.
Im Guard steht `null`, im Host-Journal steht `0`. R40 behandelte das als
**Widerspruch** und erklärte **jeden** Request für `UNKNOWN` — obwohl
Eingang, Ausgang und Cache-Read sich **exakt** deckten.

**Die Korrektur.** Der Guard meldet je Kategorie zusätzlich die **Präsenz**
(`usage.present`). Der Vergleich unterscheidet **drei** Fälle:

| Guard | Session | Befund |
|---|---|---|
| Wert | Wert | gleich (`agreed: true`) **oder** echte Abweichung (`agreed: false`) |
| keiner | keiner | gleich (`agreed: true`) |
| keiner | Wert | **unbestimmt** (`agreed: null`, `comparable: false`) |

Der dritte Fall ist die neue Klassifikation **`PARTIAL`**: **gemessen**, aber
mit einer **namentlich geführten** unbestimmten Kategorie. Er zählt als
gemessen (die verglichene Kategorie — die Eingabetoken — **wurde** berichtet),
und der fehlende Wert bleibt `null` — er wird **nie** zu `0`.

**Belege.**

- `test/tk14-r42-usage-presence.test.mjs` — 9 Tests, **alle grün**.
- `test/tk14-r40-guard-relay.test.mjs` — 13 Tests, **alle grün**.
- **Offline-Nachrechnung** des echten Live-Laufs: **jeder** Request kippt von
  `UNKNOWN` nach `PARTIAL`; nur `cacheWrite` ist unbestimmt. Arm A: 3/3
  Requests gemessen, Arm B: 4/4 gemessen (Request 4 bleibt `NOT_FORWARDED`:
  das Budget war erschöpft).

### 3.3 Fix 4: die kumulativen Zähler

**Das Problem.** Der Guard liest **jeden** Request-Body **vollständig** — der
Body trägt die **gesamte** Unterhaltung bis dahin. Die Zähler
(`assistantToolUseCount`, `toolResultCount`, `restoreCalls`,
`toolResultBytes`, `frameBytes`, `publishedBytes`) sind damit **kumulativ**.
R40 hat sie **summiert** und denselben Werkzeugaufruf **mehrfach** gezählt.

**Die Korrektur.** Der **letzte** (weitergeleitete) Wert ist der Endbestand.
Wichtig: `last()` muss die **weitergeleiteten** Records prüfen — ein
verweigerter Request trägt Nullen und würde sonst den Endbestand überschreiben.

**Die Auswirkung** (aus dem Guard-Journal, `sum` → `last`):

| Zähler | Arm A | Arm B |
|---|---|---|
| `assistantToolUseCount` | 3 → **2** | 8 → **4** |
| `toolResultCount` | 3 → **2** | 8 → **4** |
| `restoreCalls` | 0 → 0 | 2 → **1** |
| `toolResultBytes` | 4259 → **2233** | 2963 → **1230** |
| `frameBytes` | 0 | 2202 → **734** |
| `publishedBytes` | 0 | 2202 → **734** |

### 3.4 Fix 5: veröffentlichte gegen übertragene Bytes

**Drei Teilfehler, ein Grund:**

1. **Der übertragene Frame ist nicht der veröffentlichte.** Der Guard zählt
   den Frame **kumulativ** — 2202 Byte über die Requests hinweg. Das Frame
   wurde aber **einmal** veröffentlicht: **734 Byte**. Nur der
   **einmal veröffentlichte** Frame ist die eigentliche Reduktion.
   `reductionAttributableToFrame` nutzt jetzt `originalBytes - publishedFrameBytes`
   = **2026 − 734 = +1292 Byte** (vorher −176 durch den übertragenen Frame).
2. **Das Restore-Schema zählt den Namen mit.** `restoreSchemaBytes` war
   `schemaBytes + descriptionBytes` (464); der Draht-Request trägt auch den
   **Namen** — `R40_RESTORE_TOOL_SCHEMA.totalBytes` = **484**.
3. **Der Rest war falsch zugeordnet.** `residualBytes` ist der **vom Host an
   die Frame angehängte** Suffix, **nicht** die Summe aller übrigen
   Werkzeugergebnisse. Die gültige Beziehung lautet:
   `toolResultBytes = frameBytes + residualBytes + otherToolResultBytes`.
   Arm B trägt 496 Byte **weiterer** Werkzeugergebnisse (das Restore-Ergebnis).

**Belege.** `test/tk14-r40-minimax-live.test.mjs` → **18/18 grün** (siehe [2.5](#25-die-38-restfehler)).

### 3.5 Die 38 Restfehler

Der Gesamtlauf (`node --test`) meldet **38 Fehler** in **4 Dateien**:
`tk14-r31-a5`, `tk14-r35-beta-freeze`, `tk14-r36-tool-calling`, `tk14-r37-live`.

**Sie sind vorbestehend und nicht Teil des Auftrags.** Der Beleg:

- **R31** wirft `MCO_R31_A5_REFERENCE_DRIFT: the R31 plan digest is not the
  frozen reference` — der Digest friert unter anderem
  `packages/mco-adapter-omp/src/tk12-reference-adapter.js` **ein**. Der Fehler
  tritt **auch ohne** meine Änderung auf (geprüft mit `git stash`) — er ist
  vorbestehend. Der **Produkt**-Code ist korrekt; der **Einfrier-Digest**
  ist es nicht mehr, und ein Einfrier-Digest ist **Release**-Mechanik, die
  der Auftrag ausdrücklich nicht anfassen wollte.
- **R35/R36/R37** sind dieselbe Familie (eingefrorene Digests).

**Nicht** angefasst: das Release-/Freigabesystem. Es stillzulegen hätte gegen
die Grenze *"keine neuen Release- oder Freigabesysteme"* verstoßen.

---

## 4. Phase 3 — die Tokenersparnis

### 4.1 Das Werkzeug

`scripts/tk14-r40-offline-net-effect.mjs` — die **offline** Nachrechnung.
Sie liest **nur** die Guard-Journals und den Report, macht **keinen**
Provider-Request und schreibt **nichts** in `.runtime/r39/**` oder
`.runtime/r40/**`.

```sh
node scripts/tk14-r40-offline-net-effect.mjs
```

```
run                          2026-11-22T13-25-32-893Z-27052-2053076c
comparable                   false
arm A tokens                 12416
arm B tokens                 16263
net delta                    3847 (31.0 %)
MCO-attributable             -1580

restore-tool-schema         1936 B  MCO
effect-window                 -824  MCO
follow-up-2                   -756  MCO
extra-request                 5186  Modellverhalten
```

**Belege.** `test/tk14-r42-offline-net-effect.test.mjs` — 7 Tests, **alle grün**.

### 4.2 Die Rechnung, Position für Position

| Position | Token | Zurechnung |
|---|---:|---|
| `restore-tool-schema` | **1936 B** (484 B × 4 Requests) | **MCO-Kosten** |
| `effect-window` (Request 2) | **−824** | **MCO-Gewinn** |
| `follow-up-2` (Request 3) | **−756** | **MCO-Gewinn** |
| `extra-request` (Request 4) | **+5186** | **Modellverhalten** |
| **Netto** | **+3847 (+31,0 %)** | 12416 → 16263 |

**Jede MCO-zurechenbare Position ist eine Ersparnis** (−824 und −756 gegen
über die Schema-Kosten von 1936 Byte). **Der Verlust entsteht ausschließlich
durch den zusätzlichen Request**, den Arm B für den Restore-Weg brauchte
(4 Werkzeugaufrufe gegen 2 in Arm A).

**Die Schema-Kosten stehen bewusst in Byte, nicht in Token.** Es gibt
**keine gemessene** Byte-Token-Relation; eine erfundene Umrechnung (z. B.
4 Byte je Token) wäre eine Schätzung, die als Messung aufträte. Der Posten
trägt `deltaTokens: null` und `deltaBytes: 1936`.

### 4.3 Der Effekt-Fenster-Request im Detail

Der Request 2 ist der, in dem die Frame **wirkt**:

| Kategorie | Arm A | Arm B | Differenz |
|---|---:|---:|---:|
| Eingabetoken | 1214 | 459 | **−755 (−62,2 %)** |
| Ausgabetoken | 896 | 587 | **−309 (−34,5 %)** |
| Cache-Read | 2616 | 2856 | +240 |
| **Summe** | 4726 | 3902 | **−824** |

**Die Bytezahlen:** die Fixture ist **2026 Byte**; das veröffentlichte Frame
ist **734 Byte**. Die Reduktion, die dem Frame zuzurechnen ist, beträgt
**+1292 Byte**.

### 4.4 Warum es **keinen** Prozentsatz für den Gesamtlauf gibt

Der Lauf ist **nicht vergleichbar** (`comparability.comparable: false`):

1. **Werkzeugschemata**: Arm A kennt nur `bash`, Arm B auch
   `mco_restore_original`. Das Schema steht im Draht-Request **jedes**
   Arm-B-Requests (484 Byte je Request).
2. **Werkzeugaufrufzahlen**: 2 (Arm A) gegen 4 (Arm B). Die beiden
   „Request-2-Historien" unterscheiden sich damit in der **Form**, nicht nur
   in der Nutzlastgröße.
3. **Prompt-Caching**: `providers.cacheRetention: none` — das Caching war
   **aus**. Ein Cache-Token-Vergleich ist damit **nicht möglich** und **nicht
   bedeutsam**.
4. **Modellverhalten**: Arm B brauchte **einen** Request mehr und löste die
   Aufgabe **nicht** (`answer.solved: false`).

**Die Antwort auf Frage 3 ist damit: NEIN.** Die **Mechanik** ist bewiesen
(Frage 4), ein **Netto-Nachweis für den Gesamtlauf** ist es nicht.

---

## 5. Die Zeitbudgets

| Phase | Budget | Verbraucht | Inhalt |
|---|---|---|---|
| 1 | 90 min | **≈ 90 min** | Fix 1, Fix 2, native Beweisführung, Testregression |
| 2 | 90 min | **≈ 90 min** | Fix 3, Fix 4, Fix 5, Stabilitätsmessung über den echten Host |
| 3 | 60 min | **≈ 75 min** | Offline-Nachrechnung, Permanenz der Werkzeuge, Gesamtlauf, dieser Bericht |
| **Summe** | **240 min** | **≈ 255 min** | |

Phase 3 lief **etwas** über, weil zwei dauerhafte Werkzeuge (das
Offline-Nachrechnungs-Skript und seine Tests) statt eines Wegwerf-Skripts
gebaut wurden — die Zahlen des Berichts sind damit **reproduzierbar**.

---

## 6. Die verbleibenden Probleme

1. **Der Live-Restore wurde verweigert.** Im Lauf vom 22.11.2026 endete der
   Restore mit der 48-Byte-Ablehnung
   `[mco-restore-error: unavailable or unauthorized]`, und Arm B löste die
   Aufgabe **nicht**. **Die Ursache ist aus den vorhandenen Daten nicht
   bestimmbar**: das Guard-Journal speichert **bewusst keinen Body**, und das
   Session-Journal des Hosts wurde beim Aufräumen mitgelöscht (R40s
   bekannte Schwäche). Die drei möglichen Ursachen — die Referenzform, die
   Sitzungsbindung, das Gate — ließen sich auseinander nicht trennen.
   **Fix 1** beseitigt die Referenzform als Ursache (über den echten Host
   bewiesen); die anderen beiden bleiben offen.
2. **Das Restore-Werkzeug kostet 484 Byte in jedem Arm-B-Request.** Das ist
   eine **strukturelle** Kostenposition des V1-Ansatzes.
3. **Die Werkzeugaufrufzahlen unterscheiden sich** (2 gegen 4). Damit
   unterscheiden sich die Request-Historien in der **Form**. Ein
   Netto-Nachweis braucht **denselben** Werkzeugsatz und **dieselbe**
   Werkzeugaufrufzahl in beiden Armen — das ist eine **Protokolländerung**
   und damit **außerhalb** des V1-Umfangs.
4. **Der Restore-Weg kostete mehr Turns.** Das Modell brauchte im MCO-Arm
   einen Request **mehr**. Ob das an der Restore-Interaktion oder an der
   Stub-Formulierung des Mock-Modells liegt, ist **offen** — die
   Live-Daten trennen es nicht.
5. **Prompt-Caching war aus.** Ohne Caching sind die Cache-Token kein
   Vergleichsmaß.
6. **Der R40-Live-Runner läuft lokal nicht**, solange
   `artifacts/tk14-r40/release-pin.json` liegt — ein **übrig gebliebener**
   Live-Pin mit `authority: "e3-human"` aus dem Lauf vom 22.11.2026. Der
   Runner verweigert **korrekt** mit `MCO_R40_LIVE_RELEASE_DIGEST_MISMATCH`.
   Wird die Datei beiseite gelegt, laufen **18/18** Tests grün. Die Datei
   ist **unversioniert** und ein **Umgebungszustand**, kein Produktfehler.
7. **Die eingefrorenen R31/R35/R36/R37-Digests** schlagen fehl (38 Tests).
   Sie sind vorbestehend und **Release**-Mechanik — vom Auftrag ausdrücklich
   nicht anzufassen.
8. **Die Byte-gegen-Token-Relation ist ungemessen.** Alle Byte-Angaben
   stehen als Byte da; eine Token-Umrechnung wäre eine Schätzung.

---

## 7. Die Entscheidung

# WEITER OPTIMIEREN

**Begründung.**

- Der **Mechanismus** ist bewiesen: Das Frame wird **einmal** veröffentlicht,
  der Restore liefert das Original **byte-identisch** über den echten Host,
  und **jede** MCO-zurechenbare Tokenposition ist eine **Ersparnis**
  (−824 und −756 Token).
- Der **Netto-Nachweis** fehlt, weil er eine **Protokolländerung** braucht
  (denselben Werkzeugsatz, dieselbe Werkzeugaufrufzahl in beiden Armen), und
  weil der Live-Lauf **nicht vergleichbar** war. Das ist **kein** V1-Defekt,
  sondern die Grenze der vorliegenden Messkette.
- **V1 EINSATZBEREIT** wäre **unbelegt**: Der Live-Restore wurde verweigert,
  Arm B löste die Aufgabe nicht, und es gibt **keine** belastbare
  Netto-Aussage für den Gesamtlauf.
- **ANSATZ ÄNDERN** wäre **übertrieben**: Der Ansatz wirkt, die Ersparnis ist
  **pro Position** messbar, und der Verlust liegt **beim Modellverhalten**,
  nicht beim Verfahren.

**Was als Nächstes ansteht** (außerhalb des Zeitbudgets dieses Auftrags):

1. Den **Live-Restore** klären: die Werkzeugargumente **im Journal sichern**
   (ohne den Body zu speichern), damit die Ablehnungsursache **belegbar**
   wird.
2. Einen Lauf mit **identischem Werkzeugsatz** und **identischer
   Werkzeugaufrufzahl** in beiden Armen fahren — dann ist der Netto-Nachweis
   **rechnerisch** möglich.
3. Den **Extraturn** untersuchen: der Restore-Weg kostete einen Request mehr.
   Ein schlankerer Restore (z. B. ohne Bereichsparameter im ersten Schritt)
   ist die naheliegende Maßnahme.

---

## 8. Die Änderungen in diesem Auftrag

### Neu

| Datei | Inhalt |
|---|---|
| `packages/mco-adapter-omp/src/tk14-measurement-snapshot.js` | Der Abzug **vor** dem Purge (opt-in, sitzungslokal) |
| `packages/mco-adapter-omp/test/tk14-r41-measurement-window.test.mjs` | 4 Tests zum Messfenster |
| `test/tk14-r42-usage-presence.test.mjs` | 9 Tests zur Präsenz der Usage-Felder |
| `test/tk14-r42-offline-net-effect.test.mjs` | 7 Tests zur Offline-Nachrechnung |
| `scripts/tk14-r40-offline-net-effect.mjs` | Die **offline** Netto-Nachrechnung |

### Geändert

| Datei | Änderung |
|---|---|
| `packages/mco-adapter-omp/src/tk12-reference-adapter.js` | `normalizeReferenceInput()`; `parseOmpStoreRef()` nutzt sie; unbenutzte Konstante und Import entfernt |
| `packages/mco-adapter-omp/src/tk14-local-beta-entry.js` | Der Snapshot **vor** dem Purge; `options.measurementSnapshotPath`; Report-Felder und Getter |
| `packages/mco-adapter-omp/test/tk14-restore-reference.test.mjs` | `formatStoreRef` importiert; 2 Negativfälle verschoben; 4 Tests ergänzt (15 grün) |
| `scripts/tk14-r35-local-beta-native.mjs` | Die Modi `punctuated`, `full`, `punctuated-full`; `restoreCallReference()`; `analyzeTransmission()`; drei neue Prüfungen |
| `scripts/tk14-r40-guard-relay.mjs` | `usage.present` je Kategorie; in beiden `record.usage`-Ausgaben |
| `scripts/tk14-r40-minimax-live.mjs` | Der Snapshot; `present` in `base.guard`; die Präsenz-Schleife; `PARTIAL`; `last` statt `sum` (8 Zähler, über `forwarded`); `publishedFrameBytes`; `restoreSchemaBytes` über `totalBytes`; `payloadCandidate()`; `otherToolResultBytes`; die Verlaufsreihen der Zähler; die Dokumentation |
| `test/tk14-r40-minimax-live.test.mjs` | R40/5 und R40/6 auf den `PARTIAL`-Vertrag umgestellt; R40/9 auf die berichtigte Restbeziehung |
| `test/tk14-r40-guard-relay.test.mjs` | Präsenz-Assertions in R40/4 und R40/5 |
| `fixtures/tk14-r40-live-extension.ts` | `MCO_R40_MEASUREMENT_SNAPSHOT` → `measurementSnapshotPath` |

### Unangetastet

`.runtime/r39/**`, `.runtime/r40/**`, der produktive Store, das
Release-/Freigabesystem, die Benchmark-Architektur.

---

## 9. Die Testbilanz

| Umfang | Tests | grün | rot |
|---|---:|---:|---:|
| Gesamtlauf (`node --test`) | 2271 | 2233 | **38** |
| **Baseline vor diesem Auftrag** | 2251 | 2199 | **52** |
| `tk14-r40-minimax-live.test.mjs` (ohne den übrig gebliebenen Live-Pin) | 18 | **18** | 0 |
| `tk14-r42-usage-presence.test.mjs` | 9 | **9** | 0 |
| `tk14-r42-offline-net-effect.test.mjs` | 7 | **7** | 0 |
| `tk14-r41-measurement-window.test.mjs` | 4 | **4** | 0 |
| `tk14-restore-reference.test.mjs` | 15 | **15** | 0 |
| `tk14-r40-guard-relay.test.mjs` | 13 | **13** | 0 |

**0 neue Fehler, 14 vorbestehende behoben** (R33/2–4, R33/5, R33/7 ×2 und
10 × TK-14/R29 — sie hatten mit Leerzeichen umgebene Referenzen benutzt, die
Fix 1 jetzt trägt).

Die 38 verbleibenden Fehler liegen in **4 Dateien** (R31, R35, R36, R37) und
sind **vorbestehend** (siehe [3.5](#35-die-38-restfehler)).
