# Entwurf 03 — Kompressionskern: Reuse-/Lizenzpolitik, Kompressor-Set, Reversibilitätsvertrag

**Ticket:** [#3 Kompressionskern: Headroom einbetten, selektiv portieren oder eigenständig bauen](https://github.com/mco-research/mco/issues/3)
**Status:** Entwurf (Draft) zur menschlichen Bestätigung. Kein Merge, kein Issue-Kommentar, kein Produktionscode.
**Datum:** 2026-11-10
**Bindende Grundlage:** Der kanonische Entscheidungskommentar **„Verbindliche menschliche Entscheidungen (D1–D6)"** in Issue #2 (<https://github.com/mco-research/mco/issues/2#issuecomment-6771226771>) sowie die dort genannten Qualitätsinvarianten. Dieser Entwurf wiederholt D1–D6 nicht, sondern verweist darauf.

**Evidenz-Konventionen:**
- `[QUELLE]` = direkt belegt mit Pfad + Zeile (Repos) oder Pfad + Abschnitt (Dokumente in diesem Repo).
- `[MESSUNG]` = an diesem Host gemessen (`docs/research/01-environment.md`, `docs/research/03-integration-surfaces.md`).
- `[INFERENZ]` = meine Schlussfolgerung aus den belegten Fakten, nicht selbst gemessen.
- Alle externen Quellverweise aus `docs/research/02-headroom-fermat.md` §9 und `docs/research/04-cross-platform.md` §9 sind mit der dortigen Quellen-ID (`S…`) referenziert.

---

## 1. Ausgangslage in einem Satz

Die drei im Ticket genannten Routen sind (a) Node-API-Bindung zum Headroom-Rust-Core, (b) selektives Portieren nach TypeScript, (c) Python-Sidecar; D6 legt bereits fest, dass MCO einen **eigenständigen TypeScript-Kern** bekommt und Headroom nur **Referenz, nicht vorgeschriebene Laufzeit-Abhängigkeit** ist. Damit ist (c) faktisch schon ausgeschlossen, und (a) ist abzuwägen. `[QUELLE: docs/planning/decision-intake.md:23 (D6); Issue #3 Question]`

---

## 2. Kernentscheidung

> **Route (b) — eigenständige TypeScript-Implementierung der MVP-Kompressoren, mit auditierter, *nicht kopierter* Übernahme der Algorithmenideen und mit Byte-Paritäts-Fixtures als Abnahmekriterium.**
> Kein Rust-/Node-API-Binding im MVP. Kein Python-Sidecar. Headroom bleibt **ausführbare Spezifikation und Fixture-Quelle**, keine Abhängigkeit.

Die drei Gründe, in dieser Gewichtung:

**Grund 1 — Die Bindung ist unter der Cross-Platform-Pflicht die teuerste Route.**
`crates/headroom-core` ist `#![forbid(unsafe_code)]` und hat keine PyO3-Abhängigkeit — technisch also genau der Baustein, den eine `napi`-Bindung bräuchte. `[QUELLE: docs/research/02-headroom-fermat.md:179-180]` Aber:

- Die Crate ist **nicht auf crates.io** veröffentlicht (`headroom-core` → „does not exist"), MCO müsste also eine Git-Abhängigkeit oder eine vendortierte Kopie tracken. `[QUELLE: docs/research/02-headroom-fermat.md:581-583]`
- Sie ist **Version 0.1.0**, ihre Module sind `pub mod` „for internal convenience", und das Repo steckt mitten in der `REALIGNMENT`-Umstellung (Phase B/C/H) — breaking changes sind zu erwarten. `[QUELLE: docs/research/02-headroom-fermat.md:584-586]`
- Mit `default-features = false` bleiben immer noch `rusqlite` (gebündeltes C-SQLite), `tree-sitter` + 8 C-Grammatik-Crates, `icu_segmenter`, `tiktoken-rs`, `tokenizers`, `hf-hub` mit `ureq`+`rustls` — eine große native Oberfläche für ein Addon, das auf vier Plattformen ohne Compiler auf Endgeräten ausgeliefert werden muss. `[QUELLE: docs/research/02-headroom-fermat.md:587-592; docs/research/04-cross-platform.md:308 („compiles at install time" ist als Distributionsstrategie inakzeptabel)]`
- Node-API-Addons können aus einem SEA-VFS **nicht** geladen werden: `process.dlopen()` braucht eine echte Datei, `.node`-Assets müssen vorher in eine Temp-Datei geschrieben werden. `[QUELLE: docs/research/04-cross-platform.md:197]` Das trifft genau den Host, in dem MCO nach D2/D3 primär läuft.
- Und: es gibt **kein WASM-Target** in Headroom (`rusqlite`, `tree-sitter`, `ort`), was eine Browser-/WASM-Zwischenoption ebenfalls ausschließt. `[QUELLE: docs/research/02-headroom-fermat.md:322-323]`

**Grund 2 — Bun vs. Node macht eine Node-API-Bindung zusätzlich heikel.**
OMP ist ein **self-contained Bun-Binary** (`omp.exe`, 250 MB, `Bun v1.4.4` im Binary-String; kein externes Node/Bun nötig). `[MESSUNG: docs/research/01-environment.md:121]` Ein Bun-Prozess lädt Node-API-Addons grundsätzlich, aber jede native Abhängigkeit erzeugt eine zweite, Bun-spezifische Prebuild-Matrix neben der Node-Matrix — gegen das Toolchain-Argument aus Grund 1. `[INFERENZ aus docs/research/04-cross-platform.md:215-219]`

**Grund 3 — Das TS-SDK von Headroom ist kein Kompressor.**
Das npm-Paket `headroom-ai` ist ein **HTTP-Client für den Python-Proxy** (`sdk/typescript/src/client.ts:44`, `sdk/typescript/README.md:6-8`); es gibt keinen JS/WASM-Kompressionspfad im Repo. `[QUELLE: docs/research/02-headroom-fermat.md:19-24]` „Headroom in TypeScript einbetten" bedeutet also entweder Sidecar oder Node-Addon — beides ist hiermit begründet ausgeschlossen.

> `[INFERENZ]` Route (b) ist die einzige, die die D3-Plattformliste (Windows 10/11 x64, Linux x64, macOS ARM64+x64, **ohne** WSL/Docker/VM) mit *einer* Codebasis erfüllt, ohne je einen Compiler auf einem Endgerät vorauszusetzen.

---

## 3. Reuse- und Lizenzpolitik

### 3.1 Die drei erlaubten Reuse-Routen

| Route | Was | Zulässig? | Verbindliche Pflichten |
|---|---|---|---|
| **R1 — Auditiertes Apache-2.0-Reuse (Kopie)** | Code *kopieren* aus Headroom in MCO | **Optional**, nicht im MVP beschlossen | Apache-2.0 §4: `LICENSE` **wortgleich** mitliefern, `NOTICE` mitliefern, **geänderte Dateien kennzeichnen**, keine Marke „Headroom" verwenden. Kein Copyleft auf MCO-Code. |
| **R2 — Saubere Neuimplementierung (Clean Room)** | Ideen/Algorithmen neu in TypeScript, kein Code kopiert | **Der MVP-Pfad** | Keine Apache-2.0-Pflichten, solange keine wörtliche Übernahme von Code oder Kommentaren stattfindet. Redaktionell: kein „Copyright"-Header, kein „based on"-Verweis auf Headroom-Dateien. |
| **R3 — Verlinkung / Sidecar** | Rust-Addon bzw. Python-Prozess | **Ausgeschlossen für den MVP** | entfällt |

### 3.2 Was genau Apache-2.0 verlangt (und was MCO konkret tun muss)

Die Lizenzlage ist eindeutig und gut belegt:

> „Headroom is Apache-2.0 and can be reused, modified, embedded, and redistributed inside a proprietary TypeScript product, including as a compiled Rust dependency, provided you (1) ship the `LICENSE` text, (2) ship the `NOTICE` file in distributions, (3) mark modified files, and (4) do not use the 'Headroom' name/trademark. There is no copyleft obligation on MCO's own code." `[QUELLE: docs/research/02-headroom-fermat.md:36-42]`

Konkret für MCO, falls R1 je greift:

1. **`LICENSE` wortgleich mitliefern.** Die Upstream-Datei weicht minimal vom kanonischen Apache-2.0-Text ab (`LICENSE:51` liest „submitted to **the** Licensor for inclusion in the Work…" statt „submitted to Licensor…"; alles andere ist wortgleich). Das ist ein redaktionelles Artefakt, **keine Lizenzänderung**. Anweisung: **Upstream-Datei unverändert weitergeben**, kanonisches Apache-2.0 zitieren, **nicht „korrigieren"**. `[QUELLE: docs/research/02-headroom-fermat.md:112-118]` — **menschliche/legal Bestätigung nötig** (siehe §11, Punkt L1).
2. **`NOTICE` mitliefern.** 53 Zeilen: „Headroom / Copyright 2025 Headroom Contributors / This product includes software developed by the Headroom Contributors." plus Drittanbieter-Attributionen (tiktoken, Pydantic, sentence-transformers, FastAPI, NumPy, Tailwind, Alpine.js). Bei Weitergabe in ein MCO-Artefakt gehört sie in eine `THIRD_PARTY_NOTICES`-Datei des Artefakts. `[QUELLE: docs/research/02-headroom-fermat.md:108-111; docs/research/02-headroom-fermat.md:596-597]`
3. **Geänderte Dateien kennzeichnen** (Apache-2.0 §4(b)). Praktisch: Änderungsvermerke direkt an der Datei.
4. **Keine Marke.** Apache-2.0 §6 gewährt keine Trademark-Rechte; MCO darf sich nicht als „Headroom-powered" beschreiben. `[QUELLE: docs/research/02-headroom-fermat.md:728-729]`
5. **Kein SPDX-Header im Upstream** — 0 Treffer in allen `.rs`, 1 in 583 `.py`; die Lizenz stützt sich nur auf die Root-`LICENSE`. `[QUELLE: docs/research/02-headroom-fermat.md:105-107]` Für MCO ist das irrelevant (MCO schreibt seine eigenen SPDX-Header), aber es ist der Grund, warum eine Datei-für-Datei-Audit-Trail bei Reuse nötig ist.

**Entscheidung:** Im MVP wird **R2 (saubere Neuimplementierung)** angewendet. R1 bleibt als **offiziell vorgesehenes, aber nicht ausgeschlossenes** Instrument bestehen: Wenn ein Compressor sich als nicht sinnvoll nachbaubar erweist (z. B. die adaptive-K-Heuristik), darf **eine einzelne, klar benannte Quelldatei** audit- und adoptiert werden — mit vollständiger Apache-2.0-Pflicht (§3.2.1–4) und einem Eintrag im `THIRD_PARTY_NOTICES` des betroffenen Artefakts.

> `[INFERENZ]` R2 + optionale punktuelle R1 ist die einzige Route, die „auditiertes Apache-2.0-Reuse ist möglich, aber nicht verpflichtend" (D6) ohne Widerspruch umsetzt und dabei den Kern von externen Code frei hält.

### 3.3 Was **nicht** kopiert werden darf / soll

| Element | Regel | Beleg |
|---|---|---|
| **Kompress-Modellgewichte (Kompress / `chopratejas/kompress-v2-base`)** | **Absolute Ausschlussklausel.** Nicht in den Kern, nicht als optionale Dependency, nicht „nur zum Vergleich". Siehe §3.4. | `[QUELLE: docs/research/02-headroom-fermat.md:218, 293, 858-860]` |
| **Das Python-Paket `headroom/`** | Nicht als Laufzeit-Abhängigkeit; kein Sidecar (Route c ausgeschlossen). | `[QUELLE: docs/research/02-headroom-fermat.md:870]` |
| **Das Rust-Proxy `crates/headroom-proxy`** | Nicht einbetten; MCO betreibt laut D1 ohnehin kein Routing/Fallback. | `[QUELLE: docs/research/02-headroom-fermat.md:183-185]` |
| **Fermat-Code** | Nicht verwendbar: keine Lizenz, kein Quelltext, obfuskiert, auth-gegated; Artefakte nur macOS. | `[QUELLE: docs/research/02-headroom-fermat.md:44-47, 431-433, 416]` |
| **Fermat-Produktstrategie (Tool-Substitution)** | Nicht übernehmen: sie blockiert Read/Grep/Glob und macht Benchmark-Zuordnung unmöglich. | `[QUELLE: docs/research/02-headroom-fermat.md:640-643]` |
| **Die `REALIGNMENT/`-Pläne** | Nur lesen (als Kontext), nicht übernehmen. | `[QUELLE: docs/research/02-headroom-fermat.md:748-750]` |
| **Kommerzielle Enterprise-Logik** | Nicht vorhanden im Repo; irrelevant. | `[QUELLE: docs/research/02-headroom-fermat.md:363-365]` |
| **Benchmark-Zahlen** aus Headroom/Fermat | Nicht als MCO-Wert übernehmen. Headrooms eigene Zahlen widersprechen sich (0.21 ms p50 vs. 189 ms p50). | `[QUELLE: docs/research/02-headroom-fermat.md:345, 745-747]` |

### 3.4 Das Kompress-Modellgewichte-Problem — und warum ML draußen bleibt

Das Modell ist Apache-2.0 lizenziert **aber**: die Model Card nennt zwei **nicht-kommerzielle** Trainingsquellen, die **4,78 %** des Korpus ausmachen, und verweist auf `LICENSES.md`. Ob Apache-2.0-Gewichte, die teilweise auf nicht-kommerziellen Daten trainiert wurden, kommerziell nutzbar sind, ist eine **Rechtsfrage, keine Engineering-Frage**. `[QUELLE: docs/research/02-headroom-fermat.md:722-727; docs/research/02-headroom-fermat.md:858-860]`

Der Autor von `docs/research/02-headroom-fermat.md` formuliert die Regel selbst: **„Do not ship Kompress weights in a commercial MCO without an answer."** `[QUELLE: docs/research/02-headroom-fermat.md:727]`

Hinzu kommt ein zweites, technisches Argument, das unabhängig vom Recht trägt: **`torch` hat kein macOS-x64-Wheel und kein Windows-arm64-Wheel; `onnxruntime` hat kein macOS-x64-Wheel.** Ein ML-Stack bricht das geforderte macOS-x64-Ziel **fundamental** — Quellbau von torch auf Intel-Macs ist kein auslieferbarer Pfad. `[QUELLE: docs/research/04-cross-platform.md:302, 307, 453]`

> **Regel:** ML bleibt vollständig draußen. Das ist doppelt gedeckt — durch D6 („Python-/Modell-/semantische Kompression ist zurückgestellt") und durch die Plattform- und Lizenzlage. Diese Regel ist **nicht verhandelbar**, solange kein menschliches Legal-Signal vorliegt.

**Was statt ML passiert:** deterministische Kompression. Headroom selbst verzichtet bewusst auf LLM-basierte semantische Zusammenfassung („Not implemented: no LLM-based semantic summarisation anywhere"); die Determinismus-Entscheidung ist der zentrale Architekturunterschied zu Fermat. `[QUELLE: docs/research/02-headroom-fermat.md:224-228]` Das ist die Grundlage dafür, dass MCO-Kompressoren reine Funktionen ihres Inputs sind (§7).

### 3.5 Transitive Copyleft-Risiken (MPL-2.0) — und das Audit

`deny.toml` im Headroom-Repo erlaubt u. a. **MPL-2.0** neben MIT/Apache-2.0/BSD/ISC/Unicode/CC0/Zlib/0BSD. `[QUELLE: docs/research/02-headroom-fermat.md:267-268]` Wenn eine MPL-2.0-Crate in den transitiven Graph eines MCO-Binaries wandert, haftet **dateibezogenes** Copyleft an **genau diesen Dateien** — MCO-eigener Code bliebe davon frei, aber die betroffenen Dateien müssten offen bleiben. `[QUELLE: docs/research/02-headroom-fermat.md:718-721]`

**Audit-Verfahren für MCO (verbindlich):**

1. **Kein Rust im MVP** → es gibt keinen Cargo-Graphen, in den etwas transitiv wandern könnte. Der Audit-Punkt ist damit für den MVP **nicht existent** — das ist ein Argument für Route (b), kein Zufall.
2. Für die **npm-Seite** gilt: `npm` lizenz- und transitive Abhängigkeiten werden vor jedem Release über einen Lizenz-Check (z. B. `license-checker`-/`licensee`-artig) gegen eine **Positivliste** geprüft: MIT, Apache-2.0, BSD-2/3, ISC, Unicode-3.0, CC0-1.0, Zlib, 0BSD. **MPL-2.0 und Copyleft sind bis auf Weiteres verboten** — nicht weil sie verboten wären, sondern weil sie eine Datei-Offenlegungs-Pflicht auslösen, die der MVP nicht braucht.
3. Für jeden Fall, in dem Route (a) oder R1 doch greift, gilt: **vor** der Aufnahme in den Build ein dokumentierter `cargo deny`-/`cargo-about`-artiger Graph-Check mit explizitem Report über die tatsächlich ausgelieferte Feature-Kombination (`default-features = false`).

**Menschliche Entscheidung nötig:** Welche Lizenz-Positivliste ist für MCO verbindlich, und wer zeichnet sie gegen? (Siehe §11, Punkt L2.)

### 3.6 Umgang mit der Upstream-Drift

Headroom ist eine Ein-Organisation mit ~3.663 Commits und 79k Stars in 10 Monaten, 275 offenen Issues, laufendem `REALIGNMENT`-Refactor mit zwei Live-Implementierungen (Python + Rust), die byte-identisch bleiben müssen; die Lizenz kann für künftige Versionen geändert werden (Apache-2.0 ist für bereits erhaltene Versionen unwiderruflich, nicht für spätere Releases). `[QUELLE: docs/research/02-headroom-fermat.md:678, 685; docs/research/02-headroom-fermat.md:730-734]`

**Regel:** MCO trackt **keinen** laufenden Upstream-Branch. MCO trackt **einen gepinnten Snapshot** (§9). Kein `git`- oder `cargo`-Dependency auf Headroom im MVP.

---

## 4. Ist eine Rust-/Node-API-Bindung überhaupt noch auf dem Tisch?

**Antwort: für den MVP nein. Strukturell auf dem Tisch: ja, unter engen Bedingungen.**

Bedingungen, unter denen sie wieder aufgerollt wird (alle müssen erfüllt sein):

| # | Bedingung | Beleg / Begründung |
|---|---|---|
| B1 | Der Kern kommt ohne Rust nicht in eine akzeptable Zeit auf das Ziel-Niveau (d. h. eine ehrliche Portierung der adaptiven-K-Heuristik und der JSON-Sampling-Statistik ist nicht innerhalb des MVP-Budgets machbar **und** ein dauerhafter Wartungsaufwand daraus entsteht). | `[INFERENZ]` Kopfroom-Komplexität: `headroom-core` 51.478 Zeilen Rust, davon 23 Module `smart_crusher/`. `[QUELLE: docs/research/02-headroom-fermat.md:130, 210]` |
| B2 | Der Build für alle vier Pflichtziele (win-x64, linux-x64, darwin-arm64, darwin-x64) ist **ohne Compiler auf dem Endgerät** möglich — also Prebuilds oder ein Toolchain, das auf dem Zielrunner gebaut wird. | `[QUELLE: docs/research/04-cross-platform.md:308]` |
| B3 | Der SEA-VFS-Problemfall ist gelöst: `.node`-Assets müssen beim Start in eine echte Datei materialisiert werden, was Startup-Kosten und „ Antivirus-Fehlalarme" bedeutet. | `[QUELLE: docs/research/04-cross-platform.md:197]` |
| B4 | Ein Upstream-Snapshot ist **gepinnt und lizenz-auditiert**, inkl. `cargo deny`-Report über die exakt ausgelieferte Feature-Kombination. | `[QUELLE: docs/research/02-headroom-fermat.md:587-592, 718-721]` |
| B5 | Headroom veröffentlicht eine stabile, versionierte öffentliche Rust-API (`headroom-core` ist derzeit 0.1.0, unveröffentlicht, `pub mod` „for internal convenience"). | `[QUELLE: docs/research/02-headroom-fermat.md:581-586]` |

> `[INFERENZ]` B5 ist der eigentliche Blocker und er ist derzeit nicht erfüllt. Deshalb ist die Bindung **nicht** die Rückfallroute des MVP, sondern eine **spätere, neu zu bewertende** Option.

**Node-API-Bindung vs. Bun:** OMP läuft als self-contained Bun-Binary (`Bun v1.4.4`). `[MESSUNG: docs/research/01-environment.md:121]` Ein Bun-Prozess kann Node-API-Addons laden, aber jeder native Build erzeugt eine **zweite** Prebuild-Matrix (Bun vs. Node) — das verdoppelt Build- und Signieraufwand pro Ziel, obwohl der Kern laut D6 in **beiden** Hosts laufen muss (OMP=Bun, Pi=Node ≥ 22). `[INFERENZ aus docs/research/01-environment.md:121, 244; D3]`

**Gegenprobe „Aber der Rust-Core ist doch `#![forbid(unsafe_code)]`":** Das Argument adressiert Speichersicherheit, nicht Lieferkette. Das Problem der Bindung ist nicht `unsafe`, sondern **Prebuild-Matrix × 2 Runtimes × 4 Plattformen × SEA-Addon-Entpackung × unstabiler 0.1.0-API**. `[INFERENZ]`

---

## 5. Der minimale deterministische Kompressor-Set des MVP

### 5.1 Reihenfolge (verbindlich)

Die Reihenfolge folgt D3 (Kern → OMP-Referenz → Pi → gemeinsame Adapter-Contract-Tests) **und** der Yield-Hierarchie aus §7.3.

| Reihenfolge | Compressor | Inhaltstyp | Warum in dieser Position | Referenzimplementierung (nur als Spezifikation) |
|---|---|---|---|---|
| **1** | **JSON-Array** (statistische Reduktion von JSON-Arrays) | Tool-Ergebnis: API-Antworten, Array-Dumps | Höchster rechnerischer Hebel; deterministisch; Kopfroom beschreibt 90,6 %/83,1 % für JSON als interne, aber **nicht übertragbare** Eigenangabe | `crates/headroom-core/src/transforms/smart_crusher/` (23 Module) `[QUELLE: 02-headroom-fermat.md:210]` |
| **2** | **Log-/Build-Output** | `bash`, Testläufe, Build-Logs | Deterministisch, Format-Dispatch, Stack-Trace-Zustandsautomat — der zweite am besten spezifizierte Algorithmus | `transforms/log_compressor.rs` `[QUELLE: 02-headroom-fermat.md:211]` |
| **3** | **Diff** | `git diff`, Patch-Output | Klein und wertvoll; Hunk-Ranking; **hohe Gefahr, Protected Content zu beschädigen** → eigene Schutzregeln (§6) | `transforms/diff_compressor.rs` `[QUELLE: 02-headroom-fermat.md:213]` |
| **4** | **Search-Result** | `grep`/`rg`-Dumps | Formatbewusstes Eliding; **Achtung**: Headrooms eigener Benchmark zeigt für grep **0 %** Kompression — der Compressor muss den Aufwand rechtfertigen oder es bleibt weg | `transforms/search_compressor.rs` `[QUELLE: 02-headroom-fermat.md:213, 344]` |
| **5** | **Tabular/Config** | CSV/TSV/Markdown-Tabellen, YAML/TOML/INI | Formatnative, gut reversibel | `transforms/{tabular,config}_compressor.py` `[QUELLE: 02-headroom-fermat.md:213]` |
| **6** | **Zeilenverdichtung (dense-line eliding)** | generischer Text | Auffangnetz für unklassifizierbaren Text | `TextCrusher` `[QUELLE: 02-headroom-fermat.md:168]` |

**Nachvollziehbarkeit der Reihenfolge:** JSON zuerst, weil das Volumen im Agenten-Kontext dort konzentriert ist; Logs zweitens, weil Fehlersignale (Stack Traces) geschützt werden müssen und der Compressor dafür am besten spezifiziert ist; Diff/Search/Tabular folgen, weil sie kleiner und jeweils formatgebunden sind. `[INFERENZ]`

### 5.2 Was **ausdrücklich nicht** in den MVP kommt

| Element | Grund |
|---|---|
| **AST-Code-Kompression** (tree-sitter, 8 Grammatiken) | Bei Headroom standardmäßig **aus** (`min_tokens_to_compress=50`, `min_chars_for_block_compression=500`, `protect_recent_code=4`, `protect_analysis_context=True`); deaktiviert sich selbst, wenn die letzte User-Nachricht „analyze/review/explain/fix/debug/optimize/error/bug" enthält; Headroom-Benchmark: Python-Quellcode **0 %**. `[QUELLE: 02-headroom-fermat.md:212, 344]` Hohe Kosten, messbarer Nutzen ~0. |
| **HTML-Extraktion** | Nicht der MVP-Hebel (`tool_result` eines Coding-Agents). `[INFERENZ]` |
| **ML/Kompress** | §3.4 — Lizenz + Plattform. |
| **Relevance-Split (BM25/bge/hybrid KEEP-vs-DROP)** | Benötigt Embeddings = ML. `bge-small` ist optionaler Embedding-Pfad. `[QUELLE: 02-headroom-fermat.md:216]` |
| **Cross-Turn-Dedup** | Braucht turn-übergreifende Zustandsführung; laut D2 ist Kontext im MVP **nur Analyse/Messung**, keine aktive Mutation der gesamten Historie. `[QUELLE: 02-headroom-fermat.md:214; D2]` |
| **Read-Lifecycle (stale/superseded)** | Braucht Dateisystem-/mtime-Wissen und Turn-Zustand; D2-Kontextgrenze. `[QUELLE: 02-headroom-fermat.md:215]` |
| **Live-Zone-/Frozen-Prefix-Berechnung als Provider-Spezifik** | MCO ist provider-unabhängig (D1) und darf laut D1 kein Routing betreiben. Anthropic hat explizite `cache_control`-Marker, OpenAI Chat/Responses haben implizite Präfixe, **Gemini hat gar keinen Dispatcher** im Headroom-Code (`grep compress_gemini crates/` → 0 Treffer). `[QUELLE: 02-headroom-fermat.md:664-667]` Der Kern darf daher **keine** Provider-Semantik enthalten (siehe §7.2). |
| **Cold-Prefix-Recompat** | Setzt Cache-TTL- und Provider-Semantik voraus. `[QUELLE: 02-headroom-fermat.md:221]` |
| **Proxy** | Laut D2 außerhalb des MVP. |

---

## 6. Reversibilitätsvertrag

### 6.1 Klassifikation

Jeder Compressor muss sich **selbst** als eine von drei Klassen deklarieren. Die Klasse ist Teil der Strategie-Schnittstelle (§7.1), nicht eine Property des Aufrufers.

| Klasse | Definition | Zulässig im MVP? | Bedingungen |
|---|---|---|---|
| **L — lossless** | `decode(compress(x)) === x` **byteweise**, für **jedes** `x` im Zuständigkeitsbereich. | **Ja — bevorzugt.** Default, wo erreichbar. | Round-Trip **muss** verifiziert werden (siehe §6.2). |
| **R — reversible-lossy** | Der Originalinhalt geht in einem **separaten Original-Store** verloren-sicher erhalten; der komprimierte Platzhalter enthält einen **auflösbaren Verweis**. Verlust ist *reversibel*, nicht verlustfrei. | **Ja — im MVP zulässig, mit Auflagen.** | Store muss das Original **vor** der Rückgabe persistiert haben (§6.4). Verweis muss **auflösbar** sein (§6.3). Auflösbarkeit darf nie von einem externen Dienst abhängen. |
| **I — irreversible** | Inhalt geht verloren, ohne Wiederherstellungsweg. | **Nein.** Im MVP **verboten** für alles, was ein Agent liest. | Ausnahme nur für Inhalte, die per Definition nicht wiederherstellungsrelevant sind — und die gibt es im MVP nicht. |

**Was „lossless" heißt, ist eng definiert:** byteweise Gleichheit nach Round-Trip, **einschließlich** Zeilenenden, Leerzeichen und Key-Reihenfolge. Headroom erzwingt das mit `serde_json` mit `preserve_order`, `arbitrary_precision` und `raw_value` — „needed for byte-faithful JSON passthrough". `[QUELLE: 02-headroom-fermat.md:298-299]` MCO muss dasselbe tun: **kein JSON-Normalisieren** (kein Key-Sortieren, kein Zahlen-Rounden, kein Unicode-Normalisieren).

### 6.2 Round-Trip-Verifikation ist Pflicht, nicht optional

Headrooms Muster: verlustfreie Kompaktierung mit **exakten Inversen**, **selbst-verifiziert zur Laufzeit**, mit **Revert bei fehlgeschlagenem Round-Trip**. `[QUELLE: docs/research/02-headroom-fermat.md:217]` Und im Agent-Modus: `verify_lossless` erzwingen, jede Nachricht revertieren, die nicht beweisbar round-trippt. `[QUELLE: docs/research/02-headroom-fermat.md:248-251]`

**MCO-Regel:**
- Jeder L-Compressor **muss** bei jedem Aufruf seinen Round-Trip prüfen, **bevor** die komprimierte Fassung zurückgegeben wird. Bei Fehlschlag → **Fallback auf das Original** (§8).
- Der Round-Trip-Check kostet Rechenzeit; er ist aber die einzige technische Absicherung der „sicherer Original-Fallback"-Invarianten.
- Der Check ist **standardmäßig an**, nicht abschaltbar ohne explizite Policy-Option.

### 6.3 Auflösbarkeit — die R-Klasse im Detail

- Der Platzhalter enthält eine **ID**, die aus dem Inhalt abgeleitet ist (Content-Hash), plus **Art** und **Größe** — Headrooms Marker-Form ist `<<ccr:HASH,KIND,SIZE>>`, Hash 12–24 Hex-Zeichen. `[QUELLE: docs/research/02-headroom-fermat.md:242-244]` MCO übernimmt **die Idee des auflösbaren Markers**, nicht die Marker-Syntax (die ist Headroom-spezifisch und würde in MCO-Transkripten falsche Herkunft suggerieren).
- Auflösung ist **lokal** und muss **ohne Netz** funktionieren. Das ist die Abgrenzung zu Fermat, das ausgewählten Kontext über **cloud-hosted compression models** leitet. `[QUELLE: docs/research/02-headroom-fermat.md:494-500]`
- Der Original-Store ist **verpflichtend**, bevor ein R-Ergebnis zurückgegeben wird (§6.4).
- **TTL:** Headroom nutzt `DEFAULT_CCR_TTL_SECONDS = 1800`. `[QUELLE: docs/research/02-headroom-fermat.md:235]` MCO muss ein TTL festlegen — **offen**, siehe §11 Punkt O1. Der Wert ist eine Produktentscheidung, keine technische.

### 6.4 Original-Store: Reihenfolge der Operationen

**Verbindliche Reihenfolge** (aus der Qualitätsinvariante „sicherer Original-Fallback" und „zuverlässige Originale" in D6):

```
1. Original empfangen (unverändert, inkl. Metadaten: toolName, toolCallId, SessionId, Zeitstempel)
2. Klassifizieren → Compressor wählen
3. Original **in den Store schreiben** und **Write bestätigen** (bzw. Fehler melden)
4. Komprimieren (Rückgabewert des Compressors: Bytes + deklarierte Klasse + ggf. ID)
5. Falls Klasse L: Round-Trip verifizieren; bei Fehlschlag → Schritt 3 zurück (Original zurückgeben)
6. Falls Klasse R: ID im komprimierten Text referenzieren, Original bleibt im Store
7. Ergebnis an den Adapter zurückgeben
```

**Schritt 3 vor Schritt 4 ist zwingend.** Headroom macht es umgekehrt-ish und „fails loud" bei CCR-Writes, revertet also bei Round-Trip-Fehler. `[QUELLE: docs/research/02-headroom-fermat.md:704-706]` Für MCO ist die Reihenfolge strenger: **ohne persistiertes Original kein komprimiertes Ergebnis.**

### 6.5 Admissibilität: was im MVP erlaubt ist

| Nutzung | Zulässig? | Begründung |
|---|---|---|
| R-Klasse auf **Tool-Result-Text** (`tool_result` von `read`, `bash`, `grep`, `find`, `glob`) | **Ja** — das ist der MVP-Hebel (D2). | D2 |
| R-Klasse auf **Log-/Diff-/Search-Inhalten** | Ja, unter Protected-Content-Regeln (§6.6). | §6.6 |
| R-Klasse auf **Code-Quelltext** | **Nein** — AST-Kompression ist ohnehin nicht im MVP; Zeilen-/Zeilennummern-Bezug geht verloren. | §5.2 |
| Irreversible Kompression | **Nein.** | §6.1 |
| Kompression des **System-Prompts** | **Nein.** Eine Rewrite invalidiert System- und Message-Cache-Ebenen. | `[QUELLE: docs/research/03-integration-surfaces.md:241]` |
| Kompression von **`tools[]`** | **Nein.** „Modifying tool definitions … invalidates the entire cache." | `[QUELLE: docs/research/03-integration-surfaces.md:95]` |
| Kompression von **Thinking-Blöcken** | **Nein.** „Dropping a thinking block invalidates from that block forward"; signierte Blöcke müssen byte-identisch durchgereicht werden. | `[QUELLE: docs/research/03-integration-surfaces.md:123, 243]` |
| Kompression von **Bildern** | **Nein.** „Adding/removing images anywhere invalidates the message cache." | `[QUELLE: docs/research/03-integration-surfaces.md:242]` |
| Kompression des **System-Prompts der Pi-Extension** | **Nein** — siehe oben. | |

---

## 7. Protected-Content-Regeln

Diese Regeln gelten **unabhängig vom gewählten Compressor**. Ein Compressor, der sie verletzt, ist im MVP **nicht zugelassen** (Admissibilitätsprüfung, §9).

### 7.1 Tool-Call-IDs und Nachrichtenbeziehungen

- **IDs werden nie geändert.** Anthropic verlangt exakte Adjazenz und 1:1-Paarung von `tool_use_id` ↔ `tool_call_id`; „Tool result blocks must **immediately follow** their corresponding tool use blocks"; „tool_use ids were found without tool_result blocks immediately after". `[QUELLE: docs/research/03-integration-surfaces.md:125-128]` MCO fasst **niemals** `tool_call_id`, `tool_use_id` oder Message-Rollen an.
- **Die Beziehung zwischen Tool-Call und Tool-Result** (welcher Call zu welchem Result gehört) muss nach Kompression **rekonstruierbar** bleiben: Der Kompressor arbeitet **innerhalb** eines einzelnen Tool-Result-Bodies, nie über Message-Grenzen hinweg.
- **MCO fasst niemals `tools[]`, `model`, `tool_choice` oder Thinking-Blöcke an.** „Treat them as an immutable cache spine." `[QUELLE: docs/research/03-integration-surfaces.md:288 (H5)]`

### 7.2 Stack Traces

- Innerhalb einer Stack-Trace-Region gilt: **keine Zeile wird gelöscht, keine Zeilennummer wird verändert.** Headrooms Log-Compressor hat dafür einen eigenen Stack-Trace-Zustandsautomat, der **Leerzeilen innerhalb von Python-Tracebacks erhält**. `[QUELLE: docs/research/02-headroom-fermat.md:211]` MCO übernimmt die **Regel**, nicht den Code.
- Der **Exception-Typ, die Exception-Message und der Frame-Pfad** bleiben im Ergebnis erhalten. Zeilennummern werden erhalten (§7.4).

### 7.3 Test-Fehlschläge

- **Test-Framework, Test-Name, Fehlermeldung und Fehlerklasse** bleiben im komprimierten Ergebnis lesbar. Ein „FAILED"- oder Fehler-Indikator muss **nicht** durch Elision verschwinden.
- **Konservative Dedup-Regel:** Headroom normalisiert beim Dedupe **nur die Trailing-Region nach `:` bzw. `=`** — der Prefix bleibt unangetastet. `[QUELLE: docs/research/02-headroom-fermat.md:211]` MCO folgt dem: Dedupe ist zulässig, aber **nur** in der Trailing-Region.
- **Retentionspflicht:** Fehler- und Anomalie-Items sind **verpflichtend** zu behalten — Headroom erzwingt bei JSON-Statistik „mandatory retention of error/anomaly items (>2σ)". `[QUELLE: docs/research/02-headroom-fermat.md:210]` MCO übernimmt das als harte Regel, nicht als Heuristik.

### 7.4 Diffs

- **Hunk-Header, Dateipfade, Zeilennummern und +/-/Kontext-Marker bleiben erhalten.** Ein Diff, dessen Zeilennummern verändert werden, ist wertlos — er verliert die Referenz auf die Quelldatei.
- Hunks dürfen **ausgedünnt** werden (Kontextzeilen entfernt), aber **nie** so, dass eine Zeile verändert wird.

### 7.5 Pfade und Zeilennummern

- **Dateipfade werden nie gekürzt, nie relativiert, nie mit Ellipsis abgeschnitten.**
- **Zeilennummern** (`file:line`, `file:line:col`) bleiben **exakt**.
- Pfade und Zeilennummern sind **beidseitig schutzbedürftig**: Headrooms eigener Prosa-Compressor (Fermat) „preserves file names/paths, tables, and code blocks verbatim" — MCO übernimmt das als Mindeststandard. `[QUELLE: docs/research/02-headroom-fermat.md:472-474]`

### 7.6 Secrets

- **Secret-Passwort / Schlüssel-Wert-Paare werden vor Persistenz und vor Log-Preview redigiert.** Headroom macht das über einen Regex auf Key/Value-Paare (`compression_store.py:68,121`); Payload-Previews in Logs sind standardmäßig **aus**, außer `HEADROOM_LOG_PAYLOAD_PREVIEW` ist gesetzt. `[QUELLE: docs/research/02-headroom-fermat.md:252-254]`
- **MCO-Erweiterung (eigene Pflicht):** Auch der **komprimierte** Text darf keine Secret-Werte enthalten. Das ist keine Ableitung aus Headroom, sondern eine eigene MCO-Invariante aus der Qualitätsliste „keine Offenlegung von Secrets".
- **Anzeige des Originals ist ebenfalls redigiert**, sonst umgeht die Redigierung über den Restore-Pfad. `[INFERENZ]`
- Die Manifest-Seite zeigt das Muster: `authorization, cookie, set-cookie, proxy-authorization, x-api-key` werden als sensibel behandelt und verworfen. `[QUELLE: docs/research/03-integration-surfaces.md:205]` MCO nutzt mindestens diese Liste, plus provider-spezifische Muster.

### 7.7 System- und Developer-Instructions

- **System- und Developer-Instruktionen werden nie komprimiert und nie gekürzt.** Sie sind Teil des **Cache-Spine** (§6.5).
- Regel-Dateien, Skill-Definitionen und Agent-Anweisungen sind **Protected Content** — ein Kompressor, der sie sieht, lässt sie **unverändert**.
- Auch im OMP-Betrieb: die OMP-Session enthält `RULES.md` (144 Zeilen) und 50 Skills — allesamt potenziell Instruktionsträger. `[MESSUNG: docs/research/01-environment.md:124, 128]` `[INFERENZ]`

---

## 8. Fail-Safe-Verhalten

### 8.1 Der Grundsatz

**Fail-open auf das Original.** Jeder interne Fehler führt zum unveränderten Original, **nicht** zu einem leeren, halben oder geratenen Ergebnis.

Headroom verfolgt dieselbe Disziplin: „never raises", „fails loud" für CCR-Writes, aber **revertet bei Round-Trip-Fehler**. `[QUELLE: docs/research/02-headroom-fermat.md:704-706]`

### 8.2 Die Fehlerfälle und ihr Verhalten

| Fehlerfall | Verhalten | Beleg/Anker |
|---|---|---|
| Compressor wirft (Exception) | → **Original zurückgeben**, Fehler intern loggen (ohne Inhalt), Zähler erhöhen. | Fail-open-Regel oben |
| Compressor liefert Ergebnis, das **nicht deklarierter Klasse** entspricht (z. B. R behauptet, verliert aber Bytes) | → Ergebnis verwerfen, **Original** zurückgeben. | §6.1-Klassendeklaration ist Teil des Vertrags |
| Round-Trip schlägt fehl (Klasse L) | → **Original** zurückgeben. | §6.2 |
| **Original-Store-Write** schlägt fehl (Klasse R) | → **Original** zurückgeben. Kein komprimiertes Ergebnis ohne persistiertes Original. | §6.4 Schritt 3 |
| Inhalt **nicht klassifizierbar** | → **Original** zurückgeben, als „unclassified" markieren. **Kein Auffang-Compressor** auf beliebige Bytes. | §8.3 |
| Inhalt ist **protected** (System-Instruktion, Secret-Treffer, Thinking-Block, `tools[]`) | → unverändert durchreichen. | §7 |
| Inhalt ist **zu klein** | → unverändert durchreichen. Kompression kleiner Payloads ist Rauschen und kann unter die Cache-Minimumlänge fallen. | `[QUELLE: docs/research/03-integration-surfaces.md:101]` („below it, requests are processed without caching" — Minimum 512–4096 Tokens modellabhängig) |
| Adapter-/Host-Fehler (OMP oder Pi) | → Adapter darf keine Fehler an den Agenten durchreichen; der `tool_result` bleibt semantisch identisch zum Original. | §10 |

### 8.3 „Unklassifizierbar" ist ein Ergebnis, kein Fehler

Der Content-Detector von Headroom ist ein eigener Baustein (`content_router.py`, `content_detector`-Fixtures in der Parity-Suite). `[QUELLE: docs/research/02-headroom-fermat.md:159, 329-330]` MCO braucht **keinen** Content-Detector für den MVP, wenn die Klassifikation **in den Adapter** verlagert wird: Der Adapter weiß, **welches Tool** den Output erzeugt hat (`toolName` ist in beiden Hooks verfügbar). `[QUELLE: docs/research/03-integration-surfaces.md:266 („Sees `toolName`, `toolCallId`, `event.input`")]`

> `[INFERENZ]` **Empfehlung:** Der Compressor-Dispatcher bekommt vom Adapter **einen Tool-Typ-Hinweis** (`read` | `bash` | `grep` | `find` | `glob` | `other`) plus den Inhalt. Damit ist die "content detection" im MVP **trivial** und der TextCrusher-Auffangnetz-Compressor wird praktisch unneeded. Das reduziert die MVP-Komplexität erheblich. Der Dispatcher darf den Hinweis **ignorieren** (der Compressor prüft selbst das Format) — er ist eine **Optimierung**, keine Wahrheit.

---

## 9. Was den Kern austauschbar macht — die Strategie-Schnittstelle

### 9.1 Das Interface (skizzenhaft, keine Implementierung)

Der Kern definiert **eine** Kompressor-Schnittstelle. Ein Compressor ist eine reine Funktion:

```
Compressor
  id:            string          // stabil, z. B. "json-array", "log", "diff", "search", "tabular-config", "text-lines"
  detect(text):  Confidence      // 0..1, wie sicher ist der Content-Typ
  compress(input: CompressInput): CompressResult
  // CompressResult:
  //   kind: "lossless" | "reversible-lossy"
  //   text: string              // komprimiert (bei R: enthält auflösbaren Verweis)
  //   storeId?: string          // nur bei R: ID des persistierten Originals
  //   originalBytes: number     // Originalgröße
  //   compressedBytes: number
  //   protectedHits: string[]   // welche Protected-Content-Regeln gegriffen haben
```

**Pflichtvertrag jedes Compressors:**
1. **Deterministisch:** gleicher Input ⇒ gleicher Output, byteweise. Kein `Date.now()`, kein `Math.random()`, keine Set-/Map-Iterationsreihenfolge, keine Locale-/Zeitzonenabhängigkeit, keine Sortierung über `Object.keys` eines nicht-garantiert geordneten Objekts. *Begründung:* Determinismus ist die Voraussetzung dafür, dass Kompression cache-sicher ist — „Same input → different bytes → prefix never matches". `[QUELLE: docs/research/03-integration-surfaces.md:240]`; und Headrooms Determinismus-Design als Architekturvorbild `[QUELLE: docs/research/02-headroom-fermat.md:613-616]`
2. **Kein I/O.** Ein Compressor liest keine Dateien, keine Netze, keine Umgebungsvariablen, keine Uhr. Nur der Store (Schritt 3) darf I/O — und der Store ist *außerhalb* des Compressors.
3. **Kein Zustand zwischen Aufrufen.** Alle notwendigen Kontexte (z. B. Dateipfad) kommen als **Eingabeparameter**.
4. **Kein Wissen über OMP, Pi, Manifest, Provider oder Modelle.** (siehe §9.2)
5. **Deklariert seine Reversibilitätsklasse.**
6. **Wirft nie.** Fehler werden als Ergebnisobjekt mit `kind: "error"` gemeldet; der Aufrufer fällt auf das Original zurück. *Hinweis:* Dies widerspricht der Headroom-Konvention „never raises" insoweit nicht, als das Verhalten identisch ist (Rückfall auf Original) — nur ist die Form eine Fehlerklasse statt einer Exception. `[INFERENZ]`

### 9.2 Was der Kern **nicht** wissen darf

| Verbot | Grund |
|---|---|
| **Kein OMP-Wissen** (kein `omp://`-Schema, keine OMP-Eventnamen, kein OMP-Artifact-Verzeichnis) | Sonst ist der Kern nicht in Pi benutzbar (D3: „Pi auf demselben Kern"). |
| **Kein Pi-Wissen** (kein `ExtensionAPI`, kein `registerTool`, keine Pi-URL-Schemata) | Symmetrisch. |
| **Kein Manifest-Wissen** (keine Gateway-URL, keine `X-Manifest-*`-Header, kein Modellnamen-Spiegel) | D1: Manifest ist optional; MCO ist unabhängig. |
| **Kein Provider-Wissen** (kein `cache_control`, kein Anthropic/OpenAI/Gemini-Schema) | D1 (provider-unabhängig) + Gemini fehlt ohnehin komplett bei Headroom. `[QUELLE: docs/research/02-headroom-fermat.md:664-667]` |
| **Kein Modell-/Tokenisierungs-Wissen** | Die Tokenzählung ist Sache des Messsubstrats (Ticket #4), nicht des Kompressionskerns. |
| **Kein Kostenwissen** | D4. |
| **Kein Session-/Turn-Zustand** | D2: Kontext zunächst nur Analyse/Messung. |

**Was der Kern kennen darf:** ausschließlich Text, Byteströme, Formate und die eigenen Policies.

### 9.3 Der Policy-Mechanismus

- **Policies** sind eine eigene Schicht in `mco-core` (D6 nennt `mco-core` = „Kompression, Policies, Original-Verwaltung"). `[QUELLE: docs/planning/decision-intake.md:23]`
- Eine Policy ist eine **reine, deklarative, serialisierbare** Struktur: welche Compressoren aktiv, welche Klassen erlaubt, welche protected-Regeln gelten, welche Größen-/Altersschwellen, ob Analyse-only.
- Headroom hat eine verwandte Idee (`CompressionPolicy` je Auth-Modus: aggressiv für PAYG, konservativ für Abo). `[QUELLE: docs/research/02-headroom-fermat.md:655-656]` MCO übernimmt **die Idee** (Policy als Konfigurationsobjekt), aber **nicht** den Auth-Modus als Policy-Achse — D4 stellt klar, dass Flatrate-/Abo-Ersparnis keine echte Kostenersparnis ist und der Kostenmaßstab actual/calculated/estimated ist. `[INFERENZ aus D4]`
- **Policy-Änderungen sind versioniert und im Benchmark-Output protokolliert**, sonst sind Messungen nicht reproduzierbar (Invariante „reproduzierbare Benchmarks").

---

## 10. Teststrategie

### 10.1 Byte-Paritäts-Fixtures als Maßstab

**Der Maßstab:** Für jeden Compressor existiert ein Fixture-Satz, der **Referenz-Ausgabe** enthält, und die MCO-Implementierung muss **byteweise** übereinstimmen.

**Woher kommen die Fixtures?**

| Quelle | Zulässig? | Begründung |
|---|---|---|
| **Headrooms Parity-Fixture-Satz** (`tests/parity/`, **230 Dateien** in 13 Gruppen: `smart_crusher`, `log_compressor`, `code_aware_compressor`, `diff_compressor`, `cache_aligner`, `ccr`, `content_detector`, `kompress`, `tokenizer`, …) | **Ja — als Referenz-Ausgabe, Apache-2.0-konform.** | Die Rust-Port-Moduldokumente nennen die Fixtures explizit als Garantiemittel für Byte-Gleichheit mit der Python-Originalimplementierung. `[QUELLE: docs/research/02-headroom-fermat.md:328-332]` Apache-2.0 erlaubt die Nutzung. **Pflicht:** `LICENSE` + `NOTICE` + Kennzeichnung der übernommenen Fixtures. `[QUELLE: docs/research/02-headroom-fermat.md:36-42]` |
| **Headroom-eigene Benchmarks** (`benchmarks/`, ~30 Skripte) | **Als Datenquelle** ja, **als Zahlenquelle nein.** | Headrooms eigene Zahlen widersprechen sich (Latenz 0,21 ms p50 vs. 189 ms p50 bei 10,2K Tokens, v0.3.7); die Proof-Tabelle ist „reproducible but synthetic". `[QUELLE: docs/research/02-headroom-fermat.md:338-345]` Kein MCO-Wert darf daraus zitiert werden. |
| **Eigene, redigierte Tool-Result-Fixtures** | **Ja — und das ist der Hauptbestand.** | Repräsentiert die tatsächlichen Payloads der Zielagenten (`read`/`bash`/`grep`/`find`/`glob`). |
| **`akuik/sessionbench-swe`** (Apache-2.0) | Als **Evaluations-Harness** ja (Fermat-Vergleichsarm), nicht als Fixture-Quelle. | `[QUELLE: docs/research/02-headroom-fermat.md:850-852]` |

> `[INFERENZ]` **Fixture-Herkunft und Lizenz:** Übernommene Headroom-Fixtures müssen im Repo mit **eigener Herkunftsangabe** liegen (`origin: headroomlabs-ai/headroom @ <commit>, Apache-2.0, unchanged|adapted`), plus die Apache-2.0-Dateien im Repo. Damit ist der Audit-Pfad für die spätere Veröffentlichung belegbar.

### 10.2 Fixture-Verzeichnisstruktur (Vorschlag)

```
fixtures/
  json-array/{input,expected}/…
  log/{input,expected}/…
  diff/…
  search/…
  tabular-config/…
  text-lines/…
  protected/…          # Negativfälle: Erwartung = „unverändert"
  corpus-agent/…       # eigene, redigierte echte Tool-Result-Formen
```

### 10.3 Testarten

| Testart | Was sie prüft | Admissibilitätskriterium |
|---|---|---|
| **Byte-Parität** | erwartete Ausgabe == tatsächliche Ausgabe, byteweise | **hartes Gate** |
| **Round-Trip** (Klasse L) | `decode(compress(x)) === x` byteweise | **hartes Gate** |
| **Idempotenz** | `compress(compress(x)) === compress(x)` | **hartes Gate** |
| **Determinismus** | 100 Läufe ⇒ identische Bytes | **hartes Gate** |
| **Protected-Content-Invarianten** | IDs, Stack-Trace-Kern, Test-Fehler, Pfade, Zeilennummern, Secret-Redaktion, Instruktionsblöcke unverändert | **hartes Gate** |
| **Fail-Safe** | erzwungener Wurf ⇒ Original zurück | **hartes Gate** |
| **Admissibilität** | kein R-Compressor liefert Klasse I; kein Compressor verletzt Protected Content | **hartes Gate** |
| **Performance** | Tokenersparnis und Laufzeit je Fixture | **Bericht**, kein Gate im MVP |

### 10.4 Abnahmekriterium für einen Compressor

Ein Compressor ist **MVP-zugelassen**, wenn:
1. alle harten Gates für seine Fixture-Gruppe bestehen,
2. er **mindestens eine** Fixture-Gruppe mit **nachweisbarer** Token-/Byte-Reduktion hat,
3. sein **Fixture-Satz** die protected-Invarianten abdeckt,
4. er **kein** I/O und **keinen** Zustand hat,
5. er **deterministisch** ist.

> **Ehrliche Einschränkung:** Für den Search-Compressor berichtet Headroom selbst **0 %** Kompression auf grep. `[QUELLE: docs/research/02-headroom-fermat.md:344]` Kriterium 2 ist also für Search wahrscheinlich **nicht** erfüllbar. Dann wird Search **nicht** in den MVP aufgenommen — das ist eine legitime Folge des Kriteriums, kein Fehler.

---

## 11. Abbruchkriterium für die „kein Binding"-Entscheidung

### 11.1 Das Kriterium (Rückkehrbedingung)

Die Entscheidung „keine Rust-/Node-API-Bindung im MVP" wird **explizit revidiert**, wenn **alle** folgenden Bedingungen gleichzeitig erfüllt sind:

> **R1.** Es existiert ein **durch Fixtures belegter** Nachweis, dass die Portierung eines der vier MVP-Kompressoren (JSON, Log, Diff, Search) in TypeScript **innerhalb des MVP-Budgets nicht erreichbar** ist **und** ein dauerhafter, messbarer Wartungsaufstand aus der Portierung entsteht (z. B. eine Divergenz zwischen MCO-TS und Headroom-Fixtures, die nicht auflösbar ist).
>
> **R2.** Headroom veröffentlicht bis dahin eine **versionierte, stabile, semver-kompatible öffentliche Rust-API** für `headroom-core` (heute: Version 0.1.0, nicht auf crates.io, `pub mod` „for internal convenience", Repo mitten im `REALIGNMENT`-Refactor).
>
> **R3.** Für alle vier Pflichtziele existiert ein **Prebuild-Pfad ohne Endgerät-Compiler**, und der SEA-VFS-Fall (`.node` braucht echte Datei) ist gelöst.
>
> **R4.** Der `cargo deny`-Report über die exakt ausgelieferte Feature-Kombination (`default-features = false`) zeigt **keine** ungewollten Copyleft-/MPL-2.0-Komponenten.
>
> **R5.** Eine **menschliche** Entscheidung liegt vor, die Bindung überhaupt zuzulassen — inklusive der Frage, ob MCO dann eine Rust-Toolchain im Build braucht (was D3-Signatur-/Build-Ketten berührt).

### 11.2 Was die Rückkehr **nicht** automatisch bedeutet

Eine Rückkehr zu Route (a) bedeutet **nicht**, dass MCO seinen Kern auf Rust umstellt. Sie bedeutet: **ein einzelner Compressor** wird ersetzt. Die Strategie-Schnittstelle (§9.1) existiert genau dafür — ein Compressor ist austauschbar, ohne dass der Kern es ist.

> **Das ist der eigentliche Zweck der Schnittstelle:** Sie macht die Bindungsentscheidung **reversibel**, ohne den Kern umzubauen.

### 11.3 Die getrackte Upstream-Abhängigkeit

| Feld | Wert |
|---|---|
| **Projekt** | `headroomlabs-ai/headroom` (kanonisches Upstream; früher `chopratejas/headroom`) |
| **Inspektierter Commit** | `318e8e080848061dadb92d22c6accc6161c9063e` |
| **Commit-Datum** | 2026-11-10 21:19:38 +0700 |
| **Commit-Subject** | „fix(opencode): do not break every request when the proxy URL is empty or invalid (#4750)" |
| **Release-Tag** | `v0.44.0` → Commit `b21479e0fa84` (Tag-Commit ≠ HEAD) |
| **Version im Baum** | `0.44.0` (`pyproject.toml:7`) |
| **Lizenz** | Apache-2.0 (`pyproject.toml:12`, `Cargo.toml:25`, `sdk/typescript/package.json:138`) |
| **Rust-Crate** | `crates/headroom-core`, Version `0.1.0`, nicht auf crates.io |
| **Verwendung durch MCO** | **Referenz + Fixture-Quelle.** Keine Runtime-Abhängigkeit. |

`[QUELLE: docs/research/02-headroom-fermat.md:72-81, 102-103, 579-586]`

**Regel:** Der Snapshot wird **einmalig** gepinnt und im Repo dokumentiert. Es gibt **kein** automatisches Upstream-Tracking; ein Upgrade ist ein **bewusster, dokumentierter Vorgang** mit erneutem Byte-Paritätslauf.

---

## 12. Restliche offene Punkte (echte menschliche Entscheidungen)

| ID | Offener Punkt | Warum nicht entscheidbar | Vorschlag |
|---|---|---|---|
| **L1** | Ist das Weitergeben der **Upstream-`LICENSE` wortgleich** (mit der Abweichung „the Licensor" in `LICENSE:51`) rechtlich ausreichend, oder muss der kanonische Apache-2.0-Text verwendet werden? | Rechtsfrage; das Research-Dokument verweist es ausdrücklich an Legal. `[QUELLE: docs/research/02-headroom-fermat.md:716-718]` | Upstream-Datei unverändert weitergeben, kanonisches Apache-2.0 zitieren — wie vom Research bereits vorgeschlagen. |
| **L2** | Welche **Lizenz-Positivliste** ist für MCO verbindlich, und wer zeichnet sie? | Organisatorisch. | Vorschlag §3.5 (ohne MPL-2.0/Copyleft im MVP). |
| **L3** | Darf MCO **Kompress-Modellgewichte** (Apache-2.0-gewichtet, aber 4,78 % nicht-kommerzielle Trainingsdaten) ausschließlich **zur Offline-Evaluation** laden — ohne sie auszuliefern? | Rechtsfrage + Egress-Event (274 MB Download von HuggingFace). | **[Vorschlag: Nein.]** D6 stellt Modellkompression zurück; die Ausnahme wäre ein Wert ohne Nutzen im MVP. |
| **O1** | **TTL des Original-Stores** (Headroom: 1800 s). | Produktentscheidung: zu kurz = Original geht verloren, zu lang = Datenmenge/DSGVO. | Vorschlag: **unbegrenzt bis zum nächsten Session-Ende**, plus explizite Löschung durch den Benutzer. |
| **O2** | Darf der Original-Store **Inhalte von Secrets-haltigen Tool-Results** persistieren (redigiert oder unredigiert)? | Berührt die Invariante „keine Offenlegung von Secrets" gegen „zuverlässige Originale". | Vorschlag: **persistiert, aber redigiert**; das unredigierte Original wird nie geschrieben. |
| **O3** | Dürfen Kompressoren **Zeilennummern/Pfade** verändern, wenn der Verweis auf das Original erhalten bleibt? | Balancing zwischen Reduktion und Rückverfolgbarkeit. | Vorschlag: **Nein** — §7.5 als harte Regel. |
| **O4** | Ist **reversible-lossy** im MVP überhaupt erlaubt, oder gilt „nur lossless bis das Original-Store-Design steht"? | Rein Produktrisiko-Abwägung; D6 priorisiert „zuverlässige Originale" über reine Verlustfreiheit. | Vorschlag: **Ja**, mit §6.4-Operationsequenz. |
| **O5** | Wie werden **Fixture-Lizenz-Metadaten** im Repo geführt (`LICENSE`/`NOTICE` je Fremdquelle)? | Kein etabliertes Muster im Repo (es existiert kein `docs/adr/`, kein etabliertes Fremdquellen-Register). | Vorschlag: `docs/licensing/THIRD-PARTY.md` + `LICENSE-Headroom` im Repo-Root. |
| **O6** | Soll die Byte-Parität gegen **Headroom** oder gegen eine **eigene, eingefrorene Referenzausgabe** geprüft werden? | Wenn gegen Headroom, ist MCO bei jedem Upstream-Change blockiert; gegen eine eigene Referenz ist MCO autonom, aber „Parität" bedeutet dann nur noch „Stabilität". | Vorschlag: **beides** — eigene eingefrorene Referenz als hartes Gate, Headroom-Parität als **informatives** Gate (nicht release-blockierend). |
| **P1** | Wird der **Search-Compressor** überhaupt in den MVP aufgenommen, wenn er 0 % Reduktion liefert? | Erfüllt Kriterium 2 (§10.4) wahrscheinlich nicht. | Vorschlag: **Nein** — erst messen, dann entscheiden. |
| **P2** | Soll MCO die **Fermat-Evaluationsmethodik** (Fact-Cards: critical/supporting/exact-required, 5-stufiger Judge) übernehmen? | Rechtlich unkritisch (Idee, kein Text), aber sie braucht ein **Modell** als Judge — das kollidiert mit „kein ML im Kern", ist aber als *Offline-Messwerkzeug* denkbar. | Vorschlag: als **spätere** Evaluations-Idee vormerken, nicht im MVP. |

---

## 13. Verworfene Alternativen

| Alternative | Verworfen weil |
|---|---|
| **(a) Headroom-Rust-Core via Node-API-Binding einbetten** | Bindung ist nicht auf crates.io, Crate ist 0.1.0 mit `pub mod` „for internal convenience", Repo mitten im `REALIGNMENT`-Refactor; verbleibende native Oberfläche (`rusqlite` mit gebündeltem C-SQLite, `tree-sitter` + 8 Grammatiken, `icu_segmenter`, `tiktoken-rs`, `tokenizers`, `hf-hub`/`ureq`/`rustls`) erzeugt eine zweite Prebuild-Matrix neben Bun (OMP) und Node (Pi); `.node` lässt sich nicht aus einem SEA-VFS laden; kein WASM-Target. `[QUELLE: 02-headroom-fermat.md:322-323, 579-592, 718-721; 04-cross-platform.md:197, 308]` |
| **(c) Python-Sidecar** | Python-Runtime + 15–16 MB Wheel + 268 transitive Pakete + HTTP-Roundtrip statt In-Process; `REALIGNMENT/10-phase-H-python-retirement.md` plant die Abschaffung des Python-Proxys; Headrooms eigenes Python-Paket hat **harten** `_core`-Import ohne Fallback (`smart_crusher.py`: „there is no Python fallback"); die TS-Seite ist ein HTTP-Client. `[QUELLE: 02-headroom-fermat.md:19-24, 144-146, 551-565]` |
| **Headroom-TS-SDK (`headroom-ai`) direkt nutzen** | Es ist ein HTTP-Client auf `http://localhost:8787` — setzt den Sidecar voraus und wäre ein HTTP-Proxy, den D2 für den MVP ausschließt. `[QUELLE: 02-headroom-fermat.md:203; D2]` |
| **Kompress-Modellgewichte (Kompress/ModernBERT)** | 4,78 % nicht-kommerzielle Trainingsdaten → Rechtsfrage; `torch` ohne macOS-x64-Wheel, `onnxruntime` ohne macOS-x64-Wheel → das geforderte macOS-x64-Ziel bricht; D6 stellt Modellkompression zurück. `[QUELLE: 02-headroom-fermat.md:722-727; 04-cross-platform.md:302, 307, 453]` |
| **Fermat integrieren** | Keine Lizenz, kein Quelltext, obfuskiert, auth-gegated, Artefakte nur macOS (linux/windows-Manifeste 404); Kontext verlässt die Maschine (cloud-hosted compression models). `[QUELLE: 02-headroom-fermat.md:416, 431-433, 494-500]` |
| **Tool-Substitution à la Fermat** (Read/Grep/Glob blockieren, eigene Search/Edit-MCP-Tools) | Macht die Kostensenkung Kompression nicht mehr zuordenbar („this benchmark does not run a compression-off ablation") und bricht die Kompatibilität mit dem Host-Agenten-Workflow. `[QUELLE: 02-headroom-fermat.md:519, 640-643]` |
| **Vollständiges Copy-Paste der Headroom-Rust-Implementierung nach TS mit unverändertem Verhalten** | Erzeugt einen permanenten Wartungsaufstand gegen ein 0.1.0-API und verhindert den eigenen, vom Ticket geforderten „kleinsten Kern, der ohne Route (a) auskommt". |
| **Live-Zone-/Frozen-Prefix-Berechnung in den Kern aufnehmen** | Provider-Spezifik; Anthropic hat `cache_control`, OpenAI implizite Präfixe, Gemini **gar nichts** — ein provider-unabhängiger Kern kann das nicht sauber abbilden. `[QUELLE: 02-headroom-fermat.md:664-667]` |
| **Irreversible Kompression zulassen** | Widerspricht der Qualitätsinvariante „sicherer Original-Fallback" und „zuverlässige Originale" (D6). |
| **AST-Code-Kompression (tree-sitter) im MVP** | Bei Headroom standardmäßig aus; eigener Benchmark: Python-Quellcode **0 %** Kompression; hohe native Abhängigkeit (`tree-sitter` + 8 Grammatiken). `[QUELLE: 02-headroom-fermat.md:212, 344]` |

---

## 14. Belege

| # | Beleg | Fundstelle |
|---|---|---|
| E1 | Kanonische menschliche Entscheidungen D1–D6, Qualitätsinvarianten, Erlaubnisgrenzen | Issue #2, Kommentar „Verbindliche menschliche Entscheidungen (D1–D6)", <https://github.com/mco-research/mco/issues/2#issuecomment-6771226771> |
| E2 | D6: eigenständiger TS-Kern, Module `mco-core`/`mco-adapter-omp`/`mco-adapter-pi`/`mco-benchmarks`/`mco-config`; Headroom Referenz, nicht vorgeschriebene Laufzeit-Abhängigkeit; deterministische kontrollierte Kompression und zuverlässige Originale haben Vorrang; Python-/Modell-/semantische Kompression zurückgestellt | `docs/planning/decision-intake.md:23` |
| E3 | D2: primärer Hebel `tool_result`; Kontext nur Analyse/Messung; HTTP-Proxy außerhalb des MVP | `docs/planning/decision-intake.md:19` |
| E4 | D3: beide Agenten MVP-pflichtig; Reihenfolge Kern → OMP → Pi → Adapter-Contract-Tests; Windows 10/11 x64, Linux x64, macOS ARM64+x64, ohne WSL/Docker/VM | `docs/planning/decision-intake.md:20` |
| E5 | D4: actual/calculated/estimated getrennt; Flatrate-Ersparnis ist keine echte Ersparnis; ≥ 15 % ist ein Ziel | `docs/planning/decision-intake.md:21` |
| E6 | Headroom-Architektur: Rust-Workspace 5 Crates (94.443 Zeilen), Python-Paket 254.765 Zeilen, TS-SDK 3.759 Zeilen, 1.122 Testdateien, Byte-Parity-Harness mit 230 Fixtures | `docs/research/02-headroom-fermat.md:11-17` |
| E7 | TS-SDK ist nur ein HTTP-Client für den Python-Proxy | `docs/research/02-headroom-fermat.md:19-24, 203` |
| E8 | Apache-2.0-Verdict: LICENSE + NOTICE + Änderungskennzeichnung + keine Marke; kein Copyleft auf MCO-Code | `docs/research/02-headroom-fermat.md:36-42` |
| E9 | `LICENSE:51` weicht minimal ab (redaktionelles Artefakt); Datei nicht byte-exakt kanonisch | `docs/research/02-headroom-fermat.md:112-118` |
| E10 | `NOTICE` (53 Zeilen) mit Drittanbieter-Attributionen | `docs/research/02-headroom-fermat.md:108-111` |
| E11 | Kein `SPDX-License-Identifier` in Quelltexten; nur Root-LICENSE | `docs/research/02-headroom-fermat.md:105-107` |
| E12 | Upstream-Identifikation, Commit `318e8e0…`, Tag `v0.44.0`/`b21479e0fa84`, Lizenz-Felder | `docs/research/02-headroom-fermat.md:72-81, 102-103` |
| E13 | `headroom-core`: `forbid(unsafe_code)`, keine PyO3-Abhängigkeit, Modulliste | `docs/research/02-headroom-fermat.md:179-182` |
| E14 | `headroom-core` nicht auf crates.io, Version 0.1.0, `pub mod` intern, `REALIGNMENT`-Refactor | `docs/research/02-headroom-fermat.md:581-586, 748-750` |
| E15 | Native Dependency-Oberfläche mit `default-features = false` (`rusqlite`/tree-sitter/`icu_segmenter`/`tiktoken-rs`/`tokenizers`/`hf-hub`) | `docs/research/02-headroom-fermat.md:587-592` |
| E16 | Kein WASM-Target (`rusqlite`, tree-sitter, `ort`) | `docs/research/02-headroom-fermat.md:322-323` |
| E17 | Python-Paket hat harten `_core`-Import ohne Fallback | `docs/research/02-headroom-fermat.md:144-146` |
| E18 | Kompressor-Set und Semantik: SmartCrusher (23 Module, Strategie-Enum, Kneedle/SimHash/zlib-Diversität, Fehler-Retentionspflicht), LogCompressor (Format-Dispatch, Stack-Trace-Automat, konservative Dedup-Regel), CodeCompressor (standardmäßig aus, Gate-Liste), Search/Diff/Tabular/Config, TextCrusher, Kompress (ML) | `docs/research/02-headroom-fermat.md:210-213, 168` |
| E19 | Lossless-Compaction mit exakten Inversen, Laufzeit-Self-Verification, Revert bei Round-Trip-Fehler; Agent-Modus erzwingt `verify_lossless` | `docs/research/02-headroom-fermat.md:217, 248-251` |
| E20 | Determinismus als Architekturentscheidung; keine LLM-basierte semantische Summarisation | `docs/research/02-headroom-fermat.md:224-228, 613-616` |
| E21 | CCR-Original-Store: `CompressionStore`, TTL 1800 s, Marker `<<ccr:HASH,KIND,SIZE>>` (12–24 Hex), `headroom_retrieve`-Tool, Secret-Redigierung, Payload-Preview aus | `docs/research/02-headroom-fermat.md:230-254` |
| E22 | Fail-open-Konvention „never raises" / „fails loud" / Revert; Re-Versibilität als Sicherheitseigenschaft | `docs/research/02-headroom-fermat.md:704-709` |
| E23 | Live-Zone: Anthropic `/v1/messages` (`live_zone.rs:928`), OpenAI Chat (`:2236`), OpenAI Responses (`:2693`), **kein Gemini-Dispatcher** | `docs/research/02-headroom-fermat.md:220, 664-667` |
| E24 | `deny.toml` erlaubt MPL-2.0; dateibezogenes Copyleft bei transitivem MPL-2.0 | `docs/research/02-headroom-fermat.md:267-268, 718-721` |
| E25 | Kompress-Modell: Apache-2.0, aber zwei nicht-kommerzielle Quellen = 4,78 % des Korpus; 274 MB ONNX int8; „Do not ship … without an answer" | `docs/research/02-headroom-fermat.md:218, 293, 722-727, 858-860` |
| E26 | Fermat: keine Lizenz/kein Quelltext, obfuskiert, auth-gegated, Artefakte nur macOS (linux/windows 404), Kontext verlässt die Maschine, Tool-Substitution, Benchmark ohne Compression-off-Ablation | `docs/research/02-headroom-fermat.md:416, 431-433, 494-500, 519, 640-643` |
| E27 | Headroom-Latenzangaben widersprechen sich (0,21 ms vs. 189 ms p50); Proof-Tabelle „reproducible but synthetic"; grep/Python-0 % | `docs/research/02-headroom-fermat.md:338-345` |
| E28 | Parity-Fixtures: 230 Dateien in 13 Gruppen, Zweck „byte-equality with the Python original" | `docs/research/02-headroom-fermat.md:328-332` |
| E29 | Plugin-/Telemetrie-Posture: Beacon default-on; bei Adoption explizit `HEADROOM_BEACON=off` | `docs/research/02-headroom-fermat.md:270-282` |
| E30 | Windows-/macOS-/Linux-Tier-Tabelle; macOS x64 = Experimental; kein WASM/ML auf macOS x64 | `docs/research/04-cross-platform.md:165-186, 445, 453` |
| E31 | Native Addons aus SEA-VFS nicht ladbar (`process.dlopen` braucht echte Datei) | `docs/research/04-cross-platform.md:197` |
| E32 | „Compiles at install time" ist als Endnutzer-Distributionsstrategie inakzeptabel | `docs/research/04-cross-platform.md:308` |
| E33 | `torch` ohne macOS-x64-/Windows-arm64-Wheel; `onnxruntime` ohne macOS-x64-Wheel | `docs/research/04-cross-platform.md:302, 307` |
| E34 | OMP ist self-contained Bun-Binary (`Bun v1.4.4`), kein externes Node/Bun nötig | `docs/research/01-environment.md:121` (Messung) |
| E35 | Pi 0.85.1, npm global, `engines.node >= 22.19.0` | `docs/research/01-environment.md:243-244` (Messung) |
| E36 | Tool-Call-ID-/Adjazenz-Regeln (Anthropic), `tools[]`-Invalidierung, Thinking-Block-Invalidierung, Bilder-Invalidierung, Cache-Minimumlänge | `docs/research/03-integration-surfaces.md:95, 101, 125-128, 238-243` |
| E37 | Determinismus-Anforderung: „Same input → different bytes → prefix never matches" | `docs/research/03-integration-surfaces.md:240` |
| E38 | Adapter sehen `toolName`, `toolCallId`, `event.input` → Content-Erkennung ohne Content-Detector möglich | `docs/research/03-integration-surfaces.md:266` |
| E39 | Sensible Header-Liste (`authorization, cookie, set-cookie, proxy-authorization, x-api-key`) | `docs/research/03-integration-surfaces.md:205` |
| E40 | `akuik/sessionbench-swe` — Apache-2.0, nutzbar als Evaluations-Harness | `docs/research/02-headroom-fermat.md:850-852` |

---

## 15. Entscheidungsvorschlag

MCO baut seinen deterministischen Kompressionskern **eigenständig in TypeScript** und behandelt Headroom als **Referenz-Spezifikation und Fixture-Quelle**, nicht als Abhängigkeit: Die vier MVP-Compressoren (JSON-Array, Log, Diff, Search) plus Tabular/Config und Zeilenverdichtung werden nach den in Headroom dokumentierten Algorithmenideen neu implementiert, mit **Byte-Parität** gegen Headrooms 230 Parity-Fixtures (Apache-2.0-konform übernommen, mit `LICENSE`, `NOTICE` und Kennzeichnung) als hartem Abnahmekriterium; eine Rust-/Node-API-Bindung und ein Python-Sidecar sind für den MVP ausgeschlossen, weil Bindung unveröffentlicht/0.1.0/mit gebündeltem C-SQLite und tree-sitter zu nativ ist, per SEA-VFS nicht ladbar und eine zweite Prebuild-Matrix neben Bun und Node erzeugt, und ML bleibt wegen der 4,78 % nicht-kommerziellen Trainingsdaten des Kompress-Modells **und** fehlender macOS-x64-Wheels doppelt ausgeschlossen. Jeder Compressor ist eine reine, deterministische, I/O-freie Funktion mit deklarierter Reversibilitätsklasse (lossless bevorzugt, reversible-lossy mit zwingend vorher persistiertem Original, irreversible verboten), muss Protected Content (Tool-Call-IDs und -Beziehungen, Stack-Trace-Kern, Test-Fehler, Diff-Hunk-Header, Pfade und Zeilennummern, Secrets, System-/Developer-Instruktionen) unangetastet lassen und fällt bei jedem Fehler, jeder unklassifizierbaren Eingabe und jedem fehlgeschlagenen Round-Trip **fail-open auf das Original** zurück; die Strategie-Schnittstelle (`id`/`detect`/`compress`, ohne I/O, ohne Zustand, ohne OMP-/Pi-/Manifest-/Provider-Wissen) macht den Kern austauschbar und die Bindungsentscheidung reversibel, mit einem benannten Rückkehrkriterium (R1–R5) und dem gepinnten Upstream-Snapshot `headroomlabs-ai/headroom @ 318e8e080848061dadb92d22c6accc6161c9063e` (Tag `v0.44.0`).

*Fortsetzung mit den Abschnitten „Verworfene Alternativen", „Restliche offene Punkte" und „Belege" folgt in den Abschnitten 13, 12 und 14 dieses Dokuments.*
