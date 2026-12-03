# TK-12 — Native C1–C11-Abnahme unter OMP 18.20.0 (Windows)

Issue #25 / #24; Branch `fix/tk12-c5-redacted-pipeline`, lokal auf dem
Basiscommit `0754b7f` (der native Abnahmelauf von `feat/tk12-omp-native-contracts`).

**Status: Die C1–C11-Abnahme läuft vollständig offline gegen die installierte
OMP-Binary und einen Loopback-Mock — **11 PASS, 0 FAIL, 0 BLOCKED**.
Keine Produktiv-Extension installiert, kein echter Provider, kein Push,
kein Merge. Das Release-Gate bleibt GESCHLOSSEN.**

---

## 1. Gap-Matrix — Ausgangslage vor diesem Auftrag

Die Spalte „Zustand vorher" beschreibt den Belegstand **am Basiscommit
`543e492`**, nicht den nach diesem Auftrag.

| ID | Assertion (Spec §7.5) | Zustand vorher | Zustand nachher | Evidenzquelle (nachher) |
| --- | --- | --- | --- | --- |
| **C1** | `tool_call.id == tool_msg.tool_call_id == "call_mco_stable_0001"` | **nur synthetisch** (`packages/mco-benchmarks/test/agent-contracts.test.mjs`) | **nativ belegt** | Mutate-Arm: echter OMP-Request + OMP-Tool-Result |
| **C2** | Rollenfolge `['system','user','assistant','tool']` | **nur synthetisch** | **nativ belegt** | dieselben drei Requests, native Rollenfolge |
| **C3** | Ersetzter Content enthält MCO-Marker **und** ist < 500 B (Original > 500 B) | **nur synthetisch** | **nativ belegt** | mutierter Wire-Text (Marker + Byte-Länge) |
| **C4** | Passthrough: kein Marker, Original unverändert, Secret noch vorhanden | **nur synthetisch** | **nativ belegt** | Bypass-Arm gegen Baseline-Arm (sha256-identisch) |
| **C5** | Session enthält das mutierte Ergebnis; Secret weder in `content` noch in `details` | **nur synthetisch**; der Pilot prüfte nur die *Form* (ohne reales Secret) | **nativ belegt — PASS** (§9.2) | echte Session-JSONL des OMP-Hosts, `content` **und** alle vier `details`-Felder; die Ansicht `sessionSecretLocations` ist **leer** |
| **C6** | Secret nicht im ersetzten Wire-Content | **nur synthetisch** | **nativ belegt** | mutierter HTTP-Request |
| **C7** | Unbekannter Tool-Name ⇒ Tool-Result mit `"not found"` (kein Abbruch) | **nicht nachgewiesen** | **nativ belegt** | eigener „unknown-tool"-Arm: OMP erzeugt den Ergebnisblock selbst |
| **C8** | `sha256(Passthrough-Body) == sha256(Baseline-Body ohne MCO)` | **nativ belegt** (Pilot, `BYPASS_NOT_BYTE_IDENTICAL`) | **nativ belegt** (unveränderte Aussage, plus Bypass == Bare) | Bare-Arm (ohne Extension) vs. Bypass-Arm (Extension, nur beobachtend) |
| **C9** | `sha256(Mutate-Body) != sha256(Baseline-Body)` | **nur implizit** (Pilot prüfte Kürzung, nicht den Hash) | **nativ belegt** | sha256 über die rohen Request-Bodies |
| **C10** | Restore im echten Modell-Request angeboten, ausgelöst und vom Host ausgeführt; richtige Session; redigierter Inhalt; keine Restore-Loops | **teilweise** (Pilot: Ausführung + native Werbung, aber ohne Loop-Zählung, ohne Session-Abgleich, ohne Redaktionsnachweis) | **nativ belegt** | Mutate-Arm: Katalog-Werbung + Restore-Ausführung + Session-Bindung + Loop-Zählung |
| **C11** | Verlorenes Original ⇒ expliziter Fehler oder sicherer Fallback, **keine** Rekonstruktion | **nicht nachgewiesen** | **nativ belegt** | eigener „lost"-Arm: das gespeicherte Original wird unter dem laufenden Host gelöscht |

Zusätzlich, vorher **nicht vorhanden**:

| Nachweis | Zustand vorher | Zustand nachher |
| --- | --- | --- |
| Persistenter Store **im OMP-Host** (Datei-Backend, `createDurableStore()` + `createDurableStoreLifecycle()`) | Quellmodule vorhanden, nie im Host ausgeführt | nativ ausgeführt: `open` → `purge` → `close` im OMP-Prozess |
| Wiederanlauf über **zwei OMP-Prozesse** mit abrupten Prozessende | nicht vorhanden | nativ ausgeführt |
| Restore nach dem Purge verweigert | nicht vorhanden | nativ ausgeführt |
| Recovery-Gate, Session-Isolation, fehlgeschlagener Purge, Shutdown bei laufenden Operationen | nur als Unit-Test gegen Attrappen | nativ im OMP-Prozess |

---

## 2. Die Contract-Suite — Prüfung der Repräsentation

`packages/mco-benchmarks/src/agent-contracts.js` bleibt **unverändert**. Ihre
elf stabilen IDs und die gemeinsame Verwendung für OMP und Pi bleiben erhalten:

* `CONTRACT_IDS` = `C1 … C11` (eingefroren);
* `verifyAgentContract(snapshot)` / `assertAgentContract(snapshot)` sind der
  **einzige** Verifier — der native Runner ruft genau diese Funktion auf und
  gibt **keine** eigene Contract-Logik wieder;
* `packages/mco-benchmarks/test/agent-contracts.test.mjs` prüft dieselben
  IDs für `fixture('omp')` und `fixture('pi')` und bleibt unverändert.

**Befund zur Repräsentation.** Die Suite bildet alle elf Anforderungen der
Spec §7.5/§7.6 und der NF-12/NF-13/NF-14 ab. Zwei Präzisierungen wurden im
Runner vorgenommen, **ohne** die Suite zu ändern:

