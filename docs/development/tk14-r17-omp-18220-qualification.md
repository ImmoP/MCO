# TK-14-R17 — Qualifikation von OMP 18.22.0 unter Windows

**Datum:** 17.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `12ef1c6`
**Plattform:** Windows 11 Pro, 10.0.26200.9711 (x64), Node v24.18.0
**Installierter Host:** `omp/18.22.0`, sha256
`3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7`
**Benchmark-Runtime:** `C:\MCO-tk12-windows\.runtime\omp\18.22.0\omp.exe`
(byte-identische Kopie, eigener Digest, eigenes Verzeichnis)

**Kein Provideraufruf, kein Push, kein Merge, keine GitHub Actions,
keine Installation, keine Annahme einer neuen E3-Freigabe. Die globale
OMP-Installation wurde nicht überschrieben — ihr Digest und ihre
Änderungszeit sind nach jedem Lauf unverändert.**

---

## 1. Ergebnis in einem Satz

OMP **18.22.0** besteht die native Abnahme unter Windows **vollständig**,
und die Instabilität des installierten Binaries ist beseitigt: der
Benchmark läuft gegen eine **versionierte lokale Kopie**, deren Version
**und** SHA-256-Digest vor jedem Lauf geprüft werden, während das
Update des Hosts über OMPs **dokumentierte** Schalter abgeschaltet ist.

**Die Entscheidung am Ende dieses Dokuments (§7): GO für OMP 18.22.0 als
zusätzlich qualifizierte Runtime. NO-GO für den autonomen Live-Benchmark
— nicht wegen der Runtime, sondern wegen zweier bereits vorhandener
Defekte, die in §6 gemessen und in §8 benannt sind.**

---

## 2. Runtime identifizieren

| # | Fact | Wert |
|---|---|---|
| 1 | Installierter Pfad | `C:\Users\researcher\AppData\Local\omp\omp.exe` |
| 2 | Version | `omp/18.22.0` (`omp.exe --version`) |
| 3 | **SHA-256** | `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7` |
| 4 | Größe | 254 575 104 Bytes |
| 5 | Änderungszeit | 2026-11-16 23:35:44 +0100 |
| 6 | Windows | Windows 11 Pro, 10.0.26200.9711, x64 |
| 7 | Node | v24.18.0, win32 x64 (kein Bun) |

Der Digest ist **zweifach belegt**: einmal durch die Messung selbst
(`sha256sum`), einmal durch das Update-Protokoll von OMP selbst
(`~/.omp/update/auto-update.log`: „Patched and verified
sha256:3987213b…d87569d7“).

### 2.1 Verfügbare ältere Binaries

| Datei | Version | SHA-256 | Rolle |
|---|---|---|---|
| `omp.exe` | **18.22.0** | `3987213b…d87569d7` | installiert |
| `omp.exe.1794868528518.28036.0.bak` | 18.21.0 | `2880d63e…9a67ec314` | **beobachtet, nicht qualifiziert** |
| `omp.exe.1794821490383.23360.0.bak` | **18.20.2** | `6dbb8ac3…abfb90` | qualifiziert (Labor) |

**Der zuvor qualifizierte Host `omp/18.20.3` existiert auf diesem Rechner
nicht mehr.** Die Kette der automatischen Updates ist an den
Änderungszeiten der Dateien ablesbar:

| Zeitpunkt | Ereignis | Beleg |
|---|---|---|
| 14.11.2026 22:02 | 18.20.2 → **18.20.3** | `omp.exe.1794821490383.23360.0.bak` (18.20.2) |
| 16.11.2026 16:34 | 18.20.3 → **18.21.0** | `omp.exe.1794868528518.28036.0.bak` (18.21.0) |
| 16.11.2026 23:35 | 18.21.0 → **18.22.0** | `~/.omp/update/auto-update.log`, `omp.exe` (18.22.0) |

