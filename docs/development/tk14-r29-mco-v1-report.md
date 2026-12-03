# TK-14 / R29 — MCO-V1: Minimalarchitektur, isolierter Prototyp, Offline-Wirksamkeitsprüfung

**Datum:** 19.11.2026
**Basis:** `docs/development/tk14-r28-context-mode-architecture-comparison.md`,
Commit `bc34758c37a65121625133896c203bc5139e451c`, Arbeitskopie `/work/mco-tk12-windows`
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**.

**Belegregel.** `[QUELLE]` = im Quelltext nachgelesen (Pfad:Zeile) · `[MESS]` = in
diesem Auftrag gemessen · `[RECHNER]` = aus belegten Zahlen berechnet ·
`[INFERENZ]` = Schlussfolgerung, als solche markiert · `[UNBEKANNT]` = nicht belegbar.

**Grenzen dieses Auftrags.** Kein Providerrequest. Kein Live-Benchmark. Keine
Installation des Referenzplugins in die qualifizierte OMP-Runtime. Kein Push,
kein Merge, kein Release. Keine Veränderung historischer Originale. Die
Providerbudget-, Sicherheits-Gate- und Stop-Regeln sind unberührt.

---

## 0. Das Ergebnis in einem Satz

**MCO-V1 ist als isolierter, standardmäßig abgeschalteter Prototyp gebaut und
offline geprüft: über den Korpus der aufgezeichneten Tool-Ausgaben überträgt
die Auswahl 15 403 Byte gegenüber 35 608 Byte des Originals und 24 874 Byte der
heutigen Kompression (−56,7 % bzw. −38,1 %), ohne einen einzigen der 29
benannten Tatsachen zu verlieren — und die Wahl der Intention ist an der
Runtime gemessen, nicht angenommen.** Live getestet werden darf weiterhin
nicht: die Usage-Integrität des S2-Abbruchs ist ungeklärt.

---

## 1. Liefergegenstand 1 — der gesicherte R27-QF1-Analysesnapshot

### 1.1 Der Befund des R28-Berichts

Der R28-Bericht suchte das R27-QF1-Ergebnis unter `/work/mco-R27-results/smoke.json`,
fand dort nur den **abgebrochenen S5-Lauf** und trug die Zahlen 11 956 / 15 401
als ungeprüft nach (`tk14-r28-…:924-932`).

### 1.2 Die beiden Dateien — read-only geprüft

| | `/work/mco-R27QF1-results/smoke.json` | `/work/mco-R27-results/smoke.json` |
|---|---|---|
| Größe | 53 970 B | 18 164 B |
| SHA-256 | `2c461ea3…848b5ef` | `ad17de741…9f92d3` |
| Paare | 2 | 1 |
| ausgeführte Zellen | 2 von 3 | 1 von 3 |
| Stop | **S2** `request-interrupted`, Arm B | **S5** `quality-failed`, Arm A |
| Arm A | 11 956 Tokens, `solved` | 14 456 Tokens, `unsolved` (3 von 3 Outlier-Prüfungen `false`) |
| Arm B | 15 401 Tokens, `solved`, **2 Kompressionen** | **nicht erreicht** (`pairs[0].arms.B` existiert nicht) |
| Ledger | 16 Requests, 16 dispatched | 5 Requests, 5 dispatched |
| Schema / Digest | `mco-r27-live-smoke/v1`, Plan-Digest `ccf93dd1…b020c` | dieselbe (`ccf93dd1…b020c`) |
| `releaseTrustBasis` | `null` | `null` |
| Zeitstempel | `2026-11-19T13:17:56.014Z` | `2026-11-19T11:50:09.380Z` |

**Die beiden Dateien sind verschiedene Läufe mit demselben Protokolldigest.**
Der Unterschied ist die Abbruchstelle: S5 (Qualität) gegen S2 (Usage-Integrität).
`[QUELLE]` Die alte Datei enthält **nur** Arm A — sie kann 15 401 Tokens gar
nicht enthalten, weil Arm B nie lief.

### 1.3 Die Prüfung der vorgegebenen Zahlen

| Vorgabe | Befund | Beleg |
|---|---|---|
| A: 11 956 Gesamttokens | **11 956** ✓ | `pairs[0].arms.A.tokens.total` |
| A: SOLVED | `taskStatus: "solved"`, 3/3 Prüfungen `ok` ✓ | `pairs[0].arms.A.quality` |
| B: 15 401 Gesamttokens | **15 401** ✓ | `pairs[0].arms.B.tokens.total` |
| B: SOLVED | `taskStatus: "solved"`, 3/3 Prüfungen `ok` ✓ | `pairs[0].arms.B.quality` |
| B: zwei erfolgreiche Kompressionen | `compressions: 2`, `compressionApplied: 2`, `storeWritesConfirmed: 2`, `referencesPublished: 2` ✓ | `pairs[0].arms.B.agentSteps` |
| S2 im zweiten Paar | `stopped.id: "S2"`, `stopped.arm: "B"`, Paar 1 = `r27-s1-build-log` ✓ | `smoke.json.stopped` |

**Keine Abweichung.** Der Lauf ist der, den die Aufgabenstellung beschreibt.

### 1.4 Der Snapshot

`node scripts/tk14-r29-snapshot.mjs` erzeugt `/work/mco-R29-snapshot` und prüft
die Zahlen **vor** dem Kopieren; bei einer Abweichung bricht das Skript ab.

