# TK-14 / R31-A5 — Live-Disposal-Qualifikation: Mikrotest, Preflight, Urteilsregel

**Datum:** 20.11.2026
**Basis:** `bc34758c37a65121625133896c203bc5139e451c` + Arbeitskopie `/work/mco-tk12-windows`
**Auftrag:** R31-A5. **Nur Vorbereitung.** Kein Providerrequest, kein Live-Lauf, kein Push, Merge, CI oder Release.
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**.

**Belegregel.** `[QUELLE]` = im Quelltext nachgelesen · `[MESS]` = in diesem Auftrag gemessen · `[RECHNER]` = aus belegten Zahlen berechnet · `[INFERENZ]` = Schlussfolgerung · `[UNBEKANNT]` = nicht belegbar.

---

## 0. Das Ergebnis in drei Sätzen

**Der Mikrotest ist vorregistriert, offline reproduziert und mechanisch abgenommen: 21 Offline-Tests grün, Preflight 10/10 grün, `READY_FOR_E3_A5_RELEASE_REVIEW`, null Providerrequests.** Das Fenster ist **deterministisch** hergestellt: zwei dispatchte Requests beim `close()`, eine Antwort **nach** dem Return, ein Permit, das nie eine Antwort sieht; das Urteil ist `PASS` in drei von drei Läufen.

**Was dieser Auftrag ausdrücklich nicht tut:** einen Live-Lauf starten. Der Live-Pfad ist gebaut, gegen einen lokalen Fake-Provider **rehearsed** (2 Requests, `127.0.0.1` → `127.0.0.1`) und durch Vorbedingungen gesperrt, die ohne neuen, ausdrücklichen E3-Token **keinen** Socket öffnen.

**Die eine Aussage, die auch nach der Freigabe eng bleibt:** der Test belegt die Abrechnung an der Grenze `close()` des Transports — nicht, dass der Host seine Session zur richtigen Zeit disposed. Diese Aussage bleibt beim R31-Canary (A4).

---

## 1. Die Grenzen dieses Auftrags

| Grenze | Stand |
|---|---|
| Providerrequests | **0** — keine Route, kein Schlüssel, kein Socket außerhalb `127.0.0.1` |
| Live-Lauf | **nicht gestartet**; ohne neue E3-Freigabe startet er nicht |
| Schlüssel | nicht gelesen; `MANIFEST_API_KEY` wird nur als **Name** geprüft |
| Historie | R27/R29/R30/R31-Artefakte byte-gleich (Preflight 7 + Test) |
| R31-Plan | eingefroren; Digest `a6f2f9…` als Konstante geprüft, nicht geschrieben |
| Push/Merge/CI/Release | keiner |

---

## 2. Was in diesem Auftrag gemessen wurde — bevor etwas gebaut wurde

### 2.1 Der Host kann das Fenster nicht deterministisch erzeugen

`[MESS]` Prototyp 1: der gepinnte Host `omp/18.22.0` gegen einen Loopback-Mock, `--max-time=3`, Antwort-Body nach 4 s. Ergebnis: `outcome: abandoned, dispatched: true`, `status: null` — **der Host erzeugt genau eine** Abrechnung zum Disposal, aber mit **einem** Request.

`[MESS]` Prototyp 2: derselbe Host, `--tools=bash,task`, ein `task`-Turn mit zwei Subagenten. Ergebnis: **ein** Providerrequest, `peak concurrent sockets 1`, Exit 0 nach 8,9 s. Der Host lässt sich über den Mock **nicht** in zwei parallele Providerrequests steuern.

**Folge, und sie ist eine Entscheidung, keine Bequemlichkeit:** ein Hostlauf würde das Budget von vier Requests mit Rauschen verbrauchen, ohne das Fenster herzustellen. Der Live-Mikrotest spricht deshalb **direkt** mit der gepinnten Route, durch **denselben** Transport, **denselben** Ledger und **dasselbe** Fenster wie der Offline-Lauf. `[INFERENZ]` Ein Hostlauf wäre der teurere, schlechter belegte Weg zum selben Satz.

### 2.2 Der Defekt, den der Test nachweisen muss, ist der S2-1-Defekt

`[QUELLE]` `tk15-benchmark-transport.js:settlePermit`, `:close`, `tk14-egress-budget.mjs:amendMeasurement`. Drei Regressionsfixes aus R31, unverändert benutzt, nicht neu implementiert.

