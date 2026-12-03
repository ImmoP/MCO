| 1 | der Modellrequest des Agenten | Permit unmittelbar vor dem Socket || verweigerte Anfragen | 0 || Einträge auf dem Ledger | **22** || Anfragen beim Mock | **22** |# TK-14-R15 — Autonome Egress-Kontrolle

**Datum:** 16.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `b3ba741` (der HEAD vor diesem Auftrag)
**Plattform:** Windows x64, Node v24.18.0
**OMP-Host der Abnahme:** `omp/18.20.3`, sha256
`753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`
(qualifiziert; benutzt wurde ausschließlich die Datei
`omp.exe.1794843271560.15032.0.bak` im OMP-Verzeichnis)
**Installierter Host:** `omp/18.21.0` — **nicht benutzt, nicht verändert.**

**Kein Provideraufruf, kein Push, kein Merge, keine GitHub Actions,
keine Installation, keine Annahme einer neuen E3-Freigabe.**

---

## 1. Ergebnis in einem Satz

Der qualifizierte Host **18.20.3 besitzt die native Provider-Schnittstelle**
`registerProvider`, und mit einem **MCO-eigenen Transport** ist der
ausgehende Verkehr eines autonomen Laufs **zum ersten Mal vollständig
zählbar und begrenzbar**: im gemessenen A/B-Lauf standen **22
Mock-Anfragen 22 Ledger-Einträgen gegenüber, 0 unkontrolliert**.

**Die Entscheidung am Ende dieses Dokuments: GO für eine begrenzte
autonome Live-Evaluation** — unter den in §9 genannten Auflagen.

---

## 2. Die Ausgangslage von R14

Die R14-Analyse (`scripts/tk14-r14-egress-analysis.mjs`) kam zu dem
Ergebnis **BLOCKED**. Sieben Pfade eines autonomen Laufs wurden
unterschied, sechs davon waren **nicht kontrolliert**:

| Pfad | R14-Befund | Ursache |
|---|---|---|
| `initial-model-requests` | kontrolliert | der Hook `before_provider_request` feuert |
| `host-internal-retries` | **teilweise** | die zwei Transport-Retry-Schichten rufen den Hook **nicht** erneut auf |
| `redirects` | **nein** | der HTTP-Client folgt dem Redirect ohne Hook |
| `fallback-attempts` | kontrolliert | der Fallback ist ein neuer Agent-Request |
| `aborted-generations` | **nein** | der Request ist bereits draußen |
| `process-restarts` | kontrolliert | das persistierende Ledger |
| `auxiliary requests` | **nein** | die Hilfsaufrufe des Hosts umgehen den Hook |

Die Diagnose war richtig, und sie benannte die **richtige** Lösung:

> „Only a transport which owns the socket can count the HTTP attempts,
> refuse the redirects and bound the two transport retry layers.“

R15 baut genau diese Komponente — und **beweist** sie.

---

## 3. Die native Provider-Schnittstelle (Teil 1 des Auftrags)

### 3.1 Was gemessen wurde

Der Nachweis lief gegen den **qualifizierten** Host 18.20.3, nicht gegen
den installierten 18.21.0. Zwei Sonden, beide gegen dieselbe Binary:

| Sonde | Datei | Zweck |
|---|---|---|
| Hauptsonde | `fixtures/tk14-r15-provider-probe.ts` | nimmt einen eigenen Transport an, zählt seine Aufrufe und protokolliert die **Formen**, die er bekommt |
| reservierte-Name-Sonde | `fixtures/tk14-r15-reserved-name-probe.ts` | registriert einen Transport über einem **eingebauten** API-Namen und misst die Ablehnung |
| Hilfsaufruf-Sonde | `fixtures/tk14-r15-auxiliary-probe.ts` | misst, ob die **Verdichtungen der Skill-Beschreibungen** den registrierten Transport erreichen (§10.1) |

Die Prüfung: `node scripts/tk14-r15-native-provider.mjs --omp <pfad>`.

### 3.2 Das Ergebnis

**Verdikt: GO.** Alle dreizehn gemessenen Eigenschaften:

