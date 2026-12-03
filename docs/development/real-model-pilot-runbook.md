# Realmodell-Pilot — Vorbereitung und gesperrter Ablauf

**Status:** **ausführbar — und zuletzt am 16.11.2026 gelaufen.** E3 ist am
15.11.2026 **eingeschränkt** erteilt und am 15.11.2026 dreimal, am
16.11.2026 ein viertes Mal erweitert worden
(`docs/planning/external-approvals.md`): zuletzt **maximal zwei**
A/B-Aufgabenpaare gegen die Subscription-Route
`manifest/minimax/MiniMax-M3-subscription` auf dem Gateway
`http://100.64.0.10:2100/v1`. Der Pilot verweigert weiterhin jeden
authentifizierten Provider-Aufruf, der nicht durch **beide** Freigaben
gedeckt ist. Der Lauf ist beendet; sein Ergebnis und die offenen Punkte
stehen in `docs/development/e3-live-ab-run.md`.

> **Zweiter Lauf am 15.11.2026 (Restore-Fix-Retest).** Unter der
> **erweiterten** E3-Freigabe wurde genau **ein** weiteres A/B-Paar gefahren.
> Der Lauf endete **ohne** Abbruch — aber **ohne** Kompression und **ohne**
> Restore. Er ist damit **kein** Beleg für den Restore-Fix; der Pilot kann
> heute einen Lauf melden, in dem die Kompression **nicht** ausgelöst hat.
> Beleg: `docs/development/e3-live-ab-run.md`, §9–§17.
>
> **Dritter Lauf am 15.11.2026 (Log-Kompression Effectiveness).** Arm A
> brach ab (`PILOT_OMP_FAILED` — der Host erkannte eine Denkschleife des
> Modells), Arm B wurde **nicht** gestartet.
>
> **Vierter Lauf am 15.11.2026 (Token Effectiveness).** Beide Arme liefen
> und **beide** lösten die Aufgabe — aber in Arm B wurde **kein**
> Werkzeugergebnis komprimiert, und der Pilot brach am Gate
> `PILOT_COMPRESSION_UNUSED` ab. In **keinem** der vier Läufe ist die
> **Tokenwirkung** der Kompression belegt. Beleg:
> `docs/development/e3-live-ab-run.md`, §18–§24 und §25–§34.
>
> **Fünfter Lauf am 16.11.2026 (Reproduzierbare Tokenmessung).** Beide Arme
> liefen, und in Arm B hat die Kompression **7-mal gegriffen** — die
> komprimierten Ergebnisse wurden vom Host **empfangen**. Der Pilot brach
> danach am Restore-Gate `PILOT_RESTORE_FAILED` ab; die **nicht gecachten**
> Tokens lagen um **36,8 % unter**, die **Gesamttokens** um **362,4 % über**
> dem Bypass-Arm. Das zweite Paar wurde **nicht** gefahren; die
> Kompressionswirkung ist **nicht belegt**. Die Restore-Prüfung vergleicht
> bei mehreren Originalen im Store gegen das **falsche** Objekt und kann
> einen gesunden Store verwerfen. Beleg:
> `docs/development/e3-live-ab-run.md`, §35–§44.

**Die Route wurde am 15.11.2026 gewechselt.** Die vorher freigegebene Route
`manifest/openai/gpt-5.6-terra-subscription` ist **nicht** mehr freigegeben:
Terra, Luna und Sol teilen **ein** OpenAI-/ChatGPT-Subscription-Kontingent,
das am 15.11.2026 mit `429 usage_limit_reached` geschlossen war. MiniMax M3
gehört einem anderen Anbieter und hat ein eigenes Kontingent.

**Quellen:** `docs/planning/external-approvals.md` (E3),
`docs/research/07-pi-lauffaehigkeit.md §4` (die Live-Ziele L1–L8),
`docs/spec/mco-mvp-spec.md §10.5.3` (Häfen), `§10.7` (Fehlerklassen),
`§10.9` (unzulässige Aussagen), `§5.7` (ein Schreiber pro Backend).

---

## Der Sperrzustand

**E3 — kostenpflichtige API-Aufrufe** ist in
`docs/planning/external-approvals.md` seit dem **15.11.2026** mit dem Status
**`erteilt — eingeschränkt`** geführt: genau ein synthetisches Laborpilot-
Paar gegen genau eine Subscription-Route. Das ist der einzige Ort, an dem
Freigaben geführt werden, und er wird **nur** durch eine ausdrückliche
menschliche Freigabe geändert.