---

## 3. Der Mikrotest

### 3.1 Digest und Referenz

| Ding | Wert |
|---|---|
| **A5-Plan-Digest** | `566fbf5ee38602192218d9b50db614b6ad146cd446e57167a5a73e826b91c9d2` |
| **A5-Implementierungsdigest** | `3960beed9a83ff310ffc749af32db55886758cf9abdfd90d926ac73c638fc6ca` |
| **R31-Referenz (eingefroren)** | `a6f2f9993cf5822c5adfe047f53ddf1973431a725a7629a1a9ce2f87b2283af4` |
| **R31-Implementierung (eingefroren)** | `187cd0b2ca60d01410c76dc7da9b1c83d867f09a69ed0587d8443220b1ab60da` |
| **R30-Referenz (unverändert)** | `398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af` |
| Readiness-Akte | `.runtime/a5/a5-readiness.json` — `d02087e3…5c004d`, Identität `1fd55093…d767ebad` |

`[MESS]` Der Digest hängt am **Code**: `A5_CODE` umfasst Protokoll, Offline-, Live- und Fenstermodul **und** die drei Module, deren Korrektur der Test nachweist (`tk15-benchmark-transport.js`, `tk14-egress-budget.mjs`, `tk14-r25-consumption.mjs`). Eine Änderung an `settlePermit` ist damit ein **anderer** Test. Der Preflight steht bewusst **nicht** darin: er berichtet, er definiert nicht.

`[MESS]` Das Protokoll prüft beim **Import** drei Konstanten: den R31-Plan-Digest, den R31-Implementierungsdigest und den R30-Referenzdigest. Wer den R31 verändert, kann den A5 nicht laden — der Fehler ist `MCO_R31_A5_REFERENCE_DRIFT`, kein stiller Lauf.

### 3.2 Das Budget — vier, und die Reserve ist keine Erlaubnis

```
Requests            = 4   (hart)
  gemessen          = 1   die späte Messung
  unbekannt         = 1   die konservative Klasse
  Reserve           = 2   unbenutzt; ein Lauf, der sie zieht, ist ein anderer Plan
Wiederholung        = never
Arm-Läufe           = 1
```

`[MESS]` `checkBudgetConsistency()` → `ok: true`, `maxRequests: 4`. `providerRequests: 5`, `deliberate: 1` und `repeat: 'once'` werden **verworfen** (Test). `[QUELLE]` Der Ledger erzwingt es zusätzlich: `armLimits: { A5: 2 }` — der dritte `reserve()` endet mit `MCO_R11_EGRESS_ARM_LIMIT_REACHED`, und ein verweigerter Permit schreibt **keinen** Record (Test).

> **Wird das Fenster mit vier Requests nicht beobachtet, lautet das Urteil `INCONCLUSIVE`.** Nicht `PASS`, nicht „Budget erhöhen". Fünf Requests sind ein neuer Plan mit neuem Digest und neuer menschlicher Freigabe.

### 3.3 Der Beleg: ein Journal, keine Erzählung

`[QUELLE]` `scripts/tk14-r31-a5-window.mjs`. Jede Zeile trägt den SHA-256 des Request-Körpers.

| Ereignis | Grenze | Warum dort |
|---|---|---|
| `dispatch` | **vor** `fetchImpl` | ab hier hat der Request die Maschine verlassen; ohne Dispatch ist er `not-dispatched`, kein Loch |
| `headers` | Antwort-Header da | die Route hat geantwortet, der Transport hat die Antwort **nicht** |
| `body` | `response.text()` | **hier** hat der Transport die Antwort — die Grenze, die A5 meint |
| `settle-enter` / `settle-exit` | Ledger-Wrapper | mit `change: lifecycle\|measurement` |
| `close-enter` / `close-return` | der Lauf | das Disposal |

**„In flight" heißt: `dispatch` ohne `body`.** `[MESS]` Die erste Fassung protokollierte `onAttempt` und nannte das „answer"; das ist falsch — `onAttempt` feuert auch für einen vom `close()` gesweepten Attempt. Ein Body, der im Prozess liegt, aber den Transport nie erreicht hat, wäre damit als „beantwortet" gezählt worden. Der Test hat das aufgedeckt (`E4`/`E6` rot bei grünem Fenster); die Instrumentierung sitzt jetzt an der **Body-Übergabe**.

