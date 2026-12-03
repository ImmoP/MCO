# TK-14 — Machbarkeit: MCO-V1-Live-Test auf dem **nativen** OMP-MiniMax-Provider

**Stand:** 21.11.2026 · **Bezug:** R38-v2 (`docs/development/tk14-r38-v2-release.md`), OMP `omp/18.22.0`
**Abrechnungsannahme:** am 21.11.2026 **korrigiert** (§0.1) · **Nachtrag:** gemessene Befunde vom 21.11.2026 (§10)
**Providerrequests durch diese Arbeit:** **0** — alle Nachweise liefen gegen `127.0.0.1`
(auch die Messung des **Verwurf-Falls** (§10.2-Nachtrag): die **11**
Verbindungsversuche des Kindes nach `api.minimax.io` wurden von einem
**Loopback-Proxy** abgefangen — **null** Byte haben MiniMax erreicht)
**Neue E3-Freigabe:** **keine** · **`RELEASE_TRUST_BASIS`:** `null` (unverändert)
**Historische Release-Marker:** unverändert (`artifacts/tk14-r38/*`, `.runtime/r38/*`)
**Produktive OMP-Konfiguration:** unverändert (alle Läufe in isoliertem `HOME`/`APP_DATA`/`PI_CODING_AGENT_DIR`)
**Produktcode (`packages/**`):** unverändert

---

## 0. Ergebnis in vier Sätzen

1. **Ja, der native OMP-MiniMax-Provider kann MCO-V1 tragen** — mit *unverändertem* Adapter: die Kompression, die Referenz und der Restore funktionieren über den nativen `minimax`-Provider genauso wie über den Manifest-Router.
2. **Der native Provider liefert strukturiertes Tool-Calling** — native Anthropic-`tool_use`-Blöcke, nicht das owned `<minimax:tool_call>`-Dialect; der Adapter braucht dafür keine Änderung.
3. **Der Preis ist ein neuer Relais-Kern:** die „maximal vier echte Providerrequests"-Garantie entsteht nur, wenn **wir** den Socket besitzen — OMPs eigener Anthropic-Transport wiederholt fehlgeschlagene Requests selbst (gemessen: **11** Upstream-Requests auf einen 429), und das lässt sich über die Session-Retry-Policy **nicht** abschalten.
4. **Die Abrechnungsklasse ändert sich nicht:** der Direktpfad benutzt **denselben Subscription-Key** wie die Manifest-Route; die Abrechnung bleibt flach und quota-basiert. Es gibt deshalb **keine** monetarisierbare Token-Einsparung — gemessen wird der **Tokenverbrauch**, und die Katalog-Listenpreise (input 0,30 / output 1,20 USD je Mio. Token, cacheRead 0,06) sind **nur ein hypothetischer Gegenwert**, kein Abrechnungsmaß.

---

## 0.1 Korrektur der Abrechnungsannahme (21.11.2026)

| | Fassung | Datum |
|---|---|---|
| **alt** (falsch) | „Die Abrechnung ändert sich grundlegend: der direkte API-Key ist Pay-per-Token … Dieselbe Token-Einsparung ist auf dem Direktpfad monetarisierbar." | Fassung vom 21.11.2026, vor der Korrektur |
| **neu** (richtig) | Der Direktpfad benutzt **denselben Subscription-Key** wie die Manifest-Route; die Abrechnungsklasse bleibt **subscription / flach / quota-basiert**. Es gibt **keine** monetarisierbare Token-Einsparung: gemessen wird der **Tokenverbrauch**; die Katalog-Listenpreise sind **nur ein hypothetischer Gegenwert**, kein Abrechnungsmaß. | 21.11.2026 |

Die Korrektur beruht auf einer ausdrücklichen Festlegung des Menschen: der
erfolgreich getestete direkte MiniMax-Zugang verwendet **ausdrücklich** den
Subscription-Key und **keinen** separaten Pay-as-you-go-Key. Die alte
Formulierung ist hiermit **gegenstandslos**; sie wird nicht stillschweigend
ersetzt, sondern in diesem Abschnitt weiter genannt. Alle betroffenen
Stellen (§0 Punkt 4, §1.1, §4.3, §5.2, §6, §7.2, §8) sind angepasst.

---

## 1. Der native MiniMax-Provider: wie er hängt

### 1.1 Katalog und Zugang

| Größe | Wert | Quelle |
|---|---|---|
| Provider-ID | `minimax` | Katalogzeile `minimax` → `api.minimax.io` |
| API | `anthropic-messages` | Katalogzeile `minimax`/`minimax-code`/`minimax-cn` |
| Basis-URL | `https://api.minimax.io/anthropic` | Katalogzeile `minimax` |
| Modell-ID (Wirt) | `minimax/MiniMax-M3` | `omp models minimax --json` (Runtime 18.22.0) |
| Modell-ID (Draht) | `MiniMax-M3` | im Request-Body gemessen (`"model": "MiniMax-M3"`) |
| Zugang | `MINIMAX_API_KEY` (Provider-Env) | `providers.md` Env-Variable-Tabelle |
| Preis (Katalog) | input 0,30 / output 1,20 USD je Mio. Token; cacheRead 0,06 | Katalogzeile `minimax`/`MiniMax-M3` |
| Kontext | **512 000**, maxTokens 128 000 | Katalogzeile `minimax`/`MiniMax-M3` |
| Thinking | `anthropic-adaptive`; `effortMap` low/medium/high → `adaptive` | Katalogzeile; im Body gemessen: `thinking: {"type":"adaptive"}`, `output_config` **null** |

Gemessen am Runtime `omp/18.22.0` (Katalog aus `~/.omp/agent/models.db`, Tabelle `model_cache`, read-only gelesen):

```
minimax → MiniMax-M3: api=anthropic-messages, baseUrl=https://api.minimax.io/anthropic,
           cost {input 0.3, output 1.2, cacheRead 0.06}, contextWindow 512000, maxTokens 128000
minimax-code → dieselben Modelle, aber eigener Provider (Token Plan)
```

> **Korrektur (21.11.2026):** Die frühere Angabe „Kontext 1 000 000" in
> dieser Tabelle ist **überholt**. Der Katalogeintrag in
> `~/.omp/agent/models.db` weist `contextWindow: 512000` aus (gemessen,
> read-only). Die übrigen Größen (`maxTokens 128000`, `thinking
> ["low","medium","high"]`, `cost`) sind unverändert.

