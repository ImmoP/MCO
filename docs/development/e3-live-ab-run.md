# E3 — der erste echte A/B-Lauf gegen die Subscription-Route

**Status:** **Der Lauf hat beide Arme auf der MiniMax-M3-Route gefahren und
die Aufgabe in beiden Armen gelöst — aber die Messung ergibt KEINE
Tokenersparnis.** Arm B (MCO an) verbrauchte **mehr** Tokens als Arm A (MCO
aus). Der Lauf endete mit `PILOT_RESTORE_FAILED`; die Ursache ist
**eindeutig belegt** und liegt in der **Modellinteraktion**, nicht im
Kompressionskern (siehe §3).

> **Nachtrag vom 15.11.2026 — der zweite Live-Lauf (Restore-Fix-Retest).**
> Unter der **erweiterten** E3-Freigabe wurde genau **ein** weiteres
> A/B-Paar gefahren. Ergebnis: beide Arme lösten die Aufgabe, der Lauf
> endete **ohne** Abbruch — aber in Arm B wurde **kein** Werkzeugergebnis
> komprimiert und **kein** Restore ausgeführt. Der Lauf ist damit **kein**
> Beleg für den Restore-Fix; der Live-Nachweis steht weiterhin aus. Siehe
> **„Der zweite Live-Lauf — Restore-Fix-Retest"** (§9–§17).
>
> **Nachtrag vom 15.11.2026 — der dritte Live-Lauf (Log-Kompression
> Effectiveness).**
> Unter der **dritten** E3-Freigabe wurde genau **ein** A/B-Paar mit der
> R3-Log-Aufgabe begonnen. Ergebnis: **Arm A brach ab** (`PILOT_OMP_FAILED` —
> der Host erkannte eine Denkschleife des Modells und erschöpfte das
> Wiederholungsbudget), **Arm B wurde nicht gestartet**. Es gibt damit
> **keine** A/B-Messung; die Kompressionswirkung ist **nicht** belegt.
> Siehe **„Der dritte Live-Lauf — Log-Kompression Effectiveness"** (§18–§24).
>
> **Nachtrag vom 15.11.2026 — der vierte Live-Lauf (Token Effectiveness).**
> Unter der **vierten** E3-Freigabe wurde genau **ein** A/B-Paar mit der
> R3-Log-Aufgabe gefahren. Ergebnis: **beide** Arme liefen und **beide**
> lösten die Aufgabe — aber in Arm B wurde **kein** Werkzeugergebnis
> komprimiert. Der Pilot brach am Gate `PILOT_COMPRESSION_UNUSED` ab. Es
> gibt damit **keinen gültigen A/B-Vergleich** der Kompressionswirkung.
> Siehe **„Der vierte Live-Lauf — Token Effectiveness"** (§25–§34).
>
> **Nachtrag vom 16.11.2026 — der fünfte Live-Lauf (Reproduzierbare
> Tokenmessung).**
> Unter der **fünften** E3-Freigabe wurde **ein** A/B-Paar mit der
> R3-Log-Aufgabe gefahren. Ergebnis: **beide** Arme liefen, und in Arm B
> hat die Kompression **7-mal gegriffen** — die komprimierten Ergebnisse
> wurden vom Host **empfangen**. Der Pilot brach danach am Restore-Gate
> `PILOT_RESTORE_FAILED` ab; die **nicht gecachten** Tokens lagen um
> **36,8 % unter**, die **Gesamttokens** um **362,4 % über** dem Bypass-Arm.
> Das **zweite** Paar wurde nicht gefahren; die Kompressionswirkung ist
> **nicht belegt**. Siehe **„Der fünfte Live-Lauf — Reproduzierbare
> Tokenmessung"** (§35–§44).

**Datum:** 15.11.2026 · **Route:** `manifest/minimax/MiniMax-M3-subscription`
**Gateway:** `http://100.64.0.10:2100/v1` · **Host:** OMP 18.20.2

**Quellen:** `docs/planning/external-approvals.md` (die eingeschränkte
E3-Freigabe vom 15.11.2026), `docs/development/real-model-pilot-runbook.md`
(Ablauf, Gates, Messfelder), `docs/development/subscription-route-readiness.md`
(die Route), `docs/development/e3-preflight-report.md` (die Grenzen der
Gates).

**Artefakte:** `scripts/real-model-pilot.mjs` (der Pilot),
`fixtures/tk14-pilot-lab-extension.ts` (die Labor-Extension),
`packages/mco-adapter-omp/test/tk14-live-pilot-gate.test.mjs` (21 Tests).

---


## 1. Das Ergebnis in einem Satz

Beide Arme lösten die Coding-Aufgabe korrekt; **Arm B verbrauchte 78,9 %
mehr Gesamttokens** (22 962 mehr) als Arm A, und **368,8 % mehr**, wenn man
die vom defekten Restore verursachten Wiederholungsturns einrechnet. Eine
Tokenersparnis ist **nicht** belegt — sie ist **widerlegt** für genau diese
Route und genau diese Aufgabe.

| Feld | Arm A (MCO aus) | Arm B (MCO an) | Δ |
| --- | --- | --- | --- |
| Input-Tokens | 6 265 | 6 838 | **+573 (+9,1 %)** |
| Output-Tokens | 649 | 1 168 | **+519 (+80,0 %)** |
| Cache-Read-Tokens | 22 199 | 44 069 | +21 870 (+98,5 %) |
| Cache-Creation-Tokens | 0 | 0 | 0 |
| **Gesamttokens** | **29 113** | **52 075** | **+22 962 (+78,9 %)** |
| Abrechenbare Tokens (ohne Cache-Read) | 6 914 | 8 006 | +1 092 (+15,8 %) |
| Provider-Requests (vom Piloten gezählt) | 1 | 1 | 0 |
| Agent-Turns (Assistenten-Turns) | 7 | 11 | +4 |
| Task-Erfolg | ✅ gelöst | ✅ gelöst | — |
| Restore-Aufrufe | 0 (kein Store) | 6 (alle abgelehnt) | — |
| Restore-Erfolg | n. z. | ❌ `unavailable or unauthorized` | — |
| Modellroute | `manifest/minimax/MiniMax-M3-subscription` | identisch | — |
| Fallback-Index | 0 | 0 | — |

**Die Zahlen von Arm B sind die Task-Phase** (11 Turns, bis die Aufgabe
gelöst war). Der Lauf hat danach weitere 10 Turns im Restore-Nachweis
verbraucht (6 abgelehnte Restore-Versuche des Agenten plus der Pilot-Nachweis
selbst). **Mit diesen Turns: 136 473 Gesamttokens, +368,8 % gegenüber Arm A.**

**Zur Tokenrechnung:** Die Gesamtzahl ist `input + output + cacheRead +
cacheWrite`. Die Cache-Read-Tokens sind **nicht** in den Input-Tokens
enthalten — das belegt der providergemeldete Gesamtwert je Turn
(`totalTokens = input + output + cacheRead`, z. B. Turn 1: 2544 + 70 + 162 =
2776 = `totalTokens`). Ein Zählen zweiermal wäre eine Falschangabe; die
Spalte „abrechenbare Tokens" ist deshalb die Summe **ohne** Cache-Read, also
die Tokenmenge, für die der Anbieter ohne Cache-Vorteil abrechnet.

---

## 2. Warum die Tokenersparnis **nicht** zustande kommt

Das ist der eigentliche Befund des Laufs, und er ist nicht trivial.

Der Agent in Arm B hat die Datei **sechsmal** gelesen, mit sechs
verschiedenen Werkzeugen:

| # | Werkzeugaufruf | Zweck |
| --- | --- | --- |
| 1 | `ls -la; find . -name "add100.ts"` | Datei finden |
| 2 | `cat -n add100.ts` | **das war das komprimierte Ergebnis** |
| 3 | `cat -A add100.ts \| sed -n '1,12p'` | Rohbytes (Tabulatoren/CR sichtbar) |
| 4 | `sed -n '1,40p' add100.ts` | ohne `cat`-Wrapper |
| 5 | `awk 'NR<=40{…}' add100.ts` | mit Zeilennummern |
| 6 | `python -c "…print(repr(d[:600]))"` | echte Bytes |

**Der Grund:** Die Datei `add100.ts` enthält **keinen Quelltext**, sondern ein
*Listing* — gerenderte Zeilennummern, `Listing complete:`-Marker und 24
Routinezeilen. Das Listing ist genau das Werkzeugergebnis, das MCO
komprimiert:

```
[mco-dense-summary:v1 lines=31 kept=7 condensed=24]
```

Die Kompression hat 31 Zeilen auf 7 verdichtet und 24 Routinezeilen
weggelassen. Der Agent erkannte, dass das Ergebnis **kein Quelltext** ist,
und konnte daraus **nicht** die Datei rekonstruieren — also las er die
Originalbytes selbst, sechsmal, auf variousen Wegen.

Damit ist die Kette:

```
MCO komprimiert → der Agent kann das Ergebnis nicht benutzen
  → er liest die Originalbytes selbst (zusätzliche Turns)
  → die Einsparung wird durch die Mehrkosten der Wiederholungen aufgehoben
  → Arm B verbraucht MEHR als Arm A
```

**Das ist kein Defekt des Kompressionskerns.** Die Kompression hat
gearbeitet (Marker gesetzt, Original persistiert, Store intakt). Der Defekt
liegt in der **Aufgabenkonstruktion**: ein synthetisches Listing, dessen
Inhalt der Agent rekonstruieren muss, ist **kein** geeigneter Träger für
einen Kompressionsvergleich. Ein Vergleich braucht eine Aufgabe, bei der
das komprimierte Ergebnis **ausreicht** — dann zeigt er die Einsparung, die
die Offline-Messung (`scripts/e3-preflight.mjs`) bereits gezeigt hat
(1125 → 499 Bytes, Strategie `dense-lines`).

**Die Lehre:** Der Pilot misst die **Tokenersparnis der Kompression** nur
dann, wenn der Agent das komprimierte Ergebnis auch **verwendet**. Der
bisherige Aufgabengenerator garantiert das **nicht** — und dieser Lauf hat
das bewiesen.

---

## 3. Der Restore-Nachweis: Ursache, Beweis, Abgrenzung

Der Lauf endete fail-closed mit `PILOT_RESTORE_FAILED` in Arm B. Die Ursache
ist **vollständig eingegrenzt** und **reproduzierbar** belegt.

### 3.1 Was NICHT defekt ist

| Kandidat | Befund |
| --- | --- |
| Der Store | **in Ordnung** — `store.get(ref)` liefert `ok: true` mit exakt 1 125 Bytes, byteweise identisch mit dem persistierten Original |
| Das Journal | **in Ordnung** — der Referenzeintrag `4a0d4947…` steht mit `sessionId`, `authority`, `sizeBytes: 1125` und `expiresAt: null` im Journal |
| Der Store-Adapter | **in Ordnung** — die Extension wurde admitted (`admitted: true`), der Store geöffnet (`opened: true`) und released (`closeCode: MCO_OMP_STORE_CLOSED`) |
| Die Referenz im Sessionprotokoll | **in Ordnung** — `[mco-ref:4a0d4947…:tool-result:1125:0f0f0f0f-…:946d9479…]` steht **mit** Klammern im Protokoll |
| Die Session-Bindung | **in Ordnung** — die Session-ID der Referenz ist exakt die Session-ID der Sitzung, die den Restore aufrief |
| Das Gate | **in Ordnung** — `registered: true`, `disabled: false`, `ended: false`, Gate passend an die Session gebunden |
| Der Kern (`core.restore`) | **in Ordnung** — direkt gegen den überlebenden Store aufgerufen: `ok: true`, 1 125 Bytes |

### 3.2 Die tatsächliche Ursache

Das **Modell** hat die Referenz **ohne die eckigen Klammern** übermittelt.

Beweis aus dem Sessionprotokoll — alle **sechs** Tool-Aufrufe:

```json
{"name":"mco_restore_original","arguments":{"i":"Restoring full original file listing",
 "reference":"mco-ref:4a0d494728571a48b81fda433d2fbef182ff022cd238dbc17fd7076016f89871:tool-result:1125:0f0f0f00-0000-4000-8000-f99b2f84bf21:946d947904800e93e613c73163d3f95d09abc9afe815d9e7f123017608c63bf9"}}
```

Die kanonische Form **ist** die geklammerte
(`packages/mco-adapter-omp/src/tk12-reference-adapter.js:39`):

```js
const REF_RE = /^\[mco-ref:([0-9a-f]{64}):([A-Za-z0-9._-]{1,64}):([0-9]{1,12}):([A-Za-z0-9._-]{1,128}):([0-9a-f]{64})\]$/;
```

Instrumentierter Beleg (temporär, **wieder zurückgenommen**) aus dem Restore-Aufruf:

```
session=0f0f0f00-0000-4000-8000-f99b2f84bf21 registered=true disabled=false ended=false
parsed=false
REFERENCE_RECEIVED="mco-ref:4a0d4947…:tool-result:1125:0f0f0f0f-…:946d9479…"
REFERENCE_LENGTH=191
ref-invalid
```

`parseOmpStoreRef` läuft an der **Klammer**, nicht am Inhalt: der Token ist
sonst zeichenweise korrekt (Session-ID, Autorität, Größe, Inhalts-ID stimmen
alle). Die Reparatur ist billig, aber sie ist **nicht Teil dieses Auftrags** —
sie wird hier nur benannt (§7).

### 3.3 Die Abgrenzung: warum der Offline-Nachweis das nicht gefunden hat

Der Offline-Nachweis (`scripts/e3-preflight.mjs`) ruft `core.restore(storeRef,
SESSION)` **direkt** auf — er lässt **kein Modell** die Referenz abtippen.
Er prüft damit den **Speicherpfad**, nicht den **Werkzeugpfad mit
modellübermittelter Referenz**. Genau diese Lücke hat der Live-Lauf
geschlossen — und genau sie hat den Lauf gestoppt.

**Das ist ein echter Befund, kein Messfehler:** die Restore-Zusage von MCO
setzt voraus, dass ein **Modell** die Referenz korrekt weitergibt. Das tut
es hier nicht. Der Offline-Nachweis allein hätte diese Eigenschaft nie
gemessen.

### 3.4 Reproduzierbarkeit

Der Fehler ist **deterministisch**: derselbe Restore-Aufruf gegen denselben
überlebenden Store und dieselbe Sitzung wurde nach dem Lauf erneut geführt
und erzeugte **denselben** Marker `[mco-restore-error: unavailable or
unauthorized]`. Es gibt kein Zeitfenster, keinen Zufall und keinen
Concurrency-Effekt.

---

## 4. Die Gate- und Routenprüfungen

Jede Prüfung wurde **vor** dem ersten Provideraufruf geführt. Die Tabelle
gilt für den Lauf, nicht für die Absicht.

| # | Gate | Ergebnis | Beleg |
| --- | --- | --- | --- |
| 1 | **E3 — menschliche Freigabe** | **erteilt (eingeschränkt)** | `docs/planning/external-approvals.md`, Freigabe vom 15.11.2026, Bedingung 3 (MiniMax M3) |
| 2 | **E3 — technische Flagge** | vorhanden | `MCO_E3_APPROVAL` (Umgebung) + `--human-e3-approved` |
| 3 | **Modell- und Subscription-Deklaration** | PASS | `--access-model flat_rate`; aus der Modell-ID abgeleitet: `-subscription` → `flat_rate`; `PILOT_ACCESS_MODEL_MISMATCH` wäre sonst der Abbruch |
| 4 | **Route im Katalog** | PASS | `GET /v1/models?route_metadata=true` → `minimax/MiniMax-M3-subscription`, `owned_by: minimax`, `auth_type: subscription`, `provider_model_id: MiniMax-M3` |
| 5 | **Gleiche Modellroute für beide Arme** | PASS | `--model` geht in beide Arme; die isolierte `models.yml` je Arm nennt genau dieses eine Modell; beide Sessionprotokolle zeigen `model_change` auf `manifest/minimax/MiniMax-M3-subscription` mit `resolvedModelIsFallback: false` |
| 6 | **Kein Provider-Fallback** | PASS | `observeRoute` in beiden Armen: `fallbacks: []`; ein Fallback bricht ab (`PILOT_ROUTE_FALLBACK_REJECTED`), eine Drift ebenso (`PILOT_ROUTE_DRIFT`) |
| 7 | **Tailscale — Knoten verbunden** | PASS | `BackendState: Running` |
| 8 | **Tailscale — Peer im eigenen Tailnet** | PASS | `node-alpha.example-tailnet.ts.net.`, Suffix `example-tailnet.ts.net` = der des lokalen Knotens |
| 9 | **Tailscale — Peer online und aktiv** | PASS | `Online: true`, `Active: true` |
| 10 | **Tailscale — Ping** | PASS | `pong from node-alpha (100.64.0.10) via 198.51.100.112:41641 in 26ms` |
| 11 | **HTTP-Allowlist** | PASS | `httpException.verified: true` — nur `http://100.64.0.10:2100/v1`, zeichenweise über die ganze Adresse |
| 12 | **Request-Gate** | PASS | `maxRequests: 20`, vom Piloten gezählt: **2** (je Arm ein Agentenlauf), nie überschritten |
| 13 | **Timeout-Gate** | PASS | 300 s je Arm (`--max-time=300`), Harness-Backstop 30 s; der Abbruch kam **nicht** durch den Timeout, sondern durch das Restore-Gate |
| 14 | **Parallelität** | PASS | 1 — die Arme liefen nacheinander (`PILOT_PARALLELISM`) |
| 15 | **`--no-skills`** | PASS | in beiden Armen gesetzt; die Hilfsaufrufe des Hosts sind vom Zähler getrennt |
| 16 | **Isolierte Agent-Verzeichnisse und Stores** | PASS | je Arm ein eigenes `PI_CODING_AGENT_DIR`, ein eigenes `MCO_PILOT_STORE_DIR`, ein eigener Workspace; der produktive Benutzer-Store wurde nie benannt |
| 17 | **Secret-Leak** | PASS | weder der Pilot noch die Provider-Session enthalten den Schlüsselwert |
| 18 | **Offline-Preflight (Mock, `127.0.0.1`)** | PASS | beide Arme, `--no-skills`, `--max-time=300`, Extension nur in Arm B, Request-Check und Settlement `ok: true` |
| 19 | **Dry-Run** | PASS | `providerCalls: 0`, `taskCount: 1`, `arms: bypass,mco`, `ceilingUsd: null`, `fallback_index: 0` |
| 20 | **Aufgabenpaar** | PASS | genau **1** (`--tasks 1`), keine Wiederholung, kein zweites Paar |
| 21 | **Restore-Nachweis** | ❌ **FEHLGESCHLAGEN** | `PILOT_RESTORE_FAILED` in `task 0 / mco` — Ursache §3.2 |
| 22 | **Kostenklasse** | `unverifiable_flat_rate` | Abo-Route: die gemeldeten Kosten bleiben strukturell 0; `h15: unverified_no_actual_source` |