### 3.4 Wie das Fenster entsteht — deterministisch, nicht zufällig

1. Zwei Transport-Aufrufe mit **verschiedenen** Prompts (verschiedene Körper, verschiedene SHA-256).
2. Warten auf das **beobachtbare** Ereignis „zwei `dispatch`" — nie auf eine Dauer.
3. `close()` beginnt. Beide Körper sind auf der Leitung.
4. **Nach** `await close()`: die Antwort des ersten Requests wird freigegeben. Sie muss als Messung nachgetragen werden (`E3`).
5. Der zweite Draht wird verworfen; seine Antwort existiert nie. Sein Permit bleibt ohne Messung (`E7`).

`[MESS]` Der Ablauf ist **kein Rennen**: die Freigabe steht im selben Programmablauf **hinter** dem `await`. Der Test kann das Fenster nicht verfehlen und nicht herbeiführen, ohne dass die Beobachtung stimmt. Drei Läufe hintereinander: identisches Urteil und identische Permit-Klassen.

**Die Zuordnung Permit → Körper** entsteht aus dem Attempt des Transports (Index → `bodySha256`), nicht aus Dateireihenfolge. `[MESS]` Erste Fassung verlor diese Zuordnung; `E3` war deshalb falsch `false`, obwohl die Messung nachgetragen wurde.

### 3.5 Das Fenster offline, gemessen

```
Lauf 1..5   PASS
Permits     0: ok / provider-confirmed / 7200
            1: abandoned / abandoned-after-response / usage absent
Amendments  1 (index 0, hadUsage: false)
Fakten      E1 ✅ E2 ✅ (count 2) E3 ✅ E4 ✅ E5 ✅ E6 ✅ E7 ✅
```

`[MESS]` `node scripts/tk14-r31-a5-offline.mjs` → Exit 0, `verdict: PASS`, `providerRequests: 0`, `requestsToMock: 2`.

### 3.6 Der Live-Pfad — gebaut, gesperrt, rehearsed

`[QUELLE]` `scripts/tk14-r31-a5-live.mjs`.

**Der Draht.** Transport → `127.0.0.1:<port>/v1` (Relais) → `http://100.64.0.10:2100/v1/chat/completions`. Das Relais spricht mit **genau einem** Host (`UPSTREAM_HOST`), folgt **keinem** Redirect, reicht jeden Körper **einmal** weiter und hält **beide** Antwort-Bodies zurück. `release(0)` ist erst möglich, wenn die Antwort des Providers da ist (`relay.has(0)`), sonst `false` — ein zu früher Release würde das Relais messen, nicht den Provider.

**Der Relais zählt selbst.** `relay.seen.length` ist die Gegenprobe zum Ledger: `providerRequests` im Bericht ist die Zahl, die der Provider gesehen hat, nicht die Zahl, die der Ledger behauptet.

**Die Sperre.** `checkLivePreconditions()` verlangt **alles**: `--e3-release <token>` **und** `--i-have-e3-approval`, `MANIFEST_API_KEY`, die gepinnte Runtime (Version **und** SHA-256), ein Studien-Wurzelverzeichnis außerhalb des Repositorys, getrennte Ablagen, ein konsistentes Budget. Fehlt eines: `NOT_READY`, `providerRequests: 0`, **kein Socket**.

`[MESS]` Ohne Freigabe: `runLive({ e3Release: null })` → `NOT_READY`, `providerRequests: 0`. Test `an unapproved live run makes zero provider requests`.

**Der Rehearsal.** `[MESS]` Mit `rehearsal: { upstream: 'http://127.0.0.1:<port>/…', apiKey }` gegen einen lokalen Fake-Provider: `PASS`, **2** Requests beim Fake-Provider, `peakParallel: 2`, Permit 0 `provider-confirmed`, Permit 1 `abandoned-after-response` mit `tokens: null`. Der Seam `allowLoopbackUpstream` akzeptiert **nur** Loopback und **nur** mit explizitem Aufruf; `192.0.2.10` und ein Loopback ohne Seam werden mit `NON_LOOPBACK` verworfen (Test).

### 3.7 Die Ablagen

| Pfad | Inhalt | Regel |
|---|---|---|
| `<root>/ledger` | `policy.json`, `permits/`, `refusals/`, `probes/` | ein Policy-Schreiben; ein zweiter Lauf mit anderer Policy endet `LEDGER_MISMATCH` |
| `<root>/checkpoints` | reserviert für den Lauf | getrennt vom Ledger |
| `<root>/results` | `offline-report.json`, `live-report.json` | getrennt vom Ledger |
| `<root>/workspaces` | reserviert | getrennt von allen dreien |

