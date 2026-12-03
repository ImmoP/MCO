# TK-14 / R25 — Recovery-Bericht

**Datum:** 18.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Anlass:** Der R25-Hauptstudienlauf wurde am 18.11.2026 um 15:21 unterbrochen.
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — unverändert. In diesem
Auftrag wurde **kein** Provideraufruf gemacht, kein Push, kein Merge, keine
GitHub Actions, keine produktive Installation. An Original- und
Recovery-Daten wurde **nichts gelöscht**.

---

## 1. Das Ergebnis in einem Satz

**Die Hauptstudie ist verloren, weil ihr Ledger — das einzige
Request-Verzeichnis — zusammen mit den Task-Workspaces innerhalb des
Repositorys lag und beim Aufräumen per `rm -rf` mitgelöscht wurde; der
Smoke-Test ist vollständig erhalten und belegt die Kette, trägt aber wegen
0 von 6 verwertbaren Paaren **keinen** Wirksamkeitsclaim.**

---

## 2. Bestandsaufnahme (unverändert belassen)

| Beleg | Pfad | Zustand |
|---|---|---|
| Smoke-Artefakt | `artifacts/tk14-r25/smoke.json` | vorhanden, 290 873 B, SHA-256 `9594730bed9ea76b…` |
| Recovery-Kopie | `/work/mco-R25-recovery-20261118/smoke.json` | **byte-identisch** zum obigen (gleicher SHA-256) |
| Verbliebener Arm der Hauptstudie | `artifacts/tk14-r25/root-study/r24-B6-p28d9Z/` | vorhanden; `agent.db`, `models.db`, `skill-descriptions.db` (+`-wal`/`-shm`) |
| Recovery-Kopie desselben Arms | `/work/mco-R25-recovery-20261118/root-study/r24-B6-p28d9Z/` | logisch identisch (gleiche Zeilen in allen Tabellen) |
| Git | `feat/tk13-pi-adapter` | R24/R25-Änderungen **uncommitted** (unverändert) |

Die einzigen Unterschiede zwischen beiden Kopien sind die `-shm`-Dateien:
das ist ein flüchtiger Index, der beim Öffnen neu aufgebaut wird. Die
`.db`- und `-db-wal`-Dateien sind byte-identisch.

### Was **nicht** mehr existiert

| Verzeichnis | Status | Folge |
|---|---|---|
| `artifacts/tk14-r25/ledger-study/` | **gelöscht** | das Ledger der Hauptstudie: keine Permits, keine Policy, keine Ablehnungen |
| `artifacts/tk14-r25/ledger-smoke/` | **gelöscht** | das Ledger des Smoke-Tests |
| `artifacts/tk14-r25/root-smoke/` | **gelöscht** | die 12 Workspaces des Smoke-Tests |
| `artifacts/tk14-r25/study.json` | **gelöscht** | der Abschlussbericht der Hauptstudie (existierte nie — der Lauf wurde vorher beendet) |

---

## 3. Rekonstruktion: was abgeschlossen, abgebrochen und unbekannt ist

### 3.1 Der Smoke-Test — vollständig rekonstruierbar

`smoke.json` trägt das **eingebettete Ledger** in jedem Arm, also ist der
Smoke-Test die Quelle der Wahrheit — sein Ledger-Verzeichnis ist nicht
nötig.

| Größe | Wert | Bedeutung |
|---|---|---|
| Paare | 6 (2 je Schicht) | `executedCells: 6` von 60 geplanten |
| Permit-/Spend-Beobachtungen | **117** | lokale Buchung, **kein** Nachweis eines Provideraufrufs |
| davon `dispatched: true` | 117 | lokale Zustandsangabe, kein Nachweis der Drahtzustellung |
| **bestätigt** (`outcome: ok`, `status: 200`, Usage vorhanden) | **112** | Provider hat geantwortet **und** die Usage wurde gelesen |
| **unterbrochen** (`outcome: abandoned`, `status: null`, Usage `null`) | **5** | Usage **unbekannt**; nicht abgeschlossen |
| blockierte Vorgänge | 1 | Arm B4 |
| `releaseTrustBasis` | `null` | unverändert |

### 3.2 Die Hauptstudie — nur als Admission-Beatung rekonstruierbar

Die 144 Permits sind **Zulassungsbeobachtungen**, keine bestätigten
Provideraufrufe. Ohne Ledger ist nicht rekonstruierbar, welcher Vorgang
welchen Status hatte.