Der Pilot verweigert den Start, solange **nicht beide** Freigaben vorliegen:

 - `--e3-approval <token>` — die technische Freigabeflagge, und
 - `--human-e3-approved` — die dokumentierte menschliche E3-Entscheidung aus
   `docs/planning/external-approvals.md`.

Die technische Flagge allein genügt **nicht**: sie ist ein Laufzeit-Gate,
kein Ersatz für die menschliche Entscheidung. Der Pilot liest den E3-Status
aus dem Freigabedokument **nicht** automatisch; der Aufrufer muss die
dokumentierte Entscheidung ausdrücklich bestätigen.

```bash
# Das ist der Standardzustand: ein Dry-Run, der nichts ruft.
node scripts/real-model-pilot.mjs --dry-run

# Das wird verweigert — kein Provider-Aufruf findet statt.
node scripts/real-model-pilot.mjs \
  --omp /pfad/zu/omp.exe --model gpt-4 \
  --endpoint https://provider.example/v1 --budget-usd 1
# → {"mode":"live","started":false,"code":"PILOT_E3_APPROVAL_REQUIRED","providerCalls":0}
```

Die technische Freigabeflagge kann über die Umgebung kommen, damit ein
CI-Job sie scoped bereitstellen kann, ohne sie in eine Kommandozeile zu
schreiben:

```bash
MCO_E3_APPROVAL=<token> node scripts/real-model-pilot.mjs --human-e3-approved \
  --omp /pfad/zu/omp.exe --model <modell-id> \
  --endpoint https://<provider>/v1 --budget-usd 2.00 --max-requests 20
```

Der vollständige **Offline-Preflight** nutzt ausschließlich einen lokalen
Mock auf `127.0.0.1` und ruft keinen Provider:

```bash
node scripts/real-model-pilot.mjs --offline-preflight \
  --omp /pfad/zu/omp.exe --extension /pfad/zu/labor-extension.ts
```

---

## Was der Pilot tut

### OMP ist der erste Agent

Der Pilot treibt die echte `omp`-Binary. Es wird **kein** anderer Host
zuerst probiert und kein Adapter-Wechsel als Fallback zugelassen: der
Ablauf ist entweder OMP oder er ist nicht.

### Genau eine Modellroute

Ein Provider, ein Modell, ein Tier, **kein** Fallback
(`fallback_index = 0`). Die Route wird **vor** dem Lauf gepinnt und
**nach** jeder Response validiert (§10.5.3). Eine Route-Drift bricht den
Lauf ab (`PILOT_ROUTE_DRIFT`) — sie macht ihn nicht ungültig und lässt
ihn weiterlaufen.

### Isoliertes Agent-Verzeichnis und isolierter Store

Der Pilot legt **drei** temporäre Verzeichnisse an:

| Verzeichnis | Zweck |
| --- | --- |
| Agent-Verzeichnis | das `PI_CODING_AGENT_DIR` des Kindprozesses |
| Store-Verzeichnis | der isolierte `OriginalStore` |
| Arbeitsverzeichnis | die synthetischen Aufgaben |

Der Kindprozess bekommt **keine** Zugangsdaten aus der Umgebung: das
Pilot-Skript reicht nur eine Whitelist von Variablen weiter, und
`OPENAI_API_KEY` & Co. stehen **nicht** darauf. Der produktive
Benutzer-Store wird **nie** benannt.

### Zwei gepaarte Arme

Der Pilot fährt **zwei gepaarte Arme** (§10.5.2):

| Arm | Label | Was passiert |
| --- | --- | --- |
| **A** | `bypass` | MCO verändert den Tool-Result nicht; der Store bleibt leer |
| **B** | `mco` | das Original wird **vor** der Kompression persistiert, dann komprimiert |

Die Arme sind **gepaart**: dieselbe Aufgabe, derselbe Prompt, dieselbe
Route. Jeder Arm bekommt ein **eigenes** Arbeitsverzeichnis, ein
**eigenes** Agentenverzeichnis und ein **eigenes** Store-Verzeichnis,
damit kein Arm den Zustand des anderen sieht und die Reihenfolge das
Ergebnis nicht verfälscht.

Der Schalter ist **technisch**, nicht nur nominell: Arm A ruft OMP **ohne**
`--extension`, Arm B **mit** dem absoluten Pfad der Labor-Extension. Alle
übrigen OMP-Argumente sind identisch, damit der Unterschied im
Request-Wire ausschließlich die Extension ist.

### Harmlose, synthetische Coding-Aufgaben

Die Aufgaben werden vom Pilot **erzeugt**, nicht gelesen: eine kleine,
selbständige arithmetische Hilfsfunktion, die gelesen, an einer
Konstante geändert und erklärt werden soll. Nichts wird heruntergeladen,
nichtsproprietäres verwendet, nichts vom Rechner des Benutzers gelesen.
Der Generator ist abgesichert: keine absolute Pfadangabe, keine URL, kein
Credential.