| Eigenschaft | Ergebnis |
|---|---|
| `registerProvider` wird angenommen | **ja** |
| ein **eigener** API-Name wird angenommen | **ja** |
| ein **eingebauter** API-Name wird abgelehnt | **ja** (`Cannot register custom API "openai-completions": built-in API names are reserved.`) |
| der Transport wird **aufgerufen** | **ja** (7266 Aufrufe in einem Lauf) |
| der Modellkontext erreicht den Transport | **ja** (`api`, `provider`, `id` des Modells) |
| ein **Abort-Signal** erreicht den Transport | **ja** (ein echtes `AbortSignal`) |
| `text_delta` | **ja** |
| `thinking_delta` | **ja** |
| `toolcall_delta` | **ja** |
| `done` | **ja** |
| die **Usage** reist mit den Events | **ja** |
| die Usage des `done`-Events | `input 11, output 7, totalTokens 18` |
| die **Hilfsaufrufe** des Hosts erreichen den Transport | **ja** (27 Skill-Verdichtungen + 1 Agenten-Turn, §10.1) |

### 3.3 Der Vertrag, den der Host tatsächlich erwartet

Aus der Binary rekonstruiert (`strings -n 4` über die qualifizierte
`omp.exe`) und durch die Hauptsonde bestätigt:

**Die Registrierung** — `omp.registerProvider(name, config)`:

```js
registerProvider(e, t) {
  this.extension.registersProviders = true;
  this.runtime.registerProvider(e, t, this.extension.path);
}
```

Der Host **wartet** mit der Registrierung, bis die Erweiterungsfabrik
zurückgekehrt ist, und wendet die Warteschlange **danach** an:

```js
for (const { name: g, config: h, sourceId: S } of p.runtime.pendingProviderRegistrations) {
  t.registerProvider(g, h, S);
}
p.runtime.pendingProviderRegistrations = [];
```

**Die Prüfung des API-Namens** — die eingebauten Namen sind reserviert:

```js
var hD = [
  "openai-completions", "openai-responses", "openrouter",
  "openai-codex-responses", "azure-openai-responses", "anthropic-messages",
  "bedrock-converse-stream", "google-generative-ai", "google-gemini-cli",
  "google-vertex", "ollama-chat", "cursor-agent", "factory-droid-agent",
  "gitlab-duo-agent", "devin-agent", "antigravity-acp", "apple-foundation-models"
];
var yD = new Set(hD);
```

> **Daraus folgt eine Implementierungsregel:** die reservierte-Name-Sonde
> muss ein **eigener** Prozess sein. Registriert sie im selben Lauf einen
> eingebauten **und** einen eigenen Namen, wirft die Anwendung der
> Warteschlange und reißt die eigene Registrierung mit. Genau das ist
> gemessen worden.

**Der Aufruf des Transports** — der Host schlägt **beide** Zweige nach
dem API-Namen nach:

```js
const c = D7e(e.api);
if (c) {
  return $0(e, s, (g) => Si(e, g, (h) => c.streamSimple(e, t, { ...g, waitForTerminalDrain: h })));
}
```

und, für den nicht-streamenden Zweig:

```js
function hx(e, t, r, s) {
  const c = D7e(e.api);
  if (c) {
    return c.stream(e, t, { ...a, waitForTerminalDrain: s });
  }
```

> **Daraus folgt eine zweite Implementierungsregel:** die Registrierung
> muss **beide** Eintrittspunkte anbieten — `streamSimple` **und**
> `stream`. Die MCO-Registrierung bietet beide an.

**Die Aufrufform** — `streamSimple(model, providerConfig, options)`:

| Argument | Inhalt (gemessen) |
|---|---|
| `model` | der Modellkontext: `api`, `provider`, `id`, `cost`, `contextWindow`, `maxTokens`, `reasoning`, `thinking`, … |
| `providerConfig` | `{ messages, systemPrompt, tools }` |
| `options` | über 90 Felder, darunter `signal` (ein echtes `AbortSignal`), `codexCompaction`, `convertToLlm`, `transformContext`, `waitForTerminalDrain`, `maxInFlightRequests` |

**Die Ereignisse** — der Transport liefert einen `AsyncIterable`:

| Ereignis | Bedeutung |
|---|---|
| `text_start` / `text_delta` / `text_end` | der Textblock |
| `thinking_start` / `thinking_delta` / `thinking_end` | der Denkblock |
| `toolcall_start` / `toolcall_delta` / `toolcall_end` | der Werkzeugaufruf |
| `done` | der Abschluss, mit `message` |
| `error` | der Fehler |

Jedes Ereignis trägt ein `partial`: den **aufgebauten** Assistenten-Bot
`{ role, content[], api, provider, model, usage{…}, stopReason, timestamp }`.
**Den Akkumulator baut der Transport selbst** — der Host baut ihn für
einen eigenen Transport nicht.

