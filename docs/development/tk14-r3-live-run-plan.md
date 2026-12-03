# TK-14 / R3 — Ausführungsplan für den nächsten Live-Lauf

**Status:** **Vorbereitung. Der Lauf hat NICHT stattgefunden.**
Dieses Dokument ist die ausführbare Prozedur für **genau ein** A/B-Paar,
sobald eine menschliche Freigabe vorliegt. Es enthält **kein** Ergebnis,
**keinen** Messwert und **keine** Sparquote.

**Stand:** 15.11.2026 · **Code-Commit:** `e9e168ddc99f9218e5510acd783d374fc97a2978`
(Diagnose, Gate, Aufgaben, Offline-Abnahme; der Plan selbst ist später
entstanden und trägt keine Code-Änderung)
· **Branch:** `feat/tk13-pi-adapter` · **Worktree:** `/work/mco-tk12-windows`
· **Host:** OMP 18.20.2 (installiert)

**Belege:** `docs/development/tk14-r3-compression-activation.md` (Ursache,
Diagnose, Gate, Aufgaben, Abnahme), `docs/planning/external-approvals.md`
(E3), `docs/development/real-model-pilot-runbook.md` (Ablauf, Gates,
Messfelder), `docs/development/subscription-route-readiness.md` (die Route).

---

## 1. Der Gate-Status: was vor dem Lauf freigegeben sein muss

### 1.1 Die E3-Lage ist **ausgeschöpft**

Die E3-Freigabe vom 15.11.2026 deckt **zwei** Paare — das erste Paar und
die Erweiterung „Restore-Fix-Retest" — und **beide sind verbraucht**:

| Paar | Freigabe | Ergebnis | Verbraucht |
| --- | --- | --- | --- |
| 1 (Basis) | E3 eingeschränkt, 15.11.2026 | `PILOT_RESTORE_FAILED`, +78,9 % | ✅ |
| 2 (Erweiterung) | E3 erweitert, 15.11.2026 | ohne Abbruch, aber **ohne** Kompression und **ohne** Restore, +88,0 % | ✅ |
| **3 (dieser Plan)** | **nicht erteilt** | — | ❌ |

Die Erweiterung gilt zudem **ausschließlich** für die bestehende
`add100.ts`-Aufgabe (`docs/planning/external-approvals.md`, Bedingung 2 der
E3-Erweiterung). **Die neue R3-Aufgabe 1 ist davon nicht gedeckt.**

### 1.2 Was der Lauf von der Freigabe braucht

| # | Bedingung | Begründung |
| --- | --- | --- |
| **1** | **Eine neue menschliche E3-Freigabe** für **genau ein** A/B-Paar, gegen dieselbe Route `manifest/minimax/MiniMax-M3-subscription`, dasselbe Gateway `http://100.64.0.10:2100/v1`, OMP 18.20.2 | Der Pilot verweigert ohne `--e3-approval` **und** `--human-e3-approved` jeden Start (`PILOT_E3_APPROVAL_REQUIRED`). Die bestehende Freigabe ist verbraucht. |
| **2** | **Die Freigabe muss die neue Aufgabe 1 umfassen** (Compression Effectiveness), nicht `add100.ts` | `add100.ts` misst den Umweg, nicht die Kompression: der Agent musste Bytes ändern und las das Original sechsmal (`tk14-r3-compression-activation.md` §4.1). |
| **3** | **Ein providerseitiger Kostendeckel** (`PROVIDER_SIDE_BUDGET_CAP`) für das Lauf-Fenster | `--budget-usd` ist eine **Stop-nach-dem-Fakt**-Grenze, keine finanzielle Obergrenze; auf einer Abo-Route meldet der Provider strukturell `0` (`e3-preflight-report.md` §3). |
| **4** | **Ein erreichbares Gateway über Tailscale** | `PILOT_TAILSCALE_UNVERIFIED` bei fehlendem aktivem Nachweis. Die Ausnahme gilt nur für **eine** Adresse. |
| **5** | **Der Key in der Umgebung** (`MANIFEST_API_KEY`), **nicht** in einer Datei | Der Pilot prüft die Session auf genau diesen Wert: `PILOT_SECRET_LEAK`. |
| **6** | **Unverändert nicht erteilt:** E1, E2, E4–E8 | Keine Kostenaussage, keine Gateway-Historie, keine Veröffentlichung. |

