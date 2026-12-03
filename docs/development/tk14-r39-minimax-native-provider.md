# TK-14/R39 — der Live-Test von MCO-V1 über den nativen OMP-MiniMax-Provider

**Version:** `R39-v1`
**Stand:** 21.11.2026
**Status:** `READY_FOR_E3_APPROVAL`
**E3-Freigabe:** **NEIN** — kein Pin adoptiert (`authority: "unset"`)
**Pin adoptiert:** **nein** · **Providerrequests durch diese Arbeit:** `0`
**`RELEASE_TRUST_BASIS`:** `null` (unverändert)
**Historische Release-Marker (R37/R38):** unverändert
**Implementierungs-Digest:** `d11b8a712530b479cca280aa0e711ca9b2b1a66960125d132aedb70ba520c169`
**Teststand:** 17/17 (Runner) · 15/15 (Guard) · 9/9 (Release) · 18/18 (R38-Lifecycle, unverändert) — 0 Providerrequests
**Bezug:** `docs/development/tk14-minimax-native-provider-analysis.md` (Nachtrag §10),
`docs/development/tk14-r38-v2-release.md`, OMP `omp/18.22.0`

---

## 0. Der Befund in vier Sätzen

1. Der native `minimax`-Provider kann MCO-V1 mit **unverändertem** Adapter
   tragen — Kompression, Referenz und Restore funktionieren über den
   Anthropic-Draht genauso wie über den Manifest-Router.
2. Das strukturierte Tool-Calling ist **provider-nativ** (Anthropic-`tool_use`),
   **nicht** das owned `<minimax:tool_call>`-Dialect; der Adapter braucht dafür
   keine Änderung.
3. Der Restore funktioniert über den nativen Wire **byte-identisch**
   (2026 Byte, `Buffer.equals` gegen die Fixture geprüft).
4. Die „maximal vier echten Providerrequests"-Garantie entsteht **nur**, weil
   der **Guard** den Socket besitzt — OMPs eigener Transport wiederholt von
   sich aus (gemessen: 11 Upstream-Requests auf einen 429).

---

## 1. Was implementiert ist

| Datei | Kernvertrag |
|---|---|
| `scripts/tk14-r39-guard-relay.mjs` | Der einzige Ort, der einen echten Upstream-Socket öffnet: er nimmt den Anthropic-Request entgegen, nimmt das Permit **vor** dem Socket (Obergrenze 4), ersetzt `authorization` **und** `x-api-key`, teed den SSE-Strom und persistiert Status, Usage und Journal. **Nach dem ersten Providerfehler** weist er jeden weiteren Request **vor** dem Socket mit `MCO_R39_UPSTREAM_ERROR` ab. |
| `scripts/tk14-r39-release.mjs` | Die Release-Bindung: Schema `mco-r39-release-pin/v1`, Autoritäten (`e3-human` erlaubt live, `test-authority` nur offline), Digestbindung, eigener Verbrauchsmarker, eigener Ledger. |
| `scripts/tk14-r39-adopt-release.mjs` | Die Adoption **durch einen Menschen**: sie nimmt ausschließlich den **Digest** (64 Hex-Zeichen) — der SHA-256 des `MINIMAX_API_KEY`-Werts, getrimmt —, nie den Rohwert, und schreibt das Artefakt `artifacts/tk14-r39/release-pin.json`. |
| `fixtures/tk14-r39-live-extension.ts` | Die Erweiterungs-Fixture: sie ruft `installLocalBeta` **unverändert** auf und registriert **keinen** Provider — die Modellseite ist Sache des Hosts. |
| `scripts/tk14-r39-minimax-live.mjs` | Der Live-Runner: er fährt zwei Arme, legt das Journal an, isoliert das Kind, wendet das Budget an, wertet die Usage-Klassifikation aus und **vergleicht** das Werkzeugergebnis (aus dem Session-Journal) mit der Fixture — über die Produktfunktion `compareToolResultBytes()`, **benannt** (§3). Ein **Providerfehler** in einem Arm **beendet** den Lauf — der nächste Arm startet **nicht**. |
| `test/tk14-r39-minimax-live.test.mjs` | Die Offline-Testsuite des Runners (nur Loopback, 0 Providerrequests): **17 Nachweise**, davon **14 hostabhängig** (sie starten den gepinnten `omp/18.22.0`; 3 laufen ohne Host) — gemessen: 17/17 pass, 0 fail, 0 skipped (§5.1). |
| `scripts/tk14-r38-fixture.mjs` | Die Fixture-Quelle, **unverändert** benutzt: 2026 Byte, die beiden Ausreißer `svc-003`/`svc-017` im Ausschnitt. |

Zusätzlich vorhanden: `test/tk14-r39-guard-relay.test.mjs` (Budget,
Header-Ersetzung, Usage-Teed, **Abbruch nach dem ersten Providerfehler**) und
`test/tk14-r39-release.test.mjs` (Pin-Autoritäten, Digest, Verbrauch).

**Produktcode (`packages/**`):** unverändert. **Kein** Produktcode wurde für
diese Arbeit angefasst.

---

## 2. Der Runner im Detail

### 2.1 Die Route

| Größe | Wert |
|---|---|
| Wirt-Modell | `minimax/MiniMax-M3` |
| Draht-Modell | `MiniMax-M3` |
| Provider | `minimax` (OMPs **eigener** Katalogeintrag) |
| Endpunkt | `https://api.minimax.io/anthropic/v1/messages` |
| `accessModel` | `subscription` (flach, quota-basiert — **kein** zweiter Zahlungsweg; der Key ist derselbe Subscription-Key) |
| Schlüsselvariable | `MINIMAX_API_KEY` |

Im Code: `R39_ROUTE.accessModel = 'subscription'`. Die Katalog-Listenpreise
(input 0,30 / output 1,20 USD je Mio. Token, cacheRead 0,06) sind **nur ein
hypothetischer Gegenwert**, kein Abrechnungsmaß.

### 2.2 Die beiden Arme

| Arm | MCO | `v1` | `--tools` | Zweck |
|---|---|---|---|---|
| **A** | aus | `enabled: false` | `bash` | Kontrollarm: roher `tool_result` (2026 Byte). |
| **B** | an | `enabled: true`, `mode: local-beta` | `bash,mco_restore_original` | Messarm: publizierter Rahmen (734 Byte) statt Rohdaten. |

**A läuft zuerst** — das Kontrollergebnis darf nicht unter einem
Providerfehler verschwinden.

