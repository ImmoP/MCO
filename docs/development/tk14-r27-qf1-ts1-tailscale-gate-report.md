# TK-14 / R27-QF1-TS1 — Die Korrektur des Tailscale-Gates

**Datum:** 19.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Vorgänger:** `docs/development/tk14-r27-qf1-readiness-report.md` ·
`docs/development/tk14-r26-quality-audit-report.md`

**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — unverändert. In diesem
Auftrag wurde **kein** Provideraufruf gemacht, kein Live-Smoke gestartet,
kein Neustart, kein Push, kein Merge, keine GitHub Actions, kein Release.
Die **historischen Rohdaten**, das **ursprüngliche Qualitätsurteil** und
die **Stop-Entscheidung** des R27-Smoke-Laufs sind **unverändert**; der Lauf
`/work/mco-R27-results/smoke.json` wurde **nur gelesen**.

---

## 1. Das Ergebnis in einem Satz

**Das Tailscale-Gate verweigerte den VPS `100.64.0.10`, weil es den
*Aktivitätsindikator* `peer.Active` mit einer *Sicherheitsverifikation*
verwechselte — `Active` meldet Verkehr der letzten zwei Minuten, nicht
Erreichbarkeit; nach der Korrektur wird ein nachweislich antwortender,
eindeutig identifizierter Peer zugelassen, während jede unklare Identität,
jede fehlerhafte Statusantwort, jeder fehlgeschlagene Ping und jeder
nicht freigegebene Endpoint fail-closed bleiben.**

---

## 2. Die Fehleranalyse

### 2.1 Der Befund

Der neue R27-QF1-Smoke wurde **nicht** gestartet. Vor dem Start meldete
das Gate des Pilots (`scripts/real-model-pilot.mjs:1043`, vor der
Korrektur):

```js
if (peer?.Online !== true || peer?.Active !== true) {
  return {
    ok: false,
    code: PILOT_CODES.TAILSCALE_UNVERIFIED,
    detail: { endpoint, reason: 'the peer is not active', … },
  };
}
```

Der VPS `100.64.0.10` (`node-alpha`) meldete:

| Feld | Wert | Bedeutung |
|---|---|---|
| `Online` | `true` | mit der Controlplane verbunden — **lebendig** |
| `Active` | `false` | in den letzten zwei Minuten **kein** Verkehr an diesen Peer |
| `Relay` | `fra` | DERP-Relay Region Frankfurt |
| `CurAddr` | `198.51.100.112:41641` | direkte UDP-Verbindung |
| `BackendState` | `Running` | der lokale Knoten ist verbunden |
| `DNSName` | `node-alpha.example-tailnet.ts.net.` | derselbe MagicDNS-Suffix wie lokal |
| `tailscale ping` | `pong from node-alpha (100.64.0.10) via … in 21ms` | **antwortet** |

Alle übrigen Fakten der Verifikation waren erfüllt — nur `Active` fehlte.

### 2.2 Die Ursache: zwei Felder, zwei Bedeutungen

Tailscale trennt im Statusdokument zwei **unabhängige** Flags. Upstream
(`ipnstate.PeerStatus`, Tailscale `v1.104.4`) sind sie so beschrieben:

| Feld | Upstream-Bedeutung | Quelle |
|---|---|---|
| `Online` | *„whether node is connected to the control plane"* | `PeerStatus.Online` |
| `Active` | *„whether the node was recently active. The definition is **somewhat undefined** but has historically and currently means that there was **some packet sent to this peer in the past two minutes**. That definition is subject to change."* | `PeerStatus.Active` |

`Active` ist damit eine **Verkehrsfrische-Heuristik** — ein Ereignis in der
vergangenen Vergangenheit, **kein Zustand** und **erst recht keine
Sicherheitsverifikation**. Das Gate stützte sich auf sie, als wäre sie
eines.

**Der Beleg am lokalen Knoten selbst.** Der eigene Knoten meldet
dauerhaft `Online: true, Active: false`, obwohl er im selben Tailnet
arbeitet und Gateway-Anfragen stellt: die Heuristik ist kein Zustand, den
ein Gate auf ein Erreignis stützen kann.