**Der Dateiinhalt ist ein Listing.** Der Werkzeugergebnis, das der Agent
bekommt, ist ein Quelltext-Listing mit der routinemäßigen Wiederholung,
die ein echtes Listing trägt. Das ist keine Formalie: ein Zweizeiler wäre
**nicht klassifizierbar**, der Dispatcher würde ihn korrekt **nicht**
komprimieren (`§5.3`), und der A/B-Vergleich würde zwei identische Arme
messen. Es ist **dasselbe** Listing, das der Offline-A/B-Beweis gemessen
hat (`scripts/e3-preflight.mjs`, `pilotTask`): 1125 Bytes hinein, 499 Bytes
heraus, Strategie `dense-lines`.

Der Umfang ist **ein bis fünf** Aufgabenpaare und **hart**: ein Wunsch
unter eins wird auf eins gehoben, ein Wunsch über fünf auf fünf gekürzt.
**Ein** Paar ist ein legaler Umfang — der Pilot wird Paar für Paar
gemessen, und ein Lauf, der nach dem ersten Paar endet, hat genau ein Paar
gemessen.

### Die deterministische Prüfung der gelösten Aufgabe

Jede Aufgabe trägt ein **entscheidbares** Kriterium: die Datei, die der
Agent ändern sollte, muss danach den Multiplikator `2` tragen und die
Funktion noch enthalten.

Geprüft wird **die Datei, aus dem Arbeitsverzeichnis zurückgelesen** —
**nicht** die Aussage des Modells. Ein Modell, das Erfolg meldet, ohne
die Datei geändert zu haben, fällt durch.

| Ausgang | Bedeutung | Wirkung |
| --- | --- | --- |
| `solved` | Multiplikator und Funktion stimmen | Arm gilt als gelöst |
| `not_solved` | die Datei ist da, trägt aber nicht das Kriterium | Abbruch (`PILOT_TASK_NOT_SOLVED`) |
| `unreadable` | die Datei ist **verschwunden** | Abbruch (`PILOT_TASK_FILE_UNREADABLE`) |

Der Aufgabengenerator startet **nie** mit dem erwarteten Multiplikator:
eine Aufgabe, die schon vor dem Handeln des Agenten gelöst wäre, würde die
Prüfung bedeutungslos machen.

### Request-Limit und Kostengrenze

Beide sind **Obergrenzen**, keine Schätzungen:

| Grenze | Default | Wirkung |
| --- | --- | --- |
| `--budget-usd` | 2,00 USD | der Lauf **stoppt**, sobald die providergemeldeten Kosten die Grenze erreichen |
| `--max-requests` | 20 | der Lauf **stoppt** nach der zwanzigsten Anfrage |

Der Pilot **erhöht** keine Grenze selbst und **überschreitet** keine.
Das Budget wird ausschließlich aus den **providergemeldeten** Kosten
verrechnet.

Die Obergrenzen gelten **unabhängig vom Erfolg der Coding-Aufgabe**: jeder
abgesetzte Provider-Request wird gezählt und jeder providergemeldete
Kostenwert verrechnet, auch wenn der Arm danach scheitert. Ein **fehlender**
Kostenwert ist nicht null, sondern unverifiziert; der Pilot bricht dann mit
`PILOT_COST_UNVERIFIABLE` fail-closed ab.

**Was die Grenzen nicht sind.** Der Pilot zählt **Agenten-Läufe**, keine
Provider-Requests: `beginRequest()` läuft vor dem Spawn, `settleRequest()`
danach (`scripts/real-model-pilot.mjs:1251-1280`). Die Tool-Turns eines
Laufs und die **HTTP-Retries** des Providers sind darin **nicht**
gezählt, und die Dollargrenze wird **nach** der Antwort ausgewertet, nicht
vor dem Versand.

Damit ist `--budget-usd` eine **Stop-nach-dem-Fakt**-Grenze, keine
finanzielle Obergrenze. Fünf belegte Lücken — Retry, Flatrate,
Nachabrechnung, Hilfsaufrufe und der von beiden Hosts geschluckte
Handler-Fehler — stehen in
`docs/development/e3-preflight-report.md` §3. Für einen echten Lauf ist
deshalb eine **providerseitige** Kostengrenze (`PROVIDER_SIDE_BUDGET_CAP`)
erforderlich; auf OMP zusätzlich `--max-cost` / `session.maxCost`.

### Die Subscription-Route

