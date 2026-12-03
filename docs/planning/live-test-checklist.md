# Live-Messlauf — vorbereitete, später ausführbare Checkliste

**Stand:** 2026-11-10 · **Ticket:** Issue #11 „Live-Messlauf mit freigegebenem Zugang" · **Abhängigkeit:** Issue #10 (Benchmark- und Evaluationsdesign), Issue #7 (Kostenmetrik)

**Charakter dieses Dokuments:** **Vorbereitung, nicht Ausführung.** Dieses Dokument beschreibt, *wie* ein Live-Messlauf ausgeführt würde, *wenn* die externen Freigaben erteilt wären. Es enthält **kein** Ergebnis, **keinen** Messwert, **keine** Benchmark-Zahl, **keine** Sparquote und **keine** Leistungsangabe.

---

## 0. Kopf — Zweck, Status, Geltungsbereich

### 0.1 Zweck

Dieses Dokument ist die **später ausführbare Prozedur** für den Live-Messlauf, dessen Anlage in `docs/research/07-pi-lauffaehigkeit.md §5` bereits als „Anleitung, keine Ausführung" dokumentiert ist. Es schließt die Fragen aus dem Ticket-Body von Issue #11: isoliertes Agent-Verzeichnis, freigegebener Key und Transport, Wire-Capture-Umfang (W1–W9), Kostenlimit, Abbruchkriterien sowie die Trennung zwischen Offline-Beleg und Live-Aussage.

### 0.2 Status