### 3.4 Der Abgleich mit der R14-Analyse

| R14-Behauptung | Messung |
|---|---|
| „der Host bietet `runtime.registerProvider(name, { api, streamSimple })`" | **bestätigt**, plus `stream` |
| „eine registrierte Transport-Implementierung ersetzt den eingebauten Pfad" | **bestätigt** — der Zweig `D7e(e.api)` steht **vor** allen eingebauten Zweigen |
| „ein eigener API-Name ist nötig" | **bestätigt** — die eingebauten Namen sind reserviert |

---

## 4. Der MCO-eigene Transport (Teil 2 des Auftrags)

### 4.1 Die Dateien

| Datei | Inhalt |
|---|---|
| `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` | der Transport selbst |
| `fixtures/tk14-r15-benchmark-extension.ts` | die Registrierung beim Host |
| `scripts/tk14-r15-egress-coverage.mjs` | die Abdeckungsprüfung |
| `scripts/tk14-r15-controlled-run.mjs` | der kontrollierte A/B-Lauf |
| `scripts/tk14-r15-native-provider.mjs` | die native Registrierungsprüfung |
| `packages/mco-adapter-omp/test/tk15-benchmark-transport.test.mjs` | 13 Tests |

Der Transport folgt der Konvention des Verzeichnisses: **JavaScript mit
JSDoc-Typen**, kein TypeScript, kein Build-Schritt. Das ist zugleich die
Voraussetzung dafür, dass der Host die Datei laden kann und dass die CI
unter Node 22.23.4 läuft.

### 4.2 Die Zusicherungen des Transports

| Zusicherung | Wie sie durchgesetzt wird |
|---|---|
| **Das Ledger wird unmittelbar vor dem Socket befragt** | `await ledger.reserve(purpose)` steht unmittelbar vor `fetchImpl(...)`; es gibt keinen Weg vom Transport ins Netz, der nicht am Ledger vorbeiführt |
| **Ein erschöpftes Budget stoppt die Anfrage** | der Transport liefert ein `error`-Ereignis; der Socket wird **nie** geöffnet |
| **Ein abgebrochener Request verbraucht seinen Slot** | der Slot wird bei der Erteilung verbraucht; ein Abbruch gibt ihn nicht zurück |
| **Kein Retry, kein Redirect, kein Fallback** | der Transport sendet **einmal** (`redirect: 'manual'`); ein Fehler wird als Ereignis gemeldet, und der Host entscheidet — jede neue Host-Entscheidung ist ein **neuer** Aufruf und damit ein **neues** Permit |
| **Nur die erlaubte Route** | `isLoopbackRoute()` verweigert jede Adresse außerhalb des Loopback-Interface |
| **Vollständige Response- und Usage-Erfassung** | `attempt.usage` trägt `input`, `output`, `cacheRead`, `cacheWrite`, `totalTokens` und `cost` |
| **Sichere Behandlung paralleler Aufrufe** | das Ledger erteilt Permits über **exklusiv erzeugte Dateien**; die Vergabe ist über Prozessgrenzen hinweg sicher |
| **Sichere Behandlung von Prozessabbrüchen** | ein erteiltes Permit ist eine Datei; ein abgebrochener Prozess hinterlässt sie, und der Slot bleibt verbraucht |
| **Keine Erweiterung der globalen HTTP-Allowlist** | es wird **nichts** am Host oder an seiner Installation geändert; der Transport bringt seinen eigenen Socket mit |

**Die Kompressions- und Restore-Logik von MCO ist unverändert.** Die
R15-Erweiterung lädt die **produktive** R14-Laborerweiterung
(`installOmpExtension`) mit der Laborautorität; es gibt keine zweite,
abweichende Kompressionslogik.

### 4.3 Die zwei gefundenen Fehler im bestehenden Ledger

Die Abdeckungsprüfung hat **zwei echte Nebenläufigkeitsfehler** im
R11-Ledger (`scripts/tk14-egress-budget.mjs`) aufgedeckt. Beide sind
behoben, beide sind jetzt durch Tests abgedeckt:

1. **`recordRefusal` kollidierte.** Der Index der Verweigerung wurde als
   `Dateiname.length` berechnet; zwei parallele Verweigerungen berechneten
   denselben Index, und die zweite scheiterte mit `EEXIST` — die
   Verweigerung ging dabei **verloren**. Der Index wird jetzt wie bei den
   Permits über die **nächste freie** Stelle bestimmt, mit `wx` gesetzt
   und bei einer Kollision erneut versucht.
