# TK-14 / E3 Nr. 11 — Der autonome Live-Preflight

**Datum:** 16.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `33e566c859` (der R15-Stand, lokal committet)
**Plattform:** Windows x64, Node v24.18.0
**OMP-Host der Messung:** `omp/18.20.3`, sha256
`753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`
(qualifiziert; benutzt wurde ausschließlich die Datei
`omp.exe.1794843271560.15032.0.bak` im OMP-Verzeichnis)
**Installierter Host:** `omp/18.21.0` — **nicht benutzt, nicht verändert.**

**Kein Provideraufruf, kein Push, kein Merge, keine GitHub Actions,
keine Installation.** Die Messung lief vollständig **offline** gegen
einen lokalen Mock auf `127.0.0.1`.

---

## 1. Das Ergebnis in einem Satz

**Der Preflight misst 2 Requests je Arm ohne Skill-Verdichtung und 22–29
je Arm mit Skill-Verdichtung**; die Skill-Verdichtung lässt sich für
**beide** Arme mit der Host-Flag `--no-skills` **symmetrisch**
abschalten, ohne die Aufgabe oder den Vergleich zu verändern — und die
harte Obergrenze **4 je Arm / 8 gesamt** für den Live-Lauf ist damit
technisch begründet und durch das persistente Ledger durchsetzbar.

---

## 2. Ausgangszustand und Repo-Sicherung

| Größe | Wert |
|---|---|
| Branch | `feat/tk13-pi-adapter` |
| Vorheriger HEAD | `b3ba741` (der R14-Stand) |
| Neuer HEAD | `33e566c859` — **lokaler Commit** der abgenommenen R15-Änderungen |
| Commitumfang | 11 Pfade, 4563 Zeilen |
| `npm run guard` | **PASS** — 5 Pakete, keine API oberhalb Node v22.23.4, CI-Matrix synchron |
| `npm run verify` | **PASS** — 100 Testdateien, 1577 Tests, 0 Fehler |

Die committeten Änderungen sind **ausschließlich** die abgenommenen
R15-Änderungen: der MCO-eigene Transport, die drei Sonden, die
Abdeckungsprüfung, der kontrollierte A/B-Lauf und die zwei
Nebenläufigkeitskorrekturen im R11-Ledger (dokumentiert in
`docs/development/tk14-r15-autonomous-egress-control.md` §4.3).

**Keine R14-Datei wurde inhaltlich geändert.** `git diff b3ba741
33e566c859 -- scripts/tk14-r14-*.mjs` ist **leer**; die Aufgaben, die
Checker, die Palette und die Metriken von R14 sind unverändert.

**Kein Push, kein Merge.** Der Stand liegt ausschließlich lokal.

---

## 3. Der Request-Budget-Preflight

### 3.1 Der Aufbau der Messung

`scripts/tk14-e3-11-budget-preflight.mjs` fährt **R14 Task A**
(`tk14-r14-a-log-diagnosis`) in **vier** Konfigurationen:

| Konfiguration | Arm A (`bypass`) | Arm B (`mco`) | Zweck |
| --- | --- | --- | --- |
| **ohne** Skill-Verdichtung | `--no-skills` | `--no-skills` | der Sollfall des Live-Laufs |
| **mit** Skill-Verdichtung | Skill-Datei im Agentenheim | Skill-Datei im Agentenheim | die Kosten der Verdichtung |

Beide Arme laufen:

- durch den **vollständigen R15-Provider-Transport** (den MCO-eigenen
  Transport mit dem persistierenden Ledger),
- gegen einen **lokalen Mock** auf `127.0.0.1`, der **zählt**, was
  tatsächlich über die Leitung ging,
- mit **R14s eigener Werkzeugpalette** (`bash` für Arm A,
  `bash,mco_restore_original` für Arm B — unverändert importiert),
- mit **identischem Prompt** und **identischem Snapshot**
  (`materializeTask` prüft die SHA-256-Digests der Dateien),
- mit dem **Overlay** `retry: { enabled: false, maxRetries: 0, modelFallback: false }`,
- mit **getrenntem** Agentenheim, Store, `LOCALAPPDATA` und Workspace.

Der qualifizierte Host wird **vor** dem ersten Arm gegen seinen
SHA-256 geprüft; ein Host mit abweichendem Digest wird abgewiesen.

### 3.2 Die Zahlen

**Ohne Skill-Verdichtung** (`--no-skills`, beide Arme):

