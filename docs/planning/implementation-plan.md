# Implementierungsplan MCO — MVP (Arbeitspakete für `/to-tickets`)

**Status:** Planungsdokument. Kein Code, keine Tickets im Tracker, kein Commit/Push.
**Stand:** 2026-11-10 · **Bezugsstand:** `docs/spec/mco-mvp-spec.md` (1 250 Zeilen, 14 Abschnitte; Freigabeempfehlung „freigabefähig" laut `docs/spec/spec-audit.md §7`).
**Sprache:** Deutsch für Prosa, Englisch für Bezeichner.

---

## 1. Kopf

### 1.1 Zweck

Dieses Dokument beschreibt **die Arbeitspakete, in die die Umsetzung des MCO-MVP zerfällt**, so dass `/to-tickets` daraus Tickets erzeugen kann. Jedes Paket ist ein **vertikaler Schnitt**: ein Stück nutzbarer Fähigkeit, das für sich allein testbar und reviewbar ist und ohne laufenden Provider prüfbar bleibt.

Das Dokument ist **die Brücke** zwischen der entschiedenen Spezifikation (`docs/spec/mco-mvp-spec.md`) und der Ticket-Erstellung. Es enthält **keine** neuen Entscheidungen: jede bindende Festlegung wird zitiert, nicht neu getroffen.

### 1.2 Abgrenzung

- **Dies ist ein Plan, kein Code.** Es gibt hier keine Implementierungskörper — höchstens Interface-Skizzen, die bereits in `docs/spec/mco-mvp-spec.md §5.1` und `§5.7` stehen und hier nicht wiederholt werden.
- **Dies sind keine Tickets.** Es wurde **nichts** in GitHub geschrieben, kein Issue erstellt, kein Kommentar gesetzt. Die Tracker-Issues #1–#11 bleiben unverändert; #10 und #11 sind inzwischen **entschieden und geschlossen** (`Issue #10, Kommentar 6775308491`; `Issue #11, Kommentar 6775317007`).
- **Kein Produktionscode, keine Installation, kein Provider-/Gateway-Kontakt, keine Credential-Nutzung, kein Commit/Push/Merge.** Das entspricht den Erlaubnisgrenzen der Arbeitssitzung (`docs/planning/decision-intake.md § Erlaubnisgrenzen dieser Sitzung`).
- **Keine Benchmark-Ergebnisse, keine Sparquote, keine Leistungszahl.** Dieses Dokument enthält keine Messwerte; die Zulässigkeitsregel für Formulierungen bleibt `docs/research/05-cost-measurement.md §7` und `docs/spec/mco-mvp-spec.md §10.9`.
- **Der Plan ist von den Entscheidungen getragen, nicht von einer offenen Entscheidung blockiert.** Issue #10 ist **entschieden** (`Issue #10, Kommentar 6775308491`: 10.1–10.5 = A, **10.6 und 10.7 = C mit eigener Festlegung**, 10.8/10.8a/10.8b/10.9 = A, X.1–X.7 = ja); WP-12 und WP-13 setzen diese Festlegung um. Die Live-Evidenz ist **bewusst zurückgestellt** (`Issue #11, Kommentar 6775317007`) und damit **kein** Bestandteil der MVP-Abnahme, sondern ein nachgelagerter, freigabepflichtiger Erhebungsschritt (`docs/planning/live-test-checklist.md`).

### 1.3 Quellenbasis

| Quelle | Rolle in diesem Plan |
|---|---|
| `docs/spec/mco-mvp-spec.md` | **Autoritative Basis.** Abschnitt 12.3 trennt „entschieden" (73 Unterabschnitte) von „provisorisch" (6). |
| `docs/planning/decision-intake.md` | Kanonische Quelle D1–D6, Qualitätsinvarianten, Erlaubnisgrenzen. |
| `docs/planning/external-approvals.md` | E1–E8, **alle** Status „nicht erteilt". |
| `docs/planning/draft-03-kompressionskern.md` | Kernvertrag, Protected-Content-Regeln, Fail-Safe, Test-Gates. |
| `docs/planning/draft-05-laufzeit-storage-ci.md` | Modulstruktur, Storage-Seam, Distribution, CI-Matrix. |
| `docs/planning/benchmark-proposal.md` | Herleitung des Benchmark-Designs. **Nur Herleitung, nicht Festlegung** — die Festlegung steht in `Issue #10, Kommentar 6775308491`. |
| `docs/planning/frontier-proposals.md` | Herkunft der Optionen; **nicht entschiedene** Restpunkte. |
| `docs/research/04-cross-platform.md` | Plattform-, Node- und CI-Fakten. |
| `docs/research/05-cost-measurement.md` | Kostenklassen, Harness-Entwurf, Belegpflichten, unzulässige Formulierungen. |
| `docs/research/06-agent-hook-contracts.md` | Hook-Verträge, Contract-Assertions C1–C9, `details.trace`-Leak. |
| `docs/research/07-pi-lauffaehigkeit.md` | Pi-Offline-Nachweis, Live-Abgrenzung L1–L8. |
| `docs/spec/spec-audit.md` | Belegprüfung der Spezifikation; 4 Präzisionsbefunde P1–P4. |
| Issue #2, Kommentar `6771226771` | Kanonische D1–D6. |
| Issue #7, Kommentar `6774256010` | Kostenmetrik, H-15, Route-Pinning, Abbruch. |
| Issue #8, Kommentar `6774256682` | Original-Store, Redaktion, Reversibilität, Verlustbedingungen. |
| Issue #9, Kommentar `6774257774` | Lizenz, Parität, npm, Bundler, Windows-Matrix. |
| **Issue #10, Kommentar `6775308491`** | **Benchmark- und Evaluationsdesign — entschieden.** 10.1–10.5 = A, **10.6 und 10.7 = C mit eigener Festlegung**, 10.8/10.8a/10.8b/10.9 = A, X.1–X.7 = ja. Trägt WP-12 und WP-13. |
| **Issue #11, Kommentar `6775317007`** | **Live-Evidenz bewusst zurückgestellt.** Der Live-Lauf ist kein Bestandteil der MVP-Abnahme. |
| `docs/planning/live-test-checklist.md` | Vorbereitete, später ausführbare Live-Prozedur; **Vorbereitung, keine Ausführung**. |

**Zitierkonvention:** `docs/<datei>.md §<abschnitt>` und `Issue #<n>, Kommentar <id>`, wie in `docs/spec/mco-mvp-spec.md` Kopfblock.

### 1.4 Lesehinweis zur Paketgröße

Jedes Paket ist so geschnitten, dass es **in einer Agent-Session** bearbeitet werden kann. Das ist eine **Zielannahme, keine gemessene Zahl**: sie leitet sich aus der Tatsache ab, dass jedes Paket genau **einen** neu hinzukommenden Testfokus (Byte-Parität-Gruppe, Store-Backend, Hook-Semantik, Artefaktsatz) und **eine** neu hinzukommende Entscheidungsmatrix (Protected-Content-Regeln, Reversibilitätsklasse, Asymmetrie-Absorption, Gültigkeitsregel) hat. Wo ein Paket diese Eigenschaft nicht hat, ist es in Abschnitt 8 als **zu weit geschnitten** markiert.

---

## 2. Abhängigkeitsanalyse

### 2.1 Die technische Kanten

Die folgende Liste nennt nur Kanten, die **technisch** erzwungen sind — also durch die Abhängigkeitsrichtung, die Reihenfolge Original-vor-Kompression, die Beweislogik der Gates oder die Erzeugung eines Artefakts. Produktentscheidungen (D1–D6) sind **keine** technischen Kanten; sie legen den Rahmen fest, in dem die Kanten verlaufen.

```
WP-01  Repo-Skelett + CI-Grundlage          (keine Voraussetzung)
  │
  ├──▶ WP-02  mco-config: JSONC, Pfade, Policy-Schema
  │      └──▶ WP-03  OriginalStore-Seam + Redaktion
  │              │
  │              └──▶ WP-05  Kompressor-Kern (Registry, Dispatcher, Fail-Safe)
  │                      │
  │                      ├──▶ WP-06  Kompressor-Satz A (JSON-Array, Log, Diff)
  │                      │       └──▶ WP-07  Kompressor-Satz B (Search, Tabular, Zeilenverdichtung)
  │                      │
  │                      └──▶ WP-08  Kern-E2E: Original-vor-Kompression, Restore-Pfad
  │
  ├──▶ WP-04  OriginalStore-Backends (datei / node:sqlite / better-sqlite3)
  │      └──▶ WP-03
  │
  └──▶ WP-09  Gemeinsame Adapter-Contract-Suite (C1–C9 + C10/C11)
         ├──▶ WP-10  OMP-Referenzadapter
         └──▶ WP-11  Pi-Adapter

WP-08 ──▶ WP-10
WP-09 ──▶ WP-10, WP-11
WP-10 ──▶ WP-11

WP-02 ──▶ WP-12  Benchmark-Harness + Mock-Provider
WP-05 ──▶ WP-12
WP-06 ──▶ WP-13  Task-Suite + A/B-Arme + Q-Gates
WP-08 ──▶ WP-13
WP-12 ──▶ WP-13
WP-06, WP-07, WP-13 ──▶ WP-14  Cross-Platform-Smoke + Release-Gate
WP-10, WP-11 ──▶ WP-14
```

### 2.2 Kante für Kante, mit Begründung

| Kante | „X setzt Y voraus" | Technischer Grund |
|---|---|---|
| **K1** | WP-03 OriginalStore-Seam setzt WP-02 Pfadauflösung voraus | Der Store legt unter `%LOCALAPPDATA%` / `~/.local/share` / `~/Library/Application Support` ab und **nicht** in einem synchronisierten Ordner (`docs/planning/draft-05-laufzeit-storage-ci.md §4.5` b). Diese Pfade sind Produkt der XDG-/Apple-/Windows-Konventionen aus WP-02. |
| **K2** | WP-03 und WP-04 sind wechselseitig nötig, aber **nur WP-03 ist Vertrag** | Das Interface ist backend-neutral, die Auswahlregel `node:sqlite → better-sqlite3 → dateibasiert` ist erst mit existierenden Backends implementierbar (`docs/spec/mco-mvp-spec.md §5.7`). **Umkehrung der Lesart:** WP-03 definiert das Interface, WP-04 füllt es. Beide sind wechselseitig nötig, aber **nur WP-03 ist Vertrag** — WP-04 ist austauschbar. Um die Zyklizität aufzulösen, ist WP-03 als *Interface + Redaktion* und WP-04 als *Backends* getrennt, und beide starten parallel (siehe 2.4). |
| **K3** | WP-05 Kompressor-Kern setzt WP-03 OriginalStore-Seam voraus | Der Kompressor darf den Store nicht kennen, aber die **Orchestrierung** (Schritt 3 Write vor Schritt 4 Komprimieren) liegt über dem Seam (`docs/planning/draft-03-kompressionskern.md §6.4`). Ohne Seam existiert kein Aufrufer, der die Reihenfolge erzwingt. |
| **K4** | WP-05 setzt WP-02 Policy-Schema voraus | `allowedReversibility`, `compressorIds`, `minBytes` sind Policy-Felder (`docs/spec/mco-mvp-spec.md §9.4`); der Kern validiert die Policy, das Schema kommt aus `mco-config`. |
| **K5** | WP-06 setzt WP-05 voraus | Ein einzelner Compressor wird nur über die Registry und den Dispatcher des Kerns erreichbar; die harte Gates (Byte-Parität, Round-Trip, Idempotenz, Determinismus) laufen gegen den Kern-Harness (`docs/planning/draft-03-kompressionskern.md §10.3`). |
| **K6** | WP-07 setzt WP-06 voraus | Die Protected-Content-Regeln werden in WP-06 an den ersten drei Kompressoren **erprobt**; die Auffangnetz-Kompressoren (Search, Tabular, Zeilenverdichtung) benötigen die bereits validierten Regeln, sonst werden die Regeln je Kompressor neu erfunden (`docs/spec/mco-mvp-spec.md §6.1–§6.7`). |
| **K7** | WP-08 setzt WP-03 + WP-05 voraus | Die Reihenfolge Original-vor-Kompression, die Round-Trip-Prüfung und der Restore-Pfad sind **Eigenschaften der Kombination** aus Store und Kompressor, nicht eines der beiden Teile (`docs/spec/mco-mvp-spec.md §5.5`). |
| **K8** | WP-08 setzt WP-10 (OMP-Adapter) voraus | Der Restore-Pfad hat **genau einen Lesepfad**; das registrierte Werkzeug `mco_restore_original` ist ein **Adapter** darauf (`docs/spec/mco-mvp-spec.md §7.3`, Issue #8, Kommentar `6774256682`, Entscheidung 8.5). Der Werkzeugname und die Normalisierung unbekannter MCO-Funktionsnamen sind **Agenten**-Semantik. |
| **K9** | WP-10 setzt WP-09 Contract-Suite voraus | Die Suite ist der **Abnahme** des Referenzadapters. Ein Adapter ohne gemeinsame Contract-Suite wäre ein Adapter ohne Abnahmekriterium — und der Release-Gate verlangt „der Adapter-Contract-Test für OMP **oder** Pi fehlschlägt" (`docs/planning/draft-05-laufzeit-storage-ci.md §7.6`). |
| **K10** | WP-09 setzt WP-01 voraus | Die Suite braucht das Repo-Skelett, `node:test` und die isolierte Agent-Verzeichnis-Logik; sie ist **ohne** Kern und ohne Adapter lauffähig, weil sie gegen den Mock-Agenten läuft (siehe 2.4). |
| **K11** | WP-11 setzt WP-10 voraus | D3 legt die Reihenfolge „gemeinsamer Kern → OMP als Referenz → Pi auf demselben Kern → gemeinsame Adapter-Contract-Tests" fest (`docs/planning/decision-intake.md § Kurzfassung D1–D6`). Der OMP-Adapter **ist** die Referenzimplementierung des Adaptervertrags; Pi muss auf demselben Kern denselben Vertrag erfüllen. |
| **K12** | WP-12 setzt WP-02 + WP-05 voraus | Der Mock-Harness muss die **Policy** des Kerns lesen (sonst sind die Arme nicht vergleichbar) und den Kern **aufrufen** (Arm B komprimiert). |
| **K13** | WP-13 setzt WP-06 + WP-08 + WP-12 voraus | Die Task-Suite braucht real existierende Kompressoren (WP-06), einen realen Store mit persistiertem Original (Arm B) und einen Harness, der Artefakte erzeugt (WP-12). Die Q-Gates messen gegen den **persistierten (redigierten)** Inhalt — ohne WP-08 existiert dieser nicht. |
| **K14** | WP-14 setzt alle vorherigen voraus | Der Release-Gate umfasst Byte-Parität, Protected-Content, Fail-Safe **und** den Adapter-Contract-Test für **beide** Agenten (`docs/planning/draft-05-laufzeit-storage-ci.md §7.6`). Ein Gate über unfertige Bausteine ist kein Gate. |
| **K15** | WP-06/WP-07 setzt die **eingefrorene eigene Referenz** voraus | Die Parität ist zweistufig: die eigene eingefrorene Referenz ist das **harte** Gate, die Headroom-Parität ist **informativ** (Issue #9, Kommentar `6774257774`, Entscheidung 9.5). Die eigene Referenz entsteht als Teil des jeweiligen Kompressor-Pakets — der Snapshot `318e8e08…`/`v0.44.0` ist **Referenz und Fixture-Quelle, keine Runtime-Abhängigkeit** (`docs/spec/mco-mvp-spec.md §14.2`). |

### 2.3 Wo die Owner-Reihenfolge bestätigt wird

Die Owner-Reihenfolge lautet: (1) gemeinsamer MCO-Kern · (2) Original-Store und Secret-Redaktion · (3) OMP-Referenzadapter · (4) Pi-Adapter · (5) gemeinsame Adapter-Contract-Tests · (6) Cross-Platform-CI und Benchmark-Harness · (7) Abnahme und Release-Vorbereitung.

| Owner-Position | Bestätigt? | Begründung |
|---|---|---|
| **(1) Kern** | **Bestätigt, aber nach oben gezogen.** | Der Kern ist tatsächlich der erste Baustein — aber „Kern" umfasst in dieser Reihenfolge WP-05 (Orchestrierung) **und** WP-06/WP-07 (Kompressor-Satz). Der Kompressor-Satz ist der **teuerste und riskanteste** Teil, weil die Admissibilität eine **nachweisbare Reduktion** verlangt und ein Compressor ohne nachweisbare Reduktion **nicht in den MVP aufgenommen** wird (Issue #3, Kommentar `6772053398`, Abschnitt „Abnahmekriterium je Compressor und die Folge für Search"). Für Search ist das laut Referenz **voraussichtlich nicht erfüllt** (`docs/research/02-headroom-fermat.md §3.10`). |
| **(2) Original-Store und Secret-Redaktion** | **Bestätigt, aber als zwei Pakete (WP-03, WP-04) und mit einer Präzisierung.** | Der Store ist tatsächlich Voraussetzung des Apply-Modus: beide Agenten persistieren das **mutierte** Ergebnis (`docs/research/06-agent-hook-contracts.md §4.3`), das Original ist danach nur im MCO-Store. Die Präzisierung: der **Seam** (WP-03) muss vor dem **Backend** (WP-04) existieren, sonst wird das Interface an der ersten Implementierung festgeschrieben. |
| **(3) OMP-Referenzadapter** | **Bestätigt**, aber **nach dem Kern-E2E-Paket (WP-08)**. | Der Adapter darf erst dann das Restore-Werkzeug registrieren, wenn es genau einen Lesepfad gibt (K8). |
| **(4) Pi-Adapter** | **Bestätigt.** | D3. |
| **(5) Gemeinsame Adapter-Contract-Tests** | **Bestätigt, aber nach vorne gezogen — siehe 2.5.** | |
| **(6) Cross-Platform-CI und Benchmark-Harness** | **Geteilt, mit Aufspaltung.** | CI und Benchmark-Harness haben **keine** gemeinsame technische Basis: der Harness ist ein *Mess*-Baustein (WP-12/WP-13), die CI-Matrix ist ein *Auslieferungs*-Baustein (WP-14). Sie werden hier als getrennte Pakete geführt, weil sie getrennt testbar sind und getrennt scheitern können. |
| **(7) Abnahme und Release-Vorbereitung** | **Bestätigt**, aber **nach oben gezogen auf WP-15**, weil die Windows-Client-Matrix-Ebenen M1–M4 **nicht** auf den Code warten, sondern auf Menschen und Zeit. |

### 2.4 Wo die Owner-Reihenfolge verfeinert wird — und warum

**V1 — Die Contract-Suite wird von Position 5 auf Position 0 gezogen (vor beide Adapter).**
Die Suite C1–C9 existiert bereits **offline als Prototyp** (`docs/research/06-agent-hook-contracts.md §5.2`: `36 passed, 0 failed`, für beide Agenten identisch, ohne Provider und ohne Credentials, reproduzierbar über `python C:/tmp/mco-proto/run-all.py`; `docs/research/07-pi-lauffaehigkeit.md §3.5`). Sie liegt heute **außerhalb** des Repos (`C:/tmp/mco-proto/`) und ist ein Python-Artefakt — MCO ist aber ein TypeScript-Projekt, dessen einzige CLI `mco-benchmarks` ist (`docs/planning/draft-05-laufzeit-storage-ci.md §6.5`). **Wenn die Suite erst nach beiden Adaptern landet, gibt es kein Abnahmekriterium für den ersten Adapter** — und der Release-Gate verlangt den Adapter-Contract-Test für beide Agenten (`docs/planning/draft-05-laufzeit-storage-ci.md §7.6`). Ein Adapter ohne Gate ist eine nicht abgenommene Lieferung. **Entscheidung: WP-09 landet mit dem ersten Adapter, nicht danach.** Die Suite wird in **TypeScript** portiert und als `node:test`-Suite im Repo geführt; die Python-Prototyp-Assertions werden zu **Fixtures** (Eingabe-/Erwartungswerte), nicht zu laufendem Code. Die C1–C9-**Semantik** bleibt unverändert — es ist derselbe Satz, nur in der Sprache des Produkts.

**V2 — Der Kern wird in drei vertikale Pakete zerlegt statt in eines.**
Ein einzelnes „Kern"-Paket hätte drei unabhängige Risikofaktoren (Orchestrierung, Protected-Content-Regeln, Kompressor-Admissibilität) und wäre nicht in einer Session zu reviewen. Die Zerlegung erfolgt **an der vertikalen Achse**, nicht an der Schicht: WP-05 liefert „ein Tool-Result wird sicher komprimiert oder unverändert zurückgegeben", WP-06/WP-07 liefern „die Inhaltstypen, die ein Agent tatsächlich erzeugt, werden komprimiert".

**V3 — Der Benchmark-Harness wird **vor** dem Kompressor-Satz B gebaut (WP-12 vor WP-07).**
Der Harness ist der einzige Baustein, der **Admissibilität messbar** macht: die Kriterien „mindestens eine Fixture-Gruppe mit nachweisbare Token-/Byte-Reduktion" und „Q3-Verhaltensäquivalenz je Fixture-Typ" sind Benchmark-Kriterien (`docs/planning/benchmark-proposal.md § Frage 4`, Frage 1). Ohne Harness kann WP-07 nicht entscheiden, ob Search, Tabular und Zeilenverdichtung überhaupt in den MVP gehören. Der Harness braucht aber nur **einen** Kompressor, um die Infrastruktur zu tragen — WP-06 genügt.

**V4 — Der Store-Backend-Bau (WP-04) wird aus dem Store-Paket herausgelöst und parallelisiert.**
Grund: `better-sqlite3` ist eine native Dependency und damit **freigabepflichtig** (E5) (`docs/planning/external-approvals.md`, Zeile E5). Wenn WP-04 ein einziges Paket mit dem Backend `better-sqlite3` wäre, hinge der gesamte Store an E5 — einer Freigabe, die **ausdrücklich nicht erteilt** ist. Durch die Trennung bleibt der Store vollständig dependency-frei (`node:sqlite` und der dateibasierte Store sind eingebaut) und `better-sqlite3` ist ein **optionaler** Zusatz, dessen Fehlen den Store nicht unbenutzbar macht (`docs/spec/mco-mvp-spec.md §5.7`: der dateibasierte Store ist der garantierte Notfallpfad).

**V5 — Die Release-Vorbereitung (Owner-Position 7) wird als **zwei** Pakete geführt: WP-14 (technische Gates) und WP-15 (Freigabe, Doku, Compliance).**
Grund: WP-14 ist vollständig technisch und testbar; WP-15 enthält die Schritte, die **nicht** unter technischer Kontrolle stehen — die Benennung des Windows-Prüfers (E7), die rechtliche Bestätigung (E6), die Scope-Verifikation (E8), das Signing-Budget (E4). Beide zu vermischen würde einen technisch fertigen Baustein von einem Freigabe-Blocker blockieren lassen.

### 2.5 Der Fall der Contract-Suite — explizit entschieden

**Frage:** Die Contract-Suite ist an Position 5 gelistet, existiert aber bereits offline als Prototyp. Muss sie mit dem ersten Adapter landen oder nach beiden?

**Antwort: Sie muss mit dem ersten Adapter landen — als WP-09, vor WP-10.**

Begründung in drei Sätzen:

1. **Ein Adapter ohne Contract-Suite hat kein Abnahmekriterium.** Das Release-Gate nennt „der Adapter-Contract-Test für OMP **oder** Pi fehlschlägt" als Blockierer (`docs/planning/draft-05-laufzeit-storage-ci.md §7.6`). Ohne Suite gibt es keinen Test, der fehlschlagen könnte — das Gate wäre eine Leerstelle.
2. **Die Suite ist der eigentliche Träger der Asymmetrie-Absorption.** Die Asymmetrien (OMP `toolResult` camelCase statt `tool_result`; Pi ohne `ctx.agent`; OMP mit `details.trace`-Secret-Leak, Pi mit `details = null`; OMP ohne Header-Hook, Pi mit `before_provider_headers`) stehen in `docs/spec/mco-mvp-spec.md §7.3` in der Spalte **„Adapter-Aufgabe"**. Sie zu testen, bevor der erste Adapter existiert, hieße, die Asymmetrie gegen einen noch nicht existierenden Adapter zu prüfen — der Test wäre eine Spezifikation ohne Implementierung.
3. **Die Portierung nach TypeScript ist Arbeit, die ohnehin anfällt, und sie ist nicht trivial.** Der Prototyp ist Python (`contract-tests.py`, `run-all.py`); MCO ist TypeScript mit `node:test` als eingebautem Test-Runner (`docs/planning/draft-05-laufzeit-storage-ci.md §9.2`). Die Semantik C1–C9 bleibt, aber die **Harness-Schicht** (Mock-Server, Agent-Start, Wire-Capture, Session-JSONL-Auswertung) muss in TypeScript neu entstehen. Das ist ein eigenes Paket, kein Nebenprodukt.

**Was das für die Reihenfolge bedeutet:** Die Suite läuft **parallel** zum Kern-Orchestrierungs-Bau (WP-05) und zum Kompressor-Satz A (WP-06), weil sie weder Kern noch Kompressor braucht — sie prüft Hook-Semantik, Bypass-Byte-Identität und Persistenzverhalten gegen den Mock-Agenten. Sie braucht nur das Repo-Skelett (WP-01).

**Was das ausdrücklich NICHT bedeutet:** Die Suite wird **nicht** zum Kern verschoben. Sie bleibt adapterneutral und wird von **beiden** Adaptern bestanden — das ist die gemeinsame Adapter-Contract-Suite aus D3. Der Unterschied ist nur die **Reihenfolge der Landung**, nicht ihr Ort.

---

## 3. Vertikale Arbeitspakete

Jedes Paket trägt: ID, Titel, Ziel (ein Satz), Umfang, **Abnahmekriterien** (prüfbar), abhängige Pakete, betroffene Module, benötigte externe Freigaben, geschätzte Testartefakte, vertikale Achse.

### WP-01 — Repo-Skelett, Workspace-Layout und CI-Grundgerüst

**Ziel:** Das Repository trägt fünf Pakete, einen Test-Runner ohne Installation und eine CI-Matrix, die auf drei Pflichtzielen läuft — ohne dass ein einziger fachlicher Baustein existiert.

**Umfang:**
- npm-Workspace-Monorepo mit `packages/mco-core`, `packages/mco-adapter-omp`, `packages/mco-adapter-pi`, `packages/mco-benchmarks`, `packages/mco-config` (`docs/planning/draft-05-laufzeit-storage-ci.md §6.1`).
- Modulformat: ESM für `mco-core`/`mco-config`/`mco-benchmarks`, Dual-Publish (`exports` mit `import`/`require`) **nur** für die Adapter (`docs/spec/mco-mvp-spec.md §4.5`).
- **Kein** `engines`-Feld mit enger Untergrenze in `mco-core`/`mco-config` (`docs/spec/mco-mvp-spec.md §11.3`).
- `node:test` als Test-Runner, **null** Runtime-Dependencies in `mco-core`/`mco-config` (`docs/spec/mco-mvp-spec.md §4.2`).
- CI-Matrix mit den sieben Zeilen und `fail-fast: false` (`docs/spec/mco-mvp-spec.md §11.2`).
- Node-Versionen `[22.x, 24.x]` release-blockierend, `26.x` nightly (`docs/spec/mco-mvp-spec.md §11.2`).
- Toolchain-Guard: Prüfung, dass keine Built-in-API oberhalb Node 22 verwendet wird (`docs/planning/draft-05-laufzeit-storage-ci.md §7.5`).
- `.gitattributes` (`* text=auto eol=lf`); die Lizenz-Positivliste wird als **Konfiguration** hinterlegt (noch keine Abhängigkeiten, also noch kein Lauf) (`docs/planning/draft-03-kompressionskern.md §3.5` Punkt 2).

**Abnahmekriterien:**
1. `npm ci && npm test` läuft auf `windows-latest`, `ubuntu-24.04`, `macos-latest`, `macos-15-intel` durch, jeweils mit Node 22 und 24; die Nightly-Zeilen laufen durch oder sind als `continue-on-error` markiert.
2. Ein Matrix-Fehlschlag in einer Zeile **verhindert** nicht, dass die übrigen Zeilen laufen (maschinell geprüft an der `fail-fast: false`-Einstellung).
3. Ein leeres Testfile in jedem Paket wird auf allen vier Pflichtzeilen ausgeführt und meldet grün — der Runner ist damit als funktionierend belegt, nicht als behauptet.
4. `mco-core` und `mco-config` haben **null** Runtime-Dependencies im `package.json` (maschinell geprüft).
5. Kein `engines`-Feld in `mco-core`/`mco-config` (maschinell geprüft).
6. Ein Skript prüft und meldet jede Verwendung einer Built-in-API oberhalb Node 22; der Check läuft im PR-Gate.
7. `macos-15-intel` läuft in **jedem** PR (nicht nur nightly) (`docs/planning/draft-05-laufzeit-storage-ci.md §7.1` Regel 6).
8. Die Abhängigkeitsrichtung ist maschinell geprüft: keine `dependencies`-Kante von `mco-core` zu `mco-adapter-*` oder `mco-benchmarks`; keine Kante zwischen den beiden Adaptern (`docs/spec/mco-mvp-spec.md §4.2`).

**Abhängige Pakete:** keine (Wurzel).

**Betroffene Module:** alle fünf (Struktur), `mco-config` (Paketstruktur).

**Externe Freigaben:** **keine.** Der Kern bleibt mit TypeScript und `node:test` allein baubar (`docs/planning/external-approvals.md`, Zeile E5 — „der Kern bleibt mit TypeScript und `node:test` allein baubar"). **Einschränkung:** TypeScript selbst ist eine Installationsabhängigkeit und steht unter E5; WP-01 ist deshalb so geschnitten, dass der **Test-Runner ohne Installation** (`node:test`) und der **Kern ohne Build** lauffähig bleiben.

**Geschätzte Testartefakte:** 1 Smoke-Test je Paket (5 Stück); 1 Matrix-Selbsttest; 1 Toolchain-Guard-Skript; 1 Abhängigkeitsrichtungs-Check.

**Vertikale Achse:** *„Ein Entwickler checked out das Repository, installiert nichts, startet `npm test`, und bekommt auf jedem Pflichtziel eine grüne, leere Suite."*

---

### WP-02 — `mco-config`: JSONC-Parser, Pfadauflösung, Policy-Schema

**Ziel:** MCO liest seine Konfiguration aus **einer** JSONC-Datei an einem plattformkonformen Ort, überschreibt sie per `MCO_<PFAD>`-Variablen und stellt daraus eine validierte Policy bereit.

**Umfang:**
- JSONC-Parser **selbst**, dependency-frei: Kommentar-Stripping außerhalb von Strings, Trailing-Comma-Toleranz (`docs/planning/draft-05-laufzeit-storage-ci.md §5.2`).
- Ablageorte: `%APPDATA%\mco\config.jsonc` / `$XDG_CONFIG_HOME\mco\config.jsonc` → `~/.config/mco/config.jsonc` / `~/Library/Application Support/mco/config.jsonc`, optional `<cwd>/.mco/config.jsonc` (`docs/spec/mco-mvp-spec.md §9.1`).
- Priorität: Umgebungsvariable > projektlokale Config > globale Config > Defaults (`docs/spec/mco-mvp-spec.md §9.3`).
- Pfadregeln: **lazy** aufgelöst, nur `node:path`/`node:url`, XDG-Werte müssen absolut sein, Verzeichnisse mit Modus 0700, macOS nie in `Preferences` (`docs/spec/mco-mvp-spec.md §9.5`).
- Policy-Schema mit den **entschiedenen** Feldern `mode` (Default `"analyze"`), `allowedReversibility` (nie „irreversible"), `ttlSeconds` (`null`) (`docs/spec/mco-mvp-spec.md §9.4`).
- `mco-config` bleibt dependency-frei; `mco-core` darf es optional nutzen (`docs/spec/mco-mvp-spec.md §4.2`).

**Abnahmekriterien:**
1. Ein Parser-Test deckt ab: Kommentar am Zeilenende, Kommentar mit `//` **innerhalb** eines JSON-Strings (bleibt erhalten), `/* */`-Blockkommentar, Trailing Commas, verschachtelte Objekte — jeweils mit erwartetem Ergebnis.
2. Ein Test belegt, dass die Auflösung **lazy** ist: ein nach der Modul-Ladung gesetztes `XDG_CONFIG_HOME` wirkt, ohne Reload.
3. Ein Test belegt für jede der drei OS-Familien den Default-Pfad — mit **injiziertem** `HOME`/`APPDATA`/`XDG_*`, nicht mit dem echten Benutzerverzeichnis (`docs/planning/draft-05-laufzeit-storage-ci.md §7.5`).
4. Ein Test belegt die Prioritätskette in allen vier Stufen.
5. Ein Test belegt: relativer oder leerer `XDG_CONFIG_HOME` wird **ignoriert**, nicht als Pfad verwendet.
6. Ein Test belegt: `MCO_<PFAD>` überschreibt die projektlokale Config; ein Test belegt, dass die projektlokale die globale überschreibt.
7. `mco-config` hat null Runtime-Dependencies (maschinell geprüft).
8. Die Policy-Validierung lehnt `allowedReversibility` mit „irreversible" ab (Fehler, nicht Warnung).
9. Ein Test belegt, dass kein `__dirname`/`__filename` und keine String-Konkatenation für Pfade verwendet wird (statische Prüfung plus Laufzeittest) (`docs/planning/draft-05-laufzeit-storage-ci.md §3.3`).

**Abhängige Pakete:** WP-01.

**Betroffene Module:** `mco-config`, `mco-core` (nimmt die Policy optional entgegen).

**Externe Freigaben:** **keine.**

**Geschätzte Testartefakte:** 1 Parser-Testfile; 1 Pfadauflösung-Testfile; 1 Prioritätstestfile; 1 Schema-Validierungstestfile.

**Vertikale Achse:** *„Ein Benutzer legt `~/.config/mco/config.jsonc` mit einem Kommentar an, setzt `MCO_COMPRESS_MODE=apply`, und MCO löst genau diese Policy auf."*

---

### WP-03 — `mco-core`: OriginalStore-Seam und Secret-Redaktion (vor dem Write)

**Ziel:** MCO kann ein Original **einmal, irreversibel und redigiert** persistieren, es über eine ID zurücklesen und erkennt einen Verlust, ohne je ein Secret unverschlüsselt zu speichern.

**Umfang:**
- `OriginalStore`-Interface (`put`/`get`/`delete`) **ohne jeden Speichertyp** im Interface (`docs/spec/mco-mvp-spec.md §5.7`).
- `StoreRef` mit lowercase-hex-ID (case-insensitiv kollisionsfrei), Art und Größe (`docs/spec/mco-mvp-spec.md §5.3`).
- **Secret-Redaktion vor dem Write**, einmalig und irreversibel; Mindestmenge der sensiblen Namen: `authorization`, `cookie`, `set-cookie`, `proxy-authorization`, `x-api-key` (`docs/spec/mco-mvp-spec.md §6.6`).
- Der Store persistiert **nie** Provider-/Manifest-Metadaten (`docs/spec/mco-mvp-spec.md §5.8`).
- TTL `null` (bis Session-Ende), zusätzlich `ttlSeconds > 0` wirkt zusätzlich, **das Frühere gewinnt**; Löschung **fail-closed** (`docs/spec/mco-mvp-spec.md §5.8`).
- Analyse-Modus persistiert **nichts** (`docs/spec/mco-mvp-spec.md §8.1`).
- Verlustbedingungen L1–L4 mit `lost`-Markierung, Grund, Zeitstempel und Zähler `originals_lost` (`docs/spec/mco-mvp-spec.md §5.3`).

**Abnahmekriterien:**
1. Ein Test belegt: der persistierte Inhalt enthält **keinen** Secret-Wert, obwohl der Eingang einen enthält; der rohe Wert ist **nirgends** im Store auffindbar (auch nicht in Metadaten oder Seitenresten).
2. Ein Test belegt: der Restore liefert den **redigierten** Inhalt zurück — nicht den rohen.
3. Ein Test belegt: es existiert **kein** Pfad, der den rohen Wert zurückholt — geprüft über alle drei Backends hinweg.
4. Ein Test belegt die vier Verlustbedingungen einzeln: L1 (Eintrag fehlt), L2 (Eintrag unlesbar), L3 (Verweis zeigt ins Leere), L4 (Restore liefert anderen Inhalt) — jeweils mit `lost`-Markierung, Grund und Zeitstempel, und mit `originals_lost` **erhöht**.
5. Ein Test belegt: bei Verlust wird **kein** Ersatz-Original aus der komprimierten Fassung rekonstruiert (der Rückgabewert ist entweder leer/Fehlertext, nie ein geratener Inhalt) (`docs/spec/mco-mvp-spec.md §13`, NF-13).
6. Ein Test belegt: im Analyse-Modus wird **kein** Store-Eintrag erzeugt.
7. Ein Test belegt die TTL-Kombination: `ttlSeconds = null` und `ttlSeconds = 300` gleichzeitig ⇒ das Frühere (Session-Ende) gewinnt.
8. Ein Test belegt: eine fehlgeschlagene Löschung gilt als **nicht gelöscht** und wird beim nächsten Start erneut versucht (fail-closed).
9. Ein Test belegt: die ID ist lowercase-hex und für zwei unterschiedliche Inhalte verschieden.
10. Ein Test belegt: `put`/`get`/`delete` gegen das Interface verhalten sich bei **fehlendem Key** und bei **übergroßem Wert** definiert (`docs/planning/draft-05-laufzeit-storage-ci.md §4.3`).

**Abhängige Pakete:** WP-02 (Pfadauflösung für das Store-Verzeichnis).

**Betroffene Module:** `mco-core` (Store-Seam + Redaktion), `mco-config` (Store-Pfad).

**Externe Freigaben:** **keine.** Die Redaktion ist eine MCO-eigene Verpflichtung und braucht keine Freigabe. Die **genaue Musterliste** ist ausdrücklich noch nicht entschieden (`docs/planning/frontier-proposals.md § Nicht entschieden (#8)` — „die vollständige Heuristik braucht eine eigene Spezifikation und Test-Fixtures") — siehe WP-13 und Abschnitt 7.

**Geschätzte Testartefakte:** 1 Redaktionstestfile (je Muster eine Fixture-Gruppe); 1 Verlustbedingungstestfile (4 Fälle); 1 TTL-/Löschungstestfile; 1 Interface-Contract-Testfile (läuft in WP-04 gegen jedes Backend).

**Vertikale Achse:** *„Ein Tool-Result mit einem API-Schlüssel im Text wird gespeichert; was im Store liegt, enthält den Schlüssel nicht mehr, und der Restore gibt genau das zurück, was gespeichert wurde."*

---

### WP-04 — OriginalStore-Backends: dateibasiert, `node:sqlite`, `better-sqlite3` (optional)

**Ziel:** Drei Backends erfüllen **denselben** Contract-Test-Satz; das dateibasierte Backend funktioniert garantiert, ohne dass eine Dependency installiert werden muss.

**Umfang:**
- Backend `files` — **garantiertes Notfallpfad**, dependency-frei.
- Backend `node:sqlite` — Primär; WAL **nur** aktivieren, wenn der Pragma-**Rückgabewert** `wal` ist (`docs/planning/draft-05-laufzeit-storage-ci.md §4.5` a).
- Backend `better-sqlite3` — **optionaler** Fallback, native Dependency, steht unter E5.
- Auswahlregel: `node:sqlite` → sonst `better-sqlite3` → sonst dateibasiert; ein Backend pro Prozess, Auswahl bei der ersten Benutzung, Ergebnis gecacht (`docs/spec/mco-mvp-spec.md §5.7`).
- Speicherpfad-Fallen: **nicht** in einem synchronisierten Ordner; kurze Store-Keys; `rename`/`unlink` über einen Retry-Helper mit `maxRetries`/`retryDelay`; Dateinamen nie case-sensitiv vergleichen (`docs/planning/draft-05-laufzeit-storage-ci.md §4.5`).
- Single-Writer-Design, nicht-null `timeout`, vor dem Shutdown `wal_checkpoint(TRUNCATE)`.

**Abnahmekriterien:**
1. **Derselbe** Contract-Test-Satz aus WP-03 (Punkt 10) läuft gegen **alle drei** Backends und besteht (`docs/planning/draft-05-laufzeit-storage-ci.md §4.3`).
2. Ein Test belegt die Auswahlregel: mit simuliertem fehlendem `node:sqlite` wird `better-sqlite3` gewählt; ohne beide das dateibasierte Backend — **ohne** Fehler.
3. Ein Test belegt: das dateibasierte Backend funktioniert in einer Umgebung **ohne** jede installierte Dependency.
4. Ein Test belegt: der Pragma-Rückgabewert wird **geprüft**, nicht angenommen; ein Pragma, der den vorherigen Modus zurückgibt, führt zu keinem Fehler.
5. Ein Test belegt: `rename`/`unlink` auf einer offenen Datei wird mit Retry behandelt (Windows `EPERM`/`EBUSY`).
6. Ein Test belegt: der Store-Default-Pfad liegt nicht in einem synchronisierten Ordner (prüfbar über den aufgelösten Pfad).
7. Ein Test belegt: `get` auf einen Key mit abweichender Groß-/Kleinschreibung findet denselben Eintrag (case-insensitiv).
8. Ein Test belegt: ein abgebrochener Write hinterlässt **keinen** halben Eintrag (Atomarität).

**Abhängige Pakete:** WP-01 (für den Test-Runner). Die Redaktions- und Verlustlogik aus WP-03 wird **nicht** dupliziert: Das Backend speichert Bytes, die Redaktion bleibt in WP-03. Das Backend-Interface wird in WP-03 definiert — die **Kante WP-03 → WP-04** ist eine Vertragskante, keine Reihenfolgekante. **WP-03 und WP-04 können parallel starten.**

**Betroffene Module:** `mco-core` (Store-Backends).

**Externe Freigaben:** **E5** für `better-sqlite3` (native Dependency, optional) — `docs/planning/external-approvals.md`, Zeile E5 nennt `better-sqlite3` ausdrücklich als freigabepflichtig. **Wirkung bei fehlender Freigabe:** Das Paket ist **nicht blockiert**, weil `node:sqlite` und der dateibasierte Store eingebaut sind; der `better-sqlite3`-Zweig entfällt ersatzlos, die Auswahlregel greift eine Stufe später. Der Testfall „Auswahlregel fällt auf `files`" **muss** bestehen, auch ohne E5.

**Geschätzte Testartefakte:** 1 Backend-Contract-Testfile (dreifach parametrisiert); 1 Auswahlregel-Testfile; 1 Plattform-Fallen-Testfile (EPERM-Retry, Case-Insensitivity, Pragma-Rückgabewert).

**Vertikale Achse:** *„MCO legt ein Original ab und liest es zurück — auf einem Rechner ohne SQLite und auf einem mit; das Ergebnis ist in beiden Fällen identisch."*

---

### WP-05 — `mco-core`: Kompressor-Registry, Dispatcher, Orchestrierung und Fail-Safe

**Ziel:** MCO nimmt einen Tool-Result-Text entgegen, wählt einen Compressor, komprimiert **oder** gibt das Original unverändert zurück — und liefert in jedem Fehlerfall das Original.

**Umfang:**
- `CompressionStrategy`-Interface (`id`, `detect`, `compress`) mit dem Pflichtvertrag: rein, **kein I/O**, **kein Zustand**, deterministisch, **wirft nie**, deklarierte Reversibilitätsklasse (`docs/spec/mco-mvp-spec.md §5.2`).
- Dispatcher mit **Tool-Typ-Hinweis** (`read` | `bash` | `grep` | `find` | `glob` | `other`) — der Hinweis ist eine Optimierung, keine Wahrheit (`docs/planning/draft-03-kompressionskern.md §8.3`).
- Ablauf Schritt 1–7 mit **Schritt 3 (Write) vor Schritt 4 (Komprimieren)** (`docs/spec/mco-mvp-spec.md §5.5`).
- Round-Trip-Verifikation bei Klasse L **vor** der Rückgabe, standardmäßig an (`docs/spec/mco-mvp-spec.md §5.4`).
- Fail-open auf das Original für **alle** Auslöser (`docs/spec/mco-mvp-spec.md §5.6`).
- „Unklassifizierbar" ist ein **Ergebnis**, kein Fehler — **kein** Auffang-Compressor auf beliebige Bytes (`docs/spec/mco-mvp-spec.md §5.6`).
- Protected-Content-Gate als **Wächter**: der Dispatcher lässt geschützte Inhalte unverändert durch (`docs/spec/mco-mvp-spec.md §6.1–§6.7`).

**Abnahmekriterien:**
1. Ein Test belegt die **Reihenfolge**: bei einem Store-Write-Fehler wird **kein** komprimiertes Ergebnis zurückgegeben, sondern das Original.
2. Ein Test belegt für **jeden** der sechs Fail-Safe-Auslöser (Strategie wirft · Ergebnis entspricht nicht der deklarierten Klasse · Round-Trip schlägt fehl · Store-Write schlägt fehl · Inhalt nicht klassifizierbar · Inhalt ist protected · Inhalt zu klein) genau ein Verhalten: **das unveränderte Original** (`docs/spec/mco-mvp-spec.md §5.6`).
3. Ein Test belegt: ein Compressor, der eine Exception wirft, erzeugt **kein** Fehlerresultat nach außen — die Orchestrierung fängt ab und gibt das Original zurück.
4. Ein Test belegt: `kind: "error"` im Ergebnis führt zum Original, nicht zu einem leeren Text.
5. Ein Test belegt: Inhalt unterhalb der Mindestgröße wird unverändert durchgereicht.
6. Ein Test belegt: geschützter Inhalt (System-/Developer-Text) wird **nicht** komprimiert.
7. Ein Test belegt: `detect` liefert eine Konfidenz 0..1 und der Dispatcher respektiert den Tool-Hinweis nur als **Optimierung** — ein Compressor mit `detect = 0` und passendem `toolHint` wird dennoch nicht erzwungen.
8. Ein Test belegt: der Kern enthält **kein** OMP-, Pi-, Manifest-, Provider- oder Modellwissen — statische Prüfung auf verbotene Bezeichner (`docs/spec/mco-mvp-spec.md §5.10`).
9. Ein Test belegt: derselbe Input ergibt über 100 Läufe identische Bytes (Determinismus-Gate) (`docs/spec/mco-mvp-spec.md §13`, NF-9).

**Abhängige Pakete:** WP-02 (Policy), WP-03 (Store-Seam).

**Betroffene Module:** `mco-core`.

**Externe Freigaben:** **keine.**

**Geschätzte Testartefakte:** 1 Fail-Safe-Testfile (7 Fälle); 1 Reihenfolge-Testfile; 1 Determinismus-Testfile (100 Läufe); 1 Protected-Gate-Testfile; 1 Architektur-Statiktest.

**Vertikale Achse:** *„MCO bekommt einen Tool-Result und gibt entweder eine komprimierte Fassung oder exakt das Original zurück — nie etwas Drittes, nie eine Exception nach außen."*

---

### WP-06 — Kompressor-Satz A: JSON-Array, Log-/Build-Output, Diff

**Ziel:** Die drei ersten Kompressoren des Sets komprimieren echte Tool-Result-Formen **verlustfrei** und halten dabei jede geschützte Information intakt.

**Umfang:**
- **JSON-Array** (statistische Reduktion von JSON-Arrays) — Position 1 im Set (`docs/planning/draft-03-kompressionskern.md §5.1`).
- **Log-/Build-Output** — Position 2, mit Stack-Trace-Schutz (`docs/planning/draft-03-kompressionskern.md §7.2`).
- **Diff** — Position 3, mit Hunk-Header-, Pfad- und Zeilennummerschutz (`docs/planning/draft-03-kompressionskern.md §7.4`, `§7.5`).
- Je Compressor: **eigene eingefrorene Referenz** mit erwarteter Ausgabe — das **harte** Gate (Issue #9, Kommentar `6774257774`, Entscheidung 9.5).
- **Admissibilität**: mindestens **eine** Fixture-Gruppe mit nachweisbare Token-/Byte-Reduktion; ein Compressor ohne nachweisbare Reduktion wird **nicht** aufgenommen (`docs/spec/mco-mvp-spec.md §5.9`).
- Testfehler-Retentionspflicht, konservative Dedup-Regel (nur Trailing-Region nach `:`/`=`) (`docs/planning/draft-03-kompressionskern.md §7.3`).
- Kein JSON-Normalisieren: kein Key-Sortieren, kein Zahlen-Runden, kein Unicode-Normalisieren (`docs/planning/draft-03-kompressionskern.md §6.1`).

**Abnahmekriterien:**
1. Für **jeden** der drei Kompressoren gilt: Byte-Parität gegen die eigene eingefrorene Referenz — **hartes** Gate.
2. Für **jeden** gilt: Round-Trip byteweise (`decode(compress(x)) === x`), einschließlich Zeilenenden, Leerzeichen und Key-Reihenfolge.
3. Für **jeden** gilt: Idempotenz (`compress(compress(x)) === compress(x)`).
4. Für **jeden** gilt: Determinismus über 100 Läufe.
5. Protected-Content-Invarianten je Compressor: Stacktrace-Region ohne gelöschte oder veränderte Zeile, Exception-Typ/-Message/Frame-Pfad erhalten; Diff-Hunk-Header, Dateipfade, Zeilennummern und +/-/Kontext-Marker erhalten; Test-Framework, Test-Name, Fehlermeldung und Fehlerklasse lesbar; Fehler-/Anomalie-Items **verpflichtend** behalten.
6. Je Compressor existiert **mindestens eine** Fixture-Gruppe mit **nachweisbarer** Token-/Byte-Reduktion; die Reduktion wird als **Zahl im Testbericht** ausgewiesen, nicht in die Dokumentation übernommen.
7. Die Headroom-Parität gegen den gepinnten Snapshot `318e8e08…`/`v0.44.0` läuft als **informativer** Vergleichsbericht und **blockiert nicht** (Issue #9, Kommentar `6774257774`, Entscheidung 9.5).
8. Der Kompressor führt **kein** I/O aus, hat **keinen** Zustand zwischen Aufrufen und wirft nie (statische Prüfung + Laufzeittest).

**Abhängige Pakete:** WP-05 (Registry/Dispatcher/Harness), WP-02 (Policy). Die Reduktionsmessung erfolgt zunächst mit einem lokalen Zähler; WP-13 liefert später den Benchmark-Report (siehe 2.4/V3).

**Betroffene Module:** `mco-core`.

**Externe Freigaben:** **keine.** Die Fixture-Herkunft folgt den Regeln aus Entscheidung 9.4: eigene Fixtures (`origin: mco-authored`) oder übernommene Headroom-Parity-Fixtures mit Herkunftszeile. Für übernommene Fixtures braucht es `LICENSE-Headroom`, `LICENSE-APACHE-2.0.txt`, `NOTICE-Headroom` und den Registereintrag — das ist **kein** E-Freigabe-Thema, sondern Teil des Pakets (Issue #9, Kommentar `6774257774`, Entscheidungen 9.2 und 9.4).

**Geschätzte Testartefakte:** 3 Byte-Parität-Fixture-Gruppen; 1 Protected-Content-Negativgruppe je Compressor; 1 Round-Trip-/Idempotenz-/Determinismus-Testfile je Compressor; 1 informativer Headroom-Vergleichsbericht.

**Vertikale Achse:** *„Ein Agent liest ein JSON-Array, ein Build-Log oder einen Diff; MCO verkürzt den Text, und die Commit-ID, der Stacktrace-Typ, die Zeilennummer und die Datei stehen weiterhin drin."*

---

### WP-07 — Kompressor-Satz B: Search-Result, Tabular/Config, Zeilenverdichtung

**Ziel:** Die drei restlichen Kompressoren des Sets werden **entweder** mit nachweisbarer Reduktion admitted **oder** begründet nicht admitted — in beiden Fällen ohne dass der MVP an ihnen hängt.

**Umfang:**
- **Search-Result** — Position 4, mit Trefferanzahl- und Zeilennummerschutz (`docs/planning/draft-03-kompressionskern.md §5.1`).
- **Tabular/Config** — Position 5, formatnative (`docs/planning/draft-03-kompressionskern.md §5.1`).
- **Zeilenverdichtung (dense-line eliding)** — Position 6, Auffangnetz (`docs/planning/draft-03-kompressionskern.md §5.1`).
- **Admissibilitätsprüfung je Compressor** mit demselben Kriterium wie WP-06.
- **Erwartete Folge, die eingeplant wird:** Für Search berichtet die Referenz selbst **0 %** Kompression auf grep; das Kriterium „nachweisbare Reduktion" ist damit **voraussichtlich nicht erfüllt** — der Compressor wird dann **nicht** in den MVP aufgenommen. Das ist eine legitime Folge, kein Fehler (`docs/spec/mco-mvp-spec.md §5.9`).

**Abnahmekriterien:**
1. Für **jeden** der drei Kompressoren existiert eine **ausdrückliche Admissibilitätsentscheidung** — entweder „admitted" (mit Byte-Paritäts-Gate, Round-Trip, Idempotenz, Determinismus, Protected-Invarianten und **nachweisbarer** Reduktion) oder „nicht admitted" (mit dokumentiertem Grund und ohne Zulassung im MVP).
2. Für jeden **admitted** Compressor gilt Byte-Parität gegen die eigene eingefrorene Referenz als **hartes** Gate.
3. Search: **jeder** Treffer ist noch vorhanden, die **Trefferanzahl ist unverändert**, Zeilennummern und Dateipfade exakt.
4. Tabular/Config: **jeder** Schlüssel ist vorhanden; Wertänderungen sind als solche erkennbar; die Schlüsselreihenfolge für maschinell lesbare Formate bleibt erhalten.
5. Zeilenverdichtung: **keine** Zeile verschwindet **stillschweigend**; jede verdichtete Region ist als Verdichtung markiert.
6. Für keinen admitted Compressor existiert ein I/O, Zustand oder Wurf.
7. Die Entscheidung „nicht admitted" ist im Benchmark-Output **sichtbar** und verhindert, dass der Compressor im MVP-Claim auftaucht.

**Abhängige Pakete:** WP-06 (validierte Protected-Content-Regeln), WP-05.

**Betroffene Module:** `mco-core`.

**Externe Freigaben:** **keine.**

**Geschätzte Testartefakte:** 3 Admissibilitätsberichte; je admitted Compressor eine Byte-Paritäts-Fixture-Gruppe und eine Protected-Negativgruppe.

**Vertikale Achse:** *„Ein Agent greppt und liest eine CSV; MCO liefert entweder eine kürzere, aber vollständig gleichwertige Fassung — oder es lässt den Inhalt unverändert, weil sich Kürzen nicht lohnt."*

---

### WP-08 — Kern-E2E: Original-vor-Kompression, Restore-Pfad, Verlustverhalten

**Ziel:** Der komplette Apply-Pfad ist geschlossen: ein Tool-Result wird redigiert gespeichert, komprimiert, verlinkt, wiederhergestellt — und ein Verlust erzeugt einen expliziten Fehler statt eines stillen Ersatzes.

**Umfang:**
- Ende-zu-Ende-Ablauf Schritt 1–7 (`docs/spec/mco-mvp-spec.md §5.5`) über **alle** Store-Backends.
- Invariante **V1**: Einweg-Verweis mit Rückabfrage; der Agenten-Sessionstore enthält das Original **nie**; das Original wird **einmal** geschrieben (`docs/spec/mco-mvp-spec.md §5.3`).
- Verweisform: ID aus Inhaltshash (lowercase-hex) plus Art und Größe; Auflösung **lokal und netzfrei** (`docs/spec/mco-mvp-spec.md §5.3`).
- Klasse **L** byteweise gegen den **persistierten (redigierten)** Inhalt geprüft — nicht gegen den rohen (`docs/spec/mco-mvp-spec.md §5.3`, NF-12).
- Klasse **R** nur, wenn die Wiederherstellung zuverlässig verfügbar ist; Klasse **I** wird **abgelehnt** (`docs/spec/mco-mvp-spec.md §5.3`).
- **Genau ein** Lesepfad für den Inhalt; das registrierte Werkzeug ist ein Adapter darauf (`docs/spec/mco-mvp-spec.md §7.3`).
- Analyse-Modus im Vergleich: **kein** Patch, **kein** Store-Eintrag (`docs/spec/mco-mvp-spec.md §8.1`).

**Abnahmekriterien:**
1. Ein End-to-End-Test belegt: das persistierte Original ist **redigiert**; der komprimierte Text enthält **keinen** Secret-Wert; der Restore liefert exakt den persistierten Inhalt.
2. Ein End-to-End-Test belegt: die Klasse-L-Prüfung erfolgt gegen den **persistierten** Inhalt — ein Fixture mit Secret liefert **keinen** Round-Trip-Fehler, weil der Maßstab der gespeicherte Inhalt ist (`docs/planning/benchmark-proposal.md § Befundlage`).
3. Ein End-to-End-Test belegt: bei Verlust (L1–L4) entsteht **kein** Ersatz-Original aus der komprimierten Fassung; der Rückgabewert ist ein **expliziter Fehlertext** oder der Fallback auf das Original (`docs/spec/mco-mvp-spec.md §13`, NF-13).
4. Ein End-to-End-Test belegt: ein Compressor, der Klasse **I** deklariert, wird **abgelehnt** — nicht ausgeführt.
5. Ein End-to-End-Test belegt: der Verweis enthält ID, Art und Größe und ist **ohne Netz** auflösbar (der Test läuft ohne Netzwerk).
6. Ein Test belegt: Analyse-Modus erzeugt **weder** Patch **noch** Store-Eintrag, und der Agentenverlauf bleibt unverändert.
7. Ein Test belegt: das Original wird bei Klasse R **vor** der Rückgabe der komprimierten Fassung geschrieben, mit bestätigtem Write.
8. Der E2E-Test läuft gegen **alle drei** Store-Backends.

**Abhängige Pakete:** WP-03 (Store), WP-04 (Backends), WP-05 (Orchestrierung), WP-06 (mindestens ein realer Compressor).

**Betroffene Module:** `mco-core`.

**Externe Freigaben:** **keine.**

**Geschätzte Testartefakte:** 1 E2E-Testfile (dreifach parametrisiert über die Backends); 1 Verlusttestfile; 1 Restore-Testfile.

**Vertikale Achse:** *„Der Agent bekommt eine gekürzte Antwort, fragt nach dem Original, und bekommt genau das zurück, was MCO gespeichert hat — oder eine klare Fehlermeldung, wenn es das nicht mehr gibt."*

---
### WP-09 — Gemeinsame Adapter-Contract-Suite (C1–C9, erweitert um C10/C11)

**Ziel:** Eine **eine einzige**, adapterneutrale Testsuite in TypeScript im Repo, die beide Agenten gegen denselben Satz prüft und die als Release-Gate dient.

**Umfang:**
- Portierung der bestehenden C1–C9 in `node:test` (die Semantik bleibt unverändert; die Python-Prototyp-Assertions werden zu **Fixtures**, nicht zu laufendem Code).
- Die C-Assertions: C1 `tool_call.id == tool_msg.tool_call_id` · C2 Rollenfolge · C3 ersetzter Content enthält MCO-Marker und ist kürzer · C4 Passthrough lässt Inhalt und Secret unverändert · C5 Session enthält das **mutierte** Ergebnis, Secret **nicht** in `content`, bei OMP **nicht** in `details` · C6 Secret **nicht** im Wire-Content · C7 unbekannter Toolname ⇒ „not found", kein Abbruch · C8 `sha256(Passthrough) == sha256(Baseline)` · C9 `sha256(Mutate) != sha256(Baseline)` (`docs/research/06-agent-hook-contracts.md §5.2`).
- **Neu aufzunehmen: C10** (Restore über registrierten Namen **oder** ohne Tool-Call lesbares Schema; kein MCO-Loop) und **C11** (Verlust führt zu Fallback oder explizitem Fehler, nie zu stillem Verlust) — beide sind in der Spezifikation bereits als Verweis auf `docs/planning/frontier-proposals.md` eingeführt, aber noch nicht als eigene Zeilen in der C1–C9-Tabelle (`docs/spec/spec-audit.md §5`, Befund P2).
- Mock-Harness in TypeScript: Server auf **ausschließlich** `127.0.0.1`, **kein** Upstream-Forwarding, Weiterleitungs-Default **hart verweigern** (`docs/research/05-cost-measurement.md §5.1`).
- Isolierte Agent-Verzeichnisse über `PI_CODING_AGENT_DIR`; die echten `~/.omp/agent` und `~/.pi/agent` bleiben unberührt (`docs/research/06-agent-hook-contracts.md §3.4`).
- Mock-Szenarien: `mutate`, `passthrough`, `baseline`, `unknowntool` (`docs/research/06-agent-hook-contracts.md §3.3`).
- Der Mock beherrscht **beide** Cache-Feld-Sprachformen (`prompt_tokens_details.cached_tokens` und `cache_read_input_tokens`) (`docs/research/05-cost-measurement.md §5.1`).

**Abnahmekriterien:**
1. Die Suite läuft **ohne Provider und ohne Credentials** und **ohne Netzwerkzugriff nach außen** — belegt durch eine Umgebungsvariable, die den einzigen erlaubten Endpoint setzt, und einen Test, der einen Nicht-Loopback-Zielpfad als Fehler erwartet.
2. Die Suite läuft für **beide** Agenten und liefert für beide **denselben** Ergebnissatz (im Prototyp: `36 passed, 0 failed` — `docs/research/06-agent-hook-contracts.md §5.2`).
3. Ein Test belegt: der Bypass-Pfad erzeugt einen **byte-identischen** Request gegenüber dem Lauf ohne MCO (C8) — **beide** Agenten.
4. Ein Test belegt: das mutierte Ergebnis landet in der Session-JSONL und das Original ist dort **nicht** auffindbar (C5) — **beide** Agenten.
5. Ein Test belegt: bei OMP enthält `details` **nach** der Mutation **keinen** Secret-Wert (verschärfte C5-Fassung, `docs/spec/mco-mvp-spec.md §13`, NF-12); bei Pi ist `details` `null` — die Asymmetrie wird als **Erwartung**, nicht als Fehler behandelt.
6. Ein Test belegt: ein unbekannter Werkzeugname führt zu „not found" **ohne** Turn-Abbruch (C7).
7. Die Suite ist **adapterneutral**: sie enthält keine OMP- oder Pi-spezifischen Erwartungen außer dort, wo die **Asymmetrie** dokumentiert ist (`docs/spec/mco-mvp-spec.md §7.3`).
8. Die Suite ist der einzige Ort, an dem Agenten-Erwartungen stehen — sie wird **nicht** in die Adapter dupliziert.

**Abhängige Pakete:** WP-01 (Test-Runner, Workspace).

**Betroffene Module:** `mco-core` (kein Anteil — die Suite ist adapterneutral), gemeinsames Testpaket; sie bindet später `mco-adapter-omp` und `mco-adapter-pi`.

**Externe Freigaben:** **keine.** Die Suite braucht keinen Provider und keine Credentials (belegt: `docs/research/07-pi-lauffaehigkeit.md §3.5`).

**Geschätzte Testartefakte:** 1 Mock-Provider (TypeScript); 1 Harness-Runner; 1 Contract-Suite mit C1–C9 + C10 + C11; 1 Szenario-Matrix-Runner (2 Agenten × 4 Szenarien).

**Vertikale Achse:** *„Ein Entwickler startet die Suite, sie spricht beide Agenten offline an, und bekommt für beide dieselbe Liste grüner Assertions — ohne Key, ohne Netz, ohne Gateway."*

---

### WP-10 — OMP-Referenzadapter (`mco-adapter-omp`)

**Ziel:** OMP bekommt eine native Extension, die `tool_result` patcht, das Original **vor** dem Patch speichert und dabei weder IDs noch Fehlerinformationen verfälscht.

**Umfang:**
- Native Extension für OMP `18.18.6`, primärer Hook `tool_result` (`docs/spec/mco-mvp-spec.md §7.1`).
- **Persistenzrolle `toolResult` (camelCase)**, nicht `tool_result` — sonst wird der Eintrag **stillschweigend verworfen** (`docs/research/06-agent-hook-contracts.md §2.1`).
- Der Adapter patcht **auch `details`**, nicht nur `content`; in OMP wird `details.trace` durch eine **redigierte, gekürzte** Fassung ersetzt — **nicht** verworfen, die Verkürzung bleibt als solche erkennbar (`docs/spec/mco-mvp-spec.md §6.6`, §7.3).
- Der Adapter registriert das Restore-Werkzeug `mco_restore_original`; wird es **nicht** registriert, nennt der Verweis **zusätzlich** das URL-Schema `mco://original/<id>`; der Adapter emittiert **keinen** unbekannten Werkzeugnamen (`docs/spec/mco-mvp-spec.md §7.3`).
- OMP hat **keinen** Header-Mutation-Hook — der Adapter absorbiert diese Asymmetrie (`docs/research/06-agent-hook-contracts.md §2.3`).
- Subagent-Erkennung über `ctx.agent.kind` (`docs/research/06-agent-hook-contracts.md §2.2`).
- Der Adapter enthält **keine** Kompressionslogik (`docs/spec/mco-mvp-spec.md §3`, Definition „Adapter").
- Der Adapter darf **keine** Fehler an den Agenten durchreichen; der `tool_result` bleibt semantisch identisch zum Original (`docs/planning/draft-03-kompressionskern.md §8.2`).
- **Build:** gebündeltes Artefakt, kein npm-Paket (`docs/spec/mco-mvp-spec.md §4.3`).

**Abnahmekriterien:**
1. Die gemeinsame Contract-Suite besteht für OMP mit demselben Ergebnissatz wie für Pi (C1–C11).
2. Ein Test belegt: ein Tool-Result mit `details.trace` voller Länge und Secret ergibt nach der Mutation **keinen** Secret-Wert in `details` **und** **keinen** in `content` (C5 verschärft, C6).
3. Ein Test belegt: `details` wird **nicht** verworfen — die Struktur bleibt vorhanden, die Verkürzung ist als solche erkennbar (`docs/spec/mco-mvp-spec.md §13`, NF-14).
4. Ein Test belegt: `isError` und `toolCallId` bleiben unverändert.
5. Ein Test belegt: der Bypass (Hook ohne Rückgabe) erzeugt einen byte-identischen Request (C8).
6. Ein Test belegt: bei einem Kernfehler reicht der Adapter **keine** Exception an den Agenten durch; das Ergebnis ist semantisch identisch zum Original.
7. Ein Test belegt: der Adapter emittiert **nie** einen unbekannten MCO-Werkzeugnamen; ein vom Modell gerufener unbekannter MCO-Name wird auf den registrierten Namen normalisiert (`docs/spec/mco-mvp-spec.md §7.3`).
8. Ein Test belegt: der Adapter enthält **keine** Kompressionslogik (statische Prüfung: keine Compressor-Implementierung im Adapterpaket).

**Abhängige Pakete:** WP-09 (Contract-Suite), WP-08 (Restore-Pfad, weil das Werkzeug genau einen Lesepfad braucht), WP-05 (Kernaufruf).

**Betroffene Module:** `mco-adapter-omp`, `mco-core` (nur als Aufrufpartner).

**Externe Freigaben:** **E5** für den **Build** der gebündelten Extension (`typescript`, `esbuild`) — `docs/planning/external-approvals.md`, Zeile E5: „Erster OMP-Adapter-Build | **E5** | Kein Build der gebündelten OMP-Extension; der Kern bleibt testbar, der Adapter-Build wartet." **Wirkung bei fehlender Freigabe:** Die Adapter-**Logik** ist vollständig implementierbar und offline testbar; **nur** das Bündeln zu einem auslieferbaren Artefakt wartet. Das Paket ist deshalb so geschnitten, dass die Quelle und die Tests ohne E5 landen.

**Geschätzte Testartefakte:** 1 Extension-Quelle; 1 Adapter-Unit-Testfile; 1 `details`-Patch-Testfile; 1 Fehlerdurchreichungs-Testfile; 1 Normalisierungstestfile; 1 Bundle-Konfigurationsartefakt (Build, E5).

**Vertikale Achse:** *„Ein OMP-Agent liest eine Datei mit einem API-Schlüssel im Output; MCO kürzt den Text, das Secret verschwindet auch aus dem Session-Eintrag, und der Bypass-Modus lässt den Request bytegleich."*

---

### WP-11 — Pi-Adapter (`mco-adapter-pi`)

**Ziel:** Pi bekommt dieselbe Fähigkeit wie OMP — auf demselben Kern, gegen dieselbe Contract-Suite — und absorbiert dabei seine eigenen Asymmetrien.

**Umfang:**
- Native Extension für Pi `0.85.1`, Hook `tool_result`, Typ `ToolResultEvent` (`docs/spec/mco-mvp-spec.md §7.2`).
- **Kein** `ctx.agent` in Pi ⇒ **adapter-spezifische** Subagent-Erkennung über `ctx.sessionManager.getBranch()` oder Subagent-Sessions (`docs/research/06-agent-hook-contracts.md §2.2`).
- `usage` **nur** bei Pi vorhanden — der Adapter behandelt es optional (`docs/research/06-agent-hook-contracts.md §2.3`).
- `details` ist bei Pi für `bash` `null` ⇒ **kein** Leak-Pfad in dieser Dimension; die Suite prüft das als **Erwartung** (`docs/research/06-agent-hook-contracts.md §4.3`).
- Pi **hat** `before_provider_headers` — der Adapter **mutiert im Bypass-Modus keine Header**; die Byte-Identität wird für den **Request-Body** behauptet, nicht für den Header-Bereich (`docs/spec/mco-mvp-spec.md §2.3`, §7.2).
- **Bezug des Kerns:** Extension-Discovery (`~/.pi/agent/extensions/*.ts`), Kern als `.ts`/`.js` daneben oder als npm-Abhängigkeit (`docs/spec/mco-mvp-spec.md §4.4`).
- Dual-Publish (`exports` mit `import`/`require`) für das Adapterpaket (`docs/spec/mco-mvp-spec.md §4.5`).

**Abnahmekriterien:**
1. Die gemeinsame Contract-Suite besteht für Pi mit demselben Ergebnissatz wie für OMP.
2. Ein Test belegt: bei Pi ist `details` für `bash` `null`, und der Adapter behandelt das als **Normalfall** — kein Fehler, kein Exception.
3. Ein Test belegt: die Subagent-Erkennung funktioniert **ohne** `ctx.agent` und liefert dasselbe Ergebnis wie der OMP-Weg für denselben Fall.
4. Ein Test belegt: `usage` fehlt (OMP-Fall) und ist vorhanden (Pi-Fall) — beide werden ohne Fehler behandelt.
5. Ein Test belegt: der Bypass erzeugt einen byte-identischen **Request-Body** (C8) — die Formulierung ist bewusst auf den Body beschränkt (`docs/spec/mco-mvp-spec.md §2.3`).
6. Ein Test belegt: der Adapter enthält **keine** Kompressionslogik (statische Prüfung).
7. Ein Test belegt: der Adapter funktioniert auf **Node ≥ 22.19.0** ohne Build-Schritt (Extension-Discovery lädt `.ts` direkt) (`docs/spec/mco-mvp-spec.md §4.4`).
8. Ein Test belegt: das Adapterpaket publiziert **beide** Bedingungen (`import`/`require`) und lässt sich in beiden auflösen.

**Abhängige Pakete:** WP-10 (OMP ist die Referenzimplementierung desselben Vertrags), WP-09 (Contract-Suite), WP-08 (Restore-Pfad).

**Betroffene Module:** `mco-adapter-pi`, `mco-core` (nur als Aufrufpartner).

**Externe Freigaben:** **keine** für die Adapter-Logik. Für eine **Veröffentlichung** als npm-Paket: **E8** (Scope `@mco`) und **E6** (rechtliche Bestätigung) — `docs/planning/external-approvals.md`, Zeilen E6 und E8. Das Paket ist so geschnitten, dass die **Veröffentlichung** ein eigener Schritt in WP-15 ist, nicht Teil von WP-11.

**Geschätzte Testartefakte:** 1 Extension-Quelle; 1 Adapter-Unit-Testfile; 1 Subagent-Erkennungs-Testfile; 1 Asymmetrie-Testfile; 1 Dual-Publish-Auflösungs-Testfile.

**Vertikale Achse:** *„Ein Pi-Agent liest eine Datei; MCO kürzt den Text, das Original liegt im Store, und der Bypass lässt den Request unverändert — mit demselben Vertrag wie bei OMP."*

---

### WP-12 — Benchmark-Harness und Mock-Provider (`mco-benchmarks`)

**Ziel:** Der Harness kann einen Run **reproduzierbar** erzeugen und **vollständig** dokumentieren, ohne je einen Provider zu berühren.

**Umfang:**
- `mco-benchmarks` als **einzige CLI** des MVP (`docs/planning/draft-05-laufzeit-storage-ci.md §6.5`).
- Mock-Provider: Bindung **ausschließlich** `127.0.0.1`, zufälliger freier Port, **kein** Upstream-Forwarding, Weiterleitungs-Default **hart verweigern**; er darf **nie** `actual` erzeugen, nur `calculated`/`estimated`; `usage.cost` **abschaltbar** (`docs/research/05-cost-measurement.md §5.1`, `§9` Punkt 4; `docs/spec/mco-mvp-spec.md §10.8`).
- Harness-Felder (Pflicht): `run_id`, `request_id`, `trace_id`, `session_key`, `requested_model`, `resolved_model`, `provider`, `auth_type`, `routing_tier`, `routing_reason`, `fallback_from_model`, `fallback_index`, `api_mode`, `stream`, `prompt_tokens`, `completion_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `cache_ttl`, `cache_breakpoint_count`, `provider_reported_cost_usd`, `latency_ms`, `ttft_ms`, `tool_call_ids[]`, `request_bytes`, `response_bytes`, `prefix_hash` plus die Kostenfelder (`docs/research/05-cost-measurement.md §5.2`).
- **Prefix- und Cache-Felder aus Entscheidung 10.6** (je Request, **getrennt** zu protokollieren — `Issue #10, Kommentar 6775308491`, Abschnitt „10.6"):
  - `base_prefix_hash` — Hash des **gemeinsamen Ausgangspräfixes** (vor dem ersten Optimierungseingriff),
  - `transform_boundary` — Byte-Offset/Position der **Transformationsgrenze** (erste beabsichtigte Abweichung),
  - `result_prefix_hash` — **resultierender** Prefix-Hash nach der Transformation,
  - `tokens_before` / `tokens_after` — **Tokenzahlen vor und nach Kompression**,
  - `cache_observed` — **tatsächlich beobachtbare Cache-Informationen** (aus `usage`; `null`, wenn nicht beobachtbar),
  - `cache_derivation` — `observed` | `offline_estimate` | `none`; **cache-bereinigte** Metriken nur bei `observed` und **reproduzierbarer** Berechnung.
- **Fehlerklassifikation als Harness-Feld (Entscheidung 10.7):** jeder Lauf trägt `error_class` ∈ {`1_invalid_run`, `2_product_failure`, `3_security_critical`, `none`} und `error_reason`; die Klassifikation wird **vom Harness** gesetzt, nicht vom Auswerter (`Issue #10, Kommentar 6775308491`, Abschnitt „10.7").
- **Wichtig zur Klassifikation:** `Secret-Leak`, `nicht wiederherstellbares Original` und `fehlerhafter Round-Trip` sind **Klasse 2** — sie werden als **Produktfehler** protokolliert und **nicht** als ungültiger Lauf (`Issue #10, Kommentar 6775308491`, Abschnitt „10.7", zweiter Spiegelstrich).
- Artefaktsatz je Run: `artifacts/<run_id>/` mit `manifest.json`, `config.json`, `requests.jsonl`, `responses.jsonl`, `wire/<n>-request.json`, `wire/<n>-response.json`, `sse/<n>.txt`, `usage.csv`, `cost.jsonl`, `checksums.txt`, `env.json` — `wire/` enthält die **unveränderten Bytes** (`docs/research/05-cost-measurement.md §5.3`).
- `prefix_hash` über `(tools, system, messages[0..n])` (`docs/research/05-cost-measurement.md §5.2`).
- Kostenklassen-Logik R1–R4 mit `cost_usd = null` (niemals `0`) wenn unbekannt (`docs/research/05-cost-measurement.md §4.2`, `§4.3`).
- Der Mock beherrscht beide Cache-Feld-Sprachformen (`docs/research/05-cost-measurement.md §5.1`).

**Abnahmekriterien:**
1. Ein Test belegt: der Mock bindet **ausschließlich** `127.0.0.1`; ein Versuch, ihn an einen Nicht-Loopback-Host weiterzuleiten, wird **hart verweigert** (Fehler, kein Fallback).
2. Ein Test belegt: der Mock erzeugt **nie** `cost_class = "actual"` — auch nicht bei gesetztem `usage.cost`.
3. Ein Test belegt: `cost_usd` ist `null`, nicht `0`, wenn die Kostenquelle unbekannt ist.
4. Ein Test belegt: der Artefaktsatz ist **vollständig** — ein Lauf ohne vollständigen Artefaktsatz ist als ungültig erkennbar (`docs/spec/mco-mvp-spec.md §10.13`, Stufe A).
5. Ein Test belegt: `wire/` enthält die **unveränderten** Request-Bytes — per sha256 gegen die im Harness berechnete Summe prüfbar.
6. Ein Test belegt: `prefix_hash` ist über `(tools, system, messages[0..n])` berechnet und **stabil** bei identischem Input.
7. Ein Test belegt: der Mock meldet Cache-Reads in **beiden** Sprachformen; ein Zähler, der nur eine Form liest, wäre null — der Test prüft beide.
8. Ein Test belegt: `manifest.json` enthält `run_id`, `timestamp`, `git_commit`, `config_hash`, `harness_version`, `mco_version`, `provider_mock_version`, `label` (`docs/research/05-cost-measurement.md §5.3`).
9. Ein Test belegt: `checksums.txt` und `env.json` existieren, und die Umgebungsangaben enthalten die Node-Version und die Plattform (`docs/spec/mco-mvp-spec.md §13`, NF-6).
10. Ein Test belegt: der Harness läuft **ohne** Provider-Kontakt und **ohne** Credentials.
11. Ein Test belegt: `base_prefix_hash`, `transform_boundary`, `result_prefix_hash`, `tokens_before`, `tokens_after` und `cache_observed` sind **je Request getrennt** im Artefakt enthalten — nicht zu einem Wert zusammengezogen (10.6, dritter Spiegelstrich).
12. Ein Test belegt: `base_prefix_hash` ist für A und B **identisch**, solange der Ausgangskontext identisch ist (10.6, erster Spiegelstrich).
13. Ein Test belegt: eine **unbeabsichtigte** Abweichung vor `transform_boundary` erzeugt `error_class = 1_invalid_run`; eine **beabsichtigte** Abweichung nach `transform_boundary` erzeugt **keinen** Fehler (10.6, fünfter Spiegelstrich).
14. Ein Test belegt: `cache_derivation = offline_estimate` erscheint **ausdrücklich gekennzeichnet** im Artefakt und ist nie als beobachtete Cache-Information ausgegeben (10.6, letzter Spiegelstrich).
15. Ein Test belegt: `Secret-Leak`, `nicht wiederherstellbares Original` und `fehlerhafter Round-Trip` erzeugen `error_class = 2_product_failure`, **nicht** `1_invalid_run` (10.7).
16. Ein Test belegt: ein sicherheitskritischer Fehler erzeugt `error_class = 3_security_critical` und markiert den Lauf als **abbruchauslösend** (10.7).

**Abhängige Pakete:** WP-01 (CLI-Rahmen), WP-02 (Policy), WP-05 (Kernaufruf), WP-09 (Mock-Harness-Muster — der Mock-Provider in WP-09 und der Benchmark-Mock sind **derselbe** Server, nicht zwei).

**Betroffene Module:** `mco-benchmarks`.

**Externe Freigaben:** **keine.** Der Mock ist per Konstruktion providerfrei; E3 (kostenpflichtige API-Aufrufe) ist hier **nicht** erforderlich und wird auch nicht angefordert.

**Geschätzte Testartefakte:** 1 Mock-Provider (gemeinsam mit WP-09); 1 Harness-Kern; 1 Artefaktsatz-Builder; 1 **Prefix-Tripel-Erfasser** (`base_prefix_hash`, `transform_boundary`, `result_prefix_hash`); 1 **Tokenpaar-Erfasser** (`tokens_before`/`tokens_after`); 1 **Cache-Beobachtungs-Erfasser** (`cache_observed`, `cache_derivation`); 1 **Fehlerklassifizierer** (`error_class` 1/2/3); 1 Selbsttest des Harness.

**Vertikale Achse:** *„Ein Entwickler startet einen Benchmark-Lauf; er bekommt ein Verzeichnis mit Requests, Wire-Bytes, Usage, Kosten-Klassifikation und Prüfsummen — und die Maschine hat in diesem Lauf keinen einzigen externen Host kontaktiert."*

---

### WP-13 — Task-Suite, A/B-Arme und Q-Gates

**Ziel:** Zwei **verschachtelte** Arme (A = Bypass, B = komprimiert) vergleichen den Tokenverbrauch unter fixierten Bedingungen und beweisen, dass die Qualität nicht gelitten hat.

**Umfang — getragen von der Entscheidung zu Issue #10** (`Issue #10, Kommentar 6775308491`: 10.1–10.5 = A, **10.6 und 10.7 = C mit eigener Festlegung**, 10.8/10.8a/10.8b/10.9 = A, X.1–X.7 = ja). Die Abschnitte zu 10.6, 10.7 und 10.8a sind wörtlich aus der Resolution übernommen und **nicht** mehr provisorisch:
- **Aufgabenset:** MCO-eigene, synthetische Task-Suite; **sechs** Fixture-Gruppen entsprechend den sechs Kompressoren plus Negativ-Fixtures; je Fixture Original / Werkzeug-Hinweis / Pass-Fail-Kriterium; eigene `task-suite-version` (MAJOR.MINOR.PATCH) **plus** `fixture_hash` im `manifest.json`; **jede** Fixture-Datei trägt eine Herkunftszeile, sonst blockiert der Lauf (`docs/planning/benchmark-proposal.md § Frage 1`; Entscheidung 10.1 = A).
- **Arme:** genau **zwei**, **paarweise verschachtelt**; A = Bypass (Hook `undefined`, persistiert **nichts**), B = komprimiert (Original **vorab** persistiert, dann komprimiert); identische `tools[]`, Prompts, Route, Session-/Cache-Bedingungen; ein dritter Lauf `baseline-no-mco` **nur** als C8-Assert (`docs/planning/benchmark-proposal.md § Frage 2`; Entscheidung 10.2 = A).
- **Zwei-Hafen-Prinzip:** Fixierungs-Hafen in `config.json`, Validierungs-Hafen in den Response-Feldern; Abweichung ⇒ Run ungültig (`docs/planning/benchmark-proposal.md § Frage 3`; Entscheidung 10.3 = A).
- **Q-Gates:** Q1 Protected-Content-Integrität (byteweise gegen den **persistierten** Inhalt), Q2 Round-Trip (L byteweise / R auflösbar / I verboten), Q3 Verhaltensäquivalenz je Fixture-Typ; Pass/Fail, kein Score; Zielerreichung nur bei **100 %** der Qualitäts-Hälfte (`docs/planning/benchmark-proposal.md § Frage 4`; Entscheidung 10.4 = A).
- **Statistik:** `n` Iterationen je Arm und Task, ein fixierter Seed plus `task_order_seed`; Aggregation: Median der Paardifferenzen pro Task → Summe der Mediane über Tasks; Prozentangabe **tokengewichtet**; **keine** Signifikanzprüfung, stattdessen Vorzeichenregel (kein Task mit positiver Median-Differenz) + 100-%-Qualität (`docs/planning/benchmark-proposal.md § Frage 5`; Entscheidung 10.5 = A).

**Prefix-Hash und Cache (Entscheidung 10.6 = C, Eigenfestlegung).** Wörtlich: Vergleich A/B anhand eines **identischen Ausgangskontexts** und eines **identischen, unveränderten Präfixes bis zum ersten Optimierungseingriff**. Nach einer **beabsichtigten** Kompression dürfen die **vollständigen** Prefix-Hashes voneinander **abweichen**. Getrennt zu protokollieren sind fünf Dinge: (i) Hash des **gemeinsamen Ausgangspräfixes**, (ii) **Transformationsgrenze**, (iii) **resultierende Prefix-Hashes**, (iv) **Tokenzahlen vor und nach Kompression**, (v) **tatsächlich beobachtbare Cache-Informationen**. **Unbeabsichtigte** Abweichungen im **geschützten** Präfix machen einen Lauf **ungültig**; beabsichtigte Veränderungen **nach** der Transformationsgrenze **nicht**. Cache-bereinigte Tokenmetriken dürfen **nur** ausgewiesen werden, wenn die Berechnung anhand der verfügbaren Daten **reproduzierbar** möglich ist; **Offline-Schätzungen** sind als solche zu kennzeichnen. Quelle: `Issue #10, Kommentar 6775308491`, Abschnitt „10.6 — Prefix-Hash und Cache (Eigenfestlegung)".

**Fehlerklassifikation und Gültigkeit (Entscheidung 10.7 = C, Eigenfestlegung).** Strikte Trennung in **drei** Klassen:

| Klasse | Definition | Wirkung |
|---|---|---|
| **1 — ungültiger Messlauf** | Fehlerhafte **Versuchsdurchführung** (Route-Drift, unbeabsichtigter Präfix-Bruch im geschützten Bereich, Fixture-Hash-Abweichung, unvollständige Artefakte) | Run wird aus der Arm-Statistik ausgeschlossen; die **20-%-Grenze** gilt **nur** hier |
| **2 — gültiger Messlauf, fehlgeschlagene Produktqualität** | **Secret-Leak**, **nicht wiederherstellbares Original**, **fehlerhafter Round-Trip** | **Produktfehler**, **kein** ungültiger Lauf; bleibt **vollständig** in der Qualitätsauswertung |
| **3 — sicherheitskritischer Fehler** | Sicherheitskritischer Fehler im Sinne der Resolution | **separate, strengere Abbruchregel**: **ein einziger** solcher Fehler ⇒ **sofortiger Abbruch** |

Quelle: `Issue #10, Kommentar 6775308491`, Abschnitt „10.7 — Fehler und Gültigkeit (Eigenfestlegung)". Die Klassen 1 und 2 dürfen **nicht** vermischt werden: ein Secret-Leak ist **kein** Grund, den Lauf zu verwerfen — er ist ein **Ergebnis** und muss in der Qualitätsauswertung sichtbar bleiben.

**H-15, Falsifikation und Zielpriorität (10.8 = A, 10.8a = A mit Präzisierung, 10.8b = A).** H-15 bleibt eine **überprüfbare Hypothese ohne Zahlenwert**; Tokenverbrauch wird **ausdrücklich als Tokenverbrauch** berichtet, nicht als Kosten. **F1 und F2** betreffen den **tatsächlichen finanziellen Vergleich**; **F3 und F4** betreffen die **kombinierten Produktziele aus Effizienz und Qualität**. Eine **fehlende Tokenreduktion** oder **unzureichende Qualität widerlegt nicht automatisch** eine isolierte mathematische Behauptung über API-Kosten — sie **verhindert** aber die Qualifikation des Ergebnisses als **erfolgreicher MCO-Benchmark**. **Fehlende Abrechnungsdaten sind kein negativer Befund, sondern fehlende Evidenz.** Quelle: `Issue #10, Kommentar 6775308491`, Abschnitt „Präzisierung zu 10.8a".

**Abnahmekriterien:**
1. Ein Test belegt: **jede** Fixture-Datei trägt eine maschinenlesbare Herkunftszeile; eine Datei ohne Herkunftszeile **blockiert** den Lauf (`docs/planning/benchmark-proposal.md § Frage 1`).
2. Ein Test belegt: `fixture_hash` ist der sha256 über die **sortierte** Liste der Fixture-Dateien und ihrer Bytes; eine Änderung an einer Fixture-Datei ändert den Hash.
3. Ein Test belegt: in Arm A ist der Store **leer**; in Arm B enthält er **genau ein** persistiertes Original (Konsistenz der Arme).
4. Ein Test belegt: der **Hash des gemeinsamen Ausgangspräfixes** ist für A und B **identisch** — vor dem ersten Optimierungseingriff (10.6 (i)).
5. Ein Test belegt: die **Transformationsgrenze** wird je Request aufgezeichnet — als Position/Byte-Offset der ersten Abweichung (10.6 (ii)).
6. Ein Test belegt: die **resultierenden Prefix-Hashes** werden je Request **getrennt** protokolliert und dürfen nach beabsichtigter Kompression **abweichen**, ohne den Lauf ungültig zu machen (10.6 (iii)).
7. Ein Test belegt: eine **unbeabsichtigte** Abweichung **im geschützten Präfix** (vor der Transformationsgrenze) macht den Lauf **ungültig**;
   eine **beabsichtigte** Veränderung **nach** der Transformationsgrenze **nicht** (10.6, fünfter Spiegelstrich).
8. Ein Test belegt: **Tokenzahlen vor und nach Kompression** werden je Request getrennt erfasst (10.6 (iv)).
9. Ein Test belegt: **tatsächlich beobachtbare Cache-Informationen** werden getrennt von Schätzungen protokolliert (10.6 (v)).
10. Ein Test belegt: eine **cache-bereinigte** Tokenmetrik wird **nur** ausgewiesen, wenn die Berechnung aus den verfügbaren Daten **reproduzierbar** ist; andernfalls erscheint sie **nicht** oder ist ausdrücklich als **Offline-Schätzung** gekennzeichnet (10.6, letzter Spiegelstrich).
11. Ein Test belegt: ein **Secret-Leak** wird der **Klasse 2** zugeordnet, **nicht** Klasse 1 — der Lauf bleibt in der Qualitätsauswertung (10.7).
12. Ein Test belegt: ein **nicht wiederherstellbares Original** wird der **Klasse 2** zugeordnet, **nicht** Klasse 1 (10.7).
13. Ein Test belegt: ein **fehlerhafter Round-Trip** wird der **Klasse 2** zugeordnet, **nicht** Klasse 1 (10.7).
14. Ein Test belegt: die **20-%-Grenze** zählt **ausschließlich** Klasse-1-Läufe; Klasse-2-Läufe erhöhen den Zähler **nicht**.
15. Ein Test belegt: **ein einziger** sicherheitskritischer Fehler (Klasse 3) löst den **sofortigen Abbruch** aus — unabhängig von jeder Prozentgrenze.
16. Ein Test belegt: `requested_model == resolved_model` und `fallback_index == 0` im gültigen Run; ein Run mit `fallback_index > 0` ist **Klasse 1**.
17. Ein Test belegt: ein Q-Gate-Fehler führt zu „Arm **unqualifiziert**", **nicht** zu „Run ungültig" (A′).
18. Ein Test belegt: bei > 20 % Klasse-1-Läufen wird der **Arm abgebrochen**.
19. Ein Test belegt: **F1/F2** und **F3/F4** werden **getrennt** ausgewertet; eine fehlende Tokenreduktion (F3) setzt die Falsifikation von F1/F2 **nicht** — sie verhindert nur die Qualifikation als erfolgreicher Benchmark.
20. Ein Test belegt: fehlende Abrechnungsdaten werden als **fehlende Evidenz** protokolliert, **nicht** als negativer Befund.
21. Ein Test belegt: die Ausgabe nennt **keine** Kosten-, Spar- oder Leistungsaussage; jede Meldung nennt ihren Belegtyp (`estimated` / `calculated` / `actual` / `unverifiable_flat_rate`) (`docs/spec/mco-mvp-spec.md §10.9`).
22. Ein Test belegt: die Rohsumme und die Cache-Trefferquote erscheinen im Output **getrennt** von der berichtsfähigen Metrik und sind als diagnostisch gekennzeichnet.
23. Ein Test belegt: die Aggregation folgt der Summe-der-Mediane-Regel mit tokengewichteter Prozentangabe und der Vorzeichenregel.

**Abhängige Pakete:** WP-06 (mindestens ein realer Compressor für Arm B), WP-08 (persistiertes Original im Store), WP-12 (Harness und Artefakte), WP-02 (Policy). **Eintrittsbedingung: erfüllt** — die Entscheidung zu Issue #10 liegt vor (`Issue #10, Kommentar 6775308491`), inklusive der Eigenfestlegungen zu 10.6 und 10.7.

**Betroffene Module:** `mco-benchmarks`.

**Externe Freigaben:** **keine** für den Offline-Betrieb. **E1** und **E3** wären für eine `actual`-Aussage nötig — sie sind **nicht erteilt** (`docs/planning/external-approvals.md`, Zeilen E1 und E3). Das Paket erzeugt deshalb **nie** eine `actual`-Aussage; das ist kein Mangel, sondern die Vorgabe (`docs/research/05-cost-measurement.md §7`).

**Geschätzte Testartefakte:** 1 Task-Suite mit sechs Gruppen plus Negativgruppe; 1 Suite-Manifest; 1 A/B-Arm-Runner; 3 Gate-Implementierungen (Q1–Q3); 1 Aggregator; 1 **Klassen-Auswerter** (Klasse 1 zählt zur 20-%-Grenze, Klasse 2 bleibt in der Qualitätsauswertung, Klasse 3 bricht sofort ab); 1 **F1/F2-vs-F3/F4-Trenner**; 1 Selbsttest des Auswerters.

**Vertikale Achse:** *„Zwei Läufe mit derselben Aufgabe, derselben Route und denselben Cache-Vorbedingungen — einer mit MCO im Bypass, einer komprimiert — ergeben eine Tokenzahl, ein Präfix-Tripel (Ausgangspräfix / Transformationsgrenze / resultierender Hash), eine Fehlerklasse je Lauf und drei Qualitätsgates."*

---
### WP-14 — Cross-Platform-Smoke, Release-Gate und Windows-Client-Matrix-Prozess

**Ziel:** Das Release-Gate prüft die fünf Bedingungen, und die manuelle Windows-Client-Matrix ist ein **prozessual verankertes** Artefakt mit Protokollformat, Rhythmus und Ort — auch wenn der Prüfer noch nicht benannt ist.

**Umfang:**
- Portabler Testblock läuft auf jedem Runner: Kompressor-Byte-Parität, Round-Trip/Idempotenz/Determinismus, Protected-Content-Invarianten, Fail-Safe, Admissibilität, Policy-Parsing, **Store-Contract gegen alle drei Backends**, Config-Auflösung, Adapter-Contract für OMP **und** Pi, Toolchain-Guard (`docs/planning/draft-05-laufzeit-storage-ci.md §7.5`).
- OS-spezifische Smoke-Tests: Pfad-Auflösung und OS-Default-Verzeichnisse (alle), Pfadlänge/MAX_PATH (Windows), Rename/EPERM-Retry (Windows), Case-Insensitivity-Kollision (Windows + macOS), SQLite-WAL-Pragma-Rückgabewert (alle), Single-Writer-/Busy-Timeout (alle), Store-Pfad nicht in einem Sync-Ordner (alle), Shutdown-Pfad bounded und idempotent (alle), glibc-Floor/`libatomic` (`ubuntu-22.04`), `~/Library`-Pfade (macOS), Line-Ending-Normalisierung (alle) (`docs/planning/draft-05-laufzeit-storage-ci.md §7.5`).
- **Release-Gate:** blockiert, wenn (1) eine der vier Pflichtzeilen fehlschlägt, (2) ein Byte-Paritäts-Gate fehlschlägt, (3) ein Protected-Content-Gate fehlschlägt, (4) ein Fail-Safe-Gate fehlschlägt oder (5) der Adapter-Contract-Test für OMP **oder** Pi fehlschlägt; Nightly-Zeilen blockieren **nicht** (`docs/planning/draft-05-laufzeit-storage-ci.md §7.6`).
- **Windows-Client-Matrix** nach Entscheidung 9.10 = B: Format (Protokolleintrag mit Datum, OS-Build, Node-Version, MCO-Commit, Ergebnis), Umfang (**sechs** Prüfschritte: Extension laden; Tool-Result komprimieren; Original wiederherstellen; Store schreiben; Bypass; Shutdown), Rhythmus (**vor jedem Release** und monatlich), Ort `docs/compliance/windows-client-matrix.md` — die Commit-Historie **ist** das Protokoll (`docs/spec/mco-mvp-spec.md §11.5`).
- Ehrliche Doku: „Windows 10/11 x64 ist supported; CI-Freigabe erfolgt auf Windows Server 2025 x64; Client-Verhalten unter Windows 10 und 11 ist durch eine manuelle Matrix abgedeckt." (`docs/spec/mco-mvp-spec.md §11.5`, Ebene M4).
- macOS-x64-Absicherung: gepinnte Node-Patch-Version, `macos-15-intel` in jedem PR, dokumentierte Abweichung vom Node-Experimental-Tier (`docs/planning/draft-05-laufzeit-storage-ci.md §7.4`).

**Abnahmekriterien:**
1. Ein Test belegt, dass **alle fünf** Gate-Bedingungen einzeln ein Release blockieren (fünf Negativtests, jeweils ein fehlgeschlagener Gate-Auslöser).
2. Ein Test belegt: eine Nightly-Zeile, die fehlschlägt, blockiert **kein** Release.
3. Ein Test belegt: die OS-spezifischen Smoke-Tests laufen auf ihrem jeweiligen Runner und **nicht** auf anderen (durch die Matrix-Bedingung, nicht durch einen Skript-Inhalt).
4. Der Matrix-Ort `docs/compliance/windows-client-matrix.md` existiert mit **leerem** Protokoll und dem **entschiedenen** Format, den **sechs** Schritten, dem **vor-jedem-Release**-Rhythmus und dem Ort selbst.
5. Ein Test belegt: der Store-Default-Pfad liegt **nicht** in einem Sync-Ordner.
6. Ein Test belegt: der Shutdown-Pfad ist **idempotent** und **begrenzt**.
7. Ein Test belegt: die Line-Ending-Normalisierung verhält sich auf Windows (CRLF) und Linux/macOS (LF) korrekt.
8. Die README-/Install-Doku enthält den wörtlichen Satz zu Windows-Support, CI-Server-Runner und manueller Matrix.
9. Der macOS-x64-Workflow nutzt eine **gepinnte** Node-Patch-Version, kein `latest`.

**Abhängige Pakete:** WP-01 (Matrix), WP-02 bis WP-11 (alle Gates brauchen ihre Bausteine).

**Betroffene Module:** alle fünf (CI betrifft alle).

**Externe Freigaben:** **E7** für die **Aussage** „Windows 10/11 unterstützt" — die Benennung des Prüfers und seines Stellvertreters ist offen (`docs/planning/external-approvals.md`, Zeile E7). **Wirkung bei fehlender Freigabe:** Das **Prozessartefakt** (Format, Umfang, Rhythmus, Ort) wird vollständig umgesetzt; **nur** die Namensnennung fehlt und **kein** Release darf „Windows 10/11 unterstützt" behaupten (`docs/spec/mco-mvp-spec.md §11.5`). **Keine** weitere Freigabe.

**Geschätzte Testartefakte:** 1 Smoke-Skript (portabel); 1 Smoke-Skript (Windows); 1 Smoke-Skript (macOS); 5 Gate-Negativtests; 1 Matrix-Dokument mit Protokollformat.

**Vertikale Achse:** *„Ein Release-Betreuer drückt auf Merge; das Gate lässt ihn durch, wenn alle vier Pflichtzeilen, alle Kompressor-Gates und beide Adapter-Contract-Tests grün sind — und der Windows-Client-Nachweis liegt als Protokoll im Repo, nicht als Behauptung im README."*

---

### WP-15 — Abnahme und Release-Vorbereitung: Compliance, Dokumentation, Publish-Pfad

**Ziel:** Das Release ist **auslieferbar**, ohne eine Freigabe zu behaupten, die nicht erteilt ist, und ohne eine Aussage zu treffen, die die Datenlage nicht trägt.

**Umfang:**
- Fremdquellen-Register `docs/licensing/THIRD-PARTY.md` (je Fremdquelle: Name, Upstream-URL, Lizenz, exakter Herkunftsnachweis (Commit/Tag), Übernahmeform `unchanged` | `adapted` | `clean-room`, betroffene Dateien/Fixture-Gruppen, Pflichten, Änderungsdatum) (`docs/spec/mco-mvp-spec.md §11.10`).
- `LICENSE-Headroom` **wortgleich und unverändert**, `LICENSE-APACHE-2.0.txt` **kanonisch** daneben, `NOTICE-Headroom`; die Abweichung bei `LICENSE:51` wird **nicht** stillschweigend korrigiert; die Marke „Headroom" wird nicht verwendet (Issue #9, Kommentar `6774257774`, Entscheidung 9.2).
- Lizenz-Positivliste für **alle** npm-Abhängigkeiten direkt **und** transitiv, geprüft gegen den **Lockfile-Graphen**; Copyleft (inkl. MPL-2.0) **verboten** (Entscheidung 9.1).
- CI-Gate: Fixture ohne Herkunftszeile blockiert den Lauf; Register und Kopfzeilen werden geprüft (Entscheidung 9.4).
- **Zweistufige Parität** als Release-Gate: eigene eingefrorene Referenz = hart; Headroom-Parität = informativ (Entscheidung 9.5) — der Snapshot `318e8e08…`/`v0.44.0` ist **einmal** gepinnt, kein automatisches Tracking (`docs/spec/mco-mvp-spec.md §14.2`).
- npm-Kanal: **GitHub Packages (privat)**, scoped `@mco/*`; `@mco/adapter-omp` wird **nicht** veröffentlicht (Entscheidung 9.6).
- Provenance: strukturell vorbereitet (OIDC-fähiger Publish-Pfad), **kein** Gate, **keine** „verifiziert"-Aussage ohne Attestierung (Entscheidung 9.7).
- Signing/Notarisierung: **kein** Release-Gate; die Doku sagt wörtlich: „MCO ist im MVP nicht signiert und nicht notarisiert. Auf macOS kann Gatekeeper beim ersten Start nachfragen; auf Windows kann SmartScreen warnen. Beides ist erwartetes Verhalten und kein Fehlerindikator." (`docs/spec/mco-mvp-spec.md §11.8`) — samt Auslösebedingungen.
- **Zulässige Formulierungen** in README, Install-Doku, Release-Notes: genau die drei positiven Formulierungen aus `docs/spec/mco-mvp-spec.md §10.9`; die 13 unzulässigen Formulierungen bleiben **wortgleich** ausgeschlossen (Issue #7, Kommentar `6774256010`, Bestätigung X.2).

**Abnahmekriterien:**
1. Ein Test belegt: `LICENSE-Headroom` ist **byteidentisch** mit dem Upstream-Snapshot; `LICENSE-APACHE-2.0.txt` entspricht dem kanonischen Apache-2.0-Text.
2. Ein Test belegt: **jede** übernommene Fixture-Datei trägt die Herkunftszeile; eine Datei ohne blockiert den Lauf.
3. Ein Test belegt: das Fremdquellen-Register listet **jede** Fremdquelle mit allen Pflichtfeldern.
4. Ein Test belegt: der Lizenz-Check über den Lockfile-Graphen lässt **keine** Copyleft-Lizenz zu.
5. Ein Test belegt: die **eigene eingefrorene Referenz** ist ein **hartes** Gate (ein absichtlicher Byte-Änderungs-Versuch schlägt fehl) — und die Headroom-Parität **nicht** (dieselbe Abweichung meldet, blockiert aber nicht).
6. Ein Test belegt: die README, die Install-Doku und die Release-Notes enthalten **keine** der 13 unzulässigen Formulierungen — maschinell gegen die Liste aus `docs/research/05-cost-measurement.md §7` geprüft.
7. Ein Test belegt: keine Meldung nennt eine Kostensenkung, eine Sparquote oder eine `actual`-Klasse ohne Beleg.
8. Ein Test belegt: der Publish-Pfad ist OIDC-fähig vorbereitet und enthält **keine** interne Token-Veröffentlichung — und **keine** Provenance-Aussage ohne Attestierung.
9. Ein Test belegt: die Doku enthält den wörtlichen Nicht-signiert-/Nicht-notarisiert-Satz und die drei Auslösebedingungen.
10. Ein Test belegt: `docs/compliance/windows-client-matrix.md` existiert **und** der Prüfer ist als **offen** markiert, solange E7 nicht erteilt ist.

**Abhängige Pakete:** WP-06 (Fixture-Herkunft), WP-13 (Paritäts-Gate), WP-14 (Release-Gate).

**Betroffene Module:** alle fünf (Publish-Pfad betrifft `mco-core`, `mco-config`, `mco-adapter-pi`, `mco-benchmarks`; `mco-adapter-omp` wird nicht veröffentlicht).

**Externe Freigaben:** **E6** (rechtliche Bestätigung der Lizenzinterpretation — blockiert die **Veröffentlichung**, nicht die Entscheidung) · **E8** (Verifikation des Rechts zur Nutzung des Scopes `@mco` — blockiert jede Veröffentlichung unter `@mco/*`) · **E7** (Benennung des Windows-Prüfers — blockiert die Release-Aussage) · **E4** (Signing-Budget — **nicht** finanziert; kein Gate) · **E1**/**E3** (jede `actual`-Aussage). Alle fünf sind **nicht erteilt** (`docs/planning/external-approvals.md`).

**Geschätzte Testartefakte:** 1 Lizenz-Check-Skript (Lockfile-Graph); 1 Provenienz-Gate; 1 Formulierungs-Check; 1 Release-Dokumentations-Review; 1 Publish-Pipeline-Konfiguration.

**Vertikale Achse:** *„Ein Benutzer installiert MCO, liest die Doku, und sie sagt genau das, was belegt ist — und genau das, was nicht belegt ist, sagt sie nicht."*

---

## 4. Reihenfolgebegründung

### 4.1 Die verfeinerte Sequenz

```
Welle 0   WP-01
Welle 1   WP-02  ·  WP-04  ·  WP-09        (parallel)
Welle 2   WP-03                            (nach WP-02; WP-04 liefert die Backends)
Welle 3   WP-05                            (nach WP-02, WP-03)
Welle 4   WP-06                            (nach WP-05)
Welle 5   WP-08  ·  WP-12                  (parallel; WP-08 nach WP-03+WP-05, WP-12 nach WP-05)
Welle 6   WP-07  ·  WP-10                  (parallel; WP-07 nach WP-06, WP-10 nach WP-08+WP-09)
Welle 7   WP-11                            (nach WP-10)
Welle 8   WP-13                            (nach WP-06, WP-08, WP-12; Vorgaben aus Issue #10, Kommentar 6775308491)
Welle 9   WP-14                            (nach allen)
Welle 10  WP-15                            (nach WP-13, WP-14)
```

### 4.2 Technischer Grund je Kante

| Übergang | Grund |
|---|---|
| WP-01 → alles | Das Workspace-Layout und der Test-Runner sind die einzige Grundlage, die jedes andere Paket braucht. |
| WP-02 → WP-03 | Der Store braucht die plattformkonforme Pfadauflösung; ohne sie wird die Pfadentscheidung in den Store hineinkopiert. |
| WP-02 ∥ WP-04 → WP-03 | Der Store-Seam (Interface + Redaktion) und die Backends sind **verschiedene** Verträge: das Interface ist stabil, die Backends sind austauschbar. Sie entstehen parallel und treffen sich in der Contract-Suite. |
| WP-03 → WP-05 | Die Orchestrierung „Write vor Komprimieren" braucht den Store-Seam als Aufrufer (`docs/spec/mco-mvp-spec.md §5.5`). |
| WP-05 → WP-06 | Ein Compressor ist erst über Registry und Dispatcher erreichbar; die Gates laufen gegen den Kern-Harness. |
| WP-06 → WP-07 | Die Protected-Content-Regeln werden in WP-06 an JSON/Log/Diff **erprobt**; die Auffangnetz-Kompressoren übernehmen die validierten Regeln. |
| WP-03+WP-05+WP-06 → WP-08 | Der Apply-Pfad ist eine Eigenschaft der Kombination; kein Teil prüft die Reihenfolge allein. |
| WP-08 → WP-10 | Das Restore-Werkzeug hat **genau einen** Lesepfad; der Adapter darf keinen zweiten erfinden (`docs/spec/mco-mvp-spec.md §7.3`). |
| WP-09 → WP-10 | Die Suite ist der **Abnahme** des Referenzadapters und das Release-Gate verlangt sie. |
| WP-10 → WP-11 | D3: OMP ist die Referenz, Pi folgt auf demselben Kern. |
| WP-05 → WP-12 | Der Harness ruft den Kern auf (Arm B) und liest die Policy. |
| WP-06+WP-08+WP-12 → WP-13 | Die Task-Suite braucht reale Compressoren, einen realen persistierten Original-Zustand und einen Harness, der Artefakte erzeugt. |
| alles → WP-14 | Der Release-Gate prüft alle fünf Bedingungen; ein Gate über unfertige Bausteine ist kein Gate. |
| WP-13+WP-14 → WP-15 | Der Publish-Pfad setzt die Paritäts-Referenz und den Release-Gate voraus. |

### 4.3 Parallelisierbare Pakete

| Parallelgruppe | Pakete | Warum unabhängig |
|---|---|---|
| **G1** | WP-02 ∥ WP-04 ∥ WP-09 | `mco-config` berührt keine andere Komponente; die Backends füllen ein in WP-03 definiertes Interface; die Contract-Suite braucht weder Kern noch Adapter, sondern nur den Mock-Agenten. **Grenze:** WP-04 braucht das in WP-03 definierte Interface — entweder wird WP-04 gegen die in der Spezifikation festgeschriebene Interface-Signatur (`docs/spec/mco-mvp-spec.md §5.7`) gebaut, oder WP-03 und WP-04 starten gemeinsam und werden in einem Review zusammengeführt. |
| **G2** | WP-08 ∥ WP-12 | Der Apply-Pfad (WP-08) ist Kernarbeit, der Harness (WP-12) ist Messinfrastruktur; beide brauchen WP-05, aber keine voneinander. |
| **G3** | WP-07 ∥ WP-10 | Der zweite Kompressor-Satz (WP-07) und der OMP-Adapter (WP-10) teilen keine Datei und keine Schnittstelle. |
| **G4** | WP-13 ∥ WP-11 | Die Task-Suite (WP-13) und der Pi-Adapter (WP-11) sind unabhängig; die Vorgaben aus Issue #10 (`6775308491`) liegen vor und binden WP-13 nur inhaltlich, nicht zeitlich. |

### 4.4 Was **nicht** parallelisiert werden kann

- **WP-05 → WP-06**: ohne Registry und Dispatcher gibt es keinen Weg, einen Compressor zu prüfen.
- **WP-06 → WP-07**: die Protected-Content-Regeln werden nicht zweimal erfunden.
- **WP-10 → WP-11**: der Pi-Adapter ist **auf demselben Kern** zu bauen, und der OMP-Adapter ist der Referenzvertrag; das ist D3, nicht nur Planung.
- **alles → WP-14**: der Release-Gate ist per Definition ein Gate über das Ganze.

---

## 5. Teststrategie je Paket

**Testebenen:** **Unit** (eine Funktion, isoliert) · **Contract** (Schnittstelle gegen eine feste Erwartung) · **Integration/E2E** (mehrere Bausteine, ein Nutzerziel) · **Cross-Platform-Smoke** (ein OS-spezifischer Codepfad) · **Benchmark** (Messung über einen Run).

**„Läuft offline"** bedeutet: ohne Provider-Kontakt, ohne Credentials, ohne Netzwerkzugriff nach außen, ohne Gateway.

| Paket | Ebene | Läuft offline | Braucht Provider | Braucht Freigabe |
|---|---|---|---|---|
| **WP-01** | Unit + Contract | **ja** | nein | keine (E5 betrifft nur die TypeScript-Installation, nicht den Test-Runner) |
| **WP-02** | Unit | **ja** | nein | keine |
| **WP-03** | Unit + Contract | **ja** | nein | keine |
| **WP-04** | Contract (dreifach parametrisiert) | **ja** | nein | **E5** nur für den `better-sqlite3`-Zweig; das Paket läuft ohne |
| **WP-05** | Unit + Integration | **ja** | nein | keine |
| **WP-06** | Contract (Byte-Parität) + Unit | **ja** | nein | keine |
| **WP-07** | Contract + Admissibilitätsbericht | **ja** | nein | keine |
| **WP-08** | **E2E** | **ja** | nein | keine |
| **WP-09** | **Contract** gegen den echten Agenten + Mock | **ja** — belegt: `36 passed, 0 failed`, ohne Provider und ohne Credentials (`docs/research/06-agent-hook-contracts.md §5.2`) | nein | keine |
| **WP-10** | Contract (C1–C11) + Unit | **ja** | nein | **E5** nur für das **Bündeln**; Quelle und Tests sind ohne E5 baubar |
| **WP-11** | Contract (C1–C11) + Unit | **ja** | nein | keine (Publish: **E8**, **E6** → WP-15) |
| **WP-12** | Unit + Integration | **ja** — der Mock ist per Konstruktion providerfrei | nein | keine |
| **WP-13** | **Benchmark** (End-to-End-Run) | **ja** | nein | keine für den Offline-Betrieb; **E1**/**E3** wären für `actual` nötig — **nicht erteilt**, also **keine** `actual`-Aussage |
| **WP-14** | Cross-Platform-Smoke + Gate-Negativtests | **ja** | nein | **E7** nur für die Release-**Aussage**; das Prozessartefakt ist ohne E7 umsetzbar |
| **WP-15** | Contract (Lizenz, Formulierung, Parität) | **ja** | nein | **E6**, **E8** (Veröffentlichung), **E4** (nicht finanziert), **E7** (Release-Aussage) |

**Zusätzlich zu beachten:**

- **Live-Evidenz ist bewusst zurückgestellt und kein Bestandteil der MVP-Abnahme.** L1–L8 werden nicht gemessen; das Ticket #11 ist mit der Resolution „Live-Evidenz bewusst zurückgestellt" geschlossen (`Issue #11, Kommentar 6775317007`). Ein Live-Lauf ist ein **nachgelagerter, freigabepflichtiger Erhebungsschritt** (E1/E3), dessen Prozedur in `docs/planning/live-test-checklist.md` vorbereitet vorliegt. **Kein Paket dieses Plans darf eine Live-Aussage erzeugen.**
- **Der Anthropic-Wire bleibt ungetestet.** Die Prototyp-Suite spricht nur OpenAI-Chat-Completions; `tool_result`-Blöcke, `cache_control` und `thinking`-Signaturen sind ungetestet (`docs/research/06-agent-hook-contracts.md §6`, Zeile U1). Das ist eine **dokumentierte Lücke**, kein Testziel des MVP.
- **Bun-Kompatibilität bleibt offline ungetestbar.** Bun ist auf dem Messhost nicht separat testbar, weil es nur in `omp.exe` eingebettet ist (`docs/planning/draft-05-laufzeit-storage-ci.md §9.3`). Der OMP-Adapter-Test prüft sie implizit; eine Node-22-Zeile dient als Proxy (`docs/spec/mco-mvp-spec.md §11.3`).

---
## 6. Nicht im MVP

Jeder Punkt ist **entschieden** ausgeschlossen. Er darf in keinem Ticket wieder auftauchen.

| Nicht im MVP | Grund | Quelle |
|---|---|---|
| **HTTP-Proxy** | „Ein HTTP-Proxy ist Zukunftsthema und außerhalb des MVP." | Issue #2, Kommentar `6771226771` (D2); `docs/spec/mco-mvp-spec.md §1.4` |
| **Routing und Provider-Fallback in MCO** | „MCO betreibt kein Routing und keinen Provider-Fallback." Der Effort-Router bleibt in der konfigurierten Route. | Issue #2, Kommentar `6771226771` (D1); `docs/spec/mco-mvp-spec.md §2.2` |
| **Aktive Mutation der gesamten Historie über den `context`-Hook** | Der `context`-Hook bleibt Analyse/Messung; eine Mutation darüber wäre flüchtig. | Issue #2, Kommentar `6771226771` (D2); `docs/spec/mco-mvp-spec.md §7.2` |
| **Semantische / modellbasierte Kompression (ML)** | Doppelt belegt: nicht-kommerzielle Trainingsquellen (4,78 % des Korpus) und fehlende macOS-x64-Wheels für `torch`/`onnxruntime`. | `docs/planning/draft-03-kompressionskern.md §3.4`; Issue #3, Kommentar `6772053398` |
| **Kompress-Modellgewichte** | „Nein — nicht herunterladen, nicht laden, auch nicht zur Offline-Evaluation." | Issue #9, Kommentar `6774257774`, Entscheidung 9.3 |
| **AST-Code-Kompression, HTML-Extraktion, Relevance-Split, Cross-Turn-Dedup, Read-Lifecycle, Live-Zone-/Frozen-Prefix-Berechnung** | Nicht im Kompressor-Set des MVP. | Issue #3, Kommentar `6772053398`; `docs/planning/draft-03-kompressionskern.md §5.2` |
| **Rust-/Node-API-Bindung an Headroom, Python-Sidecar** | Route (b) entschieden; R3 ausgeschlossen. Die Rückkehrbedingungen R1–R5 sind nicht erfüllt (B5 ist der eigentliche Blocker). | Issue #3, Kommentar `6772053398`; `docs/planning/draft-03-kompressionskern.md §4` |
| **Eigener langlebiger MCO-Prozess** | `mco-benchmarks` ist die einzige CLI; der eigene Prozess kommt erst, wenn Kompression „außerhalb" des Agentenprozesses gebraucht wird. | `docs/planning/draft-05-laufzeit-storage-ci.md §6.5`; `docs/spec/mco-mvp-spec.md §1.4` |
| **Signing und Notarisation als Release-Gate** | Im MVP nicht finanziert; Auslösebedingungen sind dokumentiert. | Issue #9, Kommentar `6774257774`, Entscheidung 9.8; `docs/spec/mco-mvp-spec.md §11.8` |
| **Live-Messlauf gegen ein Gateway** | E3 nicht erteilt; ohne Freigabe entsteht **keine** Live-Aussage. | `docs/planning/external-approvals.md`, Zeile E3; `docs/research/07-pi-lauffaehigkeit.md §4` |
| **`actual`-Kostenaussage / Verifikation von H-15** | E1 und E3 nicht erteilt; die Kostenquelle fehlt strukturell. | `docs/planning/external-approvals.md`, Zeilen E1 und E3; `docs/spec/mco-mvp-spec.md §10.10` |
| **Jede Sparquote, jeder Benchmark-Performancewert in der Dokumentation** | Performance ist **Bericht, kein Gate**; die unzulässige Formulierungsliste bleibt wortgleich in Kraft. | `docs/planning/draft-03-kompressionskern.md §10.3`; `docs/research/05-cost-measurement.md §7` |
| **Veröffentlichung unter `@mco/*`** | E8 (Scope-Recht) und E6 (Legal) nicht erteilt. | `docs/planning/external-approvals.md`, Zeilen E6 und E8 |
| **Release-Aussage „Windows 10/11 unterstützt"** | E7 nicht erteilt. | `docs/planning/external-approvals.md`, Zeile E7; `docs/spec/mco-mvp-spec.md §11.5` |
| **Selbstgehosteter Windows-Client-Runner** | Phase 2, braucht eigene Hardware und Wartung. | `docs/planning/draft-05-laufzeit-storage-ci.md §7.3`, Ebene M3 |
| **Linux ARM64 und Windows ARM64 als erklärte Ziele** | ARM64 später; die Zeilen laufen nightly mit `continue-on-error`. | Issue #2, Kommentar `6771226771` (D3); `docs/spec/mco-mvp-spec.md §11.2` |
| **Anthropic-Wire-Abdeckung (`/v1/messages`, `cache_control`, `thinking`)** | Die Prototyp-Suite spricht nur OpenAI-Chat-Completions; die Lücke ist dokumentiert. | `docs/research/06-agent-hook-contracts.md §6`, Zeile U1 |
| **Bun als separat testbare Runtime** | Bun ist auf diesem Host nicht separat testbar. | `docs/planning/draft-05-laufzeit-storage-ci.md §9.3` |
| **Ein eigener MCO-Prozess für den Store-Zugriff aus der Shell** | Der Store wird nur im Apply-Modus innerhalb der Agent-Extension genutzt. | `docs/spec/mco-mvp-spec.md §8.1` |

---

## 7. Offene Punkte für die Ticket-Erstellung

Diese Punkte brauchen **eine menschliche Antwort**, bevor `/to-tickets` läuft. Sie sind nach Dringlichkeit geordnet. **O1 ist erledigt** — Issue #10 ist entschieden (`Issue #10, Kommentar 6775308491`); die Nummerierung bleibt erhalten, damit Querverweise stabil bleiben.

### 7.1 Entscheidungen, die ein Ticket blockieren würden

| # | Punkt | Betroffenes Paket | Warum ein Mensch nötig ist |
|---|---|---|---|
| ~~**O1**~~ | ~~Die menschliche Entscheidung zu Issue #10 ist offen.~~ **Erledigt:** Issue #10 ist entschieden (`Issue #10, Kommentar 6775308491`) — 10.1–10.5 = A, **10.6 und 10.7 = C mit eigener Festlegung**, 10.8/10.8a/10.8b/10.9 = A, X.1–X.7 = ja. WP-13 ist **nicht** mehr gesperrt. | — | Kein Handlungsbedarf. |
| **O2** | **Die Redigierungs-Heuristik im Detail ist nicht entschieden** (exakte Musterliste, Grenzwerte, verschachtelte Formate, umbruch-obfuskierte Secrets). Die in `docs/spec/mco-mvp-spec.md §6.6` genannte Liste ist die **Mindestmenge**. | WP-03, WP-08, WP-13 | Die vollständige Heuristik braucht eine eigene Spezifikation und eigene Test-Fixtures (`docs/planning/frontier-proposals.md § Nicht entschieden (#8)`). **Entweder** wird die Heuristik als eigenes Paket ausgewiesen, **oder** WP-03 wird auf die Mindestmenge begrenzt und die Erweiterung verschoben. Beides ist eine menschliche Wahl. Diese Lücke ist **unabhängig** von #10 und bleibt offen. |
| **O3** | **Store pro Agent oder pro Benutzer?** Ob OMP und Pi **denselben** Store teilen oder je einen führen, ist nicht entschieden; es berührt, ob eine ID im einen Agenten im anderen auflösbar ist. | WP-03, WP-08, WP-13 | Bewirkt die Reproduzierbarkeit des Benchmark-Protokolls (`docs/planning/frontier-proposals.md § Nicht entschieden (#8)`). **Für WP-13 ist das entscheidungsrelevant**, weil die Arm-Statistik sonst Store-Zustand über Agentengrenzen hinweg vermischt. |
| **O4** | **Form und Ort der Berichterstattung** (Analyse-Ausgabe, Telemetrieformat, Berichtsartefakte) ist laut Spezifikation ausdrücklich **offen** (`docs/spec/mco-mvp-spec.md §3.1`). | WP-12, WP-13 | Ohne Festlegung bleibt offen, ob der Benchmark-Output ein Teil des Artefaktsatzes oder ein eigener Strom ist. |

### 7.2 Scoping-Entscheidungen, die `/to-tickets` braucht

| # | Punkt | Empfehlung dieses Plans |
|---|---|---|
| **O5** | **Ist WP-06 (drei Kompressoren) ein Ticket oder drei?** Drei Tickets sind reviewbarer; ein Ticket ist kleiner im Verwaltungsaufwand. | **Drei Tickets** — die Kompressoren haben unterschiedliche Protected-Content-Regeln und unterschiedliche Reduktionsrisiken. Die gemeinsamen Teile liegen in WP-05. |
| **O6** | **Ist WP-04 (drei Backends) ein Ticket oder drei?** | **Ein Ticket** mit dem Interface-Contract als erste Teilaufgabe — aber **zwei Ticketing-Einheiten**: der dateibasierte Notfallpfad (freigabefrei) und `node:sqlite` (freigabefrei) gegen `better-sqlite3` (E5). Sonst blockiert E5 den Notfallpfad. |
| **O7** | **Wie werden die `better-sqlite3`-Zweige behandelt?** Als eigenes, E5-abhängiges Ticket oder als optionaler Bestandteil von WP-04? | **Eigenes Ticket**, klar als E5-abhängig markiert, damit der Store ohne E5 vollständig bleibt. |
| **O8** | **Wird WP-09 (Contract-Suite) als ein Ticket geführt oder je Agent eines?** | **Ein Ticket** für die Suite plus **je Adapter ein Ticket** für die Adapter-Implementierung. Die Suite ist der gemeinsame Vertrag; die Adapter sind die beiden Implementierungen. |
| **O9** | **Wie werden C10 und C11 eingeordnet?** | **Im WP-09-Ticket**, mit einem eigenen Akzeptanzpunkt — sie sind in der Spezifikation bereits als Verweis auf die Frontier-Proposals eingeführt, aber noch nicht als Zeilen in der C1–C9-Tabelle (`docs/spec/spec-audit.md §5`, Befund P2). |
| **O10** | **Gehört die Windows-Client-Matrix (Format/Umfang/Rhythmus/Ort) in WP-14 oder in WP-15?** | **WP-14** — es ist ein Prozessartefakt, das zusammen mit dem Release-Gate entsteht. **Nur die Namensnennung** (E7) ist Sache von WP-15. |
| **O11** | **Wer priorisiert die parallelen Zweige?** Die vier Parallelgruppen G1–G4 erlauben bis zu drei Pakete gleichzeitig. | **Menschliche Festlegung nötig** — das Planungsdokument kann Reihenfolge vorschlagen, aber keine Kapazität zuweisen. Empfehlung: G1 mit Priorität auf WP-09 (die Suite ist der Abnahmehebel für beide Adapter). |

### 7.3 Naming und Struktur

| # | Punkt | Empfehlung dieses Plans |
|---|---|---|
| **O12** | **Paketnamen auf npm.** D6 nennt die Modulnamen `mco-core` etc.; auf npm sollen sie scoped `@mco/*` sein (`@mco/core`, `@mco/adapter-pi`, `@mco/benchmarks`, `@mco/config`), weil die unscoped-Namen sehr wahrscheinlich vergeben sind. Die **Verfügbarkeit ist ungeprüft** (E8). | `@mco/*` beibehalten; `@mco/adapter-omp` **nicht** veröffentlichen. Verfügbarkeitsprüfung bleibt E8. |
| **O13** | **Verzeichnisnamen der Pakete:** `packages/mco-core` (Monorepo-Layout) vs. `packages/core` (npm-Scope). | `packages/mco-core` — die D6-Modulnamen bleiben im Repo sichtbar; der npm-Scope ist eine Publikationsfrage. |
| **O14** | **Wo liegen die Bench-Fixtures?** `fixtures/` (Entwurf 03 §10.2) vs. `packages/mco-benchmarks/tasks/<suite-version>/` (Benchmark-Vorschlag Frage 1). | **Zwei Mengen, zwei Orte:** Kompressor-Byte-Paritäts-Fixtures in `fixtures/` (Referenz-Gate), Benchmark-Task-Suite in `packages/mco-benchmarks/tasks/` (mit `task-suite-version`). Sie haben **verschiedene Lebenszyklen**: die erste ist versioniert mit dem Code, die zweite mit MAJOR/MINOR/PATCH-Regeln. |
| **O15** | **Issue-Nummerierung:** Werden die Pakete als Sub-Issues von #1 erzeugt oder als Sub-Issues eines neuen „MVP-Umsetzung"-Tickets? | **Neues Parent-Ticket** für die Umsetzung, mit Sub-Issues je Paket; #1 bleibt die Entscheidungslandkarte. Die Landkarte soll nicht zur Aufgabenliste werden. |

### 7.4 Punkte, die im Ticket-Text **explizit** stehen müssen

| # | Punkt | Warum |
|---|---|---|
| **O16** | **Kein Ticket darf eine Kosten-, Spar- oder Leistungsaussage erzeugen.** Jede Meldung nennt ihren Belegtyp. | `docs/research/05-cost-measurement.md §7`; Issue #7, Kommentar `6774256010`, Bestätigung X.2. |
| **O17** | **Kein Ticket darf eine Live-Aussage erzeugen.** | E3 nicht erteilt; `docs/research/07-pi-lauffaehigkeit.md §4`. |
| **O18** | **Kein Ticket darf die drei unzulässigen Formulierungen aufweichen.** | Issue #7, Kommentar `6774256010`, Bestätigung X.2. |
| **O19** | **Die vier Präzisionsbefunde P1–P4 der Nachprüfung gehören in die Umsetzungstickets** (englische Bezeichner für L1–L4; C10/C11 in die Suite; verschärfte C5-Fassung; Herkunftsvermerk der 20-%-Schwelle). | `docs/spec/spec-audit.md §5`. |

---

## 8. ADRs aus den Entscheidungen

Die Map führt den Fog-Eintrag **„ADR-Umfang und Nummernfolge"** und schließt ihn zugunsten dieses Plans (`Issue #1`, Body, Abschnitt „Not yet specified"). Dieses Kapitel beantwortet ihn: **welche** der getroffenen Entscheidungen je ein ADR in `docs/adr/` verdienen, welche **nicht**, und in welcher **Nummernfolge** sie entstehen.

**Dieses Kapitel legt nur Auswahl und Benennung fest.** Es legt **keine** ADR-Dateien an: das Anlegen ist ein Umsetzungsschritt und verlangt einen Commit, der nicht freigegeben ist.

### 8.1 Prüfkriterien

Eine Entscheidung verdient ein ADR nur, wenn **alle drei** Kriterien erfüllt sind:

| # | Kriterium | Prüffrage |
|---|---|---|
| **K-A** | **Schwer umkehrbar** | Würde eine Rücknahme spätere Arbeit an mehreren Modulen brechen, Datenmigration verlangen oder veröffentlichte Artefakte ungültig machen? |
| **K-B** | **Ohne Kontext überraschend** | Würde eine fachkundige Person die Entscheidung ohne den Kontext der Abwägung anders oder gar nicht treffen? |
| **K-C** | **Ergebnis eines echten Trade-offs** | Gab es eine ernsthaft erwogene, dokumentierte Alternative, die aus einem benennbaren Grund verworfen wurde? |

**Nicht** ADR-würdig ist eine Entscheidung, die (a) leicht umkehrbar ist, (b) offensichtlich ist oder (c) keine verworfene Alternative hat. Für diese gilt: der Resolution-Kommentar im Tracker **ist** der Beleg; ein ADR würde ihn nur wiederholen.

### 8.2 Auswahl — Entscheidungen mit ADR

| Nr. | ADR-Thema | Tragender Resolution-Kommentar | K-A | K-B | K-C | Begründung der Auswahl |
|---|---|---|---|---|---|---|
| **1** | **Eigenständiger TypeScript-Kern statt Rust-/Node-API-Bindung oder Python-Sidecar** | `Issue #3, Kommentar 6772053398` (mit D6, `Issue #2, Kommentar 6771226771`) | ✅ | ✅ | ✅ | Schwer umkehrbar (Sprachwahl, Build-Kette, Plattformliste); überraschend (das Referenzprojekt ist Rust); echter Trade-off (Route R1/R2/R3, Rückkehrbedingungen R1–R5). |
| **2** | **OriginalStore backend-neutral mit dateibasiertem Notfallpfad** | `Issue #5, Kommentar 6772055601`; `Issue #8, Kommentar 6774256682` | ✅ | ✅ | ✅ | Schwer umkehrbar (Persistenzformat, Migrationspfad); überraschend (SQLite wäre der naheliegende Griff); echter Trade-off (Bun-`node:sqlite` nicht belegt → Notfallpfad statt Annahme). |
| **3** | **Secrets werden vor der Persistenz redigiert — irreversibel, Restore liefert redigiert** | `Issue #8, Kommentar 6774256682` | ✅ | ✅ | ✅ | Schwer umkehrbar (einmal gelöschte Werte sind weg); überraschend („Store ist die einzige Wahrheit" klingt nach vollständiger Wiederherstellung); echter Trade-off (Reversibilität vs. Geheimnisschutz). |
| **4** | **Dreistufige Fehlerklassifikation mit getrennter Abbruchregel** | `Issue #10, Kommentar 6775308491` | ✅ | ✅ | ✅ | Schwer umkehrbar (verändert jede Benchmark-Auswertung); überraschend (ein Secret-Leak ist **kein** ungültiger Lauf, sondern ein Produktfehler); echter Trade-off (Verwerfen vs. Auswerten). |
| **5** | **Prefix-Hash als Gültigkeitsbedingung bis zur Transformationsgrenze, nicht als Kovariate** | `Issue #10, Kommentar 6775308491` | ✅ | ✅ | ✅ | Schwer umkehrbar (definiert, welche Läufe überhaupt zählen); überraschend (naheliegend wäre „Cache herausrechnen"); echter Trade-off (Kovariate vs. Gültigkeitsfilter). |
| **6** | **Zweistufige Parität: eigene eingefrorene Referenz hart, Headroom-Parität informativ** | `Issue #9, Kommentar 6774257774` | ✅ | ✅ | ✅ | Schwer umkehrbar (definiert das Release-Gate); überraschend (die Referenz ist nicht das Vorbild); echter Trade-off (Upstream als Maßstab vs. eigener eingefrorener Stand). |
| **7** | **Kein HTTP-Proxy, keine Routing-/Fallback-Logik in MCO; Bypass verändert die Route nie** | `Issue #2, Kommentar 6771226771` | ✅ | ✅ | ✅ | Schwer umkehrbar (Produktgrenze); überraschend (ein Proxy wäre der bequemere Integrationspunkt); echter Trade-off (Proxy vs. native Extension). |
| **8** | **Analyse-Modus persistiert nichts; der Store entsteht erst im Apply-Modus** | `Issue #8, Kommentar 6774256682`; `Issue #2, Kommentar 6771226771` | ✅ | ✅ | ✅ | Schwer umkehrbar (Datenschutz-Zusage an den Betreiber); überraschend (Messen ohne Persistenz klingt nach fehlender Evidenz); echter Trade-off (Messbarkeit vs. Datenminimierung). |
| **9** | **Kompressor-Set auf sechs festgelegt; ohne nachweisbare Reduktion keine Aufnahme** | `Issue #3, Kommentar 6772053398` | ✅ | ✅ | ✅ | Schwer umkehrbar (MVP-Umfang); überraschend (Search wird trotz vorhandenem Compressor voraussichtlich **nicht** aufgenommen); echter Trade-off (Vollständigkeit vs. belegter Nutzen). |
| **10** | **Einheitliche Plattformmatrix ohne WSL/Docker/VM, macOS x64 release-blockierend trotz Node-Experimental-Tier** | `Issue #2, Kommentar 6771226771`; `Issue #5, Kommentar 6772055601` | ✅ | ✅ | ✅ | Schwer umkehrbar (CI-Kosten, Zielmatrix); überraschend (MCO hebt eine Upstream-Einstufung bewusst auf); echter Trade-off (Reichweite vs. Wartbarkeit). |
| **11** | **Live-Evidenz bewusst zurückgestellt; H-15 bleibt unverifizierte Hypothese** | `Issue #11, Kommentar 6775317007`; `Issue #7, Kommentar 6774256010` | ✅ | ✅ | ✅ | Schwer umkehrbar (definiert, was der MVP behaupten darf); überraschend (ein MVP ohne Wirksamkeitsnachweis); echter Trade-off (Beleg vs. Auslieferbarkeit). |

**Verhältnis zu den kanonischen D1–D6:** Sie sind **eine** Entscheidung mit sechs Teilen und werden **nicht** in sechs ADRs zerlegt. ADR 7 (Produktgrenze) und ADR 10 (Plattformmatrix) tragen die Teile D1/D2 bzw. D3; D6 ist der Träger von ADR 1. Damit ist jede der kanonischen Festlegungen genau einem ADR zugeordnet, ohne sie zu duplizieren.

### 8.3 Auswahl — Entscheidungen ohne ADR

| Entscheidung | Tragender Kommentar | Warum **kein** ADR |
|---|---|---|
| **Headroom als gepinnter Referenz-Snapshot, kein Upstream-Tracking** | `Issue #3, Kommentar 6772053398` | Leicht umkehrbar (ein Pin ist eine Zeile); der Grund steht im Resolution-Kommentar. **Anmerkung:** inhaltlich benachbart zu ADR 6; wer ADR 6 schreibt, nennt den Pin dort. |
| **Kompressor-Reihenfolge 1–6** | `Issue #3, Kommentar 6772053398` | Leicht umkehrbar (Reihenfolge ist Konfiguration); die Alternativen sind nicht ernsthaft umstritten. ADR 9 trägt die **Auswahl**, nicht die Sortierung. |
| **ESM für Kern/Config/Benchmarks, Dual-Publish nur für Adapter** | `Issue #5, Kommentar 6772055601` | Leicht umkehrbar; folgt mechanisch aus den beiden Hosts. |
| **Node ≥ 22 Floor / 24 LTS Referenz / 26 LTS Testziel, kein `engines`-Pin** | `Issue #5, Kommentar 6772055601` | Leicht umkehrbar (Bereichsangaben); die Begründung ist im Kommentar vollständig und kurz. |
| **JSONC als Konfigurationsformat, selbst geparst** | `Issue #5, Kommentar 6772055601` | Leicht umkehrbar; offensichtlich im Kontext „null Runtime-Dependencies". |
| **Kostenklassen `actual`/`calculated`/`estimated`/`unverifiable_flat_rate` und Aggregationsregel** | `Issue #4, Kommentar 6772054599`; `Issue #7, Kommentar 6774256010` | **Grenzfall.** Die Regel ist präzise und vollständig im Kommentar; sie ist zudem bereits als Spezifikationsabschnitt normativ. Ein ADR würde sie nur abschreiben. **Wenn** später eine zweite Kostenquelle hinzukommt, wird daraus ein ADR-Kandidat. |
| **Tokenverbrauch als primäre Metrik, Latenz sekundär, Cache-Trefferquote keine Metrik** | `Issue #7, Kommentar 6774256010` | Leicht umkehrbar (Metrikwahl), und der Trade-off ist im Kommentar erschöpfend dokumentiert. |
| **Lizenz-Positivliste und `LICENSE`-Doppelstrategie** | `Issue #9, Kommentar 6774257774` | **Grenzfall.** Rechtlich relevant, aber als Liste mechanisch prüfbar und ohne verworfene Alternative mit Gewicht. Die Legal-Bestätigung (E6) ist der eigentliche Vorgang, nicht die Architekturentscheidung. |
| **npm-Kanal GitHub Packages privat, Scope `@mco/*`, Adapter-OMP nicht veröffentlicht** | `Issue #9, Kommentar 6774257774` | Leicht umkehrbar (ein Registry-Wechsel); hängt an E8. |
| **Signing/Notarisation kein MVP-Gate** | `Issue #9, Kommentar 6774257774` | Leicht umkehrbar, budgetgetrieben; die Auslösebedingungen stehen im Kommentar. |
| **`esbuild` als Bundler** | `Issue #9, Kommentar 6774257774` | Leicht umkehrbar; drei Kandidaten, keiner mit Architekturfolge. |
| **Manuelle Windows-Client-Matrix statt selbstgehostetem Runner** | `Issue #9, Kommentar 6774257774` | Leicht umkehrbar (Phase 2 ist benannt); organisatorisch, nicht architektonisch. |
| **Route-Pinning und 20-%-Schwelle** | `Issue #7, Kommentar 6774256010` | Präzise Regel ohne schwerwiegende verworfene Alternative; durch ADR 5 (Gültigkeitslogik) mitgetragen. |
| **Mock bindet nur `127.0.0.1`, verweigert Upstream, erzeugt nie `actual`** | `Issue #4, Kommentar 6772054599`; `Issue #10, Kommentar 6775308491` | Sicherheitsregel, keine Abwägung — sie ist nicht verhandelbar und braucht keine ADR-Begründung. |

### 8.4 Nummernfolge und Dateinamen

**Format:** `docs/adr/NNNN-kurzer-slug.md`, vierstellig, fortlaufend, **ohne** Lücken und **ohne** Wiederverwendung einer Nummer. Eine abgelöste ADR wird **nicht** gelöscht und **nicht** umnummeriert; sie bekommt den Status `superseded by NNNN`.

**Reihenfolge: nach Umkehrbarkeit, nicht nach Chronologie.** Die am schwersten umkehrbare Entscheidung steht vorn; das macht die Nummernfolge selbst zu einer Aussage über Verbindlichkeit.

| Nr. | Datei |
|---|---|
| `0001` | `docs/adr/0001-eigenstaendiger-typescript-kern.md` |
| `0002` | `docs/adr/0002-produktgrenze-kein-proxy-kein-routing.md` |
| `0003` | `docs/adr/0003-originalstore-backend-neutral.md` |
| `0004` | `docs/adr/0004-secret-redaktion-vor-persistenz.md` |
| `0005` | `docs/adr/0005-analyse-modus-ohne-persistenz.md` |
| `0006` | `docs/adr/0006-plattformmatrix-ohne-wsl-docker-vm.md` |
| `0007` | `docs/adr/0007-fehlertaxonomie-benchmark.md` |
| `0008` | `docs/adr/0008-prefix-hash-als-gueltigkeitsbedingung.md` |
| `0009` | `docs/adr/0009-kompressor-set-und-admissibilitaet.md` |
| `0010` | `docs/adr/0010-paritaet-zweistufig.md` |
| `0011` | `docs/adr/0011-live-evidenz-zurueckgestellt.md` |

**Begründung der Reihenfolge (Kurzform):** `0001` legt die Sprache und damit die gesamte Build- und Plattformkette fest; `0002` schneidet die Produktgrenze und ist ohne sie nicht rückholbar; `0003` und `0004` definieren das Persistenzmodell und die Geheimniszusage; `0005` die Datenminimierung; `0006` die Auslieferungsziele; `0007` und `0008` die Messgültigkeit; `0009` den MVP-Umfang; `0010` das Abnahmekriterium; `0011` den Aussageumfang des MVP. Jede spätere Nummer setzt die früheren voraus oder wird von ihnen begrenzt.

**Pflichtinhalt je ADR** (Mindestform, damit die Datei nicht zum Ersatz für den Resolution-Kommentar wird): Status · Kontext (zwei bis vier Sätze) · Entscheidung (ein Satz, normativ) · Verworfene Alternativen mit Grund · Konsequenzen (positiv und negativ) · **Beleg** (Permalink auf den tragenden Resolution-Kommentar). Ein ADR **ohne** Beleg-Permalink ist unvollständig.

**Nicht Teil dieses Pakets:** das Anlegen der Dateien. Der Schritt braucht einen Commit, der in dieser Sitzung nicht freigegeben ist; er gehört in die Umsetzung (eigener Vorgang, nicht in WP-01 bis WP-15 enthalten).

---

## 9. Risiken der Planung

### 9.1 Pakete, die beim Umsetzen weiter geschnitten werden müssen

| Paket | Risiko | Empfohlene Schnittstelle |
|---|---|---|
| **WP-06** | Drei Kompressoren mit **unterschiedlichen** Protected-Content-Regeln (Stacktrace-Zustandsautomat vs. Diff-Hunk vs. JSON-Struktur) in einem Ticket. Das Ticket wird schwer zu reviewen. | **Drei Tickets** (siehe O5). Der gemeinsame Teil (Fixture-Harness, Admissibilitätsprüfung) liegt in WP-05. |
| **WP-13** | Aufgabenset, Arm-Orchestrierung, drei Q-Gates, Statistik, Gültigkeitsprüfung und H-15-Protokollierung — sieben eigenständige Denkarbeiten. | Mindestens **drei** Tickets: (a) Task-Suite + Versionierung, (b) Arm-Runner + Gültigkeit, (c) Q-Gates + Aggregation + Bericht. |
| **WP-04** | Drei Backends mit **unterschiedlichen** Fehlerbildern (WAL-Pragma, EPERM-Retry, Case-Insensitivity). | Wie O6: zwei Ticketing-Einheiten. |
| **WP-15** | Register, Lizenz-Gate, Paritäts-Gate, Publish-Pfad, Doku-Formulierungen — fünf verschiedene Prüfarten. | Mindestens **zwei** Tickets: (a) Compliance-Register und Lizenz-Gate, (b) Publish-Pfad und Release-Dokumentation. |

### 9.2 Abhängigkeiten von Freigaben

| Risiko | Wirkung | Gegenmaßnahme in diesem Plan |
|---|---|---|
| **E5 (`typescript`, `esbuild`) bleibt nicht erteilt.** | Der Build der gebündelten OMP-Extension wartet; damit auch ein **auslieferbares** OMP-Artefakt. | WP-10 ist so geschnitten, dass **Quelle und Tests** ohne E5 landen. Das Paket ist nicht blockiert, sondern nur sein Build-Schritt. `better-sqlite3` ist in WP-04 optional. |
| **E7 bleibt nicht erteilt.** | Kein Release darf „Windows 10/11 unterstützt" behaupten. | WP-14 implementiert das **Prozessartefakt** vollständig (Format, Umfang, Rhythmus, Ort); nur die Namensnennung fehlt. WP-15 prüft maschinell, dass die Aussage **nicht** gemacht wird, solange E7 fehlt. |
| **E6/E8 bleiben nicht erteilt.** | Keine Veröffentlichung unter `@mco/*`. | WP-15 trennt „Vorbereitung des Publish-Pfads" von „Veröffentlichung". Die Veröffentlichung ist ein eigener, als E8-abhängig markierter Schritt. |
| **E1/E3 bleiben nicht erteilt.** | H-15 bleibt unverifiziert; keine `actual`-Aussage. | WP-13 berichtet **Tokenverbrauch** mit Belegtyp `estimated`; das Paket ist vollständig offline nutzbar. Der Mess-Zweig endet bei Stufe B (`docs/spec/mco-mvp-spec.md §10.13`). |
| **E4 bleibt nicht erteilt.** | Kein Signing-Gate. | WP-15 dokumentiert den Nicht-signiert-Status samt Auslösebedingungen. |

### 9.3 Was still in den Scope wandern kann

| Mechanismus | Wo es passieren kann | Gegenmaßnahme |
|---|---|---|
| **„Kurz noch ein Kompressor"** | WP-06/WP-07: das Set ist auf sechs **festgelegt**; jeder weitere Compressor ist eine Scope-Erweiterung. | Jedes Kompressor-Ticket muss die **Admissibilitätsprüfung** enthalten; ein Compressor ohne nachweisbare Reduktion wird **nicht** admitted — auch nicht, weil er schon da ist. |
| **„Kurz noch ein Store-Backend"** | WP-04: die Auswahlregel nennt genau drei Stufen. | Ein viertes Backend ist eine **Spezifikationsänderung**, kein Ticket-Bestandteil. |
| **„Kurz noch ein Adapter"** | WP-10/WP-11: D3 macht OMP **und** Pi MVP-pflichtig; ein dritter Agent ist nicht vorgesehen. | Jeder weitere Adapter braucht eine **eigene** Contract-Suite-Erweiterung und eine neue Entscheidung. |
| **„Kurz noch eine Kennzahl im Benchmark"** | WP-13: die Metrik ist Tokenverbrauch, sekundär Latenz, Cache-Trefferquote **keine** Metrik. | Jede neue Kennzahl braucht eine Kostenklasse und eine Belegpflicht-Zuordnung (`docs/spec/mco-mvp-spec.md §10.11`). |
| **„Kurz noch eine Aussage über Kosten"** | WP-13/WP-15: der Formulierungs-Check in WP-15 fängt das maschinell ab. | Der Check läuft als Gate; die Negativliste wird **wortgleich** durchgesetzt, nicht interpretiert. |
| **„Kurz noch ein Release-Feature"** | WP-15: Signing, Provenance-Gate, öffentliche Registry sind **nicht** MVP. | Jedes dieser Themen hat eine dokumentierte Auslösebedingung; ohne sie wird es nicht umgesetzt. |
| **„Kurz noch eine Live-Messung"** | WP-12/WP-13: der Mock bindet ausschließlich `127.0.0.1` und verweigert Upstream-Forwarding hart. | Der Mock ist die einzige Netzkomponente; die Verweigerung ist **hart** und getestet. |

### 9.4 Was die Planung nicht abdecken kann

| Lücke | Wirkung | Umgang |
|---|---|---|
| ~~**Issue #10 ist offen.**~~ **Erledigt:** #10 ist entschieden und geschlossen (`Issue #10, Kommentar 6775308491`); WP-13 hat mit 10.6 und 10.7 einen bindenden Maßstab. | Keine Lücke mehr. | Die Eigenfestlegungen zu 10.6/10.7 sind als Abnahmekriterien in WP-12 und WP-13 ausformuliert. |
| ~~**Issue #11 ist offen und von E3 abhängig.**~~ **Entschieden:** Die Live-Evidenz ist **bewusst zurückgestellt** (`Issue #11, Kommentar 6775317007`) und **kein** Bestandteil der MVP-Abnahme. | Kein Live-Nachweis, keine `actual`-Aussage, keine Cache-Wirkung bei mutiertem Output — **bewusst**. | Live-Evidenz ist ein **nachgelagerter, freigabepflichtiger** Erhebungsschritt (E1/E3); die Prozedur liegt vorbereitet in `docs/planning/live-test-checklist.md`. Kein Paket erzeugt eine Live-Aussage. |
| **Die Redigierungs-Heuristik ist unvollständig.** | WP-03 arbeitet mit der Mindestmenge. | O2 als offener Punkt; die Erweiterung ist ein **eigenes** Paket, kein Teil von WP-03. |
| **Bun ist nicht separat testbar.** | Die Bun-Kompatibilität des Kerns ist nur implizit geprüft. | Als bekannte Lücke dokumentiert; der OMP-Adapter-Test ist der Proxy (`docs/spec/mco-mvp-spec.md §11.3`). |
| **Der Windows-Server-Runner ist kein Windows-Client-Nachweis.** | Die tatsächliche Client-Abdeckung bleibt manuell und personengebunden. | Das Prozessartefakt ist vollständig spezifiziert; E7 ist der einzige offene Rest. |
| **Der Anthropic-Wire ist ungetestet.** | `cache_control` und `thinking`-Signaturen bleiben ungeprüft. | Dokumentierte Lücke, kein Testziel des MVP. |
| **Das Paritäts-Gate gegen Headroom ist informativ.** | Abweichungen zur Referenz blockieren das Release nicht. | Die eigene eingefrorene Referenz ist das harte Gate; die Snapshot-Pinung verhindert stilles Upstream-Drift. |

---

**Ende des Implementierungsplans.**

*Dieses Dokument enthält keine Benchmark-Ergebnisse, keine Sparquote, keine Leistungszahl, keine Credentials und keinen Implementierungscode. Es schreibt nicht nach GitHub und ändert keine produktive Konfiguration.*