### 1.3 Der Entscheid — und die Bedingung, an der er hängt

Der **NO-GO** steht, aber **nicht** wegen mangelnder technischer
Vorbereitung: das Gate `PILOT_COMPRESSION_UNUSED` steht, die Aufgabe ist
wirksam nachgewiesen, der Restore ist bytegenau nachgewiesen.

Der NO-GO steht, weil **Punkt 1 und 2** eine **menschliche Entscheidung**
sind, die dem Auftraggeber gehört.

**Was R3 zusätzlich empfiehlt und was der Freigebende entscheiden muss:**

| # | Empfehlung | Grund | Im Umfang dieses Plans? |
| --- | --- | --- | --- |
| **A** | **Genau ein Paar fahren** (`--tasks 1`) | Der Auftrag nennt genau ein Paar. | ✅ **ja** |
| **B** | **Die neue Aufgabe 1** statt `add100.ts` | `add100.ts` misst den Umweg. Ohne diese Wahl ist der Lauf wertlos. | ✅ **ja** |
| **C** | **Drei Paare** statt einem | Ein Paar trennt keine Streuung von einem Effekt — der zweite Live-Lauf hat genau das gezeigt (+88,0 % = Modellstreuung). | ⚠️ **dem Freigebenden überlassen** — der Auftrag sagt „genau ein Paar" |
| **D** | **Identische Werkzeugauswahl** in beiden Armen | Im zweiten Lauf hatte Arm B ein Werkzeug mehr in der Angebotspalette. | ✅ **im Pilot bereits erfüllt** (beide Arme: `--tools=bash`, §4) |
| **E** | **Arm-Transkripte und -Stores erhalten** | Der zweite Lauf wurde unentscheidbar, weil sein Arm-Verzeichnis mit dem Arm gelöscht wurde. | ⚠️ **im Pilot derzeit NICHT erfüllt** — siehe §5, offene Lücke |

---

## 2. Der Preflight — jede Prüfung vor dem ersten Provideraufruf

Die Reihenfolge ist bindend. **Kein** Schritt darf übersprungen werden.

### 2.1 Die nativen Abnahmen gegen den installierten Host (ohne Provider)

```bash
cd /work/mco-tk12-windows

# 1 — native OMP-Hostintegration (18 Prüfungen)
node scripts/tk12-omp-host-integration.mjs --omp "C:/Users/researcher/AppData/Local/omp/omp.exe"

# 2 — native Restore-Abnahme (16 Prüfungen)
node scripts/tk12-omp-native-restore.mjs --omp "C:/Users/researcher/AppData/Local/omp/omp.exe"

# 3 — Offline-Abnahme der R3-Aufgaben (3 Arme)
node scripts/tk14-r3-offline-acceptance.mjs --omp="C:/Users/researcher/AppData/Local/omp/omp.exe"
```

**Erwartung:**

| Schritt | Erwartetes Ergebnis | Gemessen am 15.11.2026 |
| --- | --- | --- |
| 1 | `OVERALL PASS` (18 Prüfungen) | ✅ `OVERALL PASS` |
| 2 | `pass: 16, fail: 0, blocked: 0` | ✅ 16 / 0 / 0 |
| 3 | `"ok": true`, 3 Arme, alle Prüfungen grün | ✅ `ok: true`, 3/3 |

**Abbruch, wenn** ein Schritt nicht besteht. Die E3-Erweiterung verlangt
das für Schritt 2 ausdrücklich (Bedingung 6).

### 2.2 Das Offline-Preflight des Piloten (Loopback, kein Provider)

```bash
node scripts/real-model-pilot.mjs --offline-preflight \
  --omp "C:/Users/researcher/AppData/Local/omp/omp.exe" \
  --extension "/work/mco-tk12-windows/fixtures/tk14-pilot-lab-extension.ts"
```

**Erwartung:** `requestCheck.ok === true`, `settlement.ok === true`,
`extensionLoaded === true`, `note` nennt den lokalen Mock.

### 2.3 Die Gates des Piloten — alle aktiv, geprüft am 15.11.2026

