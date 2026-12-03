# Subscription-Route — Freigabereife des ersten Realmodell-A/B-Vergleichs

**Status:** **Vorbereitet, nicht ausgeführt.** Es gab keinen Provider-Aufruf,
keinen Push, keinen Merge und keine Installation. Die einzige Laufzeit-
Berührung war ein Pilotlauf gegen eine **nicht existierende** Endpunkt-
Adresse mit einer **leeren** Credential-Umgebung — er endete fail-closed
mit `PILOT_OMP_FAILED`, ohne eine Anfrage an ein Gateway zu senden.

> **Nachtrag vom 15.11.2026 — dieses Dokument ist ein Stand vor dem Lauf.**
> Die hier beschriebene Terra-Route ist **nicht** mehr die freigegebene
> Route: ihr Subscription-Kontingent war am 15.11.2026 geschlossen
> (`429 usage_limit_reached`). Der Lauf ist am 15.11.2026 gegen
> `manifest/minimax/MiniMax-M3-subscription` gelaufen; Ergebnis, Gates und die
> zwei offenen Punkte stehen in `docs/development/e3-live-ab-run.md`. Die
> **Abbildung** der Route in §1 (Struktur, Abrechnung, Fallback-Regel) gilt
> unverändert für MiniMax M3; die **Preisliste** unterscheidet sich
> (MiniMax M3 trägt als einzige eine echte Preisliste `0.3 / 1.2` USD je
> Mio. Token).

**Quellen:** `docs/planning/external-approvals.md` (E3 — `nicht erteilt`),
`docs/research/05-cost-measurement.md` (die Kostenklassen D4),
`docs/research/01-environment.md §1.3` (die `auth_type` der Routen),
`docs/research/01-environment.md §2` (OMP), `docs/spec/mco-mvp-spec.md
§10.5.2` (die beiden Arme), `§10.5.3` (die gepinnte Route), `§10.7`
(die Fehlerklassen), `docs/development/tk12-omp-reference-adapter.md`
(die Hilfsaufrufe).

**Artefakte:** `scripts/real-model-pilot.mjs` (der Pilot),
`scripts/e3-preflight.mjs` (der Preflight),
`packages/mco-adapter-omp/test/tk14-subscription-route.test.mjs` (22 Tests).

---

## 1. Welche Subscription-Route ist geeignet?

| Eigenschaft | Wert | Beleg |
| --- | --- | --- |
| Provider | `manifest` (Gateway `http://100.64.0.10:2100/v1`) | `~/.omp/agent/models.yml:1-9` |
| Modell | `manifest/openai/gpt-5.6-terra-subscription` | `~/.omp/agent/models.yml` |
| Abrechnung | **Flatrate** (ChatGPT-/Codex-Abo) | `docs/research/01-environment.md:59` (`auth_type: subscription`) |
| Agent | **OMP 18.20.2** | `omp --version` → `omp/18.20.2` |
| API | `openai-completions` | `~/.omp/agent/models.yml` |
| Fallback | **keiner** — die Route ist gepinnt | siehe §3 |

Die Route ist nicht die `auto`-Route. `manifest/auto` ist ein
**Routing-Pseudo-Modell** und antwortete am Messtag mit
`X-Manifest-Fallback-Index: 2` — also einem echten Fallback. Für den
A/B-Vergleich ist das unbrauchbar, weil die beiden Arme dann nicht auf
derselben Route gelaufen wären.

**Alternativen, wenn die `openai`-Route ausfällt:** dieselbe Struktur trägt
`manifest/openai/gpt-5.6-luna-subscription`,
`manifest/openai/gpt-5.6-sol-subscription` und
`manifest/minimax/MiniMax-M3-subscription`. Alle vier sind im Gateway
`auth_type: subscription` und damit gleich abgerechnet.

---

## 2. Was ist über deren Abrechnung nachgewiesen?

**Belegt ist: die Route rechnet nicht nutzungsabhängig ab.** Belegt ist
**nicht**: dass sie nichts kostet. Das sind zwei verschiedene Aussagen,
und der Pilot behandelt sie auch so.

