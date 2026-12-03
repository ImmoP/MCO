# TK-14-R13 — Controlled Replay Reproducibility

**Datum:** 16.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `4bf1f4c3c61f` (plus die uncommitted R12-Sicherheitsgates
des Arbeitsbaums)
**Plattform:** Windows x64, Node v24.18.0
**OMP-Host des Laufs:** `omp/18.20.3`, sha256
`753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`
(die freigegebene Version; sie liegt seit dem Update des Hosts am
16.11.2026 um 16:34 Uhr als `omp.exe.1794843271560.15032.0.bak` im
OMP-Verzeichnis — siehe §8.5). **Installiert** ist inzwischen `omp/18.21.0`
(sha256 `2880d63e…`); die Vorbereitung wurde gegen **beide** Hosts
geprüft.

**Neue Dateien:**

- `scripts/tk14-r13-reproducibility.mjs` — der **R13-Einstiegspunkt**: der
  Plan der drei Paare, das **persistente** Egress-Ledger, die
  Abbruchbedingungen, die Auswertung und der Offline-Preflight
- `packages/mco-adapter-omp/test/tk14-r13-reproducibility.test.mjs` — die
  **20 Offline-Tests** (Abschnitt 7)
- `fixtures/tk14-r13-ledger-child.mjs` — der Kindprozess, der die
  prozessübergreifende Wirkung des Budgets belegt
- `docs/development/tk14-r13-reproducibility-plan.md` — dieses Dokument

**Geänderte Dateien:**

- `scripts/tk14-egress-budget.mjs` — das **persistente Ledger**
  (`PersistentEgressBudget`) als Zweitimplementierung neben dem
  In-Memory-Ledger
- `scripts/tk14-controlled-context-replay.mjs` — der Transport wartet auf
  das Ledger (`await`), damit beide Ledgers am selben Gate arbeiten
  können; **keine** Änderung an Kontext, Aufgabe, Parametern oder Route

**Laufartefakte:** `artifacts/tk14-r13/live.json` (der Live-Lauf, **sechs**
externe Modellaufrufe), `artifacts/tk14-r13/egress-ledger/` (das
persistente Ledger: `policy.json`, `permits/0000.json` … `permits/0005.json`,
`probes/0000.json`), `artifacts/tk14-r13/offline-preflight.json` (der
Preflight gegen den freigegebenen Host, **kein** Providerkontakt),
`artifacts/tk14-r13/offline-preflight-omp-18.21.0.json` (derselbe Preflight
gegen den installierten Host — identische Reproduktion des Originalarms),
`artifacts/tk14-r10/live-e3-9.json` (unverändert, der Referenzlauf Nr. 9)

## 1. Ergebnis

**Status: der Live-Lauf ist gelaufen — unter der E3-Freigabe Nr. 10 vom
16.11.2026. Die Tokenersparnis hat sich in allen drei Paaren
reproduziert; die Auswertung steht in §8.5.**

Der Auftrag verlangt drei unabhängige kontrollierte Realmodell-A/B-Paare,
um die erstmals beobachtete Tokenersparnis zu reproduzieren, und
ausdrücklich **zunächst ausschließlich den Offline-Preflight**. Dieser
Stand ist erreicht:

1. **Der Benchmark ist eingefroren und nachvollziehbar.** Der Originalarm
   des Referenzlaufs Nr. 9 wird **byteweise** reproduziert: gleiche
   Request-sha256 (`ef3481db…`), gleiche 41 181 Request-Byte, gleiche
   39 325 Byte Fixture. Der komprimierte Arm ist **modulo der
   sitzungsgebundenen Store-Referenz** reproduzierbar; die Abweichung ist
   benannt und quantifiziert (Abschnitt 2.3).
2. **Drei Paare in der vorgeschriebenen Reihenfolge** sind vorbereitet:
   Original/MCO, MCO/Original, Original/MCO — jeder Arm mit **einer**
   Anfrage und einer **frischen, isolierten** Konversation.
3. **Das gemeinsame Egress-Budget** über alle drei Paare ist vorhanden
   **und prozessübergreifend wirksam**. Das war in der vorhandenen
   Implementierung **nicht** der Fall: das R11-Ledger lebte im Speicher
   eines Prozesses. Es ist jetzt persistent (Abschnitt 4).
4. **Die Abbruchbedingungen** sind implementiert und getestet: unbrauchbare
   Antwort, fehlende Provider-Usage, Qualitätsverlust. Alle bis dahin
   angefallenen Messwerte und Ledger-Einträge bleiben erhalten.
5. **Die Auswertung** berechnet absolute und relative Tokenveränderung je
   Paar, den Median der relativen Veränderungen, die Spannweite, die
   Veränderung der nicht gecachten Tokens und die Qualitätsunterschiede.
   Ergebnis Nr. 9 wird **getrennt** als historischer Referenzwert
   ausgewiesen.

**Der Offline-Stand, auf dem der Live-Lauf aufsetzte** — kein
Live-Provideraufruf, keine eigenständig angenommene E3-Freigabe, kein
Push, kein Merge, keine GitHub Actions, keine Installation.

**Der Live-Lauf (E3-Freigabe Nr. 10 vom 16.11.2026) hat den Versuch
abgeschlossen:** **3 von 3** Paaren gültig, **kein** Abbruch, **keine**
Kompensation, **exakt sechs** externe Modellaufrufe über das persistente
Ledger. Die Tokenersparnis hat sich **reproduziert** (Median **76,45 %**,
Spannweite 76,23 % – 76,56 %), die Antwortqualität ist in **allen sechs**
Armen unverändert (vier Fehlerorte, vier Meldungen), ein Reihenfolgeeffekt
ist **nicht** messbar. Der historische Referenzwert des Laufs Nr. 9
(79,22 %) steht **getrennt** daneben. §8.5 führt die Auswertung vollständig.

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
weiteren Provideraufrufe.** Die E3-Freigabe Nr. 10 ist **verbraucht**.

## 2. Der eingefrorene Benchmark

### 2.1 Was unverändert verwendet wird