| Gate | Code | Wirkung | Zustand |
| --- | --- | --- | --- |
| E3-Freigabe | `PILOT_E3_APPROVAL_REQUIRED` | verweigert den Start ohne Freigabe | ✅ **fail-closed belegt** (Lauf ohne Flag → `providerCalls: 0`) |
| Request-Obergrenze | `PILOT_REQUEST_LIMIT_REACHED` | stoppt nach dem 20. Request | ✅ aktiv (`maxRequests: 20`) |
| Timeout | — | `--max-time=300` je Arm, Harness-Backstop +30 s | ✅ aktiv |
| Secret | `PILOT_SECRET_LEAK` | endet den Lauf sofort | ✅ aktiv (Session-Prüfung auf den Key-Wert) |
| Session-Isolation | — | je Arm eigener `agentDir`, `storeDir`, Workspace | ✅ aktiv (`/work/mco-tk12-windows` — produktiver Store nie benannt) |
| HTTP-Allowlist | `PILOT_ENDPOINT_HTTP_NOT_ALLOWED` | genau **eine** Ausnahme, zeichenweise | ✅ aktiv |
| Tailscale | `PILOT_TAILSCALE_UNVERIFIED` | aktiv, vor dem ersten Byte, nie zwischengespeichert | ✅ aktiv |
| Route-Drift | `PILOT_ROUTE_DRIFT` | bricht den Lauf ab | ✅ aktiv |
| Fallback | `PILOT_ROUTE_FALLBACK_REJECTED` | bricht den Lauf ab | ✅ aktiv |
| **Kompression** | **`PILOT_COMPRESSION_UNUSED`** | **bricht den Lauf ab, wenn die Kompression nicht griff** | ✅ **aktiv, in R3 neu** |

**Kein automatischer Fallback:** die Route ist vor dem Lauf gepinnt
(`fallback_index: 0`), und jeder Fallback oder jede Drift bricht ab. Es
gibt **keinen** Adapter-Wechsel und **keinen** anderen Host als Fallback.

### 2.4 Der Dry-Run (zeigt, was der Live-Lauf tun würde, ruft nichts)

```bash
node scripts/real-model-pilot.mjs --dry-run
```

**Prüfen im Output:** `mode`, `taskCount`, `endpoint`, `model`, und dass
`abortConditions` die **`PILOT_COMPRESSION_UNUSED`** enthält.

---

## 3. Der Startbefehl

### 3.1 Der Befehl

```bash
cd /work/mco-tk12-windows

MCO_E3_APPROVAL='<token aus der neuen Freigabe>' \
node scripts/real-model-pilot.mjs \
  --human-e3-approved \
  --omp "C:/Users/researcher/AppData/Local/omp/omp.exe" \
  --model manifest/minimax/MiniMax-M3-subscription \
  --access-model flat_rate \
  --endpoint http://100.64.0.10:2100/v1 \
  --extension "/work/mco-tk12-windows/fixtures/tk14-pilot-lab-extension.ts" \
  --task-set tk14-r3-log \
  --tasks 1 \
  --max-requests 20
```

**Erwartung:** genau **ein** A/B-Paar — Arm A (`bypass`) zuerst, Arm B
(`mco`) danach, jeweils mit eigenem Verzeichnis, Store und Workspace.

### 3.2 Die Flags, einzeln

| Flag | Wert | Warum |
| --- | --- | --- |
| `MCO_E3_APPROVAL` | Token aus der **neuen** Freigabe | Die technische Flagge. Sie ist **allein** nicht genug. |
| `--human-e3-approved` | Flag | Die dokumentierte menschliche Entscheidung. Der Pilot liest das Freigabedokument **nicht** selbst. |
| `--omp` | Pfad zu `omp.exe` 18.20.2 | Der installierte Host. |
| `--model` | `manifest/minimax/MiniMax-M3-subscription` | Die **einzige** freigegebene Route. Sie hat ein eigenes Kontingent (anderer Anbieter als Terra/Luna/Sol). |
| `--access-model flat_rate` | Abo-Route | Die Dollargrenze entbehrlich (sie würde nichts begrenzen); die **Request**-Obergrenze gilt identisch. |
| `--endpoint` | `http://100.64.0.10:2100/v1` | Die **einzige** Allowlist-Ausnahme; nur mit aktivem Tailscale-Nachweis. |
| `--extension` | **absoluter** Pfad | Die Labor-Extension. Nur Arm B lädt sie; Arm A läuft ohne. |
| `--task-set tk14-r3-log` | der Name der Aufgabe | **Die Auswahl der R3-Log-Aufgabe** (TK-14/R4, §5.1). Ohne dieses Flag fährt der Pilot `add100.ts` und misst den Umweg. |
| `--tasks 1` | genau ein Paar | Der Auftrag. |
| `--max-requests 20` | 20 | Die Obergrenze je Arm; sie wird **vor** dem Request geprüft. |
| *(kein Timeout-Flag)* | — | Der Host-Timeout von **300 s** stammt aus `PILOT_DEFAULTS.maxExecutionMs` und wird vom Pilot **automatisch** als `--max-time=300` an den Host gegeben (`pilotArmArgs`, Zeile 342). Er ist **kein** CLI-Flag und gehört deshalb **nicht** in den Befehl. |