Die Sicherung des 18.20.3 wurde beim zweiten Update **wegrotiert** — OMP
behält nur die zwei zuletzt verdrängten Dateien. Der qualifizierte Host
der R15-Messung ist damit **weg**; übrig bleiben 18.20.2 (qualifiziert)
und 18.21.0 (beobachtet, nie qualifiziert). Das ist der konkrete
Schaden, den dieser Auftrag verhindern soll — die Versagensrichtung
ist damit belegt, nicht vermutet.

### 2.2 Lokale Changelogs und Schnittstelleninformationen

Es existiert **kein lokal zwischengespeicherter Changelog-Text**. OMP
verwaltet den Changelog über `startup.changelogMode`
(`summary` | `full` | `hidden`) und markiert den gelesenen Stand in
`~/.omp/agent/last-changelog-version` — dort steht `18.22.0`. Lokal
verfügbar sind:

* `~/.omp/update/auto-update.json` — `{"phase":"done","version":"18.22.0"}`
* `~/.omp/update/auto-update.log` — das vollständige Update-Protokoll
  (Abschnitt 5)
* `~/.omp/agent/config.yml` — die globale Konfiguration (Abschnitt 5)
* `omp config list --json` — **629** Konfigurationsschlüssel mit
  Beschreibung (die Schnittstelleninformation des Hosts)
* `omp --help` / `omp update --help`

Die Schnittstelle des Hosts wurde aus dem Binary selbst gelesen
(Strings des Bundles), nicht aus dem Netz.

---

## 3. Native Qualifikation

Alle Läufe gegen die **versionierte Kopie**
`.runtime/omp/18.22.0/omp.exe`, offline, mit dem lokalen Mock.

| # | Abnahme | Kommando | Ergebnis |
|---|---|---|---|
| 1 | Native Hostintegration | `tk12-omp-host-integration.mjs` | **PASS — 18/18** |
| 2 | Native Restore-Abnahme (C1–C11 + durable) | `tk12-omp-native-restore.mjs` | **PASS — 16/16**, 0 fail, 0 blocked |
| 3 | Multi-Original-Restore | `tk14-r8-native-multi-original.mjs` | **PASS** (5 Originale, 3 Referenzen, 3 distinkt, 1 Restore byte-identisch) — mit einer **vorbestehenden** Flakiness (Abschnitt 6.1) |
| 4 | Provider-Registrierung (`runtime.registerProvider`) | `tk14-r15-native-provider.mjs` | **GO** — alle dreizehn Eigenschaften |
| 5 | Hilfsaufrufe und Modellrollen | dieselbe Sonde | **GO** — `auxiliaryCallsReachedTheTransport: true` (28 Aufrufe, 27 Hilfsaufrufe) |
| 6 | Host-Kompaktierung über kontrollierten Provider | `tk14-r15-egress-coverage.mjs` | **PASS** — `host-internal-compaction` grün |
| 7 | Tool-Result-Hook, Veröffentlichung komprimierter Ergebnisse | Hostintegration + Restore | **PASS** — der Produktionspfad mutiert das Ergebnis wirklich |
| 8 | Session-Isolation | `tk14-e3-12-isolation-preflight.mjs` | **PASS** — `ok: true`, beide Arme isoliert |
| 9 | Authority-/TTL-Gates | `tk12-omp-native-restore.mjs` + E3-12 | **PASS** — kein Fremdautorität- oder TTL-Durchgriff |
| 10 | Treatment-Isolation Bypass ↔ MCO | `tk14-e3-12-isolation-preflight.mjs` | **PASS** — Bypass trägt kein MCO, MCO komprimiert/schreibt/veröffentlicht |
| 11 | R15-Egress-Abdeckung (Retry, Redirect, Abbruch) | `tk14-r15-egress-coverage.mjs` | **PASS — 10/10** (Regelrequest, Verdichtung, Denk-Schleife, Transportfehler, abgebrochener Stream, Session-Neustart, parallele Anfragen, Fallback, eingebauter Provider, Budget) |
| 12 | R14 Task A vollständig gegen lokalen Provider-Mock | `tk14-r14-autonomous.mjs` | **PASS** — 3 Paare, isoliert, keine technisch ungültige Konversation |
| 13 | R13-Replay-Regression | `tk14-r13-reproducibility.mjs` | **PASS** — `ok: true`, 0 Provideraufrufe |
| 14 | Persistente Budgetkontrolle | `tk14-e3-11-arm-budget-acceptance.mjs` | **PASS** — 13. Anfrage je Arm verweigert, kein 25. Request, Neustart erhält das Budget, fehlgeschlagene und abgebrochene Anfragen bleiben gebucht |
| 15 | E3-13-Offline-Preflight | `tk14-e3-13-preflight.mjs` | **PASS — 11/11 Tore** |
| 16 | Fail-closed | dasselbe gegen 18.21.0 | **PASS** — `MCO_E3_13_OMP_NOT_QUALIFIED` |