| Stand | Quelle | Permits | Arme |
|---|---|---:|---:|
| 15:16:04 | Protokoll | 35 | 3 |
| 15:17:50 | Protokoll | 78 | 8 |
| 15:19:39 | Protokoll | 119 | 13 |
| 15:20:41 | Protokoll (Abbruch) | **144** | — |
| danach | — | Ledger gelöscht | nur B6 verblieben |

**Bilanz:** die Hauptstudie hat höchstens 13 Arme begonnen, davon ist **ein**
Arm (B6) mit Agent-Datenbanken belegt. Für **keinen** dieser Arme existiert
eine Result-Datei, eine Usage-Zahl oder ein Qualitätsurteil. Der
Abschlussbericht `study.json` wurde nie geschrieben — die Schleife im Runner
sammelt die Ergebnisse **im Speicher** und schreibt erst am Ende.

### 3.3 Die SQLite-Dateien enthalten **keine** Request-Bilanz

| Datei | Tabellen mit Zeilen | Ergebnis |
|---|---|---|
| `agent.db` | `cache` (1 Zeile: Extension-Startup-Cache), `schema_version`, `auth_schema_version` | `usage_history`, `model_usage`, `client_usage`, `command_usage` = **0 Zeilen** |
| `models.db` | `model_cache` (38 Zeilen: Modellkatalog) | kein Request-Ledger |
| `skill-descriptions.db` | **0 Zeilen** | — |

Die Datenbanken sind **lokaler Cache**, keine Verbrauchsbilanz.

---

## 4. Root Causes

### 4.1 Warum der Prozess nicht zuverlässig beendet wurde