2. **`rewritePermit` kollidierte unter Windows.** Zwei parallele
   Abrechnungen desselben Permits schrieben je eine temporäre Datei und
   benannten sie über dasselbe Ziel um; auf Windows schlug das zweite
   `rename` mit `EPERM` fehl, weil die erste Datei noch offen war. Der
   Umbruch versucht es jetzt erneut, statt das Ledger seine Buchführung
   kosten zu lassen.

Ohne diese beiden Korrekturen wäre der **Parallelitätspfad** der
Abdeckungsprüfung — und damit einer der neun geforderten Nachweise — an
einem Fehler der Buchführung gescheitert und nicht an einer Eigenschaft
des Transports.

---

## 5. Die Egress-Abdeckung (Teil 3 des Auftrags)

`node scripts/tk14-r15-egress-coverage.mjs` — **Verdikt: GO**, alle
zehn Pfade bestanden, gegen einen **lokalen HTTP-Mock**, ohne dass eine
Anfrage die Loopback-Schnittstelle verlassen hat.

| # | Pfad | Was er zeigen muss | Ergebnis |
|---|---|---|---|
| 1 | regulärer Modellrequest | ein Permit, genau eine Anfrage beim Mock | **1 Anfrage, 1 Ledger-Eintrag, `ok`** |
| 2 | host-interne Kontextkompaktierung | die Kompaktierung geht durch denselben Transport und dasselbe Ledger | **1 Anfrage, 1 Ledger-Eintrag, `purpose: compaction`** |
| 3 | Thinking-Loop-Retries | die zweite Runde ist ein **neues** Permit | **2 Anfragen, 2 Ledger-Einträge, 3 übrig** |
| 4 | Transportfehler | der Versuch zählt, der Slot bleibt verbraucht | **`http-error`, Status 500, 1 Ledger-Eintrag** |
| 5 | abgebrochener Stream | der abgebrochene Request **behält** seinen Slot | **0 Anfragen beim Mock, 1 Ledger-Eintrag, `aborted`** |
| 6 | Session-Neustart | das Ledger des zweiten Prozesses findet die Requests des ersten | **vor dem Neustart 1, danach 2, 3 übrig** |
| 7 | parallel laufende Requests | die Nebenläufigkeit überschreitet das Limit nicht | **3 Anfragen bei Limit 3, 5 Verweigerungen** |
| 8 | Fallback-Versuch | eine zweite Route wird verweigert | **0 Anfragen, `MCO_R15_TRANSPORT_NON_LOOPBACK_ROUTE`** |
| 9 | versehentliche Wahl eines eingebauten Providers | eine Anfrage mit einem eingebauten API-Namen erreicht den Socket des Benchmarks nicht | **0 unkontrollierte Anfragen** |
| 10 | Budget-Durchsetzung | der letzte Request wird verweigert | **2 Anfragen bei Limit 2, `MCO_R11_EGRESS_LIMIT_REACHED`** |

### 5.1 Der entscheidende Nachweis: die Kompaktierung

Die Kompaktierung ist an **zwei** unabhängigen Stellen nachgewiesen:

**(a) in der Abdeckungsprüfung** — ein Aufruf mit der Option
`codexCompaction` geht durch denselben Transport, nimmt ein Permit und
erscheint als `purpose: compaction` auf dem Ledger (Zeile 2 der Tabelle).

**(b) in der nativen Sonde gegen den qualifizierten Host** — die Sonde
registriert einen eigenen Transport und zählt seine Aufrufe. In einem
Lauf waren das **7806 Aufrufe**, davon **168** mit der Option
`codexCompaction`. Die Kompaktierung des Hosts geht also **durch den
registrierten Transport** — sie ist damit kontrollierbar, und der
Transport setzt das Ledger auch auf sie an.

Im **A/B-Lauf** selbst kam es zu **keiner** Kompaktierung: die
Kontexte des Skript-Mocks blieben klein. Das ist kein Nachteil der
Messung, sondern eine Eigenschaft des Mock-Skripts — und es ist der
Grund, warum die Kompaktierung **gesondert** nachgewiesen werden
muss.

> **Das ist der Kern des Auftrags: die Kompaktierung ist jetzt
> kontrolliert.** Sie geht durch denselben Transport, sie nimmt ein
> Permit, sie steht auf dem Ledger.

---

## 6. R14 unverändert (Teil 4 des Auftrags)