**Die produktive Release-Autorität wurde nicht geöffnet.** Das Gate
nimmt weiterhin nur ein ausdrücklich gesetztes `RELEASE_TRUST_BASIS` an;
das ist in diesem Repository `null` und bleibt `null`.

### 3.1 Die Budgetkontrolle bleibt wirksam

Für sämtliche externen Request-Pfade gilt: das Permit wird **vor** dem
Socket genommen und der Eintrag bleibt im persistierenden Ledger
erhalten. Gemessen:

* Budget-Preflight: `uncontrolled: 0` — jede Anfrage des Hosts war auf
  dem Ledger.
* Egress-Abdeckung: `budget-enforced` grün, `remaining: 0`, Verweigerung
  `MCO_R11_EGRESS_LIMIT_REACHED`.
* Arm-Budget-Abnahme: alle neun Tore grün, auch „failed request stays
  billed“ und „aborted stream stays billed“.
* E3-13: „the arm budget is twelve“ und „the experiment budget is
  twenty-four“ grün.

---

## 4. Relevante Kompatibilitätsänderungen

### 4.1 Die Thinking-Fähigkeitssonde — neu seit 18.21.0

**Das ist die einzige Änderung, die das Verhalten des Hosts gegenüber
MCO verändert, und sie ist erheblich.**

Seit **18.21.0** kennt OMP eine *thinking capability*: ein Modell, dessen
Denk-Fähigkeit nicht verifiziert ist, wird vom Host **vor** dem ersten
Agentenzug ** probing**. Die Sonde stellt eine Frage ohne Werkzeuge:

```
What is 17 times 23? Answer with only the number.
```

Sie wird **einmal je Denkstufe** gestellt — `minimal`, `low`, `medium`,
`high`, `xhigh`, `max` und eine Anfrage ohne `reasoning_effort` — also
**7 Anfragen je (Anbieter, api, Endpunkt, Modell)**. Das Ergebnis wird
in der Tabelle `thinking_capability` der `models.db` **zwischengespeichert**
und bei einem kalten Cache erneut erhoben.

Die Bedingung steht im Binary des Hosts (Bundled-JavaScript):

```js
if (!e.thinking?.unverified || r.reasoning === undefined || r.disableReasoning
    || r.forceReasoningOff || e.transport === "pi-native" || Sm(e.api).length === 0) {
  return s(e, t, r);   // ohne Sonde
}
```

Ein Modell ohne deklarierte `thinking`-/`reasoning`-Angaben und mit der
Api `openai-completions` gilt als `unverified` und wird gesondet. Das
trifft **jedes** Mock-Modell dieses Repositorys **und** die Live-Route
`manifest/minimax/MiniMax-M3-subscription` (deren `models.yml` nur
`id`/`name` deklariert).

**Messbare Folgen.**

| Kennzahl | 18.20.2 | 18.22.0 | Differenz |
|---|---|---|---|
| Provider-Anfragen (R14-A/B, 6 Arme) | 24 | 65 | **+41** (≈ 7 je Arm) |
| Ausgabe-Token (R14-A/B) | 960 | 2 600 | **+1 640** (= 41 × 40) |
| Werkzeugaufrufe | 16 | 16 | 0 |
| Anfragen ohne Werkzeugpalette | 0 | 42 | **+42** |