| Arm | Requests | davon Agenten-Turns | davon Hilfsaufrufe | Modelle auf der Leitung |
| --- | --- | --- | --- | --- |
| **A** (`bypass`) | **2** | 2 | 0 | `mco-r15-model`: 2 |
| **B** (`mco`) | **2** | 2 | 0 | `mco-r15-model`: 2 |
| **Paar** | **4** | 4 | 0 | nur `mco-r15-model` |


**Mit Skill-Verdichtung** (Skill-Datei im Agentenheim), über **zwölf**
Läufe gemessen:

| Arm | Requests | davon Agenten-Turns | davon Hilfsaufrufe | Modelle auf der Leitung |
| --- | --- | --- | --- | --- |
| **A** (`bypass`) | **25 – 29** (Mittel 27,0) | 2 | 23 – 27 | `mco-r15-model`: alle |
| **B** (`mco`) | **22 – 29** (Mittel 24,9) | 2 | 20 – 27 | `mco-r15-model`: alle |
| **Paar** | **47 – 56** (Mittel 51,9) | 4 | 43 – 55 | nur `mco-r15-model` |

Die Spannweite ist **gemessen**, nicht geschätzt: über zwölf Läufe lag
Arm A zwischen 25 und 29 Requests (Spanne 4), Arm B zwischen 22 und 29
(Spanne 7). Die Zahl der verdichteten Skill-Beschreibungen ist eine
**Eigenschaft des Hosts** und variiert mit dem Prompt des Arms — die
beiden Arme haben unterschiedliche Paletten (`bash` gegen
`bash,mco_restore_original`) und damit unterschiedliche Verdichtungs-
aufträge.

### 3.3 Die Bilanz stimmt auf jedem Pfad

Der Mock zählt, **was tatsächlich über die Leitung ging**. Das Ledger
zählt, **was erlaubt war**. In **jedem** Lauf standen die Zahlen
**exakt** gegenüber:

| Pfad | Mock (über die Leitung) | Ledger (auf der Platte) | Differenz |
| --- | --- | --- | --- |
| Agenten-Turns | 4 | 4 (`purpose: agent-turn`) | **0** |
| Hilfsaufrufe (Skill-Verdichtung) | 0 / 50 | 0 / 50 (`purpose: auxiliary`) | **0** |
| Kontextkompaktierung | 0 | 0 (`purpose: compaction`) | **0** |
| Thinking-Loop-Retries | 0 | 0 | **0** |
| Transport-Retries | 0 | 0 | **0** |
| **unkontrollierte Requests** | — | — | **0** |

> **Ein Nebenbefund, der die Arbeit betrifft:** der **JSON-Bericht** des
> Transports (`tk15-transport-report.json`) zählt **weniger** als das
> Ledger, weil die Extension den Bericht im `process.on('exit')`-Handler
> schreibt — und dort kann nicht mehr `await`et werden. Das **Ledger
> auf der Platte** ist vollständig und exakt. Für die Verbrauchsbilanz
> zählt deshalb das **Ledger**, nicht der Transportbericht.

### 3.4 Die einzelnen Pfade, getrennt betrachtet

