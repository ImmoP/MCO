# Context Mode 2.2.2 unter OMP 19.1.1 auf Windows

## Urteil

**PASS mit Einsatzgrenzen.** Context Mode ist nativ als OMP-In-Prozess-Erweiterung lauffähig und löste alle drei lokalen Aufgaben korrekt. Für bekannte, präzise Suchbegriffe waren native Skripte bzw. `grep` jedoch kleiner, schneller und lieferten wesentlich weniger irrelevante Bytes. Praktischer Nutzen entsteht vor allem, wenn große Ausgaben bereits in einer Agentensitzung anfallen, später mehrfach und mit wechselnden Suchfragen abgefragt werden oder nur ausgewählte Ergebnisse in den Modellkontext gelangen sollen.

Nicht als Ersatz für native Werkzeuge empfehlen, wenn eine deterministische Einmalabfrage mit bekanntem Muster genügt.

## Identität und Installation

| Eigenschaft | Verifiziert |
|---|---|
| Repository | `mksglu/context-mode` |
| npm-Paket / CLI | `context-mode` / `context-mode` |
| veröffentlichte Version | `2.2.2` |
| npm-Tarball | `context-mode-2.2.2.tgz`; SHA-512 stimmt mit Registry-Integrity `sha512-KzKf…OXFw==` überein |
| Lizenz | Elastic-2.0 |
| Node-Anforderung | `>=24.15.0`; Testsystem `24.18.0` |
| OMP-Manifest | `omp.extensions = ["./omp/index.js"]` |
| Windows-Voraussetzungen | Git Bash 5.3 und `node:sqlite` 3.53.1 mit FTS5 vorhanden |

Vor Installation waren 3,6 GiB frei. Installation ausschließlich unter `.runtime/context-mode-eval/install` mittels `npm install --ignore-scripts --save=false context-mode@2.2.2`; keine globale Konfiguration, kein Setup-Skript. Installationsgröße: 6.740.699 B. Der entpackte npm-Tarball belegt 8.235.033 B.

Die dokumentierte OMP-Installation `omp plugin install context-mode` ist für diese Evaluation ungeeignet: `--scope project` wird bei direktem Paketnamen ignoriert. Die isolierte Erweiterung wurde deshalb explizit über OMPs `--extension=<lokaler Pfad>` geladen.

### Tatsächliche CLI

Top-Level-Kommandos der ausgelieferten CLI:

- `setup`
- `doctor`
- `upgrade`
- `server` (Alias `mcp`)
- `hook --agent <id>` sowie alter Hook-Aufruf `hook <platform> <event>`

`setup` bietet u. a. `--list`, `--dry-run`, `--remove`, `--repair`, `--print`, `--agents`, `--yes`, `--no-input`, `--json`, `--quiet`, `--verbose`, `--debug`, `--no-color`. `doctor` besitzt den Diagnose-Teil davon. `upgrade` führt laut echter Hilfe `npm i -g` aus und wurde nicht ausgeführt.

### Native OMP-Kompatibilität

Ein isolierter OMP-19.1.1-Lauf gegen einen lokalen Loopback-Provider endete mit Exit 0. Der Provider-Payload enthielt die neun Werkzeuge `ctx_execute`, `ctx_batch`, `ctx_index`, `ctx_search`, `ctx_resume`, `ctx_stats`, `ctx_doctor`, `ctx_upgrade`, `ctx_purge`; der Context-Mode-Instruktionsblock war im Systemprompt. Kein Live-Provider.

Der vollständige native OMP-Start dauerte 10,488 s; diese Zahl enthält OMP-Initialisierung und ist **kein** Tool-Latenzwert. Der erste isolierte OMP-Start legte zusätzlich 145,5 MB OMP-Native-Artefakte und 2,88 MB Bun-Cache an; diese sind Host-/Cache-Kosten, nicht npm-Paketgröße.

## Versuchsaufbau

Synthetische, lokal erzeugte Fixtures:

| Aufgabe | Eingabe | Soll |
|---|---:|---|
| Strukturierte Testausgabe | 511.912 B JSON; 6.000 Tests | Gesamtzahl, 5.997 PASS, 3 FAIL mit IDs/Meldungen, Summendauer |
| Mehrere Dateien | 492.321 B; 9 Markdown-Dateien | drei verteilte Fakten |
| Umfangreiche Logdatei | 2.337.355 B; 26.002 Zeilen | drei zusammengehörige Zeilen für zwei Request-IDs |

Context Mode lief im selben Node-Prozess über seinen tatsächlichen OMP-Einstieg und die registrierten Tool-Handler. Native Vergleichswege waren eine direkte JSON-Auswertung und exakte lokale Dateisuche. Zeiten sind Einzelmessungen, keine belastbaren Leistungsbenchmarks. RAM ist Peak-RSS des gemeinsamen Context-Mode-Hostprozesses bzw. frischer nativer Node-Prozesse; wegen unterschiedlicher Prozessgrenzen nur als Größenordnung interpretieren.

## Ergebnisse