Eine **Abo-Route** (`flat_rate`) wird anders abgerechnet als eine
nutzungsabhängige Route, und der Pilot behandelt sie entsprechend.

| | `metered` | `flat_rate` |
| --- | --- | --- |
| Dollargrenze | **Pflicht** | **optional** — sie würde nichts begrenzen |
| fehlender Kostenwert | fail-closed (`PILOT_COST_UNVERIFIABLE`) | wird gezählt, der Lauf läuft weiter |
| Request-Limit | Pflicht | Pflicht, **identisch** |
| Kosten-Evidenzklasse | `provider_reported` | `unverifiable_flat_rate` |

Der Grund ist belegt: eine Abo-Route meldet **strukturell 0** als Kosten,
weil sie pauschal abgerechnet wird (`docs/research/05-cost-measurement.md`
§0.1, §2.3). Eine gegen diese Null geprüfte Grenze ist keine finanzielle
Grenze. Deshalb ist die Dollargrenze dort **entbehrlich** — die
Request-Obergrenze bleibt die Grenze, und sie wird unverändert
durchgesetzt.

Der Pilot **rät** das Abrechnungsmodell nicht: er leitet es aus der
Modell-ID ab (`-subscription`, `opencode-go/`, `ollama-cloud/`) und
verweigert den Lauf, wenn eine ausdrückliche Deklaration dem widerspricht
(`PILOT_ACCESS_MODEL_MISMATCH`). Damit kann keine metered Route als
Abo-Route deklariert werden, um die Dollargrenze zu umgehen.

```bash
# Subscription-Route: kein --budget-usd nötig
node scripts/real-model-pilot.mjs \
  --e3-approval <token> --human-e3-approved \
  --omp "C:\\...\\omp.exe" \
  --model manifest/minimax/MiniMax-M3-subscription \
  --access-model flat_rate \
  --endpoint http://100.64.0.10:2100/v1 \
  --max-requests 20
```

### Die HTTP-Ausnahme und ihre Tailscale-Bedingung

Der Pilot verweigert HTTP in einem Live-Lauf (`PILOT_ENDPOINT_NOT_HTTPS`).
Für das Gateway des Pilots gibt es **eine** dokumentierte Ausnahme, und
die Allowlist ist eine Liste von **genau einer** Adresse:

```js
HTTP_ENDPOINT_EXCEPTIONS = [
  { endpoint: 'http://100.64.0.10:2100/v1', peer: '100.64.0.10' },
];
```

Der Vergleich ist **zeichenweise über die ganze Adresse** — Schema, Host,
Port und Pfad. Ein anderer Port, ein anderer Pfad oder ein anderer Host
auf derselben Maschine passen **nicht** als „das Gateway". Die
HTTPS-Prüfung ist damit **nicht** abgeschaltet: jeder andere Endpunkt
bleibt `https:`, und jeder andere `http:`-Endpunkt wird verweigert.

Die Ausnahme gilt nur, solange ein **aktiver** Tailscale-Nachweis sie
trägt (`checkTailscaleRoute`, vor dem ersten Byte, nie zwischengespeichert):

| # | Bedingung | Code bei Verstoß |
| --- | --- | --- |
| 1 | der lokale Knoten ist mit seiner Controlplane verbunden (`BackendState: Running`) | `PILOT_TAILSCALE_UNVERIFIED` |
| 2 | der Peer ist Mitglied **dieses** Tailnets (gleicher MagicDNS-Suffix wie der lokale Knoten) | `PILOT_TAILSCALE_UNVERIFIED` |
| 3 | der Peer ist online **und** aktiv | `PILOT_TAILSCALE_UNVERIFIED` |
| 4 | der Peer **antwortet** auf `tailscale ping` | `PILOT_TAILSCALE_UNVERIFIED` |

Der Nachweis ist **aktiv**: er wird unmittelbar vor dem Lauf geführt, und
eine Prüfung von vor einer Minute beweist nichts über eine Route, die jetzt
erreicht wird. Die Belege des Laufs stehen in
`docs/development/e3-live-ab-run.md`.

### Die isolierte Provider-Konfiguration

Der Pilot schreibt in das **isolierte** Agentenverzeichnis jedes Arms eine
eigene `models.yml` mit **genau einem** Provider und **genau einem**
Modell — der gepinnten Route. Ein zweites Modell (etwa die `auto`-Route)
wäre eine zweite Route, und der Lauf wäre dann keine Messung einer Route.

Der Schlüssel steht **mit Namen** in der Datei (`apiKey: MANIFEST_API_KEY`)
und **nur mit seinem Wert** in der Kindumgebung. Kein Geheimnis steht in
einer Datei. Der Pilot prüft die Session des Arms auf genau diesen Wert:
taucht er im Protokoll auf, endet der Lauf mit `PILOT_SECRET_LEAK`.

