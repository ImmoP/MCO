# TK-14/R38-v2 — der neue einmalige Live-Test, vorbereitet auf `READY_FOR_E3_APPROVAL`

**Version:** `R38-v2`
**Stand:** 21.11.2026
**Status:** `READY_FOR_E3_APPROVAL`
**Live-Freigabe:** **NEIN** — kein Token gepinnt (`authority: "unset"`)
**Providerrequests durch diese Arbeit:** `0`
**`RELEASE_TRUST_BASIS`:** `null` (unverändert)

---

## 0. Die Lage in einem Satz

Der R38-v1-Lauf ist am 20.11.2026 mit **HTTP 429 `rate_limit_error`**
geendet; sein Token ist verbraucht, sein Marker und sein Journal liegen
unverändert. Die 429-Analyse hat zwei Defekte im Runner nachgewiesen und
behoben — die **Usage-Klassifikation** (ein 429-Permit trägt kein
`usage`-Feld, wurde aber als `COMPLETE` gemeldet) und die Klammerung der
Duplikatprüfung im Rehearsal. R38-v2 übernimmt diese korrigierte
Implementierung **unverändert** und bindet sie an einen **eigenen** Release
mit **eigenem** Token-Pin.

Es ist **keine** neue Benchmark-Route, **keine** neue Entwicklung und
**keine** Kompressionsfunktion.

---

## 1. Was R38-v2 von R38-v1 unterscheidet

| | R38-v1 | R38-v2 |
|---|---|---|
| Release-Id | `R38-v1` | **`R38-v2`** |
| Artefakt | `artifacts/tk14-r38/release-pin.json` | **`artifacts/tk14-r38/release-pin.v2.json`** |
| Implementierungsdigest | `f4c92b1b…11a7` | **`0751ea8f…a1ac`** |
| Marker | verbraucht, bleibt liegen | neu, `wx` |
| Route | `manifest/minimax/MiniMax-M3-subscription` | **unverändert** |
| Budget | 4 Requests, kein Retry | **unverändert** |
| Usage-Klassifikation | `COMPLETE` bei 429 — **defekt** | **`UNKNOWN` — korrigiert** |

Der Digest ändert sich, weil `R38_RELEASE_ID` und die Release-Bindung in
`scripts/tk14-r38-release.mjs` stehen — und diese Datei gehört zu
`R38_CODE`. Das ist **die Folge** einer neuen Release, keine neue
Implementierung: Route, Budget, Relais, Journal, Klassifikation und die
gesamte Gate-Logik sind byteweise dieselben.

---

## 2. Der Digest

Über `R38_CODE` (Pfad + `\0` + Bytes + `\0`, in registrierter Reihenfolge):

```
0751ea8f5a2a71e6d5ee2007084aa4dc61f4b65b2f3658871ed0adc52049a1ac
```

| Datei | SHA-256 (Anfang) |
|---|---|
| `scripts/tk14-r38-adopt-release.mjs` | `ebf0fd39b8031f47…` |
| `scripts/tk14-r38-fixture.mjs` | `25a09267d0148e2b…` |
| `scripts/tk14-r38-journal.mjs` | `b38de076d15c0de4…` |
| `scripts/tk14-r38-live.mjs` | `ff0f8f74a9b18d2f…` |
| `scripts/tk14-r38-release.mjs` | `000d5465b8972e26…` |
| `test/tk14-r38-lifecycle.test.mjs` | `9f1d6a901329eafe…` |
| `test/tk14-r38-release.test.mjs` | `af8fe9fc3da94213…` |

Nicht im Digest, weil benutzt und nicht besessen:
`scripts/tk14-r38-rehearsal.mjs` und
`fixtures/tk14-r37-live-extension.ts` (SHA-256 `84162734…cfdb`).

> **Der Freigabepin ist kein Teil des Digests.** `artifacts/tk14-r38/` ist
> nicht in `R38_CODE`; die Adoption eines Tokens verändert den
> Implementierungsdigest **nicht**. Das ist getestet
> (`R38/G: every historical digest is unchanged and the R38 digest is computable`).

### Die historischen Digests — unverändert