| Feld | Wert |
| --- | --- |
| Status des Dokuments | **Vorbereitung** — eine Procedure, deren Ausführung **nicht** stattgefunden hat |
| Status der Live-Evidenz | **bewusst zurückgestellt** (outstanding) — es existiert **keine** Live-Aussage |
| Abschluss des Tickets #11 | Resolution **„Live-Evidenz bewusst zurückgestellt"**; die Live-Evidenz bleibt **outstanding** |
| Benchmark-Entscheidung (#10) | **liegt vor** — der Live-Lauf hat sich **darauf** zu richten (Issue #10, Kommentar 6775308491) |
| Externe Freigaben | **keine erteilt** — alle Einträge in `docs/planning/external-approvals.md` stehen auf `nicht erteilt` (`docs/planning/external-approvals.md § Statuswerte`) |
| Kostenpflichtige Route | **nicht eingerichtet** — die metered Route bleibt ein vorbereiteter, benannter Belegweg ohne Einrichtung (Issue #7, Kommentar 6774256010, Entscheidung 7.5) |
| Gateway-Aufzeichnung | **nicht freigegeben** — E2 steht auf `nicht erteilt` (`docs/planning/external-approvals.md` Zeile **E2**) |

> **Statusaussage des Live-Nachweises.** Die Live-Evidenz wird für den gegenwärtigen Planungsabschluss **bewusst zurückgestellt**. Das Ticket „Live-Messlauf mit freigegebenem Zugang" (Issue #11) wird mit der Resolution **„Live-Evidenz bewusst zurückgestellt"** geschlossen. Das Fehlen der Live-Evidenz ist **fehlende Evidenz**, **kein** negativer Befund, und **kein** Nachweis eines erfolgreichen Live-Tests. Dieses Dokument bleibt eine **Vorbereitung, keine Ausführung**.

### 0.3 Geltungsbereich

Der Geltungsbereich ist der Live-Messlauf gegen das Manifest-Gateway mit **beiden** Agenten (OMP 18.18.6 und Pi 0.85.1), mit den Live-Zielen **L1–L8** aus `docs/research/07-pi-lauffaehigkeit.md §4`:

| # | Messziel | Ergebnisformat laut Quelle |
| --- | --- | --- |
| L1 | Prompt-Cache-Hit-Rate mit mutiertem vs. unmutiertem Tool-Output | `usage.prompt_tokens_details.cached_tokens` bzw. `cache_read_input_tokens` je Request |
| L2 | Token-Ersparnis durch Kompression | `usage.prompt_tokens` (Vorher/Nachher) |
| L3 | Gateway-Verhalten bei Anthropic-Wire (`/v1/messages`) mit `cache_control` | Response-Header + Body |
| L4 | Wechselwirkung mit Manifests `cache_control`-Auto-Injektion | Response-Body `usage` |
| L5 | Modell-Qualität nach Kompression | qualitative Bewertung |
| L6 | Kosten-Effekt (Kosten pro Task) | `usage.cost` / Request-Log |
| L7 | Latenz-Delta durch MCO-Hook | Request-Zeiten |
| L8 | Verhalten bei echtem `x-session-key` / Sticky Routing | `X-Manifest-Tier` / `X-Manifest-Model` Header |

Quelle: `docs/research/07-pi-lauffaehigkeit.md §4`.

### 0.4 Ausdrücklicher Hinweis — es existiert keine Live-Aussage

> **Dieses Dokument enthält keine Live-Aussage. Es enthält keine Live-Evidenz. Kein Messziel L1–L8 ist bislang gemessen worden, und keine der oben genannten Ergebnisfomate liegt in irgendeiner auswertbaren Form vor.**

- Die Live-Messziele L1–L8 sind **nur** mit erreichbarem Gateway und gültigem Harness-Key messbar (`docs/research/07-pi-lauffaehigkeit.md §4`); beide Voraussetzungen liegen unter der laufenden Entscheidung nicht vor.
- Das Gateway ist von dieser Maschine aus nicht erreichbar (`localhost:2099` und `localhost:2100` sind tot: HTTP 000; `docs/research/07-pi-lauffaehigkeit.md §2.1`, `§2.2`). Der gespeicherte Key wird vom Gateway abgelehnt (M005), und der Status ist mangels zulässigem Gateway-Zugriff **nicht re-verifizierbar** (`docs/research/07-pi-lauffaehigkeit.md §2.3`).
- Das Gateway-Dashboard ist mit dem Harness-Key nicht lesbar (`/api/v1/*` → 401), SSH zum Host ist verweigert (`docs/research/01-environment.md §1.2`); die Gateway-PostgreSQL ist von hier **nicht lesbar** (`docs/research/05-cost-measurement.md §1.2`).
- **Ohne Freigabe entsteht keine Live-Aussage.** Das ist die dokumentierte Folge von E3 (`docs/planning/external-approvals.md` Zeile **E3**; `docs/spec/mco-mvp-spec.md §12.2`).

**Was offline bereits belegt ist — und was damit ausdrücklich *nicht* belegt wird.** Die folgende Trennung ist normativ, damit ein späterer Leser eine Live-Aussage nicht mit einem Offline-Beleg verwechselt:

| Offline **belegt** (Quelle) | Live **nicht belegt** (Quelle) |
| --- | --- |
| Agent startet und läuft eine komplette Tool-Schleife gegen einen lokalen Mock — `docs/research/07-pi-lauffaehigkeit.md §3.1` | Prompt-Cache-Treffer bei mutiertem Tool-Output (L1) — `docs/research/07-pi-lauffaehigkeit.md §6` |
| `tool_result` ersetzt den Output; ID und Paarung bleiben byte-identisch — `docs/research/07-pi-lauffaehigkeit.md §3.1` | Gateway-Verhalten Anthropic-Wire + `cache_control` (L3, L4) — `docs/research/07-pi-lauffaehigkeit.md §6` |
| Bypass erzeugt byte-identische Requests (sha256-Gleichheit) — `docs/research/07-pi-lauffaehigkeit.md §3.4` | Token-/Kostenersparnis (L2, L6) — `docs/research/07-pi-lauffaehigkeit.md §6` |
| Mutiertes Ergebnis wird persistiert ⇒ eigener Original-Store nötig — `docs/research/07-pi-lauffaehigkeit.md §3.2` | Modell-Qualität nach Kompression (L5) — `docs/research/07-pi-lauffaehigkeit.md §6` |
| Secret erreicht den Wire nicht (bei Ersetzung) — `docs/research/07-pi-lauffaehigkeit.md §3.1` | Latenz-Delta (L7) — `docs/research/07-pi-lauffaehigkeit.md §6` |
| OMP-Session hält das Secret in `details.trace` — `docs/research/07-pi-lauffaehigkeit.md §6` | Sticky-Routing unter `x-session-key` (L8) — `docs/research/07-pi-lauffaehigkeit.md §6` |
| `pi auth check` beweist **keine** Erreichbarkeit — `docs/research/07-pi-lauffaehigkeit.md §2.4` | jeder Kosten-, Spar- oder Leistungswert |

### 0.5 Zitierform

Belege werden als `docs/<datei>.md §<abschnitt>` bzw. `Issue #<n>, Kommentar <id>` geführt. Wo eine Zahl in den Quellen **nicht** existiert, ist der Wert als **Vorschlag mit Begründung** gekennzeichnet und die Begründung genannt. Kennzeichnung nach `docs/planning/benchmark-proposal.md § Lesehinweis`: `[MESSUNG]` = belegt gemessen, `[QUELLE]` = Datei:Zeile bzw. installierte Doku, `[INFERENZ]` = Schlussfolgerung.

---

## 1. Voraussetzungen und Freigaben

### 1.1 Zuordnung Voraussetzung → externe Freigabe

**Keine** der folgenden Freigaben ist erteilt. `docs/planning/external-approvals.md` ist der **einzige** Ort, an dem externe Freigaben geführt werden; fehlt eine Freigabe dort, gilt sie als nicht erteilt (`docs/planning/external-approvals.md § Abgrenzung`).

| ID | Voraussetzung für den Live-Lauf | Wo sie gebraucht wird | Status | Wirkung, wenn sie ausbleibt |
| --- | --- | --- | --- | --- |
| **E1** | **M1 — Zugang zu tatsächlichen Abo-Abrechnungsdaten** (ChatGPT, Claude, MiniMax, OpenCode Go, Ollama Cloud) für den Benchmark-Zeitraum; einzige Quelle für `actual` | Issue #7 Frage 3 (M1); Klasse `actual` nach `docs/research/05-cost-measurement.md §4.1`; Verifikation von H-15 | **nicht erteilt** | Jede Kostenklasse bleibt `calculated` oder `estimated`. H-15 bleibt **unverifiziert**; eine Aussage über tatsächliche Kostensenkung ist unzulässig (`docs/research/05-cost-measurement.md §7`). Tokenreduktion bleibt messbar, ist aber **keine** Kostenersparnis. |
| **E2** | **M5 — Gateway-Aufzeichnung** (`REQUEST_RECORDING_*`); die Aufzeichnung enthält Request-Bodies und damit potenziell vertrauliche Inhalte | Issue #7 Frage 3 (M5); Gateway-Historie als Quelle für `routing_tier`, `fallback_index`, `auth_type`, `cost_usd` je Attempt (`docs/research/05-cost-measurement.md §1.2`) | **nicht erteilt** | Die Gateway-Datenbank bleibt von hier **nicht lesbar**. Route- und Fallback-Auswertung erfolgt nur über die `X-Manifest-*`-Header pro Response — die der Agent **nicht** persistiert (`docs/research/05-cost-measurement.md §7`). |
| **E3** | **Kostenpflichtige API-Aufrufe** gegen Gateway oder Provider | Issue #11 (dieser Live-Messlauf); die Live-Ziele L1–L8 (`docs/research/07-pi-lauffaehigkeit.md §4`) | **nicht erteilt** | **Kein Live-Lauf.** Ohne Freigabe entsteht **keine** Live-Aussage: L1, L2/L6, L3/L4 und L5 bleiben ungemessen. Die Erlaubnisgrenzen der Sitzungen verbieten jeden authentifizierten Provider-Aufruf. |
| **E5** | **Toolchain-Installationen**: `typescript` (Build/Typprüfung), **`esbuild`** (bevorzugter Bundler), optional `better-sqlite3` (Fallback-Store-Backend) | Issue #9 Frage 9 (entschieden: **A**); Build der OMP-Extension; `docs/planning/draft-05-laufzeit-storage-ci.md §9.2` | **nicht erteilt** | Kein Build der OMP-Extension und keine Typprüfung. Der Kern bleibt mit **TypeScript + `node:test`** allein baubar; `node:sqlite` und `node:test` sind eingebaut und brauchen **0 Installationen**, der dateibasierte Store ist dependency-frei. |
| **E6** | **Rechtliche Bestätigung einer Lizenzinterpretation** (Abweichung der Upstream-`LICENSE` vom kanonischen Apache-2.0-Text) | Issue #9 Frage 2; Apache-2.0-Pflichten | **nicht erteilt** | Die Veröffentlichung bleibt bis zur Bestätigung blockiert. **Für den Live-Lauf selbst ist E6 nicht blockierend** — der Live-Lauf erzeugt kein veröffentlichungsfähiges Paket. E6 blockiert den Release, nicht die Messung. |
| **E7** | **Benennung des Windows-Testverantwortlichen und seines Stellvertreters** | Issue #9 Frage 10 (entschieden: **B**); Ort `docs/compliance/windows-client-matrix.md` | **nicht erteilt** | Die manuelle Client-Matrix bleibt unbesetzt. **Für den Live-Lauf ist E7 nicht blockierend** — der Live-Lauf ist ein Einzelplatzlauf auf dem Host des Betreibers, kein Release-Nachweis. |
| **E8** | **Verifikation des Rechts zur Nutzung des npm-Scopes `@mco`** vor einer Veröffentlichung | Issue #9 Frage 6 (entschieden: **A** — GitHub Packages privat, scoped `@mco/*`) | **nicht erteilt** | Keine Veröffentlichung unter `@mco/*`. **Für den Live-Lauf ist E8 nicht blockierend** — der Lauf installiert und publiziert nichts. |

**Kurzfassung der Blockierwirkung für *diesen* Lauf:** **blockierend** sind **E3** (kein Lauf ohne bezahlten Aufruf) und **E1** (keine `actual`-Klasse ohne Rechnung). **E2** ist blockierend *nur* für die Route-/Fallback-Auswertung aus der Gateway-Historie — ohne E2 bleibt die Auswertung bei den `X-Manifest-*`-Headers pro Response, ohne persistierte Zuordnung. **E5** blockiert den Adapter-Build; der Prototyp unter `C:/tmp/mco-proto/` ist bereits vorhanden und benötigt keine Installation. **E6**, **E7** und **E8** blockieren den Live-Lauf **nicht** — sie blockieren Veröffentlichung, Release-Aussage bzw. Paket-Nutzung.

### 1.2 Konkrete Sitzungsberechtigungen, die NICHT erteilt sind

Die folgenden Berechtigungen sind **ausdrücklich nicht erteilt**. Sie dürfen nicht als genehmigt behandelt werden:

| Nicht erteilt | Grund / Quelle |
| --- | --- |
| Nutzung des Harness-Keys (`MANIFEST_API_KEY`, `mnfst_…`) | `docs/research/01-environment.md §2.1` und `§3` (Key maskiert dokumentiert); E3 |
| Jeder authentifizierte Aufruf gegen Gateway oder Provider | `docs/planning/external-approvals.md` Zeile **E3**; `docs/planning/decision-intake.md § Erlaubnisgrenzen dieser Sitzung` |
| Kontakt zu lokalem/remote Provider oder Gateway | `docs/planning/decision-intake.md § Erlaubnisgrenzen dieser Sitzung` |
| Änderung an produktiver Konfiguration oder Credentials | `docs/planning/decision-intake.md § Erlaubnisgrenzen dieser Sitzung` |
| Installation von Abhängigkeiten (`typescript`, `esbuild`, `better-sqlite3`) | E5; `docs/planning/decision-intake.md § Erlaubnisgrenzen dieser Sitzung` |
| Zugriff auf Gateway-PostgreSQL oder Dashboard-API (`/api/v1/*`) | `docs/research/05-cost-measurement.md §1.2` (401 auf `/api/v1/*`, SSH verweigert) |
| Änderung an `~/.omp/agent` oder `~/.pi/agent` | `docs/research/06-agent-hook-contracts.md § Randbedingungen`; `docs/research/07-pi-lauffaehigkeit.md § Randbedingungen` |
| Einrichtung einer metered/kostenpflichtigen Test-Route | Issue #7, Kommentar 6774256010, Entscheidung 7.5; E3 |
| Bau von Produktionscode, Commit, Push, Merge | `docs/planning/decision-intake.md § Erlaubnisgrenzen dieser Sitzung` |

### 1.3 Was für die Ausführbarkeit dieses Laufs noch fehlt

Der Lauf ist **erst ausführbar**, wenn kumulativ vorliegen:

1. **E3 erteilt** — inklusive eines benannten Budgetrahmens für den Lauf (siehe Abschnitt 3.2, „Maximales Kostenbudget je Lauf") und einer Angabe, **welche** Route (Modell/Tier/Provider) freigegeben ist.
2. **Ein freigegebener Key-Transport** — der Key darf **nicht** literal in einer Datei stehen; der zulässige Transportweg ist in Abschnitt 2, Regel **S3**, festgelegt und muss in der Freigabe benannt sein (Environment-Variable der laufenden Sitzung).
3. **Ein erreichbares Gateway** — der in `~/.pi/agent/models.json` konfigurierte Endpunkt `http://localhost:2099/v1` ist tot (`docs/research/07-pi-lauffaehigkeit.md §2.1`); der Provider des isolierten Agent-Verzeichnisses muss auf eine erreichbare Instanz zeigen, **ohne** dass `~/.pi/agent` oder `~/.omp/agent` geändert wird.
4. **Ein gültiger Key** — der in `~/.pi/agent/models.json` gespeicherte Key wird mit M005 abgelehnt (`docs/research/07-pi-lauffaehigkeit.md §2.3`). Der freizugebende Key muss vom Gateway anerkannt werden.
5. **Für die Kostenklasse `actual` zusätzlich E1** — die Rechnung (oder das abgegrenzte Abrechnungsfenster) für den Vergleichszeitraum, eindeutig einem Run zuordenbar (`docs/spec/mco-mvp-spec.md §10.1b`).
6. **Für die Gateway-Historie zusätzlich E2** — sonst bleibt die Route-/Fallback-Auswertung auf Header-Ebene ohne persistierte Zuordnung (`docs/planning/external-approvals.md` Zeile **E2**).

**Ohne Punkt 1–4 findet der in diesem Dokument beschriebene Lauf nicht statt.** Das ist kein Mangel des Verfahrens, sondern die dokumentierte Folge der laufenden Entscheidung.

---

## 2. Sicherheitsgrenzen

Diese Regeln gelten **unbedingt** und **ohne Ausnahme** für jeden Lauf, der diesem Dokument folgt. Sie sind nicht verhandelbar und stehen **über** dem Messziel: ein Lauf, der eine dieser Regeln verletzt, ist ungültig, auch wenn die Messung sonst erfolgreich war.

| # | Grenze | Regel | Quelle |
| --- | --- | --- | --- |
| **S1** | **Isoliertes Agent-Verzeichnis** | Jeder Lauf setzt `PI_CODING_AGENT_DIR` auf ein **eigenes, frisches** Verzeichnis (Vorschlag: `C:/tmp/mco-live/<run_id>/{omp-home,pi-home}`). Der Agent darf **nur** dieses Verzeichnis lesen und schreiben. | `docs/research/06-agent-hook-contracts.md §3.4`; `docs/research/07-pi-lauffaehigkeit.md §3.1` (belegt: `PI_CODING_AGENT_DIR=C:\tmp\mco-proto\pi-home` ⇒ keine Berührung von `~/.pi/agent`); `docs/research/01-environment.md §2.1` (OMP: „Full agent-directory override") |
| **S2** | **Keine Änderung an `~/.omp/agent` oder `~/.pi/agent`** | Beide produktiven Config-Verzeichnisse bleiben **unverändert**. Kein `models.yml`, kein `models.json`, kein `config.yml`, kein `settings.json` wird angefasst. Provider-Umleitung geschieht **ausschließlich** über das isolierte Verzeichnis. | `docs/research/06-agent-hook-contracts.md § Randbedingungen`; `docs/research/07-pi-lauffaehigkeit.md § Randbedingungen`; `docs/research/01-environment.md §2.1` |
| **S3** | **Kein Credential-Literal in Dateien** | `apiKey` in `models.json` / `models.yml` steht **ausschließlich** als Environment-Variable-Referenz (`$MANIFEST_API_KEY`), **nie** als Literal. Das gilt auch für `C:/tmp/mco-live/**`. | `docs/research/07-pi-lauffaehigkeit.md §5.1`; `docs/research/01-environment.md §3` (Literal-Key im produktiven `models.json` ist der Grund, warum dieses Verzeichnis **nicht** verwendet wird) |
| **S4** | **Kein Secret in erfassten Artefakten** | Der Wire-Capture maskiert `authorization` (sowie `cookie`, `set-cookie`, `proxy-authorization`, `x-api-key`) **beidseitig**. Header-Werte dieser Namen werden als `<redacted>` gespeichert, **nicht** gekürzt. | `docs/research/06-agent-hook-contracts.md §3.2` (belegt: `authorization` wird als `Bearer <redacted>` gespeichert); `docs/research/03-integration-surfaces.md §5` (Logging-Regel); `docs/planning/draft-03-kompressionskern.md §7.6` (Mindestmenge sensibler Namen) |
| **S5** | **Redigierung vor Persistenz** | Der Original-Store persistiert **redigiert, niemals unredigiert**; die Redigierung geschieht **vor** dem Write, ist **einmal und irreversibel**, und wird protokolliert. Der Restore liefert den **redigierten** Inhalt; eine Wiederherstellung entfernter Secret-Werte wird **nicht** versprochen. | Issue #8, Kommentar 6774256682, Entscheidungen 8.2 und 8.3; `docs/spec/mco-mvp-spec.md §5.8`, `§6.6`, `§13` NF-12 |
| **S6** | **Loopback-Bindung** | Der lokale Log-Router/Proxy bindet **ausschließlich `127.0.0.1`** auf einem zufälligen freien Port. Keine Wildcard-Bindung, kein Zugriff aus dem Netz. | `docs/research/05-cost-measurement.md §5.1`; `docs/research/06-agent-hook-contracts.md §3.2` (belegt: `server.listen(PORT, "127.0.0.1", …)`) |
| **S7** | **Kein Upstream-Forwarding in einem Mock** | Ein Mock, der im Live-Lauf als Durchreich-Element dient, **darf nicht** an einen echten Provider weiterleiten; der Weiterleitungs-Default muss **hart verweigern**. Im Live-Lauf ist der einzige erlaubte Upstream-Ziel **das ausdrücklich benannte, freigegebene Gateway** — alle anderen Hosts werden abgewiesen. | `docs/research/05-cost-measurement.md §5.1`; `docs/spec/mco-mvp-spec.md §10.8` (Mock-Disziplin); `docs/spec/mco-mvp-spec.md §13` NF-8 („keine Wildcard-Binds") |
| **S8** | **Abbruch bei Secret im Wire oder in Session-Artefakten** | Wird ein Secret-Wert im Wire, im komprimierten Text, im persistierten Original oder in einem Session-Artefakt festgestellt, ist der Lauf **sofort abzubrechen** (siehe Abschnitt 8, A-07). Die betroffenen Artefakte werden **nicht** weiterverwendet. | `docs/spec/mco-mvp-spec.md §13` NF-5, NF-12; `docs/research/06-agent-hook-contracts.md §4.3` (gemessener OMP-`details.trace`-Leak: `details len: 25302`, `secret_in_details: True`) |
| **S9** | **Keine produktiven Verzeichnisse, kein Store auf synchronisiertem Pfad** | Der Original-Store des Live-Laufs liegt **nicht** in `~/.omp/agent`, **nicht** in `~/.pi/agent` und **nicht** in einem synchronisierten Ordner. | `docs/spec/mco-mvp-spec.md §11.7`; `docs/spec/mco-mvp-spec.md §5.7` (Pfadregeln schließen synchronisierte Ordner aus) |
| **S10** | **Keine Payload-Previews in Logs** | Log-Previews von Payloads sind standardmäßig **aus**; die Redigierung greift **vor** jeder Vorschau. | `docs/research/02-headroom-fermat.md §3.5` (Referenzcode-Verhalten); `docs/spec/mco-mvp-spec.md §6.6` |
| **S11** | **Keine Geheimnisse in diesem Dokument und in den Artefakt-Metadaten** | Weder das vorliegende Dokument noch `manifest.json`, `config.json`, `env.json` oder `checksums.txt` enthalten einen Key, ein Token oder ein Credential. | `docs/research/01-environment.md § Redaction` (Vorgabe: nur Name + höchstens die letzten 4 Zeichen) |

---

## 3. Kostenlimits

### 3.1 Harte Grundregel

> **Keine kostenpflichtige Route darf ohne E3 benutzt werden. Unter der laufenden Entscheidung wird keine metered Route eingerichtet.** Die metered Route bleibt ein **vorbereiteter, benannter Belegweg ohne Einrichtung** (Issue #7, Kommentar 6774256010, Entscheidung 7.5). Das hier beschriebene Limitsystem ist die **Vorbereitung** dieses Weges, nicht seine Nutzung.

Daraus folgt für den Status quo:

- Solange E3 nicht erteilt ist, existiert **kein** ausführbarer Live-Lauf und damit **kein** gültiges Kostenlimit — es wird **kein** metered Route-Setup durchgeführt, kein Budget reserviert, kein Key beauftragt.
- Das Limitsystem in 3.2–3.4 wird **erst dann** wirksam, wenn E3 erteilt ist und ein Budgetrahmen benannt wurde.

### 3.2 Vorgeschlagenes Limitsystem — Vorschlag mit Begründung

Die Zahlen in diesem Abschnitt sind **Vorschläge**, keine Entscheidungen und keine belegten Werte. In den Quellen existiert **kein** Zahlenwert für Request-Anzahl, Token-Volumen oder Laufdauer; die Quellen verlangen lediglich ein gesetztes Limit und dessen Überwachung (`docs/research/07-pi-lauffaehigkeit.md §5.1`: „Kostenlimit setzen: `MCO_MAX_USD` im Adapter oder `--max-cost` beim Agenten"; `docs/research/07-pi-lauffaehigkeit.md §5.4`: „`usage.cost` überschreitet das gesetzte Limit ⇒ Abbruch").

| Limit | Vorgeschlagener Wert | Herleitung / Begründung |
| --- | --- | --- |
| **Erlaubte Route** | **genau ein** Modell/Tier/Provider je Arm, **ohne Fallback**; **kein** `auto`-Pseudo-Modell | `docs/research/01-environment.md §1.4`: jeder Request mit `model: "auto"` löste am Messtag auf `Fallback-From: gpt-5.6-terra`, `Fallback-Index: 2` aus. `auto` trägt weder Kosten noch Fähigkeiten (`docs/research/01-environment.md §1.4`). Route-Pinning ist entschieden (Issue #7, Kommentar 6774256010, Entscheidung 7.4). |
| **Maximale Request-Anzahl je Arm und Task** | **n = 10** | **Entschieden** durch Issue #10, Kommentar 6775308491, Frage **10.5 = A** (Iterationen, Seed, Aggregation): `n = 10` je Arm und Task, `seed = 20261110` + `task_order_seed`; `n` ist im `manifest.json` protokolliert und konfigurierbar. Die Begründung („> 20 %" bedeutet bei `n = 10` „mehr als 2 ungültige Runs") steht in `docs/planning/benchmark-proposal.md § Frage 5` und ist **Herleitung, nicht Festlegung** (Issue #10, Kommentar 6775308491, „Beleggrundlage"). |
| **Maximale Request-Anzahl je Lauf (Gesamtobergrenze)** | **Vorschlag: 200 Requests** | Herleitung: `n = 10` je Arm und Task × 2 Arme × 6 Kompressor-Gruppen = 120 Runs-Requests; plus **ein** `baseline-no-mco`-Referenzlauf je Arm/Task als C8-Assert (`docs/planning/benchmark-proposal.md § Frage 2`) und **ein** Warm-up je Agent ⇒ ≈ 145. 200 ist die nächste glatte Zahl über dieser Rechnung. **Keine Quelle nennt diese Zahl.** |
| **Maximales Token-Volumen je Lauf** | **Vorschlag: 1 000 000 kumulierte Prompt+Completion-Token (cache-bereinigt) je Lauf; Abbruch bei Überschreitung** | Herleitung: Die historische lokale OMP-Reihe umfasst 202 Manifest-Calls mit `input=310268`, `output=141554` — zusammen ≈ 452 000 Token, also **≈ 2 240 Token pro Call** im Mittel (`docs/research/05-cost-measurement.md §1.1`, `§6.1`; `docs/research/05-cost-measurement.md §8.2`). Ein Lauf mit 200 Requests und demselben Mittel liegt bei ≈ 450 000 Token. **1 000 000** ist das **rund Doppelte** dieses Betrags und lässt Puffer für die im Benchmark vorgesehenen großen Fixtures (JSON-Array, Log-Ausgaben) — bei gleichzeitig erhaltener Fähigkeit, einen runaway zu stoppen. **Keine Quelle nennt diese Zahl.** |
| **Maximale Wall-Clock-Dauer je Lauf** | **Vorschlag: 30 Minuten je Arm-Lauf, 120 Minuten je Gesamtlauf** | Herleitung: Das Gateway hat einen `PROVIDER_TIMEOUT_MS`-Default von **180 s** je Request (`docs/research/03-integration-surfaces.md §5`). 200 Requests bei gemessenen Provider-Latenzen (Medians 799,8 ms direkt / 625,5 ms über einen Proxy — `docs/research/03-integration-surfaces.md §0` Punkt 8 und `§5`) liegen bei ≈ 3–5 Minuten reinen Netz-Zeit; mit Modell-Arbeitszeit, Retries und Session-Overhead ist 30 min je Arm-Lauf eine Größenordnung mit Reserve. **Keine Quelle nennt diese Zahl.** |
| **Maximales Kostenbudget je Lauf (USD)** | **Vorschlag: der in der E3-Freigabe benannte Betrag, harte Obergrenze** | Der Betrag **muss** aus der menschlichen Budgetentscheidung stammen (E3). Er darf **nicht** aus dem Repo abgeleitet werden: Manifests `cost_usd` ist für 91 von 92 Modelle **strukturell 0** — `0` bedeutet Flatrate, **nicht** kostenlos (`docs/research/05-cost-measurement.md §0` Punkt 1, `§2.3`; `docs/research/01-environment.md §0` Punkt 4). Ein aus dem Gateway abgelesener Kostenwert ist für die hier genutzten Abo-Provider **kein** belastbarer Budgetwert. |
| **Token-Budget je Request** | `max_completion_tokens` wird explizit gesetzt und im Request-Body protokolliert | OMP sendet bereits `max_completion_tokens` (`docs/research/01-environment.md §2.3`); der Wert muss **fixiert** sein, weil er sonst die Prompt-/Completion-Zählung und damit den Tokenvergleich kontaminiert (`docs/research/05-cost-measurement.md §5.4`, Kontrollvariable „Modell") |

### 3.3 Durchsetzung und Überwachung

| Limit | Durchsetzung (hart) | Überwachung (protokolliert) |
| --- | --- | --- |
| Request-Anzahl | Der Log-Router (Schritt 2) **zählt** eingehende Requests je Run und **verweigert** den Request, der das Limit überschreiten würde. Der Zählerstand steht in `usage.csv` und in `requests.jsonl`. | `requests.jsonl` (eine Zeile je Request) + `usage.csv` (flache Tabelle) — `docs/research/05-cost-measurement.md §5.2`, `§5.3` |
| Token-Volumen | Der Adapter führt einen kumulierten Zähler über `prompt_tokens − cache_read_tokens` und `completion_tokens` (die **cache-bereinigte** Variante) und bricht bei Überschreitung ab. Die cache-bereinigte Metrik wird **nur** ausgewiesen, wenn die Berechnung aus den verfügbaren Daten **reproduzierbar** möglich ist; sonst wird sie als Offline-/Schätzung **gekennzeichnet** (Issue #10, Kommentar 6775308491, „10.6“). | `usage.csv`; die fünf Pflichtgrößen aus Abschnitt 7.5 (`docs/research/05-cost-measurement.md §5.2`) |
| Wall-Clock-Dauer | Ein **Watchdog** im Harness bricht den Lauf bei Überschreitung ab und schreibt den Artefaktsatz trotzdem zu Ende (unvollständige Runs sind ungültig, aber der Beleg bleibt sichtbar — `docs/planning/benchmark-proposal.md § Frage 7`, V10). | `env.json` / `manifest.json` (Zeitstempel) + Request-Zeitstempel in `requests.jsonl` |
| Kostenbudget (USD) | **Nur** über den vom Provider selbst gemeldeten `usage.cost` bzw. `usage.cost_details.upstream_inference_cost` prüfbar — Manifest extrahiert genau daraus den provider-gemeldeten Preis (`docs/research/05-cost-measurement.md §2.3`, `readReportedCostUsd`). Fehlt dieses Feld, ist die Grenze **nicht** überprüfbar ⇒ der Lauf wird als **kostenmessbar ungesichert** markiert, nicht als kostenfrei. | `cost.jsonl` (ein Kosten-Datensatz je Request nach `docs/research/05-cost-measurement.md §4.3`), Felder `provider_reported_cost_usd` und `manifest_cost_usd` |
| Route-Pinning | `resolved_model == requested_model` und `fallback_index == 0` werden **nach** jeder Response geprüft; bei Abweichung ist der Run ungültig (**K1**) und der Arm wird bei > 20 % **K1**-Runs abgebrochen. | `requests.jsonl` / `responses.jsonl` (Felder `requested_model`, `resolved_model`, `provider`, `routing_tier`, `fallback_index`) — `docs/research/05-cost-measurement.md §5.2` |

**Wichtig:** Ein Kostenlimit, das auf dem Gateway-`cost_usd` beruht, ist für 91 von 92 Modelle **nicht aussagekräftig** — der Wert ist dort strukturell 0 (`docs/research/05-cost-measurement.md §2.3`). Das Limit wird daher **primär über Token-Volumen, Request-Anzahl und Dauer** durchgesetzt, und der USD-Wert nur, **soweit** der Provider einen eigenen Kostenwert meldet. Das ist ausdrücklich keine Aussage, der Lauf sei kostenlos.

### 3.4 Was geschieht, wenn ein Limit erreicht wird

1. **Sofortiger Abbruch des laufenden Arms.** Kein weiterer Request wird gesendet.
2. **Der Artefaktsatz wird vollständig geschrieben** (inklusive `checksums.txt`), und der Run wird mit dem Status `limit_exceeded` und dem auslösenden Limit markiert. Ein abgebrochener Run ist **ungültig** (`docs/planning/benchmark-proposal.md § Frage 7`, V10: unvollständiger Artefaktsatz), aber die Ursache ist **protokolliert** und nicht wegdefiniert.
3. **Keine Erhöhung des Limits im laufenden Lauf.** Eine Erhöhung ist ein **bewusster, protokollierter neuer Vorgang** mit neuem Vergleichszeitraum — kein stiller Wechsel (`docs/planning/benchmark-proposal.md § Frage 5`, Risiko „n = 10").
4. **Kein Wiederholungsversuch mit demselben Key gegen ein anderes Modell**, um das Limit zu umgehen. Eine Routenänderung ist eine neue Freigabeentscheidung (E3-Bezug), keine Lauf-Mechanik.

---

## 4. Route-Pinning

### 4.1 Fixierung je Arm

Je Arm wird **genau ein** Modell **und** ein Tier **und** ein Provider festgelegt, und der **Fallback wird abgeschaltet** (`docs/spec/mco-mvp-spec.md §10.12`; Issue #7, Kommentar 6774256010, Entscheidung 7.4).

| Element | Festlegung | Belegstelle im Wire | Quelle |
| --- | --- | --- | --- |
| `requested_model` | im `config.json` **vor** dem Lauf fixiert (Fixierungs-Hafen) | Request-Body `model` | `docs/research/05-cost-measurement.md §5.2`, `§5.4` |
| `resolved_model` | muss **identisch** sein zu `requested_model` | `X-Manifest-Model` | `docs/spec/mco-mvp-spec.md §10.12` |
| `provider` | muss der Fixierung entsprechen | `X-Manifest-Provider` | `docs/research/05-cost-measurement.md §5.4` |
| `routing_tier` | muss der Fixierung entsprechen | `X-Manifest-Tier` | `docs/research/05-cost-measurement.md §2.2` |
| `fallback_index` | muss **0** sein | `X-Manifest-Fallback-Index` | `docs/research/05-cost-measurement.md §2.2` |
| `fallback_from_model` | muss **null** sein | `X-Manifest-Fallback-From` | `docs/research/05-cost-measurement.md §2.2` |
| Stream-Modus | je Arm fixiert; Stream und Non-Stream sind **getrennte** Arme | Request-Body `stream` | `docs/research/05-cost-measurement.md §5.4` |

### 4.2 Zwei-Hafen-Prinzip

Eine Variable gilt **nur dann** als kontrolliert, wenn **Fixierung** (`config.json`, vor dem Lauf) und **Validierung** (Response-Felder, nach dem Lauf) übereinstimmen. Jeder Widerspruch macht den Run **ungültig** (`docs/planning/benchmark-proposal.md § Frage 3`).

Warum das nicht optional ist: `X-Manifest-*`-Header gelten **pro Response**, und OMP persistiert sie **nicht** — OMP hat keinen Header-Mutation-Hook (`docs/research/03-integration-surfaces.md §4.1`; `docs/research/06-agent-hook-contracts.md §2.1`). Ohne `x-session-key` ist die Zuordnung deshalb loses Material, und die unzulässige Liste nennt die Aussage „Die X-Manifest-Header belegen die Route des Runs" ausdrücklich als **unzulässig** (`docs/research/05-cost-measurement.md §7`). Der Validierungs-Hafen schließt genau diese Lücke.

### 4.3 Ungültigkeit und die 20-%-Schwelle

| Regel | Wert | Quelle |
| --- | --- | --- |
| Runs mit `fallback_index > 0` | **ungültig** | Issue #7, Kommentar 6774256010, Entscheidung 7.4; `docs/planning/benchmark-proposal.md § Frage 7`, V1 |
| Runs mit `resolved_model != requested_model` | **ungültig** | `docs/planning/benchmark-proposal.md § Frage 7`, V2 |
| Ist das Pinning nicht möglich | der Arm wird **als ungültig markiert und aus der Arm-Statistik ausgeschlossen**, **nicht „repariert"**; die betroffenen Runs werden **getrennt** ausgewertet und als „route drift" protokolliert | `docs/spec/mco-mvp-spec.md §10.12` |
| Arm-Abbruch bei > 20 % **K1**-Runs | **Arm abbrechen**; der Arm wird **nicht** berichtet; Gültigkeitsquote und Gründe werden protokolliert. Die Grenze gilt **nur** für K1, **nie** für K2 oder K3. | Issue #7, Kommentar 6774256010, Entscheidungen 7.4 und 7.7; Issue #10, Kommentar 6775308491 („10.7"); `docs/planning/benchmark-proposal.md § Frage 7`, Stufe A |
| Übersetzung bei `n = 10` | „> 20 %" ⇒ **mehr als 2** ungültige Runs | `docs/planning/benchmark-proposal.md § Frage 5` |

### 4.4 Strenge Zusatzregel: Abbruch bei sicherheitskritischen Fehlern

> **Die strenge Regel für den Live-Lauf:** **Ein einziger** K3-Fehler (sicherheitskritisch) bricht den Lauf **sofort** ab — **unabhängig** von der K1-Quote und **unabhängig** davon, ob die 20-%-Schwelle noch nicht erreicht ist. Die 20-%-Grenze gilt **ausschließlich** für K1 (ungültige Messläufe), **nie** für K2 (Produktfehler) und **nie** für K3.

Diese Regel ist **enger** als die 20-%-Regel, weil ein sicherheitskritischer Fehler die **Gültigkeit der gesamten Sitzung** berührt, nicht nur die eines Runs: Ein Secret im Wire oder im Session-Store macht alle Artefakte dieser Sitzung als Beweismittel angreifbar und muss deshalb erkannt werden, **bevor** der belastende Teil weggeworfen wird (`docs/spec/mco-mvp-spec.md §13` NF-5, NF-12; `docs/research/06-agent-hook-contracts.md §4.3`).

**Beleglage:** Die dreistufige Fehlerklassifikation in Abschnitt 5 (K1 ungültige Messung / K2 Produktfehler / K3 sicherheitskritisch mit sofortigem Abbruch) ist mit **Issue #10, Kommentar 6775308491, Eigenfestlegung zu 10.7** verbindlich entschieden — nicht mehr Vorschlag. Dort ist festgelegt: Secret-Leaks, nicht wiederherstellbare Originale und fehlerhafte Round-Trips gelten als **Produktfehler**, bleiben **vollständig** in der Qualitätsauswertung, die **20-%-Grenze gilt nur für K1**, und sicherheitskritische Fehler erhalten eine **separate, strengere Abbruchregel**. Quelle: Issue #10, Kommentar 6775308491, Abschnitt „10.7 — Fehler und Gültigkeit (Eigenfestlegung)".

---

## 5. Fehlerklassifikation

> **Beleglage:** Diese Klassifikation ist die **Eigenfestlegung zu 10.7** (Issue #10, Kommentar 6775308491) und damit **verbindlich entschieden** — nicht mehr Vorschlag. Die dort wörtlich genannten drei Stufen sind: **(1)** ungültige Messläufe aufgrund fehlerhafter Versuchsdurchführung, **(2)** gültige Messläufe mit fehlgeschlagener Produktqualität, **(3)** sicherheitskritische Fehler, die **zusätzlich** einen sofortigen Abbruch auslösen.

Drei Klassen, **sauber getrennt**. Die entscheidende Regel: **ein Produktfehler ist keine ungültige Messung.** Er wird **nicht** wegdefiniert, sondern **berichtet** — genau das ist der Grund, warum die Qualitäts-Hälfte überhaupt aussagekräftig ist.

### 5.1 Die drei Klassen

| Klasse | Definition | Behandlung | Quellen |
| --- | --- | --- | --- |
| **K1 — Ungültige Messung** | Der Lauf war **fehlerhaft ausgeführt**: die Kontrollvariablen wurden nicht eingehalten, die Ausführung war gestört, die Artefakte sind unvollständig. Der Messwert beschreibt **nicht** die Eigenschaft des Produkts. | Run wird aus der Arm-Statistik **ausgeschlossen** und **protokolliert** (Grund + Run-ID). Zählt in die **20-%-Quote** — die 20-%-Grenze gilt **nur** für K1. Bei > 20 % ⇒ **Arm abbrechen**. | Issue #10, Kommentar 6775308491, „10.7 — Fehler und Gültigkeit (Eigenfestlegung)"; `docs/planning/benchmark-proposal.md § Frage 7`, V1–V12 und Stufe A; `docs/spec/mco-mvp-spec.md §10.13` Stufe A |
| **K2 — Gültiger Lauf mit fehlgeschlagener Produktqualität** | Der Lauf war **korrekt** durchgeführt, aber das **Produkt** hat die Qualitätsanforderung **nicht** erfüllt: Protected-Content verletzt, Round-Trip defekt, nicht wiederherstellbares Original, Secret-Leak, Verhaltensäquivalenz nicht gegeben. | **Kein** Ausschluss und **kein** Beitrag zur 20-%-Quote. Der Arm wird **berichtet, aber ohne Zielerreichung**: es wird ausdrücklich festgehalten, dass **Qualitätsverschlechterung nachgewiesen** ist. Das ist ein **Ergebnis**, kein Messfehler. | Issue #10, Kommentar 6775308491, „10.7 — Fehler und Gültigkeit (Eigenfestlegung)" („bleiben vollständig in der Qualitätsauswertung enthalten"); `docs/planning/benchmark-proposal.md § Frage 7`, V7 und Stufe A′; `docs/spec/mco-mvp-spec.md §13` NF-2, NF-7 |
| **K3 — Sicherheitskritischer Fehler** | Ein Ereignis, das die **Sicherheitsgrenze** verletzt: ein Secret im Wire, im komprimierten Text, im persistierten Original oder in einem Session-Artefakt; ein unredigiert persistiertes Original; ein Request an einen nicht freigegebenen Host. | **Ein einziger K3-Fehler ⇒ sofortiger Abbruch** des Laufs, unabhängig von der **K1**-Quote. Der Beleg wird **nicht** weiterverwendet, nicht in die Arm-Statistik übernommen und **nicht** als Messwert berichtet. Die **Ursache** wird protokolliert und offline nachbearbeitet. | Issue #10, Kommentar 6775308491, „10.7" („Sicherheitskritische Fehler erhalten eine separate, strengere Abbruchregel"); `docs/spec/mco-mvp-spec.md §13` NF-5, NF-12; `docs/research/06-agent-hook-contracts.md §4.3`; Issue #8, Kommentar 6774256682, Entscheidung 8.2 |

### 5.2 Zuordnung konkreter Ereignisse zu den Klassen

| Ereignis | Klasse | Begründung |
| --- | --- | --- |
| `fallback_index > 0` | **K1** | Route nicht wie gepinnt; der Lauf misst einen anderen Provider (`docs/planning/benchmark-proposal.md § Frage 7`, V1) |
| `resolved_model != requested_model` | **K1** | dito (V2) |
| `prefix_hash`-Sequenz weicht vom Partner-Arm **im geschützten Präfix** ab (unbeabsichtigt) | **K1** | Nur die **unbeabsichtigte** Abweichung im gemeinsamen Ausgangspräfix vor der Transformationsgrenze macht ungültig (Issue #10, Kommentar 6775308491, „10.6"; V3) |
| `fixture_hash` / `task_suite_version` weicht ab | **K1** | Aufgaben nicht kontrolliert (V4) |
| `routing_tier` oder `provider` weicht ab | **K1** | Route nicht kontrolliert (V5) |
| Store-Zustand je Arm falsch (fehlendes Original in B / unerwartetes Original in A) | **K1** | Reihenfolge Original-vor-Kompression verletzt bzw. Bypass-Pfad kontaminiert (V6) |
| Round-Trip ergibt Klasse **I** | **K1** | Klasse I ist im MVP **verboten** (V8; Issue #8, Kommentar 6774256682, Entscheidung 8.4) |
| `stream`-Modus weicht vom Arm-Standard ab | **K1** | Stream/Non-Stream sind getrennte Arme (V9) |
| Artefaktsatz unvollständig, `checksums.txt` schlägt fehl | **K1** | Run ohne vollständigen Artefaktsatz (V10) |
| Verlust des Originals (L1–L4) | **K2** | Ausdrücklich **Produktfehler**, nicht lediglich ungültige Messung (Issue #10, Kommentar 6775308491, „10.7"); `originals_lost` als Pflichtfeld |
| HTTP 401/402/403/429 | **K1** | Key- bzw. Routing-Problem, **nicht** MCO (`docs/research/07-pi-lauffaehigkeit.md §5.4`) |
| Prozessabbruch, Portkonflikt, Timeout | **K1** | transiente Ausführungstörung, kein Produktdefekt (`docs/planning/benchmark-proposal.md § Frage 7`, Frage 5, verworfene Alternative) |
| **Q1-Gate fehlgeschlagen** (Protected-Content verletzt) | **K2** | Das Produkt hat geschützte Inhalte beschädigt — ein **nachgewiesener Qualitätsmangel** (`docs/planning/benchmark-proposal.md § Frage 4`, Q1; V7) |
| **Q2-Gate fehlgeschlagen** (Round-Trip Klasse L/R defekt) | **K2** | Das Produkt verliert Information — ein **nachgewiesener Qualitätsmangel** (Q2; V7) |
| **Q3-Gate fehlgeschlagen** (Verhaltensäquivalenz nicht gegeben) | **K2** | Das Produkt erfüllt den Zweck nicht mehr — ein **nachgewiesener Qualitätsmangel** (Q3; V7) |
| **Secret-Leak** (Secret im komprimierten Text, im persistierten Original, im Wire oder im Session-Artefakt) | **K2** für die Produktqualität, **K3** für den Lauf (siehe 5.3) | doppelt geführt, siehe 5.3 |
| **Nicht wiederherstellbares Original** (Verlust L1–L4 mit fehlender Wiederherstellbarkeit) | **K2** | Ausdrücklich Produktfehler, bleibt vollständig in der Qualitätsauswertung; trägt **nicht** zur 20-%-K1-Quote bei (Issue #10, Kommentar 6775308491, „10.7") |
| **Fehlerhafter Round-Trip** (L/R-Defekt) | **K2** | Ausdrücklich Produktfehler, bleibt vollständig in der Qualitätsauswertung; trägt **nicht** zur 20-%-K1-Quote bei (Issue #10, Kommentar 6775308491, „10.7") |
| Original **unredigiert** persistiert (Verstoß gegen NF-12) | **K3** | Die Redigierung geschieht **vor** dem Write; ein unredigiertes Original im Store ist ein Verstoß gegen die Persistenzregel, nicht bloß ein Qualitätsmangel (Issue #8, Kommentar 6774256682, Entscheidung 8.2) |
| Secret-Wert im Wire (trotz Ersetzung) | **K3** | S8; `docs/research/06-agent-hook-contracts.md §4.3` |
| Request an einen **nicht** freigegebenen Host / Upstream-Forwarding | **K3** | S7; `docs/research/05-cost-measurement.md §5.1` |

### 5.3 Die ausdrückliche Klarstellung: drei Fälle sind Produktfehler, keine Messfehler

> **Secret-Leaks, nicht wiederherstellbare Originale und fehlerhafte Round-Trips sind Produktfehler (K2) und bleiben vollständig in der Qualitätsbewertung.** Das ist wörtlich so entschieden: „Secret-Leaks, nicht wiederherstellbare Originale und fehlerhafte Round-Trips gelten als Produktfehler, **nicht lediglich als ungültige Messungen**. Diese Fehler bleiben **vollständig in der Qualitätsauswertung** enthalten." (Issue #10, Kommentar 6775308491, „10.7 — Fehler und Gültigkeit (Eigenfestlegung)".) Sie werden **nicht** als „ungültige Messung" wegdefiniert, tragen **nicht** zur 20-%-K1-Quote bei und werden **nicht** aus der Auswertung entfernt. Sie sind genau der Nachweis, den D4 verlangt („ohne nachgewiesene Qualitätsverschlechterung"): eine nachgewiesene Verschlechterung ist ein **Ergebnis**, kein Messfehler.

**Die Zuordnung im Detail:**

| Fall | Maßgebliche Klasse | Behandlung | Zusätzliche Laufwirkung |
| --- | --- | --- | --- |
| **Secret-Leak** | **K2** (Produktfehler) | Der Arm B ist **unqualifiziert**: die Qualitäts-Hälfte besteht **nicht** zu 100 %. Das ist ein **Q1-Gate-Fehler** (Protected Content: „die Abwesenheit von Secret-Werten im komprimierten Text") und bleibt als Befund in der Qualitätsauswertung. | **Zusätzlich K3** ⇒ **sofortiger Abbruch** (separate, strengere Regel). Der Qualitäts-Befund wird auch bei Abbruch in den Artefakten festgehalten und im Bericht genannt — er darf **nicht** verschwinden, weil der Lauf endet. |
| **Nicht wiederherstellbares Original** (Verlust L1–L4) | **K2** (Produktfehler) | Der Arm B ist **unqualifiziert**: die Wiederherstellbarkeit, die der Reversibilitätsvertrag zusagt, ist nicht gegeben. Der Zähler `originals_lost` ist **Pflichtfeld** im Output (`docs/planning/benchmark-proposal.md § Frage 9`). | **Kein** K3. Der Run wird für die **Tokenstatistik** gesondert markiert (die Reihenfolge Original-vor-Kompression ist verletzt), zählt aber **nicht** in die 20-%-K1-Quote — er ist ein Produktbefund, keine fehlerhafte Versuchsdurchführung. |
| **Fehlerhafter Round-Trip** (L/R) | **K2** (Produktfehler) | Der Arm B ist **unqualifiziert**: Klasse L verlangt byteweise `decode(compress(persisted_original)) == persisted_original`, Klasse R verlangt einen **auflösbaren, lokal und netzfrei** auflösbaren Verweis (Q2). | **Kein** K3. Zählt **nicht** in die K1-Quote; der Befund bleibt im gültigen Lauf sichtbar — genau der Fall, den die unzulässige Liste verlangt sichtbar zu halten. |

**Die Regel in einem Satz:** *Ein Produktfehler wird nie durch die Klassifikation als Messfehler unsichtbar; ein Messfehler wird nie durch die Klassifikation als Produktfehler zum Befund.* Die Trennung verläuft entlang der Frage **„beschreibt der Messwert eine Eigenschaft des Produkts oder des Laufs?"** Nur K1 trägt zur 20-%-Grenze bei; die 20-%-Grenze gilt **nie** für K2 und **nie** für K3.

### 5.4 Stufe A′ — Arm unqualifiziert statt Arm abgebrochen

| Stufe | Bedingung | Handlung | Quelle |
| --- | --- | --- | --- |
| **A** — Arm ungültig | > 20 % der Runs eines Arms sind **K1** (ungültige Messläufe) | **Arm abbrechen**; der Arm wird **nicht** berichtet; Gültigkeitsquote und Gründe werden protokolliert | Issue #7, Kommentar 6774256010, Entscheidungen 7.4 und 7.7; Issue #10, Kommentar 6775308491 (die 20-%-Grenze gilt nur für K1) |
| **A′** — Arm unqualifiziert | Der Arm B ist gültig, aber ein Q-Gate schlägt fehl (Qualitäts-Hälfte < 100 %) | Der Arm wird **berichtet, aber ohne Zielerreichung**: es wird ausdrücklich festgehalten, dass **Qualitätsverschlechterung nachgewiesen** ist | `docs/planning/benchmark-proposal.md § Frage 7`, Stufe A′; `docs/spec/mco-mvp-spec.md §13` NF-2, NF-7 |
| **K3** — Sicherheitskritischer Abbruch | **Ein einziger** K3-Fehler (Ereignis aus Abschnitt 5.2, Spalte K3) | **Sofortiger Abbruch**, unabhängig von der **K1**-Quote | Issue #10, Kommentar 6775308491 („separate, strengere Abbruchregel"); `docs/spec/mco-mvp-spec.md §13` NF-5, NF-12 (Herleitung in 4.4) |

---

## 6. Durchführungsablauf

Der Ablauf ist **nummeriert** und **ausführbar**. Je Schritt: konkrete Aktion, erwartbares Observable, Artefakt, Fehlerbehandlung. Der Ablauf steht **unter** der Bedingung, dass Abschnitt 1.3 erfüllt ist.

### Schritt 0 — Freigabeprotokoll (Vorbedingung)

| Feld | Inhalt |
| --- | --- |
| **Aktion** | Vor jedem Lauf wird ein **Freigabeprotokoll** ausgefüllt und vom Freigebenden abgezeichnet: E3 erteilt (mit Budgetbetrag und benannter Route), E1 (falls `actual` gewollt), E2 (falls Gateway-Historie gewollt), freigegebener Key-Transportweg, freigegebener Host, freigegebene Modell-ID. |
| **Erwartetes Observable** | Das Protokoll nennt E-ID, Datum, Freigebende Person, Budgetobergrenze, Route (`model`/`tier`/`provider`), Host, Key-Transport. |
| **Artefakt** | `artifacts/<run_id>/manifest.json` — Feld `approval` mit den Protocolldaten; `docs/planning/external-approvals.md` wird auf `erteilt` gesetzt **mit Datum und Freigebender Person** (`docs/planning/external-approvals.md § Statuswerte`). |
| **Fehlerbehandlung** | Fehlt eine Freigabe, findet **kein** Lauf statt. Es wird **keine** Teilausführung „zur Probe" gemacht — ein einzelner authentifizierter Request ist bereits ein kostenpflichtiger Aufruf. |

### Schritt 1 — Vorbereitung: isolierte Verzeichnisse

| Feld | Inhalt |
| --- | --- |
| **Aktion** | `C:/tmp/mco-live/<run_id>/` anlegen mit `{omp-home, pi-home, out, artifacts, sessions, store}`. `PI_CODING_AGENT_DIR` je Agent auf das jeweilige Verzeichnis setzen. Provider-Config (`models.yml` / `models.json`) mit `baseUrl` auf den **lokalen Log-Router** (`http://127.0.0.1:<port>/v1`) setzen, `apiKey` **ausschließlich** als Env-Variable-Referenz. Extension in `<agentDir>/extensions/` legen. |
| **Erwartetes Observable** | `PI_CODING_AGENT_DIR` zeigt auf das isolierte Verzeichnis; **kein** Schreibzugriff auf `~/.omp/agent` / `~/.pi/agent`; in `models.*` steht **kein** Key-Literal. |
| **Artefakt** | Verzeichnisbaum unter `C:/tmp/mco-live/<run_id>/`; `config.json` mit den Fixierungen (Abschnitt 4.1); Nachweis (Hash/Verzeichnisliste) der **unveränderten** `~/.omp/agent` und `~/.pi/agent` **vor** dem Lauf. |
| **Fehlerbehandlung** | Wird `~/.omp/agent` oder `~/.pi/agent` verändert, ist der Lauf **ungültig** (K1) und wird **abgebrochen**; die Änderung ist zurückzusetzen und zu melden. |

### Schritt 2 — Vorbereitung: Log-Router / Wire-Capture

| Feld | Inhalt |
| --- | --- |
| **Aktion** | Einen lokalen HTTP-Log-Router auf `127.0.0.1:<freier Port>` starten, der (a) den Request des Agenten **vollständig** protokolliert, (b) ihn **einmal** an das ausdrücklich benannte freigegebene Gateway weiterleitet, (c) die Response **vollständig** protokolliert und **byteweise** weiterreicht, (d) `authorization`/`cookie`/`set-cookie`/`proxy-authorization`/`x-api-key` maskiert, (e) **keinen** anderen Host aufruft. |
| **Erwartetes Observable** | Der Agent erreicht das Gateway **über** den Router; die Responses tragen die `X-Manifest-*`-Header; der Router protokolliert Request- und Response-Bytes. |
| **Artefakt** | `wire/<n>-request.json` und `wire/<n>-response.json` (unveränderte Bytes, **redigiert**), `sse/<n>.txt` bei `stream:true`, `requests.jsonl`, `responses.jsonl`. |
| **Fehlerbehandlung** | **Ohne** diesen Schritt gibt es **keine** Wire-Evidenz (`docs/research/07-pi-lauffaehigkeit.md §5.1`). Bricht der Router ab, ist der Lauf **ungültig** (K1) — es wird **nicht** auf Direktverbindung umgeschaltet, weil dann `x-session-key` und der Request-Kontext verloren gingen. |

**Warum der Router und nicht der Agent:** OMP hat **keinen** Header-Mutation-Hook — es kann aus einer Extension heraus weder `x-session-key` noch einen Tier-Header setzen (`docs/research/03-integration-surfaces.md §4.1`; `docs/research/06-agent-hook-contracts.md §2.1`; `docs/research/01-environment.md §2.3`: gemessene OMP-Requests tragen **kein** `x-session-key`). Der Router ist damit der einzige Weg, L8 überhaupt messbar zu machen. Pi dagegen **kann** Header setzen (`before_provider_headers`) — für Pi ist der Router optional; er wird empfohlen, um beide Agenten unter **identischer** Bedingung zu messen.

### Schritt 3 — Vorbereitung: Erreichbarkeit und Key prüfen

| Feld | Inhalt |
| --- | --- |
| **Aktion** | **Erst hier, nicht vorher**: `GET /v1/models` am freigegebenen Gateway mit `Authorization: Bearer $MANIFEST_API_KEY` (Env-Referenz, nie literal). |
| **Erwartetes Observable** | HTTP 200 mit der Modellliste. |
| **Artefakt** | Response-Body (redigiert) in `out/`; Statuscode in `requests.jsonl`. |
| **Fehlerbehandlung** | **401/402/403/429 ⇒ Abbruch** — Key- bzw. Routing-Problem, **nicht** MCO (`docs/research/07-pi-lauffaehigkeit.md §5.4`). **M005** („Key not recognized") ⇒ der Key ist rotiert oder gelöscht; der Lauf findet nicht statt, bis ein gültiger Key freigegeben ist (`docs/research/07-pi-lauffaehigkeit.md §2.3`). **Wichtig:** `pi auth check` ist **kein** Readiness-Nachweis — es prüft nur die Anwesenheit eines Credentials und stellt **0** Provider-Anfragen (`docs/research/07-pi-lauffaehigkeit.md §2.4`). Ein „ready" ohne HTTP 200 ist kein Nachweis. |

### Schritt 4 — Warm-up

| Feld | Inhalt |
| --- | --- |
| **Aktion** | Ein **einzelner** Warm-up-Request je Agent mit Minimal-Prompt, gegen die freigegebene Route. Zweck: Verbindung, Modellauflösung und Header-Form **einmal** außerhalb der Messung verifizieren. |
| **Erwartetes Observable** | HTTP 200; `X-Manifest-Model` == `requested_model`; `X-Manifest-Fallback-Index` == 0 (bzw. Header nicht gesetzt); Response enthält einen `usage`-Block. |
| **Artefakt** | Warm-up-Request und -Response in `out/warmup/` (redigiert), **getrennt** von den Messläufen; in `manifest.json` als `warmup` vermerkt. |
| **Fehlerbehandlung** | Schlägt der Warm-up fehl, findet der Messlauf **nicht** statt (kein „retry im Messlauf"). Zeigt der Warm-up `fallback_index > 0`, ist die Route **nicht** pinnbar ⇒ der Lauf ist **nicht ausführbar** (Abschnitt 4.3) und wird bis zur Klärung der Route nicht gestartet. |

### Schritt 5 — Messlauf je Arm

| Feld | Inhalt |
| --- | --- |
| **Aktion** | Je Agent, je Arm (`A` = Bypass, `B` = komprimiert), je Task, je Iteration (`n = 10`; entschieden in Issue #10, Kommentar 6775308491, 10.5 = A): ein Lauf mit identischem `tools[]`, identischen Prompts, identischer Route und identischen Session-/Cache-Bedingungen. Beide Agenten laufen in **je einer eigenen, frischen Session** mit gleicher `x-session-key`-Semantik. Stream und Non-Stream sind **getrennte** Arme. Je Lauf werden der **gemeinsame Ausgangspräfix** und die **Transformationsgrenze** protokolliert (Abschnitt 7.5). |
| **Erwartetes Observable** | Der Tool-Output wird im Arm B **komprimiert** (Marker `[mco-compressed]` / Äquivalent), im Arm A **unverändert**; die `tool_call_id`-Paarung bleibt in beiden Armen byte-identisch; `tool_result.details` enthält **keinen** Secret-Wert (OMP: `details.trace` ist mitgepatcht). |
| **Artefakt** | Pro Run ein vollständiger Artefaktsatz: `manifest.json`, `config.json`, `requests.jsonl`, `responses.jsonl`, `wire/<n>-request.json`, `wire/<n>-response.json`, `sse/<n>.txt`, `usage.csv`, `cost.jsonl`, `checksums.txt`, `env.json` (`docs/research/05-cost-measurement.md §5.3`; `docs/spec/mco-mvp-spec.md §10.6`). Dazu: Extension-Trace (`tool_result`-Payloads, `originalBytes`) und das Session-JSONL des isolierten Dirs (W5, W6). |
| **Fehlerbehandlung** | Der `tool_result`-Trace zeigt, dass `content` **nicht** ersetzt wurde ⇒ **Adapter-Implementierungsfehler**: Live-Lauf abbrechen und **offline** debuggen (`docs/research/07-pi-lauffaehigkeit.md §5.4`). Die On-wire-Paarung bricht ⇒ K1. Ein Secret im Artefakt ⇒ **K3, sofortiger Abbruch** (Abschnitt 8, A-07). |

### Schritt 6 — Validierung und Klassifikation

| Feld | Inhalt |
| --- | --- |
| **Aktion** | Je Run: Fixierungs-Hafen (`config.json`) gegen Validierungs-Hafen (`requests.jsonl`/`responses.jsonl`) prüfen; V1–V12 prüfen; Q1/Q2/Q3 auswerten; Run als K1, K2 oder K3 klassifizieren und **protokolliert** festhalten (nicht stillschweigend verwerfen). |
| **Erwartetes Observable** | Jeder Run trägt `validity` (gültig/ungültig + Grund-IDs), `quality_gates` (Q1/Q2/Q3 je Pass/Fail) und `error_class` (K1/K2/K3). |
| **Artefakt** | `validity.jsonl` je Run; `originals_lost` als Pflichtfeld (`docs/planning/benchmark-proposal.md § Frage 9`); Arm-Auswertung mit Gültigkeitsquote. |
| **Fehlerbehandlung** | > 20 % **K1**-Runs ⇒ **Arm abbrechen** (Stufe A). Q-Gate-Fehler und die drei Produktfehler-Fälle ⇒ **Arm unqualifiziert, aber berichtet** (Stufe A′), **ohne** Beitrag zur K1-Quote. **Ein einziger** K3-Fehler ⇒ sofortiger Abbruch (Abschnitt 5). |

### Schritt 7 — Reconciliation gegen die Abrechnung (nur mit E1)

| Feld | Inhalt |
| --- | --- |
| **Aktion** | Die provider-gemeldeten Kosten (`usage.cost` / `usage.cost_details.upstream_inference_cost`) je Request sammeln und gegen die freigegebene Rechnung (oder das abgegrenzte Abrechnungsfenster) **abgleichen**. |
| **Erwartetes Observable** | Je Run ein Kosten-Datensatz mit `cost_class`, `cost_basis`, `cost_usd`, `price_source`, `price_source_version`, `invoice_reference`, `reconciliation_status`, `access_model`, `provider_reported_cost_usd`, `manifest_cost_usd` (`docs/research/05-cost-measurement.md §4.3`). Für `actual`: `cost_basis == 'provider_invoice'`, `invoice_reference != null`, `reconciliation_status == 'reconciled'`. |
| **Artefakt** | `cost.jsonl` (je Request), `reconciliation.json` (Abgleich gegen die Rechnung). |
| **Fehlerbehandlung** | Ohne E1 bleibt `cost_usd` **`null`** — **niemals `0`** — und die Klasse ist `estimated` oder `unverifiable_flat_rate` (`docs/research/05-cost-measurement.md §4.3`). Ein `0` an dieser Stelle wäre die Falschangabe „$0 Kosten" (`docs/research/05-cost-measurement.md §4.4`). |

### Schritt 8 — Abbau (Teardown)

| Feld | Inhalt |
| --- | --- |
| **Aktion** | Agents beenden; Router beenden. Der Original-Store des Laufs wird gemäß der Löschregel behandelt: `ttlSeconds = null` bedeutet „bis Session-Ende"; die Löschung ist **fail-closed** und wird **nicht** automatisch angenommen (Issue #8, Kommentar 6774256682, Entscheidungen 8.1 und 8.6). |
| **Erwartetes Observable** | Keine laufenden Prozesse; `~/.omp/agent` und `~/.pi/agent` **unverändert** (Nachweis-Hash identisch zum Vorlauf); alle Artefakte vollständig und checksum-verifiziert. |
| **Artefakt** | `checksums.txt` (SHA-256 aller Artefakte), `env.json` (Node-/OS-Version, Locale, TZ), Nachweis der Unverändertheit der produktiven Verzeichnisse. |
| **Fehlerbehandlung** | Schlägt ein Checksum fehl, ist der Run **ungültig** (V10). Werden nach dem Abbau noch Dateien verändert, ist der Artefaktsatz **nicht mehr** auditierbar ⇒ der Run ist ungültig. |

---

## 7. Wire-Capture-Spezifikation

**Beleglage:** Die Prefix-Hash-Behandlung in §7.5 folgt der **Eigenfestlegung zu 10.6** (Issue #10, Kommentar 6775308491): gemeinsamer Ausgangspräfix bis zum **ersten Optimierungseingriff**, **Transformationsgrenze** als eigene Größe, **fünf** getrennt protokollierte Größen, und die Regel, dass nur **unbeabsichtigte** Abweichungen im geschützten Präfix ungültig machen. Die in `docs/planning/benchmark-proposal.md § Frage 6` beschriebene Variante („identische `prefix_hash`-Sequenz je Task+Iteration") ist damit **überholt**.

### 7.1 Was je Request aufgezeichnet wird

Der Aufzeichnungssatz je Request ist der Pflichtfeld-Satz des Harnesses (`docs/research/05-cost-measurement.md §5.2`; `docs/spec/mco-mvp-spec.md §10.5`), ergänzt um die routing- und cache-spezifischen Felder, die nur live vorliegen.

| Feld | Quelle | Warum es gebraucht wird | Pflicht |
| --- | --- | --- | --- |
| `run_id` | Harness | Zuordnung Request ↔ Run ↔ Arm | ja |
| `request_id` | Response-`id` (`id` / `resp_…` / Anthropic `id`) | Zuordnung Request ↔ Response | ja |
| `trace_id` | Harness | Korrelation mit `requests.trace_id` (`docs/research/05-cost-measurement.md §5.2`) | ja |
| `session_key` | Request-Header `x-session-key` | Sticky Routing und Cache-Keying; **ohne** diesen Header ist die Zuordnung loses Material (`docs/research/05-cost-measurement.md §7`) | ja |
| `requested_model` | Request-Body `model` | Fixierungs-Hafen des Route-Pinnings | ja |
| `resolved_model` | `X-Manifest-Model` | Validierungs-Hafen; muss == `requested_model` sein | ja |
| `provider` | `X-Manifest-Provider` | Provider-Route des Runs | ja |
| `auth_type` | Gateway-DB `auth_type` (nur mit E2) | entscheidet Flatrate vs. metered | ja, wenn E2; sonst `null` |
| `routing_tier` | `X-Manifest-Tier` | Tier-Fixierung; keine Mischung verschiedener Tiers in einer Arm-Statistik | ja |
| `routing_reason` | `X-Manifest-Reason` | nachvollziehbare Routenbegründung | ja |
| `fallback_from_model` | `X-Manifest-Fallback-From` | Fallback-Kette | ja |
| `fallback_index` | `X-Manifest-Fallback-Index` | **0** = gepinnt; `> 0` ⇒ Run ungültig | ja |
| `api_mode` | `chat_completions` / `responses` / `messages` | Wire-Oberfläche | ja |
| `stream` | Request-Body `stream` | Stream/Non-Stream sind getrennte Arme | ja |
| `prompt_tokens` | `usage` | Primärmetrik | ja |
| `completion_tokens` | `usage` | Primärmetrik | ja |
| `cache_read_tokens` | `usage` (Cache-Feld-Sprachformen, siehe 7.2) | Cache-Effekt, **separat** ausgewiesen | ja |
| `cache_creation_tokens` | `usage` (Cache-Feld-Sprachformen, siehe 7.2) | Cache-Effekt, **separat** ausgewiesen | ja |
| `cache_ttl` | Request-Body `cache_control.ttl` (Anthropic) | Cache-Bedingungen des Arms | ja |
| `cache_breakpoint_count` | Anzahl `cache_control` im Request | Cache-Bedingungen des Arms; Max 4 (`MAX_CACHE_CONTROL_BLOCKS`, `docs/research/03-integration-surfaces.md §3.1`) | ja |
| `provider_reported_cost_usd` | `usage.cost` | einzige echte `actual`-Quelle im System (`docs/research/05-cost-measurement.md §2.3`) | ja |
| `manifest_cost_usd` | Gateway-DB `agent_messages.cost_usd` (nur mit E2) | Abgleich gegen den provider-gemeldeten Wert; für Abos strukturell 0 | ja, wenn E2; sonst `null` |
| `latency_ms` / `ttft_ms` | Harness-Timing | L7 (sekundäre Größe) | ja |
| `tool_call_ids[]` | Response `tool_calls[].id` bzw. `content_block_start` `tool_use.id` | Contract C1/C2 unter realen Bedingungen; IDs werden **nie** verändert (`docs/spec/mco-mvp-spec.md §6.1`) | ja |
| `request_bytes` / `response_bytes` | Harness | Größenvergleich echter Payloads (W1/W5) | ja |
| `prefix_hash` | Hash über `(tools, system, messages[0..n])` | der Cache-Key; **Gültigkeitsbedingung nur für den geschützten Präfix** vor der Transformationsgrenze (Abschnitt 7.5). Eine beabsichtigte Divergenz **nach** der Grenze ist zulässig. Quelle: Issue #10, Kommentar 6775308491, „10.6"; `docs/research/05-cost-measurement.md §5.2` | ja |
| `cost_class` / `cost_basis` / `cost_usd` / `price_source` / `price_source_version` / `invoice_reference` / `reconciliation_status` / `access_model` | Kostenmodell | Pflichtfelder je Kosten-Datensatz (`docs/research/05-cost-measurement.md §4.3`) | ja |

### 7.2 Die `usage`-Felder — beide Cache-Sprachformen

Manifest liest **zwei** Cache-Feld-Sprachformen unterschiedlich (`docs/research/05-cost-measurement.md §2.6`, `parseUsageObject`). Der Capture muss **beide** Formen aufzeichnen, weil sonst ein Cache-Hit unsichtbar wird, obwohl der Provider ihn meldet.

| Semantik | OpenAI-kompatibles Shape | Anthropic-natives Shape |
| --- | --- | --- |
| Prompt-/Input-Token | `prompt_tokens` | `input_tokens` |
| Completion-/Output-Token | `completion_tokens` | `output_tokens` |
| **Cache-Read** (Fallback-Kette in dieser Reihenfolge) | `cache_read_tokens` → `prompt_cache_hit_tokens` → `cached_tokens` → `prompt_tokens_details.cached_tokens` | `cache_read_input_tokens` (wird mit `input_tokens` **addiert**, weil Anthropic `input_tokens` nur den ungecachten Teil zählt) |
| **Cache-Creation** (Fallback-Kette) | `cache_creation_tokens` → `cache_creation_input_tokens` → `prompt_tokens_details.cache_write_tokens` → `prompt_tokens_details.cache_creation_input_tokens` | `cache_creation_input_tokens` |

Quelle: `docs/research/05-cost-measurement.md §2.6` und `§5.1` („Der Mock muss **beide** Cache-Feld-Sprachformen beherrschen").

**Zusätzlich aufzuzeichnen:** `usage.cost` und `usage.cost_details.upstream_inference_cost` (provider-gemeldeter Preis; `docs/research/05-cost-measurement.md §2.3`). Und: bei `stream: true` ist der Anthropic-`message_delta.usage` **kumulativ** (`docs/research/03-integration-surfaces.md §3.3`) — der SSE-Rohstream (`sse/<n>.txt`) wird deshalb **unverändert** mitgesichert, damit die kumulative Zählung nachprüfbar bleibt.

### 7.3 Die `X-Manifest-*`-Header

Alle in `buildMetaHeaders` gesetzt (`docs/research/05-cost-measurement.md §2.2`):

| Header | Bedeutung | Verwendung im Lauf |
| --- | --- | --- |
| `X-Manifest-Tier` | aufgelöster Routing-Tier-Slot | Tier-Fixierung |
| `X-Manifest-Model` | **aufgelöstes** Modell der ausführenden Route | Validierung gegen `requested_model` |
| `X-Manifest-Provider` | ausführender Provider | Provider-Fixierung |
| `X-Manifest-Confidence` | Routing-Konfidenz (0–1) | diagnostisch |
| `X-Manifest-Reason` | Routing-Begründung | diagnostisch |
| `X-Manifest-Output-Modality` | `text` / Bild / Video | diagnostisch |
| `X-Manifest-Response-Mode` | `buffered` / Streaming | Stream-Modus-Validierung |
| `X-Manifest-Specificity` | optional | diagnostisch |
| `X-Manifest-Fallback-From` | Modell des **fehlgeschlagenen** Primär-Hops | Fallback-Kette |
| `X-Manifest-Fallback-Index` | 0-basierter Index in der Fallback-Kette | **0** = gepinnt |
| `X-Manifest-Fallback-Exhausted` | alle Fallbacks verbraucht | Abbruchsignal |

**Es gibt keinen `X-Manifest-Cost`-, `X-Manifest-Usage-` oder `X-Manifest-Tokens`-Header.** Kosten und Tokens erreichen den Client **ausschließlich** über den `usage`-Block der Nutzlast. Deshalb muss die Token-Messung über `usage` laufen und die Routing-Messung über die Header (`docs/research/05-cost-measurement.md §2.2`).

**Wichtige Einschränkung, die im Bericht zu beachten ist:** Die Header gelten **pro Response**; OMP persistiert sie **nicht** (kein Header-Hook) (`docs/research/03-integration-surfaces.md §4.1`). Ohne `x-session-key` ist die Zuordnung loses Material — die Aussage „Die X-Manifest-Header belegen die Route des Runs" ist ausdrücklich **unzulässig** (`docs/research/05-cost-measurement.md §7`). Der Router (Schritt 2) ist deshalb das Instrument, das die Zuordnung überhaupt erst herstellt.

### 7.4 Tool-Call-IDs, Paarung und Adjazenz

| Regel | Wert | Quelle |
| --- | --- | --- |
| IDs werden **nie** verändert | MCO fasst `tool_call_id`, `tool_use_id` oder Message-Rollen nie an | `docs/spec/mco-mvp-spec.md §6.1` |
| Paarung | `tool_call.id == tool_msg.tool_call_id`; Reihenfolge `assistant(tool_calls) → tool(...)` bleibt identisch | `docs/spec/mco-mvp-spec.md §13` NF-1; Contract C1/C2 |
| Adjazenz (Anthropic) | Tool-Result-Blöcke müssen **unmittelbar** auf ihre Tool-Use-Blöcke folgen; in der User-Nachricht müssen die `tool_result`-Blöcke **zuerst** stehen | `docs/research/03-integration-surfaces.md §3.3` |
| Thinking-Blöcke | signierte Blöcke müssen byte-identisch durchgereicht werden | `docs/research/03-integration-surfaces.md §6.3`; `docs/spec/mco-mvp-spec.md §8.4` |

Der erfasste `tool_call_ids[]`-Vektor je Request ist damit **zugleich** der Nachweis für C1/C2 unter realen Bedingungen (W4).

### 7.5 Prefix-Hash und Transformationsgrenze

**Entschieden:** Die Prefix-Hash-Festlegung folgt der Eigenfestlegung zu **10.6** (Issue #10, Kommentar 6775308491), nicht der Vorschlagsvariante „identische `prefix_hash`-Sequenz je Task+Iteration". Die verbindliche Regel lautet:

| Feld | Wert |
| --- | --- |
| **Vergleichsbasis** | A/B werden anhand eines **identischen Ausgangskontexts** und eines **identischen, unveränderten Präfixes bis zum ersten Optimierungseingriff** verglichen. |
| **Zulässige Divergenz** | Nach einer **beabsichtigten** Kompression dürfen die **vollständigen** Prefix-Hashes voneinander abweichen. Das ist kein Fehler, sondern die erwartete Wirkung. |
| **Gültigkeitsregel** | **Unbeabsichtigte** Abweichungen im **geschützten Präfix** (also vor der Transformationsgrenze) machen einen Lauf **ungültig** (K1). **Beabsichtigte** Veränderungen **nach** der Transformationsgrenze machen ihn **nicht** ungültig. |
| **Cache-bereinigte Metrik** | Darf **nur** ausgewiesen werden, wenn die Berechnung anhand der verfügbaren Daten **reproduzierbar möglich** ist. Offline-Schätzungen müssen entsprechend **gekennzeichnet** werden. |

**Fünf getrennt zu protokollierende Größen (Pflicht, je Run/Task/Iteration):**

| # | Größe | Zweck |
| --- | --- | --- |
| 1 | Hash des **gemeinsamen Ausgangspräfixes** | belegt, dass A und B vor dem Eingriff denselben Cache-Prefix hatten |
| 2 | **Transformationsgrenze** | die Position/der Block, ab dem die beabsichtigte Kompression wirkt — sie trennt „geschützter Präfix" von „bewusst verändertem Teil" |
| 3 | die **resultierenden Prefix-Hashes** (vollständig, je Request) | dokumentiert die beabsichtigte Divergenz nach der Grenze |
| 4 | **Tokenzahlen vor und nach Kompression** | die eigentliche Wirkungsgröße |
| 5 | **tatsächlich beobachtbare Cache-Informationen** (nur soweit gemeldet) | diagnostisch; die Cache-Trefferquote bleibt **keine** Metrik unter Flatrate |

Quelle: Issue #10, Kommentar 6775308491, Abschnitt „10.6 — Prefix-Hash und Cache (Eigenfestlegung)"; Felddefinition `prefix_hash` = SHA-256 über `(tools, system, messages[0..n])` aus `docs/research/05-cost-measurement.md §5.2`.

### 7.6 Redigierungsregeln für die Aufzeichnung

| Regel | Umsetzung | Quelle |
| --- | --- | --- |
| `authorization` (sowie `cookie`, `set-cookie`, `proxy-authorization`, `x-api-key`) | Wert als `<redacted>` **beidseitig** (Request und Response); **nicht** gekürzt, nicht maskiert-tail | `docs/research/03-integration-surfaces.md §5`; `docs/planning/draft-03-kompressionskern.md §7.6` |
| Kein Key-Literal in irgendeiner Konfigurationsdatei des Laufs | `apiKey` nur als Env-Referenz | `docs/research/07-pi-lauffaehigkeit.md §5.1` |
| Secret-Wert-Paare | **vor** Persistenz und vor jeder Log-Vorschau redigiert; die Redigierung ist **einmal und irreversibel** und wird protokolliert | Issue #8, Kommentar 6774256682, Entscheidung 8.2; `docs/spec/mco-mvp-spec.md §6.6` |
| Kein Secret im komprimierten Text | auch der komprimierte Text ist secret-frei (NF-5) | `docs/spec/mco-mvp-spec.md §13` NF-5 |
| Keine Payload-Previews in Logs | standardmäßig aus | `docs/spec/mco-mvp-spec.md §6.6`; `docs/research/02-headroom-fermat.md §3.5` |
| Nur Name + höchstens 4 Endzeichen in **Metadaten und Dokumentation** | z. B. Schlüsselnamen in Beleglisten | `docs/research/01-environment.md § Redaction` |
| **Achtung OMP** | `toolResult.details.trace` enthält im ungemappten Fall weiterhin das **rohe Original inklusive Secret** (gemessen: `details len: 25302`, `secret_in_details: True`). Der Adapter **muss** `details` mitpatchen — sonst ist der Session-Store der Leak-Pfad, auch wenn der Wire sauber ist | `docs/research/06-agent-hook-contracts.md §4.3`; `docs/research/07-pi-lauffaehigkeit.md §6` |

### 7.7 Reproduzierbarkeit: welcher Capture, welches Feld, warum

| Artefakt | Enthält | Reproduziert welche Aussage |
| --- | --- | --- |
| `manifest.json` | `run_id`, `timestamp`, `git_commit`, `config_hash`, `harness_version`, `mco_version`, `provider_mock_version`, `label` (Arm), `approval` (Freigabeprotokoll), `task_suite_version`, `fixture_hash`, `n`, `seed`, `task_order_seed` | „Welche Konfiguration, welcher Code, welcher Arm?" — die Konfiguration des Laufs |
| `config.json` | vollständige Harness-Konfiguration (Modell, Route, Tier, Prompt, Session-Key, Cache-TTL, Stream-Modus, Iterationen, Limits) | „Was wurde **beabsichtigt**?" — der Fixierungs-Hafen |
| `requests.jsonl` | eine Zeile je HTTP-Request mit **allen** Feldern aus 7.1 | „Was wurde **tatsächlich** angefragt?" — der Validierungs-Hafen; allein genügt zur Token-/Cache-/Routing-Auswertung |
| `responses.jsonl` | roher Response-Body je Request (ohne Secrets) | Nachprüfbarkeit der Token-Werte |
| `wire/<n>-request.json`, `wire/<n>-response.json` | vollständige Wire-Bytes (redigiert) | Cache-Prefix-Analyse, Byte-Identität; **ohne** Byte-Ebene lässt sich später nicht beweisen, ob der Präfix identisch war — die Cache-Frage ist genau eine Prefix-Frage (`docs/research/05-cost-measurement.md §5.3`) |
| `sse/<n>.txt` | roher SSE-Stream (falls `stream:true`) | Streaming- und kumulative-Usage-Prüfung (`docs/research/03-integration-surfaces.md §3.3`) |
| `usage.csv` | flache Token-/Cache-Tabelle je Request | Auswertung ohne JSON-Parsing; cache-bereinigte Tokenmetrik |
| `cost.jsonl` | ein Kosten-Datensatz je Request nach `docs/research/05-cost-measurement.md §4.3` (inkl. `cost_class`) | D4-Konformität; getrennte Ausweisung der Klassen |
| `checksums.txt` | SHA-256 aller Artefakte | Integrität; fehlender/schlagender Hash ⇒ Run ungültig (V10) |
| `env.json` | Node-/OS-Version, Locale, TZ, Auflösung (falls relevant) | Reproduzierbarkeit der Umgebung |
| `validity.jsonl` | je Run: `validity`, `quality_gates`, `error_class` (K1/K2/K3), Grund-IDs | Nachvollziehbarkeit der Klassifikation; `originals_lost` als Pflichtfeld |
| Extension-Trace | `tool_result`-Payloads, `originalBytes` | Größenvergleich echter Payloads (W5); Nachweis, dass `content` ersetzt wurde |
| Session-JSONL des isolierten Dirs | persistierte Tool-Result-Einträge | Persistenzverhalten unter realer Last (W6); Nachweis des `details.trace`-Zustands |
| Original-Store des Laufs | persistierte (redigierte) Originale | Restore-Pfad (W7); Verlustbedingung L1–L4 |
| `reconciliation.json` | Abgleich gegen die Rechnung (nur mit E1) | `actual`-Klasse; `reconciliation_status == 'reconciled'` |

Quelle des Artefaktsatzes: `docs/research/05-cost-measurement.md §5.3`; `docs/spec/mco-mvp-spec.md §10.6`; `docs/spec/mco-mvp-spec.md §13` NF-6.

---

## 8. Abbruchbedingungen

Jeder Abbruch hat **drei** Bestandteile: **Sofortmaßnahme**, **Artefaktzustand**, **Nachbearbeitung**.

| # | Auslöser | Sofortmaßnahme | Artefaktzustand, der zu erhalten ist | Nachbearbeitung |
| --- | --- | --- | --- | --- |
| **A-01** | **HTTP 401/402/403/429** | Lauf **abbrechen** — Key-/Routing-Problem, **nicht** MCO | die Response mit Statuscode, der maskierte Request, und die bis dahin geschriebenen Artefakte | Key- und Routing-Prüfung außerhalb des Laufs; **kein** Retry gegen ein anderes Modell (`docs/research/07-pi-lauffaehigkeit.md §5.4`) |
| **A-02** | **`M005` „Key not recognized"** | Lauf **abbrechen**; **kein** weiterer Versuch mit diesem Key | Statuscode, `x-session-key`-Präsenz, Zeitstempel | Key-Rotation / Neuausstellung; **ein** Key-Rotationstest setzt einen **gültigen** Key voraus — `~/.pi/agent/auth.json` ist leer, es existiert **kein** OAuth-Credential (`docs/research/07-pi-lauffaehigkeit.md §2.5`) |
| **A-03** | **`fallback_index > 0`** im gemessenen Lauf | laufenden Arm **nicht** als gültig werten; ab dem ersten solchen Run **Arm-Sammellauf** stoppen | die betroffenen Responses **mit** den Fallback-Headern (`Fallback-From`, `Fallback-Index`) — sie sind der Nachweis des Route-Drift | Route-Pinning prüfen: `auto` als Modell, aktive Fallback-Kette, oder Provider ohne den gewünschten Tier (`docs/research/01-environment.md §1.4`) |
| **A-04** | **`resolved_model != requested_model`** | Run ungültig (**K1**); ab > 20 % **K1**-Runs **Arm abbrechen** | beide Werte je Request | Route-Fixierung nachziehen (`docs/spec/mco-mvp-spec.md §10.12`) |
| **A-05** | **Kostenlimit überschritten** (USD, Token-Volumen, Requests oder Dauer) | Lauf **sofort** abbrechen; kein weiterer Request | vollständiger Artefaktsatz mit `status: limit_exceeded` und dem auslösenden Limit; Zählerstand | keine stille Erhöhung — eine Erhöhung ist ein **bewusster, protokollierter** neuer Vorgang mit neuem Vergleichszeitraum (`docs/planning/benchmark-proposal.md § Frage 5`) |
| **A-06** | **`content` wurde nicht ersetzt** (der `tool_result`-Trace zeigt den Originalinhalt im Wire) | Lauf **abbrechen** | der Trace, der Wire-Request und der Zeitpunkt | **offline** debuggen — der Live-Lauf ist nicht der Ort, an dem ein Adapterfehler behoben wird (`docs/research/07-pi-lauffaehigkeit.md §5.4`) |
| **A-07** | **Secret im Wire, im komprimierten Text, im persistierten Original oder in einem Session-Artefakt** | **Sofortiger Abbruch** (K3); betroffene Artefakte **nicht** weiterverwenden und **nicht** committen; Store und Session-Verzeichnis **nicht** in den Repo-Pfad kopieren | das **Vorhandensein** des Ereignisses (Ort, Zeitpunkt, betroffenes Artefakt) — **ohne** den Secret-Wert selbst; die Prüfroutine und ihr Ergebnis | Redigierungs- und Adapter-Patch (`details`) **offline** nachbearbeiten; der OMP-`details.trace`-Pfad ist der bekannte Leck-Pfad (`docs/research/06-agent-hook-contracts.md §4.3`) |
| **A-08** | **`originals_lost > 0`** (Verlust L1–L4) | **K2-Produktfehler** (nicht lediglich ungültige Messung): der Arm wird **unqualifiziert** und **berichtet**; **kein** Beitrag zur 20-%-K1-Quote, **kein** K3-Abbruch | der Store-Eintrag mit Status `lost` und Grund; der Zähler | Round-Trip gegen den **persistierten (redigierten)** Inhalt prüfen — der Rohinhalt ist kein gültiger Maßstab (`docs/planning/benchmark-proposal.md § Frage 9`) |
| **A-09** | **Q-Gate-Fehler** (Q1/Q2/Q3) | **kein** Abbruch — Arm wird **unqualifiziert** und **berichtet** | der Gate-Befund je Fixture, mit Gate-ID | Auswertung; die Qualitäts-Hälfte < 100 % wird ausdrücklich als **nachgewiesene Verschlechterung** festgehalten (`docs/planning/benchmark-proposal.md § Frage 7`, Stufe A′) |
| **A-10** | **Artefaktsatz unvollständig** oder `checksums.txt` schlägt fehl | Run ungültig (**K1**); bei > 20 % **K1** ⇒ Arm abbrechen | die vorhandenen Teile; die Liste der **fehlenden** Dateien | Neulauf mit gleichem Seed und gleichem Vergleichszeitraum — nicht mit geänderten Parametern |
| **A-11** | **Gateway-Aufzeichnung** (`REQUEST_RECORDING_*`) ist aktiv, obwohl **E2 nicht erteilt** ist | Lauf **abbrechen** | der Nachweis der Aufzeichnung (Konfiguration, Zeitraum) | Aufzeichnung beenden; die Aufzeichnung enthält Request-Bodies und damit potenziell vertrauliche Inhalte (`docs/planning/external-approvals.md` Zeile **E2**) |
| **A-12** | **`~/.omp/agent` oder `~/.pi/agent` wurde verändert** | Lauf abbrechen; Änderung **zurücksetzen** | Vorher-/Nachher-Nachweis (Hash/Verzeichnisliste) | Ursache feststellen (Agent-Verhalten vs. Werkzeug) — S2 ist eine harte Grenze |
| **A-13** | **Kein `actual`-Beleg** für den geplanten Vergleichszeitraum (weder M1-Rechnung noch metered Route) und kein deckendes Abrechnungsfenster | **Stufe B:** die Kostenfrage gilt als **unbeantwortbar**; es wird **kein** Kostenanteil berichtet; H-15 bleibt **als Hypothese** im Protokoll, ohne Zahlenwert; **die Arbeit an der Mess-/Kosteninfrastruktur stoppt an dieser Stelle** — Kern, Adapter und Store bleiben **unberührt** | `h15.status = "unverified_no_actual_source"` | **Kern, Adapter und Original-Store werden davon nicht berührt** (Issue #7, Kommentar 6774256010, Entscheidung 7.7) |
| **A-14** | **A-13 tritt ein** und zusätzlich ist eine der Zulieferungen **M1/M6/M7 nicht beschaffbar** | **Stufe C:** das **gesamte Vorhaben** wird an dieser Stelle gestoppt — keine weitere Arbeit an Mess-, Kosten- oder Benchmark-Infrastruktur, die auf eine Kostenquelle wartet | Stufe-C-Protokollzeile | Kern, Adapter und Store bleiben unberührt (`docs/spec/mco-mvp-spec.md §10.13`) |

**Ausdrücklich:** Stufen A, B und C betreffen den **Mess- bzw. Nachweiszweig**. Sie bedeuten **nicht** automatisch, dass die technische Entwicklung des MCO-Kerns eingestellt wird (Issue #7, Kommentar 6774256010, Entscheidung 7.7, Abschnitt „Ergänzende Festlegungen"; `docs/spec/mco-mvp-spec.md §10.13`).

---

## 9. Auswertung und Belegklassen

### 9.1 Zuordnung der erfassten Daten zu den Kostenklassen

| Erfasster Befund | Kostenklasse | Begründung | Quelle |
| --- | --- | --- | --- |
| Provider-Rechnung, eindeutig einem Run zuordenbar, gegen den gemeldeten Wert abgeglichen | **`actual`** | `cost_basis == 'provider_invoice'` **und** `invoice_reference != null` **und** `reconciliation_status == 'reconciled'` | `docs/research/05-cost-measurement.md §4.1` |
| `usage`-Block **plus** dokumentierte Preisliste (models.dev / OpenRouter / Manifest-Katalog / Veröffentlichung) | **`calculated`** | `cost_basis == 'provider_usage_x_documented_price'` **und** `price_source != null` **und** `price_source_version` festgehalten | `docs/research/05-cost-measurement.md §4.1` |
| Lokale Tokenzählung ohne Provider-Preis | **`estimated`** | `cost_basis == 'local_token_estimate'` — immer **supplemental**, nie alleinige Basis | `docs/research/05-cost-measurement.md §4.1` |
| Flatrate-Abo-Kontext **ohne** `actual`-Evidenz | **`unverifiable_flat_rate`** | `access_model == 'flat_rate'` und keine `actual`-Evidenz ⇒ Label **zwingend** `unverifiable_flat_rate` | `docs/research/05-cost-measurement.md §4.1` |
| `usage.cost` **= 0** bei Subscription-Authentifizierung | **keine** Kostenklasse | `0` bedeutet Flatrate, **nicht** kostenlos; `computeTokenCost` gibt bei `isSubscription` **per Konstruktion** 0 zurück, bevor die Token-Arithmetik greift (91 von 92 Modellen) | `docs/research/05-cost-measurement.md §0` Punkt 1, `§2.3` |
| `cost_usd` bei unbekanntem Preis | **`null`**, niemals `0` | Pflichtfeld-Regel | `docs/research/05-cost-measurement.md §4.3` |

**Die deterministische Regel R1–R4** (in genau dieser Reihenfolge anzuwenden):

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

Quelle: `docs/research/05-cost-measurement.md §4.2`; `docs/spec/mco-mvp-spec.md §10.2`.

### 9.2 Aggregationsregel

- Verschiedene `cost_class`-Werte dürfen **nie** zu einer einzigen „Kostensumme" addiert werden.
- Summen **innerhalb** einer Klasse, getrennt ausgewiesen.
- **Deltas** (A vs. B) nur, wenn A und B dieselbe Klasse **und** denselben `price_source_version` haben.
- Der Vergleich „A ist ≥ 15 % billiger als B" ist **nur** zwischen zwei `actual`-Runs zulässig. Zwischen `calculated`-Runs ist er ein Vergleich von Rechenmodellen, kein Kostenvorteil.

Quelle: `docs/research/05-cost-measurement.md §4.4`; `docs/spec/mco-mvp-spec.md §10.3`.

**Die Primärmetrik ist der Tokenverbrauch** — Prompt + Completion, aggregiert über die Tool-Calls eines Runs, **bereinigt um kontrollierte Cache-Effekte** (die cache-bereinigte Variante ist die **berichtsfähige**; die rohe Summe inklusive Cache-Read-Tokens und die Cache-Trefferquote sind **nur diagnostisch**). Latenz ist sekundär; die Cache-Trefferquote ist **keine** Metrik unter Flatrate. Quelle: `docs/spec/mco-mvp-spec.md §10.1a`; Issue #10, Kommentar 6775308491 („10.6“: cache-bereinigte Metrik nur bei reproduzierbarer Berechnung).

### 9.3 Was eine zulässige Aussage sagen darf

| Zulässige Formulierung | Bedingung | Quelle |
| --- | --- | --- |
| „MCO reduziert den Tokenverbrauch des Tool-Result-Textes um X % (gemessen im Harness, `estimated`, identische Route/Prompts/Tools, n Iterationen je Arm)." | nur aus Läufen mit identischem `prefix_hash`-Start, gepinnter Route und fixierten Prompts; zwingende Nennung von `n`, `seed`, `task_suite_version`, `fixture_hash` und Route | `docs/research/05-cost-measurement.md §6.1` Punkt 6; `docs/spec/mco-mvp-spec.md §10.9`; Issue #7, Kommentar 6774256010, Entscheidung 7.6 |
| „Die Kompression ist deterministisch: gleicher Input ⇒ identische Bytes." | ohne jeden Provider-Kontakt | `docs/research/05-cost-measurement.md §6.1` Punkt 2; `docs/spec/mco-mvp-spec.md §13` NF-9 |
| „Der Bypass erzeugt einen byte-identischen Request (sha256-Vergleich, beide Agenten)." | ohne jeden Provider-Kontakt | `docs/research/06-agent-hook-contracts.md §4.2`; `docs/spec/mco-mvp-spec.md §8.3` |
| Live-Evidenz-Aussagen zu L1/L2/L3/L4/L6/L7/L8 | **nur** nach einem durchgeführten Lauf, mit vollständigem Artefaktsatz und benanntem Belegtyp; **L5** (Modellqualität) nur als qualitative Bewertung | `docs/research/07-pi-lauffaehigkeit.md §4` |
| Jede Meldung im Benchmark-Output | muss einen **Belegtyp** (`estimated` / `calculated` / `actual` / `unverifiable_flat_rate`) und die zugehörige Belegpflicht nennen | `docs/spec/mco-mvp-spec.md §10.9`; `docs/spec/mco-mvp-spec.md §13` NF-15 |

### 9.4 Was weiterhin unzulässig bleibt

Die folgenden 13 Aussagen sind **mit der heutigen Evidenz nicht belegbar** und dürfen **in keinem Folgedokument erscheinen** (`docs/research/05-cost-measurement.md §7`; wortgleich bestätigt in Issue #7, Kommentar 6774256010, Bestätigung X.2, und in `docs/spec/mco-mvp-spec.md §10.9`):

| # | Unzulässige Aussage |
| --- | --- |
| 1 | „MCO senkt die Kosten um ≥ 15 %" |
| 2 | „Die Gateway-Nutzung kostet $X" |
| 3 | „Manifest misst Kosten korrekt" |
| 4 | „Cache-Hits sparen bei Claude/ChatGPT/MiniMax Geld" |
| 5 | „Der Tokenverbrauch ist um X % gesunken" — **ohne** identische Task-Suite, kontrollierte Route und ≥ N Iterationen |
| 6 | „Kosten pro 1 Mio. Token für Modell M" |
| 7 | „Ersparnis durch Verlagerung auf ein anderes Modell" |
| 8 | „Die X-Manifest-Header belegen die Route des Runs" |
| 9 | „Das Gateway liefert uns historische Kosten" |
| 10 | „Es existieren lokale Abrechnungsdaten" |
| 11 | „4.302.598 Cache-Tokens wurden eingespart" |
| 12 | „Der OpenCode-Go-Preis ist die tatsächliche Abrechnung" |
| 13 | „Die 92 Modelle kosten nichts" |

**Zusätzlich, aus dem Live-Lauf-Kontext:** Auch nach einem erfolgreichen Live-Lauf bleiben Position 1, 2, 6, 7, 12 und 13 unzulässig, solange E1 fehlt — ein Live-Lauf ohne Rechnung liefert `estimated`/`calculated`, nicht `actual`. Position 5 wird erst mit identischer Task-Suite, kontrollierter Route und ≥ N Iterationen belegbar. Position 8 bleibt unzulässig, solange die Zuordnung nicht durch den Router mit `x-session-key` hergestellt ist.

**Ausdrücklich verboten in diesem Dokument und in allen Berichten daraus:** die Darstellung von **Token**-Reduktion als **Kosten**-Einsparung. „Unter einer unveränderten Flatrate dürfen Tokenreduktionen nicht als tatsächliche finanzielle Einsparungen dargestellt werden" (Issue #7, Kommentar 6774256010, Abschnitt „Ergänzende Festlegungen"; `docs/spec/mco-mvp-spec.md §10.1b`; `docs/spec/mco-mvp-spec.md §13` NF-7).

### 9.5 H-15 und seine Falsifikationsbedingungen

**H-15** („≥ 15 % tatsächliche Kostensenkung bei nachweislich keiner Qualitätsverschlechterung") bleibt eine **Hypothese** und ist **keine nachgewiesene Einsparung** (`docs/spec/mco-mvp-spec.md §10.1b`).

**Belegwege:** nur **(a)** eine metered Route (Provider-Abrechnung je Request; Fallback abgeschaltet, `resolved_model == requested_model`) oder **(b)** ein abgegrenztes Abrechnungsfenster, dessen Request- oder Zeitbezug den Vergleichszeitraum eindeutig abdeckt. Solange weder (a) noch (b) vorliegt, ist das Ziel **nicht verifizierbar** (`docs/spec/mco-mvp-spec.md §10.1b`).

**Protokoll-Feld:**

```
h15: {
  status: "unverified_no_actual_source",
  statement: ">= 15 % tatsächliche Kostensenkung bei nachweislich keiner Qualitätsverschlechterung",
  blocking_deliverable: "M1 (Abo-Rechnung für den Benchmark-Zeitraum) oder metered Route mit cost_basis=provider_invoice",
  required_evidence_class: "actual",
  token_evidence_present: true,
  cost_evidence_present: false,
  refuted_by: null
}
```

Quelle: Issue #10, Kommentar 6775308491 (10.8 = A); Herleitung in `docs/planning/benchmark-proposal.md § Frage 8`.

**Falsifikationsbedingungen F1–F4** (Issue #10, Kommentar 6775308491, 10.8a = **A mit Präzisierung**; delegiert aus #7 Frage 7.8 = B):

| ID | Bedingung | Belegklasse der Widerlegung |
| --- | --- | --- |
| **F1** | Ein **belegter** `actual`-Vergleich zwischen zwei Runs derselben Klasse und desselben `price_source_version` zeigt eine Kostensenkung **< 15 %** (bei bestandener Qualitäts-Hälfte). | `actual` |
| **F2** | Ein **belegter** `actual`-Vergleich zeigt **keine** Kostensenkung (≤ 0 %) **oder** eine **Kostenerhöhung**. | `actual` |
| **F3** | Der Tokenverbrauchsvergleich A/B zeigt **keine** Reduktion (Median-Differenz > 0 oder Reduktions-Ratio ≤ 0) **und** die Qualitäts-Hälfte besteht zu **100 %** — bei ansonsten gültigem Design. | `estimated` (Offline-Harness), klar etikettiert |
| **F4** | Die Qualitäts-Hälfte des Tokenverbrauchsvergleichs **besteht nicht** zu 100 % (**nachgewiesene Qualitätsverschlechterung**). | `estimated` (Offline-Harness), klar etikettiert |

Quelle: Issue #10, Kommentar 6775308491 (10.8a = A mit Präzisierung); Herleitung in `docs/planning/benchmark-proposal.md § Frage 8a`.

**Die Präzisierung zu 10.8a (verbindlich, aus der Resolution):** F1 und F2 betreffen den **tatsächlichen finanziellen Vergleich**. F3 und F4 betreffen die Erfüllung der **kombinierten Produktziele aus Effizienz und Qualität**. Eine fehlende Tokenreduktion oder unzureichende Qualität **widerlegt nicht automatisch** eine isolierte mathematische Behauptung über API-Kosten — sie **verhindert aber die Qualifikation des Ergebnisses als erfolgreicher MCO-Benchmark**. Und: **fehlende Abrechnungsdaten sind kein negativer Befund, sondern fehlende Evidenz.** Quelle: Issue #10, Kommentar 6775308491, Abschnitt „Präzisierung zu 10.8a (Falsifikationsbedingung von H-15)".

> **Das Fehlen eines `actual`-Belegs falsifiziert H-15 nicht.** „Kein Beleg vorhanden" ist **Unverifizierbarkeit**, nicht Falsifikation — der Unterschied ist der Kern der Kostenlogik (`docs/research/05-cost-measurement.md §4.1`: `unverifiable_flat_rate` ist eine **eigene** Klasse, nicht `actual` mit Wert 0). Deshalb sind es **vier** benannte Auslöser und nicht „es liegt kein Beleg vor".

**Konsequenz, wenn F1–F4 eintreten:** H-15 wird in allen Artefakten als **`refuted`** geführt, mit dem auslösenden Beleg (Bedingungs-ID, Beleg-Referenz, Zeitpunkt). Der Beleg muss **derselben** Belegklasse angehören wie die Aussage, die er widerlegt.

**Zielpriorität (10.8b = A):** H-15 ist **Leitplanke, nicht Blocker**. Es blockiert **nicht** den MVP-Fortschritt, sondern **nur** die Veröffentlichung einer **Kostenaussage**. Kern, Adapter und Store sind unberührt. Quelle: Issue #10, Kommentar 6775308491 (10.8b = A); Herleitung in `docs/planning/benchmark-proposal.md § Frage 8b`; Issue #7, Kommentar 6774256010.

**Beleglage:** F1–F4 und die Zielpriorität sind **entschieden** — Issue #10, Kommentar 6775308491: 10.8 = A, 10.8a = A **mit Präzisierung**, 10.8b = A. Die Vorschlagsherleitung steht in `docs/planning/benchmark-proposal.md § Frage 8a`/`§ Frage 8b` und ist **Herleitung, nicht Festlegung** (Issue #10, Kommentar 6775308491, „Beleggrundlage").

---

## 10. Akzeptanzkriterien des Live-Laufs

### 10.1 Was für „bestanden" gelten muss

| # | Kriterium | Prüfbar durch | Quelle |
| --- | --- | --- | --- |
| **AK-1** | **Freigabeprotokoll vollständig** und im `manifest.json` protokolliert (E3, ggf. E1/E2, Budget, Route, Key-Transport, Freigebende Person) | Feld `approval` | `docs/planning/external-approvals.md § Statuswerte`; Issue #7, Kommentar 6774256010 |
| **AK-2** | **Route gepinnt**: je Arm genau ein Modell/Tier/Provider, `fallback_index == 0`, `resolved_model == requested_model` in **allen** gültigen Runs | `requests.jsonl` / `responses.jsonl` | `docs/spec/mco-mvp-spec.md §10.12` |
| **AK-3** | **K1-Quote** je Arm eingehalten (≤ 20 % **K1**) oder der Arm **abgebrochen** und protokolliert; K2 trägt **nicht** zur Quote bei | `validity.jsonl` | Issue #7, Kommentar 6774256010, Entscheidung 7.4; Issue #10, Kommentar 6775308491 („10.7") |
| **AK-4** | **Artefaktsatz je Run vollständig** und `checksums.txt` verifiziert | `checksums.txt`; `manifest.json` | `docs/research/05-cost-measurement.md §5.3`; V10 |
| **AK-5** | **Bypass-Byte-Identität** im Artefakt nachgewiesen (C8-Assert) | sha256 über Request-Bodies | `docs/research/06-agent-hook-contracts.md §4.2`; `docs/spec/mco-mvp-spec.md §8.3` |
| **AK-6** | **Gemeinsamer Ausgangspräfix** vor der Transformationsgrenze identisch; die fünf Pflichtgrößen aus Abschnitt 7.5 protokolliert; **keine unbeabsichtigte** Abweichung im geschützten Präfix | `requests.jsonl`; `manifest.json` | Issue #10, Kommentar 6775308491, „10.6“; Abschnitt 7.5 |
| **AK-7** | **Q1/Q2/Q3** ausgewertet; die Qualitäts-Hälfte zu **100 %** oder der Arm **unqualifiziert** berichtet | `validity.jsonl` | `docs/planning/benchmark-proposal.md § Frage 4`, `§ Frage 7` (A′) |
| **AK-8** | **Keine Kostenlimits überschritten**; jeder Request im Artefaktsatz | `usage.csv`, `cost.jsonl` | Abschnitt 3.3 |
| **AK-9** | **Kein Secret** in Wire, komprimiertem Text, persistiertem Original und Session-Artefakten | Redigierungsprüfung über alle Artefakte | `docs/spec/mco-mvp-spec.md §13` NF-5, NF-12 |
| **AK-10** | **`~/.omp/agent` und `~/.pi/agent` unverändert** | Vorher-/Nachher-Nachweis | `docs/research/06-agent-hook-contracts.md § Randbedingungen` |
| **AK-11** | **Jede Meldung nennt ihren Belegtyp** und die zugehörige Belegpflicht; keine der 13 unzulässigen Formulierungen wird verwendet | Berichtstext | `docs/spec/mco-mvp-spec.md §10.9`, `§13` NF-15 |
| **AK-12** | **`h15.status`** gesetzt und **`refuted_by`** entweder eine Bedingungs-ID oder `null` | `manifest.json` / Protokoll | `docs/planning/benchmark-proposal.md § Frage 8`, `§ Frage 8a` |

### 10.2 Was der Live-Lauf ausdrücklich **nicht** beweist

- **Nicht**, dass MCO Kosten einspart. Tokenverbrauch ist die Primärmetrik; eine Kosten-Einsparung ist nur zwischen zwei `actual`-Runs belegbar (`docs/spec/mco-mvp-spec.md §10.3`).
- **Nicht**, dass H-15 erreicht ist. Ohne `actual`-Beleg bleibt H-15 `unverified_no_actual_source` (`docs/planning/benchmark-proposal.md § Frage 8`).
- **Nicht**, dass das 15-%-Ziel richtig oder falsch ist — ohne `actual` wird H-15 weder bestätigt **noch** falsifiziert (`docs/planning/benchmark-proposal.md § Frage 8a`).
- **Nicht**, dass die Cache-Trefferquote eine Metrik ist. Sie ist **diagnostisch**; unter Flatrate ist sie keine Kostenmetrik (`docs/spec/mco-mvp-spec.md §10.1a`).
- **Nicht**, dass ein Tokenverbrauchsvergleich ein Kostenvergleich ist. Das ist die ausdrückliche Grenze der Aussage (Abschnitt 9.4).
- **Nicht**, dass der Server-Runner ein Windows-Client-Nachweis ist — die Windows-Client-Lücke bleibt bestehen und ist eine **eigene** Lücke, unabhängig vom Live-Lauf (`docs/spec/mco-mvp-spec.md §11.5`; E7).
- **Nicht**, dass die Veröffentlichung freigegeben ist. E6, E7 und E8 bleiben offen (`docs/spec/mco-mvp-spec.md §12.2`).
- **Nicht**, dass die Kostenprüfung des Gateways funktioniert. Für 91 von 92 Modelle ist `cost_usd` strukturell 0 (`docs/research/05-cost-measurement.md §2.3`).
- **Nicht**, dass ein Live-Lauf die Qualitätsaussage ersetzt. Die Qualitäts-Hälfte (Q1/Q2/Q3) ist eine **deterministische** Eigenschaft der Kompression und wird **offline** gemessen (`docs/planning/benchmark-proposal.md § Frage 4`).

---

## 11. Nachweisführung

### 11.1 Wo die Artefakte liegen

| Artefakt | Ort | Lebensdauer |
| --- | --- | --- |
| Roh-Captures, Artefaktsätze, Checksummen | `artifacts/<run_id>/` — Vorschlag: `C:/tmp/mco-live/<run_id>/artifacts/<arm>/<task>/<iteration>/` | bis zur **freigegebenen** Übertragung in das Repo; bis dahin lokal |
| Freigabeprotokoll | `manifest.json` (Feld `approval`) **und** `docs/planning/external-approvals.md` (Statuswechsel auf `erteilt` mit Datum und Freigebender Person) | dauerhaft |
| Reconciliation gegen die Abrechnung | `reconciliation.json` je Run mit E1; `cost.jsonl` je Request | dauerhaft, sofern `actual` |
| Entscheidung über H-15 | `manifest.json` (Feld `h15`) **und** ein Protokollabschnitt des Abschlussberichts | dauerhaft |
| Ergebnis-Protokoll (Bericht) | Vorschlag: `docs/research/` (als Ergebnisdokument) oder `docs/planning/` (als Laufunterlage) — **nicht** vor dem Lauf anlegen | dauerhaft |
| Belegstand der Live-Evidenz | **sofort** und **explizit** in einem Abschlusskommentar zu Issue #11 — auch dann, wenn der Lauf **nicht** stattgefunden hat | dauerhaft |

### 11.2 Was ein späterer Leser prüfen können muss

Ein späterer Leser muss **ohne Rückfrage** nachprüfen können:

1. **Dass der Lauf die genehmigten Grenzen nicht verlassen hat** — Freigabeprotokoll, Route, Limits, Abbruchprotokoll.
2. **Dass die Zahlen reproduzierbar sind** — `manifest.json` (Commit, `config_hash`, `harness_version`, `mco_version`, `task_suite_version`, `fixture_hash`, `n`, `seed`), `env.json`, `checksums.txt`.
3. **Dass die Gültigkeitsregeln eingehalten wurden** — `validity.jsonl` mit Grund-IDs je ausgeschlossenem Run, inklusive der protokollierten, nicht stillschweigend verworfenen Fälle (`docs/planning/benchmark-proposal.md § Frage 7`).
4. **Dass die Qualitäts-Hälfte vollständig ausgewertet wurde** — Q1/Q2/Q3 je Fixture, `originals_lost` als Pflichtfeld.
5. **Dass kein Secret im Material ist** — die Redigierungsprüfung über alle Artefakte, mit Protokollzeile.
6. **Dass die Belegklasse jeder Zahl benannt ist** — `cost.jsonl` mit `cost_class` je Datensatz; die Trennung der Klassen im Bericht.
7. **Dass die Live-Evidenz vom Offline-Beleg getrennt ist** — die Trennungstabelle aus Abschnitt 0.4 gehört **in** den Abschlussbericht.
8. **Dass die Aussagen der unzulässigen Liste entgangen sind** — der Abschlussbericht nennt die Belegklasse jeder Meldung.

### 11.3 Nachweisführung bei **ausgebliebener** Ausführung

Da unter der laufenden Entscheidung **kein** Live-Lauf stattfindet, ist die Nachweisführung in diesem Fall ausdrücklich:

- Der Belegstand wird als **„Live-Evidenz bewusst zurückgestellt"** geführt — das ist ein **beschriebener Zustand**, kein Messfehler und kein Beleg für einen erfolgreichen Live-Test.
- Der Abschlusskommentar zu Issue #11 nennt ausdrücklich: **es existiert keine Live-Aussage**, die Ziele L1–L8 sind ungemessen, und die externe Freigabe **E3** fehlt.
- Das vorliegende Dokument wird als **ausführbare Procedure** archiviert, nicht als Ergebnisbericht.

---

## 12. Offene Punkte

Diese Punkte bleiben **auch nach** einem erfolgreichen Live-Lauf offen. Wo ein Ticket oder ein Owner existiert, ist er genannt.

| # | Offener Punkt | Owner / Ticket | Anmerkung |
| --- | --- | --- | --- |
| **O-1** | **H-15 bleibt unverifiziert**, solange E1 (Abo-Rechnung) oder eine metered Route fehlt. Der Live-Lauf allein löst das **nicht**. | E1 / E3; Issue #7 | `docs/spec/mco-mvp-spec.md §10.1b`; `docs/planning/benchmark-proposal.md § Frage 8` |
| **O-2** | **Route-/Fallback-Auswertung aus der Gateway-Historie** (`routing_tier`, `fallback_index`, `auth_type`, `cost_usd` je Attempt) bleibt unzugänglich, solange E2 fehlt. Eine redigierte Ausgabe von `requests` + `agent_messages` (ohne `request_headers`/`request_params`) wäre ausreichend und wäre **kein** Key-Zugriffsantrag. | E2; `docs/research/05-cost-measurement.md §9` Punkt 1 | `docs/planning/external-approvals.md` Zeile **E2** |
| **O-3** | **Die konkreten Fixture-Dateien, ihre Anzahl und ihre Byte-Inhalte** der Task-Suite. | Umsetzung; Graduierung laut `docs/planning/benchmark-proposal.md § Nicht entschieden` | Die **Regel** (Herkunftszeile, Versionierung, `fixture_hash`) ist festgelegt; die Dateien sind Umsetzung |
| **O-4** | **Die Redigierungs-Heuristik im Detail** (exakte Musterliste, Grenzwerte, verschachtelte Formate, Zeilenumbruch-obfuskierte Secrets). Die Mindestmenge sensibler Namen ist festgelegt (`authorization`, `cookie`, `set-cookie`, `proxy-authorization`, `x-api-key`). | `docs/planning/benchmark-proposal.md § Nicht entschieden`; Umsetzung + Protected-Content-Gates | Für die K3-Erkennung (Abschnitt 5) ist eine belastbare Heuristik Voraussetzung |
| **O-5** | **Ob OMP und Pi denselben Store teilen oder je einen führen.** Im Offline-Benchmark wird **pro Agent ein eigener Store** geführt; die Frage ist damit nicht blockiert, bleibt aber offen. | `docs/planning/benchmark-proposal.md § Nicht entschieden` | Berührt die Reproduzierbarkeit über Agentengrenzen |
| **O-6** | **Die Frage, ob eine metered Route überhaupt beschafft wird.** Die Entscheidung aus #7 ist verbindlich: **nein** — sie bleibt ein vorbereiteter, benannter Belegweg ohne Einrichtung. Offen ist nur die **Beschaffungsentscheidung** (Geld, Vertrag, Key). | E3; Issue #11 | `docs/planning/benchmark-proposal.md § Nicht entschieden` |
| **O-7** | **L5 — Modell-Qualität nach Kompression** bleibt eine **qualitative** Bewertung; ein deterministischer Pass/Fail-Maßstab existiert dafür nicht (Q3 prüft Verhaltensäquivalenz des komprimierten Textes, nicht die Antwortqualität des Modells). | Issue #11 (Live-Ziel) | `docs/research/07-pi-lauffaehigkeit.md §4` |
| **O-8** | **Die Windows-Client-Lücke** — der Server-Runner ist kein Windows-Client-Nachweis; die manuelle Matrix bleibt unbesetzt, bis E7 benannt ist. | E7; `docs/compliance/windows-client-matrix.md` | `docs/spec/mco-mvp-spec.md §11.5` |
| **O-9** | **Signing und Notarisierung** bleiben im MVP **nicht finanziert** und **kein** Release-Gate. | E4; `docs/spec/mco-mvp-spec.md §11.8` | `docs/planning/external-approvals.md` Zeile **E4** |
| **O-10** | **Veröffentlichung** unter `@mco/*` bleibt blockiert, bis E8 (Scope-Recht) und E6 (Legal) vorliegen. | E6, E8 | `docs/spec/mco-mvp-spec.md §12.2` |
| **O-11** | **— erledigt.** Die Benchmark-Entscheidung liegt vor (Issue #10, Kommentar 6775308491: 10.1–10.5 = A, **10.6 = C** mit eigener Prefix-Hash-Festlegung, **10.7 = C** mit eigener Fehlerklassifikation, 10.8/10.8a/10.8b/10.9 = A, X.1–X.7 alle ja). Der Live-Lauf hat sich **darauf** zu richten; die Abschnitte 4, 5 und 7 dieses Dokuments setzen sie um. Offen bleibt nur die in **O-3/O-4** genannte Umsetzung (Fixture-Dateien, Redigierungs-Heuristik). | Issue #10 (entschieden) | Kein Vorbehalt mehr — die frühere Aussage „Bestätigung steht aus" war überholt. |
| **O-12** | **Die Frage, ob ein Kompressor der Klasse R im MVP gebraucht wird.** Die Zulässigkeit ist entschieden (L/R ja, I nein); die Notwendigkeit hängt an den Fixture-Ergebnissen. | Umsetzung (ergebnisabhängig) | `docs/planning/benchmark-proposal.md § Nicht entschieden` |
| **O-13** | **Der Aufbewahrungszeitraum des Original-Stores über das Session-Ende hinaus** (z. B. ein „letzte N Tage"-Fenster) ist eine Datenhaltungsentscheidung mit Rechtsbezug und **offen**. | E6 / Legal | `docs/planning/frontier-proposals.md § Nicht entschieden` (#8) |
| **O-14** | **Die konkrete Höhe des USD-Budgets** ist **nicht** ableitbar — sie muss aus der menschlichen Budgetentscheidung (E3) stammen. Ein aus dem Gateway abgelesener `cost_usd` ist für die genutzten Abo-Provider kein belastbarer Budgetwert (strukturell 0). | E3 | Abschnitt 3.2 |

---

## Anhang A — Belegverzeichnis

| Beleg | Verwendung in diesem Dokument |
| --- | --- |
| `docs/research/07-pi-lauffaehigkeit.md §2.1–§2.5` | tote Endpunkte, M005, `pi auth check` als False Positive, leere `auth.json` |
| `docs/research/07-pi-lauffaehigkeit.md §3` | offline belegte Eigenschaften; `details` bei Pi ist `null` |
| `docs/research/07-pi-lauffaehigkeit.md §4` | Live-Ziele L1–L8 |
| `docs/research/07-pi-lauffaehigkeit.md §5` | Vorbereitung, Durchführung, W1–W9, Abbruch-Kriterien (Anleitung, keine Ausführung) |
| `docs/research/07-pi-lauffaehigkeit.md §6` | Was beweisbar ist, was Live-Run nötig ist |
| `docs/research/05-cost-measurement.md §0` | Null-Kosten bei Subscription; keine lokalen Abrechnungsartefakte; kein Benchmark-Substrat im Repo |
| `docs/research/05-cost-measurement.md §1.2` | Gateway-Tabellen; Grenze: 401 auf `/api/v1/*`, SSH verweigert |
| `docs/research/05-cost-measurement.md §1.3` | Flatrate: keine nachnutzbare Stückpreis-Abrechnung |
| `docs/research/05-cost-measurement.md §2.2` | alle `X-Manifest-*`-Header; kein Kosten-/Token-Header |
| `docs/research/05-cost-measurement.md §2.3` | `computeTokenCost`-Hierarchie; `reportedCostUsd` als einzige `actual`-Quelle |
| `docs/research/05-cost-measurement.md §2.6` | Cache-Feld-Sprachformen (OpenAI und Anthropic); `MAX_CACHE_CONTROL_BLOCKS = 4` |
| `docs/research/05-cost-measurement.md §4.1–§4.4` | vier Kostenklassen, R1–R4, Pflichtfelder, Aggregationsregel |
| `docs/research/05-cost-measurement.md §5.1–§5.4` | Mock-Disziplin, Harness-Felder, Artefaktsatz, Kontrollvariablen |
| `docs/research/05-cost-measurement.md §6` | M1–M7 |
| `docs/research/05-cost-measurement.md §7` | 13 unzulässige Formulierungen |
| `docs/research/06-agent-hook-contracts.md §2.1–§2.3` | Hook-Verträge; OMP ohne Header-Hook |
| `docs/research/06-agent-hook-contracts.md §3.2–§3.4` | Mock-Disziplin, Maskierung, isolierte Verzeichnisse |
| `docs/research/06-agent-hook-contracts.md §4.2–§4.4` | Bypass-Byte-Identität, Persistenz, `details.trace`-Leak, Unknown-Tool |
| `docs/research/03-integration-surfaces.md §3.1–§3.3` | Anthropic-Cache-Regeln, SSE-Konformität, kumulative Usage, Tool-Paarung/Adjazenz |
| `docs/research/03-integration-surfaces.md §4.1`, `§5` | OMP ohne Header-Hook; Logging- und Redigierungsregeln; Proxy-Timeouts |
| `docs/research/01-environment.md §1.2`, `§1.4`, `§1.5` | Gateway-Topologie; `auto`-Fallback; Auth-Schema |
| `docs/research/01-environment.md §2.1–§2.3` | OMP-Konfiguration, `PI_CODING_AGENT_DIR`, fehlender `x-session-key` |
| `docs/research/01-environment.md §3` | Pi-Konfiguration, toter Endpunkt, M005 |
| `docs/spec/mco-mvp-spec.md §5.3`, `§5.8` | Reversibilitätsklassen; Store-Inhalt (redigiert) |
| `docs/spec/mco-mvp-spec.md §6.1–§6.8` | Protected-Content-Regeln, insbesondere §6.6 Secrets |
| `docs/spec/mco-mvp-spec.md §8.1–§8.5` | Betriebsmodi, Bypass-Identität, Cache-Spine |
| `docs/spec/mco-mvp-spec.md §10.1a`, `§10.1b` | Primärmetrik; H-15 und seine Belegwege |
| `docs/spec/mco-mvp-spec.md §10.2–§10.7` | R1–R4, Aggregation, Pflichtfelder, Harness-Felder, Artefaktsatz, Kontrollvariablen |
| `docs/spec/mco-mvp-spec.md §10.9` | unzulässige Aussagen; die drei zulässigen positiven Formulierungen |
| `docs/spec/mco-mvp-spec.md §10.12`, `§10.13` | Route-Pinning; Abbruch in drei Stufen |
| `docs/spec/mco-mvp-spec.md §11.5`, `§11.7`, `§11.8` | Windows-Client-Lücke; Speicherpfad-Fallen; Signing |
| `docs/spec/mco-mvp-spec.md §12.2`, `§12.3` | externe Freigaben E1–E8; Passagenübersicht (der lokale Spezifikationsstand trägt die #10-Nachziehung noch nicht — maßgeblich ist Issue #10, Kommentar 6775308491) |
| `docs/spec/mco-mvp-spec.md §13` | NF-1 bis NF-15 |
| `docs/planning/external-approvals.md` | E1–E8; Statuswerte; „fehlt eine Freigabe, gilt sie als nicht erteilt" |
| `docs/planning/decision-intake.md` | D1–D6; Erlaubnisgrenzen; Runden 7–8 |
| **Issue #10, Kommentar 6775308491** | **verbindliche** Benchmark-Entscheidung: 10.1–10.5 = A, 10.6 = C (Prefix-Hash/Transformationsgrenze), 10.7 = C (K1/K2/K3 + strenge K3-Abbruchregel), 10.8/10.8a/10.8b/10.9 = A, X.1–X.7 = ja |
| `docs/planning/benchmark-proposal.md § Frage 1–§ Frage 9` | **Herleitung** der #10-Entscheidung (Arm-Design, `n = 10`, Seed, Q1–Q3, V1–V12, A′, H-15, F1–F4) — nicht die Festlegung |

---

*Ende des Dokuments. Dieses Dokument ist eine vorbereitete Procedure; es enthält keine Live-Aussage und keinen Messwert.*