Der zweite Effekt ist der schwerere: das **absolute** Tokenmaß eines
Laufs ist zwischen 18.20.3 und 18.22.0 **nicht vergleichbar**. Die
Differenz zwischen den Armen bleibt erhalten (beide Arme erhalten
dieselben Sonden), das absolute Maß nicht.

**Der Mock muss die Sonde als Sonde beantworten.** Die diskriminierende
Invariante ist die **Werkzeugpalette**: eine Sonde deklariert **keine**
Werkzeuge, ein Agentenzug deklariert seine. Der Mock beantwortet eine
Werkzeug-freie Anfrage mit einem kurzen Text und **verbraucht keinen
Skriptschritt**. Die Regel steht jetzt in `tk14-r14-autonomous.mjs` und
`tk14-r8-native-multi-original.mjs`.

Ohne diese Regel schlug die Multi-Original-Abnahme auf 18.22.0 **fehl**:
Der indexgesteuerte Mock sah die Sonden als Agentenzüge, der Agent
bekam die Abschlussantwort statt des Werkzeugaufrufs, und der Store
blieb leer. Das war **kein** Defekt von MCO — die Hostintegration
(belegt denselben Kompressions-, Publish- und Restore-Pfad) besteht auf
18.22.0 mit 18/18.

**Was an der Mock-Änderung nicht geändert wurde:** keine Task-Fixture,
keine Modellparameter, keine Kompressionsstrategie. `models.yml` bleibt
unverändert, der Kompressorsatz bleibt `set A + set B`, die
Marker-Liste bleibt dieselbe.

### 4.2 Was unverändert bleibt

Die Host-Schnittstelle, die MCO benutzt, ist unverändert:

* `runtime.registerProvider` nimmt einen benutzerdefinierten Api-Namen
  an und **ruft** den registrierten Transport (Sonde: `transportCalled:
  true`, Stream-Ereignisse, Abbruchsignal und Usage alle beobachtet).
* Eingebaute Api-Namen bleiben reserviert (Sonde: `reservedNameRefused:
  true`).
* `tool_result` wird weiterhin an Extensions geliefert, das Ereignis
  existiert unverändert im Binary.
* Die dauerhafte Ablage, der Purge, die Wiederherstellung nach einem
  abrupten Prozessende und die Freigabe des Backends verhalten sich
  wie unter 18.20.2.

---

## 5. Auto-Update-Risiko

### 5.1 Wie OMP aktualisiert — belegt

`~/.omp/update/auto-update.log` (16.11.2026, 23:35):

```
Current version: 18.21.0
New version available: 18.22.0
Downloading patch from 18.21.0 (38.1MB)…
Patched and verified sha256:3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7
Installing update...
✔ Updated to 18.22.0 at C:\Users\researcher\AppData\Local\omp\omp.exe
```

OMP **ersetzt die eigene ausführbare Datei im Hintergrund beim Start**,
dreht die alte Datei in eine `.bak` und lässt die neue Version zurück.
Der Vorgang ist still: der Host meldet ihn nur in der Oberfläche. Ein
Benchmark, der den installierten Host benutzt, kann also **mitten im
Lauf** auf eine andere Binärdatei wechseln.

### 5.2 Der dokumentierte Abschaltweg

`omp config list --json` nennt **zwei** dokumentierte Schalter:

| Schlüssel | Beschreibung (Original) | Wirkung |
|---|---|---|
| `update.auto` | „Install omp updates in the background on startup; the next launch runs the new version“ | Installation unterbinden |
| `startup.checkUpdate` | „Check for omp updates on startup“ | Versionsprüfung unterbinden |

Beide sind OMPs **eigene** Konfigurationsschlüssel; es wurde **kein
Schalter erfunden**. Der Zustand ist dreifach belegt:

1. **Der isolierte Agenten-Heimraum eines Laufs verweigert die
   Installation bereits von sich aus.** `PI_CODING_AGENT_DIR` zeigt die
   gesamte OMP-Konfiguration in den Lauf, und dort ist `update.auto`
   standardmäßig `false` — gemessen an einem frischen
   `PI_CODING_AGENT_DIR`: `false`.