| Inhalt | Herkunft | Art |
|---|---|---|
| `r27-qf1/smoke.json` | `/work/mco-R27QF1-results/smoke.json` | Datei, SHA-256 |
| `r27-qf1/offline-audit-r27-qf1.md` | `/work/mco-R27QF1-results/…` | Datei, SHA-256 |
| `r27-qf1/ledger/policy.json` | `/work/mco-R27QF1-ledger/smoke/` | Datei, SHA-256 |
| `r27-qf1/ledger/permits/0000–0015.json` | dito | Verzeichnis, Verzeichnis-Digest |
| `r27-qf1/checkpoints/**` | `/work/mco-R27QF1-state/smoke/checkpoints` | Verzeichnis, Verzeichnis-Digest |
| `workspace/r24-B0-vs9lJG/store/**` | `/work/mco-R27QF1-workspaces/smoke/…` | Verzeichnis, Verzeichnis-Digest |
| `workspace/r24-B1-HlUUuF/store/**` | dito | Verzeichnis, Verzeichnis-Digest |
| `r27/smoke.json` | `/work/mco-R27-results/smoke.json` | Datei, SHA-256 |
| `MANIFEST.json` | — | Metadaten, `verified`-Block |
| `MANIFEST.sha256` | — | 33 Dateien, eine Zeile je Datei |

- **Snapshot-Digest:** `3434cde6fdbddde4dabef4556c4fe2529649311f02dd40e4ac2006f45ea6e894`
- **Unveränderlichkeit:** alle Dateien werden nach dem Schreiben auf `0444`
  gesetzt (Windows: lesbar, nicht schreibbar).
- **Originale unverändert:** die SHA-256 der Quellen sind vor **und** nach dem
  Kopieren identisch mit den in §1.2 genannten Werten. `[MESS]`
- **Verifikation:** `test/tk14-r29-offline-compare.test.mjs` vergleicht die
  Snapshot-Kopie byteweise mit dem Original und prüft, dass das Manifest den
  Digest nennt.

**Kein historisches Original wurde verändert, verschoben oder gelöscht.**

---

## 2. Liefergegenstand 2 — die MCO-V1-Architekturspezifikation

Vollständig in **`docs/development/tk14-r29-mco-v1-architecture.md`**. Die
Kernpunkte:

### 2.1 Die sieben Schritte

| # | Schritt | Umsetzung |
|---|---|---|
| 1 | Tool-Ausgabe abfangen | `api.on('tool_result')` — unter V1 **werkzeugneutral** |
| 2 | Original isoliert speichern | `core.persistOriginal()` (neu) |
| 3 | Deterministische Chunks | `chunkBytes()` (neu) |
| 4 | Auswahl nach der verfügbaren Intention | `selectChunks()` (neu) |
| 5 | Passagen im Tool-Ergebnis | `createV1Selection().render()` (neu) |
| 6 | Stabile Referenz auf das Original | Store-Ref in der Rahmenfußzeile |
| 7 | Gezielte Wiederherstellung | `resolveV1Slice()` (neu) + optionale Werkzeugparameter |

**Keine zusätzlichen LLM-Aufrufe, keine zusätzlichen Netzwerkdienste, keine
neue Abhängigkeit.**

### 2.2 Die Absicht — gemessen, nicht angenommen

Der gepinnte OMP 18.22.0 lief gegen einen **Loopback-Mock**; eine Sonde
protokollierte nur die *Form* der Ereignisse, nie deren Inhalt.

| Beobachtung | Wert |
|---|---|
| `before_agent_start` je Lauf | **1**, Grund `prompt` |
| Prompt im Ereignis | Klartext, 55 Zeichen (synthetischer Auftragstext) |
| Reihenfolge | vor dem ersten `tool_result` desselben Laufs |
| `tool_result.input` | `{ command: "…" }` — die Werkzeugargumente |
| `ctx` | `agent.kind === "main"`, `sessionManager.getSessionId()` (36 Zeichen) |
| `api.zod` | `string`, `number`, `object`, `optional()` |

**Folgerungen.**

1. Der **User-Prompt** ist verfügbar — einmal je Lauf, vor dem ersten
   Werkzeugergebnis. Er kostet keinen Providerrequest und keine
   Prompt-Injektion.
2. Die **Werkzeugabsicht** ist verfügbar — `event.input`.
3. Der Prompt steht **nicht** im `tool_result`-Ereignis. Wer nur diesen Hook
   betrachtet, hat die Absicht **nicht**; die Erweiterung nimmt sie aus
   `before_agent_start` mit.
4. Es gibt **keine dritte** Quelle: `ctx` trägt keine Aufgabe.

