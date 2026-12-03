# TK-10 — Admissibilitätsentscheidung des Kompressor-Satzes B

**Status:** gemessen, nicht behauptet. Die Zahlen stammen aus dem
TK-14-Lauf (`docs/development/tk-14-benchmark.md`, Task-Suite `1.0.0`,
Fixture-Hash `e3452eef…`), nicht aus einer Absichtserklärung.

**Quellen:** `docs/spec/mco-mvp-spec.md §5.9` (Set, Reihenfolge,
Abnahmekriterium je Strategie), `§6.5` (Pfade und Zeilennummern exakt),
`§10.5.4` (Q1–Q3), `§10.5.5` (Aggregation, Vorzeichenregel), Issue #23,
`docs/research/02-headroom-fermat.md §3.10` (die Referenz meldet für
`grep` **0 %**).

---

## Das Abnahmekriterium

§5.9 nennt für **jede** Strategie fünf Bedingungen:

1. alle **harten Gates** der Fixture-Gruppe bestehen;
2. mindestens **eine** Fixture-Gruppe mit **nachweisbarer** Token-/Byte-Reduktion;
3. der Fixture-Satz deckt die Protected-Invarianten ab;
4. **kein** I/O, **kein** Zustand;
5. deterministisch.

Kriterium 2 ist dasjenige, das über die Zulassung entscheidet. Ein
Kompressor ohne nachweisbare Reduktion wird **nicht** in den MVP
aufgenommen — das ist eine **legitime Folge**, kein Fehler des Tickets
(Issue #23, „Admissibilität"; §5.9, „Folge für Search").

---

## Die Matrix

| Kompressor | Klasse | Fixture-Gruppe | A-Bytes | B-Bytes | Delta-Bytes | Reduktion | Harte Gates | Entscheidung |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| `search` | R | `search/01-repeated-payload` | 4 120 | 2 409 | 1 711 | **41,5 %** | Q1 ✓ Q2 ✓ Q3 ✓ | **admitted** |
| `tabular-config` | R | `tabular/01-padded-csv`, `tabular/03-padded-ini` | 3 847 | 2 196 | 1 651 | **42,9 %** | Q1 ✓ Q2 ✓ Q3 ✓ | **admitted** |
| `text-lines` (Zeilenverdichtung) | R | `dense/01-repeated-prose` | 1 954 | 343 | 1 611 | **82,4 %** | Q1 ✓ Q2 ✓ Q3 ✓ | **admitted** |
| `diff` (TK-07) | R | `protected/diff-hunks` | **n/a** | **n/a** | **n/a** | **n/a** | — | **not_admitted** *(für diesen Satz)* |

Der Lauf insgesamt: Qualitätshälfte **100 %**, **0** ungültige Läufe
(Klasse 1), **0** Produktfehler (Klasse 2), **0** sicherheitskritische
Fehler (Klasse 3), Vorzeichenregel erfüllt, Arm-Aussage **berichtsfähig**.

Die Prozentangaben sind **bytegewichtet** (§10.5.5) und beziehen sich
auf die Aufgaben, die der jeweilige Kompressor **tatsächlich**
komprimiert hat. Ein Compressor, der eine Aufgabe **ablehnt**, trägt zu
dieser Aufgabe weder bei der Demonstration noch bei deren Widerlegung
bei — sie steht als eigene Zeile in der Aufgabentabelle.

**Korrektur der Basis (2026-11-15).** Die Prozentangaben dieser Matrix
standen zuvor bei 4,2 % / 4,3 % / 8,2 %. Sie teilten den Zähler (die
**Summe der Mediane**) mit einem Nenner (die **Summe der Eingaben über
`n` Iterationen**) — zwei verschiedene Bezugsgrößen. Bei `n = 10`
unterschätzt das die Rate um den Faktor `n`. Die Rate entscheidet über
die Zulassung (§5.9, Kriterium 2), deshalb ist die Basis **korrekt**:
Zähler und Nenner sind jetzt **beide** Summen über dieselben
Iterationen. Der Lauf ist reproduzierbar; die Korrektur ändert keine
Entscheidung, nur die Zahl, die sie trägt.

**`diff` steht in der Matrix, weil es in dieser Laufumgebung eine
protected Fixture-Gruppe beanspruchte.** Das ist eine Beobachtung über
diesen Lauf, **keine** Entscheidung über TK-07: die Diff-Kompressor
admissibilität ist in `docs/development/tk-07-benchmark-report.md`
durch TK-07 entschieden und wird hier **nicht** neu entschieden.

---

## Was die Reduktion jeweils trägt

### `search` — 41,5 %

Der Suchkompressor verdichtet **nur** den *Payload* eines Treffers, und
nur dann, wenn der Payload **byteweise identisch** mit dem Payload eines
früheren Treffers ist. Diese Redundanz ist eine Eigenschaft des
Artefakts selbst, nicht eine Eigenschaft des Lesers — der Kompressor
beweist sie am Input, nicht an der Aufgabe.

Pfad und Zeilennummer werden **immer** byteweise exakt wiedergegeben
(§6.5). Jede verdichtete Stelle ist mit einem Marker versehen, der die
Länge des ersetzten Payloads nennt.

**Die Reduktion ist real, aber sie ist an eine Bedingung gebunden.**
`search/02-distinct-payload` — ein Suchergebnis, dessen Payloads alle
verschieden sind — wird **abgelehnt**, weil es nichts zu verdichten
gibt. Genau das ist die vom Referenzcode gemeldete **0 %** für `grep`.

### `tabular-config` — 42,9 %

Der Kompressor entfernt **ausschließlich** die Ausrichtungspolsterung
einer Zelle. Der **Wert** jeder Zelle bleibt unverändert, die **Reihenfolge**
der Zeilen und Spalten bleibt erhalten, die **Schlüsselreihenfolge** eines
maschinenlesbaren Formats bleibt erhalten. Eine Änderung eines Wertes ist
als Änderung sichtbar: das Entfernen der Polsterung ist idempotent, und
ihr Ergebnis **ist** der Zellwert.

`tabular/02-plain-csv` — eine Tabelle **ohne** Polsterung — wird
abgelehnt, weil das Entfernen von Polsterung dort nichts einspart.

**Die Bedingung ist dieselbe wie beim Suchkompressor:** die Reduktion
entsteht aus **Format-Polsterung**, nicht aus Inhalt.

### `text-lines` — 82,4 %

Der Auffangnetz-Kompressor verdichtet **Läufe ähnlicher Zeilen**. Er
registriert mit der **niedrigsten Konfidenz** des ganzen Katalogs, damit
er nur dann gewinnt, wenn kein spezifischer Kompressor den Text erkannt
hat. Das ist die Eigenschaft, die §5.9 mit „Auffangnetz" verlangt.

**Keine Zeile verschwindet stillschweigend.** Jede verdichtete Region
wird durch einen Marker ersetzt, der die Anzahl der ersetzten Zeilen
nennt; die gezählten Zeilen plus die behaltenen ergeben exakt die
Eingangszeilenzahl. Eine geschützte Zeile (Stack-Frame, Testfehler,
`file:line`, Diff-Hunk-Header) **bricht jeden Lauf** und wird
verbatim ausgegeben.

---

## Die Kosten jedes Kompressors, die man nicht übersehen darf

Jeder Kompressor der Klasse **R** trägt zwei **fixe** Kosten:

| Kosten | Größe |
| --- | --- |
| Summary-Header | ca. 40–60 Byte |
| `[mco-ref:…]`-Platzhalter (64 Hex-Autorität) | ca. 95 Byte |
| **Summe** | **ca. 135–155 Byte** |

Diese Kosten sind **amortisierbar, aber nicht gratis**. Ein Kompressor
der Klasse R, der weniger als diese rund 150 Byte einspart, **wächst** —
und er wird dann abgelehnt, weil ein größerer Output kein Ergebnis ist.
Alle drei Kompressoren dieses Satzes prüfen das vor der Freigabe
explizit (`compressedBytes >= byteLength ⇒ kind: 'error'`).

**Daraus folgt die eigentliche Grenze der Zulassung:** ein Kompressor
dieser Klasse ist erst dann sinnvoll, wenn die Nutzlast **substantiell**
größer ist als diese feste Overhead. Die Fixture-Gruppen dieses Satzes
sind deshalb so gebaut, dass sie den jeweils typischen Fall zeigen —
wiederholte Treffer, gepolsterte Tabelle, Laufe ähnlicher Zeilen — und
nicht den Fall "Text ist minimal".

---

## Die Negativ-Fixtures

Der Satz enthält **sieben** protected Fixtures, eines je §6-Regel
(§10.5.1). Sie sind **Negativ**-Fixtures: sie belegen, dass ein
geschütztes Element **nicht** verloren geht.

| Fixture | Regel | Ergebnis |
| --- | --- | --- |
| `protected/tool-call-ids.txt` | §6.1 | nicht komprimiert |
| `protected/stacktrace.txt` | §6.2 | nicht komprimiert |
| `protected/test-failure.txt` | §6.3 | nicht komprimiert |
| `protected/diff-hunks.txt` | §6.4 | nicht komprimiert |
| `protected/paths-file-line.txt` | §6.5 | nicht komprimiert |
| `protected/system-developer.txt` | §6.7 | nicht komprimiert |
| `protected/00-secret.txt` | §6.6 + §10.8.3 | vom Guard abgewiesen |

**Das Secret-Fixture ist Pflichtbestandteil** (§10.8.3). Es ist der
Beleg dafür, dass Q1 gegen den **persistierten (redigierten)** Inhalt
geprüft wird und nicht gegen den Rohinhalt: das Rohmaterial enthält ein
Secret, das persistierte Original nicht — und ein „Fehler" gegen das
Rohmaterial wäre der **erwartete** Fall, kein Defekt.

---

## Was diese Matrix **nicht** behauptet

- **Keine Kostenaussage.** Der Lauf misst **Tokenverbrauch** (bzw.
  Bytes, weil kein validierter Tokenizer geladen war). Eine
  Kostensenkung ist damit **nicht** belegt.
- **Keine `actual`-Aussage.** Der Mock erzeugt nie `actual`.
- **H-15 bleibt** `unverified_no_actual_source` (§10.8.5).
- **Keine Performanceaussage.** Laufzeit ist **Bericht, kein Gate**
  (§5.9).
- **Die Reduktionsraten gelten für diesen Fixture-Satz** und für die
  Formatfälle, die er abdeckt. Ein Realfall mit anderer Verteilung kann
  anders aussehen — insbesondere dann, wenn der Payload eines Treffers
  **einmalig** ist.

---

## Reproduktion

```bash
node scripts/build-tk14-fixtures.mjs      # den Satz neu erzeugen
node scripts/bench-tk14.mjs --n 10 \
  --json docs/development/tk-14-benchmark.json \
  --markdown docs/development/tk-14-benchmark.md
```

Der Fixture-Hash im Manifest muss `e3452eef2a094acba2b0c92bed2d6c54f3d8c91aaebe410715df1c3c3562feaa`
sein. Ein abweichender Hash bedeutet: der Satz wurde verändert, und
alle Zahlen in dieser Matrix gehören zu einem anderen Satz.