2. **Die Datei `fixtures/tk14-r17-update-suppression.yml`** liefert beide
   Schlüssel ausdrücklich und wird über `PI_CONFIG_FILES` in denselben
   isolierten Heimprofil geladen. Gemessen an der qualifizierten
   Runtime: `update.auto → false`, `startup.checkUpdate → false`.
3. **Jeder Harness reicht sie weiter.** Alle 17 Harness, die einen
   OMP-Kindprozess starten, setzen `PI_CONFIG_FILES`; ein Test hält das
   fest.

Die **globale** Konfiguration des Rechners (`~/.omp/agent/config.yml`,
dort `update.auto: true`) wird von einem isolierten Lauf **nicht
gelesen** und von MCO **nicht verändert**. Die globale Installation
wird **nicht** überschrieben — nach jedem Lauf sind Digest und
Änderungszeit identisch.

### 5.3 Der bereits vorhandene, wirkungslose Versuch

Vier Harness setzten `OMP_NO_UPDATE: '1'` in die Umgebung des Kindes.
**OMP kennt keine `OMP_*`-Variable** — die Strings des Binaries
enthalten keine. Der Schalter war ein **No-op**. Er ist entfernt und
durch den dokumentierten Weg ersetzt; ein Test verbietet seine
Rückkehr.

### 5.4 Die gewählte Lösung

| # | Maßnahme | Umsetzung |
|---|---|---|
| 1 | Runtime eindeutig identifizieren | `packages/mco-adapter-omp/src/tk14-runtime-pin.js` — Version **und** Digest, ein Eintrag je Build, kein Bereich, keine Wildcard |
| 2 | Updates während des Benchmarks verhindern | `fixtures/tk14-r17-update-suppression.yml` über `PI_CONFIG_FILES` in jedem Harness |
| 3 | Version und Digest vor jedem Benchmark prüfen | `scripts/tk14-r17-runtime-guard.mjs` — Exit-Code 1 bei Abweichung |
| 4 | Unveränderte, versionierte lokale Kopie | `.runtime/omp/<version>/omp.exe` — Dateikopie, byte-identisch, eigener Digest, **nicht** von OMPs Updater berührt, in `.gitignore` |
| 5 | Keine globale OMP-Binary überschreiben | die Kopie ist die Benchmark-Runtime; die Installation bleibt unberührt |

**Die Kopie ist technisch unterstützt und ohne Installation möglich:**
`omp.exe` ist eine selbständige Bun-Binärdatei; sie startet aus einem
beliebigen Verzeichnis, braucht keine Registry-Einträge und keine
Installationsroutine. Gemessen: die Kopie meldet `omp/18.22.0`, hat
denselben Digest und läuft vollständig offline.

---

## 6. Weitere Befunde

### 6.1 Die Multi-Original-Abnahme ist flaky — vorbestehend

Der Meta-Check „the positional comparison would have rejected this
healthy store“ prüft, ob der Fall die geprüfte Abweichung **überhaupt
auslöst**. Das hängt von der Anzahl der Agentenzüge ab und ist nicht
deterministisch. Gemessen über je sechs Läufe:

| Runtime | bestanden | fehlgeschlagen | Fehlerursache |
|---|---|---|---|
| **18.20.2** (zuvor qualifiziert) | 4 | 2 | nur der Meta-Check |
| **18.22.0** | 3 | 3 | nur der Meta-Check |

Die **sachlichen** Prüfungen — Originale persistiert, Referenzen
auflösbar, Restore byte-identisch — bestehen in **jedem** Lauf auf
**beiden** Runtimes. Die Flakiness ist **vorbestehend** und nicht
Folge von 18.22.0. Sie ist in diesem Auftrag **nicht** behoben worden,
weil eine Änderung der Fallkonstruktion eine Änderung der
Task-Fixtures wäre.

### 6.2 Der Offline-A/B-Lauf des R15 meldet eine Differenz — vorbestehend