**Der Beleg am Fehlverhalten der Heuristik.** `Active` wechselt mit dem
Verkehr. Ein Peer, der eben geantwortet hat, kann im nächsten Statusabruf
`Active: false` melden — ohne dass sich an der Erreichbarkeit **etwas**
geändert hätte. Das Gate war damit **nicht nur falsch, sondern auch
flaky**: es hing an einem Feld, dessen Wert vom Zufall des Netzverkehrs
abhing.

### 2.3 Warum die Verwechslung **fail-closed** war — und trotzdem falsch

Das alte Gate war **strenger** als nötig, nicht lockerer: es verweigerte
*mehr*. Das ist die gefährliche Richtung: die Verweigerung wurde als
*„Sicherheit"* gelesen, obwohl sie eine **Fehlbedienung** war. Der
tatsächliche Sicherheitsnachweis des Gate ist die **Kette**:

```
Allowlist  →  Tailnet-Zugehörigkeit  →  eindeutige Identität
           →  Kontrollzustand  →  frischer, zugeordneter Ping
```

`Active` stand in dieser Kette **an keiner** Stelle — es war weder ein
Nachweis der Erreichbarkeit noch einer der Identität noch einer der
Route.

---

## 3. Die Korrektur

Geändert wurde **eine** sicherheitsrelevante Datei: `scripts/real-model-pilot.mjs`.

### 3.1 Die geänderte Bedingung

| | vorher | nachher |
|---|---|---|
| **Lebendigkeit** | `Online !== true \|\| Active !== true` | `Online !== true` |
| **Aktivitätsindikator** | **Gate** | **Beobachtung** im Nachweis (`detail.peer.active`) |
| **Identität** | Adresse allein (`find` — der **erste** Treffer) | **genau ein** Träger der Adresse, mit **stabiler Identität** (Node-Key / Stable-ID / Node-ID) |
| **Ping** | `pong from` irgendwo | Ping **frisch** (Exit-Code 0) **und** dem erwarteten Peer **zugeordnet** (Hostname oder Adresse) |
| **Allowlist** | unverändert | unverändert |
| **Tailnet** | MagicDNS-Suffix, unverändert | unverändert |
| **Kontrollzustand** | `BackendState === 'Running'`, unverändert | unverändert |

### 3.2 Die neuen Helfer

| Funktion | Zweck |
|---|---|
| `peerIdentityOf(peer)` | die **stabile Identität** des Peers: Node-Key (primär), Stable-ID, Node-ID — sonst `null` |
| `pingAttributionOf(ping, ip, peer, identity)` | die **Zuordnung** der Ping-Antwort zum erwarteten Peer, sonst `null` |

Beide sind **exportiert** und **eigenständig testbar**.

### 3.3 Die Reihenfolge der Prüfungen

Die Identität wird **vor** dem Ping geprüft: das Gate fragt das Netzwerk
**nie** nach einem Knoten, den es nicht benennen kann.

```
1. Allowlist          →  PILOT_ENDPOINT_HTTP_NOT_ALLOWED
2. Status lesbar      →  PILOT_TAILSCALE_UNVERIFIED
3. Status ein Dokument→  PILOT_TAILSCALE_UNVERIFIED
4. genau ein Träger   →  PILOT_TAILSCALE_UNVERIFIED  (Mehrdeutigkeit)
5. Tailnet-Suffix     →  PILOT_TAILSCALE_UNVERIFIED
6. BackendState       →  PILOT_TAILSCALE_UNVERIFIED
7. stabile Identität  →  PILOT_TAILSCALE_UNVERIFIED
8. Online             →  PILOT_TAILSCALE_UNVERIFIED
9. frischer Ping      →  PILOT_TAILSCALE_UNVERIFIED
```

---

## 4. Was **unverändert** bleibt