| # | Bestandteil | Quelle |
| --- | --- | --- |
| 1 | Controlled Context Replay (Kontexte, Aufgabe, Generierungsparameter, Platzierung) | `scripts/tk14-controlled-context-replay.mjs`, unverändert |
| 2 | Response Contract | `scripts/tk14-response-contract.mjs`, unverändert |
| 3 | Egress-Ledger | `scripts/tk14-egress-budget.mjs`, erweitert um die persistente Variante |
| 4 | Korrigierter HTTP-Transport | `scripts/tk14-http-body.mjs` + R12-Transport, unverändert |
| 5 | Route | `manifest/minimax/MiniMax-M3-subscription`, `flat_rate`, **kein** Fallback |
| 6 | Nachrichtenformat | `text` (`outputModality: text`, `stream: false`) |
| 7 | Platzierung des Tool-Outputs | `tool` (Index 3, Rolle `tool`) — die Form des Referenzlaufs |
| 8 | R3-Log-Fixture | 39 325 Byte, sha256 `189f36db…` |
| 9 | Komprimierte Ausgabe | die **tatsächlich vom MCO-Host veröffentlichte** Ausgabe (`--source=host`) |
| 10 | Kompressionsstrategie | unverändert (`log`) |

**Die Kompressionsstrategie wurde nicht angefasst.** Der Preflight
verwendet den Produktionspfad des Produkts; die Strategie wird nur
**gelesen** und protokolliert.

### 2.2 Die Nachvollziehbarkeit des Referenzlaufs

Der Referenzlauf ist **Nr. 9** (`artifacts/tk14-r10/live-e3-9.json`). Seine
Werte sind als **Konstanten** in `scripts/tk14-r13-reproducibility.mjs`
festgeschrieben (`R13_REFERENCE`) und werden gegen **zwei** Quellen
geprüft: gegen das gespeicherte Artefakt und gegen die **frische**
Zubereitung des Laufs.

| Größe | Referenz Nr. 9 | frische Zubereitung | Urteil |
| --- | --- | --- | --- |
| Artefakt: `ok`, `providerCalls` | `true`, 2 | — | **bestätigt** |
| Artefakt: Route / Fallback | `minimax`/`direct`, `fallbackIndex: null` | — | **bestätigt** |
| Artefakt: Egress-Ledger | 2 Versuche, 0 blockiert | — | **bestätigt** |
| Artefakt: Qualität | beide Arme `solved` | — | **bestätigt** |
| Payload | 39 325 Byte, `189f36db…` | 39 325 Byte, `189f36db…` | **identisch** |
| Originalarm: Request-sha256 | `ef3481db…` | `ef3481db…` | **identisch** |
| Originalarm: Request-Bytes | 41 181 | 41 181 | **identisch** |
| Originalarm: Tool-Output-Bytes | 39 325 | 39 325 | **identisch** |
| Originalarm: Nachrichtenstruktur | 4 Nachrichten, Rollen `system`/`user`/`assistant`/`tool` | **identisch** | **identisch** |
| Komprimierter Arm: Tool-Output-Bytes | 6 476 | 6 476 | **identisch** |
| Komprimierter Arm: Request-Bytes | 7 692 | 7 692 | **identisch** |
| Komprimierter Arm: Request-sha256 | `a4dbde7d…` | `fd9cd3f7…` | **abweichend — erklärt** (§2.3) |

### 2.3 Die eine Abweichung: die sitzungsgebundene Store-Referenz

Der **veröffentlichte** Text des komprimierten Arms beginnt mit einer
Zeile `[mco-ref:…]`. Diese Zeile nennt den Store-Eintrag der Sitzung,
die den Text erzeugt hat, und sie ist **sitzungsgebunden**: sie ändert
sich von Lauf zu Lauf, weil der Store-Pfad ein temporärer Pfad ist.

Die Folge ist **eine** Abweichung vom Referenzbenchmark:

| Abweichung | Größe | Erklärung |
| --- | --- | --- |
| Request-sha256 des komprimierten Arms | — | der Request enthält den veröffentlichten Text und damit die Referenzzeile; deren **Inhalt** ist sitzungsgebunden und deshalb nie gleich |
| Länge der Referenzzeile | **21 Byte** zwischen dem Wirt-Pfad und dem hermetischen Pfad | die Referenz nennt den Store-Pfad der Sitzung; die Pfade sind unterschiedlich lang |

Die Abweichung ist **keine Instabilität des Experiments**: sie ist eine
Eigenschaft des Sitzungsbindungsmechanismus und sie ist in §15.4 des
R10-Berichts bereits dokumentiert. Der Nachweis der Reproduzierbarkeit
des komprimierten Arms läuft deshalb über den **Text ohne die
Referenzzeile**:

| Größe | Host-Pfad | hermetischer Pfad | Urteil |
| --- | --- | --- | --- |
| Text ohne Referenz, Bytes | 6 281 | 6 281 | **identisch** |
| Text ohne Referenz, sha256 | `0762b7b3…` | `0762b7b3…` | **identisch** |

Der Crosscheck ist der von R10 bekannte: der **Wirt-Pfad** (der echte
OMP-Prozess mit der echten Laborextension) gegen den **hermetischen
Pfad** (der Produktionskern mit dem Safe-Patch-Produzenten). Beide
erzeugen denselben Inhalt — der Unterschied ist ausschließlich die
sitzungsgebundene Referenz.

**Für dieses Experiment ist das unkritisch:** alle drei Paare tragen
denselben vorbereiteten Text, alle sechs Requests sind damit **byteweise
identisch** zu den jeweils zwei Requests des Referenzlaufs (bis auf die
Referenzzeile). Die Vergleichbarkeit **innerhalb** des Experiments ist
vollständig; die Vergleichbarkeit **über** Läufe hinweg gilt für den
Originalarm exakt und für den komprimierten Arm modulo der Referenzzeile.

**Zur Länge:** die Länge der Referenzzeile kann zufällig mit dem
Referenzlauf übereinstimmen — im Wirt-Pfad dieses Laufs sind es 6 476
Byte, genau wie in Lauf Nr. 9. Das ist eine **Koinzidenz**, kein Nachweis:
gemessen wird die Übereinstimmung des **Inhalts** ohne die Referenzzeile,
und die ist in beiden Zubereitungen identisch (`0762b7b3…`).

### 2.4 Weitere Prüfungen des Preflights

| Prüfung | Ergebnis |
| --- | --- |
| Die Kontexte unterscheiden sich nur an **einer** Stelle | `identicalExceptToolOutput: true`, `differences: []` |
| Der komprimierte Text trägt alle **vier** Fehlerorte und **vier** Meldungen | `sufficient` (R3-Prüfung, unverändert) |
| Die Route ist die gepinnte Abo-Route | `minimax`/`direct`/`MiniMax-M3`, `fallbackIndex: null` |
| Provider-Kontakte des Preflights | **0** |

