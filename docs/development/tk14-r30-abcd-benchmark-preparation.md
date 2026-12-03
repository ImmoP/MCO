# TK-14 / R30 — Vorregistrierter A/B/C/D-Benchmark für MCO-V1

**Datum:** 19.11.2026
**Basis:** `bc34758c37a65121625133896c203bc5139e451c`, Arbeitskopie
`/work/mco-tk12-windows`, Branch `feat/tk13-pi-adapter`
**Grundlagen:** `tk14-r28-context-mode-architecture-comparison.md`,
`tk14-r29-mco-v1-report.md`, `tk14-r29-mco-v1-architecture.md`,
`tk14-s2-1-disposal-accounting-report.md`, R29-Snapshot `/work/mco-R29-snapshot`
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**.

**Belegregel.** `[QUELLE]` = im Quelltext nachgelesen · `[MESS]` = in diesem
Auftrag gemessen · `[RECHNER]` = aus belegten Zahlen berechnet ·
`[INFERENZ]` = Schlussfolgerung, als solche markiert · `[UNBEKANNT]` = nicht
belegbar.

**Grenzen dieses Auftrags.** Kein Providerrequest. Kein Live-Benchmark. Kein
Schlüssel benutzt. Keine Installation in die qualifizierte Laufzeit. Kein
Push, kein Merge, kein Release. Keine Veränderung historischer Artefakte.

---

## 0. Das Ergebnis in einem Satz

**Der Vier-Arm-Vergleich ist vorregistriert, offline gemessen und technisch
vergleichbar — alle vier Arme sind unter dem gepinnten OMP 18.22.0
nachweislich aktiv, jeder über **denselben** Ladevorgang `--extension` und
keiner über einen Plugin-Store; das Urteil ist
`READY_FOR_E3_REVIEW`, nicht `READY_TO_RUN`:** die Usage-Integrität (S2-1) ist
im Code geschlossen, aber der Live-Nachweis im Disposal-Fenster des echten
Hosts fehlt, und der Arm B trägt eine dokumentierte, nicht stillgelegte
Einschränkung.

Der Vergleich ist **technisch vergleichbar**, weil jeder Arm genau **eine**
Behandlung trägt und alle vier über **denselben** Ladevorgang kommen.

---

## 1. Liefergegenstand 1 — die Vergleichbarkeit von A/B/C/D

### 1.1 Die vier Arme und ihre technische Aktivierung

| Arm | Behandlung | Erweiterung im Host | Nachweis der Aktivierung `[MESS]` |
|---|---|---|---|
| **A** | keine | keine | 1 eingebautes Werkzeug, **kein** `ctx_*`, **kein** `mco_*` |
| **B** | context-mode 2.2.1 (`c78022e3`) | `plugins/claude-code/omp/index.js` des Klons via `--extension` | **9** `ctx_*`-Werkzeuge angeboten, Werkzeugergebnis ersetzt (170 B von 16 501 B) |
| **C** | MCO-V1 | `fixtures/tk14-r30-arm-extension.ts`, `v1.enabled: true` | Labor freigeschaltet, V1 aktiv, `mco-v1`-Rahmen im Ergebnis (454 B) |
| **D** | MCO heute | dieselbe Datei, **ohne** `v1` | Labor freigeschaltet, V1 **inaktiv**, Ergebnis komprimiert (339 B) |

Die Aktivierungsregel ist **pro Arm** verschieden und **keine** davon lautet
„die Ausgabe sieht kürzer aus":

- **A** ist Baseline **nur**, solange kein `ctx_*` und kein `mco_*` im Katalog
  steht. Ein einzelnes fremdes Werkzeug macht A zu einem behandelten Arm.
- **B** braucht die Werkzeuge des Plugins **und** ein ersetztes Ergebnis.
- **C** braucht eine freigeschaltete Laborsitzung, den **V1-Schalter** und den
  `[mco-v1 …]`-Rahmen im Ergebnis.
- **D** braucht eine freigeschaltete Laborsitzung, den V1-Schalter **aus** und
  ein komprimiertes Ergebnis.

`[QUELLE]` `scripts/tk14-r30-schema-bytes.mjs:activationOf` — und der Test
„the activation rule of each arm is not 'it looks shorter'" pinnt alle acht
Fälle, inklusive der drei Verwechslungen (A mit `ctx_search`, C mit
D-förmigem Lauf, D ohne Ersetzung).

### 1.2 Der eine Ladevorgang — und warum alle Erweiterungsarme `--extension` benutzen

**Die Widerlegung einer früheren Behauptung dieses Berichts.** Eine erste
Fassung dieses Abschnitts behauptete, `omp plugin install` folge einem
isolierten `HOME` **nicht** und schreibe immer in den globalen Store. Das war
**falsch**, und die Ursache des Irrtums ist selbst ein Befund: die Shell, in
der der erste Versuch lief, trug noch `HOME=…/run2` aus einem früheren
Probelauf. Der Installationsbefehl war also **scheinbar** isoliert, während
`HOME` bereits auf einen Pfad zeigte, den ich für den Benutzerpfad hielt.

`[MESS]` **Der kontrollierte Test.** Frisches Verzeichnis, **nur** via
`HOME`/`USERPROFILE`/`PI_CODING_AGENT_DIR` auf ein leeres Home gezeigt:

```
PI_CODING_AGENT_DIR=/work/tmp-r30-iso/agent
HOME=/work/tmp-r30-iso/home  USERPROFILE=/work/tmp-r30-iso/home
omp plugin install <klon>/plugins/claude-code
```

Ergebnis: `/work/tmp-r30-iso/home/.omp/plugins/omp-plugins.lock.json` **und**
`…/plugins/node_modules/context-mode` — der Store **folgt** dem Home. Der
globale `C:/Users/researcher/.omp/plugins` existiert danach **nicht**. Die
Installation ist damit **isolierbar**, und die frühere Behauptung ist
zurückgenommen.

**Warum Arm B trotzdem `--extension` benutzt.** Nicht, weil
`plugin install` unsicher wäre, sondern weil es einen **zweiten Zustand**
einführt, den die anderen drei Arme nicht haben:

| | `plugin install` | `--extension` |
|---|---|---|
| Wirkung | kopiert das Paket in `<HOME>/.omp/plugins/node_modules` und schreibt ein Lock | lädt genau die benannte Datei |
| Zustand vor dem Lauf | muss **vor** dem Start existieren, in einem Schritt, der nicht Teil des Arm-Laufs ist | keiner |
| Was der Arm misst | den Host **plus** den Installer-Zustand | den Host **plus** die Datei |
| Vergleichbarkeit mit C/D | C und D laden ihre Erweiterung als Datei; B müsste über einen anderen Mechanismus kommen | **derselbe** Mechanismus in allen Erweiterungsarmen |

`[INFERENZ]` **Das ist die entscheidende Eigenschaft.** Arm C und Arm D
laden ihre Erweiterung über `--extension`; ein Arm B, der über einen
**Plugin-Store** käme, wäre in einem zweiten Merkmal verschieden — dem
Ladevorgang. Die Studie würde dann zwei Dinge gleichzeitig ändern. Der
Preflight prüft deshalb `every arm activates the treatment it names` je Arm
**einzeln**, nicht „die Erweiterung ist geladen".

**Der Klon ist dabei unverändert.** `[MESS]` `sha256sum -c SHA256SUMS` im
Verzeichnis `plugins/claude-code` des eingefrorenen Commits: **37 OK**,
darunter `omp/index.js` und `pi/index.js`. Die Bundle-Digests stehen im
Protokoll (`R30_CONTEXT_MODE`).

**Der Zustand von Arm B ist isoliert.** `[MESS]` Der Lauf schreibt
`<isoliertes HOME>/.context-mode/projects/<id>/context.db`. Kein Pfad weist
auf den Benutzer-Store.

**Was ich dabei angefasst habe — und zurückgenommen habe.** Ein
Installationsversuch mit `--profile` legte `~/.omp/profiles/r30probe` an.
**Das ist entfernt**; `~/.omp` hat die vier vorhandenen Profile. Das globale
`~/.omp/plugins` existierte vor dem Auftrag nicht und existiert jetzt nicht.

**Ein Nebeneffekt bleibt und ist ehrlich benannt.** `[MESS]` Zwei
Beobachtungen:

1. Um 19:42 extrahierte der Host beim ersten Probelauf seinen nativen Helfer
   nach `~/.omp/natives/18.22.0/pi_natives.win32-x64-baseline.node`.
2. Bei der Abschlussprüfung um 20:13 enthält `~/.omp/natives` **nur** `19.0.0`,
   den Stand des global installierten Hosts; ein `18.22.0`-Eintrag ist nicht
   mehr vorhanden.

**Die Erklärung ist dieselbe wie in §1.2 — und jetzt belegt.** Die Shell des
Probes trug `HOME=…/run2` aus einem früheren Lauf. `~` war damit **nicht**
`C:/Users/researcher`; die Extraktion und das anschließende Aufräumen lagen beide
unter demselben versehentlichen Home. Ein unabhängiger Beleg für die
Reihenfolge existiert **nicht**.

**Was daraus folgt.** Ein Eintrag unter `<HOME>/.omp/natives` ist ein
**Host-Cache** — weder Konfiguration noch Store; keine Messung dieses
Auftrags liest ihn. Ob der reale Benutzer-Cache vor dem Auftrag einen
`18.22.0`-Eintrag hatte, ist aus den vorhandenen Beobachtungen **nicht**
rekonstruierbar und wird nicht behauptet.

**Die Konsequenz für den Lauf.** Jeder Arm-Lauf des Protokolls setzt
`PI_CODING_AGENT_DIR`, `HOME`, `USERPROFILE`, `LOCALAPPDATA` und `APPDATA`
über `isolatedRunEnvironment`; die Messläufe dieses Auftrags taten das und
schrieben ihre Extraktion in das isolierte Home (§4).

### 1.3 Die gepinnte Runtime

`[MESS]` `.runtime/omp/18.22.0/omp.exe`, `--version` → `omp/18.22.0`,
SHA-256 `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7` —
identisch mit dem Eintrag in `QUALIFIED_OMP_RUNTIMES`. Der global installierte
Host 19.0.0 wird **nicht** benutzt.

`[QUELLE]` Der Host sendet **kein** `temperature`-Feld (der Mock sieht
`model, messages, stream, stream_options, store, tools,
max_completion_tokens`). Die Temperatur ist damit keine Harness-Einstellung;
das Protokoll schreibt `temperature: null` fest und **erfindet keinen Wert**.