| Gegenstand | Nachweis |
|---|---|
| **Allowlist** | genau **eine** Adresse, `http://100.64.0.10:2100/v1`, Peer `100.64.0.10` — `HTTP_ENDPOINT_EXCEPTIONS` unverändert |
| **R27-Läufer** | `checkTailscaleRoute({ endpoint, probe: tailscaleProbe() })` — Aufruf und Verdikt-Code unverändert (`scripts/tk14-r27-runner.mjs:390`) |
| **Stop-Regeln** | S1–S6, dieselben sechs Codes (`scripts/tk14-r27-protocol.mjs`) |
| **Requestlimits** | 20 je Arm, 120 gesamt (`scripts/tk14-r27-budget.mjs`) |
| **Isolation** | Workspaces außerhalb des Repositorys, Zustand daneben (`validateStudyPaths`) |
| **QF1-Qualitätsprüfer** | SHA-256 `94ee3da419da8a8f5784f9e2e5c216e71769f0a8685a6cb2d2dcaf5c3866c489` — **unverändert** |
| **Historischer Lauf** | `unsolved` / `MCO_R27_PILOT_QUALITY_FAILED` — **unverändert** |
| **Archiv des R26** | 19/19 unverändert |

---

## 5. Die Regressionstests

`test/tk14-r27-qf1-ts1-tailscale-gate.test.mjs` — **24 Tests, 24 PASS**.

| Test | Art | Was er beweist |
|---|---|---|
| `A: the peer is admitted when it is online but not active` | **positiv** | `Online: true, Active: false` → **zugelassen** |
| `A: the peer is admitted when it is online and active` | positiv | `Active: true` → **genauso** zugelassen |
| `A: the peer carries its identity and the attribution of the ping` | positiv | Identität und Ping-Zuordnung werden **benannt** |
| `B: the activity indicator does not change the verdict` | positiv | beide Aktivitätszustände → **identisches** Urteil |
| `B: the helper reads the activity indicator as an observation` | positiv | `peerIdentityOf` liest die Identität, nicht die Aktivität |
| `C: the allowlist still names exactly one endpoint` | positiv | die Allowlist ist **exakt** |
| `C: an endpoint off the allowlist never reaches the probe` | **negativ** | kein Probe-Aufruf für einen fremden Endpoint |
| `D: an offline peer is refused` | **negativ** | `Online: false` → abgelehnt |
| `D: an unknown peer is refused` | **negativ** | Peer nicht im Tailnet → abgelehnt |
| `D: a peer without a stable identity is refused` | **negativ** | keine Node-Key/ID → abgelehnt |
| `D: two nodes with the same address are refused` | **negativ** | mehrdeutige Adresse → abgelehnt |
| `E: a peer which does not answer the ping is refused` | **negativ** | kein `pong` → abgelehnt |
| `E: a failed ping exit code is refused` | **negativ** | Exit-Code ≠ 0 → abgelehnt |
| `E: a pong of another node is refused` | **negativ** | `pong from laptop-b` → abgelehnt |
| `E: the attribution helper refuses a pong of another node` | **negativ** | der Helfer selbst lehnt ab |
| `F: a peer of a foreign tailnet is refused` | **negativ** | fremder MagicDNS-Suffix → abgelehnt |
| `F: a disconnected local node is refused` | **negativ** | `BackendState: Stopped` → abgelehnt |
| `F: an unreadable status is refused` | **negativ** | kein JSON → abgelehnt |
| `F: a status which cannot be read is refused` | **negativ** | Exit-Code ≠ 0 → abgelehnt |
| `G: a peer over a DERP relay is admitted` | **positiv** | `via DERP(fra)` → **zugelassen** |
| `the identity is checked before the ping` | **negativ** | kein Ping für einen Knoten ohne Identität |
| `the readiness proof records the correction and preserves the history` | positiv | der Nachweis ist grün, die Historie bleibt |
| `the readiness proof asserts the stop rules and the request limits` | positiv | S1–S6 und 20/120 |
| `the readiness proof names the runner as a user of the corrected gate` | positiv | der Läufer ist unverändert und verdaut |

Ergänzend in `packages/mco-adapter-omp/test/tk14-live-pilot-gate.test.mjs`:

| Test | Art | Was er beweist |
|---|---|---|
| `POSITIV: a peer which is online but not active answers over Tailscale` | **positiv** | derselbe Fall im **kanonischen** Gate-Test |

---

## 6. Die Nachweisführung