`tk14-r15-controlled-run.mjs` (Modus `offline`) endet mit
`MCO_R15_UNCONTROLLED_REQUEST`, `mockRequests: 23`, `ledgerRequests: 24`,
`uncontrolled: -1`. Der Ledger enthält **einen** Eintrag im Zustand
`reserved`: ein Permit wurde genommen, die Anfrage aber **vor dem
Socket** abgebrochen und nie abgerechnet.

Belegt ist, dass das **nicht** an 18.22.0 liegt:

* Der **unveränderte** Baum (`git stash`, alle Änderungen entfernt) mit
  der **zuvor qualifizierten** Runtime **18.20.2** liefert **dieselben**
  Zahlen: 23 / 24 / −1.
* Dasselbe mit 18.22.0.
* Alle sechs Arme enden mit Exit-Code 0; es ist kein Zeitabbruch
  (`maxWallClockMs: 600000`).

Die **Budgetkontrolle selbst bleibt wirksam**: das Permit wurde **vor**
dem Socket genommen, die Anfrage ist also gebucht. Der Fehler liegt in
der *Abgleichrechnung* zwischen „Anfragen beim Anbieter“ und
„Ledger-Einträge“ (Bedingung 3 der R15-Auflagen), nicht in der
Durchsetzung des Budgets.

### 6.3 Die Live-Route würde gesondet

`~/.omp/agent/models.yml` deklariert für
`minimax/MiniMax-M3-subscription` **weder** `reasoning` **noch**
`compat.supportsReasoningEffort`. Nach der Logik des Hosts ist dieses
Modell damit `unverified` und **wird gesondet**: 7 zusätzliche
Anfragen an die reale Route je frischem Agenten-Heimraum.

Gegen das gepinnte Budget der 13. E3-Freigabe (**12 je Arm, 24 je
Experiment**) sind das 14 Sonden allein — bei einem Arm mit Hilfsaufrufen
(die R15-Abnahme misst 16–29 Anfragen je Arm) ist das Budget **nicht
haltbar**. Der Transport würde die Sonden korrekt abrechnen (sie gehen
durch ihn), aber das Budget wäre erschöpft, bevor die Aufgabe läuft.

---

## 7. Release-Gate

| # | Bedingung | Umsetzung | Nachweis |
|---|---|---|---|
| 1 | 18.22.0 **explizit zusätzlich** zulassen | `QUALIFIED_OMP_RUNTIMES` in `tk14-runtime-pin.js`; `APPROVED_OMP_VERSIONS` und `EXPECTED_OMP_VERSIONS` werden daraus **abgeleitet** | `tk12-release-gate.test.mjs`, `tk12-laboratory-authority.test.mjs` |
| 2 | Bisher qualifizierte Versionen weiter unterstützen | `18.20.2` und `18.20.3` stehen unverändert in der Liste | dieselben Tests |
| 3 | Keine Wildcards, keine Versionsbereiche | jede Zeile ist `^\d+\.\d+\.\d+$` mit vollem 64-stelligen Digest; die Liste wird aus dem Registry **abgeleitet**, nicht an zwei Stellen gepflegt | `tk14-r17-runtime-pin.test.mjs` |
| 4 | Unsupported-Versionen weiterhin **fail-closed** verweigern | `isApprovedOmpVersion('18.21.0') === false`; das E3-13-Preflight verweigert 18.21.0 mit `MCO_E3_13_OMP_NOT_QUALIFIED` | `tk12-release-gate.test.mjs`, E3-13-Lauf gegen 18.21.0 |
| 5 | Tatsächlichen Runtime-Digest im Live-Preflight überprüfen | Das E3-13-Preflight prüft **Version und Digest** des Binaries gegen dasselbe Registry; der Lauf-Scope prüft zusätzlich, dass das Update abgeschaltet ist | E3-13-Tor 1, `tk14-r17-runtime-guard.mjs` |
| 6 | Produktive Release-Autorität nicht automatisch öffnen | `RELEASE_TRUST_BASIS` bleibt `null`; das Labor-Gate ist getrennt brandet | `tk12-release-gate.js` |