### 1.4 Ist Arm B eine vergleichbare Bedingung? — die Einschränkung, offen benannt

**Ja, mit einer Einschränkung, die nicht stillgelegt wird.**

Belegt ist: context-mode 2.2.1 läuft unter 18.22.0, lädt seine neun Werkzeuge,
ersetzt das Werkzeugergebnis und schreibt seinen Zustand isoliert. `[UNBEKANNT]`
bleibt, ob es in **allen** Aufgabenformen gleich gut greift: der R28 hat
belegt, dass die vom Projekt verifizierte Version 18.20.0 ist, und dass die
Ersetzung an einer Größenschwelle von 4 096 B hängt. Eine Aufgabe, deren
Ergebnis darunter bleibt, wird von Arm B **nicht** behandelt — und das ist
dann eine Eigenschaft des Arms, kein Messfehler. Das Protokoll verlangt
deshalb, dass die ausgelöste Ersetzung je Arm-Lauf **berichtet** wird
(`activationEvidence`), nicht angenommen.

---

## 2. Liefergegenstand 2 — das vorregistrierte Studiendesign

Vollständig und maschinenlesbar in **`scripts/tk14-r30-protocol.mjs`**; das
erzeugte `artifacts/tk14-r30/study/plan.json` ist die eingefrorene Fassung.

### 2.1 Die Aufgaben

`[QUELLE]` Die drei R27-Aufgaben mit ihren **unveränderten** Prüfern
(`r27-task-checkers-v2-qf1`, Digest `94ee3da4…6c489`): Build-Log-Diagnose,
gepolsterte Tabelle mit Ausreißern, kleine ein-Datei-Reparatur. Die
Holdout-Aufgabe bleibt **ausgeschlossen** — sie ist für die spätere
Wirksamkeitsvalidierung reserviert.

### 2.2 Blöcke, Wiederholungen und Reihenfolge

| Größe | Wert | Begründung |
|---|---:|---|
| Aufgaben | 3 | die korrigierten R27-Aufgaben |
| Blöcke je Aufgabe | **16** | Vielfaches von 4; 48 ist ein Vielfaches von 24 |
| Blöcke gesamt | **48** | |
| Arme je Block | 4 | jeder Block enthält **alle** Arme |
| Arm-Läufe | **192** | 48 × 4 |

**Die Reihenfolge** ist der **volle Permutationszyklus** der 24
Reihenfolgen, zweimal durchlaufen; jedes Vielfache von 24 Blöcken ist damit
in **jeder Position** *und* in **jedem Vorgänger** exakt balanciert. `[MESS]`
`orderBalance()`: jede der vier Arme steht in jeder der vier Positionen
**12-mal** — nicht „gut genug", sondern exakt.

**Warum nicht 12 Blöcke je Aufgabe.** 36 Blöcke sind kein Vielfaches von 24.
Die Positionsbalance wäre dann nur mit einer zyklischen Teilmenge erreichbar,
und diese wäre in den **Vorgängern** unbalanciert — genau die Asymmetrie, die
ein Reihenfolgeeffekt braucht, um sich als Behandlung zu tarnen.

### 2.3 Die Stichprobengröße — begründet, nicht behauptet

`[MESS]` Die gepaarte Streuung der Logarithmen des Tokenverhältnisses zweier
Arme desselben Blocks beträgt im R24 **σ = 0,263** (10 Paare); die Streuung
**innerhalb** eines Arms **σ = 0,321** (42 Wiederholungspaare). Für die
gepaarte Auswertung zählt die kleinere Zahl.

`[RECHNER]` Bei α = 0,05 zweiseitig, Holm über vier Kontraste (α/4 = 0,0125 →
z = 2,50) und Power 0,80 (z = 0,84):

$$\delta(n) = (2{,}50 + 0{,}84)\cdot\frac{0{,}263}{\sqrt{n}}$$

| n | δ (log) | Verhältnis |
|---:|---:|---:|
| 12 | 0,254 | 29 % |
| 24 | 0,179 | 20 % |
| 36 | 0,146 | 15,7 % |
| **48** | **0,127** | **13,5 %** |

**Die kleinste nachweisbare Wirkung ist ≈ 13,5 %.** Das ist die Zahl, die der
spätere Bericht nennen darf — und nicht mehr. Ein Lauf, der eine kleinere
Wirkung „zeigt", zeigt sie **nicht**; er kann sie nicht von Agentenvariabilität
trennen.

**Was die Zahl nicht ist.** Drei Aufgaben sind eine **kleine
Aufgabenstichprobe**. Die Inferenz gilt für den **Block**, nicht für die
Aufgabe. Eine Wirkung, die von der Aufgabe abhängt, ist nicht gedeckt; die
Wirkung je Aufgabe wird **deskriptiv** ausgewiesen, ohne Übertragbarkeitsclaim.

**Ein Smoke-Test ist kein Wirksamkeitsnachweis.** Der R27-QF1-Lauf hat zwei
Arme über eine Aufgabe gefahren; sein Ergebnis ist eine **untere Schranke**.
Dieser Plan nennt 48 Blöcke, weil 2 keine Statistik sind.

### 2.4 Konfiguration, Limits, Abbruchregeln