1. **C5 prüft den Sentinel, die Pattern-Prüfung des Kernels tut mehr.** Die
   Suite kennt nur den Sentinel (`secretSentinel`), nicht das
   Redaktions-Pattern-Verzeichnis des Kernels. Der native Runner prüft C5
   zusätzlich gegen den **gesamten persistierten Session-Text** und nicht
   nur gegen `content` und `details` des gematchten Eintrags. Das ist
   **eine zusätzliche** Bedingung: die Suite kann nur PASS liefern, wenn die
   strengere native Bedingung ebenfalls erfüllt ist.
2. **C9 allein ist schwach.** `sha256(mutate) != sha256(baseline)` ist auch
   dann erfüllt, wenn sich nur der Tool-Katalog unterscheidet. Im nativen
   Lauf wird C9 deshalb nie allein ausgewertet: C3 (Marker) und C6 (kein
   Secret im ersetzten Content) müssen im selben Arm erfüllt sein. Das ist
   keine Abschwächung, sondern das Verhindern eines Schein-PASS.

Beide Ergänzungen sind additiv: sie können einen PASS nur in einen FAIL
umwandeln, nie einen FAIL in einen PASS.

---

## 3. Die native Harness

### 3.1 Artefakte

| Datei | Rolle |
| --- | --- |
| `scripts/tk12-omp-native-contracts.mjs` | der Runner: OMP-Arme, Evidenzsammlung, Contract-Auswertung, Bericht |
| `fixtures/tk12-omp-native-contracts-probe.ts` | das Labor-Fixture (isolierte OMP-Extension), **nicht installierbar** |
| `packages/mco-adapter-omp/test/tk12-native-contracts.test.mjs` | 26 Unit- und Negativtests (ohne OMP, ohne Provider) |

### 3.2 Die OMP-Arme

Jeder Arm läuft in einem **frischen, temporären Agent-Home**
(`PI_CODING_AGENT_DIR`) gegen **denselben** Loopback-Mock auf `127.0.0.1`.

| Arm | Extension | Mock-Skript | Zweck |
| --- | --- | --- | --- |
| `bare` | **keine** | `bash` | Referenz-Bytes „ohne MCO" |
| `observe` | Fixture, Modus `bypass` | `bash` | Bypass-Bytes; beobachtet nur |
| `mutate` | Fixture, Modus `mutate` | `bash-then-restore` | Mutation, Session, Restore |
| `unknown` | Fixture, Modus `mutate` | `unknown-tool` | unbekannter Tool-Name |
| `durable-write` | Fixture, Modus `durable` | `bash-then-restore` | persistieren, dann **abruptes** Prozessende |
| `durable-restore` | Fixture, Modus `durable` | `restore-only` | zweiter Prozess: Recovery + Restore + Purge + Close |
| `durable-refuse` | Fixture, Modus `durable` | `restore-only` | dritter Prozess: Restore nach dem Purge verweigert |
| `durable-foreign` | Fixture, Modus `durable` | `restore-only` | fremde Session: die Referenz löst nicht auf |
| `durable-purge-write` | Fixture, Modus `durable` | `bash-then-restore` | eigener Store für den Purge-Fehlerfall |
| `durable-purge-fail` | Fixture, Modus `durable` | `restore-only` | Purge, der nicht löschen kann, meldet den Fehler |
| `durable-lost` | Fixture, Modus `durable` | `bash-then-restore` | gespeichertes Original geht verloren |
| `detected` | Fixture, Modus `mutate` | `bash` | gemessene Grenze: katalogerkanntes Secret |

### 3.3 Warum die Evidenz nativer ist als ein Snapshot

* Der **Mock ist das Modell**, nie der Werkzeugausführer: er antwortet
  ausschließlich mit einer Assistentennachricht oder einem Tool-**Aufruf**.
  Er schreibt **niemals** ein Tool-Ergebnis. Jedes Tool-Ergebnis in einem
  erfassten Request stammt damit vom OMP-Host. Das gilt für C7
  (`not found`), C10 (Restore) und C11 (verlorenes Original).