Die Katalogzeile ist **unverändert dieselbe**, die auch der Manifest-Router unter `minimax/MiniMax-M3-subscription` bedient — nur der **Zugangsweg** unterscheidet sich (§6); die Abrechnungsklasse bleibt dieselbe (§0.1).

### 1.2 Strukturiertes Tool-Calling: native, nicht im Dialect

Zwei Läufe, jeweils gegen einen Loopback-Mock mit `baseUrl`-Override auf `127.0.0.1`:

| `tools.format` | Tool-Schema im Body | In-Band-Dialect | System-Prompt |
|---|---|---|---|
| `native` | `[{name, description, input_schema, cache_control}]` | **nein** | kein `# Tools`-Katalog |
| `auto` (Default) | `[{name, description, input_schema, cache_control}]` | **nein** | kein `# Tools`-Katalog |

Der Request enthält `tools` als **native Anthropic-Funktionsschemas** (`input_schema`), und der Mock antwortete mit `content_block_start{type:"tool_use"}` → OMP hat daraus einen strukturierten Werkzeugaufruf gemacht, das Werkzeug ausgeführt und das Ergebnis im Folgeturn als `tool_result` zurückgespielt.

**Konsequenz:** Das owned `<minimax:tool_call>`-Dialect (`omp://toolconv/minimax.md`) ist der Fallback für Modelle mit `supportsTools: false`. Auf dem Anthropic-Messages-Transport von `minimax` ist er **nicht** im Spiel — die Struktur ist echt und provider-nativ.

Der Restore-Pfad ist auf diesem Transport ebenfalls strukturiert: gemessen wurde ein Assistant-Turn mit `thinking`- und `tool_use`-Block, danach ein `tool_result`-Block mit dem wiederhergestellten Original.

---

## 2. Der MCO-Beta-Adapter braucht **keine** Änderung

### 2.1 Der Adapter kennt den Provider nicht

`packages/mco-adapter-omp/src/tk14-local-beta-entry.js` hängt nur an OMP-Events:

* `api.on('tool_result', …)` → `handleToolResult` (Zeile 470)
* `api.registerTool(definition)` für `mco_restore_original` (Zeilen 312–317)
* `api.on('session_start' | 'session_shutdown', …)` (Zeilen 336, 564)

Eine Grep-Suche über `packages/mco-adapter-omp/src` und `packages/mco-core/src` findet **keine** Verwendung von `tk15-benchmark-transport`, `createBenchmarkTransport`, `R15_API_NAME`, `registerProvider`, `fetch(` oder `http(s).request` außerhalb der Transportdatei selbst. Der Adapter liest nur Event-Payload (`isError`, `toolCallId`, `content`, `input`, `toolName`) — keinen Provider, kein Modell, keine Route, keine Token.

### 2.2 Gemessener Nachweis über den nativen Provider

Lauf mit dem **unveränderten** Repo-Fixture `fixtures/tk14-r35-local-beta-native.ts` (ruft `installLocalBeta` aus dem Produktcode auf), gegen den Loopback-Mock auf dem nativen `minimax`-Provider:

| Beobachtung | Wert |
|---|---|
| `installed` / `admitted` / `opened` / `v1` | `true` / `true` / `true` / `true` |
| Beta-Store | eigener Temp-Pfad, **nicht** der produktive |
| `counters.observed / eligible / published` | `2 / 2 / 2` |
| `counters.restoreCalls / restoreSlices / restoreFailures` | `1 / 1 / 0` |
| publizierter Rahmen | 492 Byte, enthält `[mco-ref:…]` |
| Restore-Antwort | **2024 Byte, byte-identisch** zum Original (2024 Byte) |
| produktiver Store | unberührt (Fingerprint vorher/nachher identisch) |

Kompression und Restore verhalten sich über den nativen Provider **identisch** zu R38. Es ist keine einzige Zeile Produktcode zu ändern.

---

## 3. Die vier Sicherheitsanforderungen — und wo sie auf dem Direktpfad brechen

### 3.1 „Maximal vier echte Providerrequests" — **nicht per Konfiguration haltbar**

Gemessen: `retry.enabled=false`, `maxRetries=0`, `modelFallback=false` (identisches Overlay wie R38) gegen einen 429-Mock:

| Mock-Antwort | Upstream-Requests an den Mock |
|---|---|
| 429 | **11** |
| 503 | **8** |
| 400 | 1 |
| 422 | 1 |

Die Session-Retry-Policy (`retry.*`) steuert **nicht** den Transport-Retry: `AnthropicMessagesClient` besitzt einen eigenen Wiederholungszähler (Default 2) und der Anthropic-Provider einen eigenen Loop (Grenze 10). Beide liegen **unterhalb** der Session-Policy und sind über die Session-Retry-Policy **nicht** abschaltbar. Die 429/503-Fälle sind genau die, die R38-v1/v2 getroffen haben.

→ **Folgerung:** Wer den Socket nicht selbst besitzt, kann „höchstens vier echte Providerrequests" nicht durchsetzen, nur nachträglich zählen.

### 3.2 Der Ausweg: Relais **vor** MiniMax statt Transport **statt** MiniMax

Gemessen mit einem zweistufigen Aufbau (OMP → Relais → Mock), Relais-Obergrenze 4:

| Relais-Verweigerung | Upstream-Requests (echt) | Relais-Verweigungen | OMP-Verhalten |
|---|---|---|---|
| `429` | **4** | 2 | lief bis zum Deadline weiter |
| `400` | **4** | 1 | **sofortiger Abbruch** |

Der entscheidende Punkt: OMPs interne Retries treffen nach der Umleitung das **Relais**, nicht mehr MiniMax. Die Zählung „ein Permit = ein Socket" bleibt damit aufrecht erhalten — genau wie in R38, nur mit Anthropic-Wire statt Chat-Completions-Wire.

### 3.3 Anforderungen im Einzelnen