**Warum diese Route und nicht Terra.** Die zuvor freigegebene Route
`manifest/openai/gpt-5.6-terra-subscription` ist am 15.11.2026 mit
`429 The usage limit has been reached (type=usage_limit_reached)` gescheitert.
Der Grund ist **nicht** das Modell: Terra, Luna und Sol tragen alle
`owned_by: openai` mit `auth_type: subscription` und teilen damit **ein**
OpenAI-/ChatGPT-Subscription-Kontingent. MiniMax M3 gehört einem **anderen**
Anbieter (`owned_by: minimax`) und hat ein **eigenes** Kontingent. Der
Vorlauf brach nach **einem** vom Piloten gezählten Request fail-closed ab;
ein 429 kostet keine Tokens und kein Geld, weil die Anfrage den Provider
nicht erreicht hat.

**Die Reihenfolge ist der Beleg:** Der Tailscale-Nachweis (7–10) lief **vor**
dem ersten Byte, die Allowlist-Prüfung (11) **vor** dem Provideraufruf, und
der Abbruch (21) erfolgte **nach** dem ersten und **vor** dem zweiten
Provideraufruf.

**Zur Kostenklasse:** MiniMax M3 trägt als **einzige** der geprüften Routen
eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Innerhalb des
Plan-Kontingents ist die Route eine Abo-Route und meldet strukturell `0`;
**oberhalb** des Kontingents wäre sie nutzungsabhängig. Der Kontoinhaber hat
dieses Risiko am 15.11.2026 ausdrücklich akzeptiert (Bedingung 8 der
Freigabe). Der Pilot kann es nicht begrenzen (`FLAT_RATE_GAP`), meldet
deshalb `unverifiable_flat_rate` und **keine** Kostenaussage. E1 fehlt
weiterhin; `actual` bleibt unerreichbar.

---

## 5. Der Lauf, wie er ausgeführt wurde

```bash
MCO_E3_APPROVAL=<token> node scripts/real-model-pilot.mjs \
  --human-e3-approved \
  --omp "C:\Users\researcher\AppData\Local\omp\omp.exe" \
  --model manifest/minimax/MiniMax-M3-subscription \
  --access-model flat_rate \
  --endpoint http://100.64.0.10:2100/v1 \
  --max-requests 20 \
  --tasks 1 \
  --extension "C:\MCO-tk12-windows\fixtures\tk14-pilot-lab-extension.ts"
```

| Grenze | Wert | Quelle |
| --- | --- | --- |
| Aufgabenpaare | **1** | `--tasks 1` |
| Requests (vom Pilot gezählt) | max. **20** | `--max-requests 20` |
| Timeout je Arm | **300 s** | der Host (`--max-time=300`) |
| Parallelität | **1** | Pilot |
| Skills | aus | `--no-skills` |
| Fallback-Route | keine | gepinnte Route, Fallback bricht ab |
| Dollargrenze | entbehrlich | Abo-Route: strukturell 0 (`unverifiable_flat_rate`) |
| Host-Kostenkappe | **keine** | auf einer Abo-Route begrenzt sie nichts; die Request-Grenze ist die Grenze |

**Der Schlüssel** (der Harness-Key `MANIFEST_API_KEY`) stand **mit Namen** in
der isolierten `models.yml` des Arms und **nur mit seinem Wert** in der
Kindumgebung. In keiner Datei steht ein Geheimnis.

**Der Request-Zähler ist keine absolute Grenze aller HTTP-Versuche.** Er
zählt die **Agenten-Läufe** des Piloten (`beginRequest()` vor dem Spawn,
`settleRequest()` danach). **Nicht** gezählt werden die **HTTP-Retries** des
Providers und die **Hilfsaufrufe** des Hosts. Die Zahl `providerCalls: 2`
dieses Berichts ist deshalb die Zahl der **vom Piloten gezählten** Läufe,
**nicht** die Zahl der Modellaufrufe. Die Modellaufrufe sind die
Assistenten-Turns der Sessionprotokolle: **7** (Arm A) und **21** (Arm B,
davon 11 in der Task-Phase).

**Ein Hinweis zur Methodik, der beim Vergleich wichtig ist:** Arm A und Arm B
wurden **nicht** mit identischer Aufgabendatei-Ausgangslage gemessen — beide
starteten bei `* 1` und endeten bei `* 2` ✓. Aber Arm B hatte ein
**komprimiertes** Werkzeugergebnis, mit dem der Agent nicht arbeiten konnte
(§2). Das ist die Ursache der Mehrkosten, nicht ein Zufall.

---

## 6. Was dieser Lauf **nicht** behauptet

- **Keine Tokenersparnis.** Es gab **keine** — es gab eine **Mehrbelastung**
  von +78,9 % (Task-Phase) bzw. +368,8 % (mit den Restore-Wiederholungen).
- **Keine Verallgemeinerung auf andere Aufgaben.** Der Befund gilt für
  *diese* synthetische Listing-Aufgabe und *diese* Route. Er sagt nichts
  über Aufgaben, bei denen das komprimierte Ergebnis ausreicht.
- **Keine Kostenaussage.** Die Route meldet strukturell `0`; die Kostenklasse
  bleibt `unverifiable_flat_rate`. H-15 bleibt `unverified_no_actual_source`.
- **Keine Live-Aussage über Modellqualität.** Beide Arme lösten die Aufgabe;
  gemessen wurde die **Lösungsgleichheit**, nicht die Qualität des Modells.
- **Kein Beleg für oder gegen den Kompressionskern.** Die Kompression hat
  gearbeitet; der Agent hat ihr Ergebnis nicht benutzt (§2).
- **Keine Freigabe-Erweiterung.** E1, E2 und E4–E8 bleiben nicht erteilt;
  die eingeschränkte E3-Freigabe bleibt auf das Gateway, das Modell und den
  OMP 18.20.2 begrenzt.
- **Kein Release-Gate.** Die produktive Autorität bleibt gesperrt; der Pilot
  fährt die Labor-Autorität.
- **Keine Push, kein Merge, keine GitHub Actions.** Der Stand dieses Berichts
  liegt in den lokalen Commits.

---

## 7. Was als Nächstes nötig ist

Es gibt **zwei** unabhängige offene Punkte. Beide müssen behoben sein, bevor
ein weiterer Lauf eine verwertbare Tokenzahl liefern kann.

### 7.1 Die Referenz darf nicht am Modell hängen

Der Restore-Nachweis ist der **eigentliche** Zweck des Laufs: er prüft die
zentrale Zusage von MCO. Er darf nicht an der **Transkription** eines
Modells hängen.

Zwei mögliche Wege, **nicht** ausgeführt (außerhalb des Auftrags):

| Weg | Wirkung | Risiko |
| --- | --- | --- |
| **A** — `parseOmpStoreRef` akzeptiert die Referenz **auch ohne** Klammern (ein Normalisierungsschritt vor dem Regex) | der Pfad wird robust gegen ein Modell, das die Klammern weglässt | der Parser wird um eine Form reicher; die **kanonische** Form bleibt die geklammerte |
| **B** — der Restore-Nachweis übergibt die Referenz **nicht** über das Modell, sondern bindet sie an den **Werkzeugaufruf des Hosts** (z. B. über den `toolCallId` des ursprünglichen `bash`-Aufrufs) | der Nachweis prüft den echten Hostpfad **ohne** Transkriptionsrisiko | größerer Eingriff in den Pilot; der Nachweis prüft dann nicht mehr genau den Weg, den ein echter Nutzer geht |

**Empfehlung:** **A** für die Robustheit des Produkts, **B** für die
Messung. Beides zusammen: das Produkt wird robust, und der Benchmark
misst den Produktpfad.

**Erledigt (15.11.2026):** Weg **A** ist umgesetzt und offline gegen den
installierten OMP-Host bewiesen — der Parser akzeptiert die Referenz
jetzt **mit und ohne** die äußeren Klammern, ohne eine Session-,
Berechtigungs- oder TTL-Prüfung zu lockern. Die native Restore-Abnahme
besteht **16 von 16** Prüfungen. Details, Evidenz und die Analyse der
erneuten Zugriffe: `docs/development/tk14-post-e3-findings.md`. Die
Messung dieses Laufs bleibt **unverändert negativ**.

### 7.2 Die Aufgabe muss das komprimierte Ergebnis benutzbar machen

Solange der Agent das komprimierte Ergebnis **nicht verwenden** kann,
misst der Vergleich den **Umweg** des Agenten, nicht die Kompression. Der
Aufgabengenerator muss eine Aufgabe erzeugen, bei der das Listing als
**Werkzeugergebnis** das Material ist, mit dem der Agent arbeitet — oder
der Generator muss prüfen, dass der Agent das komprimierte Ergebnis
verwendet hat, und den Arm sonst als **ungültig** markieren (statt eine
Zahl zu melden).

Der Pilot hat dafür noch keinen Mechanismus. Der saubere Schritt wäre ein
**Zusatzgate**: „hat der Agent das komprimierte Ergebnis benutzt?" — sonst
`PILOT_COMPRESSION_UNUSED`, und der Lauf endet ohne Tokenzahl. Das ist
**besser** als eine Zahl, die den Kern widerlegt, obwohl sie den Kern nicht
misst.

---

## 8. Der Stand des Berichts

Der Lauf ist **beendet**: genau **ein** A/B-Paar, kein zweites Paar, keine
automatische Wiederholung, kein Push, kein Merge, keine GitHub Actions, keine
zusätzliche Installation. Die E3-Freigabe wurde auf die MiniMax-M3-Route
umgestellt (`docs/planning/external-approvals.md`, Bedingung 3 und die neue
Bedingung 8); alle anderen Freigaben (E1, E2, E4–E8) sind **unverändert
nicht erteilt**.

---

# Der zweite Live-Lauf — Restore-Fix-Retest (15.11.2026)

**Status:** **Der Lauf ist sauber durchgelaufen — und hat den Restore-Pfad
nicht ausgelöst.** In Arm B wurde **kein** Werkzeugergebnis komprimiert, es
wurde **keine** Referenz veröffentlicht, und der Agent rief das
Restore-Werkzeug **null** Mal auf. Der Lauf endete **ohne** Abbruch, mit
zwei gelösten Aufgaben — und mit **mehr** Tokens in Arm B. **Dieser Lauf ist
damit kein Beleg für den Restore-Fix.** Der Live-Nachweis steht weiterhin
aus; was neu ist, ist der Befund, *warum* er aussteht.

**Datum:** 15.11.2026 · **Route:** `manifest/minimax/MiniMax-M3-subscription`
**Gateway:** `http://100.64.0.10:2100/v1` · **Host:** OMP 18.20.2

