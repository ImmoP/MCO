# R37 — Readiness-Nachweis für den nächsten MCO-V1-Live-Lauf

**Version:** `R37-v1`
**Stand:** 20.11.2026
**Status:** `READY_FOR_E3_REVIEW`
**Live-Freigabe:** **NEIN — noch nicht erteilt**
**Providerrequests durch Erstellung dieses Nachweises:** `0`
**Maschinenlesbarer Nachweis:** `artifacts/tk14-r37/readiness.json`

---

## 0. Was sich gegenüber dem R37-Plan geändert hat

Der R37-Plan (`docs/development/tk14-r37-live-readiness.md` in der
Planfassung, Digest `f7bc9b49…0e99`) beschrieb einen **vorbereiteten,
nicht geprüften** Nachweis. Diese Datei ist das Ergebnis der lokalen
Prüfung: der Plan ist unverändert, sein Digest ist derselbe, und der
Nachweis ist jetzt **gemessen** statt berichtet.

| Feld | Planfassung | Jetzt |
|---|---|---|
| `status` | `PENDING_LOCAL_VERIFICATION_AND_E3` | `READY_FOR_E3_REVIEW` |
| R37-Runner | „nicht implementiert" | implementiert, eigenständig versioniert |
| HTTP 429 | `BLOCKED` | `UNRESOLVED` — Ursache nicht bestimmbar, aber Pfad fail-closed geprüft |
| Plan-Digest | `f7bc9b49…` | **unverändert** `f7bc9b49…` |

`RELEASE_TRUST_BASIS = null` bleibt. Der Kandidat-Token ist **keine**
E3-Freigabe.

---

## 1. Der eigenständige R37-Runner

R36-Quelldateien sind mit `7e4dfe3e…37d5` eingefroren und **byte-gleich**
geblieben (geprüft gegen Code und Artefakt, §6). R37 fügt eigene Dateien
hinzu und benutzt die unteren Schichten, ohne sie zu verändern.

| Datei | Rolle |
|---|---|
| `scripts/tk14-r37-live.mjs` | der freigabepflichtige Live-Lauf |
| `scripts/tk14-r37-rehearsal.mjs` | Generalprobe, Gate-, Budget- und 429-Proben |
| `scripts/tk14-r37-readiness.mjs` | die zehn Abnahmeprüfungen und das Artefakt |
| `fixtures/tk14-r37-live-extension.ts` | die Host-Erweiterung (R37-Namen, R37-Journal) |
| `test/tk14-r37-live.test.mjs` | 33 Tests, davon 5 nativ |

### Die Bindungen

| Bindung | Erzwingung |
|---|---|
| **Token** | nur SHA-256 `b18b0f8a…336b`; ein anderer Wert wird **vor** jedem Verbrauch abgewiesen und schreibt **keinen** Marker |
| **Plan** | `artifacts/tk14-r37/live-readiness.json` muss auf `f7bc9b49…0e99` hashen |
| **Historie** | R36-Code-Digest **und** R36-Nachweis-Digest müssen `7e4dfe3e…37d5` sein |
| **Laufzeit** | OMP 18.22.0, Version **und** Binary-Digest gegen denselben Registry-Eintrag |
| **Budget** | vier Providerrequests; fünfter wird vom Ledger **und** vom Relais abgewiesen |
| **Einmaligkeit** | Marker ausschließlich (`wx`) in `.runtime/r37/live-runs/` |

Der Tokenrohwert kommt aus `MCO_R37_RELEASE_TOKEN` oder `--release-file`,
**nie** aus `argv` und **nie** in ein Artefakt. Der eigene R37-Digest ist
`8bb3f478…2a85`; die 18 gepinnten Abhängigkeiten ergeben
`d3a99d1e…0e01`.

---

## 2. HTTP-429-Vorfall: `UNRESOLVED`

### Was tatsächlich geschah

Zwei R36-Läufe am 20.11.2026, aus Journal, Permit und Session-Protokoll:

| Lauf | Permit | Status | Request-Body | Tool-Calls |
|---|---|---|---|---|
| `mco-r36-live-nMsfgv` | `0`, `http-error`, `dispatched: true` | **429** | `774d11f6…a289`, 2572 B | 0 |
| `mco-r36-live-yf1bcr` | `0`, `http-error`, `dispatched: true` | **429** | `440f680f…e86`, 2572 B | 0 |

Der Bericht der R36-Readiness nannte **einen** versehentlichen Dispatch; die
Journale zeigen **zwei** — zwei separate Läufe, jeder mit genau einem
Request. Beide endeten vor dem ersten Tool-Call. Der produktive Store wurde
nicht berührt.

### Die drei Fragen des Auftrags

| Frage | Antwort | Grund |
|---|---|---|
| Rate-Limit, Kontingent oder andere Ablehnung? | **UNRESOLVED** | 429 ist der Rate-Limit-*Status*; Rate-Limit und erschöpftes Abo-Kontingent teilen ihn. Ohne `retry-after`, ohne `error.code` und ohne Antwortkörper ist die Ursache nicht bestimmbar. |
| Fehlercode oder `Retry-After` in den Antworten? | **nein** | Keines der drei Felder liegt in einem lokalen Artefakt. Der Host protokollierte nur `MCO_R15_TRANSPORT_REQUEST_FAILED: the route answered with 429`. |
| Kontingentbereitschaft ohne bezahlten Inferenzrequest prüfbar? | **teilweise** | `GET /v1/models?route_metadata=true` beweist, dass die Route im Katalog steht und `auth_type: subscription` trägt — **nicht**, dass ein Kontingent frei ist. Der Katalog ist eine Modellliste, keine Kontingentablesung; ein neuer Abruf wäre selbst ein ausgehender Request. |

**Die Usage-Nullen sind keine Messung.** Der Usage-Block
`{input:0, output:0, totalTokens:0, cost:0}` wird vom Transport für einen
fehlgeschlagenen Request **synthetisiert**; er sagt nichts über
Provider-Verbrauch. Deshalb steht im Nachweis `usageReported: null`, nicht
`0`.

### Was R37 stattdessen beweist

Der **Pfad** ist geprüft, auch wenn die Ursache offen ist: ein 429-Mock mit
`retry-after: 60` und `error.code: rate_limit_exceeded`, gefahren durch die
echte Pipeline mit dem gepinnten Host, ergibt **genau einen** Request, **ein**
Permit, `requestsAfterFirst429: 0` und das Urteil `FAIL`. Der zweite Request
wäre der stille Retry, den R37 ausschließt.

---

## 3. Offline-Abnahme: 10/10

Loopback-Rehearsal mit dem R37-Runner; jeder Upstream war ein Mock auf
`127.0.0.1`, kein Socket erreichte die gepinnte Route.

| # | Nachweis | Ergebnis | Beleg |
|---|---|---|---|
| 1 | OMP 18.22.0, Modellidentität korrekt | PASS | `version 18.22.0`, `sha256 3987213b…69d7`, `model_change` = `manifest/minimax/MiniMax-M3-subscription`, kein Fallback |
| 2 | Strukturierter Tool-Aufruf ausgeführt | PASS | Mock sieht `tools: [bash]`, dann eine `toolResult`-Nachricht mit dem Dateiinhalt |
| 3 | Tool-Ergebnis durch MCO-V1 verarbeitet | PASS | Rahmen `[mco-v1 …]`, V1-Zähler `observed: 2, published: 2`, `734` statt `2026` Bytes |
| 4 | Original identisch wiederherstellbar | PASS | Restore-Aufruf liefert `2026` von `2026` Bytes, byte-gleich |
| 5 | Produktiver Store unverändert | PASS | `productiveUntouched: true`; Beta-Store ≠ `…\mco\originals` |
| 6 | Relay-/Ledger-Zähler konsistent | PASS | `observed 3 = granted 3 = settled 3`, `countersAgree: true` |
| 7 | Vier-Request-Grenze wirksam | PASS | Ledger: 5 Permits, der sechste `MCO_R11_EGRESS_LIMIT_REACHED`, persistent über Reopen; Relais: 4 weitergeleitet, der fünfte `MCO_R37_RELAY_LIMIT` |
| 8 | Fehlende/falsche/verbrauchte Freigabe vor Dispatch abgewiesen | PASS | `fetch`-Spion: `0` Aufrufe; falscher Token hinterlässt keinen Marker |
| 9 | HTTP 429 endet fail-closed | PASS | ein Request, `requestsAfterFirst429: 0`, `FAIL`, `MCO_R37_LIVE_HTTP_429` |
| 10 | Keine Providerrequests während der Abnahme | PASS | alle Upstreams Loopback-Mocks; `gatesFetchCalls: 0` |

