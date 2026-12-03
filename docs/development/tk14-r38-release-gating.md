# TK-14/R38 — Release-Gating: Freigabebindung, Live-Einstieg, Abnahme

**Version:** `R38-v1` (Gating-Stand)
**Stand:** 20.11.2026
**Status:** `READY_FOR_E3_APPROVAL`
**Live-Freigabe:** **NEIN** — kein Token gepinnt (`authority: "unset"`)
**Providerrequests durch diese Arbeit:** `0`
**`RELEASE_TRUST_BASIS`:** `null` (unverändert, `packages/mco-adapter-omp/src/tk12-release-gate.js:203`)

> **Nachfolger:** `R38-v2` (21.11.2026). Der Lauf vom 20.11.2026 endete mit
> HTTP 429; der Token ist verbraucht. R38-v2 übernimmt die korrigierte
> Implementierung und ist ein **eigener** Release mit eigener Release-Id,
> eigenem Artefakt und eigenem Token-Pin. Siehe
> `docs/development/tk14-r38-v2-release.md`. Dieses Dokument beschreibt den
> **Gating-Stand**, der in R38-v2 unverändert weiterlebt.

---

## 0. Der Befund zuerst: der Pin liegt nicht vor

Auftrag 1 verlangt die Übernahme eines „separat bereitgestellten"
SHA-256-Pins. **Ein solcher Pin existiert auf diesem Rechner nicht.** Ich
habe gesucht, ohne einen Token zu lesen:

| Ort | Ergebnis |
|---|---|
| `%TEMP%`, `~`, `~/Downloads`, `~/Desktop`, Repo-Wurzel | kein `*r38*`-Token, kein `MCO_R38*` |
| Prozessumgebung | kein `MCO_R38_RELEASE_TOKEN`, kein `R38`-Eintrag |
| Git (`stash`, `log --all --grep=R38`) | nichts |
| Repo | nur die Doku, die „kein Pin" sagt |
| Einzige Token-Datei | `Downloads/MCO_R37_token_local.txt` (46 B) — **R37**, nicht geöffnet |

`Downloads` enthält weiterhin nur `MCO_R37_token_local.txt` und
`MCO_R37_readiness_bundle.zip`.

**Konsequenz:** Ich habe keinen Pin erfunden und keinen Token erzeugt, der
wie eine Freigabe aussieht. Stattdessen ist die Übernahme jetzt ein
**einzeiliger, geprüfter Vorgang** (§2). Bis dahin ist der Zustand
`unset`, und der Runner verweigert jeden Live-Lauf mit
`MCO_R38_LIVE_NO_RELEASE_PIN`.

**Das ist der einzige offene Punkt für die Freigabe.** Alles andere in
diesem Dokument ist gemessen.

---

## 1. Der Pin ist Daten, nicht Code

R37 trug den Pin als Konstante im Runner. Das hatte zwei Folgen, die beim
R37-Lauf beide sichtbar wurden: eine Adoption hätte den
Implementierungsdigest verändert (der Lauf hätte gegen einen anderen Code
stattgefunden als den geprüften), und „der Pin steht da" war gleichbedeutend
mit „der Lauf ist freigegeben".

R38 trennt drei Dinge:

| Größe | Ort | Wer ändert sie |
|---|---|---|
| **Pin-Wert** | `artifacts/tk14-r38/release-pin.json` | menschlicher E3-Review, einmal |
| **Autorität** | dasselbe Artefakt | derselbe Review |
| **Regel** | `scripts/tk14-r38-release.mjs` | niemand ohne Review |

```js
// scripts/tk14-r38-live.mjs
export const R38_TOKEN_SHA256 = RELEASE.pin.tokenSha256;  // Daten
export const R38_RELEASE_AUTHORITY = RELEASE.pin.authority;
```

Der Test `R38/G: the release pin carries a digest and an authority, never a token`
prüft genau das: der Code darf **keinen** literalen 64-Hex-Pin enthalten,
und der Laufzeitwert muss der des Artefakts sein. Eine Adoption ändert
damit **keinen** Quelltext und **keinen** Digest.