### Die Labor-Extension des MCO-Arms

Arm B lädt die Labor-Extension `fixtures/tk14-pilot-lab-extension.ts`. Sie
installiert den **Produktions**-Adapter — keine Labor-Kopie — mit der
**Labor-Autorität** und mit dem isolierten Store des Arms. Die
Produktionsautorität ist von dort aus nicht erreichbar: die Freigabe trägt
die Autorität `laboratory`, und ein Release-Gate verweigert sie.

Die Labor-Autorität **behält** die Daten der Session nach deren Ende
(`retainSessionData`, nur für die Labor-Autorität). Ohne das wäre das
Original zum Zeitpunkt des Restore-Nachweises bereits gelöscht — die
Produktions-Lebensdauer löscht es beim Shutdown.

**Ein fehlender Kostenwert ist kein fehlender Tokenwert.** Die beiden
werden getrennt geführt: `providerReportedUsd` ist `null`, wenn der
Provider keinen Dollarwert meldete, und die Tokenfelder
(`inputTokens`, `outputTokens`, `cacheReadTokens`,
`cacheCreationTokens`) stehen daneben, unabhängig davon. Ein fehlender
Tokenwert bleibt `null` und wird **nicht** durch eine Schätzung ersetzt.

### Der Restore-Nachweis läuft in derselben Session

Die Referenz eines gespeicherten Originals ist an die Session gebunden, die
sie erzeugt hat. Der Restore-Nachweis setzt die Session deshalb **fort**
(`--resume=<session-id>`) und nennt das Restore-Werkzeug beim Start
(`--tools=bash,mco_restore_original`) — der Host prüft die Werkzeugliste,
bevor er die erste Session-Ereignisse verteilt. Eine neue Session würde die
Referenz verweigern, und ein nicht genanntes Werkzeug wäre nicht aufrufbar.

Der Pilot misst die Arme **vor** diesem Nachweis: die Session-Snapshots
stammen aus dem Lauf des Agenten, nicht aus dem Lauf des Nachweises.

### Die gepinnte Route und der Fallback

Die Route wird **vor** dem Lauf gepinnt und **nach** jeder Response
geprüft. Der Agent protokolliert in seiner Session, ob das Modell, das
antwortete, ein **Fallback** war (`resolvedModelIsFallback`). Ein
Fallback bedeutet: die gepinnte Route war nicht die antwortende Route,
die beiden Arme liefen also nicht auf derselben Route — der Lauf wird
abgebrochen.

| Fall | Code |
| --- | --- |
| Fallback auf eine metered Route | `PILOT_ROUTE_FALLBACK_REJECTED` |
| Fallback auf eine Abo-Route | `PILOT_ROUTE_DRIFT` |

Die Hilfsaufrufe des Hosts sind abgeschaltet: `--no-skills` verhindert,
dass OMP jede Skill-Beschreibung **mit dem Modell** zusammenfasst — 28
zusätzliche Provider-Aufrufe je Arm, gemessen. Ohne diese Abschaltung
wären die Provider-Aufrufe eines Arms **nicht** die Turns des Agenten,
und der Request-Zähler würde die wahren Aufrufe nicht abdecken.

### Parallelität, Timeout und Tokenlimit

| Grenze | Wert | Wirkung |
| --- | --- | --- |
| Parallelität | **1** | die Arme laufen nacheinander, die Turns eines Arms ebenso |
| Timeout | 300 s (`--max-time`) | der Host bricht die Session ab |
| Tokenlimit | `null` | die Route legt **keines** fest; `null` heißt "nicht gesetzt" |
| `--max-cost-usd` | `null` | die eigene Kostengrenze des Hosts, **vor** dem Versand |

Das Tokenlimit ist `null`, weil die gemessene Route keines anbietet. Das
ist eine Aussage über die Route, keine Behauptung über das Modell.

### Die Messfelder eines Arms

Jedes Feld steht einzeln; nichts wird zu einer „Tokens"-Zahl
zusammengefasst. Die Quelle der Tokenfelder ist die **Session des
Agenten**: der Host trägt die vom Provider gemeldete Nutzung in die
Assistenten-Nachricht, aus der sie gelesen wird — der Standardausgabe des
Hosts trägt sie nicht.