### 2.5 Die 217 Byte zwischen dem achten und dem neunten Lauf

Der achte Lauf (`artifacts/tk14-r10/live-e3-8.json`) und der neunte Lauf
(`artifacts/tk14-r10/live-e3-9.json`) tragen **verschiedene** native
Request-Bodies: 40 964 Byte mit sha256 `e0777020…` gegen 41 181 Byte mit
sha256 `ef3481db…`. Die Differenz von **217 Byte** ist kein Geheimnis und
kein Zufall: sie ist der **Strukturunterschied der Platzierung**.

| Feld | Lauf Nr. 8 | Lauf Nr. 9 / R13 | Byte |
| --- | --- | --- | --- |
| `messages[0]` — Systemanweisung | `system`, 213 Byte | `system`, 213 Byte | **0** |
| `messages[1]` — Aufgabe | `user`, 267 Byte | `user`, 267 Byte | **0** |
| `messages[2]` | `user` mit dem Tool-Output | `assistant` mit dem vorgeschriebenen Tool-Call (`content: null`, `tool_calls[0]`: `call_mco_r10_bash_0001`, `bash`, `{"command":"cat test-run.log"}`) | **+176** |
| `messages[3]` | — | `tool` mit `tool_call_id` und dem Tool-Output | **+40** |
| Array-Trennzeichen (3 → 4 Nachrichten) | — | ein zusätzliches `,` | **+1** |
| **Summe** | **40 964** | **41 181** | **+217** |

Die Rechnung ist mit dem eigenen Builder des Repositories nachgerechnet
(`buildReplayMessages`, `contextMeta`): beide Bodies sind aus denselben
Literalen gebaut, und ihre sha256-Summen sind `e0777020…` und `ef3481db…`.

**Was sich nicht geändert hat:**

| Größe | Lauf Nr. 8 | Lauf Nr. 9 / R13 | Urteil |
| --- | --- | --- | --- |
| **Anweisungen** (`REPLAY_SYSTEM`) | 213 Byte | 213 Byte | **unverändert** |
| **Aufgabe** (`REPLAY_TASK`) | 267 Byte | 267 Byte | **unverändert** |
| **Modellparameter** (`REPLAY_GENERATION`) | `temperature 0`, `top_p 1`, `max_tokens 1024`, `stream false` | identisch | **unverändert** |
| **Modell** | `minimax/MiniMax-M3-subscription` | identisch | **unverändert** |
| **Tool-Output** (Originalarm) | 39 325 Byte, sha256 `189f36db…` | 39 325 Byte, sha256 `189f36db…` | **unverändert, byteweise identisch** |

**Folgerung:** die 217 Byte verändern **weder** die Anweisungen **noch** die
Modellparameter **noch** den eigentlichen Tool-Output. Sie sind der
Transportrahmen der **treuen** Platzierung (`tool`) gegenüber der
**Rückfall**-Platzierung (`text`) — der achte Lauf benutzte `text`, weil
die Route auf eine `tool`-Rolle noch nicht verlässlich antwortete.

**Für die Vergleichbarkeit:**

- **innerhalb** dieses Experiments ist der Vergleich **vollständig** — alle
  drei Paare benutzen die Platzierung `tool`, und der Originalarm ist in
  allen drei Paaren byteweise derselbe Request (`ef3481db…`, 41 181 Byte);
- **über** die Läufe Nr. 8 und Nr. 9 hinweg wäre ein Vergleich **nicht**
  belastbar, weil die Platzierung eine **Variable** war;
- der Lauf Nr. 9 und dieser Versuch sind **durch** die identischen
  41 181 Byte direkt vergleichbar.

Der Nachweis ist **nicht** geschätzt: er ist die Nachrechnung mit dem
eigenen Request-Bauer des Repositories.

## 3. Die drei A/B-Paare

### 3.1 Der Plan

| Paar | 1. Arm | 2. Arm | Anfragen | Zweck |
| --- | --- | --- | --- | --- |
| 1 | Original | MCO | 2 | Referenzlage wie Lauf Nr. 9 |
| 2 | **MCO** | **Original** | 2 | **Reihenfolge-Effekt** |
| 3 | Original | MCO | 2 | Wiederholung der Referenzlage |
| **Summe** | | | **6** | |

Die Reihenfolge ist ein **Konfundierungsfaktor**: der zweite Arm eines
Paares kann von einem Prefix profitieren, den der erste Arm warm
gehalten hat. Paar 2 stellt deshalb den MCO-Arm **voran**. Die Position
des Arms **innerhalb** des Paares wird im Artefakt mitgeführt
(`position`), damit ein Reihenfolgeeffekt sichtbar wird und nicht
verschwindet.

Der Plan ist eine Funktion (`pairPlan()`) und keine Konfiguration: sechs
Schritte, **ein** Request je Schritt.

### 3.2 Die Isolation der Konversation

Jeder Arm ist eine **frische, isolierte Konversation**:

- eine **eigene** Konversationskennung (`tk14-r13-p1-native-1` …), im
  Artefakt geführt;
- **null** übernommene Nachrichten (`carriedMessages: 0`);
- ein **eigen** gebauter Request-Body — der Body wird für jeden Arm
  erneut aus dem vorbereiteten Text gebaut, nicht wiederverwendet;
- **eine** Anfrage (`requests: 1`).

Die Kennungen sind paarweise verschieden; ein Arm erbt nichts vom
vorherigen.

### 3.3 Innerhalb eines Paares identisch

Innerhalb eines Paares — und über alle drei Paare hinaus — sind
**identisch**: die Aufgabenstellung (267 Byte), die Systemnachricht
(213 Byte), das Modell (`minimax/MiniMax-M3-subscription`), die
Generierungsparameter (`temperature 0`, `top_p 1`, `max_tokens 1024`,
`stream false`), die Platzierung des Tool-Outputs (Index 3, Rolle `tool`)
und die Nachrichtenstruktur (4 Nachrichten). **Eine** Stelle unterscheidet
sich: der Inhalt des Tool-Outputs. Die Prüfung `compareReplayContexts`
(R10, unverändert) stellt das vor jedem Lauf fest.

## 4. Das gemeinsame Egress-Budget

### 4.1 Der Befund: das alte Budget war nicht prozessübergreifend