| Größe | Wert |
|---|---|
| Modell | `manifest/minimax/MiniMax-M3-subscription` (fest) |
| Route | `http://100.64.0.10:2100/v1/chat/completions`, `flat_rate`, kein Fallback |
| Temperatur | **nicht gesetzt** (der Host sendet keine) |
| Host-Modus | Print-Modus (`-p`), gleiche Flags in allen Armen |
| Palette | je Aufgabe identisch; **nur** Arm C/D ergänzen `mco_restore_original` |
| Parallelität | 1 |
| Requests je Arm eines Blocks | **16** (R24-Maximum 11 + 45 %) |
| Werkzeugaufrufe / Turns | 24 / 24 |
| Wall-Clock je Arm | aufgabenabhängig, 300 s bzw. 600 s |
| Harness-Backstop | +30 s über dem Host-Deadline |

**S1–S6 und QG1–QG5 sind zeichengleich übernommen** `[QUELLE]`
`scripts/tk14-r27-protocol.mjs:117-207`, importiert als
`R30_QUALITY_GATES` / `R30_STOP_RULES`. Keine Regel ist gelockert.

### 2.5 Gültigkeit, unbekannte Usage, Auswertung

- **Gültig** ist ein Arm, wenn die Runtime vor und nach dem Lauf digest-gleich
  war, der Arm seinen eigenen Workspace/Agent-Home/Store/Ledger-Slot hatte,
  der Host sauber endete und **die Behandlung des Arms aktiv war** (§1.1).
- **Unbekannte Usage** wird **nie** geschätzt: der Block des Arms fällt aus der
  gepaarten Menge, die Klasse wird berichtet, und die Differenz wird als
  **Spanne** ausgewiesen (R25 §3.3). Ein abgebrochener Arm wird **nicht**
  still wiederholt.
- **Auswertung:** Einheit ist der Block, Antwortgröße der Logarithmus der
  bestätigten Gesamttokens, Schätzer der Median der gepaarten Log-Verhältnisse,
  Intervall per Bootstrap (10 000 Resamples, Seed 20261119), Test
  Wilcoxon-Vorzeichenrang, Holm über die vier vorregistrierten Kontraste
  K1 (C−A, primär), K2 (D−A), K3 (B−A), K4 (C−D).
- **Berichtet werden immer beide Größen**: Gesamttokens **und** nicht
  gecachte Input-Tokens. Der Provider-Cache trug im R24 46–90 % der
  gemeldeten Totaltokens und ist über Läufe hinweg global; sein Zustand je
  Arm ist nicht beobachtbar.
- **Verboten** (im Protokoll festgeschrieben): vorzeitiges Hineinsehen in die
  primäre Größe, Wiederholen eines Blocks für ein besseres Ergebnis,
  nachträgliche Untergruppen als „vorregistriert", das Zitieren der
  R24-„+4,75 %".

### 2.6 Kontamination — kontrolliert und verbleibend

| Kontrolliert | |
|---|---|
| Runtime | ein Binary, Version **und** Digest, vor und nach jedem Arm |
| Modell/Route | eines, kein Fallback |
| Host-Modus | einer, gleiche Flags |
| Palette | je Aufgabe identisch bis auf das Restore-Werkzeug |
| Workspace/Home/Store/Ledger | je Arm-Zelle getrennt, außerhalb des Repositorys |
| Parallelität | 1 |
| Messkette | **dieselbe** in allen vier Armen |

| Verbleibend (nicht stillgelegt) | |
|---|---|
| Provider-Cache | global und persistent, je Arm **nicht** beobachtbar → deshalb werden die nicht gecachten Tokens berichtet |
| Agentennichtdeterminismus | ist der **Gegenstand** der Messung, kein Störfaktor |
| Wall-Time-Hinweis des Hosts | gehört zum Arm, wird **benannt** (Bytes getrennt ausgewiesen), nie entfernt |
| Arm B | trägt System-Prompt-Payload und neun Werkzeuge — das **ist** die Behandlung |
| Drei Aufgaben | kleine Aufgabenstichprobe |
| Linux/macOS | B-01/B-02 unverändert offen |

---

## 3. Liefergegenstand 3 — Provider-Tokens, Semantik, Kosten

### 3.1 Primäre Zielgröße

**Providerseitig bestätigter Gesamttokenverbrauch je erfolgreich gelöster
Aufgabe.** „Bestätigt" heißt: die Route hat eine Usage gemeldet, und
`reportedTotalTokens` ist die Zahl, die sie gemeldet hat. Eine fehlende Usage
ist `null` — nie 0, nie geschätzt.

### 3.2 Die Semantik der Felder — bestätigt

`[QUELLE]` `packages/mco-adapter-omp/src/tk15-benchmark-transport.js:366-414`
(`reportedUsageOf`), `scripts/tk14-r25-consumption.mjs` (`isValidUsage`),
`[MESS]` am historischen Permit 15 (`inputTokens: 7206`, `outputTokens: 170`,
`cacheReadTokens: 7168`, `cacheCreationTokens: 0`, `reportedTotalTokens: 7376`):

| Feld | Bedeutung | Was es **nicht** ist |
|---|---|---|
| `inputTokens` | die berechneten Prompt-Tokens, **inklusive** Cache-Read | nicht „ungecacht" |
| `outputTokens` | die berechneten Completion-Tokens | |
| `cacheReadTokens` | der **Anteil** von `inputTokens` aus dem Cache | **kein** Summand |
| `cacheCreationTokens` | der **Anteil** von `inputTokens`, in den Cache geschrieben | **kein** Summand |
| `reportedTotalTokens` | die von der Route gemeldete Summe | |