Zusätzlich: 18/18 Nachweisprüfungen (`A`–`H` plus 1–10), 33/33 Tests,
Guards OK (343 Dateien), R36-Offline-Werkzeugpfad unverändert PASS.

---

## 4. Der exakte spätere Live-Startbefehl

```bash
OMP="C:\MCO-tk12-windows\.runtime\omp\18.22.0\omp.exe"
TOKEN_FILE="C:\Pfad\ausserhalb\des\Repositories\r37-release-token.txt"

node scripts/tk14-r37-live.mjs \
  --omp "$OMP" \
  --release-file "$TOKEN_FILE" \
  --acknowledge-cost
```

Zusätzlich in der Umgebung: `MANIFEST_API_KEY` (ein leeres Environment
verweigert). Der Runner verbraucht die Freigabe **vor** dem ersten Socket;
ein zweiter Lauf mit demselben Token wird abgewiesen.

Der Befehl nennt **keinen** Tokenrohwert und **keinen** Schlüssel. Er ist
im Artefakt unter `liveStart` maschinenlesbar hinterlegt.

---

## 5. Was dieser Nachweis nicht behauptet

- **Keine Route-Verfügbarkeit.** Dass der nächste echte Request akzeptiert
  wird, ist ungemessen.
- **Kein freies Kontingent.** Der Katalogtest beweist die Route, nicht das
  Budget.
- **Keine 429-Ursache.** Sie ist `UNRESOLVED`, nicht „Rate-Limit".
- **Keine E3-Freigabe.** Der Kandidat-Token ist `CANDIDATE_NOT_ACTIVE`.
- **Keine Plattformfreigabe.** Linux/macOS bleiben `NOT_EXECUTED`.
- **Keine Live-Messung.** `liveTest: NOT_RUN`, `providerRequests: 0`.

---

## 6. Historien-Nachweis

| Objekt | Digest | Status |
|---|---|---|
| R30-Plan | `398e5bce…c9af` | byte-gleich |
| R31-Plan | `da124881…cbde` | byte-gleich |
| R31-Implementierung | `767bafbe…86a3` | byte-gleich |
| A5-Plan | `6b27b01f…` | byte-gleich |
| A5-Implementierung | `770d5bf0…` | byte-gleich |
| R35-Implementierung | `958d7504…a867` | byte-gleich |
| R36-Implementierung | `7e4dfe3e…37d5` | byte-gleich, aus Code **und** Artefakt |

Der R37-Digest `8bb3f478…2a85` steht **neben** diesen Werten, nicht an
ihrer Stelle.

---

## 7. Entscheidung

**`READY_FOR_E3_REVIEW`** — der Nachweis ist vollständig, gemessen und
reproduzierbar (`contentDigest 91103110…4804`, über Läufe stabil). Er ist
**kein** Live-Lauf und **keine** Freigabe. Der nächste Schritt ist eine
ausdrückliche menschliche E3-Genehmigung für **genau** den Plan-Digest
`f7bc9b49…0e99` und **genau einen** Lauf.