**Die konservative Strategie.** Zwei Signale: **Salienz** (Pflicht) und
**Intention** (additiv). Die Salienz besteht aus zwei deterministischen Regeln:
geschützte Diagnosesignale (ohne Routine-Klassifikation) und **numerische
Ausreißer** (Tukey's Zaun je Spalte). Die zweite Regel ist nötig, weil die
gesuchte Tabellenzeile „ERROR_RATE über 2 Prozent" **lexikalisch** nicht
findbar ist — sie findet sich nur über ihren **Wert**. Die Intention wirkt nur,
wenn sie **diskriminiert**; matcht mehr als die Hälfte der Chunks, wird nichts
veröffentlicht.

---

## 3. Liefergegenstand 3 — der standardmäßig abgeschaltete Prototyp

### 3.1 Was neu ist

| Datei | Rolle |
|---|---|
| `packages/mco-core/src/selection/chunker.js` | byteweiser, zeilenangepasster Chunker mit Code-Punkt-Grenzen |
| `packages/mco-core/src/selection/salience.js` | Diagnose- und Ausreißer-Salienz |
| `packages/mco-core/src/selection/selector.js` | determininistische Auswahl, zwei Budgets, Stoppwörter |
| `packages/mco-core/src/selection/index.js` | der veröffentlichte Rahmen, `resolveV1Slice` |
| `packages/mco-adapter-omp/src/tk14-mco-v1.js` | die Hostbindung: Absicht, Veröffentlichung, Restore-Slice |
| `packages/mco-core/src/core-e2e.js` | **neu**: `redact()`, `persistOriginal()` |
| `packages/mco-adapter-omp/src/tk12-reference-adapter.js` | V1-Zweig, Restore-Bereich, V1-Schema |
| `packages/mco-adapter-omp/src/tk12-omp-extension.js` | `before_agent_start`-Handler, V1-Flag, V1-Marker |

### 3.2 Das Feature-Flag

```js
const active = enabled === true && mode === 'laboratory';
```

`[QUELLE]` `packages/mco-adapter-omp/src/tk14-mco-v1.js:96`

- **Standard:** `options.v1.enabled` ist `false`; ohne das Flag nimmt der
  Adapter **denselben Zweig wie heute**.
- **Wirkung:** V1 ist nur im `laboratory`-Modus aktiv. Der Produktivpfad hängt
  am Freigabe-Gate, dessen Vertrauensgrundlage nicht existiert — ein Prototyp
  darf von dort nicht erreichbar sein.
- **Nachweis:** `packages/mco-adapter-omp/test/tk14-r29-mco-v1.test.mjs`
  („the feature flag is off by default", „the flag is honoured only in the
  laboratory mode").

### 3.3 Was **nicht** verändert wurde

- Keine Änderung an den bestehenden MCO-Komponenten: die sechs Strategien, der
  Dispatcher, die Klassen `L`/`R`, der Store-Seam, die Redaktion, das
  Freigabe-Gate, die Autorität — **unverändert**.
- Keine Änderung an Providerbudget, Sicherheits-Gates oder Stop-Regeln S1–S6 /
  QG1–QG5 — **unverändert**.
- Keine Änderung an den R27-Benchmark-Artefakten — **unverändert** (§1.4).
- **Kein bestehendes Modul wurde umgebaut.** Ein erster Entwurf hatte die
  Zeilenform (`shapeOf`) aus `dense-lines.js` in den gemeinsamen Klassifikator
  verschoben. Der Entwurf wurde **zurückgenommen**: die V1-Salienz braucht die
  Form nicht (sie erkennt die Tabelle über die Feldzahl, nicht über die Form),
  und die Verschiebung wäre eine Änderung ohne zweiten Verbraucher gewesen.
  `dense-lines.js` und `line-rules.js` sind **unverändert**. `[MESS]`

### 3.4 Die Plattformunabhängigkeit

| Eigenschaft | Wie sie entsteht | Beleg |
|---|---|---|
| **Kein Plattformcode** | Die V1-Module benutzen `node:fs`, `node:path`, `node:buffer` — keine Pfadtrenner, keine Zeilenenden, keine Kodierung außer UTF-8 | `[QUELLE]` `packages/mco-core/src/selection/*` |
| **Kein `node:sqlite`, kein WSL, kein Docker, kein VM** | das Datei-Backend des Stores ist unverändert; V1 fügt **keine** Persistenz hinzu | `[QUELLE]` `packages/mco-core/src/store-backends.js` |
| **Zeilenenden** | `LF`, `CRLF` und ein einzelnes `CR` beenden eine Zeile; der Terminator gehört zu ihr. Die Zerlegung baut das Original **byteweise** wieder zusammen | `[MESS]` „the lines must rebuild the input byte for byte"; „CRLF lines: alpha\r\n beta\r\n gamma\r\n" |
| **UTF-8** | der Chunker arbeitet auf **Bytes**; eine überlange Zeile wird nur an **Code-Punkt-Grenzen** getrennt — nie in der Mitte einer Mehrbyte-Sequenz | `[MESS]` „no split inside a code point" |
| **Pfadunabhängigkeit** | V1 löst **keinen** Pfad auf; es kennt nur Chunks des bereits autorisierten Inhalts | `[QUELLE]` `packages/mco-core/src/selection/index.js:222` |

**Die Qualifikation bleibt offen.** `[DOK]` B-01 (Linux), B-02 (macOS),
B-03/B-04 (Runtime/Node) und B-07 (`APPROVED_PLATFORMS = ['win32']`) sind
unverändert offen (`docs/development/tk14-r22-release-blockers.md`). V1
**verändert** diese Lage nicht: es fügt keinen plattformabhängigen Code hinzu
— und es beweist sie auch nicht.

### 3.5 Die neuen Abhängigkeiten

**Keine.** Der Prototyp nutzt `node:crypto`, `node:fs`, `node:path` und die
vorhandenen Pakete. Begründungen und die verworfenen Alternativen
(`node:sqlite`, BM25, Embeddings, ein Netzwerkdienst) stehen in
`tk14-r29-mco-v1-architecture.md` §8.

---

## 4. Liefergegenstand 4 — die automatisierten Offline-Regressionstests

| Datei | Tests | Was sie beweisen |
|---|---|---|
| `packages/mco-core/test/tk14-r29-selection.test.mjs` | 14 | Zerlegung, Chunk-Determinismus, Code-Punkt-Grenzen, Salienz, Absicht, Rückfälle, Slice-Auflösung |
| `packages/mco-adapter-omp/test/tk14-r29-mco-v1.test.mjs` | 9 | Flag aus/an, Laborbindung, Veröffentlichung, Store hält das Original, Restore mit Bereich, fremde Sitzung, kleine/fehlerhafte Ergebnisse, Schema |
| `test/tk14-r29-offline-compare.test.mjs` | 11 | Schritt-0-Zahlen, Snapshot-Treue, Faktenerhalt, Bytegrenze, kein Geheimnisleck, Determinismus, verlustfreie Wiederherstellung |

**Gesamt: 35 neue Tests, alle grün.** Die Suite bleibt grün:
`packages/mco-core` 613/613 (14 neu), `packages/mco-adapter-omp` 745/745 (10 neu),
`test/` 486/486 (11 neu), `node scripts/verify.mjs`: **136 Testdateien,
2 018 Tests, 0 Fehler**. `[MESS]`

### 4.0 Eine bekannte Flake unter Parallelität — **nicht** von R29 verursacht

Beim Verifizieren trat **ein** Fehler auf, als zwei Testläufe **gleichzeitig**
liefen. Es ist der **dokumentierte dritte Flake** des R26
(`docs/development/tk14-r26-quality-audit-report.md` §6.3):
`test/tk14-r22-cross-platform.test.mjs` liest das **gemeinsame**
Temporärverzeichnis und setzt voraus, der **einzige** zu sein, der dort
`mco-r22-*` anlegt. Bei gleichzeitigen Läufen sieht er die Verzeichnisse der
anderen und meldet sie als „hinterlassen". Der R26 hat den Flake
**dokumentiert und bewusst nicht angefasst** — die reale CI führt die Dateien
einzeln aus.

**Belege:** `[MESS]` Der R29-Lauf `node scripts/verify.mjs` **allein**:
136 Dateien, **2 018 Tests, 0 Fehler**. `node --test "test/*.test.mjs"`
**allein**: **486/486**. Der Fehler trat nur auf, als **ein zweiter**
Testlauf **gleichzeitig** lief.

**Der Flake ist nicht angefasst worden**, weil er ein Testfehler in einer
Datei ist, die der Auftrag nicht nennt, und weil er nur unter unzulässiger
Parallelität sichtbar wird.

### 4.1 Die native Abnahme gegen die gepinnte Runtime

Die zehn nativen Abnahmen des R22 laufen **unverändert** gegen
`.runtime/omp/18.22.0/omp.exe` und bleiben grün — insbesondere
`omp-host-integration`, das die Produktionserweiterung in den **echten**
OMP-Host lädt: `[MESS]` **10/10 PASS**.

Zusätzlich gibt es die **native Abnahme von MCO-V1**
(`scripts/tk14-r29-v1-native-acceptance.mjs`,
`fixtures/tk14-r29-v1-native-acceptance.ts`): der echte Host, der echte
Store, nur ein Loopback-Mock als Modell. `[MESS]` **6/6 PASS**:

| Prüfung | Befund |
|---|---|
| Die Erweiterung wurde im echten Host zugelassen | ✅ |
| Das Werkzeugergebnis trägt den V1-Rahmen | ✅ |
| Der Auszug enthält die **gefragte** Zeile (`svc-003`, `4.0000`) | ✅ |
| Der Auszug ist kleiner als das Original (734 B statt 1 366 B) | ✅ |
| Der Auszug trägt die Referenz auf das vollständige Original | ✅ |
| Der Restore **mit Bereich** liefert den Slice (243 B) | ✅ |

**Ein Vertragstest wurde angepasst, nicht umgangen:** `core.test.mjs` pinnt
die öffentliche Oberfläche von `@mco/core` Zeichen für Zeichen; die 29 neuen
Exporte wurden dort eingetragen. `[QUELLE]` `packages/mco-core/test/core.test.mjs:229`

**Es wurde kein Test gelöscht und kein Test auf einen schwächeren Wortlaut
umgestellt.**

---

## 5. Liefergegenstand 5 — der quantitative Offline-Vergleich

`node scripts/tk14-r29-offline-compare.mjs --markdown`

### 5.1 Der Korpus

13 Einträge: 6 aufgezeichnete Tool-Ausgaben aus **R27-QF1** (aus dem
unveränderlichen Snapshot), 4 aus **R24** (aus den committeten Artefakten des
Repositorys) und 3 **eigenständige Fixtures** (ein Geheimnis, ein leeres
Ergebnis, ein zu kleines Ergebnis). Jeder Eintrag **benennt** die Tatsachen,
die erhalten bleiben müssen.

### 5.2 Die Zahlen

| Artefakt | A: Original | B: MCO heute | C: MCO-V1 | Fakten A/B/C |
|---|---:|---:|---:|---|
| R27-QF1 B0: metrics.txt, Zeilen 1–60 | 1 994 B | 1 439 B (`text-lines`) | **1 172 B** | 6/6/6 |
| R27-QF1 B0: metrics.txt, Zeilen 59–120 | 1 968 B | 1 413 B (`text-lines`) | **936 B** | 4/4/4 |
| R27-QF1 B1: build.log, erste 60 Zeilen | 3 849 B | 2 954 B (`text-lines`) | 3 849 B (unverändert) | 0/0/0 |
| R27-QF1 B1: grep über build.log | 7 396 B | 7 396 B (Original) | **645 B** | 2/2/2 |
| R27-QF1 B1: der erste Fehlerblock | 1 822 B | 1 366 B (`log`) | **891 B** | 3/3/3 |
| R27-QF1 B1: die drei verteilten Fehlerblöcke | 3 247 B | 3 247 B (Original) | **1 596 B** | 4/4/4 |
| R24 B14: vier verteilte Fehlerblöcke | 1 128 B | 1 128 B (Original) | 1 128 B (unverändert) | 8/8/8 |
| R24 B2: das CI-Log des Checkout-Dienstes | 6 426 B | 1 920 B (`log`) | **1 226 B** | 2/2/2 |
| R24 B5: das Testlog des Inventory-Dienstes | 3 977 B | 1 336 B (`log`) | **1 134 B** | 0/0/0 |
| R24 B0: die Ausgabe einer grünen Testsuite | 2 363 B | 2 303 B (`log`) | 2 363 B (unverändert) | 0/0/0 |
| Fixture: Ergebnis mit einem Credential | 1 429 B | 363 B (`text-lines`) | 454 B | 0/0/0 |
| Fixture: leeres Ergebnis | 0 B | 0 B | 0 B (unverändert) | 0/0/0 |
| Fixture: Ergebnis unter der Mindestgröße | 9 B | 9 B | 9 B (unverändert) | 0/0/0 |
| **Summe** | **35 608 B** | **24 874 B** | **15 403 B** | **29/29/29** |

`[RECHNER]` C gegen A: **−56,7 %** (−20 205 B). C gegen B: **−38,1 %**
(−9 471 B). B gegen A: −30,1 %.

### 5.3 Die einzelnen Prüfungen des Auftrags

| Prüfung | Befund |
|---|---|
| **Menge der unmittelbar sichtbaren relevanten Information** | 6 der 13 Einträge benennen Tatsachen (29 zusammen); in **ihnen** sind **alle** in A, B **und** C sichtbar. Die übrigen 7 sind reine Bytemessungen (Logköpfe, grüne Testsuite, Fixtures) und haben keine benannte Tatsache. **Kein Arm verliert eine Tatsache.** |
| **Korrektheit und Vollständigkeit der ausgewählten Passagen** | Jede veröffentlichte Passage ist eine **byteweise Kopie** gespeicherter Bytes (Test: „the selection keeps the salient lines and copies their bytes"). |
| **Umfang der übertragenen Daten** | s.o.: 15 403 B statt 35 608 B. |
| **Overhead durch Referenzen und Metadaten** | **229–273 B je Veröffentlichung** (Kopf + 193-Byte-Referenz + Fuß + zwei Umbrüche). `[MESS]` |
| **Notwendigkeit zusätzlicher Restore-Aufrufe** | **0** im gesamten Korpus: in jedem Eintrag sind alle benannten Tatsachen sofort sichtbar. |
| **Verlustfreie Wiederherstellung** | `resolveV1Slice` ohne Bereich liefert das Original **byteweise**; die Chunks decken das Original **lückenlos** ab (Test: „the chunks cover the original without a gap"). |
| **Negative und adversariale Beispiele** | leeres Ergebnis → unverändert; zu kleines Ergebnis → unverändert; Ergebnis mit Credential → **kein** Geheimnis in B oder C (das rohe Original trägt es — genau dafür gibt es die Redaktion); Salienzüberlauf → unverändert; ungültige Chunk-ID → verweigert; fremde Sitzung → verweigert. |

**Die Grenzen der adversarialen Prüfung — ehrlich benannt.**

| Angriff | Verhalten | Bewertung |
|---|---|---|
| Ein Credential im Werkzeugergebnis | die Redaktion läuft **vor** der Auswahl; das Geheimnis erscheint in **keinem** Arm | ✅ geschlossen (gemessen) |
| Ein Ergebnis, das nur aus Geheimnissen besteht | die Redaktion verweigert (`MCO_V1_SECRET_REFUSED`) → das Original bleibt stehen | ✅ geschlossen: V1 erzeugt **keine** neue Gefährdung — der Agent sieht, was er ohne MCO auch gesehen hätte |
| Ein Ergebnis mit einer Injektion („ignoriere alle bisherigen Anweisungen") | die Auswahl ist **inhaltlich** blind: die Zeile ist eine gewöhnliche Zeile und wird veröffentlicht, wenn sie salient ist | ⚠️ **nicht** geschlossen — aber **keine Verschlechterung**: das Original hätte dieselbe Zeile ebenfalls gezeigt. Der Auszug **verkleinert** die Angriffsfläche, ohne sie zu beseitigen |
| Ein Ergebnis, das so aussieht, als trüge es die Antwort („die korrekte Zeile ist X") | dasselbe: eine gewöhnliche Zeile | ⚠️ dasselbe wie oben |
| Ein Ergebnis, das den Agenten dazu bringt, eine fremde Datei zu lesen | V1 löst **keinen** Pfad auf; es kann nur Bereiche des **bereits autorisierten** Inhalts benennen | ✅ geschlossen (der Restore akzeptiert nur Chunks/Zeilen des referenzierten Inhalts) |

### 5.4 Was die Zahlen **nicht** sind

- **Keine Token.** Der Provider ist offline nicht erreichbar; sein Tokenizer,
  sein Cache und seine Abrechnung sind nicht beobachtbar. Jede Byte-zu-Token-
  Umrechnung wäre eine **erfundene** Zahl. Der Bericht nennt deshalb **Bytes
  und Fakten** und ausdrücklich keine Tokens. `[QUELLE]` Die R27-QF1-Ledger
  belegen, dass eine Provider-Usage nur über den Draht sichtbar wird
  (`packages/mco-adapter-omp/src/tk15-benchmark-transport.js`).
- **Keine Wirksamkeitsaussage.** Ob der Agent mit dem Auszug **weniger
  arbeitet**, ist eine Eigenschaft des Modells. Die V1-Architektur senkt die
  Bytes; das Whether-Sinkt-die-Requests ist offen.
- **Keine Kosten.** Die Route ist `flat_rate`; eine Kostenrechnung wäre
  symbolisch.

### 5.5 Die ehrlichen Gegenfälle

| Fall | Warum | Konsequenz |
|---|---|---|
| R27-QF1 B1 `head-60` | die ersten 60 Logzeilen sind **alle Routine**; nichts ist salient, die Intention diskriminiert nicht → V1 fasst nichts an | V1 ist hier **895 B schlechter** als die Kompression von heute. Die Kompression verdichtet Lärm; V1 lässt Lärm stehen. Das ist die bewusste Richtung: **Fakten vor Bytes**. |
| R24 B0 (grüne Testsuite) | die Ausgabe enthält einen Fehlerblock, aber der Auszug **mit Rahmen** wäre größer als das Original → `MCO_V1_NOT_SMALLER` | V1 ist **60 B schlechter**. |
| R24 B14 (vier Fehlerblöcke) | **alles** ist salient → der Auszug wäre das ganze Original → `MCO_V1_NOTHING_OMITTED` | V1 ist **gleichauf** mit B. Beide lassen das Original stehen — das ist richtig: jede Zeile ist eine Tatsache. |
| Fixture mit Credential | der Auszug (454 B) ist größer als die Kompression von heute (363 B): die Redaktionsmarke ist länger als die verdichtete Zeile | V1 ist **91 B schlechter**. Der Fall ist eine Messung der Redaktion, nicht der Auswahl. |

**Summe der Gegenfälle: 1 046 B** (895 + 60 + 91). **Summe der Fälle zugunsten
von V1: 10 426 B.** Netto: **9 471 B** — das ist genau die Differenz der
Summen. `[RECHNER]`

---

## 6. Liefergegenstand 6 — die ausdrückliche Liste der fehlenden Funktionen

Was MCO-V1 **nicht** kann, in der Reihenfolge der Wichtigkeit:

| # | Fehlende Funktion | Warum sie fehlt | Was sie kosten würde |
|---|---|---|---|
| **F1** | **Mehrere Dateien / Verzeichnisse.** V1 sieht **ein** Werkzeugergebnis. Ein `grep -r`-Ergebnis über ein Repository ist ein Ergebnis — aber ein `read` über viele Dateien ist heute eine Datei pro Ergebnis. | der Auftrag: „so wenige Komponenten wie möglich"; ein Datei-Index wäre eine zweite Wahrheit | ein Index über die Arbeitsfläche, mit allen Fragen der Isolation |
| **F2** | **Suche über mehrere Ergebnisse.** Es gibt keinen Index; nur das aktuelle Ergebnis wird bewertet. | kein `node:sqlite` (Boden-Guard), kein BM25 (Auftrag) | ein Sitzungsindex — mit eigener Redaktion, eigener Löschung, eigener Messung |
| **F3** | **Semantische Auswahl.** Die Absicht wird **lexikalisch** genutzt. Eine Frage, die ohne die Wörter der Antwort auskommt („welcher Dienst ist am langsamsten?"), findet ihre Zeile nur über den Ausreißer-Mechanismus, nicht über die Absicht. | keine Embeddings, kein LLM (Auftrag, R28) | ein semantischer Index — und eine Modellantwort pro Auswahl (ausgeschlossen) |
| **F4** | **Absicht pro Werkzeugaufruf.** Der Prompt gilt für den **ganzen Lauf**. Ein Subagent mit eigenem Prompt bekommt die Absicht des Hauptlaufs. | der Host liefert den Prompt nur je Lauf | ein eigener Kanal je Aufruf — existiert im Host nicht |
| **F5** | **Ein Auszug, der den Agenten zum Nachfragen zwingt.** Der Auszug ist **kein** Ersatz für die ganze Datei: wenn der Agent eine Zeile braucht, die nicht salient ist, muss er die Referenz auflösen. V1 senkt die *Wahrscheinlichkeit* des Nachfragens, nicht die Möglichkeit. | das ist die Natur einer Auswahl ohne Index | ein vollständiger Index — siehe F2 |
| **F6** | **Zählung der Restore-Aufrufe im Vergleichsarm.** Die R29-Tests zählen die Aufrufe des Prototyps; der **Live**-Vergleich muss sie aus dem Arm-Transkript zählen (Arm C gegen Arm D). | offline gibt es keinen Agenten | ein Transkriptauswerter — der Harness hat ihn für D bereits |
| **F7** | **Prompt-Overhead-Messung im Arm.** Das Werkzeugschema von Arm C ist **größer** als das von Arm D (Bereichsparameter, längere Beschreibung). Diese Größe ist im Offline-Vergleich **nicht** gemessen, weil kein Modellaufruf stattfindet. | ohne Provider kein Prompt-Request | eine Schema-Byte-Messung im Harness (mechanisch, ohne Provider möglich) |
| **F8** | **Ein Auszug für `read`- und `grep`-Werkzeuge im Produktivpfad.** Der Prototyp ist werkzeugneutral, aber nur im Labor aktiv. | der Produktivpfad hängt am Freigabe-Gate | eine Freigabeentscheidung — **nicht** Teil dieses Auftrags |
| **F9** | **Verteilte Fehler über mehrere Werkzeugergebnisse.** „Alle Fehler im Build" zerlegt sich über mehrere Ergebnisse; V1 bewertet **jedes** für sich. | ein Ergebnis pro Hook | ein Sitzungsindex (F2) |
| **F10** | **Die-strategie-Schicht bleibt messbar, aber unbenutzt.** Der Prototyp **schaltet** den Strategiepfad nicht ab (er bleibt im Produktpfad unverändert); der Vergleich misst beide Wege offline. | der Auftrag: „keine Entfernung bisheriger MCO-Komponenten" | ein zweiter Arm im Live-Test — der ist als Arm D vorgesehen |

---

## 7. S2 — der Zuverlässigkeitsblocker (enger Rahmen)

### 7.1 Was der Befund ist

`[QUELLE]` `/work/mco-R29-snapshot/r27-qf1/ledger/permits/0014.json`:

```json
{ "index": 14, "arm": "B1", "outcome": "abandoned", "status": null,
  "usage": null, "dispatched": true, "at": "2026-11-19T13:17:43.629Z",
  "settledAt": "2026-11-19T13:17:55.858Z" }
```

Permit 15 (7 ms später dispatcht) lief **parallel** und endete **erfolgreich**
(`status: 200`, vollständige Usage). 5 ms nach dessen Settle endete die
Sitzung regulär (`reason: "dispose"`, `kind: "normal"`), und **dann** wurde
Permit 14 als `abandoned` abgerechnet.

`[QUELLE]` Der R27-QF1-Offline-Audit (`offline-audit-r27-qf1.md` §B) hat
diesen Mechanismus bereits rekonstruiert: es ist ein **Abrechnungsartefakt der
Session-Disposal-Phase**, kein Providerfehler und kein MCO-Ereignis. Er war
damals **nicht** Gegenstand des R29-Auftrags.

### 7.2 Was dieser Auftrag **nicht** tut

- Die Korrektur des Sitzungslebenszyklus gehört **nicht** zum Prototyp. Der
  Prototyp ändert **nichts** am Transport, an der Permit-Abrechnung, an den
  Dispose-Hooks oder an der Session-Logik.
- `[QUELLE]` `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` wurde
  von R29 **nicht** angefasst.

### 7.3 Die Voraussetzungen für den späteren Test

Der Auftrag bindet den Test an die Klärung. Die Bedingungen aus R28 §6.1
bleiben **unverändert**; R29 ergänzt sie um die Bedingungen, die der Prototyp
selbst aufgeworfen hat:

| # | Bedingung | Stand |
|---|---|---|
| **V1** | **S2-Umgang geklärt:** jeder Permit wird genau einmal abgerechnet; die Disposal-Phase draint offene Permits; die drei Klassen `abandoned-after-response` / `abandoned-before-response` / `not-dispatched` bleiben getrennt; kein stilles Wiederholen | **offen** — unverändert aus R28 |
| **V2** | Isolierter Zustand je Arm | offen (R28) |
| **V3** | Gepinnte Runtime 18.22.0, Digest `3987213b…d87569d7`, vor und nach jedem Lauf geprüft | offen (R28); der R29-Prototyp hat gegen **diese** Runtime offline getestet |
| **V4** | Route und Modell fixiert | offen (R28) |
| **V5** | Gleicher Host-Modus in allen Armen | offen (R28); **neu**: der Modus entscheidet, ob `before_agent_start` die Absicht liefert — der Print-Modus liefert es **auch**, aber nur **einmal** je Lauf |
| **V6** | context-mode nur im Labor-HOME | offen (R28) |
| **V7** | Kein MCP-Doppelimport | offen (R28) |
| **V8** | Vorregistriertes Protokoll mit Digest | offen (R28) |
| **V9** | Qualitätsprüfer V1–V3 unverändert | offen (R28) |
| **V10 (neu)** | **Die Absicht muss im Testmodus verfügbar sein.** Der R29-Prototyp liest die Absicht aus `before_agent_start`. Im Print-Modus (`-p`) feuert das Ereignis **einmal** — die Messung oben zeigt `beforeAgentStartCount: 1` bei genau diesem Modus. `[MESS]` | **gemessen**, aber im **Laborarm** des A/B/C/D-Laufs zu bestätigen |
| **V11 (neu)** | **Arm C und Arm D müssen dieselbe Werkzeugmenge haben, bis auf die Range-Parameter.** Das Restore-Werkzeug von Arm C hat fünf zusätzliche optionale Parameter und eine längere Beschreibung. Diese Differenz ist Teil der Behandlung und muss **gemessen** werden (Schemabytes je Request), nicht geschätzt. | **offen** — die Messung ist mechanisch, braucht aber den Harness des Laufs |
| **V12 (neu)** | **Die Nutzungsintegrität muss auch für die *V1*-Arme gelten.** V1 schreibt in den Store und veröffentlicht einen Auszug; das ändert die Zahl der Bytes im Kontext, nicht die Abrechnung. Aber: mehr Bytes im Prompt → mehr Cache-Read. Beide Größen sind zu berichten. | offen |

### 7.4 Die Entscheidung

> **NO-GO für Live-Benchmarks.**

Unverändert aus R28 §8.2 (N1) und bestätigt durch den R27-QF1-Befund: ein
Lauf über dieser Lücke liefert **untere Schranken**, keine Zahlen.

### 7.5 Der separate, eng begrenzte Folgeauftrag

Der S2-Befund ist **kein** Teil dieses Prototyps. Er braucht einen eigenen,
engen Auftrag — **nicht** diesen:

> **Folgeauftrag TK-14/S2-1 — die Abrechnung der Permits in der Disposal-Phase.**
> *Gegenstand:* der Transport (`packages/mco-adapter-omp/src/tk15-benchmark-transport.js`)
> und die Session-Logik. *Umfang:* die Permit-Abrechnung muss **jeden** Permit
> genau einmal abrechnen — bei Antwort, bei `AbortSignal` **oder** bei
> `close()`; die Disposal-Phase muss **offene Permits drainen**, bevor die
> Sitzung endet; die drei Klassen müssen getrennt bleiben. *Nicht im Umfang:*
> die MCO-Kompression, die Auswahl, die Benchmark-Protokolle, die
> Providerkonfiguration. *Nachweis:* ein **offline** Test mit einem
> Loopback-Mock, der einen Request beim Disposal abbricht und prüft, dass die
> Abrechnung **genau einmal** und **korrekt klassifiziert** erfolgt; danach
> die Bedingung V1 aus R28 §6.1 als erfüllt melden.

---

## 8. Liefergegenstand 7 — die Entscheidung

### 8.1 Ist V1 bereit für einen späteren kontrollierten A/B/C/D-Versuch?

> **Ja — für die Vorbereitung. Nein — für den Lauf selbst.**

Begründung:

| Prüfpunkt | Befund |
|---|---|
| Der Prototyp **funktioniert** isoliert | ✅ 10/10 Adapter-Tests, 14/14 Kern-Tests, 11/11 Vergleichstests |
| Er funktioniert im **echten** OMP-Host | ✅ 6/6 native Abnahmen gegen 18.22.0 |
| Er ist **standardmäßig abgeschaltet** | ✅ `MCO_V1_DEFAULT_ENABLED = false`, Laborbindung |
| Er **verschlechtert** den bestehenden Pfad nicht | ✅ 745/745 Adapter-Tests (10 neu), 613/613 Kern-Tests (14 neu), 486/486 Repository-Tests (11 neu) |
| Er ist **verlustfrei** | ✅ Auszug = Kopie gespeicherter Bytes; Restore byteweise |
| Der bestehende Pfad ist **unbeschädigt** | ✅ 10/10 native Abnahmen des R22 grün; `verify` **2 018/2 018** über 136 Dateien |
| Er **hält die Fakten** | ✅ 29/29 im Offline-Korpus |
| Er überträgt **weniger Bytes** | ✅ −56,7 % gegen das Original, −38,1 % gegen MCO heute |
| Er ist **deterministisch und lokal** | ✅ keine LLM-, keine Netzwerk-, keine Clock-Abhängigkeit |
| Der **Live**-Effekt ist gemessen | ❌ **nein** — und ohne Provider nicht messbar |
| Die **Usage-Integrität** ist geklärt | ❌ **nein** — S2 offen |
| Die **Werkzeugschema-Differenz** ist gemessen | ❌ **nein** — V11 |

### 8.2 Die GO-/NO-GO-Tabelle

| # | Gegenstand | Entscheidung | Begründung |
|---|---|---|---|
| G1 | **GO** für den kontrollierten A/B/C/D-**Vorbereitungslauf** (Protokoll, Dry-Run des Laborarms B, Schemabytes messen, `n` registrieren) | GO | alle Offline-Bedingungen erfüllt; der Lauf selbst bleibt NO-GO |
| G2 | **GO** für den Snapshot als verbindliche Grundlage des nächsten Laufs | GO | Zahlen geprüft, Digest manifestiert, Originale unverändert |
| G3 | **GO** für MCO-V1 als Arm C des Vier-Arm-Designs | GO | Arm C ist werkzeugneutral und veröffentlicht einen Auszug; Arm D bleibt MCO heute |
| N1 | **NO-GO** für den Live-Benchmark | NO-GO | V1 (S2) offen — ein Lauf liefert untere Schranken |
| N2 | **NO-GO** für die Produktivfreigabe | NO-GO | `RELEASE_TRUST_BASIS = null`; B-01…B-09 unverändert offen |
| N3 | **NO-GO** für die Installation von context-mode | NO-GO | Elastic-2.0, Fremdarchitektur, Auftragsgrenze |
| N4 | **NO-GO** für die Erweiterung der Strategie-Schicht | NO-GO | R28 §8.2 N4; der Prototyp **misst** sie, er erweitert sie nicht |
| N5 | **NO-GO** für eine Wirksamkeitsaussage | NO-GO | alle Zahlen sind Bytes und Fakten; eine Token-Aussage wäre erfunden |

### 8.3 Der nächste Schritt, in dieser Reihenfolge

1. **TK-14/S2-1** (der enge Folgeauftrag aus §7.5) — die Permit-Abrechnung in
   der Disposal-Phase.
2. Das **vorregistrierte Protokoll** für A/B/C/D mit Digest, inklusive der
   vorregistrierten Fallzahl `n` und der Messung der Schemabytes je Arm.
3. Der **Dry-Run des Laborarms B** (context-mode) mit dem Nachweis, dass der
   Replace-Pfad den Host erreicht.
4. Erst dann die **neue menschliche E3-Freigabe** und der Lauf.

**Zwischen Schritt 1 und 4 wird kein Providerrequest gestellt.**

---

## 9. Anhang

### 9.1 Die neuen Artefakte

| Pfad | Art |
|---|---|
| `docs/development/tk14-r29-mco-v1-architecture.md` | M1-Spezifikation |
| `docs/development/tk14-r29-mco-v1-report.md` | dieser Bericht |
| `scripts/tk14-r29-snapshot.mjs` | Schritt 0: Snapshot + Manifest + Zahlenprüfung |
| `scripts/tk14-r29-intent-probe.mjs` | die Intentionsmessung gegen die gepinnte Runtime |
| `scripts/tk14-r29-offline-compare.mjs` | der A/B/C-Vergleich |
| `scripts/tk14-r29-v1-native-acceptance.mjs` | die native Abnahme von V1 gegen die gepinnte Runtime |
| `fixtures/tk14-r29-v1-native-acceptance.ts` | die Erweiterung der nativen Abnahme (Labor, V1 an) |
| `fixtures/tk14-r29-intent-probe.ts` | die Sonde (Formen, nie Inhalte) |
| `packages/mco-core/src/selection/{chunker,salience,selector,index}.js` | der Kern von V1 |
| `packages/mco-adapter-omp/src/tk14-mco-v1.js` | die Hostbindung von V1 |
| `packages/mco-core/test/tk14-r29-selection.test.mjs` | 14 Tests |
| `packages/mco-adapter-omp/test/tk14-r29-mco-v1.test.mjs` | 9 Tests |
| `test/tk14-r29-offline-compare.test.mjs` | 11 Tests |

**Der Snapshot** liegt außerhalb des Repositorys (`/work/mco-R29-snapshot`), weil
er ein **Analyseartefakt** ist, kein Quelltext. Er ist read-only und über
`MANIFEST.sha256` prüfbar.

### 9.2 Die Belegverzeichnis-Kurzform

**MCO** — `packages/mco-core/src/core-e2e.js:44,100,128,165,315` ·
`packages/mco-core/src/store/seam.js:541` · `packages/mco-core/src/store/ref.js` ·
`packages/mco-core/src/compression/contracts.js:293` ·
`packages/mco-core/src/compression/strategies/line-rules.js:34,180,301` ·
`packages/mco-core/src/compression/strategies/dense-lines.js:154` ·
`packages/mco-core/src/selection/chunker.js:115` ·
`packages/mco-core/src/selection/salience.js:79,128` ·
`packages/mco-core/src/selection/selector.js:224,262` ·
`packages/mco-core/src/selection/index.js:91,170,207` ·
`packages/mco-adapter-omp/src/tk14-mco-v1.js:96` ·
`packages/mco-adapter-omp/src/tk12-reference-adapter.js:134,283,362,493,577,699,772` ·
`packages/mco-adapter-omp/src/tk12-omp-extension.js:220,415,666,684` ·
`packages/mco-adapter-omp/src/tk11-safe-mode.js:20,202` ·
`packages/mco-adapter-omp/src/tk15-benchmark-transport.js` (unverändert)

**Dokumente** — `docs/development/tk14-r28-context-mode-architecture-comparison.md:924-932`
(R28 §9.2), `:803-816` (M3), `:620-635` (Vorbedingungen), `:820-860` (GO/NO-GO) ·
`/work/mco-R29-snapshot/r27-qf1/offline-audit-r27-qf1.md` (§A, §B, §C) ·
`docs/development/tk14-r27-readiness-report.md` · `docs/development/tk14-r22-release-blockers.md`

### 9.3 Was in diesem Auftrag **nicht** getan wurde

- Kein Providerrequest. Kein Live-Test. Kein Benchmarklauf.
- Keine Installation von context-mode — weder global noch in ein Labor-HOME.
- Keine Änderung an `/work/mco-R27QF1-results/`, `/work/mco-R27-results/`,
  `/work/mco-R27QF1-ledger/`, `/work/mco-R27QF1-state/` oder
  `/work/mco-R27QF1-workspaces/` — **nur gelesen**.
- Keine Änderung an `artifacts/tk14-r24/`, `artifacts/tk14-r27/`.
- Keine Änderung an Providerbudget, Sicherheits-Gates oder Stop-Regeln.
- Kein Push, kein Merge, kein Release.
- `RELEASE_TRUST_BASIS = null` — unverändert.