### Die Autorität ist die Sperre, nicht der Digest

```js
export function authorizesLiveRun(authority) {
  return authority === 'e3-human';
}
```

`test-authority` ist ausdrücklich **keine** Freigabe. Sie erlaubt
ausschließlich den Offline-Pfad gegen Loopback und darf keinen Marker im
echten Freigabeverzeichnis anlegen:

```
spendRelease(token, { authority: 'test-authority' })   // → echte Ledger: verweigert
                                                        //   "a test authority may not write into the release ledger"
```

Ein Artefakt, das sich mit `test-authority` selbst für freigegeben erklärt
(`effectiveApproval: true`), wird **verworfen**
(`MCO_R38_RELEASE_AUTHORITY_MISMATCH`). Ebenso eines, das
`releaseTrustBasis` setzt.

---

## 2. Die Übernahme (ein Befehl, wenn der Pin vorliegt)

Der Rohwert geht **nie** durch dieses Werkzeug. Der Aufrufer nennt den
Digest, den er anderswo geprüft hat.

```bash
# 1. Trockenlauf: was würde geschrieben, und was bedeutet es?
node scripts/tk14-r38-adopt-release.mjs \
  --digest <64-hex-sha256-des-R38-tokens> \
  --authority e3-human \
  --pinned-by "<E3-Reviewer>" \
  --dry-run

# 2. Die einmalige Freigabe schreiben
node scripts/tk14-r38-adopt-release.mjs \
  --digest <64-hex-sha256-des-R38-tokens> \
  --authority e3-human \
  --pinned-by "<E3-Reviewer>"

# 3. Gegenprobe: ist ein Live-Lauf jetzt erlaubt?
node scripts/tk14-r38-live.mjs --release-status
```

Exitcodes: `0` = Live-Lauf erlaubt, `2` = **kein** Live-Lauf erlaubt,
`1` = das Artefakt wurde verworfen. Ein Testartefakt liefert bewusst `2`
und die Zeile `meaning: "NOT an approval: only the offline loopback path is authorized"`.

Der ausgelieferte Zustand ist:

```json
{ "tokenSha256": null, "authority": "unset", "effectiveApproval": false,
  "releaseTrustBasis": null }
```

---

## 3. Die CLI als eigener Prozess (Auftrag 2)

Die R37-Lücke war, dass **kein** Test die Datei als Prozess startete — alle
33 Tests importierten sie als Bibliothek. Genau dort liegt der Zyklus.

| Prüfung | Ergebnis |
|---|---|
| `node scripts/tk14-r38-live.mjs --omp …` | Exit **2**, **kein** 13, `NOT_RUN`, Journal vorhanden |
| `node scripts/tk14-r38-live.mjs --release-status` | Exit **2**, Status-JSON, kein Lauf |
| `node scripts/tk14-r38-rehearsal.mjs --omp …` | Exit **0**, `verdict=PASS`, 10/10 Checks |

Der Prozessstart ist ein eigener Test
(`R38/G: the final CLI starts as its own process and exits 2 without a pin`),
und er prüft ausdrücklich `assert.notEqual(result.code, 13)`.

Das Journal entsteht **vor** der ersten Vorbedingung. Ein Lauf, der vor dem
Journal scheitert, startet nicht (`MCO_R38_LIVE_NO_JOURNAL`).

---

## 4. Der Live-Einstiegspunkt, vollständig offline (Auftrag 3)

Der Rehearsal-Pfad prüft die Messkette. Er prüft **nicht** das Gate, weil
er keine Freigabe hat. Der Auftrag verlangt aber, dass der **gepinnte
Live-Einstiegspunkt** geprüft ist, bevor ihm ein Mensch einen Token gibt.

Dafür gibt es `liveLoopback`: derselbe Gate-Pfad wie ein Live-Lauf —
dieselben Vorbedingungen, dieselbe Freigabe, derselbe Marker, dieselbe
Route — nur mit einem Loopback-Upstream.

