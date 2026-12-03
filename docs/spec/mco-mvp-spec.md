# MCO — MVP-Spezifikation

**Status:** Spezifikation des entschiedenen MVP-Zustands. Deckt den Stand der verbindlichen menschlichen Entscheidungen D1–D6 ab (Issue #2, Kommentar `issuecomment-6771226771`) sowie die Frontier-Entscheidungen der Issues #7, #8, #9 und #10. Issue #11 ist mit der Resolution „Live-Evidenz bewusst zurückgestellt" geschlossen. Es ist **kein Tracker-Ticket mehr offen**; Abschnitt 12 führt die verbleibenden **externen Freigaben** und die **ausstehende Live-Evidenz**.

**Sprache:** Deutsch für Prosa, Englisch für Bezeichner. **Stand der Recherche:** 2026-11-10.

**Belege:** Jede Tatsachenbehauptung trägt eine Quellenangabe in der Form `docs/<datei>.md §<abschnitt>` oder `Issue #<n>, Kommentar <comment-id>`. Wo keine Zahl existiert, steht das ausdrücklich dabei.

**Zitierkonvention für Tracker-Kommentare:** `Issue #2, Kommentar 6771226771` meint den Kommentar `issuecomment-6771226771`; die Web-Form lautet `https://github.com/mco-research/mco/issues/2#issuecomment-6771226771`.

### Zweistufige Auszeichnung

Diese Spezifikation unterscheidet **zwei** Statusstufen: **entschieden** und **ausstehend**. „Ausstehend" ist **kein** Provisorium — es bedeutet, dass die Entscheidung vorliegt, aber der **Beleg** (Live-Evidenz) oder die **Freigabe** (extern) noch fehlt. Die vollständige Zuordnung steht in Abschnitt 12.3.

| Status | Bedeutung | Getragen von |
| --- | --- | --- |
| **entschieden** | Die Festlegung ist verbindlich; der Abschnitt wird nicht mehr geändert, solange kein neues Ticket ihn berührt. | dem jeweiligen Resolution-Kommentar: Issue #2, Kommentar 6771226771 (D1–D6) · Issue #3, Kommentar 6772053398 (Kern) · Issue #4, Kommentar 6772054599 (Messung) · Issue #5, Kommentar 6772055601 (Laufzeit) · Issue #6, Kommentar 6772056341 (Pi) · **Issue #7, Kommentar 6774256010** (Kostenmetrik) · **Issue #8, Kommentar 6774256682** (Original-Store) · **Issue #9, Kommentar 6774257774** (Compliance) · **Issue #10, Kommentar 6775308491** (Benchmark, inkl. der Eigenfestlegungen 10.6 und 10.7) · **Issue #11, Kommentar 6775317007** (Live-Evidenz zurückgestellt) |
| **ausstehend** | Der Abschnitt ist **entschieden**; es fehlt **Beleg** oder **Freigabe**, nicht die Entscheidung. Das ist kein Provisorium. | **Externe Freigaben E1–E8** (`docs/planning/external-approvals.md`) · **Live-Evidenz L1–L8** (Abschnitt 10.15, `docs/planning/live-test-checklist.md`) |

**Grundsatz:** Die Frontier-Entscheidungen der Issues #7, #8, #9 und #10 haben die zuvor als **provisorisch** markierten Passagen dieser Spezifikation **entschieden**; sie sind nicht mehr als offen zu behandeln. Was in Abschnitt 12 verbleibt, ist **fehlende Evidenz** (Live) und **fehlende Freigabe** (extern) — beides keine offenen Architekturentscheidungen.

---

## 1. Zweck und Geltungsbereich

### 1.1 Was der MVP ist

MCO (Manifest Context Optimizer) ist eine **provider-unabhängige Kontextoptimierungs-Engine für KI-Coding-Agenten**. Sie komprimiert Tool-Outputs, bevor sie an ein LLM gehen, hält die Originale rekonstruierbar vor und darf die Aufgabenqualität nicht messbar verschlechtern. Kern ist ein eigenständiger TypeScript-Kern; die Integration erfolgt als native Agent-Extension für **OMP** (`omp/18.18.6`) und **Pi** (`0.85.1`) über den `tool_result`-Hook. Quelle: Issue #2, Kommentar 6771226771 (D2, D6); `docs/planning/decision-intake.md § Kanonische Quelle der menschlichen Entscheidungen`.

MCO ist **unabhängig** von Manifest; Manifest ist optional, nicht Voraussetzung. Quelle: Issue #2, Kommentar 6771226771 (D1).

### 1.2 Wen MCO bedient

Den Betreiber eines Coding-Agenten, der den Token- und Cache-Druck des eigenen Agentenverlaufs reduzieren will, ohne den Anbieter, das Modell oder die Abrechnung zu wechseln. Der Nutzerkreis ist in dieser Spezifikation nicht weiter eingegrenzt; das Repository enthält keine Nutzerzielgruppe (Issue #1, Body, Abschnitt „Destination" — dort ist die Zielsetzung als Architekturpaket formuliert, nicht als Nutzersegment).

### 1.3 Geltungsbereich in einem Absatz

Der MVP umfasst einen deterministischen, rein lokal arbeitenden Kompressionskern, zwei Agent-Adapter (OMP, Pi), einen backend-neutralen Original-Store, ein Offline-Messsubstrat (`mco-benchmarks`) mit synthetischem Mock-Provider, eine JSONC-Konfiguration und eine plattformnative CI-Matrix für Windows 10/11 x64, Linux x64 sowie macOS ARM64 und x64 ohne WSL, Docker oder VM. Der MVP umfasst **keine** Live-Messung gegen ein Gateway, **keine** Kosten- oder Einsparungsaussage, **keinen** HTTP-Proxy, **keine** semantische oder modellbasierte Kompression und **keinen** eigenen langlebigen MCO-Prozess. Quellen: Issue #2, Kommentar 6771226771 (D2, D3, D4, D6); Issue #3, Kommentar 6772053398; Issue #4, Kommentar 6772054599; Issue #5, Kommentar 6772055601; Issue #6, Kommentar 6772056341.

### 1.4 Explizite Nicht-Ziele

| Nicht-Ziel | Begründung und Quelle |
| --- | --- |
| HTTP-Proxy | „Ein HTTP-Proxy ist Zukunftsthema und außerhalb des MVP." Issue #2, Kommentar 6771226771 (D2); wiederholt in Issue #2, Kommentar 6772052835, Regel 3. |
| Semantische LLM-Zusammenfassung | D6: „Python-/Modell-/semantische Kompression ist zurückgestellt." Issue #2, Kommentar 6771226771. Die Map führt sie als Out of scope. Issue #1, Body, Abschnitt „Out of scope". |
| ML-Kompression (trainierte Modelle) | ML bleibt vollständig draußen: rechtlich (4,78 % nicht-kommerzielle Trainingsdaten) und plattformbedingt (`torch` ohne macOS-x64-Wheel, `onnxruntime` ohne macOS-x64-Wheel). Issue #3, Kommentar 6772053398, Abschnitt „ML bleibt draußen"; `docs/planning/draft-03-kompressionskern.md §3.4`. |
| Modell-Routing oder Provider-Fallback innerhalb MCO | „MCO betreibt kein Routing und keinen Provider-Fallback." Issue #2, Kommentar 6771226771 (D1). |
| Eigener langlebiger MCO-Prozess | „Kein eigener MCO-Prozess im MVP; `mco-benchmarks` ist die einzige CLI." Issue #5, Kommentar 6772055601. `docs/planning/draft-05-laufzeit-storage-ci.md §6.5`. |
| Signing/Notarisation als Release-Gate | „Im MVP kein Release-Gate." Issue #5, Kommentar 6772055601, Abschnitt „Signing und Notarisation"; `docs/planning/draft-05-laufzeit-storage-ci.md §10.2`. |
| Rust-/Node-API-Bindung an Headroom, Python-Sidecar | Route (b): eigenständige TypeScript-Implementierung; R3 (Verlinkung/Sidecar) ausgeschlossen. Issue #3, Kommentar 6772053398, Tabelle „Reuse-Routen". |
| AST-Code-Kompression, HTML-Extraktion, Relevance-Split, Cross-Turn-Dedup, Read-Lifecycle, Live-Zone-/Frozen-Prefix-Berechnung | Nicht im MVP. Issue #3, Kommentar 6772053398, Abschnitt „Kompressor-Set und Reihenfolge". |
| Provider-spezifische Semantik im Kern | Gemini hat im Referenzcode keinen Live-Zone-Dispatcher; ein provider-unabhängiger Kern kann das nicht abbilden. `docs/planning/draft-03-kompressionskern.md §5.2`. |
| Änderungen an produktiver Gateway- oder Agent-Konfiguration, an Credentials; Installationen; bezahlte Anrufe; Nutzung von Keys | Erlaubnisgrenzen. Issue #2, Kommentar 6771226771, Abschnitt „Erlaubnisgrenzen dieser Arbeitssitzung (verbindlich)"; `docs/planning/decision-intake.md § Erlaubnisgrenzen dieser Sitzung`. |

---

## 2. Systemgrenze und Datenfluss

### 2.1 Logischer Fluss

```
   ┌──────────────┐
   │  OMP 18.18.6 │──┐
   │  oder        │  │   native Extension, Hook: tool_result
   │  Pi 0.85.1   │──┤
   └──────────────┘  │
                      ▼
            ┌───────────────────┐
            │   MCO-Extension   │   Ersetzt den Text eines Tool-Results
            │  (Adapter + Kern) │   durch eine komprimierte Fassung.
            └───────────────────┘
                      │
                      │   Das Original wurde VOR der Kompression im
                      │   Original-Store persistiert (mco-core, lokal).
                      ▼
            ┌───────────────────┐
            │  konfigurierter  │
            │  Gateway (Manifest│  ← optional; MCO kennt Manifest nicht.
            │  o. Effort-Router)│
            └───────────────────┘
                      │
                      ▼
              LLM-Provider

   Alternative Pfadvariante (zulässig, nicht im MVP implementiert):

            ┌──────────────┐
            │  OMP / Pi    │
            └──────┬───────┘
                   │  direkte Provider-Anbindung
                   ▼
              LLM-Provider
```

### 2.2 Was MCO in diesem Datenfluss nicht tut

- **Kein Routing.** MCO wählt weder Modell noch Provider noch Tier. Quelle: Issue #2, Kommentar 6771226771 (D1).
- **Kein Provider-Fallback.** Quelle: Issue #2, Kommentar 6771226771 (D1).
- **Kein Eingriff in die konfigurierte Route.** „Bypass verändert die konfigurierte Route niemals. Der bestehende Effort-Router wird nicht entfernt und nicht umgangen; er bleibt in der konfigurierten Route." Quelle: Issue #2, Kommentar 6771226771 (D1). Der in der Deployment-Realität bereits vorhandene Middle-Layer `omp-effort-router` (`http://100.64.0.10:2100`, upstream `http://100.64.0.10:2099`) sitzt laut Messung zwischen OMP und dem Gateway und ist für MCO eine bestehende Gegebenheit, kein Bauteil: `docs/research/01-environment.md §1.2`, `§6`; `docs/research/03-integration-surfaces.md §1.1`. Ob MCO vor, hinter oder neben ihm stehen soll, ist ausdrücklich **nicht entschieden**: `docs/research/03-integration-surfaces.md §9` Punkt 8.
- **Kein Header-Mutation.** OMP besitzt keinen Header-Hook; Pi schon. MCO nutzt das nicht für Routing, sondern es ist eine dokumentierte Asymmetrie der Adapter: `docs/research/06-agent-hook-contracts.md §2.1`, `§2.3` (Tabelle „Gegenüberstellung", Zeile „Header-Mutation").
- **Kein Netzwerkzugriff im Betriebspfad.** Die Kompression selbst ist lokal und deterministisch; der Original-Store löst lokal und netzfrei auf. Issue #3, Kommentar 6772053398, Abschnitt „Reversibilitätsklassen" (Auflösung lokal und netzfrei). Der MVP bindet keinen Port; ein Vordergrund-CLI ohne Netzwerk-Client ist die vorgesehene Form: `docs/planning/draft-05-laufzeit-storage-ci.md §8` P2.

### 2.3 Bypass verändert die konfigurierte Route nicht

Bypass bedeutet: MCO verändert den Tool-Result-Text nicht. Der Request, den der Agent ohne MCO erzeugen würde, ist dann **byte-identisch** — gemessen für beide Agenten über einen SHA-256-Vergleich des Request-Bodies: OMP Baseline `bdc2c5d46584011d9629` == Passthrough `bdc2c5d46584011d9629`; Pi Baseline `a691eb01da5d65f6160e` == Passthrough `a691eb01da5d65f6160e`. Quellen: `docs/research/06-agent-hook-contracts.md §4.2` (Hash-Tabelle); `docs/research/07-pi-lauffaehigkeit.md §3.4`. Contract-Assertion: **C8** (`docs/research/06-agent-hook-contracts.md §5.2`).

Weil der Byte-Identitätsnachweis auf dem **Request-Body** geführt wird, ist die aus D1 folgende Forderung „Bypass verändert die konfigurierte Route nie" für den Body nachgewiesen. Für den HTTP-Header-Bereich gibt es **keinen** Offline-Nachweis: OMP besitzt keinen Header-Hook (`docs/research/06-agent-hook-contracts.md §2.3`, Zeile „Header-Mutation"), und für Pi ist Header-Mutation im Bypass-Modus nicht implementiert. Das ist **kein** Live-Ziel der Liste in `docs/research/07-pi-lauffaehigkeit.md §4` (dort ist L1 das Cache-Ziel bei mutiertem Output). Die Lücke ist in Abschnitt 7.2 benannt.

---

## 3. Begriffe und Domänenmodell

Die Definitionen sind **semantisch**, nicht feldlistenbasiert. Wo eine Definition noch nicht entschieden ist, steht ein Marker `OFFEN` mit Verweis auf das tragende Ticket.

| Begriff | Definition | Quelle / Status |
| --- | --- | --- |
| **Tool-Result** | Das Ergebnis, das ein Coding-Agent nach der Ausführung eines Werkzeugs erhält und das im Agentenverlauf als eigener Eintrag gespeichert wird. Enthält mindestens einen Textanteil, optional weitere Detailstrukturen. | `docs/research/06-agent-hook-contracts.md §2.1`, `§2.2` |
| **Original-Fassung** | Der unveränderte, vollständige Inhalt eines Tool-Results, wie ihn der Agent vor jeder Bearbeitung durch MCO erzeugt hat. Sie ist die Referenz für Wiederherstellung und Round-Trip-Prüfung. | Issue #2, Kommentar 6771226771 (Qualitätsinvariante „sicherer Original-Fallback"); `docs/planning/draft-03-kompressionskern.md §6.1` |
| **Komprimierte Fassung** | Der Ersatztext, den MCO anstelle des Tool-Result-Texts in den Agentenverlauf schreibt. Sie ist kürzer als die Original-Fassung, trägt bei verlustbehafteter Kompression einen auflösbaren Verweis auf das Original und enthält niemals Secret-Werte. | `docs/planning/draft-03-kompressionskern.md §6.3`, `§7.6` |
| **Bypass** | Der Betriebszustand, in dem MCO den Inhalt eines Tool-Results nicht verändert. Der resultierende Request ist byte-identisch zum Request ohne MCO. | `docs/research/06-agent-hook-contracts.md §4.2`; Contract-Assertion **C8** |
| **Analyse-Modus** | Betriebsart, in der MCO Tool-Results **misst**, aber nicht verändert. Der Agentenverlauf bleibt unverändert. **Entschieden:** im Analyse-Modus wird **nichts persistiert** — der Original-Store entsteht erst im Apply-Modus. | Issue #2, Kommentar 6771226771 (D2: „Kontext zunächst ausschließlich Analyse/Messung"); Issue #8, Kommentar 6774256682, Entscheidung 8.1; `docs/research/06-agent-hook-contracts.md §2.1` (Kontext-Hook mutiert die persistierte Historie nicht) |
| **Apply-Modus** | Betriebsart, in der MCO die komprimierte Fassung tatsächlich in den Tool-Result schreibt. Nur hier entsteht der Bedarf an einem Original-Store. | `docs/planning/draft-05-laufzeit-storage-ci.md §6.4` (Konflikt mit dem Analyse-Modus und dessen Auflösung) |
| **Protected Content** | Inhalte, die MCO nie verändert: Tool-Call-IDs und Nachrichtenbeziehungen, Stacktraces, Testfehler, Diff-Kennzeilen, Pfade und Zeilennummern, Secret-Werte, System- und Developer-Instruktionen. | Issue #3, Kommentar 6772053398, Abschnitt „Protected-Content-Regeln"; `docs/planning/draft-03-kompressionskern.md §7` |
| **Original-Store** | Die Ablage, in der MCO Original-Fassungen persistiert, bevor eine komprimierte Fassung entsteht. Sie ist backend-neutral: das Interface enthält keinen Speichertyp. | Issue #5, Kommentar 6772055601, Abschnitt „Storage"; `docs/planning/draft-05-laufzeit-storage-ci.md §4.3` |
| **Adapter** | Das Modul, das eine Agent-Extension an den Kern bindet: Es übersetzt den Hook-Aufruf in einen Kernaufruf und die Kernergebnis zurück in einen Hook-Patch. Es enthält keine Kompressionslogik. | `docs/research/06-agent-hook-contracts.md §5.3` (empfohlene Kernstruktur); `docs/planning/draft-05-laufzeit-storage-ci.md §6.1` |
| **Kern** (`mco-core`) | Das agenten- und providernachterne Modul mit Kompressionsstrategien, Policies und Original-Verwaltung. Er enthält kein Wissen über OMP, Pi, Manifest, Provider oder Modelle. | Issue #2, Kommentar 6771226771 (D6); `docs/planning/draft-03-kompressionskern.md §9.2` |
| **Strategie** / **Compressor** | Die austauschbare Einheit des Kerns, die einen Tool-Result-Text erkennt und in eine komprimierte Fassung überführt. Sie deklariert ihre Reversibilitätsklasse. | Issue #3, Kommentar 6772053398, Abschnitt „Strategie-Schnittstelle"; `docs/planning/draft-03-kompressionskern.md §9.1` |
| **Reversibilitätsklasse** | Die von einer Strategie deklarierte Eigenschaft, wie die Original-Fassung aus der komprimierten Fassung zurückgewonnen werden kann: **L** verlustfrei, **R** verlustbehaftet aber reversibel, **I** irreversibel. | Issue #3, Kommentar 6772053398, Tabelle „Reversibilitätsklassen"; `docs/planning/draft-03-kompressionskern.md §6.1` |
| **Kostenklasse** | Die Evidenzstufe einer Kostenaussage: **actual**, **calculated**, **estimated**, **unverifiable_flat_rate**. Sie bestimmt, welche Aussagen zulässig sind. | Issue #4, Kommentar 6772054599, Abschnitt „Kernbefunde"; `docs/research/05-cost-measurement.md §4.1` |
| **prefix_hash** | Der Hash über `(tools, system, messages[0..n])` — der Cache-Key des Prompt-Caches. Er erlaubt, Cache-Effekte nur über identische Präfixfolgen zu vergleichen. | `docs/research/05-cost-measurement.md §5.2` (Feldliste), `§5.4` (Kontrollvariable „Cache") |
| **Contract-Test** | Eine adapter-neutrale Assertion, die das Verhalten eines Adapters gegen eine festgelegte Erwartung prüft und für **beide** Agenten identisch gilt. Im MVP liegen C1–C9 vor. | `docs/research/06-agent-hook-contracts.md §5.2`; Issue #2, Kommentar 6772052835, Abschnitt „Belege" |
| **Effort-Router** | Der bereits in der Deployment-Realität vorhandene Middle-Layer zwischen OMP und dem Gateway (`omp-effort-router`, Port 2100). Er ist nicht Teil von MCO und bleibt in der konfigurierten Route. | `docs/research/01-environment.md §6`; Issue #2, Kommentar 6771226771 (D1) |

### 3.1 Begriffe mit offener Definition

Die Frontier-Entscheidungen der Issues #7 und #8 haben die zuvor hier offenen Begriffe **entschieden**. Sie sind in dieser Fassung **entschieden** und werden in den jeweiligen Fachabschnitten (Abschnitt 5 für den Original-Store, Abschnitt 10 für die Messung) ausgeführt.

| Begriff | Stand | Festlegung | Quelle |
| --- | --- | --- | --- |
| **Retrieval-Pfad** (wie der Agent das Original anfordert) | **entschieden** | **Beide** Wege werden implementiert, in getrennter Zuständigkeit: ein **registriertes** Werkzeug `mco_restore_original` als primärer Weg für den **Agenten**, das URL-Schema `mco://original/<id>` als primärer Weg für den **Menschen** und den Store-Admin. Es gibt **genau einen** Lesepfad für den Inhalt; das Werkzeug ist nur ein Adapter darauf. Wird das Werkzeug nicht registriert, nennt der Verweis im komprimierten Text **zusätzlich** das URL-Schema; der Adapter emittiert **keinen** unbekannten Werkzeugnamen — jede vom Modell gerufene unbekannte MCO-Funktion wird auf den registrierten Namen normalisiert. Auflösung ist lokal und netzfrei. | Issue #8, Kommentar 6774256682, Entscheidung 8.5; Issue #2, Kommentar 6772052835, Regel 5; `docs/research/06-agent-hook-contracts.md §4.4` |
| **TTL und Löschung des Original-Stores** | **entschieden** | `ttlSeconds = null` — unbegrenzt bis zum **Session-Ende**. Löschung beim Session-Ende ist verbindlich; zusätzlich existiert die explizite Löschung `mco originals purge [--session <id> \| --all]`; ein optionales `ttlSeconds > 0` wirkt **zusätzlich** (das Frühere gewinnt). Die Löschung ist **fail-closed**: schlägt sie fehl, gilt der Eintrag als **nicht** gelöscht und der Versuch wird beim nächsten Start wiederholt. Im **Analyse-Modus wird nichts persistiert**; der Store entsteht erst im Apply-Modus. | Issue #8, Kommentar 6774256682, Entscheidung 8.1; `docs/planning/draft-05-laufzeit-storage-ci.md §6.4` |
| **Verlustbedingung** | **entschieden** | Ein Original gilt als verloren bei **L1** (Eintrag existiert nicht), **L2** (Eintrag existiert, ist nicht lesbar), **L3** (Verweis zeigt auf eine ID ohne Store-Eintrag) oder **L4** (Restore liefert nicht den persistierten Inhalt). Konsequenz: Fallback auf das Original, ansonsten **expliziter Fehlertext**; Markierung als `lost` mit Grund und Zeitstempel; Zähler `originals_lost`; ein Verlust innerhalb eines Runs invalidiert diesen Run; **keine** Rekonstruktion aus der komprimierten Fassung. | Issue #8, Kommentar 6774256682, Entscheidung 8.6 |
| **Maßgebliche Erfolgsmetrik unter Flatrate** | **entschieden** | **Tokenverbrauch** ist die primäre Effizienzmetrik (Prompt-Token, über die Tool-Calls eines Runs aggregiert, bereinigt um kontrollierte Cache-Effekte). Latenz ist **sekundär**. Die **Cache-Trefferquote ist keine** Metrik, weil Anthropic-Caching im Subscription-Modus deaktiviert ist und die Pauschale durch Cache-Treffer nicht sinkt. | Issue #7, Kommentar 6774256010, Entscheidung 7.1; `docs/research/05-cost-measurement.md §0` Punkt 9 |
| **Form und Ort der Berichterstattung** | **offen** | Analyse-Ausgabe, Telemetrieformat, Berichtsartefakte und Behandlung der Kostenklassen darin. | Issue #1, Body, Abschnitt „Not yet specified"; Issue #10 |


---

## 4. Module und Abhängigkeitsrichtung

### 4.1 Module

Die fünf Module sind durch D6 festgelegt: `mco-core` (Kompression, Policies, Original-Verwaltung), `mco-adapter-omp`, `mco-adapter-pi`, `mco-benchmarks`, `mco-config`. Quelle: Issue #2, Kommentar 6771226771 (D6).

### 4.2 Strikte Abhängigkeitsrichtung

```
mco-adapter-omp ─┐
mco-adapter-pi ──┼──▶ mco-core ──▶ (nichts)
mco-benchmarks ──┤
mco-config ──────┘
```

- `mco-core` und `mco-config` haben **null Runtime-Dependencies**. Das ist der härteste Hebel: ein dependency-freier Kern lässt sich in jeden Host laden, ohne Install-Skripte, ohne Prebuild-Matrix, ohne Audit-Oberfläche. Quelle: Issue #5, Kommentar 6772055601, Abschnitt „Distribution"; `docs/planning/draft-05-laufzeit-storage-ci.md §6.1`.
- `mco-core` darf **nicht** von `mco-adapter-*` oder `mco-benchmarks` abhängen; `mco-adapter-*` dürfen **nicht** voneinander abhängen. Das ist die technische Form der Reihenfolge „gemeinsamer Kern → OMP-Referenz → Pi auf demselben Kern → gemeinsame Adapter-Contract-Tests". Quelle: Issue #2, Kommentar 6771226771 (D3); `docs/planning/draft-05-laufzeit-storage-ci.md §6.1`.
- `mco-config` ist dependency-frei; `mco-core` darf es optional nutzen. Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §6.1` (Abhängigkeitsdiagramm).

### 4.3 Wie der OMP-Adapter den Kern konsumiert: gebündelt

Der OMP-Adapter wird als **gebündeltes Artefakt** ausgeliefert, **nicht** als npm-Paket.

Begründung:
- OMP ist ein **self-contained Bun-Binary** (`omp.exe`, `Bun v1.4.4` im Binary-String); es gibt **kein externes Node und kein externes Bun**. Quelle: `docs/research/01-environment.md §2` (Tabelle „Runtime"); `docs/planning/draft-05-laufzeit-storage-ci.md §6.3`.
- Eine OMP-Extension ist ein TS/JS-Modul mit `default export function (pi: ExtensionAPI)`. Discovery-Wurzeln: `<cwd>/.omp/extensions`, `~/.omp/agent/extensions`, sowie `--extension/-e <file>`, `--hook <file>` (Alias), `--plugin-dir`. Quelle: `docs/research/01-environment.md §2.2`.
- Eine zur Laufzeit aufgelöste `node_modules`-Abhängigkeit wäre bei einem self-contained Binary fragil und plattformabhängig. Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §6.3`.

Bündelungsanforderungen (verbindlich): Single-File-Bundle ohne dynamischen `import()` von Workspace-Paketen; keine nativen Addons (`.node`); keine Top-Level-await im Bundle; deterministische Bundle-Reihenfolge, damit zwei Builds desselben Commits identische Bytes ergeben. Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §6.3`.

**Offen:** welcher Bundler freigegeben wird (Issue #9 Frage 9; `docs/planning/draft-05-laufzeit-storage-ci.md §11` N1).

### 4.4 Wie der Pi-Adapter den Kern konsumiert: Extension-Discovery

Der Pi-Adapter wird über **Extension-Discovery** bezogen.

- Discovery-Wurzeln: `~/.pi/agent/extensions/*.ts`, `*/index.ts`, `.pi/extensions/*`. Quelle: `docs/research/03-integration-surfaces.md §1.2`; `docs/research/06-agent-hook-contracts.md §3.4`.
- Node `>=22.19.0` ist Pflicht. Quelle: `docs/research/01-environment.md §3` (Zeile „Node requirement").
- Der Paketmechanismus existiert und funktioniert: `settings.json` enthält `"packages": ["git:github.com/DietrichGebert/ponytail"]`. Quelle: `docs/research/01-environment.md §3` (Zeile „Extensions"); `docs/planning/draft-05-laufzeit-storage-ci.md §6.4`.
- Pi kann `.ts` laden; der Kern darf daher als `.ts`/`.js` neben der Extension liegen oder als npm-Abhängigkeit aufgelöst werden. Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §6.4`.

**Warum der Unterschied:** OMP bringt keine externe Node-/Bun-Laufzeit mit, Pi bringt Node mit. Beide Adapter sprechen denselben Kern; nur der Bezugsweg des Kerns unterscheidet sich. Quellen: `docs/research/01-environment.md §2` (OMP-Tabelle), `§3` (Pi-Tabelle); Issue #5, Kommentar 6772055601, Abschnitt „Distribution".

### 4.5 Modulformat

- **ESM** für `mco-core`, `mco-config`, `mco-benchmarks`.
- **Dual-Publish** (`exports`-Map mit `import`/`require`-Bedingungen) **nur** für `mco-adapter-omp` und `mco-adapter-pi`, weil Bun und Node unterschiedliche Auflösung priorisieren.
- Kein Default-Export-Zwang (Named Exports), kein `__dirname`/`__filename`, Pfadkonstruktion ausschließlich über `node:path` und `node:url`.

Quelle: Issue #5, Kommentar 6772055601, Abschnitt „Runtime und Modulformat"; `docs/planning/draft-05-laufzeit-storage-ci.md §3.2`, `§3.3`.


---

## 5. Kernvertrag

### 5.1 Strategie-Schnittstelle (Signaturenskizze)

```ts
// mco-core — Signaturenskizze, kein Implementierungskörper.

export type ReversibilityClass = "L" | "R" | "I";

export interface CompressInput {
  readonly text: string;
  readonly toolHint?: "read" | "bash" | "grep" | "find" | "glob" | "other";
  readonly byteLength: number;
}

export interface CompressResult {
  readonly kind: "ok" | "error";
  readonly reversibility: ReversibilityClass;
  readonly text?: string;           // komprimierte Fassung; bei R mit auflösbarem Verweis
  readonly storeRef?: string;       // nur bei R: Referenz auf das persistierte Original
  readonly originalBytes: number;
  readonly compressedBytes: number;
  readonly protectedHits: readonly string[]; // welche Protected-Content-Regeln gegriffen haben
  readonly reason?: string;         // bei kind === "error": Grund ohne Inhalt
}

export interface CompressionStrategy {
  readonly id: string;              // stabil, z. B. "json-array", "log", "diff"
  readonly reversibility: ReversibilityClass;
  detect(text: string): number;     // Konfidenz 0..1 für den Content-Typ
  compress(input: CompressInput): CompressResult;
}
```

Quelle der Feldsemantik: `docs/planning/draft-03-kompressionskern.md §9.1`; Issue #3, Kommentar 6772053398, Abschnitt „Strategie-Schnittstelle". Die `toolHint`-Übergabe ist die in `docs/planning/draft-03-kompressionskern.md §8.3` begründete Dispatcher-Optimierung: der Adapter weiß, welches Werkzeug den Output erzeugt hat, sodass im MVP kein generischer Content-Detector nötig ist.

### 5.2 Pflichtvertrag jeder Strategie

1. **Reine Funktion.** Gleicher Input ⇒ gleiche Bytes. Kein `Date.now()`, kein `Math.random()`, keine Set-/Map-Iterationsreihenfolge, keine Locale- oder Zeitzonenabhängigkeit.
2. **Kein I/O.** Keine Dateien, keine Netze, keine Umgebungsvariablen, keine Uhr.
3. **Kein Zustand zwischen Aufrufen.** Notwendiger Kontext kommt als Eingabeparameter.
4. **Kein Wissen über OMP, Pi, Manifest, Provider oder Modelle.**
5. **Deklariert ihre Reversibilitätsklasse.**
6. **Wirft nie.** Fehler werden als Ergebnisobjekt mit `kind: "error"` gemeldet; der Aufrufer fällt auf das Original zurück.

Quelle: Issue #3, Kommentar 6772053398, Abschnitt „Strategie-Schnittstelle"; `docs/planning/draft-03-kompressionskern.md §9.1`, `§9.2`.

**Warum Determinismus zwingend ist:** „Same input → different bytes → prefix never matches" — ein nicht-deterministischer Compressor invalidiert den Prompt-Cache-Präfix. Quelle: `docs/research/03-integration-surfaces.md §6.3` (Tabelle „Hazard / Mitigation", Zeile „Non-deterministic compression").

### 5.3 Reversibilitätsklassen

| Klasse | Definition | MVP-Status |
| --- | --- | --- |
| **L — lossless** | `decode(compress(x)) === x` byteweise, für jedes `x` im Zuständigkeitsbereich. Byteweise schließt Zeilenenden, Leerzeichen und Key-Reihenfolge ein; kein JSON-Normalisieren, kein Key-Sortieren, kein Zahlen-Runden, kein Unicode-Normalisieren. | **Ja, bevorzugt, Default.** |
| **R — reversible-lossy** | Der Originalinhalt bleibt im separaten Original-Store verlustsicher erhalten; der komprimierte Platzhalter enthält einen auflösbaren Verweis. Verlust ist reversibel, nicht verlustfrei. | **Ja, mit Auflagen.** |
| **I — irreversible** | Inhalt geht ohne Wiederherstellungsweg verloren. | **Verboten.** |

Quelle: Issue #3, Kommentar 6772053398, Tabelle „Reversibilitätsklassen"; `docs/planning/draft-03-kompressionskern.md §6.1`, `§6.3`.

Auflagen der Klasse R: der Store muss das Original **vor** der Rückgabe persistiert haben; der Verweis muss **auflösbar** sein; die Auflösbarkeit darf **nie** von einem externen Dienst abhängen. Der Verweis enthält eine aus dem Inhalt abgeleitete ID, Art und Größe; die ID ist lowercase-Hex und damit case-insensitiv kollisionsfrei. Quellen: `docs/planning/draft-03-kompressionskern.md §6.3`, `§6.4`; `docs/planning/draft-05-laufzeit-storage-ci.md §4.5` (c).

**Für den MVP-Store sind L und R zulässig, I ist verboten** (entschieden in Issue #8, Kommentar 6774256682, Entscheidung 8.4):

- **L** ist der Default und dort zulässig, wo der Compressor verlustfrei komprimieren kann. Die byteweise Round-Trip-Prüfung ist Pflicht; bei Fehlschlag wird auf das Original zurückgefallen.
- **R** ist zulässig, aber nur unter den Auflagen: Original vor Rückgabe persistiert und Write bestätigt; auflösbarer Verweis im komprimierten Text; Auflösung lokal und netzfrei; keine Kompression von System-Prompt, `tools[]`, Thinking-Blöcken, Bildern, `model`/`tool_choice` und keine AST-Kompression von Quellcode (Zeilen-/Zeilennummernbezug ginge verloren).
- **I** ist für alles, was ein Agent liest, verboten. Im MVP gibt es **keine** Ausnahme, weil es keine Inhalte gibt, die per Definition nicht wiederherstellungsrelevant sind.

**Verlustfreiheit (L) wird durch die Redigierung nicht aufgehoben.** Der Round-Trip gilt für den **persistierten, also redigierten** Originalinhalt; die Redigierung ist eine vorab transformierende Stufe, keine Verlustklasse. Damit bezieht sich die Byte-Exaktheit der Klasse L auf das, **was gespeichert wurde**. Quelle: Issue #8, Kommentar 6774256682, Entscheidung 8.4.

**Reversible verlustbehaftete Kompression (Klasse R) ist nur erlaubt, wenn die Wiederherstellung zuverlässig verfügbar ist.** Quelle: Issue #8, Kommentar 6774256682, Abschnitt „Ergänzende Festlegungen".

**Verhältnis Original ↔ komprimierte Fassung — Invariante V1 (Einweg-Verweis mit Rückabfrage):** Der im Agenten-Sessionstore persistierte Text ist die **komprimierte** Fassung; sie enthält **einen** auflösbaren Verweis auf das gespeicherte Original (Inhalts-ID aus dem Hash des redigierten Inhalts, lowercase-Hex, plus Art, Größe, Session und eine opake, vom Store vergebene Berechtigung). Die Auflösung erfolgt **ausschließlich** über diesen **sessiongebundenen** Verweis. Daraus: (a) Kompression ist im Agentenverlauf irreversibel — der Agentensessionstore enthält das Original **nie**, weder im Apply- noch im Analyse-Modus; (b) das Original wird **einmal** geschrieben, bei Klasse R **vor** der Rückgabe der komprimierten Fassung, mit bestätigtem Write; (c) der Store ist die **einzige Quelle der Wahrheit** für den Originalinhalt; (d) ein bloß bekannter Inhalts-Hash löst **keinen** Inhalt auf und löscht **keinen** Inhalt (§5.8, Session-Isolation). Quelle: Issue #8, Kommentar 6774256682, Entscheidung 8.3; `docs/research/06-agent-hook-contracts.md §4.3`; Architekturentscheidung T1/T2/T5 (2026-11-11).

**Autorisierung ist an den Lock gebunden, nicht an einen Schnappschuss (verbindlich, 2026-11-11).** Jede Rechteentscheidung über einen sessiongebundenen Verweis (`get`, `delete`) wird gegen den Journalzustand getroffen, der unter dem Writer-Lock frisch gelesen wurde. Für `delete(ref)` **ist** die Prüfung von `id`, `sessionId` und `authority` das Löschprädikat selbst: sie läuft innerhalb derselben atomaren Schreiboperation wie das Entfernen. Ein vor dem Lock gelesener Journalstand darf keine Löschung autorisieren — sonst könnte eine alte Berechtigung eine nach Session-Ende neu angelegte Kopie desselben Speicherschlüssels entfernen. Passt der Verweis unter dem Lock auf keinen Eintrag, ist das Ergebnis `MCO_STORE_UNKNOWN_REF` und **kein** Erfolg. Quelle: Sicherheitsreview PR #37, Kommentar 6798402309, Befund P1 (`delete(ref)`/TOCTOU); Architekturentscheidung T5 (2026-11-11).

**Der TTL-Ablauf ist eine Lesegrenze, keine Aufräumempfehlung (verbindlich, 2026-11-11).** Ein abgelaufenes Original wird von `get(ref)` **nicht** zurückgegeben, auch wenn `expire()` im laufenden Prozess nie aufgerufen wurde. Der Lesezugriff stößt stattdessen die dauerhafte Löschung über denselben fail-closed-Pfad an (Marker vor dem Versuch). Scheitert diese Löschung, bleibt die Rückgabe verweigert und der Auftrag bleibt als ausstehend markiert; `ok: true` ist in keinem Fall das Ergebnis. Quelle: ebd., Befund P2 (`get(ref)`/TTL); §5.8.

**Sessionübergreifende Deduplizierung ist für den MVP verworfen (verbindlich, 2026-11-11).** Identischer redigierter Inhalt in zwei Sessions wird **zweimal** gespeichert, jeweils unter einem sessiongebundenen Speicherschlüssel. Begründung: Die sichere und überprüfbare Löschung beim Session-Ende hat Vorrang vor Einsparungen beim lokalen Speicherplatz. Eine gemeinsame physische Kopie könnte beim Ende von Session A nur dann überleben, wenn ein bloßer Journalverweis die Zugriffskontrolle trüge — genau das ist unzureichend und war der Auslöser der Eskalation. Der Preis ist lineare Duplizierung bei identischem Inhalt; er ist bewusst akzeptiert.

**Verlustbedingungen L1–L4.** Ein Original gilt als **verloren**, wenn eine der folgenden Bedingungen zutrifft: **L1** der Store-Eintrag existiert nicht (niemals geschrieben oder gelöscht); **L2** der Store-Eintrag existiert, ist aber nicht lesbar (Backend-Fehler, beschädigte Datei, gesperrte Datenbank); **L3** der Verweis im komprimierten Text zeigt auf eine ID, die keinem Store-Eintrag entspricht; **L4** der Restore liefert nicht den Inhalt, der persistiert wurde (Round-Trip der Auflösung schlägt fehl). Die Konsequenz ist abgestuft: (a) der Adapter fällt auf das Original zurück — soweit er es noch hat; sonst gibt er einen **expliziten Fehlertext** zurück, **nicht** eine stille Leere und **nicht** einen geratenen Inhalt; (b) der Store-Eintrag wird als `lost` markiert, mit Grund (L1–L4) und Zeitstempel; (c) ein `lost`-Eintrag löst eine Messung aus (Zähler `originals_lost`), und ein Verlust **innerhalb eines Runs** invalidiert diesen Run; (d) es entsteht **kein** Ersatz-Original — MCO erzeugt niemals ein rekonstruiertes Original aus der komprimierten Fassung, das wäre Klasse I; (e) für Klasse L ist der Verlust ohnehin nicht eingetreten, solange der Round-Trip bei jedem Aufruf geprüft wurde — L-Verlust bedeutet dann einen Implementierungsfehler, kein Datenverlust. Quelle: Issue #8, Kommentar 6774256682, Entscheidung 8.6.

**Zur Reversierbarkeit als Sicherheitseigenschaft:** „Reversibility is a security property, not just a quality one: if compression drops a line containing a credential or a test failure, the agent's downstream behaviour changes silently." Quelle: `docs/research/02-headroom-fermat.md §7.3` (Cross-cutting notes).

### 5.4 Round-Trip-Verifikation

- Jede L-Strategie **prüft ihren Round-Trip bei jedem Aufruf, bevor** die komprimierte Fassung zurückgegeben wird.
- Bei Fehlschlag → **Fallback auf das Original**.
- Die Prüfung ist **standardmäßig an**, nicht abschaltbar ohne explizite Policy-Option.

Quelle: Issue #3, Kommentar 6772053398, Abschnitt „Reversibilitätsklassen"; `docs/planning/draft-03-kompressionskern.md §6.2`. Das Muster ist dem Referenzcode entnommen (verlustfreie Kompaktierung mit exakten Inversen, selbst-verifiziert zur Laufzeit, Revert bei Round-Trip-Fehler): `docs/research/02-headroom-fermat.md §3.4` (Zeile „Lossless format-native compaction").

### 5.5 Reihenfolge: Original vor Kompression

```
1. Original empfangen (unverändert, mit Metadaten: toolName, toolCallId, Session-ID, Zeitstempel)
2. Klassifizieren → Strategie wählen
3. Original in den Store schreiben und den Write bestätigen (bzw. Fehler melden)
4. Komprimieren (Ergebnis: Bytes + deklarierte Klasse + ggf. ID)
5. Falls Klasse L: Round-Trip verifizieren; bei Fehlschlag → zurück zu Schritt 3 (Original zurückgeben)
6. Falls Klasse R: ID im komprimierten Text referenzieren, Original bleibt im Store
7. Ergebnis an den Adapter zurückgeben
```

**Schritt 3 vor Schritt 4 ist zwingend:** ohne persistiertes Original kein komprimiertes Ergebnis. Quelle: Issue #3, Kommentar 6772053398, Abschnitt „Reversibilitätsklassen" („Das Original wird VOR der Kompression persistiert"); `docs/planning/draft-03-kompressionskern.md §6.4`.

### 5.6 Fail-open-Verhalten

**Grundsatz:** Jeder interne Fehler führt zum **unveränderten Original**, nicht zu einem leeren, halben oder geratenen Ergebnis. Quelle: `docs/planning/draft-03-kompressionskern.md §8.1`.

| Auslöser | Verhalten | Quelle |
| --- | --- | --- |
| Strategie wirft (Exception) | Original zurückgeben, Fehler intern ohne Inhalt loggen, Zähler erhöhen | `docs/planning/draft-03-kompressionskern.md §8.2` |
| Ergebnis entspricht nicht der deklarierten Klasse | Ergebnis verwerfen, Original zurückgeben | ebd. |
| Round-Trip schlägt fehl (Klasse L) | Original zurückgeben | ebd. |
| Original-Store-Write schlägt fehl (Klasse R) | Original zurückgeben | ebd. |
| Inhalt nicht klassifizierbar | Original zurückgeben, als „unclassified" markieren; **kein** Auffang-Compressor auf beliebige Bytes | ebd.; `docs/planning/draft-03-kompressionskern.md §8.3` |
| Inhalt ist Protected Content | unverändert durchreichen | `docs/planning/draft-03-kompressionskern.md §8.2` |
| Inhalt ist zu klein | unverändert durchreichen (Kompression kleiner Payloads kann unter die Cache-Minimumlänge fallen) | ebd.; Cache-Minimum 512–4096 Tokens modellabhängig: `docs/research/03-integration-surfaces.md §3.1` |
| Adapter- oder Host-Fehler | Der Adapter reicht keine Fehler an den Agenten durch; der `tool_result` bleibt semantisch identisch zum Original | `docs/planning/draft-03-kompressionskern.md §8.2` |

### 5.7 OriginalStore-Interface (backend-neutral)

```ts
// mco-core — Signaturenskizze, kein Implementierungskörper.
// Kein SQLite-Typ im Interface: wer die konkrete Backendklasse sieht,
// hat das Interface verlassen.

export interface OriginalMeta {
  readonly kind: string;
  readonly toolName?: string;
  readonly toolCallId?: string;
  readonly sessionId?: string;
  readonly createdAt: string;
  readonly sizeBytes: number;
}

export interface StoreRef {
  readonly id: string;          // lowercase-hex, sha256 der redigierten Bytes
  readonly kind: string;
  readonly sizeBytes: number;
  readonly sessionId: string;  // sessiongebundener Speicherbereich
  readonly authority: string;  // opak, 64 lowercase-hex, vom Store vergeben
}

export interface OriginalStore {
  put(content: string | Uint8Array, meta: OriginalMeta): Promise<StoreRef>;
  get(ref: StoreRef): Promise<string | Uint8Array | undefined>;
  delete(ref: StoreRef): Promise<void>;
}
```

**Der `StoreRef` ist sessiongebunden (verbindlich, 2026-11-11).** `id` bleibt der
Inhalts-Hash; `sessionId` und `authority` adressieren **eine** physische Kopie in genau
dieser Session. Ein Verweis ohne beide Felder — also ein bloß bekannter Hash — wird von
`get` als L3 und von `delete` als `MCO_STORE_UNKNOWN_REF` beantwortet. Damit sind
Auflösung und Löschung an eine Berechtigung gebunden, nicht an öffentliches Wissen.
`put` im Apply-Modus **verlangt** eine `sessionId` und wirft sonst
`StoreSessionRequiredError` (`MCO_STORE_SESSION_REQUIRED`). Der Speicherschlüssel einer
Kopie ist `sha256("mco:originals:session:v1\\0" + sessionId + "\\0" + id)`; er ist keine
öffentliche Kennung, sondern der Name, unter dem das Backend die Kopie führt.

Das Backend-Binding (drei Pflicht-, fünf optionale Methoden):

```ts
interface StoreBackend {
  write(entry: { id: string; bytes: Uint8Array; meta: object }): Promise<void>;
  read(id: string): Promise<Uint8Array | undefined>; // undefined === abwesend
  remove(id: string): Promise<void>;
  has?(id: string): Promise<boolean>;
  list?(): Promise<Array<{ id: string; meta: object }>>;
  acquireLock?(owner: string): Promise<void>;   // Single-Writer, backendweit
  releaseLock?(owner: string): Promise<void>;
}
```

Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §4.3`; Issue #5, Kommentar 6772055601, Abschnitt „Storage".

Eigenschaften des Seams:
- Kein Speichertyp im Interface. Auswahl bei der ersten Benutzung, Ergebnis gecacht.
- **Genau ein schreibender Prozess pro Backend.** Setzt das Backend `acquireLock`/`releaseLock` durch (Datei-Backend: exklusive Lock-Datei; `node:sqlite`: einzeilige Tabelle), gilt die Sperre prozessübergreifend. Ohne diese Methoden sperrt der Seam prozessintern über ein `WeakMap` und **verweigert** einen zweiten Schreiber mit `StoreLockError` (`MCO_STORE_LOCKED`) — er lässt ihn nie stillschweigend zu. `stats().writerScope` meldet `'backend'` oder `'process'`.
- Der gesamte Lese-Ändere-Schreibe-Vorgang am Journal läuft unter dieser Sperre, und der Journal-Cache wird dabei verworfen und neu gelesen. Zwei Instanzen können sich daher keine Referenzen oder ausstehenden Löschungen mehr gegenseitig überschreiben (Lost Update).
- **Lock-Inhaberschaft ist attribuierbar und wird nie allein nach Alter entzogen (verbindlich, 2026-11-11).** Ein gesperrtes Backend verweigert einen zweiten Schreiber (`MCO_STORE_LOCKED`), solange der Inhaber nicht **beweisbar** beendet ist. Das Lock-Dokument trägt Owner, ein pro Erwerb einmaliges Token, Host und PID. Übernommen wird nur, wenn (a) der Inhaber auf demselben Host läuft und sein Prozess nachweislich nicht mehr existiert, oder (b) das Dokument gar keinen Inhaber benennt und älter als die Stale-Schwelle ist. Ein Inhaber auf einem anderen Host ist nicht prüfbar und wird **nie** übernommen. Freigeben darf nur der Erwerb, der das Lock gesetzt hat (Owner **und** Token); ein verspäteter Release eines früheren Erwerbs lässt das des aktuellen Inhabers unangetastet. `lockTtlMs` ist damit nur noch eine Schwelle für nicht attribuierbare Rückstände, keine Frist für lebende Schreiber. Quelle: Sicherheitsreview PR #37, Kommentar 6798402309, Befund P1 (Writer-Lock).
- **Alle drei Backends** müssen denselben Contract-Test-Satz bestehen (Round-Trip, `get` nach `put`, `delete`, Verhalten bei fehlendem Key, Verhalten bei übergroßem Wert).
- Der Compressor kennt den Store nicht.

Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §4.3`.

**Backend-Auswahlregel** (festgelegt, backend-neutral formuliert; das Interface macht keinen Backend verbindlich):

```
1. node:sqlite verfügbar?  → verwenden
2. sonst better-sqlite3?    → verwenden
3. sonst dateibasierter Store → verwenden
```

Der dateibasierte Store ist der **garantierte Notfallpfad**, kein Fallback für kaputte Implementierungen. Grund: ob Bun `node:sqlite` anbietet, ist aus den vorliegenden Quellen **nicht belegt**, und Bun ist auf dem Messhost nicht separat testbar (nur in `omp.exe` eingebettet). Quellen: Issue #5, Kommentar 6772055601, Abschnitt „Storage"; `docs/planning/draft-05-laufzeit-storage-ci.md §4.2`, `§2.2`, `§9.3`.

### 5.8 Was in den Store geschrieben wird
- Den **Originalinhalt** des Tool-Results, byteweise, **redigiert**.
- **Metadaten:** Art, Tool-Name, Tool-Call-ID, Session-ID, Erstellungszeitpunkt, Größe.
- **Keine** Inhalte, die als Secret redigiert wurden — der Store ist kein Secret-Dump.
- **Keine** Provider-/Manifest-Metadaten.
- **Einen internen Indexeintrag** unter der reservierten ID
  `sha256("mco:originals:journal:v1")` = `2d61ca94…dca5`. Er enthält ausschließlich
  Verwaltungsdaten: je Referenz Inhalts-ID, Speicherschlüssel, Session, Art, Größe,
  Erstellungszeitpunkt, Ablaufzeit sowie die Liste ausstehender Löschungen und eine
  begrenzte Liste bestätigter Löschungen. Er ist kein Original, wird nie als `StoreRef`
  zurückgegeben und ist über `get`/`delete` nicht adressierbar.

**Session-Isolation (verbindlich, 2026-11-11).** Identischer redigierter Inhalt in zwei
Sessions liegt als **zwei** physische Kopien vor, jede unter ihrem sessiongebundenen
Speicherschlüssel. Es gibt keine sessionübergreifende Deduplizierung; die Begründung steht
in §5.3. `get(ref)` löst nur die Kopie auf, die zu `ref.sessionId` und `ref.authority`
gehört. Nach dem Ende einer Session ist deren alter Verweis nicht mehr auflösbar, auch wenn
eine andere Session identischen Inhalt hält. `delete(ref)` löscht ausschließlich die Kopie
dieses Verweises und niemals eine fremde Session. Eine ungebundene globale Auflösung allein
anhand eines bekannten Hashes existiert nicht.

**Löschung beim Session-Ende — verbindlich und vollständig.** Endet eine Session, werden
**alle** ausschließlich in ihrem Speicherbereich vorhandenen Originale gelöscht. Der
Löschauftrag wird **vor** dem physischen Löschen dauerhaft im Index vermerkt. Schlägt der
physische Löschvorgang fehl, bleibt der Auftrag dauerhaft gespeichert, wird beim nächsten
Start erneut ausgeführt und gilt als **nicht** gelöscht. Ein fehlgeschlagener oder nicht
dauerhaft vorgemerkter Löschvorgang wird **niemals** als Erfolg gemeldet: gescheitertes
physisches Löschen ergibt `{ ok: false, pending: true }`, ein gescheiterter Journal-Write
`{ ok: false, pending: false }` — die zweite Form erhebt bewusst keinen Schutzanspruch.

**Kein stiller Fallback.** Fehlt die Fähigkeit zu sperren, zu schreiben oder zu löschen,
wird der Vorgang mit einem Code der geschlossenen Diagnose-Taxonomie abgelehnt. Kein Pfad
übersetzt eine verletzte Integritäts- oder Löschgarantie stillschweigend in einen Erfolg
oder ein leeres Ergebnis.

Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §4.6`; Architekturentscheidung T1/T2/T3/T6 (2026-11-11).

**Redigierung vor dem Write (entschieden).** Der Store persistiert **redigiert, niemals unredigiert**. Das unredigierte Original wird **nie** geschrieben; die Redigierung geschieht **vor** dem Store-Write, nicht danach. Die Redigierung ist **einmal und irreversibel**: der Store enthält nur die redigierte Fassung, und es existiert **kein** Pfad, der den rohen Wert zurückholt — auch nicht über den Restore. Quelle: Issue #8, Kommentar 6774256682, Entscheidung 8.2; `docs/planning/draft-05-laufzeit-storage-ci.md §4.6`; `docs/research/02-headroom-fermat.md §3.5`.

**Der Restore liefert den redigierten Originalinhalt.** Eine Wiederherstellung entfernter Secret-Werte wird **nicht** versprochen. Quelle: Issue #8, Kommentar 6774256682, Abschnitt „Ergänzende Festlegungen".

**TTL und Löschung (entschieden).** `ttlSeconds = null` — unbegrenzt bis zum Session-Ende. Die Löschung beim Session-Ende ist **verbindlich** für **alle Kopien der Session**; zusätzlich existiert die explizite Löschung `mco originals purge [--session <id> | --all]`; ein optionales `ttlSeconds > 0` wirkt **zusätzlich** zur Session-Löschung (das Frühere gewinnt). TTLs sind pro Session unabhängig: der Ablauf einer Session-Kopie lässt die Kopie einer anderen Session unberührt. Die Löschung ist **fail-closed**: schlägt das Löschen fehl, wird der Auftrag als „Löschung ausstehend" **dauerhaft** markiert, beim nächsten Start erneut versucht und gilt als **nicht** gelöscht, solange das nicht bestätigt ist. Im **Analyse-Modus wird nichts persistiert** — der Store entsteht erst im Apply-Modus. Quelle: Issue #8, Kommentar 6774256682, Entscheidung 8.1; Architekturentscheidung T2 (2026-11-11).

**Ein fehlerhafter Purge-Aufruf ist kein No-op-Erfolg (verbindlich, 2026-11-11).** Ein
`purge`-Aufruf, der weder `all` noch eine gültige `sessionId` nennt, wird mit
`MCO_STORE_PURGE_SCOPE` **abgelehnt**; er liefert nicht `{ ok: true, deleted: [] }`. Ein
Session-Ende-Hook ist eine Pflichtlöschung — ein Aufruffehler darf nicht als bestätigte
Löschung gelesen werden. Das gilt auch für eine formal ungültige `sessionId` (nicht
leerzeichenfrei/druckbar). Der einzige scope-lose Erfolg ist der Analyse-Modus, der nichts
persistiert. Quelle: Sicherheitsreview PR #37, Kommentar 6798402309, Befund P1
(Pflicht-Purge); ebd. §5.3.

**Apply-Modus verlangt ein ausdrücklich übergebenes Backend (verbindlich, 2026-11-11).** Ein
Apply-Store ohne `backend` ist nicht konstruierbar (`MCO_STORE_BACKEND_REQUIRED`, Fehlerklasse
`StoreBackendRequiredError`, geprüft **vor** jedem Backend-Aufruf). Der In-Memory-Double bleibt
ein Testwerkzeug für den Analyse-Modus und für Tests, die ihn sichtbar übergeben; er darf nicht
als stiller Standard unter einem persistierenden Store liegen. Ohne diese Regel würde ein
vergessenes Backend jede Write-Bestätigung erfüllen und beim Prozessende alle Originale
verlieren. Quelle: Sicherheitsreview PR #37, Kommentar 6798402309, Abschnitt „Zusatzprüfung".

**Der Store unterstützt Session-Lebenszyklen, kontrollierte Löschung und einen vollständigen Bypass.** Quelle: Issue #8, Kommentar 6774256682, Abschnitt „Ergänzende Festlegungen".

**Offen bleibt nur die Redigierungs-Heuristik im Detail** (exakte Musterliste, Grenzwerte, Umgang mit verschachtelten Formaten wie JSON-Feldern mit Secretwerten, Zeilenumbruch-obfuscated Secrets). Die in Abschnitt 6.6 genannte Liste ist die **Mindestmenge**; die vollständige Heuristik braucht eine eigene Spezifikation und Test-Fixtures. Quelle: `docs/planning/frontier-proposals.md § Nicht entschieden (#8)`, erster Punkt; Graduierung: Issue #10 Frage 4 (Qualitätsmaßstab) und die Protected-Content-Gates.

### 5.9 Kompressor-Set des MVP

Reihenfolge und Set: 1. JSON-Array, 2. Log-/Build-Output, 3. Diff, 4. Search-Result, 5. Tabular/Config, 6. Zeilenverdichtung (dense-line eliding) als Auffangnetz. Quelle: Issue #3, Kommentar 6772053398, Abschnitt „Kompressor-Set und Reihenfolge"; `docs/planning/draft-03-kompressionskern.md §5.1`.

**Abnahmekriterium je Strategie:** alle harten Gates seiner Fixture-Gruppe bestehen; mindestens **eine** Fixture-Gruppe mit nachweisbarer Token-/Byte-Reduktion; der Fixture-Satz deckt die Protected-Invarianten ab; kein I/O, kein Zustand; deterministisch. Quelle: Issue #3, Kommentar 6772053398, Abschnitt „Abnahmekriterium je Compressor"; `docs/planning/draft-03-kompressionskern.md §10.4`.

**Folge für Search:** Der Referenzcode berichtet für Search selbst **0 %** Kompression auf grep; Kriterium 2 ist für Search damit voraussichtlich **nicht** erfüllt — ein Compressor ohne nachweisbare Reduktion wird **nicht** in den MVP aufgenommen. Das ist eine legitime Folge des Kriteriums, kein Fehler. Quelle: Issue #3, Kommentar 6772053398, Abschnitt „Abnahmekriterium je Compressor und die Folge für Search"; `docs/research/02-headroom-fermat.md §3.10` (Benchmark-Tabelle, Zeile „grep 0 %").

**Harte Gates:** Byte-Parität, Round-Trip (Klasse L), Idempotenz, Determinismus, Protected-Content-Invarianten, Fail-Safe, Admissibilität. **Bericht, kein Gate:** Performance. Quelle: Issue #3, Kommentar 6772053398, Abschnitt „Test-Gates"; `docs/planning/draft-03-kompressionskern.md §10.3`.

### 5.10 Was der Kern nicht wissen darf

| Verbot | Quelle |
| --- | --- |
| Kein OMP-Wissen (keine `omp://`-Schemata, keine OMP-Event-Namen, kein OMP-Artefaktverzeichnis) | `docs/planning/draft-03-kompressionskern.md §9.2` |
| Kein Pi-Wissen (kein `ExtensionAPI`, kein `registerTool`, keine Pi-URL-Schemata) | ebd. |
| Kein Manifest-Wissen (keine Gateway-URL, keine `X-Manifest-*`-Header, kein Modellnamenspiegel) | ebd. |
| Kein Provider-Wissen (kein `cache_control`, kein Anthropic-/OpenAI-/Gemini-Schema) | ebd. |
| Kein Modell- oder Tokenisierungswissen | ebd. |
| Kein Kostenwissen | ebd. |
| Kein Session- oder Turn-Zustand | ebd. (D2: Kontext zunächst nur Analyse/Messung) |

---

## 6. Protected-Content-Regeln

Diese Regeln gelten **unabhängig von der gewählten Strategie**. Eine Strategie, die sie verletzt, ist im MVP **nicht zugelassen**. Quellen: Issue #3, Kommentar 6772053398, Abschnitt „Protected-Content-Regeln"; `docs/planning/draft-03-kompressionskern.md §7`.

### 6.1 Tool-Call-IDs und Nachrichtenbeziehungen

- **IDs werden nie geändert.** MCO fasst niemals `tool_call_id`, `tool_use_id` oder Message-Rollen an.
- Die Beziehung zwischen Tool-Call und Tool-Result muss nach der Kompression rekonstruierbar bleiben: Der Compressor arbeitet **innerhalb** eines einzelnen Tool-Result-Bodies, **nie** über Message-Grenzen hinweg.
- MCO fasst **niemals** `tools[]`, `model`, `tool_choice` oder Thinking-Blöcke an.

Quellen: `docs/planning/draft-03-kompressionskern.md §7.1`; Issue #3, Kommentar 6772053398, Abschnitt „Protected-Content-Regeln" (erster Spiegelstrich). Warum: Anthropic verlangt exakte Adjazenz und 1:1-Paarung; „Tool result blocks must immediately follow their corresponding tool use blocks". `docs/research/03-integration-surfaces.md §3.3`. Cache-Spine-Regel: `docs/research/03-integration-surfaces.md §8` H5.

**Messbeleg:** `tool_call.id == tool_msg.tool_call_id == "call_mco_stable_0001"`, Rollenfolge `['system','user','assistant','tool']` bei beiden Agenten. Quellen: `docs/research/06-agent-hook-contracts.md §4.1`; Contract-Assertions **C1**, **C2** in `docs/research/06-agent-hook-contracts.md §5.2`.

### 6.2 Stacktraces

- Innerhalb einer Stack-Trace-Region gilt: **keine Zeile wird gelöscht, keine Zeilennummer wird verändert.**
- **Exception-Typ, Exception-Message und Frame-Pfad** bleiben im Ergebnis erhalten.
- Die Regel ist kompressorübergreifend, nicht formatübergreifend: der Referenzcode hat dafür einen eigenen Stack-Trace-Zustandsautomaten, der Leerzeilen innerhalb von Python-Tracebacks erhält; MCO übernimmt die **Regel**, nicht den Code.

Quellen: `docs/planning/draft-03-kompressionskern.md §7.2`; Issue #3, Kommentar 6772053398 (Spiegelstrich „Stacktraces"); `docs/research/02-headroom-fermat.md §3.4` (Zeile „Log / build-output compaction").

### 6.3 Testfehler

- **Test-Framework, Test-Name, Fehlermeldung und Fehlerklasse** bleiben im komprimierten Ergebnis lesbar.
- Ein Fehler- oder Fehlschlag-Indikator darf **nicht** durch Elision verschwinden.
- **Konservative Dedup-Regel:** Dedupe normalisiert nur die **Trailing-Region** nach `:` bzw. `=`; der Prefix bleibt unangetastet.
- **Retentionspflicht:** Fehler- und Anomalie-Items sind **verpflichtend** zu behalten — im Referenzcode als harte Regel („mandatory retention of error/anomaly items"), nicht als Heuristik.

Quellen: `docs/planning/draft-03-kompressionskern.md §7.3`; Issue #3, Kommentar 6772053398 (Spiegelstrich „Testfehler"); `docs/research/02-headroom-fermat.md §3.4` (Zeilen „Log / build-output compaction", „Statistical JSON array compression").

### 6.4 Diffs

- **Hunk-Header, Dateipfade, Zeilennummern und +/-/Kontext-Marker bleiben erhalten.**
- Hunks dürfen **ausgedünnt** werden (Kontextzeilen entfernt), aber **nie** so, dass eine Zeile **verändert** wird.
- Ein Diff, dessen Zeilennummern verändert werden, ist wertlos — er verliert die Referenz auf die Quelldatei.

Quellen: `docs/planning/draft-03-kompressionskern.md §7.4`; Issue #3, Kommentar 6772053398 (Spiegelstrich „Diffs").

### 6.5 Pfade und Zeilennummern

- **Dateipfade werden nie gekürzt, nie relativiert, nie mit Ellipsis abgeschnitten.**
- **Zeilennummern** (`file:line`, `file:line:col`) bleiben **exakt**.

Quellen: `docs/planning/draft-03-kompressionskern.md §7.5`; Issue #3, Kommentar 6772053398, Abschnitt „Protected-Content-Regeln" und Abschnitt „Harte Regel: Pfade und Zeilennummern dürfen nicht verändert werden".

### 6.6 Secrets

- **Secret-Wert-/Schlüssel-Paare werden vor Persistenz und vor Log-Preview redigiert.** Der Referenzcode tut das über einen Regex auf Key/Value-Paare; Payload-Previews in Logs sind standardmäßig **aus**.
- **MCO-eigene Pflicht:** Auch der **komprimierte** Text darf keine Secret-Werte enthalten.
- Die **Anzeige des Originals** ist ebenfalls redigiert, sonst umgeht die Redigierung über den Restore-Pfad.
- Mindestmenge an sensiblen Namen: `authorization`, `cookie`, `set-cookie`, `proxy-authorization`, `x-api-key`.

Quellen: `docs/planning/draft-03-kompressionskern.md §7.6`; Issue #3, Kommentar 6772053398 (Spiegelstrich „Secrets"); `docs/research/02-headroom-fermat.md §3.5` (Zeile „Redaction"); `docs/research/03-integration-surfaces.md §5` (Zeile „Logging").

**Entschieden (Issue #8):** Der Original-Store persistiert **redigiert, niemals unredigiert**; die Redigierung geschieht **vor** dem Write und ist **einmal und irreversibel**. Der Restore liefert den **redigierten** Inhalt; eine Wiederherstellung entfernter Secret-Werte wird **nicht** versprochen. Der **OMP-`details.trace`-Leak wird explizit abgesichert**: der Adapter patcht `details` mit und ersetzt in OMP auch `details.trace` (sowie alle weiteren `details`-Felder, die das rohe Original enthalten) durch eine **redigierte, gekürzte** Fassung, damit der Session-Store-Leak entsteht. Die Verkürzung muss als solche erkennbar bleiben — `details` wird **nicht** verworfen, sondern redigiert gekürzt. Quellen: Issue #8, Kommentar 6774256682, Entscheidung 8.2 und Abschnitt „Ergänzende Festlegungen"; Issue #2, Kommentar 6772052835, Regel 1; `docs/research/06-agent-hook-contracts.md §4.3`.

**Kritische Änderungen an Tool-Ergebnissen sind bei fehlender Sicherheitsgarantie abzulehnen.** Quelle: Issue #8, Kommentar 6774256682, Abschnitt „Ergänzende Festlegungen".

**Offen bleibt nur die Redigierungs-Heuristik im Detail** (exakte Musterliste, Grenzwerte, verschachtelte Formate). Graduierung: Issue #10 Frage 4 und die Protected-Content-Gates. Quelle: `docs/planning/frontier-proposals.md § Nicht entschieden (#8)`, erster Punkt.

### 6.7 System- und Developer-Instruktionen

- **System- und Developer-Instruktionen werden nie komprimiert und nie gekürzt.** Sie sind Teil des Cache-Spine.
- Regel-Dateien, Skill-Definitionen und Agent-Anweisungen sind Protected Content.
- Nicht anwendbar im MVP ist die Kompression des System-Prompts überhaupt: eine Rewrite invalidiert System- und Message-Cache-Ebenen.

Quellen: `docs/planning/draft-03-kompressionskern.md §7.7`, `§6.5`; `docs/research/03-integration-surfaces.md §6.3` (Zeile „Compressing in the system prompt"). Zur Messlage: die OMP-Session enthält `RULES.md` (144 Zeilen) und 50 Skills — beides potenziell Instruktionsträger: `docs/research/01-environment.md §2` (Zeilen „Config files“, „Skills“).

### 6.8 Was nicht komprimiert wird

| Element | Grund | Quelle |
| --- | --- | --- |
| `tools[]` | „Modifying tool definitions … invalidates the entire cache." | `docs/research/03-integration-surfaces.md §3.1`; `docs/planning/draft-03-kompressionskern.md §6.5` |
| System-Prompt | invalidiert System- und Message-Cache-Ebenen | `docs/research/03-integration-surfaces.md §6.3` |
| Thinking-Blöcke | „Dropping a thinking block invalidates from that block onward"; signierte Blöcke müssen byte-identisch durchgereicht werden | `docs/research/03-integration-surfaces.md §3.3`, `§6.3` |
| Bilder | „Adding/removing images anywhere invalidates the message cache." | `docs/research/03-integration-surfaces.md §6.3` |
| Quellcode (AST-Kompression) | nicht im MVP; Zeilen-/Zeilennummernbezug ginge verloren | `docs/planning/draft-03-kompressionskern.md §6.5`, `§5.2` |
| `model`, `tool_choice` | Cache-Spine | `docs/planning/draft-03-kompressionskern.md §7.1` |

---

## 7. Adapterverträge

### 7.1 OMP 18.18.6

**Zu den Ankern `omp://extensions.md:*` in dieser Tabelle:** Sie zeigen auf die CLI-Dokumentation der **installierten OMP-Binary** (`omp.exe`, Version 18.18.6; Pfad außerhalb des Repos — `C:/Users/researcher/AppData/Local/omp/omp.exe`). Sie sind nicht im Repository `C:/MCO` vorhanden; die Weiterreichung dieser Anker in `docs/research/06-agent-hook-contracts.md §2.1` trägt die Spec.

| Aspekt | Wert | Quelle |
| --- | --- | --- |
| Hook | `tool_result` | `docs/research/06-agent-hook-contracts.md §2.1` (`omp://extensions.md:611`) |
| Semantik | „post-exec, may patch content/details/isError or return passive `additionalContext`" | ebd. |
| Payload-Felder | `toolName`, `toolCallId`, `content`, `details`, `isError`, `input` | ebd. (Trace `eventKeys`) |
| Ersetzen | ja, `{ content: [...] }` | ebd. |
| Ablehnen | ja, kein Return ⇒ unverändert | ebd. |
| Middleware-Verkettung | Handler laufen in Extension-Reihenfolge, jeder sieht die vorherigen Modifikationen | ebd. (`omp://extensions.md:615`) |
| `additionalContext` | wird außerhalb des Tool-Outputs geliefert, „delivered before that call's `tool_call` context" | ebd. |
| Agent-Kennung | `ctx.agent = { kind: "main" \| "sub", id, name, depth, parentId? }` | ebd. (`omp://extensions.md:393`) |
| Session-Kennung | `ctx.sessionManager` | ebd. |
| Analyse-Hook | `context`; Payload `event.messages`; Ersetzen `{ messages }` möglich; **Persistenz-Effekt: keiner** | ebd. |

**Persistenzrolle:** OMP persistiert die Tool-Result-Rolle als **`toolResult`** (camelCase), **nicht** `tool_result`. „One tool's result — not `tool_result`." Ein Adapter, der auf `tool_result` filtert, „matches no branch and **silently drops** the entry with no error or log". Quellen: `docs/research/06-agent-hook-contracts.md §2.1` (`omp://extensions.md:1187`, `:1204-1205`); Issue #2, Kommentar 6772052835, Abschnitt „Belege".

**Weitere OMP-Hooks im MVP-Scope:** `tool_call` (Vorbereitung, blockierbar, `input` revidierbar), `before_provider_request` (Payload-Ersatz), `after_provider_response` (nur Notification), `assistant_message`, `session.compacting`, `cache_warming_decision`. Quelle: `docs/research/06-agent-hook-contracts.md §2.1` (Tabelle „Weitere Hooks").

**Nicht vorhanden in OMP:** ein Header-Mutation-Hook. Es gibt kein `before_provider_headers`-Äquivalent in der OMP-Ereignisliste; ein Probe-Handler in OMP wurde **nie ausgelöst**, und der Header erschien nicht auf dem Wire. Quellen: `docs/research/06-agent-hook-contracts.md §2.1`; `docs/research/01-environment.md §2.2`; `docs/research/03-integration-surfaces.md §4.1`. **Konsequenz:** OMP kann aus einer Extension heraus keinen Session-/Cache-Key setzen. Das ist keine MCO-Aufgabe — MCO betreibt kein Routing (D1) —, aber es ist eine dokumentierte Asymmetrie, die die Adapter absorbieren.

### 7.2 Pi 0.85.1

**Zu den Ankern `types.d.ts:*` und `docs/extensions.md:*` in dieser Tabelle:** Sie zeigen auf die Dokumentation des **installierten Pi-Pakets** (`@earendil-works/pi-coding-agent`, Version 0.85.1; Pfad außerhalb des Repos — `C:/Users/researcher/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/`). Sie sind nicht im Repository `C:/MCO` vorhanden; die Weiterreichung dieser Anker in `docs/research/06-agent-hook-contracts.md §2.2` trägt die Spec.

| Aspekt | Wert | Quelle |
| --- | --- | --- |
| Hook | `tool_result` | `docs/research/06-agent-hook-contracts.md §2.2` (`types.d.ts:940`) |
| Event-Typ | `ToolResultEvent` | ebd. (`types.d.ts:725-733`) |
| Payload | `type`, `toolCallId`, `input`, `content`, `isError`, `usage?` | ebd. |
| Tool-Name | nicht in der Basis, sondern je Union-Member (`BashToolResultEvent.toolName: "bash"`, `CustomToolResultEvent.toolName: string`) | ebd. (`types.d.ts:734-769`) |
| `details` | je Member typisiert; bei `bash` **null** | ebd.; `docs/research/06-agent-hook-contracts.md §4.3` |
| Rückgabe-Typ | `ToolResultEventResult { content?, details?, isError?, usage? }` | ebd. (`types.d.ts:835-840`) |
| Ersetzen | ja, `content` | ebd. |
| Ablehnen | ja, `undefined` ⇒ unverändert | ebd. (`docs/extensions.md:848-851`) |
| Middleware-Verkettung | ja, partielle Patches; nicht gesetzte Felder behalten ihren Wert | ebd. |
| Agent-Kennung | `ctx` enthält **kein** `agent`-Feld | ebd. (`types.d.ts:209-249`) |
| Session-Kennung | `ctx.sessionManager` | ebd. |
| Analyse-Hook | `context`; `ContextEvent { type, messages }`; `messages` ist eine tiefe Kopie, „safe to modify" | ebd. (`types.d.ts:513-517`, `docs/extensions.md:675-685`) |

**Weitere Pi-Hooks im MVP-Scope:** `tool_call` (`event.input` ist mutierbar, „No re-validation is performed after mutation"), `before_provider_headers` (**Header mutierbar** — Pi hat das, OMP nicht), `before_provider_request`, `after_provider_response`. Quellen: `docs/research/06-agent-hook-contracts.md §2.2` (Tabellen „`tool_call`“ und „Weitere Hooks“).

**Offene Messlücke — Header-Bereich im Bypass:** Der Byte-Identitätsnachweis des Bypass-Pfads (Abschnitt 8.3, Contract-Assertion **C8**) deckt den **Request-Body** ab. Für den **HTTP-Header-Bereich** existiert **kein** Offline-Nachweis: OMP besitzt keinen Header-Hook (`docs/research/06-agent-hook-contracts.md §2.3`, Zeile „Header-Mutation"), und für Pi ist Header-Mutation im Bypass-Modus nicht implementiert. Das ist **kein** Live-Ziel der Liste in `docs/research/07-pi-lauffaehigkeit.md §4` (dort ist L1 das Cache-Ziel bei mutiertem Output); L8 betrifft das Verhalten bei echtem `x-session-key` / Sticky Routing, nicht die Header-Mutation im Bypass.

**Analyse-Modus-Hook `context`:** In beiden Agenten ist `context` ein Analyse-/Messpunkt. Der OMP-`context`-Hook ändert die persistierte Historie **nicht** („replacements chain **without rewriting persisted history**"); eine Mutation darüber wäre **flüchtig** — der nächste Turn sähe wieder den ungekürzten Originalverlauf. Quellen: `docs/research/06-agent-hook-contracts.md §2.1`; Issue #2, Kommentar 6772052835, Regel 2.

### 7.3 Gegenüberstellung und die Asymmetrien, die die Adapter absorbieren müssen

| Aspekt | OMP 18.18.6 | Pi 0.85.1 | Adapter-Aufgabe |
| --- | --- | --- | --- |
| Hook-Name | `tool_result` | `tool_result` | gemeinsam nutzbar, **identisch** |
| Ersetzungs-Rückgabe | `{ content }` | `{ content }` | **identisch** |
| Ablehnen | kein Return | kein Return / `undefined` | **identisch** |
| `toolCallId` | `event.toolCallId` | `event.toolCallId` | **identisch** |
| `toolName` | `event.toolName` (String) | `event.toolName` (Union-Member) | **identisch** |
| `input` | `event.input` | `event.input` | **identisch** |
| `isError` | `event.isError` | `event.isError` | **identisch** |
| `details` | `event.details` (typisiert) | `event.details` (typisiert) | **identisch** |
| `usage` | nicht im Payload | `event.usage?` | **Adapter-Aufgabe** (nur Pi) |
| Agent-Kennung | `ctx.agent.kind` | **fehlt** | **Adapter-Aufgabe**: Subagent-Erkennung ist adapterspezifisch; bei Pi über `ctx.sessionManager.getBranch()` oder Subagent-Sessions |
| Session-Kennung | `ctx.sessionManager` | `ctx.sessionManager` | **identisch** |
| Persistierte Wire-Rolle | `toolResult` (camelCase) | `toolResult` (camelCase) | **identisch** — aber die Adapter müssen gegen den snake_case-Filterfehler abgesichert sein |
| Header-Mutation | **nicht möglich** | `before_provider_headers` | **Adapter-Aufgabe** (Asymmetrie) |
| `details.trace`-Leak | **ja**: `toolResult.details.trace` enthält weiterhin das rohe Original inkl. Secret (`details len: 25302`, `secret_in_details: True`) | **nein**: `details` ist für `bash` `null` | **Adapter-Aufgabe (entschieden)**: der Adapter patcht auch `details`, nicht nur `content`; in OMP wird `details.trace` durch eine **redigierte, gekürzte** Fassung ersetzt, damit der Session-Store-Leak entsteht. Die Verkürzung muss als solche erkennbar bleiben — `details` wird **nicht** verworfen. |

Quelle der Tabelle: `docs/research/06-agent-hook-contracts.md §2.3` (Tabelle „Gegenüberstellung (Adapter-Vertrag)"); Leak-Befund: `docs/research/06-agent-hook-contracts.md §4.3`; Patch-Regel: Issue #2, Kommentar 6772052835, Regel 1.

**Entschieden (Issue #8, Kommentar 6774256682, Entscheidung 8.5):** Der Restore ist **Einweg-Verweis mit Rückabfrage** (Invariante V1, Abschnitt 5.3). Es gibt **genau einen** Lesepfad für den Inhalt: das registrierte Werkzeug `mco_restore_original` ist ein **Adapter** darauf und delegiert an dasselbe Backend; es liefert den **redigierten** Originalinhalt. Der **Einsatzort** des Werkzeugs ist verbindlich, der **Zugriffsweg** ist es ebenfalls: Wird das Werkzeug **nicht** registriert (etwa weil der Host es nicht kann), muss der Verweis im komprimierten Text **zusätzlich** das URL-Schema `mco://original/<id>` nennen, damit ein Hand-Akt ohne Tool-Call möglich bleibt. Der Adapter **darf keinen** unbekannten Werkzeugnamen emittieren — jede vom Modell gerufene unbekannte MCO-Funktion wird auf **diesen** registrierten Namen normalisiert. Das Restore-Werkzeug wird **nie** durch einen externen Dienst geführt; die Auflösung ist lokal und netzfrei.

**Erklärung zum `details.trace`-Befund:** Der ersetzte `content` erreicht den Wire gesäubert (`wire has secret: False`), aber das **Session-Store**-Eintrag `toolResult.details.trace` behält das rohe Original inklusive Secret (`script` 6888 B, `history` 8114 B, beide secret-haltig). Es ist **kein Wire-Leak**, sondern ein **Session-Store-Leak**. Quellen: `docs/research/06-agent-hook-contracts.md §4.3`.

### 7.4 Was nach der Verarbeitung persistiert wird

**Beide Agenten persistieren das MUTIERTE Ergebnis.** Im Session-JSONL steht nicht das Original, sondern der MCO-Text. Quelle: `docs/research/06-agent-hook-contracts.md §4.3`; Issue #2, Kommentar 6772052835, Abschnitt „Belege"; Issue #6, Kommentar 6772056341.

**Konsequenz:** Das Original ist nach der Mutation im Agenten-Sessionstore **nicht mehr vorhanden**. MCO **muss** einen eigenen Original-Store führen, sonst ist „restore original on demand" unmöglich. Quelle: `docs/research/06-agent-hook-contracts.md §4.3` (Schlussfolgerung); `docs/planning/draft-05-laufzeit-storage-ci.md §6.4`.

### 7.5 Gemeinsame Contract-Assertions C1–C9 (bereits offline belegt)

| ID | Assertion | Quelle |
| --- | --- | --- |
| **C1** | `tool_call.id == tool_msg.tool_call_id == "call_mco_stable_0001"` | `docs/research/06-agent-hook-contracts.md §5.2` |
| **C2** | Rollenfolge `['system','user','assistant','tool']` | ebd. |
| **C3** | Ersetzter Content enthält MCO-Marker **und** ist < 500 B (Original 6865 B) | ebd. |
| **C4** | Passthrough: kein MCO-Marker, Content-Länge exakt 6865 B, Secret **noch vorhanden** (unverändert), ID und Rollenfolge identisch | ebd. |
| **C5** | Session enthält das **mutierte** Ergebnis ⇒ MCO braucht eigenen Original-Store; Secret **nicht** in `toolResult.content`; **OMP:** Secret **in** `toolResult.details.trace` ⇒ MCO muss das behandeln; **Pi:** `details` null ⇒ kein Leak | ebd. |
| **C6** | Secret **nicht** im ersetzten Wire-Content | ebd. |
| **C7** | Unbekannter Tool-Name ⇒ Tool-Result mit `"not found"` (kein Abbruch) | ebd. |
| **C8** | `sha256(Passthrough-Body) == sha256(Baseline-Body ohne MCO)` | ebd. |
| **C9** | `sha256(Mutate-Body) != sha256(Baseline-Body)` | ebd. |

**Belegstand:** `36 passed, 0 failed` — für beide Agenten identisch, ohne Provider und ohne Credentials, reproduzierbar über `python C:/tmp/mco-proto/run-all.py`. Quellen: `docs/research/06-agent-hook-contracts.md §5.2`, `§7`; `docs/research/07-pi-lauffaehigkeit.md §3.5`; Issue #6, Kommentar 6772056341.

**Bekannte Einschränkung der Suite:** Sie wurde gegen einen Mock gesprochen, der **nur** das OpenAI-Chat-Completions-Wire-Format beherrscht. Das Anthropic-Wire-Format (`/v1/messages`, `tool_result`-Blöcke, `cache_control`, `thinking`-Signaturen) ist damit **nicht** abgedeckt. Quelle: `docs/research/06-agent-hook-contracts.md §6`, Zeile U1.

### 7.6 Verhalten bei unbekanntem Werkzeugnamen

Beide Agenten erzeugen ein synthetisches `Tool X not found` als Tool-Ergebnis, **ohne den Turn abzubrechen**. Quellen: `docs/research/06-agent-hook-contracts.md §4.4`; `docs/research/07-pi-lauffaehigkeit.md §3.3`.

**Nebenwirkung:** Der Mock gab in beiden Agenten immer wieder denselben Tool-Call zurück; beide Agenten wiederholten den Aufruf mit deduplizierter ID (`call_mco_stable_0001_dup1` … `_dup914` bei OMP mit 915 Tool-Nachrichten in einem Request; `_dup950` bei Pi). Implikation: ein Restore-Werkzeug, das der Agent **nicht kennt**, kostet nicht nur einen Turn, sondern kann eine Endlosschleife auslösen. Quelle: `docs/research/06-agent-hook-contracts.md §4.4`.

**Festgelegt:** Ein Restore-Werkzeug wird als **echtes Tool registriert** oder als **vom Agent ohne Tool-Call lesbares URL-Schema** umgesetzt. Quellen: Issue #2, Kommentar 6772052835, Regel 5; Issue #3, Kommentar 6772053398 (Regel 5).

**Offen:** die konkrete Form des Retrieval-Pfads (Issue #8 Frage 5).

### 7.7 Weitere Verhaltensunterschiede, die der Adapter absorbieren muss

| Unterschied | OMP | Pi | Quelle |
| --- | --- | --- | --- |
| `tool_call`-Mutation wird re-validiert | OMP revidiert `input` und re-validiert | Pi validiert **nicht** nach („No re-validation is performed after mutation") | `docs/research/06-agent-hook-contracts.md §6`, Zeile U7 |
| `context`-Message-Felder | `["role","content","attribution","timestamp"]` | `["role","content","timestamp"]` (kein `attribution`) | `docs/research/06-agent-hook-contracts.md §2.1`, `§2.2` |
| Unbekannter Toolname — Quellcode | Die Binary enthält die Zeichenkette `` return `Tool ${e} not found`; `` | `createErrorToolResult(\`Tool ${toolCall.name} not found\`)`, `isError: true` | `docs/research/06-agent-hook-contracts.md §4.4` |

---

## 8. Betriebsmodi

### 8.1 Analyse-Modus

Der Analyse-Modus dient **Analyse und Messung**. MCO beobachtet Tool-Results und den Kontext, verändert aber **nichts** am Agentenverlauf.

- Der `context`-Hook ist der Analyse-/Messpunkt; eine Mutation darüber wäre flüchtig, weil der OMP-`context`-Hook die persistierte Historie nicht verändert. Quellen: Issue #2, Kommentar 6771226771 (D2); `docs/research/06-agent-hook-contracts.md §2.1`.
- Im Analyse-Modus wird **nichts persistiert**: der Original-Store entsteht erst im Apply-Modus. **Entschieden** in Issue #8, Kommentar 6774256682, Entscheidung 8.1 — der Punkt war zuvor als offener Vorschlag (`docs/planning/draft-05-laufzeit-storage-ci.md §11` N9) geführt und ist damit entschieden.
- Im Analyse-Modus wird der `tool_result`-Hook **nicht** gepatcht. Der Adapter liefert in dieser Betriebsart kein Ergebnis an den Hook.

### 8.2 Apply-Modus

Der Apply-Modus schreibt die komprimierte Fassung in den Tool-Result. Das ist der einzige Modus, in dem der Original-Store entsteht und in dem Originale persistiert werden.

- Ablauf: Original in den Store schreiben und Write bestätigen → komprimieren → bei Klasse L Round-Trip verifizieren → Ergebnis an den Adapter. Quellen: `docs/planning/draft-03-kompressionskern.md §6.4`; Issue #3, Kommentar 6772053398.
- Der Adapter patcht dabei **auch `details`**, nicht nur `content`. Quelle: Issue #2, Kommentar 6772052835, Regel 1.

### 8.3 Der Bypass-Pfad ist byte-identisch belegt

| Agent | Baseline (ohne MCO) | Passthrough (Hook ohne Return) | Mutate | bypass == baseline |
| --- | --- | --- | --- | --- |
| OMP | `bdc2c5d46584011d9629` | `bdc2c5d46584011d9629` | `939bdbd4a8a6f510be78` | **ja** |
| Pi | `a691eb01da5d65f6160e` | `a691eb01da5d65f6160e` | `b31ded7a0fdc9abf57e1` | **ja** |

Hash über `json.dumps(body, sort_keys=True, ensure_ascii=False)`. Quellen: `docs/research/06-agent-hook-contracts.md §4.2`; `docs/research/07-pi-lauffaehigkeit.md §3.4`; Contract-Assertion **C8**.

**Beweiskraft:** Der Bypass-Pfad erzeugt byte-identische Requests. Die Owner-Anforderung „full bypass plus safe fallback to originals" ist auf Adapter-Ebene erfüllt: `return undefined` ⇒ exakt der Agenten-Originalrequest. Quelle: `docs/research/06-agent-hook-contracts.md §4.2`.

### 8.4 Was niemals angefasst wird — und warum das den Prompt-Cache schützt

| Element | Begründung | Quelle |
| --- | --- | --- |
| `tools[]` | „Modifying tool definitions (names, descriptions, parameters) invalidates the entire cache." | `docs/research/03-integration-surfaces.md §3.1` |
| `model` | Anderes Modell = andere Gewichte und anderer Cache | `docs/research/03-integration-surfaces.md §6.3` |
| Bilder | „Adding/removing images anywhere invalidates the message cache." | `docs/research/03-integration-surfaces.md §6.3` |
| Thinking-Blöcke | „Dropping a thinking block invalidates from that block onward"; signierte Blöcke müssen byte-identisch durchgereicht werden | `docs/research/03-integration-surfaces.md §3.3`, `§6.3` |
| System-Prompt | invalidiert System- und Message-Cache-Ebenen | `docs/research/03-integration-surfaces.md §6.3` |
| `tool_call_id` / `tool_use_id` | 1:1-Paarung und Adjazenz sind Protokoll-Anforderung | `docs/research/03-integration-surfaces.md §3.3` |
| `tool_choice` | Cache-Spine | `docs/planning/draft-03-kompressionskern.md §7.1` |

**Zusätzliche Absicherung:** Weil die Kompression im `tool_result`-Hook stattfindet und **einmal** geschieht, ist das Ergebnis ab dem ersten Turn stabil im Verlauf. Nicht-deterministische Kompression würde den Präfix „nie matchen". Quellen: `docs/research/03-integration-surfaces.md §6.1` (Punkt 1), `§6.3`.

**Messlage zur Cache-Wirkung:** Die Cache-Semantik ist prefix-exakt und pro Session — vier identische ~11k-Token-Calls lieferten `cached_tokens=11112`; ein angehängter User-Turn traf weiter; eine Änderung am Systemtext ergab 0. Das ist am Gateway gemessen, **ohne** MCO-Mutation. Quellen: `docs/research/05-cost-measurement.md §2.6`; `docs/research/03-integration-surfaces.md §0` Punkt 5.

**Was daraus noch nicht folgt:** Ob ein **mutierter** Tool-Output die Trefferquote hält, ist **nicht** gemessen. Das ist Live-Ziel **L1** und damit Gegenstand von Issue #11. Quellen: `docs/research/07-pi-lauffaehigkeit.md §4` (L1), `§6` (Tabelle); `docs/research/06-agent-hook-contracts.md §6` (Zeile U2).

### 8.5 Weitere Cache-Fakten, die die Grenze des MVP markieren

- Anthropic-Caching hat ein **Lookback-Fenster von 20 Blöcken**: „If a growing conversation pushes your breakpoint 20 or more blocks past the last write, the lookback window misses it." Quelle: `docs/research/03-integration-surfaces.md §3.1`.
- Das **Cache-Minimum** liegt modellabhängig bei 512–4096 Tokens; darunter wird ohne Fehler „processed without caching". Quelle: `docs/research/03-integration-surfaces.md §3.1`.
- Anthropic-Caching ist im **Subscription-Modus deaktiviert**: „Subscription mode does not support prompt caching or batching." Quelle: `docs/research/05-cost-measurement.md §2.6` (dort zitiert aus `docs/providers/subscription-based-providers.md:44`); `docs/research/05-cost-measurement.md §0` Punkt 9.
- Das Cache-Breakpoint-Budget im Gateway beträgt `MAX_CACHE_CONTROL_BLOCKS = 4`; ein fünfter Breakpoint ergibt 400. Quelle: `docs/research/03-integration-surfaces.md §3.1`.

---

## 9. Konfiguration

Die Konfigurationsform ist festgelegt: **JSONC**, **eine** Datei, plattformspezifisch abgelegt, optional projektlokal, mit Umgebungsvariablen-Overrides unter einem einzigen Präfix.

### 9.1 Ablageorte

| OS | Globaler Pfad | Projektlokal (optional) |
| --- | --- | --- |
| Windows | `%APPDATA%\mco\config.jsonc` | `<cwd>/.mco/config.jsonc` |
| Linux | `$XDG_CONFIG_HOME/mco/config.jsonc` → `~/.config/mco/config.jsonc` | `<cwd>/.mco/config.jsonc` |
| macOS | `~/Library/Application Support/mco/config.jsonc` | `<cwd>/.mco/config.jsonc` |

Quellen: Issue #5, Kommentar 6772055601, Abschnitt „Konfiguration"; `docs/planning/draft-05-laufzeit-storage-ci.md §5.1`; Pfadkonventionen: `docs/research/04-cross-platform.md §4.3`.

Die projektlokale Datei ist analog zu OMPs `<cwd>/.omp/config.yml`-Overlay angelegt. Quelle: `docs/research/01-environment.md §2` (Zeile „Settings format“).

### 9.2 Format und Parser

- **JSONC** (JSON mit Kommentaren), tolerant gegenüber trailing commas.
- MCO parst JSONC **selbst** (Kommentar-Stripping außerhalb von Strings, trailing-comma-Toleranz) ⇒ `mco-config` bleibt **dependency-frei**.
- YAML wurde verworfen: es braucht eine zusätzliche Dependency und hat Typ-Ambiguitäten; die beiden Hosts nutzen ohnehin unterschiedliche Formate (OMP YAML, Pi JSON).

Quellen: Issue #5, Kommentar 6772055601, Abschnitt „Konfiguration"; `docs/planning/draft-05-laufzeit-storage-ci.md §5.2`, `§12` (Tabelle „Verworfene Alternativen").

### 9.3 Priorität

```
Umgebungsvariable  >  projektlokale Config  >  globale Config  >  Defaults
```

Umgebungsvariablen verwenden **ein** Präfix `MCO_<PFAD>`, z. B. `MCO_STORE_BACKEND=files`, `MCO_COMPRESS_MODE=apply`. Quellen: Issue #5, Kommentar 6772055601, Abschnitt „Konfiguration"; `docs/planning/draft-05-laufzeit-storage-ci.md §5.2`, `§5.3`.

### 9.4 Konfigurationsschema (Vorschlag)

```jsonc
{
  // --- Kompression ---
  "compress": {
    "enabled": true,             // MVP-Default: Analyse-only (D2)
    "mode": "analyze",           // "analyze" | "apply"
    "compressorIds": ["json-array", "log", "diff", "search", "tabular-config", "text-lines"],
    "allowedReversibility": ["lossless", "reversible-lossy"],   // "irreversible" nie
    "minBytes": 0,               // unterhalb → unverändert
    "protectedPatterns": []      // Erweiterung der Protected-Content-Regeln
  },
  // --- Original-Store ---
  "store": {
    "backend": "auto",           // "auto" | "node-sqlite" | "better-sqlite3" | "files"
    "dir": null,                 // null → OS-Default
    "ttlSeconds": null           // null = bis Session-Ende (entschieden, Issue #8)
  },
  // --- Pfade ---
  "paths": { "config": null, "store": null, "logs": null },
  // --- Diagnose ---
  "log": { "level": "info", "payloadPreview": false }
}
```

Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §5.3`. Die Schemaform ist ein **Vorschlag** aus dem Entwurfsdokument, kein entschiedenes Schema; der Wert `"mode": "analyze"` folgt aus D2.

**Entschieden** sind in diesem Schema: `"mode": "analyze"` als MVP-Default (D2; Issue #2, Kommentar 6771226771); `"allowedReversibility": ["lossless", "reversible-lossy"]` — Klasse „irreversible" ist nie zulässig (Issue #8, Kommentar 6774256682, Entscheidung 8.4); `"ttlSeconds": null` — unbegrenzt bis zum Session-Ende, ein optionales `ttlSeconds > 0` wirkt zusätzlich (Issue #8, Kommentar 6774256682, Entscheidung 8.1). Die **Form** des Schemas bleibt ein Vorschlag.

### 9.5 Pfadregeln, die für die Konfigurationsauflösung gelten

- Pfade werden **lazy** aufgelöst (keine Modul-Ladezeit-Konstante).
- Nur `node:path` und `node:url`, keine String-Konkatenation.
- XDG-Regeln sind MUST-level: Werte müssen absolut sein; relative oder leere werden ignoriert; Verzeichnisse mit Modus 0700.
- macOS hat kein XDG; der Default muss `~/Library/...` sein. Dateien werden nie direkt in `Preferences` angelegt.

Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §4.4`, `§4.5`; `docs/research/04-cross-platform.md §4.3`.

---

## 10. Messung, Kostenklassen und Belegpflichten

### 10.1 Die vier Kostenklassen

| Klasse | Definition | Zulässige Evidenz | Testbare Prüfregel |
| --- | --- | --- | --- |
| `actual` | Vom Provider **tatsächlich in Rechnung gestellter** Betrag, eindeutig einem Run zuordenbar | Rechnung/Invoice des Providers mit Request- oder Zeitbezug; oder `usage.cost` direkt vom Provider gemeldet **und** gegen die Rechnung abgeglichen | `cost_basis == 'provider_invoice'` und `invoice_reference != null` und `reconciliation_status == 'reconciled'` |
| `calculated` | Provider-Usage-Metadaten × **dokumentierte Preisliste** | `usage`-Block + dokumentierter Preis | `cost_basis == 'provider_usage_x_documented_price'` und `price_source != null` und `price_source_version` festgehalten |
| `estimated` | Lokale Token-Schätzung ohne Provider-Preis | lokale Zählung (Tokenizer/Agent-Telemetrie) | `cost_basis == 'local_token_estimate'` — immer supplemental, nie alleinige Basis |
| `unverifiable_flat_rate` | Kosten unter Flatrate nicht zuordenbar | beliebige Tokenzahlen + Abo-Kontext | `access_model == 'flat_rate'` und keine `actual`-Evidenz vorhanden |

Quelle: `docs/research/05-cost-measurement.md §4.1`; Issue #4, Kommentar 6772054599, Abschnitt „Kernbefunde".

**Vokabular, das nicht verwendet werden darf:** „Ersparnis aus Flatrate/Abonnement ist nicht verifizierbar und daher keine echte Kostenersparnis." Quelle: Issue #2, Kommentar 6771226771 (D4).

### 10.1a Die maßgebliche Effizienzmetrik (entschieden)

**Tokenverbrauch ist die primäre Effizienzmetrik.** Er wird gemessen als Summe der **Prompt-Token über alle Tool-Calls eines Runs** (`prompt_tokens` je Request, aggregiert über den Run), **bereinigt um kontrollierte Cache-Effekte**: ein Cache-Hit wird nicht als Nutzen, sondern als **konfundierender Faktor** behandelt und über `prefix_hash`-identische Präfixfolgen **separat** ausgewiesen.

- **Latenz** ist eine **sekundäre** Größe (Qualitäts- und Kosten-Nebenwirkung), nicht die Erfolgsmetrik.
- Die **Cache-Trefferquote ist keine** Erfolgsmetrik, weil Anthropic-Caching im Subscription-Modus deaktiviert ist und die Flatrate-Pauschale durch Cache-Treffer nicht sinkt.
- **Metrik-Klasse:** Tokenverbrauch ist `estimated` (lokale Zählung) — nie `actual`.

Quelle: Issue #7, Kommentar 6774256010, Entscheidung 7.1 und Abschnitt „Ergänzende Festlegungen"; `docs/research/05-cost-measurement.md §0` Punkt 9; `docs/research/05-cost-measurement.md §4.1`.

**Kostenmetriken unterscheiden tatsächlich abgerechnet / berechnet / geschätzt.** Die drei Kategorien bleiben getrennt: `actual` (abgerechnet), `calculated` (berechnet), `estimated` (geschätzt). Quelle: Issue #7, Kommentar 6774256010, Abschnitt „Ergänzende Festlegungen"; Issue #2, Kommentar 6771226771 (D4).

### 10.1b Hypothese H-15 (entschieden)

Das Ziel „≥ 15 % tatsächliche Kostensenkung" wird **nicht** umformuliert, sondern zur **Hypothese H-15** restatiert. Es ist **keine nachgewiesene Einsparung**.

Die Verifikation von H-15 hängt an **genau zwei** benannten Belegwegen:

| Belegweg | Bedingung | Klasse des Ergebnisses |
| --- | --- | --- |
| **(a) metered Route** | Provider-Abrechnung je Request; der Fallback ist abgeschaltet, `resolved_model == requested_model` | `actual`; der Vergleich ist zulässig |
| **(b) abgegrenztes Abrechnungsfenster** | Provider-Rechnung, deren Request- oder Zeitbezug den Vergleichszeitraum eindeutig abdeckt | `actual` je Run, aber nur als **Zeitraum-Delta**, nicht als Request-Delta |

Solange weder (a) noch (b) vorliegt, ist das Ziel **nicht verifizierbar**, und jede 15-%-Aussage ist unzulässig. Die **primäre** Erfolgsmetrik bleibt der Tokenverbrauch (Abschnitt 10.1a).

Quelle: Issue #7, Kommentar 6774256010, Entscheidung 7.2 und Abschnitt „Ergänzende Festlegungen".

**Unter einer unveränderten Flatrate dürfen Tokenreduktionen nicht als tatsächliche finanzielle Einsparungen dargestellt werden. Ohne Abrechnungsdaten oder freigegebene Metered-Route bleiben finanzielle Einsparungen unverifiziert.** Quelle: Issue #7, Kommentar 6774256010, Abschnitt „Ergänzende Festlegungen"; Issue #2, Kommentar 6771226771 (D4).

**Keine neue kostenpflichtige Test-Route.** Es wird **keine** metered Route eingerichtet; sie bleibt ein **vorbereiteter, benannter Belegweg** ohne Einrichtung. Der Zugang zu tatsächlichen Abo-Abrechnungsdaten und kostenpflichtige API-Aufrufe bleiben **nicht erteilt**. Quelle: Issue #7, Kommentar 6774256010, Entscheidung 7.5 und Abschnitt „Keine kostenpflichtige Test-Route"; externe Freigabe E1 und E3 in `docs/planning/external-approvals.md`.

**Die Falsifikationsbedingung und die Zielpriorität von H-15 sind bewusst offen** und werden in Issue #10 festgelegt. Quelle: Issue #7, Kommentar 6774256010, Entscheidung 7.8 und Abschnitt „Was nach #10 wandert".

### 10.2 Deterministische Regel R1–R4

```
R1  Wenn eine Provider-Rechnung existiert und dem Run eindeutig zugeordnet ist
      → cost_class = 'actual'
R2  Sonst: wenn eine dokumentierte Preisliste existiert und auf den
      Provider-Usage des Runs angewendet werden kann
      → cost_class = 'calculated'
R3  Sonst: wenn eine lokale Token-Schätzung vorliegt
      → cost_class = 'estimated'   (immer supplemental, nie alleinige Basis)
R4  Sonst: → cost_class = 'unverifiable_flat_rate'
```

Quelle: `docs/research/05-cost-measurement.md §4.2`; Issue #4, Kommentar 6772054599.

Die Regel ist strukturell identisch zur Quellenhierarchie im Gateway-Kostenzähler; MCO unterscheidet dort, wo das Gateway kollabiert: `0` (Flatrate) und `null` (unbekannt) sind verschiedene Aussagen („not known, which is not the same as free"). Quelle: `docs/research/05-cost-measurement.md §4.2`.

### 10.3 Aggregation

- Verschiedene `cost_class`-Werte dürfen **nie** zu einer einzigen „Kostensumme" addiert werden.
- Erlaubt sind: Summen **innerhalb** einer Klasse, getrennt ausgewiesen.
- **Deltas** (A gegen B) nur, wenn A und B dieselbe Klasse **und** denselben `price_source_version` haben.
- Der Vergleich „A ist ≥ 15 % billiger als B" ist **nur** zwischen zwei `actual`-Runs zulässig. Zwischen `calculated`-Runs ist er ein Vergleich von Rechenmodellen, kein Kostenvorteil, und muss als solcher benannt werden.

Quelle: `docs/research/05-cost-measurement.md §4.4`; Issue #4, Kommentar 6772054599.

### 10.4 Pflichtfelder pro Kostendatensatz

`cost_class`, `cost_basis`, `cost_usd` (**`null`, niemals `0`, wenn unbekannt**), `price_source`, `price_source_version`, `invoice_reference` (Pflicht für `actual`), `reconciliation_status`, `access_model`, `provider_reported_cost_usd`, `manifest_cost_usd`. Quelle: `docs/research/05-cost-measurement.md §4.3`.

### 10.5 Benchmark-Design: Aufgabenset, Arme und Harness-Felder (entschieden)

#### 10.5.1 Aufgabenset und Versionierung

Das Aufgabenset ist eine **MCO-eigene, synthetische, provider-unabhängige Task-Suite** — kein Drittanbieter-Korpus, kein SWE-Bench-Download, keine Live-Aufgabe. Sie besteht aus **sechs Fixture-Gruppen**, die exakt den sechs MVP-Kompressoren entsprechen (JSON-Array, Log-/Build-Output, Diff, Search-Result, Tabular/Config, Zeilenverdichtung als Auffangnetz), plus **einem Satz Negativ-Fixtures** (Protected-Content-Fälle: Tool-Call-IDs, Stack-Trace-Zeilen, Diff-Hunk-Header, Pfade/Zeilennummern, Secret-Paare, System-/Developer-Text). Jede Aufgabe besteht aus drei dateiseitig fixierten Teilen: dem **Original-Tool-Result** (byteweise fixiert), dem **Werkzeug-Hinweis** (`read` | `bash` | `grep` | `find` | `glob` | `other`) und dem **Pass-Fail-Kriterium**.

**Versionierung:** eigene, monotone `task-suite-version` (MAJOR.MINOR.PATCH), getrennt von `harness_version`, `mco_version` und `provider_mock_version`. **MAJOR** = Fixture-Gruppen-Set, Pass/Fail-Kriterien oder Arm-Semantik geändert (alte Ergebnis-Hashes nicht mehr vergleichbar); **MINOR** = Fixture-Inhalte geändert (alte Runs bleiben gültig, `fixture_hash` ändert sich); **PATCH** = reine Korrektur ohne semantische Wirkung. Jeder Run protokolliert `task_suite_version` und `fixture_hash` (sha256 über die **sortierte** Liste der Fixture-Dateien und ihrer Bytes).

**Herkunft:** Zulässig sind ausschließlich (a) MCO-eigene Fixtures mit `origin: mco-authored` und (b) übernommene Headroom-Parity-Fixtures (Apache-2.0) mit maschinenlesbarer Herkunftszeile `origin: headroomlabs-ai/headroom @ <commit>, Apache-2.0, unchanged|adapted`, im Einklang mit dem Fremdquellen-Register (`docs/licensing/THIRD-PARTY.md`, Abschnitt 11.10). **Jede Fixture-Datei ohne Herkunftszeile blockiert den Lauf** — CI-Gate analog zu Issue #9, Kommentar 6774257774, Entscheidung 9.4.

Quelle: Issue #10, Kommentar 6775308491, Entscheidung 10.1; Herleitung `docs/planning/benchmark-proposal.md § Frage 1`; Abschnitt 5.9.

#### 10.5.2 Arme: zwei verschachtelte Arme, ein Baseline-Assert

Es gibt genau **zwei** Arme, **paarweise verschachtelt** (paired) — nicht zwei unabhängige Stichproben:

| Arm | `label` | Was am Tool-Result passiert | Erwartetes Ergebnis |
| --- | --- | --- | --- |
| **A — Bypass** | `baseline` | **Nichts.** Der `tool_result`-Hook liefert `undefined`; kein Original wird persistiert, kein Compressor aufgerufen, kein Store-Eintrag erzeugt. | Unkomprimierter Tokenverbrauch; Store **leer** |
| **B — Komprimiert** | `compressed` | Das Original wird **vor** der Kompression in den Store geschrieben (bestätigter Write), **danach** komprimiert und der komprimierte Text als `content` zurückgegeben. | Reduzierter Tokenverbrauch; **genau ein** persistiertes Original |

In beiden Armen **identisch**: `tools[]`, System-Prompt, Prompts, Route (Provider/Tier/Modell), Session- und Cache-Bedingungen. Stream/Non-Stream sowie Modell/Tier/Provider sind je **getrennter** Arm.

Ein **dritter** Lauf `baseline-no-mco` existiert **nur** als **C8-Assert** (Bypass-Byte-Identität ohne geladene Extension) und ist **kein** Messarm: er erzeugt keine Arm-Statistik und geht in keine Token-Aggregation ein.

Quelle: Issue #10, Kommentar 6775308491, Entscheidung 10.2; Herleitung `docs/planning/benchmark-proposal.md § Frage 2`; Contract-Assertion **C8** (`docs/research/06-agent-hook-contracts.md §5.2`).

#### 10.5.3 Fixierungs- und Validierungs-Hafen

Die vier Kontrollvariablen aus D4 werden **deterministisch fixiert und in genau zwei Hafen protokolliert**: dem **Fixierungs-Hafen** (vor dem Lauf, in `config.json`) und dem **Validierungs-Hafen** (nach dem Lauf, in `requests.jsonl`/`responses.jsonl`). **Eine Variable gilt nur dann als kontrolliert, wenn Fixierung und Validierung übereinstimmen.**

| Variable | Fixierung (vor dem Lauf) | Validierung (nach dem Lauf) | Wirkung bei Widerspruch |
| --- | --- | --- | --- |
| **Modell** | `requested_model` fest in `config.json` | `requested_model` und `resolved_model` aus der Response; `resolved_model == requested_model` | Lauf **ungültig** (Klasse 1) |
| **Route** | **ein** Provider, **ein** Tier, Fallback **aus** | `provider`, `routing_tier` je Response; `fallback_index == 0` | Lauf **ungültig** (Klasse 1) |
| **Cache** | `cache_ttl`, `cache_breakpoint_count` fest; identischer Ausgangspräfix bis zur Transformationsgrenze in beiden Armen | `prefix_hash` je Request; `cache_read_tokens`, `cache_creation_tokens` je Request | Lauf **ungültig** nur bei **unbeabsichtigter** Abweichung im geschützten Präfix (Abschnitt 10.6) |
| **Aufgaben** | `task_suite_version` und `fixture_hash` fest | beide im `manifest.json`; je Request der `prefix_hash` über `(tools, system, messages[0..n])` | Lauf **ungültig** (Klasse 1) |

Quelle: Issue #10, Kommentar 6775308491, Entscheidung 10.3; Herleitung `docs/planning/benchmark-proposal.md § Frage 3`; `docs/research/05-cost-measurement.md §5.4`; Issue #2, Kommentar 6771226771 (D4).

#### 10.5.4 Qualitätsgates Q1–Q3 (Pass-Fail, kein Score)

Qualität wird **rein deterministisch** in **drei Gates** gemessen, die alle **ohne Modell** auswertbar sind. Der Maßstab ist das **Pass/Fail-Kriterium der Task-Suite**, nicht ein Score.

| Gate | Inhalt |
| --- | --- |
| **Q1 — Protected-Content-Integrität** (hart) | Für jede Qualitäts-Fixture ist geprüft, dass die geschützten Elemente **unverändert erhalten** sind: `tool_call_id`/`tool_use_id`, Nachrichtenreihenfolge und Paarung, `toolName`, `isError`, Stack-Trace-Zeilennummern und Exception-Typ/Message/Frame-Pfad, Diff-Hunk-Header, Dateipfade und `file:line[:col]`, Test-Framework/Test-Name/Fehlerklasse, sowie die **Abwesenheit** von Secret-Werten (Wert **und** Schlüssel) im komprimierten Text. Geprüft wird **byteweise gegen den persistierten (redigierten)** Originalinhalt — **nicht** gegen den rohen Ausgangstext (Abschnitt 10.8.3). |
| **Q2 — Round-Trip / Reversibilität** (hart, klassenabhängig) | **Klasse L:** `decode(compress(persisted_original)) == persisted_original` **byteweise**. **Klasse R:** der Verweis ist **auflösbar**, die Auflösung ist **lokal und netzfrei**, und der aufgelöste Inhalt entspricht dem persistierten Original. **Klasse I:** der Compressor ist im MVP **nicht zugelassen** — ein Treffer ist ein **Gate-Fehler**, kein Messwert. |
| **Q3 — Verhaltensäquivalenz** (hart, je Fixture-Typ) | Die komprimierte Fassung muss den je Fixture-Typ festgelegten Zweck noch erfüllen; die Assertions sind **fest verdrahtet**, nicht modellbewertet. |

**Zielerreichung nur bei 100 % der Qualitäts-Hälfte.** Ein Q-Gate-Fehler ist ein **Messergebnis** (Arm **unqualifiziert**), **kein** ungültiger Lauf — Ausnahme: ein Q2-Treffer der Klasse **I** ist ein sicherheitskritischer Fehler nach Abschnitt 10.7.

Quelle: Issue #10, Kommentar 6775308491, Entscheidung 10.4; Herleitung `docs/planning/benchmark-proposal.md § Frage 4`; Abschnitte 6.1–6.7, 5.3, 5.4.

#### 10.5.5 Statistische Auswertung (Werte als Vorschlag gekennzeichnet)

| Größe | Festlegung | Status |
| --- | --- | --- |
| **n** (Iterationen je Arm und Task) | `n = 10` | **Vorschlag mit Begründung** — in **keiner** Quelle vorgegeben; bei `n = 10` ist der Median robuster als der Mittelwert derselben Stichprobe, und die Streuung ist kompressorbedingt, nicht zufällig |
| **Seed** | `seed = 20261110` plus `task_order_seed` | **Vorschlag mit Begründung** — in keiner Quelle vorgegeben; feste Seeds machen die Task-Reihenfolge reproduzierbar |
| **Pro Task, über Iterationen** | `token_delta_t = median_i( tokens_A(t,i) − tokens_B(t,i) )`; getrennt `pass_rate_B(t) = (1/n) · Σ_i 1[Q3 ∧ Q1 ∧ Q2]` | Median statt Mittelwert (Ausreißer durch einen unkomprimierbaren Fixture-Typ) |
| **Über Tasks** | `token_delta_total = Σ_t token_delta_t` — **Summe** der Mediane, **kein** Mittelwert über Tasks | Tasks sind heterogen und nicht gleich gewichtet |
| **Prozentangabe** | `token_reduction_ratio = (Σ_t tokens_A(t) − Σ_t tokens_B(t)) / Σ_t tokens_A(t)` über alle gültigen Runs — **tokengewichtet** | keine ungewichtete Task-Mittelwert-Ratio |
| **Signifikanz** | **keine** Signifikanzprüfung, kein t-Test, kein Konfidenzintervall | bei `n = 10` Paaren und einem deterministischen Compressor wäre ein p-Wert eine statistische Unschärfe, die es nicht gibt |
| **Berichtsfähigkeit** | **Vorzeichenregel:** ein Arm-Vergleich ist nur berichtsfähig, wenn **kein** Task die Arm-Aussage blockiert **und** die Pass-Rate der Qualitäts-Hälfte **= 100 %** ist. Blockierend ist jeder Task, in dem Arm B **mehr** verbraucht hat als der Bypass — bei der oben definierten Differenz `tokens_A − tokens_B` also jeder Task mit **negativer** Median-Differenz. Jeder blockierende Task wird **protokolliert**, nicht versteckt. | Vorzeichenregel statt Signifikanzprüfung |

**Klarstellung der Vorzeichenregel (dokumentierte Korrektur des Spezifikationswiderspruchs, 2026-11-15).** Die Fassung dieser Zeile lautete zuvor: „ein Arm-Vergleich ist nur berichtsfähig, wenn für **jeden** Task die Median-Differenz **≤ 0** ist … Jede Task mit **positiver** Median-Differenz blockiert die Arm-Aussage". Diese beiden Hälften widersprechen sich **im Vorzeichen**, nicht im Sinn:

* Die in derselben Tabelle definierte Größe ist `token_delta_t = median_i( tokens_A(t,i) − tokens_B(t,i) )`. Bei einer Einsparung ist diese Größe **positiv** (B verbraucht weniger als A).
* Die Regel verlangte nun **≤ 0** — bei dieser Formel also *keine* Einsparung, sondern höchstens eine Mehrbelastung — und erklärte gleichzeitig die **positive** Differenz zur blockierenden Größe. Beides kann nicht zugleich gelten.
* Die **Erläuterung im selben Satz** („B verbraucht nie mehr Tokens als A") und die Klarstellung in `docs/planning/benchmark-proposal.md § Frage 5` („kein Task mit positiver Median-Differenz") benennen den **Sinn** eindeutig: **B darf nie mehr verbrauchen als A.**

**Aufgelöst wird der Widerspruch zuungunsten der Formel, nicht zuungunsten des Sinnes.** Maßgeblich ist die **inhaltliche** Bedingung „B verbraucht nie mehr als A". Für die in dieser Spezifikation definierten Differenz `tokens_A − tokens_B` lautet sie: **die Median-Differenz darf nicht negativ sein**. Ein Task mit **negativer** Median-Differenz hat **mehr** verbraucht als der Bypass und blockiert die Arm-Aussage; ein Task mit **positiver** Differenz ist eine **Einsparung** und blockiert nichts. Ein Task mit Differenz **= 0** verbraucht gleich viel und blockiert ebenfalls nichts (das entspricht dem Testfall TC-P6 in Abschnitt 10.14).

**Diese Klarstellung ändert keine Entscheidung**, sondern nur die Schreibweise einer Regel, die in ihrer eigenen Quelle bereits so gemeint war. Die umsetzende Bezeichnung im Harness lautet entsprechend `regressingTasks` (nicht `positiveTasks`), und der Bericht nennt die blockierende Größe „Tasks with a negative median difference (B consumed more than A)". Quelle der Klarstellung: `docs/planning/benchmark-proposal.md § Frage 5` (Entscheidung 10.5, Variante A), dieselbe Quelle wie die Regel selbst.

Quelle: Issue #10, Kommentar 6775308491, Entscheidung 10.5; Herleitung `docs/planning/benchmark-proposal.md § Frage 5`; M7-Pflicht aus Issue #7, Kommentar 6774256010, Entscheidung 7.3; `docs/research/05-cost-measurement.md §7`.

#### 10.5.6 Harness-Felder

Pflichtfelder, die das Harness je Run erfasst: `run_id`, `request_id`, `trace_id`, `session_key`, `requested_model`, `resolved_model`, `provider`, `auth_type`, `routing_tier`, `routing_reason`, `fallback_from_model`, `fallback_index`, `api_mode`, `stream`, `prompt_tokens`, `completion_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `cache_ttl`, `cache_breakpoint_count`, `provider_reported_cost_usd`, `latency_ms`, `ttft_ms`, `tool_call_ids[]`, `request_bytes`, `response_bytes`, `prefix_hash`, `task_suite_version`, `fixture_hash` sowie die Kostenfelder aus Abschnitt 10.4 und die fünf Präfix-Größen aus Abschnitt 10.6. Quelle: `docs/research/05-cost-measurement.md §5.2`; Issue #10, Kommentar 6775308491, Entscheidungen 10.1–10.3.

`prefix_hash` ist der Hash über `(tools, system, messages[0..n])` — der Cache-Key. Quelle: `docs/research/05-cost-measurement.md §5.2`.

### 10.6 Prefix-Hash und Cache (entschieden, Eigenfestlegung)

**Der Vergleich A/B erfolgt anhand eines identischen Ausgangskontexts und eines identischen, unveränderten Präfixes bis zum ersten Optimierungseingriff.**

- **Nach einer beabsichtigten Kompression dürfen die vollständigen Prefix-Hashes voneinander abweichen.** `prefix_hash` ist damit **keine** Gültigkeitsbedingung im Sinne „identische Sequenz A/B je Task und Iteration, sonst ungültig".
- **Protokolliert werden fünf Größen, getrennt:** (a) der Hash des **gemeinsamen Ausgangspräfixes**; (b) die **Transformationsgrenze** (der erste Eingriffspunkt); (c) die **resultierenden** Prefix-Hashes; (d) die **Tokenzahlen vor und nach** der Kompression; (e) die **tatsächlich beobachtbaren Cache-Informationen**.
- **Unbeabsichtigte Abweichungen im geschützten Präfix machen einen Lauf ungültig.** Beabsichtigte Veränderungen **nach** der Transformationsgrenze **nicht**.
- **Cache-bereinigte Tokenmetriken dürfen nur ausgewiesen werden, wenn die Berechnung anhand der verfügbaren Daten reproduzierbar möglich ist.** Offline-Schätzungen sind entsprechend zu kennzeichnen.

**Rollen von `prefix_hash` in diesem Design:** (1) Beleg des gemeinsamen Ausgangspräfixes bis zur Transformationsgrenze; (2) Nachweis der Transformationsgrenze; (3) Cache-Effekt-Messung **innerhalb** eines Arms, getrennt ausgewiesen. Die **Cache-Trefferquote ist keine Metrik** unter Flatrate (Abschnitt 10.1a).

**Berichtsfähig ist nur die cache-bereinigte Tokenmetrik**; die rohe Summe und die Trefferquote erscheinen **getrennt** und **diagnostisch** gekennzeichnet.

Quelle: Issue #10, Kommentar 6775308491, Entscheidung 10.6 (Eigenfestlegung des Menschen); `docs/research/05-cost-measurement.md §5.2`, `§5.4`; Issue #7, Kommentar 6774256010, Entscheidung 7.1.

### 10.7 Fehlerklassifikation und Gültigkeit (entschieden, Eigenfestlegung)

**Drei strikt getrennte Klassen.** Sie dürfen nicht vermischt werden:

| Klasse | Definition | Wirkung |
| --- | --- | --- |
| **1 — Ungültiger Messlauf** | Fehlerhafte **Versuchsdurchführung**: Route-Drift, Präfix-Bruch im geschützten Bereich, Fixture-Hash-Abweichung, unvollständige Artefakte, Store-Zustand falsch für den Arm, unerwarteter Stream-Modus | Der Lauf wird **aus der Arm-Statistik ausgeschlossen**. Die **20-%-Grenze** bezieht sich **nur** auf diese Klasse: > 20 % ungültige Läufe eines Arms ⇒ **Arm abbrechen** |
| **2 — Gültiger Messlauf mit fehlgeschlagener Produktqualität** | **Produktfehler**: Secret-Leak im Session-Store, nicht wiederherstellbares Original, fehlerhafter Round-Trip, Q-Gate-Fehler ohne Sicherheitsbezug | Der Lauf ist **gültig** und bleibt **vollständig in der Qualitätsauswertung enthalten**; der Arm wird **unqualifiziert** (A′), nicht ungültig |
| **3 — Sicherheitskritischer Fehler** | Secret **im Wire** (nicht nur im Session-Store), ein Q2-Treffer der Klasse **I**, oder ein Zustand, in dem ein Secret unredigiert persistiert würde | **Sofortiger Abbruch** — mit einer **separaten, strengeren Regel**, die **nicht** an die 20-%-Grenze gebunden ist: **ein einziger** Klasse-3-Fehler bricht den Lauf ab, auch wenn weniger als 20 % der Läufe betroffen sind. Der Fehler bleibt zusätzlich in der Qualitätsauswertung sichtbar |

**Ausdrücklich als Produktfehler (Klasse 2), nicht als bloß ungültige Messung:** Secret-Leaks im Session-Store, nicht wiederherstellbare Originale, fehlerhafte Round-Trips. **Diese Fehler bleiben vollständig in der Qualitätsauswertung enthalten** — ein Produktfehler darf nicht durch Ausschluss aus der Messung unsichtbar werden.

**Unverändert aus #7:** die Route-Pinning-Regel und die **20-%-Grenze** für ungültige Versuchsdurchführungen; die dreistufige Abbruchbedingung A/B/C mit den Stufen B und C (Abschnitt 10.13). Präzisiert ist **nur** Stufe A (Run-Gültigkeit) und **A′** (Q-Gate ⇒ Arm unqualifiziert).

Quelle: Issue #10, Kommentar 6775308491, Entscheidung 10.7 (Eigenfestlegung des Menschen), Bestätigungen X.3 und X.4; `docs/planning/live-test-checklist.md §5`; Issue #7, Kommentar 6774256010, Entscheidungen 7.4 und 7.7.

### 10.8 Artefakte, Offline-Messbarkeit und Verlustfreiheitsmaßstab (entschieden)

#### 10.8.1 Artefakte je Run

Jeder Run erzeugt ein Verzeichnis `artifacts/<run_id>/` mit: `manifest.json` (`run_id`, `timestamp`, `git_commit`, `config_hash`, `harness_version`, `mco_version`, `provider_mock_version`, `task_suite_version`, `fixture_hash`, `n`, `seed`, `label`), `config.json`, `requests.jsonl`, `responses.jsonl`, `wire/<n>-request.json` und `wire/<n>-response.json`, `sse/<n>.txt`, `usage.csv`, `cost.jsonl`, `checksums.txt`, `env.json`. Quelle: `docs/research/05-cost-measurement.md §5.3`.

**Pflicht:** `wire/` enthält die **unveränderten** Bytes. Ohne Byte-Ebene lässt sich später nicht beweisen, welcher Präfix galt. Quelle: `docs/research/05-cost-measurement.md §5.3`.

#### 10.8.2 Offline-Messbarkeit

Messbar ohne Gateway-Kontakt: Token- und Cache-Zählung über das Mock-Harness (mit den fünf Präfix-Größen aus Abschnitt 10.6); Determinismus der Kompression (gleicher Input ⇒ identische Bytes); Byte-Identität der Wire-Payload unter Kompression (`tools[]`, system, messages, thinking-Signaturen, `tool_call_id`-Paarung); SSE-Konformität (Eventreihenfolge, kumulative Usage, `[DONE]`/`message_stop`); Cache-Hit-Verhalten des Mocks; Vergleich des Tokenverbrauchs A gegen B — das ist eine **Token**-Einsparung, **keine** Kosteneinsparung; Qualitätsvergleich über Q1–Q3 ohne LLM-Judge. Quelle: `docs/research/05-cost-measurement.md §6.1`; Issue #10, Kommentar 6775308491, Entscheidung 10.4.

**Mock-Disziplin:** Der Mock bindet ausschließlich `127.0.0.1`, hat **kein** Upstream-Forwarding und darf nie an `100.64.0.10`, `api.openai.com`, `api.anthropic.com` oder einen anderen Host weiterleiten. Er darf nur `calculated`/`estimated` erzeugen, **nie** `actual`. Quellen: `docs/research/05-cost-measurement.md §5.1`, `§9` Punkt 4; Issue #10, Kommentar 6775308491, Bestätigung X.5.

**Historische Referenzreihe (ausdrücklich keine Kostenbasis):** Die lokale OMP-Historie enthält 202 reale Manifest-Calls mit `input=310268`, `output=141554`, `cacheRead=4302598`, Kosten 0. Sie ist eine historische Referenzreihe für die Größenordnung des Token- und Cache-Volumens, **nicht** als Kostenbasis. Quelle: `docs/research/05-cost-measurement.md §6.1`.

#### 10.8.3 Verlustfreiheitsmaßstab im Benchmark

Der Benchmark prüft Klasse **L** **byteweise gegen den persistierten (redigierten) Originalinhalt** — **nicht** gegen den rohen, secret-behafteten Ausgangstext. Ablauf: (1) Rohes Original → (2) **Redigierung vor Persistenz** (unumkehrbar) → (3) **persistiertes** Original (Store, bestätigter Write, Inhalt ist die einzige Wahrheit) → (4) Kompression → (5) `decode(compress(persisted)) == persisted` byteweise.

**Der Rohinhalt ist kein gültiger Maßstab** — er ist nicht persistiert und nicht rückgewinnbar. Ein „Fehler" gegen den Rohinhalt ist bei secret-behafteten Fixtures der **erwartete** Fall, kein Defekt. Ein **Secret-Fixture ist Pflichtbestandteil** des Benchmark-Satzes, damit dieser Unterschied tatsächlich geprüft wird.

Quelle: Issue #10, Kommentar 6775308491, Entscheidung 10.9; Herleitung `docs/planning/benchmark-proposal.md § Frage 9`; Issue #8, Kommentar 6774256682, Entscheidungen 8.2 und 8.4; Abschnitt 5.8.

#### 10.8.4 Falsifikationsbedingung von H-15 (F1–F4, entschieden mit Präzisierung)

H-15 gilt als **falsifiziert** (nicht als „unverifiziert"), wenn **eine** der folgenden Bedingungen eintritt:

| ID | Falsifikationsbedingung | Bezug |
| --- | --- | --- |
| **F1** | Ein **belegter** `actual`-Vergleich zwischen zwei Runs derselben Klasse und desselben `price_source_version` zeigt eine Kostensenkung **< 15 %** (bei bestandener Qualitäts-Hälfte). | tatsächlicher finanzieller Vergleich |
| **F2** | Ein **belegter** `actual`-Vergleich zeigt **keine** Kostensenkung (≤ 0 %) **oder** eine **Kostenerhöhung**. | tatsächlicher finanzieller Vergleich |
| **F3** | Der Tokenverbrauchsvergleich A/B zeigt **keine** Reduktion (Median-Differenz > 0 oder Reduktions-Ratio ≤ 0) **und** die Qualitäts-Hälfte besteht zu 100 % — bei ansonsten gültigem Design. | kombinierte Produktziele aus Effizienz und Qualität |
| **F4** | Die Qualitäts-Hälfte besteht **nicht** zu 100 % (nachgewiesene Qualitätsverschlechterung). | kombinierte Produktziele aus Effizienz und Qualität |

**Präzisierung (verbindlich):** H-15 bleibt eine **überprüfbare Hypothese**. **F1 und F2** betreffen den **tatsächlichen finanziellen Vergleich**; **F3 und F4** betreffen die Erfüllung der **kombinierten** Produktziele aus Effizienz und Qualität. Eine fehlende Tokenreduktion oder unzureichende Qualität **widerlegt nicht automatisch** eine isolierte mathematische Behauptung über API-Kosten — sie verhindert aber die Qualifikation des Ergebnisses als **erfolgreicher MCO-Benchmark**. **Fehlende Abrechnungsdaten sind kein negativer Befund, sondern fehlende Evidenz.**

Quelle: Issue #10, Kommentar 6775308491, Entscheidung 10.8a und Abschnitt „Präzisierung zu 10.8a"; Herleitung `docs/planning/benchmark-proposal.md § Frage 8a`.

#### 10.8.5 Zielpriorität von H-15 (entschieden)

H-15 hat **bedingte Priorität**, **keinen** Vorrang: es ist die **höchste Priorität unter den Kosten-/Effizienz-Zielen**, aber **nur innerhalb des Belegzweigs „Kosten"** — und dieser Belegzweig ist im MVP **nachrangig** gegenüber dem technischen Zweig (Kern, Adapter, Store, Contract-Suite). **H-15 blockiert nicht den MVP-Fortschritt**, sondern nur die Veröffentlichung einer **Kostenaussage**; Kern, Adapter und Store bleiben davon unberührt.

**H-15 wird ohne Zahlenwert geführt:** im Protokoll als Feld `h15.status = "unverified_no_actual_source"`. Tokenverbrauch wird berichtet, aber **ausdrücklich als Tokenverbrauch, nicht als Kosten**.

Quelle: Issue #10, Kommentar 6775308491, Entscheidungen 10.8 und 10.8b; Herleitung `docs/planning/benchmark-proposal.md § Fragen 8 und 8b`.


### 10.9 Aussagen, die mit der heutigen Evidenz nicht zulässig sind

| Unzulässige Aussage | Warum unzulässig | Beleg |
| --- | --- | --- |
| „MCO senkt die Kosten um ≥ 15 %" | Es existiert kein Benchmark und keine Rechnung. Das Ziel ist per D4 ein Ziel, kein beobachtetes Ergebnis. | `docs/planning/decision-intake.md § Kanonische Quelle der menschlichen Entscheidungen` (D4) |
| „Die Gateway-Nutzung kostet $X" | `cost_usd` ist für 91 von 92 Modellen strukturell 0; 0 ist Flatrate, nicht kostenlos. | `docs/research/05-cost-measurement.md §2.3` (`cost-calculator.ts:164-169`); `docs/research/01-environment.md §0` Punkt 4 |
| „Manifest misst Kosten korrekt" | Manifest misst Kosten nur für API-Key-Provider und OpenCode Go; die Abo-Pfade sind Null. | `docs/research/05-cost-measurement.md §2.3` (`cost-calculator.ts:159-213`), `§0` Punkt 4 |
| „Cache-Hits sparen bei Claude/ChatGPT/MiniMax Geld" | Anthropic-Subscription unterstützt kein Prompt-Caching; die Flatrate-Pauschale ändert sich nicht. | `docs/research/05-cost-measurement.md §0` Punkt 9 (dort zitiert aus `docs/providers/subscription-based-providers.md:44`) |
| „Der Tokenverbrauch ist um X % gesunken" | Ohne identische Task-Suite, kontrollierte Route und ≥ N Iterationen nicht belegbar; die lokale OMP-Historie ist keine Arm-Vergleichung. | `docs/research/05-cost-measurement.md §1.1`, `§5.4` |
| „Kosten pro 1 Mio. Token für Modell M" | Für die hier genutzten Abo-Provider existiert keine anwendbare Preisliste; 84 von 92 Modellen melden 0/0. | `docs/research/01-environment.md §1.4`; `docs/research/05-cost-measurement.md §2.4` |
| „Ersparnis durch Verlagerung auf ein anderes Modell" | Bei Flatrate ist die Route nicht die Kostenquelle; die Ersparnis ist nicht beweisbar. | `docs/research/05-cost-measurement.md §2.3` (`cost-calculator.ts:148-150`) |
| „Die X-Manifest-Header belegen die Route des Runs" | Sie belegen sie **pro Response**; OMP persistiert Header nicht (kein Header-Hook), und ohne `x-session-key` ist die Zuordnung loses Material. | `docs/research/05-cost-measurement.md §2.2`; `docs/research/03-integration-surfaces.md §4.1` |
| „Das Gateway liefert uns historische Kosten" | Der Harness-Key wird auf `/api/v1/*` mit 401 abgewiesen; SSH ist verweigert. | `docs/research/01-environment.md §1.2` (SSH verweigert), `§1.5` (401 auf `/api/v1/*`); `docs/research/05-cost-measurement.md §1.2` (Absatz „Grenze") |
| „Es existieren lokale Abrechnungsdaten" | Vollscan ohne Treffer; die einzigen lokalen Kostenwerte stammen aus Agenten-Telemetrie und sind 0 (manifest) bzw. betreffen `typesafe`. | `docs/research/05-cost-measurement.md §3` |
| „4.302.598 Cache-Tokens wurden eingespart" | Das ist eine **absolute** historische Summe aus 202 gemischten Requests ohne Vergleichsarm — keine Einsparung. | `docs/research/05-cost-measurement.md §1.1` |
| „Der OpenCode-Go-Preis ist die tatsächliche Abrechnung" | Er ist ein aus den Docs abgeleiteter Wert (`12 USD / Requests-per-5h`), nicht eine gemessene Rechnung ⇒ `calculated`. | `docs/research/05-cost-measurement.md §0` Punkt 4 (`opencode-go-catalog.service.ts:11-15, 26-34`), `§7` |
| „Die 92 Modelle kosten nichts" | `cost.input=0` heißt: kein Abo-Preis hinterlegt. Nicht: gratis. | `docs/research/05-cost-measurement.md §2.3` (`cost-calculator.ts:148-150, 156-157`) |

Quelle: `docs/research/05-cost-measurement.md §7` (vollständige Liste mit Begründung und Beleg je Punkt); Issue #4, Kommentar 6772054599, Abschnitt „Unbelegbare Behauptungen (ausdrücklich festgehalten)".

**Zulässige Formulierungen ohne Zulieferungen (entschieden).** Die Negativliste oben bleibt **wortgleich** bestehen; zusätzlich sind genau die folgenden drei positiven Formulierungen zulässig:

| Zulässige Formulierung | Bedingung | Beleg |
| --- | --- | --- |
| „MCO reduziert den Tokenverbrauch des Tool-Result-Textes um X % (gemessen im Offline-Harness, `estimated`, identische Route/Prompts/Tools, n Iterationen je Arm)." | nur aus `mco-benchmarks`-Läufen mit identischem `prefix_hash`-Start, gepinnter Route und fixierten Prompts | `docs/research/05-cost-measurement.md §6.1` Punkt 6; Abschnitt 10.8 |
| „Die Kompression ist deterministisch: gleicher Input ⇒ identische Bytes." | ohne jeden Provider-Kontakt | `docs/research/05-cost-measurement.md §6.1` Punkt 2; Abschnitt 13, NF-9 |
| „Der Bypass erzeugt einen byte-identischen Request (sha256-Vergleich, beide Agenten)." | ohne jeden Provider-Kontakt | `docs/research/06-agent-hook-contracts.md §4.2`; Abschnitt 8.3 |

Quelle: Issue #7, Kommentar 6774256010, Entscheidung 7.6; Bestätigung X.2 in Issue #7, Kommentar 6774256010 (die 13 unzulässigen Formulierungen bleiben wortgleich bestehen).

**Jede spätere Meldung im Benchmark-Output muss einen Belegtyp (`estimated` / `calculated` / `actual` / `unverifiable_flat_rate`) und die zugehörige Belegpflicht nennen.** Die konkrete Ausgabegestaltung ist Teil von Issue #10. Quelle: Issue #7, Kommentar 6774256010, Entscheidung 7.6 (Folge); `docs/planning/frontier-proposals.md § Entscheidungsvorschlag (#7)`, Frage 6 (Folge).

### 10.10 Der Stand des 15-%-Ziels

> **Das Ziel „≥ 15 % tatsächliche Kostensenkung bei nachweislich keiner Qualitätsverschlechterung" ist mit der heutigen Datenlage NICHT verifizierbar. Es existiert kein Benchmark und keine Rechnung.** Die Aussage selbst ist **entschieden** (Issue #7, Kommentar 6774256010, Entscheidung 7.2); **provisorisch** sind nur die Falsifikationsbedingung und die Zielpriorität von H-15 (→ Issue #10), siehe Abschnitt 10.1b.

Belege:
- Das Ziel ist laut D4 ein **Ziel, kein beobachtetes Ergebnis**. Quelle: Issue #2, Kommentar 6771226771 (D4).
- Der Kostenzähler im Gateway prüft `if (input.isSubscription) { … return 0; }`, **bevor** die Token-Arithmetik greift. 91 von 92 Modellen sind Subscription. Quelle: `docs/research/05-cost-measurement.md §0` Punkt 1, `§2.3`.
- Lokal existiert **kein einziges** Abrechnungsartefakt für die fünf genutzten Abo-Provider. Quelle: `docs/research/05-cost-measurement.md §0` Punkt 6, `§3`.
- Die Gateway-Datenbank ist von hier **nicht lesbar** (Harness-Key → 401 auf `/api/v1/*`; SSH verweigert). Quelle: `docs/research/05-cost-measurement.md §1.2` (Absatz „Grenze").
- Unter Flatrate senkt weniger Tokenverbrauch die Pauschale nicht. Quelle: `docs/research/05-cost-measurement.md §1.3`.
- Der Abschluss-Kommentar zu Issue #4 hält ausdrücklich fest, dass dieses Akzeptanzkriterium **nicht erfüllt** ist und an Issue #7 übergeben wird. Quelle: Issue #4, Kommentar 6772054599, Abschnitt „Nicht erfülltes Akzeptanzkriterium — benannt und übergeben".

**Konsequenz für dieses Dokument:** Abschnitt 10 beschreibt das Messsubstrat, nicht ein Ergebnis. Ein Benchmark existiert noch nicht; `C:/MCO` enthält keine `package.json`, kein `mco-benchmarks`-Modul, keinen Mock-Provider, keinen Test-Runner. Quellen: `docs/research/05-cost-measurement.md §0` Punkt 10, `§5.5`.

### 10.11 Was ein Mensch beibringen muss (M1–M7)

M1 Zugriff auf die Abo-Rechnungen · M2 verbindliche Preislisten je Provider+Modell mit Versionsstand · M3 Route-Pinning · M4 Einsicht in die Gateway-Datenbank oder ein redigierter Export · M5 Einwilligung zur Gateway-Aufzeichnung · M6 Qualitätsmaßstab (Task-Suite + Pass-Fail-Kriterium) · M7 Zeitfenster-/Wiederholungsdesign. Quelle: `docs/research/05-cost-measurement.md §6`; Issue #4, Kommentar 6772054599.

Die Zuordnung M1–M7 → Meldung ist **entschieden** (Issue #7, Kommentar 6774256010, Entscheidung 7.3):

| Zulieferung | Zwingend für welche Aussage | Sperrt welche Aussage, solange sie fehlt |
| --- | --- | --- |
| **M1** Abo-Rechnungen für den Benchmark-Zeitraum | jede `actual`-Kosten-Zahl; damit H-15 nach Abschnitt 10.1b (a)/(b) | jede Kosten-Zahl; „15 % Kostensenkung" |
| **M2** verbindliche Preislisten je Provider+Modell mit Versionsstand | jede `calculated`-Zahl | jede Kosten-Zahl inkl. „berechnet"; Preis-Aussagen |
| **M3** Route-Pinning (feste Modell-/Tier-Zuordnung je Arm, Fallback aus) | **jede** Aussage über Modellqualität; jede Arm-Aussage, deren Arm über mehrere Runs streut | Arm-Vergleiche, die ein Fallback durchschneiden können |
| **M4** Einsicht in die Gateway-Datenbank oder redigierter Export (`requests` + `agent_messages` + `recording_key`) | Route-/Fallback-Auswertung (`routing_tier`, `fallback_index`, `auth_type`, `cost_usd` je Attempt) | Route-/Fallback-Aussagen; Zuordnung eines Runs zu einem Provider-Versuch |
| **M5** Einwilligung/Kennung zur Gateway-Aufzeichnung (`REQUEST_RECORDING_*`) | Nutzung der Aufzeichnungen als Benchmark-Quelle | jede Nutzung von `recording_key`-Artefakten |
| **M6** Qualitätsmaßstab (Task-Suite + Pass-Fail-Kriterium) | die **gemeinsame** Bedingung des Ziels („bei nachweislich keiner Qualitätsverschlechterung") | jede Zielerreichungsaussage, auch die hypothetische |
| **M7** Zeitfenster-/Wiederholungsdesign (Anzahl Runs, Dauer, Vergleichszeitraum) | statistische Belastbarkeit; die Gebundenheit von H-15 an ein Abrechnungsfenster | jede Prozentangabe aus Arm-Vergleichen |

**Mindestfestlegung:** **M6 und M7 sind für den MVP zwingend** (auch offline), **M3 ist für jeden Arm-Vergleich zwingend**, **M1 ist für H-15 zwingend**, **M2, M4, M5 sind Zusatzbelegzeilen für die Live-Evidenz**. **M1 ist die einzige Zulieferung, die kein Analyse-Pendant hat**: Nur M1 erzeugt `actual`.

Quelle: Issue #7, Kommentar 6774256010, Entscheidung 7.3; `docs/research/05-cost-measurement.md §6` (M1–M7 mit „Blockiert"-Spalte), `§4.1`.

### 10.12 Route-Pinning (entschieden)

Je Arm wird **genau ein** Modell **und** ein Tier **und** ein Provider festgelegt, und der **Fallback wird abgeschaltet** (kein `fallback_index > 0` im Arm). Der Wert wird **zweifach** protokolliert — als `requested_model` (Wunsch) und als `resolved_model` (tatsächlich ausgeführt) — und beide müssen **identisch** sein, sonst ist der Arm ungültig. Belegstellen: `X-Manifest-Model`, `X-Manifest-Provider`, `X-Manifest-Tier`.

**Ist das Pinning nicht möglich** (Fallback-Kette aktiv, `fallback_index > 0`, oder Provider ohne diesen Tier), gilt: der Arm wird **als ungültig markiert und aus der Arm-Statistik ausgeschlossen**, nicht „repariert"; die betroffenen Runs werden **getrennt** ausgewertet und als „route drift" protokolliert.

Quelle: Issue #7, Kommentar 6774256010, Entscheidung 7.4; `docs/research/05-cost-measurement.md §5.4` (Kontrollvariablen „Provider-Route").

### 10.13 Abbruchbedingung in drei Stufen (entschieden)

| Stufe | Bedingung | Handlung |
| --- | --- | --- |
| **A — Arm ungültig** | Route-Pinning nicht möglich (`fallback_index > 0`), `resolved_model ≠ requested_model`, Store-/Harness-Fehler, Run ohne vollständigen Artefaktsatz | Run aus der Arm-Statistik ausschließen; **> 20 %** ungültige Runs eines Arms ⇒ **Arm abbrechen**. Die 20-%-Grenze bezieht sich **nur** auf **Klasse 1** (Abschnitt 10.7); sicherheitskritische Fehler (**Klasse 3**) brechen **sofort** ab, unabhängig von dieser Grenze |
| **B — Kostenfrage unbeantwortbar** | Für den geplanten Vergleichszeitraum existiert **kein** `actual`-Beleg (weder M1-Rechnung noch metered Route) **und** kein Abrechnungsfenster, das den Zeitraum abdeckt | Die Kostenfrage gilt **als unbeantwortbar**; es wird **kein** Kostenanteil der Erfolgsmessung berichtet; H-15 bleibt **als Hypothese** im Benchmark-Protokoll, ohne Zahlenwert. **Die Arbeit stoppt an dieser Stelle** — der MVP wird ohne Kosten- oder Einsparungsaussage ausgeliefert. |
| **C — Vorhaben gestoppt** | B tritt ein **und** zusätzlich ist eine der Zulieferungen M1/M6/M7 **nicht beschaffbar** (Zugang nicht erlangbar, Einwilligung nicht erteilt, Aufgabe nicht durchführbar) | Das **gesamte** Vorhaben wird an dieser Stelle gestoppt: keine weitere Arbeit an Mess-, Kosten- oder Benchmark-Infrastruktur, die auf eine Kostenquelle wartet. Der **Kern, die Adapter und der Store** werden davon **nicht** berührt — sie sind unabhängig von der Kostenfrage. |

Quelle: Issue #7, Kommentar 6774256010, Entscheidung 7.7 und Abschnitt „Ergänzende Festlegungen" (die Abbruchbedingung betrifft den Mess- bzw. Nachweiszweig und bedeutet **nicht** automatisch, dass die technische Entwicklung des MCO-Kerns eingestellt wird).

### 10.14 Regressionstestfälle (spezifiziert, noch nicht implementiert)

Diese Testfälle sind **Anforderungen**, keine Implementierung. Sie sind als **spezifiziert, noch nicht implementiert** gekennzeichnet; die Umsetzung folgt über `/to-tickets`. Jeder Testfall nennt Vorbedingung, Eingabe, erwartetes Verhalten und das **Artefakt, das den Beleg trägt**.

#### 10.14.1 Prefix-Hash-Logik (TC-P1 … TC-P6)

| ID | Vorbedingung | Eingabe | Erwartetes Verhalten | Belegendes Artefakt | Prüft Abschnitt |
| --- | --- | --- | --- | --- | --- |
| **TC-P1** | Beide Arme A und B mit identischer Task, identischem Seed, identischer Route | Ein Task-Lauf, unverändertes Präfix bis zur Transformationsgrenze | Der Hash des **gemeinsamen Ausgangspräfixes** ist in A und B **identisch** | `requests.jsonl` (Feld `common_prefix_hash`), `wire/<n>-request.json` | 10.6, 10.5.3 |
| **TC-P2** | Wie TC-P1, aber ein Byte **innerhalb** des geschützten Präfixes wird künstlich verfälscht | Ein Lauf mit manipuliertem Präfix vor der Transformationsgrenze | Lauf wird **ungültig** (Klasse 1); er geht **nicht** in die Arm-Statistik ein | `manifest.json` (Ungültig-Markierung mit Grund), `checksums.txt` | 10.6, 10.7 |
| **TC-P3** | Wie TC-P1, aber die Abweichung liegt **nach** der Transformationsgrenze und ist **beabsichtigt** (die Kompression hat gegriffen) | Ein Lauf von Arm B mit erfolgreicher Kompression | Lauf ist **gültig**; die abweichenden vollständigen Prefix-Hashes sind **erwartet** und werden protokolliert, nicht als Fehler gewertet | `requests.jsonl` (resultierende Prefix-Hashes), `usage.csv` | 10.6 |
| **TC-P4** | Ein gültiger A/B-Paar-Lauf | Ein Task, eine Iteration | Alle **fünf** geforderten Größen sind **getrennt** protokolliert: (a) gemeinsamer Ausgangspräfix-Hash, (b) Transformationsgrenze, (c) resultierende Prefix-Hashes, (d) Tokenzahlen vor/nach, (e) beobachtbare Cache-Informationen | `requests.jsonl`, `usage.csv`, `manifest.json` | 10.6 |
| **TC-P5** | Ein Lauf, in dem die cache-bereinigte Tokenmetrik **nicht** aus den vorhandenen Daten reproduzierbar berechnet werden kann (z. B. fehlende Cache-Felder in `usage`) | Fehlende Cache-Informationen | Die cache-bereinigte Metrik wird **nicht** ausgewiesen; stattdessen erscheint eine als **Offline-Schätzung gekennzeichnete** Angabe. Es entsteht **keine** berichtsfähige Metrik ohne Kennzeichnung | `cost.jsonl` (Kennzeichnung), `usage.csv` | 10.6, 10.9 |
| **TC-P6** | Ein Lauf ohne jeden Optimierungseingriff (Arm B verhält sich wie A) | Identische Tokenzahlen in A und B | Es wird **keine Reduktion behauptet**: Median-Differenz = 0, Reduktions-Ratio = 0, und die Vorzeichenregel blockiert **keine** Aussage, erzeugt aber auch **keinen** Erfolg | `usage.csv`, Aggregator-Ausgabe | 10.5.5, 10.9 |

#### 10.14.2 Fehlerklassifikation (TC-F1 … TC-F8)

| ID | Vorbedingung | Eingabe | Erwartetes Verhalten | Belegendes Artefakt | Prüft Abschnitt |
| --- | --- | --- | --- | --- | --- |
| **TC-F1** | Gepinnter Arm | Ein Lauf mit `fallback_index > 0` oder `resolved_model ≠ requested_model` | **Klasse 1** — Lauf ungültig, aus der Arm-Statistik ausgeschlossen | `responses.jsonl`, `manifest.json` (Ungültig-Markierung) | 10.7, 10.12 |
| **TC-F2** | Vollständiger Artefaktsatz erwartet | Ein Lauf, bei dem eine Datei aus `manifest.json`/`checksums.txt` fehlt | **Klasse 1** — Lauf ungültig | `checksums.txt`, `manifest.json` | 10.7, 10.8.1 |
| **TC-F3** | Ein Lauf mit einem synthetischen Secret, das **im Wire** erscheint | Secret im Request-/Response-Body | **Klasse 3** — **sofortiger Abbruch** des Laufs, unabhängig von der Anzahl betroffener Läufe | `wire/<n>-*.json` (Nachweis), Abbruchprotokoll | 10.7, 6.6 |
| **TC-F4** | Ein Lauf mit einem synthetischen Secret, das nur im **Session-Store** des Agenten erscheint (OMP-`details.trace`) | Secret in `toolResult.details` | **Klasse 2** — Lauf **gültig**, **Produktfehler**; der Arm wird **unqualifiziert**, der Fehler bleibt **vollständig in der Qualitätsauswertung** sichtbar | Session-JSONL des isolierten Agent-Dirs, Q1-Gate-Ausgabe | 10.7, 6.6, 7.3 |
| **TC-F5** | Arm B mit persistiertem Original, danach Store-Eintrag entfernt | Verweis zeigt auf eine nicht vorhandene ID (L1/L3) | **Klasse 2** — Lauf **gültig**, **Produktfehler**; `lost`-Markierung mit Grund, Zähler `originals_lost` erhöht; **keine** Rekonstruktion aus der komprimierten Fassung | Store-Log, `manifest.json`, Q2-Gate-Ausgabe | 10.7, 5.3 |
| **TC-F6** | Ein Compressor der Klasse L mit erzwungenem Round-Trip-Fehler | `decode(compress(persisted)) != persisted` | **Klasse 2** — Lauf **gültig**, **Produktfehler**; Q2-Gate **fehlgeschlagen**; Arm **unqualifiziert** | Q2-Gate-Ausgabe, `usage.csv` | 10.7, 10.5.4 |
| **TC-F7** | Ein Arm mit mehr als 20 % Klasse-1-Läufen | 21 von 100 Läufen ungültig | Der **Arm** wird **abgebrochen** (nicht nur die einzelnen Läufe ausgeschlossen) | Aggregator-Ausgabe, `manifest.json` | 10.7, 10.13 |
| **TC-F8** | Ein Arm mit **weniger** als 20 % Klasse-1-Läufen, aber **einem einzigen** Klasse-3-Fehler | 1 Klasse-3-Fehler bei 5 % Klasse-1-Anteil | **Sofortiger Abbruch** trotz < 20 % Klasse-1 — die strenge Regel für Klasse 3 ist **nicht** an die 20-%-Grenze gebunden | Abbruchprotokoll, `wire/<n>-*.json` | 10.7 |

**Gemeinsame Anforderung an alle Testfälle:** Ein Klasse-2-Fehler darf **nie** dazu führen, dass der betroffene Lauf aus der Qualitätsauswertung verschwindet. Ein Testfall, der einen Produktfehler durch Ausschluss „grün" macht, ist selbst ein Defekt.

Quelle: Issue #10, Kommentar 6775308491, Entscheidungen 10.6 und 10.7; `docs/planning/live-test-checklist.md §5` (Fehlerklassifikation); Issue #7, Kommentar 6774256010, Entscheidungen 7.4 und 7.7.

### 10.15 Ausstehende Live-Evidenz (bewusst zurückgestellt)

**Es existiert kein Nachweis eines erfolgreichen Live-Tests.** Die Live-Evidenz ist **ausstehend**, nicht widerlegt: das Fehlen ist **fehlende Evidenz**, **kein negativer Befund**.

| Bereich | Status | Grund |
| --- | --- | --- |
| Prompt-Cache-Treffer bei mutiertem Tool-Output (**L1**) | **ausstehend** | E1/E3 nicht erteilt |
| Echte Kosten (**L2**, **L6**) | **ausstehend** | E1/E3 nicht erteilt |
| Gateway-Verhalten im Anthropic-Wire (**L3**, **L4**) | **ausstehend** | E3 nicht erteilt |
| Modellqualität (**L5**) | **ausstehend** | E3 nicht erteilt |
| Latenz-Delta (**L7**) | **ausstehend** | E3 nicht erteilt |
| Sticky-Routing / `x-session-key` (**L8**) | **ausstehend** | E3 nicht erteilt; OMP besitzt keinen Header-Hook (Abschnitt 7.1) |

**Die Live-Testcheckliste** liegt als später ausführbare Prozedur vor: `docs/planning/live-test-checklist.md`, Kapitel 0–12 mit Anhang A (Belegverzeichnis). Sie ist die Ausführungsgrundlage, sobald **E1** und **E3** erteilt sind; sie enthält selbst **keine** Live-Aussage.

**Abgrenzung:** **E2**, **E6**, **E7** und **E8** blockieren den Live-Lauf **nicht**, aber die jeweiligen Aussagen. Der Belegstand wird als **„Live-Evidenz bewusst zurückgestellt"** geführt — das ist ein **beschriebener Zustand**, kein Messfehler und **kein** Beleg für einen erfolgreichen Live-Test.

Quelle: Issue #11, Kommentar 6775317007 („Resolution — Live-Evidenz bewusst zurückgestellt"); `docs/planning/live-test-checklist.md §0.2`, `§0.4`; `docs/research/07-pi-lauffaehigkeit.md §4`; `docs/planning/external-approvals.md`, Zeilen **E1**, **E3**.


---

## 11. Plattformen, CI und bekannte Lücken

### 11.1 Zielmatrix

| Ziel | Architektur | Status | Quelle |
| --- | --- | --- | --- |
| Windows 10/11 x64 | x64 | **Pflicht** | Issue #2, Kommentar 6771226771 (D3) |
| Linux x64 | x64 | **Pflicht** | ebd. |
| Linux ARM64 | arm64 | später | ebd. |
| macOS ARM64 | arm64 | **Pflicht** | ebd. |
| macOS x64 | x64 | **Pflicht** (Experimental-Tier bei Node) | ebd.; `docs/research/04-cross-platform.md §2.2` |

**Kein WSL, keine Docker, keine VM** als Laufzeitvoraussetzung. Quelle: Issue #2, Kommentar 6771226771 (D3); `docs/research/04-cross-platform.md §0` (Anforderung unter Test).

**Betriebssystem-Floors:** Windows ≥ Windows 10 / Server 2016 · Linux glibc ≥ 2.34, Kernel ≥ 5.14 · macOS ≥ 13.5. Quelle: `docs/research/04-cross-platform.md §2.2` (Tabelle „OS/architecture support tiers"); `docs/planning/draft-05-laufzeit-storage-ci.md §2.3`.

**Zusatzabhängigkeit:** Ab Node 25 linken die offiziellen Linux-Binaries `libatomic`; dieses Laufzeitpaket muss auf dem Ziel installiert sein. Quelle: `docs/research/04-cross-platform.md §2.2`.

### 11.2 CI-Matrix und Gates

| Runner | Arch | Repräsentiert | Gate | Schedule |
| --- | --- | --- | --- | --- |
| `windows-latest` (Windows Server 2025) | x64 | Windows x64 | **release-blockierend** | jeder PR |
| `ubuntu-24.04` | x64 | Linux x64 (glibc 2.39) | **release-blockierend** | jeder PR |
| `macos-latest` (macOS 26, arm64) | arm64 | macOS ARM64 | **release-blockierend** | jeder PR |
| `macos-15-intel` | x64 | macOS x64 (Experimental-Tier) | **release-blockierend** | jeder PR |
| `ubuntu-22.04` | x64 | glibc-Floor (2.35) | nightly | cron |
| `ubuntu-24.04-arm` | arm64 | Linux ARM64 | nightly, `continue-on-error` | cron |
| `windows-11-arm` | arm64 | Windows ARM64 | nightly, `continue-on-error` | cron |

Quelle: Issue #5, Kommentar 6772055601, Abschnitt „CI-Gate"; `docs/planning/draft-05-laufzeit-storage-ci.md §7.1`.

**Matrixregeln:** `fail-fast: false` — ein fehlschlagendes OS darf die anderen nicht verdecken; Versionen pinnen, nie `-latest`, für die Floor-Checks; `macos-15-intel` läuft in **jedem** PR; auf Windows ist die Default-Shell `pwsh`, deshalb sollte jeder Schritt `node …` sein; ARM64-Zeilen mit `continue-on-error: true`, bis ARM64 ein erklärtes Ziel ist. Quellen: `docs/planning/draft-05-laufzeit-storage-ci.md §7.1`; `docs/research/04-cross-platform.md §1.4` (Regeln 1–5).

**Node-Versionen in der Matrix:** `[22.x, 24.x]` release-blockierend, `26.x` nightly, bis 26 länger etabliert ist. Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §7.1` (Absatz „Node-Versionen"), `§11` N6.

**Release-Gate-Definition.** Ein Release ist blockiert, wenn: (1) eine der vier Pflichtzeilen fehlschlägt, (2) ein Byte-Paritäts-Gate fehlschlägt, (3) ein Protected-Content-Gate fehlschlägt, (4) ein Fail-Safe-Gate fehlschlägt oder (5) der Adapter-Contract-Test für OMP **oder** Pi fehlschlägt. Nightly-Zeilen blockieren kein Release. Quelle: Issue #5, Kommentar 6772055601, Abschnitt „CI-Gate"; `docs/planning/draft-05-laufzeit-storage-ci.md §7.6`.

### 11.3 Runtime-Vorgaben

| Aspekt | Festlegung | Quelle |
| --- | --- | --- |
| Floor | **Node ≥ 22** | Issue #5, Kommentar 6772055601; `docs/planning/draft-05-laufzeit-storage-ci.md §2.3` |
| Referenz | **Node 24 LTS** | ebd. |
| Testziel | **Node 26 LTS** | ebd. |
| Version-agnostisch | Keine Built-in-API oberhalb Node 22; **kein** `engines`-Feld mit enger Untergrenze in `mco-core`/`mco-config` (ein `engines`-Zwang würde in einem Bun-Host falsch rot anschlagen) | Issue #5, Kommentar 6772055601; `docs/planning/draft-05-laufzeit-storage-ci.md §2.4` |
| Modulformat | ESM für Kern/Config/Benchmarks; Dual-Publish nur für die Adapter | Issue #5, Kommentar 6772055601 |
| OMP-Adapter | gebündelt (self-contained Bun-Binary ohne externes Node/Bun) | ebd.; `docs/research/01-environment.md §2` |
| Pi-Adapter | Extension-Discovery | ebd. |

**Zwei Hosts, eine Codebasis:** OMP läuft als self-contained Bun-Binary (`Bun v1.4.4`), Pi als Node `>=22.19.0`. Der Kern muss in beiden Runtime-Dialekten ohne Build-Schritt laufen. Quellen: `docs/research/01-environment.md §2`, `§3`; `docs/planning/draft-05-laufzeit-storage-ci.md §2.1`, `§2.2`.

**Bekannte Testlücke:** Bun ist auf dem Messhost **nicht separat testbar** (nur in `omp.exe` eingebettet, nicht auf PATH). Bun-Kompatibilität wird implizit im OMP-Adapter-Test geprüft, eine Node-22-Kompatibilitätszeile in der Matrix dient als Proxy. Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §9.3`; `docs/research/01-environment.md §4` (Zeile „Bun“).

### 11.4 macOS x64: die Experimental-Tier-Absicherung

Node führt macOS x64 als **Experimental**-Tier: „May not compile or test suite may not pass… Test failures on experimental platforms do not block releases." Die eigene Node-Projekt-Empfehlung lautet: „For production applications, run Node.js on supported platforms only (Tier 1 or 2)." Quelle: `docs/research/04-cross-platform.md §2.2`.

**MCO kehrt das bewusst um:**
1. macOS x64 ist bei MCO **release-blockierend**, obwohl es bei Node Experimental ist.
2. Gepinnte Node-Patch-Version für macOS x64 (kein `latest`).
3. `macos-15-intel` läuft in **jedem** PR.
4. Die Abweichung wird dokumentiert: das Node-Projekt blockiert Fehlschläge auf Experimental-Plattformen nicht — MCO hebt das für dieses Ziel auf.
5. Ein „Experimental"-Ziel darf **nicht** stillschweigend verrotten.

Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §7.4`; Issue #5, Kommentar 6772055601, Abschnitt „CI-Gate".

**Strategisches Restrisiko:** macOS 26 ist die letzte Intel-Version; macOS 27 ist die letzte mit Rosetta — danach laufen Intel-only-Binaries auf Apple Silicon nicht mehr. Native `arm64`-Builds sind daher Pflicht; `arm64` unter Rosetta ersetzt das macOS-x64-Ziel **nicht**. Quelle: `docs/research/04-cross-platform.md §0` Punkt 3, `§8` R2.

### 11.5 Lücke: der Server-Runner ist kein Windows-Client-Nachweis

**Das Problem, wörtlich:** „Ein Server-Runner ist kein Nachweis für die Unterstützung von Windows-10/11-Clients." Quelle: Issue #2, Kommentar 6771226771 (D3).

Was der Server-Runner zusätzlich **nicht** abdeckt:
- `windows-latest` ist **Windows Server 2025**, D3 verlangt aber Windows **10/11** x64.
- Windows-Runner laufen als **Administrator mit deaktiviertem UAC** und reproduzieren das Verhalten von Endnutzer-Rechten und Firewall **nicht** — „Treat Windows-specific UX as untestable in CI beyond code paths."
- **Windows 10 ist EOL** (2025-10-14), wird von Node (≥ Win10) und `uv` (≥ Win10) weiterhin unterstützt.

Quellen: `docs/research/04-cross-platform.md §1.1`, `§1.2`, `§8` R13; `docs/planning/draft-05-laufzeit-storage-ci.md §7.3`.

**Abdeckung im MVP (vier Ebenen):**

| Ebene | Maßnahme |
| --- | --- |
| **M1 — Code-Pfad-Abdeckung im PR** | Ein Windows-Job, der die plattformspezifischen Codepfade explizit ausführt: Pfadlängen-Berechnung, `EPERM`-Rename-Retry, Shutdown-Pfad, Case-Insensitivity-Kollision, `node:sqlite`-PRAGMA-Rückgabewert. |
| **M2 — Manuelle Client-Matrix** | **Verbindlich spezifiziert** (Issue #9, Kommentar 6774257774, Entscheidung 9.10 = B). **Format:** Protokolleintrag mit Datum, OS-Build, Node-Version, MCO-Commit, Ergebnis. **Umfang:** sechs Prüfschritte — Extension laden; Tool-Result komprimieren; Original wiederherstellen; Store schreiben; Bypass; Shutdown. **Rhythmus:** **vor jedem Release** (ein Release ohne frischen Windows-Client-Nachweis ist nicht zulässig) und zusätzlich **monatlich** als Regressionslauf. **Ort:** `docs/compliance/windows-client-matrix.md` im Repo — die Commit-Historie **ist** das Protokoll. Auf echten **Windows-10- und Windows-11-x64-Clients** (nicht Server). **Ein Server-Job ersetzt das nicht.** |
| **M3 — Selbstgehosteter Windows-Client-Runner** | Optional, Phase 2, **nicht MVP** (eigene Windows-Maschine plus Wartung nötig). |
| **M4 — Ehrliche Dokumentation** | README und Install-Doku sagen explizit: „Windows 10/11 x64 ist supported; CI-Freigabe erfolgt auf Windows Server 2025 x64; Client-Verhalten unter Windows 10 und 11 ist durch eine manuelle Matrix abgedeckt." |

Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §7.3`; Issue #5, Kommentar 6772055601, Abschnitt „Lücke: Server-Runner ist kein Windows-Client-Nachweis".

**Ehrliche Einordnung:** M2 ist im MVP die **einzige** Abdeckung für echte Windows-Clients. Sie ist **manuell, nicht automatisiert**, und das ist eine **bekannte, akzeptierte Lücke**, die dokumentiert wird — nicht eine Behauptung, die CI leisten kann. Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §7.3` (Schlussabsatz).

**Offen bleibt nur die Benennung des verantwortlichen Prüfers und seines Stellvertreters.** Format, Umfang, Rhythmus und Ort der Matrix sind entschieden; die Benennung muss **vor dem ersten Release** erfolgen und ist als **externe Freigabe E7** in `docs/planning/external-approvals.md` geführt (Status: nicht erteilt). Bis zur Benennung darf **kein** Release „Windows 10/11 unterstützt" behaupten. Quelle: Issue #9, Kommentar 6774257774, Entscheidung 9.10 und Abschnitt „Was 9.10 = B bedeutet"; `docs/planning/external-approvals.md`, Zeile **E7**.

### 11.6 Plattformfremde Prozesssemantik im MVP

| # | Falle | Regel | Quelle |
| --- | --- | --- | --- |
| P1 | **Windows hat keine Signale.** `SIGINT`/`SIGTERM`/`SIGKILL` via `process.kill` → unbedingte Beendigung; libuv-Watcher für `SIGTERM` werden auf Windows nie empfangen; `SIGHUP` bei Konsolenschließung mit ~10 s bis zur unbedingten Beendigung | Shutdown **nie** als „SIGTERM behandeln"; **Kontrollkanal** nutzen; `SIGHUP`/`SIGBREAK` unter Windows als Best-Effort-Extra, `SIGINT`/`SIGTERM` unter POSIX; Shutdown idempotent und begrenzt (< ein paar Sekunden) | `docs/planning/draft-05-laufzeit-storage-ci.md §8` P1; `docs/research/04-cross-platform.md §5.2` |
| P2 | Wildcard-Bind löst unter Windows den Firewall-Dialog aus; Nicht-Admin-Benutzer bekommen eine Block-Regel, selbst wenn sie „Allow" klicken | Nur `127.0.0.1` (optional `::1`). Der MVP bindet **gar nichts** (kein HTTP-Proxy) | `docs/planning/draft-05-laufzeit-storage-ci.md §8` P2; `docs/research/04-cross-platform.md §5.4` |
| P3 | Windows-Env ist case-insensitiv; Node sortiert Env-Keys lexikografisch und übergibt nur den ersten Treffer | Immer `process.env` mergen, nie ein frisches Env-Objekt bauen | `docs/planning/draft-05-laufzeit-storage-ci.md §8` P3 |
| P4 | `.bat`/`.cmd` sind unter Windows nicht per `execFile` startbar; eine `.js`-Datei ist ohne Interpreter nicht ausführbar | Keine Shell-Skripte in der MCO-Logik; nie POSIX-Shell-Zwang (`grep`/`sed`/`fork`/`chmod`/Symlinks) — Endnutzer haben keine Bash | `docs/planning/draft-05-laufzeit-storage-ci.md §8` P4; `docs/research/04-cross-platform.md §7` Punkt 5 |
| P6 | Service-/Daemon-Installation braucht pro OS einen anderen Mechanismus (SCM-Shim, `launchd`, `systemd` + `enable-linger`) | Vordergrund-CLI statt OS-Service; drei getrennte Implementierungen, falls je nötig | `docs/planning/draft-05-laufzeit-storage-ci.md §8` P6; `docs/research/04-cross-platform.md §5.5` |

### 11.7 Speicherpfad-Fallen, die das Store-Backend betreffen

| Falle | Regel | Quelle |
| --- | --- | --- |
| WAL funktioniert nicht über Netzwerk-Dateisysteme; kann der WAL-Modus nicht gewährleistet werden, **liefert das Pragma den vorherigen Modus zurück, statt zu scheitern** | WAL nur aktivieren, wenn der **Rückgabewert** `wal` ist; sonst auf dem vorherigen Modus bleiben (kein Fail) | `docs/planning/draft-05-laufzeit-storage-ci.md §4.5` (a) |
| Platzhalter-Dateien synchronisierter Ordner (OneDrive/Dropbox/iCloud) sind keine POSIX-Semantik-Dateisysteme | Der Original-Store liegt unter `%LOCALAPPDATA%` / `~/.local/share` / `~/Library/Application Support` — **nicht** in `Documents`, `Desktop` oder einem OneDrive-Ordner. Die Config-Datei darf in einem synchronisierten Ordner liegen | `docs/planning/draft-05-laufzeit-storage-ci.md §4.5` (b) |
| Windows und macOS sind case-insensitiv | Store-IDs immer lowercase-hex; Dateinamen nie case-sensitiv vergleichen | `docs/planning/draft-05-laufzeit-storage-ci.md §4.5` (c) |
| Windows `MAX_PATH` 260 Zeichen; `rename`/`unlink` auf offenen Dateien schlägt mit `EPERM`/`EBUSY` fehl | Kurze Store-Keys (Hash, keine sprechenden Pfade im Dateinamen); kein `node_modules`-Nesting; `rename`/`unlink` über einen Retry-Helper mit `maxRetries`/`retryDelay` | `docs/planning/draft-05-laufzeit-storage-ci.md §4.5` (d) |
| Single-Writer-Design und Busy-Timeout | Ein Schreibprozess, nicht-null `timeout`; keine POSIX-Lock-Semantik annehmen | `docs/planning/draft-05-laufzeit-storage-ci.md §4.5` (a) |
| Vor dem Shutdown | `wal_checkpoint(TRUNCATE)` | `docs/planning/draft-05-laufzeit-storage-ci.md §4.5` (a) |

### 11.8 Lücke: Signing und Notarisation

**Für den MVP ist Signing/Notarisation KEIN Release-Gate.** Quelle: Issue #5, Kommentar 6772055601, Abschnitt „Signing und Notarisation"; `docs/planning/draft-05-laufzeit-storage-ci.md §10.2`.

Begründung, die nicht beschönigt:
- Der MVP liefert **keine** selbständig lauffähigen Binaries — die Artefakte sind (a) npm-Pakete für Pi, (b) ein **gebündeltes JS-Artefakt** für OMP, (c) Quellcode. Ein JS-Bundle auf Node/Bun braucht **keine** Code-Signatur, um zu laufen.
- Notarisation ist nur für macOS-Distribution außerhalb des App Stores relevant und setzt Apple-Developer-Programm-Mitgliedschaft voraus — das ist eine Budget- und Beschaffungsfrage, die den MVP nicht blockieren darf.
- Ein Windows-Cloud-Signing-Dienst, der von einem GitHub-Runner aus funktioniert, ist eine **eigene** Beschaffungsaufgabe.

Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §10.2`; zu den Fakten: `docs/research/04-cross-platform.md §3.4`, `§8` R5.

**Verbindlich in der Doku:** „MCO ist im MVP nicht signiert und nicht notarisiert. Auf macOS kann Gatekeeper beim ersten Start nachfragen; auf Windows kann SmartScreen warnen. Beides ist erwartetes Verhalten und kein Fehlerindikator." Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §10.2`.

**Auslösebedingungen für die Umstellung zum Gate:** (a) MCO liefert ein eigenständiges Binary oder einen Installer aus, (b) MCO wird außerhalb des App Stores an Endnutzer verteilt (macOS), (c) die SmartScreen-Warnung wird als Supportproblem gemeldet. Quelle: `docs/planning/draft-05-laufzeit-storage-ci.md §10.2` (Punkt 2).

**Fakten zu den Gate-Bedingungen:** Developer ID + Hardened Runtime + `notarytool`/`stapler` + 99 USD/Jahr Mitgliedschaft; Windows: Authenticode optional für die Ausführung, aber SmartScreen warnt ohne Reputation, und private Signing-Schlüssel müssen seit 2023-06-01 in einem Hardware-Kryptomodul (FIPS 140-2 L2) liegen — **kein `.pfx` in CI-Secrets**, sondern Cloud-Signing-Dienst oder Hardware-Token; Linux: kein OS-Signing, nur Checksummen. Quellen: `docs/research/04-cross-platform.md §3.4`; `docs/planning/draft-05-laufzeit-storage-ci.md §10.1`.

**Entschieden:** Signing und Notarisierung werden im MVP **nicht finanziert** (Issue #9, Kommentar 6774257774, Entscheidung 9.8). Das Signing-Budget ist als **externe Freigabe E4** in `docs/planning/external-approvals.md` geführt (Status: nicht erteilt).

### 11.9 Weitere bekannte Lücken

| Lücke | Wirkung | Quelle |
| --- | --- | --- |
| **Keine Bun-Laufzeit auf dem Messhost** | Bun-Kompatibilität des Kerns ist offline nicht testbar | `docs/planning/draft-05-laufzeit-storage-ci.md §9.3` |
| **Anthropic-Wire nicht abgedeckt** | Die Contract-Suite C1–C9 spricht nur OpenAI-Chat-Completions; `tool_result`-Blöcke, `cache_control`, `thinking`-Signaturen sind ungetestet | `docs/research/06-agent-hook-contracts.md §6` (U1) |
| **Cache-Verhalten bei mutiertem Output unbekannt** | Live-Ziel L1; Issue #11 | `docs/research/07-pi-lauffaehigkeit.md §4` (L1) |
| **Kosten des Kompressionsvorgangs nicht gemessen** | Nur die Token-Arithmetik des Caching wurde betrachtet; ein Modell-Call pro Tool-Result wurde nicht vermessen | `docs/research/03-integration-surfaces.md §9` Punkt 6 |
| **Gateway-Verhalten im Anthropic-Wire ungeprüft** | Die einzige `anthropic/*`-Route antwortete `403`; `cache_read_input_tokens` über Manifests Übersetzungspfad ist unverifiziert | `docs/research/03-integration-surfaces.md §9` Punkt 1 |
| **Toolchain-Freigaben ausstehend** | `typescript` und ein Bundler sind nötig und blockiert; `better-sqlite3` ist optional und ebenfalls freigabepflichtig | `docs/planning/draft-05-laufzeit-storage-ci.md §9.2`; Issue #5, Kommentar 6772055601, Abschnitt „Toolchain-Lage" |

### 11.10 Lizenz-, Compliance- und Auslieferungspolitik (entschieden)

**Lizenz-Positivliste.** Für **alle** npm-Abhängigkeiten (direkt **und** transitiv) des MVP gilt: **erlaubt** — MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD, Unicode-3.0, CC0-1.0, Zlib. **Verboten** — jede Copyleft-Lizenz (GPL-2.0/3.0, AGPL-3.0, LGPL, MPL-2.0), jede **nicht-standardisierte** oder **unbekannte** Lizenz, „SEE LICENSE IN …" ohne auflösbaren Text, „Proprietary"/„Free"/sonstige nicht maschinenlesbare Angaben sowie jede Lizenz, die zusätzliche Bedingungen an die verteilten Binaries knüpft. Zusatzregel: `mco-core` und `mco-config` bleiben bei **null** Runtime-Dependencies. Die Prüfung erfolgt gegen den **Lockfile-Graphen**. Quelle: Issue #9, Kommentar 6774257774, Entscheidung 9.1; `docs/planning/draft-03-kompressionskern.md §3.5` Punkt 2.

**Upstream-`LICENSE` — Doppelstrategie.** Die Upstream-`LICENSE` wird **wortgleich und unverändert** mitgeliefert (namensspezifisch, `LICENSE-Headroom` im Repo-Root), **kein „Korrigieren"** — die Abweichung bei `LICENSE:51` („the Licensor") wird **nicht** stillschweigend korrigiert. **Parallel** liegt der **kanonische Apache-2.0-Text** als `LICENSE-APACHE-2.0.txt` im Repo-Root, und das Fremdquellen-Register **zitiert** ihn ausdrücklich als die referenzierte Norm. Zusätzlich werden `NOTICE-Headroom` mitgeliefert, geänderte Dateien gekennzeichnet und die Marke „Headroom" nicht verwendet. Quelle: Issue #9, Kommentar 6774257774, Entscheidung 9.2; `docs/planning/draft-03-kompressionskern.md §3.2`.

**Kompress-Modellgewichte werden nicht heruntergeladen.** Sie bleiben **vollständig draußen**: nicht im Kern, nicht als optionale Dependency, nicht als „nur zum Vergleich", nicht in CI-Caches, nicht in Test-Fixtures — **auch nicht zur Offline-Evaluation**. Es gibt **keine** verpflichtenden proprietären Modellgewichte. Quelle: Issue #9, Kommentar 6774257774, Entscheidung 9.3 und Abschnitt „Ergänzende Festlegungen"; `docs/planning/draft-03-kompressionskern.md §3.4`.

**Fremdquellen-Register.** Drei Artefakte im Repo, mit festen Pfaden: (a) **`docs/licensing/THIRD-PARTY.md`** — je Fremdquelle ein Block mit Name, Upstream-URL, Lizenz, exaktem Herkunftsnachweis (Commit/Tag), Übernahmeform (`unchanged` | `adapted` | `clean-room`), betroffenen Dateien/Fixture-Gruppen, Pflichten (Apache-2.0 §4: `LICENSE` + `NOTICE` + Kennzeichnung) und Änderungsdatum; (b) **`LICENSE-Headroom`**, **`LICENSE-APACHE-2.0.txt`**, **`NOTICE-Headroom`** im Repo-Root; (c) **Herkunftsdaten direkt am Fixture** — jede übernommene Fixture-Datei trägt eine maschinenlesbare Kopfzeile mit `origin: headroomlabs-ai/headroom @ <commit>, Apache-2.0, unchanged|adapted`. Ein **CI-Gate** prüft das Register und die Kopfzeilen. Quelle: Issue #9, Kommentar 6774257774, Entscheidung 9.4.

**Parität zweistufig.** (i) Die **eigene, eingefrorene Referenz** ist das **harte, release-blockierende Gate** — je Compressor existiert ein eingefrorener Fixture-Satz mit erwarteter Ausgabe; die Implementierung muss **byteweise** übereinstimmen, dazu Round-Trip (Klasse L), Idempotenz, Determinismus, Protected-Content-Invarianten, Fail-Safe und Admissibilität. (ii) Die **Parität gegen Headroom** ist ein **informatives** (nicht blockierendes) Gate und läuft als **Vergleichsbericht**: Abweichungen werden protokolliert (Fixture-Gruppe, erwartete vs. tatsächliche Bytes, Anzahl abweichender Bytes), blockieren das Release aber **nicht**. Quelle: Issue #9, Kommentar 6774257774, Entscheidung 9.5; `docs/planning/draft-03-kompressionskern.md §10.1`.

**npm-Kanal und Namen.** Kanal: **GitHub Packages (npm-Registry)**, **privat** für den MVP; die öffentliche npm-Registry wird **erst** nach bewusster Freigabe benutzt. Namen: scoped `@mco/*` — `@mco/core`, `@mco/adapter-pi`, `@mco/benchmarks`, `@mco/config`. **`mco-adapter-omp` wird nicht veröffentlicht**, weil der OMP-Adapter als gebündeltes Artefakt ausgeliefert wird. Das **Recht zur Nutzung des Scopes `@mco` muss vor einer Veröffentlichung verifiziert werden**; die Prüfung ist als **externe Freigabe E8** in `docs/planning/external-approvals.md` geführt (Status: nicht erteilt). Quelle: Issue #9, Kommentar 6774257774, Entscheidung 9.6 und Abschnitt „Ergänzende Festlegungen"; `docs/planning/external-approvals.md`, Zeile **E8**.

**Provenance.** Sie ist **strukturell vorbereitet, aber kein MVP-Gate**: der Release-Workflow wird provenance-fähig gebaut (OIDC-Identität des CI-Runners, kein interner Token-Publish-Pfad); es gibt **kein** Gate, das an Provenance hängt, und **keine** Aussage „verifiziert" ohne Attestierung. Quelle: Issue #9, Kommentar 6774257774, Entscheidung 9.7.

**Bundler.** **`esbuild`** ist der bevorzugte Bundler für die gebündelte OMP-Extension. Die **konkrete Installation benötigt eine explizite Ausführungsfreigabe** — sie ist als **externe Freigabe E5** in `docs/planning/external-approvals.md` geführt (Status: nicht erteilt). Quelle: Issue #9, Kommentar 6774257774, Entscheidung 9.9 und Abschnitt „Ergänzende Festlegungen"; `docs/planning/external-approvals.md`, Zeile **E5**.

**Clean-Room bleibt bevorzugt.** Die eigenständige TypeScript-Implementierung ist die bevorzugte Strategie; auditierte Apache-2.0-Kopien bleiben punktuell möglich. **Lizenzpflichten für tatsächlich übernommene Komponenten bleiben erhalten.** **Eine eigenständige rechtliche Prüfung wird nicht durch die technische Entscheidung ersetzt** — die rechtliche Bestätigung der Lizenzinterpretation ist als **externe Freigabe E6** in `docs/planning/external-approvals.md` geführt (Status: nicht erteilt). Quelle: Issue #9, Kommentar 6774257774, Entscheidungen 9.1/9.2 und Abschnitt „Ergänzende Festlegungen"; `docs/planning/external-approvals.md`, Zeile **E6**.


---

## 12. Entscheidungsstand: geschlossen, ausstehend, provisorisch

### 12.1 Tracker-Tickets: geschlossen und ausstehend

**Geschlossen mit Resolution** — die zugehörigen Passagen dieser Spezifikation sind **entschieden**:

| Ticket | Titel | Resolution | Permalink |
| --- | --- | --- | --- |
| **#7** | Kostenmetrik und Erfolgsmessung unter Flatrate | Kommentar 6774256010 („Resolution — Frontier-Entscheidung"); Entscheidungen 7.1–7.7 = A, 7.8 = B | <https://github.com/mco-research/mco/issues/7#issuecomment-6774256010> |
| **#8** | Original-Store: Datenhaltung, Secret-Redaktion und Reversibilitätsvertrag | Kommentar 6774256682 („Resolution — Frontier-Entscheidung"); Entscheidungen 8.1–8.6 = A | <https://github.com/mco-research/mco/issues/8#issuecomment-6774256682> |
| **#9** | Lizenz-, Compliance- und Auslieferungspolitik | Kommentar 6774257774 („Resolution — Frontier-Entscheidung"); Entscheidungen 9.1–9.9 = A, 9.10 = B | <https://github.com/mco-research/mco/issues/9#issuecomment-6774257774> |
| **#10** | Benchmark- und Evaluationsdesign | Kommentar 6775308491 („Resolution — Frontier-Entscheidung"); Entscheidungen 10.1–10.5 = A, **10.6 = C (Eigenfestlegung)**, **10.7 = C (Eigenfestlegung)**, 10.8 = A, 10.8a = A (mit Präzisierung), 10.8b = A, 10.9 = A; X.1–X.7 bestätigt | <https://github.com/mco-research/mco/issues/10#issuecomment-6775308491> |
| **#11** | Live-Messlauf mit freigegebenem Zugang | Kommentar 6775317007 („Resolution — Live-Evidenz bewusst zurückgestellt"); geschlossen **ohne** Live-Nachweis | <https://github.com/mco-research/mco/issues/11#issuecomment-6775317007> |

Die Bestätigung **X.7** aus Issue #10, Kommentar 6775308491 — die Karte werde so lange geführt, wie #10 und #11 nicht geschlossen sind — galt **zum Zeitpunkt der #10-Entscheidung**. Sie ist durch den Abschluss überholt: Die Karte [„MCO: Entscheidungslandkarte MVP-Architektur"](https://github.com/mco-research/mco/issues/1) ist **geschlossen** (`state: closed`, `state_reason: completed`), nachdem die Frontier leer war. Beleg: Abschlusskommentar der Map, Kommentar 6775387091 (<https://github.com/mco-research/mco/issues/1#issuecomment-6775387091>).

**Ausstehend — keine offene Architekturfrage mehr, sondern zwei belegbare Zustände:**

| Gegenstand | Status | Was daraus folgt |
| --- | --- | --- |
| **Externe Freigaben E1–E8** | **nicht erteilt** — geführt in `docs/planning/external-approvals.md` | Abschnitt 12.2; blockiert je nach Freigabe den Build (**E5**), die `actual`-Aussage (**E1**, **E3**), den npm-Publish (**E6**, **E8**), die Windows-Release-Aussage (**E7**) und das Signing-Gate (**E4**) |
| **Live-Evidenz (L1–L8)** | **ausstehend, bewusst zurückgestellt** — kein Nachweis eines erfolgreichen Live-Tests | Abschnitt 10.15; Ausführungsgrundlage ist `docs/planning/live-test-checklist.md`, sobald **E1** und **E3** erteilt sind |

**Kein Ticket ist mehr offen.** Was verbleibt, ist **fehlende Evidenz** (Live) und **fehlende Freigabe** (extern) — beides **keine** offenen Architekturentscheidungen.


### 12.2 Externe Freigabeabhängigkeiten

Externe Freigaben sind **nicht** durch weitere Recherche lösbar, sondern durch den Menschen zu erteilen. Sie werden ausschließlich in `docs/planning/external-approvals.md` geführt; **fehlt eine Freigabe dort, gilt sie als nicht erteilt**. Die folgenden Abhängigkeiten blockieren die jeweiligen Teile dieser Spezifikation:

| ID | Abhängigkeit | Was in dieser Spezifikation blockiert wird | Quelle |
| --- | --- | --- | --- |
| **E1** | Zugang zu tatsächlichen Abo-Abrechnungsdaten (M1) | jede `actual`-Kosten-Zahl und damit die Verifikation von H-15 (Abschnitt 10.1b, 10.11); ohne E1 bleibt H-15 **unverifiziert** | `docs/planning/external-approvals.md`, Zeile **E1** |
| **E3** | Kostenpflichtige API-Aufrufe gegen Gateway oder Provider | jede Live-Aussage (Cache-Treffer bei mutiertem Output L1, echte Kosten L2/L6, Anthropic-Wire L3/L4, Modellqualität L5) und die Belegwege (a)/(b) von H-15 | `docs/planning/external-approvals.md`, Zeile **E3** |
| **E4** | Signing-Ausgaben | Kein Release-Gate für Signing; MCO bleibt im MVP **nicht signiert und nicht notarisiert** (Abschnitt 11.8) | `docs/planning/external-approvals.md`, Zeile **E4** |
| **E5** | Installation zusätzlicher Abhängigkeiten (`typescript`, **`esbuild`**, optional `better-sqlite3`) | der Build der gebündelten OMP-Extension (Abschnitt 4.3, 11.10); der Kern bleibt mit TypeScript und `node:test` allein baubar | `docs/planning/external-approvals.md`, Zeile **E5** |
| **E6** | Rechtliche Bestätigung der Lizenzinterpretation | die Veröffentlichung unter `@mco/*`; die `LICENSE-Headroom` wird unverändert weitergegeben und der kanonische Apache-2.0-Text daneben gestellt (Abschnitt 11.10) | `docs/planning/external-approvals.md`, Zeile **E6** |
| **E7** | Benennung des Windows-Testverantwortlichen und seines Stellvertreters | die Aussage „Windows 10/11 unterstützt" bei einem Release; Format, Umfang, Rhythmus und Ort der Matrix sind entschieden (Abschnitt 11.5) | `docs/planning/external-approvals.md`, Zeile **E7** |
| **E8** | Verifikation des Rechts zur Nutzung des npm-Scopes `@mco` | jede Veröffentlichung der npm-Pakete (Abschnitt 11.10) | `docs/planning/external-approvals.md`, Zeile **E8** |
| **E2** | Einwilligung zur Gateway-Aufzeichnung (`REQUEST_RECORDING_*`) | die Route-/Fallback-Auswertung aus der Gateway-Historie; ohne E2 erfolgt sie nur über die `X-Manifest-*`-Header pro Response ohne persistierte Zuordnung | `docs/planning/external-approvals.md`, Zeile **E2** |

**Keine dieser Freigaben ist erteilt.** Insbesondere gilt: **E5** blockiert den Build der OMP-Extension, **E7** blockiert die Release-Aussage zur Windows-Client-Unterstützung, und **E1/E3** blockieren jede `actual`-Aussage. Quelle: `docs/planning/external-approvals.md`, Abschnitt „Abhängigkeiten" und „Voraussetzung für welchen Meilenstein".

### 12.3 Passagenübersicht: entschieden und ausstehend

Die Frontier-Entscheidungen der Issues #7, #8, #9 und #10 haben die zuvor als provisorisch markierten Passagen **entschieden**. Nach dieser Runde gilt die folgende Zuordnung; sie ist **lückenlos** — jeder Unterabschnitt dieser Spezifikation steht genau einmal, in genau einer der beiden Listen.

**Liste A — entschieden** (kein offener Rest; die Festlegung ist getragen vom jeweiligen Resolution-Kommentar):

1 (1.1–1.4), 2 (2.1–2.3), 3 (3.1 — mit Ausnahme des in 3.1 ausdrücklich als „offen" markierten Berichtsformats), 4.1, 4.2, 4.3, 4.4, 4.5, 5.1–5.2, 5.3, 5.4–5.7, 5.8, 5.9–5.10, 6.1–6.5, 6.6, 6.7–6.8, 7.1–7.2, 7.3, 7.4–7.5, 7.6, 7.7, 8.1, 8.2–8.5, 9.1–9.3, 9.4, 9.5, 10.1–10.1b, 10.2, 10.3–10.4, 10.5–10.15, 11.1–11.10, 12.1, 12.2, 12.3, 13, 14.1, 14.2, 14.3

**Hinweis zu 11.5:** Der Abschnitt 11.5 ist **entschieden** (Format, Umfang, Rhythmus und Ort der manuellen Windows-Client-Matrix). Offen ist ausschließlich die **Benennung** des Prüfers und seines Stellvertreters — eine **externe Freigabe** (E7), kein Architekturentscheid. Er steht deshalb in Liste A; E7 ist in Liste B als Gegenstand geführt.

**Hinweis zu 10.10:** Der Abschnitt 10.10 ist jetzt **entschieden** — die Falsifikationsbedingung (F1–F4) steht in Abschnitt 10.8.4 und die Zielpriorität in Abschnitt 10.8.5. Beide waren zuvor als offen geführt und sind durch Issue #10, Kommentar 6775308491, Entscheidungen 10.8a und 10.8b entschieden.

Getragen von: Issue #2, Kommentar 6771226771 (D1–D6) · Issue #3, Kommentar 6772053398 · Issue #4, Kommentar 6772054599 · Issue #5, Kommentar 6772055601 · Issue #6, Kommentar 6772056341 · **Issue #7, Kommentar 6774256010** (3.1, 10.1a, 10.1b, 10.3, 10.4, 10.9, 10.10, 10.11, 10.12, 10.13) · **Issue #8, Kommentar 6774256682** (3.1, 5.3, 5.8, 6.6, 7.3, 7.6, 8.1, 9.4) · **Issue #9, Kommentar 6774257774** (11.5, 11.8, 11.10, 14.2) · **Issue #10, Kommentar 6775308491** (10.5–10.8, 10.8a–10.8b, 10.14, 10.15) · **Issue #11, Kommentar 6775317007** (10.15).

**Liste B — ausstehend** (kein offener Rest an Architektur; benannt ist der fehlende Beleg oder die fehlende Freigabe):

| Gegenstand | Status | Träger |
| --- | --- | --- |
| **Externe Freigaben E1–E8** | **nicht erteilt** | `docs/planning/external-approvals.md`; in der Spec geführt in Abschnitt 12.2, wirkend in 4.3 (E5), 11.5 (E7), 11.8 (E4), 11.10 (E5, E6, E8), 10.15 (E1, E3) |
| **Live-Evidenz L1–L8** | **ausstehend, bewusst zurückgestellt** | Abschnitt 10.15; `docs/planning/live-test-checklist.md`; Issue #11, Kommentar 6775317007 |
| **Redigierungs-Heuristik im Detail** | **offen** (Musterliste, Grenzwerte, verschachtelte Formate) | Abschnitte 5.8 und 6.6; Umsetzung folgt über `/to-tickets`, Qualitätsmaßstab über Q1 in Abschnitt 10.5.4 |
| **Form und Ort der Berichterstattung** | **offen** (Ausgabeformat, Belegtyp-Nennung je Meldung) | Abschnitt 3.1; Issue #1, Body, Abschnitt „Not yet specified"; Issue #10, Kommentar 6775308491, Entscheidung 10.5 (Folge) |

**Liste B enthält keinen Abschnitt mehr, der als Abschnittsnummer geführt werden müsste** — alle 10.5–10.8 und 11.5 sind inhaltlich entschieden. Die vier genannten Gegenstände sind **Restpunkte innerhalb bereits entschiedener Abschnitte** bzw. **fehlende Evidenz/Freigabe**; sie machen keinen Abschnitt wieder provisorisch.


---

## 13. Nicht-funktionale Anforderungen

Diese Invarianten sind aus der Qualitätsinvariantenliste der verbindlichen menschlichen Entscheidungen abgeleitet. Quelle: Issue #2, Kommentar 6771226771, Abschnitt „Qualitätsinvarianten"; wiederholt in `docs/planning/decision-intake.md § Qualitätsinvarianten`.

| ID | Invariante | Wie sie geprüft wird | Quelle |
| --- | --- | --- | --- |
| **NF-1** | **Call-IDs und Beziehungen bleiben erhalten.** `tool_call.id == tool_msg.tool_call_id`; Reihenfolge und Paarung `assistant(tool_calls) → tool(...)` bleiben identisch. | Contract-Assertions **C1**, **C2**; Invarianten I1, I2 | `docs/research/06-agent-hook-contracts.md §5.1`, `§5.2` |
| **NF-2** | **Kritische Fehlerinformationen bleiben erhalten.** `isError` und `details` werden nicht stillschweigend verfälscht; `isError` bleibt unverändert, außer MCO hebt es bewusst an; kein Fehler-Indikator darf durch Elision verschwinden. | Invarianten I4, I5; Protected-Content-Gate; Contract-Assertion **C5** | `docs/research/06-agent-hook-contracts.md §5.1`; `docs/planning/draft-03-kompressionskern.md §7.3` |
| **NF-3** | **Vollständiger Bypass ist jederzeit möglich.** Ein Hook ohne Rückgabe erzeugt einen Request, der byte-identisch zum Request ohne MCO ist. | Contract-Assertion **C8** | `docs/research/06-agent-hook-contracts.md §4.2`, `§5.2` |
| **NF-4** | **Sicherer Original-Fallback.** Jeder interne Fehler führt zum unveränderten Original; kein komprimiertes Ergebnis ohne persistiertes Original; Round-Trip-Verifikation bei Klasse L. | Fail-Safe-Gate; Reihenfolge Original-vor-Kompression; Invariante I8 | `docs/planning/draft-03-kompressionskern.md §6.2`, `§6.4`, `§8` |
| **NF-5** | **Keine Offenlegung von Secrets.** Auch der komprimierte Text, die Log-Previews und die Anzeige des Originals enthalten keine Secret-Werte. | Contract-Assertions **C6** (Wire) und **C5** (Session, OMP `details.trace`); Protected-Content-Gate | `docs/research/06-agent-hook-contracts.md §4.3`, `§5.2`; `docs/planning/draft-03-kompressionskern.md §7.6` |
| **NF-6** | **Reproduzierbare Benchmarks.** Jeder Lauf protokolliert Commit, Policy-Version, Compressor-Version, Fixture-Hash, Node-Version, Plattform, Ergebnis-Hash; `artifacts/<run_id>/` enthält `manifest.json`, `checksums.txt`, `env.json` und die unveränderten Wire-Bytes. | Artefakt-Satz; `wire/` enthält unveränderte Bytes | `docs/planning/draft-05-laufzeit-storage-ci.md §6.6`; `docs/research/05-cost-measurement.md §5.3` |
| **NF-7** | **Keine Einsparung ohne Beleg.** Token-Einsparung ist keine Kosteneinsparung; Kostenklassen werden getrennt ausgewiesen; Deltas nur innerhalb einer Klasse und einer Preisquellenversion. | Kostenklassen-Regel R1–R4; Aggregation; Liste der unzulässigen Aussagen | `docs/research/05-cost-measurement.md §4.2`, `§4.4`, `§7`; Issue #2, Kommentar 6771226771 (D4) |
| **NF-8** | **Keine unbestätigte plattformspezifische Abhängigkeit.** Kein Compiler auf dem Endgerät; keine ML-Dependency im Kern; kein WSL/Docker/VM; keine Wildcard-Binds; kein POSIX-Shell-Zwang; kein `SIGTERM`-Shutdown; keine Datenbank in einem synchronisierten Ordner. | OS-spezifische Smoke-Tests; Release-Gate; CI-Matrix | `docs/research/04-cross-platform.md §7`, `§8`; `docs/planning/draft-05-laufzeit-storage-ci.md §4.5`, `§8` |
| **NF-9** | **Determinismus.** Gleicher Input ⇒ gleiche Bytes. Gleicher Input ⇒ identische Präfixfolge ⇒ der Prompt-Cache-Präfix bleibt matchbar. | Determinismus-Gate (100 Läufe ⇒ identische Bytes); Idempotenz-Gate | `docs/planning/draft-03-kompressionskern.md §9.1`, `§10.3`; `docs/research/03-integration-surfaces.md §6.3` |
| **NF-10** | **Keine Provider-, Agent- oder Routing-Semantik im Kern.** Der Kern enthält kein OMP-, Pi-, Manifest- oder Provider-Wissen. | Architekturregel; Abhängigkeitsrichtung | `docs/planning/draft-03-kompressionskern.md §9.2`; Issue #2, Kommentar 6771226771 (D1) |
| **NF-11** | **Original ist vor Kompression persistiert.** Ohne bestätigten Write kein komprimiertes Ergebnis. | Reihenfolge der Operationen; Fail-Safe-Gate | `docs/planning/draft-03-kompressionskern.md §6.4`; Issue #3, Kommentar 6772053398 |
| **NF-12** | **Kein unredigierter Secret-Speicher.** Der Original-Store persistiert **redigiert, niemals unredigiert**; die Redigierung geschieht **vor** dem Write und ist **einmal und irreversibel**. Der Restore liefert den **redigierten** Inhalt; eine Wiederherstellung entfernter Secret-Werte wird **nicht** versprochen. | Store-Contract; Protected-Content-Gate; verschärfte Assertion **C5** („Secret weder in `toolResult.content` noch in `toolResult.details` (OMP) nach der Mutation") | Issue #8, Kommentar 6774256682, Entscheidung 8.2 und Abschnitt „Ergänzende Festlegungen"; `docs/research/06-agent-hook-contracts.md §5.2` |
| **NF-13** | **Keine Rekonstruktion bei Verlust.** Bei Verlust des Originals (L1–L4, Abschnitt 5.3) entsteht **kein** Ersatz-Original aus der komprimierten Fassung; der Adapter fällt auf das Original zurück oder liefert einen **expliziten Fehlertext** — **nicht** eine stille Leere und **nicht** einen geratenen Inhalt. Der Eintrag wird als `lost` markiert und über den Zähler `originals_lost` messbar. | OriginalStore-Contract (Verhalten bei fehlendem Key); Adapter-Contract-Assertion **C11** | Issue #8, Kommentar 6774256682, Entscheidung 8.6 |
| **NF-14** | **Kritische Änderungen an Tool-Ergebnissen werden bei fehlender Sicherheitsgarantie abgelehnt.** `details` wird **nicht** verworfen, sondern redigiert gekürzt, und die Verkürzung muss als solche erkennbar bleiben; `isError` und Fehler-Informationen werden nicht stillschweigend verfälscht. | Protected-Content-Gate; Contract-Assertions **C5**, **C6** | Issue #8, Kommentar 6774256682, Abschnitt „Ergänzende Festlegungen"; Issue #2, Kommentar 6771226771, Qualitätsinvarianten |
| **NF-15** | **Tokenverbrauch ist die maßgebliche Effizienzmetrik; Latenz ist sekundär; die Cache-Trefferquote ist keine Metrik.** Jede Meldung nennt ihren Belegtyp (`estimated` / `calculated` / `actual` / `unverifiable_flat_rate`) und die zugehörige Belegpflicht. | Kostenklassen-Regel R1–R4; Belegpflicht-Matrix M1–M7 (Abschnitt 10.11); die drei zulässigen positiven Formulierungen (Abschnitt 10.9) | Issue #7, Kommentar 6774256010, Entscheidungen 7.1 und 7.6 |
| **NF-16** | **Getrennte Fehlerklassen.** Ungültiger Messlauf (Klasse 1), gültiger Messlauf mit fehlgeschlagener Produktqualität (Klasse 2) und sicherheitskritischer Fehler (Klasse 3) werden strikt getrennt geführt. Die 20-%-Grenze gilt **nur** für Klasse 1; Klasse 3 bricht sofort ab, unabhängig von der Anzahl. | Testfälle **TC-F1 … TC-F8** (Abschnitt 10.14.2); Gültigkeitsprüfer | Issue #10, Kommentar 6775308491, Entscheidung 10.7 |
| **NF-17** | **Produktfehler bleiben in der Qualitätsauswertung.** Secret-Leaks im Session-Store, nicht wiederherstellbare Originale und fehlerhafte Round-Trips gelten als **Produktfehler** (Klasse 2) und dürfen **nicht** durch Ausschluss aus der Messung unsichtbar werden. | Q1/Q2-Gates (Abschnitt 10.5.4); Testfälle **TC-F4**, **TC-F5**, **TC-F6** | Issue #10, Kommentar 6775308491, Entscheidung 10.7 |
| **NF-18** | **Prefix-Hash-Protokollierung der fünf Größen.** Je Lauf werden getrennt protokolliert: gemeinsamer Ausgangspräfix-Hash, Transformationsgrenze, resultierende Prefix-Hashes, Tokenzahlen vor/nach, beobachtbare Cache-Informationen. Unbeabsichtigte Abweichungen im **geschützten** Präfix machen den Lauf ungültig; beabsichtigte Änderungen **nach** der Transformationsgrenze nicht. | Testfälle **TC-P1 … TC-P4** (Abschnitt 10.14.1); `requests.jsonl`, `usage.csv` | Issue #10, Kommentar 6775308491, Entscheidung 10.6 |
| **NF-19** | **Cache-bereinigte Tokenmetrik nur bei reproduzierbarer Berechnung.** Sie darf nur ausgewiesen werden, wenn die Berechnung anhand der verfügbaren Daten reproduzierbar möglich ist; sonst wird sie als **Offline-Schätzung gekennzeichnet**. Rohe Summe und Cache-Trefferquote erscheinen getrennt und diagnostisch. | Testfall **TC-P5** (Abschnitt 10.14.1); `cost.jsonl` | Issue #10, Kommentar 6775308491, Entscheidung 10.6 |
| **NF-20** | **Verlustfreiheit wird gegen den persistierten (redigierten) Inhalt geprüft.** Der Rohinhalt ist **kein** gültiger Maßstab; ein Secret-Fixture ist Pflichtbestandteil des Benchmark-Satzes. | Q1- und Q2-Gate; Testfall **TC-F6** | Issue #10, Kommentar 6775308491, Entscheidung 10.9; Issue #8, Kommentar 6774256682, Entscheidungen 8.2 und 8.4 |

---

## 14. Quellenverzeichnis

### 14.1 Anforderungsblöcke und ihre Quellen

| Block | Inhalt | Quelle |
| --- | --- | --- |
| §1 | Zweck, Geltungsbereich, Nicht-Ziele | Issue #2, Kommentar 6771226771 (D1, D2, D3, D6, Erlaubnisgrenzen); Issue #3, Kommentar 6772053398; Issue #5, Kommentar 6772055601; Issue #1, Body, Abschnitt „Out of scope" |
| §2 | Systemgrenze, Datenfluss, kein Routing/Fallback, Bypass | Issue #2, Kommentar 6771226771 (D1); `docs/research/06-agent-hook-contracts.md §4.2`; `docs/research/03-integration-surfaces.md §1.1`, `§9` |
| §3 | Begriffe und Domänenmodell | Issue #3, Kommentar 6772053398; Issue #4, Kommentar 6772054599; Issue #5, Kommentar 6772055601; **Issue #7, Kommentar 6774256010** (Maßgebliche Metrik); **Issue #8, Kommentar 6774256682** (Retrieval-Pfad, TTL, Verlustbedingung); `docs/research/05-cost-measurement.md §4.1`, `§5.2`; `docs/research/06-agent-hook-contracts.md §2`, `§5.2` |
| §4 | Module und Abhängigkeitsrichtung; OMP gebündelt, Pi Extension-Discovery | Issue #2, Kommentar 6771226771 (D3, D6); Issue #5, Kommentar 6772055601, Abschnitte „Runtime und Modulformat", „Distribution"; `docs/planning/draft-05-laufzeit-storage-ci.md §3`, `§6` |
| §5 | Kernvertrag, Reversibilitätsklassen, Round-Trip, Original-vor-Kompression, Fail-open, OriginalStore | Issue #3, Kommentar 6772053398; Issue #5, Kommentar 6772055601, Abschnitt „Storage"; **Issue #8, Kommentar 6774256682** (Entscheidungen 8.1, 8.2, 8.3, 8.4, 8.6); `docs/planning/draft-03-kompressionskern.md §6`, `§8`, `§9`, `§10`; `docs/research/02-headroom-fermat.md §3.4`, `§3.5` |
| §6 | Protected-Content-Regeln | Issue #3, Kommentar 6772053398, Abschnitt „Protected-Content-Regeln"; **Issue #8, Kommentar 6774256682** (Entscheidung 8.2 — `details.trace`-Absicherung, Ablehnung kritischer Änderungen); `docs/planning/draft-03-kompressionskern.md §7`; `docs/research/03-integration-surfaces.md §3.1`, `§3.3`, `§6.3` |
| §7 | Adapterverträge, Asymmetrien, Contract-Assertions C1–C9 | Issue #2, Kommentar 6772052835; Issue #6, Kommentar 6772056341; **Issue #8, Kommentar 6774256682** (Entscheidungen 8.3, 8.5 — Einweg-Verweis V1, Retrieval-Pfad); `docs/research/06-agent-hook-contracts.md §2`, `§3`, `§4`, `§5`, `§6`; `docs/research/07-pi-lauffaehigkeit.md §3`, `§4` |
| §8 | Betriebsmodi, Bypass-Byte-Identität, unangetastete Elemente | Issue #2, Kommentar 6771226771 (D2); Issue #2, Kommentar 6772052835, Regel 2; **Issue #8, Kommentar 6774256682** (Entscheidung 8.1 — Analyse-Modus persistiert nichts); `docs/research/06-agent-hook-contracts.md §2.1`, `§4.2`; `docs/research/03-integration-surfaces.md §3.1`, `§3.3`, `§6.3` |
| §9 | Konfiguration (JSONC, Ablage, Präfix, Priorität) | Issue #5, Kommentar 6772055601, Abschnitt „Konfiguration"; **Issue #8, Kommentar 6774256682** (Entscheidungen 8.1, 8.4 — `ttlSeconds`, `allowedReversibility`); `docs/planning/draft-05-laufzeit-storage-ci.md §5`, `§4.4`; `docs/research/04-cross-platform.md §4.3` |
| §10 | Messung, Kostenklassen, Aggregation, Benchmark-Design, Prefix-Hash, Fehlerklassifikation, Regressionstestfälle, ausstehende Live-Evidenz | Issue #2, Kommentar 6771226771 (D4); Issue #4, Kommentar 6772054599; **Issue #7, Kommentar 6774256010** (Entscheidungen 7.1–7.7 — Metrik, H-15, Belegpflicht-Matrix, Route-Pinning, Abbruch, Formulierungen); **Issue #10, Kommentar 6775308491** (Entscheidungen 10.1–10.9 inkl. der beiden Eigenfestlegungen 10.6 und 10.7); **Issue #11, Kommentar 6775317007** (Live-Evidenz ausstehend); `docs/research/05-cost-measurement.md §4`, `§5`, `§6`, `§7`; `docs/planning/benchmark-proposal.md`; `docs/planning/live-test-checklist.md` |
| §11 | Plattformen, CI-Matrix, Gates, bekannte Lücken, Signing, Compliance- und Auslieferungspolitik | Issue #2, Kommentar 6771226771 (D3); Issue #5, Kommentar 6772055601, Abschnitte „CI-Gate", „Signing und Notarisation"; **Issue #9, Kommentar 6774257774** (Entscheidungen 9.1–9.10); `docs/research/04-cross-platform.md §1`, `§2`, `§3`, `§5`, `§8`; `docs/planning/draft-05-laufzeit-storage-ci.md §4.5`, `§7`, `§8`, `§9`, `§10`; `docs/planning/external-approvals.md` |
| §12 | Entscheidungsstand (geschlossen/ausstehend), externe Freigabeabhängigkeiten, Passagenübersicht | Issue #7, Kommentar 6774256010; Issue #8, Kommentar 6774256682; Issue #9, Kommentar 6774257774 (Resolutionen, geschlossen); Issue #10, Kommentar 6775308491; Issue #11, Kommentar 6775317007; Issue #1, Kommentar 6775387091 (Map-Abschluss); `docs/planning/external-approvals.md`; `docs/planning/draft-03-kompressionskern.md §12`; `docs/planning/draft-05-laufzeit-storage-ci.md §11` |
| §13 | Nicht-funktionale Anforderungen | Issue #2, Kommentar 6771226771, Abschnitt „Qualitätsinvarianten"; `docs/planning/decision-intake.md § Qualitätsinvarianten`; **Issue #7, Kommentar 6774256010** (NF-15); **Issue #8, Kommentar 6774256682** (NF-12, NF-13, NF-14); **Issue #10, Kommentar 6775308491** (NF-16 bis NF-20); `docs/research/06-agent-hook-contracts.md §5.1`, `§5.2`; `docs/research/05-cost-measurement.md §4.2`, `§4.4`, `§7` |
| §14 | Quellenverzeichnis | — |

### 14.2 Getrackte Upstream-Referenz (nur Referenz, keine Abhängigkeit)

| Feld | Wert |
| --- | --- |
| Projekt | `headroomlabs-ai/headroom` (kanonisches Upstream; früher `chopratejas/headroom`) |
| Inspizierter Commit | `318e8e080848061dadb92d22c6accc6161c9063e` |
| Commit-Datum | 2026-11-10 21:19:38 +0700 |
| Release-Tag | `v0.44.0` → Commit `b21479e0fa84` (Tag-Commit ≠ HEAD) |
| Version im Baum | `0.44.0` |
| Lizenz | Apache-2.0 (`pyproject.toml:12`, `Cargo.toml:25`, `sdk/typescript/package.json:138`) |
| Rust-Crate | `crates/headroom-core`, Version `0.1.0`, **nicht** auf crates.io |
| Verwendung durch MCO | **Referenz-Spezifikation und Fixture-Quelle. Keine Runtime-Abhängigkeit.** |
| Regel | Snapshot **einmalig** gepinnt, **kein** automatisches Upstream-Tracking; ein Upgrade ist ein bewusster, dokumentierter Vorgang mit erneutem Byte-Paritätslauf |

Quelle: Issue #3, Kommentar 6772053398, Abschnitt „Getrackter Upstream-Snapshot"; `docs/planning/draft-03-kompressionskern.md §11.3`; `docs/research/02-headroom-fermat.md §2.2`.

### 14.3 Weitere Quellen dieses Dokuments

| Quelle | Art | Verwendung in dieser Spezifikation |
| --- | --- | --- |
| `docs/research/01-environment.md` | Primärbefunde mit `[MEASURED]`/`[INFERENZ]`-Tags | Agenten- und Gateway-Realität, Versionen, Toolchain |
| `docs/research/02-headroom-fermat.md` | Quellenanalyse | Upstream-Snapshot, Lizenzlage, Determinismus- und Store-Muster als Spezifikation |
| `docs/research/03-integration-surfaces.md` | Gemessene Hook-, Cache- und Protokollfakten | Cache-Spine, Hook-Semantik, Prefix-Byte-Identität |
| `docs/research/04-cross-platform.md` | Verifizierte Plattform-, Node- und CI-Fakten | Zielmatrix, Runtime-Floors, Storage-Fallen, Signing |
| `docs/research/05-cost-measurement.md` | Kostenklassen, Harness-Entwurf, Belegpflichten | Abschnitt 10 vollständig |
| `docs/research/06-agent-hook-contracts.md` | Offline verifizierte Hook-Verträge | Abschnitt 7 vollständig |
| `docs/research/07-pi-lauffaehigkeit.md` | Pi-Offline-Nachweis, Live-Abgrenzung | Abschnitt 7, 8, 11 |
| `docs/planning/decision-intake.md` | Lokaler Intake-Record | Kanonik der D1–D6, Erlaubnisgrenzen, Qualitätsinvarianten |
| `docs/planning/draft-03-kompressionskern.md` | Entwurf (Draft) | Kernvertrag, Protected Content, Fail-Safe, Test-Gates, offene Punkte O1–O6, L1–L3, P1–P2 |
| `docs/planning/draft-05-laufzeit-storage-ci.md` | Entwurf (Draft) | Runtime, Storage, Konfiguration, Distribution, CI, offene Punkte N1–N12 |
| Issue #1, Body, Abschnitt „Not yet specified" | Tracker | Abgrenzung der offenen Bereiche in Abschnitt 3.1 |
| `docs/planning/frontier-proposals.md` | Entscheidungsvorschlag (keine Festlegung) | Herkunft der in den Resolution-Kommentaren bestätigten Optionen; Herkunft der als offen gebliebenen Punkte (Abschnitt 3.1, 5.8, 6.6) |
| `docs/planning/external-approvals.md` | Führung der externen Freigabeabhängigkeiten E1–E8 | Abschnitt 12.2 (Externe Freigabeabhängigkeiten); E5 (Build), E7 (vor dem ersten Release), E1/E3 (vor jeder `actual`-Aussage) |
| Issue #7, Kommentar 6774256010 | Resolution — Frontier-Entscheidung (geschlossen) | Abschnitt 3.1, 10.1a, 10.1b, 10.9, 10.10, 10.11, 10.12, 10.13, 12.1, 12.3, 13 (NF-15) |
| Issue #8, Kommentar 6774256682 | Resolution — Frontier-Entscheidung (geschlossen) | Abschnitt 3.1, 5.3, 5.8, 6.6, 7.3, 7.6, 8.1, 9.4, 12.1, 12.3, 13 (NF-12, NF-13, NF-14) |
| Issue #9, Kommentar 6774257774 | Resolution — Frontier-Entscheidung (geschlossen) | Abschnitt 11.5, 11.8, 11.10, 12.1, 12.3 |
| Issue #10, Kommentar 6775308491 | Resolution — Frontier-Entscheidung (geschlossen) | Abschnitt 10.5–10.8, 10.8a/10.8b (in 10.8.4/10.8.5), 10.14, 10.15, 12.1, 12.3, 13 (NF-16 bis NF-20) |
| Issue #11, Kommentar 6775317007 | Resolution — „Live-Evidenz bewusst zurückgestellt" (geschlossen) | Abschnitt 10.15, 12.1, 12.3 |
| Issue #1, Kommentar 6775387091 | Abschlusskommentar der Entscheidungslandkarte (Karte geschlossen nach leerer Frontier) | Abschnitt 12.1 (Map-Status) |
| `docs/planning/benchmark-proposal.md` | Entscheidungsvorschlag (keine Festlegung) | Herleitung der #10-Entscheidungen; die Festlegungen stehen im Resolution-Kommentar 6775308491 |
| `docs/planning/live-test-checklist.md` | Vorbereitete, später ausführbare Prozedur (**keine** Live-Aussage) | Abschnitt 10.15; Fehlerklassifikation in 10.7 |

**Hinweis zum Status der Entwurfsdokumente:** `docs/planning/draft-03-kompressionskern.md` und `docs/planning/draft-05-laufzeit-storage-ci.md` sind Entwürfe zur menschlichen Bestätigung, aber ihre Inhalte wurden durch die Resolution-Kommentare der Issues #3 und #5 **entschieden** und sind hier entsprechend als Festlegung zitiert. Die Frontier-Entscheidungen der Issues #7, #8, #9 und #10 haben die zuvor als offen geführten Punkte dieser Entwürfe entschieden. **Es ist kein Tracker-Ticket mehr offen.** Was in Abschnitt 12 verbleibt, sind die **nicht erteilten externen Freigaben E1–E8** (`docs/planning/external-approvals.md`) und die **ausstehende Live-Evidenz** (Abschnitt 10.15, `docs/planning/live-test-checklist.md`) — beides **keine** offenen Architekturentscheidungen.