**Freigabe:** die **erweiterte** E3-Freigabe vom 15.11.2026
(`docs/planning/external-approvals.md`, „Die erweiterte E3-Freigabe vom
15.11.2026 — Restore-Fix-Retest"): genau **ein** weiteres A/B-Aufgabenpaar,
ausschließlich für die bestehende `add100.ts`-Aufgabe. **E1, E2 und E4–E8
bleiben unverändert nicht erteilt.**

**Artefakt des Laufs:** `artifacts/e3-retest-run.json` — das vollständige
Pilot-Protokoll dieses Laufs. Es ist ein **Laufartefakt** und **nicht**
eingecheckt (`.gitignore`: `/artifacts/`); die Zahlen dieses Abschnitts sind
aus genau diesem Protokoll abgelesen, nicht geschätzt.

**Quellen:** `docs/planning/external-approvals.md` (die erweiterte Freigabe),
`docs/development/tk14-post-e3-findings.md` (die Diagnose des ersten Laufs
und die Korrektur), `fixtures/tk14/e3-store/` (der überlebende Store des
**ersten** Laufs — der einzige Beleg dafür, wie viele Originale MCO
persistiert, ohne eine Kompression zu veröffentlichen).

---

## 9. Das Ergebnis in einem Satz

Beide Arme lösten die Aufgabe; Arm B verbrauchte **88,0 % mehr Gesamttokens**
(8 802 mehr) als Arm A. **MCO hat in diesem Lauf nichts komprimiert** —
und deshalb misst die Differenz **nicht** die Kompression, sondern das
**Modellverhalten** dieses Laufs. Der Restore-Pfad wurde **nicht**
ausgelöst: **null** Restore-Aufrufe, **keine** veröffentlichte Referenz,
**keine** Restore-Prüfung durch den Host.

## 10. Das Preflight — jede Prüfung vor dem ersten Provideraufruf

| # | Gate | Ergebnis | Beleg |
| --- | --- | --- | --- |
| 1 | **E3 — menschliche Freigabe** | **erteilt (erweitert)** | `docs/planning/external-approvals.md`, erweiterte E3-Freigabe vom 15.11.2026, Bedingungen 1–8 |
| 2 | **E3 — technische Flagge** | vorhanden | `MCO_E3_APPROVAL` (Umgebung) + `--human-e3-approved` |
| 3 | **Modell- und Subscription-Deklaration** | PASS | `--access-model flat_rate`; aus der Modell-ID abgeleitet (`-subscription` → `flat_rate`) |
| 4 | **Route im Katalog** | PASS | `GET /v1/models?route_metadata=true` → `minimax/MiniMax-M3-subscription`, `owned_by: minimax`, `auth_type: subscription`, `provider_model_id: MiniMax-M3` |
| 5 | **Gleiche Modellroute für beide Arme** | PASS | `route.models` in beiden Armen: `["manifest/minimax/MiniMax-M3-subscription"]` |
| 6 | **Kein Provider-Fallback** | PASS | `route.fallbacks: []` in beiden Armen; ein Fallback bricht ab (`PILOT_ROUTE_FALLBACK_REJECTED`), eine Drift ebenso (`PILOT_ROUTE_DRIFT`) |
| 7 | **Tailscale — Knoten verbunden** | PASS | `backendState: Running` |
| 8 | **Tailscale — Peer im eigenen Tailnet** | PASS | `node-alpha.example-tailnet.ts.net.`, Suffix `example-tailnet.ts.net` |
| 9 | **Tailscale — Peer online und aktiv** | PASS | `online: true`, `active: true` |
| 10 | **Tailscale — Ping** | PASS | `pong from node-alpha (100.64.0.10) via 198.51.100.112:41641 in 25ms` |
| 11 | **HTTP-Allowlist** | PASS | `httpException.verified: true` — nur `http://100.64.0.10:2100/v1`, zeichenweise über die ganze Adresse; die Liste nennt genau **eine** Adresse und hat **keinen** globalen Abschalter (`HTTP_ENDPOINT_EXCEPTIONS`, `scripts/real-model-pilot.mjs:254`) |
| 12 | **Request-Gate** | PASS | `maxRequests: 20`, vom Piloten gezählt: **2** (je Arm ein Agentenlauf) — siehe die Retry-Lücke in §15 |
| 13 | **Timeout-Gate** | PASS | 300 s je Arm (`--max-time=300`), Harness-Backstop 30 s; der Abbruch kam **nicht** durch den Timeout — es gab keinen Abbruch |
| 14 | **Parallelität** | PASS | 1 — die Arme liefen nacheinander (`limits.parallelism: 1`) |
| 15 | **`--no-skills`** | PASS | in beiden Armen gesetzt; `auxiliaryProviderCalls: 0` — die Hilfsaufrufe des Hosts sind **null** |
| 16 | **Isolierte Agent-Verzeichnisse und Stores** | PASS | je Arm ein eigenes `PI_CODING_AGENT_DIR`, ein eigenes `MCO_PILOT_STORE_DIR`, ein eigener Workspace; der produktive Benutzer-Store wurde nie benannt |
| 17 | **Secret-Leak** | PASS | der Pilot prüft die Session gegen die Credential-Muster **und** gegen den von ihm selbst übergebenen Schlüsselwert; kein Abbruch |
| 18 | **Native OMP-Restore-Abnahme** | PASS **16/16** | `node scripts/tk12-omp-native-restore.mjs --omp …` gegen den installierten Host, Loopback-Mock, **ohne** Provideraufruf — **vor** dem ersten externen Byte gefahren |
| 19 | **Offline-Preflight (Mock, `127.0.0.1`)** | PASS | beide Arme, `--no-skills`, `--max-time=300`, Extension nur in Arm B, `requestCheck.ok: true`, `settlement.ok: true` |
| 20 | **Dry-Run** | PASS | `providerCalls: 0`, `taskCount: 1`, `arms: [bypass, mco]`, `ceilingUsd: null`, `fallback_index: 0` |
| 21 | **Aufgabenpaar** | PASS | genau **1** (`--tasks 1`), keine Wiederholung, kein zweites Paar |
| 22 | **Restore-Nachweis** | ⚠️ **nicht ausgeführt** | der Pilot prüft den echten Host-Restore **nur**, wenn die Session eine Referenz nennt — hier gab es keine (§13) |
| 23 | **Kostenklasse** | `unverifiable_flat_rate` | Abo-Route: die gemeldeten Kosten bleiben strukturell 0; `h15: unverified_no_actual_source` |

## 11. Der A/B-Vergleich

Beide Arme liefen mit derselben Route, derselben Aufgabenstellung, derselben
Ausgangsdatei (1 125 Byte) und getrennten Verzeichnissen. Beide lösten die
Aufgabe deterministisch geprüft (`verifyTaskSolution`: „the multiplier is 2").

| Feld | Arm A (MCO aus) | Arm B (MCO an) | Δ |
| --- | --- | --- | --- |
| Input-Tokens | 3 550 | 3 933 | **+383 (+10,8 %)** |
| Output-Tokens | 303 | 786 | **+483 (+159,4 %)** |
| Cache-Read-Tokens | 6 144 | 14 080 | **+7 936 (+129,2 %)** |
| Cache-Creation-Tokens | 0 | 0 | 0 |
| **Gesamttokens** | **9 997** | **18 799** | **+8 802 (+88,0 %)** |
| Nicht gecachte Tokens (ohne Cache-Read) | 3 853 | 4 719 | **+866 (+22,5 %)** |
| Agent-Turns (Modellaufrufe) | 3 | 5 | +2 |
| Latenz (Wanduhr des Arms) | 8 530 ms | 22 225 ms | +13 695 ms (+160,6 %) |
| Task-Erfolg | ✅ gelöst | ✅ gelöst | — |
| Restore-Aufrufe des Agenten | 0 (kein Store) | **0** | — |
| Restore-Erfolg | n. z. | **n. z. — es gab keinen Restore** | — |
| Modellroute | `manifest/minimax/MiniMax-M3-subscription` | identisch | — |
| Fallback-Index | 0 | 0 | — |
| Vom Piloten gezählte Requests | 1 | 1 | 0 |
| **Angewandte Kompressionen** | 0 | **0** | — |

### Zur Usage-Semantik — und warum hier nichts doppelt gezählt wird

Der Pilot rechnet **zwei** Summen und stellt beide gegen die
**providergemeldete** Gesamtzahl je Turn:

| Arm | input + output + cacheRead | cacheCreation | = `sumWithCache` | providergemeldete Gesamttokens | `cacheIncludedInInput` |
| --- | --- | --- | --- | --- | --- |
| A | 3 550 + 303 + 6 144 = 9 997 | 0 | 9 997 | **9 997** | **false** |
| B | 3 933 + 786 + 14 080 = 18 799 | 0 | 18 799 | **18 799** | **false** |

Die Cache-Read-Tokens sind **nicht** in den Input-Tokens enthalten — das ist
der Gleichheitsbeweis, nicht eine Annahme. Eine doppelte Addition von
Cache-Tokens ist damit **ausgeschlossen**: die Gesamtzahl ist
`input + output + cacheRead + cacheCreation`, und die Spalte „nicht gecacht"
ist `input + output` — die Tokenmenge, für die der Anbieter ohne
Cache-Vorteil abrechnet. **Keine Tokenzahl dieses Abschnitts ist geschätzt**;
alle stammen aus dem Pilot-Protokoll des Laufs.

## 12. Tokenersparnis oder Mehrverbrauch

**Mehrverbrauch, nicht Ersparnis** — in der gemessenen Größe:

- **Gesamttokens: +8 802 (+88,0 %)** in Arm B gegenüber Arm A.
- **Nicht gecachte Tokens: +866 (+22,5 %)** in Arm B gegenüber Arm A.

**Und dennoch ist das keine Tokenersparnis-Aussage über MCO** — und
**keine** über die Kompression im Besonderen. In diesem Lauf wurde in Arm B
**kein einziges** Werkzeugergebnis komprimiert (`compressedResults: 0`). Die
Kompression war damit am gesamten Tokenunterschied **nicht beteiligt**; was
gemessen wurde, ist der Unterschied zwischen zwei **Modellläufen** (§13).

## 13. Restore- und Wiederholungsdiagnose

### 13.1 Die Zählung im MCO-Arm

**Die Zählung selbst.** Alle Zahlen dieser Tabelle sind **gezählt**, nicht
geschätzt: sie stammen aus dem Pilot-Protokoll des Laufs
(`artifacts/e3-retest-run.json`), das die Wirksamkeitsdiagnose je Arm aus
dem **eigenen** Sessionprotokoll des Arms liest. Für diesen Lauf wurden drei
**Zählfelder** ergänzt — `failedRestores`, `restoreReferenceShapes` und die
explizite `bracketed`/`bare`/`other`-Trennung
(`scripts/tk14-effectiveness-analysis.mjs`, `summarise()` und
`referenceShapeOf()`); sie sind **rein additiv** und verändern weder das
Verhalten des Agenten noch das des Kompressionskerns. Die Tabelle zählt also
genau das, was §4 des Auftrags verlangt — und sie zählt es **null**, weil
das Restore-Werkzeug nie gerufen wurde.

| Beobachtung | Arm A | Arm B | Bedeutung |
| --- | --- | --- | --- |
| Angewandte Kompressionen | 0 | **0** | kein Werkzeugergebnis wurde komprimiert |
| Restore-Aufrufe des Agenten | 0 | **0** | das Restore-Werkzeug wurde **nie** gerufen |
| Erfolgreiche Restore-Aufrufe | 0 | **0** | — |
| Fehlgeschlagene Restore-Aufrufe | 0 | **0** | es gab **keinen** Restore-Fehler |
| Erneute Zugriffe auf dasselbe Original | 1 | **3** | Arm B las die Datei **viermal**, Arm A **zweimal** |
| Referenzformen übermittelt (`bracketed`/`bare`/`other`) | 0/0/0 | **0/0/0** | es wurde **keine** Referenz übermittelt |
| `compressionUnused` | false | **false** | es gab keine angewandte Kompression, die ungenutzt blieb |
| Store nach dem Arm | leer | **nur das Journal** (mindestens) | `inspectRestore`: „the stored originals are readable", `resolved: false` |
| Extension | — | admitted, geöffnet, freigegeben | `authority: laboratory`, `closeCode: MCO_OMP_STORE_CLOSED` |

### 13.2 Die zwei Fragen des Auftrags — und ihre Antworten

**„Übermittelt das Modell die Referenz weiterhin ohne eckige Klammern?"**
→ **In diesem Lauf nicht messbar, weil das Modell gar keine Referenz
übermittelt hat.** Es wurde ihm keine veröffentlicht (`restore.resolved:
false`), also rief es das Werkzeug nicht auf
(`restoreReferenceShapes: 0/0/0`). Die Beobachtung des ersten Laufs (6× ohne
Klammern) ist damit **weder bestätigt noch widerlegt**.

**„Ist der echte Host-Restore diesmal erfolgreich?"**
→ **Nicht ausgeführt, also nicht geprüft.** Der Pilot fragt den echten Host
nur dann, wenn die Session eine Referenz nennt (`if (restore.resolved ===
true)`); ohne Referenz entfällt der Nachweis. Der Lauf meldet deshalb
`restore.ok: true` **ohne** Restore-Prüfung — das ist ein *Nicht-Zutreffen*,
kein Bestehen.

### 13.3 Warum die Kompression diesmal nicht auslöste — und was das beweist

Der Kern ist **nicht** defekt: der Dispatcher wählt eine Strategie **vor**
der Persistenz (`packages/mco-core/src/compression/orchestration.js:704`
gegenüber `:748`), und ein unklassifizierbares Ergebnis ist ein **Bypass**
mit dem Originaltext. Ob die *Werkzeugausgabe* des Agenten diesmal
klassifizierbar war, ist aus dem verbliebenen Protokoll **nicht** ablesbar:
**das Arm-Transkript wurde mit dem Arm-Verzeichnis gelöscht**, und der Pilot
berichtet nur die Zählung, nicht die Befehle.

Belegbar ist die **Mechanik** aus dem überlebenden Store des **ersten**
Laufs (`fixtures/tk14/e3-store/`): dort stehen **vier** persistierte
Originale (2 918, 1 209, 1 125 und 1 342 Byte) neben dem Journal — aber nur
**eine** veröffentlichte Kompression. Das heißt: **MCO persistiert auch
Originale, deren Kompression am Ende nicht veröffentlicht wird.** Eine
persistierte Originaldatei ist deshalb **kein** Beleg dafür, dass der Agent
eine Kompression zu Gesicht bekam.

Und der **Unterschied zum ersten Lauf** ist dokumentiert: dort war es
`sed -n '1,40p' add100.ts`, dessen Ausgabe die 31-zeilige Liste war und
klassifiziert wurde (1 125 → 422 Byte); `cat -n add100.ts` (1 342 Byte, mit
eigener Zeilennummerierung) blieb **unkomprimiert**. Die Klassifizierung
hängt an der **Form** der Ausgabe, nicht an der Datei. In diesem Lauf hat
der Agent die Datei viermal gelesen und **keine** dieser Ausgaben war
klassifizierbar.

### 13.4 Was ist **nicht** die Ursache der Mehrkosten

Die zwei zusätzlichen Turns in Arm B sind **keine** Folge eines
Restore-Problems: es gab **kein** Restore-Problem. Es waren **drei weitere
Lesezugriffe** auf dieselbe Datei. Arm B hatte zusätzlich ein Werkzeug mehr
in der Palette (`mco_restore_original`), das der Agent allerdings **nie**
benutzt hat. Die Differenz zwischen den Armen ist damit eine
**Modellstreuung** (das Modell liest die Datei unterschiedlich oft) — nicht
ein Effekt von MCO.

## 14. Vergleich zum ersten Live-Lauf

| Kennzahl | 1. Lauf | 2. Lauf | Veränderung |
| --- | --- | --- | --- |
| **Arm A — Gesamttokens** | 29 113 | 9 997 | **−65,7 %** |
| **Arm B — Gesamttokens** | 52 075 | 18 799 | **−63,9 %** |
| Arm A — nicht gecacht | 6 914 | 3 853 | −44,3 % |
| Arm B — nicht gecacht | 8 006 | 4 719 | −41,1 % |
| Arm A — Turns | 7 | 3 | −4 |
| Arm B — Turns (Task-Phase) | 11 | 5 | −6 |
| Arm B — Turns (mit Restore-Nachweis) | 21 | 5 | −16 |
| **B − A, Gesamttokens** | **+22 962 (+78,9 %)** | **+8 802 (+88,0 %)** | **+9,1 Prozentpunkte** |
| **B − A, nicht gecacht** | **+1 092 (+15,8 %)** | **+866 (+22,5 %)** | +6,7 Prozentpunkte |
| Angewandte Kompressionen (Arm B) | 1 | **0** | −1 |
| Restore-Aufrufe (Arm B) | 6 (alle abgelehnt) | **0** | −6 |
| Restore-Erfolg | ❌ `unavailable or unauthorized` | **nicht ausgeführt** | — |

**Die Zahlen sind nicht vergleichbar, und genau das ist der Befund.** Die
relativen Werte (+78,9 % → +88,0 %) liegen beide über null, aber sie
messen **zwei verschiedene Dinge**:

- Im **ersten** Lauf hat MCO **ein** Ergebnis komprimiert, der Agent hat es
  **nicht** benutzt, hat die Originalbytes **sechsmal** selbst gelesen und
  das **defekte** Restore-Werkzeug **sechsmal** gerufen. Die Mehrkosten waren
  die Folge des **Umwegs um ein defektes Werkzeug** — und der Agent hat
  danach noch 10 Turns im Restore-Nachweis verbraucht (+368,8 % mit diesen
  Turns).
- Im **zweiten** Lauf hat MCO **nichts** komprimiert. Der Agent hat die
  Datei **viermal** gelesen (statt zweimal) und **null** Restore-Aufrufe
  gemacht. Die Mehrkosten sind die Folge **seines eigenen Verhaltens**.

Die **absolute** Abnahme beider Arme (−65,7 % bzw. −63,9 %) ist die
Abnahme der **Wiederholungsturns des ersten Laufs** — nicht die Wirkung
der Korrektur. **Die Wirkung der Korrektur auf die Tokenzahl ist damit
weiterhin unbelegt.** Sie ist es nicht nur deshalb, weil die Korrektur
online nicht wirkt, sondern weil sie in diesem Lauf **nie zum Einsatz
kam**.

## 15. Abbruch- und Sicherheitsbedingungen

Keine der Abbruchbedingungen wurde ausgelöst (`abort.triggered: false`,
`abort.code: null`):

| Bedingung | Ergebnis |
| --- | --- |
| Unbekannte Route | **PASS** — beide Arme melden dieselbe gepinnte Route |
| Unerlaubter Fallback | **PASS** — `fallbacks: []` in beiden Armen |
| Secret-Leak | **PASS** — der Pilot prüft Muster **und** den übergebenen Schlüsselwert gegen die Session |
| Fehlende Usage | **PASS** — `observationsWithoutInput: 0`, `observationsWithoutOutput: 0`, `complete: true` |
| Fehlerhafter Restore | **nicht einschlägig** — es wurde **kein** Restore ausgeführt (§13.2) |
| Unkontrollierbare Provideraufrufe | **PASS** — 8 Modellaufrufe insgesamt, 0 Hilfsaufrufe, Abbruchregeln unberührt |

**Die bekannte Retry-Erfassungslücke bleibt ausdrücklich bestehen.** Das
Request-Limit ist **keine** absolute Obergrenze sämtlicher HTTP-Versuche.
Der Zähler des Piloten zählt die **Agenten-Läufe** (`beginRequest()` vor dem
Spawn, `settleRequest()` danach): **2** in diesem Lauf — je **ein** Agentenlauf
pro Arm. **Nicht** gezählt werden die **HTTP-Retries** des Providers und die
**Hilfsaufrufe** des Hosts. Die tatsächlich vom Modell bedienten Aufrufe waren
**3** (Arm A) und **5** (Arm B) — **8** Modellaufrufe bei **2** gezählten
Requests. Die Grenze von 20 war eingehalten (1 je Arm), aber sie begrenzt
nicht die Zahl der HTTP-Versuche.

## 16. Bewertung der Aussagekraft

**Kurz und hart: dieser Lauf ist als A/B-Messung der Kompression
unbrauchbar — und als Beleg für den Restore-Fix unbrauchbar. Er ist als
Befund brauchbar.**

| Frage | Antwort dieses Laufs | Tragkraft |
| --- | --- | --- |
| Funktioniert der Restore-Fix live? | **nicht geprüft** — kein Restore ausgeführt | **keine** |
| Übermittelt das Modell die Referenz ohne Klammern? | **nicht messbar** — keine Referenz übermittelt | **keine** |
| Spart MCO Tokens? | **nicht gemessen** — es wurde nichts komprimiert | **keine** |
| Was ist gemessen worden? | die **Modellstreuung** zweier Läufe derselben Aufgabe | **mittel** (Aussage über diesen Lauf) |
| Ist die Tokenersparnis widerlegt? | **nein** — der erste Lauf widerlegte sie; dieser Lauf misst sie nicht | — |

**Warum der Vergleich nicht trägt.** Arm A und Arm B unterschieden sich in
diesem Lauf an genau **einer** wirksamen Stelle: der Arm B hatte die
MCO-Extension geladen. Alles, was MCO tun soll — komprimieren, referenzieren,
Original wiederherstellen — hat **nicht stattgefunden**. Damit ist der
**gesamte** gemessene Unterschied auf **Streuung** zurückzuführen: ein Modell
liest dieselbe Datei beim einen Mal zweimal und beim anderen viermal. Bei
**einem** Paar, **einer** Aufgabe und **einer** Datei ist dieser Unterschied
nicht von einem MCO-Effekt zu trennen — in **keine** Richtung.

**Der Befund, der bleibt.** Der Pilot hat genau die Lücke offengelegt, die
der erste Lauf in §7.2 benannt hat: **es gibt kein Gate, das einen Lauf
verwirft, in dem die Kompression nicht ausgelöst hat.** Der Pilot meldet
eine Tokenzahl — hier +88,0 % — für einen Arm, in dem **keine** Kompression
stattfand. `compressionUnused: false` sagt das **nicht**: die Kennung
bezieht sich auf eine *angewandte, aber ungenutzte* Kompression; eine
**gar nicht angewandte** Kompression fällt durch das Raster. Ein Gate
`PILOT_COMPRESSION_UNUSED` (beide Arme müssen eine angewandte Kompression
mit einem benutzten Ergebnis zeigen, sonst **keine** Tokenzahl) ist damit
**nicht** optional, sondern die Bedingung dafür, dass ein A/B-Lauf überhaupt
einen A/B-Vergleich ist.

**Was der Lauf zusätzlich zeigt.** Die Kompression hängt an der **Form** der
Werkzeugausgabe, nicht an der Datei: dieselbe Datei wurde im ersten Lauf
über `sed -n '1,40p'` komprimiert (1 125 → 422 Byte) und über `cat -n`
nicht. Ein A/B-Lauf auf einer Aufgabe, deren Werkzeugausgabe der Agent
*zufällig* formt, ist damit ein Lotteriespiel. Das ist die präzise Fassung
des §7.2-Befunds des ersten Laufs: **der Pilot braucht eine Aufgabe, bei der
die komprimierbare Form der Ausgabe garantiert ist** — sonst misst er den
Umweg des Agenten, nicht die Kompression.

## 17. Der Stand des zweiten Laufs

Der Lauf ist **beendet**: genau **ein** A/B-Paar, kein zweites Paar, keine
automatische Wiederholung, kein Push, kein Merge, keine GitHub Actions, keine
zusätzliche Installation, keine neue Entwicklungsphase. Die E3-Erweiterung
vom 15.11.2026 ist damit **ausgeschöpft**; **E1, E2 und E4–E8 bleiben
unverändert nicht erteilt**, und die Kostenklasse bleibt
`unverifiable_flat_rate` (`h15: unverified_no_actual_source`).

**Was als Nächstes nötig wäre** (nicht ausgeführt, nicht beauftragt):

1. **Das Gate `PILOT_COMPRESSION_UNUSED`** — ein Lauf, in dem die
   Kompression nicht ausgelöst hat, darf **keine** Tokenzahl melden.
2. **Die Arm-Transkripte und -Stores aufbewahren** — der Pilot löscht sie
   mit dem Arm. Ohne sie sind „welche Form hatte die Ausgabe?" und „wurde
   überhaupt etwas persistiert?" **nicht** beantwortbar; genau diese Frage
   hat diesen Lauf unentscheidbar gemacht.
3. **Eine Aufgabe mit garantiert komprimierbarer Werkzeugausgabe** — oder
   eine Vorschau-Ausgabe, die der Agent nicht umgehen kann.
4. **Erst dann** ein weiterer Live-Lauf — und dann mit **mehr als einem**
   Paar, weil ein Paar keine Streuung von einem Effekt trennt.

---

# Der dritte Live-Lauf — Log-Kompression Effectiveness (15.11.2026)

**Status:** **Der Lauf ist abgebrochen — in Arm A, vor Arm B. Es gibt keine
A/B-Messung.** Der Lauf endete mit `PILOT_OMP_FAILED`: der Host erkannte
eine **Denkschleife** des Modells und erschöpfte das Wiederholungsbudget.
Arm B wurde **nicht** gestartet, weil die dritte E3-Freigabe genau das
vorschreibt.

**Datum:** 15.11.2026 · **Route:** `manifest/minimax/MiniMax-M3-subscription`
**Gateway:** `http://100.64.0.10:2100/v1` · **Host:** OMP 18.20.2
**Aufgabe:** `--task-set tk14-r3-log` (`test-run.log`, 39 325 Byte)

**Freigabe:** `docs/planning/external-approvals.md`, „Die dritte E3-Freigabe
vom 15.11.2026 — Log-Kompression Effectiveness" (Bedingungen 1–10).

**Artefakte:** `artifacts/e3-live-run-3.json` (das Laufartefakt),
`artifacts/e3-live-run-3/bypass-session.jsonl` (das erhaltene
Arm-A-Transkript — der Pilot löscht es nicht, weil der Arm **nicht**
erfolgreich beendet wurde).

**Quellen:** `docs/development/tk14-r3-live-run-plan.md` (der Ablauf),
`docs/development/tk14-r4-live-task-wiring.md` §7 (die CLI-Syntax),
`docs/development/e3-preflight-report.md` (die Grenzen der Gates).

---

## 18. Das Ergebnis in einem Satz

Der Lauf hat **keine** Tokenersparnis gemessen und **keinen** Mehrverbrauch
belegt: **Arm A (MCO aus) brach ab**, bevor das Modell eine Antwort gab, und
**Arm B (MCO an) wurde nie gestartet**. Die Aussage ist damit
**nicht aussagekräftig** — nicht „Mehrverbrauch", nicht „Ersparnis".

## 19. Das Preflight — jede Prüfung vor dem ersten Provideraufruf

Alle Prüfungen liefen **vor** dem Lauf und waren grün.

| # | Prüfung | Ergebnis |
|---|---|---|
| 1 | Arbeitsbaum | **sauber**, bis auf die dokumentierte Freigabeänderung (`docs/planning/external-approvals.md`) |
| 2 | Branch / HEAD | `feat/tk13-pi-adapter` · `34658a62519a4f29f878723d60e880f54e043219` (`34658a6`) — **wie erwartet** |
| 3 | Native OMP-Hostintegration | **OVERALL PASS** (18 Prüfungen) |
| 4 | Native Restore-Abnahme | **16 PASS, 0 FAIL, 0 BLOCKED** |
| 5 | Offline-Abnahme R3 | `ok: true`, 3/3 Arme |
| 6 | Offline-Abnahme R4 | `ok: true`, alle Prüfungen grün, 3/3 Arme |
| 7 | Offline-Preflight des Piloten | `requestCheck.ok: true`, `settlement.ok: true`, `extensionLoaded: true`, **kein** Provideraufruf |
| 8 | Dry-Run mit `--task-set tk14-r3-log` | `providerCalls: 0`, `taskSet: "tk14-r3-log"`, `taskCount: 1`, `tasks[0].file: "test-run.log"`, `bytes: 39325` |
| 9 | Gate `PILOT_COMPRESSION_UNUSED` | in den `abortConditions` **enthalten** |
| 10 | E3-Gate ohne Token | `PILOT_E3_APPROVAL_REQUIRED`, `providerCalls: 0` — **fail-closed** |
| 11 | E3-Gate nur mit Token | `PILOT_E3_APPROVAL_REQUIRED`, `providerCalls: 0` — das Flag `--human-e3-approved` ist **zusätzlich** nötig |
| 12 | HTTP-Allowlist | eine fremde HTTP-Adresse → `PILOT_ENDPOINT_NOT_HTTPS`, `providerCalls: 0` |
| 13 | OMP-Version | `omp/18.20.2` |
| 14 | Tailscale-Peer | `100.64.0.10` = `node-alpha.example-tailnet.ts.net.`, `Online: true`, `Active: true`, Tailnet `example-tailnet.ts.net` wie der eigene Host, `BackendState: Running`, `ping: pong … in 35ms` |
| 15 | Route gepinnt | `model: manifest/minimax/MiniMax-M3-subscription`, `fallback_index: 0`, `accessModel: flat_rate`, `httpException.verified: true` |
| 16 | `MANIFEST_API_KEY` | in der Umgebung gesetzt, **nicht** in einer Datei |

**Kompressionsaktivierung im Offline-Mock (Schritt 6, ohne Provider):**
Arm A erhielt **39 325** Byte, Arm B **6 476** Byte **desselben** Payloads;
die Referenz war gültig, das Original **byteweise** wiederherstellbar; das
Gate wies einen Lauf ohne Kompression ab.

## 20. Der Lauf, wie er ausgeführt wurde

```bash
cd /work/mco-tk12-windows

MCO_E3_APPROVAL='<Token der dritten E3-Freigabe>' \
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

**Ergebnis:** `providerCalls: 1` (ein OMP-Prozessaufruf = Arm A), Exit-Code
`0` des Piloten, `abort.code: "PILOT_OMP_FAILED"`, `abort.at: "task 0 /
bypass"`, `taskCount: 0`.

## 21. Die A/B-Messtabelle — mit den echten Providerwerten

**Es gibt keine A/B-Messtabelle.** Arm B existiert nicht. Die folgende
Tabelle ist deshalb **kein Vergleich**, sondern die **vollständige
End-to-End-Tokenbilanz des beendeten Arms A** — inklusive der
ineffektiven Durchläufe, ohne nachträgliche Bereinigung.

| Feld | Arm A (MCO aus) | Arm B (MCO an) | Δ |
| --- | --- | --- | --- |
| Provider-Requests (vom Piloten gezählt) | 1 | **nicht gelaufen** | — |
| Provider-Tokenbeobachtungen (mit_usage) | **3** | **nicht gelaufen** | — |
| Input-Tokens | **2 806** | — | — |
| Output-Tokens | **411** | — | — |
| Cache-Read-Tokens | **5 760** | — | — |
| Cache-Creation-Tokens | **0** | — | — |
| **Gesamttokens** | **8 977** | — | — |
| Nicht gecachte Tokens (Input + Output) | **3 217** | — | — |
| Agent-Turns (mit Usage) | 3 | — | — |
| Agent-Turns (insgesamt, inkl. 11 Loop-Guard-Turns) | 14 | — | — |
| Provider-Requests laut `usage`-Zählung | 3 | — | — |
| Latenz (Wall-Clock der Arm-Session, aus dem Transkript) | **101 s** (20:15:51 → 20:17:32) | — | — |
| Task-Erfolg (4 Orte + 4 Meldungen) | ❌ **nicht erreicht** | — | — |
| Kompressionsaktivierungen | n. z. (kein MCO im Bypass-Arm) | — | — |
| Restore-Aufrufe / Erfolge / Fehler | n. z. (kein Store im Bypass-Arm) | — | — |
| Erneute Originalzugriffe | **2** (zwei `cat test-run.log` ohne Inhalt) | — | — |
| Modellroute | `manifest/minimax/MiniMax-M3-subscription` | — | — |
| Fallback-Index | **0** | — | — |

**Herkunft der Tokenwerte:** die **drei** Zeilen mit
`usage.totalTokens > 0` aus dem erhaltenen Arm-A-Transkript
(`artifacts/e3-live-run-3/bypass-session.jsonl`) — **provider-reported**:

| Turn | input | output | cacheRead | cacheWrite | total | stopReason |
|---|---|---|---|---|---|---|
| 1 | 2 514 | 157 | 128 | 0 | 2 799 | `toolUse` |
| 2 | 163 | 157 | 2 688 | 0 | 3 008 | `toolUse` |
| 3 | 129 | 97 | 2 944 | 0 | 3 170 | `toolUse` |
| **Summe** | **2 806** | **411** | **5 760** | **0** | **8 977** | — |

**Die elf weiteren Assistenten-Turns melden `usage` mit lauter Nullen** —
der Host hat sie als **Fehler** verworfen (Loop-Guard), bevor ihr Inhalt
billable wurde. Sie stehen deshalb **nicht** in der Bilanz, aber **nicht**,
weil sie herausgerechnet wurden, sondern weil der Provider für sie **keine**
Tokens gemeldet hat.

**Abweichung zum Artefakt:** `artifacts/e3-live-run-3.json` meldet
`usage.observations: 0` und `usageByArm.bypass` mit lauter Nullen, weil der
Arm **vor** der Abrechnung (`settleRequest`) abbrach. Die Werte oben stammen
aus dem **Transkript**, das der Pilot deshalb **nicht** gelöscht hat. Das
Artefakt bleibt unverändert so, wie der Pilot es schrieb — es wird **nicht**
nachbearbeitet.

## 22. Was genau abgebrochen ist — die Diagnose

### 22.1 Die drei echten Turns

Der Agent rief **dreimal** `bash` mit `cat test-run.log` auf. Die ersten
**zwei** Tool-Ergebnisse waren **kein Dateiinhalt**, sondern der
Readiness-Platzhalter des überwachten Dienstlaufs:

```
read-test-log: starting pid=26792
NOT ready — readiness timed out after 1s; process state: starting.
Ignored timeout: service-only; readiness follows ready.timeout.
```

Der **dritte** Aufruf lieferte das vollständige Log (die Datei ist
**39 325** Byte groß, der Werkzeugtext **39 326** Byte; der Daemon des
Hosts meldete `outputBytes: 39325`). Das Modell hatte den Inhalt also
**im Kontext**.

### 22.2 Die Denkschleife

Nach dem dritten Tool-Ergebnis lieferte das Modell **11 Mal** eine leere
Antwort. Der Host erkannte dabei jeweils einen wiederholten Zyklus von
**309** bzw. **317** Zeichen:

```
Thinking loop detected: the model repeated near-identical content
(repeated an exact 309-character cycle 4× back-to-back).
Treating as a stream stall and retrying.
```

Der Loop-Guard unterbrach jeden Versuch mit einer Korrektur-Notice
(`thinking-loop-redirect`), das Wiederholungsbudget (**10** Versuche) war
erschöpft, und der Host endete mit **Exit-Code 1**. Der Pilot meldete
`PILOT_OMP_FAILED` und brach **vor Arm B** ab.

**Die Ursache ist nicht die Kompression.** Sie liegt in der
**Modellinteraktion**: Das Modell hat nach zwei **leeren** Werkzeugausgaben
den Zustand „die Datei ist nicht lesbar" nicht verlassen können und
stattdessen denselben Denkzyklus wiederholt. Der **dritte** Aufruf hat die
Datei dann geliefert — der Loop begann **danach**, also **nach** dem
erfolgreichen Lesen.

### 22.3 Was der Lauf **nicht** belegt

- **Keine** Aussage über die Kompression: Arm B lief nicht, es gibt keine
  Kompressionsaktivierungen, keine Restore-Aufrufe, keine wiederholten
  Originalzugriffe **mit** MCO.
- **Keine** Aussage über die Modellqualität: das Modell hat **nie** geantwortet.
- **Keine** Aussage über die Route: der Lauf endete vor dem Route-Check des
  Arms; `fallback_index: 0` ist die **gepinnte** Vorgabe, nicht eine
  **beobachtete** Antwort.
- **Kein** Vergleich: eine Arm-A-only-Messung gegen **keinen** Arm B ist kein
  A/B-Ergebnis.

## 23. Bewertung der Aussagekraft

**Weiterhin nicht aussagekräftig.** Weder eine Tokenersparnis noch ein
Mehrverbrauch ist belegt. Die drei vorherigen Live-Läufe (zwei
`add100.ts`-Läufe, ein R3-Log-Lauf) haben die **Kompressionswirkung** damit
**nicht** gemessen.

**Was der Abbruch offenlegt — und was nicht.** Die Ursache ist **nicht**
MCO und **nicht** die Aufgabenwahl: der Pilot lief mit dem Task-Set
`tk14-r3-log`, die Fixture war identisch in beiden Armen, die Route war
gepinnt, der Host war 18.20.2, das Werkzeug lieferte die Datei. Der Abbruch
ist ein **Modell-Verhalten auf diesem Task** — ein Denkzyklus nach einer
Werkzeugausgabe von 39 KB. Das ist ein **Befund über die Robustheit des
Modells gegen große Werkzeugausgaben**, nicht über MCO.

**Für den nächsten Versuch** (nicht beauftragt, nicht ausgeführt) sind drei
Dinge **nicht** in Bewegung zu setzen, weil sie alle das Messproblem
verschleiern würden: kein Timeout, kein Prompt-Tuning, kein Task-Set-Wechsel.
Die **Aufgabe** ist die richtige; der **Abbruch** ist ein echter Befund.

## 24. Der Stand des dritten Laufs

Der Lauf ist **beendet**: **ein** A/B-Paar wurde begonnen, **Arm A** ist
abgebrochen, **Arm B** wurde nicht gestartet, es gab **keine** automatische
Wiederholung, **keinen** Push, **keinen** Merge, **keine** GitHub Actions,
**keine** zusätzliche Installation, **keine** neue Entwicklungsphase.

**Die dritte E3-Freigabe ist damit verbraucht.** **E1, E2 und E4–E8 bleiben
unverändert nicht erteilt**; die Kostenklasse bleibt
`unverifiable_flat_rate` (`h15: unverified_no_actual_source`), und das
ausdrücklich akzeptierte Restrisiko möglicher nutzungsabhängiger Kosten
oberhalb des Subscription-Kontingents bleibt dokumentiert.

**Offen bleibt** der Live-Nachweis der Kompressionswirkung. Er braucht eine
**neue** menschliche E3-Freigabe.

---

> **Nachtrag vom 15.11.2026 — TK-14-R5 (die Live-Abbruchdiagnose).**
> Die beiden offenen Fragen aus §21 und §22 sind inzwischen **beantwortet**:
> der **Readiness-Platzhalter** der ersten beiden Aufrufe ist gegen den
> **echten OMP-Host** mit einem **lokalen Mock** **zeichengleich**
> reproduziert (das **Modell** selbst schickte den `ready`-Block mit Port 1),
> und die **elf leeren Antworten** sind gegen den Quelltext des **lokalen
> Loop-Guards** des Hosts klassifiziert (der Guard brach jeden Strom **mitten
> im Denken** ab; der Provider meldete für diese Versuche **keine** Tokens).
> Außerdem ist der **Fehler des Artefakts** korrigiert: `usage.observations: 0`
> trotz drei provider-gemeldeter Turns — der Pilot rechnete die Usage **nach**
> den Abbruchprüfungen ab und verlor sie dadurch. Siehe
> **„TK-14-R5 — Die Live-Abbruchdiagnose"**
> (`docs/development/tk14-r5-live-abort-diagnosis.md`).

---

# Der vierte Live-Lauf — Token Effectiveness (15.11.2026)

**Status:** **Beide Arme liefen auf der MiniMax-M3-Route und beide Arme
haben die Aufgabe gelöst — aber in Arm B wurde kein einziges
Werkzeugergebnis komprimiert.** Der Pilot brach am Gate
`PILOT_COMPRESSION_UNUSED` ab. Es gibt damit **keinen gültigen
A/B-Vergleich** der Kompressionswirkung: die Differenz zwischen den
Armen misst die **Modellstreuung**, nicht die Kompression.

**Datum:** 15.11.2026 · **Route:** `manifest/minimax/MiniMax-M3-subscription`
**Gateway:** `http://100.64.0.10:2100/v1` · **Host:** OMP 18.20.2
**Aufgabe:** `--task-set tk14-r3-log` (`test-run.log`, 39 325 Byte)

**Freigabe:** `docs/planning/external-approvals.md`, „Die vierte E3-Freigabe
vom 15.11.2026 — Token Effectiveness" (Bedingungen 1–11).

**Artefakte:** `artifacts/e3-live-run-4.json` (das Laufartefakt,
unverändert), `artifacts/e3-live-run-4.stderr.log` (leer — der Pilot
schrieb nichts auf stderr).

**Quellen:** `docs/development/tk14-r5-live-abort-diagnosis.md` (die
Abbruchdiagnose), `docs/development/tk14-r6-stability-report.md` (der
Stabilitätsbericht), `docs/development/real-model-pilot-runbook.md` (der
Ablauf), `docs/development/subscription-route-readiness.md` (die Route).

---

## 25. Das Ergebnis in einem Satz

Der Lauf hat **beide** Arme gefahren, **beide** Arme haben die vier
Fehlerorte und die vier Fehlermeldungen **richtig** erkannt, und die
Provider-Usage ist in **beiden** Armen **vollständig** — aber die
Kompression hat in Arm B **nicht stattgefunden**. Der Pilot hat den Lauf
deshalb am Gate `PILOT_COMPRESSION_UNUSED` beendet, und die Tokenbilanz
ist **keine** Messung der Kompressionswirkung.

## 26. Das Preflight — jede Prüfung vor dem ersten Provideraufruf

| # | Prüfung | Ergebnis | Beleg |
|---|---|---|---|
| 1 | **Arbeitsbaum** | **sauber** | `git status --short` ohne Ausgabe |
| 2 | **Branch / HEAD** | `feat/tk13-pi-adapter` · `a099b41` (vierter Lauf), `d2b4f33` (R5/R6), `35f6285` | `git log --oneline -3` |
| 3 | **E3 — menschliche Freigabe** | **erteilt (4. Freigabe)** | `docs/planning/external-approvals.md`, „Die vierte E3-Freigabe vom 15.11.2026" |
| 4 | **E3 — technische Flagge** | vorhanden | `MCO_E3_APPROVAL` (Umgebung) + `--human-e3-approved` |
| 5 | **OMP-Version** | `omp/18.20.2` | `omp.exe --version` |
| 6 | **Native OMP-Hostintegration** | **OVERALL PASS** (18 Prüfungen) | `scripts/tk12-omp-host-integration.mjs` |
| 7 | **Native Restore-Abnahme** | **16 PASS, 0 FAIL, 0 BLOCKED** | `scripts/tk12-omp-native-restore.mjs` |
| 8 | **Offline-Abnahme R3** | `ok: true`, 3/3 Arme | `scripts/tk14-r3-offline-acceptance.mjs --omp=…` |
| 9 | **Offline-Abnahme R4** | `ok: true`, 3/3 Arme | `scripts/tk14-r4-offline-acceptance.mjs --omp …` |
| 10 | **Offline-Preflight des Piloten** | `requestCheck.ok: true`, `settlement.ok: true`, `extensionLoaded: true`, **kein** Provideraufruf | `--offline-preflight` |
| 11 | **Dry-Run `--task-set tk14-r3-log`** | `providerCalls: 0`, `taskSet: "tk14-r3-log"`, `bytes: 39325` | `--dry-run` |
| 12 | **TK-14-Tests (R5/R6)** | **70 pass, 0 fail** | `node --test packages/mco-adapter-omp/test/tk14-*.test.mjs` |
| 13 | **Tailscale — Knoten verbunden** | `BackendState: Running` | `tailscale status` |
| 14 | **Tailscale — Peer online und aktiv** | `node-alpha.example-tailnet.ts.net.`, `Online: true`, `Active: true`, `ping: pong … in 24ms` | `route.httpException.tailscale` |
| 15 | **HTTP-Allowlist** | `verified: true` — nur `http://100.64.0.10:2100/v1` | `route.httpException` |
| 16 | **Route gepinnt** | `manifest/minimax/MiniMax-M3-subscription`, `fallback_index: 0`, `accessModel: flat_rate` | `route` |
| 17 | **Request-Gate** | `maxRequests: 20`, vom Piloten gezählt: **2** (je Arm ein Agentenlauf) | `budget.requests` |
| 18 | **Timeout-Gate** | 300 s je Arm (`--max-time=300`), Harness-Backstop 30 s | `limits` |
| 19 | **Parallelität** | **1** — die Arme liefen nacheinander | `limits.parallelism` |
| 20 | **Session-Isolation und Readiness** | **2/2** Nachweise `ok`, je 39 325 Byte, SHA-256 `189f36db…` = erwartet; je Arm eigener `PI_CODING_AGENT_DIR`, eigener Store, eigener Workspace | `readiness` |
| 21 | **Kostenklasse** | `unverifiable_flat_rate`; `providerReportedUsd: null`; `h15: unverified_no_actual_source` | `budget`, `h15` |

**Die Reihenfolge ist der Beleg:** Der Tailscale-Nachweis (13–14) und die
Allowlist-Prüfung (15) liefen **vor** dem ersten Byte, die
Offline-Abnahmen (6–12) **vor** dem Lauf, und der Abbruch (§29) erfolgte
**nach** dem ersten **und** nach dem zweiten Provideraufruf.

## 27. Der Lauf, wie er ausgeführt wurde

```bash
cd /work/mco-tk12-windows

MCO_E3_APPROVAL='<Token der vierten E3-Freigabe>' \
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

| Grenze | Wert | Quelle |
|---|---|---|
| Aufgabenpaare | **1** | `--tasks 1` |
| Requests (vom Piloten gezählt) | max. **20** | `--max-requests 20` |
| Timeout je Arm | **300 s** | der Host (`--max-time=300`) |
| Parallelität | **1** | Pilot |
| Skills | aus | `--no-skills` |
| Fallback-Route | keine | gepinnte Route, Fallback bricht ab |
| Dollargrenze | entbehrlich | Abo-Route: strukturell 0 (`unverifiable_flat_rate`) |
| Host-Kostenkappe | **keine** | auf einer Abo-Route begrenzt sie nichts; die Request-Grenze ist die Grenze |
| Wall-Clock des Aufrufs | **45,8 s** | Harness |

**Ergebnis:** `providerCalls: 2` (ein OMP-Prozessaufruf je Arm),
`abort.code: "PILOT_COMPRESSION_UNUSED"`, `abort.at: "task 0 / mco"`,
`taskCount: 0`.

## 28. Die A/B-Messtabelle — mit den echten Providerwerten

Die Werte stammen aus den **provider-gemeldeten** Usage-Blöcken der
Assistenten-Turns, die der Pilot **vor** den Abbruchprüfungen abgerechnet
hat. Die **Summe** ist daraus abgeleitet (`calculated`), nicht vom Provider
gemeldet.

| Feld | Arm A (MCO aus) | Arm B (MCO an) | Δ absolut | Δ relativ | Belegtyp |
|---|---|---|---|---|---|
| Input-Tokens | **13 414** | **2 828** | −10 586 | **−78,9 %** | `provider_reported` |
| Output-Tokens | **841** | **681** | −160 | −19,0 % | `provider_reported` |
| Cache-Read-Tokens | **2 817** | **14 208** | +11 391 | **+404,4 %** | `provider_reported` |
| Cache-Creation-Tokens | **0** | **0** | 0 | 0 | `provider_reported` |
| **Gesamttokens** | **17 072** | **17 717** | **+645** | **+3,8 %** | `calculated` |
| Nicht gecachte Tokens (Input + Output) | **14 255** | **3 509** | −10 746 | **−75,4 %** | `calculated` |
| Provider-Tokenbeobachtungen (Turns mit Usage) | **2** | **7** | +5 | +250,0 % | `measured` |
| Provider-Requests (vom Piloten gezählt) | 1 | 1 | 0 | — | `measured` |
| Task-Erfolg (4 Orte + 4 Meldungen) | ✅ **gelöst** | ✅ **gelöst** | — | — | `measured` |
| Kompressionsaktivierungen | n. z. (kein MCO im Bypass-Arm) | **0** | — | — | `measured` |
| Veröffentlichte Referenzen | n. z. | **0** | — | — | `measured` |
| Restore-Aufrufe / Erfolge / Fehler | 0 / 0 / 0 | 0 / 0 / 0 | — | — | `measured` |
| Modellroute | `manifest/minimax/MiniMax-M3-subscription` | identisch | — | — | `measured` |
| Fallback-Index | **0** | **0** | — | — | `measured` |

**Der Lauf in einer Zeile (End-to-End, ohne Bereinigung):** 9
provider-gemeldete Beobachtungen, **16 242** Input-, **1 522** Output-,
**17 025** Cache-Read-, **0** Cache-Creation-Tokens, **34 789**
Gesamttokens, **17 764** nicht gecachte Tokens. Die Aufteilung stimmt mit
der Summe der Arme überein (17 072 + 17 717 = 34 789; 14 255 + 3 509 =
17 764; 2 + 7 = 9 Beobachtungen) — es ist kein Turn unzugeordnet.

**Warum „Task-Erfolg: gelöst" belegt ist.** Der Pilot bricht mit
`PILOT_TASK_NOT_SOLVED` ab, wenn das Modell nicht **alle vier**
Fehlerorte **und** **alle vier** Fehlermeldungen nennt
(`scripts/tk14-r4-task-set.mjs`, `checkTaskSuccess`). Der Lauf hat dieses
Gate in **beiden** Armen passiert — Arm B wäre sonst nie gestartet worden,
und in Arm B kam der Abbruch erst **danach** (§29). Die **Task-Suffizienz**
und der **Restore**-Erfolg blieben unbeteiligt: es gab in Arm B **kein**
komprimiertes Ergebnis, dessen Tragefähigkeit geprüft werden könnte.

**Die beobachtete Asymmetrie.** Arm A hat 13 414 Input-Tokens in
**zwei** Turns abgerechnet bekommen — das 39-KB-Log (nach der
Schätzung des Hosts, Zeichen/4, rund 9 800 Tokens) stand in seinem
Kontext. Arm B hat über **sieben** Turns insgesamt **2 828**
Input-Tokens abgerechnet bekommen — das Log war damit **nicht** in seinem
abgerechneten Input. **Die Ursache ist nicht belegt**, weil das
Arm-Transkript nach dem Lauf gelöscht wurde (§30.2).

## 29. Was der Abbruch bedeutet — und was nicht

```
abort: { "triggered": true,
          "code": "PILOT_COMPRESSION_UNUSED",
          "at": "task 0 / mco",
          "detail": "no tool result was compressed: the token figure does not measure the compression" }
```

Das Gate prüft **eine** Frage: **misst die Tokenzahl dieses Arms die
Kompression?** Für Arm B lautet die Antwort **nein**: es wurde kein
Werkzeugergebnis komprimiert, also compressierte der Agent die
Kompression nicht — und der Unterschied zwischen den Armen ist damit die
**Streuung des Modells**, nicht der Effekt von MCO.

**Was der Abbruch auslöst:** die **Behauptung**. Das Gate nimmt dem Lauf
den Anspruch, ein A/B-Vergleich der Kompression zu sein.

**Was der Abbruch nicht auslöst:** die **Verrechnung**. Die Tokens beider
Arme stehen vollständig im Artefakt und in dieser Tabelle — das ist die
Wirkung der R5-Korrektur: die Usage wird **vor** den Abbruchprüfungen
abgerechnet, ein abbrechender Arm verliert seine Tokens nicht mehr.

**Der dritte Live-Lauf endete mit `PILOT_OMP_FAILED` in Arm A, der zweite
mit einem Restore-Nachweis ohne Kompression.** Dieser Lauf ist der dritte
Fall derselben Klasse: **ein Lauf, in dem die Kompression nicht
ausgelöst hat.** Er ist die **dritte** Wiederholung des Befunds aus §16
und §17 des zweiten Laufs — diesmal **an einem Gate**, das den Anspruch
stattdessen **ausdrücklich** zurücknimmt.

## 30. Die zusätzlich überwachten Signale

| Signal | Ergebnis | Beleg und Grenze |
|---|---|---|
| **Kompressionsaktivierungen** | **0** (Arm B) | das Gate-Detail nennt den Zustand `none`: `compressionApplied = 0` |
| **Veröffentlichte Referenzen** | **0** (Arm B) | eine Referenz wird nur zusammen mit einer Kompression veröffentlicht; ohne Kompression gibt es keine |
| **Erfolgreiche Restores** | **0** (Arm B) | es wurde nichts persistiert, also gab es nichts zurückzuholen |
| **Fehlgeschlagene Restores** | **0** (Arm B) | der Restore-Check des Piloten lief durch: `PILOT_RESTORE_FAILED` wurde **nicht** ausgelöst; ein leerer Store ist kein Fehler (§10.5.2) |
| **Wiederholte Originalzugriffe** | **nicht erfasst** | §30.2 — das Arm-Transkript wurde nach dem Lauf gelöscht |
| **Vom Modell erzeugte Tool-Argumente (`name`, `ready`)** | **nicht erfasst** | §30.2 — dito |
| **Host-Kompaktierung (`handoff`/`shake`) mit Kontextgröße und Schwelle** | **nicht erfasst** | §30.2 — dito |
| **Thinking-Loop-Abbrüche und Retries** | **kein Wiederholungsbudget erschöpft**; **einzelne** Loop-Guard-Abbrüche **nicht unterscheidbar** | der Lauf endete **nicht** mit `PILOT_OMP_FAILED`, also hat kein Arm das Budget des Hosts geleert; ein Loop-Guard-Abbruch meldet **null** Tokens und taucht deshalb in **keiner** Tokenzahl auf |
| **Fehlende oder unvollständige Provider-Usage** | **keine** — in beiden Armen und im Lauf `complete: true`, `observationsWithoutInput: 0`, `observationsWithoutOutput: 0`, `cacheReported: true` | `usage`, `usageByArm` |

**Keine vertraulichen Rohinhalte** wurden protokolliert: das Artefakt
führt **ausschließlich** Zähler, Codes und Summen.

### 30.1 Was das Artefakt trägt — und was nicht

Das Artefakt trägt: die **Lauf-** und **Arm-**Summen der Usage, die
**Readiness-Nachweise**, die **Routen**- und **Grenzwerte**, den
**Abbruch** und die **Kostenklasse**.

Es trägt **nicht**: die per-Arm-Einträge `solved`, `quality`,
`diagnosis`, `detours`, `route` und `effectiveness`. Der Pilot übernimmt
diese Einträge **nach** dem Kompressions-Gate in `tasks` — der Abbruch am
Gate nimmt sie deshalb aus dem Artefakt. Die Werte wurden im Lauf
berechnet, aber nicht veröffentlicht.

### 30.2 Die verlorene Beweiskette: das Arm-Transkript

Der Pilot liest die Session-Dateien des Arms, wertet sie aus und
**entfernt** das Arm-Verzeichnis unmittelbar danach (`scripts/real-model-pilot.mjs`,
`liveRun`). Ein externer Beobachter, der die Transkripte während des
Laufs sichern will, verfehlt das Fenster: das Verzeichnis wird im
Millisekundenbereich nach dem Ende des Hosts gelöscht. Der hier
eingesetzte Beobachter (1,2-s-Raster) hat die Live-Arme deshalb **nicht**
erfasst; die vier Transkripte im Artefaktordner stammen aus **früheren**
=Läufen und sind ausdrücklich **kein** Beleg dieses Laufs.

**Folge für diesen Lauf:** die transkriptabhängigen Signale der Zeile
„Zusätzlich überwachen" (Werkzeugargumente `name`/`ready`,
Host-Kompaktierung, wiederholte Originalzugriffe, einzelne
Thinking-Loop-Abbrüche) sowie die per-Arm-Felder `quality`,
diagnosis`, `detours` und `route` sind **nicht** erfasst. **Die
Tokenbilanz, die Readiness-Nachweise, die Usage-Vollständigkeit und der
Routenbefund sind vollständig** — sie stehen im Artefakt, weil die Usage
vor den Abbruchprüfungen abgerechnet wird und die Routen- und
Restore-Prüfungen **vor** dem Gate lagen.

> **Die Beweiskette ist repariert (TK-14-R7, 16.11.2026).** Der Pilot
> veröffentlicht den Arm-Eintrag jetzt **vor** dem Arm, füllt ihn bei
> jeder Messung und lässt **einen** Helfer jeden Abbruch schreiben; der
> Bericht entsteht **vor** der Bereinigung. Zusätzlich erzeugt der Pilot
> je Arm einen **datensparsamen strukturierten Trace** (Werkzeugnamen,
> Argument-Schlüsselnamen, Ergebnislängen, Strategiewahl, Ablehnungsgründe,
> Store-Schreibbestätigungen, Restore-Status, Host-Kompaktierung, Usage je
> Turn). Damit kann dieser Lauf **nicht** mehr geschehen. Beleg und die
> vollständige Auswertung der verbliebenen Artefakte:
> `docs/development/tk14-r7-evidence-lifecycle.md`.

## 31. Route, Usage-Vollständigkeit, Kontextkompaktierung

### 31.1 Die Route

Die Route war vor dem Lauf gepinnt und wurde **nach** jedem Arm geprüft.
`checkRoute` ist nur dann grün, wenn die Session **keinen** Fallback
verzeichnet; ein Fallback bricht den Lauf ab
(`PILOT_ROUTE_FALLBACK_REJECTED` bei einer metered Route,
`PILOT_ROUTE_DRIFT` sonst). **Beide** Arme haben diese Prüfung passiert —
sonst wäre der Lauf **vor** dem Gate abgebrochen. Daraus folgt belegt:

| Feld | Wert |
|---|---|
| Gepinnte Route | `manifest/minimax/MiniMax-M3-subscription` |
| Antwortende Route | **identisch** in beiden Armen |
| Fallback-Index | **0** — kein Fallback in beiden Armen |
| Zugangsmodell | `flat_rate` (aus der Modell-ID abgeleitet, `PILOT_ACCESS_MODEL_MISMATCH` nicht ausgelöst) |
| Endpunkt | `http://100.64.0.10:2100/v1`, `httpException.verified: true` |
| Tailscale-Nachweis | Peer `node-alpha.example-tailnet.ts.net.`, `Online: true`, `Active: true`, `BackendState: Running`, `ping: pong … in 24ms` |

### 31.2 Die Usage-Vollständigkeit

Vollständig, in beiden Armen und im Lauf: `observationsWithoutInput: 0`,
`observationsWithoutOutput: 0`, `complete: true`, `cacheReported: true`.
Alle neun provider-gemeldeten Beobachtungen tragen **alle vier** Felder,
und die Arm-Summen ergeben **exakt** die Laufsumme. Es gibt **keinen**
Turn ohne gemeldete Zahl und **keinen** unzugeordneten Turn.

### 31.3 Die Kontextkompaktierung

**Nicht gemessen.** Die Schüttel- und Übergabemarker des Hosts
(`[shaken ~N tokens …]`, `handoff`) stehen nur im Arm-Transkript, das
nicht erhalten ist (§30.2). Der einzige indirekte Befund: **kein** Arm hat
das Wiederholungsbudget des Hosts geleert (kein `PILOT_OMP_FAILED`), und
die Schwelle des Hosts lag nach der Analyse des R6-Berichts bei **16 384**
Tokens — Arm B hat mit 2 828 Input-Tokens über sieben Turns diesen Wert
**nicht** erreicht, Arm A mit 13 414 Input-Tokens ebenfalls nicht. Eine
Kompaktierung ist damit **nicht** belegt und **nicht** ausgeschlossen.

## 32. Einordnung

**Es gibt keinen gültigen Vergleich.** Weder eine Tokenersparnis noch
ein Mehrverbrauch der Kompression ist nachgewiesen — und **beides** ist
ausdrücklich **nicht** behauptet.

| Frage | Antwort dieses Laufs | Tragkraft |
|---|---|---|
| Spart MCO Tokens? | **nicht gemessen** — die Kompression wurde in Arm B nie angewandt | **keine** |
| Verbraucht MCO mehr Tokens? | **nicht gemessen** — dieselbe Ursache | **keine** |
| Haben beide Arme die Aufgabe gelöst? | **ja** — alle vier Fehlerorte und alle vier Fehlermeldungen in beiden Armen | **mittel** (Aussage über diesen Lauf) |
| Ist die Provider-Usage vollständig? | **ja** — `complete: true`, keine Beobachtung ohne Zahl | **hoch** |
| Liefen beide Arme auf derselben Route? | **ja** — kein Fallback, `fallback_index: 0` | **hoch** |
| Was ist gemessen worden? | die **Modellstreuung** zweier Läufe derselben Aufgabe auf derselben Route | **mittel** (Aussage über diesen Lauf) |

Die gemessene Differenz (+3,8 % Gesamttokens, −75,4 % nicht gecachte
Tokens) ist ein **Befund über das Modellverhalten**, nicht über MCO: das
Modell hat das Log in Arm A in **einem** Schritt gelesen und in Arm B über
**sieben** Schritte. Sie ist mit einem einzigen Paar, einer einzigen
Aufgabe und einer einzigen Datei **nicht** von einem MCO-Effekt zu
trennen — in **keine** Richtung.

## 33. Verbleibende Unsicherheiten

1. **Warum wurde in Arm B nichts komprimiert?** Der Hook zählt die
   Bypass-Gründe (`compressionBypassReasons`), aber der per-Arm-Eintrag
   mit den Diagnose-Zählern ist **nicht** veröffentlicht (§30.1). Der
   Grund ist damit **nicht** belegt.
2. **Was hat Arm B tatsächlich gelesen?** Das Transkript fehlt (§30.2). Die
   gemessene Asymmetrie (2 828 Input-Tokens über sieben Turns gegen 13 414
   über zwei Turns) ist belegt, ihre Ursache ist es nicht.
3. **Die Tokenstruktur** (`tokenStructure.cacheIncludedInInput`) ist nicht
   veröffentlicht. Die Gesamtzahl in §28 ist die **Summe des Piloten**
   (`input + output + cacheRead + cacheWrite`); ob der providergemeldete
   Turn-Gesamtwert dieser Summe entspricht, ist für diesen Lauf **nicht**
   nachprüfbar.
4. **Die Retry-Lücke bleibt:** der Request-Zähler zählt die
   **Agentenläufe** (2), nicht die HTTP-Versuche des Providers. Die Grenze
   von 20 galt damit **nicht** für alle HTTP-Versuche.
5. **Ein Paar, eine Aufgabe, eine Route.** Keine Aussage über andere
   Aufgaben, Modelle oder Routen; keine Aussage über Kosten (E1 fehlt).
6. **Der Lauf hat die Ursache des dritten Laufs nicht eliminiert.** Der
   Readiness-Platzhalter und die Denkschleife waren die Befunde des
   dritten Laufs; in diesem Lauf ist **kein** Abbruch aufgetreten, aber
   die Transkripte, die ihre Abwesenheit oder Anwesenheit gezeigt hätten,
   fehlen (§30.2).

## 34. Der Stand des vierten Laufs

Der Lauf ist **beendet**: **genau ein** A/B-Paar, **beide** Arme liefen,
es gab **keine** automatische Wiederholung, **keinen** Push, **keinen**
Merge, **keine** GitHub Actions, **keine** zusätzliche Installation und
**keine** neue Entwicklungsphase.

**Die vierte E3-Freigabe ist damit verbraucht.** **E1, E2 und E4–E8
bleiben unverändert nicht erteilt**; die Kostenklasse bleibt
`unverifiable_flat_rate` (`h15: unverified_no_actual_source`), und das
ausdrücklich akzeptierte Restrisiko möglicher nutzungsabhängiger Kosten
oberhalb des Subscription-Kontingents bleibt dokumentiert.

**Offen bleibt** der Live-Nachweis der Kompressionswirkung. Er braucht eine
**neue** menschliche E3-Freigabe.

**Was als Nächstes nötig wäre** (nicht ausgeführt, nicht beauftragt):

1. **Der Pilot veröffentlicht den per-Arm-Eintrag erst nach dem
   Kompressions-Gate.** Ein Abbruch am Gate nimmt damit die `quality`, die
   `diagnosis`, die `detours` und die Routenbeobachtung des Arms aus dem
   Artefakt — dieselbe Art Lücke, die R5 für die Usage geschlossen hat.
2. **Das Arm-Transkript wird mit dem Arm gelöscht.** Die Signale der
   Zeile „Zusätzlich überwachen" sind damit nur über einen externen
   Beobachter zu haben, der das Löschfenster verfehlt. Entweder
   veröffentlicht der Pilot diese Signale selbst, oder der Lauf behält
   die Transkripte.
3. **Eine Aufgabe, bei der die komprimierbare Form garantiert ist** — der
   vierte Lauf zeigt, dass ein Arm das Log in einem Schritt und der andere
   über sieben Schritte liest. Ohne diese Garantie misst der Pilot den
   Lesestil des Modells, nicht die Kompression.

---

## Der fünfte Live-Lauf — Reproduzierbare Tokenmessung (16.11.2026)

**Datum:** 16.11.2026 · **Route:** `manifest/minimax/MiniMax-M3-subscription`
**Gateway:** `http://100.64.0.10:2100/v1` · **Host:** OMP 18.20.2
· **Branch/HEAD:** `feat/tk13-pi-adapter` · `e33e2cd`

**Freigabe:** die **fünfte** E3-Freigabe vom 16.11.2026 — **maximal zwei**
unabhängige A/B-Paare (`docs/planning/external-approvals.md`).

**Artefakt:** `artifacts/e3-live-run-5-pair1.json` (das Laufartefakt des
**einzigen** gefahrenen Paares), `artifacts/e3-live-run-5-pair1.stderr.log`
(leer — der Pilot schrieb nichts auf stderr).

**Quellen:** `docs/planning/external-approvals.md` (die fünfte E3-Freigabe),
`docs/development/tk14-r7-evidence-lifecycle.md` (der verlustfreie
Beweislifecycle und sein Trace), `docs/development/real-model-pilot-runbook.md`
(Ablauf, Gates, Messfelder).

---

### 35. Das Ergebnis in einem Satz

Der Lauf hat **beide** Arme gefahren, und in Arm B hat die Kompression
**7-mal gegriffen** — die komprimierten Ergebnisse wurden vom Host
**empfangen** und vom Agenten verarbeitet; die Log-Kompression ist damit
**erstmals live wirksam geworden**. Der Pilot brach danach am Restore-Gate
`PILOT_RESTORE_FAILED` ab: die **nicht gecachten** Tokens lagen in Arm B um
**36,8 % unter** Arm A, die **Gesamttokens** um **362,4 % darüber**. Das
zweite Paar wurde nach **Bedingung 2** der Freigabe **nicht** gefahren,
und die Aufgabenqualität von Arm B bleibt **UNKNOWN** — die Kompressionswirkung
ist damit **nicht belegt**.

### 36. Der Preflight — jede Prüfung vor dem ersten Provideraufruf

| # | Prüfung | Ergebnis | Beleg |
|---|---|---|---|
| 1 | **Arbeitsbaum** | **sauber** | `git status --short` ohne Ausgabe |
| 2 | **Branch / HEAD** | `feat/tk13-pi-adapter` · `e33e2cd` (TK-14/R7) | `git log --oneline -1` |
| 3 | **E3 — menschliche Freigabe** | **erteilt (5. Freigabe)** | `docs/planning/external-approvals.md`, „Die fünfte E3-Freigabe vom 16.11.2026" |
| 4 | **E3 — technische Flagge** | vorhanden | `MCO_E3_APPROVAL` (Umgebung) + `--human-e3-approved` |
| 5 | **OMP-Version** | `omp/18.20.2` | `omp.exe --version`; `APPROVED_OMP_VERSION = '18.20.2'` |
| 6 | **Native OMP-Hostintegration** | **OVERALL PASS** (18 Prüfungen) | `scripts/tk12-omp-host-integration.mjs` |
| 7 | **Native Restore-Abnahme** | **16 PASS, 0 FAIL, 0 BLOCKED** | `scripts/tk12-omp-native-restore.mjs` |
| 8 | **Offline-Abnahme R3** | `"ok": true`, 3/3 Arme | `scripts/tk14-r3-offline-acceptance.mjs --omp=…` |
| 9 | **Offline-Abnahme R4** | `"ok": true`, 3/3 Arme | `scripts/tk14-r4-offline-acceptance.mjs --omp …` |
| 10 | **Offline-Preflight des Piloten** | `requestCheck.ok: true`, `settlement.ok: true`, `extensionLoaded: true`, **kein** Provideraufruf | `--offline-preflight` |
| 11 | **Dry-Run `--task-set tk14-r3-log`** | `providerCalls: 0`, `taskSet: "tk14-r3-log"`, `bytes: 39325` | `--dry-run` |
| 12 | **TK-14-Tests** | **266 pass, 0 fail** | `node --test packages/mco-adapter-omp/test/tk14-*.test.mjs` |
| 13 | **Task-Selektor: zwei unabhängige Paare** | **belegt** — die Fixture ist deterministisch (zwei unabhängige Builds ⇒ identische Bytes und identischer SHA-256 `189f36db…`), jeder Aufruf legt **neue** Agent-, Store- und Workspace-Verzeichnisse an; `buildTaskSet('tk14-r3-log', n)` liefert **immer genau eine** Aufgabe, ein zweites Paar ist deshalb ein **zweiter Aufruf** derselben dokumentierten CLI | `scripts/tk14-r4-task-set.mjs:272-280`, zwei Dry-Runs |
| 14 | **Tailscale — Knoten verbunden** | `BackendState: Running` | `tailscale status --json` |
| 15 | **Tailscale — Peer online und aktiv** | `node-alpha.example-tailnet.ts.net.`, `Online: true`, `Active: true`, `ping: pong … in 27ms` | `route.httpException.tailscale` |
| 16 | **HTTP-Allowlist** | `verified: true` — nur `http://100.64.0.10:2100/v1` | `route.httpException` |
| 17 | **Route gepinnt** | `manifest/minimax/MiniMax-M3-subscription`, `fallback_index: 0`, `accessModel: flat_rate` | `route`, `tasks[0].arms.*.route.fallbacks: []` |
| 18 | **Keine metered Ersatzroute** | die isolierte `models.yml` je Arm nennt **genau einen** Provider und **genau ein** Modell; ein Fallback bricht ab (`PILOT_ROUTE_FALLBACK_REJECTED` / `PILOT_ROUTE_DRIFT`) | `scripts/real-model-pilot.mjs:1256-1267` |
| 19 | **Request-Gate** | `maxRequests: 20`, vom Piloten gezählt: **2** (je Arm ein Agentenlauf) | `budget.requests` |
| 20 | **Timeout-Gate** | 300 s je Arm (`--max-time=300`), Harness-Backstop 30 s | `limits` |
| 21 | **Parallelität** | **1** — die Arme liefen nacheinander | `limits.parallelism` |
| 22 | **Session-Isolation und Readiness** | **2/2** Nachweise `ok`, je 39 325 Byte, SHA-256 `189f36db…` = erwartet; je Arm eigener `PI_CODING_AGENT_DIR`, eigener Store, eigener Workspace | `readiness` |
| 23 | **Kostenklasse** | `unverifiable_flat_rate`; `providerReportedUsd: null`; `h15: unverified_no_actual_source` | `budget`, `h15` |

**Die Reihenfolge ist der Beleg:** der Tailscale-Nachweis (14–15) und die
Allowlist-Prüfung (16) liefen **vor** dem ersten Byte, die
Offline-Abnahmen (6–13) **vor** dem Lauf, und der Abbruch (§40) erfolgte
**nach** dem ersten **und** nach dem zweiten Provideraufruf.

### 37. Der Lauf, wie er ausgeführt wurde

```bash
cd /work/mco-tk12-windows

MCO_E3_APPROVAL='<Token der fünften E3-Freigabe>' \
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

| Grenze | Wert | Quelle |
|---|---|---|
| Aufgabenpaare je Aufruf | **1** | `--tasks 1` (die Aufgabe ist ein Task-Set von **einem**) |
| Requests (vom Piloten gezählt) | max. **20** | `--max-requests 20` |
| Timeout je Arm | **300 s** | der Host (`--max-time=300`) |
| Parallelität | **1** | Pilot |
| Skills | aus | `--no-skills` |
| Fallback-Route | keine | gepinnte Route, Fallback bricht ab |
| Dollargrenze | entbehrlich | Abo-Route: strukturell 0 (`unverifiable_flat_rate`) |
| Wall-Clock des Aufrufs | **52,8 s** | Harness |

**Ergebnis:** `providerCalls: 2` (ein OMP-Prozessaufruf je Arm),
`abort.code: "PILOT_RESTORE_FAILED"`, `abort.at: "task 0 / mco"`,
`taskCount: 0`, `taskCountStarted: 1`.

### 38. Die A/B-Messtabelle — mit den echten Providerwerten

Die Werte stammen aus den **provider-gemeldeten** Usage-Blöcken der
Assistenten-Turns, die der Pilot **vor** den Abbruchprüfungen abgerechnet
hat. Die **Summe** ist daraus abgeleitet (`calculated`), nicht vom Provider
gemeldet.

| Feld | Arm A (MCO aus) | Arm B (MCO an) | Δ absolut | Δ relativ | Belegtyp |
|---|---|---|---|---|---|
| Input-Tokens | **16 413** | **8 398** | −8 015 | **−48,8 %** | `provider_reported` |
| Output-Tokens | **428** | **2 247** | +1 819 | **+425,0 %** | `provider_reported` |
| Cache-Read-Tokens | **2 944** | **80 834** | +77 890 | **+2 645,7 %** | `provider_reported` |
| Cache-Creation-Tokens | **0** | **0** | 0 | — | `provider_reported` |
| **Gesamttokens** | **19 785** | **91 479** | **+71 694** | **+362,4 %** | `calculated` |
| Nicht gecachte Tokens (Input + Output) | **16 841** | **10 645** | **−6 196** | **−36,8 %** | `calculated` |
| Provider-Tokenbeobachtungen (Turns mit Usage) | **3** | **15** | +12 | +400,0 % | `measured` |
| Agent-Turns | **3** | **15** (aus dem Trace; das Artefaktfeld ist wegen des Abbruchs `null`) | +12 | +400,0 % | `measured` |
| Provider-Requests (vom Piloten gezählt) | 1 | 1 | 0 | — | `measured` |
| Latenz (Harness) | **15 874 ms** | **27 990 ms** | +12 116 | **+76,3 %** | `measured` |
| Task-Erfolg (4 Orte + 4 Meldungen) | ✅ **gelöst** | **UNKNOWN** — die Qualitätsprüfung lief wegen des Restore-Abbruchs **nicht** | — | — | `measured` |
| Kompressionsaktivierungen | n. z. (kein MCO im Bypass-Arm) | **7** (10 versucht, 17 Ergebnisse beobachtet) | — | — | `measured` |
| Veröffentlichte Referenzen | n. z. | **7** | — | — | `measured` |
| Bestätigte Store-Schreibvorgänge | n. z. | **7** | — | — | `measured` |
| Restore-Aufrufe des Agenten / Erfolge / Fehler | 0 / 0 / 0 | 0 / 0 / 0 | — | — | `measured` |
| Modellroute | `manifest/minimax/MiniMax-M3-subscription` | identisch | — | — | `measured` |
| Fallback-Index | **0** | **0** | — | — | `measured` |

**Der Lauf in einer Zeile (End-to-End, ohne Bereinigung):** 18
provider-gemeldete Beobachtungen, **24 811** Input-, **2 675** Output-,
**83 778** Cache-Read-, **0** Cache-Creation-Tokens, **111 264**
Gesamttokens, **27 486** nicht gecachte Tokens. Die Aufteilung stimmt mit
der Summe der Arme überein (19 785 + 91 479 = 111 264; 16 841 + 10 645 =
27 486; 3 + 15 = 18 Beobachtungen) — es ist kein Turn unzugeordnet.

**Der Cache steht neben dem Input, nicht in ihm.** Beide Arme tragen
`tokenStructure.cacheIncludedInInput: false`, und die provider-gemeldete
Gesamtzahl deckt sich in beiden Armen mit Input + Output + Cache. Der Cache
ist damit ein **anderer Preis für denselben Präfix**, keine Reduktion der
Anfrage; die Summe über alle drei Felder darf nicht als „Ersparnis"
gelesen werden. Für die Wirkung der Kompression ist deshalb die Zeile
**„Nicht gecachte Tokens"** die belastbare — und **die** ist negativ.

### 39. Die Kompression: angewandt und vom Host empfangen

Die Kompression hat in Arm B **gegriffen** — das ist der Unterschied zum
vierten Lauf, in dem **nichts** komprimiert wurde.

| Signal | Wert | Quelle |
|---|---|---|
| Werkzeugergebnisse beobachtet | **17** | `extension.diagnosis.toolResultsObserved` |
| davon kompressionsfähig | **10** | `compressionEligible` |
| Kompressionsversuche | **10** | `compressionAttempted` |
| **Kompressionen angewandt** | **7** | `compressionApplied` |
| Store-Schreibvorgänge bestätigt | **7** | `storeWritesConfirmed` |
| Veröffentlichte Referenzen | **7** | `referencesPublished` |
| **Strategien** | `log`, `search`, `text-lines` | `strategyIds` |
| Ablehnungsgründe (Bypass) | `MCO_DIAG_BELOW_MINIMUM_SIZE` ×6, `MCO_DIAG_CORE_BYPASS` ×3, `MCO_DIAG_RESULT_IS_ERROR` ×1 | `bypassReasons` |
| Ablehnungsgründe (Kern) | `MCO_COMPRESS_RESULT_ERROR` ×3 | `coreReasons` |
| Trace-Abdeckung | 17 Session-Aufrufe, 17 vom Hook gesehen — `allObserved: true` | `trace.coverage` |

**Vom Host empfangen: ja.** Der Trace des Arms zeigt in **sieben** der
siebzehn Werkzeugaufrufe ein **komprimiertes** Ergebnis mit dem Marker
`mco-log-summary:v1` bzw. `mco-dense-summary:v1` — der Agent hat also
**nicht** das Original, sondern die **Zusammenfassung** gelesen. Das ist
der Nachweis, den der vierte Lauf nicht liefern konnte.

**Der Readiness-Platzhalter ist in Arm B nicht aufgetreten — in Arm A
wohl.** In Arm B war **keiner** der 17 Aufrufe ein überwachter Dienst
(`supervised: false` in allen Einträgen). In **Arm A** dagegen waren
**beide** Aufrufe überwacht (`supervised: true` — das Modell setzte `name`
und `ready`), und der **erste** davon lieferte genau den im dritten Lauf
belegten **166-Byte-Platzhalter** statt des Logs; erst der **zweite**
`cat` brachte die **39 417** Byte des Originals. Der Platzhalter-Mechanismus
ist damit **nicht** ausgeblieben — er hat im **Bypass-Arm** zugeschlagen.

**Keine Host-Kompaktierung, keine Denkschleife.** `trace.compaction`:
**0** Ereignisse, keine Methode (`handoff`/`shake`), Schwelle und
Kontextgröße `null` (unbekannt). Alle **15** Turns tragen `stopReason`
`toolUse` bzw. `stop`, `errorMessage: null`, `retryAttempt: null` — es gab
**keinen** Thinking-Loop-Abbruch und **keinen** Wiederholungsversuch.

**Die beobachtete Asymmetrie — und ihr Anfang.** Arm A las das Log in
**2** Werkzeugaufrufen (`cat`, `cat`), Arm B in **17** (`ls`, `find`, dann
das Log **in Stücken** über `sed -n`, `grep -n -E -200` und `awk`). Jeder
dieser Aufrufe ist ein eigener Turn mit eigenem Prompt und eigener
Cache-Linie; das erklärt die **+76,3 %** Latenz und den **Cache-Aufwuchs**
von 2 944 auf 80 834 Tokens — **derselbe Präfix**, 15-mal neu verarbeitet.

**Die Divergenz beginnt aber vor dem ersten Logbyte, und das ist der
entscheidende Vorbehalt.** Der **erste** Werkzeugaufruf von Arm B war ein
`ls -la -l` (208 Byte) — **kein** Logzugriff; der **erste** von Arm A war
der überwachte `cat`, der den Platzhalter brachte. Zu diesem Zeitpunkt hatte
**kein** Arm ein Logbyte gesehen, und die Kompression konnte noch auf
**nichts** wirken. Die beiden Arme unterschieden sich also **schon im
ersten Werkzeugaufruf** — das ist **Modellstreuung** (die MCO-Erweiterung
im Werkzeugkatalog von Arm B ist eine mögliche Mitursache), **nicht** eine
Wirkung der Kompression. Der Vergleich misst deshalb **mindestens so sehr
die Lesestrategie des Modells wie die Kompression** — das ist der Grund,
warum ein **einzelnes** Paar hier nichts beweist.

### 40. Der Restore-Abbruch — und was er beweist

Der Lauf endete mit `PILOT_RESTORE_FAILED` (`at: "task 0 / mco"`,
detail: „the restored text is not the persisted original"). **Das zweite
Paar wurde deshalb nicht gefahren** — Bedingung 2 der fünften E3-Freigabe
und der Auftrag schließen es aus.

**Was der Abbruch NICHT bedeutet.** Er ist **kein** Beleg dafür, dass die
Kompression nicht gegriffen hat: sie hat gegriffen (§39), **vor** dem
Abbruch. Er ist auch **kein** Beleg dafür, dass der Agent das Original
nicht zurückbekommen hätte — der Agent hat den Restore **nie** versucht
(`restoreCalls: 0`); der Abbruch stammt aus der **eigenen** Restore-Prüfung
des Piloten.

**Was belegt ist:**

1. **Der Store war gesund.** `inspectRestore` prüft jede gespeicherte Datei
   auf Lesbarkeit **und** Original, und verlangt, dass **jede** in der
   Session genannte Referenz im Store auflösbar ist. Beides ist grün:
   `restore: { ok: true, resolved: true, reason: "the stored originals are
   readable" }` — bei **7** Referenzen und **7** Originalen.
2. **Der Host hat geantwortet.** Der Pilot bricht nur dann mit „the
   restored text is not the persisted original" ab, wenn der Host einen
   **erfolgreichen** Restore-Werkzeugaufruf geliefert hat
   (`restoredTextIn` verlangt `role: 'toolResult'`, `toolName:
   'mco_restore_original'` **und** `isError === false`). Der Host hat die
   Referenz also **aufgelöst** und Bytes **zurückgegeben**.
3. **Der Vergleich, an dem der Lauf scheiterte, ist bei mehreren Originalen
   unsound.** Der Pilot stellt die vom Host zurückgegebenen Bytes für
   `references[0]` (Reihenfolge der **Veröffentlichung**) den Bytes von
   `stored[0]` gegenüber — dem **ersten Eintrag der Verzeichnisauflistung**
   des Stores (`scripts/real-model-pilot.mjs:1431`, `:1476`). Der Dateiname
   eines Originals ist `deriveStorageId(contentId, sessionId)` — ein Hash
   über Inhalts- und Session-Id, **ohne** Veröffentlichungsreihenfolge. Die
   beiden Reihenfolgen sind unabhängig.

**Der Nachweis der Unschärfe (offline, ohne Host und ohne Provider).** Ein
Wegwerf-Reproduktionsskript hat das Store-Layout **originalgetreu** gebaut
(dieselbe Envelope-Form, dieselbe Id-Ableitung) und den Vergleich des
Piloten über **400** Sessions nachgestellt:

| Originale im Store | Prüfung besteht | Prüfung verwirft einen **gesunden** Store |
|---|---|---|
| 1 | 100,0 % | **0,0 %** |
| 2 | 48,0 % | **52,0 %** |
| **7** (dieser Lauf) | **15,0 %** | **85,0 %** |

Der Fall „ein Original" ist der Fall **aller** bisherigen Läufe und aller
Offline-Abnahmen — dort ist die Prüfung **korrekt**. Bei **sieben**
Originalen — dem Fall dieses Laufs — vergleicht sie mit einer Wahrschein-
lichkeit von **85 %** zwei **verschiedene** Originale. **Die Prüfung kann
einen gesunden Store verwerfen.**

**Einordnung — ehrlich getrennt.** Der Restore-Abbruch dieses Laufs ist
**mit hoher Wahrscheinlichkeit ein Fehlalarm der Prüfung und kein Defekt
des Produkts**: der Store war gesund, die Referenz löste auf, und der Host
antwortete erfolgreich. **Nicht bewiesen** ist damit, dass der Host in
diesem Lauf die Bytes des **zuerst veröffentlichten** Originals zurückgab —
der Pilot vergleicht nie gegen dieses Objekt, und der Beweis wurde nach
dem Abbruch nicht mehr erbracht. Das verbleibende Restrisiko ist die
**15 %-ige** Gegenwahrscheinlichkeit des oben gemessenen Anteils. Der
Mehrfach-Original-Restore-Pfad ist damit **weder als defekt noch als
korrekt bewiesen** — er war nie Gegenstand einer Abnahme.

**Der Nebenbefund zum Beweislifecycle.** Der Restore-Abbruch ereignete sich
**vor** den beiden Qualitätsprüfungen und **vor** der Kompressionsvalidie-
rung (`scripts/real-model-pilot.mjs:2527-2563` vor `:2578`). Deshalb trägt
der Arm-Eintrag `quality: null`, `solution: null`, `diagnosis: null`,
`compressionGate: null` — und **nicht** die in TK-14/R7 zugesagten Werte.
Die Kompressionszahlen sind trotzdem **nicht verloren**: sie stehen im
Lebenszyklusbericht der Labor-Extension (`extension.diagnosis`). Der
Trace ist vollständig (§39). Die **Task-Qualität von Arm B** bleibt
jedoch **UNKNOWN**, und zwar nicht wegen eines Datenverlusts, sondern weil
die Prüfung nie lief.

### 41. Was das Artefakt nicht trägt

| Frage | Stand | Warum |
|---|---|---|
| **Hat Arm B die vier Fehlerorte und die vier Meldungen gefunden?** | **UNKNOWN** | Die Qualitätsprüfung lief nicht (§40). Der letzte Turn trägt `stopReason: 'stop'` mit 886 Output-Tokens — eine Antwort wurde erzeugt, ihr **Inhalt** ist aber nicht Teil des artefakts. |
| **Hat der Host die Bytes des zuerst veröffentlichten Originals zurückgegeben?** | **UNKNOWN** | Der Pilot vergleicht gegen `stored[0]`, nicht gegen das Original der Referenz (§40). |
| **Wie groß war die Nutzlast je komprimiertem Ergebnis?** | **UNKNOWN** | Der Trace trägt nur die **Länge des komprimierten** Ergebnisses (R7-Datensparsamkeit), nicht die des Originals. |
| **Welche Datei wurde gelesen?** | **UNKNOWN** | Der Dateiname ist ein Modellargument und damit Inhalt; er bleibt draußen. |
| **Schwelle und Kontextgröße des Hosts** | **UNKNOWN** | `trace.compaction.thresholdTokens: null`, `contextTokens: null` — der Host schreibt sie nicht in die Session. |
| **Wie viele Provider-Requests hat Arm B wirklich ausgelöst?** | **UNKNOWN** | Das Artefaktfeld `providerRequests` ist `null` (der Abbruch kam vorher); **gemessen** sind 15 Turns mit Usage und 17 Werkzeugaufrufe. |
| **Wie hoch waren die Kosten?** | **nicht ermittelbar** | `providerReportedUsd: null`, Kostenklasse `unverifiable_flat_rate`, `h15: unverified_no_actual_source` (E1 fehlt). |

### 42. Die End-to-End-Tokenbilanz — unbereinigt

Die Bilanz enthält **auch** den abgebrochenen Arm B mit seinen
vollständig verfügbaren Werten. Es wurde **nichts** aus der Verbrauchsbilanz
entfernt (Bedingung 11 der fünften E3-Freigabe).

| Feld | Wert | Belegtyp |
|---|---|---|
| Provider-Tokenbeobachtungen | **18** (3 in Arm A + 15 in Arm B) | `provider_reported` |
| Input-Tokens | **24 811** | `provider_reported` |
| Output-Tokens | **2 675** | `provider_reported` |
| Cache-Read-Tokens | **83 778** | `provider_reported` |
| Cache-Creation-Tokens | **0** | `provider_reported` |
| **Gesamttokens** | **111 264** | `calculated` |
| **Nicht gecachte Tokens** | **27 486** | `calculated` |
| Provider-Requests (vom Piloten gezählt) | **2** | `measured` |
| Beobachtungen ohne Input / ohne Output | **0 / 0** | `measured` |
| Usage-Vollständigkeit | `complete: true` | `measured` |

**Die Summe über beide Paare** ist die Summe über **ein** Paar: das zweite
Paar wurde nicht gefahren. Es wird hier **keine** Signifikanz behauptet —
ein Paar trennt die Streuung des Modells nicht von einem Effekt (§16 des
zweiten Laufs).

### 43. Die Entscheidung

**Wirksamkeit nicht belegt.**

Die Gründe, each in einem Satz:

1. **Ein** Paar statt zwei. Bedingung 2 der Freigabe erlaubte zwei Paare;
   das zweite wurde nach dem Restore-Abbruch **nicht** gefahren. Ein
   einzelnes Paar trennt die Modellstreuung nicht von einem Effekt.
2. **Die Aufgabenqualität von Arm B ist UNKNOWN.** Ohne sie ist nicht
   belegt, dass die eingesparten Tokens zu einer **richtigen** Antwort
   geführt haben — und eine Einsparung bei schlechterer Qualität ist keine
   Einsparung.
3. **Die beiden Arme unterschieden sich im Lesestil um das Achtelfache**
   (2 gegen 17 Werkzeugaufrufe, 3 gegen 15 Turns) — und die Divergenz
   begann **vor dem ersten Logbyte** (§39). Der Gesamttoken-
4. **Die beiden Richtungen widersprechen sich.** Nicht gecachte Tokens
   **−36,8 %**, Gesamttokens **+362,4 %**. Ohne ein zweites Paar lässt
   sich nicht trennen, was davon Kompression und was Modellstreuung ist.

Was **ausdrücklich nicht** behauptet wird: **keine** Einsparung (die
Gesamttokens stiegen deutlich), **kein** Mehrverbrauch als Wirkung der
Kompression (die nicht gecachten Tokens sanken deutlich), **keine**
Kostenaussage (`unverifiable_flat_rate`), **keine** Verallgemeinerung über
andere Aufgaben, Modelle oder Routen.

### 44. Der Stand des fünften Laufs

Der Lauf ist **beendet**: **ein** A/B-Paar, **beide** Arme liefen, es gab
**keine** automatische Wiederholung, **keinen** Push, **keinen** Merge,
**keine** GitHub Actions, **keine** zusätzliche Installation und **keine**
neue Entwicklungsphase. Das zweite Paar wurde **nicht** gefahren.

**Die fünfte E3-Freigabe ist damit verbraucht.** **E1, E2 und E4–E8
bleiben unverändert nicht erteilt**; die Kostenklasse bleibt
`unverifiable_flat_rate` (`h15: unverified_no_actual_source`), und das
ausdrücklich akzeptierte Restrisiko möglicher nutzungsabhängiger Kosten
oberhalb des Subscription-Kontingents bleibt dokumentiert.

**Was dieser Lauf neu belegt:**

1. **Die Log-Kompression greift live.** 7 Kompressionen, 7 bestätigte
   Store-Schreibvorgänge, 7 veröffentlichte Referenzen, drei Strategien
   (`log`, `search`, `text-lines`) — und der Agent hat die **Zusammenfassung**
   gelesen, nicht das Original.
2. **Der Readiness-Platzhalter ist nicht verschwunden — er ist vom
   Bypass-Arm auf den MCO-Arm gewandert.** In Arm B war kein einziger der
   17 Aufrufe überwacht (`supervised: false`); in Arm A waren es **beide**,
   und der erste lieferte den 166-Byte-Platzhalter (§39). Ob das eine
   Wirkung der Erweiterung auf den Werkzeugkatalog oder Modellstreuung ist,
   bleibt **UNKNOWN**.
3. **Der Trace funktioniert im Abbruchfall.** Er trägt Werkzeugnamen,
   Argument-Schlüsselnamen, Ergebnis- und Kompressionslängen, die
   Strategiewahl, die Ablehnungsgründe und die Store-Bestätigungen — auch
   für einen Arm, der am Gate abbrach.

**Was als Nächstes nötig wäre (nicht ausgeführt, nicht beauftragt):**

> **Stand 16.11.2026 (TK-14/R8).** Die Punkte 1, 2 und 3 sind erledigt und
> in `docs/development/tk14-r8-multi-original-restore.md` dokumentiert:
>
> 1. ~~**Die Restore-Prüfung muss gegen die richtige Referenz
>    vergleichen.**~~ **Erledigt.** Der Vergleich ist referenzgebunden: die
>    gefragte Referenz wird über das **Journal** des Stores auf ihr eigenes
>    Original aufgelöst (`contentId` **+** Session-ID **+** Autorität), und
>    die Antwort des Hosts wird bytegenau gegen **dieses** Original
>    verglichen. Der positionsabhängige Vergleich `stored[0]` ist entfernt.
> 2. ~~**Die Reihenfolge des Beweislifecycles.**~~ **Erledigt.** Ein Abbruch
>    am Restore-Gate veröffentlicht jetzt den **Evidenzblock** mit
>    Provider-Usage, Aufgabenqualität, Kompressionsdiagnose,
>    Restore-Diagnose, Turns, Werkzeugaufrufen, Route, Fallback und
>    Abbruchursache — mit einem ausdrücklichen `UNKNOWN`, wo das Transkript
>    den Wert nicht bestimmt. Gemessene Tokens werden **nicht** entfernt.
> 3. ~~**Ein Abnahmefall „mehrere Originale im Store".**~~ **Erledigt.** Der
>    Fall ist offline (14 Regressionen) **und** gegen den echten OMP-Host
>    abgenommen (`scripts/tk14-r8-native-multi-original.mjs`).
>
> Punkt 4 — **das zweite Paar** — bleibt offen. Es braucht eine **neue
> menschliche E3-Freigabe; die fünfte Freigabe ist verbraucht. Die
> Restore-Prüfung scheitert in einem gesunden Store jetzt **nicht mehr** an
> einem Positionsvergleich; das ist die Bedingung, die weg ist. Die
> installierte OMP-Version (`18.20.3`) erfüllt den Release-Gate-Pin
> (`18.20.2`) jedoch **nicht** — die native Hostintegration ist deshalb
> blockiert, **vor** und **nach** TK-14/R8.
>
> Zusätzlich geliefert: eine **kontrollierte Vergleichbarkeit**, in der
> beide Arme **denselben vorgegebenen Werkzeugpfad** durchlaufen. Sie ist
> vom autonomen Agentenbenchmark **getrennt** ausgewiesen und behauptet nur
> den **unmittelbaren** Kompressionseffekt der unterschiedlichen
> Werkzeugwahl.

**Die Punkte im ursprünglichen Wortlaut:**

1. **Die Restore-Prüfung muss gegen die richtige Referenz vergleichen.**
   Der Vergleich `restored !== stored[0]` ist bei mehreren Originalen
   unsound (§40) und kann einen gesunden Store verwerfen. Der Vergleich
   muss den `contentId` der **gefragten** Referenz nehmen.
2. **Die Reihenfolge des Beweislifecycles:** der Restore-Abbruch läuft
   **vor** der Qualitäts- und der Kompressionsprüfung. Die Abnahmeprüfungen
   gehören **vor** die harten Abbrüche, sonst trägt ein abgebrochener Arm
   `quality: null`.
3. **Ein Abnahmefall „mehrere Originale im Store".** Der Restore-Pfad für
   einen Store mit mehr als einem Original ist bisher **nie** abgenommen
   worden — weder offline noch live.
4. **Das zweite Paar**, sobald eine neue menschliche Freigabe vorliegt und
   die Restore-Prüfung nicht mehr an einem gesunden Store scheitern kann.

# Der sechste Live-Test — Kontrollierter Realmodell-A/B (16.11.2026)

## 45. Das Ergebnis in einem Satz

**BLOCKED:** Der kritische Preflight der sechsten E3-Freigabe wurde vor dem
ersten Provideraufruf geführt und ist **negativ** ausgegangen — die
Realmodell-Infrastruktur kann den **festgelegten** Werkzeugpfad nicht
ausführen; es wurde **kein** Provideraufruf gestartet, **kein** Paar gefahren
und **kein** Provider-Token verbraucht.

## 46. Der kritische Preflight — der kontrollierte Werkzeugpfad

Die sechste Freigabe verlangt vor **jedem** Provideraufruf den Nachweis,
dass der Realmodell-Pilot einen kontrollierten Werkzeugpfad **tatsächlich
ausführen** kann. Die Anforderungen einzeln, mit dem Befund:

| # | Anforderung | Befund | Beleg |
|---|---|---|---|
| 1 | identischer Ausgangsprompt | **erfüllt** | ein Task-Objekt, dieselben Prompt-Bytes an beide Arme (`scripts/real-model-pilot.mjs:2355-2359`) |
| 2 | identische Log-Fixture (39 325 Byte, SHA-256) | **erfüllt** | Dry-Run meldet `bytes: 39325`; Datei und `buildTestLog()` haben beide den Digest `189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3`; der Readiness-Nachweis vergleicht die Bytes des Workspace bytegenau (`:2230-2264`) |
| 3 | gleiche **festgelegte** Werkzeugfolge in beiden Armen | **nicht erfüllbar** | der Live-Pfad führt **keine** festgelegte Werkzeugfolge ein — siehe §47 |
| 4 | derselbe Werkzeugaufruf, dieselben ursprünglichen Host-Ausgabebytes | **nicht erfüllbar** | folgt aus 3: die Aufruffolge entsteht aus der Antwort des **Modells** (`task: task.prompt`, `:2525`) |
| 5 | MCO ist die einzige beabsichtigte experimentelle Änderung | **erfüllt** | der einzige Unterschied der Argumentliste ist `--extension=<Labor-Extension>` im MCO-Arm (`:377-382`) |
| 6 | frische, isolierte Sessions und Stores | **erfüllt** | je Arm eigener `PI_CODING_AGENT_DIR`, eigener Store, eigener Workspace (`isolatedEnvironment`, `:1195-1229`; `liveRun`, `:2361-2367`) |
| 7 | gleiche Modellroute und Laufzeitgrenzen | **erfüllt** | Route gepinnt mit `fallback_index: 0`, `maxRequests` 20, `--max-time=300` je Arm, Harness-Backstop 30 s, Parallelität 1 (Dry-Run, Felder `route` und `budget`; `PILOT_DEFAULTS`, `:107-117`) |

**Der Befund ist der des fünften Laufs, diesmal am Code geprüft und nicht
am Ergebnis:** Im Live-Pfad ist der Werkzeugpfad eine **freie Variable des
Modells**. Das zeigt die Messung des fünften Laufs (§39: Arm A in 2, Arm B
in 17 Werkzeugaufrufen, Divergenz **vor** dem ersten Logbyte) und es zeigt
der Code:

- `grep -c "tool_choice\|toolChoice\|prescrib" scripts/real-model-pilot.mjs`
  → **0**. Der Pilot kennt keinen erzwungenen Werkzeugaufruf.
- Das Modell bekommt den **Prompt in Prosa** (`:2525`), die Werkzeugpalette
  `--tools=bash` (`:371`). Die Palette ist eine Erlaubnis, keine Vorgabe.
- `writeProviderConfig` (`:1257-1280`) schreibt `models.yml` und
 `config.yml` — **ohne** `tool_choice`, **ohne** Message-Historie, **ohne**
  Werkzeugaufruf-Vorlage.
- Die CLI-Flagliste (`runCli`, `:3556-3578`) hat **keine** Option, die einen
 vorgegebenen Werkzeugpfad (Befehl, Zahl der Aufrufe, Call-ID) benennt.
- `PILOT_CODES` (`:223-277`) kennt **keinen** Code für eine divergierende
 Werkzeugfolge. Der Pilot misst den Pfad **nachträglich**
 (`toolResultsOf`, `:3187`; `countTurns`, `:3467`), er stellt ihn **nicht**
 vor dem Lauf fest.
- Die MCO-Erweiterung ist **nachgelagert**: sie hört `tool_result`
 (`packages/mco-adapter-omp/src/tk12-omp-extension.js:655`) und registriert
 das Restore-Werkzeug (`:411-427`). Sie hat **keinen** `tool_call`-Hook und
 kann keinen Werkzeugaufruf erzeugen, umschreiben oder verhindern.

**Wo die Vorgabe existiert — und warum sie dort nicht zählt:** Die festgelegte
Werkzeugfolge steht in `scripts/tk14-r8-controlled-comparability.mjs:84-93`
(`PRESCRIBED_PATH`: `cat test-run.log`, eine Call-ID
`call_mco_r8_bash_0001`, **ein** Aufruf). Sie wird vom **Loopback-Mock**
durchgesetzt, der **das Modell spielt** (`:206-253`, `:228-232`). Dasselbe
Skript prüft selbst, dass **kein** Provider gerufen wurde (`:623-634`) — der
Mock ist dort also **zwingend**, und die Vorgabe ist eine Eigenschaft des
Mocks, nicht des Live-Pfads. Mit einem echten Modell fällt genau diese
Stelle weg.

## 47. Die fehlende Verdrahtung — konkret benannt

Was fehlt, damit derselbe Ablauf **live** liefe:

1. **Ein Werkzeugvorgabe-Mechanismus im Live-Pfad.** Nichts im Pilot
   erzwingt einen bestimmten Werkzeugaufruf. Es fehlt entweder eine
   provider-seitige erzwungene Funktionsauswahl (`tool_choice` mit
   `{type: function, function: {name: …}}`) auf der
   MiniMax-Subscription-Route, **oder** eine Komponente, die dem Modell eine
   vorbereitete Assistenten-Nachricht mit `tool_calls` unterschiebt. Beides
   existiert im Repository **nicht**; der Pilot kann heute keines von beidem
   setzen (`writeProviderConfig`, `:1257-1280`).
2. **Eine CLI-Option, die den vorgegebenen Pfad benennt.** `runCli`
   (`:3556-3578`) hat keine Option für Befehl, Aufrufzahl und Call-ID. Eine
   neue Option zu bauen wäre eine **nicht implementierte** Option — die
   Freigabe untersagt genau das.
3. **Ein Gate für die Pfadgleichheit.** Es gibt keinen Code für „die Arme
   gingen unterschiedliche Werkzeugwege". Der Pilot könnte eine Abweichung
   **melden**, aber nicht **verhindern**. Die Vorgabe des Ablaufs wäre
   damit eine Bitte an das Modell, keine Eigenschaft der Messung.
4. **Ein Ersatz für den Mock im Live-Pfad.** R8 erbt die Vorgabe dadurch,
   dass es das Modell **ersetzt**. Ein Live-Pilot mit demselben Modus
   bräuchte eine Komponente, die die Modellantwort **umschreibt**, ohne
   dass MCO die einzige experimentelle Änderung ist — das verletzt die
   Bedingung „MCO ist die einzige beabsichtigte experimentelle Änderung".

Punkt 1 lässt sich **ohne** Provideraufruf nicht klären: ob die
MiniMax-Subscription-Route eine erzwungene Funktionsauswahl unterstützt, ist
ohne Anfrage an diese Route unbekannt. Die Freigabe verbietet, die
Klärung durch einen Provideraufruf zu erkaufen — er wäre genau der
Aufruf, den der Preflight verhindern soll.

## 48. Die Versions- und Sicherheitsprüfung — jede Prüfung PASS

| # | Prüfung | Ergebnis | Ausführung |
|---|---|---|---|
| 1 | Arbeitsbaum, Branch, HEAD | sauber, `feat/tk13-pi-adapter`, `de0ab29585` | `git status --short`, `git log --oneline -1` |
| 2 | OMP-Version | `omp/18.20.3` | `omp.exe --version` |
| 3 | SHA-256 des ausgeführten Binary | `753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19` — **identisch** mit der Vorgabe | `sha256sum omp.exe` |
| 4 | native Hostintegration | **OVERALL PASS** (18 Prüfungen) | `node scripts/tk12-omp-host-integration.mjs --omp <omp>` |
| 5 | native Restore-Abnahme | **16 PASS / 0 FAIL / 0 BLOCKED** | `node scripts/tk12-omp-native-restore.mjs --omp <omp>` |
| 6 | referenzgebundenes Multi-Original-Restore-Gate | **PASS** — 5 Originale, 3 Referenzen, jede Referenz löst auf **ihr eigenes** Original auf; „13 request(s), all to the loopback mock" | `node scripts/tk14-r8-native-multi-original.mjs --omp=<omp>` |
| 7 | gepinnte Route | `manifest/minimax/MiniMax-M3-subscription`, `fallback_index: 0`, `accessModel: flat_rate` | Dry-Run, `route` |
| 8 | HTTP-Allowlist | **genau eine** Ausnahme (`http://100.64.0.10:2100/v1`); anderer Port → `null`, `https:` → `null` | `httpExceptionFor(...)` |
| 9 | Tailscale-Nachweis | `BackendState: Running`; Peer `node-alpha.example-tailnet.ts.net` / `100.64.0.10` **online und aktiv**, `pong … in 18 ms`; `checkTailscaleRoute` → `ok: true` | `tailscale status --json`, `tailscale ping`, `checkTailscaleRoute(...)` |
| 10 | Offline-Preflight des Piloten | `requestCheck.ok: true`, `settlement.ok: true`, `extensionLoaded` false (Bypass) / true (MCO), **kein** Provideraufruf | `node scripts/real-model-pilot.mjs --offline-preflight --omp <omp> --extension <ext>` |
| 11 | Task-Selektor, Dry-Run | `providerCalls: 0`, `requests: 0`, `taskSet: tk14-r3-log`, `bytes: 39325`, `arms: [bypass, mco]` | `node scripts/real-model-pilot.mjs --dry-run --task-set tk14-r3-log --tasks 1 …` |
| 12 | Request- und Timeout-Grenzen | `maxRequests` 20 je Arm, `--max-time=300` je Arm, Harness-Backstop 30 s, Parallelität 1, `ceilingUsd: null` (Abo-Route) | Dry-Run, `budget` |
| 13 | E3-Freigabegates | **13** Abbruchbedingungen aktiv (`PILOT_SECRET_LEAK`, `PILOT_RESTORE_FAILED`, `PILOT_QUALITY_VIOLATION`, `PILOT_TASK_FILE_UNREADABLE`, `PILOT_TASK_NOT_SOLVED`, `PILOT_ROUTE_DRIFT`, `PILOT_ROUTE_FALLBACK_REJECTED`, `PILOT_USAGE_UNVERIFIABLE`, `PILOT_COMPRESSION_UNUSED`, `PILOT_TASK_NOT_READY`, `PILOT_REQUEST_LIMIT_REACHED`, `PILOT_ENDPOINT_HTTP_NOT_ALLOWED`, `PILOT_TAILSCALE_UNVERIFIED`) | Dry-Run, `abortConditions` |
| 14 | R7/R8-Evidence-Lifecycle | TK-14-Suite **293 pass / 0 fail**; Arm-Eintrag wird **vor** dem Arm veröffentlicht, Trace und Evidenzblock überstehen den Abbruch | `node --test packages/mco-adapter-omp/test/tk14-*.test.mjs` |

**Alle Prüfungen der sechsten Freigabe sind PASS.** Der Lauf wurde trotzdem
nicht gestartet — die Freigabe knüpft den Start an den kontrollierten
Werkzeugpfad (§46), und der steht nicht.

## 49. Der native Loopback-Mock — der Ablauf ist belegt

Die Freigabe verlangt den Nachweis des Ablaufs **vor** dem Live-Lauf durch
einen nativen Loopback-Mock. Er liegt vor und ist gegen den **echten**
OMP-Host gefahren:

`node scripts/tk14-r8-controlled-comparability.mjs --omp=<omp>` → `ok: true`,
**11 Prüfungen PASS**, davon „no-provider-was-called: 6 request(s), all to the
loopback mock".

| Arm | Werkzeugaufrufe | empfangenes Werkzeugergebnis |
|---|---|---|
| Bypass | **1** (`bash`, `cat test-run.log`, Call-ID `call_mco_r8_bash_0001`) | 39 325 Byte |
| MCO | **1** (`bash`, `cat test-run.log`, Call-ID `call_mco_r8_bash_0001`) | 6 476 Byte |
| **unmittelbarer Kompressionseffekt** | | **32 849 Byte (−83,53 %)** |

Das ist der **unmittelbare** Kompressionseffekt auf das Werkzeugergebnis.
Es ist **keine** Tokenzahl, und es wird **nicht** als eine solche
ausgewiesen: der Mock meldet **keine** Usage (`inputTokens: 0`,
`outputTokens: 0`, `cacheReadTokens: 0`, `cacheCreationTokens: 0`), und eine
Byte-Reduktion ist per Definition **keine** Tokenersparnis. Der Mock
trägt den Nachweis, dass die Kompression greift, dass beide Arme denselben
Werkzeugpfad gehen und dass der Host die komprimierte Fassung empfängt —
er trägt **nicht** den Nachweis, dass ein **echtes** Modell denselben Pfad
geht.

## 50. Die Messwerte beider Arme

Es gab **keinen** Lauf. Die Felder sind deshalb **nicht gemessen** — und
**UNKNOWN** heißt *nicht gemessen*, nicht *null*:

| Feld | Arm A (Bypass) | Arm B (MCO) |
|---|---|---|
| Provideraufrufe | **0** | **0** (nicht gestartet) |
| Input-Tokens | UNKNOWN | UNKNOWN |
| Output-Tokens | UNKNOWN | UNKNOWN |
| Cache-Read-Tokens | UNKNOWN | UNKNOWN |
| Cache-Creation-Tokens | UNKNOWN | UNKNOWN |
| Gesamttokens | UNKNOWN | UNKNOWN |
| nicht gecachte Tokens | UNKNOWN | UNKNOWN |
| Agent-Turns | UNKNOWN | UNKNOWN |
| tatsächlich beobachtbare Requests | 0 | 0 |
| Latenz | UNKNOWN | UNKNOWN |
| Kompressionsversuche / Anwendungen / Ablehnungsgründe | 0 / 0 / keine | 0 / 0 / keine |
| Store-/Restore-Verhalten | kein Store, kein Restore | kein Store, kein Restore |
| Task-Erfolg | UNKNOWN | UNKNOWN |
| Abweichung vom vorgeschriebenen Werkzeugpfad | UNKNOWN — der Pfad kam **nicht** zur Ausführung | UNKNOWN — der Pfad kam **nicht** zur Ausführung |
| Kontextkompaktierung, Thinking-Loop | keine | keine |

**Veränderung der Gesamttokens und der nicht gecachten Tokens:** nicht
berechenbar — beide Ausgangswerte sind UNKNOWN. Eine Prozentangabe aus einer
Byte-Reduktion (§49) wäre eine Ableitung von Bytes auf Tokens und ist
ausdrücklich **nicht** zulässig.

**Gesamtverbrauch:** **0 Provider-Requests, 0 Provider-Tokens.** Es gab
keinen fehlgeschlagenen Arm, dessen Verbrauch in eine Bilanz einzubringen
gewesen wäre.

## 51. Die Klassifikation

**Kein gültiger Vergleich.**

Nicht „kontrollierte Tokenersparnis beobachtet": es wurde nichts gemessen,
und der Mock-Befund (§49) ist eine Byte-Zahl ohne Tokenbezug.
Nicht „kontrollierter Tokenmehrverbrauch beobachtet": es gab keinen
Verbrauch, keinen zweiten Lauf und keinen Vergleich.
„Kein gültiger Vergleich", weil die **Voraussetzung** des Vergleichs — ein
festgelegter Werkzeugpfad in beiden Armen — im Live-Pfad **nicht
herstellbar** ist. Ein Lauf mit freier Werkzeugwahl würde den fünften Lauf
wiederholen: die Tokendifferenz misste dann den Lesestil des Modells, nicht
die Kompression.

**Was die Freigabe selbst über die Tragweite sagt:** Ein erfolgreiches
einzelnes Paar wäre ein **erster kontrollierter Befund** — kein
statistisch belastbarer Wirksamkeitsnachweis und **kein** Beleg für
autonome End-to-End-Einsparungen. Hier gilt das erst recht: es gab nicht
einmal einen ersten Befund.

## 52. Der Stand des sechsten Live-Tests

Der Versuch ist **beendet**: **kein** Provideraufruf, **kein** Paar, **kein**
Push, **kein** Merge, **keine** GitHub Actions, **keine** Installation,
**keine** zusätzliche Live-Aufgabe und **keine** neue Entwicklungsphase.

**Die sechste E3-Freigabe ist verbraucht**, ohne dass ein Lauf stattgefunden
hätte. **E1, E2 und E4–E8 bleiben unverändert nicht erteilt.** Die
Kostenklasse bleibt `unverifiable_flat_rate`
(`h15: unverified_no_actual_source`), und das ausdrücklich akzeptierte
Restrisiko möglicher nutzungsabhängiger Kosten oberhalb des
Subscription-Kontingents ist **nicht eingetreten**, weil kein Byte das
Gateway verlassen hat.

**Was als Nächstes nötig wäre (nicht ausgeführt, nicht beauftragt):** die
fehlende Verdrahtung aus §47 — ein Werkzeugvorgabe-Mechanismus im
Live-Pfad, eine CLI-Option, die den vorgegebenen Pfad benennt, ein Gate für
die Pfadgleichheit und ein Ersatz für den Mock, der das Modell nicht
ersetzt, sondern seine Antwort **umschreibt**. Das ist eine
**Entwicklungsaufgabe**, keine Messung, und sie braucht eine **eigene**
Freigabe.