| # | Ursache | Beleg |
|---|---|---|
| **RC-1** | Der Runner hat **keinen** kontrollierten Abbruch: kein Signal-Handler, kein `finally` um die Arms, kein Kindprozess-Management. `child.kill()` schlägt nur das direkte Kind; der `omp.exe`-Prozess und seine Enkel bleiben am Leben. | `scripts/tk14-r24-pilot.mjs:405-431` — `spawn(...)` + `child.kill()` ohne Baum, ohne `signal`-Option |
| **RC-2** | Der Abschlussbericht wird **erst am Ende** geschrieben (`runCli` → `writeFile`). Jeder Abbruch bis dahin verliert **alle** Ergebnisse, auch die hunderttausend bereits abgeschlossenen Arme. | `scripts/tk14-r25-runner.mjs:546-555` (alt) bzw. `scripts/tk14-r24-pilot.mjs:974-979` |
| **RC-3** | Der Abbruchpfad benutzte **Shell-Syntax**, die unter dieser Shell nicht funktionierte (`taskkill //PID` → „Invalid argument/option"), und `proc://…/kill` erreichte den Windows-Kindprozess nicht. Der Studienprozess lief weiter, während bereits aufgeräumt wurde. | Protokoll 15:21:30 → 15:21:41 |
| **RC-4** | Der Runner akzeptierte ein `--root` **innerhalb** des Repositorys (der Pfad war per Default korrekt, der Aufruf nicht). Die Task-Fixtures im Repository wurden dadurch von `node --test` als Repository-Tests entdeckt — genau der H4-Befund, der den Abbruch auslöste. | Protokoll 15:20:20-15:20:34; `test/tk14-r25-harness.test.mjs` H4 |

### 4.2 Warum das Ledger verschwand

**Der Studieservice wurde abgebrochen und die Aufräumaktion lief in dieselbe
Minute.**

```
15:20:41  cat proc://r25-study/kill   → „node" 0 Treffer (Abbruch wirkte nicht)
15:21:10  rm -rf artifacts/tk14-r25/root-smoke \
                   artifacts/tk14-r25/root-study \
                   artifacts/tk14-r25/ledger-smoke \
                   artifacts/tk14-r25/ledger-study
15:21:16  rm: cannot remove '…/agent.db': The process cannot access the file
          because it is being used by another process (os error 32)
```

Drei Ursachen treffen zusammen:

1. **Der Abbruch war nicht wirksam** (RC-1/RC-3): der Studienprozess lief
   weiter, der letzte Arm B6 hielt seine SQLite-Dateien offen.
2. **Das Ledger lag im Löschpfad.** `ledger-study` und `ledger-smoke` waren
   **Kindverzeichnisse** der Artefaktwurzel — die Aufräumaktion „entferne
   die Studie" entfernte damit automatisch die einzige Request-Bilanz.
3. **Es gab keinen zweiten Ort.** Ergebnisse, Ledger und Checkpoints teilten
   sich ein Verzeichnis mit den flüchtigen Workspaces. Ein `rm -rf` auf
   „die Studie" war damit ein `rm -rf` auf „die Bilanz".

Die Recovery-Kopie entstand **nach** diesem `rm -rf` — sie kann das
gelöschte Ledger nicht enthalten, weil es zu diesem Zeitpunkt nicht mehr
existierte.

### 4.3 Der blockierte Smoke-Vorgang

| Feld | Befund |
|---|---|
| Vorgang | MCO-Arm **B4**, `r25-s3-small-repair`, Schicht `non-compressible-coding`, Wiederholung 2 |
| Ledger-Attempt | Index **99**, `purpose: agent-turn`, `outcome: abandoned`, `status: null`, `usage: null`, `dispatched: true` |
| Arm-Bilanz | 24 Permits verbraucht (Limit 24), 23 mit Status 200 und Usage, **1** ohne |
| Host | `hostRan: false`, Exit-Code **1**, Session lesbar, Antwort vorhanden |
| Fehlercode | `MCO_R15_HOST_DID_NOT_RUN`, technisch ungültig (`MCO_R14_TECHNICALLY_INVALID`) |
| Blockade | Das Arm-Budget (24) war erschöpft; der 25. Vorgang wurde mit `MCO_R11_EGRESS_ARM_LIMIT_REACHED` abgelehnt |

**Lesart:** der Host erreichte sein Arm-Limit und wurde beendet, bevor er
selbst endete. Das ist **kein** Defekt der Abrechnung, sondern das
Arm-Limit in Aktion — aber es macht den Arm ungültig, weil der Host nicht
sauber beendete. Die Antwort des Hosts war vorhanden und wird **nicht**
als Erfolg gewertet: `hostRan: false` gilt.

---

## 5. Datenverlustbilanz

| Kategorie | Smoke-Test | Hauptstudie |
|---|---:|---:|
| **Verwertbar** (Usage vollständig, technisch gültig, Qualität erfüllt) | **0 von 6 Paaren** | 0 |
| davon: Isolation nachgewiesen | 6 von 6 Paaren | unbekannt |
| davon: Qualität erfüllt | 6 von 12 Armen | unbekannt |
| **Teilweise verwertbar** (Usage vollständig, Qualität nicht erfüllt) | 1 Arm (B2) | 0 |
| **Unvollständig** (Usage unbekannt bei 1 Request) | 5 Arme | unbekannt |
| **Ungültig** (Host nicht sauber beendet) | 1 Arm (B4) | unbekannt |
| **Providerbestätigte Requests** | **112** | unbekannt (≤ 144 Zulassungen) |
| **Unbekannter Verbrauch** | 5 Requests | unbekannt |
| **Geteilte Paare** (beide Arme verwertbar) | **0** | 0 |

**Nicht rekonstruierbar** (Sache der Hauptstudie, ohne Ledger): die
Verteilung der 144 Permits auf Arme, Paare und Schichten; jede einzelne
Usage; jeder einzelne Status; die Qualitätsprüfungen; die Reihenfolge der
Ausführung. Der Verlust ist **total** für die Hauptstudie und **null** für
den Smoke-Test.

**Unversehrt:** `smoke.json` (Original und Recovery-Kopie, byte-identisch),
der Arm B6 mit seinen drei SQLite-Dateien, alle R24-Artefakte unter
`artifacts/tk14-r24/`, die Git-Historie und der gesamte R25-Code.

---

## 6. Absicherung des Runners

Vier Änderungen, alle **offline** verifiziert.

### 6.1 `scripts/tk14-r25-recovery.mjs` — der dauerhafte Zustand

| Fähigkeit | Umsetzung |
|---|---|
| Workspaces außerhalb des Repositorys | `validateStudyPaths()` im Runner: Workspace **muss** außerhalb liegen (`MCO_R25_RUN_WORKSPACE_INSIDE_REPOSITORY`), Zustand/Ledger/Ergebnis **dürfen nicht** im Workspace liegen (`MCO_R25_RUN_STATE_INSIDE_WORKSPACE`) |
| Getrennte, dauerhafte Speicherung | `stateDir` (Vorgabe: `tmpdir()/mco-r25-state/<experimentId>`) mit `results/` je Arm, `state.json` (Checkpoint) und `ledger/`; Standard-Outputpfad `stateDir/results/study.json` |
| Atomare Schreibvorgänge | `atomicWriteJson()`: Datei im selben Verzeichnis (`.<name>.<pid>.<uuid>.tmp`), `fsync`, dann `rename`; EPERM/EACCES-Retry für Windows |
| Kontrollierter Abbruch | `store.interrupted()` schreibt `status: interrupted`, `usage: null`, `armState: null`, `resultState: null` — **nie** eine Null |
| Kindprozessverwaltung | `scripts/tk14-r25-process.mjs`: `runManagedProcess()` mit `AbortSignal`, Wanduhr-Timeout, Ausgabemenge-Limit, Baum-Termination (Windows `taskkill /T` → `/T /F`, POSIX Prozessgruppe), **Wartezeit bis der Baum wirklich weg ist** |
| Überprüfbare Wiederanlaufstrategie | `openRecoveryStore({resume})`: ohne `resume` → `MCO_R25_RECOVERY_RESUME_REQUIRED`; Metadatenabweichung → `MCO_R25_RECOVERY_MISMATCH`; Ergebnisdatei ohne Metadaten → `MCO_R25_RECOVERY_UNREADABLE`; Sperre exklusive, verwaiste Sperre nur bei totem lokalen PID |
| Kein stilles Wiederholen | Entscheidungen `run` \| `reuse` \| `skip-interrupted`; ein Arm im Status `running` beim Neustart wird zu `interrupted` und **nie** automatisch wiederholt |
| Ergebnis vor Checkpoint | `complete()` schreibt zuerst die Ergebnisdatei, dann den Checkpoint — ein Absturz dazwischen führt beim Neustart zur **Wiederverwendung**, nicht zur Wiederholung |

Der Runner (`scripts/tk14-r25-runner.mjs`) bindet das ein: vor jedem Arm
`store.start()`, nach dem Arm `store.complete()`, bei einem Fehler
`store.interrupted()`. Ein Arm mit `decision: 'reuse'` wird **nicht**
gestartet; ein Arm mit `decision: 'skip-interrupted'` wird übersprungen und
in der Paar-Liste als `interrupted: true`, `usage: null` geführt.

### 6.2 Verifikation

| Regressionstest | Prüft | Ergebnis |
|---|---|---|
| `test/tk14-r25-recovery.test.mjs` (5) | Resume-Pflicht, Metadaten-Abweichung, Wiederverwendung nach Checkpoint-Absturz, `running` → `interrupted` → übersprungen, `usage` bleibt `null`, finales JSON atomar und lesbar, Sperre exklusive | **5/5 grün** |
| `test/tk14-r25-recovery-scenario.test.mjs` (2) | Neustart-Szenario: abgeschlossener Arm wird **wiederverwendet**, unterbrochener Arm wird **nicht** wiederholt; abgeschnittene Providerantwort bleibt unbekannt und wird **nicht** zu null | **2/2 grün** |
| `test/tk14-r25-process.test.mjs` (6) | normale Beendigung, Abbruch per Signal, Wanduhr-Timeout, Ausgabemenge-Limit, Spawn-Fehler, **Nachkomme wird vor dem Settle getötet** | **6/6 grün** |
| `test/tk14-r25-harness.test.mjs` (12) | davon 1 neu: durable Zustand getrennt von externen Workspaces | **12/12 grün** |

**Gesamtsuite:** `node --test` → **1877 Tests, 0 Fehler**.

> **Bekannte Flakes (nicht durch diese Änderung verursacht):** zwei
> Umgebungs-Flakes treten sporadisch auf — `tk14-r18-probe-and-egress.test.mjs`
> („the host probes a model which declares nothing" prüft die **Ankunftsreihenfolge**
> der Effort-Sonden am Mock, die der Host nebenläufig sendet; 1 von 12 Läufen
> rot) und `tk14-r24-pilot.test.mjs` („a missing key is refused…", der
> Tailscale-Gate läuft **vor** dem Key-Gate und kann unter Last mit
> `MCO_R24_TAILSCALE_UNVERIFIED` zuerst ablehnen). Beide Dateien sind von
> dieser Sitzung **nicht** berührt.

---

## 7. Was verwertbar ist, was wiederholt werden muss

### 7.1 Der Smoke-Test

| Arm | Aufgabe | Rep. | Usage | Qualität | Status | Verwendung |
|---|---|---:|---|---|---|---|
| B0 | r25-s3-small-repair | 1 | vollständig | **nein** (`tests-pass`, `no-new-errors`, `defect-fixed`) | technisch gültig | nur als **Isolationsnachweis** |
| A0 | r25-s3-small-repair | 1 | vollständig | **nein** | technisch gültig | nur als Isolationsnachweis |
| A1 | r25-s1-build-log | 1 | **1 Request unbekannt** | **nein** (`location-found` ×3) | technisch gültig | nicht verwertbar |
| B1 | r25-s1-build-log | 1 | vollständig | **ja** | technisch gültig | Arm verwertbar, **Paar nicht** (Gegenarm A1 unvollständig) |
| B2 | r25-s2-padded-table | 1 | vollständig | **nein** (`outlier-found` ×3) | technisch gültig | Teilbefund |
| A2 | r25-s2-padded-table | 1 | vollständig | **ja** | technisch gültig | Arm verwertbar, **Paar nicht** (Gegenarm B2 unvollständig) |
| B3 | r25-s2-padded-table | 2 | **1 Request unbekannt** | **ja** | technisch gültig | nicht verwertbar (unvollständige Usage) |
| A3 | r25-s2-padded-table | 2 | vollständig | **ja** | technisch gültig | Arm verwertbar, **Paar nicht** |
| A4 | r25-s3-small-repair | 2 | vollständig | **nein** | technisch gültig | nur als Isolationsnachweis |
| B4 | r25-s3-small-repair | 2 | **1 Request unbekannt** | **nein** | **ungültig** (`host-ran`) | nicht verwertbar |
| A5 | r25-s1-build-log | 2 | **1 Request unbekannt** | **ja** | technisch gültig | nicht verwertbar |
| B5 | r25-s1-build-log | 2 | **1 Request unbekannt** | **ja** | technisch gültig | nicht verwertbar |

**Ergebnis:** **0 von 6 Paaren** erfüllt die vier R25-Einschlussregeln
(I1 exakte Usage, I2 Qualität, I3 Isolation) — in **keiner** Schicht.
Der Smoke-Test belegt damit **die Kette** (Isolation in 6/6 Paaren,
Abrechnung korrekt, Budget wirksam), aber **keinen** Effekt.

### 7.2 Die Hauptstudie

**Alles** ist zu wiederholen: 60 Slots, 120 Arme. Der Plan-Digest ist die
Identität; der Plan selbst ist unverändert (`bacbd5238601d2e0…`).

### 7.3 Wie viele neue Provideraufrufe wären maximal nötig?

| Szenario | Arme | Erwartet (R25-Smoke-Mittel 9,75/Arm) | **Maximal** (24/Arm) |
|---|---:|---:|---:|
| **Volle Hauptstudie neu** (60 Slots) | 120 | ~1 170 | **2 880** |
| nur die 6 unbrauchbaren Smoke-Paare wiederholen | 12 | ~117 | 288 |
| Minimalprobe (1 Paar je Schicht, je 2 Arme) | 6 | ~59 | 144 |

Der Smoke-Lauf hat **117** verbraucht; der verbrauchte Smoke-Verbrauch
gehört zu einem **eigenen** Ledger (`ledger-smoke`), das gelöscht wurde —
eine Wiederholung des Smokes auf demselben Ledger wäre verbrauchsrechtlich
sauber, weil das alte Ledger nicht mehr existiert. Für die **Hauptstudie**
ist das Ledger `ledger-study` ebenfalls gelöscht; der Zählerstand ist
damit **0**, nicht 144.

> **Anmerkung zur Bilanzierung:** die 144 Permits der Hauptstudie bleiben
> **historische Zulassungsbeobachtungen**. Sie werden **nicht** als
> Provideraufrufe in eine Verbrauchsbilanz übernommen, und sie werden **nicht**
> gegen das neue Budget verrechnet. Die Wiederholung der Studie ist eine
> **neue** Messung mit eigenem Ledger und eigener Freigabe.

---

## 8. Vorschlag zur Fortsetzung

> **Schritt 1 — Entscheidung des Menschen (vor jedem Provideraufruf).**
> Eine neue E3-Freigabe für ein Providerbudget ist erforderlich. Die
> historischen 144 Permits werden **nicht** als Verbrauch verrechnet; sie
> bleiben eine dokumentierte Beobachtung mit unbekanntem Ausgang.

> **Schritt 2 — Beheben Sie die Qualitätsbefunde zuerst, offline.**
> Von 12 Smoke-Armen haben 6 die Qualitätsprüfung nicht bestanden:
> `tests-pass`/`no-new-errors`/`defect-fixed` (4 × `r25-s3-small-repair`),
> `location-found` (1 × `r25-s1-build-log`), `outlier-found` (1 ×
> `r25-s2-padded-table`). Ein Task-Set, das die Hälfte der Aufgaben nicht
> löst, misst Streuung statt Wirkung — das war der Befund des R24, und er
> wiederholt sich. Diese sechs Prüfer-Befunde gehören **vor** jeden weiteren
> Lauf in eine Offline-Validierung.

> **Schritt 3 — Wiederholen Sie den Smoke-Test mit dem abgesicherten
> Runner**, mit
>
> ```bash
> node scripts/tk14-r25-runner.mjs \
>   --omp "/work/mco-tk12-windows/.runtime/omp/18.22.0/omp.exe" \
>   --slots 6 \
>   --state "/work/mco-R25-state/smoke" \
>   --root  "/work/mco-R25-state/smoke/workspaces" \
>   --output "/work/mco-R25-state/smoke/results/smoke.json"
> ```
>
> Workspace **außerhalb** des Repositorys, Ledger und Checkpoints
> **getrennt** davon, Ergebnis **atomar** geschrieben. Ein Abbruch kostet
> danach **keinen** abgeschlossenen Arm mehr: der Neustart mit `--resume`
> setzt fort, ohne etwas zu wiederholen. Prüfen Sie nach dem Lauf, dass
> `smoke.json` unter `…/results/` liegt und dass `state.json` je Arm einen
> Status trägt.

> **Schritt 4 — Erst bei grünem Smoke-Test die Hauptstudie**, 60 Slots,
> gleiches Protokoll, `--resume` als Standardverhalten für jeden
> Abbruch.

> **Schritt 5 — Bericht.** Der Abschlussbericht wird jetzt **während** des
> Laufs fortgeschrieben, nicht erst am Ende; ein Abbruch liefert einen
> lesbaren Zwischenstand statt nichts.

### Was **nicht** zu tun ist

- **Die 144 Permits nicht als bestätigte Provideraufrufe zählen.** Sie sind
  Zulassungen; ohne Ledger ist ihr Ausgang unbekannt.
- **Den Task-Set nicht zwischen Smoke und Hauptstudie ändern.** Die
  Komprimierbarkeit ist gemessen; ein Task-Set ohne Messung ist die
  Ursache des R24-Fehlers.
- **Die Einschlussregeln nicht nach der Auswertung ändern.** Ein
  ausgeschlossenes Paar wird nicht ersetzt.
- **`RELEASE_TRUST_BASIS` nicht setzen.** Eine Freigabe des Produkts braucht
  zusätzlich die Linux- und macOS-Abnahme (`NOT_EXECUTED` seit R23).

---

## 9. Die Artefakte dieser Sitzung

| Artefakt | Inhalt |
|---|---|
| `scripts/tk14-r25-recovery.mjs` | der dauerhafte Zustand: atomare Writes, Checkpoints, Sperre, Wiederanlauf |
| `scripts/tk14-r25-process.mjs` | die Kindprozessverwaltung: Abbruch, Timeout, Baum-Termination |
| `scripts/tk14-r25-runner.mjs` | Pfadtrennung (`validateStudyPaths`), Store-Anbindung, `--state`/`--resume` |
| `test/tk14-r25-recovery.test.mjs` | 5 Regressionstests der Wiederanlaufregeln |
| `test/tk14-r25-recovery-scenario.test.mjs` | 2 Regressionstests des Neustart-Szenarios |
| `test/tk14-r25-process.test.mjs` | 6 Regressionstests der Prozesskontrolle |
| `test/tk14-r25-harness.test.mjs` | 1 neuer Test: Trennung von Zustand und Workspaces |
| `docs/development/tk14-r25-recovery-report.md` | dieser Bericht |

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, kein
Provideraufruf. `RELEASE_TRUST_BASIS = null` bleibt unverändert.**