`[MESS]` `checkPathSeparation()` → `ok: true` für ein Wurzelverzeichnis außerhalb des Repositorys; `false` für ein Wurzelverzeichnis **im** Repository und für `results` **im** Ledger (beides im Preflight geprüft).

---

## 4. Die Urteilsregel — vor der Ausführung definiert

`[QUELLE]` `A5_VERDICT_RULE`, `evaluateA5()`. Die Regel ist **eine** Funktion; der Offline- und der Live-Lauf rufen dieselbe auf. Sie ist **rein**: kein Socket, keine Datei.

| Fakt | Pflicht | Beobachtung |
|---|---|---|
| **E1** in-flight at disposal | ja | `dispatch` ohne `body` zum Disposal-Zeitpunkt |
| **E2** parallel window | ja | **zwei** solcher Requests zum selben Zeitpunkt |
| **E3** late answer measured | ja | `settle-enter` **nach** `close-return` für einen dispatchen Request, dessen Permit eine dialektkonforme Usage trägt |
| **E4** unique attribution | ja | Dispatch-Menge = Attempt-Menge = Permit-Menge, Indizes distinct, kein Permit `reserved` nach dem Lesen |
| **E5** no double billing | ja | `reportedTotalTokens === inputTokens + outputTokens` je Permit; keine Amendment eines Permits, das schon eine Usage trug |
| **E6** no silent retry | ja | Retry/Modell-Fallback deklariert aus; **kein** Körper zweimal dispatcht |
| **E7** conservative unknown usage | ja | Permit ohne Messung: `usage` **fehlt**, R25-Klasse, kein Token-Wert; `unconfirmedTokens: null` |
| **E8** ledger write-once | nein | höchstens ein Lifecycle-`settle-exit` je Index |

```
FAIL          ein Pflichtfakt E4–E7 ist verletzt — unabhängig vom Fenster
PASS          E1, E2, E3 beobachtet UND E4–E7 halten
INCONCLUSIVE  kein Defekt, aber E1, E2 oder E3 fehlt
NOT_READY     der Lauf kam nicht zustande; er wird nicht wiederholt
```

> **Eine zufällig erfolgreiche Session ohne beobachtetes In-flight-Disposal ist kein PASS.**
> `[MESS]` Gepinnt in beide Richtungen: `cleanSessionWithoutWindow()` → `INCONCLUSIVE`, `windowObserved: false`, `accounting: true`; ein fehlender Zeitstempel (`disposal.at: null`) ist **keine** Beobachtung (`E1: false`); eine doppelte Usage und eine falsche Dialekt-Summe sind `FAIL`; ein zweiter Dispatch desselben Körpers, ein aktiver Retry und ein geschätzter Token-Wert sind `FAIL`.

---

## 5. Der Preflight

`[MESS]` `node scripts/tk14-r31-a5-preflight.mjs` → **10 Prüfungen, 10 ✅**, `verdict: READY_FOR_E3_A5_RELEASE_REVIEW`, `providerRequests: 0`, `releaseTrustBasis: null`.

| # | Prüfung |
|---:|---|
| 1 | die eingefrorene R31-Referenz ist unverändert (Plan **und** Implementierung) |
| 2 | der A5-Digest ist reproduzierbar und bindet den Code |
| 3 | das Budget ist vier und nicht erweiterbar |
| 4 | jeder Request hat **vor** dem Lauf eine Rolle |
| 5 | der Live-Lauf verweigert ohne Freigabe **und** ohne Schlüssel |
| 6 | Ledger, Checkpoints, Ergebnisse, Workspaces sind getrennt |
| 7 | die historischen R27/R30/R31-Artefakte tragen ihre Digests |
| 8 | der eingefrorene Canary-Plan besteht seinen eigenen Preflight weiter |
| 9 | eine saubere Session ohne Fenster ist **nie** ein PASS |
| 10 | die Offline-Reproduktion beobachtet das Fenster |