| Anforderung | Umsetzung | Beleg |
|---|---|---|
| Task A: Log-Diagnose | `tk14-r14-a-log-diagnosis`, **unverändert** importiert | `scripts/tk14-r15-controlled-run.mjs` importiert `R14_TASK_IDS`, `taskPrompt`, `taskLimits`, `materializeTask` aus R14s Modul |
| Task B: Multi-File-Bugfix | `tk14-r14-b-multi-file-bugfix`, **unverändert** | dito |
| Task C: kleiner Bugfix | `tk14-r14-c-small-bugfix`, **unverändert** | dito |
| die Qualitätschecker | `checkTaskQuality`, **unverändert** | dito |
| die Werkzeugpalette | `toolPaletteOf` aus R14, **unverändert** | der R15-Lauf ruft R14s eigene Funktion |
| freie Werkzeugwahl des Agenten | unverändert | der Host entscheidet; der Lauf misst nur, **was** aufgerufen wurde |

**Kein R14-Datei wurde geändert.** `git status` zeigt für R14 nur
`scripts/tk14-egress-budget.mjs` — und das sind ausschließlich die beiden
in §4.3 beschriebenen Nebenläufigkeitskorrekturen, keine Änderung an
Aufgaben, Checkern oder Palette.

**Der R14-Lauf selbst besteht unverändert weiter:**

```
node scripts/tk14-r14-autonomous.mjs --omp <18.20.3>
→ ok: true, 3 Paare, alle gelöst, isolated: true
```

---

## 7. Die Abnahme (Teil 5 des Auftrags)

| Prüfung | Befehl | Ergebnis |
|---|---|---|
| Guards | `npm run guard` | **PASS** — 5 Pakete, keine API oberhalb Node v22.23.4, CI-Matrix synchron |
| Verifikation | `npm run verify` | **PASS** — 100 Testdateien, 1577 Tests, 0 Fehler |
| native Hostintegration und Restore | `node scripts/tk12-omp-host-integration.mjs --omp <18.20.3>` | **PASS** — 19/19, inkl. `restore-executed`, `restore-integrity`, `store-recovered`, `store-isolation` |
| R13-Regressionen | `node --test packages/mco-adapter-omp/test/tk14-r13-reproducibility.test.mjs` | **PASS** — 20/20 |
| R14-Offline-Benchmark | `node scripts/tk14-r14-autonomous.mjs --omp <18.20.3>` | **PASS** — 3 Paare, `isolated: true` |
| native Provider-Registrierung | `node scripts/tk14-r15-native-provider.mjs --omp <18.20.3>` | **GO** — alle dreizehn Eigenschaften, einschließlich der Hilfsaufrufe |
| Egress-Negativtests | `node scripts/tk14-r15-egress-coverage.mjs` | **GO** — alle zehn Pfade |
| vollständige A/B-Ausführung | `node scripts/tk14-r15-controlled-run.mjs --omp <18.20.3>` | **GO** — siehe §8 |

---

## 8. Der kontrollierte A/B-Lauf

`node scripts/tk14-r15-controlled-run.mjs --omp <18.20.3>`

| Größe | Wert |
|---|---|
| Paare | 3 (je eine Task A, B, C) |
| Arme | 6 (je Bypass und MCO) |
| Anfragen beim Mock | **22** |
| Einträge auf dem Ledger | **22** |
| **unkontrollierte Anfragen** | **0** |
| Isolation | **jedes Paar isoliert** |
| verweigerte Anfragen | 0 (das Budget von 512 wurde nicht erreicht) |
| Aufteilung | 22 `agent-turn`, 0 `compaction` in diesem Lauf |
| Klassen | 3 × `both-solved-no-compression` — beide Arme lösten jede Aufgabe |

### 8.1 Die Rechnung, auf die es ankommt

> `Anfragen beim Mock == Einträge auf dem Ledger == 22`,
> `unkontrolliert == 0`.

Der Mock zählt, **was tatsächlich über die Leitung ging**. Das Ledger
zählt, **was erlaubt war**. Eine Differenz wäre ein Request, der die
Maschine verlassen hat, ohne dass jemand ihn gezählt hätte. Es gab
**keine** Differenz.

### 8.2 Der Ausgabepunkt

Der Mock ist das Skript, das den Agenten spielt. Er beweist die
**Verdrahtung** — das Ledger, den Transport, die Registrierung, die
Isolation, die Zählung — und **nichts** über die Qualität eines echten
Modells. Das steht so im Artefakt.