| Größe | Wert | Status |
|---|---|---|
| R37-Implementierung | `8bb3f478…2a85` | **unverändert** |
| R36-Implementierung | `7e4dfe3e…37d5` | **unverändert** |
| R37-Erweiterung | `84162734…cfdb` | **unverändert** |
| `RELEASE_TRUST_BASIS` | `null` | **unverändert** |

`verifyHistory()` meldet `OK`.

---

## 3. Die Grenzen des Laufs — vier, und keine davon ist der Budget

| Grenze | Wert | Durchsetzung |
|---|---|---|
| **Relais** | 4 Weiterleitungen | `maxForwards` im Relais |
| **Ledger-Arm** | 4 Permits | das Permit wird **vor** dem Socket genommen |
| **Budget-Konstante** | 4 | `R38_LIVE_BUDGET.providerRequests` |
| **Marker** | 1 Verbrauch | `wx` auf der Markerdatei |

Dazu, gemessen und getestet:

- **Kein Retry.** `overlay.retry` ist abgeschaltet; ein 502 oder 429 erzeugt
  **genau einen** Socket.
- **Kein Fallback.** `route.resolvedFallback` ist `false`; die
  Modellidentität wird geprüft (`route.identityOk`).
- **Kein Produktionszugriff im Rahmen dieser Arbeit.** Diese Vorbereitung
  hat **null** Providerrequests gesendet; alle Nachweise liefen gegen
  `127.0.0.1`.

---

## 4. Der Nachweis des CLI-Live-Einstiegs, offline

Der Einstiegspunkt, dem ein Mensch seinen Token gibt, ist **der CLI als
eigener Prozess**. Er ist vollständig offline geprüft:

```
node scripts/tk14-r38-live.mjs --omp <abs>/omp.exe \
  --release-file <pfad> --acknowledge-cost \
  --release-dir <verzeichnis> --release-root <verzeichnis> \
  --loopback-upstream http://127.0.0.1:<port>/v1
```

`--release-root` und `--release-dir` sind **Prüfwerkzeuge**: sie lassen den
Nachweis gegen ein Wegwerf-Gerüst laufen, ohne das echte Artefakt oder das
echte Ledger anzufassen. `--loopback-upstream` öffnet keinen Produktionssocket.

Gemessen (`R38/G: the CLI live entry runs offline and consumes its token exactly once`):

| Beobachtung | Wert |
|---|---|
| `started` | `true` |
| Modell im Request | `minimax/MiniMax-M3-subscription` |
| `route.requestedModel` | `manifest/minimax/MiniMax-M3-subscription` |
| `route.expectedWireModelId` | `minimax/MiniMax-M3-subscription` |
| `route.observedWireModel` | `minimax/MiniMax-M3-subscription` |
| `route.resolvedFallback` | `false` |
| `route.identityOk` | `true` |
| `providerRequests.observed` | `4` (≤ Budget) |
| Marker im Wegwerf-Verzeichnis | genau **1**, `<digest>.json` |
| Marker enthält einen Rohwert | **nein** |
| Echtes Ledger | **unberührt** |
| **Zweiter** Versuch, derselbe Token | `MCO_R38_LIVE_RELEASE_SPENT` |
| Sockets im zweiten Versuch | **0** |
| Journal | `releaseConsumed: true`, `relayShutdown: "clean"`, `openRequests: 0` |

---

## 5. Was unverändert erhalten bleibt

| Gegenstand | Zustand |
|---|---|
| R38-v1-Marker `.runtime/r38/live-runs/9c2b5c0a…4dc.json` | **bytegleich** |
| R38-v1-Journal `.runtime/r38/journals/2026-11-20T23-13-03-401Z-9120-7e7ff50e.jsonl` | **bytegleich** |
| R38-v1-Artefakt `artifacts/tk14-r38/release-pin.json` | **bytegleich** (`26c439bc…b0ef`) |
| R37-Marker | **bytegleich** |
| R36/R37-Digests, R37-Fixture | **unverändert** |
| `RELEASE_TRUST_BASIS` | `null` |

R38-v1 wird **nicht** geerbt: sein Release-Id ist im aktuellen Runner ein
Schema-Drift, sein Token ist verbraucht, und `spentReleaseStatus()` meldet
ihn als `spent: true` mit `liveAuthorized: false`.

---