**Die Freigabe ist damit erteilt: OMP 18.22.0 ist zusätzlich
qualifiziert.**

Der **isolierte Start-Gate** (E3-13) prüft die Version und den Digest
des Binaries, **bevor** der erste Request entsteht — ein nicht
qualifiziertes Binary kann den Lauf also nicht starten.

---

## 8. GO / NO-GO für den autonomen Benchmark

### 8.1 GO für OMP 18.22.0 als Runtime — **GO**

Alle nativen Abnahmen bestehen, die Runtime ist stabil (Abschnitt 5),
und die Release-Bedingungen sind erfüllt (Abschnitt 7).

### 8.2 NO-GO für den autonomen **Live**-Benchmark — **NO-GO**

Nicht wegen der Runtime, sondern wegen zweier Punkte:

1. **Das Offline-A/B des R15 endet nicht auf GO** (§6.2). Das ist der
   Start-Gate des autonomen Laufs, und seine Rechnung schließt nicht.
   Der Fehler ist vorbestehend und trifft die alte Runtime genauso —
   aber ein Lauf, dessen Tor nicht grün ist, wird nicht gestartet.
2. **Das gepinnte Budget trägt die Sonde nicht** (§6.3). Auf 18.22.0
   kosten 7 Sonden je Arm 14 der 24 Anfragen der 13. E3-Freigabe, noch
   bevor die Aufgabe läuft.

Der E3-13-**Offline**-Preflight ist dagegen grün (11/11 Tore) — er
beweist die Grenzen des Laufs, nicht seine Machbarkeit im Budget.

### 8.3 Was die Entscheidung nicht behauptet

Sie behauptet nicht, dass ein **Live**-Benchmark mit 18.22.0
durchführbar ist. Sie behauptet, dass die **Runtime** qualifiziert und
stabil ist, und dass die verbleibenden Blocker **gemessen** und
**benannt** sind.

---

## 9. Regressionen

| # | Regression | Kommando | Ergebnis |
|---|---|---|---|
| 1 | `guard` | `npm run guard` | **PASS** — deps OK, toolchain OK (220 Dateien), CI-Matrix in Sync |
| 2 | `verify` | `npm run verify` | **PASS** — 104 Testdateien, 5 Pakete, **1624 Tests, 0 failed** (vorher 103/1605) |
| 3 | Native Host-/Restore-Prüfungen | `tk12-omp-host-integration.mjs`, `tk12-omp-native-restore.mjs` | **PASS** — 18/18 und 16/16 |
| 4 | Multi-Original-Restore | `tk14-r8-native-multi-original.mjs` | **PASS** mit vorbestehender Flakiness (§6.1) |
| 5 | R13-Replay | `tk14-r13-reproducibility.mjs` | **PASS** — 0 Provideraufrufe |
| 6 | R14-A/B-Mock | `tk14-r14-autonomous.mjs` | **PASS** — 3 Paare, isoliert |
| 7 | R15-A/B-Mock | `tk14-r15-controlled-run.mjs` | **FAIL** — `MCO_R15_UNCONTROLLED_REQUEST` (−1), **vorbestehend** (§6.2) |
| 8 | R15-Egress-Abdeckung | `tk14-r15-egress-coverage.mjs` | **PASS** — 10/10 |
| 9 | E3-12-Treatment-Isolation | `tk14-e3-12-isolation-preflight.mjs` | **PASS** |
| 10 | E3-12-Sicherheits-Preflight | `tk14-e3-12-safety-preflight.mjs` | **PASS** |
| 11 | E3-13-Offline-Preflight | `tk14-e3-13-preflight.mjs` | **PASS** — 11/11 Tore |
| 12 | Arm-Budget-Abnahme | `tk14-e3-11-arm-budget-acceptance.mjs` | **PASS** — 9/9 Tore |
| 13 | Budget-Preflight | `tk14-e3-11-budget-preflight.mjs` | **PASS** — `uncontrolled: 0` |

Die beiden roten Punkte (7 und die Flakiness aus 4) sind **vorbestehend**
und mit dem unveränderten Baum gegen die ältere Runtime reproduziert.