| Feld | Quelle | Belegtyp |
| --- | --- | --- |
| `inputTokens` | die `usage` der Assistenten-Nachricht | `provider_reported` |
| `outputTokens` | die `usage` der Assistenten-Nachricht | `provider_reported` |
| `cacheReadTokens` | die `usage` der Assistenten-Nachricht | `provider_reported` |
| `cacheCreationTokens` | die `usage` der Assistenten-Nachricht | `provider_reported` |
| `providerTotalTokens` | die vom Provider gemeldete Gesamtzahl | `provider_reported` |
| `tokenStructure.cacheIncludedInInput` | der Vergleich der Summen mit der Provider-Gesamtzahl | `calculated` |
| `totalTokens` / `billableTokens` | abgeleitet aus den vier Feldern | `calculated` |
| `agentTurns` | die Session des Agenten | `measured` |
| `auxiliaryCalls` | die Session des Agenten | `measured` |
| `providerRequests` | die Session des Agenten | `measured` |
| `latencyMs` | die Harness-Zeitmessung | `measured` |
| `solved` | die Datei, aus dem Workspace zurückgelesen | `measured` |
| `restore` | das Restore-Werkzeugergebnis des Hosts | `measured` |
| `route.fallbacks` | die Session des Agenten | `measured` |
| `extension` | der Lebenszyklusbericht der Labor-Extension | `measured` |
| `trace` | die Session des Agenten **und** die Zähler der Extension | `measured` |
| `status` / `abort` | der Abbruch des Arms | `measured` |

### Der Arm-Eintrag und sein Trace (R7)

Der Eintrag eines Arms entsteht **vor** dem Arm und wird bei jeder
Messung gefüllt; **ein** Helfer (`stopArm`) schreibt jeden Abbruch.
Deshalb steht in `tasks[].arms.<arm>` auch dann der **vollständige**
Stand, wenn der Lauf abgebrochen hat — inklusive `usage`, `trace`,
`diagnosis`, `compressionGate`, `quality`, `solution`, `route` und
`restore`.

Der `trace` ist ein **datensparsamer strukturierter Trace** und **kein**
Transkript: er trägt Werkzeugnamen, Argument-**Schlüsselnamen**,
Ergebnislängen, die Kompressionsversuche mit Strategiewahl und
Ablehnungsgründen, die Store-Schreibbestätigungen, die veröffentlichten
Referenzen, die Restore-Aufrufe, die Host-Kompaktierung und die Usage je
Turn. **Nie** trägt er Inhalt, Argumentwerte, eine Store-Referenz oder
ein Credential.

`taskCount` zählt die **fertigen** Paare, `taskCountStarted` die
**begonnenen**. Sie unterscheiden sich genau dann, wenn der Lauf
abgebrochen hat: das Paar wurde so weit gemessen, wie es kam, und der
Bericht sagt das.

Die Bereinigung der Arm-Verzeichnisse läuft **nach** dem Bau des
Berichts: die Beweissicherung kommt zuerst. Beleg:
`docs/development/tk14-r7-evidence-lifecycle.md`.

**Die Tokenstruktur wird vor jeder Summe geklärt.** Der Provider meldet
eine Gesamtzahl; die Frage ist, ob die Cache-Tokens **neben** den
Input-Tokens stehen oder **in** ihnen enthalten sind. Die Gesamtzahl des
Providers entscheidet es: entspricht sie Input + Output + Cache, steht der
Cache neben dem Input; entspricht sie Input + Output, ist er darin
enthalten. `tokenStructure.cacheIncludedInInput` trägt die Antwort, und die
Summen werden erst danach gebildet.

`providerRequests` zählt **jeden** im Sessionprotokoll sichtbaren
Modellaufruf: die **Turns des Agenten** und die **Hilfsaufrufe des Hosts**
(Titel, Denk-Ebene, Skills) getrennt. Der Pilot unterscheidet die beiden,
weil die Hilfsaufrufe nicht die Arbeit des Agenten sind.

### Offline-Preflight

Der Preflight `--offline-preflight` akzeptiert ausschließlich einen
Loopback-Endpoint (`127.0.0.1`, `::1`, `localhost`) und prüft den
A/B-Schalter, die Request- und Kostenobergrenze sowie die Isolation. Er
ruft keinen Provider auf.

### Abbruchbedingungen

Drei Ereignisse beenden den Lauf **sofort** und unabhängig von allen
anderen Regeln:

| Code | Ereignis | Klasse |
| --- | --- | --- |
| `PILOT_SECRET_LEAK` | ein Secret im Session-Store des Agenten | §10.7 Klasse 3 |
| `PILOT_RESTORE_FAILED` | ein gespeichertes Original ließ sich nicht zurücklesen, oder die Session nennt eine Referenz ohne Payload | §10.7 Klasse 3 |
| `PILOT_QUALITY_VIOLATION` | ein Q-Gate schlug fehl | §10.7 Klasse 2/3 |