**Nicht gesetzt und warum:**

| Flag | Warum nicht |
| --- | --- |
| `--budget-usd` | Auf einer Abo-Route meldet der Provider strukturell `0`; die Grenze würde nichts begrenzen. `--max-requests` ist die Grenze. **Die providerseitige Kostengrenze bleibt trotzdem Pflicht** (§1.2, Punkt 3). |
| `--max-cost-usd` | Optional; auf der Abo-Route ohne Wirkung. |
| `--dry-run` | Kein Live-Lauf. |

### 3.3 Was **vorher** gesetzt sein muss

```bash
# Der Key kommt aus der Umgebung, nie aus einer Datei.
export MANIFEST_API_KEY='<Wert>'
```

Der Pilot schreibt in das isolierte `models.yml` **nur den Namen**
(`apiKey: MANIFEST_API_KEY`) und reicht **nur den Wert** an den
Kindprozess weiter. `OPENAI_API_KEY` und artverwandte stehen **nicht** auf
der Whitelist.

---

## 4. Die Messung — was der Lauf belegen kann und was nicht

### 4.1 Was die Messfelder des Arms tragen

Jedes Feld steht einzeln; **nichts** wird zu einer „Tokens"-Zahl
zusammengefasst.

| Feld | Quelle | Belegtyp |
| --- | --- | --- |
| `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheCreationTokens` | die `usage` der Assistenten-Nachricht | `provider_reported` |
| `providerTotalTokens` | der Provider | `provider_reported` |
| `tokenStructure.cacheIncludedInInput` | der Vergleich der Summen | `calculated` |
| `totalTokens` / `billableTokens` | abgeleitet | `calculated` |
| `agentTurns`, `auxiliaryCalls`, `providerRequests` | die Session des Agenten | `measured` |
| `latencyMs` | die Harness-Zeitmessung | `measured` |
| `solved` | die Datei, aus dem Workspace **zurückgelesen** | `measured` |
| `restore` | das Werkzeugergebnis des Hosts | `measured` |
| `route.fallbacks` | die Session des Agenten | `measured` |
| `extension` | der Lebenszyklusbericht der Labor-Extension | `measured` |
| `effectiveness` | die Analyse des Transkripts | `measured` |
| **`diagnosis`** | **die Zähler des Adapters + die Analyse des Transkripts** | **`measured`** |
| **`compressionGate`** | **das Gate** | **`measured`** |
| **`measuresCompression`** | **das Gate** | **`measured`** |

### 4.2 Die drei Felder, die den Lauf entscheiden

| Feld | Bedeutung |
| --- | --- |
| `diagnosis.compressionState` | `none` \| `applied-unused` \| `applied-used` |
| `compressionGate.ok` | `false` ⇒ die Tokenzahl dieses Arms misst **nicht** die Kompression |
| `measuresCompression` | dasselbe als Boolean, bequemer zu lesen |

**Ein Lauf mit `compressionGate.ok === false` ist kein A/B-Ergebnis.** Die
Tokens bleiben trotzdem im Artefakt und in den aggregierten Kosten — der
Pilot zieht **keine** Tokens ab.

### 4.3 Die Qualitätsprüfung — deterministisch, bytebasiert

Für die neue Aufgabe 1 prüft `checkCompressionSufficiency`
(`scripts/build-tk14-r3-tasks.mjs`) **Bytes**, nie die Modellprosa:

| # | Fehlerort | Meldung |
| --- | --- | --- |
| 1 | `src/parser/tokenizer.ts:148` | `cannot read properties of undefined` |
| 2 | `src/parser/lexer.ts:92` | `expected "if" to be "else"` |
| 3 | `src/runtime/evaluator.ts:311` | `Maximum call stack size exceeded` |
| 4 | `src/runtime/scopes.ts:57` | `scopeToken is not defined` |

**Alle vier Orte und alle vier Meldungen** müssen im komprimierten
Ergebnis stehen. Der Check prüft zusätzlich, dass das Ergebnis den
Marker `[mco-log-summary:v1` trägt und **kleiner** ist als das Original.
**Offline belegt:** 39 325 → 6 476 Byte (−83,5 %), alle vier Orte und alle
vier Meldungen erhalten.

### 4.4 Die Abbruchbedingungen

Drei Ereignisse beenden den Lauf **sofort**:

| Code | Ereignis |
| --- | --- |
| `PILOT_SECRET_LEAK` | ein Secret im Session-Store des Agenten |
| `PILOT_RESTORE_FAILED` | ein gespeichertes Original ließ sich nicht zurücklesen |
| `PILOT_QUALITY_VIOLATION` | ein Q-Gate schlug fehl |

Und der neue Gate-Zustand:

| Code | Ereignis | Wirkung |
| --- | --- | --- |
| `PILOT_COMPRESSION_UNUSED` | die Kompression griff nicht (oder wurde nicht genutzt) | der Lauf endet **vor dem nächsten Arm**; der beendete Arm bleibt vollständig im Artefakt |

---

## 5. Die offenen Lücken — ehrlich benannt

### 5.1 Die R3-Aufgaben sind im Live-Pilot **nicht auswählbar** — Stand: **geschlossen**

**Befund (15.11.2026, unverändert gültig).** `scripts/real-model-pilot.mjs`
erzeugte seine Aufgaben ausschließlich über `syntheticTask(index)`. Die
R3-Aufgaben (`buildTestLog()`, `buildByteManifest()`) waren **nur** in
`scripts/tk14-r3-offline-acceptance.mjs` verdrahtet. Ein Live-Lauf mit
`--tasks 1` fuhr damit `add100.ts` — die Aufgabe, die den Umweg misst.

**Stand (TK-14/R4): die Lücke ist geschlossen.** Der Pilot kennt jetzt
das Task-Set `--task-set tk14-r3-log`; es lädt die R3-Log-Aufgabe und
fährt **ein** Paar. Der **Standard ist unverändert**: ohne das Flag
läuft weiterhin `syntheticTask(index)`.

**Belegt (offline, gegen OMP 18.20.2).** `scripts/tk14-r4-offline-acceptance.mjs`
— 37 Prüfungen, 0 Fehler, drei Arme, kein Provideraufruf. Der Dry-Run
mit `--task-set tk14-r3-log` meldet:

```json
"tasks": [
  { "name": "test-run.log", "file": "test-run.log", "bytes": 39325,
    "criterion": "the answer must name all 4 failure locations and their messages" }
],
"taskSet": "tk14-r3-log",
"taskCount": 1
```

**Details und die genaue CLI-Syntax:**
`docs/development/tk14-r4-live-task-wiring.md`.

**Die Freigabe bleibt trotzdem nötig.** Die neue menschliche E3-Freigabe
aus §1.2 Punkt 1 und Punkt 2 ist **nicht** erteilt; die Verdrahtung
ersetzt sie **nicht**. Der Startbefehl in §3.1 bleibt ohne
`--task-set tk14-r3-log` **unvollständig** — er würde `add100.ts`
fahren und damit weiterhin den Umweg messen.

### 5.2 Die Arm-Transkripte werden nach dem Lauf gelöscht

**Befund.** Der Live-Pilot entfernt das Arm-Verzeichnis am Ende jedes Arms
(`rm(armAgentDir, …)`, Zeile 2408). Der zweite Live-Lauf wurde dadurch
**unentscheidbar**: das Arm-Transkript, das die Form der Werkzeugausgabe
gezeigt hätte, war gelöscht.

**Was R3 dafür tut:** die Diagnose zählt den Kompressionspfad **im
Adapter** — sie braucht das Transkript **nicht**, um zu sagen, was
komprimiert wurde und warum das Übrige nicht. Das Transkript bleibt für
die *Modellprosa* und die *Turn-Zählung* nützlich, aber nicht mehr für die
Kernfrage.