Das R11-Ledger (`EgressBudget`) war ein **In-Memory**-Objekt: der Zähler
begann bei null in jedem Prozess. Drei Prozesse hätten also je **zwei**
Requests ausgegeben — **sechs** statt der erlaubten **sechs** über das
ganze Experiment hinweg betrachtet zwar gleich, aber ein **Neustart**
hätte ein **frisches** Budget gekauft: nach einem Paar in einem Prozess
hätte ein zweiter Prozess wieder sechs Requests ausgegeben können.

Die Vorgabe verlangt genau das nicht: „Das Budget muss auch über mehrere
aufeinanderfolgende Pilot-Prozesse hinweg wirksam bleiben." **Falls dies
mit der vorhandenen Implementierung nicht gewährleistet ist, offline
korrigieren und testen."**

### 4.2 Die Korrektur: das persistente Ledger

`scripts/tk14-egress-budget.mjs` enthält jetzt **zwei** Ledgers:

| | `EgressBudget` | `PersistentEgressBudget` |
| --- | --- | --- |
| Geltung | ein Prozess | **eine Serie von Prozessen** |
| Zähler | im Speicher | **auf der Platte** |
| Freigabe | E3-Token + menschliche Entscheidung | identisch |
| Limit | ganzzahlig, positiv | identisch, **zusätzlich** in der Policy der Ablage fixiert |
| Nebenläufigkeit | synchron, ein Slot je Aufrufer | exklusive Dateierzeugung, der Verlierer gibt den Slot zurück |
| API | synchron | asynchron |

Der Aufbau der Ablage:

```text
artifacts/tk14-r13/egress-ledger/
  policy.json        Limit und Freigabe-Digest des Experiments
  permits/0000.json  ein File je verbrauchtem Request
  probes/0000.json    die Named-Probes (Tailscale-Routennachweis)
  refusals/0000.json  die verweigerten Permits
```

Das File je Request ist der **atomare** Mechanismus: `wx` erzeugt eine
Datei nur einmal. Ein Request, der im Rennen um den letzten Slot
verloren geht, **gibt den Slot zurück, bevor der Request den Rechner
verlässt** — der Zähler zählt Requests, nicht Permits.

Die **Policy** bindet das Experiment: ein späterer Prozess mit einem
anderen Limit oder einer anderen Freigabe wird mit
`MCO_R11_EGRESS_LEDGER_MISMATCH` **abgewiesen**. Zwei Budgets in einer
Ablage sind nicht möglich.

### 4.3 Die Grenzen des Budgets

| Grenze | Wert | Durchsetzung |
| --- | --- | --- |
| Externe Modellaufrufe **insgesamt** | **6** | das persistente Ledger, über alle Paare und alle Prozesse |
| Requests je Arm | **1** | der Plan des Experiments; kein Arm wird wiederholt |
| Provider-Probes | **0 zusätzliche** | der R10-Transport kennt keine; der Routennachweis ist **namentlich** geführt und ist **kein** Modellaufruf |
| Retries | **0** | der R12-Transport versucht es nicht erneut und folgt keinem Redirect |
| Fallback-Routen | **0** | `checkRoute` bricht bei einem Fallback-Index ungleich 0 ab |
| Eigenständige Abfrage über `curl` oder `node -e` | **0** | prozedural; es gibt keinen zweiten Pfad zum Provider im Repository |

**Der Offline-Nachweis der Sechs-Grenze** läuft auf einer **Wegwerf-
Ablage**: sechs Permits werden erteilt, das siebte wird mit
`MCO_R11_EGRESS_LIMIT_REACHED` verweigert — ohne Socket, ohne Provider.
Die Ablage des Experiments bleibt unberührt.

**Der Nachweis der prozessübergreifenden Wirkung** ist ein **echter
Kindprozess** (`fixtures/tk14-r13-ledger-child.mjs`): er verbraucht ein
Permit derselben Ablage, der Elternprozess öffnet dieselbe Ablage
danach und findet den verbrauchten Request — der siebte Request wird
verweigert.

### 4.4 Was das Budget nicht leisten kann

Es kann keinen Request begrenzen, der **nicht** durch es läuft. Ein
Operator, der die Route aus einer Shell mit `curl` anspricht, liegt
außerhalb jeder Kontrolle dieses Repository; das ist eine **prozedurale**
Grenze und wird als solche dokumentiert.

## 5. Die Abbruchbedingungen

| # | Bedingung | Kennung | Folge |
| --- | --- | --- | --- |
| 1 | Der Draht ist nicht lesbar (Body nicht dekodierbar, Strom abgeschnitten) | `MCO_R12_*` | **Stopp.** Das Paar bleibt unvollständig, der Versuch bleibt im Ledger. |
| 2 | Der Provider verweigert (Status ≠ 2xx, Socket-Fehler) | `MCO_R10_PROVIDER_ERROR` | **Stopp.** |
| 3 | Die Route ist nicht die gepinnte Route (Drift, Fallback) | `PILOT_ROUTE_DRIFT`, `PILOT_ROUTE_FALLBACK_REJECTED` | **Stopp.** |
| 4 | Die Antwort ist kein `answered` (kein finaler Antworttext) | `MCO_R11_*` | **Stopp.** |
| 5 | Die Provider-Usage fehlt | `MCO_R10_USAGE_UNREPORTED` | **Stopp.** Die Tokenwerte bleiben **UNKNOWN**, nicht `0`. |
| 6 | Die Antwort kommt in einer anderen Modalität als `text` | `MCO_R13_OUTPUT_MODALITY_UNEXPECTED` | **Stopp.** Eine andere Modalität würde etwas anderes messen. |
| 7 | Die Qualität sinkt (ein Arm nennt nicht alle vier Orte **und** alle vier Meldungen) | `MCO_R13_QUALITY_GATE_FAILED` | Das Paar wird als **nicht erfolgreich** dokumentiert, der weitere Live-Lauf **stoppt zur Prüfung**. |

**Keine Kompensation.** Ein ungültiges Paar wird **nicht** wiederholt: ein
Wiederholungsversuch wäre eine zweite Messung derselben Sache mit einem
anderen Budget.

**Alles bleibt erhalten.** Beim Abbruch enthält das Artefakt

- die Messwerte jedes Arms, der geantwortet hat (Usage, Messung,
  Latenz, Qualität, Request- und Kontext-Hashes, Response-Evidenz);
- den Eintrag des fehlgeschlagenen Arms (Status, `outcome`, `code`,
  `reason`, `usage: null`);
- das vollständige Egress-Ledger mit **jedem** Versuch.