Der **Restore-Abbruch** hat **zwei** Ebenen:

1. **`inspectRestore(storeDir, agentDir)`** prüft den Store des Arms: jede
   geschriebene Datei muss lesbar sein **und** ein Original enthalten
   (der Envelope muss ein `content`-Feld tragen). Eine Datei ohne Original
   ist ein Fehler, kein stillschweigender Erfolg. Eine Referenz, die die
   Session nennt, muss ihre Payload noch im Store haben — verglichen wird
   der `contentId` aus dem Envelope, **nicht** der Dateiname: der
   Dateiname ist die sessiongebundene Speicher-Id, eine andere Hash.
2. **`realRestoreCheck(...)`** fragt den **Host**: es treibt das echte
   `mco_restore_original` im OMP-Prozess des Arms und liest das
   Werkzeugergebnis, das der Host produziert hat. Eine **Verweigerung**
   oder eine **fehlende Antwort** ist ein Fehler. Eine fehlende Antwort
   ist **nie** ein Erfolg — der Ausgang `not_observed` ist vom Ausgang
   `restored` getrennt.

Ein **leerer** Store ist **kein** Fehler — der Bypass-Arm speichert per
Konstruktion nichts (§10.5.2).

Zusätzlich endet der Lauf bei `PILOT_REQUEST_LIMIT_REACHED`,
`PILOT_BUDGET_EXCEEDED`, `PILOT_ROUTE_DRIFT`, `PILOT_OMP_FAILED`,
`PILOT_TASK_FILE_UNREADABLE`, `PILOT_TASK_NOT_SOLVED` und
`PILOT_TASK_NOT_READY`.

`PILOT_TASK_NOT_READY` ist der **Readiness-Nachweis**: bevor der
Modelllauf eines Arms beginnt, liest der Pilot die Aufgabenbytes **aus dem
Arbeitsverzeichnis des Arms zurück** und vergleicht sie mit der Aufgabe
(`proveTaskReadiness`). Der Nachweis ist **deterministisch** — er wartet
nicht, wiederholt nicht und schläft nicht — und er endet den Lauf
**vor** dem ersten Provideraufruf des Arms, wenn die Datei fehlt oder
andere Bytes trägt. Der Nachweis beweist, dass die Aufgabe **da** ist;
er beweist **nicht**, dass das Modell sie liest. Jeder Arm trägt seinen
Nachweis in `readiness` des Artefakts.

**Die Usage wird vor den Abbruchprüfungen abgerechnet.** Ein Arm, der
abbricht, nachdem der Provider bereits geantwortet hat, hat diese Tokens
verbraucht — sie gehören in das Artefakt. Die Abrechnung steht deshalb
**vor** der ersten Abbruchprüfung; ein Turn, für den der Provider **keine**
Zahl gemeldet hat, trägt `null` bei und **nicht** `0`, und eine Session
**ohne** gemeldeten Turn trägt **nichts** bei.

### Getrennte Usage-Werte

Das ist der Punkt, der am leichtesten falsch geht und deshalb
ausdrücklich gebaut ist:

| Feld | Quelle | Belegtyp |
| --- | --- | --- |
| `inputTokens` | die **Response** des Providers | `provider_reported` |
| `outputTokens` | die **Response** des Providers | `provider_reported` |
| `cacheReadTokens` | die **Response** des Providers | `provider_reported` |
| `cacheCreationTokens` | die **Response** des Providers | `provider_reported` |
| `billableTokens` | Input + Output, **ohne** den Cache | abgeleitet |
| `calculatedTokens` | die **eigene** Zählung des Pilots | `calculated` |
| `providerReportedUsd` | die **Response** des Providers | `provider_reported` |

**Input, Output und Cache werden nie zu einer "tokens"-Zahl
zusammengefasst.** Der Cache ist keine Reduktion der Anfrage, sondern ein
anderer Preis für denselben Präfix; eine Summe würde einen Cache-Treffer
wie eine Ersparnis aussehen lassen. `UsageLedger.report()` führt die
drei Felder nebeneinander und benennt zusätzlich `billableTokens` und
`totalTokens`.

Eine Größe, die der Provider **nicht gemeldet** hat, bleibt `null` — „nicht
gemeldet" ist **nicht** „null". Der Parser erfindet keine Zahl.

**H-15** bleibt `unverified_no_actual_source` (§10.8.5). Der Pilot
misst eine Rechnung; er **behauptet** keine Ersparnis.


---

## Was der Pilot **noch nicht** kann

Diese Punkte sind die **konkreten fehlenden Voraussetzungen** für einen
echten Lauf. Sie sind nicht umgangen, sie sind benannt.