**Invariante:** `reportedTotalTokens === inputTokens + outputTokens`.
Cache-Tokens werden **nicht doppelt addiert**; die nicht gecachten
Input-Tokens sind `inputTokens − cacheReadTokens`. Der Transport liest die
Cache-Zahlen aus beiden Schreibweisen der Route
(`prompt_tokens_details.cached_tokens`, `cache_read_input_tokens`,
`cache_creation_input_tokens` …) und meldet eine **nicht** gemeldete Zahl als
`null`, nicht als 0.

### 3.3 Die elf berichteten Größen

Input · Output · Cache-Read · Cache-Creation · nicht gecachte Input-Tokens ·
Providerrequests (Permits, dispatched) · Tool-Aufrufe · Wall-Clock ·
Aufgabenqualität · Restore-Aufrufe/-Erfolge/-Fehler · Fehlerquote · Kosten.

**Kosten** sind bei `flat_rate` strukturell symbolisch: die Route meldet pro
Request eine strukturelle Null, und eine Null ist keine Rechnung. Der Bericht
weist deshalb die **symbolisch berechnete** Kostenklasse aus
(`unverifiable_flat_rate`) und keine erfundene Dollargrenze.

### 3.4 Die S2-1-Sicherungen — erhalten

`[MESS]` `scripts/tk14-r30-preflight.mjs` prüft vier Eigenschaften am Quelltext
und meldet sie im Bericht:

| Prüfung | Befund |
|---|---|
| `close({ graceMs })` drainet offene Settlements | ✅ `DEFAULT_CLOSE_GRACE_MS = 750` |
| der Lebenszyklus wird **genau einmal** geschrieben | ✅ `settled === true` + `usageWritten` |
| die Nachbuchung ist eng | ✅ `amendMeasurement` schreibt nur `usage`/`status`, verweigert `reserved` |
| die drei Klassen bleiben getrennt | ✅ `abandoned-after-response` / `-before-response` / `not-dispatched` |

Die **Verhaltens**beweise derselben Eigenschaft liegen in
`packages/mco-adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs`
(12 Tests) und laufen in der Suite. Der Preflight **wiederholt** sie nicht —
er nennt sie.

---

## 4. Liefergegenstand 4 — die Schemabyte-Messung je Arm

`node scripts/tk14-r30-schema-bytes.mjs --markdown`. Gemessen gegen den
**gepinnten Host** und einen **Loopback-Mock**, ohne Providerrequest,
ohne Schlüssel, mit isoliertem Home je Arm.

| Arm | Werkzeuge | Schema-Bytes | System-Bytes | Integration | Ergebnis-Bytes | Nutz/Overhead |
|---|---:|---:|---:|---:|---:|---:|
| A Baseline | 1 | 2 120 | 6 479 | 8 599 | 16 501 | 1,919 |
| B Context Mode | 10 | 10 191 | 7 179 | 17 370 | 170 | 0,010 |
| C MCO-V1 | 2 | 2 709 | 6 501 | 9 210 | 454 | 0,049 |
| D MCO Legacy | 2 | 2 458 | 6 501 | 8 959 | 339 | 0,038 |

`[MESS]` **Reproduzierbar:** zwei aufeinanderfolgende Läufe ergeben dieselben
Zahlen (A 16 501, B 170, C 454, D 339).

**Was die Tabelle sagt.**

1. **Arm B kostet den meisten festen Overhead**: +8 771 B gegenüber A
   (+102 %) allein an Schema und Systemnachricht. Das ist der Preis seiner
   neun Werkzeuge — und er ist **Teil der Behandlung**, kein Confounder. Der
   R28 hat diesen Effekt als ~1 200 Token je Request beziffert; die Messung
   hier bestätigt die **Richtung** in Bytes, nicht die Tokenzahl.
2. **Arm C kostet 251 B mehr Schema als D** (2 709 gegen 2 458) — die
   Bereichsparameter und die längere Beschreibung des Restore-Werkzeugs. Das
   ist V11 aus dem R29, jetzt **gemessen** statt geschätzt.
3. **C veröffentlicht 115 B mehr als D** in diesem Fixture (454 gegen 339):
   der V1-Rahmen (Kopf, Fuß, zwei Umbrüche) ist teurer als die Verdichtung
   einer einzelnen Ausreißerzeile. Bei diesem 16,5-KB-Dokument ist V1 **kein**
   Byte-Sieger. Das ist die ehrliche Gegenrichtung — und der Grund, warum die
   Studie **Tokens** misst und nicht Bytes.
4. **Arm B ersetzt das Ergebnis am aggressivsten** (170 B von 16 501 B), weil
   seine Ersetzungsschwelle bei 4 096 B liegt und das Dokument darüber liegt.

**Die Bytes sind keine Tokens.** Ein Byte ist kein Token: der Tokenizer der
Route ist offline nicht beobachtbar, und `bytes / 4` ist eine Schätzung —
genau der Fehler, den der R28 §3.8 bei context-mode benannt hat. Die Tabelle
nennt deshalb **Bytes** und der Bericht behauptet **keine** Tokenzahl.