Das Qualitygate steht **nach** den technischen Kriterien: ein Arm, der
technisch misslang, wird als technischer Fehler geführt; ein Arm, der
technisch einwandfrei antwortete, aber die Aufgabe nicht löste, wird als
**Qualitätsverlust** geführt.

Die Qualitätsschwelle wird **je Arm** geprüft, nicht erst am Ende des
Paares: ein Paar, dessen erster Arm die Aufgabe nicht gelöst hat, ist
kein gültiger Vergleich — der zweite Arm würde einen Request für ein
unbrauchbares Ergebnis verbrauchen. Der Lauf stoppt dann nach diesem Arm.

## 6. Die Auswertung

### 6.1 Je Paar erfasst

| Größe | Quelle |
| --- | --- |
| Gesamttokens einschließlich Cache | `usage.total_tokens` (provider-gemeldet, **nie geschätzt**) |
| Input- und Output-Tokens | `usage.prompt_tokens`, `usage.completion_tokens` |
| Cache-Read und Cache-Creation | `usage.prompt_tokens_details.cached_tokens`, `usage.cache_creation_input_tokens` |
| Nicht gecachte Tokens | Input − Cache-Read (nur wenn die Cache-Einrechnung **rekonstruiert** wurde) |
| Aufgabenqualität | `checkTaskSuccess`: **vier** Fehlerorte, **vier** Fehlermeldungen |
| Latenz | die vom Harness gemessene Zeit |
| Request-/Response-Metadaten | Request-sha256, Request-Bytes, Nachrichtenstruktur, Status, `content-encoding`, Draht- und Body-Bytes, `finish_reason`, `answerSource` |
| Egress-Ledger | jeder Versuch mit Ziel und Ergebnis |
| Response- und Usage-Vollständigkeit | `usagePresent`, `totalsReported`, `cacheInclusionBasis` |

### 6.2 Aus den gültigen Paaren

- **Absolute Tokenveränderung je Paar:** Original − MCO (Gesamttokens).
- **Relative Tokenveränderung je Paar:** (Original − MCO) / Original.
- **Median** der paarweisen relativen Veränderungen (bei gerader Zahl der
  Mittelwert der beiden mittleren Werte).
- **Spannweite** der relativen und der absoluten Veränderung (Minimum,
  Maximum, Spanne).
- **Veränderung der nicht gecachten Tokens** je Paar, Median und Spannweite.
- **Qualitätsunterschiede** je Paar (Status beider Arme, Zahl der
  gefundenen Orte und Meldungen).

Ein Paar, das nicht **beide** Arme mit vollständiger Usage und gelöster
Aufgabe abgeschlossen hat, ist **nicht** Teil der Stichprobe. Es wird
**nicht** stillschweigend gemittelt, sondern im Feld `excluded` mit
Grund geführt.

### 6.3 Der historische Referenzwert

Ergebnis Nr. 9 wird **getrennt** ausgewiesen (`historicalReference`):

| Größe | Wert |
| --- | --- |
| Lauf | 9 (`artifacts/tk14-r10/live-e3-9.json`) |
| Gesamttokens Original / MCO | 11 245 / 2 337 |
| Absolute Veränderung | 8 908 Token |
| Relative Veränderung | 79,22 % |
| Veränderung der nicht gecachten Tokens | 9 060 Token (−82,4 %) |
| Qualität | beide Arme `solved` |
| `includedInSample` | **false** |

Der Wert steht **neben** der Stichprobe, nicht **in** ihr. Eine
Verschmelzung würde die Stichprobe verändern und würde die Einzelbeobachtung
als Wiederholung ausgeben.

## 7. Die Offline-Abnahme

### 7.1 Die ausgeführten Prüfungen

| Prüfung | Ergebnis |
| --- | --- |
| `npm run guard` | **PASS** — 5 Workspace-Pakete, Toolchain (**197** Dateien), CI-Matrix synchron |
| `npm run verify` | **PASS** — **98 Testdateien**, **1 530 Tests**, 0 Fehler |
| R13-Abnahmetests | **PASS** — **20/20** |
| R10-Replay-Tests | **PASS** — **27/27** (unverändert) |
| R11-Egress-Budget-Tests | **PASS** — **7/7** (unverändert) |
| R11-Response-Contract-Tests | **PASS** — **12/12** (unverändert) |
| R12-HTTP-Response-Tests | **PASS** — **21/21** (unverändert) |
| Native OMP-Hostintegration | **PASS** — `OVERALL PASS` (18/18) |
| Native Restore-Abnahme | **PASS** — **16 PASS**, 0 FAIL, 0 BLOCKED |
| R13-Offline-Preflight (Wirt-Pfad) | **PASS** — `providerCalls: 0`, alle fünf Prüfungen grün |

### 7.2 Die zusätzlich geforderten Prüfungen

| # | Prüfung | Test | Ergebnis |
| --- | --- | --- | --- |
| 1 | **Abwechselnde Arm-Reihenfolge** | „the arms alternate — the second pair starts with the MCO arm" | Die sechs Requests gehen in der Reihenfolge Original, MCO, **MCO**, Original, Original, MCO heraus; die Reihenfolge wird am **Inhalt** des Tool-Outputs der empfangenen Requests geprüft, nicht an einer Behauptung. |
| 2 | **Globale Sechs-Request-Grenze** | „the global limit of six requests holds", „the budget survives the end of the process" | Sechs Permits werden erteilt, das siebte wird verweigert; ein **Kindprozess** verbraucht ein Permit, der Elternprozess findet den Verbrauch und das siebte Permit wird verweigert. |
| 3 | **Stoppen bei ungültiger Antwort** | „the run stops after a technically unusable answer" | Der Mock antwortet mit einem Body, der kein Provider-Body ist: der Lauf stoppt nach **einem** Request, der zweite Arm des Paares wird **nicht** gestartet, der Versuch bleibt im Ledger. |
| 4 | **Stoppen bei fehlender Usage** | „the run stops when the provider reports no usage" | Der Mock lässt das Usage-Block weg: der Lauf stoppt nach **einem** Request, die Tokenwerte bleiben **UNKNOWN** (`null`), nicht `0`. |
| 5 | **Keine Weiterführung nach fehgeschlagenem Qualitätsgate** | „the run stops after a failed quality gate and does not continue" | Der Mock antwortet unvollständig: das Paar gilt als **nicht erfolgreich**, der Lauf stoppt, die Paare 2 und 3 werden **nicht** begonnen. |
| 6 | **Persistenz aller Ergebnisse bei Abbruch** | „every measurement and every ledger entry survives an abort" | Der erste Arm behält Usage, Messung, Latenz, Qualität und Request-Hash; der zweite Arm behält seinen Fehlerbefund; **beide** Versuche stehen im Ledger. |
| 7 | **Kein Request ohne Freigabe** | „the live path sends no request without a release" | Der Live-Einstiegspunkt verweigert ohne E3-Freigabe: `started: false`, `providerCalls: 0`, kein Request. |
| 8 | **Ein Requestlimit unter dem Plan wird abgewiesen** | „a request limit below the plan is refused" | Ein Limit von vier Requests statt sechs wird mit `MCO_R13_PLAN_INVALID` abgewiesen — **vor** dem ersten Byte nach draußen. |