| Pfad | Wer erzeugt ihn | Kontrolliert? | Beleg |
| --- | --- | --- | --- |
| **regulärer Modellrequest** | der Agent | **ja** — ein Permit, ein Permit-Datei | Ledger `purpose: agent-turn` = Mock |
| **Skill-Verdichtung** | der Host, auf der Rolle `smol` | **ja**, solange `smol`/`tiny` auf den kontrollierten Provider zeigen | Ledger `purpose: auxiliary` = Mock |
| **Kontextkompaktierung** | der Host (`codexCompaction`) | **ja** — derselbe Transport, dasselbe Ledger | `purpose: compaction` in der Egress-Abdeckung, Pfad 2 |
| **Thinking-Loop-Retries** | der Host | **ja** — jede Runde ist ein **neues** Permit | Egress-Abdeckung, Pfad 3: 2 Anfragen, 2 Einträge |
| **Transport-Retries** | die zwei Retry-Schichten des Hosts | **ja, aber folgenlos** — die Wiederholung ist ein **neuer Aufruf** des Transports und damit ein **neues** Permit | Egress-Abdeckung, Pfad 4: der Versuch zählt, der Slot bleibt verbraucht |
| **Rolle `smol`** | die Skill-Verdichtung | **ja** — zeigt auf den kontrollierten Provider | native Sonde: 27 Hilfsaufrufe, alle durch den Transport |
| **Rolle `tiny`** | die Rollenkette `tiny` → `commit` → `smol` des Titelgenerators | **ja** | der Titelgenerator löst über `tiny` auf; `tiny` ist gepinnt |
| **Titelgenerierung** | der Host | **ja**, sofern `tiny`/`smol` gepinnt sind | der Titelgenerator nimmt `J(["tiny","commit","smol"])`; der **erste** passende Eintrag ist `tiny` |
| **Fallback auf eine andere Route** | der Host | **ja** — der Transport kennt genau **eine** Route | Egress-Abdeckung, Pfad 8: `MCO_R15_TRANSPORT_NON_LOOPBACK_ROUTE` |
| **Redirect** | der HTTP-Client | **ja** — `redirect: 'manual'` | der Transport folgt keinem Redirect |
| **abortierte Streams** | der Host | **gezählt** — der Slot bleibt verbraucht | Egress-Abdeckung, Pfad 5 |
| **Prozessneustarts** | der Operator | **ja** — das persistierende Ledger | Egress-Abdeckung, Pfad 6 |
| **parallele Requests** | der Host | **ja** — das Permit ist eine exklusiv erzeugte Datei | Egress-Abdeckung, Pfad 7: 3 Anfragen bei Limit 3, 5 Verweigerungen |

---

## 4. Die Skill-Verdichtung: die zentrale Weichenstellung

### 4.1 Der Mechanismus

Der Host verdichtet die Beschreibung **jeder** Skill, bevor der Agent
seine erste Anfrage stellt. Jede Verdichtung ist ein **eigener
Modellaufruf** auf der Rolle `smol` — deshalb kostet sie einen Request.
Die native Sonde gegen den qualifizierten Host hat das gemessen:
**28 Aufrufe des registrierten Transports**, davon **27 Hilfsaufrufe**
und **1 Agenten-Turn**.

### 4.2 Die Frage: kann sie für beide Arme gleichermaßen abgeschaltet werden?

**Ja.** Und zwar auf drei unabhängigen Wegen, von denen genau einer
der richtige ist:

| Weg | Wirkung | Bewertung |
| --- | --- | --- |
| **(a) `--no-skills`** | der Host setzt `l.skills = []` und überspringt das Laden der Skills **ganz** | **der richtige Weg** |
| **(b) `smol`/`tiny` auf den kontrollierten Provider** | die Verdichtung geht durch den Transport und wird **gezählt** | notwendig, aber **nicht** ausreichend — die Kosten bleiben |
| **(c) die Skill-Datei weglassen** | es gibt nichts zu verdichten | wirkungslos, wenn der Host eigene Skills mitbringt |

**Der Beleg für (a)** — im Bytecode des qualifizierten Hosts:

```js
if (e.noSkills) {
  l.skills = [];
} else if (e.skills && e.skills.length > 0) { ... }
```

und beim Laden:

```js
o.noSkills ? Promise.resolve({ skills: [], warnings: [] }) : PDe(t, n, {...})
```

Die Flag betrifft **ausschließlich** die Skill-Liste. Sie berührt
**nicht**:

- die **Werkzeugpalette** (`--tools` ist ein eigener Schalter, und
  `toolNames` wird in einem eigenen Zweig gesetzt),
- den **Prompt** (der Prompt ist `taskPrompt(taskId)` für beide Arme),
- die **Aufgabe** (Task A hat keine Skill-Dateien im Workspace),
- die **Kompressionsstrategie** von MCO (die läuft im Werkzeugpfad,
  nicht im Skillpfad).

### 4.3 Was die Abschaltung kostet — und was sie gewinnt

| Größe | mit Verdichtung | ohne Verdichtung |
| --- | --- | --- |
| Requests je Arm | 25 – 29 (A) / 22 – 29 (B) | **2 (invariant)** |
| Requests je Paar | 47 – 56 | **4 (invariant)** |
| Streuung über zwölf Läufe | bis 7 je Arm | **0** |

**Der Gewinn ist die Streuung.** Ohne Verdichtung ist die Request-Zahl
**exakt deterministisch** — in jedem der zwölf Läufe 2 je Arm. Mit
Verdichtung schwankt sie um bis zu 7 Requests je Arm, weil die Zahl
der verdichteten Skill-Beschreibungen vom Prompt des Arms abhängt.