---

## 10. Verbleibende Risiken

| # | Risiko | Wirkung | Stand |
|---|---|---|---|
| 1 | Das Offline-A/B des R15 schließt nicht (−1) | Der Start-Gate des autonomen Laufs bleibt rot | vorbestehend; kein Eingriff in diesem Auftrag (Fremdfehler in der Abgleichrechnung) |
| 2 | Die Multi-Original-Abnahme ist flaky | 2–3 von 6 Läufen fallen — **nur** der Meta-Check | vorbestehend; identisch auf 18.20.2 |
| 3 | 7 Sonden je frischem Heimprofil | +41 Anfragen und +1 640 Ausgabe-Token je R14-Lauf; das absolute Tokenmaß ist zwischen 18.20.3 und 18.22.0 **nicht vergleichbar** | gemessen; die Differenz zwischen den Armen bleibt erhalten |
| 4 | Das Budget der 13. E3-Freigabe trägt die Sonde nicht | 14 von 24 Anfragen sind Sonden | gemessen; die Live-Route ist ungeprüft (kein Provideraufruf erlaubt) |
| 5 | OMP kann ein **neues** Verhalten mitbringen | Jede neue Version ist ungeprüft | der Registry-Digest macht einen solchen Wechsel **sichtbar**: das Preflight verweigert einen unbekannten Build |
| 6 | Die Kopie belegt ~243 MiB | `C:` hatte 25 GiB frei | akzeptiert; die Kopie liegt in `.runtime/` und ist aus `.gitignore` ausgenommen |
| 7 | `PI_CONFIG_FILES` ist eine Umgebungsvariable des Hosts, kein Konfigurationsschalter | Ein Host, der sie nicht kennt, ignoriert sie | **unkritisch**: der isolierte Heimprofil verweigert die Installation bereits von sich aus (`update.auto: false`), und der Guard **misst** die Wirkung, statt sie anzunehmen |

---

## 11. Änderungen

**Neu**

* `packages/mco-adapter-omp/src/tk14-runtime-pin.js` — das Registry der
  qualifizierten Runtimes (Version **und** Digest), die beobachteten
  Builds und die Update-Unterdrückung.
* `scripts/tk14-r17-runtime-guard.mjs` — der Wächter: prüft Version,
  Digest und die Wirkung der Update-Unterdrückung; `--prepare` legt die
  versionierte Kopie an; Exit-Code 1 bei Abweichung.
* `fixtures/tk14-r17-update-suppression.yml` — die beiden dokumentierten
  OMP-Schalter.
* `test/tk14-r17-runtime-pin.test.mjs` — 17 Tests.

**Geändert**

* `tk12-release-gate.js`, `tk12-omp-host-integration.mjs`,
  `tk14-r15-native-provider.mjs` — die Versionslisten werden **aus dem
  Registry abgeleitet** statt an drei Stellen gepflegt.
* `tk14-r15-controlled-run.mjs`, `tk14-e3-11-budget-preflight.mjs`,
  `tk14-e3-12-isolation-preflight.mjs`, `tk14-e3-12-safety-preflight.mjs`,
  `tk14-e3-13-preflight.mjs`, `tk14-e3-11-arm-budget-acceptance.mjs` —
  die Hostprüfung prüft **Version und Digest** desselben Registry-
  Eintrags; das Live-Preflight prüft den tatsächlichen Digest.
* `tk14-r14-autonomous.mjs`, `tk14-r8-native-multi-original.mjs` — der
  Mock beantwortet eine werkzeuglose Anfrage (die Sonde des Hosts) als
  Sonde und verbraucht keinen Skriptschritt.
* 17 Harness — `PI_CONFIG_FILES` mit der Update-Unterdrückung; das
  wirkungslose `OMP_NO_UPDATE` entfernt.
* `.gitignore` — `/.runtime/`.

**Nicht geändert:** Task-Fixtures, Modellparameter, Kompressionsstrategien,
globale OMP-Konfiguration, installierte OMP-Binärdatei, produktive
Release-Autorität.