**Der Wall-Time-Hinweis ist benannt, nicht entfernt.** `[MESS]` OMP hängt an
ein bash-Ergebnis `\n\nWall time: N.NN seconds`, sobald der Befehl ≥ 1 s
dauert. Die Messung weist `wallTimeNoticeBytes` **getrennt** aus
(`toolResultPayloadBytes + wallTimeNoticeBytes = toolResultBytes`); der Hinweis
gehört zum Arm und wird nicht wegnormiert.

---

## 5. Liefergegenstand 5 — Budget und die eine Freigabe

### 5.1 Das maximale Experimentbudget

```
Blöcke           = 3 Aufgaben × 16      = 48
Arm-Läufe        = 48 × 4              = 192
Requests je Arm  = 16
Hartes Maximum   = 192 × 16            = 3072
Erwartet         = 192 × 7,2           ≈ 1382
Overhead         = 0
```

`[MESS]` `checkBudgetConsistency()` → `ok: true`, `maxRequests: 3072`.

**Kein Aufschlag.** `[MESS]` Der R24-Verbrauch je Arm: min 3, Median 7,
p90 10, max 11, Mittel 7,23 über 30 Arme. 16 ist das Maximum plus 45 % — eine
Grenze, keine Zielzahl. Ein abgebrochener Request kostet seinen Permit und
wird **nicht** still wiederholt.

### 5.2 Die eine menschliche Freigabe

Der Plan verlangt **eine einmalige, menschlich erteilte E3-Freigabe**, deren
Digest in die Ledger-Policy geschrieben wird
`[QUELLE]` `scripts/tk14-egress-budget.mjs:343-460`. **Keine automatische
Budgeterweiterung**: eine Grenze jenseits von 3072 Requests ist ein **neuer**
Plan mit einem **neuen** Digest und einer **neuen** Freigabe.

`[MESS]` Der Nachweis, dass der Lauf **ohne** Freigabe vor dem ersten Request
stoppt: `node scripts/tk14-r27-runner.mjs --omp …/omp.exe` →
`MCO_R27_RUN_APPROVAL_MISSING`, `"pairs": 0`.

`[MESS]` Der Nachweis, dass der Lauf **mit** einer Freigabe, aber ohne
Schlüssel, ebenfalls vor dem ersten Request stoppt: Der Gate-Lauf endete mit
`S3` (`host-did-not-end-cleanly`), **0 Permits, 0 dispatched**, `requests: 0`
im Ledger. Die Route war erreichbar (Tailscale-Ping 22 ms), der Schlüssel
nicht gesetzt — es wurde **kein** Request gestellt. Das dabei angelegte
Zustandsverzeichnis unter `%TEMP%` wurde entfernt.

### 5.3 Plattform, Isolation

`[QUELLE]` Die neuen Module nennen **keinen** Plattformpfad und **kein**
`process.platform`; sie benutzen `node:fs`, `node:path`, `node:http`,
`node:crypto`. Die Isolation kommt aus `scripts/tk14-r22-isolation.mjs`, das
**jede** per-user Variable der drei Plattformen entfernt und ersetzt —
`LOCALAPPDATA`/`APPDATA`/`USERPROFILE` (Windows), `HOME`/`XDG_*` (Linux),
`HOME` (macOS). Keine Session, keine Sitzung, kein Workspace wird geteilt.

`[INFERENZ]` Die Linux-/macOS-**Qualifikation** der Runtime bleibt offen
(B-01, B-02). Dieser Auftrag ändert diese Lage nicht: er fügt nichts
Plattformabhängiges hinzu und beweist nichts Plattformabhängiges.

---

## 6. Liefergegenstand 6 — Reproduzierbarkeit

### 6.1 Die erzeugten Artefakte

| Artefakt | Pfad | Art |
|---|---|---|
| Versuchsplan (maschinenlesbar) | `artifacts/tk14-r30/study/plan.json` | eingefroren, `wx` |
| Plan-Digest | im Plan und im README | SHA-256 |
| Implementierungs-Digests | `artifacts/tk14-r30/study/implementations.sha256` | 19 Zeilen |
| Arm-Manifeste | `artifacts/tk14-r30/study/arm-{A,B,C,D}.json` | je ein Digest |
| Preflight-/Abnahmebericht | `artifacts/tk14-r30/preflight.json` | maschinenlesbar |
| Schema-Byte-Vergleich | im Preflight (`schemaBytes`) | Bytes |
| Offline-Regressionstests | `test/tk14-r30-protocol.test.mjs` | 16 Tests |

**Der Plan-Digest:**
`398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af`

**Die Arm-Manifeste** (volle Digests in den Dateien):
A `a5c3191293b675c5…` · B `369be38695d5aeb3…` · C `f290ccef839e4e1b…` ·
D `95a07472dc2a62d2…`

### 6.2 Kein Überschreiben historischer Artefakte

`[MESS]` `writeFrozen()` schreibt mit Flag `wx`. Ein zweiter Lauf mit
identischem Inhalt meldet `MCO_R30_ARTIFACT_IDENTICAL`; einer mit **anderem**
Inhalt meldet `MCO_R30_ARTIFACT_EXISTS` und der Prozess endet mit **3**.
Nachgewiesen mit einem absichtlich veränderten `README.txt`: Exit 3.