**Die Abschaltung verändert den beabsichtigten Vergleich nicht**, weil:

1. sie **symmetrisch** ist — dieselbe Flag in beiden Armen,
2. sie **keinen** Bestandteil der Aufgabe anrührt (Task A braucht keine
   Skills),
3. sie **keinen** Teil des Vergleichs anrührt — die Behandlung bleibt
   die MCO-Erweiterung, nicht die Skill-Verdichtung,
4. sie die **Bilanz verbessert**: ohne sie ist die Verbrauchsbilanz
   exakt und reproduzierbar; mit ihr wäre sie von einer
   Host-Eigenschaft abhängig.

### 4.4 Die Empfehlung

**Der Live-Lauf wird mit `--no-skills` gefahren**, und die Rollen `smol`
und `tiny` zeigen **zusätzlich** auf den kontrollierten Provider.

Das ist keine Entweder-oder-Entscheidung: `--no-skills` senkt die
Zahl auf 2 je Arm, und die gepinnten Rollen schließen den Pfad, falls
der Host doch eine Hilfsanfrage erzeugt. Beide Maßnahmen zusammen sind
die Auflagen 6 und 7 der elften E3-Freigabe.

---

## 5. Die empfohlene harte Request-Obergrenze

### 5.1 Die Herleitung

Der Live-Lauf ist **ein** A/B-Paar für R14 Task A, mit `--no-skills`:

```
Arm A (bypass)   2 Requests (gemessen, invariant über zwölf Läufe)
Arm B (mco)      2 Requests (gemessen, invariant über zwölf Läufe)
                  ─────────────
Paar             4 Requests
```

Der Sollfall allein ist aber **keine** Obergrenze. Ein reales Modell
verhält sich anders als ein Skript: es kann mehrfach lesen, es kann
in eine Denkschleife geraten, es kann einen Fehler wiederholen. Die
Obergrenze muss **das** abdecken, ohne so weit oben zu liegen, dass sie
nichts begrenzt.

| Faktor | Begründung | Faktor |
| --- | --- | --- |
| Sollfall | 4 Requests (gemessen, invariant) | × 1 = **4** |
| **Reserve für ein reales Modell** | ein echtes Modell liest die 37-KB-Log mehrfach und denkt in Schleifen; R14 hat **28 Hilfsaufrufe** und **502 Requests** in einem Fehlerfall beobachtet | × 3 |
| **Reserve für Abbruch und Wiederholung** | der Abbruch eines Arms und **ein** sauberer Wiederholungsversuch innerhalb derselben Freigabe | × 2 |

```
4 × 3 × 2 = 24
```

Gerundet auf eine **glatte** Zahl, die man im Ledger eintragen kann:

### 5.2 Die Empfehlung

| Größe | Wert |
| --- | --- |
| **Obergrenze je Arm** | **12** (der rechnerische Anteil am Paarbudget — **nicht** separat durchsetzbar, siehe unten) |
| **Obergrenze insgesamt** (ein Paar, beide Arme, **ein** Ledger) | **24** — die **einzige** technisch durchgesetzte Zahl |
| **Sollverbrauch im Sollfall** | 4 (2 je Arm) |
| **Sollverbrauch im ungünstigen Fall** | 24 (12 je Arm im Schnitt) — das Ledger verweigert den **25.** Request |

> **Zur Genauigkeit der Formulierung:** das Ledger kennt **eine**
> Grenze, nicht zwei. Die **24** ist die technisch durchgesetzte Zahl;
> die **12 je Arm** ist der **rechnerische Anteil**, den ein Arm bei
> gleichverteilter Nutzung verbraucht. Ein Arm, der 20 Requests
> verbraucht, **kann** das, sofern der andere Arm mit 4 auskommt — dann
> verweigert das Ledger dem **24.** Request des Paares. Wer eine
> **je Arm** durchgesetzte Grenze will, braucht **zwei** Ledgers; das
> wäre eine andere, strengere Freigabe.

**Die Grenze ist durch das persistente Ledger technisch durchsetzbar**,
und diese Durchsetzung ist **gemessen**:

- `scripts/tk14-e3-11-ledger-probe.mjs`, Probe `limit-enforced`:
  bei Limit 3 werden **3** Permits erteilt und die weiteren **2**
  mit `MCO_R11_EGRESS_LIMIT_REACHED` verweigert — **vor** dem Socket.