| Feld | Wert im Test |
|---|---|
| `source` | `live-path-offline` |
| `verifiableAsLive` | `false` |
| `verdict` | `LIVE_PATH_OFFLINE` — **nie** `PASS` |
| `route.upstreamUsed` | `http://127.0.0.1:<port>/v1` |
| Requests | 3 beobachtet, 3 Permits, 3 answered, `unknownUsage: 0` |
| Marker | genau einer, `${sha256}.json`, `authority: test-authority` |
| echtes Ledger | unberührt |
| Kind | Exit 0, `timedOut: false` |
| Journal | `start → … → report → cleanup`, `releaseConsumed: true` |

Zwei Sperren sichern den Pfad:

1. Er läuft **nur** unter `test-authority`
   (`the live path may only be exercised offline under a test authority`).
2. Ein Ersatzartefakt (`releaseRoot`) darf **niemals** `e3-human`
   behaupten — sonst könnte eine Testumgebung einen Live-Lauf erzeugen,
   indem sie auf ein selbstgeschriebenes Artefakt zeigt. Getestet:
   `a substitute artefact can never manufacture a human approval` → `NOT_RUN`,
   0 Requests.

Kein echter Providerrequest: alle Upstreams sind `127.0.0.1`.

---

## 5. Marker, vier Limits, kein Retry (Auftrag 4)

### Einmaliger Marker

`consumeMarker` schreibt mit `flag: 'wx'`. Der zweite Aufruf scheitert an
`EEXIST`; ein falscher Token schreibt **gar keinen** Marker. Gemessen:

| Versuch | Ergebnis |
|---|---|
| erster Verbrauch | `ok: true`, eine Datei |
| zweiter Verbrauch | `MCO_R38_LIVE_RELEASE_SPENT`, weiterhin **eine** Datei |
| falscher Token | `ok: false`, `file: null`, weiterhin **eine** Datei |
| Testautorität → echtes Ledger | verweigert, `file: null` |

### Vier unabhängige Limits

| # | Limit | Wie es greift | Messung |
|---|---|---|---|
| 1 | **Budget-Konstante** | `providerRequests: 4`, `deliberate 3 + headroom 1`, `repeat: 'never'` | `4` |
| 2 | **Relais** | eigene Obergrenze `maxForwards: 4`, unabhängig vom Ledger | 5 Versuche → `[200,200,200,200,429]`, Upstream sieht **4** |
| 3 | **Ledger** | Permit **vor** dem Socket; ohne Permit kein Socket | `relay.forwarded === relay.seen.length` |
| 4 | **Marker** | eine Freigabe, ein Verbrauch | zweiter Verbrauch → `RELEASE_SPENT` |

### Kein Retry, kein Fallback

`automaticRetries: false`, `modelFallback: false`, `retry: { enabled: false, maxRetries: 0 }`.
Ein fehlgeschlagener Upstream (502) ergibt **einen** Socket, **eine**
Weiterleitung, `upstreamAnswered: false`, `usage: null`, `usageKnown: false`.
Ein Shutdown danach erzeugt keinen weiteren Request.

Warum `http.request` und nicht `fetch`: Undici legt beim Abbruch einen
**Ersatzsocket** an — gemessen `1 Request / 2 Verbindungen`. Das wäre ein
zusätzlicher Providerrequest durch einen Timeout, also genau das, was der
Auftrag verbietet. Mit `http.request` + `agent: false` + `destroy()` ist es
`1 / 1`.

### Prozessende und Journale

Der Child-Timeout beendet den **Baum** (`taskkill /T /F` unter Windows,
`kill(-pid)` auf POSIX). Das Journal schreibt `appendFileSync`, liegt
außerhalb von `%TEMP%` und trägt neun Pflichtfelder in **jedem** Datensatz:

`phase`, `releaseConsumed`, `grantedDispatches`, `dispatchedDispatches`,
`openRequests`, `httpStatus`, `childExitCode`, `relayShutdown`,
`errorClassification`.

Ein fehlgeschlagener Cleanup ist getestet: das Arbeitsverzeichnis wird
entfernt, das Journal bleibt, der letzte Datensatz ist `report`/`cleanup`.

---

## 6. Die Digests (Auftrag 5)

### Der R38-Release-Digest