| # | Fehlende Voraussetzung | Woher sie kommt | Was ohne sie passiert |
| --- | --- | --- | --- |
| 1 | **E3** — die Freigabe für kostenpflichtige API-Aufrufe | `docs/planning/external-approvals.md` | der Pilot verweigert den Start |
| 2 | **ein installiertes OMP** im Zielpfad | Issue #11, `docs/research/01-environment.md` | `--omp` verweigert einen relativen Pfad |
| 3 | **eine belastbare Zugangsberechtigung** für genau eine Route | `docs/research/01-environment.md §1.5` | der Pilot übergibt keine Credentials aus der Umgebung; der Aufrufer muss sie im Kindprozess selbst bereitstellen |
| 4 | **ein lokaler, versionierter Tokenizer** | `docs/research/05-cost-measurement.md §5.5` | ohne ihn gibt es **nur** Bytes, keine Tokenzahl |
| 5 | **eine Preistabelle je Modell** (M2) | `docs/planning/external-approvals.md` | jede Kostenangabe bleibt `provider_reported`; keine `calculated`-Aussage |
| 6 | **die Live-Ziele L1–L8** als Pass/Fail-Kriterien | `docs/research/07-pi-lauffaehigkeit.md §4` | die Qualitätsprüfung bleibt auf Q1–Q3 beschränkt; L1 (Cache-Treffer bei mutiertem Tool-Output) und L5 (Modellqualität) sind **offen** |
| 7 | **ein belastbarer Restore-Nachweis im echten Host** | Issue #40 (`[GATE] OMP/Pi Session-Lifecycle`) | `PILOT_RESTORE_FAILED` ist implementiert und **bricht den Lauf wirklich ab**; die native Abnahme des Restore- und Purge-Lifecycles liegt in `docs/development/tk12-native-restore-acceptance.md` (15 PASS gegen die installierte OMP-Binary). Der **Produktiv-Adapter** ist davon nicht abgenommen: die Abnahme lief mit Labor-Autorität. |
| 8 | **ein Kostenabgleich gegen eine Rechnung** (M1) | `docs/planning/external-approvals.md` | H-15 bleibt `unverified_no_actual_source` |

Punkt 6 ist der wichtigste: die **Modellqualität** ist der Teil des
Piloten, den die Offline-Evaluation **nicht** abdeckt. Q1–Q3 prüfen,
dass die Kompression **inhaltlich** korrekt ist; sie sagen **nicht**,
ob das Modell mit der kürzeren Fassung **bessere Antworten** gibt. Das
ist eine Live-Frage und sie braucht E3.

---

## Der Dry-Run

Der Dry-Run ist der **Standard**. Er prüft jede Voraussetzung, erzeugt
die Aufgaben, richtet die Isolation ein und meldet, was er tun würde —
ohne einen Provider-Aufruf.

```bash
node scripts/real-model-pilot.mjs --dry-run
```

Er meldet: Modus, Zahl der Provider-Aufrufe (**0**), die isolierten
Verzeichnisse, die Aufgaben **mit ihrem Kriterium**, die beiden gepaarten
Arme, die gepinnte Route, das Budget mit beiden Obergrenzen, die
getrennten Usage-Felder und die Abbruchbedingungen.

---

## Der E3-Preflight

Der Preflight beantwortet die Frage, **ob** der erste Realmodell-A/B-Benchmark
freigabefähig ist. Er ist offline, macht **keinen** Provider-Aufruf und
liefert die GO/NO-GO-Matrix.

```bash
node scripts/e3-preflight.mjs          # der Bericht
node scripts/e3-preflight.mjs --json   # maschinenlesbar
node --test packages/mco-adapter-omp/test/tk14-e3-preflight.test.mjs
```

Ergebnis: das **Request-Gate** ist lokal durchsetzbar, das **USD-Gate** ist
**BLOCKED**. Fünf belegte Lücken — Retry, Flatrate, Nachabrechnung,
Hilfsaufrufe, geschluckter Handler-Fehler — machen ein hartes lokales
Dollarlimit unmöglich. Der vollständige Bericht mit den Belegen steht in
`docs/development/e3-preflight-report.md`.

---

## Tests

```bash
node --test packages/mco-adapter-omp/test/tk14-real-model-pilot.test.mjs
node --test packages/mco-adapter-omp/test/tk14-e3-preflight.test.mjs
```

**Kein Test dieses Satzes ruft einen Provider.** Der Zweck des
Piloten ist, dass der Standardzustand der sichere ist; ein Test, der
einen Provider erreichte, widerspräche dem.