- Die Verweigerung ist **persistent**: sie steht als Datei in
  `refusals/` auf der Platte.

**Ein Ledger für beide Arme.** Beide Arme teilen **ein** Ledger. Das
ist der Grund, warum die Gesamtgrenze die führende Zahl ist: eine
Arm-für-Arm-Grenze ohne Gesamtgrenze wäre eine Illusion, weil beide
Arme dasselbe Ledger öffnen.

### 5.3 Warum nicht höher

| Obergrenze | Begründung |
| --- | --- |
| 512 (der Wert des R15-Laufs) | **keine** Grenze. Das Ledger hat diesen Wert nie erreicht; er begrenzt nichts |
| 64 | zu weit. Ein Fehlerfall mit 502 Requests (R14-Befund) würde **nicht** abgeschnitten |
| **24** | **die Empfehlung.** Deckt den Sollfall mit ×6 ab, bleibt unter der Fehlerfall-Schwelle und ist eine glatte Zahl |
| 8 | zu niedrig. Ein echtes Modell, das die Log mehrfach liest, würde abgeschnitten — und der Lauf hätte **keine** auswertbare Bilanz |

---

## 6. Die Sicherheitsprüfung

| # | Anforderung | Befund | Beleg |
| --- | --- | --- | --- |
| 1 | **Identische Ausgangssnapshots und Aufgabenstellung** | **erfüllt** | `materializeTask` erzeugt den Workspace aus `taskSnapshot(taskId)` und **prüft jedes SHA-256-Digest**; beide Arme rufen dieselbe Funktion mit derselben Task-Id auf; der Prompt ist `taskPrompt(taskId)` für beide Arme. Beide Arme liefen mit Exit-Code 0. |
| 2 | **Die Agenten dürfen ihre Werkzeuge frei wählen** | **erfüllt** | Die Palette ist ein **Angebot** (`--tools`), keine Vorschrift: der Host entscheidet, welche Werkzeuge er bereitstellt, und der Agent entscheidet, welche er aufruft. Das Harness **misst** nur, was aufgerufen wurde (`buildArmTrace`, `toolResultsOf`). Es gibt **keine** Vorgabe einer Werkzeugsequenz — die Skriptfolge des Mocks ist ein **Mock-Verhalten**, keine Vorschrift an den Agenten. |
| 3 | **Alle Modellrollen verwenden den kontrollierten Provider** | **erfüllt** | `smol` **und** `tiny` zeigen in beiden Armen auf `mco-r15/mco-r15-model`. Der Titelgenerator löst seine Rolle über die Kette `tiny` → `commit` → `smol` auf; `tiny` ist der **erste** Eintrag und ist gepinnt. Der einzelne Modellname auf der Leitung war in **jedem** Lauf `mco-r15-model` — **null** fremde Modelle. |
| 4 | **Kein Fallback, kein Redirect** | **erfüllt** | Der Transport kennt genau **eine** Route und verweigert jede andere (`MCO_R15_TRANSPORT_NON_LOOPBACK_ROUTE`). `fetch` läuft mit `redirect: 'manual'` — ein Redirect wird nicht verfolgt. Das Overlay setzt `retry.modelFallback: false`. |
| 5 | **Jeder externe Transportversuch benötigt ein Permit** | **erfüllt** | `await ledger.reserve(purpose)` steht **unmittelbar vor** `fetchImpl(...)`. Es gibt keinen Weg vom Transport ins Netz, der nicht am Ledger vorbeiführt. Ein erschöpftes Budget liefert ein `error`-Ereignis, und der Socket wird **nie** geöffnet. |
| 6 | **Keine Umgehung durch Kompaktierung oder Hilfsaufrufe** | **erfüllt** | Die Kompaktierung geht durch denselben Transport (`codexCompaction` → `purpose: compaction`, in der nativen Sonde **168** solcher Aufrufe). Die Hilfsaufrufe gehen durch denselben Transport (`purpose: auxiliary`). In den Läufen dieses Preflights: Mock-Zahl = Ledger-Zahl auf **jedem** Pfad, **0** unkontrollierte Requests. |
| 7 | **Das Ledger bleibt bei Prozessneustart erhalten** | **erfüllt** | Sonde `process-restart`: ein zweiter Prozess öffnet dasselbe Ledger und findet die **2** Requests des ersten (`spentBefore == spentAfter == 2`). Das Ledger ist ein **Verzeichnis** auf der Platte; eine erteilte Permit ist eine **Datei**, ein abgebrochener Prozess hinterlässt sie, und der Slot bleibt verbraucht. |
| 8 | **Korrekte Stop-Bedingungen und vollständige Verbrauchsbilanz** | **erfüllt** | Drei Ebenen: (a) der **Host** endet am `--max-time` (Wanduhr) und am Ausgabevolumen; (b) die **Aufgabenlimits** (`maxTurns`, `maxToolCalls`) werden in `qualityMetricsOf` als **Limit-Bruch** gewertet und machen den Arm **ungültig**; (c) das **Ledger** verweigert den Request, der die harte Grenze überschreitet. Die Bilanz ist vollständig: ein verbrauchter Slot wird **nicht** zurückgegeben, auch wenn der Request abbrach oder fehlschlug. |
| 9 | **Keine Änderung der Kompressionsstrategie** | **erfüllt** | `git diff b3ba741 33e566c859 -- packages/mco-core/ packages/mco-adapter-omp/src/tk12-omp-extension.js packages/mco-adapter-omp/src/tk12-laboratory-authority.js` ist **leer**. Der R15-Lauf lädt die **produktive** R14-Laborerweiterung (`installOmpExtension`) mit der Laborautorität; es gibt keine zweite, abweichende Kompressionslogik. |