### 7.3 Der Preflight

```bash
node scripts/tk14-r13-reproducibility.mjs \
  --omp "C:\Users\researcher\AppData\Local\omp\omp.exe"
```

Der Preflight ist der **Default**; ein Live-Lauf braucht zusätzlich die
Freigabe. Das Artefakt des Preflights: `artifacts/tk14-r13/offline-preflight.json`.

## 8. GO/NO-GO

### 8.1 GO für die Live-Freigabe — mit Bedingungen

Der Versuchsaufbau ist **gemessen vorbereitet** und **offline
abgenommen**. Für den Live-Test wird eine **neue, eigene E3-Freigabe**
empfohlen; die neunte Freigabe ist **verbraucht** und deckt **genau ein**
Paar ab.

| # | Bedingung für die Freigabe |
| --- | --- |
| 1 | **Genau drei** A/B-Paare, **maximal sechs** Modellaufrufe über das **persistente** Ledger, ein Request je Arm, **keine** Wiederholung, **kein** Fallback |
| 2 | **Ausschließlich** der budgetierte R10/R11/R12-Transport über `scripts/tk14-r13-reproducibility.mjs`; kein anderer Einstiegspunkt |
| 3 | **Verpflichtender Offline-Preflight** vor dem ersten externen Modellaufruf (dieser Stand) |
| 4 | Das Egress-Budget ist ein **zwingendes** Gate; die Ablage ist **persistent** und über mehrere Prozesse wirksam |
| 5 | **Technische Erfolgskriterien je Arm**: gültiger Status, finaler Antworttext, vollständige Provider-Usage, gepinnte Route ohne Fallback; bei Verstoß **sofortiger Stopp** mit erhaltenem Ledger |
| 6 | **Qualitygate**: nennt ein Arm nicht alle vier Fehlerorte **und** alle vier Meldungen, gilt das Paar als **nicht erfolgreich** und der weitere Live-Lauf **stoppt zur Prüfung** |
| 7 | **Keine Kompensation** eines ungültigen Paares |
| 8 | Das Ergebnis Nr. 9 wird **getrennt** als historischer Referenzwert ausgewiesen |
| 9 | Kein Push, kein Merge, keine GitHub Actions, keine Installation |
| 10 | E1, E2 und E4–E8 bleiben unverändert **nicht erteilt** |

### 8.2 Die CLI des Live-Laufs

```bash
MCO_E3_APPROVAL=<token> node scripts/tk14-r13-reproducibility.mjs \
  --human-e3-approved \
  --omp "C:\Users\researcher\AppData\Local\omp\omp.exe" \
  --model manifest/minimax/MiniMax-M3-subscription \
  --endpoint http://100.64.0.10:2100/v1 \
  --access-model flat_rate \
  --max-requests 6 \
  --ledger artifacts/tk14-r13/egress-ledger
```

| Grenze | Wert | Quelle |
| --- | --- | --- |
| Requests | **6 insgesamt**, einer je Arm | `--max-requests 6`, Ledger |
| Modellroute | `manifest/minimax/MiniMax-M3-subscription` (Wire: `minimax/MiniMax-M3-subscription`) | `--model` |
| Gateway | `http://100.64.0.10:2100/v1` — die **eine** dokumentierte HTTP-Ausnahme | `--endpoint` |
| Tailscale | **aktiv** nachgewiesen, sonst `PILOT_TAILSCALE_UNVERIFIED` | §5 des Pilots |
| Zugriffsmodell | `flat_rate` (Abo-Route; kein Dollarwert vorhanden) | `--access-model` |
| Fallback-Route | **keine** | der Lauf bricht bei einem Fallback ab |
| Werkzeuge | **keine** | kein `tools`-Array im Request |
| Generierungsparameter | `temperature 0`, `top_p 1`, `max_tokens 1024`, `stream false` | fest im R10-Replay |
| Key | `MANIFEST_API_KEY` **in der Umgebung**, nie in einer Datei | §5 des Pilots |
| Ledger | `artifacts/tk14-r13/egress-ledger/` | `--ledger` |
| Artefakt | `artifacts/tk14-r13/live.json` | Laufoutput, nicht eingecheckt |

**Das Ledger ist wiederverwendbar, aber nicht löschbar:** es trägt die
Ausgaben des Experiments. Ein Ledger, das gelöscht wird, ist ein Budget,
das zweimal vergeben wurde. Ein neuer Versuch braucht ein **neues**
Verzeichnis (`--ledger <neuer Pfad>`) — und eine eigene Freigabe.

### 8.3 NO-GO, wenn

| # | Befund | Folge |
| --- | --- | --- |
| 1 | Der Offline-Preflight schlägt fehl | **kein** Live-Lauf |
| 2 | Die Kompressionsstrategie oder der veröffentlichte Text weichen ab | **kein** Live-Lauf; die Kompression ist Benchmark, nicht Variable |
| 3 | Das persistente Ledger lässt sich nicht öffnen (Policy-Konflikt) | **kein** Live-Lauf; es liegt ein fremdes Budget vor |
| 4 | Der Preflight zeigt Provider-Kontakte | **kein** Live-Lauf; der Preflight ist definitionsgemäß providerfrei |
| 5 | Die Tailscale-Strecke ist nicht aktiv nachgewiesen | **kein** Live-Lauf |

### 8.4 Der Stand nach der Offline-Abnahme

**STOPP (Stand nach der Offline-Abnahme).** Der Auftrag war im ersten Teil
— dem Offline-Preflight — erfüllt. Der Live-Teil (drei Paare gegen die
Route) brauchte eine **eigene** E3-Freigabe, die dieser Auftrag weder
erteilt noch beantragt. Ohne sie blieben die sechs Requests unausgeführt.
**Diese Freigabe liegt seit dem 16.11.2026 vor** (Nr. 10); der Lauf und
sein Ergebnis stehen in §8.5.