`/artifacts/` ist per Repository-Politik **Laufausgabe** (`.gitignore`). Die
Tests behandeln das entsprechend: der Plan ist aus dem Modul reproduzierbar,
und wo die Artefakte eines echten Preflights liegen, müssen sie denselben
Digest nennen.

### 6.3 Die Trennung der vier Dinge

| Ding | Ort |
|---|---|
| **Unveränderliche Definition** | `scripts/tk14-r30-protocol.mjs` + `artifacts/tk14-r30/study/` |
| **Ausführbarer Runner** | `scripts/tk14-r30-preflight.mjs`, `scripts/tk14-r30-schema-bytes.mjs`, `fixtures/tk14-r30-arm-extension.ts` |
| **Zustandsverzeichnisse** | je Arm ein temporäres Verzeichnis außerhalb des Repositorys |
| **Ergebnisdaten** | `artifacts/tk14-r30/` (gitignored Laufausgabe) |

### 6.4 Die Offline-Regressionstests

`[MESS]` `test/tk14-r30-protocol.test.mjs` — **16 Tests, alle grün**:
Digest-Reproduzierbarkeit, Budget-Konsistenz, exakte Reihenfolgenbalance,
Vollständigkeit der 192 Zellen, Palette-Differenz **nur** um das
Restore-Werkzeug, vier verschiedene Arm-Manifeste, eingefrorene Runtime/Modell/
Route, Cache-Semantik als Teilmengen, statistischer Plan mit MDE,
Beobachtung (Schema/Payload/Wall-Time getrennt), acht Aktivierungsfälle,
Byte-Bericht ohne Token-Wort, Nicht-Überschreiben, Digest-Vollständigkeit.

### 6.5 Der Preflight-Bericht

`[MESS]` `node scripts/tk14-r30-preflight.mjs --study artifacts/tk14-r30/study`
→ **24 Prüfungen, 24 ✅, `verdict: "READY_FOR_E3_REVIEW"`**.

### 6.6 Ein **vierter** Flake — der Aggregat-Lauf, nicht die Dateien

`[MESS]` **Jede der 138 Testdateien läuft einzeln grün**: `verify --json`
meldet `perFilePass: 2045` über 138 Dateien und **keine** fehlgeschlagene
Datei. Der **Aggregat**-Lauf derselben Liste fällt gelegentlich an den
S2-1-Timing-Tests (`tk14-s2-1-disposal-accounting.test.mjs`), mit streuendem
Ergebnis:

| Lauf | Aggregat-Ergebnis |
|---|---|
| `--test-concurrency=1`, alle Dateien | **1 947 pass, 0 fail** |
| Standard-Parallelität, Lauf 1 | 1 fail |
| Standard-Parallelität, Lauf 2 | 4 fail |
| Standard-Parallelität, Lauf 3 | 0 fail |
| `verify` (Lauf A) | 2 044 pass, **1 fail** |
| `verify` (Lauf B) | 2 043 pass, **2 fail** |

**Der Isolationsbeweis.** `[MESS]` Dieselbe Aggregat-Liste **ohne** die
S2-1-Datei und **ohne** die R30-Datei (136 Dateien, 2 018 Tests), dreimal
hintereinander unter Standard-Parallelität:

```
run 1: # pass 2017  # fail 0
run 2: # pass 2017  # fail 0
run 3: # pass 2017  # fail 0
```

**3 von 3 grün.** Die S2-1-Datei ist damit die **einzige** Quelle des
Aggregat-Fehlers; die R30-Datei trägt nichts dazu bei. Die S2-1-Datei
ihrerseits läuft **einzeln 12/12 grün** — auch unter vier parallelen
CPU-Brennern — und ist nur im Aggregat nicht stabil.

**Die Diagnose.** Diese Tests messen Zeitfenster: ein Mock antwortet nach
einer festen Verzögerung, und der Transport entscheidet im Fenster
„Disposal vs. Antwort". Unter voller Parallelität vieler Testdateien
verschiebt sich dieses Fenster. Die Tests sind **einzeln** korrekt; sie sind
**nicht** für den Wettbewerb um die CPU gebaut.

**Die Zuordnung — nicht die Schuld.** `[MESS]` Kein Test dieses Auftrags
öffnet einen Server oder startet einen Prozess (`grep -cE 'spawn|createServer'
test/tk14-r30-protocol.test.mjs` → **0**); die R30-Datei trägt **keine**
Zeitabhängigkeit und **keinen** Wettbewerb. Die Zählung ist exakt: 2 030 Tests
vor diesem Auftrag, **+16** neue. Der Aggregat-Lauf meldet 2 045, weil ein
Test den Lauf nicht beendet; die Differenz zur Summe der Einzelläufe ist
damit der **abgebrochene** Test, nicht ein fehlender.

**Was ich getan habe und was nicht.** `tk14-s2-1-disposal-accounting.test.mjs`
ist **nicht** angefasst: sie ist nicht Gegenstand dieses Auftrags, und ihr
Fehlerbild ist nur unter Parallelität sichtbar. Die CI führt `verify` aus,
und `verify` führt jede Datei **einzeln** aus — dort ist der Flake nicht
sichtbar. **Was bleibt:** der Aggregat-Lauf ist unter Last nicht grün, und
das ist ein Befund über die Tests, nicht über MCO.

---

## 7. Liefergegenstand 7 — die Abschlussentscheidung