| Beleg | Fundstelle | Aussage |
| --- | --- | --- |
| `if (input.isSubscription) { … return 0; }` | `cost-calculator.ts:164-169` | der Abo-Zweig **endet vor** der Token-Arithmetik bei 0 |
| 91 von 92 Modellen `auth_type: subscription` | `01-environment.md:57-63` | die Flatrate-Abdeckung ist die Regel, nicht die Ausnahme |
| 84 von 92 Modellen `cost.input=0/cost.output=0` | `01-environment.md:16` | der Preiskatalog ist für diese Provider leer |
| 202 manifest-Requests, Kostensumme **0**, Token-Summe **nicht** 0 | `05-cost-measurement.md §0.5` | die Null ist strukturell, nicht Folge geringer Nutzung |
| „`0` for a flat-fee plan with no such rate“ | `cost-calculator.ts:148-150` | Manifest selbst unterscheidet Flatrate von „unbekannt“ |
| 119 Einträge auf OMP 18.20.2, alle vier Tokenfelder belegt, Kosten 0 | lokale OMP-Session-Historie | der Gateway meldet die Tokens vollständig und die Kosten strukturell null |

Die Konsequenz daraus ist im Pilot **hart gezogen**: die Dollargrenze ist
für eine nachweislich nicht-metered Route **optional**, die
Request-Obergrenze bleibt **Pflicht** und wird identisch durchgesetzt.

**Was die Null nicht ist.** Der Pilot meldet `providerReportedUsd: null`,
wenn der Provider keinen Dollarwert liefert, und
`costEvidenceType: 'unverifiable_flat_rate'`. Eine Aggregation „$0 Kosten"
wäre eine Falschangabe, weil Flatrate ≠ kostenlos
(`05-cost-measurement.md §4.4`). Die Kostenklasse `actual` bleibt
unerreichbar, solange **E1** nicht erteilt ist.

---

## 3. Welche Messfelder sind verfügbar?

### Vom Provider gemeldet (`provider_reported`)

Die Gateway-Antwort trägt alle vier Größen. Auf OMP 18.20.2 sind das
119 von 119 Einträgen — **keine** Lücke:

| Feld | 119 Einträge, OMP 18.20.2 |
| --- | --- |
| `inputTokens` | 136 585 |
| `outputTokens` | 92 572 |
| `cacheReadTokens` | 1 444 892 |
| `cacheCreationTokens` | 0 |
| `costUsd` | 0 (strukturell) |

Der Cache ist **messbar** — 1,44 Mio. Cache-Read-Token gegen 136 585
Input-Token. Das ist die Route mit dem vollständigsten Cache-Verhalten im
lokalen Material.

### Vom Harness gemessen (`measured`)

| Feld | Quelle |
| --- | --- |
| `agentTurns` | die Session des Agenten (`type: "message"`, `role: "assistant"`) |
| `providerRequests` | die Session des Agenten (`type: "model_usage"`) |
| `latencyMs` | die Zeitmessung um den Kindprozess |
| `solved` | die Datei, aus dem Workspace zurückgelesen |
| `restore` | der Restore-Abbruch (`PILOT_RESTORE_FAILED`) |
| `route.fallbacks` | die Session des Agenten (`resolvedModelIsFallback`) |
| `errors` | der Laufausgang |

### Abgeleitet (`calculated`)

`totalTokens` (Input + Output + Cache) und `billableTokens` (Input +
Output, **ohne** den Cache). Beide stehen neben ihren Teilen, nie statt
ihrer.

### Was `null` bleibt

`costUsd` (kein Dollarwert) und jedes Tokenfeld, das der Provider nicht
meldete. **Nichts davon wird geschätzt.** Der Pilot meldet zusätzlich
`observationsWithoutInput` / `observationsWithoutOutput` und `complete`,
damit eine Summe über eine unvollständige Menge als solche erkennbar
bleibt.

---

## 4. Sind A/B-Vergleich und Sicherheitsgates bereit?

### Der A/B-Aufbau — **bereit**

Drei synthetische Aufgaben (`add100`, `add107`, `add114`), je ein
entscheidbares Kriterium: die Datei muss nachher den Multiplikator `2`
tragen. Geprüft wird die **Datei**, nie die Aussage des Modells.

| Bedingung | Umsetzung |
| --- | --- |
| gleiche Modellroute | ein `--model` für beide Arme, gepinnt |
| gleiche Aufgabenstellung | dieselbe Task-Zeile, dieselbe Prompt |
| gleiche Ausgangsdateien | jede Datei wird in ein **eigenes** Workspace geschrieben |
| kontrollierte Cache-Bedingungen | **eigene** Agent-Home und **eigener** Store je Arm; geteilter Cache-Zustand ist ausgeschlossen |
| Arm A = MCO deaktiviert | OMP **ohne** `--extension` |
| Arm B = MCO aktiviert | OMP **mit** dem absoluten Extension-Pfad |
| Reihenfolge | A zuerst (Referenz), dann B — jedes Arm-Paar in eigenen Verzeichnissen |