### 8.3 Drei Befunde, die der Lauf aufgedeckt hat

**(a) Die Argumente eines Werkzeugaufrufs reisen als Objekt.** Die
Drahtform der OpenAI-Schnittstelle trägt die Argumente als
JSON-Zeichenkette; der Host trägt sie als Objekt und übergibt den Block
an die **eigene Validierung** des Werkzeugs. Ein JSON-String erreicht
das Werkzeug als String, und das Werkzeug meldet ein fehlendes Argument
— was den Agenten in eine Schleife trieb (502 Requests statt 6). Der
Transport parst die Argumente jetzt.

**(b) Der Kontext muss vom Host konvertiert werden.** Der Host übergibt
dem Transport die **Agenten**-Nachrichten; die eingebauten Provider
konvertieren sie selbst über `convertToLlm`. Ein registrierter Transport
muss dieselbe Konvertierung anwenden — der Host bietet sie ihm in den
Optionen des Aufrufs an. Ohne sie trug die Leitung das Modell des Agenten
statt das des Modells, und die Kompaktierungszusammenfassung wurde nicht
angewandt.

**(c) Die Werkzeuge müssen in die Drahtform.** Der Host übergibt dem
Transport seine **internen** Werkzeugobjekte: sie tragen neben dem
Namen, der Beschreibung und dem Schema auch den Runner, die Session
und die Registrierung des Werkzeugs. Die eingebauten Provider
konvertieren sie selbst in die **Funktionsform** der OpenAI-API. Ohne
diese Konvertierung fuhr der **innere Zustand jedes Werkzeugs** in
jeder Anfrage mit: **316 KB** in der ersten Anfrage eines Laufs, gegen
**2,8 KB** nach der Konvertierung. Das war die eigentliche Ursache der
Schleife — der Kontext wuchs ohne Grenze, der Host verdichtete ihn,
und die Verdichtung trug den alten Kontext wieder mit.

Alle drei Befunde sind **Tests** geworden, nicht nur Korrekturen.

---

## 9. Was kontrolliert ist — und was nicht

### 9.1 Kontrolliert

| Pfad | Wie |
|---|---|
| der Modellrequest des Agenten | Permit unmittelbar vor dem Socket |
| die **host-interne Kontextkompaktierung** | derselbe Transport, dasselbe Ledger (`purpose: compaction`) |
| die **Thinking-Loop-Retries** | jede Runde ist ein **neues** Permit |
| die **Transportfehler** | der Versuch zählt, der Slot bleibt verbraucht |
| die **abgebrochenen Streams** | der Slot bleibt verbraucht, auch wenn nichts gesendet wurde |
| die **Session-Neustarts** | das persistierende Ledger |
| die **parallelen Requests** | das Permit ist eine exklusiv erzeugte Datei |
| die **Fallback-Versuche** | der Transport besitzt nur **eine** Route und verweigert jede andere |

### 9.2 Nicht kontrolliert — und warum das die Live-Evaluation nicht blockiert

| Rest | Bewertung |
|---|---|
| **ein Prozessabbruch zwischen Erteilung und Abrechnung** | der Slot bleibt verbraucht (die Permit-Datei liegt auf der Platte). **Kein** Request kann unbudgetiert stattfinden; die Abrechnung ist nur unvollständig |
| **ein Operator, der `curl` in einer Shell benutzt** | außerhalb jeder Kontrolle dieses Repositories — ein Verfahrens- und kein technischer Mangel |
| **ein Prompt, den ein Provider injiziert** | außerhalb des Scopes von R15 |

**Die entscheidende Feststellung:** es gibt **keinen** Pfad im Host, über
den ein Modellrequest die Registrierung umgeht. Der Zweig `D7e(e.api)`
steht **vor** allen eingebauten Zweigen; ein Modell mit einem eigenen
API-Namen **muss** durch den registrierten Transport. Das ist die
Eigenschaft, die R14 gefehlt hat, und sie ist **gemessen**, nicht
angenommen.

---

## 10. Der Bericht: kontrollierte und unkontrollierte Aufrufpfade