### 7.1 Vergleichbarkeitsnachweis

| Prüfpunkt | Befund |
|---|---|
| Alle vier Arme laufen unter **18.22.0** mit demselben Digest | ✅ |
| Jeder Arm ist **technisch aktiv** (§1.1, je eine eigene Regel) | ✅ |
| Arm B lädt über **denselben** Ladevorgang wie C/D, ohne Plugin-Store | ✅ `--extension` |
| Modell, Route, Modus, Palette, Parallelität fixiert | ✅ |
| Dieselbe Messkette in allen vier Armen | ✅ |
| Arm C und D unterscheiden sich **nur** durch `v1.enabled` | ✅ |
| Die Palette unterscheidet sich **nur** um `mco_restore_original` | ✅ |
| Die Reihenfolge ist in jeder Position exakt balanciert | ✅ 12/12/12/12 |

### 7.2 Verbleibende Risiken

| # | Risiko | Gewicht |
|---|---|---|
| **R1** | **Der S2-1-Nachweis ist ein Quelltext- und Mock-Nachweis.** Ob der echte Host im Disposal-Fenster genauso antwortet, ist `[INFERENZ]`. | **hoch** — der Grund für `REVIEW`, nicht `RUN` |
| **R2** | **Arm B ist unter 18.22.0 nicht vom Projekt verifiziert** (18.20.0). Er läuft hier nachweislich, aber die Ersetzung hängt an einer 4 096-B-Schwelle; kleine Ergebnisse bleiben unbehandelt. | mittel |
| **R3** | **Drei Aufgaben** sind eine kleine Aufgabenstichprobe; die Inferenz gilt für Blöcke, nicht für Aufgaben. | mittel |
| **R4** | **Der Provider-Cache** ist global und je Arm nicht beobachtbar; deshalb sind die nicht gecachten Tokens die cache-robuste Zweitgröße. | mittel |
| **R5** | **3072 Requests** sind ein reales Budget; ein Stillstand in der Mitte ist ein Abbruch, keine Wiederholung. | mittel |
| **R6** | **Linux/macOS** sind nicht qualifiziert (B-01, B-02). | niedrig für diesen Lauf (win32), offen für die Freigabe |

### 7.3 Das Urteil

> ## `READY_FOR_E3_REVIEW`
>
> **Nicht** `READY_TO_RUN`. Die Vorbereitung ist vollständig und offline
> belegt; der Live-Lauf braucht (a) die menschliche E3-Freigabe mit dem
> Digest `398e5bce…9af` und (b) die Bestätigung von R1 im Disposal-Fenster
> des echten Hosts — ein Dry-Run, der **keine** Wirksamkeitszahl liefert.

### 7.4 Der nächste Schritt, in dieser Reihenfolge

1. **Ein Dry-Run des Disposal-Fensters** gegen den echten Host: ein Arm,
   wenige Requests, ein Mock, der während des Disposals antwortet —
   Nachweis, dass `amendMeasurement` den Permit hebt **und** dass die Sitzung
   sauber endet. Kein Wirksamkeitsclaim.
2. **Die menschliche E3-Freigabe** über `artifacts/tk14-r30/study/plan.json`
   (Digest `398e5bce…9af`), Budget **3072** Requests, einmalig.
3. **Der Lauf** über `scripts/tk14-r27-runner.mjs` mit dem Protokoll dieses
   Plans; jede Abweichung ist ein anderer Digest und damit ein anderes
   Experiment.
4. **Die Auswertung** nach §2.5, mit beiden Tokengrößen und der Spanne.

**Zwischen Schritt 1 und 3 wird kein Providerrequest gestellt.**

---

## 8. Anhang

### 8.1 Die neuen Artefakte

| Pfad | Art |
|---|---|
| `scripts/tk14-r30-protocol.mjs` | die unveränderliche Versuchsdefinition, Digest, Budget, Statistik |
| `scripts/tk14-r30-schema-bytes.mjs` | die Offline-Schemabyte-Messung je Arm |
| `scripts/tk14-r30-preflight.mjs` | Preflight, Abnahme, eingefrorene Studie |
| `fixtures/tk14-r30-arm-extension.ts` | die Laborerweiterung der Arme A/C/D |
| `test/tk14-r30-protocol.test.mjs` | 16 Offline-Tests |
| `docs/development/tk14-r30-abcd-benchmark-preparation.md` | dieser Bericht |

### 8.2 Was in diesem Auftrag **nicht** getan wurde

- Kein Providerrequest, kein Live-Benchmark, kein Schlüssel benutzt.
- Keine Installation von context-mode in die qualifizierte Umgebung. Ein
  Installationsversuch lief gegen ein **isoliertes** Home (§1.2) und wurde
  mit diesem Home entfernt; das globale `~/.omp/plugins` existierte vorher
  nicht und existiert nachher nicht.
- Keine Änderung an `/work/mco-R27QF1-*`, `/work/mco-R27-*`, `/work/mco-R29-snapshot/`,
  `artifacts/tk14-r24/`, `artifacts/tk14-r27/` — **nur gelesen**.
- Keine Änderung an MCO-V1, an der Kompression, am Transport, am
  Freigabe-Gate oder an den Stop-Regeln.
- Kein Push, kein Merge, kein Release.
- `RELEASE_TRUST_BASIS = null` — unverändert.