`scripts/tk14-r27-qf1-ts1-readiness.mjs` ist ein **offline** Gate: es liest
den Originallauf **nur**, prüft das Gate **mit Stubs** und schreibt **ein
neues** Artefakt. Es macht **keinen** Provideraufruf, keinen Live-Smoke,
keinen Neustart, keinen Push, keinen Merge, keine GitHub Actions, kein
Release.

```bash
node scripts/tk14-r27-qf1-ts1-readiness.mjs --output artifacts/tk14-r27/qf1-ts1-readiness.json
```

Dreizehn Prüfungen, alle grün:

| # | Prüfung | Ergebnis |
|---|---|---|
| 1 | `qf1-checker-is-unchanged` | ✅ |
| 2 | `historical-verdict-is-preserved` | ✅ |
| 3 | `historical-archive-is-unchanged` | ✅ (19/19) |
| 4 | `activity-indicator-is-not-a-gate` | ✅ |
| 5 | `activity-indicator-does-not-change-the-verdict` | ✅ |
| 6 | `allowlist-is-exact` | ✅ |
| 7 | `identity-is-binding` | ✅ |
| 8 | `ping-must-be-fresh-and-attributed` | ✅ |
| 9 | `tailnet-and-control-state-are-binding` | ✅ |
| 10 | `derp-is-admissible` | ✅ |
| 11 | `r27-runner-uses-the-corrected-verification` | ✅ |
| 12 | `stop-rules-and-limits-are-unchanged` | ✅ |
| 13 | `the-pilot-no-longer-gates-on-the-activity-indicator` | ✅ |

### 6.1 Die Digests der geänderten sicherheitsrelevanten Dateien

| Datei | Art | SHA-256 |
|---|---|---|
| `scripts/real-model-pilot.mjs` | **Gate** | `08afa7c467dd400426698f992616b817ab55117d64625547a7fc0029c314f5e6` |
| `packages/mco-adapter-omp/test/tk14-live-pilot-gate.test.mjs` | Test | `5b0de2681b569fa140f3045e571e00ad9949f2ebc5abe9df3bb786bdd95971fe` |
| `test/tk14-r27-qf1-ts1-tailscale-gate.test.mjs` | Test | `4e92630705771bcfbb906d8ff5d11eaff667a6289fee2c2b78742b57592f6f2c` |
| `scripts/tk14-r27-qf1-ts1-readiness.mjs` | Nachweis | `ceff3d23460e5aacbdd5a43778266b4eec29f4800850567c935ec32e499ed3b6` |

### 6.2 Die Digests der **unveränderten** Dateien

| Datei | SHA-256 |
|---|---|
| `scripts/tk14-r27-task-checkers.mjs` (QF1-Checker) | `94ee3da419da8a8f5784f9e2e5c216e71769f0a8685a6cb2d2dcaf5c3866c489` |
| `scripts/tk14-r27-runner.mjs` | `2398b5c5aba05a9ee991ca169d2a864289ce3aba2ca912c4156eda3d72ef2806` |
| `scripts/tk14-r27-protocol.mjs` | `f8d243b9b96c444ab7e6e7a4dc131b3705adc0ee048037293afaae81137b870b` |
| `scripts/tk14-r27-budget.mjs` | `dafb07755c9c8971082f00d33c4a06ed58bf114d192997b077f2d657798bb454` |
| `scripts/tk14-r27-qf1-readiness.mjs` | `5a5ca7a280e1ea9dd2d0ac8022330f174caa06547a07f278d33423b99d90b185` |

---

## 7. Die Bindung an den R27-Läufer

Der R27-Läufer ruft die korrigierte Verifikation **unverändert** auf
(`scripts/tk14-r27-runner.mjs:390`):
```js
const tailscale = await checkTailscaleRoute({ endpoint, probe: tailscaleProbe() });
if (tailscale.ok !== true) {
  return { ok: false, code: R27_RUN_CODES.TAILSCALE_UNVERIFIED, … };
}
```

