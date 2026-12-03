# Externe Freigabeabhängigkeiten MCO

**Status:** **E1, E2 und E4–E8 sind ausdrücklich nicht erteilt.** **E3 ist am 15.11.2026 eingeschränkt erteilt** — für genau einen isolierten synthetischen Laborpilot gegen genau eine Subscription-Route, `manifest/minimax/MiniMax-M3-subscription` (siehe „Die eingeschränkte E3-Freigabe vom 15.11.2026"). **E3 ist am 15.11.2026 ausdrücklich erweitert** um genau **ein** weiteres A/B-Aufgabenpaar mit derselben Route, ausschließlich für die bereits bestehende `add100.ts`-Aufgabe, mit dem Ziel, den Restore-Fix live zu prüfen (siehe „Die erweiterte E3-Freigabe vom 15.11.2026 — Restore-Fix-Retest"). **E3 ist am 15.11.2026 ein drittes Mal ausdrücklich erteilt** — eigenständig, für genau **ein** A/B-Aufgabenpaar mit der **neuen** R3-Log-Aufgabe (`tk14-r3-log`) gegen dieselbe Route, mit dem Ziel, die **Wirksamkeit der Log-Kompression** live zu messen (siehe „Die dritte E3-Freigabe vom 15.11.2026 — Log-Kompression Effectiveness"). **E3 ist am 15.11.2026 ein viertes Mal ausdrücklich erteilt** — eigenständig, für genau **ein** weiteres A/B-Aufgabenpaar mit **derselben** R3-Log-Aufgabe (`tk14-r3-log`) gegen dieselbe Route, mit dem Ziel, die **Tokenwirkung** der Log-Kompression live zu messen (siehe „Die vierte E3-Freigabe vom 15.11.2026 — Token Effectiveness"). **E3 ist am 16.11.2026 ein fünftes Mal ausdrücklich erteilt** — eigenständig, für **maximal zwei** unabhängige A/B-Aufgabenpaare mit **derselben** R3-Log-Aufgabe (`tk14-r3-log`) gegen dieselbe Route, mit dem Ziel, die **Tokenwirkung** der Log-Kompression **reproduzierbar** zu messen (siehe „Die fünfte E3-Freigabe vom 16.11.2026 — Reproduzierbare Tokenmessung"). **E3 ist am 16.11.2026 ein sechstes Mal ausdrücklich erteilt** — eigenständig, für genau **ein** kontrolliertes A/B-Paar über den R10-Replay-Einstiegspunkt; dieser Lauf ist **BLOCKED** ausgegangen, ohne dass ein Provideraufruf stattfand (siehe „Die sechste E3-Freigabe vom 16.11.2026 — Kontrollierter Realmodell-A/B"). **E3 ist am 16.11.2026 ein siebtes Mal ausdrücklich erteilt** — eigenständig, für genau **ein** kontrolliertes Context-Replay-Paar über denselben R10-Einstiegspunkt (siehe „Die siebte E3-Freigabe vom 16.11.2026 — Controlled Context Replay"). **E3 ist am 16.11.2026 ein achtes Mal ausdrücklich erteilt** — eigenständig, für genau **ein** kontrolliertes A/B-Paar über den **budgetierten R10/R11-Transport** mit maximal zwei Modellaufrufen; dieser Lauf hat **keinen gültigen Vergleich** geliefert (siehe „Die achte E3-Freigabe vom 16.11.2026 — Controlled Context Replay über das zentrale Egress-Budget"). **E3 ist am 16.11.2026 ein neuntes Mal ausdrücklich erteilt** — eigenständig, für genau **ein** kontrolliertes A/B-Paar über den **budgetierten R10/R11/R12-Transport** unter den R12-Sicherheitsgates mit maximal zwei Modellaufrufen; dieser Lauf hat eine **kontrollierte Tokenersparnis** gezeigt (siehe „Die neunte E3-Freigabe vom 16.11.2026 — Controlled Context Replay unter den R12-Sicherheitsgates"). **E3 ist am 16.11.2026 ein zehntes Mal ausdrücklich erteilt** — eigenständig, für **maximal drei** kontrollierte A/B-Paare über den **R13-Einstiegspunkt** mit maximal **sechs** Modellaufrufen über das **persistente** Egress-Budget, mit dem Ziel, die **Reproduzierbarkeit** der Tokenersparnis zu prüfen (siehe „Die zehnte E3-Freigabe vom 16.11.2026 — Controlled Replay Reproducibility").  **E3 ist am 16.11.2026 ein elftes Mal ausdrücklich erteilt** — eigenständig, für **ein** autonomes A/B-Paar für R14 Task A gegen die MiniMax-M3-Subscription-Route mit der **bestätigten** Obergrenze von **12 Requests je Arm** und **24 Requests insgesamt**; dieser Lauf hat **keinen gültigen Vergleich** geliefert (Klasse 4: die Behandlung war nicht isoliert), die Verbrauchsbilanz ist vollständig (siehe „Die elfte E3-Freigabe vom 16.11.2026 — Autonomous Live Preflight"). Alle nicht ausdrücklich eingetragenen Freigaben gelten als **nicht erteilt**.
**E3 ist am 16.11.2026 ein zwölftes Mal ausdrücklich erteilt** — eigenständig, für **ein** autonomes A/B-Paar für R14 Task A gegen die MiniMax-M3-Subscription-Route mit **12 Requests je Arm** und **24 Requests insgesamt**, mit der Pflicht, die **Isolation der Behandlung** vor dem ersten externen Request **gegen den echten Host nachzuweisen** und einen kontaminierten Arm **vor jedem externen Request** zu verweigern (siehe „Die zwölfte E3-Freigabe vom 16.11.2026 — Isolierter Treatment-A/B").
**E3 ist am 17.11.2026 ein dreizehntes Mal ausdrücklich erteilt** — eigenständig, für **ein** autonomes A/B-Paar als **Replikation** des Befunds der zwölften Freigabe, mit **eigenen** Budgets (12/12/24) und **eigenem** Ledger; dieser Lauf ist **BLOCKED** vor dem ersten externen Request ausgegangen, weil der qualifizierte Host `omp/18.20.3` auf diesem Rechner nicht mehr vorhanden ist — **0** externe Requests (siehe „Die dreizehnte E3-Freigabe vom 17.11.2026 — Autonome Replikation").
**E3 ist am 17.11.2026 ein vierzehntes Mal ausdrücklich erteilt** — eigenständig, für **ein** autonomes A/B-Paar für R14 Task A gegen die MiniMax-M3-Subscription-Route mit **12 Requests je Arm** und **24 Requests insgesamt**, auf der **neu qualifizierten Runtime `omp/18.22.0`** (SHA-256 `3987213b…d87569d7`) mit **eigenem** Ledger, **deaktiviertem Auto-Update** und **deklarierter Capability** (siehe „Die vierzehnte E3-Freigabe vom 17.11.2026 — Autonome Replikation auf 18.22.0"). **Dieser Lauf ist durchgeführt**: **10** externe Requests (**4** in Arm A, **6** in Arm B — **10 von 24**), die Behandlung war isoliert und **beide** Arme lösten die Aufgabe; der Vergleich ist **Klasse 4** (`live-4-ungueltiger-vergleich`), weil ein Request des Bypass-Arms keine Provider-Usage meldete — die exakte Tokenänderung bleibt **UNKNOWN**, und die Richtung der zwölften Freigabe ist **nicht repliziert** (siehe „Der Lauf der vierzehnten Freigabe — Ergebnis vom 17.11.2026"). **E3 Nr. 13 bleibt als BLOCKED mit null externen Requests dokumentiert und wird nicht übertragen.**

**Stand:** 2026-11-17 · Bezug: Frontier-Entscheidung vom 2026-11-10 (Resolution-Kommentare auf Issues #7, #8 und #9); E3-Freigabe vom 2026-11-15, E3-Erweiterung vom 2026-11-15, **dritte E3-Freigabe vom 15.11.2026**, **vierte E3-Freigabe vom 15.11.2026**, **fünfte E3-Freigabe vom 16.11.2026**, **sechste E3-Freigabe vom 16.11.2026**, **siebte E3-Freigabe vom 16.11.2026**, **achte E3-Freigabe vom 16.11.2026**, **neunte E3-Freigabe vom 16.11.2026** und **zehnte E3-Freigabe vom 16.11.2026**, **elfte E3-Freigabe vom 16.11.2026**, **zwölfte E3-Freigabe vom 16.11.2026**, **dreizehnte E3-Freigabe vom 17.11.2026** und **vierzehnte E3-Freigabe vom 17.11.2026** (Kontoinhaber, ausdrückliche Zustimmung in der Chat-Unterhaltung).

**Statuswerte:** `nicht erteilt` — der Regelfall. `erteilt` — nur mit Datum und Freigebender Person; eine Freigabe kann **eingeschränkt** sein, und die Einschränkung ist Teil des Eintrags. Eine eingeschränkte Freigabe erlaubt **genau** den benannten Umfang und **nichts** darüber hinaus.

---

## Abhängigkeiten

| ID | Abhängigkeit | Wo sie gebraucht wird | Wer entscheidet | Status | Wirkung, wenn sie ausbleibt |
|---|---|---|---|---|---|
| **E1** | **M1 — Zugang zu tatsächlichen Abo-Abrechnungsdaten** für den Benchmark-Zeitraum (ChatGPT, Claude, MiniMax, OpenCode Go, Ollama Cloud). Einzige Quelle für die Kostenklasse `actual`. | Issue #7 Frage 3 (M1); Klasse `actual` nach `docs/research/05-cost-measurement.md` §4.1; die Verifikation von Hypothese H-15 | **Mensch** (Besitzer der Abo-Konten) | **nicht erteilt** | Jede Kostenklasse bleibt `calculated` oder `estimated`. Das 15-%-Ziel bleibt **unverifiziert**; eine Aussage über tatsächliche Kostensenkung ist unzulässig (`docs/research/05-cost-measurement.md` §7). Tokenreduktion bleibt messbar, ist aber **keine** Kostenersparnis. |
| **E2** | **M5 — Gateway-Aufzeichnung** (`REQUEST_RECORDING_*`): die Aufzeichnung enthält Request-Bodies und damit potenziell vertrauliche Inhalte. | Issue #7 Frage 3 (M5); die Gateway-Historie als Quelle für `routing_tier`, `fallback_index`, `auth_type`, `cost_usd` je Attempt (`docs/research/05-cost-measurement.md` §1.2) | **Mensch** (Datenschutz-/Zugriffsentscheidung) | **nicht erteilt** | Die Gateway-Datenbank bleibt von hier **nicht lesbar**. Route- und Fallback-Auswertung erfolgt nur über die `X-Manifest-*`-Header pro Response, die der Agent **nicht** persistiert — die Zuordnung ist loses Material (`docs/research/05-cost-measurement.md` §7). |
| **E3** | **Kostenpflichtige API-Aufrufe** gegen Gateway oder Provider. | Issue #11 (Live-Messlauf); die Live-Ziele L1–L8 (`docs/research/07-pi-lauffaehigkeit.md §4`) | **Mensch** (Budget- und Erlaubnisentscheidung) | **erteilt — eingeschränkt, 15.11.2026** (Kontoinhaber); **elftes Mal erteilt am 16.11.2026**, eigenständig für **ein** autonomes A/B-Paar für R14 Task A gegen die MiniMax-M3-Subscription-Route, mit **ausdrücklich akzeptiertem** Zusatzkostenrisiko und der **bestätigten** Obergrenze von **12 Requests je Arm** und **24 Requests insgesamt** (Kontoinhaber); **erweitert am 15.11.2026** um ein weiteres A/B-Paar für die Restore-Fix-Prüfung (Kontoinhaber); **drittes Mal erteilt am 15.11.2026**, eigenständig für ein A/B-Paar mit der R3-Log-Aufgabe `tk14-r3-log` (Kontoinhaber); **viertes Mal erteilt am 15.11.2026**, eigenständig für ein weiteres A/B-Paar mit derselben R3-Log-Aufgabe `tk14-r3-log` (Kontoinhaber); **fünftes Mal erteilt am 16.11.2026**, eigenständig für maximal **zwei** unabhängige A/B-Aufgabenpaare mit derselben R3-Log-Aufgabe `tk14-r3-log` (Kontoinhaber); **sechstes Mal erteilt am 16.11.2026**, eigenständig für genau **ein** kontrolliertes A/B-Paar über den R10-Replay-Einstiegspunkt (Kontoinhaber); **siebtes Mal erteilt am 16.11.2026**, eigenständig für genau **ein** kontrolliertes Context-Replay-Paar über denselben Einstiegspunkt (Kontoinhaber); **achtes Mal erteilt am 16.11.2026**, eigenständig für genau **ein** kontrolliertes A/B-Paar über den budgetierten R10/R11-Transport mit maximal **zwei** Modellaufrufen (Kontoinhaber); **neuntes Mal erteilt am 16.11.2026**, eigenständig für genau **ein** kontrolliertes A/B-Paar über den budgetierten R10/R11/R12-Transport mit maximal **zwei** Modellaufrufen (Kontoinhaber); **zehntes Mal erteilt am 16.11.2026**, eigenständig für maximal **drei** kontrollierte A/B-Paare über den R13-Einstiegspunkt (`scripts/tk14-r13-reproducibility.mjs`) mit maximal **sechs** Modellaufrufen über das **persistente** Egress-Budget (Kontoinhaber); **zwölftes Mal erteilt am 16.11.2026**, eigenständig für **ein** autonomes A/B-Paar für R14 Task A gegen dieselbe Route mit **12 Requests je Arm** und **24 Requests insgesamt**, mit der Pflicht, die **Isolation der Behandlung** vor dem ersten externen Request nachzuweisen (Kontoinhaber); **dreizehntes Mal erteilt am 17.11.2026**, eigenständig für **ein** autonomes A/B-Paar für R14 Task A gegen dieselbe Route mit **12 Requests je Arm** und **24 Requests insgesamt**, mit **eigenen** Budgets und **eigenem** Ledger (`artifacts/tk14-e3-13/egress-ledger`); dieser Lauf ist **BLOCKED** vor dem ersten externen Request ausgegangen, weil der qualifizierte Host `omp/18.20.3` auf diesem Rechner nicht mehr vorhanden ist (Kontoinhaber) | Freigegeben ist: **ein** A/B-Aufgabenpaar (15.11.2026), **genau ein weiteres** A/B-Aufgabenpaar (E3-Erweiterung vom 15.11.2026), **genau ein** A/B-Aufgabenpaar mit der R3-Log-Aufgabe (dritte E3-Freigabe vom 15.11.2026), **genau ein weiteres** A/B-Aufgabenpaar mit derselben R3-Log-Aufgabe (vierte E3-Freigabe vom 15.11.2026), **maximal zwei** unabhängige A/B-Aufgabenpaare mit derselben R3-Log-Aufgabe (fünfte E3-Freigabe vom 16.11.2026) — alle gegen dieselbe Route `manifest/minimax/MiniMax-M3-subscription`, OMP 18.20.2, Gateway `http://100.64.0.10:2100/v1`, **keine** metered Fallback-Routen. Das zweite Paar gilt **ausschließlich** der bestehenden `add100.ts`-Aufgabe, das dritte, das vierte und das fünfte **ausschließlich** der R3-Log-Aufgabe. Die **sechste**, **siebte**, **achte** und **neunte** Freigabe betreffen den **R10-Context-Replay** — einen eigenen Einstiegspunkt (`scripts/tk14-controlled-context-replay.mjs`), **kein** A/B-Paar des autonomen Piloten — gegen dieselbe Route und dasselbe Gateway, mit `omp/18.20.3`. Die sechste ist **verbraucht** (BLOCKED vor dem ersten Provideraufruf), die siebte hat **keinen gültigen Vergleich** geliefert, die achte ebenfalls **keinen gültigen Vergleich** geliefert, und die neunte hat eine **kontrollierte Tokenersparnis** gezeigt — **jeweils verbraucht**. Die **zehnte** Freigabe betrifft den **R13-Reproduzierbarkeitsversuch** (`scripts/tk14-r13-reproducibility.mjs`): maximal **drei** Paare, maximal **sechs** Modellaufrufe, ein Request je Arm, über das **persistente** Egress-Budget; sie ist **verbraucht** (Ergebnis: reproduzierte Tokenersparnis in **3 von 3** gültigen Paaren). Die **elfte** Freigabe betrifft den **autonomen Live-Lauf** (`scripts/tk14-r15-controlled-run.mjs --live`): genau **ein** A/B-Paar für R14 Task A, `--no-skills`, die **MiniMax-M3-Subscription-Route** über den freigegebenen Tailscale-Gateway, mit **12 Requests je Arm** und **24 Requests insgesamt**; beide Grenzen sind **je Arm durchgesetzt** und an dieselbe Freigabe und dieselbe Experimentidentität gebunden. Die **zwölfte** Freigabe betrifft denselben **autonomen Live-Lauf** mit dem **isolierten** Treatment: genau **ein** A/B-Paar für R14 Task A, `--no-skills`, dieselbe Route, **12 Requests je Arm** und **24 Requests insgesamt**, mit **eigenem** Ledger (`artifacts/tk14-e3-12/egress-ledger`) und **eigener** Experimentidentität — das verbrauchte Ledger der elften Freigabe wird mit `MCO_R11_EGRESS_LEDGER_MISMATCH` abgewiesen, und ein kontaminierter Bypass-Arm verweigert den **Start** vor jedem externen Request. Die **dreizehnte** Freigabe wiederholt denselben **autonomen Live-Lauf** als **Replikation**: genau **ein** A/B-Paar für R14 Task A, `--no-skills`, dieselbe Route, **12 Requests je Arm** und **24 Requests insgesamt**, mit **eigenen** Budgets (`artifacts/tk14-e3-13/egress-ledger`) und **eigener** Experimentidentität; sie ist **verbraucht**, **ohne** dass ein Paar gefahren wurde — der Preflight stoppte am Gate des qualifizierten Hosts (`omp/18.20.3` mit dem SHA-256 `753c705d…` ist auf diesem Rechner nicht mehr vorhanden), es gingen **0** externe Requests über die Leitung. **E1, E2 und E4–E8 bleiben nicht erteilt**; eine **allgemeine** Provider-, Aufgaben- oder Routenfreigabe ist **nicht** erteilt. Das ausdrücklich akzeptierte Restrisiko möglicher nutzungsabhängiger Kosten oberhalb des Subscription-Kontingents gilt für **jedes** dieser freigegebenen Paare (Bedingung 8 der eingeschränkten Freigabe). Die Live-Ziele L1–L8 bleiben bis auf den gemessenen Tokenvergleich **ungemessen**; jede Kostenaussage bleibt `calculated` oder `estimated`, H-15 bleibt `unverified_no_actual_source`. |
| **E4** | **Signing-Ausgaben** — Apple Developer Program (99 USD/Jahr) und/oder Windows-Cloud-Signing-Dienst (Hardware-Kryptomodul, FIPS 140-2 L2). | Issue #9 Frage 8 (entschieden: **A** — im MVP **nicht finanziert**); Trigger für die Umstellung zum Release-Gate | **Mensch** (Budgetentscheidung) | **nicht erteilt** | Kein Release-Gate für Signing. MCO ist im MVP **nicht signiert und nicht notarisiert**; Gatekeeper- und SmartScreen-Rückfragen sind **erwartetes Verhalten und kein Fehlerindikator** und müssen in README und Install-Doku stehen (`docs/planning/draft-05-laufzeit-storage-ci.md` §10.2). |
| **E5** | **Installation zusätzlicher Abhängigkeiten auf produktiven Systemen.** Enthält: `typescript` (Build/Typprüfung), **`esbuild`** (bevorzugter Bundler — Issue #9 Frage 9, entschieden: **A**; Installation benötigt eine explizite Ausführungsfreigabe), optional `better-sqlite3` (Fallback-Store-Backend). | Issue #9 Frage 9; Build der OMP-Extension; `docs/planning/draft-05-laufzeit-storage-ci.md` §9.2 | **Mensch** (Ausführungsfreigabe) | **nicht erteilt** | Kein Build der OMP-Extension und keine Typprüfung. Der Kern bleibt mit **TypeScript + `node:test`** allein baubar; `node:sqlite` und `node:test` sind eingebaut und brauchen **0 Installationen**, der dateibasierte Store ist dependency-frei. |
| **E6** | **Rechtliche Bestätigung einer Lizenzinterpretation** — die Abweichung der Upstream-`LICENSE` vom kanonischen Apache-2.0-Text (`LICENSE:51`: „submitted to **the** Licensor…"). **Die Kompress-Modellgewichte bleiben ausgeschlossen** (Entscheidung 9.3 = **A**: nicht herunterladen, nicht laden, auch nicht zur Offline-Evaluation). | Issue #9 Frage 2; Apache-2.0-Pflichten (LICENSE wortgleich, NOTICE, Kennzeichnung geänderter Dateien, keine Marke) | **Mensch** (Legal) | **nicht erteilt** | Die Datei `LICENSE-Headroom` wird **unverändert** weitergegeben und das kanonische `LICENSE-APACHE-2.0.txt` daneben gestellt. Die rechtliche Prüfung wird **nicht** durch die technische Entscheidung ersetzt — die Veröffentlichung bleibt bis zur Bestätigung blockiert, **nicht** die Entscheidung. |
| **E7** | **Benennung des Windows-Testverantwortlichen und seines Stellvertreters.** | Issue #9 Frage 10 (entschieden: **B** — Format, Umfang, Rhythmus und Ort der manuellen Windows-Client-Matrix werden jetzt **verbindlich spezifiziert**, der Prüfer ist **noch nicht bestätigt**); der Ort ist `docs/compliance/windows-client-matrix.md` | **Mensch** (Benennung) | **nicht erteilt** | Die manuelle Client-Matrix bleibt **unbesetzt**. Ein Server-Runner ist **kein** Nachweis für die Unterstützung von Windows-10/11-Clients (`windows-latest` ist Windows Server 2025, läuft als Administrator mit deaktiviertem UAC). Bis zur Benennung darf **kein** Release „Windows 10/11 unterstützt" behaupten. |
| **E8** | **Verifikation des Rechts zur Nutzung des npm-Scopes `@mco`** vor einer Veröffentlichung. | Issue #9 Frage 6 (entschieden: **A** — GitHub Packages privat, scoped `@mco/*`; Scope-Verfügbarkeit vor dem ersten Publish prüfen) | **Mensch** (Scope-Registrierung / Namensprüfung) | **nicht erteilt** | Keine Veröffentlichung unter `@mco/*`. Die Verfügbarkeit der **unscoped** Namen ist ebenfalls ungeprüft; die Prüfung ist mangels erlaubtem externen Netzwerkzugriffs nicht durchgeführt. Ein Publish erfolgt erst nach der Verifikation. |

---

## Voraussetzung für welchen Meilenstein

| Meilenstein | Voraussetzung | Wirkung bei fehlender Freigabe |
|---|---|---|
| Erster OMP-Adapter-Build | **E5** (`typescript`, `esbuild`) | Kein Build der gebündelten OMP-Extension; der Kern bleibt testbar, der Adapter-Build wartet. |
| Erster Apply-Modus-Lauf mit persistiertem Original | keine externe Freigabe nötig — E5 betrifft nur den **Build**; der Store selbst ist dependency-frei | Kein Einspruch. Die Spezifikation bleibt umsetzbar. |
| Jede `actual`-Kostenaussage | **E1** und **E3** | Jede Kostenaussage bleibt `calculated` oder `estimated`; die 13 unzulässigen Formulierungen aus `docs/research/05-cost-measurement.md` §7 bleiben **wortgleich** bestehen. |
| Jede Live-Aussage (Cache-Treffer, echte Kosten, Anthropic-Wire, Modellqualität) | **E3** | Die **vierzehnte** eingeschränkte E3-Freigabe (vier vom 15.11.2026, acht vom 16.11.2026, zwei vom 17.11.2026) deckt **nur** den Tokenvergleich von Laborpiloten ab — je **einem** Paar, die fünfte von höchstens **zwei**, die achte und die neunte von höchstens **zwei** Modellaufrufen, die zehnte von höchstens **sechs** Modellaufrufen und die elfte bis **vierzehnte** von höchstens **24** Modellaufrufen über das zentrale Egress-Budget mit **zwei** durchgesetzten Arm-Budgets. Cache-Treffer, echte Kosten, Anthropic-Wire und Modellqualität bleiben **ungemessen**. |
| Route-/Fallback-Auswertung aus der Gateway-Historie | **E2** | Auswertung nur über die `X-Manifest-*`-Header pro Response ohne persistierte Zuordnung. |
| Veröffentlichung der npm-Pakete | **E8** und **E6** | Keine Veröffentlichung; die Pakete bleiben privat. |
| Erster Release mit der Aussage „Windows 10/11 unterstützt" | **E7** | Die Aussage wird **nicht** getroffen; die Abdeckungslücke ist ehrlich zu dokumentieren. |
| Ein Release-Gate für Signing | **E4** | Kein Release-Gate; MCO bleibt im MVP **nicht signiert und nicht notarisiert**, mit dokumentierter Auslösebedingung. |

---

## Abgrenzung

- Die hier geführten Punkte sind **Freigaben von außen**: Geld, Zugang, Organisation, Legal, Ausführungsrecht. Sie sind **nicht** Gegenstand der technischen Analyse und **nicht** durch eine weitere Recherche lösbar.
- Ein Eintrag mit Status `nicht erteilt` bedeutet **nicht**, dass die betreffende Handlung verboten wäre — sie bedeutet, dass sie **nicht freigegeben** ist und daher **nicht** erfolgt.
- Diese Liste wird **nur** bei einer ausdrücklichen menschlichen Freigabe geändert. Änderungen an technischen Entscheidungen gehören in die jeweiligen Tracker-Tickets, nicht hierher.

---

## Die eingeschränkte E3-Freigabe vom 15.11.2026

**Freigebende Person:** Kontoinhaber — ausdrückliche Zustimmung in der
Chat-Unterhaltung vom **15.11.2026**.

**Freigabeumfang:** **ein** A/B-Aufgabenpaar mit der Subscription-Route
`manifest/minimax/MiniMax-M3-subscription`. Weitere Aufgabenpaare erst nach
Auswertung dieses Kontrollpunkts.

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Nur** ein isolierter synthetischer Laborpilot | ein Lauf, synthetische Aufgaben, isolierte Verzeichnisse, kein produktiver Store, keine produktive Installation |
| 2 | **Nur** OMP 18.20.2 | `APPROVED_OMP_VERSION` des Release-Gates (`packages/mco-adapter-omp/src/tk12-release-gate.js`); eine andere Hostversion ist **nicht** freigegeben |
| 3 | **Nur** `manifest/minimax/MiniMax-M3-subscription` | genau eine Modellroute; die Route wird vor dem Lauf gepinnt und nach jeder Response geprüft. **Ersatzroute** zu `manifest/openai/gpt-5.6-terra-subscription` vom 15.11.2026: Terra, Luna und Sol teilen **ein** OpenAI-/ChatGPT-Subscription-Kontingent und waren am 15.11.2026 mit `429 usage_limit_reached` geschlossen (Begründung: `docs/development/e3-live-ab-run.md` §4, „Warum diese Route und nicht Terra"). MiniMax M3 gehört einem **anderen** Anbieter (`owned_by: minimax`) und hat ein **eigenes** Kontingent (Katalogbeleg: `docs/development/e3-live-ab-run.md` §4, Gate 4) |
| 4 | **Nur** Gateway `http://100.64.0.10:2100/v1` | die einzige freigegebene Zieladresse; HTTP nur über die dokumentierte Ausnahme mit Tailscale-Nachweis |
| 5 | **Keine** metered Fallback-Routen | ein Fallback auf eine nutzungsabhängig abgerechnete Route bricht den Lauf ab (`PILOT_ROUTE_FALLBACK_REJECTED`) |
| 6 | **Keine** Freigabe für E1, E2, E4–E8 | diese fünf Freigaben bleiben `nicht erteilt`; keine Abo-Rechnung, keine Gateway-Historie, kein Signing, keine Installation zusätzlicher Abhängigkeiten, keine Rechtsbestätigung, keine Windows-Testverantwortliche, keine npm-Scope-Verifikation |
| 7 | **Keine** produktive Installation oder allgemeine Provider-Freigabe | die Freigabe gilt **nicht** dem Produktiv-Adapter, **nicht** dem produktiven Benutzer-Store und **nicht** anderen Providern, Modellen, Routen oder Endpunkten |
| 8 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token, Katalogabruf `?cost=true`). Innerhalb des Plan-Kontingents ist die Route eine Abo-Route und meldet strukturell `0`; **oberhalb** des Kontingents wäre sie nutzungsabhängig. Der Kontoinhaber hat dieses Risiko am 15.11.2026 **ausdrücklich akzeptiert**. Der Pilot kann dieses Risiko **nicht** begrenzen (auf einer Flatrate-Route gibt es keinen Dollarwert, gegen den eine Grenze geprüft werden könnte — `FLAT_RATE_GAP`); die Durchsetzung des Risikos liegt beim Anbieterkontingent |

**Was die Freigabe ausdrücklich nicht ist:**

- **Keine Kostenaussage.** Die gemeldeten Kosten der Route bleiben strukturell `0`; die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt unerreichbar (E1 fehlt). Die Preisliste macht die Route **nicht** zu einer gemessenen Kostenklasse — sie macht das Kostenrisiko **real**, und dieses ist durch Bedingung 8 abgedeckt.
- **Keine allgemeine Provider-Freigabe.** E3 bleibt für alles außerhalb der Zeilen 1–5 und 8 gesperrt.
- **Kein Release-Gate.** Die produktive Autorität bleibt gesperrt; der Pilot fährt die Labor-Autorität.

**Beleg des Laufs:** `docs/development/e3-live-ab-run.md` (Gate- und
Routenprüfungen, Vergleichstabelle A/B, Restore-Verhalten).

---

## Die erweiterte E3-Freigabe vom 15.11.2026 — Restore-Fix-Retest

**Freigebende Person:** Kontoinhaber — ausdrückliche Zustimmung in der
Chat-Unterhaltung vom **15.11.2026**.

**Anlass:** Der erste Live-Lauf (`docs/development/e3-live-ab-run.md`) endete
fail-closed mit `PILOT_RESTORE_FAILED`. Die Ursache wurde vollständig
eingegrenzt: das **Modell** übermittelte die Restore-Referenz **ohne** ihre
äußeren eckigen Klammern, und der Parser verlangte sie. Die Korrektur
(Normalisierung in die kanonische Form vor jeder Prüfung) ist umgesetzt
und **offline** gegen den installierten OMP-Host bewiesen — die native
Restore-Abnahme besteht **16 von 16** Prüfungen. Was **fehlt**, ist der
**Live-Nachweis**: die gemessene Wirkung der Korrektur auf den echten
Restore und auf die Tokenzahl des Arms.

**Freigabeumfang:** **genau ein** weiteres A/B-Aufgabenpaar mit
derselben Subscription-Route `manifest/minimax/MiniMax-M3-subscription`,
**ausschließlich** für die bereits bestehende synthetische `add100.ts`-Aufgabe
des ersten Laufs.

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Genau ein** weiteres A/B-Aufgabenpaar | ein Paar, kein weiteres Paar, keine automatische Wiederholung; fällt Arm A aus, startet Arm B **nicht** |
| 2 | **Ausschließlich** die bestehende `add100.ts`-Aufgabe | dieselbe synthetische Aufgabe, dieselbe Aufgabenstellung und dieselbe Ausgangsdatei wie im ersten Live-Lauf — **keine** weiteren Aufgaben, **keine** neue Kompressionsstrategie |
| 3 | **Dieselbe** Modellroute, **dieselbes** Gateway, **derselbe** Host | `manifest/minimax/MiniMax-M3-subscription`, `http://100.64.0.10:2100/v1`, OMP 18.20.2, `--no-skills`, Parallelität 1, Timeout 300 s je Arm, maximal **20** vom Piloten gezählte Requests je Arm |
| 4 | **Keine** metered Fallback-Route, **kein** automatischer Fallback | ein Fallback oder eine Routendrift bricht den Lauf ab (`PILOT_ROUTE_FALLBACK_REJECTED`, `PILOT_ROUTE_DRIFT`) |
| 5 | **Das HTTP-Allowlist-Gate bleibt bestehen** | die Ausnahme ist an **eine** Adresse gebunden und darf **nicht** global deaktiviert werden; die Ausnahme gilt nur bei aktivem Tailscale-Nachweis |
| 6 | **Die native OMP-Restore-Abnahme läuft vor** dem ersten externen Provideraufruf | `scripts/tk12-omp-native-restore.mjs` gegen den installierten Host, Loopback-Mock, keine Zugangsdaten |
| 7 | **Unveränderte Freigabelage** für E1, E2 und E4–E8 | diese fünf Freigaben bleiben `nicht erteilt`; die Erweiterung von E3 ändert daran **nichts** |
| 8 | **Kein** Push, **kein** Merge, **keine** GitHub Actions, **keine** zusätzliche Installation, **keine** neue Entwicklungsphase | nur die lokale Dokumentation des Laufs; die Entschärfung des Auftrags endet nach dem einen Paar |

**Was die Erweiterung ausdrücklich nicht ist:**

- **Keine dritte Freigabe-Ebene.** Sie erweitert E3 um **ein** Paar; die
  Bedingungen 1–8 der eingeschränkten E3-Freigabe vom 15.11.2026 bleiben
  **wortgleich** gültig — insbesondere Bedingung 8 (akzeptiertes
  Restrisiko oberhalb des Subscription-Kontingents).
- **Keine Kostenaussage.** Unverändert: die Route meldet strukturell `0`,
  die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt
  unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`.
- **Keine Verallgemeinerung.** Ein gemessenes Paar gegen eine Route und
  eine Aufgabe belegt **nichts** über andere Aufgaben, Modelle oder Routen.
- **Keine Freigabe-Erweiterung für E1, E2, E4–E8.** Sie bleiben
  **unverändert nicht erteilt**.

**Beleg des Laufs:** `docs/development/e3-live-ab-run.md`, Abschnitt „Der
zweite Live-Lauf — Restore-Fix-Retest" (Gate- und Routenprüfungen,
A/B-Vergleichstabelle, Restore- und Wiederholungsdiagnose).

---

## Die dritte E3-Freigabe vom 15.11.2026 — Log-Kompression Effectiveness

**Freigebende Person:** Kontoinhaber (Projektinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **15.11.2026**.

**Anlass:** Die beiden bisherigen Live-Läufe haben die **Wirksamkeit der
Kompression** nicht gemessen. Der erste Lauf endete fail-closed mit
`PILOT_RESTORE_FAILED` (+78,9 % Gesamttokens); der zweite Lauf endete
ohne Abbruch, aber **ohne** jede Kompression und **ohne** Restore
(+88,0 %). Beide Läufe fuhren die synthetische `add100.ts`-Aufgabe, die
den **Umweg** misst (der Agent musste Bytes ändern und las das Original
mehrfach), nicht die **Kompression**. Der Kompressionspfad selbst ist
**offline** belegt (39 325 → 6 476 Byte, −83,5 %, alle vier Fehlerorte
und alle vier Meldungen erhalten), die R3-Log-Aufgabe ist im Live-Pilot
**auswählbar** (`--task-set tk14-r3-log`, TK-14/R4, 37/37 Prüfungen gegen
OMP 18.20.2). Was **fehlt**, ist der **Live-Nachweis** der
Tokenersparnis.

**Freigabeumfang:** **genau ein** A/B-Aufgabenpaar mit der
Subscription-Route `manifest/minimax/MiniMax-M3-subscription` und der
neuen R3-Log-Aufgabe (`--task-set tk14-r3-log`).

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Genau ein** A/B-Aufgabenpaar | ein Paar, kein weiteres Paar, **keine** automatische Wiederholung; fällt Arm A aus, startet Arm B **nicht** |
| 2 | **Ausschließlich** die R3-Log-Aufgabe `--task-set tk14-r3-log` | dieselbe Ausgangs-Fixture `test-run.log` (39 325 Byte), derselbe Prompt, dieselben Laufzeitgrenzen in beiden Armen; **keine** `add100.ts`-Aufgabe, **keine** weitere Aufgabe, **keine** neue Kompressionsstrategie |
| 3 | **Dieselbe** Modellroute, **dieselbes** Gateway, **derselbe** Host | `manifest/minimax/MiniMax-M3-subscription`, `http://100.64.0.10:2100/v1`, OMP 18.20.2, Parallelität 1, Timeout 300 s je Arm, maximal **20** vom Piloten gezählte Requests je Arm |
| 4 | **Keine** metered Fallback-Route, **kein** automatischer Fallback | ein Fallback oder eine Routendrift bricht den Lauf ab (`PILOT_ROUTE_FALLBACK_REJECTED`, `PILOT_ROUTE_DRIFT`); die Route ist vor dem Lauf gepinnt, `fallback_index = 0` |
| 5 | **Das HTTP-Allowlist-Gate bleibt bestehen** | die Ausnahme ist an **eine** Adresse gebunden und darf **nicht** global deaktiviert werden; die Ausnahme gilt nur bei aktivem Tailscale-Nachweis (`PILOT_TAILSCALE_UNVERIFIED`) |
| 6 | **Der native Offline-Preflight läuft vor** dem ersten externen Provideraufruf | OMP-Hostintegration, native Restore-Abnahme, R3- und R4-Offline-Abnahme sowie der Offline-Preflight des Piloten; bei Fehlschlag **kein** Live-Lauf |
| 7 | **Unveränderte Freigabelage** für E1, E2 und E4–E8 | diese fünf Freigaben bleiben `nicht erteilt`; die dritte E3-Freigabe ändert daran **nichts** |
| 8 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Innerhalb des Plan-Kontingents ist die Route eine Abo-Route und meldet strukturell `0`; **oberhalb** des Kontingents wäre sie nutzungsabhängig. Der Kontoinhaber hat dieses Risiko am 15.11.2026 **ausdrücklich akzeptiert**. Der Pilot kann dieses Risiko **nicht** begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent. Die Bedingungen 1–8 der eingeschränkten E3-Freigabe vom 15.11.2026 gelten **wortgleich** weiter — insbesondere Bedingung 8 dort |
| 9 | **Kein** Push, **kein** Merge, **keine** GitHub Actions, **keine** zusätzliche Installation, **keine** neue Entwicklungsphase | nur die lokale Dokumentation des Laufs; nach dem einen Paar wird **gestoppt** |
| 10 | **Keine nachträgliche Ergebnisbereinigung** | die primäre End-to-End-Tokenbilanz enthält **auch** fehlgeschlagene oder ineffektive Durchläufe; es gibt keine nachträgliche Aussortierung von Werten |

**Was die dritte Freigabe ausdrücklich nicht ist:**

- **Keine vierte Freigabe-Ebene.** Sie ist **eigenständig** für genau ein
  Paar mit der R3-Log-Aufgabe; sie erweitert den Umfang des ersten Paares
  **nicht** und erlaubt **kein** weiteres Paar.
- **Keine Kostenaussage.** Unverändert: die Route meldet strukturell `0`,
  die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt
  unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`.
- **Keine allgemeine Provider-Freigabe.** E3 bleibt für alles außerhalb
  dieses einen Paares gegen diese eine Route gesperrt.
- **Keine Verallgemeinerung.** Ein gemessenes Paar gegen eine Route und
  eine Aufgabe belegt **nichts** über andere Aufgaben, Modelle oder Routen.
- **Keine Freigabe-Erweiterung für E1, E2, E4–E8.** Sie bleiben
  **unverändert nicht erteilt**.

**Beleg des Laufs:** `docs/development/e3-live-ab-run.md`, Abschnitt „Der
dritte Live-Lauf — Log-Kompression Effectiveness" (Gate- und
Routenprüfungen, A/B-Messtabelle, Kompressions- und Restore-Diagnose).

---

## Die vierte E3-Freigabe vom 15.11.2026 — Token Effectiveness

**Freigebende Person:** Kontoinhaber (Projektinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **15.11.2026**.

**Anlass:** Der dritte Live-Lauf hat **keine** A/B-Messung geliefert:
**Arm A brach ab** (`PILOT_OMP_FAILED` — der Host erkannte eine
Denkschleife des Modells und erschöpfte das Wiederholungsbudget), **Arm B
wurde nicht gestartet**. Die drei Ursachenfragen dieses Abbruchs sind
inzwischen **beantwortet** und **offline** gegen den installierten
OMP-Host belegt (TK-14/R5): der Readiness-Platzhalter der ersten beiden
Aufrufe war ein **vom Modell selbst gesetzter** `name`-/`ready`-Block,
der den Host dazu brachte, den Aufruf als **überwachten Dienst** zu
behandeln; die elf leeren Antworten waren **lokale Loop-Guard-Abbrüche**
des Hosts, keine leeren Provider-Antworten; und die **Usage** eines
abbrechenden Arms ging durch die Reihenfolge der Abrechnung verloren
(Korrektur: die Abrechnung steht **vor** den Abbruchprüfungen). Die
Flakiness der Offline-Abnahme ist aufgeklärt und behoben (TK-14/R6: der
Host hängt `Wall time: N.NN seconds` an eigene Bash-Ergebnisse; die
Abnahme vergleicht jetzt **Round-Trip** und **Payload** getrennt). Der
Pilot beweist außerdem **vor** dem Modelllauf, dass die Aufgabenbytes im
Workspace des Arms liegen (`proveTaskReadiness`). Was **fehlt**, ist
weiterhin der **Live-Nachweis** der Tokenwirkung der Log-Kompression.

**Freigabeumfang:** **genau ein** A/B-Aufgabenpaar mit der
Subscription-Route `manifest/minimax/MiniMax-M3-subscription` und der
R3-Log-Aufgabe (`--task-set tk14-r3-log`).

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Genau ein** A/B-Paar | ein Paar, kein weiteres Paar, **keine** automatische Wiederholung; fällt Arm A aus, startet Arm B **nicht** |
| 2 | **Ausschließlich** die R3-Log-Aufgabe `--task-set tk14-r3-log` | dieselbe Ausgangs-Fixture `test-run.log` (39 325 Byte), derselbe Prompt, dieselben Laufzeitgrenzen in beiden Armen; **keine** `add100.ts`-Aufgabe, **keine** weitere Aufgabe, **keine** neue Kompressionsstrategie |
| 3 | **Dieselbe** Modellroute, **dieselbes** Gateway, **derselbe** Host | `manifest/minimax/MiniMax-M3-subscription`, `http://100.64.0.10:2100/v1`, OMP 18.20.2, Parallelität 1, Timeout 300 s je Arm, maximal **20** vom Piloten gezählte Requests je Arm |
| 4 | **Keine** metered Fallback-Route, **kein** automatischer Fallback | ein Fallback oder eine Routendrift bricht den Lauf ab (`PILOT_ROUTE_FALLBACK_REJECTED`, `PILOT_ROUTE_DRIFT`); die Route ist vor dem Lauf gepinnt, `fallback_index = 0` |
| 5 | **Das HTTP-Allowlist-Gate bleibt bestehen** | die Ausnahme ist an **eine** Adresse gebunden und darf **nicht** global deaktiviert werden; die Ausnahme gilt nur bei aktivem Tailscale-Nachweis (`PILOT_TAILSCALE_UNVERIFIED`) |
| 6 | **Der native Offline-Preflight läuft vor** dem ersten externen Provideraufruf | OMP-Hostintegration, native Restore-Abnahme, R3- und R4-Offline-Abnahme sowie der Offline-Preflight des Piloten; bei Fehlschlag **kein** Live-Lauf |
| 7 | **Unveränderte Freigabelage** für E1, E2 und E4–E8 | diese fünf Freigaben bleiben **nicht erteilt**; die vierte E3-Freigabe ändert daran **nichts** |
| 8 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Innerhalb des Plan-Kontingents ist die Route eine Abo-Route und meldet strukturell `0`; **oberhalb** des Kontingents wäre sie nutzungsabhängig. Der Kontoinhaber hat dieses Risiko am 15.11.2026 **ausdrücklich akzeptiert**. Der Pilot kann dieses Risiko **nicht** begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent. Die Bedingungen 1–8 der eingeschränkten E3-Freigabe vom 15.11.2026 gelten **wortgleich** weiter — insbesondere Bedingung 8 dort |
| 9 | **Kein** Push, **kein** Merge, **keine** GitHub Actions, **keine** zusätzliche Installation, **keine** neue Entwicklungsphase | nur die lokale Dokumentation des Laufs; nach dem einen Paar wird **gestoppt** |
| 10 | **Keine nachträgliche Ergebnisbereinigung** | die primäre End-to-End-Tokenbilanz enthält **auch** fehlgeschlagene oder ineffektive Durchläufe; ein **nicht gemeldeter** Verbrauch bleibt **unbekannt**, nicht null |
| 11 | **Zusätzlich überwachte Signale** | neben den bestehenden Tokenmetriken werden erfasst: Kompressionsaktivierungen und veröffentlichte Referenzen, erfolgreiche und fehlgeschlagene Restores, wiederholte Originalzugriffe, die **vom Modell erzeugten** Werkzeugargumente (insbesondere `name` und `ready`), die **Host-Kompaktierung** (`handoff` oder `shake`) einschließlich Kontextgröße und Schwelle, Thinking-Loop-Abbrüche und Retries sowie fehlende oder unvollständige Provider-Usage. **Keine vertraulichen Rohinhalte** werden protokolliert |

**Was die vierte Freigabe ausdrücklich nicht ist:**

- **Keine fünfte Freigabe-Ebene.** Sie ist **eigenständig** für genau ein
  Paar mit der R3-Log-Aufgabe; sie erweitert den Umfang der früheren Paare
  **nicht** und erlaubt **kein** weiteres Paar.
- **Keine Kostenaussage.** Unverändert: die Route meldet strukturell `0`,
  die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt
  unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`.
- **Keine allgemeine Provider-Freigabe.** E3 bleibt für alles außerhalb
  dieses einen Paares gegen diese eine Route gesperrt.
- **Keine Verallgemeinerung.** Ein gemessenes Paar gegen eine Route und
  eine Aufgabe belegt **nichts** über andere Aufgaben, Modelle oder Routen.
- **Keine Freigabe-Erweiterung für E1, E2, E4–E8.** Sie bleiben
  **unverändert nicht erteilt**.

**Beleg des Laufs:** `docs/development/e3-live-ab-run.md`, Abschnitt „Der
vierte Live-Lauf — Token Effectiveness".

## Die fünfte E3-Freigabe vom 16.11.2026 — Reproduzierbare Tokenmessung

**Freigebende Person:** Kontoinhaber (Projektinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **16.11.2026**.

**Anlass:** Der vierte Live-Lauf hat **beide** Arme gefahren, **beide**
Arme haben die vier Fehlerorte und die vier Fehlermeldungen **richtig**
erkannt, und die Provider-Usage war in **beiden** Armen vollständig —
aber in Arm B wurde **kein** Werkzeugergebnis komprimiert, und der Pilot
brach am Gate `PILOT_COMPRESSION_UNUSED` ab. Die Tokenbilanz dieses Laufs
misst damit **nicht** die Kompressionswirkung. Zwei Ursachen sind seither
behoben und **offline** abgenommen (TK-14/R7): das Kompressions-Gate war
für die Log-Aufgabe **blind** (es kannte nur einen Marker und nur die
Datei der Listingsaufgabe) und hätte eine funktionierende Log-Kompression
als „angewandt, aber nicht benutzt" abgewiesen; und der Pilot veröffentlicht
den Arm-Eintrag jetzt **vor** dem Gate und behält seinen strukturierten
Trace. Damit ist der Live-Nachweis **nicht mehr** durch eine verlorene
Diagnose blockiert. Was **fehlt**, ist die **messtechnische** Voraussetzung:
**zwei** Paare, weil ein einzelnes Paar die Streuung des Modells nicht von
einem Effekt trennt.

**Freigabeumfang:** **maximal zwei** unabhängige A/B-Aufgabenpaare mit der
Subscription-Route `manifest/minimax/MiniMax-M3-subscription` und der
R3-Log-Aufgabe (`--task-set tk14-r3-log`).

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Maximal zwei** unabhängige A/B-Paare | zwei Paare, kein drittes Paar, **keine** automatische Wiederholung; fällt Arm A aus, startet Arm B **nicht** |
| 2 | **Paar 2 nur nach vollständig erfolgreichem Paar 1** | Paar 2 beginnt nur, wenn Paar 1 ohne Abbruch durchgelaufen ist: Arm A **und** Arm B gelöst, die Kompression in Arm B **angewandt** und vom Host **empfangen**, kein Sicherheits- oder Qualitätsgate fehlgeschlagen. Wird in Arm B nichts komprimiert oder schlägt ein Gate fehl, wird der Befund **gesichert** und **kein** weiterer Versuch gestartet |
| 3 | **Ausschließlich** die R3-Log-Aufgabe `--task-set tk14-r3-log` | dieselbe Ausgangs-Fixture `test-run.log` (39 325 Byte, SHA-256 `189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3`) in **beiden** Paaren, derselbe Prompt, dieselben Laufzeitgrenzen in **allen vier** Armen; **keine** `add100.ts`-Aufgabe, **keine** weitere Aufgabe, **keine** neue Kompressionsstrategie |
| 4 | **Frische** Agent-Sessions und Stores je Paar | jedes Paar bekommt eigene Agent-Verzeichnisse, eigene Stores und eigene Workspaces; kein Zustand des ersten Paars ist im zweiten sichtbar |
| 5 | **Identische** Modellroute, Aufgabe, Ausgangsdaten und Laufzeitgrenzen | `manifest/minimax/MiniMax-M3-subscription`, `http://100.64.0.10:2100/v1`, OMP 18.20.2, Parallelität 1, Timeout 300 s je Arm, maximal **20** vom Piloten gezählte Requests je Arm — in **allen vier** Armen |
| 6 | **Keine** metered Fallback-Route, **kein** automatischer Fallback | ein Fallback oder eine Routendrift bricht den Lauf ab (`PILOT_ROUTE_FALLBACK_REJECTED`, `PILOT_ROUTE_DRIFT`); die Route ist vor dem Lauf gepinnt, `fallback_index = 0` |
| 7 | **Das HTTP-Allowlist-Gate bleibt bestehen** | die Ausnahme ist an **eine** Adresse gebunden und darf **nicht** global deaktiviert werden; die Ausnahme gilt nur bei aktivem Tailscale-Nachweis (`PILOT_TAILSCALE_UNVERIFIED`) |
| 8 | **Der native Offline-Preflight läuft vor** dem ersten externen Provideraufruf | OMP-Hostintegration, native Restore-Abnahme, R3- und R4-Offline-Abnahme, die R7-Negativtests, der Offline-Preflight des Piloten und der Nachweis des Task-Selektors; bei Fehlschlag **kein** Live-Lauf |
| 9 | **Unveränderte Freigabelage** für E1, E2 und E4–E8 | diese fünf Freigaben bleiben `nicht erteilt`; die fünfte E3-Freigabe ändert daran **nichts** |
| 10 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Innerhalb des Plan-Kontingents ist die Route eine Abo-Route und meldet strukturell `0`; **oberhalb** des Kontingents wäre sie nutzungsabhängig. Der Kontoinhaber hat dieses Risiko am 16.11.2026 **ausdrücklich akzeptiert**. Der Pilot kann dieses Risiko **nicht** begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent. Die Bedingungen 1–8 der eingeschränkten E3-Freigabe vom 15.11.2026 gelten **wortgleich** weiter — insbesondere Bedingung 8 dort |
| 11 | **Keine nachträgliche Ergebnisbereinigung** | die primäre End-to-End-Tokenbilanz enthält **auch** ungültige und fehlgeschlagene Läufe mit ihren **vollständig verfügbaren** Tokenwerten; es gibt keine nachträgliche Aussortierung von Werten. Eine fehlende Provider-Usage bleibt **UNKNOWN**, nicht null |
| 12 | **Kein** Push, **kein** Merge, **keine** GitHub Actions, **keine** zusätzliche Installation, **keine** neue Entwicklungsphase | nur die lokale Dokumentation des Laufs; nach den zwei Paaren wird **gestoppt** |

**Was die fünfte Freigabe ausdrücklich nicht ist:**

- **Keine sechste Freigabe-Ebene.** Sie ist **eigenständig** für maximal zwei
  Paare mit der R3-Log-Aufgabe; sie erweitert den Umfang der früheren Paare
  **nicht** und erlaubt **kein** weiteres Paar.
- **Keine Kostenaussage.** Unverändert: die Route meldet strukturell `0`,
  die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt
  unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`.
- **Keine allgemeine Provider-Freigabe.** E3 bleibt für alles außerhalb
  dieser zwei Paare gegen diese eine Route gesperrt.
- **Keine Verallgemeinerung.** Zwei gemessene Paare gegen eine Route und
  eine Aufgabe belegen **nichts** über andere Aufgaben, Modelle oder Routen
  und **keine** statistische Signifikanz.
- **Keine Freigabe-Erweiterung für E1, E2, E4–E8.** Sie bleiben
  **unverändert nicht erteilt**.

**Beleg des Laufs:** `docs/development/e3-live-ab-run.md`, Abschnitt „Der
fünfte Live-Lauf — Reproduzierbare Tokenmessung".

## Die sechste E3-Freigabe vom 16.11.2026 — Kontrollierter Realmodell-A/B

**Freigebende Person:** Kontoinhaber (Projektinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **16.11.2026**.

**Anlass:** Die fünfte Freigabe hat **ein** Paar gefahren, aber dieser Lauf
konnte den Kompressionseffekt **nicht** vom Modellstreuungseffekt trennen:
Arm A las das Log in **2**, Arm B in **17** Werkzeugaufrufen, und die
Divergenz begann **vor dem ersten Logbyte**
(`docs/development/e3-live-ab-run.md` §39). Die sechste Freigabe verlangt
deshalb einen **kontrollierten** Vergleich: **dieselbe festgelegte
Werkzeugfolge** in beiden Armen, damit die Tokendifferenz die Kompression
misst und nicht den Lesestil des Modells. Sie verlangt **nicht** ein
weiteres Paar mit freier Werkzeugwahl — das ist der fünfte Lauf gewesen.

**Freigabeumfang:** **genau ein** kontrolliertes A/B-Paar mit der
Subscription-Route `manifest/minimax/MiniMax-M3-subscription` und der
R3-Log-Aufgabe (`--task-set tk14-r3-log`).

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Kritischer Preflight: kontrollierter Werkzeugpfad** | vor **jedem** Provider-Aufruf ist zu prüfen, ob der bestehende Realmodell-Pilot einen kontrollierten Werkzeugpfad **tatsächlich ausführen** kann: identischer Ausgangsprompt, identische Log-Fixture (39 325 Byte, SHA-256 `189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3`), gleiche **festgelegte** Werkzeugfolge in beiden Armen, derselbe Werkzeugaufruf und dieselben ursprünglichen Host-Ausgabebytes, MCO als einzige beabsichtigte experimentelle Änderung, frische isolierte Sessions und Stores, gleiche Modellroute und Laufzeitgrenzen. Der Ablauf ist vor dem Live-Lauf durch einen nativen Loopback-Mock zu belegen. **Falls die Realmodell-Infrastruktur diesen Modus nicht unterstützt: BLOCKED melden, keinen Provider-Aufruf starten und die fehlende Verdrahtung konkret benennen.** Eine autonome Werkzeugwahl wird **nicht** als kontrollierter Vergleich ausgegeben |
| 2 | **Versions- und Sicherheitsprüfung vor jedem Providerzugriff** | `omp/18.20.3`; SHA-256 des ausgeführten Binary `753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`; native Hostintegration und Restore PASS; referenzgebundenes Multi-Original-Restore-Gate PASS; gepinnte MiniMax-Subscription-Route mit `fallback_index: 0`; Tailscale-Peer und exakte HTTP-Allowlist; E3-Freigabegates sowie Request-/Timeout-Grenzen; R7/R8-Evidence-Lifecycle. Bei Abweichung wird vor dem Providerzugriff gestoppt |
| 3 | **Die vorhandene dokumentierte CLI** | `node scripts/real-model-pilot.mjs`; **keine** nicht implementierten Optionen, **keine** neue Werkzeugwahl, **kein** anderes Modell, **keine** zweite Aufgabe, **keine** automatische Wiederholung |
| 4 | **Genau ein Paar, in dieser Reihenfolge** | Arm A = identischer Werkzeugpfad, MCO deaktiviert; Arm B = identischer Werkzeugpfad, MCO aktiviert. Arm B startet **nur**, wenn Arm A ohne Fehler abgeschlossen ist. Der Verbrauch eines fehlgeschlagenen Arms bleibt im Gesamtverbrauch enthalten |
| 5 | **Gültigkeitskriterien** | ein gültiger Kompressionsvergleich verlangt: identischen ursprünglichen Werkzeug-Output in beiden Armen, tatsächlich angewendete und veröffentlichte Kompression in Arm B, Nachweis, dass die komprimierte Fassung den Host-/Modellkontext erreicht hat, keine fehlerhaften Restores, korrekte Identifizierung aller vier Fehlerorte und vier Fehlermeldungen durch beide Arme, vollständige Zuordnung der verfügbaren Provider-Usage, Dokumentation zusätzlicher Turns, Restores und Kontextkompaktierungen. Weicht der Werkzeugpfad ab, wird der Lauf als **nicht vollständig kontrolliert** klassifiziert; die gemessenen Tokens werden dennoch **vollständig** ausgewiesen |
| 6 | **Keine Tokenersparnis aus Byte-Reduktion** | Byte-Differenzen des Werkzeugergebnisses sind **keine** Tokenersparnis. Fehlende Provider-Usage wird als **UNKNOWN** ausgewiesen, nicht als `0`. Input-, Output-, Cache-Read- und Cache-Creation-Tokens bleiben getrennt; Gesamt- und nicht gecachte Tokens werden zusätzlich absolut und prozentual gegenübergestellt |
| 7 | **Unveränderte Freigabelage** für E1, E2 und E4–E8 | diese fünf Freigaben bleiben `nicht erteilt`; die sechste E3-Freigabe ändert daran **nichts** |
| 8 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Innerhalb des Plan-Kontingents ist die Route eine Abo-Route und meldet strukturell `0`; **oberhalb** des Kontingents wäre sie nutzungsabhängig. Der Kontoinhaber hat dieses Risiko am 16.11.2026 **ausdrücklich** akzeptiert. Der Pilot kann es nicht begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent |
| 9 | **Kein Push, kein Merge, keine GitHub Actions, keine Installation** | nur die lokale Dokumentation; nach dem einen Paar bzw. nach dem Preflight-Befund wird **gestoppt**. Keine neue Freigabe wird vorausgesetzt |

**Was die sechste Freigabe ausdrücklich nicht ist:**

- **Keine siebte Freigabe-Ebene.** Sie ist **eigenständig** für genau **ein**
  Paar; sie erweitert den Umfang der früheren Paare **nicht** und erlaubt
  **kein** weiteres Paar.
- **Keine Kostenaussage.** Unverändert: die Route meldet strukturell `0`,
  die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt
  unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`.
- **Keine allgemeine Provider-Freigabe.** E3 bleibt für alles außerhalb
  dieses einen Paars gegen diese eine Route gesperrt.
- **Keine Verallgemeinerung.** Selbst ein erfolgreiches einzelnes Paar wäre
  ein **erster kontrollierter Befund** — kein statistisch belastbarer
  Wirksamkeitsnachweis und **kein** Beleg für autonome End-to-End-Einsparungen.
- **Keine Freigabe-Erweiterung für E1, E2, E4–E8.** Sie bleiben
  **unverändert nicht erteilt**.

**Ergebnis dieses Versuchs (16.11.2026): BLOCKED.** Der kritische Preflight
aus Bedingung 1 wurde **vor** dem ersten Provideraufruf geführt und ist
**negativ** ausgegangen: die Realmodell-Infrastruktur kann den vorgegebenen
Werkzeugpfad **nicht ausführen**. Es wurde **kein** Provideraufruf gestartet,
**kein** Paar gefahren, und es wurden **keine** Provider-Tokens verbraucht.
Die fehlende Verdrahtung ist in
`docs/development/e3-live-ab-run.md` §47 konkret benannt. Die sechste
E3-Freigabe ist damit **verbraucht**, ohne dass ein Lauf stattgefunden hat.

**Beleg des Laufs:** `docs/development/e3-live-ab-run.md`, Abschnitt „Der
sechste Live-Test — Kontrollierter Realmodell-A/B".

## Die siebte E3-Freigabe vom 16.11.2026 — Controlled Context Replay

**Freigebende Person:** Kontoinhaber (Projektinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **16.11.2026**.

**Freigabeumfang:** **genau ein** kontrolliertes A/B-Paar mit der
Subscription-Route `manifest/minimax/MiniMax-M3-subscription` über den
R10-Replay-Einstiegspunkt `scripts/tk14-controlled-context-replay.mjs`.
Arm A verwendet den originalen Host-Output, Arm B den tatsächlich vom
MCO-Hook veröffentlichten Output.

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Genau ein** kontrolliertes A/B-Paar | höchstens zwei Modellaufrufe, ein Request je Arm, keine automatische Wiederholung und kein Fallback; Arm B startet nur, wenn Arm A technisch erfolgreich abgeschlossen ist |
| 2 | **Ausschließlich** der implementierte R10-Replay-Einstiegspunkt | `scripts/tk14-controlled-context-replay.mjs` mit seinen dokumentierten CLI-Parametern; keine zusätzliche Aufgabe und kein weiterer Provideraufruf |
| 3 | **Identische** Prompt- und Nachrichtenstruktur | gleiche Systeminstruktionen, Aufgabenstellung, Modellparameter und Nachrichtenstruktur; der Tool-Output ist die einzige erlaubte Unterschiedsstelle |
| 4 | **Offline-Preflight vor dem ersten Provideraufruf** | Git-Zustand, `npm run guard`, `npm run verify`, native OMP-18.20.3-Qualifikation, R10-Preflight und Replay-Mock-Tests müssen erfolgreich sein |
| 5 | **Offline belegtes Nachrichtenformat** | wird die Unterstützung einer `tool`-Nachricht ohne `tools`-Array für MiniMax-M3 offline nicht nachgewiesen, ist `--tool-output-placement=text` vor dem ersten Provideraufruf zu verwenden; kein automatischer Formatwechsel und keine separate Live-Probe |
| 6 | **Exakte** Route und Allowlist | `manifest/minimax/MiniMax-M3-subscription`, `http://100.64.0.10:2100/v1`, aktiver Tailscale-Peer `100.64.0.10`; keine andere Route und keine globale HTTP-Ausnahme |
| 7 | **Unveränderte** Freigabelage für E1, E2 und E4–E8 | diese fünf Freigaben bleiben **nicht erteilt**; E7 ändert daran nichts |
| 8 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als einzige der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Das Restrisiko wurde vom Projektinhaber am 16.11.2026 ausdrücklich akzeptiert; der Pilot kann es nicht begrenzen (`FLAT_RATE_GAP`) |
| 9 | **Verbrauchsbilanz ohne nachträgliche Bereinigung** | fehlgeschlagene Versuche bleiben enthalten; fehlende Provider-Usage wird als **UNKNOWN** ausgewiesen, nicht als `0` |
| 10 | **Kein Push, kein Merge, keine GitHub Actions, keine Installation** | nur lokale Dokumentation; nach dem einen Paar wird sofort gestoppt |

**Was die siebte Freigabe ausdrücklich nicht ist:**

- **Keine achte Freigabe-Ebene.** Sie ist eigenständig für genau ein Paar
  und erweitert keinen früheren Live-Test.
- **Keine Kostenaussage.** Die Abo-Route bleibt strukturell `0`; E1 bleibt
  nicht erteilt, `actual` bleibt unerreichbar.
- **Kein Nachweis für autonome Agentenläufe.** Ein erfolgreicher Replay
  isoliert die unmittelbare Wirkung der Kompression auf einen Request je
  Arm und ist kein Nachweis für Einsparungen in autonomen Läufen.
- **Keine Freigabe-Erweiterung für E1, E2 und E4–E8.** Sie bleiben
  unverändert nicht erteilt.

**Beleg des Laufs:** `docs/development/tk14-r10-controlled-context-replay.md`
und das lokale Artefakt `artifacts/tk14-r10/live.json`.

---

## Die achte E3-Freigabe vom 16.11.2026 — Controlled Context Replay über das zentrale Egress-Budget

**Freigebende Person:** Kontoinhaber (Projektinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **16.11.2026**.

**Anlass:** Die siebte Freigabe hat den Replay am 16.11.2026 gefahren, aber
der **Verbrauchsumfang wurde überschritten**: der R11-Audit
(`docs/development/tk14-r11-response-contract-audit.md` §2) zählt **sechs**
Modellaufrufe und **sieben** ausgehende HTTP-Requests gegen die Route, von
denen zwei außerhalb des R10-Einstiegspunkts lagen (ein `GET …/v1/models`
mit HTTP 401 und eine freie Probe mit `max_tokens: 1`). Freigegeben waren
höchstens **zwei** Modellaufrufe. Ursache war nicht ein Fehlermodus, sondern
eine fehlende Kontrolle: die Grenze des Replays war eine Zahl in der
Kommandozeile und die Form der Arm-Schleife — **keine** Grenze an der
Stelle, an der der Request das Rechnerinnere verlässt. Der R11-Audit hat
diese Lücke geschlossen: das **zentrale Egress-Budget** (`scripts/tk14-egress-budget.mjs`)
fragt **unmittelbar vor dem Socket** um eine Erlaubnis und blockiert einen
dritten Request, und der **Response Contract**
(`scripts/tk14-response-contract.mjs`) benennt eine fehlende Antwort, statt
sie als „leer" zu melden. Der R11-Audit selbst ist rein offline
(**0** Provider-Aufrufe). Was **fehlt**, ist der **Live-Nachweis** unter
dieser neuen Kontrolle.

**Freigabeumfang:** **genau ein** kontrolliertes A/B-Paar über den
R10-Replay-Einstiegspunkt `scripts/tk14-controlled-context-replay.mjs`,
mit **maximal zwei** externen Modellaufrufen über den budgetierten
R10/R11-Transport. Arm A verwendet den originalen Host-Output, Arm B den
tatsächlich vom MCO-Hook veröffentlichten Output.

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Genau ein** A/B-Paar, **maximal zwei** Modellaufrufe | ein Paar, ein Request je Arm, **keine** automatische Wiederholung und **kein** Fallback; Arm B startet **nur**, wenn Arm A technisch erfolgreich abgeschlossen ist |
| 2 | **Ausschließlich** der budgetierte R10/R11-Transport | `scripts/tk14-controlled-context-replay.mjs` mit den dokumentierten CLI-Parametern; kein anderer Einstiegspunkt, keine zusätzliche Aufgabe, kein weiterer Provideraufruf |
| 3 | **Offline-Preflight vor jedem externen Request** | Branch, HEAD und Arbeitsbaum; `npm run guard` und `npm run verify`; R10-Replay-Preflight und R11-Response-Contract-Tests; native OMP-**18.20.3**-Qualifikation; beide Kontextvarianten und ihre SHA-256-Hashes; Arm B verwendet den **tatsächlichen** MCO-Output; Tailscale-Peer und exakt erlaubter HTTP-Endpunkt; MiniMax-M3-Subscription-Route **ohne** Fallback; Nachrichtenformat **`text`** für beide Arme. Bei Fehlschlag **kein** Live-Lauf |
| 4 | **Das Egress-Budget ist ein zwingendes Gate** | ausschließlich der in R11 abgesicherte Transport; offline zu prüfen: alle vom Replay ausführbaren externen Request-Pfade werden vom Ledger erfasst, das Gesamtbudget ist auf höchstens **zwei** Modellaufrufe begrenzt, der **dritte** Request wird auch über Fehlerpfade sicher verweigert, es gibt keine automatischen HTTP-Retries, keine Redirects auf andere Endpunkte und keine zusätzlichen Probes, und keine manuelle Abfrage über `curl`, `node -e` oder andere externe Clients. **Falls ein ausgehender Pfad das Ledger umgehen kann: BLOCKED, keine Provider-Aufrufe** |
| 5 | **Technische Erfolgskriterien je Arm** | unmittelbar nach Arm A zu prüfen: HTTP- und Response-Status gültig, **finaler Antworttext vorhanden**, **Provider-Usage vollständig**, **keine** unzulässige Route und **kein** Fallback, Egress-Ledger konsistent. Ist **eine** Bedingung nicht erfüllt, wird das Ergebnis **gesichert** und **sofort gestoppt**; Arm B wird **nicht** gestartet |
| 6 | **Nach Arm B sofortiger Stopp** | keine Wiederholung, keine Nachmessung, kein zweites Paar |
| 7 | **Messdefinition** | je Arm: Input-, Output-, Cache-Read- und Cache-Creation-Tokens, Gesamttokens, nicht gecachte Tokens, Latenz, Antwortqualität (**vier** Fehlerorte und **vier** Fehlermeldungen), Response-Modus, `finish_reason`, Usage-Vollständigkeit, Request- und Kontext-Hashes sowie das Egress-Ledger mit den tatsächlich ausgehenden Aufrufen |
| 8 | **Absolute und relative Tokenänderung nur bei vollständigen Providerdaten** | fehlende Werte bleiben **UNKNOWN**; sie werden **nicht** geschätzt und **nicht** als `0` geführt. **Auch fehlgeschlagene Aufrufe bleiben im Audit erhalten** — es gibt keine nachträgliche Bereinigung |
| 9 | **Abschlussentscheidung in drei Klassen** | (1) kontrollierte Tokenersparnis beobachtet, (2) kontrollierter Tokenmehrverbrauch beobachtet, (3) kein gültiger Vergleich. Ein einzelnes erfolgreiches Paar belegt **weder** statistische Reproduzierbarkeit **noch** eine Einsparung in autonomen Coding-Agenten |
| 10 | **Unveränderte** Freigabelage für E1, E2 und E4–E8 | diese fünf Freigaben bleiben **nicht erteilt**; die achte Freigabe ändert daran **nichts** |
| 11 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Innerhalb des Plan-Kontingents ist die Route eine Abo-Route und meldet strukturell `0`; **oberhalb** des Kontingents wäre sie nutzungsabhängig. Der Kontoinhaber hat dieses Risiko am 16.11.2026 **ausdrücklich** akzeptiert. Der Pilot kann es nicht begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent. Die Bedingungen 1–8 der eingeschränkten E3-Freigabe vom 15.11.2026 gelten **wortgleich** weiter — insbesondere Bedingung 8 dort |
| 12 | **Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine zusätzlichen Provider-Aufrufe** | nur die lokale Dokumentation; nach dem einen Paar bzw. nach dem Preflight-Befund wird **gestoppt** |

**Was die achte Freigabe ausdrücklich nicht ist:**

- **Keine neunte Freigabe-Ebene.** Sie ist eigenständig für genau **ein**
  Paar und erweitert keinen früheren Live-Test.
- **Keine Kostenaussage.** Unverändert: die Abo-Route meldet strukturell
  `0`; E1 bleibt nicht erteilt, `actual` bleibt unerreichbar, H-15 bleibt
  `unverified_no_actual_source`.
- **Keine Verallgemeinerung.** Selbst ein erfolgreiches einzelnes Paar ist
  ein **erster kontrollierter Befund** — kein statistisch belastbarer
  Wirksamkeitsnachweis und **kein** Beleg für Einsparungen in autonomen
  Agentenläufen.
- **Keine Freigabe-Erweiterung für E1, E2 und E4–E8.** Sie bleiben
  unverändert nicht erteilt.

**Ergebnis dieses Versuchs (16.11.2026): kein gültiger Vergleich
(Klasse 3).** Der Lauf wurde nach **einem** Modellaufruf beendet. Arm A
erreichte die gepinnte direkte Route mit HTTP 200 und korrekten
Manifest-Headern (`minimax`/`direct`/`MiniMax-M3`, `fallbackIndex: null`),
aber die Antwort war **weder JSON noch ein SSE-Stream**
(`MCO_R11_UNPARSEABLE_BODY`, 558 Byte auf der Leitung): **kein**
Antworttext und **keine** Usage. Damit sind Gesamttokens, nicht gecachte
Tokens und die relative Tokenänderung **UNKNOWN**; es wurde kein Wert
geschätzt und keiner als `0` geführt. **Arm B wurde nicht gestartet**,
weil Arm A die technischen Erfolgskriterien (finaler Antworttext,
vollständige Provider-Usage) nicht erfüllte.

**Verbrauchsbilanz: genau ein Modellaufruf.** Das Egress-Ledger führt
einen Versuch (`outcome: unusable`, HTTP 200), null blockierte Versuche
und einen namentlich geführten Tailscale-Routennachweis; der Freigabetoken
erscheint nur als Digest. Der Abbruch nach Arm A hat Arm B verhindert —
das ist die Wirkung, die der R11-Audit sichergestellt hat.

**Der Befund:** derselbe native Request-Body
(`e07770205b4365826929fe56a79cf73fa110da9024e09df5f1fef4633dcefbb2`,
40 964 Byte) hat über vier Läufe **einmal** eine vollständige Antwort mit
11 176 Usage-Tokens und **dreimal** keine geliefert — zuletzt als nicht
parsebarer Body. Der Request-Inhalt, die Route und ein deterministischer
Formatfehler sind damit erneut als Ursache ausgeschlossen; was bleibt, ist
eine **nicht reproduzierbare Antwortseite**, die jetzt erstmals **bezeugt**
und nicht nur erschlossen ist. Der Response Contract hat die fehlende
Antwort **benannt**, statt sie als „leer" zu melden.

**Die achte E3-Freigabe ist damit verbraucht.** Der Auftrag endet hier: kein
Push, kein Merge, keine GitHub Actions, keine Installation, keine weiteren
Provideraufrufe. E1, E2 und E4–E8 bleiben unverändert nicht erteilt.

**Beleg des Laufs:** `docs/development/tk14-r10-controlled-context-replay.md`
und das lokale Artefakt `artifacts/tk14-r10/live-e3-8.json`.

---

## Die neunte E3-Freigabe vom 16.11.2026 — Controlled Context Replay unter den R12-Sicherheitsgates

**Freigebende Person:** Kontoinhaber (Projektinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **16.11.2026**.

**Anlass:** Die achte Freigabe hat den Replay gefahren, aber die Antwort
des achten Laufs war **nicht lesbar** (`MCO_R11_UNPARSEABLE_BODY`, 558 Byte
auf der Leitung). Der R12-Audit hat die Ursache eingegrenzt und behoben:
ein **Content-Coding** wurde nie entfernt, die Bytes wurden mit einem
verlustbehaftenden Decoder gelesen, der Draht wurde nicht als Beleg
geführt und ein abgeschnittener Strom ließ den Lauf hängen. R12 ist
**offline** abgenommen (21 Tests). Der R12-Bericht benennt ausdrücklich:
„Ein weiterer kontrollierter Lauf wäre damit **entscheidend** — er setzt
allerdings eine **neue** E3-Freigabe voraus, die dieser Auftrag weder
erteilt noch beantragt." Genau das ist diese Freigabe.

**Freigabeumfang:** **genau ein** kontrolliertes A/B-Paar über den
R10-Replay-Einstiegspunkt `scripts/tk14-controlled-context-replay.mjs`,
mit **maximal zwei** externen Modellaufrufen über den budgetierten
R10/R11/R12-Transport. Arm A verwendet den originalen Host-Output, Arm B
den tatsächlich vom MCO-Hook veröffentlichten Output.

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Genau ein** A/B-Paar, **maximal zwei** Modellaufrufe | ein Paar, ein Request je Arm, **keine** automatische Wiederholung und **kein** Fallback; Arm B startet **nur**, wenn Arm A technisch erfolgreich abgeschlossen ist |
| 2 | **Ausschließlich** der budgetierte R10/R11/R12-Transport | `scripts/tk14-controlled-context-replay.mjs` mit den dokumentierten CLI-Parametern; kein anderer Einstiegspunkt, keine zusätzliche Aufgabe, kein weiterer Provideraufruf |
| 3 | **Verpflichtender Offline-Preflight** vor dem ersten externen Modellaufruf | Git-Zustand und R12-Implementierung; `npm run guard` und `npm run verify`; native OMP-**18.20.3**-Qualifikation; R10-/R11-/R12-Tests; identische Kontextstruktur beider Arme; Original- und komprimierte Payload anhand der erwarteten Hashes; exakte Gateway-Allowlist und Tailscale-Peer **ohne** einen zusätzlichen HTTP-Provider-Request; gepinnte MiniMax-M3-Subscription-Route **ohne** Fallback. Bei Fehlschlag **kein** Live-Lauf |
| 4 | **Die beiden R12-Sicherheitsgates sind offline zu prüfen** | (1) `Content-Length` wird gegen die **empfangenen Body-Bytes** vor der Dekomprimierung geprüft; (2) **dekomprimierte** HTTP-Bodies werden **begrenzt** — eine kodierte Antwort darf nicht unbegrenzt wachsen. Fehlt eine der beiden Prüfungen, wird sie **vor** dem ersten Provideraufruf hergestellt und durch Regressionstests abgesichert |
| 5 | **Das Egress-Budget ist ein zwingendes Gate** | ausschließlich der in R11 abgesicherte Transport; es gibt keine automatischen HTTP-Retries, keine Redirects auf andere Endpunkte und keine zusätzlichen Probes; keine manuelle Abfrage über `curl`, `node -e` oder andere externe Clients. **Falls ein ausgehender Pfad das Ledger umgehen kann: BLOCKED, keine Provider-Aufrufe** |
| 6 | **Technische Erfolgskriterien je Arm** | HTTP- und Response-Status gültig, **finaler Antworttext vorhanden**, **Provider-Usage vollständig**, **keine** unzulässige Route und **kein** Fallback, Egress-Ledger konsistent. Ist **eine** Bedingung nicht erfüllt, wird das Ergebnis **gesichert** und **sofort gestoppt**; Arm B wird **nicht** gestartet |
| 7 | **Nach Arm B sofortiger Stopp** | keine Wiederholung, keine Nachmessung, kein zweites Paar |
| 8 | **Messdefinition** | je Arm: Input-, Output-, Cache-Read- und Cache-Creation-Tokens, Gesamttokens, nicht gecachte Tokens, Latenz, Antwortqualität (**vier** Fehlerorte und **vier** Fehlermeldungen), Response-Modus, `finish_reason`, Usage-Vollständigkeit, Request- und Kontext-Hashes sowie das Egress-Ledger mit den tatsächlich ausgehenden Aufrufen |
| 9 | **Absolute und relative Tokenänderung nur bei vollständigen Providerdaten** | fehlende Werte bleiben **UNKNOWN**; sie werden **nicht** geschätzt und **nicht** als `0` geführt. **Auch fehlgeschlagene Aufrufe bleiben im Audit erhalten** — es gibt keine nachträgliche Bereinigung |
| 10 | **Abschlussentscheidung in drei Klassen** | (1) kontrollierte Tokenersparnis beobachtet, (2) kontrollierter Tokenmehrverbrauch beobachtet, (3) kein gültiger Vergleich. Ein einzelnes erfolgreiches Paar belegt **weder** statistische Reproduzierbarkeit **noch** eine Einsparung in autonomen Coding-Agenten |
| 11 | **Unveränderte** Freigabelage für E1, E2 und E4–E8 | diese fünf Freigaben bleiben `nicht erteilt`; die neunte Freigabe ändert daran **nichts** |
| 12 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Das Restrisiko wurde vom Projektinhaber am 16.11.2026 ausdrücklich akzeptiert; der Pilot kann es nicht begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent. Die Bedingungen 1–8 der eingeschränkten E3-Freigabe vom 15.11.2026 gelten **wortgleich** weiter — insbesondere Bedingung 8 dort |
| 13 | **Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine zusätzlichen Provider-Aufrufe** | nur die lokale Dokumentation; nach dem einen Paar bzw. nach dem Preflight-Befund wird **gestoppt** |

**Was die neunte Freigabe ausdrücklich nicht ist:**

- **Keine zehnte Freigabe-Ebene.** Sie ist eigenständig für genau **ein**
  Paar und erweitert keinen früheren Live-Test.
- **Keine Kostenaussage.** Unverändert: die Abo-Route meldet strukturell
  `0`; E1 bleibt nicht erteilt, `actual` bleibt unerreichbar, H-15 bleibt
  `unverified_no_actual_source`.
- **Keine Verallgemeinerung.** Selbst ein erfolgreiches einzelnes Paar ist
  ein **erster kontrollierter Befund** — kein statistisch belastbarer
  Wirksamkeitsnachweis und **kein** Beleg für Einsparungen in autonomen
  Agentenläufen.
- **Keine Freigabe-Erweiterung für E1, E2 und E4–E8.** Sie bleiben
  unverändert nicht erteilt.

**Ergebnis dieses Versuchs (16.11.2026): kontrollierte Tokenersparnis
beobachtet (Klasse 1).** Das Paar lief vollständig: **beide** Arme
erreichten HTTP 200 auf der gepinnten direkten Route
(`minimax`/`direct`/`MiniMax-M3`, `fallbackIndex: null`), **beide** Arme
lieferten einen finalen Antworttext und eine **vollständige**
Provider-Usage, und **beide** Arme nannten **alle vier** Fehlerorte und
**alle vier** Fehlermeldungen. Arm A verbrauchte **11 245** Gesamt-Token,
Arm B **2 337** — **8 908** Token weniger, **−79,22 %**. Die
Verbrauchsbilanz ist **exakt zwei** Modellaufrufe: das Egress-Ledger führt
zwei Versuche (`answered`, HTTP 200), **null** blockierte Versuche und
einen namentlich geführten Tailscale-Routennachweis.

**Die neunte E3-Freigabe ist damit verbraucht.** Der Auftrag endet hier:
kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
weiteren Provideraufrufe. E1, E2 und E4–E8 bleiben unverändert nicht
erteilt.

**Beleg des Laufs:** `docs/development/tk14-r10-controlled-context-replay.md`
und das lokale Artefakt `artifacts/tk14-r10/live-e3-9.json`.

---

## Die zehnte E3-Freigabe vom 16.11.2026 — Controlled Replay Reproducibility

**Freigebende Person:** Kontoinhaber (Projektinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **16.11.2026**.

**Anlass:** Die neunte Freigabe hat den **ersten** kontrollierten Befund
geliefert (Klasse 1: −79,22 % Gesamttokens in **einem** Paar). Ein
einzelnes Paar trennt den Effekt nicht von der Streuung des Modells und
nicht von der **Reihenfolge** der beiden Arme: der zweite Arm eines
Paares kann von einem Prefix profitieren, den der erste Arm warm
gehalten hat. Der R13-Versuchsaufbau ist **offline** vorbereitet und
abgenommen (20 Tests, persistentes Egress-Ledger, Abbruchbedingungen,
Auswertung); `docs/development/tk14-r13-reproducibility-plan.md` §8.1
verlangt dafür **genau drei** Paare und **sechs** Modellaufrufe. Genau
das ist diese Freigabe.

**Freigabeumfang:** **maximal drei** unabhängige kontrollierte A/B-Paare
über den R13-Einstiegspunkt `scripts/tk14-r13-reproducibility.mjs`, mit
**maximal sechs** externen Modellaufrufen über das **persistente**
Egress-Ledger. Die Reihenfolge ist fest vorgegeben: Paar 1 Original →
MCO, Paar 2 **MCO** → Original, Paar 3 Original → MCO.

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Maximal drei** A/B-Paare, **maximal sechs** Modellaufrufe, **ein** Request je Arm | ein Request je Arm, **keine** Wiederholung, **kein** Fallback, **keine** Ersatzpaare; fällt ein Arm technisch aus, endet der gesamte Messzyklus |
| 2 | **Ausschließlich** der R13-Einstiegspunkt | `scripts/tk14-r13-reproducibility.mjs` mit dem budgetierten R10/R11/R12-Transport; kein anderer Einstiegspunkt, keine zusätzliche Aufgabe, **keine** Änderung der Kompressionsstrategie oder der Modellparameter während des Experiments |
| 3 | **Verpflichtender Offline-Preflight** vor dem ersten externen Request | Git-Zustand und R13-Implementierung; `npm run guard` und `npm run verify`; R13-Offline-Preflight; native Host- und Restore-Prüfungen; persistentes Egress-Ledger; eindeutiger Experiment-Identifier und Freigabe-Digest; gemeinsames Sechs-Request-Budget über alle drei Paare; Modellroute, Tailscale-Peer und HTTP-Allowlist; identische Modellparameter und Nachrichtenstruktur innerhalb jedes Paars. Bei Fehlschlag **kein** Live-Lauf |
| 4 | **Die Abweichung von 217 Byte zwischen dem achten und dem neunten Lauf ist zu klären** | der Original-Request des Laufs Nr. 9 (`ef3481db…`, 41 181 Byte) gegen den des Laufs Nr. 8 (`e0777020…`, 40 964 Byte); die verursachenden Felder sind zu dokumentieren, und insbesondere zu prüfen, ob **Anweisungen**, **Modellparameter** oder der **eigentliche Tool-Output** verändert wurden. Ist der Unterschied nicht erklärbar oder für die Vergleichbarkeit relevant: **BLOCKED, keine Provider-Aufrufe** |
| 5 | **Das Egress-Budget ist ein zwingendes Gate** | ausschließlich der budgetierte Transport; das Ledger ist **persistent** und wirkt **über Prozessneustarts** hinweg; jede externe Modellanfrage wird **unmittelbar vor dem Socket** autorisiert; **keine** zusätzlichen HTTP-Retries, **keine** Redirects, **keine** zusätzlichen Provider-Probes, **keine** manuelle Abfrage über `curl` oder `node -e`; **keine** Ausführung über den autonomen OMP-Piloten mit offener Retry-Lücke |
| 6 | **Technische Erfolgskriterien je Arm** | HTTP- und Response-Status gültig, **finaler Antworttext vorhanden**, **Provider-Usage vollständig**, **keine** unzulässige Route und **kein** Fallback, Egress-Ledger konsistent. Ist **eine** Bedingung nicht erfüllt, wird das Ergebnis **gesichert** und **sofort gestoppt**; der nächste Arm bzw. das nächste Paar wird **nicht** gestartet |
| 7 | **Qualitygate je Arm** | nennt ein Arm nicht **alle vier** Fehlerorte **und** **alle vier** Meldungen, gilt das Paar als **nicht erfolgreich** und der weitere Live-Lauf **stoppt zur Prüfung**. Keine Kompensation: ein ungültiges Paar wird **nicht** wiederholt |
| 8 | **Messdefinition** | je Arm: Input-, Output-, Cache-Read- und Cache-Creation-Tokens, Gesamttokens einschließlich Cache, nicht gecachte Tokens, Latenz, Antwortqualität (**vier** Fehlerorte und **vier** Meldungen), Response-Status und Usage-Vollständigkeit, Request-/Response-Hashes, HTTP-Content-Encoding und Body-Größen sowie die **persistenten** Ledger-Einträge |
| 9 | **Auswertung** | je gültiges Paar die **absolute** und die **relative** Tokenänderung; danach Median der paarweisen relativen Veränderung, Spannweite, Qualitätsunterschiede, mögliche Reihenfolge- und Cache-Einflüsse sowie die Anzahl gültiger und ungültiger Paare. Das Ergebnis des Laufs Nr. 9 wird **getrennt** als historischer Referenzwert ausgewiesen (`includedInSample: false`) |
| 10 | **Keine nachträgliche Ergebnisbereinigung** | ungültige und abgebrochene Versuche werden **nicht** aus der Verbrauchsbilanz entfernt; fehlende Werte bleiben **UNKNOWN** und werden **nicht** geschätzt und **nicht** als `0` geführt |
| 11 | **Unveränderte** Freigabelage für E1, E2 und E4–E8 | diese fünf Freigaben bleiben `nicht erteilt`; die zehnte Freigabe ändert daran **nichts** |
| 12 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Das Restrisiko wurde vom Projektinhaber am 16.11.2026 **ausdrücklich** akzeptiert. Der Pilot kann es nicht begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent. Die Bedingungen 1–8 der eingeschränkten E3-Freigabe vom 15.11.2026 gelten **wortgleich** weiter — insbesondere Bedingung 8 dort |
| 13 | **Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine zusätzlichen Provider-Aufrufe, keine eigenständige Erweiterung der Freigabe** | nur die lokale Dokumentation; nach **sechs** externen Modellaufrufen wird **sofort gestoppt** |

**Was die zehnte Freigabe ausdrücklich nicht ist:**

- **Keine elfte Freigabe-Ebene.** Sie ist eigenständig für maximal **drei** Paare und erweitert keinen früheren Live-Test.
- **Keine Kostenaussage.** Unverändert: die Abo-Route meldet strukturell `0`, die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`.
- **Keine Verallgemeinerung.** Drei Paare sind eine **explorative Reproduzierbarkeitsprüfung** und **kein** allgemeiner statistischer Wirksamkeitsnachweis; sie belegen **weder** statistische Reproduzierbarkeit **noch** eine Einsparung in autonomen Coding-Agenten.
- **Keine Freigabe-Erweiterung für E1, E2 und E4–E8.** Sie bleiben unverändert nicht erteilt.

**Identität des Experiments:**

| Größe | Wert |
|---|---|
| Experiment-Identifier (Ablage des persistenten Ledgers) | `artifacts/tk14-r13/egress-ledger` |
| Freigabetoken | `e3-2026-11-16-r13-reproducibility-3pairs-6calls` |
| Freigabe-Digest (sha256) | `a23a3eaeb69a4ce5208e5f86fe089b6b5a7fa5bea067a77a07f7b02a4b810717` |
| Limit | **6** externe Modellaufrufe über alle Paare und alle Prozesse |
| Laufartefakt | `artifacts/tk14-r13/live.json` |

**Beleg der Vorbereitung:**
`docs/development/tk14-r13-reproducibility-plan.md`.

---

**Ergebnis dieses Versuchs (16.11.2026): kontrollierte Tokenersparnis in
allen drei Paaren reproduziert (Klasse 1).** Der Lauf lief vollständig:
**3 von 3** Paaren sind gültig, **kein** Paar wurde ausgeschlossen, **kein**
Abbruch, **keine** Kompensation. Alle **sechs** Arme erreichten HTTP 200 auf
der gepinnten direkten Route (`minimax`/`direct`/`MiniMax-M3`,
`fallbackIndex: null`), lieferten einen finalen Antworttext und eine
**vollständige** Provider-Usage und nannten **alle vier** Fehlerorte **und**
**alle vier** Meldungen.

| Paar | Reihenfolge | Original (Gesamt) | MCO (Gesamt) | absolut | relativ |
|---|---|---|---|---|---|
| 1 | Original → MCO | 11 716 | 2 759 | −8 957 | **−76,45 %** |
| 2 | **MCO → Original** | 11 761 | 2 757 | −9 004 | **−76,56 %** |
| 3 | Original → MCO | 11 608 | 2 759 | −8 849 | **−76,23 %** |

**Median** der paarweisen relativen Veränderung: **76,45 %**. **Spannweite:**
76,23 % – 76,56 % (**0,33 Prozentpunkte**), absolut 8 849 – 9 004 Token
(**155 Token**). Der Lauf Nr. 9 (79,22 %) steht **getrennt** daneben
(`includedInSample: false`).

**Die Abweichung von 217 Byte zwischen dem achten und dem neunten Lauf ist
geklärt** (Bedingung 4): sie ist der **Strukturunterschied der
Platzierung** (`text` → `tool`) — **176 Byte** für die assistant-Nachricht
mit dem vorgeschriebenen Tool-Call, **40 Byte** für den `tool`-Wrapper
statt der `user`-Nachricht, **1 Byte** für das zusätzliche Array-Trennzeichen.
Weder die **Anweisungen** (213 Byte, unverändert), noch die
**Modellparameter** (`temperature 0`, `top_p 1`, `max_tokens 1024`,
`stream false`, unverändert), noch der **eigentliche Tool-Output**
(39 325 Byte, sha256 `189f36db…`, unverändert) wurden verändert. Ein
Vergleich **über** die Läufe Nr. 8 und Nr. 9 hinweg wäre deshalb **nicht**
belastbar; der Vergleich **innerhalb** dieses Experiments ist es.

**Verbrauchsbilanz: exakt sechs Modellaufrufe.** Das persistente
Egress-Ledger führt **sechs** Versuche (`answered`, HTTP 200), **null**
blockierte Versuche und **einen** namentlich geführten Tailscale-Routennachweis;
die Freigabe erscheint nur als Digest (`a23a3eae…`). Das Ledger liegt **auf
der Platte** (`artifacts/tk14-r13/egress-ledger/`): ein Permit je Request,
ein Policy-File mit Limit und Freigabe-Digest. Ein Prozessneustart kann
dieses Budget **nicht** zurücksetzen.

**Der Reihenfolgeeffekt ist nicht messbar:** das Paar mit dem umgekehrten
Arms (Paar 2, MCO zuerst) liegt mit 76,56 % **innerhalb** der Spanne der
beiden gleich geordneten Paare (76,45 % und 76,23 %).

**Der Provider-Cache ist der eine echte Vorbehalt** und begrenzt die
Aussage der nicht gecachten Tokens: ab Paar 2 nahezu vollständig. Die
vollständige Auswertung steht in
`docs/development/tk14-r13-reproducibility-plan.md` §8.5.

**Die zehnte E3-Freigabe ist damit verbraucht.** Der Auftrag endet hier:
kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
weiteren Provideraufrufe. E1, E2 und E4–E8 bleiben unverändert nicht
erteilt.

**Beleg des Laufs:** `docs/development/tk14-r13-reproducibility-plan.md`
und das lokale Artefakt `artifacts/tk14-r13/live.json`.

---

## Die elfte E3-Freigabe vom 16.11.2026 — Autonomous Live Preflight

**Freigebende Person:** Kontoinhaber (Projektinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **16.11.2026**.

**Anlass:** R15 hat den ausgehenden Verkehr eines autonomen Laufs zum
ersten Mal **vollständig zählbar** gemacht: der MCO-eigene Transport
besitzt den Socket, und jeder Request nimmt **unmittelbar vor dem
Netz** ein Permit vom **persistierenden** Ledger. Die Live-Evaluation
stand damit vor genau einer offenen Frage: **wie viele** externe
Requests kostet ein Lauf, und **wie hoch** darf die harte Obergrenze
sein. Der Budget-Preflight dieses Auftrags hat diese Frage **offline**
beantwortet — gegen den lokalen Mock, durch den vollständigen
R15-Provider-Transport — und der Vorschlag **12 je Arm / 24 gesamt**
ist vom Kontoinhaber **bestätigt** worden.

**Freigabeumfang:** ein autonomes A/B-**Paar** für **R14 Task A**
(`tk14-r14-a-log-diagnosis`), gegen die MiniMax-M3-Subscription-Route,
mit **einem** Request je Arm im Sollfall. Das **Zusatzkostenrisiko**
(nutzungsabhängige Kosten oberhalb des Subscription-Kontingents) ist vom
Kontoinhaber **ausdrücklich akzeptiert**.

**Die numerische Request-Obergrenze ist BESTÄTIGT.** Der Kontoinhaber
hat am **16.11.2026** die Zahlen **12 Requests je Arm** und **24
Requests insgesamt** bestätigt — **einschließlich** der
dokumentierten Zusatzkosten. Die Bestätigung wird **vor** dem ersten
Request als Policy im Ledger festgeschrieben und **nicht** erhöht.

**Die Grenzen sind je Arm durchgesetzt, nicht nur rechnerisch
verteilt.** Der Preflight hatte ausdrücklich festgehalten, dass ein
*einziges* Ledger nur **eine** Grenze kennt und die „12 je Arm" ein
rechnerischer Anteil sei. Genau diese Lücke ist geschlossen: das
Ledger führt **zwei** unabhängige, **persistente** Arm-Budgets, und
jeder externe Transportversuch braucht **sowohl** ein Permit des
Experiments **als auch** ein Permit **seines** Arms. Beide Budgets
tragen **dieselbe** E3-Freigabe und **dieselbe**
Experimentidentität.

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Genau ein** A/B-Paar für R14 Task A | ein Paar: Arm A (`bypass`) und Arm B (`mco`); keine weitere Aufgabe, kein weiteres Paar, **keine** Ersatzpaare; fällt ein Arm technisch aus, endet der Messzyklus |
| 2 | **Die harte Request-Obergrenze ist bestätigt** | **12 Requests je Arm** (Arm A **und** Arm B) und **24 Requests insgesamt** für das Experiment; der Kontoinhaber hat diese Zahlen am **16.11.2026** bestätigt. Die Bestätigung wird **vor** dem ersten Request im Ledger als Policy (`limit`, `armLimits`, `experimentId`, `approvalSha256`) festgeschrieben und **nicht** erhöht |
| 3 | **Ausschließlich** der R15-Einstiegspunkt | `scripts/tk14-r15-controlled-run.mjs` mit dem MCO-eigenen Transport und dem persistierenden Ledger; kein anderer Einstiegspunkt, **keine** Änderung der Kompressionsstrategie oder der Modellparameter während des Experiments |
| 4 | **Verpflichtender Offline-Preflight** vor dem ersten externen Request | Git-Zustand und R15-Implementierung; `npm run guard` und `npm run verify`; der Budget-Preflight `scripts/tk14-e3-11-budget-preflight.mjs`; die Ledger-Sonden `scripts/tk14-e3-11-ledger-probe.mjs`; native Host- und Restore-Prüfungen; die Egress-Abdeckung `scripts/tk14-r15-egress-coverage.mjs`; die native Providerprüfung `scripts/tk14-r15-native-provider.mjs`; der qualifizierte Host `omp/18.20.3` mit dem SHA-256 `753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`. Bei Fehlschlag **kein** Live-Lauf |
| 5 | **Das Egress-Budget ist ein zwingendes Gate** | ausschließlich der budgetierte Transport; das Ledger ist **persistent** und wirkt **über Prozessneustarts** hinweg; jede externe Modellanfrage wird **unmittelbar vor dem Socket** autorisiert; **keine** zusätzlichen HTTP-Retries, **keine** Redirects, **kein** Modell-Fallback, **keine** zusätzlichen Provider-Probes, **keine** manuelle Abfrage über `curl` oder `node -e` |
| 6 | **Die Modellrollen zeigen auf den kontrollierten Provider** | `smol` **und** `tiny` (und damit die Rollenkette `tiny` → `commit` → `smol`, aus der der Host den Titelgenerator und die Skill-Verdichtung speisen) müssen auf den kontrollierten Provider zeigen; sonst benutzt der Host für die Hilfsaufrufe ein anderes Modell und dessen Anfragen umgehen den Transport |
| 7 | **Die Skill-Verdichtung ist abgeschaltet** | der Live-Lauf wird mit `--no-skills` gefahren; die Flag ist **symmetrisch** über beide Arme, betrifft **nur** die Skill-Liste des Hosts (nicht die Werkzeugpalette, nicht den Prompt, nicht die Aufgabe) und erzeugt **null** Hilfsaufrufe |
| 8 | **Technische Erfolgskriterien je Arm** | HTTP- und Response-Status gültig, **finaler Antworttext vorhanden**, **Provider-Usage vollständig**, **keine** unzulässige Route und **kein** Fallback, Egress-Ledger konsistent. Ist **eine** Bedingung nicht erfüllt, wird das Ergebnis **gesichert** und **sofort gestoppt**; der nächste Arm bzw. das nächste Paar wird **nicht** gestartet |
| 9 | **Qualitygate je Arm** | nennt ein Arm nicht **alle vier** Fehlerorte **und** **alle vier** Meldungen, gilt das Paar als **nicht erfolgreich** und der weitere Live-Lauf **stoppt zur Prüfung**. Keine Kompensation: ein ungültiges Paar wird **nicht** wiederholt |
| 10 | **Die Verbrauchsbilanz wird vollständig geführt** | nach dem Lauf wird das Ledger **von der Platte** gelesen und mit der Zahl der Provider-Requests des Anbieters **abgeglichen**; eine Differenz ist ein **Abbruch** und ein Befund, kein Rundungsfehler. Unverbrauchte Permits bleiben **verbraucht**: ein Slot wird bei der Erteilung verbraucht und **nicht** zurückgegeben |
| 11 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Das Restrisiko wurde vom Projektinhaber am 16.11.2026 **ausdrücklich** akzeptiert. Der Pilot kann es nicht begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent |
| 12 | **Unveränderte** Freigabelage für E1, E2 und E4–E8 | diese fünf Freigaben bleiben `nicht erteilt`; die elfte Freigabe ändert daran **nichts** |
| 13 | **Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine zusätzlichen Provider-Aufrufe, keine eigenständige Erweiterung der Freigabe** | nur die lokale Dokumentation; nach **dem einen A/B-Paar** wird **sofort gestoppt** — kein weiteres Paar, keine Wiederholung, kein zweiter Versuch |
| 14 | **Die Arm-Budgets sind je Arm durchgesetzt** | das persistente Ledger führt **zwei** unabhängige Arm-Limits (**12** je Arm) **zusätzlich** zur Gesamtgrenze (**24**). Jeder externe Transportversuch benötigt **beide** Permits; fehlt eines, wird der Request **vor dem Socket** verweigert (`MCO_R11_EGRESS_ARM_LIMIT_REACHED`). Prozessneustarts, Parallelität und Abbrüche können keine Grenze überschreiten; ein unklarer Zustand führt **fail-closed** und **nie** zu einer zusätzlichen Freigabe. Beide Budgets sind an **dieselbe** E3-Freigabe und **dieselbe** Experimentidentität gebunden; ein Prozess, der eine andere Policy vorlegt, wird mit `LEDGER_MISMATCH` abgewiesen |

**Was die elfte Freigabe ausdrücklich nicht ist:**

- **Keine elfte Freigabe-Ebene über die zehnte hinaus.** Sie ist eigenständig für **ein** Paar und erweitert keinen früheren Live-Test.
- **Keine Kostenaussage.** Unverändert: die Abo-Route meldet strukturell `0`, die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`.
- **Keine Behauptung über Modellqualität.** Der Preflight lief gegen einen **Skript-Mock**; er beweist die **Verdichtung** und die **Zählung**, nicht die Qualität eines echten Modells.
- **Keine Freigabe-Erweiterung für E1, E2 und E4–E8.** Sie bleiben unverändert nicht erteilt.

**Identität des Experiments:**

| Größe | Wert |
|---|---|
| Experiment-Identifier (Ablage des persistenten Ledgers) | `artifacts/tk14-r15/egress-ledger` |
| Freigabetoken | `e3-2026-11-16-autonomous-live-preflight` |
| Limit **des Experiments** | **24** externe Requests (bestätigt am 16.11.2026) |
| Limit **je Arm** | **12** externe Requests — Arm A (`bypass`) und Arm B (`mco`), **je Arm durchgesetzt** |
| Sollverbrauch im Sollfall | 4 (2 je Arm, gemessen über zwölf Läufe) |
| Laufartefakt | `artifacts/tk14-r15/controlled-run.json` |

**Beleg der Vorbereitung:**
`docs/development/tk14-e3-11-live-preflight.md`.

**Ergebnis dieses Versuchs (16.11.2026): kein gültiger Vergleich
(Klasse 4) — die Verbrauchsbilanz ist vollständig, die Wirkung von MCO
ist ungemessen.** Das Paar lief vollständig: **11** externe Requests
(**6** in Arm A, **5** in Arm B) gegen die gepinnte direkte Route
(`minimax`/`direct`/`MiniMax-M3`, `fallbackIndex: null`), **null**
Verweigerungen, **null** blockierte Versuche, **null** Hilfsaufrufe
außerhalb des kontrollierten Transports, **null** Redirects, **null**
Fallbacks. **Beide** Arme erreichten HTTP 200, lieferten einen finalen
Antworttext und eine **vollständige** Provider-Usage und nannten **alle
vier** Fehlerorte **und** **alle vier** Meldungen. Das persistente
Egress-Ledger hielt **11** Permits (Arm A: 6, Arm B: 5) in **einem**
Verzeichnis, die Indizes durchlaufend; das Arm-Budget **12** je Arm und
die Gesamtgrenze **24** wurden eingehalten.

| Größe | Arm A (`bypass`) | Arm B (`mco`) | Differenz |
|---|---|---|---|
| Externe Requests | 6 | 5 | −1 |
| Gesamttokens einschließlich Cache | 18 477 | 16 638 | −1 839 (−9,95 %) |
| Nicht gecachte Input-Token | 4 734 | 5 170 | **+436** |
| Agenten-Turns | 6 | 5 | −1 |
| Werkzeugaufrufe | 9 | 8 | −1 |
| Latenz | 9 112 ms | 8 917 ms | −195 ms |
| Qualität | gelöst (8/8) | gelöst (8/8) | gleich |

**Warum der Vergleich ungültig ist:** die **Behandlung war nicht
isoliert**. Das R15-Harness bündelte den kontrollierten Transport und
die MCO-Laborerweiterung in **einer** Erweiterungsdatei und lud sie in
**beide** Arme — der Bypass-Arm trug MCO ebenfalls (**3** komprimierte
Werkzeugergebnisse, belegt im Sitzungsprotokoll des Arms). Die
gemessene Differenz von −9,95 % ist damit die **Streuung des Modells**
zwischen zwei Läufen, die **beide** mit Kompression liefen, und **nicht**
die Wirkung von MCO. Der Befund ist ein **Fehler des Messharnesses**,
kein Fehler des Arms: beide Arme liefen, antworteten und lösten die
Aufgabe.

**Der Korrekturstand:** die MCO-Hälfte wird jetzt **nur** im MCO-Arm
installiert (`MCO_TK15_TREATMENT`), der Preflight **misst** die Isolation
und schlägt fehl, wenn der Bypass-Arm MCO trägt, und die Auswertung
weist eine Tokenänderung **erst dann** als Wirkung von MCO aus, wenn
die Behandlung isoliert war. Der Korrekturstand ist **offline**
abgenommen (Preflight, 14 Gates der Arm-Budget-Abnahme, 101 Testdateien
mit 1587 Tests) und **nicht** live gefahren.

**Die elfte E3-Freigabe ist damit verbraucht.** Das eine Paar ist
gefahren; ein zweites Paar wäre ein Ersatzpaar und ist **nicht**
freigegeben. Eine **gültige** Wirkungsmessung braucht eine **neue**
E3-Freigabe. Der Auftrag endet hier: kein Push, kein Merge, keine
GitHub Actions, keine Installation, keine weiteren Provideraufrufe.
E1, E2 und E4–E8 bleiben unverändert nicht erteilt.

**Beleg des Laufs:**
`docs/development/tk14-e3-11-autonomous-live-ab.md` und die lokalen
Artefakte `artifacts/tk14-r15/controlled-run.json`,
`artifacts/tk14-r15/live-evaluation.json` und
`artifacts/tk14-r15/egress-ledger/`.

---

## Die zwölfte E3-Freigabe vom 16.11.2026 — Isolierter Treatment-A/B

**Freigebende Person:** Projektinhaber (Kontoinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **16.11.2026**.

**Anlass:** Die elfte Freigabe hat die **Verbrauchsbilanz** geliefert,
aber **keinen gültigen Vergleich**: der Bypass-Arm trug MCO ebenfalls,
weil das R15-Harness den kontrollierten Transport und die
MCO-Laborerweiterung in **einer** Erweiterungsdatei bündelte und in
**beide** Arme lud. Die gemessene Differenz von −9,95 % war damit die
**Streuung des Modells** und nicht die Wirkung von MCO (Klasse 4). Die
Korrektur — die MCO-Hälfte wird **nur** im MCO-Arm installiert — ist
**offline** abgenommen, aber **nicht** live gefahren. Die zwölfte
Freigabe fährt **genau ein** Paar mit der korrigierten Konfiguration und
verlangt **vor** dem ersten externen Request den **Nachweis der
Treatment-Isolation** gegen den **echten**, qualifizierten Host.

**Freigabeumfang:** genau **ein** autonomes A/B-**Paar** für R14 Task A
(`tk14-r14-a-log-diagnosis`) gegen die MiniMax-M3-Subscription-Route,
mit maximal **12** externen Requests je Arm und **24** Requests
insgesamt. Das **Zusatzkostenrisiko** (nutzungsabhängige Kosten oberhalb
des Subscription-Kontingents) ist vom Projektinhaber **ausdrücklich
akzeptiert**.

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Genau ein** autonomes A/B-Paar | ein Paar: Arm A (`bypass`) und Arm B (`mco`); keine weitere Aufgabe, kein weiteres Paar, **keine** Ersatzpaare, **keine** automatische Wiederholung; fällt Arm A technisch aus, startet Arm B **nicht** |
| 2 | **Die Behandlung muss isoliert sein — und das wird gemessen** | der Bypass-Arm trägt den **R15-Provider-Transport** und **kein** MCO: keine MCO-Kompressions-Extension, kein MCO-Tool-Result-Hook, keine MCO-Kompressionsmarker, keine MCO-Store-Schreibvorgänge. Der MCO-Arm trägt **denselben** Transport **und** die MCO-Extension; mindestens **eine** geeignete Werkzeugausgabe ist **tatsächlich komprimiert**, der Store-Schreibvorgang und die **veröffentlichte Referenz** sind **nachweisbar**. Geprüft wird an **tatsächlich geladenen Extensions** und deren **Laufzeitwirkung** — nicht an Umgebungsvariablen |
| 3 | **Der Negativtest ist Teil der Freigabe** | ein **absichtlich kontaminierter** Bypass-Arm muss erkannt werden; der **Start** des Live-Laufs muss mit einem **eindeutigen Fehlercode verweigert** werden — **vor jedem externen Request**. Ein Gate, das nie versagt hat, ist kein Gate |
| 4 | **Verpflichtender Offline-Preflight** vor dem ersten externen Request | `npm run guard` und `npm run verify`; die native Hostintegration und die native Restore-Abnahme; die Egress-Abdeckung und die native Providerprüfung; der Isolations-Preflight `scripts/tk14-e3-12-isolation-preflight.mjs` und der Sicherheits-Preflight `scripts/tk14-e3-12-safety-preflight.mjs`; der qualifizierte Host `omp/18.20.3` mit dem SHA-256 `753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`. Bei Fehlschlag **kein** Live-Aufruf |
| 5 | **Die identische Freigabe- und Experimentidentität in allen Ledgers** | die Arm-Ledgers und das globale Ledger tragen **dieselbe** Freigabe **und** **dieselbe** Experimentidentität; ein Prozess, der eine andere Policy vorlegt, wird mit `MCO_R11_EGRESS_LEDGER_MISMATCH` abgewiesen |
| 6 | **Keine Wiederverwendung der verbrauchten E3-Nr.-11-Ledgers** | das Ledger der elften Freigabe (`artifacts/tk14-r15/egress-ledger`) ist **verbraucht**; die zwölfte Freigabe öffnet ein **eigenes** Ledger (`artifacts/tk14-e3-12/egress-ledger`) mit eigener Identität. Der Versuch, das alte Ledger mit der neuen Identität zu öffnen, wird **abgewiesen** |
| 7 | **Die Grenzen sind je Arm durchgesetzt** | **12 Requests je Arm** und **24 Requests insgesamt**; jeder externe Transportversuch braucht **beide** Permits (Experiment **und** Arm); ein Prozessneustart, eine Parallelität oder ein Abbruch können keine Grenze überschreiten |
| 8 | **Identische Task-Fixtures, Prompts, Modellparameter und Tool-Berechtigungen** | beide Arme fahren **dieselbe** Fixture (SHA-256-identisch), **denselben** Prompt, **dasselbe** Modell auf der Leitung und **dieselben** Modellparameter. Die Werkzeugpalette unterscheidet sich **um genau ein** Werkzeug: das Restore-Werkzeug der Behandlung (`mco_restore_original`) — die dokumentierte Ausnahme von R14 |
| 9 | **`--no-skills` in beiden Armen** | die Flag ist **symmetrisch** über beide Arme und erzeugt **null** Hilfsaufrufe; sie betrifft **nur** die Skill-Liste des Hosts |
| 10 | **Keine alternative Provider-Route, keine Redirects, keine zusätzlichen Probes** | die Allowlist des Transports enthält **genau eine** Adresse; eine Route außerhalb der Allowlist wird **vor dem Socket** verweigert (`MCO_R15_TRANSPORT_NON_LOOPBACK_ROUTE`); ein `302` wird **nicht** verfolgt; das Ledger des Laufs trägt **keine** Probe |
| 11 | **Technische Erfolgskriterien je Arm** | HTTP- und Response-Status gültig, **finaler Antworttext vorhanden**, **Provider-Usage vollständig**, **keine** unzulässige Route und **kein** Fallback, Egress-Ledger konsistent. Ist **eine** Bedingung nicht erfüllt, wird das Ergebnis **gesichert** und **sofort gestoppt**; Arm B startet **nicht** |
| 12 | **Qualitygate je Arm** | nennt ein Arm nicht **alle vier** Fehlerorte **und** **alle vier** Meldungen, gilt das Paar als **nicht erfolgreich**; die Verbrauchsbilanz behält den Arm **vollständig** und der Lauf **stoppt** |
| 13 | **Die Verbrauchsbilanz wird vollständig geführt** | das **persistente Ledger** ist maßgeblich für die Zahl der ausgehenden Requests; die **Provider-Usage** ist maßgeblich für die gemeldeten Tokens; eine **fehlende** Usage bleibt **UNKNOWN** und wird **nie** geschätzt und **nie** als Nullverbrauch ausgewiesen. Auch fehlerhafte oder ungültige Arme bleiben **vollständig** in der Bilanz |
| 14 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Das Restrisiko wurde vom Projektinhaber am 16.11.2026 **ausdrücklich** akzeptiert. Der Lauf kann es nicht begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent |
| 15 | **Unveränderte** Freigabelage für E1, E2 und E4–E8 | diese fünf Freigaben bleiben `nicht erteilt`; die zwölfte Freigabe ändert daran **nichts** |
| 16 | **Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine weiteren Provider-Aufrufe außerhalb dieses Paars** | nur die lokale Dokumentation; nach **dem einen A/B-Paar** wird **sofort gestoppt** — kein weiteres Paar, keine Wiederholung, kein zweiter Versuch. **Keine** Änderung an Kompressionsstrategien und **keine** Änderung an der OMP-Binary |

**Was die zwölfte Freigabe ausdrücklich nicht ist:**

- **Keine zwölfte Freigabe-Ebene über die elfte hinaus.** Sie ist
  eigenständig für **ein** Paar und erweitert keinen früheren Live-Test.
- **Keine Kostenaussage.** Unverändert: die Abo-Route meldet strukturell
  `0`, die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt
  unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`.
- **Keine Verallgemeinerung.** Ein einzelnes Paar bleibt ein
  **explorativer Befund**, keine allgemeine Einsparquote.
- **Keine Freigabe-Erweiterung für E1, E2 und E4–E8.** Sie bleiben
  unverändert nicht erteilt.

**Identität des Experiments:**

| Größe | Wert |
|---|---|
| Freigabetoken | `e3-2026-11-16-autonomous-live-isolated-ab` |
| Experiment-Identifier | `e3-2026-11-16-autonomous-live-isolated-ab` |
| Ablage des persistenten Ledgers | `artifacts/tk14-e3-12/egress-ledger` |
| Limit **des Experiments** | **24** externe Requests |
| Limit **je Arm** | **12** externe Requests — **je Arm durchgesetzt** |
| Aufgabe | `tk14-r14-a-log-diagnosis` (R14 Task A) |
| Flag | `--no-skills`, symmetrisch über beide Arme |
| Host | `omp/18.20.3`, SHA-256 `753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19` |
| Route | `http://100.64.0.10:2100/v1` (Tailscale-Gateway) |
| Laufartefakt | `artifacts/tk14-e3-12/controlled-run.json` |

**Ergebnis dieses Versuchs (16.11.2026): die Behandlung war isoliert —
der Vergleich ist dennoch technisch ungültig (Klasse 4), weil die
Provider-Usage eines Requests des Bypass-Arms fehlt.** Das Paar lief
vollständig: **8** externe Requests (**6** in Arm A, **5** beantwortet
und **1** abgebrochen, **2** in Arm B) gegen die gepinnte direkte
Route, **null** Verweigerungen, **null** Redirects, **null** Fallbacks,
**null** Hilfsaufrufe außerhalb des kontrollierten Transports. **Beide**
Arme erreichten HTTP 200, lieferten einen finalen Antworttext und nannten
**alle vier** Fehlerorte **und** **alle vier** Meldungen. Der Isolation-
Preflight war grün (Bypass-Arm: keine Extension, kein Hook, **0**
Marker, **0** Store-Dateien; MCO-Arm: Extension, Hook, **1**
Kompression, **1** Store-Schreibvorgang, **1** veröffentlichte
Referenz), und der **Negativtest** verweigerte den Start eines
kontaminierten Bypass-Arms mit `MCO_R15_TREATMENT_CONTAMINATED`
**vor** jedem externen Request.

| Größe | Arm A (`bypass`) | Arm B (`mco`) |
|---|---|---|
| Externe Requests | 6 (5 mit Usage, 1 ohne) | 2 (2 mit Usage) |
| Gesamttokens einschließlich Cache | 22 749 (**untere Schranke**) | 6 509 |
| Nicht gecachte Input-Token | 6 391 (**untere Schranke**) | 4 714 |
| Agenten-Turns | 5 | 2 |
| Werkzeugaufrufe | 8 | 2 |
| Latenz | 13 008 ms | 5 994 ms |
| Qualität | gelöst (8/8) | gelöst (8/8) |

**Warum der Vergleich ungültig ist:** ein Request des Bypass-Arms
wurde vom Host **abgebrochen**, bevor die Antwort eintraf; der Provider
meldete für ihn **keine** Usage. Sein Verbrauch bleibt **UNKNOWN**, die
Summe des Arms ist damit eine **untere Schranke**, und die Bedingung
„vollständige Usage" der Klasse 1 ist **nicht** erfüllt. Die Auswertung
weist deshalb **keine** Tokenänderung aus; die Differenz der gemeldeten
Summen (−16 240 Token) ist als **untere Schranke** markiert und **keine**
Messung. Der Unterschied wird zudem von der **Turn-Anzahl** getragen
(5 gegen 2): die verdichtete Zusammenfassung enthielt die Fehlerstellen
bereits, sodass der Agent im MCO-Arm nicht zusätzlich grep-en musste.

**Die zwölfte E3-Freigabe ist damit verbraucht.** Das eine Paar ist
gefahren; ein zweites Paar wäre ein Ersatzpaar und ist **nicht**
freigegeben. Eine **gültige** Wirkungsmessung braucht eine **neue**
E3-Freigabe. Der Auftrag endet hier: kein Push, kein Merge, keine
GitHub Actions, keine Installation, keine weiteren Provideraufrufe.
E1, E2 und E4–E8 bleiben unverändert nicht erteilt.

**Beleg des Laufs:**
`docs/development/tk14-e3-12-autonomous-live-ab.md` und die lokalen
Artefakte `artifacts/tk14-e3-12/isolation-preflight.json`,
`artifacts/tk14-e3-12/safety-preflight.json`,
`artifacts/tk14-e3-12/controlled-run.json`,
`artifacts/tk14-e3-12/live-evaluation.json` und
`artifacts/tk14-e3-12/egress-ledger/`.

---

## Die dreizehnte E3-Freigabe vom 17.11.2026 — Autonome Replikation

**Freigebende Person:** Projektinhaber (Kontoinhaber) — ausdrückliche
Freigabe in der Chat-Unterhaltung vom **17.11.2026**.

**Anlass:** Die zwölfte Freigabe hat die **Isolation der Behandlung**
erstmals bewiesen, aber **keinen gültigen Vergleich** geliefert: ein
Request des Bypass-Arms wurde vom Host abgebrochen, bevor die Antwort
eintraf, und der Provider meldete für ihn **keine** Usage. Die exakte
Tokenänderung blieb deshalb **UNKNOWN**, und die gemeldete Differenz
(−16 240 Token) war eine **untere Schranke** und keine Messung
(Klasse 4). Die dreizehnte Freigabe wiederholt **denselben** Versuch
unverändert und soll den positiven Befund der zwölften Freigabe mit
einem **unabhängigen, vollständig abgerechneten** Paar reproduzieren.

**Freigabeumfang:** genau **ein** autonomes A/B-**Paar** für R14 Task A
(`tk14-r14-a-log-diagnosis`) gegen die MiniMax-M3-Subscription-Route,
mit maximal **12** externen Requests je Arm und **24** Requests
insgesamt. Das **Zusatzkostenrisiko** (nutzungsabhängige Kosten oberhalb
des Subscription-Kontingents) ist vom Projektinhaber **ausdrücklich
akzeptiert**.

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Genau ein** autonomes A/B-Paar | ein Paar: Arm A (`bypass`) und Arm B (`mco`); keine weitere Aufgabe, kein weiteres Paar, **keine** Ersatzpaare, **keine** automatische Wiederholung; fällt Arm A technisch aus, startet Arm B **nicht** |
| 2 | **Der Versuch bleibt unverändert** | derselbe R14/R15-Benchmark, dieselbe Task-Fixture, dieselben Prompts, dieselben Modellparameter, dieselben Kompressionsstrategien, dieselbe Route, dieselbe Modellauflösung `manifest/minimax/MiniMax-M3-subscription`; freie Werkzeugwahl; frische Sessions, Workspaces und Stores je Arm; `--no-skills` symmetrisch über **beide** Arme |
| 3 | **Qualifiziertes OMP 18.20.3** | der ausgeführte Host ist `omp/18.20.3` mit dem SHA-256 `753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`; `omp/18.21.0` wird **nicht** verwendet und **nicht** automatisch zugelassen; bei Abweichung **kein** externer Request |
| 4 | **Vollständiger Offline-Preflight vor dem ersten externen Request** | `npm run guard` und `npm run verify`; die native Hostintegration und die native Restore-Abnahme; die Egress-Abdeckung und die native Providerprüfung; der Preflight `scripts/tk14-e3-13-preflight.mjs`; der isolierte Treatment-A/B und ein **kontaminierter** Bypass-Arm, der **vor jedem externen Request** verweigert wird; die identische Freigabe- und Experimentidentität in Runner **und** Provider. Bei Fehlschlag **kein** Live-Aufruf |
| 5 | **Neue, eigene Budgets** | Arm A: **12** Permits, Arm B: **12** Permits, Experiment: **24** Permits; jedes persistente Ledger ist **eigenständig** an E3 Nr. 13 gebunden; die verbrauchten Ledgers von E3 Nr. 11 und E3 Nr. 12 werden **nicht** weiterverwendet |
| 6 | **Jeder Transportversuch wird vor dem Socket autorisiert** | das **persistente Ledger** ist für die Request-Zählung maßgeblich; ein Request eines Arms braucht **beide** Permits (Experiment **und** Arm); ein Prozessneustart, eine Parallelität oder ein Abbruch können keine Grenze überschreiten |
| 7 | **Identische Freigabeidentität und Route** | die Arm-Ledgers, das globale Ledger, der Runner und der Provider tragen **dieselbe** Freigabe, **dieselbe** Experimentidentität und **dieselbe** Route; ein Prozess mit einer anderen Policy wird mit `MCO_R11_EGRESS_LEDGER_MISMATCH` abgewiesen |
| 8 | **Technische Erfolgskriterien je Arm** | HTTP- und Response-Status gültig, **finaler Antworttext vorhanden**, **Provider-Usage vollständig**, **keine** unzulässige Route und **kein** Fallback, Egress-Ledger konsistent. Ist **eine** Bedingung nicht erfüllt, wird das Ergebnis **gesichert** und **sofort gestoppt**; Arm B startet **nicht** |
| 9 | **Qualitygate je Arm** | nennt ein Arm nicht **alle vier** Fehlerorte **und** **alle vier** Meldungen, gilt das Paar als **nicht erfolgreich**; die Verbrauchsbilanz behält den Arm **vollständig** und der Lauf **stoppt** |
| 10 | **Die Verbrauchsbilanz wird vollständig geführt** | die **Provider-Usage** ist maßgeblich für die gemeldeten Tokens; eine **fehlende** Usage bleibt **UNKNOWN** und wird **nie** geschätzt und **nie** als Nullverbrauch ausgewiesen. Bei vollständiger Usage wird die absolute **und** die prozentuale Tokenänderung berechnet; bei fehlender Usage bleibt die exakte Änderung **UNKNOWN** und — falls mathematisch zulässig — wird eine **konservative Untergrenze** separat ausgewiesen. Kein unvollständiger Request wird aus der Bilanz entfernt |
| 11 | **Ausdrücklich akzeptiertes Restrisiko: mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents** | MiniMax M3 trägt als **einzige** der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Das Restrisiko wurde vom Projektinhaber am 17.11.2026 **ausdrücklich** akzeptiert. Der Lauf kann es nicht begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent |
| 12 | **Keine zusätzlichen Provider-Probes, kein Fallback, kein Ersatzpaar** | die Allowlist des Transports enthält **genau eine** Adresse; eine Route außerhalb der Allowlist wird **vor dem Socket** verweigert; ein `302` wird **nicht** verfolgt; das Ledger des Laufs trägt **keine** Probe; ein zweites Paar ist **nicht** freigegeben |
| 13 | **Unveränderte** Freigabelage für E1, E2 und E4–E8 | diese fünf Freigaben bleiben `nicht erteilt`; die dreizehnte Freigabe ändert daran **nichts** |
| 14 | **Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine weiteren Provider-Aufrufe außerhalb dieses Paars** | nur die lokale Dokumentation; nach **dem einen A/B-Paar** wird **sofort gestoppt** — kein weiteres Paar, keine Wiederholung, kein zweiter Versuch. **Keine** Änderung an Kompressionsstrategien und **keine** Änderung an der OMP-Binary |

**Was die dreizehnte Freigabe ausdrücklich nicht ist:**

- **Keine dreizehnte Freigabe-Ebene über die zwölfte hinaus.** Sie ist
  eigenständig für **ein** Paar und erweitert keinen früheren Live-Test.
- **Keine Kostenaussage.** Unverändert: die Abo-Route meldet strukturell
  `0`, die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt
  unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`.
- **Keine Verallgemeinerung.** Ein einzelnes Paar bleibt ein
  **explorativer Befund**, keine allgemeine Einsparquote.
- **Keine Freigabe-Erweiterung für E1, E2 und E4–E8.** Sie bleiben
  unverändert nicht erteilt.

**Identität des Experiments:**

| Größe | Wert |
|---|---|
| Freigabetoken | `e3-2026-11-17-autonomous-live-replication-ab` |
| Experiment-Identifier | `e3-2026-11-17-autonomous-live-replication-ab` |
| Ablage des persistenten Ledgers | `artifacts/tk14-e3-13/egress-ledger` |
| Limit **des Experiments** | **24** externe Requests |
| Limit **je Arm** | **12** externe Requests — **je Arm durchgesetzt** |
| Aufgabe | `tk14-r14-a-log-diagnosis` (R14 Task A) |
| Flag | `--no-skills`, symmetrisch über beide Arme |
| Host | `omp/18.20.3`, SHA-256 `753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19` |
| Route | `http://100.64.0.10:2100/v1` (Tailscale-Gateway) |
| Laufartefakt | `artifacts/tk14-e3-13/controlled-run.json` |

**Ergebnis dieses Versuchs (17.11.2026): BLOCKED vor dem ersten
externen Request — null Provideraufrufe.** Der Offline-Preflight ist
vollständig gefahren und **10 von 11** Gates sind grün. Das einzige
rote Gate ist der **qualifizierte Host**: die Datei mit dem SHA-256
`753c705d…` ist auf diesem Rechner **nicht mehr vorhanden** — der
Auto-Updater von OMP hat sie am 16.11.2026 durch die Version **18.22.0**
ersetzt, und die Sicherung der alten Datei wurde mitgedreht. Vorhanden
sind nur `omp/18.22.0` (installiert), `omp/18.21.0` (Sicherung) und
`omp/18.20.2` (Sicherung); **keine** davon trägt den freigegebenen
Digest. Nach Bedingung 3 und 4 folgt daraus: **kein** externer
Request, **kein** Paar, **keine** Verbrauchsbilanz.

Der Nachweis, dass **alle übrigen** Grenzen halten, liegt vor:

| # | Gate | Ergebnis |
|---|---|---|
| 1 | Branch, HEAD, sauberer Arbeitsbaum | **PASS** — `feat/tk13-pi-adapter`, `72bf7938cf5287b06ed95f0e06ebcd8117d08130` |
| 2 | `npm run guard` und `npm run verify` | **PASS** — 103 Testdateien, 1605 Tests, 0 Fehler |
| 3 | qualifiziertes OMP 18.20.3 mit dem Digest `753c705d…` | **FAIL** — die Datei existiert auf diesem Rechner nicht mehr |
| 4 | native Hostintegration und native Restore-Abnahme | **PASS** — 18 von 18 Prüfungen bzw. 16 von 16 gegen `omp/18.20.2` |
| 5 | Egress-Abdeckung und native Providerprüfung | **GO** — alle neun Pfade; der Host hat den registrierten Transport gerufen |
| 6 | isolierte Treatment-Isolation | **PASS** — Bypass-Arm ohne MCO, MCO-Arm mit Kompression, Store-Schreibvorgang und Referenz |
| 7 | kontaminierter Bypass-Arm | **PASS** — `MCO_R15_TREATMENT_CONTAMINATED` **vor** jedem externen Request, 0 Permits |
| 8 | identische Freigabeidentität und Route in Runner und Provider | **PASS** — der Provider registriert die gepinnte Route, sein Transport nimmt das Permit aus dem E3-13-Ledger |
| 9 | Budgets: 12 je Arm, 24 insgesamt, Permit vor dem Socket | **PASS** — der 13. Request des Arms und der 25. des Experiments werden verweigert |
| 10 | keine Wiederverwendung der Ledgers von E3 Nr. 11/12 | **PASS** — beide werden mit `MCO_R11_EGRESS_LEDGER_MISMATCH` abgewiesen |
| 11 | keine Route außerhalb der Allowlist, kein Redirect, keine Probe | **PASS** — 0 Versuche, kein zweiter Socket, 0 Proben |

**Die dreizehnte E3-Freigabe ist damit verbraucht.** Das Paar wurde
nicht gefahren: die Grenze der Freigabe wurde nicht überschritten, aber
auch **nicht erreicht**. Die **0** externen Requests belegen, dass **kein**
Cent verbraucht wurde. Für eine Wiederholung braucht es eine **neue**
E3-Freigabe — und einen Rechner, auf dem der qualifizierte Host
`omp/18.20.3` mit dem Digest `753c705d…` **vorhanden** ist (etwa durch
Wiederherstellung der Datei `omp.exe.1794843271560.15032.0.bak` oder
einer Neuinstallation dieser Version). Der Auftrag endet hier: kein Push,
kein Merge, keine GitHub Actions, keine Installation, keine weiteren
Provideraufrufe. E1, E2 und E4–E8 bleiben unverändert nicht erteilt.

**Beleg des Laufs:**
`docs/development/tk14-e3-13-autonomous-live-ab.md` und die lokalen
Artefakte `artifacts/tk14-e3-13/preflight.json` und
`artifacts/tk14-e3-13/egress-ledger/` (0 Permits, 0 Proben).

---

## Die vierzehnte E3-Freigabe vom 17.11.2026 — Autonome Replikation auf 18.22.0

**Freigebende Person:** Kontoinhaber — ausdrückliche Zustimmung in der
Chat-Unterhaltung vom **17.11.2026**.

**Anlass:** Die **dreizehnte** Freigabe ist **BLOCKED** vor dem ersten
externen Request ausgegangen — nicht wegen einer Grenzverletzung,
sondern weil der qualifizierte Host `omp/18.20.3` durch das automatische
Update von OMP ersetzt worden war. Genau diese Ursache ist inzwischen
beseitigt:

- **R17** hat `omp/18.22.0` nativ qualifiziert, seinen Digest
  `3987213b…d87569d7` festgeschrieben und die automatische Aktualisierung
  über OMPs **eigene**, dokumentierte Schalter (`update.auto`,
  `startup.checkUpdate`) abgeschaltet.
- **R17** hat die Runtime als **versionierte lokale Kopie**
  (`.runtime/omp/18.22.0/omp.exe`) gepinnt, die der Updater nicht
  berührt.
- **R18** hat die drei verbliebenen Offline-Blocker beseitigt: die
  Thinking-Capability-Sonden (über eine wahrheitsgemäße Deklaration),
  den Zählerfehler hinter `uncontrolled: -1` und die Flakiness der
  Multi-Original-Abnahme.

Was **fehlt**, ist der **Live-Nachweis** der Tokenwirkung des autonomen
A/B-Laufs auf der nun qualifizierten Runtime.

**Freigabeumfang:** **genau ein** autonomes A/B-Aufgabenpaar (R14 Task A,
`tk14-r14-a-log-diagnosis`) gegen die Subscription-Route
`manifest/minimax/MiniMax-M3-subscription`, mit **12 externen Requests je
Arm** und **24 Requests insgesamt**.

| # | Bedingung | Wortlaut der Einschränkung |
|---|---|---|
| 1 | **Genau ein** A/B-Paar | ein Paar, **kein** weiteres, **keine** automatische Wiederholung; fällt Arm A aus, startet Arm B **nicht** |
| 2 | **Ausschließlich** R14 Task A | `tk14-r14-a-log-diagnosis` mit freier Werkzeugwahl, dieselben Fixtures, derselbe Prompt und dieselben Laufzeitgrenzen in beiden Armen; **keine** andere Aufgabe |
| 3 | **Dieselbe** Modellroute und **dasselbe** Gateway | `manifest/minimax/MiniMax-M3-subscription`, `http://100.64.0.10:2100/v1`; die Route ist gepinnt |
| 4 | **Qualifizierte Runtime** | `omp/18.22.0`, SHA-256 `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7`; **Version und Digest** müssen demselben Registry-Eintrag entsprechen |
| 5 | **Versionierte Kopie, Update aus** | der Lauf fährt `.runtime/omp/18.22.0/omp.exe`; `update.auto` und `startup.checkUpdate` sind `false`, **gemessen** vor dem Lauf |
| 6 | **Neue, eigene Ledgers** | eigenes Experiment, eigener Freigabe-Digest, **12 Permits je Arm**, **24 insgesamt**; die Ledgers von E3 Nr. 11, 12 und 13 werden **verweigert** und nie fortgesetzt |
| 7 | **Permit vor dem Socket** | jeder externe Transportversuch nimmt **vor** dem Socket ein Experiment- **und** ein Arm-Permit; Hilfsaufrufe und Host-Kompaktierungen zählen vollständig mit |
| 8 | **Keine** Fallback-Route, **kein** Redirect, **kein** unbudgetierter Retry | ein Fallback, eine Routendrift oder ein 302 bricht den Lauf ab |
| 9 | **Capability deklariert** | das Wire-Modell trägt `reasoning: true`; die 7 Sonden je kaltem Agenten-Heim sind damit **ausgeschlossen** und im Preflight als **0** gemessen |
| 10 | **Treatment-Isolation** | Arm A **ohne** MCO, Arm B **mit** MCO; ein kontaminierter Bypass-Arm wird **vor** jedem externen Request verweigert |
| 11 | **Alle Modellrollen** über den kontrollierten R15-Provider | kein Hilfsaufruf darf am Transport vorbeigehen |
| 12 | **R11/R12-Response-Verarbeitung** unverändert | einschließlich des Dekompressionslimits |
| 13 | **Offline-Preflight vor** dem ersten externen Request | Branch, HEAD, sauberer Arbeitsbaum, `guard`, vollständiges `verify`, native Hostintegration, Restore, Multi-Original, R18-Regressionen, Egress- und Capability-Probe-Tests; bei Abweichung **BLOCKED**, keine externen Requests |
| 14 | **Tailscale-Nachweis** | die Gateway-Allowlist gilt nur bei aktivem Peer und **ohne** zusätzlichen HTTP-Provider-Aufruf |
| 15 | **Keine nachträgliche Ergebnisbereinigung** | fehlgeschlagene und ungültige Versuche bleiben in der Verbrauchsbilanz; eine fehlende Usage bleibt **UNKNOWN**, nicht null |
| 16 | **Unveränderte Freigabelage** für E1, E2 und E4–E8 | diese bleiben `nicht erteilt` |
| 17 | **Ausdrücklich akzeptiertes Restrisiko** | mögliche nutzungsabhängige Kosten oberhalb des Subscription-Kontingents; der Kontoinhaber hat dieses Risiko am 17.11.2026 **ausdrücklich akzeptiert** |
| 18 | **Kein** Push, **kein** Merge, **keine** GitHub Actions, **keine** Installation, **keine** weiteren Provider-Aufrufe außerhalb dieses Paars | nach dem einen Paar wird **sofort gestoppt** |

**Was die vierzehnte Freigabe ausdrücklich nicht ist:**

- **Keine Aufhebung der dreizehnten Freigabe.** E3 Nr. 13 bleibt als
  **BLOCKED mit null externen Requests** dokumentiert; sie wird **nicht**
  rückwirkend geändert, **nicht** übertragen und **nicht** erneut
  verbraucht.
- **Keine Kostenaussage.** Die Abo-Route meldet strukturell `0`, die
  Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt
  unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`.
- **Keine Verallgemeinerung.** Ein einzelnes Paar bleibt ein
  **explorativer Befund**, keine allgemeine Einsparquote.
- **Keine Freigabe-Erweiterung für E1, E2 und E4–E8.** Sie bleiben
  unverändert nicht erteilt.

**Identität des Experiments:**

| Größe | Wert |
|---|---|
| Freigabetoken | `e3-2026-11-17-autonomous-live-replication-ab-2` |
| Experiment-Identifier | `e3-2026-11-17-autonomous-live-replication-ab-2` |
| Ablage des persistenten Ledgers | `artifacts/tk14-e3-14/egress-ledger` |
| Limit **des Experiments** | **24** externe Requests |
| Limit **je Arm** | **12** externe Requests — **je Arm durchgesetzt** |
| Aufgabe | `tk14-r14-a-log-diagnosis` (R14 Task A) |
| Flag | `--no-skills`, symmetrisch über beide Arme |
| Host | `omp/18.22.0`, SHA-256 `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7` |
| Route | `http://100.64.0.10:2100/v1` (Tailscale-Gateway) |
| Capability des Wire-Modells | `reasoning: true` (MiniMax-M3) |
| Laufartefakt | `artifacts/tk14-e3-14/controlled-run.json` |

**Beleg des Laufs:** `docs/development/tk14-e3-14-autonomous-live-ab.md`
und die lokalen Artefakte `artifacts/tk14-e3-14/preflight.json` sowie
`artifacts/tk14-e3-14/egress-ledger/`.

---

## Der Lauf der vierzehnten Freigabe — Ergebnis vom 17.11.2026

Der Lauf ist **durchgeführt**: **10** externe Requests gegen die
freigegebene Route (**4** in Arm A, **6** in Arm B — **10 von 24**),
**kein** Refusal, **kein** Fallback, **kein** Redirect, **keine**
zusätzliche Provider-Probe. Der Offline-Preflight war **21 von 21**
Gates grün.

| Größe | Arm A (`bypass`) | Arm B (`mco`) | Differenz |
|---|---|---|---|
| Externe Requests | **4** | **6** | +2 |
| Requests **ohne** Usage (UNKNOWN) | **1** | **0** | −1 |
| Input-Token | 17 336 | 18 117 | +781 |
| Output-Token | 351 | 1 045 | +694 |
| Cache-Read-Token | 16 189 | 13 676 | −2 513 |
| **Gesamttokens einschließlich Cache** | **17 687** *(untere Schranke)* | **19 162** | **+1 475** *(untere Schranke)* |
| Nicht gecachte Input-Token | 1 147 | 4 441 | +3 294 |
| Agenten-Turns | 3 | 6 | +3 |
| Werkzeugaufrufe | 3 | 10 | +7 |
| Latenz | 5 265 ms | 9 680 ms | +4 415 ms |
| Qualität | gelöst (8/8) | gelöst (8/8) | gleich |

**Die Klassifikation ist Klasse 4 — technisch ungültiger Vergleich**
(`live-4-ungueltiger-vergleich`). Die Behandlung war isoliert und im
MCO-Arm nachweisbar angewandt (5 Kompressionen, 5 Store-Schreibvorgänge,
5 veröffentlichte Referenzen, **0** im Bypass-Arm); **beide** Arme lösten
die Aufgabe. Ungültig ist der Vergleich allein wegen **eines** Requests
des Bypass-Arms (Permit 0002, Outcome `reserved`): der Host brach ihn ab,
bevor die Antwort eintraf, und der Provider meldete **keine** Usage. Der
Verbrauch dieses Requests bleibt **UNKNOWN** und wird **nicht**
geschätzt.

**Die Richtung der zwölften Freigabe ist nicht repliziert.** Dort lag die
Summe des MCO-Arms unter der des Bypass-Arms; hier liegt sie **über**
ihr. Weil die einzige fehlende Usage dem **Bypass**-Arm gehört, kann
der wahre Abstand nur **kleiner** sein als +1 475 Token — die
**untere Schranke** der Ersparnis ist damit **negativ** (−1 475 Token,
−8,34 %). Die exakte Tokenänderung bleibt **UNKNOWN**.

**Die Freigabe ist verbraucht.** Die vierzehnte Freigabe deckt genau
**ein** Paar; ein weiterer Lauf unter dieser Freigabe ist **nicht**
gedeckt.

**Diese Freigabe erweitert E1, E2 und E4–E8 nicht.** Sie bleiben
unverändert nicht erteilt, und die Kostenklasse bleibt
`unverifiable_flat_rate`.

### Der Befund des R19 vom 17.11.2026 — die Ursache des Permits 0002

Der oben genannte Abbruch ist inzwischen **rekonstruiert**
(`docs/development/tk14-r19-request-abort-forensics.md`). Das Permit 0002
des vierzehnten Laufs **verließ die Maschine** (der Transportprotokoll
des Agenten-Heims weist `dispatched: true` aus), es kam **keine
Antwort** (`status: null`, 0 Byte), der Host brach den Request beim
**Sessionende** ab (`The operation was aborted.`), und die **Abrechnung
des Permits kam nie zustande** — der Ledger-Eintrag trägt deshalb
unverändert `outcome: reserved`.

Die Ursache der offenen Abrechnung ist ein **Fehler des Transports**: die
Abrechnung hing an der Fortsetzung des Async-Generators durch den Host.
Sie ist lokal und deterministisch reproduziert und behoben; der
**Verbrauch** des Requests beim Provider bleibt **UNKNOWN** und wird
**nicht** geschätzt.

**Die Klassifikation des vierzehnten Laufs ändert sich nicht:** er
bleibt **Klasse 4**. Der Verbrauch dieses Requests ist und bleibt
UNKNOWN, und die exakte Tokenänderung bleibt UNKNOWN.