| Anforderung | Erfüllbar? | Wie |
|---|---|---|
| max. 4 echte Providerrequests | **ja**, aber nur mit eigenem Socket | Relais mit Permit-vor-Socket + eigener Obergrenze; Verweigerung mit **400**, damit OMP nicht weiterretryt |
| kein Retry | **ja**, mit derselben Maßnahme | Relais verweigert ab Permit 5; OMP-Retries bleiben auf Loopback |
| kein Fallback | **ja** | `retry.modelFallback=false` + kein `retry.fallbackChains` + Identitätsprüfung (unverändert R36) |
| kein Produktionszugriff | **ja** | isolierte `HOME`/`APPDATA`/`PI_CODING_AGENT_DIR`, `config.jsonc` nur im isolierten Baum, produktiver Store per Fingerprint abgesichert (R35/R38-Muster) |
| eigener Beta-Store | **ja, unverändert** | `installLocalBeta` validiert den Beta-Root gegen den produktiven Store (R35) |

### 3.4 Was am Direktpfad **wegfällt**

* `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` (MCO-eigener Transport) — **nicht mehr im Pfad**. Das ist der eigentliche Gewinn: der Live-Test misst dann OMPs **eigenen** Anthropic-Transport, nicht eine MCO-Nachbildung.
* `fixtures/tk14-r37-live-extension.ts` — registriert den Manifest-Provider; für den Direktpfad unbrauchbar (anderer Provider, andere Wire).
* Das R38-Relais (JSON, `/chat/completions`) — muss für Anthropic-Messages/SSE neu gespiegelt werden.

---

## 4. Tokenmessung: echte Provider-Tokens, Unbekanntes als UNKNOWN

### 4.1 Zwei unabhängige Messungen

| Quelle | Was sie liefert | Wie |
|---|---|---|
| **OMP-Session-Protokoll** (`<agentDir>/sessions/*.jsonl`) | vom Provider gemeldete Tokens pro Assistant-Turn | `message.usage` = `{input, output, cacheRead, cacheWrite, totalTokens, cost}` |
| **Relais** (SSE-Stream des Upstreams) | rohe Upstream-Usage | `message_start.usage.input_tokens`, `message_delta.usage.output_tokens` |

Gemessen am Mock: Session-Protokoll `usage {input:1111, output:21, totalTokens:1132}` — identisch zu den vom Mock gemeldeten `input_tokens`/`output_tokens`. Das Journal ist also eine echte Provider-Messung, **keine** Schätzung.

### 4.2 UNKNOWN statt Null