`[MESS]` Die Readiness-Akte ist **schreibgeschützt**: `flag: 'wx'`, ein zweiter Lauf vergleicht die **Identität** (Verdict, Plan, benannte Prüfungen, Ergebnisse, Historie) — identisch → `MCO_R31_A5_READINESS_IDENTICAL`; abweichend → `MCO_R31_A5_READINESS_EXISTS`, Exit 3, **nicht** geschrieben. Geschrieben: `.runtime/a5/a5-readiness.json`, `d02087e3…5c004d`; der zweite Lauf meldet `IDENTICAL`.

`[MESS]` `--skip-offline` macht den Preflight **rot** (`BLOCKED`, Prüfung 10): ein Preflight ohne die Sonde behauptet nichts.

---

## 6. Die Offline-Regressionen

`[MESS]` `node --test test/tk14-r31-a5.test.mjs` → **21 Tests, 21 grün**.

Referenz und Bindung · Digest-Reproduzierbarkeit · Budget und Unerweiterbarkeit · Pfadtrennung · **das Fenster als PASS** · **Determinismus über drei Läufe** · saubere Session ohne Fenster ist kein PASS · fehlender Zeitstempel ist keine Beobachtung · doppelte Abrechnung ist FAIL · Retry und geschätzte Usage sind FAIL · Evidenz je Pflichtfakt · Verweigerung ohne Freigabe/Schlüssel/im Repository · ungeprüfter Lauf mit 0 Requests · Arm und Arm-Budget · withholdender Mock · Preflight grün · Readiness schreibgeschützt · Preflight rot ohne Sonde · Historie unverändert · **Relais-Pin** · **Live-Rehearsal end to end**.

---

## 7. Was ein späterer Live-Lauf tun wird — und was er kostet

```sh
# 1. Preflight (schreibt nur unter <out>, 0 Providerrequests)
node scripts/tk14-r31-a5-preflight.mjs --output /work/mco-R31-A5/readiness --markdown

# 2. Offline-Sonde (Loopback, 0 Providerrequests)
node scripts/tk14-r31-a5-offline.mjs

# 3. Regression
node --test test/tk14-r31-a5.test.mjs

# 4. LIVE — nur mit neuer, ausdrücklicher E3-Freigabe
MANIFEST_API_KEY=<aus der Umgebung> \
node scripts/tk14-r31-a5-live.mjs \
  --root /work/mco-R31-A5/study \
  --e3-release <token> \
  --i-have-e3-approval \
  --json
```

| Ding | Wert |
|---|---|
| Providerrequests | **2** (Budget 4, Reserve 2 unbenutzt) |
| Route | `http://100.64.0.10:2100/v1/chat/completions`, kein Fallback, kein Redirect |
| Modell / Runtime | `manifest/minimax/MiniMax-M3-subscription` · `omp/18.22.0` (`3987213b…d87569d7`) |
| Temperatur | nicht gesetzt |
| Dauer | durch die Antwortzeit des Providers bestimmt; Wartegrenze 180 s je Release, kein Retry |
| Ablage | `<root>/{ledger,checkpoints,results,workspaces}`, außerhalb des Repositorys |
| Ergebnis | `<root>/results/live-report.json` mit Journal, Permits, Urteil |

**Was ein Abbruch bedeutet.** Ein `NOT_READY` (fehlende Vorbedingung), ein `INCONCLUSIVE` (Fenster nicht beobachtet) und ein `FAIL` (Abrechnungsdefekt) sind **Ergebnisse**, keine Einladung zum zweiten Versuch. Der Ledger trägt den Verbrauch; ein zweiter Lauf auf demselben Verzeichnis endet `MCO_R31_A5_LEDGER_ALREADY_SPENT`.

---

## 8. Die offene Frage — und warum sie offen bleibt

> **Der Mikrotest belegt die Abrechnung an der Grenze `close()`. Er belegt nicht, dass der Host disposed.**
>
> `[MESS]` Der Host erzeugt über einen Mock **einen** Request pro Turn; zwei parallele Providerrequests waren nicht herstellbar. Ein Live-Lauf dieses Tests beantwortet deshalb: *überlebt ein Request, der beim `close()` des Transports auf der Leitung steht, mit korrekter, einmaliger und konservativer Abrechnung?*
>
> Er beantwortet **nicht**: *disposed der Host in dem Moment, in dem es zählt?* Das ist A4/A5 des Canary, und es braucht den Canary-Lauf — nicht diesen Mikrotest.
>
> `[INFERENZ]` Wer den A5-Mikrotest als A5-Deliverable des Canary liest, liest zu viel. Er ist die **Vorbedingung**, die den Canary-Lauf entlastet: wenn der Mikrotest `FAIL` zeigt, ist ein 64-Request-Canary nicht zu rechtfertigen.

