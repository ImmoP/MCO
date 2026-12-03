# Entscheidungs-Intake MCO — Stand 2026-11-10

Lokaler Intake-Record zum Tracker-Arbeitsstrom der Entscheidungslandkarte. **Kein Ticket-Schließung, keine Implementierung.** Dieses Dokument ist der Nachweis, was wann von wem entschieden und geschrieben wurde.

## Kanonische Quelle der menschlichen Entscheidungen

| Feld | Wert |
| - | - |
| Entscheidungspermalink | <https://github.com/mco-research/mco/issues/2#issuecomment-6771226771> |
| Träger-Issue | [#2 Integrationspunkt: OMP/Pi-Extension, lokaler Proxy oder Hybrid](https://github.com/mco-research/mco/issues/2) |
| Kommentar-ID | `issuecomment-6771226771` |
| Umfang | D1–D6, Qualitätsinvarianten, Erlaubnisgrenzen dieser Sitzung |
| Charakter | **Verbindliche menschliche Festlegungen** — keine Empfehlungen |
| Supersedes | alle widersprechenden Empfehlungen in Issue-Threads und in `docs/research/*.md` |

### Kurzfassung D1–D6

- **D1 Produktverhältnis/Routing:** MCO unabhängig, Manifest optional. Fluss `Agent → MCO-Extension → konfiguriertes Manifest → Provider`. Kein Routing, kein Provider-Fallback in MCO. Bypass verändert die konfigurierte Route nie; der bestehende Effort-Router bleibt in der Route und wird weder entfernt noch umgangen.
- **D2 Integrationspunkt:** native Extensions für OMP **und** Pi, primär `tool_result`. Kontext zunächst nur Analyse/Messung, keine aktive Mutation der gesamten Historie. HTTP-Proxy außerhalb des MVP. Schnittstellen gegen die installierten Versionen verifizieren.
- **D3 Agentenabdeckung/Plattformen:** OMP **und** Pi MVP-pflichtig; Reihenfolge gemeinsamer Kern → OMP-Referenz → Pi auf demselben Kern → gemeinsame Adapter-Contract-Tests. Windows 10/11 x64, Linux x64 (ARM64 später), macOS ARM64+x64, ohne WSL/Docker/VM. CI: `windows-latest`, `ubuntu-latest`, `macos-latest` plus ggf. explizites Intel-Mac-Ziel. Server-Runner ist kein Windows-Client-Nachweis.
- **D4 Kostenmessung:** Reihenfolge Provider-Rechnungen *(actual)* → Manifest-Kosten gegen Rechnungen abgeglichen *(actual)* → Provider-Usage + dokumentierte Preise *(calculated)* → lokale Token-Schätzungen *(estimated, supplemental)*. Getrennte Ausweisung. Flatrate-/Abo-Ersparnis ist keine echte Kostenersparnis. Modell, Route, Cache, Aufgaben kontrolliert und dokumentiert. Ziel ≥ 15 % **tatsächliche** Kostensenkung ohne nachgewiesene Qualitätsverschlechterung — Ziel, nicht beobachtetes Ergebnis.
- **D5 Erlaubte Arbeiten (#4, #6):** nur read-only Config-/Quellcode-Lektüre, installierte Schnittstellen, synthetische Offline-Messungen, isolierte Repo-Prototypen, Fixtures, Benchmark-Konzepte, Tracker-/Planungsdokumente. Nicht erlaubt: produktive Config-Änderungen, Installationen, bezahlte API-Aufrufe, vertrauliche externe Daten, Credential-Änderungen, Merge von Experimenten nach `main`, produktive Kompressionsaktivierung. **Kein Zugriffsantrag für Keys/SSH**; redigierte Exporte = künftige Option.
- **D6 Modulstruktur/Kern:** eigenständiger TypeScript-Kern: `mco-core` (Kompression, Policies, Original-Verwaltung), `mco-adapter-omp`, `mco-adapter-pi`, `mco-benchmarks`, `mco-config`. Headroom nur Referenz, Apache-2.0-Reuse auditiert möglich, **nicht verpflichtend**. Vorrang: deterministische kontrollierte Kompression + zuverlässige Originale. Python-/Modell-/semantische Kompression zurückgestellt.

### Qualitätsinvarianten

Erhalt von Call-IDs, Beziehungen und kritischer Fehlerinformationen · Vollständiger Bypass · sicherer Original-Fallback · keine Secret-Offenlegung · reproduzierbare Benchmarks · keine Einsparung ohne Beleg.

### Erlaubnisgrenzen dieser Sitzung

- **Erlaubt:** GitHub-Planungswrites (Issues, Kommentare, Zuweisungen, Sub-Issue- und Abhängigkeitskanten), lokale Recherche- und Planungsdokumente.
- **Verboten:** Änderungen an produktiver Konfiguration oder Credentials · Installation von Abhängigkeiten · Kontakt zu lokalem/entfernten Provider oder Gateway · bezahlte Anfragen · Nutzung von Keys · Übertragung vertraulicher Daten · Commit, Push, Merge · Bau von Produktionscode.

## Geänderte Issues

| Issue | Titel | Änderung | Permalink der Änderung |
| - | - | - | - |
| [#1](https://github.com/mco-research/mco/issues/1) | MCO: Entscheidungslandkarte MVP-Architektur | Body neu: Verweis auf D1–D6, Evidenzbasis als committet markiert, veraltete Faktualabsoluten entfernt, Pi-Optionalitäts-Nebel und zwingende Manifest-Abhängigkeit entfernt, Not-yet-specified-Liste präzisiert, Proxy/Python-Kompression als Out of scope | <https://github.com/mco-research/mco/issues/1#issuecomment-6771252237> |
| [#2](https://github.com/mco-research/mco/issues/2) | Integrationspunkt: OMP/Pi-Extension, lokaler Proxy oder Hybrid | **Kanonischer Entscheidungskommentar** D1–D6 + Qualitätsinvarianten + Erlaubnisgrenzen; superseded-Vermerk | <https://github.com/mco-research/mco/issues/2#issuecomment-6771226771> |
| [#3](https://github.com/mco-research/mco/issues/3) | Kompressionskern: Headroom einbetten, selektiv portieren oder eigenständig bauen | Verweis auf Kanonik; D6 + Invarianten; bleibt offen für konkrete Wiederverwendungs-/Lizenzpolitik nach der TS-Kern-Entscheidung | <https://github.com/mco-research/mco/issues/3#issuecomment-6771250098> |
| [#4](https://github.com/mco-research/mco/issues/4) | Messsubstrat: Tokens, Cache-Hits und Kosten belastbar erfassen | Verweis auf Kanonik; D5 (erlaubt/nicht erlaubt, kein Key-Zugriffsantrag); D4 (Kostenquellen-Rangfolge, actual/calculated/estimated getrennt) | <https://github.com/mco-research/mco/issues/4#issuecomment-6771250635> |
| [#5](https://github.com/mco-research/mco/issues/5) | Laufzeit, Storage, Distribution und CI-Gate festlegen | Verweis auf Kanonik; D3 (Plattformen, CI, Server-Runner-Nachweis); D6 (Modulstruktur, Adapter plattformübergreifend); bleibt offen | <https://github.com/mco-research/mco/issues/5#issuecomment-6771251276> |
| [#6](https://github.com/mco-research/mco/issues/6) | Pi als zweiten Agenten messbar machen | Verweis auf Kanonik; D5; D3 (Pi MVP-pflichtig, Reihenfolge); D2 (native Extensions, `tool_result`, Proxy außerhalb MVP) | <https://github.com/mco-research/mco/issues/6#issuecomment-6771251803> |

**Kein Issue wurde geschlossen. Kein Issue-Body (außer #1) wurde umgeschrieben** — die Ticket-Fragen bleiben als Aufgabenstellung stehen, die Entscheidungen liegen in den Kommentaren.

## Zuweisungsstand

| Issue | Assignee | Status |
| - | - | - |
| [#1](https://github.com/mco-research/mco/issues/1) | — | offen, nicht zugewiesen (Map) |
| [#2](https://github.com/mco-research/mco/issues/2) | `researcher` | **beansprucht** |
| [#3](https://github.com/mco-research/mco/issues/3) | — | offen, nicht zugewiesen |
| [#4](https://github.com/mco-research/mco/issues/4) | `researcher` | **beansprucht** |
| [#5](https://github.com/mco-research/mco/issues/5) | — | offen, nicht zugewiesen |
| [#6](https://github.com/mco-research/mco/issues/6) | `researcher` | **beansprucht** |

Die Beanspruchung von #4 und #6 erfolgt **im Auftrag dieser treibenden Sitzung** und gilt als deren Arbeit; der Assignee-Eintrag lautet in beiden Fällen `researcher`.

## Abhängigkeitskanten (unverändert)

| Blockiert | Blockiert durch | Kante |
| - | - | - |
| [#3 Kompressionskern](https://github.com/mco-research/mco/issues/3) | [#2 Integrationspunkt](https://github.com/mco-research/mco/issues/2) | `blocked_by` |
| [#5 Laufzeit/Storage/CI](https://github.com/mco-research/mco/issues/5) | [#2 Integrationspunkt](https://github.com/mco-research/mco/issues/2) | `blocked_by` |

Sub-Issue-Struktur: alle fünf Tickets (#2–#6) sind Sub-Issues von [#1](https://github.com/mco-research/mco/issues/1).

## Quellenherkunft (Provenance)

| Quelle | Art | Verwendung |
| - | - | - |
| Menschliche Nutzerentscheidung dieser Sitzung (D1–D6 + Qualitätsinvarianten + Erlaubnisgrenzen) | **autoritativ** | kanonischer Entscheidungskommentar; überschreibt Empfehlungen |
| `docs/research/01-environment.md` … `04-cross-platform.md` (Commit `bd7391d`, 2026-11-10) | Primärbefunde mit `[MEASURED]`/`[SOURCE]`/`[INFERENCE]`-Tags | Faktenbasis in den Ticket-Bodies und in den Map-Notes |
| Issue-Bodies #1–#6 | ursprüngliche Aufgabenstellung | Fragen bleiben; Entscheidungen ergänzt |
| `skill://research`, `skill://domain-modeling` (+ `ADR-FORMAT.md`, `CONTEXT-FORMAT.md`), `skill://grilling` | Arbeitsanweisungen | Vorgehen; **kein** ADR/CONTEXT angelegt — die Entscheidungen sind noch nicht abgeschlossen, und `docs/adr/` existiert noch nicht |

**Bekannte offene Lücke:** Die Research-Dokumente tragen forensische Abschwächungen (Qualifizierer wie „Momentaufnahme“, „nicht verifiziert“), die noch nicht in die alten Berichte eingearbeitet sind. Das ist die Aufgabe desInvestigators, nicht dieses Intake-Records; die alten Research-Berichte wurden **bewusst nicht** geändert.

## Abweichungen

- Keine Funktionen abgelehnt; alle Schreibvorgänge erfolgreich.
- Issue #1 ist das einzige Issue, dessen **Body** geändert wurde (vom Nutzer ausdrücklich verlangt). Die Bodies #2–#6 blieben unverändert; dort wurden die Entscheidungen als Kommentare ergänzt.
- Kein Schritt überschritten: keine Schließung, keine neuen Tickets, kein Commit/Push, kein Merge, kein Produktionscode, keine Gateway-/Provider-Kontakte, keine bezahlten Anfragen, keine Schlüsselverwendung.

## Runde 2: Ticket-Auflösungen und Frontier

### Geschlossene Tickets

| # | Titel | Permalink der Resolution |
| - | - | - |
| [#2](https://github.com/mco-research/mco/issues/2) | Integrationspunkt: OMP/Pi-Extension, lokaler Proxy oder Hybrid | <https://github.com/mco-research/mco/issues/2#issuecomment-6772052835> |
| [#3](https://github.com/mco-research/mco/issues/3) | Kompressionskern: Headroom einbetten, selektiv portieren oder eigenständig bauen | <https://github.com/mco-research/mco/issues/3#issuecomment-6772053398> |
| [#4](https://github.com/mco-research/mco/issues/4) | Messsubstrat: Tokens, Cache-Hits und Kosten belastbar erfassen | <https://github.com/mco-research/mco/issues/4#issuecomment-6772054599> |
| [#5](https://github.com/mco-research/mco/issues/5) | Laufzeit, Storage, Distribution und CI-Gate festlegen | <https://github.com/mco-research/mco/issues/5#issuecomment-6772055601> |
| [#6](https://github.com/mco-research/mco/issues/6) | Pi als zweiten Agenten messbar machen | <https://github.com/mco-research/mco/issues/6#issuecomment-6772056341> |

Alle fünf wurden mit einem Resolution-Kommentar versehen und anschließend mit `reason: completed` geschlossen. Die Bodies der Tickets blieben unverändert; die Entscheidungen stehen in den Kommentaren. In der Map [„MCO: Entscheidungslandkarte MVP-Architektur“](https://github.com/mco-research/mco/issues/1) ist je Ticket eine Zeile unter „Decisions so far“ ergänzt.

### Neue Tickets

| # | Titel | Label | Blocker |
| - | - | - | - |
| [#7](https://github.com/mco-research/mco/issues/7) | Kostenmetrik und Erfolgsmessung unter Flatrate | `wayfinder:grilling` | — |
| [#8](https://github.com/mco-research/mco/issues/8) | Original-Store: Datenhaltung, Secret-Redaktion und Reversibilitätsvertrag | `wayfinder:grilling` | — |
| [#9](https://github.com/mco-research/mco/issues/9) | Lizenz-, Compliance- und Auslieferungspolitik | `wayfinder:grilling` | — |
| [#10](https://github.com/mco-research/mco/issues/10) | Benchmark- und Evaluationsdesign | `wayfinder:grilling` | #7 |
| [#11](https://github.com/mco-research/mco/issues/11) | Live-Messlauf mit freigegebenem Zugang | `wayfinder:task` | #10 |

Alle fünf sind Sub-Issues der Map. Abhängigkeitskanten dieser Runde: **#10 `blocked_by` #7** und **#11 `blocked_by` #10**. Weitere Kanten wurden nicht angelegt; die Kanten aus Runde 1 (#3 und #5 `blocked_by` #2) bleiben bestehen, betreffen aber geschlossene Tickets.

### Neue Frontier

Offen, unzugewiesen und ohne offene Blocker: **#7**, **#8**, **#9**.

### Status der Map

Die Map [„MCO: Entscheidungslandkarte MVP-Architektur“](https://github.com/mco-research/mco/issues/1) **bleibt offen**, solange die Tickets **#7 bis #11** offen sind.

### Erlaubnisgrenzen dieser Runde

Unverändert: kein Commit, kein Push, kein Merge, keine Installation, kein Provider-/Gateway-Kontakt, keine Credential-Nutzung, kein Produktionscode. Erlaubt waren ausschließlich GitHub-Planungswrites (Issues, Kommentare, Zuweisungen, Sub-Issue- und Abhängigkeitskanten) und lokale Dokumentation unter `C:/MCO/docs/`.

## Runde 3: Frontier-Stand

### Frontier

Aus der Tracker-Abfrage ermittelt (offene, unzugewiesene Sub-Issues ohne offene Blocker): **#7**, **#8**, **#9**.

| # | Titel | Zustand in der Abfrage |
| - | - | - |
| [#7](https://github.com/mco-research/mco/issues/7) | Kostenmetrik und Erfolgsmessung unter Flatrate | offen, unzugewiesen, `blocked_by=0` |
| [#8](https://github.com/mco-research/mco/issues/8) | Original-Store: Datenhaltung, Secret-Redaktion und Reversibilitätsvertrag | offen, unzugewiesen, `blocked_by=0` |
| [#9](https://github.com/mco-research/mco/issues/9) | Lizenz-, Compliance- und Auslieferungspolitik | offen, unzugewiesen, `blocked_by=0` |

### Blockerkanten

| Blockiert | Blockiert durch | Kante |
| - | - | - |
| [#10 Benchmark- und Evaluationsdesign](https://github.com/mco-research/mco/issues/10) | [#7 Kostenmetrik und Erfolgsmessung unter Flatrate](https://github.com/mco-research/mco/issues/7) | `blocked_by` |
| [#11 Live-Messlauf mit freigegebenem Zugang](https://github.com/mco-research/mco/issues/11) | [#10 Benchmark- und Evaluationsdesign](https://github.com/mco-research/mco/issues/10) | `blocked_by` |
| ~~[#3](https://github.com/mco-research/mco/issues/3)~~ | ~~[#2](https://github.com/mco-research/mco/issues/2)~~ | `blocked_by` (beide geschlossen — ohne Wirkung auf die Frontier) |
| ~~[#5](https://github.com/mco-research/mco/issues/5)~~ | ~~[#2](https://github.com/mco-research/mco/issues/2)~~ | `blocked_by` (beide geschlossen — ohne Wirkung auf die Frontier) |

### Status der Map

Die Map [„MCO: Entscheidungslandkarte MVP-Architektur“](https://github.com/mco-research/mco/issues/1) **bleibt offen, solange die Frontier nicht leer ist.** In Runde 3 wurde ihr Body korrigiert: der Abschnitt „Not yet specified“ führt jetzt **echten Fog** (vier Einträge mit Unschärfegrund und Ziel-Ticket) statt einer Liste offener Tickets — offene Tickets stehen nicht im Map-Body, sondern werden per Abfrage der Sub-Issues gefunden.

### Mit Resolution geschlossene Tickets

| # | Titel | Permalink des Resolution-Kommentars |
| - | - | - |
| [#2](https://github.com/mco-research/mco/issues/2) | Integrationspunkt: OMP/Pi-Extension, lokaler Proxy oder Hybrid | <https://github.com/mco-research/mco/issues/2#issuecomment-6772052835> |
| [#3](https://github.com/mco-research/mco/issues/3) | Kompressionskern: Headroom einbetten, selektiv portieren oder eigenständig bauen | <https://github.com/mco-research/mco/issues/3#issuecomment-6772053398> |
| [#4](https://github.com/mco-research/mco/issues/4) | Messsubstrat: Tokens, Cache-Hits und Kosten belastbar erfassen | <https://github.com/mco-research/mco/issues/4#issuecomment-6772054599> |
| [#5](https://github.com/mco-research/mco/issues/5) | Laufzeit, Storage, Distribution und CI-Gate festlegen | <https://github.com/mco-research/mco/issues/5#issuecomment-6772055601> |
| [#6](https://github.com/mco-research/mco/issues/6) | Pi als zweiten Agenten messbar machen | <https://github.com/mco-research/mco/issues/6#issuecomment-6772056341> |

### Erlaubnisgrenzen dieser Runde

Unverändert: kein Commit, kein Push, kein Merge, keine Installation, kein Provider-/Gateway-Kontakt, keine Credential-Nutzung, kein Produktionscode. Erlaubt waren ausschließlich GitHub-Planungswrites und lokale Dokumentation unter `C:/MCO/docs/`.

## Runde 4: Spezifikation

### Spezifikation

| Feld | Wert |
| - | - |
| **Pfad** | `docs/spec/mco-mvp-spec.md` |
| **Umfang** | 14 Abschnitte, 1 065 Zeilen |
| **Status** | **lokal, noch nicht committet** — Commit und Push sind durch die Erlaubnisgrenzen dieser Sitzung untersagt |
| **Charakter** | bindet den entschiedenen Stand; trennt die offenen Entscheidungen in Abschnitt 12 |

### Gebundene (entschiedene) Tickets

Die Spezifikation bindet den entschiedenen Stand aus:

| # | Titel | Permalink der Resolution |
| - | - | - |
| [#2](https://github.com/mco-research/mco/issues/2) | Integrationspunkt: OMP/Pi-Extension, lokaler Proxy oder Hybrid | <https://github.com/mco-research/mco/issues/2#issuecomment-6772052835> |
| [#3](https://github.com/mco-research/mco/issues/3) | Kompressionskern: Headroom einbetten, selektiv portieren oder eigenständig bauen | <https://github.com/mco-research/mco/issues/3#issuecomment-6772053398> |
| [#4](https://github.com/mco-research/mco/issues/4) | Messsubstrat: Tokens, Cache-Hits und Kosten belastbar erfassen | <https://github.com/mco-research/mco/issues/4#issuecomment-6772054599> |
| [#5](https://github.com/mco-research/mco/issues/5) | Laufzeit, Storage, Distribution und CI-Gate festlegen | <https://github.com/mco-research/mco/issues/5#issuecomment-6772055601> |
| [#6](https://github.com/mco-research/mco/issues/6) | Pi als zweiten Agenten messbar machen | <https://github.com/mco-research/mco/issues/6#issuecomment-6772056341> |

### Tickets, an die provisorische Passagen gebunden sind

| Ticket | Provisorische Abschnitte der Spezifikation |
| - | - |
| [#7](https://github.com/mco-research/mco/issues/7) | 10.3, 10.4, 10.10 (10.10 zugleich unter #10 und #11) |
| [#8](https://github.com/mco-research/mco/issues/8) | 3.1, 5.3, 5.8, 6.6, 7.3, 7.6, 8.1, 9.4 (Teil `ttlSeconds`) |
| [#9](https://github.com/mco-research/mco/issues/9) | 4.3, 11.5, 11.8, 14.2 |
| [#10](https://github.com/mco-research/mco/issues/10) | 5.9, 10.5, 10.6, 10.7, 10.8, 10.10 (10.10 zugleich unter #7 und #11) |
| [#11](https://github.com/mco-research/mco/issues/11) | 2.3, 8.4, 11.9, 10.10 (10.10 zugleich unter #7 und #10) |

Die vollständige Zuordnung Abschnitt → Ticket steht in der Spezifikation selbst, Abschnitt 12.2. Die Map trägt dazu den Kommentar [„Spezifikation als Asset“](https://github.com/mco-research/mco/issues/1#issuecomment-6772484946); auf jedem der fünf offenen Tickets liegt ein gleichlautender Kommentar, der die Frage dieses Tickets als **offen** ausweist.

### Status

- Die **Map bleibt offen**, solange die Frontier nicht leer ist.
- Die **Spezifikation ist kein Produktionscode** und **ersetzt keine Implementierung** — die Umsetzung folgt über `/to-tickets`.

### Erlaubnisgrenzen dieser Runde

Unverändert: kein Commit, kein Push, kein Merge, keine Installation, kein Provider-/Gateway-Kontakt, keine Credential-Nutzung, kein Produktionscode. Erlaubt waren ausschließlich GitHub-Planungswrites (Kommentare) und lokale Dokumentation unter `C:/MCO/docs/`.

## Runde 5: Entscheidungsvorschläge für die Frontier

### Dokumente

| Dokument | Pfad | Umfang | Status |
| - | - | - | - |
| **Entscheidungsvorschläge** | `docs/planning/frontier-proposals.md` | 542 Zeilen | lokal, noch nicht committet |
| **Nachprüfung der Spezifikation** | `docs/spec/spec-audit.md` | 241 Zeilen | lokal, noch nicht committet |

Commit und Push sind durch die Erlaubnisgrenzen dieser Sitzung untersagt. Die Nachprüfung schließt **alle 7** Befunde des Erstberichts; die Freigabeempfehlung lautet **„freigabefähig“**.

### Die drei Frontier-Tickets

| # | Titel | Permalink des Vorschlags |
| - | - | - |
| [#7](https://github.com/mco-research/mco/issues/7) | Kostenmetrik und Erfolgsmessung unter Flatrate | <https://github.com/mco-research/mco/issues/7#issuecomment-6773807574> |
| [#8](https://github.com/mco-research/mco/issues/8) | Original-Store: Datenhaltung, Secret-Redaktion und Reversibilitätsvertrag | <https://github.com/mco-research/mco/issues/8#issuecomment-6773808302> |
| [#9](https://github.com/mco-research/mco/issues/9) | Lizenz-, Compliance- und Auslieferungspolitik | <https://github.com/mco-research/mco/issues/9#issuecomment-6773808943> |

Der Map-Kommentar [„Entscheidungsvorschläge für die Frontier“](https://github.com/mco-research/mco/issues/1#issuecomment-6773809490) fasst den Stand zusammen.

### Reihenfolgeabhängigkeit

**Die einzige echte Abhängigkeit ist `#7 → #10 → #11`.** **#8 und #9 sind unabhängig und parallel entscheidbar**; sie enthalten keine Kosten- und keine Speicherannahme.

### Organisations- und Budgetpunkte

Die folgenden Punkte sind **nicht analytisch beantwortbar** und brauchen eine menschliche Entscheidung außerhalb der Analyse:

| Punkt | Bezug |
| - | - |
| Abo-Rechnungszugang für den Benchmark-Zeitraum | #7 Frage 3 (M1) |
| Einwilligung zur Gateway-Aufzeichnung | #7 Frage 3 (M5) |
| Signing-Budget (99 USD/Jahr Apple Developer Program bzw. Windows-Cloud-Signing) | #9 Frage 8 |
| Legal-Bestätigung zur `LICENSE`-Abweichung | #9 Frage 2 |
| Installationsfreigabe für `typescript` und `esbuild` | #9 Frage 9 |
| Benannte Person für die manuelle Windows-Client-Matrix | #9 Frage 10 |

### Freigabeprotokoll

Je Ticket liegt ein Freigabeprotokoll vor (7.1–7.8, 8.1–8.6, 9.1–9.10). Die Antwort erfolgt in **einer** Nachricht im Format `Nr. [A|B|C]`; **„A" ist jeweils der Default** (Vorschlag übernehmen), „B" = Alternative, „C" = bewusst offen lassen. Minimalform: `7.1 A, 7.2 A, … 9.10 A` — oder nur die abweichenden Positionen.

### Status

- **Kein Ticket wurde in dieser Runde geschlossen.** Die drei Frontier-Tickets brauchen eine menschliche Entscheidung.
- Die **Map bleibt offen**, solange die Frontier nicht leer ist.
- Das Vorschlagsdokument enthält **Empfehlungen, keine Entscheidungen**; ohne menschliche Antwort entsteht keine Festlegung.

### Erlaubnisgrenzen dieser Runde

Unverändert: kein Commit, kein Push, kein Merge, keine Installation, kein Provider-/Gateway-Kontakt, keine Credential-Nutzung, kein Produktionscode. Erlaubt waren ausschließlich GitHub-Planungswrites (Kommentare) und lokale Dokumentation unter `C:/MCO/docs/`.

## Runde 7: Frontier-Entscheidungen

Die drei Frontier-Tickets sind **vom Menschen entschieden**. Die Festlegungen sind **verbindlich**, keine Empfehlungen. Der kanonische D1–D6-Kommentar auf Issue #2 bleibt unverändert und wird in den Resolution-Kommentaren nur **verwiesen**, nicht wiederholt.

### Gewählte Optionen je Ticket

| Ticket | Gewählte Optionen | Ausnahmen |
| - | - | - |
| [#7](https://github.com/mco-research/mco/issues/7) Kostenmetrik und Erfolgsmessung unter Flatrate | 7.1 **A**, 7.2 **A**, 7.3 **A**, 7.4 **A**, 7.5 **A**, 7.6 **A**, 7.7 **A** | **7.8 = B** — Falsifikationsbedingung und Zielpriorität von H-15 bleiben offen und wandern nach #10 |
| [#8](https://github.com/mco-research/mco/issues/8) Original-Store: Datenhaltung, Secret-Redaktion und Reversibilitätsvertrag | 8.1 **A**, 8.2 **A**, 8.3 **A**, 8.4 **A**, 8.5 **A**, 8.6 **A** | keine |
| [#9](https://github.com/mco-research/mco/issues/9) Lizenz-, Compliance- und Auslieferungspolitik | 9.1 **A**, 9.2 **A**, 9.3 **A**, 9.4 **A**, 9.5 **A**, 9.6 **A**, 9.7 **A**, 9.8 **A**, 9.9 **A** | **9.10 = B** — Matrix (Format, Umfang, Rhythmus, Ort) wird jetzt verbindlich spezifiziert; Prüfer und Stellvertreter **noch nicht** bestätigt, als offene externe Freigabe geführt |

### Ergänzende Festlegungen

**#7:** Tokenverbrauch ist die primäre Effizienzmetrik · das 15-%-Kostenziel bleibt Hypothese H-15, keine nachgewiesene Einsparung · Falsifikationsbedingungen und Zielpriorität werden in #10 festgelegt · Kostenmetriken unterscheiden tatsächlich abgerechnete, berechnete und geschätzte Kosten · unter unveränderter Flatrate dürfen Tokenreduktionen nicht als tatsächliche finanzielle Einsparungen dargestellt werden · ohne Abrechnungsdaten oder freigegebene Metered-Route bleiben finanzielle Einsparungen unverifiziert · keine neue kostenpflichtige Test-Route ohne gesonderte Freigabe · die Abbruchbedingung aus 7.7 betrifft den jeweiligen Mess-/Nachweiszweig und bedeutet **nicht** automatisch, dass die technische Entwicklung des MCO-Kerns eingestellt wird.

**#8:** Secret-Werte dürfen niemals unredigiert persistent gespeichert werden · die bekannte `details.trace`-Problematik bei OMP muss explizit abgesichert werden · der Original-Store muss Session-Lebenszyklen, kontrollierte Löschung und einen vollständigen Bypass unterstützen · Restore liefert den redigierten Originalinhalt, eine Wiederherstellung entfernter Secret-Werte wird nicht versprochen · reversible verlustbehaftete Kompression ist nur erlaubt, wenn die Wiederherstellung zuverlässig verfügbar ist · bei Verlust des Originals darf keine stillschweigende Rekonstruktion aus der komprimierten Fassung erfolgen · kritische Änderungen an Tool-Ergebnissen sind bei fehlender Sicherheitsgarantie abzulehnen.

**#9:** Clean-Room-Implementierung bleibt die bevorzugte Strategie · keine verpflichtenden proprietären Modellgewichte · Lizenzpflichten für tatsächlich übernommene Komponenten bleiben erhalten · eine eigenständige rechtliche Prüfung wird nicht durch die technische Entscheidung ersetzt · das tatsächliche Recht zur Nutzung des npm-Scopes `@mco` muss vor einer Veröffentlichung verifiziert werden · Signing und Notarisierung werden im MVP nicht finanziert · `esbuild` bleibt der bevorzugte Bundler, die konkrete Installation benötigt eine explizite Ausführungsfreigabe · die manuelle Windows-Client-Matrix wird verbindlich spezifiziert, der verantwortliche Prüfer und sein Stellvertreter müssen vor dem ersten Release bestätigt werden.

### Bestätigte übergreifende Bestätigungen (X.1–X.5)

In **allen drei** Resolution-Kommentaren bestätigt:

| Nr. | Bestätigung | Status |
| - | - | - |
| X.1 | Die bestehenden Kostenklassen bleiben unverändert. | **bestätigt** |
| X.2 | Die festgelegte Negativliste wird nicht abgeschwächt. | **bestätigt** |
| X.3 | Die D6-Kernstrategie bleibt bestehen. | **bestätigt** |
| X.4 | Keine Einsparungsbehauptung ohne belastbare Evidenz. | **bestätigt** |
| X.5 | Die Entscheidungslandkarte bleibt offen, solange die Frontier nicht vollständig abgearbeitet ist. | **bestätigt** |

### Nicht erteilte externe Freigaben

Vollständig geführt in **`docs/planning/external-approvals.md`** (dieser Ort ist der einzige Ort, an dem externe Freigaben geführt werden). **Keine dieser Freigaben ist erteilt**; sie dürfen nicht als genehmigt behandelt werden.

| ID | Abhängigkeit | Status |
| - | - | - |
| E1 | M1 — Zugang zu tatsächlichen Abo-Abrechnungsdaten (einzige Quelle für `actual`) | **nicht erteilt** |
| E2 | M5 — Gateway-Aufzeichnung mit potenziell vertraulichen Request-Inhalten | **nicht erteilt** |
| E3 | Kostenpflichtige API-Aufrufe | **nicht erteilt** |
| E4 | Signing-Ausgaben | **nicht erteilt** |
| E5 | Installation zusätzlicher Abhängigkeiten (`typescript`, `esbuild` als bevorzugter Bundler; `better-sqlite3` optional) | **nicht erteilt** |
| E6 | Rechtliche Bestätigung einer Lizenzinterpretation (Upstream-`LICENSE`-Abweichung; Kompress-Modellgewichte bleiben ausgeschlossen) | **nicht erteilt** |
| E7 | Benennung des Windows-Testverantwortlichen und seines Stellvertreters | **nicht erteilt** |
| E8 | Verifikation des Rechts zur Nutzung des npm-Scopes `@mco` vor Veröffentlichung | **nicht erteilt** |

### Geschlossene Tickets

| # | Titel | Permalink des Resolution-Kommentars |
| - | - | - |
| [#7](https://github.com/mco-research/mco/issues/7) | Kostenmetrik und Erfolgsmessung unter Flatrate | <https://github.com/mco-research/mco/issues/7#issuecomment-6774256010> |
| [#8](https://github.com/mco-research/mco/issues/8) | Original-Store: Datenhaltung, Secret-Redaktion und Reversibilitätsvertrag | <https://github.com/mco-research/mco/issues/8#issuecomment-6774256682> |
| [#9](https://github.com/mco-research/mco/issues/9) | Lizenz-, Compliance- und Auslieferungspolitik | <https://github.com/mco-research/mco/issues/9#issuecomment-6774257774> |

### Vermerk

- **Keine produktive Konfiguration wurde geändert** — weder Gateway- noch Agent-Konfiguration, weder Credentials noch Keys.
- **Kein Commit und kein Push** stattgefunden; die neuen Dateien bleiben lokal und uncommitted.
- Die Map [„MCO: Entscheidungslandkarte MVP-Architektur“](https://github.com/mco-research/mco/issues/1) wurde im Body aktualisiert: drei Zeilen unter „Decisions so far“, zwei Fog-Einträge unter „Not yet specified“ angepasst, eine Notes-Zeile zu den externen Freigaben ergänzt. „Destination“ und „Out of scope“ blieben unverändert.

### Erlaubnisgrenzen dieser Runde

Unverändert: kein Commit, kein Push, kein Merge, keine Installation, kein Provider-/Gateway-Kontakt, keine Credential-Nutzung, kein Produktionscode. Erlaubt waren ausschließlich GitHub-Planungswrites (Kommentare, Schließen von Tickets, Body der Map) und lokale Dokumentation unter `C:/MCO/docs/`.

## Runde 8: Folgeticket #10

### #10 ist unblocked und die einzige Frontier

Mit dem Schließen von #7 ist der Blocker von [#10 Benchmark- und Evaluationsdesign](https://github.com/mco-research/mco/issues/10) weg. #10 ist damit die **einzige** Frontier und wartet auf eine **menschliche Entscheidung**; es bleibt **offen**.

| Feld | Wert |
| - | - |
| Vorschlagsdokument | `docs/planning/benchmark-proposal.md` (415 Zeilen, lokal, noch nicht committet) |
| Freigabeprotokoll | 10.1–10.9 einschließlich 10.8a und 10.8b, plus X.1–X.7 |
| Kommentar auf dem Ticket | <https://github.com/mco-research/mco/issues/10#issuecomment-6774645604> |
| Map-Kommentar | <https://github.com/mco-research/mco/issues/1#issuecomment-6774650291> |

### Erledigung der delegierten Punkte 10.8a / 10.8b

Die aus #7 delegierten Punkte — **Falsifikationsbedingung** und **Zielpriorität** von H-15 — werden mit der Entscheidung zu #10 **erledigt**. Die menschliche Entscheidung **7.8 = B** (Issue #7, Kommentar 6774256010) hatte sie ausdrücklich an #10 gegeben; das Ticket führt sie als **10.8a** (Falsifikationsbedingung) und **10.8b** (Zielpriorität) mit Empfehlung.

### Beanspruchung von #10 — Reihenfolge und Zweck

**Ehrlicher Vermerk:** Die Beanspruchung von #10 (`gh issue edit 10 --add-assignee @me`) erfolgte **nach** der Erstellung des Vorschlagsdokuments. Das weicht vom Wayfinder-Ideal ab, bei dem ein Ticket **vor** der Arbeit beansprucht wird. Der Zweck ist die **Session-Absicherung gegen konkurrierende Bearbeitung** — sie ist **keine Entscheidung** und ersetzt die menschliche Antwort auf das Freigabeprotokoll nicht.

### Externe Freigaben E1–E8 — weiterhin nicht erteilt

Vollständig geführt in **`docs/planning/external-approvals.md`** (der einzige Ort, an dem externe Freigaben geführt werden). **Keine Freigabe ist erteilt.**

| ID | Abhängigkeit | Status |
| - | - | - |
| E1 | M1 — Zugang zu tatsächlichen Abo-Abrechnungsdaten | **nicht erteilt** |
| E2 | M5 — Gateway-Aufzeichnung mit potenziell vertraulichen Request-Inhalten | **nicht erteilt** |
| E3 | Kostenpflichtige API-Aufrufe | **nicht erteilt** |
| E4 | Signing-Ausgaben | **nicht erteilt** |
| E5 | Installation zusätzlicher Abhängigkeiten (`typescript`, `esbuild`, `better-sqlite3` optional) | **nicht erteilt** |
| E6 | Rechtliche Bestätigung einer Lizenzinterpretation | **nicht erteilt** |
| E7 | Benennung des Windows-Testverantwortlichen und seines Stellvertreters | **nicht erteilt** |
| E8 | Verifikation des Rechts zur Nutzung des npm-Scopes `@mco` | **nicht erteilt** |

### Stand der Spezifikation

`docs/spec/mco-mvp-spec.md` wurde nachgezogen: **1 250 Zeilen**, 14 Abschnitte. Die Nachprüfung `docs/spec/spec-audit.md` gibt die Freigabeempfehlung **„freigabefähig“** (0 HOCH, 0 MITTEL, 4 NIEDRIG-Präzisionsbefunde).

### Vermerk

- **Kein Ticket wurde in dieser Runde geschlossen.** Die Map [„MCO: Entscheidungslandkarte MVP-Architektur“](https://github.com/mco-research/mco/issues/1) bleibt offen, solange die Frontier nicht leer ist.
- **Kein Commit und kein Push**; alle neuen Dateien bleiben lokal und uncommitted.
- Keine produktive Konfiguration geändert, keine Installation, kein Provider-/Gateway-Kontakt, keine Credential-Nutzung, kein Produktionscode.

### Erlaubnisgrenzen dieser Runde

Unverändert: kein Commit, kein Push, kein Merge, keine Installation, kein Provider-/Gateway-Kontakt, keine Credential-Nutzung, kein Produktionscode. Erlaubt waren ausschließlich GitHub-Planungswrites (Kommentare, Zuweisung) und lokale Dokumentation unter `C:/MCO/docs/`.

## Runde 9: Planungsabschluss

Die Frontier ist **leer**. Alle zehn Entscheidungstickets (#2–#11) sind geschlossen, die Map ist geschlossen. Der Planungsabschluss ist erreicht.

### Entscheidung zu #10 — Benchmark- und Evaluationsdesign

Gewählte Optionen: 10.1 **A**, 10.2 **A**, 10.3 **A**, 10.4 **A**, 10.5 **A**, **10.6 C (Eigenfestlegung)**, **10.7 C (Eigenfestlegung)**, 10.8 **A**, 10.8a **A** (mit Präzisierung), 10.8b **A**, 10.9 **A**. Bestätigungen X.1–X.7: alle **ja**.

**10.6 — Prefix-Hash und Cache (Eigenfestlegung):** Vergleich A/B über identischen Ausgangskontext und identisches, unverändertes Präfix bis zum ersten Optimierungseingriff; nach beabsichtigter Kompression dürfen die vollständigen Prefix-Hashes abweichen; getrennte Protokollierung von Ausgangspräfix-Hash, Transformationsgrenze, resultierenden Prefix-Hashes, Tokenzahlen vor/nach und beobachtbaren Cache-Informationen; unbeabsichtigte Abweichungen im geschützten Präfix machen den Lauf ungültig, beabsichtigte nach der Transformationsgrenze nicht; cache-bereinigte Tokenmetriken nur bei reproduzierbarer Berechnung, Offline-Schätzungen gekennzeichnet.

**10.7 — Fehler und Gültigkeit (Eigenfestlegung):** strikte Trennung von (1) ungültigen Messläufen, (2) gültigen Messläufen mit fehlgeschlagener Produktqualität und (3) sicherheitskritischen Fehlern mit sofortigem Abbruch; Secret-Leaks, nicht wiederherstellbare Originale und fehlerhafte Round-Trips sind **Produktfehler**, keine bloß ungültigen Messungen; sie bleiben vollständig in der Qualitätsauswertung; die 20-%-Grenze bleibt, sicherheitskritische Fehler erhalten eine separate, strengere Abbruchregel.

**Präzisierung zu 10.8a:** H-15 bleibt eine überprüfbare Hypothese; F1/F2 betreffen den tatsächlichen finanziellen Vergleich, F3/F4 die kombinierten Produktziele aus Effizienz und Qualität; fehlende Tokenreduktion oder unzureichende Qualität widerlegt keine isolierte mathematische Kostenbehauptung, verhindert aber die Qualifikation als erfolgreicher MCO-Benchmark; fehlende Abrechnungsdaten sind **fehlende Evidenz**, kein negativer Befund.

### Entscheidung zu #11 — Live-Evidenz bewusst zurückgestellt

Die Live-Evidenzlücke wird für den Planungsabschluss **bewusst akzeptiert**. Keine kostenpflichtigen API-Aufrufe, keine Gateway-Aufzeichnung, keine Credential-Nutzung. Die Live-Aussagen L1–L8 bleiben **ausstehend** (fehlende Evidenz, kein negativer Befund). **Ausdrücklich: Das ist kein Nachweis eines erfolgreichen Live-Tests.** Die Ausführungsgrundlage ist `docs/planning/live-test-checklist.md`.

### Geschlossene Tickets #2–#11

| # | Titel | Permalink der Resolution |
| - | - | - |
| [#2](https://github.com/mco-research/mco/issues/2) | Integrationspunkt: OMP/Pi-Extension, lokaler Proxy oder Hybrid | <https://github.com/mco-research/mco/issues/2#issuecomment-6772052835> |
| [#3](https://github.com/mco-research/mco/issues/3) | Kompressionskern: Headroom einbetten, selektiv portieren oder eigenständig bauen | <https://github.com/mco-research/mco/issues/3#issuecomment-6772053398> |
| [#4](https://github.com/mco-research/mco/issues/4) | Messsubstrat: Tokens, Cache-Hits und Kosten belastbar erfassen | <https://github.com/mco-research/mco/issues/4#issuecomment-6772054599> |
| [#5](https://github.com/mco-research/mco/issues/5) | Laufzeit, Storage, Distribution und CI-Gate festlegen | <https://github.com/mco-research/mco/issues/5#issuecomment-6772055601> |
| [#6](https://github.com/mco-research/mco/issues/6) | Pi als zweiten Agenten messbar machen | <https://github.com/mco-research/mco/issues/6#issuecomment-6772056341> |
| [#7](https://github.com/mco-research/mco/issues/7) | Kostenmetrik und Erfolgsmessung unter Flatrate | <https://github.com/mco-research/mco/issues/7#issuecomment-6774256010> |
| [#8](https://github.com/mco-research/mco/issues/8) | Original-Store: Datenhaltung, Secret-Redaktion und Reversibilitätsvertrag | <https://github.com/mco-research/mco/issues/8#issuecomment-6774256682> |
| [#9](https://github.com/mco-research/mco/issues/9) | Lizenz-, Compliance- und Auslieferungspolitik | <https://github.com/mco-research/mco/issues/9#issuecomment-6774257774> |
| [#10](https://github.com/mco-research/mco/issues/10) | Benchmark- und Evaluationsdesign | <https://github.com/mco-research/mco/issues/10#issuecomment-6775308491> |
| [#11](https://github.com/mco-research/mco/issues/11) | Live-Messlauf mit freigegebenem Zugang | <https://github.com/mco-research/mco/issues/11#issuecomment-6775317007> |

### Abschluss der Map

Die Map [„MCO: Entscheidungslandkarte MVP-Architektur“](https://github.com/mco-research/mco/issues/1) ist **geschlossen**; der Abschlusskommentar ist <https://github.com/mco-research/mco/issues/1#issuecomment-6775387091>. Der Map-Body enthält **keine** Fog-Einträge mehr, die eine offene Frage behaupten würden: die beiden verbleibenden Bereiche wurden als entschieden bzw. graduiert aufgelöst, „Not yet specified" trägt jetzt den Vermerk „Kein offener Fog mehr".

### Drei Übergabeartefakte

| Artefakt | Pfad | Rolle |
| - | - | - |
| Spezifikation | `docs/spec/mco-mvp-spec.md` | Der entschiedene MVP-Zustand; laut `docs/spec/spec-audit.md` **freigabefähig** |
| Implementierungsplan | `docs/planning/implementation-plan.md` | Vertikale Arbeitspakete für `/to-tickets` |
| Live-Testcheckliste | `docs/planning/live-test-checklist.md` | Spätere Live-Ausführung nach erteilten Freigaben |

### Nicht erteilte Freigaben und Sitzungsvermerk

- Die externen Freigaben **E1–E8** sind **nicht erteilt**; geführt in `docs/planning/external-approvals.md`.
- Die Live-Evidenz bleibt **ausstehend**.
- In dieser Sitzung: **kein** Commit, **kein** Push, **kein** Merge, **keine** Installation, **kein** Provider-/Gateway-Kontakt, **keine** Credential-Nutzung, **kein** Produktionscode, **keine** Änderung an produktiver Konfiguration.

### Erlaubnisgrenzen dieser Runde

Unverändert: kein Commit, kein Push, kein Merge, keine Installation, kein Provider-/Gateway-Kontakt, keine Credential-Nutzung, kein Produktionscode. Erlaubt waren ausschließlich GitHub-Planungswrites (Kommentare, Schließen von Tickets, Body der Map) und lokale Dokumentation unter `C:/MCO/docs/`.

### Ausblick

Die Umsetzung folgt über `/to-tickets` auf Basis von `docs/planning/implementation-plan.md`.