Die beiden Arme unterscheiden sich **ausschließlich** im Extension-Flag;
alle übrigen OMP-Argumente sind identisch.

### Die Sicherheitsgates — **bereit, fail-closed**

| Gate | Wirkung |
| --- | --- |
| E3 | beide Freigaben erforderlich: `--e3-approval` **und** `--human-e3-approved` |
| Request-Limit | 20, **vor** dem Versand, unverändert für beide Abrechnungsmodelle |
| Timeout | `--max-time=300` |
| Parallelität | **1** — die Arme laufen nacheinander |
| Tokenlimit | `null` — die Route legt keines fest |
| Secret-Leak | `PILOT_SECRET_LEAK` bricht sofort ab |
| Restore | `PILOT_RESTORE_FAILED` bricht sofort ab |
| Route-Drift | Fallback bricht ab (`PILOT_ROUTE_FALLBACK_REJECTED` / `PILOT_ROUTE_DRIFT`) |
| Task-Kriterium | `PILOT_TASK_NOT_SOLVED` bricht ab |
| Credential-Hygiene | das Kind bekommt **keine** Credential aus der Umgebung |

**Zusätzlich neu abgesichert:**

- **Der Fallback-Ausschluss.** Der Agent protokolliert, ob das antwortende
  Modell ein Fallback war. Ein Fallback auf eine **metered** Route ist
  `PILOT_ROUTE_FALLBACK_REJECTED` — genau der Fall, der auf einer
  Abo-Route nutzungsabhängige Abrechnung ausgelöst hätte.
- **Die Deklarationsprüfung.** Eine metered Route kann nicht als
  Abo-Route deklariert werden (`PILOT_ACCESS_MODEL_MISMATCH`), und
  umgekehrt. Damit lässt sich die Dollargrenze nicht umgehen.
- **Die Hilfsaufrufe sind abgeschaltet.** `--no-skills` verhindert die 28
  Skill-Beschreibungs-Aufrufe je Arm, die das Modell erreichen, aber
  **niemals** den Pre-Send-Hook auslösen (`tk12-omp-reference-adapter.md`,
  gemessen). Ohne diese Abschaltung wären die Provider-Aufrufe eines Arms
  nicht dessen Turns, und der Request-Zähler deckte die wahren Aufrufe
  nicht ab.

### Der verbleibende strukturelle Spalt

Der **Retry** bleibt außerhalb des Gates: ein Provider-Retry sendet den
bereits geprüften Payload erneut, ohne das Gate erneut zu betreten
(`docs/development/e3-preflight-report.md §3`, `RETRY_GAP`). Für eine
Abo-Route ist die **Dollarwirkung** null — der Retry kostet kein
zusätzliches Geld, er verbraucht nur Kontingent. Für die **Request-Zählung**
bleibt er eine Unterzählung, und das ist im Pilot als solches benannt.

---

## 5. Welche ausdrückliche Zugangsfreigabe fehlt noch?

**E3 — kostenpflichtige API-Aufrufe** ist in
`docs/planning/external-approvals.md` mit dem Status **`nicht erteilt`**
geführt. Das ist die einzige fehlende Freigabe.

Die Entscheidung braucht **zwei** Teile, und der Pilot prüft beide
getrennt:

1. `--e3-approval <token>` — die technische Flagge, und
2. `--human-e3-approved` — die dokumentierte menschliche E3-Entscheidung,
   die in `docs/planning/external-approvals.md` mit Datum und Freigebender
   Person eingetragen wird.

Die technische Flagge allein genügt **nicht**: sie ist ein Laufzeit-Gate,
kein Ersatz für die menschliche Entscheidung.

**Was sich gegenüber dem metered Fall geändert hat:** die providerseitige
Kostengrenze (`PROVIDER_SIDE_BUDGET_CAP`) entfällt für eine Abo-Route,
weil dort keine Ausgabengrenze zu setzen ist — der Preis ist die Pauschale.
Der Pilot setzt zusätzlich `--max-cost-usd`, die eigene **Vor-dem-Versand**-
Verweigerung des Hosts, als zweites Netz.