Der Anthropic-Transport füllt fehlende Usage mit **Nullen**. Genau hier liegt die R38-v1-Verwirrung (429-Permit ohne `usage` → als „gemessen" gezählt). Für R39 gilt daher:

* **gemessen** ⇔ das Upstream-Stream enthielt ein `usage`-Objekt (oder der Upstream-Status war 2xx **und** Usage vorhanden);
* **UNKNOWN** ⇔ kein `usage` im Upstream-Stream (Fehlerantwort, abgebrochener Stream, 204/206);
* `usage: 0` **mit** vorhandenem Upstream-`usage` ist ein Messwert und bleibt `0` — das ist der Unterschied zur R38-v1-Verwechslung.

Umsetzung: das Relais muss das Upstream-SSE **beobachten** (byteweise mitschreiben, nicht parsen), um „kein `usage` gesehen" von „`usage` mit Nullen gesehen" zu unterscheiden. Zweite, unabhängige Instanz: das OMP-Journal. Beide müssen übereinstimmen; Abweichung ⇒ `UNKNOWN`.

### 4.3 Was der Kostensatz ist

`cost` im Journal ist eine **Katalogschätzung** (input 0,30 / output 1,20 USD
je Mio. Token, cacheRead 0,06 für MiniMax-M3), keine Providerrechnung und
**kein Abrechnungsmaß**. Die Kostenklasse bleibt `calculated`; `actual`
bleibt unerreichbar, solange E1 (Abo-/Abrechnungsdaten) nicht erteilt ist.

Weil der Direktpfad **denselben Subscription-Key** benutzt (§0.1, §6), gibt
es auf dieser Route **keine** Dollar-Aussage: weder „Kostenersparnis" noch
„rechnerische Kostenwirkung". Gemessen wird der **Tokenverbrauch**; die
Katalog-Listenpreise sind ein **hypothetischer Gegenwert**. Das ist keine
Eigenschaft der Route, sondern eine Eigenschaft des Belegs.

---

## 5. Kleinste Implementierung

### 5.1 Was **unverändert** bleibt (und warum das sicher ist)

| Datei | Grund |
|---|---|
| `packages/mco-adapter-omp/src/**` | Adapter ist provider-unabhängig (§2.1) |
| `packages/mco-core/src/**`, `packages/mco-config/src/**` | Kern + Config ändern sich nicht |
| `scripts/tk14-r38-live.mjs`, `scripts/tk14-r38-release.mjs` | historische Marker; R38-Digest `ce54a3df…` bleibt gültig |
| `scripts/tk14-r36-model-identity.mjs` | `checkModelIdentity`, `bindingOverlay`, `providerOf`, `wireModelOf` werden **wiederverwendet**, nur mit neuer Route-Konstante |
| `fixtures/tk14-r35-local-beta-native.ts` | Adapter-Anbindung ohne Provider — als Vorlage brauchbar |

**Nur neue Dateien**, keine Änderung an gepinnten Bytes (Stand 21.11.2026 —
umgesetzt, siehe `docs/development/tk14-r39-minimax-native-provider.md`):

```
scripts/tk14-r39-minimax-live.mjs        neuer Live-Runner (Spiegel von R38, andere Route)
scripts/tk14-r39-release.mjs             neue Release-Bindung, eigene Release-Id, eigener Pin
scripts/tk14-r39-adopt-release.mjs       Adoption, ausschließlich durch einen Menschen
fixtures/tk14-r39-live-extension.ts      installLocalBeta — **kein** registerProvider
scripts/tk14-r39-guard-relay.mjs         Guard-Relay (Anthropic-Messages, SSE-Passthrough, Permit-vor-Socket)
test/tk14-r39-minimax-live.test.mjs      Offline-Tests (nur Loopback)
```

### 5.2 Der Route-Umriss

```js
// scripts/tk14-r39-minimax-live.mjs — umgesetzt (Stand 21.11.2026)
export const R39_ROUTE = Object.freeze({
  model: 'minimax/MiniMax-M3',      // Wirt-ID
  provider: 'minimax',
  wireModelId: 'MiniMax-M3',         // Draht-ID
  endpoint: 'https://api.minimax.io/anthropic/v1/messages',
  accessModel: 'subscription',       // ← derselbe Subscription-Key, flach/quota-basiert
  reasoning: true,
});
```

Der Provider selbst kommt aus OMPs Katalog; die `models.yml` im isolierten Agent-Verzeichnis überschreibt **ausschließlich** die `baseUrl` (auf das Guard-Relay), nennt in `apiKey:` den **Namen** der Platzhalter-Variablen (`MCO_R39_PLACEHOLDER_KEY`) und setzt `compat.supportsContextManagement: false`. Der Platzhalter kommt **ausschließlich** aus der Kind-Umgebung; `MINIMAX_API_KEY` ist im Kind **entfernt** — so bricht der Host **vor** dem Socket ab, falls die `models.yml` verworfen wird (§5.4, R39-Doku §2.4.2). Der echte Key liegt **nur** im Guard. Erlaubt sind in dieser Datei **ausschließlich** `baseUrl`, `apiKey` und `compat` (gemessen, §10.2); `models:`, `discovery:` und `modelOverrides:` sind dort **verboten**. Damit bleibt OMP der Eigentümer von Route, Auth-Schema, Thinking und Tool-Schema.

### 5.3 Das Relais — der einzige neue Kern

Anforderungen (aus §3.2 und §4.2):

1. Permit **vor** dem Upstream-Socket; eigene Obergrenze 4; Permit 5 ⇒ **kein** Upstream-Socket.
2. Verweigerung mit **400** (nicht 429) ⇒ OMP bricht ab, statt erneut zu retryen.
3. Anthropic-Messages-Durchreichung: Pfad `/anthropic/v1/messages`, Header `content-type`, `accept: text/event-stream`, Auth-Header **ersetzen** (der echte Schlüssel liegt **nur** im Guard, nie beim Kind), Streaming-Passthrough byteweise.
4. **Keine** Redirects, **kein** Pool, ein Socket pro Weiterleitung.
5. Upstream-SSE mitschreiben ⇒ `usage`-Objekt vorhanden/fehlend unterscheiden.
6. Upstream-Status **persistieren** (R38-v2-Lücke: Status und Body waren nicht persistiert).

Der Guard ersetzt **beide** Auth-Header — `authorization` **und** `x-api-key` — durch seinen Key und reicht **alle übrigen** Header unverändert weiter (u. a. `anthropic-beta`, `user-agent`, `x-app`); `accept-encoding` wird **entfernt** (der Guard puffert den Antwortstrom nicht und dekodiert keinen Upstream-Body).

### 5.4 Kind-Umgebung ohne echten Schlüssel

`models.yml` im isolierten Agent-Verzeichnis:

```yaml
providers:
  minimax:
    baseUrl: http://127.0.0.1:<port>/anthropic
    apiKey: MCO_R39_PLACEHOLDER_KEY
    compat:
      supportsContextManagement: false
```

Das ist der **wörtliche** Inhalt der Datei, die der Runner schreibt (`modelsYaml()`); `apiKey` nennt den **Namen** der Platzhalter-Variablen — der Host löst den Namen zur Laufzeit auf (gemessen, R39-Doku §2.4.2, M1/M2).

Der echte `MINIMAX_API_KEY` — der **Subscription-Key** — bleibt in der
**Eltern**-Umgebung und liegt **nur** im Guard; das Kind bekommt
`MCO_R39_PLACEHOLDER_KEY=mco-r39-placeholder` (`R39_KEY_PLACEHOLDER`) gesetzt
und **kein** `MINIMAX_API_KEY`. Der Guard ersetzt **beide** Auth-Header
(`authorization` **und** `x-api-key`) beim Weiterreichen durch seinen Key.
Das Kind kennt den echten Schlüssel nicht.

**Warum der eigene Name (Nachtrag, gemessen):** fällt die `models.yml`
aus irgendeinem Grund weg (Schema-Fehler ⇒ „custom providers disabled"),
fällt der Provider auf sein **eingebautes** `baseUrl`
(`https://api.minimax.io`) zurück. Der eingebaute `minimax`-Provider hört auf
`MINIMAX_API_KEY` — ist diese Variable im Kind **nicht** vorhanden, bricht
der Host **vor** dem Socket ab („No API key found for minimax", **null**
Requests). Ohne diese Trennung hat das Kind **11** Versuche nach
`api.minimax.io` gemacht (gemessen, R39-Doku §2.4.2, M3/M4).

### 5.5 Was gegen die R38-Digests zu beachten ist

R38 pinnt `scripts/tk14-r38-*.mjs` und `fixtures/tk14-r37-live-extension.ts`. Ein R39-Runner darf diese Dateien **nicht** anrühren; die neuen Dateien bekommen einen **eigenen** Digest und ein **eigenes** Freigabeartefakt (`artifacts/tk14-r39/release-pin.json`) sowie ein **eigenes** Ledger-Verzeichnis (`.runtime/r39/live-runs`) — getrennt von `.runtime/r38/live-runs/`, damit die verbrauchte R38-Freigabe nicht geerbt wird.

---

## 6. Abrechnungsklasse Direkt-Key vs. Subscription

| Größe | Manifest-Route (R38, freigegeben) | Direkter Zugang (neu) |
|---|---|---|
| Route | `manifest/minimax/MiniMax-M3-subscription` | `minimax/MiniMax-M3` |
| Zugang | Gateway `100.64.0.10:2100`, `auth_type: subscription` | `api.minimax.io/anthropic`, **derselbe Subscription-Key** |
| Abrechnungsklasse | **subscription — flach, quota-basiert** | **subscription — flach, quota-basiert (unverändert)** |
| Was sich unterscheidet | — | **Zugangsweg** (Gateway ↔ Direkt-Endpunkt) und **Kontingentfenster** — **nicht** die Abrechnungsart |
| Messgröße | Tokenverbrauch je Request | Tokenverbrauch je Request — **identische Messgröße** |
| Vergleichbarkeit mit den E3-Armen | — | **andere Route, andere Katalogzeile** ⇒ frühere Token-Arme sind **nicht** direkt vergleichbar |

Drei Konsequenzen, die im Plan ausdrücklich stehen müssen:

1. **Das Modell ist nicht identisch identifiziert.** Der native Katalog führt `MiniMax-M3`; die Manifest-Route führte `minimax/MiniMax-M3-subscription`. Dieselbe Modellfamilie, **andere Katalogzeile** ⇒ **neue E3-Freigabe nötig** (hier keine erteilt). Die Abrechnungsklasse ändert sich dadurch **nicht**.
2. **`minimax-code` ist eine dritte Variante** (Token Plan, eigene Env-Variable, eigene Quotenfenster). Sie ist *nicht* die geprüfte Route, **ungeprüft** und wäre eine eigene Entscheidung.
3. **Der Kostensatz ändert die Aussage der Messung nicht.** Eine Token-Einsparung ist auf **beiden** Routen **keine** Dollar-Einsparung: beide sind flach und quota-basiert. Belegbar ist ausschließlich der **Verbrauch** — weniger Tokens ⇒ weniger Kontingentverbrauch innerhalb des Plans. Formulierungen wie „Kostenersparnis" oder „rechnerische Kostenwirkung" bleiben unzulässig; die Katalog-Listenpreise sind ein **hypothetischer Gegenwert**, kein Abrechnungsmaß.

---

## 7. Plan für den neuen isolierten Live-Test (R39-v1)

### 7.1 Stufe A — Offline-Nachweis (0 Providerrequests)

Gegen einen **eigenen** Loopback-Mock, der den Anthropic-Messages-Vertrag von `api.minimax.io` nachbildet:

| # | Nachweis | Erwartung |
|---|---|---|
| A1 | Modellidentität | `model_change` = `minimax/MiniMax-M3`; Draht-ID `MiniMax-M3`; kein Fallback |
| A2 | strukturiertes Tool-Calling | Request enthält `tools[].input_schema`; Antwort `tool_use` ⇒ OMP dispatcht strukturiert |
| A3 | Beta aktiviert | `installed/admitted/opened/v1` = true, **eigener** Beta-Store, produktiver Store unberührt |
| A4 | Kompression | Rahmen publiziert, `[mco-ref:…]` im Draht |
| A5 | Restore | Antwort byte-identisch zum Original |
| A6 | Request-Obergrenze | Permit 5 ⇒ **kein** Upstream-Socket; Upstream-Zähler exakt ≤ 4 |
| A7 | Verweigerung stoppt OMP | 400-Verweigerung ⇒ Abbruch, keine weitere Weiterleitung |
| A8 | Usage-Klassifikation | Upstream-`usage` vorhanden ⇒ `COMPLETE`; fehlend ⇒ `UNKNOWN`; **nie** 0 als Messwert |
| A9 | Doppelzählung | Journal-Usage und Relais-Usage stimmen überein; Abweichung ⇒ `UNKNOWN` |
| A10 | Isolation | Schreibzugriffe ausschließlich im Temp-Baum; Fingerprint des produktiven Stores identisch |

### 7.2 Stufe B — Live-Lauf (1 Request-Set, neue Freigabe)

* **Eigene** Release-Id, **eigenes** Pin-Artefakt, **eigenes** Ledger, **eigenes** Journal-Verzeichnis; R38-Marker unberührt.
* **Budget: 4 echte Providerrequests** — Vorschlag **2 Requests je Arm** (Arm A: MCO aus, Arm B: MCO an), damit die **Token-Einsparung messbar** wird und die Obergrenze eingehalten bleibt. Das ist die kleinste messbare Form: Request 1 = Modell liest die Fixture, Request 2 = Modell antwortet mit dem (komprimierten oder rohen) Werkzeugergebnis. Die Differenz der **Input-Tokens von Request 2** ist das Messsignal.
* **Kein** Retry, **kein** Fallback: Overlay wie R38 (`retry.enabled=false`, `maxRetries=0`, `modelFallback=false`) + keine Fallback-Ketten; zusätzlich die **Relais-Obergrenze** als harte Grenze.
* **`--acknowledge-cost`**: bestätigt die Freigabe des Laufs. Die Grenze ist der **Kontingentverbrauch** (4 Requests), nicht ein Geldbetrag — die Abrechnungsklasse bleibt **subscription/flach** (§6).
* **Abrechnungs-Hinweis im Bericht**: `accessModel: subscription`; die Katalog-Listenpreise nur als **hypothetischer Gegenwert**, Kostenklasse `calculated`.
* **Kein** E3-Token im Repo, kein Marker vor dem Lauf, kein Produktionszugriff.

### 7.3 Abbruchbedingungen (fail-closed)

* Modellidentität weicht ab ⇒ Abbruch vor der Wertung.
* Upstream-Status ≠ 2xx ⇒ `FAIL`, Status und (redigierter) Upstream-Body persistiert.
* Upstream-Zähler > 4 ⇒ Abbruch, `FAIL` — auch wenn der Lauf inhaltlich erfolgreich war.
* Usage in einer Quelle `UNKNOWN` ⇒ Messung `UNKNOWN`, keine Einsparungsaussage.
* Restore nicht byte-identisch ⇒ `FAIL`.
* Fehlender Beta-Store-Separation ⇒ Abbruch vor dem ersten Request.

---

## 8. Risiken, die offline **nicht** entscheidbar sind

1. **MiniMax-Verhalten auf OMP-Header.** OMP sendet gegen den Anthropic-Messages-Transport u. a. `anthropic-beta: interleaved-thinking-2025-05-14, context-management-2025-06-27`, `x-app: cli`, `anthropic-dangerous-direct-browser-access`, `context_management`-Edits und `cache_control`-Marker auf Tool-/Text-Blöcken. MiniMax dokumentiert `cache_control` für M3/M3.1-Flash als **nicht unterstützt** und `context_management` als **ignoriert**. Ob MiniMax diese Felder ignoriert oder mit 400 ablehnt, ist **offline nicht feststellbar** — der erste Live-Request entscheidet es. Ein 400 wäre kein Provider-Ausfall, sondern ein Kompatibilitätsbefund; dann ist der **erste** Schritt eine Anpassung der Header-Form (z. B. `context_management`/`cache_control` abschalten), nicht ein neuer Anlauf.
2. **Thinking-Signatur.** OMP spielt den Thinking-Block mit `signature: ""` zurück. MiniMax nutzt keine Anthropic-Signaturen; ob ein leeres Signaturfeld akzeptiert wird, ist offline ungeklärt.
3. **Quoten-Semantik.** Ob die **Quoten-Semantik** des Subscription-Keys auf dem Direktpfad dieselbe ist (429 / 2067 / 2056) wie auf der Manifest-Route, ist **offline nicht entscheidbar**. Die Fehlerklassifikation des Relais darf deshalb **nicht** auf MiniMax-Codes verengt werden.
4. **Verbrauch und Kontingent.** Ein 429/503 kann Kontingent des Subscription-Plans verbraucht haben. Weil die Abrechnungsklasse flach und quota-basiert ist, ist die Grenze nicht der Preis, sondern das **Kontingent**: das Budget von 4 Requests ist die Grenze des Laufs. Die Katalog-Listenpreise sind **kein** Abrechnungsmaß.

---

## 9. Was diese Analyse **nicht** behauptet

* **Keine** Providerrequest wurden ausgeführt — alle Zahlen stammen aus Loopback-Mocks und dem lokalen Katalogcache.
* **Keine** Token-Einsparung ist gemessen; §7.1 beschreibt den Nachweis, der sie messen würde.
* **Keine** Kosten-, Kontingent- oder Planbehauptung; E1 und E2 sind unverändert **nicht erteilt**. Die Katalog-Listenpreise sind ein **hypothetischer Gegenwert**, kein Abrechnungsmaß (§0.1, §6).
* **Keine** E3-Freigabe, kein Release-Marker, keine Änderung an produktiven OMP-Konfigurationen oder an `packages/**`.
* Die Zahlen der Katalogzeile (Preis, Kontext, Thinking) gelten für `omp/18.22.0`; eine andere Runtime kann abweichen.

---

## 10. Nachtrag: gemessene Befunde vom 21.11.2026 (Offline, 0 Providerrequests)

Alle Befunde dieses Abschnitts stammen aus **Offline-Messungen**: dem
Loopback-Mock, dem lokalen Katalogcache `~/.omp/agent/models.db` (read-only
gelesen), den OMP-Konfigurationsdateien `models.yml`/`config.yml` im
isolierten `PI_CODING_AGENT_DIR` und dem Produktcode. **0 echte
Providerrequests.**

### 10.1 Der native Provider im Detail

**Katalogzeile** (Quelle: `~/.omp/agent/models.db`, read-only gelesen):

| Größe | Wert |
|---|---|
| Provider | `minimax` |
| Modell | `MiniMax-M3` |
| `api` | `anthropic-messages` |
| `baseUrl` | `https://api.minimax.io/anthropic` |
| `contextWindow` | **512000** |
| `maxTokens` | 128000 |
| `reasoning` | `true` |
| `thinking` | `["low","medium","high"]` |
| `cost` | input 0,3 / output 1,2 / cacheRead 0,06 / cacheWrite 0 |
| Tier | zusätzlich `longContext` |

> **Korrektur (21.11.2026):** Die frühere Angabe „Kontext 1 000 000" in §1.1
> ist damit **überholt** — korrekt sind **512000** (§1.1 ist entsprechend
> angepasst).

**Draht-Form des Requests** (gemessen am Loopback-Mock, OMP 18.22.0):

* Top-Level-Keys: `model, messages, system, tools, metadata, max_tokens, thinking, context_management, stream`
* `model: "MiniMax-M3"`; `max_tokens: 128000`; `thinking: {"type":"adaptive"}`
* `system` ist ein **Array**
* `metadata.user_id` = `{"session_id":"…"}`
* `tools[]`-Einträge der eingebauten Werkzeuge: `name, description, input_schema, cache_control`
* `input_schema`: `type, properties, required, additionalProperties`

**Antwortform** (gemessen am Loopback-Mock): Anthropic-SSE mit `message_start`,
`content_block_start`, `content_block_delta`, `content_block_stop`,
`message_delta`, `message_stop`. Die Usage steht in
`message_start.message.usage` (`input_tokens`, `output_tokens`,
`cache_read_input_tokens`, `cache_creation_input_tokens`) und in
`message_delta.usage.output_tokens`.

`tools.format: native` **und** `auto` erzeugen **denselben** Body (Struktur
identisch). Der Default-Wert für `minimax` wurde **nicht** separat gemessen.

Der Host sendet **`Authorization: Bearer …`** (kein `x-api-key`).

### 10.2 `models.yml` — die Schleife ist Pflicht, und drei Schlüssel sind gefährlich

* `models.yml` im isolierten `PI_CODING_AGENT_DIR` **muss** die `baseUrl` auf
  den Loopback/Guard umbiegen. **Ohne** diese Datei geht der Request an das
  **echte** `api.minimax.io` — gemessen: dort kam eine **401** „login fail:
  Please carry the API secret key in the 'X-Api-Key' field of the request
  header" an.
* Erlaubt sind **ausschließlich** `baseUrl`, `apiKey` und `compat`.
  **Verboten** sind `models:`, `discovery:` und `modelOverrides:`:
  * `models:` und `discovery:` **entkoppeln** den Provider vom Loopback —
    gemessen: der Request landete beim **echten** MiniMax;
  * ein **ungültiges** `modelOverrides` verwirft die **gesamte** `models.yml`
    (Fehler „models.yml validation failed — custom providers disabled") und
    damit ebenfalls die Umleitung.
* **Nachtrag (21.11.2026, gemessen — R39-Doku §2.4.2):** der **Verwurf**
  ist real — mit `MINIMAX_API_KEY` im Kind versuchte das Kind **11×**
  `api.minimax.io` (mit **Platzhalter**-Key, ohne echte Credential). Der
  **Schutz** ist der **eigene Name** der Platzhalter-Variablen
  (`MCO_R39_PLACEHOLDER_KEY` in `apiKey:`) **plus** das **Fehlen** von
  `MINIMAX_API_KEY` im Kind: der eingebaute Provider findet **keinen** Key
  und der Host bricht **vor** dem Socket ab („No API key found for
  minimax", **null** Requests). Ein **unbekannter** `compat`-Schlüssel ist
  dagegen **harmlos** — er ist nur eine Warnung („Unknown compat key …
  configuration still loaded") und verwirft die Datei **nicht**.
* `compat.supportsContextManagement: false` (in `models.yml`) lässt
  `context_management` **verschwinden** und den `anthropic-beta`-Header auf
  `interleaved-thinking-2025-05-14` schrumpfen — **ohne** den Katalogeintrag
  zu verändern (byte-identisch intakt: `maxTokens 128000`,
  `thinking ["low","medium","high"]`, `contextWindow 512000`, `cost`).
* `providers.cacheRetention: none` **in `config.yml`** entfernt **alle**
  `cache_control`-Marker (System- **und** Message-Blöcke); der Rest des
  Bodies bleibt byte-gleich. Grund: MiniMax unterstützt `cache_control` für
  M3 nicht, und OMP hat einen Selbstheilungs-Retry („endpoint rejected
  cache_control, retrying without prompt-cache breakpoints"), der einen
  **zusätzlichen** Upstream-Request erzeugen und das Budget auffressen würde.
  `PI_CACHE_RETENTION=none` wirkt identisch.
* **Nicht** verwendet werden: `compat.disableAdaptiveThinking` (nur über
  `models.yml` erreichbar, macht `budget_tokens` invariant 1024 und ändert
  das Modellverhalten), `modelOverrides`, `models:`, `discovery:`.

### 10.3 Die beiden A/B-Arme — gemessene Semantik

* **MCO an:** das Restore-Werkzeug `mco_restore_original` wird vom Host **auch
  dann** angeboten, wenn `--tools=bash` gesetzt ist (es ist
  `loadMode: 'essential'`); `tools[]` = `["bash","mco_restore_original"]`.
  **MCO aus:** `tools[]` = `["bash"]`. Die Arme haben also **verschiedene**
  Werkzeugkataloge — ein **dokumentierter Konfund** der Token-Differenz.
* `--tools=bash,mco_restore_original` bei MCO **aus** ⇒ der Host bricht mit
  **Exitcode 2** ab („Error: Unknown tool in --tools: mco_restore_original. …")
  und **ohne** jeden Providerrequest. ⇒ **Arm A darf nur `--tools=bash`
  bekommen.**
* Die Beta-Zulassung hängt an `getAllTools()` (dem **registrierten**
  Katalog), **nicht** am *angebotenen* Werkzeugkatalog: mit `--tools=bash`
  wird `mco_restore_original` trotzdem registriert, und die Beta meldet
  `registered/admitted/opened: true`.
* **Wire-Belege:** MCO an ⇒ der `tool_result` des Folge-Requests beginnt mit
  `[mco-v1 chunks=c0,c2 lines=1-7,15-21 bytes=475/2026` (734 Byte, enthält
  `[mco-ref:`) und enthält **beide** Ausreißer `svc-003`/`4.0000` und
  `svc-017`/`3.4991`. MCO aus ⇒ derselbe `tool_result` ist **roh** und
  **byteidentisch** zum Original (2026 Byte).
* **Der Byte-Vergleich gegen die Fixture ist notice-tolerant und
  benannt.** Der Host hängt an das Ergebnis eines `bash`-Aufrufs seinen
  **eigenen** Zeitvermerk `\n\nWall time: N.NN seconds\n`, wenn der Befehl
  **≥ 1000 ms** gedauert hat — das ist die **Maschinenlast**, nicht die
  Nutzlast und nicht MCO. Der Vergleich benutzt die **Produktfunktion**
  `compareToolResultBytes()` (`packages/mco-adapter-omp/src/tk14-tool-result-bytes.js`)
  und meldet **benannt**: `identical` **oder** `payload_plus_wall_time_notice`
  sind beide die rohe Nutzlast; der zweite Zustand **benennt** den
  Zeitvermerk, **nichts** wird stillschweigend normalisiert, und
  `different_length`/`different_bytes` bleiben rot. Der Text des
  Werkzeugergebnisses kommt aus dem **OMP-Session-Journal** (`role:
  "toolResult"`, `toolName`, ein `content`-Block des Typs `text`).
* **Restore über den nativen Anthropic-Wire end-to-end belegt:** der
  Restore-Aufruf (aus der `reference` im Rahmen) liefert im nächsten Request
  einen zweiten `tool_result` mit **2026 Byte**, byteweise identisch zum
  Original (`Buffer.equals` gegen die geschriebene Fixture geprüft); Zähler
  `restoreCalls: 1`, `restoreSlices: 1`, `restoreFailures: 0`. Auch dieser
  Vergleich ist **notice-tolerant und benannt** (siehe oben): der Restore
  liefert die Fixture — unter Last **plus** den Zeitvermerk des Hosts
  (gemessen: 2051 Byte, Status `payload_plus_wall_time_notice`), denn der
  Store hat genau diese Bytes persistiert — der Restore liefert, was
  persistiert wurde.

### 10.4 Die V1-Auswahl ist deterministisch und prompt-unabhängig

Mit der echten Produkt-Auswahl (`createV1Selection`) ist der Rahmen für die
2026-Byte-Fixture in **allen** geprüften Prompt-/Intent-Varianten
**byteidentisch**: `chunks=c0,c2 lines=1-7,15-21`, Auszug 475 Byte, Rahmen
708 Byte, `originalBytes 2026`; ausgewählt `c0` (Zeilen 1–7) und `c2` (Zeilen
15–21), übrig bleiben 7 Chunks. Grund: die Auswahl folgt der **Salience**
(Tukey-Fence über `ERROR_RATE`/`ERRORS`, Zeilen 5 und 19), **nicht** dem
Prompt.

### 10.5 Das Request-Budget — die kritische Prüfung

* Zwei **echte** Requests je Arm sind **genug** für strukturiertes
  Tool-Calling (Request 1 = `tool_use`, Request 2 = Antwort mit dem
  Werkzeugergebnis) und für die Kompressionsmessung (Request 2 trägt in Arm A
  2026 Byte roh, in Arm B 734 Byte Rahmen ⇒ **messbare** Token- **und**
  Byte-Differenz).
* Zwei Requests je Arm sind **nicht** genug für einen **live**
  Restore-Roundtrip: der Restore braucht in Arm B einen **dritten** Request.
  2 + 3 = **5** echte Upstream-Requests, also **über** dem genehmigten Budget
  von 4. Das Budget wird **nicht** erhöht; ein live Restore-Nachweis ist damit
  **nicht Teil** des Laufs und wird als **nicht gemessen** ausgewiesen, während
  der Restore **offline** byte-identisch belegt ist.
* Das Budget wird **strukturell** durchgesetzt: der Guard verweigert den
  Permit **vor** dem Socket (HTTP 400, Marker), je Arm 2, insgesamt 4. OMP
  wiederholt von sich aus (gemessen: **11** Upstream-Requests auf einen 429) —
  deshalb der eigene Socket.
* **Der erste Providerfehler beendet den Arm** (R39, gehärtet): der Guard
  weist jeden weiteren Request **vor** dem Socket mit
  `MCO_R39_UPSTREAM_ERROR` ab (kein Forward, kein weiterer Upstream-Kontakt),
  und der Runner startet **keinen** weiteren Arm — `verdict: FAIL`,
  `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`. Ein Upstream-Fehler kostet
  damit **genau einen** Socket; ohne diese Regel hätte der zweite Arm noch
  **eigene** Requests erzeugt.

### 10.6 Risiken, die **offline** nicht entscheidbar sind

* Ob MiniMax `thinking: {"type":"adaptive"}` akzeptiert (die Form des **vom
  Menschen erfolgreich getesteten** Direktzugangs) — nur ein Live-Request
  kann das entscheiden.
* Ob MiniMax `cache_control` ablehnt (dokumentiert als nicht unterstützt für
  M3) — der Live-Pfad entfernt die Marker deshalb **vorher**, damit kein
  Selbstheilungs-Retry das Budget auffrisst.
* Ob MiniMax die **leere Thinking-Signatur** akzeptiert, die OMP im Replay
  mitsendet.
* Ob die **Quoten-Semantik** des Subscription-Keys auf dem Direktpfad
  dieselbe ist (429 / 2067 / 2056) wie auf der Manifest-Route.
* Dass OMP **ohne** `models.yml` an das echte Provider-Endpoint geht — der
  Live-Runner muss die Umleitung **vor** dem ersten Request beweisen
  (Routing-Vorprüfung gegen einen lokalen Canary).

### 10.7 Die Bindung der Freigabe an die Credential

Der Pin von R39 ist der **SHA-256 des `MINIMAX_API_KEY`-Werts** (getrimmt) —
kein Digest eines Tokens wie in R38, wo der Token selbst die
Freigabe-Währung war. Live vergleicht der Runner den Digest des benutzten
Keys mit dem gepinnten Digest und verweigert den Start mit
`MCO_R39_LIVE_RELEASE_KEY_MISMATCH`
(`scripts/tk14-r39-minimax-live.mjs`, `R39_LIVE_CODES.RELEASE_KEY_MISMATCH`);
für den Offline-Pfad (`test-authority`) greift die Prüfung nicht. Der
**Rohwert** erscheint nirgends: nicht im Artefakt
`artifacts/tk14-r39/release-pin.json`, nicht im Journal, nicht im Report,
nicht in der Kommandozeile — der Verbrauchsmarker trägt nur den Digest
(`scripts/tk14-r39-release.mjs`). **Implementiert, live nicht gemessen** (0
Providerrequests).

---

## 11. Quellen

**Repository**

* `scripts/tk14-r38-live.mjs:179-196` — Route und Budget; `:1235-1268` — Kind-Spawn; `:1755-1779` — `classifyUsage` (UNKNOWN-Disziplin)
* `scripts/tk14-r38-release.mjs` — Release-Bindung, Autoritäten, Adoption
* `scripts/tk14-r36-model-identity.mjs:106,121,152-162,217-296` — `providerOf`, `wireModelOf`, `bindingOverlay`, `checkModelIdentity`
* `packages/mco-adapter-omp/src/tk14-local-beta-entry.js:312-317,339,470,565` — Tool-Registrierung, `tool_result`-Hook, `session_start`/`session_shutdown`
* `packages/mco-adapter-omp/src/tk12-reference-adapter.js:496` — `handleToolResult`
* `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` — der MCO-eigene Transport (im Direktpfad nicht mehr benutzt)
* `fixtures/tk14-r35-local-beta-native.ts` — Adapter-Anbindung ohne Provider
* `fixtures/tk14-r37-live-extension.ts` — Provider-Registrierung des Manifest-Routers

**OMP-Dokumentation**

* `omp://providers.md` — Env-Variable `MINIMAX_API_KEY`, Provider-Auswahl
* `omp://toolconv/minimax.md` — owned `<minimax:tool_call>`-Dialect als Fallback bei `supportsTools: false`
* `omp://provider-quirks.md` — MiniMax über `anthropic-messages`; `reasoningDeltasMayBeCumulative`; Token-Plan-Usage nur für `minimax-code`
* `omp://provider-compat-reference.md` — Compat-Flags, Tool-Schema-Konvertierung
* `omp://non-compaction-retry-policy.md` — `retry.*` steuert die **Session**-Ebene, nicht den Transport
* `omp://models.md` — `baseUrl`/`apiKey`-Override je Provider in `models.yml`
* `omp://session.md` — `message.usage` im Session-Protokoll

**MiniMax (Hersteller)**

* `platform.minimax.io/docs/api-reference/text-anthropic-api` — Anthropic-Kompatibilität, `tools`/`tool_use`/`tool_result`, `thinking`, `max_tokens`, `tool_choice` nur `auto`, `cache_control` nicht unterstützt für M3/M3.1-Flash
* `platform.minimax.io/docs/api-reference/text-chat-anthropic` — vollständige Parameterliste, `context_management` ignoriert

**Gemessen (Loopback, 0 Providerrequests)**

* native Provider-Konfiguration, Thinking, Wire-Form, Tool-Schema, Restore-Byte-Gleichheit, Transport-Retry (11 bei 429 / 8 bei 503), Relais-Obergrenze (Upstream exakt 4), Verweigerungsstatus 400 ⇒ Abbruch
* Katalogzeile `minimax`/`MiniMax-M3` aus `~/.omp/agent/models.db` (read-only): `contextWindow 512000`, `maxTokens 128000`, `thinking ["low","medium","high"]`, `cost {0.3/1.2/0.06/0}` (Nachtrag §10.1)
* Request-/Antwortform des nativen Providers am Loopback-Mock: Top-Level-Keys, `system` als Array, `metadata.user_id`, `tools[].input_schema`, Anthropic-SSE, Usage in `message_start`/`message_delta` (§10.1)
* `models.yml`-/`config.yml`-Wirkung: `compat.supportsContextManagement: false`, `providers.cacheRetention: none`, `PI_CACHE_RETENTION=none`, 401 „login fail …" ohne Umleitung (§10.2)
* Arm-Semantik: `tools[]` je Arm, Exitcode 2 bei unbekanntem Werkzeug, `[mco-v1 chunks=c0,c2 lines=1-7,15-21 bytes=475/2026` (734 Byte), roher `tool_result` (2026 Byte), Restore byteweise identisch (§10.3)
* `createV1Selection`: Rahmen 708 Byte, `chunks=c0,c2`, prompt-unabhängig (§10.4)