| Aufgabe / Schritt | korrekt und vollständig | Rückgabe-Bytes | Laufzeit | Peak-RSS | Retrieval-Aufrufe |
|---|---|---:|---:|---:|---:|
| Context Mode: strukturierte Ausgabe (`ctx_execute`) | ja | 292 | 178,7 ms | 96,2 MB | 1 |
| Nativ: direkte JSON-Auswertung | ja | 291 | 5,2 ms im gemeinsamen Prozess | 97,5 MB gemeinsamer Prozess | 1 |
| Context Mode: 9 Dateien indexieren | ja | 99 | 134,1 ms | 98,6 MB | 1 |
| Context Mode: 3 Fragen suchen | ja | 4.321 | 18,4 ms | 99,0 MB | 1 |
| Nativ: 9 Dateien exakt durchsuchen | ja | 230 | 8,0 ms im gemeinsamen Prozess | 99,3 MB gemeinsamer Prozess | 1 |
| Context Mode: Log indexieren | ja | 100 | 276,1 ms | 104,8 MB | 1 |
| Context Mode: 2 Fragen suchen | ja | 5.154 | 57,2 ms | 115,5 MB | 1 |
| Nativ: Log nach 2 IDs filtern | ja | 308 | 10,1 ms im gemeinsamen Prozess | 122,0 MB gemeinsamer Prozess | 1 |

Frische native Node-Vergleichsprozesse zeigten etwa 38,7 MB Peak-RSS für JSON, 39,2 MB für die Dateisuche und 43,9 MB für die Logsuche. Deren gemessene Laufzeiten wurden durch eine absichtliche 150-ms-Messpause und Prozessstart dominiert und werden deshalb nicht als Tool-Laufzeit berichtet.

### Korrektheit

- Strukturierte Ausgabe: Werte und drei Fehlerdatensätze exakt gleich; Context Mode fügte nur einen abschließenden Zeilenumbruch hinzu.
- Mehrdateisuche: alle drei Soll-Fakten gefunden.
- Logsuche: alle acht geforderten Marker und alle drei Sollzeilen gefunden.
- Context Mode gab zusätzlich viele benachbarte Routinezeilen und einen `More:`-Zeiger aus. Korrekt, aber gegenüber exaktem `grep` weniger präzise und 16,7× so viele Rückgabe-Bytes beim Log (5.154 B statt 308 B).

### Kontext- und Speicher-Overhead

| Overhead | gemessen |
|---|---:|
| 9 Context-Mode-Toolschemas im direkten OMP-Handler | 7.401 B |
| nativer OMP-Provider-Payload, 9 Context-Mode-Tools plus OMP `report_issue` | 7.895 B |
| Context-Mode-Instruktionen allein | 509 B |
| durch Extension angehängter Start-Prompt im Handler-Test | 592 B |
| gesamter System-/Developer-Prompt im nativen OMP-Probelauf | 7.482 B; enthält auch OMP-Basisinstruktionen und ist daher keine reine Context-Mode-Kostenmessung |
| Context-Mode-Datenbank nach allen drei Aufgaben | 9.502.720 B Hauptdatei; während des offenen Prozesses zusätzlich 5.240.672 B WAL und 32.768 B SHM |

Die zwei Retrieval-Fälle brauchten jeweils zwei Context-Mode-Aufrufe (`ctx_index`, danach ein gebündeltes `ctx_search`). Die native Einmalabfrage brauchte je einen Aufruf. Mehrere Suchfragen wurden in jeweils einem `ctx_search` gebündelt; keine Folgeabfrage war für Vollständigkeit nötig. Der ausgegebene `More:`-Zeiger wäre nur für zusätzliche Kontextzeilen nötig gewesen.

## Empfehlung

**Praktisch einsetzen für:**

- bereits entstehende, große Build-/Test-/Logausgaben, die sonst vollständig in den Modellkontext gingen;
- wiederholte oder später anders formulierte Abfragen derselben Daten;
- lokale, gebündelte Analyse über mehrere Quellen, wenn ein Agent die exakten Muster noch nicht kennt.

**Native OMP-Werkzeuge bevorzugen für:**

- bekannte IDs, exakte Regexe, deterministische Counts und einmalige JSON-Auswertungen;
- kleine oder gezielt begrenzte Dateibereiche;
- Aufgaben, bei denen minimale Rückgabe-Bytes und niedrige lokale Latenz wichtiger als spätere Wiederauffindbarkeit sind.

Kein Befund belegt eine Überlegenheit gegenüber MCO: MCO wurde auftragsgemäß weder verändert noch in diesem Lauf erneut vermessen. Marketingwerte des Projekts wurden nicht als Messwerte übernommen.

## Quellen und Artefakte

Primärquellen: [GitHub-Repository](https://github.com/mksglu/context-mode), [npm-Metadaten 2.2.2](https://registry.npmjs.org/context-mode/latest), ausgeliefertes `package.json`, `cli.mjs`, `omp/index.js` und `pi/index.js` aus dem verifizierten Tarball. Lokale Rohwerte: `.runtime/context-mode-eval/results.json` und `.runtime/context-mode-eval/omp-native-probe.json`.