### Die zwei Sätze, die ein echter Lauf braucht

```bash
# Satz 1 — die menschliche Entscheidung, einmalig, in docs/planning/external-approvals.md
#   E3: nicht erteilt → erteilt, mit Datum und Freigebender Person

# Satz 2 — der Lauf
MCO_E3_APPROVAL=<token> node scripts/real-model-pilot.mjs \
  --human-e3-approved \
  --omp "C:\Users\researcher\AppData\Local\omp\omp.exe" \
  --model manifest/openai/gpt-5.6-terra-subscription \
  --access-model flat_rate \
  --endpoint http://100.64.0.10:2100/v1 \
  --max-requests 20 \
  --max-cost-usd 1.00
```

Die Endpunkt-Adresse des Gateways ist **HTTP, nicht HTTPS**. Der Pilot
verweigert HTTP in einem Live-Lauf (`PILOT_ENDPOINT_NOT_HTTPS`). Für den
ersten Lauf muss also entweder eine HTTPS-Front oder eine
ausdrücklich dokumentierte Ausnahme entschieden werden. Das ist eine
offene Entscheidung und keine Formalie: der Gateway läuft im eigenen
Tailnet, und die Vertraulichkeit des Prompts hängt daran.

### Was ein Lauf zusätzlich braucht

| # | Voraussetzung | Status |
| --- | --- | --- |
| 1 | **E3** — die menschliche Freigabe | **fehlt** |
| 2 | eine **HTTPS**-Endpunkt-Adresse oder eine dokumentierte Ausnahme | **offen** |
| 3 | die **Extension** der Labor-Authority (`--extension <pfad>`) | **offen** — der Pfad ist nicht Teil dieses Repos |
| 4 | ein **lokaler Tokenizer** für die `calculated`-Zahl | **fehlt** (`05-cost-measurement.md §5.5`) |
| 5 | **E1** — die Abo-Rechnung, für die Kostenklasse `actual` | **nicht erteilt**; für den Tokenvergleich nicht nötig |

Punkt 3 und 4 blockieren den Lauf nicht strukturell: der Tokenvergleich
funktioniert ohne Tokenizer (`calculated` bleibt `null`), und die
Labor-Extension ist für den **Bypass-Arm** nicht nötig.

---

## 6. Der Teststand

```bash
node --test packages/mco-adapter-omp/test/tk14-subscription-route.test.mjs
node --test packages/mco-adapter-omp/test/tk14-real-model-pilot.test.mjs
node --test packages/mco-adapter-omp/test/tk14-e3-preflight.test.mjs
npm test
npm run guard
```

| Lauf | Ergebnis |
| --- | --- |
| `tk14-subscription-route.test.mjs` | 22 Tests, 22 PASS |
| `tk14-real-model-pilot.test.mjs` | 33 Tests, 33 PASS |
| `tk14-e3-preflight.test.mjs` | 30 Tests, 30 PASS |
| `npm test` | 1226 Tests, 1226 PASS |
| `npm run guard` | deps OK, toolchain OK, CI-Matrix in Sync |

**Kein Test ruft einen Provider.** Der Zweck des Piloten ist, dass der
Standardzustand der sichere ist; ein Test, der einen Provider erreichte,
widerspräche dem.

---

## 7. Was dieses Dokument nicht behauptet

- **Keine Kostenaussage.** Der Pilot misst keine Rechnung. Die Kostenklasse
  bleibt `unverifiable_flat_rate`.
- **Keine Einsparungsaussage.** H-15 bleibt `unverified_no_actual_source`
  (`docs/spec/mco-mvp-spec.md §10.8.5`).
- **Keine Live-Aussage.** Modellqualität (L5), der Cache-Treffer bei
  mutiertem Tool-Output (L1) und die Anthropic-Wire (L3, L4) bleiben
  ungemessen; sie brauchen E3.
- **Keine Aussage über die *Differenz* der Tokenzahlen.** Die Zahlen in §3
  sind eine **historische** Messreihe der Route, keine Vorhersage über den
  A/B-Vergleich. Der Vergleich der beiden Arme ist die Live-Frage.
- **Keine Erweiterung von TK-12 oder TK-13.** Die Änderungen liegen im
  Pilot-Skript; die Adapter bleiben unverändert.