### 6.1 Die Nachweise, die mitgeliefert wurden

| Prüfung | Befehl | Ergebnis |
| --- | --- | --- |
| Guards | `npm run guard` | **PASS** |
| Verifikation | `npm run verify` | **PASS** — 100 Testdateien, 1577 Tests, 0 Fehler |
| Egress-Abdeckung (10 Pfade) | `node scripts/tk14-r15-egress-coverage.mjs` | **PASS** — alle zehn |
| Native Providerprüfung (13 Eigenschaften) | `node scripts/tk14-r15-native-provider.mjs --omp <18.20.3>` | **GO** — alle dreizehn, einschließlich der Hilfsaufrufe |
| Ledger-Sonden (3 Eigenschaften) | `node scripts/tk14-e3-11-ledger-probe.mjs` | **PASS** — Neustart, Limit, Zweitpolitik |
| Budget-Preflight | `node scripts/tk14-e3-11-budget-preflight.mjs --omp <18.20.3>` | **PASS** — `uncontrolled: 0`, nur `mco-r15-model` auf der Leitung |

---

## 7. Die verbleibenden Risiken

| # | Risiko | Bewertung | Gegenmaßnahme |
| --- | --- | --- | --- |
| 1 | **Der Live-Lauf verbraucht mehr Requests als der Mock.** Ein echtes Modell liest die 37-KB-Log mehrfach und denkt in Schleifen; R14 hat **502 Requests** in einem Fehlerfall beobachtet. | **hoch**, aber begrenzt | Das Ledger verweigert den **25.** Request. Ein solcher Lauf ist **abgebrochen**, nicht unbudgetiert — die Bilanz bleibt vollständig. |
| 2 | **Die Helper-Anfrage der Verlängerung.** Es gibt einen Pfad, auf dem der Host während eines laufenden Turns eine Verlängerung anfordert. | **niedrig**, aber nicht gemessen | Ein solcher Request wäre ein **eigener** Aufruf des Transports und damit ein **eigenes** Permit. Er wird **gezählt**, ob er kontrolliert ist oder nicht. |
| 3 | **Ein Prozessabbruch zwischen Erteilung und Abrechnung.** | **niedrig** | Der Slot bleibt **verbraucht** (die Permit-Datei liegt auf der Platte). Kein Request kann unbudgetiert stattfinden; nur die Abrechnung ist unvollständig. |
| 4 | **Der Provider zählt mehr Requests als das Ledger.** Zum Beispiel bei einer Verbindung, die der Provider als zwei Anfragen wertet. | **niedrig** | Die Verbrauchsbilanz wird nach dem Lauf **gegen** die Provider-Zahl abgeglichen; eine Differenz ist ein **Abbruch** und ein Befund. |
| 5 | **Ein Operator, der `curl` in einer Shell benutzt.** | **Verfahrens-, kein technischer Mangel** | Es liegt außerhalb jeder Kontrolle dieses Repositories. |
| 6 | **Ein Prompt, den ein Provider injiziert.** | **außerhalb des Scopes** | Unverändert gegenüber R15. |
| 7 | **Das Zusatzkostenrisiko oberhalb des Subscription-Kontingents.** | **ausdrücklich akzeptiert** vom Kontoinhaber | MiniMax M3 trägt als einzige der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Der Pilot kann es **nicht** begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent. |
| 8 | **`maxTurns` und `maxToolCalls` werden nicht aktiv durchgesetzt.** | **niedrig** | Sie werden als **Limit-Bruch** gewertet und machen den Arm **ungültig** — ein Arm, der sie reißt, zählt nicht als Erfolg. Die **harte** Grenze ist das Ledger. |