## 6. Die Offline-Suite

```
node --test   →   2250 tests, 2250 pass, 0 fail
```

R38-scoped: **17/17** in `test/tk14-r38-release.test.mjs`.

---

## 7. Die beiden Befehle

### 7.1 Die Adoption (einmalig, durch einen Menschen)

Der **Digest** des neuen Tokens, nie der Rohwert — der Rohwert steht in der
Prozessliste.

```bash
node scripts/tk14-r38-adopt-release.mjs \
  --digest <SHA256_DES_NEUEN_TOKENS> \
  --authority e3-human \
  --pinned-by "<name>" \
  --note "R38-v2"
```

Der Exitcode `0` bedeutet: ein Live-Lauf wäre jetzt erlaubt. `2` bedeutet:
nein.

Kontrolle, **ohne** den Token:

```bash
node scripts/tk14-r38-live.mjs --release-status
```

Erwartet: `"releaseId": "R38-v2"`, `"liveAuthorized": true`,
`"authority": "e3-human"`, `"tokenSha256Abbreviated": "<16 hex>…"`,
`"releaseTrustBasis": null`.

### 7.2 Der einmalige Live-Start

Der Token kommt aus einer **Datei** außerhalb des Repositories, nie aus
`argv`:

```bash
# Der Token kommt aus einer Datei, nie aus argv. Die Datei liegt außerhalb
# des Repositories und wird von diesem Werkzeug nie gelesen.
export MANIFEST_API_KEY="$(cat /pfad/zu/manifest_api_key)"

node scripts/tk14-r38-live.mjs \
  --omp "/work/mco-tk12-windows/.runtime/omp/18.22.0/omp.exe" \
  --release-file "/pfad/zu/r38_v2_release_token.txt" \
  --acknowledge-cost
```

**Ohne** `--loopback-upstream`, `--release-root` oder `--release-dir` — das
sind Prüfwerkzeuge. Ohne sie läuft der Lauf gegen die gepinnte Route
`http://100.64.0.10:2100/v1` mit dem Modell
`manifest/minimax/MiniMax-M3-subscription`, höchstens vier Requests, ohne
Retry und ohne Fallback.

Der Verbrauchsmarker landet in `.runtime/r38/live-runs/<digest>.json`. Ein
zweiter Start mit demselben Token endet mit
`MCO_R38_LIVE_RELEASE_SPENT`.

---

## 8. Was dieses Dokument nicht behauptet

- **Keine** Aussage, dass das MiniMax-Kontingent wieder verfügbar ist. Der
  429 ist nicht als „Kontingent erschöpft" bewiesen; die Analyse nennt drei
  Schichten (Router, Gateway, Provider) und benennt, welche davon ohne
  neuen Request prüfbar sind.
- **Keine** Freigabe. Die Adoption in §7.1 ist ein **Vorschlag**, den ein
  Mensch ausführt.
- **Keine** Aussage über Modellqualität oder Kosten. Ein 429 kostete keine
  Tokens.
- **Keine** neue Benchmark-Route. R38-v2 ist R38.

---

## 9. Die Bedingungen, die vor dem Lauf noch operativ gelten

Aus `docs/development/tk14-r38-http429-analysis.md` §6.1, unveraendert
gültig und **nicht** von dieser Maschine aus erledigbar:

1. **Kontingent prüfen, nicht raten.** Manifest-Dashboard auf
   `http://100.64.0.10:2099` mit einer **Dashboard-Session** (nicht dem
   Harness-Key): Providers → `minimax` → Plan, Restkontingent, Reset-Zeit.
2. **Den 429 einer Schicht zuordnen** — im Request-Recording die Zeile zu
   `2026-11-20T23:13:03Z` und dort `error_origin` / `error_class` /
   `error_code`.
3. **Plan wiederherstellen.** Reset abwarten, Guthaben nachkaufen oder Plan
   upgraden.
4. **Dann** die Adoption aus §7.1 und der Start aus §7.2.

---

## 10. Der Querverweis

Der R38-v1-Lauf, die 429 und die beiden Defekte:
`docs/development/tk14-r38-http429-analysis.md`.

Das Gating, die Autorität und der Auslieferungszustand:
`docs/development/tk14-r38-release-gating.md`.