### 8.1 Der Rehearsal ist kein Live-Beleg

`[QUELLE]` `rehearsal` ist ein expliziter Parameter, nur Loopback, nur mit `allowLoopbackUpstream`. Ein Rehearsal-Bericht trägt `source: 'rehearsal'` und `approvalSha256: null` — er ist damit **maschinell** von einem Live-Bericht unterscheidbar, nicht nur durch den Ort seiner Datei. `[MESS]` Eine erste Fassung setzte `source: 'live'` für beide; der Bericht eines Rehearsals wäre damit als Live-Beleg zitierbar gewesen. Das ist korrigiert, nicht dokumentiert. **Ein Rehearsal-Bericht ist kein Live-Beleg**, und er ist auch keine Vorbedingung: `NOT_READY` und `INCONCLUSIVE` werden von beiden Quellen gleich geurteilt.

---

## 9. Preis der Vorbereitung — was geändert wurde

| Datei | Art | Warum |
|---|---|---|
| `scripts/tk14-r31-a5-protocol.mjs` | neu | Plan, Digest, Budget, Rollen, Fakten, **die eine** Urteilsregel |
| `scripts/tk14-r31-a5-window.mjs` | neu | das Fenster: Journal, Ledger-/fetch-Instrumentierung, Mock |
| `scripts/tk14-r31-a5-offline.mjs` | neu | die deterministische Reproduktion (0 Providerrequests) |
| `scripts/tk14-r31-a5-live.mjs` | neu | Relais, Vorbedingungen, Live-Lauf (gesperrt) |
| `scripts/tk14-r31-a5-preflight.mjs` | neu | Preflight, Schreibschutz, Historie, Negativkontrolle |
| `test/tk14-r31-a5.test.mjs` | neu | 21 Offline-Regressionen |
| `docs/development/tk14-r31-a5-live-disposal.md` | neu | dieser Bericht |

**Nicht geändert:** `packages/mco-adapter-omp/src/tk15-benchmark-transport.js`, `scripts/tk14-egress-budget.mjs`, `scripts/tk14-r25-consumption.mjs` (nur **benutzt**), `scripts/tk14-r31-protocol.mjs`, `scripts/tk14-r31-preflight.mjs`, `scripts/tk14-r31-disposal-probe.mjs`, `test/tk14-r31-canary.test.mjs`, `docs/development/tk14-r31-live-canary-plan.md`, alle R27/R29/R30-Artefakte, `RELEASE_TRUST_BASIS`.

`[MESS]` Die Arbeitskopie trägt diese Dateien als **untracked**; der Auftrag hat nichts committet, gepusht oder gemergt.

---

## 10. Der Preflight als Anhang

```
node scripts/tk14-r31-a5-preflight.mjs --markdown

# TK-14 / R31-A5 — Preflight der Live-Disposal-Qualifikation
**Urteil:** READY_FOR_E3_A5_RELEASE_REVIEW · **Providerrequests:** 0
**A5-Digest:** 566fbf5ee38602192218d9b50db614b6ad146cd446e57167a5a73e826b91c9d2
**Implementierung:** 3960beed9a83ff310ffc749af32db55886758cf9abdfd90d926ac73c638fc6ca
**Freigabegrenze:** RELEASE_TRUST_BASIS = null
 1 ✅ the-frozen-r31-reference-is-unchanged
 2 ✅ the-a5-digest-is-reproducible-and-binds-the-code
 3 ✅ the-budget-is-four-requests-and-not-extensible
 4 ✅ every-request-has-a-role-before-the-run
 5 ✅ the-live-run-refuses-without-a-release-and-a-key
 6 ✅ ledger-checkpoints-and-results-are-separated
 7 ✅ the-historical-r27-r30-r31-artefacts-are-unchanged
 8 ✅ the-frozen-canary-plan-still-passes-its-own-preflight
 9 ✅ a-clean-session-without-a-window-is-never-a-pass
10 ✅ the-offline-reproduction-observes-the-window
```

**Der eine Satz für die E3-Review.** Der Mikrotest ist bereit; er kostet zwei Providerrequests, und er startet nicht ohne einen neuen, ausdrücklichen Token. `RELEASE_TRUST_BASIS = null` — unverändert.