```
f4c92b1bb5ce9f130130521bd31245bb873e3c5d32c720f3ac7fe6f66b6e11a7
```

Über `R38_CODE` (Pfad + `\0` + Bytes + `\0`, in dieser Reihenfolge):

| Datei | SHA-256 | Bytes |
|---|---|---|
| `scripts/tk14-r38-adopt-release.mjs` | `2c896934…86b5` | 4 714 |
| `scripts/tk14-r38-fixture.mjs` | `25a09267…8f4a` | 1 953 |
| `scripts/tk14-r38-journal.mjs` | `b38de076…36ae` | 5 535 |
| `scripts/tk14-r38-live.mjs` | `9dfa2a3f…c1a8` | ~66 k |
| `scripts/tk14-r38-release.mjs` | `202a7339…bfed` | 12 535 |
| `test/tk14-r38-lifecycle.test.mjs` | `26339402…6c9f` | 23 198 |
| `test/tk14-r38-release.test.mjs` | `5b3ecd5e…9ff4` | 23 k |

Nicht im Digest, weil benutzt und nicht besessen:
`scripts/tk14-r38-rehearsal.mjs` (`eb62947e…4642`) ist ein Werkzeug, kein
Teil des Laufs.

> **Wichtig für den E3-Review:** dieser Digest ist **nicht** der
> `93b5cf71…5d4c` aus der 49/49-Abnahme. Die Release-Bindung ist neuer
> Code (fünf Dateien statt vier, u. a. `tk14-r38-release.mjs` und der
> Adopter), und sie ändert den Lauf: das Gate prüft jetzt die Autorität,
> nicht nur einen Digest. `93b5cf71…` ist der **Vor-Gating-Stand** und
> darf nicht freigegeben werden — er enthält die Autoritätsprüfung nicht.
> Die Freigabe muss an `f4c92b1b…11a7` gebunden werden.

> **Nachtrag 21.11.2026:** `f4c92b1b…11a7` ist der Stand, mit dem der
> einmalige R38-v1-Live-Lauf stattgefunden hat (HTTP 429). Die Analyse
> dieses Laufs hat zwei Defekte im Runner nachgewiesen und behoben — die
> Usage-Klassifikation (429 → `UNKNOWN` statt `COMPLETE`) und die
> Duplikatprüfung des Rehearsals. Der **aktuelle** Digest ist
> `ce54a3df3314fe65b8543b8bdc55908b43010bdb48140d0850c9d9f9d0eb2ef1`;
> ein neuer Live-Lauf muss daran gebunden werden. Details:
> `docs/development/tk14-r38-http429-analysis.md`.

### Die historischen Digests

| Größe | Erwartet | Gemessen | Status |
|---|---|---|---|
| R37-Implementierung | `8bb3f478…2a85` | `8bb3f478…2a85` | **unverändert** |
| R36-Implementierung | `7e4dfe3e…37d5` | `7e4dfe3e…37d5` | **unverändert** |
| R37-Erweiterung | `84162734…cfdb` | `84162734…cfdb` | **unverändert** |
| `RELEASE_TRUST_BASIS` | `null` | `null` | **unverändert** |

Keine R36-/R37-Datei und keine Datei unter `packages/**` wurde in dieser
Arbeit angefasst.

---

## 7. Der Live-Startbefehl (Auftrag 6) — **nicht ausgeführt**

Der Befehl lautet, **nachdem** §2 ausgeführt und `--release-status`
`liveAuthorized: true` gemeldet hat:

```bash
# Der Token kommt aus einer Datei, nie aus argv. Die Datei liegt außerhalb
# des Repositories und wird von diesem Werkzeug nie gelesen.
export MANIFEST_API_KEY="$(cat /pfad/zu/manifest_api_key)"

node scripts/tk14-r38-live.mjs \
  --omp "/work/mco-tk12-windows/.runtime/omp/18.22.0/omp.exe" \
  --release-file "/pfad/zu/r38_release_token.txt" \
  --acknowledge-cost
```

Was der Befehl **nicht** tut: wiederholen, das Modell wechseln, einem
Redirect folgen, einen zweiten Lauf starten. Vier Requests, dann ist der
Ledger zu; der fünfte wird vom Relais **und** vom Ledger abgewiesen.