* Die **SHA-256-Korrelation** zwischen OMP`s eigenem
  `before_provider_request`-Hook und den HTTP-Captures wählt die
  Agent-Requests. OMP sendet zusätzlich **eigene Auxiliary-Provider-Calls**
  (Skill-Routing-Hinweise) an denselben Endpunkt; im Pilotprofil waren es
  28 pro Arm, und diese erreichen den Hook
  nie. Der Runner benutzt `parseProviderCorrelation()` und
  `correlateProviderRequests()` aus dem bestehenden Pilot **unverändert**.
  Eine fehlende, unvollständige oder mehrdeutige Korrelation bleibt
  **fail-closed**.
* Die Auswahl des Tool-Result-Requests ist **inhaltsbasiert**: der Request
  muss eine Tool-Nachricht mit der gesuchten `tool_call_id` **und** die
  passende Assistenten-Tool-Call-Nachricht enthalten. Auxiliary-Requests
  tragen genau eine `user`-Nachricht und keine Tool-Nachricht; sie können
  nie ausgewählt werden. Weicht der Tool-Ergebnis-Text zwischen zwei
  Treffern ab, wird der Request **verweigert**, nicht geraten.

### 3.4 Das Labor-Fixture — was es ist und was es nicht ist

`fixtures/tk12-omp-native-contracts-probe.ts` ist **ausschließlich** die
ausdrücklich gekennzeichnete temporäre Offline-Labor-Hälfte:

* Es öffnet das TK-11-Gate mit einer **synthetischen** Attestierung. Eine
  echte Attestierung kann zum Zeitpunkt des ersten Tool-Ergebnisses nicht
  existieren: die Session-JSONL wird **nach** dem `tool_result`-Hook
  geschrieben. Die synthetischen Strings sind nach OMP-Form gebaut und
  enthalten keinen beobachteten Wert. Sie entscheiden **nur**, ob MCO ein
  Tool-Ergebnis überhaupt patchen darf — **sie sind niemals Contract-Evidenz**.
  Jedes C1–C11-Votum stammt aus den beobachteten Host-Ereignissen und den
  erfassten HTTP-Bodies.
* Es schreibt **inhaltsfreie** Beobachtungen: die SHA-256-Korrelation
  (Sequenznummer + Digest), boolesche Host-Registry-Fakten, die
  inhaltsfreien Lifecycle-Codes und die inhaltsfreien Bypass-Zähler des
  Kompressionskerns. Kein Prompt, kein Tool-Schema, kein Session-Text, kein
  Pfad, keine Zugangsdaten.
* Es verweigert jede Tätigkeit, wenn nicht `MCO_TK12_NC_ALLOW`,
  `PI_CODING_AGENT_DIR` und eine bekannter Modus vorhanden sind. Es ist
  nicht aus einem Paket-Index exportiert und darf nie gebündelt werden.

### 3.5 Der synthetische Marker und die redigierte Pipeline

Der Marker im Tool-Output ist `sk-mcotk12marker7q9x3kd` — eine **vom
Redaktionskatalog erkannte** Credential-Form.

Im ersten TK-12-Lauf war der Marker bewusst **keine** katalogerkannte
Form. Grund war der Defekt, den dieser Branch behebt: der Kompressionskern
würdigte das **rohe** Payload, verweigerte jedes katalogerkannte Secret
(`MCO_COMPRESS_SECRET`) und gab den Payload byte-identisch zurück — ein
solches Secret hätte die gesamte Beobachtung abgeschaltet, bevor ein
einziger Contract belegbar würde.

Mit der **redigierten Pipeline** (§3.6) beurteilt die Kompressionssperre
das **redigierte** Payload. Das Secret ist dann schon entfernt, die Sperre
greift nicht mehr, und der Marker kann die echte Secret-Semantik des
Katalogs prüfen: er verschwindet aus dem komprimierten Wire-Text, aus dem
gespeicherten Original und aus dem Restore-Ergebnis.

Die Form des Markers ist so gewählt, dass er ein **Secret** bleibt und
nichts anderes:

* `sk-…` ist ein Katalog-Präfix, der Wert wird erkannt und ersetzt;
* er enthält **keinen** Lauf von sieben oder mehr Hex-Zeichen und **keinen**
  Lauf von sieben oder mehr Ziffern — sonst gälte die Zeile als Commit-ID
  und bliebe als *geschützter* Inhalt im komprimierten Text erhalten
  (das würde C3 und C6 brechen).

Der Arm `detected` misst zusätzlich einen **zweiten**, vom Marker in jedem
Zeichen verschiedenen Katalog-Wert (`sk-…`). Beide Arms sind in der
Abnahme secret-frei.

### 3.6 Die redigierte Pipeline

Die Reihenfolge der Schritte ist geändert — und diese Änderung ist der
Fix:

1. **Redigierung zuerst.** `redactTextForStore()` — dieselbe öffentliche
   Funktion und **derselbe Katalog**, den der Store benutzt, **einschließlich
   der `extraPatterns` des Aufrufers**. Der Katalog kommt aus der
   bestehenden internen Capability-Verbindung (`redactedStoreCapability()`),
   die dem TK-09-Kern ohnehin die Store-Operationen gibt. Es gibt damit
   **genau einen** Secret-Katalog; kein zweiter, abweichender Katalog.
2. **Die Kompressionssperre urteilt danach** über das redigierte Payload.
   Sie behält ihre Semantik: ein Payload, das **außerhalb** der
   Redigierungsmarker noch ein Secret trägt, wird weiterhin mit
   `MCO_COMPRESS_SECRET` verweigert, nicht persistiert und byte-identisch
   zurückgegeben.
3. **Komprimierung, Persistenz und Restore** arbeiten auf der redigierten
   Fassung. Das gespeicherte Original ist die redigierte Fassung, und das
   Restore liefert **exakt** sie zurück.

Vorbedingung dafür ist, dass der Redigierungsmarker
`[REDACTED:<name>]` **kein** Secret ist: die strukturierte Paar-Regel sieht
`<sensibler Name>: [REDACTED:…]` sonst selbst als Credential. Dafür gibt es
die **marker-bewusste** Prädikatsfunktion `containsSecretOutsideMarkers()`.

**Die Rabattregel ist eng gefasst.** Ein Treffer wird nur dann rabattiert,
wenn **beide** Bedingungen erfüllt sind:

1. Die Trefferspanne ist **exakt** eine Marker-Spanne — der Marker ist der
   **ganze** getroffene Wert. Die strukturierte Paar-Regel trifft das ganze
   `<Name>: <Wert>`; ihre Spanne läuft therefore über den Marker hinaus,
   sobald der Wert weitergeht. Eine bloße **Überlappung** reicht darum
   nicht: ein Secret, das über die Markergrenze hinausreicht, wird nicht
   rabattiert.
2. Der Markername ist einer, den der **Katalog** erzeugen kann
   (`buildMarker` schreibt den Namen der ausgelösten Regel). Ein Marker mit
   einem unbekannten Namen wurde von jemand anderem geschrieben — untrusted
   Input kann `[REDACTED:<Secret>]` fälschen. Ein solcher Marker wäscht das
   in ihm eingeschlossene Secret nicht weg.

Ein Marker ist damit **kein Herkunftsnachweis**. Ein echtes Secret unmittelbar
vor oder nach einem Marker überlappt dessen Spanne nicht und bleibt
erkannt; ein Secret **innerhalb** einer markerförmigen Region wird erkannt,
weil der gefälschte Name kein Katalogname ist. Die wiederholte Redigierung
bleibt idempotent, und das redigierte Ergebnis bleibt rabattierbar.

Die `containsSecret()`-Semantik selbst ist **unverändert** — sie bleibt die
Guard-Frage („ist hier ein Secret drin?") und darf eine marker-ähnliche
Form nicht übersehen. Die Evidenzprüfung des TK-11-Gates benutzt sie
weiterhin für die Wire- und Session-Prüfung: eine unredigierte Session
kann dort nie als C5-Pass gelten.

---

## 4. Zuordnung der Host-Ereignisse zum Snapshot

Der gemeinsame Verifier erwartet einen Snapshot in der Form

```
{ originalText, marker, secretSentinel, baseline:{messages}, passthrough:{messages},
  mutate:{messages}, unknownTool:{messages}, session:{role,content,details},
  restore:{ok,content,loops}, lost:{lost,error,fallback} }