| Gate | Regel | Unverändert |
|---|---|---|
| 1 | **Freigabe** | ✅ `MCO_R27_RUN_APPROVAL_MISSING` |
| 2 | **Vorbedingungen** V1–V3 | ✅ `MCO_R27_RUN_READINESS_FAILED` |
| 3 | **Budget** | ✅ `MCO_R27_RUN_BUDGET_INCONSISTENT` |
| 4 | **Host** (Version **und** Digest) | ✅ `MCO_R27_RUN_OMP_NOT_QUALIFIED` |
| 5 | **Route** — Allowlist, Tailnet-Weg, Schlüssel | ✅ `…_ENDPOINT_NOT_ALLOWED` / `…_TAILSCALE_UNVERIFIED` / `…_API_KEY_MISSING` |
| 6 | **Pfade** | ✅ `…_WORKSPACE_INSIDE_REPOSITORY` / `…_STATE_INSIDE_WORKSPACE` |
| 7 | **Ledger** | ✅ `MCO_R27_RUN_LEDGER_ALREADY_SPENT` |

Die **Reihenfolge** der Gates ist unverändert: die Tailnet-Verifikation
läuft **vor** dem ersten Request, und die Allowlist-Prüfung läuft **vor**
der Tailscale-Sonde.

### 7.1 Budget und Isolation

| Größe | Wert | Quelle |
|---|---|---|
| Requests je Arm | **20** | `R27_REQUESTS_PER_ARM` |
| Slots | **3** | `R27_SLOTS` |
| Arme | **6** | `R27_ARMS` |
| Gesamtlimit | **120** | `R27_MAX_REQUESTS` |
| Overhead | **0** | `R27_OVERHEAD_REQUESTS` |
| Workspaces | **außerhalb** des Repositorys | `validateStudyPaths` |
| Zustand, Ledger, Ergebnis | **daneben**, nicht im Workspace | `validateStudyPaths` |

**Unverändert.** Die Korrektur berührt **keine** dieser Vorgaben: sie
ändert **eine Bedingung innerhalb** des Tailscale-Gates.

---

## 8. Die Gegenprobe am echten Host

Die korrigierte Verifikation wurde gegen die **echte** lokale Tailscale-Sonde
geprüft — **ohne** Provideraufruf:

| Szenario | Ergebnis |
|---|---|
| Echter Status, echter Ping | `ok: true`, `pong from node-alpha (100.64.0.10) via 198.51.100.112:41641 in 21ms`, Zuordnung `host-name:nodeKey` |
| Echter Status mit `Active: false`, **echter** Ping | `ok: true` — der gemeldete Fehlerfall ist behoben |
| Echter Status, Peer offline | `PILOT_TAILSCALE_UNVERIFIED` — *the peer is offline* |
| Echter Status, fremder Tailnet | `PILOT_TAILSCALE_UNVERIFIED` — *the peer does not belong to this tailnet* |
| Echter Status, `BackendState: Stopped` | `PILOT_TAILSCALE_UNVERIFIED` — *the local node is not connected to its control plane* |
| Zwei Knoten mit derselben Adresse | `PILOT_TAILSCALE_UNVERIFIED` — *the peer address is carried by more than one node* |
| Peer ohne stabile Identität | `PILOT_TAILSCALE_UNVERIFIED` — *the peer carries no stable identity* |
| Endpoint außerhalb der Allowlist | `PILOT_ENDPOINT_HTTP_NOT_ALLOWED` |

---

## 9. Die Freigabegrenze

QF1-TS1 liefert den **Readiness-Nachweis für einen möglichen R27-Folgeversuch**
— **keinen** Versuch selbst. Unverändert gilt:

* `RELEASE_TRUST_BASIS = null`.
* Kein Provideraufruf, kein Live-Smoke, kein automatischer Neustart, kein
  Push, kein Merge, keine GitHub Actions, kein Release.
* Ein erneuter Lauf braucht eine **neue menschliche E3-Freigabe**; dieser
  Nachweis ersetzt sie **nicht**.
* Die **historische** Stop-Entscheidung `MCO_R27_PILOT_QUALITY_FAILED` bleibt
  bestehen. Sie beschreibt das Urteil des **damaligen** Prüfers gegen die
  **damalige** Antwort — und wird **nicht** rückwirkend umgeschrieben.
* Die **historischen Artefakte** wurden **nicht** gelöscht oder verändert.