### 8.5 Der Live-Lauf (E3-Freigabe Nr. 10 vom 16.11.2026)

**Der Lauf.** `scripts/tk14-r13-reproducibility.mjs` mit den Parametern aus
§8.2, gegen `manifest/minimax/MiniMax-M3-subscription` auf
`http://100.64.0.10:2100/v1`, Zugriffsmodell `flat_rate`, Limit **6**,
Ledger `artifacts/tk14-r13/egress-ledger`, Artefakt
`artifacts/tk14-r13/live.json`.

**Die Verbrauchsbilanz: exakt sechs Modellaufrufe.** Das persistente
Ledger führt **sechs** Versuche (`answered`, HTTP 200), **null** blockierte
Versuche und **einen** namentlich geführten Tailscale-Routennachweis
(`probes/0000.json`). Die Freigabe erscheint **nur** als Digest
(`a23a3eae…`). Auf der Platte liegen `policy.json` (Limit, deklariertes
Limit, Freigabe-Digest) und **sechs** Permit-Dateien `permits/0000.json`
… `permits/0005.json` — **eine** je verbrauchtem Request. Das Ledger ist
damit **prozessübergreifend** wirksam: ein Neustart des Piloten kann
dieses Budget nicht zurücksetzen, und die Policy weist ein fremdes
Limit oder eine andere Freigabe mit `MCO_R11_EGRESS_LEDGER_MISMATCH` ab.

**Je Arm.** Die Tokenzahlen sind **providergemeldet**, nie geschätzt; die
gesamten Token enthalten die Cache-Lesungen (reconciled).

| Paar | Arm | Pos. | Konversation | Input | Output | Cache-Read | Cache-Creat. | **Gesamt** | Nicht gecacht | Latenz | HTTP | Usage | Qualität |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Original | 1 | `tk14-r13-p1-native-1` | 11 116 | 600 | 128 | 0 | **11 716** | 10 988 | 6 763 ms | 200 | vollständig | 4 Orte + 4 Meldungen |
| 1 | MCO | 2 | `tk14-r13-p1-mco-2` | 2 248 | 511 | 327 | 0 | **2 759** | 1 921 | 2 312 ms | 200 | vollständig | 4 Orte + 4 Meldungen |
| 2 | MCO | 1 | `tk14-r13-p2-mco-1` | 2 248 | 509 | 2 247 | 0 | **2 757** | 1 | 3 009 ms | 200 | vollständig | 4 Orte + 4 Meldungen |
| 2 | Original | 2 | `tk14-r13-p2-native-2` | 11 116 | 645 | 11 115 | 0 | **11 761** | 1 | 3 709 ms | 200 | vollständig | 4 Orte + 4 Meldungen |
| 3 | Original | 1 | `tk14-r13-p3-native-1` | 11 116 | 492 | 11 115 | 0 | **11 608** | 1 | 3 823 ms | 200 | vollständig | 4 Orte + 4 Meldungen |
| 3 | MCO | 2 | `tk14-r13-p3-mco-2` | 2 248 | 511 | 2 247 | 0 | **2 759** | 1 | 3 012 ms | 200 | vollständig | 4 Orte + 4 Meldungen |

**Die Hashes und der Draht.** Der Originalarm trägt in **allen drei**
Paaren denselben Request (`ef3481db…`, 41 181 Byte), der komprimierte Arm
denselben (`37815f00…`, 7 692 Byte). Die Route war in allen sechs Armen
die gepinnte (`minimax`/`direct`/`MiniMax-M3`, `fallbackIndex: null`).

| Paar | Arm | Request-sha256 | Request-Byte | Tool-Output-Byte | `content-encoding` | Draht-Byte | Body-Byte | Body-sha256 (Anfang) | Ledger |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Original | `ef3481db…` | 41 181 | 39 325 | `gzip` | 545 | 2 683 | `5dd67e93…` | `0000` `answered` 200 |
| 1 | MCO | `37815f00…` | 7 692 | 6 476 | `gzip` | 512 | 2 484 | `62d39426…` | `0001` `answered` 200 |
| 2 | MCO | `37815f00…` | 7 692 | 6 476 | `gzip` | 500 | 2 472 | `94b10fae…` | `0002` `answered` 200 |
| 2 | Original | `ef3481db…` | 41 181 | 39 325 | `gzip` | 585 | 2 738 | `5d69c7af…` | `0003` `answered` 200 |
| 3 | Original | `ef3481db…` | 41 181 | 39 325 | `gzip` | 472 | 2 399 | `08f27be7…` | `0004` `answered` 200 |
| 3 | MCO | `37815f00…` | 7 692 | 6 476 | `gzip` | 507 | 2 486 | `98d43a4b…` | `0005` `answered` 200 |

Die Route antwortete in allen sechs Fällen mit **`gzip`**; der R12-Transport
hat die Kodierung entfernt und die dekomprimierten Bodies gelesen
(2 399 – 2 738 Byte gegenüber 472 – 585 Byte auf der Leitung). **Kein**
Arm wurde wiederholt, **kein** Fallback benutzt, **kein** Redirect
verfolgt.

**Die Paare.** Alle drei Paare sind **gültig**; `excluded` ist **leer**.

| Paar | Reihenfolge | Original | MCO | absolut | relativ | nicht gecacht (absolut / relativ) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Original → MCO | 11 716 | 2 759 | **−8 957** | **−76,45 %** | −9 067 / −82,52 % |
| 2 | **MCO → Original** | 11 761 | 2 757 | **−9 004** | **−76,56 %** | 0 / 0 % |
| 3 | Original → MCO | 11 608 | 2 759 | **−8 849** | **−76,23 %** | 0 / 0 % |

**Median** der relativen Veränderung: **76,45 %**. **Spannweite:** 76,23 %
– 76,56 %, also **0,33 Prozentpunkte**; absolut 8 849 – 9 004 Token, also
**155 Token**. Der Median der absoluten Veränderung ist 8 957 Token.

**Die Qualität ist unverändert.** In allen sechs Armen nennt das Modell
**alle vier** Fehlerorte (`src/parser/tokenizer.ts:148`,
`src/parser/lexer.ts:92`, `src/runtime/evaluator.ts:311`,
`src/runtime/scopes.ts:57`) **und** alle vier Meldungen; `identical: true`,
keine Qualitätsdifferenz. Die Antworten unterscheiden sich nur in der
Formatierung (der Originalarm annotiert die Shards, der komprimierte Arm
beginnt mit einer Kopfzeile des Testlaufs).