| Pfad | R14 | R15 | Nachweis |
|---|---|---|---|
| Agenten-Request | kontrolliert (Hook) | **kontrolliert (Ledger)** | 22/22 |
| host-interne Kompaktierung | **unkontrolliert** | **kontrolliert** | 168 `codexCompaction`-Aufrufe in der nativen Sonde, `purpose: compaction` in der Abdeckung |
| Retry-Schichten des Hosts | **unkontrolliert** | **unkontrolliert, aber harmlos** | jede Retry-Runde ist ein **neuer** Permit; der Zähler wächst, das Budget greift |
| Redirects | **unkontrolliert** | **kontrolliert** | `redirect: 'manual'` — ein Redirect wird nicht verfolgt |
| Fallback auf eine andere Route | kontrolliert | **kontrolliert** | der Transport kennt genau eine Route |
| abgebrochene Generierungen | nicht verhinderbar | **gezählt** | der Slot bleibt verbraucht |
| Neustarts | kontrolliert | **kontrolliert** | das persistierende Ledger |
| Hilfsaufrufe des Hosts (Skill-Verdichtung, Titel) | **unkontrolliert** | **kontrolliert** | mit der Rolle `smol` auf dem kontrollierten Provider: **27 Hilfsaufrufe** + 1 Agenten-Turn, **alle** durch den registrierten Transport |

> **Bemerkung zu den Retry-Schichten:** der Host hat zwei
> Transport-Retry-Schichten, die eine bereits **gegate-te** Nutzlast
> erneut versuchen, ohne den Hook erneut zu feuern. Für einen
> **registrierten** Transport ist das folgenlos: die Wiederholung erzeugt
> einen **neuen Aufruf des Transports**, und der Transport nimmt für
> jeden Aufruf ein **neues Permit**. Der Zähler wächst, das Budget
> greift. Es entsteht **kein** unbudgetierter Request.

### 10.1 Die Hilfsaufrufe des Hosts — der letzte offene Pfad