```

Die Zuordnung ist eineindeutig:

| Snapshot-Feld | Quelle (beobachtet) |
| --- | --- |
| `originalText` | Tool-Ergebnis-Text des `bare`-Arms (unveränderter Original-Output) |
| `marker` | der im mutierten Text **beobachtete** MCO-Marker (`[mco-log-summary:v1` / `[mco-diff-summary:v1`); wurde keiner beobachtet, ist das Feld `null` und C3/C4 sind **BLOCKED** |
| `secretSentinel` | der synthetische Marker |
| `baseline` | HTTP-Body des `bare`-Arms mit dem Tool-Ergebnis |
| `passthrough` | HTTP-Body des `observe`-Arms mit dem Tool-Ergebnis |
| `mutate` | HTTP-Body des `mutate`-Arms mit dem mutierten Tool-Ergebnis |
| `unknownTool` | HTTP-Body des `unknown`-Arms mit dem „not found"-Ergebnis |
| `session` | der von OMP persistierte `toolResult`-Eintrag der echten Session-JSONL (`role`, `content`, `details`) |
| `restore` | vom OMP-Host erzeugtes Restore-Ergebnis (Text), die Restore-Runden, der registrierte Werkzeugname, die native Werbung im Modell-Request, die Session-Bindung |
| `lost` | das vom OMP-Host erzeugte Fehlerergebnis des verlierenden Originals |

---

## 5. Der persistente Store im OMP-Host

Geprüft wurde die Kette

```
Original speichern → bestätigte Persistenz → komprimierten Tool-Result
veröffentlichen → redigiertes Original wiederherstellen → Session bereinigen
→ Restore verweigern
```

mit `createDurableStore()` (explizit `preference: 'files'`) und
`createDurableStoreLifecycle()`.

* **`node:sqlite` wird nicht angenommen.** OMP läuft in Bun; die Auswahl
  nutzt das Datei-Backend ausdrücklich. Es wird kein unbewiesener Fallback
  genommen.
* **Recovery-Gate:** `lifecycle.open()` läuft vor der ersten Mutation; ein
  fehlgeschlagener Wiederanlauf setzt den Adapter dauerhaft auf Bypass.
* **Abruptes Prozessende:** der Arm `durable-write` wird mit `SIGKILL`
  beendet, sobald der Mock den mutierten Request sieht. **Kein**
  `session_shutdown`-Callback läuft; das Store-Verzeichnis bleibt mit dem
  persistierten Original und dem Journal-Eintrag zurück.
* **Wiederanlauf über zwei OMP-Prozesse:** der Arm `durable-restore` startet
  einen zweiten OMP-Prozess mit **derselben** Session und **demselben**
  Store-Verzeichnis. Der Wiederanlauf läuft, das redigierte Original wird
  wiederhergestellt, `session_shutdown` purgt die Session und gibt das
  Backend frei.
* **Restore nach dem Purge verweigert:** der Arm `durable-refuse` startet
  einen dritten Prozess auf derselben Session und desselben Verzeichnis —
  der Restore muss **explizit** scheitern.
* **Verlorenes Original:** der Arm `durable-lost` löscht die gespeicherte
  Originaldatei, **während** der Host läuft und das Journal den Eintrag noch
  kennt. Es wird keine Antwort vorbereitet: der Restore muss mit einem
  expliziten Fehler scheitern (`L1`, `MCO_STORE_MISSING`), und es darf
  **keine** Rekonstruktion aus dem komprimierten Text entstehen.
* **Session-Isolation:** der Arm `durable-foreign` bietet in einer **anderen**
  Session die Referenz der fremden Session an — der Restore muss
  **verweigert** werden.
* **Fehlgeschlagener Purge:** der Arm `durable-purge-fail` ersetzt den Pfad
  des gespeicherten Originals durch ein Verzeichnis desselben Namens,
  während der Host läuft. Die Löschung kann nicht bestätigt werden; der
  Lifecycle meldet `MCO_OMP_PURGE_NOT_CONFIRMED` und **nie** eine
  bestätigte Löschung.
* **Shutdown bei laufenden Operationen:** die Reihenfolge der
  Lifecycle-Ereignisse zeigt, dass `close` **nach** dem Purge aufgezeichnet
  wird — der Shutdown drainiert die laufende Operation, bevor das Backend
  freigegeben wird.

---

## 6. Sicherheit und Reproduzierbarkeit

* **Nur Loopback.** Der Mock bindet an `127.0.0.1`; die `baseUrl` wird
  zusätzlich durch `assertLoopbackUrl()` geprüft. Es gibt keinen Proxy, kein
  DNS, keine Weiterleitung. Ein Test prüft, dass der Runner keine externen
  Provider-Hostnamen enthält.
* **Keine echten Zugangsdaten.** Der Marker und das katalogerkannte Secret
  sind synthetisch und werden ausschließlich über temporäre
  Umgebungsvariablen der Kindprozesse transportiert.
* **Keine Secrets in Berichten.** Der Runner druckt ausschließlich
  Contract-IDs, Statuse und statische Diagnosecodes. Die
  `--verbose`-Diagnose enthält Lifecycle-Codes, boolesche Host-Fakten und
  Zähler — keine Payloads, keinen Session-Text, keine Pfade.
* **Temporär und flüchtig.** Alle Agent-Homes, Projektverzeichnisse und
  Store-Verzeichnisse liegen unter einem `mkdtemp`-Verzeichnis und werden
  im `finally` entfernt. Die OMP-Konfiguration (`models.yml`, `config.yml`)
  entsteht **ausschließlich** im temporären Agent-Home, nie in einer
  Benutzerkonfiguration.
* **Negativtests.** `packages/mco-adapter-omp/test/tk12-native-contracts.test.mjs`
  beweist, dass fehlende Wire-Captures, manipulierte Session-Daten, eine
  fehlende Tool-Registrierung, ein Restore-Loop, ein unredigierter Restore,
  eine Session-Abweichung, ein nicht beobachteter Marker, ein verlorener
  Store-Eintrag und eine unbegrenzte unbekannte Werkzeug-Runde die Abnahme
  **wirklich blockieren** — nie PASS erzeugen.

---

## 7. Plattformmatrix

| Plattform | Node (Test-Harness) | OMP-Laufzeit | Status | Nachweis |
| --- | --- | --- | --- | --- |
| Windows 11 x64 | 24.18.0 | OMP 18.20.0 (Bun) | **bestätigt** | dieser Bericht; alle Kommandos unten |
| Windows / Node 22 | 22.x | — | **NOT_EXECUTED** | nicht ausgeführt |
| Linux x64 | 22.x / 24.x | — | **NOT_EXECUTED** | nicht ausgeführt |
| macOS x64 / arm64 | 22.x / 24.x | — | **NOT_EXECUTED** | nicht ausgeführt |

Der Test-Harness (Node.js) und die Laufzeit des OMP-Prozesses (Bun) sind
**verschiedene Fakten**. Der Runner meldet sie getrennt (`RUNTIME …`):
Harness-Version, Plattform, Architektur, OMP-Version und das im OMP-Prozess
tatsächlich geöffnete Store-Backend.

Der Runner ist nicht mehr auf Windows beschränkt: die früheren
`MCO_NC_WINDOWS_REQUIRED`-Sperren sind entfernt, die Umgebungs-Allow-Liste
enthält die POSIX-Variablen (`HOME`, `TMPDIR`, `XDG_*`, `LANG`, `LC_ALL`).
Eine Plattform, auf der der Lauf nicht ausgeführt wurde, bleibt
**NOT_EXECUTED** und wird nie als PASS berichtet.

Die vollständigen Anleitungen für Windows, Linux und macOS stehen in
`docs/development/tk12-native-platform-runbook.md`.

---

## 8. Reproduktion

```powershell
npm run guard
npm run verify

node --test packages/mco-adapter-omp/test/tk12-native-pilot.test.mjs
node --test packages/mco-adapter-omp/test/tk12-native-contracts.test.mjs

node scripts/tk12-omp-native-pilot.mjs --omp "C:\Users\researcher\AppData\Local\omp\omp.exe"
node scripts/tk12-omp-native-contracts.mjs --omp "C:\Users\researcher\AppData\Local\omp\omp.exe"
```

`--verbose` ergänzt die inhaltsfreien Diagnosen je Arm, die Runtime-Matrix
und die `durable.*`-Prüfzeilen. Die plattformspezifischen Kommandos für
Linux und macOS stehen in
`docs/development/tk12-native-platform-runbook.md`.

---

## 9. Abschlussbericht

### 9.1 Ergebnis

Native Abnahme gegen die installierte **OMP 18.20.0** auf Windows/Node
24.18.0, vollständig offline gegen einen Loopback-Mock auf `127.0.0.1`:

| ID | Status | Diagnosecode | Evidenzquelle |
| --- | --- | --- | --- |
| C1 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | Mutate-Arm: OMP-Request + OMP-Tool-Result |
| C2 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | dieselben drei Requests, native Rollenfolge |
| C3 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | mutierter Wire-Text: `[mco-log-summary:v1`, 314 B < 500 B, Original 5 545 B |
| C4 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | Bypass-Arm: Marker fehlt, Original unverändert, Marker enthalten |
| C5 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | echte Session-JSONL: **keine** Stelle trägt das Secret — weder `content` noch `details` (§9.2) |
| C6 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | mutierter HTTP-Request ohne Marker |
| C7 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | „not found"-Ergebnis, vom OMP-Host erzeugt, 1 Runde |
| C8 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | Bare-Arm und Bypass-Arm byte-identisch |
| C9 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | sha256(Baseline) ≠ sha256(Mutate) |
| C10 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | native Werbung im Modell-Request, Restore-Ausführung, Session-Bindung, 0 Restore-Runden, Restore = **exakt** die redigierte persistierte Fassung (5 549 B) |
| C11 | **PASS** | `MCO_NC_CONTRACT_VERIFIED` | verlorenes Original ⇒ expliziter Fehler, keine Rekonstruktion |

**Gesamtstatus: PASS — 11 PASS, 0 FAIL, 0 BLOCKED.**

Der Gesamtstatus ist nur dann PASS, wenn alle elf Nachweise erbracht sind;
ein FAIL kann nicht durch einen anderen PASS ersetzt werden.

### 9.2 C5 — die Root-Cause-Analyse und ihre Behebung

#### Die Messung (vor der Behebung)

C5 war der einzige nicht erfüllte Contract. Die Ursachen ließen sich an
den echten OMP-Session-Einträgen **trennen**; die Diagnose nennt nur
Rolle, Feld, Werkzeugaufruf und Länge, **niemals** einen Rohwert:

| # | Fehlerquelle | Beobachtet | Behoben |
| --- | --- | --- | --- |
| 1 | **Ursprüngliches Bash-Tool-Result** (`content`) | Der mutierte Eintrag war bereits sauber: 314 B MCO-Summary, `details.trace` auf den TK-11-Marker gesetzt, **kein** Secret im Eintrag. | — |
| 2 | **Restore-Tool-Result** (`content`) | **Hier** stand das Secret: das Restore legt das gespeicherte Original zurück in den Session-Store. | ja |
| 3 | **Spätere Einträge** (`details.trace` u. a.) | `sessionSecretLocations` meldete **genau einen** Treffer: `toolResult.content` des Aufrufs `call_mco_restore_0002`. Kein weiterer Eintrag, kein `details`-Feld. | ja |
| 4 | **Katalogerkanntes Secret** (Arm `detected`) | Der Kompressionskern verweigerte den Payload (`MCO_COMPRESS_SECRET`, im Bypass-Zähler des OMP-Prozesses belegt), persistierte **nichts**, und das **rohe** Secret blieb in der Session. | ja |

Die Kette, die die drei Beobachtungen erzeugte:

* Das Kompressions-Guard beurteilte das **rohe** Payload. Ein
  katalogerkanntes Secret löste `MCO_COMPRESS_SECRET` aus: nichts wurde
  persistiert, und das rohe Secret blieb im Session-Store des Agenten.
* Ein Payload, das der Katalog **nicht** erkannte, wurde komprimiert und
  vom Store nicht redigiert — das Restore legte es unverändert in den
  Session-Store.
* Das Restore prüfte gegen das **unredigierte** Original (`checked.text
  !== original`) — für ein Payload mit Secret war diese Prüfung strukturell
  unerfüllbar.

#### Der Architekturentscheid

Die Reihenfolge der Schritte wird geändert: **die Redigierung läuft vor
der Kompressionssperre**, und die Sperre urteilt danach über das redigierte
Payload (§3.6).

* **Ein Katalog, keine Doppelung.** Die Vorabredigierung nutzt
  `redactTextForStore()` — dieselbe öffentliche Funktion und denselben
  Katalog, den der Store benutzt.
* **Idempotenz.** `redactTextForStore(redacted) === redacted` — der Store
  redigiert das bereits redigierte Text ein zweites Mal und erhält dieselben
  Bytes; die Referenz bleibt an sie gebunden.
* **Keine zusätzlichen Pattern-Kataloge.** Der einzige neue Baustein ist das
  marker-bewusste Prädikat; es benutzt denselben Katalog.
* **Redaktionsfehler.** Eine typisierte Ablehnung (unterminierter
  PEM-Schlüssel, JSON ohne sichere Ersetzung) bedeutet: das Payload trägt
  weiterhin ein Secret. Es geht **unverändert** an das Guard, das
  `MCO_COMPRESS_SECRET` meldet, **nicht** persistiert und den originalen
  Byte-für-Byte zurückgibt — die TK-09-Fail-Safe-Semantik bleibt
  unverändert.
* **Die Sperre selbst wird nicht abgeschwächt.** Ein Payload, das
  **außerhalb** der Redigierungsmarker noch ein Secret trägt, wird weiterhin
  mit `MCO_COMPRESS_SECRET` verweigert. Die `containsSecret()`-Semantik
  bleibt unverändert; die Evidenzprüfung des TK-11-Gates benutzt sie
  weiterhin für Wire und Session.

#### Die verbleibenden Sicherheitsfälle

Jeder Fall hat einen eigenen Regressionstest in
`packages/mco-core/test/tk12-c5-redacted-pipeline.test.mjs`:

| Fall | Ergebnis |
| --- | --- |
| Secret in `content` | PASS — komprimierter Text und persistiertes Original tragen kein Secret |
| Secret ausschließlich in `details.trace` | PASS — der Trace wird durch den TK-11-Patch auf den statischen Marker gesetzt; das Secret erreicht die Session nicht |
| Secret im späteren Restore-Tool-Result | PASS — das Restore liefert **exakt** die redigierte persistierte Fassung |
| Fehlgeschlagene Redigierung | PASS — `MCO_COMPRESS_SECRET`, keine Persistenz, Original byte-identisch |
| Nach der Redigierung nicht mehr komprimierbar | PASS — `MCO_COMPRESS_UNCLASSIFIED`, keine Persistenz |
| Beschädigte oder fehlende Store-Referenz | PASS — expliziter Fehler, **keine** Rekonstruktion aus dem komprimierten Text |
| Bypass mit unverändertem Original | PASS — der Bypass liefert das redigierte Original byte-identisch zurück; das rohe Secret wird **nicht** zurückgegeben |

**Ein unredigierter Session-Eintrag kann nie als C5-PASS gelten.** Die
Abnahme prüft das nicht als einzelnes Vokabular, sondern über die
Wurzelursachen-Ansicht `sessionSecretLocations`: sie meldet **jede** Stelle
— Rolle, Feld, Werkzeugaufruf, Länge — an der das Secret noch steht. Im
Abschlusslauf ist diese Liste **leer**, im Mutate-Arm **und** im
`detected`-Arm.

#### Der Wall-Zeit-Befund — jetzt **diagnostisch**, nicht entscheidend

Beim Wiederholen des Piloten zeigte sich ein **vorbestehender** Flakiness:
OMP hängt gelegentlich `\nWall time: N.NN seconds` an ein Bash-Ergebnis —
abhängig von der Last des Rechners, nicht vom Payload. Ein Byte-Vergleich
zweier Läufe desselben Payloads scheiterte dadurch sporadisch. Der
Nachweis, dass der Befund **nicht** von dieser Änderung stammt: der
Basiscommit `0754b7f` versagte in 2 von 14 Läufen mit
`BYPASS_NOT_BYTE_IDENTICAL` bzw. `RESTORE_NOT_BYTE_IDENTICAL`.

Die Notiz gehört zum **Host**, nicht zum Payload. Der C5-Patch hat sie
zunächst **vor** den Byte-Vergleichen entfernt. Das war jedoch eine
Vertragsverletzung: C8 ist definiert als
`sha256(Passthrough-Body) == sha256(Baseline-Body)` über die
**unveränderten, tatsächlich übertragenen** HTTP-Request-Bytes. Ein
Vorab-Normalisieren hätte **zwei verschiedene Byte-Sequenzen als
byte-identisch zertifiziert** — genau die Aussage, die C8 widerlegen soll.

**Jetzt gilt:** die Notiz wird **ausschließlich diagnostisch** verwendet.

* **C8** (`verifyOmpSafeModeEvidence`) vergleicht die **rohen** Wire-Bodies
  byte für byte. Keine Normalisierung.
* **Restore-Integrität** (`inspectNativeRestoreExchange`) vergleicht die
  tatsächlich gespeicherten mit den tatsächlich zurückgegebenen Bytes.
  Keine Normalisierung.
* `stripWallTimeNotice()` bleibt als **Diagnosehilfe** erhalten: sie benennt
  die wahrscheinliche Ursache einer **bereits beobachteten** Abweichung
  (`differsOnlyByWallTimeNotice()`), und sie ersetzt nie die Bytes.
* Kann die Messumgebung keine stabile Byte-Identität gewährleisten, ist das
  ein **FAIL** — `BYPASS_NOT_BYTE_IDENTICAL` bzw.
  `RESTORE_NOT_BYTE_IDENTICAL` — und **nie** ein PASS.

Ein Unterschied, der sich allein durch die Notiz erklären lässt, ist damit
kein PASS, sondern ein FAIL. Das ist die ehrliche Aussage: die Messumgebung
hat in diesem Lauf keine stabile Byte-Identität hergestellt.

Die Fehlerklasse ist dabei bewusst **K1** (ungültige Messung) und **nicht**
K2 oder K3: K2 bedeutet „ein Secret wurde in der Session beobachtet", K3
„ein Secret wurde auf der Leitung beobachtet". Beides ist hier **nicht**
geschehen — geschehen ist eine gestörte Messumgebung. Eine Secret-Exposition
zu behaupten, die nicht beobachtet wurde, würde genau die Buchführung
verfälschen, die diese Klassen überhaupt tragen.

### 9.3 Der persistente Store im OMP-Host

Alle sieben Prüfungen der Kette sind nativ im OMP-Prozess bestanden:

| Prüfung | Status | Beobachtung |
| --- | --- | --- |
| `durable.persisted` | **PASS** | Das Store-Verzeichnis enthält nach dem abrupten Ende Journal **und** persistiertes Original. Der Prozess wurde mit `SIGKILL` beendet — **kein** `session_shutdown`-Callback lief. |
| `durable.restored-after-abrupt-end` | **PASS** | Ein **zweiter** OMP-Prozess auf derselben Session und demselben Store-Verzeichnis führt den Wiederanlauf aus (`MCO_OMP_STORE_OPENED`), stellt das Original wieder her und meldet `MCO_OMP_SESSION_PURGED` + `MCO_OMP_STORE_CLOSED` beim `session_shutdown`. |
| `durable.restore-refused-after-purge` | **PASS** | Ein **dritter** Prozess auf derselben Session wird nach dem Purge **explizit verweigert** — der Restore liefert keinen Inhalt. |
| `durable.session-isolation` | **PASS** | Eine Referenz aus einer fremden Session löst in einer anderen Session **nicht** auf — der Restore wird verweigert. |
| `durable.failed-purge-is-not-confirmed` | **PASS** | Ein Purge, der nicht löschen kann, meldet `MCO_OMP_PURGE_NOT_CONFIRMED` — **nie** eine bestätigte Löschung. |
| `durable.shutdown-drains-the-purge` | **PASS** | `close` (`MCO_OMP_STORE_CLOSED`) wird **nach** dem Purge aufgezeichnet: der Shutdown drainiert die laufende Operation, bevor das Backend freigegeben wird. |
| `durable.lost-original-fails-explicitly` | **PASS** | In einem weiteren Prozess wird die gespeicherte Originaldatei gelöscht, während das Journal den Eintrag noch kennt. Der Restore scheitert **explizit** (`L1`, `MCO_STORE_MISSING`); es entsteht **keine** Rekonstruktion aus dem komprimierten Text. |

Das Datei-Backend wurde ausdrücklich gewählt (`preference: 'files'`).
`node:sqlite` wird in OMPs Bun-Laufzeit **nicht** angenommen; es wurde
kein unbewiesener Fallback genommen.

### 9.4 Testzahlen

| Lauf | Ergebnis |
| --- | --- |
| `npm run guard` | OK — 5 Pakete, 117 Dateien, CI-Matrix in Sync |
| `npm run verify` | **OK — 56 Testdateien, 883 Tests, 0 Fehler** (Node v24.18.0) |
| `node --test packages/mco-core/test/tk12-c5-redacted-pipeline.test.mjs` | **10/10 PASS** (die sieben benannten Sicherheitsfälle + Idempotenz + Invariante) |
| `node --test packages/mco-core/test/tk12-c5-security-corrections.test.mjs` | **15/15 PASS** (die vier gezielten Negativtests, je Korrektur mehrere Fälle) |
| `node --test packages/mco-adapter-omp/test/tk11-safe-mode.test.mjs` | **17/17 PASS** (inkl. Marker-Prädikat, Trace-Fall und striktem C8) |
| `node --test packages/mco-adapter-omp/test/tk12-native-contracts.test.mjs` | **28/28 PASS** (26 Verifikations- und Negativtests + 2 Diagnose-Tests) |
| `node --test packages/mco-adapter-omp/test/tk12-native-pilot.test.mjs` | **31/31 PASS** (inkl. Wall-Zeit-Notiz-Regression) |
| `node scripts/tk12-omp-native-pilot.mjs --omp …` | `TK-12 OMP NATIVE PASS: REAL_CORE_R_RESTORE_C5_C6_C8_VERIFIED` (Exit 0) |
| `node scripts/tk12-omp-native-contracts.mjs --omp …` | **11 PASS, 0 FAIL, 0 BLOCKED** (Exit 0) |
| `node scripts/tk11-omp-native-pilot.mjs --omp …` | `TK-11 OMP NATIVE PASS: C5_C6_C8_VERIFIED` (Exit 0) |

### 9.5 Offene Blocker

1. **Plattformen.** Nur Windows/Node 24 und Windows/OMP 18.20.2 sind
   bestätigt. Linux und macOS (x64 und arm64) bleiben **NOT_EXECUTED** —
   es liegt kein nativer Messhost vor. Der Windows-Gate wurde entfernt; der
   Runner läuft auf jeder Plattform, behauptet aber ohne nativen Lauf keine
   plattformübergreifende Gültigkeit. Die Matrix und ihre Dimensionen
   stehen in `docs/development/tk12-native-platform-runbook.md`. OMP 18.20.2
   ist damit eine **Windows-Laborversion**, keine produktiv attestierte
   Release-Version und keine plattformübergreifende Freigabe.
2. **Kein Release.** Das Release-Gate bleibt **GESCHLOSSEN**. Kein Push,
   kein Merge, keine GitHub-Actions, keine Produktivinstallation, kein
   echter Provider.
3. **Die geänderte TK-09-Semantik.** Ein katalogerkanntes Secret im
   Tool-Output wird jetzt **redigiert und komprimiert** statt verweigert.
   Das ist die beabsichtigte Änderung (§9.2), aber sie ist eine
   **Semantikänderung** am Sicherheits-Gate und in den Bericht als solche
   ausgewiesen — nicht stillschweigend.

### 9.6 Die vier gezielten Korrekturen nach der unabhängigen Prüfung

Eine unabhängige Prüfung des C5-Patches fand vier offene Vertrags- und
Sicherheitsprobleme. Alle vier sind geschlossen; die Wirkung ist jeweils
**negativ** — eine Fehlmöglichkeit, die vorher bestand, ist jetzt
ausgeschlossen.

#### 1. Striktes C8

Die `stripWallTimeNotice()`-Normalisierung ist aus **allen**
sicherheitsentscheidenden Vergleichen entfernt. C8 vergleicht die
unveränderten, tatsächlich übertragenen HTTP-Request-Bytes; die
Restore-Integrität wird gegen die tatsächlich gespeicherten Bytes geprüft
(im nativen Lauf gegen die Bytes, die auf der Platte liegen — nicht gegen
eine Neuberechnung dessen, was dort stehen sollte).

Die Wall-Zeit-Normalisierung lebt nur noch **diagnostisch** weiter:
`differsOnlyByWallTimeNotice()` benennt die wahrscheinliche Ursache einer
bereits beobachteten Abweichung. Verschiedene rohe Bytes werden **nie** als
byte-identisch zertifiziert. Kann die Messumgebung keine stabile
Byte-Identität gewährleisten, ist das ein **FAIL**, kein PASS.

Negativtest: zwei Byte-Sequenzen, die sich **nur** in einer Wall-Zeit-Zeile
unterscheiden, sind ein `BYPASS_NOT_BYTE_IDENTICAL` bzw.
`RESTORE_NOT_BYTE_IDENTICAL`.

#### 2. Analyse-Modus und Bypass-Semantik

**Analyse-Modus.** `createCoreE2E().compress()` führt im Modus `analyze`
keine Vorabredigierung mehr aus: keine Redigierung, kein Write, und der
Rückgabetext ist der Eingangstext **byte für byte**. §8.1 verlangt, dass der
Analyse-Modus beobachtet und nichts verändert — die Vorabredigierung hätte
ein Payload stillschweigend umgeschrieben, das der Aufrufer nur klassifizieren
lassen wollte.

**Bypass.** Ein redigierter Bypass liefert **nicht** das byte-identische
Rohoriginal, und das Ergebnis sagt das jetzt ausdrücklich:

| Feld | Bedeutung |
| --- | --- |
| `redacted` | `true`, wenn der gelieferte Text vom Eingangstext abweicht |
| `rawOriginalRedacted` | `true`, wenn das Rohoriginal redigiert wurde |
| `redactedOriginal` | die tatsächlich redigierte Fassung (Publish) |

**Vertragsänderung.** Das ist eine **neue Ergebnisart** — „redigiert, aber
nicht komprimiert". Sie wird hier ausdrücklich als Vertragsänderung
ausgewiesen, nicht stillschweigend eingeführt:

| Bereich | Auswirkung |
| --- | --- |
| **TK-06** (Kompressionskern) | **unverändert.** Der Kern kennt die Vorabredigierung nicht; er bekommt den Text, der ihm übergeben wird. Die neue Kennzeichnung sitzt in der TK-09-Schicht. |
| **TK-09** (Core-E2E) | **geändert.** Die Vorabredigierung entfällt im Analyse-Modus. Im Apply-Modus bleibt sie bestehen, benutzt aber jetzt den Store-Katalog. Das Ergebnis trägt `redacted` / `rawOriginalRedacted`. Der Kompressionskern selbst und sein Guard bleiben unverändert. |
| **TK-12** (native Abnahme) | **angepasst, nicht abgeschwächt.** C8 ist strenger (roh, nicht normalisiert). Die Restore-Prüfung misst gegen die gespeicherten Bytes. C5 bleibt: ein unredigierter Session-Eintrag kann nie als PASS gelten. Die Contract-Suite in `packages/mco-benchmarks/src/agent-contracts.js` ist **unverändert** — die Verträge C1–C11 selbst haben sich nicht verschoben. |

#### 3. Einheitlicher Redaktionskatalog

Die Vorabredigierung und `createRedactedStore()` verwenden jetzt **exakt
dieselben** vertrauenswürdigen Patterns, **einschließlich `extraPatterns`**.
Der Katalog kommt aus der bestehenden internen Capability-Verbindung
(`redactedStoreCapability()`), nicht aus einem zweiten Katalog.

Vorher benutzte die Vorabredigierung den **Default-Katalog**, während der
Store den Katalog mit den `extraPatterns` benutzte. Folge: eine Regel, die
der Aufrufer hinzugefügt hatte, schützte die **persistierte** Kopie, nicht
aber das **komprimierte Payload auf der Leitung** — das Secret stand im
Wire-Text.

Negativtest: ein synthetisches Secret-Muster (`XTRASECRET-…`), das im
Default-Katalog **nicht** vorhanden ist. Es darf in keiner Form das
komprimierte Payload, das veröffentlichte redigierte Original oder einen
persistierten Eintrag erreichen.

#### 4. Marker-Prädikat

`containsSecretOutsideMarkers()` rabattiert einen Treffer nur noch, wenn
die Trefferspanne **exakt** eine Marker-Spanne ist **und** der Markername
ein Katalogname ist. Ein Marker ist damit **kein Herkunftsnachweis**.

Abgedeckt sind: Treffer vollständig innerhalb eines gültigen Markers,
Treffer über die Markergrenze hinaus, selbst erzeugte markerähnliche
Zeichenfolgen aus untrusted Input, echte Secrets unmittelbar vor oder nach
einem Marker sowie die wiederholte Redigierung und ihre Idempotenz.

Die Guard-Frage `containsSecret()` bleibt **unverändert** — sie ist weiterhin
die strengere Frage und darf eine markerähnliche Form nicht übersehen.

#### Die Negativtests sind belastbar

Jede der vier Korrekturen wurde durch **Rückbau** geprüft: die jeweilige
Korrektur wurde testweise zurückgenommen und die Testsuite laufen gelassen.
Alle sechs Rückbauten führen zu einem **Fehlschlag** — die Tests sind also
keine Tautologien, sondern tragen jeweils genau die Aussage, für die sie
geschrieben wurden.

| Zurückgenommene Korrektur | Fehlschlagender Test |
| --- | --- |
| Marker-Prädikat: wieder die Überlappung rabattieren | „correction 4: a hit crossing the marker boundary is not discounted" + „…self-made marker-like string does not launder a secret" |
| Katalog: die Store-Patterns aus der Vorabredigierung entfernen | „correction 3: the pre-redaction uses the store catalogue…" + „…the store and the pipeline agree on the same catalogue" |
| Analyse-Modus: die Vorabredigierung wieder einschalten | „correction 2: analyse mode redacts nothing, writes nothing and returns the input" |
| Bypass: die `redacted`-Kennzeichnung entfernen | „correction 2: a redacted bypass is not the byte-identical raw original" |
| C8 (TK-11-Gate): die Wall-Zeit-Notiz wieder normalisieren | „TK-11: the host wall-time notice is a byte difference, never a normalised equality" |
| C8 (Pilot): die Wall-Zeit-Notiz wieder normalisieren | „TK-12 native lab: the host wall-time notice is a difference, never a normalised equality" |