**Warum Arm A nur `--tools=bash` bekommt:** `--tools=bash,mco_restore_original`
bei MCO **aus** bricht den Host mit **Exitcode 2** ab („Error: Unknown tool in
--tools: mco_restore_original. …") und **ohne** jeden Providerrequest
(gemessen, Analyse §10.3).

### 2.3 Das Budget

* **4 echte Providerrequests** insgesamt, **2 je Arm**,
  `repeat: 'never'`, `automaticRetries: false`, `modelFallback: false`.
* Das Permit wird **vor** dem Socket genommen: der fünfte Request wird mit
  **HTTP 400** und dem Marker `MCO_R39_BUDGET_EXHAUSTED` abgewiesen —
  **ohne** einen fünften Upstream-Socket.
* **Zwei Requests je Arm reichen nicht für einen live Restore-Roundtrip:**
  der Restore braucht in Arm B einen dritten Request (2 + 3 = **5**), das
  Budget von 4 wird **nicht** erhöht. Ein live Restore-Nachweis ist damit
  **nicht Teil** dieses Laufs.
* **Nach dem ersten Providerfehler endet der Arm**: der Guard weist jeden
  weiteren Request **vor** dem Socket mit `MCO_R39_UPSTREAM_ERROR` ab (kein
  Forward, kein weiterer Upstream-Kontakt, `upstreamStatus` bleibt `null`)
  und der Runner startet **keinen** weiteren Arm; `verdict: FAIL`,
  `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`. Ein Upstream-Fehler kostet
  damit **genau einen** Socket — der Abbruch ist **strukturell**, nicht
  zufällig (er hängt am Verhalten des Hosts).

### 2.4 Die Routing-Vorprüfung (Canary) — implementiert

Gemessen (Analyse §10.2): **ohne** `models.yml` geht der Request an das
**echte** `api.minimax.io` (dort kam eine 401 „login fail: Please carry the
API secret key in the 'X-Api-Key' field of the request header" an). OMP
verwirft eine `models.yml`, die er nicht validieren kann, **als Ganzes** — ein
Tippfehler wäre damit ein Produktionszugriff. Die Vorprüfung beweist deshalb,
dass der Host die `models.yml` **benutzt**.

Die Implementierung (`runRedirectPreflight({ompExe, childMs, childKillGraceMs,
providerBaseUrl})` in `scripts/tk14-r39-minimax-live.mjs`):

* Ein **Canary**-HTTP-Server auf `127.0.0.1` (eigener Port) zählt **jeden**
  eingehenden `POST` und antwortet mit **HTTP 400** und
  `{"type":"error","error":{"type":"canary","message":"routing check"}}` —
  bewusst **kein** SSE; für den Routing-Nachweis genügt „der Request kam hier
  an".
* Ein **eigenes** Vorprüfungs-Agent-Verzeichnis mit **derselben**
  `models.yml`-Struktur (`apiKey: MCO_R39_PLACEHOLDER_KEY` und
  `compat.supportsContextManagement: false` wie im Live-Lauf; nur `baseUrl` =
  Canary-Port), derselben `config.yml`, einer
  `config.jsonc` mit `v1.enabled: false` (⇒ keine Beta, keine
  Store-Anlage), demselben `--config`-Overlay und demselben argv-Form mit
  `--tools=bash` und dem Prompt `"Say OK."`.
* Die Kind-Umgebung ist **isoliert**; der Platzhalter liegt unter dem **eigenen** Namen `MCO_R39_PLACEHOLDER_KEY` (der echte Key ist im Kind **nie**, und `MINIMAX_API_KEY` ist dort **entfernt** — §2.4.2).
* **Nachweis:** ≥ 1 POST am Canary ⇒ `routingProved: true`. **Kein** POST ⇒
  Abbruch **vor** dem ersten Providerrequest mit
  `failureCode: 'MCO_R39_LIVE_UPSTREAM_ESCAPED'`, `verdict: 'NOT_RUN'`,
  `started: false`.
* **Reihenfolge:** die Vorprüfung läuft **vor** dem Verbrauch des
  Freigabemarkers — ein fehlgeschlagener Routing-Nachweis verbraucht den Pin
  **nicht**.
* Der Vorprüfungs-Request ist **Loopback** und zählt **nicht** gegen das
  Budget von 4 (er erreicht MiniMax nie); das steht im Report-Feld
  `budgetNote`.
* Das **Gespräch des Kindes** (stdout/stderr) wird **begrenzt** behalten
  (`preflight.childStdout`, `preflight.childStderr`, zusammen höchstens
  8 000 Byte) — es ist der Beleg, **woran** die Umleitung gescheitert ist.
  Das Journal trägt davon **nur** die Note, nicht das Rohgespräch.
* Die **eigene** Frist des Kindes (`--max-time=180`) ist **weiter** als die
  Wächterfrist (`childMs`, 60 s): sonst kappt der Host seine **eigene**
  Fehlermeldung („Couldn't connect to …") genau dann, wenn sie die Ursache
  erklärt. Der Wächter bleibt die **einzige** bindende Grenze.
* Report-Feld: siehe den Absatz unten.

#### 2.4.1 Die Test-Naht und der **negative** Nachweis

Der **negative** Fall — eine `models.yml`, die den Guard **nicht**
adressiert — ist **gemessen** belegt (Test `R39/16`). Dazu trägt der Runner
eine **fail-sichere Test-Naht**:

* `runR39Live({ preflightProviderBaseUrl })` schreibt **statt** der
  Canary-Adresse eine **andere** Adresse in die `models.yml` des Kindes.
  **Default** ist die Canary-Adresse; die Naht ist **ausschließlich** über
  die **Programm-API** erreichbar — die Kommandozeile kennt **keine**
  Option dafür (belegt: der CLI-Teil des Runners nennt die Naht nicht).
* Die Naht akzeptiert **nur** `127.0.0.1` (`loopbackBaseUrl()`); jede andere
  Adresse — auch `api.minimax.io` — wird **abgewiesen**: die Vorprüfung
  verschiebt **gar nichts** und meldet `routingProved: false`.
* Die Naht kann **nie** ein `routingProved` erzwingen: der Canary zählt
  weiterhin **nur** die Requests, die **bei ihm** ankommen. Zeigt die
  `models.yml` auf eine andere Adresse, kommt **kein** Request beim Canary
  an — die Vorprüfung **scheitert**. Die Naht kann damit **ausschließlich**
  den **negativen** Fall erzeugen.
* Eine **zweite** Naht (`runR39Live({ preflightInvalidModels: true })`) lässt
  die Vorprüfung eine **ungültige** `models.yml` schreiben ⇒ der Host
  verwirft sie **ganz** (§2.4.2). Auch sie ist **nur** über die
  Programm-API erreichbar und kann **ausschließlich** **scheitern**.

**Gemessen** (R39/16, Variante: **unerreichbare Loopback-Adresse** — ein
Port auf `127.0.0.1`, auf dem **niemand** lauscht): `verdict: 'NOT_RUN'`,
`started: false`, `failureCode: 'MCO_R39_LIVE_UPSTREAM_ESCAPED'`,
`report.arms` **leer**, `report.comparison === null`, der Mock sah
**null** Requests, **kein** Forward, der Canary zählte **null** POSTs, und
im Verzeichnis des Verbrauchsmarkers lag **keine** Datei — die Freigabe
wurde **nicht** verbraucht. Das **eigene** Gespräch des Kindes nennt die
Adresse, die es versucht hat (`Couldn't connect to 127.0.0.1:<port>
(connection refused)`) und **nicht** `api.minimax.io`: das Kind hat
ausschließlich `127.0.0.1` versucht, es ist **kein** Traffic den Host
verlassen.

Der Nachweis erscheint im Report als
`preflight: { performed, routingProved, canaryRequests, childExitCode, childBaseUrl, childStdout, childStderr, note }`
und als Check `the-route-was-redirected-to-the-guard` — er wird im
Offline-Lauf **grün** gemeldet (`routingProved === true`,
`canaryRequests >= 1`).

#### 2.4.2 Der **Verwurf** der `models.yml` — der zweite negative Fall

Der Verwurf ist der **andere** Fehlerfall: OMP verwirft eine `models.yml`,
die er nicht validieren kann, **als Ganzes** und fällt auf seinen
**eingebauten** Provider zurück — dessen `baseUrl` ist
`https://api.minimax.io`. Ohne Gegenwehr schickt das Vorprüfungs-Kind dann
einen Request an das **echte** MiniMax.

**Gemessen** (Host `omp/18.22.0`, Loopback-Mock auf `127.0.0.1`, das
`HTTP(S)_PROXY` zeigt auf einen **Loopback-Proxy** — so wurde jedes
Ausgangs-Ziel sichtbar, **ohne** dass ein Request den Host verließ):

| Fall | `models.yml` | Kind-Umgebung | Requests am Mock | Ziel des Kindes | Host-Meldung |
|---|---|---|---|---|---|
| **M1** | gültig, `apiKey: MCO_R39_PLACEHOLDER_KEY` | nur `MCO_R39_PLACEHOLDER_KEY` | **1** (Loopback) | der Mock | `400 {…canary…}` |
| **M2** (Kontrolle) | gültig, `apiKey: MINIMAX_API_KEY` | `MINIMAX_API_KEY` | **1** (Loopback) | der Mock | `400 {…canary…}` |
| **M3/A** | **verworfen** (`models:` unter dem Provider) | `MINIMAX_API_KEY` | **0** | **11× `CONNECT api.minimax.io:443`** | `Connection error.` |
| **M3/B** | **verworfen** (`modelOverrides: 42`) | `MINIMAX_API_KEY` | **0** | **11× `CONNECT api.minimax.io:443`** | `Connection error.` |
| **M3/D** | **verworfen** (ungültiges YAML) | `MINIMAX_API_KEY` | **0** | **11× `CONNECT api.minimax.io:443`** | `Connection error.` |
| **M4/A** | **verworfen** (`models:` unter dem Provider) | **nur** `MCO_R39_PLACEHOLDER_KEY` | **0** | **kein** `api.minimax.io` | `error: No API key found for minimax.` |
| **M4/B** | **verworfen** (`modelOverrides: 42`) | **nur** `MCO_R39_PLACEHOLDER_KEY` | **0** | **kein** `api.minimax.io` | `error: No API key found for minimax.` |

*M3* ist der **gemessene** Zustand **vor** der Gegenwehr: der Provider fällt
zurück und versucht **elfmal** `api.minimax.io` zu erreichen (mit dem
**Platzhalter**-Key, ohne echte Credential). *M4* ist derselbe Fall **nach**
der Gegenwehr.

**Die Gegenwehr (K1).** Das Kind bekommt **keinen** `MINIMAX_API_KEY` —
nur den Platzhalter unter dem **eigenen** Namen `MCO_R39_PLACEHOLDER_KEY`,
den die `models.yml` in ihrem `apiKey:`-Feld nennt. Der **eingebaute**
`minimax`-Provider hört dagegen auf `MINIMAX_API_KEY`: er findet **keinen**
Key und der Host bricht **vor** dem Socket ab („No API key found for
minimax", **null** Requests — M4). Der **Honor-Fall** bleibt unberührt: die
`models.yml` **wird** benutzt, der Request geht an den Canary/Guard, und der
Platzhalter reicht dem Host für die **Verfügbarkeit** des Providers (M1).

**Der Preis:** der Platzhalter liegt nun **nicht** mehr in `MINIMAX_API_KEY`,
sondern in `MCO_R39_PLACEHOLDER_KEY`. Der echte Key bleibt im Elternprozess
und im **Guard**; der Guard ersetzt `authorization` **und** `x-api-key` beim
Forward — der am Mock ankommende Header trägt den **echten** Key (gemessen,
Test `R39/17`).

**Was der Runner nicht kontrolliert (gemessen, ehrlich benannt).** Der Host
fragt beim Start **Kataloge** ab — `catalog.stencil.so:443`,
`coding-intl.dashscope.aliyuncs.com:443`, `hyper.charm.land:443`,
`api.commandcode.ai:443`, `api.kilo.ai:443`, `api.typesafe.ai:443`,
`api.venice.ai:443`, `zenmux.ai:443` — und zwar **auch** im gültigen Fall,
also **auch** heute und **auch** im Erfolgsfall. Diese Sonden tragen
**keine** Credential und sind **kein** Providerrequest; sie sind Sache des
Hosts und vom Runner **nicht** steuerbar. Der Runner kontrolliert den
**Provider-Socket** — und der bleibt im Verwurf-Fall zu.

### 2.5 Die Isolation

* eigener `PI_CODING_AGENT_DIR` pro Arm (unter `%TEMP%\mco-r39-live-*`),
* `HOME`/`APPDATA`/`USERPROFILE` (bzw. die Linux-/macOS-Entsprechungen) auf
  einen isolierten Root umgebogen (`scripts/tk14-r22-isolation.mjs`),
* **eigener** Beta-Store je Arm (`MCO_R39_BETA_STORE_DIR`),
* der produktive Store wird **vor** und **nach** dem Lauf per Fingerprint
  verglichen; er muss identisch bleiben.

### 2.6 Die Key-Behandlung

* Der **echte** Key liegt **nur** in der Elternumgebung (`MINIMAX_API_KEY`).
* Das Kind bekommt **nur einen Platzhalter** — und zwar unter einem
  **eigenen Namen**: `MCO_R39_PLACEHOLDER_KEY: mco-r39-placeholder`. Die
  `models.yml` des Kindes nennt **diesen** Namen in ihrem `apiKey:`-Feld;
  der Host löst ihn zur Laufzeit auf (gemessen: der Request trug den
  **Wert** der Variablen).
* **`MINIMAX_API_KEY` ist im Kind entfernt** — im Live-Lauf steckt der echte
  Key in `process.env` und würde sonst in das Kind gelangen. Das ist der
  Schutz gegen den **Verwurf** der `models.yml` (§2.4.2).
* Der Guard ersetzt beim Forwarding **beide** Header: `authorization` **und**
  `x-api-key` — der Platzhalter des Kindes erreicht MiniMax **nie**
  (gemessen: der am Mock ankommende Header trägt den **echten** Key).
* Der Key wird **nie** in Journal, Report, Log oder Fehlertext geschrieben;
  der Runner prüft das als eigenen Check (`no-key-in-the-journal`).
* Der **Digest des Keys** — der SHA-256 über den getrimmten
  `MINIMAX_API_KEY`-Wert — steht im Freigabeartefakt
  `artifacts/tk14-r39/release-pin.json` (Feld `tokenSha256`). Der **Rohwert**
  steht dort **nicht** — und nirgends sonst: nicht im Journal, nicht im
  Report, nicht in der Kommandozeile.
* Der Key wird **einmal** getrimmt (ohne führende und abschließende
  Leerzeichen). **Dieselbe** Form ist das Material für den **Guard**
  (Forwarding) **und** für den **Digest**
  (`scripts/tk14-r39-minimax-live.mjs`) — zwei Formen desselben Keys wären
  zwei verschiedene Bindungen.
* Der Runner hasht `MINIMAX_API_KEY.trim()`; der Digest im Artefakt muss über
  **dieselbe** Form gebildet sein.
* **Live** wird die Bindung an die Credential **erzwungen**: der Digest des
  benutzten Keys muss der gepinnte sein, sonst startet der Lauf nicht —
  Code `MCO_R39_LIVE_RELEASE_KEY_MISMATCH`. Die Note nennt **beide Digests
  nur abgekürzt**. Für den Offline-Pfad (Testautorität `test-authority`)
  greift die Prüfung **nicht** — ein Testartefakt trägt einen beliebigen
  Digest.

### 2.7 Das Journal

* Pfad: `.runtime/r39/journals/<runId>.jsonl` (dauerhaft, außerhalb jedes
  `%TEMP%`-Bereichs).
* Inhalt: Phasen, Arme, Check-Ergebnisse, Usage-Klassifikation, Byte-Zahlen.
* **Nicht** enthalten: Key, Header, Request-Body, Antwort-Body.

### 2.8 `models.yml` und `config.yml`

Der Runner legt im isolierten Agent-Verzeichnis genau zwei Dateien an:

```yaml
# models.yml
providers:
  minimax:
    baseUrl: http://127.0.0.1:<port>/anthropic
    apiKey: MCO_R39_PLACEHOLDER_KEY
    compat:
      supportsContextManagement: false
```

```yaml
# config.yml
tools:
  format: native
  xdev: false
providers:
  cacheRetention: none
```

* In `models.yml` sind **ausschließlich** `baseUrl`, `apiKey` und `compat`
  erlaubt; `models:`, `discovery:` und `modelOverrides:` sind dort **verboten**
  (gemessen, §10.2). `apiKey` nennt **den Namen** der Platzhalter-Variablen
  (`MCO_R39_PLACEHOLDER_KEY`), **nicht** den echten Key und **nicht** ein
  Literal — der Host löst den Namen zur Laufzeit auf (gemessen).
* `compat.supportsContextManagement: false` entfernt `context_management` und
  schrumpft `anthropic-beta` auf `interleaved-thinking-2025-05-14`.
* `providers.cacheRetention: none` entfernt **alle** `cache_control`-Marker —
  MiniMax unterstützt `cache_control` für M3 nicht, und OMPs Selbstheilungs-
  Retry würde sonst einen **zusätzlichen** Upstream-Request erzeugen und das
  Budget auffressen.

---

## 3. Die Messgrößen und ihre Ehrlichkeit

| Größe | Quelle | tokenizer-unabhängig? |
|---|---|---|
| `inputTokens` / `outputTokens` | **Upstream-Usage** des Guards (SSE, geteet) | nein |
| `inputTokens` / `outputTokens` | **OMP-Session-Journal** (`<agentDir>/sessions/*.jsonl`) | nein |
| `toolResultBytes` | Größe des `tool_result` je Arm | **ja** |
| `publishedBytes` | Größe des publizierten MCO-Rahmens | **ja** |
| `requestBytes` | Größe des zweiten Requests je Arm | **ja** |

* Der Tokenvergleich stammt aus **zwei unabhängigen Quellen** — dem
  Upstream-Stream des Guards und dem Session-Journal des Kindes. Beide müssen
  übereinstimmen; **Abweichung ⇒ `UNKNOWN`**.
* **Usage-Klassifikation je Request:** `COMPLETE` (beide Quellen vorhanden
  und gleich) oder `UNKNOWN`. Eine **fehlende** Quelle **und** eine
  **Abweichung** ergeben beide `UNKNOWN` — `PARTIAL` entsteht auf dieser Ebene
  **nicht**. `0` **mit** vorhandenem `usage` ist ein **Messwert** und bleibt
  `0`; `0` **ohne** `usage` ist **`UNKNOWN`** — nie `0`.
  Die Skala `COMPLETE` / `PARTIAL` / `UNKNOWN` gilt für die **Verdict**-Stufe
  (§4), **nicht** für die Usage-Klassifikation.
* Der **Byte-Vergleich** (`toolResultBytes`, `publishedBytes`,
  `requestBytes`) ist **tokenizer-unabhängig** und damit die härtere
  Größe: die Messung der Token-Differenz hängt am Tokenizer des Providers.
* **Der Byte-Vergleich gegen die Fixture ist notice-tolerant und
  benannt.** Der Host hängt an das Ergebnis eines `bash`-Aufrufs seinen
  **eigenen** Zeitvermerk, wenn der Befehl **≥ 1000 ms** gedauert hat:

  ```
  \n\nWall time: N.NN seconds\n
  ```

  Ob der Vermerk erscheint, hängt an der **Maschinenlast** — nicht an der
  Nutzlast und nicht an MCO. Der Vergleich benutzt darum die
  **Produktfunktion** `compareToolResultBytes()`
  (`packages/mco-adapter-omp/src/tk14-tool-result-bytes.js`) und meldet
  **benannt**: `identical` **oder** `payload_plus_wall_time_notice` — beide
  Zustände sind die **rohe** Nutzlast, der zweite **benennt** den
  Zeitvermerk. **Nichts** wird stillschweigend normalisiert;
  `different_length` und `different_bytes` bleiben rot. Der Text des
  Werkzeugergebnisses kommt aus dem **OMP-Session-Journal** (eine Nachricht
  mit `role: "toolResult"`, dem `toolName` und einem `content`-Block des
  Typs `text`) — der Guard speichert **keine** Bodies, er zählt nur Bytes.
  Der Report weist den Vergleich je Arm **benannt** aus:
  `payloadComparison: { status, bytes, payloadBytes, reason }` und — für
  den Restore — `restoreComparison: { measured, payload, roundTrip }`.
* **Die Konfunde sind explizit genannt:**
  1. **Verschiedene Werkzeugkataloge** der Arme — `tools[]` = `["bash"]`
     (Arm A) gegen `["bash","mco_restore_original"]` (Arm B). Der
     Restore-Werkzeugeintrag ist ein Teil der Token-Differenz.
  2. **Modelltext-Rauschen** — die Antwort des Modells ist nicht
     deterministisch; die Byte-Zahlen des `tool_result` sind es.
  3. **Der Restore fehlt im Live-Lauf** (Budget 4 ⇒ 5 wären nötig) — er ist
     **offline** byte-identisch belegt, **live nicht gemessen**.
* **Ein Providerfehler beendet den Arm** (§2.3): der Guard weist jeden
  weiteren Request **vor** dem Socket mit `MCO_R39_UPSTREAM_ERROR` ab (kein
  Forward, kein weiterer Upstream-Kontakt) und der Runner startet **keinen**
  weiteren Arm; `verdict: FAIL`, `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`.
  Ein solcher Lauf misst deshalb **nur einen** Arm — der Vergleich der
  beiden Arme ist dann **nicht gemessen** und der Lauf ist **kein** Erfolg.

---

## 4. Die Verdict-Stufen

| Verdict | Bedeutung |
|---|---|
| `PASS` | Der Lauf war **live** (`source: "live"`), und **alle** Checks sind grün — Pflicht- **und** weiche (`the-token-comparison-was-measured`, `the-usage-was-measured-in-both-arms`) — **und** kein Arm endete am Budget. Ein roter **weicher** Check ⇒ `PARTIAL`, `ok: false`. |
| `PARTIAL` | **Implementiert.** Der Lauf war **live**, **alle Pflicht-Checks** sind grün, aber eine der beiden weichen Größen (`the-token-comparison-was-measured`, `the-usage-was-measured-in-both-arms`) ist `UNKNOWN`/rot **oder** ein Arm endete am Budget. `failureCode` = `MCO_R39_LIVE_BUDGET` (Budget) bzw. `MCO_R39_LIVE_USAGE_UNKNOWN` (unvollständige Usage). `PARTIAL` ist **kein** Erfolg: `ok` bleibt `false`. |
| `FAIL` | Der Lauf war **live**, und ein **Pflicht**-Check ist rot. |
| `NOT_RUN` | Der Lauf hat **nicht** begonnen (kein Pin, keine Autorität, keine Bestätigung, kein Key, kein Runtime — oder der Routing-Nachweis ist gescheitert). |
| `LIVE_PATH_OFFLINE` | Der Lauf war **offline** (gegen den Mock), und **alle Pflicht-Checks** sind grün. Die weichen Checks werden im Offline-Zweig **nicht** verschärft — ein Mock-Lauf ist ohnehin **kein** `PASS` und **kein** Erfolgsbeleg. **Kein** Live-Beweis. |
| `REHEARSAL` | **Nicht implementiert** — der Live-Pfad kennt für Mock-Läufe nur `LIVE_PATH_OFFLINE`. |

Zwei Regeln, die nicht verhandelbar sind:

1. Ein Lauf gegen einen Mock ist **nie** `PASS` — er ist
   `LIVE_PATH_OFFLINE`, und das Verdict trägt das Feld
   `verifiableAsLive: false`.
2. `PARTIAL` ist **kein** Erfolg. Ein Bericht mit `PARTIAL` darf nicht als
   Token-Einsparung gelesen werden.

Ein weiterer Abbruch **vor** dem ersten Providerrequest ist
`MCO_R39_LIVE_RELEASE_KEY_MISMATCH`: die adoptierte Freigabe bindet eine
**andere Credential** als den benutzten `MINIMAX_API_KEY`-Wert ⇒ `NOT_RUN`,
kein Providerrequest (Details in §2.6).

Ein **Providerfehler** in einem Arm ist ein roter **Pflicht**-Check: der Lauf
endet mit `FAIL` und `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`, und der
**nächste Arm startet nicht** (§2.3).

Der Runner erzeugt heute `PASS`, `PARTIAL`, `FAIL`, `NOT_RUN` und
`LIVE_PATH_OFFLINE`. `REHEARSAL` wird **nicht** erzeugt.

---

## 5. Der Testplan (Stufe A, offline)

**0 Providerrequests.** Alle Nachweise laufen gegen `127.0.0.1`.

| # | Nachweis | Erwartung | Wo geprüft |
|---|---|---|---|
| A1 | Modellidentität | Wirt `minimax/MiniMax-M3`, Draht `MiniMax-M3`, kein Fallback | `checkModelIdentity` (`scripts/tk14-r36-model-identity.mjs`), Runner-Check `identity` |
| A2 | Strukturiertes Tool-Calling | Request enthält `tools[].input_schema`; Antwort `content_block_start{type:"tool_use"}` ⇒ strukturierter Dispatch | Loopback-Mock, Guard-Journal (`requestBytes`), `test/tk14-r39-minimax-live.test.mjs` |
| A3 | Beta aktiviert | `installed/admitted/registered/opened/v1` = true, **eigener** Beta-Store, produktiver Store unberührt | `fixtures/tk14-r39-live-extension.ts` (Lifecycle-JSONL) |
| A4 | Kompression | Rahmen publiziert, `[mco-v1 chunks=…` und `[mco-ref:` im Draht | Guard-Request-Bytes, `publishedBytes` |
| A5 | Restore (offline) | Ergebnis byteweise identisch zum Original (`Buffer.equals` gegen die Fixture), `restoreCalls: 1`, `restoreSlices: 1`, `restoreFailures: 0` | Produktcode `createV1Selection` / Restore, Mock-Lauf |
| A6 | Request-Obergrenze | 5. Request ⇒ **kein** Upstream-Socket, Antwort **HTTP 400** mit `MCO_R39_BUDGET_EXHAUSTED` | `scripts/tk14-r39-guard-relay.mjs` (`R39_GUARD_MAX_UPSTREAM_REQUESTS`), `test/tk14-r39-guard-relay.test.mjs` |
| A7 | Verweigerung stoppt OMP | 400-Verweigerung ⇒ Abbruch, **keine** weitere Weiterleitung | Guard + Mock |
| A8 | Usage-Klassifikation | `usage` vorhanden ⇒ `COMPLETE`; fehlend ⇒ `UNKNOWN`; `0` **mit** `usage` bleibt `0` | Guard-Teed + Runner-Klassifikation |
| A9 | Doppelzählung | Guard-Usage und Session-Journal-Usage stimmen überein; Abweichung ⇒ `UNKNOWN` | Runner (`usage.requests[]`) |
| A10 | Isolation | Schreibzugriffe ausschließlich im Temp-Baum; Fingerprint des produktiven Stores **identisch** | `scripts/tk14-r22-isolation.mjs`, Runner-Fingerprint |
| A11 | `models.yml`-Umleitung | Der Host benutzt die `models.yml`: der **Canary** der Routing-Vorprüfung zählt ≥ 1 POST; ohne `models.yml` landet der Request beim echten Provider (401, Analyse §10.2) | `runRedirectPreflight` (§2.4), Check `the-route-was-redirected-to-the-guard` |
| A12 | Journal-Hygiene | Journal enthält **weder** Key noch Header noch Body | Runner-Check `no-key-in-the-journal` |
| A13 | **Zeitvermerk des Hosts** | ein Werkzeugergebnis mit der Fixture **plus** `\n\nWall time: 1.23 seconds\n` ⇒ der Vergleich meldet `payload_plus_wall_time_notice`, und der Check `arm-a-served-the-raw-bytes` bleibt **grün** — **ohne** Maschinenlast | Produktfunktion `compareToolResultBytes()`, Mock-Modus `notice`, `test/tk14-r39-minimax-live.test.mjs` (R39/14) |
| A14 | **Abbruch nach dem ersten Providerfehler** | ein 429 ⇒ der **zweite** Request wird **vor** dem Socket mit `MCO_R39_UPSTREAM_ERROR` abgewiesen: **kein** zweiter Socket, `forwarded === false`, `upstreamStatus === null` | `scripts/tk14-r39-guard-relay.mjs`, `test/tk14-r39-guard-relay.test.mjs` (R39/15) |
| A15 | **Abbruch zwischen den Armen** | ein 429 in Arm A ⇒ **nur** Arm A im Report, Arm B **nicht** gestartet, `abortedAfterUpstreamError: true`, `verdict: FAIL`, `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED` | `scripts/tk14-r39-minimax-live.mjs`, `test/tk14-r39-minimax-live.test.mjs` (R39/4, R39/15) |
| A16 | **Fail-closed der Routing-Vorprüfung** | eine `models.yml`, die den Guard **nicht** adressiert (unerreichbare Loopback-Adresse) ⇒ Abbruch **vor** der Freigabe und **vor** jedem Arm: `verdict: 'NOT_RUN'`, `started: false`, `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`, `arms` **leer**, `comparison: null`, **kein** Providerrequest, **kein** Forward, **keine** verbrauchte Freigabe; das Kind versucht **ausschließlich** `127.0.0.1` | `runRedirectPreflight` (§2.4.1), `test/tk14-r39-minimax-live.test.mjs` (R39/16) |
| A17 | **Fail-closed beim Verwurf der `models.yml`** | eine **ungültige** `models.yml` ⇒ der Host verwirft sie **ganz** und fällt auf den **eingebauten** Provider zurück ⇒ **kein** Socket: `verdict: 'NOT_RUN'`, `started: false`, `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`, `arms` **leer**, `comparison: null`, **null** Requests am Mock, **kein** Forward, **keine** verbrauchte Freigabe; das Kind meldet `No API key found for minimax` und nennt **nicht** `api.minimax.io` | `runRedirectPreflight` (§2.4.2), `test/tk14-r39-minimax-live.test.mjs` (R39/17) |

### 5.1 Der gemessene Teststand (21.11.2026)

**0 echte Providerrequests** durch all diese Läufe — alles gegen
`127.0.0.1`.

| Lauf | Ergebnis |
|---|---|
| `node --test test/tk14-r39-minimax-live.test.mjs` | **17/17 pass**, 0 fail, 0 skipped (17 Tests) — zweimal hintereinander grün |
| `node --test test/tk14-r39-guard-relay.test.mjs` | **15/15 pass** |
| `node --test test/tk14-r39-release.test.mjs` | **9/9 pass** |
| `node --test test/tk14-r38-lifecycle.test.mjs` (Regression, **unverändert** gemessen) | **18/18 pass** |
| `node --test test/tk14-r37-live.test.mjs` (Regression, **unverändert** gemessen) | **33/33 pass** |

Was die 17 Nachweise des Runners abdecken:

1. **NOT_RUN ohne Pin** — ohne Release-Pin startet der Runner nicht:
   `NOT_RUN`, kein Socket, die Bindung wird als JSON gemeldet.
2. **Autorität** — die Testautorität fährt den Live-Pfad offline;
   `e3-human` mit Loopback wird verweigert.
3. **Budget hart** — höchstens zwei Forwards je Arm, vier insgesamt; der
   dritte Request im Arm endet **ohne** Forward.
4. **Kein Retry** — ein 503 und ein 429 ergeben je **genau einen** Forward
   und einen benannten Upstream-Status; der Providerfehler **beendet den
   Lauf** (Arm B startet nicht).
5. **Usage** — eine Usage ohne `usage`-Objekt ist `UNKNOWN` und keine Null;
   eine gemessene Null (`input_tokens: 0`) bleibt eine Messung.
6. **Strukturiertes Tool-Calling** — `tools[]` mit `input_schema`, ein
   `tool_use`-Block, ein `tool_result` im Folge-Request.
7. **Kompression** — Arm B trägt den V1-Rahmen, Arm A die rohen 2026 Byte;
   der **benannte** Vergleich entscheidet (`identical` oder
   `payload_plus_wall_time_notice`), `different_*` wäre rot.
8. **Restore** — der Mock fordert das Restore-Werkzeug an, und das Ergebnis
   ist die Fixture, **benannt** verglichen (`identical` oder
   `payload_plus_wall_time_notice`).
9. **Isolation** — der produktive Store bleibt unberührt, der Beta-Store ist
   ein eigener, und im Journal steht kein Key.
10. **Modellidentität** — `model_change` nennt `minimax/MiniMax-M3`, ohne
    Fallback.
11. **Digest stabil** — der Implementierungs-Digest ist stabil und deckt
    genau die `R39_CODE`-Dateien.
12. **Report vollständig** — der Report ist vollständig, ehrlich und trägt
    kein Geheimnis.
13. **Credential-Bindung** — `checkLivePreconditions` live mit `e3-human`:
    passender Digest ⇒ keine Probleme; abweichender Digest **und**
    unbrauchbarer Digest ⇒ genau ein Problem `MCO_R39_LIVE_RELEASE_KEY_MISMATCH`,
    beide Digests in der Note nur **abgekürzt**; `live: false` ⇒ die Bindung
    greift nicht. Hostfrei (ohne `omp.exe` lauffähig).
14. **Zeitvermerk des Hosts** — ein Werkzeugergebnis mit der Fixture **plus**
    `\n\nWall time: 1.23 seconds\n` ⇒ der Vergleich meldet
    `payload_plus_wall_time_notice`, und der Check
    `arm-a-served-the-raw-bytes` bleibt **grün**. Der Mock zwingt den Host
    dazu, das Ergebnis in der **Form** des Zeitvermerks zu erzeugen — die
    Toleranz ist damit **beidseitig** belegt: **real** unter Last (der Host
    hängt den Vermerk selbst an) und **synthetisch** (hier) — **ohne** an
    der Maschinenlast zu hängen.
15. **Abbruch zwischen den Armen** — ein 429 in Arm A ⇒ **nur** Arm A im
    Report, Arm B **nicht** gestartet, der Mock sah **genau einen** Request,
    `abortedAfterUpstreamError: true`, `verdict: FAIL`,
    `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`. Das Journal nennt den
    Abbruch (`arm-aborted`, `skippedArm: "B"`).
16. **Fail-closed der Routing-Vorprüfung (negativ)** — eine `models.yml`, die
    den Guard **nicht** adressiert (Variante: **unerreichbare
    Loopback-Adresse**, ein Port auf `127.0.0.1`, auf dem **niemand**
    lauscht) ⇒ der Runner bricht **vor** der Freigabe und **vor** jedem Arm
    ab: `verdict: 'NOT_RUN'`, `started: false`, `ok: false`,
    `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`, `arms` **leer**,
    `comparison: null`. Der Mock sah **null** Requests, es gab **keinen**
    Forward, der Canary zählte **null** POSTs, und im Verzeichnis des
    Verbrauchsmarkers lag **keine** Datei — die Freigabe wurde **nicht**
    verbraucht. Das **eigene** Gespräch des Kindes nennt `127.0.0.1:<port>`
    (`connection refused`) und **nicht** `api.minimax.io`: es ist **kein**
    Traffic den Host verlassen. Der **positive** Gegenbeleg: der
    Offline-Lauf (Testautorität, Loopback) bleibt **grün** und meldet
    `routingProved === true`.
17. **Fail-closed beim Verwurf der `models.yml`** — die `models.yml` des
    Vorprüfungs-Kindes ist **ungültig** (zweite Test-Naht) ⇒ der Host
    verwirft sie **ganz** und fällt auf seinen **eingebauten** Provider
    zurück. Das Kind kennt **nicht** `MINIMAX_API_KEY`, sondern nur den
    Platzhalter-Namen `MCO_R39_PLACEHOLDER_KEY` ⇒ der eingebaute Provider
    findet **keinen** Key ⇒ der Host bricht **vor** dem Socket ab: der Mock
    sah **null** Requests, der Runner brach **fail-closed** ab
    (`verdict: 'NOT_RUN'`, `started: false`, `ok: false`,
    `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`, `arms` **leer**,
    `comparison: null`, `canaryRequests: 0`, `routingProved: false`), die
    Freigabe wurde **nicht** verbraucht, und das **eigene** Gespräch des
    Kindes nennt `No API key found for minimax` und **nicht**
    `api.minimax.io`. Der **positive** Gegenbeleg: der Normalpfad meldet
    weiterhin `routingProved === true` und `canaryRequests >= 1`, und der
    **Forward trägt den echten Key** — der am Mock ankommende Header
    `authorization`/`x-api-key` ist der **echte** Key, nicht der
    Platzhalter des Kindes.

Der Nachweis **13** ist **hostfrei** — ohne `omp/18.22.0` laufen R39/1,
R39/11 und R39/13, die übrigen **vierzehn** werden mit `skip` übersprungen.

---

## 6. Der Live-Plan (Stufe B)

### 6.1 Die einzige erlaubte Form

```bash
node scripts/tk14-r39-minimax-live.mjs \
  --omp <abs>/omp.exe \
  --acknowledge-cost
```

```bash
node scripts/tk14-r39-minimax-live.mjs \
  --omp <abs>/omp.exe \
  --release-file artifacts/tk14-r39/release-pin.json \
  --acknowledge-cost
```

Beide Formen sind **identisch**: `--release-file` meint den **Pfad des
Freigabeartefakts** (JSON, Schema `mco-r39-release-pin/v1`) — **nicht** eine
Token-Datei und **nicht** den Key. Ohne die Option liest der Runner das
**kanonische** Artefakt `artifacts/tk14-r39/release-pin.json`; die Option ist
also **nicht** nötig.

**Pflicht** sind `--omp` (die gepinnte `omp.exe`) und `--acknowledge-cost`
(die Bestätigung der Freigabe) — ohne sie startet **kein** Live-Lauf.
`--loopback-upstream` und `--release-dir` sind **Prüfwerkzeuge** für den
Offline-Betrieb und dürfen **nicht** mit einem `e3-human`-Pin kombiniert
werden.

**Der Ersatzartefakt.** Ein Artefakt **außerhalb** des kanonischen Pfads gilt
als **Ersatzartefakt**; es darf die **menschliche** Autorität **nicht**
beanspruchen ⇒ `NOT_RUN` mit `MCO_R39_LIVE_RELEASE_NOT_LIVE_AUTHORIZED`, und
trägt es einen anderen Digest als das gepinnte, zusätzlich
`MCO_R39_LIVE_RELEASE_DIGEST_MISMATCH`.

### 6.2 Der Pin — adoptiert durch einen Menschen

Der Ablauf des Menschen umfasst **zwei** Schritte: erst den **Digest des
Keys** bilden, dann **nur diesen Digest** adoptieren.

**1. Digest bilden** (der Key bleibt in der Umgebung; der Rohwert wird
**nicht** getippt):

```bash
printf '%s' "$(printf %s "$MINIMAX_API_KEY" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')" | sha256sum | cut -d' ' -f1
```

```powershell
([System.BitConverter]::ToString(([System.Security.Cryptography.SHA256]::Create()).ComputeHash([System.Text.Encoding]::UTF8.GetBytes($env:MINIMAX_API_KEY.Trim())))).Replace('-','').ToLower()
```

Beide Kommandos lesen den Key aus der Umgebung, **trimmen** ihn vor dem
Hashen — genau wie der Runner — und geben **nur den Digest** in der
Terminal-Ausgabe aus; der **Rohwert erscheint dort nicht**.

**2. Digest adoptieren:**

```bash
node scripts/tk14-r39-adopt-release.mjs \
  --digest <64-hex> \
  --authority e3-human \
  --pinned-by "<wer>"
```

Nur der **Digest** wird übergeben, nie der Rohwert — der Rohwert als
Argument landete in der Prozessliste und in der Shell-Historie. **Ohne**
adoptierten Pin startet **nichts**: der Lauf endet mit `NOT_RUN` und dem Code
`MCO_R39_LIVE_NO_RELEASE_PIN` bzw. `MCO_R39_LIVE_RELEASE_NOT_LIVE_AUTHORIZED`.

### 6.3 Die Reihenfolge der Prüfungen

1. **Pin** lesen, Schema prüfen (muss `mco-r39-release-pin/v1` und
   `releaseId: "R39-v1"` sein), Autorität prüfen (`e3-human`), Digest**format**
   prüfen (64 Hex, lowercase). **Live zusätzlich**: der Digest des
   **benutzten** `MINIMAX_API_KEY` muss dem gepinnten `tokenSha256`
   entsprechen, sonst `MCO_R39_LIVE_RELEASE_KEY_MISMATCH` (→ §2.6); ein
   **Ersatzartefakt** (außerhalb von `artifacts/tk14-r39/release-pin.json`)
   darf die menschliche Autorität nicht beanspruchen und muss denselben
   Digest tragen, sonst `MCO_R39_LIVE_RELEASE_NOT_LIVE_AUTHORIZED` bzw.
   `MCO_R39_LIVE_RELEASE_DIGEST_MISMATCH`; der Upstream-Origin muss die
   gepinnte Route sein. Ein Vergleich gegen den **Implementierungs-Digest**
   findet **nicht** statt — der Implementierungs-Digest wird ausschließlich
   in Journal und Verbrauchsmarker geschrieben und ist keine
   Freigabebedingung.
2. **Vorbedingungen**: `omp.exe` vorhanden, `--acknowledge-cost` gesetzt,
   `MINIMAX_API_KEY` in der Umgebung, Upstream-Origin = gepinnte Route.
   Für einen **Live**-Lauf kommt hinzu: der Digest des benutzten Keys muss
   der gepinnte sein, sonst `MCO_R39_LIVE_RELEASE_KEY_MISMATCH` (§2.6).
3. **Isolation** aufsetzen, Fingerprint des produktiven Stores nehmen.
4. **Routing-Vorprüfung** (Canary, §2.4) — die Umleitung muss bewiesen sein,
   **bevor** der erste Providerrequest entsteht und **bevor** der
   Freigabemarker verbraucht wird. Ohne Beweis: `NOT_RUN`,
   `failureCode: 'MCO_R39_LIVE_UPSTREAM_ESCAPED'`, `started: false`.
5. **Freigabemarker** verbrauchen (genau einmal).
6. **Arm A** (MCO aus, `--tools=bash`), **2** Requests. **Ein Providerfehler
   in Arm A beendet den Lauf** ⇒ Arm B läuft **nicht** ⇒ höchstens **3**
   echte Requests (1 + 2) statt 4; das Budget von 4 bleibt die Obergrenze.
7. **Arm B** (MCO an, `--tools=bash,mco_restore_original`), **2** Requests —
   **nur**, wenn Arm A ohne Providerfehler endete.
8. **Auswertung**: Usage-Klassifikation, Tokenvergleich, Bytevergleich,
   Restore-Nachweis (erwartet: **nicht** vorhanden — 5 wären nötig).
9. **Verdict** und Journal.

### 6.4 Was **nicht** im Lauf ist

* **Kein** live Restore-Nachweis — das Budget von 4 lässt nur 2 + 2 zu; der
  Restore bräuchte einen dritten Request in Arm B (5 insgesamt). Der Restore
  ist **offline** byte-identisch belegt.
* **Kein** Retry, **kein** Modellwechsel, **keine** Freigabeerhöhung.
* **Kein** zweiter Arm nach einem Providerfehler: ein Providerfehler in Arm A
  beendet den Lauf ⇒ Arm B läuft **nicht** ⇒ höchstens **3** echte Requests
  (1 + 2) statt 4; das Budget von 4 bleibt die Obergrenze.

---

## 7. Risiken und offene Punkte

**Offline nicht entscheidbar** (gemessen offengelassen, Analyse §10.6):

1. Ob MiniMax `thinking: {"type":"adaptive"}` akzeptiert — die Form des **vom
   Menschen erfolgreich getesteten** Direktzugangs. Nur ein Live-Request
   entscheidet es.
2. Ob MiniMax `cache_control` ablehnt (dokumentiert als **nicht unterstützt**
   für M3). Der Live-Pfad entfernt die Marker deshalb **vorher**, damit kein
   Selbstheilungs-Retry das Budget auffrisst.
3. Ob MiniMax die **leere Thinking-Signatur** akzeptiert, die OMP im Replay
   mitsendet.
4. Ob die **Quoten-Semantik** des Subscription-Keys auf dem Direktpfad
   dieselbe ist (429 / 2067 / 2056) wie auf der Manifest-Route.
5. Dass OMP **ohne** `models.yml` an das echte Provider-Endpoint geht — der
   Umleitungsschutz ist **implementiert** (Canary, §2.4): die Umleitung muss
   **vor** dem ersten Providerrequest bewiesen sein, sonst `NOT_RUN` mit
   `MCO_R39_LIVE_UPSTREAM_ESCAPED`. Das **Fail-closed** dieses Abbruchs ist
   offline **gemessen** belegt (§2.4.1, R39/16); offen bleibt allein der
   **live** Nachweis, dass die Umleitung im echten Lauf gelingt.
6. Der **Verwurf** der `models.yml` (Schema-Fehler ⇒ OMP verwirft die Datei
   **als Ganzes** und fällt auf `api.minimax.io` zurück) war **gemessen**
   eine echte Lücke: **11** Verbindungsversuche nach `api.minimax.io`
   (§2.4.2, M3). Sie ist **geschlossen**: das Kind kennt den echten
   `MINIMAX_API_KEY` **nicht**, sondern nur den Platzhalter-Namen
   `MCO_R39_PLACEHOLDER_KEY` ⇒ im Verwurf-Fall bricht der Host **vor** dem
   Socket ab (**null** Requests, M4/R39/17). **Offen** bleibt: die
   **Katalogsonden** des Hosts (`catalog.stencil.so`, `dashscope`, …) gehen
   **weiterhin** hinaus — sie tragen **keine** Credential, sind **kein**
   Providerrequest, sind **vorbestehend** (auch im gültigen Fall) und vom
   Runner **nicht** steuerbar.

**Zusätzlich:**

* Die **Katalog-Listenpreise** sind **kein Abrechnungsmaß** — sie sind ein
  hypothetischer Gegenwert. Es wird der **Tokenverbrauch** gemessen.
* Der **Provider-Key ist ein Subscription-Key**, und die Abrechnungsklasse
  ändert sich gegenüber R38 **nicht** (beide: subscription / flach /
  quota-basiert). Es gibt deshalb **keine** Dollar-Aussage und **keine**
  „Kostenersparnis".
* Ein **Fehler 400** von MiniMax (z. B. `cache_control`) ist ein
  **Kompatibilitätsbefund**, **kein** MCO-Defekt. Die erste Reaktion ist die
  Anpassung der Header-/Body-Form, nicht ein MCO-Fix.
* Die **Konfunde** der Arme (unterschiedliche Werkzeugkataloge,
  Modelltext-Rauschen) bleiben bestehen und werden im Bericht ausgewiesen.

---

## 8. Nächste Schritte

1. **E3-Freigabe und Pin durch einen Menschen** —
   `scripts/tk14-r39-adopt-release.mjs --digest <64-hex> --authority
   e3-human --pinned-by "<wer>"`. Ohne diesen Schritt startet kein Lauf.
2. **Live-Lauf** in der einzigen erlaubten Form (§6.1).
3. **Auswertung des Tokenverbrauchsvergleichs** — beide Quellen
   (Guard-Usage und Session-Journal); die Usage je Request wird
   `COMPLETE` oder `UNKNOWN` klassifiziert, das Verdict daraus `PASS`,
   `PARTIAL` oder `FAIL`.
4. **Falls** ein live Restore-Nachweis gewünscht wird: ein **eigener** Release
   mit Budget **5**. Das Budget des laufenden Releases wird **nicht**
   eigenmächtig erhöht.
5. **Nachtrag** der gemessenen Live-Werte in dieses Dokument (§9).

---

## 9. Belege und Verweise

**Gemessene Artefakte (offline, 0 Providerrequests)**

* Loopback-Mock-Messungen am nativen Provider: Request-/Antwortform,
  Tool-Schema, `system` als Array, `metadata.user_id`, Anthropic-SSE,
  Usage in `message_start`/`message_delta` — Analyse §10.1.
* `models.yml`-/ `config.yml`-Wirkung, 401 „login fail …" ohne Umleitung —
  Analyse §10.2.
* Arm-Semantik: `tools[]` je Arm, Exitcode 2 bei unbekanntem Werkzeug,
  `[mco-v1 chunks=c0,c2 lines=1-7,15-21 bytes=475/2026` (734 Byte),
  roher `tool_result` (2026 Byte), Restore byteweise identisch —
  Analyse §10.3.
* `createV1Selection`: Rahmen 708 Byte, `chunks=c0,c2`, prompt-unabhängig —
  Analyse §10.4.
* Budget- und Retrivanmessungen: Guard-Obergrenze (Permit vor dem Socket),
  11 Upstream-Requests auf einen 429 — Analyse §3.1 und §10.5.
* **Fail-closed der Routing-Vorprüfung** (negativ, §2.4.1, R39/16): eine
  `models.yml`, die den Guard **nicht** adressiert ⇒ `NOT_RUN`,
  `MCO_R39_LIVE_UPSTREAM_ESCAPED`, **kein** Arm, **kein** Providerrequest,
  **keine** verbrauchte Freigabe; das Kind versucht **ausschließlich**
  `127.0.0.1` (`connection refused`), **nicht** `api.minimax.io`.
* **Der Verwurf der `models.yml`** (§2.4.2, M1–M4, R39/17): die
  Key-Auflösung des Hosts — `apiKey:` als **Env-Name** wird zur Laufzeit
  aufgelöst (M1/M2); ein **verworfener** Provider fällt auf `api.minimax.io`
  zurück (**11** Versuche, M3) und bricht **ohne** `MINIMAX_API_KEY` im Kind
  **vor** dem Socket ab (**null** Requests, „No API key found for minimax",
  M4/R39/17).

**Repository**

* `scripts/tk14-r39-guard-relay.mjs` — der Socket-Besitzer, das Budget, die
  Header-Ersetzung, der Usage-Teed, der **Abbruch nach dem ersten
  Providerfehler**.
* `scripts/tk14-r39-release.mjs` — Release-Bindung, Autoritäten, Digest.
* `scripts/tk14-r39-adopt-release.mjs` — die Adoption durch einen Menschen.
* `scripts/tk14-r39-minimax-live.mjs` — der Live-Runner (Route, Arme, Budget,
  Isolation, Journal, Klassifikation).
* `fixtures/tk14-r39-live-extension.ts` — die Erweiterungs-Fixture.
* `scripts/tk14-r38-fixture.mjs` — die Fixture-Quelle, unverändert benutzt.
* `scripts/tk14-r36-model-identity.mjs` — `checkModelIdentity`, `bindingOverlay`.
* `scripts/tk14-r22-isolation.mjs` — die Isolation des Kindprozesses.
* `packages/mco-adapter-omp/src/tk14-local-beta-entry.js` — der
  **unveränderte** Adapter (`installLocalBeta`).

**Nicht verifiziert**

* **Kein** Live-Request. Ob MiniMax `thinking: adaptive`, `cache_control` oder
  eine leere Thinking-Signatur akzeptiert, ist **nicht gemessen**.
* **Kein** live Restore-Nachweis — offline byte-identisch belegt, live
  **nicht gemessen** (Budget 4 ⇒ 5 wären nötig).
* **Keine** Aussage über die Kontingent-Semantik des Direktpfads (429 /
  2067 / 2056) — **nicht gemessen**.
* **Keine** Messung der Token-Differenz zwischen den Armen — **nicht
  gemessen**; das Verdict wäre `PARTIAL`/`UNKNOWN`, nicht `PASS`.
* Die **Routing-Vorprüfung** (Canary, §2.4) ist implementiert und offline
  geprüft — **positiv** (der Canary sieht den Request), **negativ**
  (fail-closed, §2.4.1) und im **Verwurf-Fall** (§2.4.2); ihr **live**
  Nachweis — der Canary-Zähler im echten Lauf — steht mit dem Live-Lauf aus.
* **Nicht** kontrollierbar vom Runner: die **Katalogsonden** des Hosts
  (`catalog.stencil.so`, `coding-intl.dashscope.aliyuncs.com`, …, §2.4.2).
  Sie gehen **auch** im gültigen Fall hinaus, tragen **keine** Credential
  und sind **kein** Providerrequest.
* **Keine** E3-Freigabe, kein Pin, kein Release-Marker, keine Änderung an
  produktiven OMP-Konfigurationen, keine Änderung an `packages/**`.

---

## 10. Der Implementierungsstand

### 10.1 Der Implementierungs-Digest

```
d11b8a712530b479cca280aa0e711ca9b2b1a66960125d132aedb70ba520c169
```

Quelle: `implementationDigest()` aus `scripts/tk14-r39-minimax-live.mjs` —
SHA-256 über Pfad und Bytes jeder Datei aus `R39_CODE`, in der registrierten
Reihenfolge (eine fehlende Datei zählt mit **leeren** Bytes). Der Wert ist hier
**gemessen** eingetragen: er wird **nach** **jeder** Änderung an den
`R39_CODE`-Dateien neu berechnet und **nicht** von Hand gepflegt. Das gilt auch
für die **Testdatei** `test/tk14-r39-minimax-live.test.mjs` — sie gehört zu
`R39_CODE`, deshalb ändert sich der Digest **mit** ihr (der neue Nachweis
R39/15 — der Abbruch zwischen den Armen — hat den Digest verschoben; der
Nachweis **R39/16** — das fail-closed der Routing-Vorprüfung — hat ihn
**erneut** verschoben: die Test-Naht und der Nachweis des Kind-Gesprächs
stehen in der `R39_CODE`-Datei `scripts/tk14-r39-minimax-live.mjs` **und** in
der Testdatei). Der Nachweis **R39/17** — der **Verwurf** der `models.yml`
und der **eigene Platzhalter-Name** des Kindes — hat ihn ein **drittes**
Mal verschoben. Eine Änderung **nur** an dieser Doku-Datei lässt den Digest
**unverändert**: die Dokumentation ist **keine** `R39_CODE`-Datei.

### 10.2 Die `R39_CODE`-Dateien

```
scripts/tk14-r39-adopt-release.mjs
scripts/tk14-r39-guard-relay.mjs
scripts/tk14-r39-minimax-live.mjs
scripts/tk14-r39-release.mjs
fixtures/tk14-r39-live-extension.ts
test/tk14-r39-release.test.mjs
test/tk14-r39-guard-relay.test.mjs
test/tk14-r39-minimax-live.test.mjs
```

### 10.3 `packages/**` — nicht angefasst

Diese Arbeit hat **keine** Datei unter `packages/**` verändert. Der
`git diff --stat -- packages/`-Stand im Working Tree stammt aus einem
**vorbestehenden** Arbeitsstrang, nicht aus R39: die mtimes der geänderten
Paketdateien liegen am **19./20.11.**, und im Diff über `packages/` kommt
**keine** `r39`-Zeile vor (gemessen: `git diff -- packages/ | grep -c r39`
⇒ `0`).

### 10.4 Die Bindung an die Credential

Der Digest im Freigabeartefakt `artifacts/tk14-r39/release-pin.json` ist der
**SHA-256 des `MINIMAX_API_KEY`-Werts** (getrimmt). In R38 war der Pin
ebenfalls ein Digest, aber der **Token selbst** war die Freigabe-Währung; in
R39 ist der **Provider-Key** die Credential, und der Pin muss sie binden.

* **Live erzwungen** (`scripts/tk14-r39-minimax-live.mjs`,
  `R39_LIVE_CODES.RELEASE_KEY_MISMATCH` ⇒ `MCO_R39_LIVE_RELEASE_KEY_MISMATCH`):
  bei Abweichung startet der Lauf **nicht** — Abbruch **vor** dem ersten
  Providerrequest; die Note nennt beide Digests **nur abgekürzt**.
* **Offline nicht erzwungen**: für die Testautorität `test-authority` greift
  die Prüfung **nicht** — ein Testartefakt trägt einen **beliebigen** Digest.
* Der **Verbrauchsmarker** trägt weiterhin **nur den Digest**
  (`scripts/tk14-r39-release.mjs`, `R39_RELEASE_LEDGER_DIR`); der **Rohwert**
  erscheint weder im Artefakt noch im Journal noch im Report noch in der
  Kommandozeile.
* Der **Rohwert** wird auch von der Adoption **nicht** entgegengenommen:
  `adoptReleasePin()` nimmt ausschließlich den Digest
  (`scripts/tk14-r39-release.mjs`).