Erwartete Ausgabe bei fehlender Freigabe (der heutige Zustand):

```json
{ "verdict": "NOT_RUN", "started": false, "providerRequests": 0,
  "refusedBeforeDispatch": ["MCO_R38_LIVE_NO_RELEASE_PIN"] }
```

Exitcode dann `2`. Ein `13` ist ausgeschlossen — der Modulzyklus ist weg,
und der Prozessstart ist getestet.

---

## 8. Offline-Abnahme

`node --test test/tk14-r38-lifecycle.test.mjs test/tk14-r38-release.test.mjs test/tk14-r37-live.test.mjs`

| Suite | Tests | Ergebnis |
|---|---|---|
| `tk14-r38-lifecycle.test.mjs` | 16 | **16/16** |
| `tk14-r38-release.test.mjs` | 14 | **14/14** |
| `tk14-r37-live.test.mjs` | 33 | **33/33** |
| **Summe** | **63** | **63/63** |

Windows nativ, Node `v24.18.0`, Dauer ≈ 48 s. Zusätzlich:

```
node scripts/tk14-r38-rehearsal.mjs --omp <abs>/omp.exe
→ verdict=PASS, 10/10 checks (echtes omp.exe, Kind-Exit 0, Cleanup überlebt)
```

Die 14 Gating-Tests im Einzelnen:

| # | Test | Aussage |
|---|---|---|
| 1 | release pin carries a digest and an authority | Pin ist Daten; Code hat keinen Literal-Pin; Laufzeitwert = Artefakt |
| 2 | a test authority can never authorize a live run | `authorizesLiveRun('test-authority') === false`; Selbstfreigabe wird verworfen |
| 3 | preconditions demand the human authority | richtiger Token + falsche Autorität → verweigert |
| 4 | no raw release token is written | Rohwert in keiner Datei; Adopter nimmt `--digest`, kein `--token` |
| 5 | the final CLI starts as its own process | Exit 2, **nicht** 13, Journal vorhanden |
| 6 | `--release-status` | Status ohne Lauf, kein Rohwert |
| 7 | the adoption tool refuses without a digest | `MCO_R38_RELEASE_NO_DIGEST`, Trockenlauf schreibt nichts |
| 8 | the pinned live entry point runs offline | `LIVE_PATH_OFFLINE`, 3/3 Requests, Marker einmalig, echtes Ledger unberührt |
| 9 | the live path refuses a non-test authority | Offline-Pfad ohne Testautorität → `NOT_RUN`, 0 Requests |
| 10 | the marker is created once | `wx`; zweiter Verbrauch `RELEASE_SPENT`; falscher Token schreibt nichts |
| 11 | four independent limits bound the run | 5 Versuche → 4 weitergeleitet, 1 am Relais abgewiesen |
| 12 | a failed upstream produces one socket | 502, 1 Socket, 1 Hit, `usageKnown: false`, kein Retry |
| 13 | every historical digest is unchanged | R36, R37, Fixture, R38-Digest stabil |
| 14 | a substitute artefact cannot manufacture a human approval | Hintertür geschlossen |

---

## 9. Ergebnis

**`READY_FOR_E3_APPROVAL`**

Was freigabereif ist: der Runner, das Gate, der Offline-Live-Pfad, die
vier Limits, der begrenzte Shutdown, das Journal — alles gemessen, 63/63.

Was **eine menschliche Handlung** braucht, bevor ein Live-Lauf möglich ist:

1. Den SHA-256 des neuen R38-Tokens bereitstellen. Er liegt hier nicht vor;
   ich habe ihn nicht erfunden und keinen Ersatz erzeugt.
2. §2 ausführen (`--digest … --authority e3-human`).
3. `--release-status` muss `liveAuthorized: true` zeigen.
4. Erst dann §7 starten.

`RELEASE_TRUST_BASIS` bleibt `null`. Es wurde nicht gesetzt, nicht gelesen
und nicht umgangen. Dieses Dokument erteilt **keine** Freigabe.