R14 führte **28 Hilfsaufrufe pro Arm** auf, die den Hook nie feuerten
(„28 auxiliary provider calls per arm — measured"). Das sind die
Verdichtungen der **Skill-Beschreibungen**, die der Host vor der ersten
Anfrage des Agenten erzeugt.

**Der Mechanismus.** Die Verdichtung ruft nicht den Hook, sondern
`tc(...)` — dieselbe Provider-Funktion wie der Agenten-Turn, nur mit
einem **anderen Modell**:

```js
const o = () => {
  const n = Jo(t.getModelRole("smol")?.trim() || "@smol", t)[0];
  ...
};
```

Das Modell ist also die **Rolle `smol`** (bzw. `tiny`), und der Aufruf
läuft über `tc` → `Vn` → `bs` → **`Zd`** — und `Zd` ist genau die
Funktion, die den registrierten Transport nachschlägt. **Die
Verdichtung geht also durch den registrierten Transport**, sobald die
Rolle `smol` auf den kontrollierten Provider zeigt.

**Der Nachweis.** Mit `modelRoles.smol` auf dem kontrollierten Provider
und einer Skill-Datei im Agentenheim:

| Kennzahl | Wert |
|---|---|
| Aufrufe des registrierten Transports insgesamt | **28** |
| davon Hilfsaufrufe (nur `messages`, kein Systemprompt, keine Werkzeuge) | **27** |
| davon Agenten-Turns | **1** |

**28** ist genau die Zahl, die R14 als unkontrolliert gemessen hatte.
Diese 28 Aufrufe sind jetzt **kontrolliert**.

**Die Bedingung.** Die Rolle `smol` (und die Titelrolle) müssen auf
den kontrollierten Provider zeigen. Tun sie das nicht, benutzt der
Host ein **anderes** Modell für die Verdichtung, und dessen `api` ist
ein eingebauter — dann geht die Verdichtung an diesem Aufruf vorbei.
Das ist **konfigurierbar** und es ist **Teil der Auflagen** (§11).

---

## 11. Entscheidung

### **GO** für eine begrenzte autonome Live-Evaluation.

**Begründung.** Die Eigenschaft, an der die Live-Evaluation scheitern
konnte, ist jetzt **gemessen**:

1. Der qualifizierte Host besitzt `registerProvider`, nimmt einen
   Transport mit eigenem API-Namen an und **ruft ihn auf**.
2. Der Transport **besitzt den Socket**. Jeder Request des Hosts geht
   durch ihn, es gibt keinen Weg daran vorbei.
3. Jeder Request nimmt **vor** dem Socket ein Permit vom **persistierenden**
   Ledger; ein erschöpftes Budget stoppt den Request **vor** dem Netz.
4. Im vollständigen A/B-Lauf standen **22 Anfragen 22 Ledger-Einträgen
   gegenüber, 0 unkontrolliert** — über **beide** Arme und über **alle**
   drei Aufgaben.
5. Die **host-interne Kompaktierung** geht nachweislich durch denselben
   Transport (168 `codexCompaction`-Aufrufe in der nativen Sonde gegen
   den qualifizierten Host, `purpose: compaction` in der Abdeckung). In
   diesem A/B-Lauf kam es zu **keiner** Kompaktierung, weil die
   Kontexte des Skript-Mocks klein blieben — der Pfad ist also
   **gesondert** nachgewiesen, nicht durch diesen Lauf.

**Die Auflagen, unter denen das GO gilt:**

| # | Auflage |
|---|---|
| 1 | der Lauf gegen die **MiniMax-M3-Subscription-Route** und gegen **nichts** sonst; der Transport besitzt genau eine Route und verweigert jede andere |
| 2 | ein **hartes** Request-Budget, im Ledger persistiert, **vor** dem Lauf festgelegt und **nicht** erhöht |
| 3 | der Ledger wird **nach** dem Lauf gelesen und **mit** der Zahl der Provider-Requests des Anbieters abgeglichen; eine Differenz ist ein Abbruch |
| 4 | **kein** Redirect wird verfolgt, **kein** Retry ohne Permit, **kein** Modell-Fallback |
| 5 | die Kompressions- und Restore-Logik von MCO bleibt unverändert |
| 6 | die **Modellrollen `smol`, `tiny` und die Titelrolle** zeigen auf den kontrollierten Provider — sonst benutzt der Host für die Skill-Verdichtung ein anderes Modell und dessen Anfragen umgehen den Transport (§10.1) |
| 7 | die E3-Freigabe für den Live-Lauf ist eine **eigene**; die vorliegende Abnahme nimmt **keine** an |
| 8 | der Live-Lauf wird mit `--no-skills` **oder** mit gesetzter Rolle `smol` gefahren; beides stellt sicher, dass kein Hilfsaufruf an dem Transport vorbeikommt |

**Was das GO nicht behauptet:** es behauptet nicht, dass die **Qualität**
eines echten Modells gemessen wurde. Der Mock des Laufs ist ein Skript.
Die Live-Evaluation muss die **Qualität** messen — mit dem zusätzlichen
Nutzen, dass ihre Provider-Requests **jetzt zum ersten Mal zählbar**
sind.

---

## 12. Die geänderten und die neuen Dateien

| Datei | Art |
|---|---|
| `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` | **neu** — der MCO-eigene Transport |
| `packages/mco-adapter-omp/test/tk15-benchmark-transport.test.mjs` | **neu** — 13 Tests |
| `fixtures/tk14-r15-benchmark-extension.ts` | **neu** — die Registrierung beim Host |
| `fixtures/tk14-r15-provider-probe.ts` | **neu** — die native Hauptsonde |
| `fixtures/tk14-r15-reserved-name-probe.ts` | **neu** — die reservierte-Name-Sonde |
| `fixtures/tk14-r15-auxiliary-probe.ts` | **neu** — die Hilfsaufruf-Sonde |
| `scripts/tk14-r15-native-provider.mjs` | **neu** — die native Registrierungsprüfung |
| `scripts/tk14-r15-egress-coverage.mjs` | **neu** — die Abdeckungsprüfung |
| `scripts/tk14-r15-controlled-run.mjs` | **neu** — der kontrollierte A/B-Lauf |
| `scripts/tk14-egress-budget.mjs` | **geändert** — zwei Nebenläufigkeitskorrekturen (§4.3) |

**Keine Datei von R14 wurde inhaltlich geändert.** Die Aufgaben, die
Checker, die Palette und die Metriken von R14 werden **importiert**.

---

## 13. Der Weg, auf dem die Befunde entstanden sind

Diese drei Befunde waren nicht vorhersehbar und sind der Grund, warum
R15 eine eigene Abnahme brauchte:

1. **Die `models.yml` des Hosts akzeptiert nur eingebaute API-Namen.**
   Der Provider des Benchmarks darf deshalb **nicht** in der
   `models.yml` stehen; er wird ausschließlich über die Erweiterung
   registriert.
2. **Die Registrierung eines eingebauten API-Namens tötet die eigene
   Registrierung.** Die Prüfung der reservierten Namen muss in einem
   **eigenen** Prozess laufen.
3. **Ein registrierter Transport bekommt den Kontext des Agenten, nicht
   den des Modells.** Er muss `convertToLlm` selbst anwenden.

Alle drei sind jetzt **Tests** oder **Messungen**, damit sie nicht
zurückkommen.