**Der Reihenfolgeeffekt ist nicht messbar.** Das Paar mit dem **umgekehrten**
Arms (Paar 2, MCO zuerst) liegt mit 76,56 % **innerhalb** der Spanne der
beiden gleich geordneten Paare (76,45 % und 76,23 %). Der zweite Arm eines
Paares hat **keinen** Vorsprung: die Gesamtzeiten des Originalarms sind
11 716 / 11 761 / 11 608 — ohne die Reihenfolge zu sehen.

**Der Provider-Cache ist der eine echte Vorbehalt.** Der Primärwert
(Gesamttokens einschließlich Cache) ist davon **nicht** betroffen — die
Route zählt die Cache-Lesungen mit. Betroffen ist die **Sekundärgröße**
„nicht gecachte Tokens“:

| Paar | Cache-Read Original | Cache-Read MCO | nicht gecacht Original | nicht gecacht MCO |
| --- | --- | --- | --- | --- |
| 1 | 128 | 327 | 10 988 | 1 921 |
| 2 | 11 115 | 2 247 | 1 | 1 |
| 3 | 11 115 | 2 247 | 1 | 1 |

Der Provider hat den **identischen** Request nach Paar 1 fast vollständig
aus seinem eigenen Prompt-Cache bedient (11 115 von 11 116 Input-Token).
Die nicht gecachten Tokens sind damit **ab Paar 2 ohne Aussagekraft**; nur
**Paar 1** (kalter Cache) trägt diese Größe, und dort ist sie mit
**−82,52 %** sogar **größer** als die Gesamtwirkung. Die Leserichtung
bleibt: **die Wirkung ist real, sie ist nur in Paar 1 direkt an den
frischen Input-Token ablesbar.** Wer nur „nicht gecachte Tokens“ misst,
misst ab Paar 2 **nichts** — der Primärwert ist die Gesamtzahl.

**Der historische Referenzwert** (Lauf Nr. 9, `includedInSample: false`):
11 245 / 2 337 Token, −8 908, **−79,22 %**, nicht gecacht −9 060
(−82,45 %), beide Arme `solved`. Er steht **neben** der Stichprobe, nicht
**in** ihr.

**Die Abweichung zur Referenz.** Die Tokenersparnis dieses Versuchs
(Median 76,45 %) liegt **unter** dem Einzelwert des Laufs Nr. 9 (79,22 %).
Der Unterschied von rund 3 Prozentpunkten ist **nicht** durch die
Kompression erklärt, sondern durch die **Ausgabemenge**: die
Originalarme dieses Laufs produzierten 492 – 645 Output-Token gegen 129 im
Lauf Nr. 9, während die **Eingabe** nahezu identisch ist (11 116 Token in
allen drei Paaren, exakt wie in Lauf Nr. 9). Die **Eingabeseite** ist damit
über die Läufe hinweg **exakt** reproduziert — 41 181 Byte Request,
11 116 Input-Token — und die gesamte Verschiebung sitzt in der
**Ausgabemenge** des Modells.

**Der Wechsel des installierten Hosts.** Während des Laufs war
`omp/18.20.3` der freigegebene Host (sha256 `753c705d…`); die Datei
`omp.exe` wurde am 16.11.2026 um 16:34 Uhr auf **`omp/18.21.0`** aktualisiert
(sha256 `2880d63e…`). Die native Hostintegration ist gegen 18.21.0
**BLOCKED** (`MCO_HI_OMP_VERSION_UNSUPPORTED` — 18.21.0 steht nicht in
`APPROVED_OMP_VERSIONS`), gegen das freigegebene 18.20.3 dagegen
`OVERALL PASS` (18/18); die native Restore-Abnahme besteht auf **beiden**
Versionen (16/16). Der Vorbereitungstest gegen **beide** Hosts
reproduziert den Originalarm **byteweise** (`ef3481db…`, 41 181 Byte); nur
die **sitzungsgebundene** Store-Referenz des komprimierten Arms unterscheidet
sich (ohne die Referenzzeile identisch: `0762b7b3…`). Der Live-Lauf hat den
freigegebenen Host **18.20.3** benutzt. Der Versionswechsel ist damit für
die **Messung** neutral — die Repo-Allowlist für den Host ist es nicht, und
das ist eine **offene** Entscheidung (siehe §9).

## 9. Was dieses Dokument nicht behauptet

- **Keine Kostenaussage**: die Abo-Route meldet strukturell `0`; E1 ist
  nicht erteilt, `actual` bleibt unerreichbar (`FLAT_RATE_GAP`). Token sind
  keine Kosten, und die Route rechnet **nicht** nach.
- **Keine Aussage über autonome Agentenläufe**: der Replay isoliert die
  Kompression, er misst nicht den Agenten. Der Befund gilt für den
  kontrollierten Replay, **nicht** für einen autonomen Coding-Agenten.
- **Keine Verallgemeinerung** über andere Routen, Modelle oder Aufgaben.
- **Keine statistische Aussage**: drei Paare sind eine **kleine**
  Stichprobe. Sie zeigen die **Richtung** der Wirkung und ihre
  Stabilität **innerhalb** dieser Route und dieser Aufgabe — sie bestimmen
  die Streuung **nicht**. Das Konfidenzintervall ist nicht berechenbar,
  solange die Modellvarianz nicht über mehrere Aufgaben und Modelle
  gemessen ist.
- **Keine Aussage über den Provider-Cache**: ab Paar 2 hat der Provider
  den identischen Request fast vollständig aus seinem Prompt-Cache
  bedient. Für die **nicht gecachten** Tokens bedeutet das: nur Paar 1
  trägt diese Größe. Der Primärwert (Gesamttokens **einschließlich**
  Cache) bleibt davon unberührt.
- **Keine Freigabe-Erweiterung**: die E3-Freigabe Nr. 10 deckt genau diesen
  Lauf. Sie ist **verbraucht**.
- **Offen**: die Repo-Allowlist des installierten OMP-Hosts kennt
  `18.20.2` und `18.20.3`, der installierte Host ist inzwischen
  `18.21.0`. Die Messung ist davon unberührt (§8.5), die Allowlist ist es
  nicht — die Aktualisierung der Allowlist ist **nicht** Teil dieses
  Auftrags und **nicht** eigenständig erfolgt.