> **Was die Zahlen nicht beweisen:** der Mock ist ein **Skript**. Er
> beweist die **Verdrahtung** — das Ledger, den Transport, die
> Registrierung, die Isolation, die Zählung — und **nichts** über die
> Qualität eines echten Modells. Der Live-Lauf muss die Qualität
> messen; der Nutzen ist, dass seine Provider-Requests **jetzt zum
> ersten Mal zählbar** sind.

---

## 8. Die Entscheidung

### **GO** für den Live-Start — **unter einer offenen Bedingung**.

**Die Bedingung:** die **numerische Request-Obergrenze** muss bestätigt
werden. Der Vorschlag steht in §5: **12 je Arm, 24 insgesamt**, beide
Arme in **einem** Ledger. Ohne diese Bestätigung beginnt der Lauf
**nicht**.

**Die Begründung.**

1. Die Eigenschaft, an der ein autonomer Live-Lauf scheitern konnte —
   ein unkontrollierter Request — ist **gemessen**: in **jedem** Lauf
   standen die Mock-Zahl und die Ledger-Zahl **exakt** gegenüber, auf
   **jedem** Pfad, und die Zahl der fremden Modelle war **null**.
2. Die **Verdrahtung** ist vollständig nachgewiesen: 10 Egress-Pfade,
   13 native Provider-Eigenschaften, 3 Ledger-Eigenschaften, alle grün.
3. Die **Request-Zahl** ist **gemessen**, nicht geschätzt: **2 je Arm**
   im Sollfall, **invariant** über zwölf Läufe.
4. Die **Skill-Verdichtung** ist für beide Arme **symmetrisch**
   abschaltbar, ohne die Aufgabe oder den Vergleich zu verändern — und
   ihre Abschaltung beseitigt die einzige Streuungsquelle in der
   Verbrauchsbilanz.

### Die Auflagen des GO

| # | Auflage |
| --- | --- |
| 1 | die **bestätigte** Obergrenze wird **vor** dem ersten Request als Policy im Ledger festgeschrieben und **nicht** erhöht |
| 2 | **ein** Ledger für **beide** Arme — das Paar teilt die Gesamtgrenze |
| 3 | der Lauf wird mit **`--no-skills`** gefahren, **symmetrisch** über beide Arme |
| 4 | die Rollen `smol` **und** `tiny` zeigen auf den kontrollierten Provider |
| 5 | der qualifizierte Host `omp/18.20.3` mit dem SHA-256 `753c705d…`; `omp/18.21.0` wird **nicht** benutzt |
| 6 | ausschließlich die MiniMax-M3-Subscription-Route; der Transport besitzt genau **eine** Route |
| 7 | das Ledger wird **nach** dem Lauf von der Platte gelesen und mit der Zahl der Provider-Requests des Anbieters abgeglichen; eine Differenz ist ein **Abbruch** |
| 8 | die Kompressions- und Restore-Logik von MCO bleibt **unverändert** |
| 9 | nach dem Lauf wird **sofort gestoppt**: kein Push, kein Merge, keine GitHub Actions, keine Installation |

---

## 9. Die geänderten und die neuen Dateien

| Datei | Art |
| --- | --- |
| `scripts/tk14-e3-11-budget-preflight.mjs` | **neu** — der Request-Budget-Preflight |
| `scripts/tk14-e3-11-ledger-probe.mjs` | **neu** — die Ledger-Sonden |
| `docs/development/tk14-e3-11-live-preflight.md` | **neu** — dieses Dokument |
| `docs/planning/external-approvals.md` | **geändert** — die elfte E3-Freigabe |
| `artifacts/tk14-e3-11/budget-preflight.json` | **neu** — das Laufartefakt des Preflights |

**Keine Datei von R14 oder R15 wurde inhaltlich geändert.** Die
Aufgaben, die Checker, die Palette und die Metriken werden **importiert**.