**Was trotzdem gilt:** das Artefakt des Laufs sollte **aufbewahrt** werden,
damit die Zahlen des Paares nachprüfbar sind.

---

## 6. Der Ablauf in der Reihenfolge

| # | Schritt | Befehl / Handlung | Abbruch, wenn |
| --- | --- | --- | --- |
| 1 | Arbeitsbaum prüfen | `git status --short` (leer) | uncommittete Änderungen |
| 2 | Commit prüfen | `git log --oneline` zeigt den Code-Commit `e9e168d` in der Historie (der Plan und der Anhang sind spätere reine Dokumentations-Commits auf demselben Branch) | anderer Commit |
| 3 | Native Hostintegration | `node scripts/tk12-omp-host-integration.mjs --omp "…"` | nicht `OVERALL PASS` |
| 4 | Native Restore-Abnahme | `node scripts/tk12-omp-native-restore.mjs --omp "…"` | nicht 16/0/0 |
| 5 | Offline-Abnahme R3 | `node scripts/tk14-r3-offline-acceptance.mjs --omp="…"` | nicht `ok: true` |
| 6 | Pilot-Offline-Preflight | `node scripts/real-model-pilot.mjs --offline-preflight …` | `requestCheck.ok !== true` |
| 7 | Dry-Run | `node scripts/real-model-pilot.mjs --dry-run` | `PILOT_COMPRESSION_UNUSED` fehlt in den Abbruchbedingungen |
| 8 | **Freigabe einholen** | menschliche Entscheidung, `docs/planning/external-approvals.md` | keine Freigabe → **kein Lauf** |
| 9 | Key setzen | `export MANIFEST_API_KEY='…'` | leer |
| 10 | Tailscale prüfen | der Pilot prüft selbst, aktiv, vor dem ersten Byte | `PILOT_TAILSCALE_UNVERIFIED` |
| 11 | **Live-Lauf** | der Befehl aus §3.1 | ein Abbruchcode |
| 12 | Artefakt sichern | das Laufartefakt **aufheben** | Artefakt fehlt |
| 13 | Auswerten | `diagnosis`, `compressionGate`, `measuresCompression` je Arm prüfen | `compressionGate.ok === false` ⇒ **kein** A/B-Ergebnis |
| 14 | Dokumentieren | den Lauf in `docs/development/e3-live-ab-run.md` fortführen | — |

**Schritt 11 ist der einzige Provideraufruf.** Schritte 1–7 und 9–10
rufen keinen Provider.

---

## 7. Was dieser Plan **nicht** ist

- **Kein ausgeführter Lauf.** Kein Provideraufruf, kein Tokenwert, keine
  Sparquote, kein Messergebnis.
- **Keine simulierte Freigabe.** Schritt 8 ist eine menschliche
  Entscheidung; dieser Plan beantragt sie und ersetzt sie nicht.
- **Kein Push, kein Merge, keine GitHub Actions, keine Installation.**
- **Keine neue Kompressionsstrategie.** Die R3-Aufgaben werden von den
  **bestehenden** Kompressoren (`log`, `dense-lines`) getragen.
- **Keine neue Auswertung der Live-Messung.** Der zweite Live-Lauf bleibt
  ein **negatives** Ergebnis (+88,0 %) und wird **nicht** umklassifiziert.

## 8. Der Stand

**Belegt (offline, gegen den installierten Host):** die Kompression wirkt
(39 325 → 6 476 Byte, alle vier Fehlerorte und Meldungen erhalten); der
Restore ist bytegenau (mit und ohne Klammern); das Gate steht und würde den
zweiten Live-Lauf gestoppt haben; die **R3-Log-Aufgabe ist im Live-Pilot
auswählbar** (`--task-set tk14-r3-log`, TK-14/R4, §5.1; 37 Prüfungen
gegen OMP 18.20.2, 0 Fehler); 1 342 Tests sind grün.

**Belegt (live):** nichts Neues. Zwei Läufe, beide **negative** Ergebnisse
(+78,9 % und +88,0 %), der zweite ohne jede Kompression.

**Offen:** der Live-Nachweis (Freigabe nötig), die Aufbewahrung der
Arm-Transkripte (§5.2), die Warteschlange des `tabular-config`-Kompressors
(benannt, nicht behoben), ein zweiter Statistikpunkt.
