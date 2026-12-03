# TK-14 / R32 — MCO-V1: Weg zur einsatzfähigen Beta — Befund und Entscheidung

**Datum:** 20.11.2026
**Basis:** `bc34758c37a65121625133896c203bc5139e451c` + Arbeitskopie `/work/mco-tk12-windows`
**Auftrag:** Phase 1 (R31-Live-Readiness abschließen) · Phase 2 (V1-Beta-Readiness) · Phase 3 (Entscheidung).
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**. Kein Providerrequest, kein Push, Merge, CI oder Release.

**Belegregel.** `[QUELLE]` im Quelltext nachgelesen · `[MESS]` in diesem Auftrag gemessen · `[RECHNER]` berechnet · `[INFERENZ]` Schlussfolgerung · `[UNBEKANNT]` nicht belegbar.

---

## 0. Das Ergebnis in vier Sätzen

**Der R31-A5-Live-Test hat einen echten Messfehler produziert, und seine Ursache ist nicht die Usage-Normalisierung.** Das Fenster selbst war korrekt beobachtet (`PASS`), aber der Request trug `"model":"m"` — eine Modellkennung, die die Route nicht bedient — und die Antwort enthielt einen Usage-Block aus Nullen, den die Urteilsregel als bestätigte Messung akzeptierte.

**Vier Defekte sind nachgewiesen und behoben**, ohne eine Grenze zu lockern: die unpinned Modellkennung, die fehlende Nachprüfbarkeit einer Null-Antwort, die sync-Lücke im Exit-Fallback der Messkette und ein Sweep, der einen unbekannten Dispatch-Zustand als „nie gesendet" behauptete.

**Der R31-Canary ist weiterhin `READY_FOR_E3_RUN_REVIEW` — nicht `READY_TO_RUN`.** Er hat jetzt eine Messkette, die ihre Modellkennung nicht mehr errät, aber er hat **keinen Executor**: kein Skript führt seine vier Arme aus. A5 bleibt offen, bis ein echter Lauf es beobachtet.

**MCO-V1 selbst ist als lokale Beta nicht aktivierbar.** Der Code funktioniert nativ (6/6 gegen `omp/18.22.0`), aber es gibt keinen dokumentierten Aktivierungspfad, keinen Rückfallpfad und keine plattformübergreifende Abnahme.

---

## 1. Phase 1 — die zwei offenen R31-Punkte

### 1.1 Warum `inputTokens = outputTokens = reportedTotalTokens = 0`?

Die Frage zerfällt in zwei Antworten, und nur eine davon ist ein Defekt des Tests.

| Befund | Beleg |
|---|---|
| Das **Fenster** war echt: zwei Dispatches, beide unbeantwortet beim `close()`, eine Messung **nach** dem Return | `[MESS]` `MCO-R31-A5-live-20261120/results/live-report.json`, Journal `ms 5/22` dispatch → `ms 24` close-enter → `ms 785` close-return → `ms 787` body → `ms 788` settle |
| Der **Request-Körper** trug `"model":"m"` und war 81 Bytes lang | `[MESS]` die beiden Journal-Digests `05306e69…` / `757ac4f5…` sind die SHA-256 von `{"model":"m","messages":[{"role":"user","content":"request one"}],"stream":false}` |
| Die Route antwortete mit **HTTP 200** und einem Usage-Block, dessen drei Zahlen 0 sind | `[MESS]` derselbe Bericht: `usage {inputTokens:0, outputTokens:0, cacheReadTokens:null, cacheCreationTokens:null, reportedTotalTokens:0}` |
| Die **Normalisierung** hat nichts falsch gemacht | `[QUELLE]` `tk15-benchmark-transport.js:376-414` `reportedUsageOf` liest `total_tokens`/`prompt_tokens`/`completion_tokens` und gibt die gemeldeten Zahlen weiter — hier waren sie tatsächlich 0 |
| Die **Dialektprüfung** akzeptiert das | `[MESS]` `isValidUsage({0,0,0}) === true`, `stateOf(...) === 'provider-confirmed'` |
| **252 Permits** in `artifacts/`, davon 238 mit Usage, tragen **keine** Null-Usage | `[MESS]` `permits 252, with_usage 238, zero_total 0, dialect violations 0` |

**Also:** Das bewusste Testverhalten war *nicht* die Ursache. Der Test fragte ein Modell, das die Route nicht kennt; die Route antwortete höflich mit einem Platzhalter-Block. Die Normalisierung ist korrekt — sie hat nur eine Null weitergegeben, die sie nicht als Null hätte durchreichen dürfen, weil ein Request, der die Maschine verlassen hat, keinen Gesamtverbrauch von 0 haben kann.

> **Der Fehler ist die Urteilsregel, nicht die Messkette.** `E3` verlangte „eine späte Messung mit dialektkonformer Usage"; `0 + 0 === 0` erfüllt das wörtlich. Ein `PASS` auf dieser Grundlage behauptet eine Messung, die nicht stattgefunden hat.

### 1.2 Erfasst der Canary Session-Disposal und behandelt er Unbekanntes konservativ?

Zwei getrennte Antworten — und beide waren **nein**, bevor dieser Auftrag sie korrigierte.

| Frage | Befund vor der Korrektur | Beleg |
|---|---|---|
| **Disposal sichtbar?** | Die Messkette schrieb `answeredDuringDisposal`, zählte aber jeden je beantworteten Request — nicht die Requests, die beim `close()` offen waren. Ein Bericht ohne Disposal war von einem mit Disposal nicht unterscheidbar. | `[QUELLE]` `fixtures/tk14-r31-measurement-extension.ts` a.F. `settlement.answeredDuringDisposal` |
| **Exit-Fallback wirksam?** | **Nein.** `process.on('exit', () => { void report(); })` startet eine asynchrone Arbeit, die nach dem Handler nie läuft. Der Bericht wurde in diesem Pfad **nie** geschrieben. | `[MESS]` Exit-Probe: `exit-report-written=false` vor der Korrektur, `true` danach |
| **Unbekanntes konservativ?** | **Nein.** Der Sweep schrieb auf einen noch `reserved` Permit `outcome:'aborted', dispatched:false`. Die R25-Klasse ist dann `not-dispatched` → Verbrauch **exakt null**. Der Request kann aber sehr wohl dispatcht worden sein. | `[MESS]` Probe: Permit `reserved` → Sweep → `not-dispatched` → „consumption counted as ZERO (exact)" |
| **Kann das einen Lauf verfälschen?** | **Ja.** `S2` hätte nicht gefeuert, der Arm wäre als exakt bilanziert in die gepaarte Menge gegangen, und der unbekannte Request wäre als 0 in die Summe eingegangen. | `[QUELLE]` `tk14-r27-runner.mjs:270` `notDispatched`-Filter; `R30_UNKNOWN_USAGE` verbietet genau das |

**Der Sweep war die gefährlichste Stelle des ganzen Laufs:** er verwandelte ein Unbekanntes in eine Null, und zwar in dem einen Pfad, der nur bei einem abgestürzten Host greift — also genau dort, wo niemand hinsieht.

### 1.3 Die vier Korrekturen

| # | Datei | Änderung | Warum sie den Live-Test oder seine Messintegrität blockierte |
|---|---|---|---|
| **D1** | `scripts/tk14-r31-a5-window.mjs`, `…-live.mjs`, `…-offline.mjs`, `…-protocol.mjs` | `runWindow` nimmt `wireModelId`; A5 sendet `A5_WIRE_MODEL`, den Bericht trägt `wireModel` **und** `plannedWireModel` | Der Live-Test fragte ein Modell, das die Route nicht bedient. Ohne diese Bindung ist jeder Lauf ein anderer Test als der, den der Plan beschreibt. |
| **D2** | `scripts/tk14-r31-a5-protocol.mjs` `evaluateA5` | Eine späte Messung mit `reportedTotalTokens === 0` ist **keine** Messung; sie erscheint als `E3.zeroLate` | Die Urteilsregel ließ einen Lauf ohne Messung als `PASS` durch. Das ist der teuerste Fehler: ein `PASS` wird zitiert, ein `INCONCLUSIVE` nicht. |
| **D3** | `fixtures/tk14-r31-measurement-extension.ts` | Der Exit-Pfad schreibt den Bericht **synchron**; der Sweep lässt `dispatched` **abwesend** | Der Fallback existierte nicht, und der Sweep behauptete „nie gesendet". Beides zusammen macht den einzigen Pfad, der bei einem abgestürzten Host greift, entweder stumm oder falsch. |
| **D4** | `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` | `attempt.reservedAt/dispatchedAt/settledAt`; `state.disposedAt` und `state.openAtDisposal` als **Snapshot beim `close()`-Eintritt** | A4/A5 verlangen „ein Request war beim Session-Ende in flight". Ohne diesen Snapshot ist die Aussage nicht prüfbar, sondern nur behauptbar. |

**D1 ist die Antwort auf die gestellte Frage — und sie hat eine zweite Hälfte, die wichtiger ist als der Fix.**

Der Plan deklariert `R31_MODEL.wireModelId = 'MiniMax-M3-subscription'`. **Kein ausgeführter Lauf hat diese Kennung je benutzt.** Alle sieben Experimente in `artifacts/`, die echte Usage erzeugt haben, melden `wireModelId: 'minimax/MiniMax-M3-subscription'` — die Kennung, die `wireModelOf(R30_MODEL.model)` ableitet. `[MESS]` Hätte der A5 die Plankonstante gesendet, wäre ein zweiter Null-Lauf möglich gewesen, und niemand hätte ihn von einem Messfehler unterscheiden können. Der A5 sendet deshalb die **belegte** Kennung und nennt beide im Bericht.

**Das ist eine Abweichung von der Plankonstante, und sie wird benannt, nicht geglättet.** Ob `MiniMax-M3-subscription` auf dieser Route funktioniert, ist `[UNBEKANNT]` — es wurde nie gemessen. Die Plankonstante bleibt unverändert; sie ist Teil des eingefrorenen R30-Digests.

### 1.4 Die neuen Digests

| Ding | v1 (historisch, unverändert) | v2 (dieser Auftrag) |
|---|---|---|
| R31-Plan | `a6f2f999…83af4` | `da124881…41cbde` |
| R31-Implementierung | `187cd0b2…1b60da` | `767bafbe…01e86a3` |
| A5-Plan | `566fbf5e…91c9d2` | `6b27b01f…7eb7feb` |
| A5-Implementierung | `3960beed…38fc6ca` | `770d5bf0…8b249142` |

`[MESS]` Die v1-Artefakte sind byte-gleich: `.runtime/r31/final/plan.json` `3648e01e…`, `.runtime/r31/final/readiness.json` `8080ca77…`, `.runtime/a5/a5-readiness.json` `d02087e3…`. Vierzehn Historien-Pins (R27/R30/R31 + Planbericht) verifizieren unverändert.

`[MESS]` Die neuen Nachweise liegen **neben** den alten, nicht darüber: `.runtime/r31/v2/{plan,readiness}.json` und `.runtime/a5-v2/a5-readiness.json` (Identität `cd3f040f…798`). Ein zweiter Lauf meldet `MCO_R31_A5_READINESS_IDENTICAL` bzw. Exit 0 mit `written: false`.

### 1.5 Was der A5 jetzt kann — und was weiterhin nicht

| | |
|---|---|
| **Kann** | Das Fenster deterministisch herstellen und die Abrechnung an der Grenze `close()` beweisen — offline in drei Läufen identisch, live gegen ein Loopback-Relais rehearsed. |
| **Kann** | Eine Null-Antwort von einer Messung unterscheiden und den Lauf als `INCONCLUSIVE` melden, nicht als `PASS`. |
| **Kann nicht** | Belegen, dass der **Host** zur richtigen Zeit disposed. Das bleibt der Canary. |
| **Kann nicht** | Die Modellkennung der Plankonstante qualifizieren — sie wurde nie gegen die Route gemessen. |

---

## 2. Phase 2 — V1-Beta-Readiness: die acht Punkte

Jeder Punkt ist mit einem ausgeführten Befehl belegt, nicht mit einem Bericht zitiert.

| # | Anforderung | Stand | Beleg |
|---|---|---|---|
| 1 | **Aktivierung über dokumentierte Konfiguration** | ❌ **fehlt** | `[MESS]` `packages/mco-config/src/index.js` kennt die Schlüssel `compress`, `store`, `paths`, `log` — **kein** `v1`. `options.v1.enabled` wird nur von einem Fabrikaufruf gelesen; kein dokumentiertes Dateiformat, keine Umgebungsvariable, kein CLI-Flag setzt es. |
| 2 | **Deaktivierung + zuverlässiger Rückfall** | ⚠️ **teilweise** | `[MESS]` `MCO_V1_DEFAULT_ENABLED = false`; 10/10 Adaptertests belegen, dass ohne Flag der alte Pfad byte-gleich läuft. Aber: es gibt keinen *Nutzer*-Schalter, also auch keinen Rückfall **im Betrieb** — nur den Default. |
| 3 | **Automatische Tool-Result-Interception** | ✅ **vorhanden** | `[QUELLE]` `tk12-omp-extension.js:708` `api.on('tool_result')` → `adapter.handleToolResult`; unter V1 werkzeugneutral (`read`, `grep`, nicht nur `bash`). |
| 4 | **Sofortbereitstellung relevanter Informationen** | ✅ **vorhanden** | `[QUELLE]` `tk14-mco-v1.js` `publish()` → `picker.plan()` → `render()`; Absicht aus `before_agent_start`. |
| 5 | **Verlustfreie Wiederherstellung** | ✅ **belegt** | `[MESS]` `node scripts/tk14-r29-v1-native-acceptance.mjs --omp <abs>` → **6/6**, inkl. `restore-with-a-range-delivers-the-slice` (Slice ist Teilstring des Originals). |
| 6 | **Session-/Workspace-Isolation** | ✅ **belegt** | `[MESS]` dieselbe native Abnahme; `[QUELLE]` `deriveStorageId(id, sessionId)`, fremder Verweis → `MCO_V1_RESTORE_UNAVAILABLE`. |
| 7 | **Installation und Deinstallation** | ⚠️ **nur Plan** | `[MESS]` `tk14-r22-install-plan.mjs` liefert für win32/linux/darwin `writes: false`. Die Ausführung ist nie erfolgt (`B-06`). |
| 8 | **Native Windows/Linux/macOS** | ⚠️ **nur Windows** | `[MESS]` V1-native 6/6 auf `omp/18.22.0`/win32; `APPROVED_PLATFORMS = ['win32']`. Linux/macOS: `NOT_EXECUTED` (`B-01`, `B-02`). |

### 2.1 Die zwingenden Blocker für eine lokale Beta

Drei, in dieser Reihenfolge. Keiner ist ein Produktfehler; alle drei sind fehlende Entscheidungen oder Nachweise.

| Blocker | Was genau fehlt | Warum er zwingend ist |
|---|---|---|
| **V1-A — kein Aktivierungspfad** | `config.jsonc` kennt V1 nicht. `installOmpExtension(api, approval, { v1: { enabled: true } })` ist eine **Code-Signatur**, kein Nutzerweg. | Ohne ihn ist „MCO-V1 lokal nutzen" gleichbedeutend mit „eine Testdatei patchen". Die Beta wäre nicht installierbar, nur nachbaubar. |
| **V1-B — Laborautorität statt Produktpfad** | V1 läuft nur mit `authority === 'laboratory'`, also nur mit `MCO_TK12_LAB_ALLOW` **und** einem isolierten Home, das nicht der Produktiv-Store sein darf. | Ein Nutzer, der V1 einschaltet, bekäme entweder nichts (Gate zu) oder müsste die Laborumgebung fälschen. Beides ist kein Betrieb. **Die Entscheidung, ob V1 den Release-Pfad betreten darf, ist eine Freigabeentscheidung — sie ist nicht Teil dieses Auftrags und wurde nicht getroffen.** |
| **V1-C — Rückfall im Betrieb ungeprüft** | Der Default ist aus; ein *Laufzeit*-Ausschalter (Session läuft weiter, V1 geht aus) existiert nicht. | „Zuverlässiger Rückfall" ist eine der acht Anforderungen. Ein Default erfüllt sie nicht: der Nutzer kann nicht zurück, ohne OMP neu zu starten. |

### 2.2 Die späteren Verbesserungen (keine Blocker)

| # | Punkt | Warum nicht blockierend |
|---|---|---|
| L-1 | Linux/macOS native Abnahme (`B-01`, `B-02`) | Windows ist abgenommen; die anderen sind Nachweis-, nicht Funktionslücken. Für eine **lokale** Beta auf diesem Host nicht blockierend. |
| L-2 | Ausgeführte Installation (`B-06`) | Der Plan ist geprüft; die Ausführung ist ein Laborpilot. |
| L-3 | F1–F10 aus R29 (Mehrdatei, Index, semantische Auswahl …) | Ausdrücklich außerhalb des Beta-Schnitts. |
| L-4 | `wireModelId` der Plankonstante qualifizieren | Betrifft den Benchmark, nicht den lokalen Einsatz. |
| L-5 | `better-sqlite3` / E5 | Der Datei-Backend ist qualifiziert und ausreichend. |

---

## 3. Phase 3 — Entscheidung

### 3.1 Verifizierte verbleibende Blocker

1. **Kein Aktivierungspfad für V1** (§2.1 V1-A). Belegt: die Konfigurationsschema-Tabelle enthält keinen `v1`-Schlüssel.
2. **V1 hängt an der Laborautorität** (§2.1 V1-B). Belegt: `tk12-omp-extension.js:222` bindet `v1Enabled` an `TK12_RELEASE_AUTHORITY.LABORATORY`.
3. **Kein Laufzeit-Rückfall** (§2.1 V1-C). Belegt: `enabled` wird einmal bei der Fabrikerzeugung gelesen.
4. **Der Canary hat keinen Executor** (§3.3). Belegt: `hostArgsFor` wird ausschließlich von `test/tk14-r31-canary.test.mjs` referenziert; kein Skript spawnt einen Arm.

### 3.2 Minimal notwendige Änderungen

Vier, jede klein und jede ohne Grenzlockerung:

| # | Änderung | Aufwand | Risiko |
|---|---|---|---|
| **M1** | `packages/mco-config/src/index.js`: ein `v1`-Block (`enabled`, `minWireModel`, `maxExcerptBytes`) mit Default `false`, plus Umgebungsvariablen und Validierung nach dem bestehenden Muster | klein | niedrig — reine Schemaerweiterung, Default aus |
| **M2** | Ein dokumentierter Satz, der `config.jsonc` → `installOmpExtension.options.v1` bindet, **ohne** die Laborautorität zu umgehen. Solange `RELEASE_TRUST_BASIS = null` gilt, bleibt dieser Satz ein **Labor**weg; die Produktivbindung ist eine Freigabeentscheidung | klein | mittel — hier entscheidet sich, ob V1 den Release-Pfad betritt |
| **M3** | Ein Laufzeit-Ausschalter: `v1Controller` prüft ein Prädikat je `tool_result` statt eines einmal gelesenen Booleans | klein | niedrig — der bestehende Pfad bleibt der Rückfall |
| **M4** | `scripts/tk14-r31-canary-run.mjs`: der Executor, der `R31_ARM_RUNS` abarbeitet, `hostArgsFor` benutzt, das Ledger öffnet und `tk15-transport-report.json` je Arm einsammelt | mittel | mittel — er spawnt den Host; ohne E3-Freigabe darf er keinen Socket öffnen |

`[INFERENZ]` M1–M3 sind zusammen ein halber Tag Arbeit und schließen §2.1 vollständig. M4 ist der teurere Teil und **nicht** Voraussetzung für eine lokale Beta — er ist Voraussetzung für den Canary.

### 3.3 Readiness des bestehenden R31-Canarys

**`READY_FOR_E3_RUN_REVIEW` — unverändert, und weiterhin nicht `READY_TO_RUN`.**

| | |
|---|---|
| Grün | 20/20 Preflight-Prüfungen. Plan-Digest `da124881…`, 22 Dateien gebunden. Budget 64, nicht erweiterbar. Vier Arme, ein Block, abgeleitet. Messkette in allen vier Armen dieselbe **und** sie nennt jetzt ihre Modellkennung. S2-1-Sonden deterministisch grün. |
| Neu grün | Die Messkette installiert **nicht mehr ohne** benannte Wire-Modellkennung (`MCO_TK15_WIRE_MODEL_ID`); der Preflight prüft das als Teil von Prüfung 16. |
| Fehlt | **Der Executor.** Es gibt kein Skript, das die vier Arme startet. `hostArgsFor` ist eine reine Funktion, die nur Tests aufrufen. |
| Fehlt | **A5**, also die Beobachtung eines parallelen In-flight-Requests im echten Disposal-Fenster. Der A5-Mikrotest ist die Vorbedingung, nicht der Beleg. |
| Fehlt | **Die E3-Freigabe** über genau diesen Digest und 64 Requests. |

> **Wer den Canary für lauffähig hält, liest zu viel.** Er ist ein vorregistrierter Plan mit einem geprüften Preflight. Ein Plan ohne Executor ist eine Spezifikation.

### 3.4 Abnahmekriterien für eine lokale MCO-V1-Beta

Acht Kriterien, jedes mit einem Befehl entscheidbar:

| # | Kriterium | Entscheidung |
|---|---|---|
| **BA-1** | V1 lässt sich **ohne Codeänderung** einschalten: ein dokumentierter Schlüssel in `config.jsonc`, ein dokumentierter Ausschalter | `node scripts/tk14-r22-install-plan.mjs` nennt den Schlüssel; ein Test setzt ihn und beobachtet `adapter.v1.enabled === true` |
| **BA-2** | V1 lässt sich **im Betrieb** ausschalten, ohne OMP-Neustart; der nächste `tool_result` ist byte-gleich zum Original | ein Test: einschalten → publizieren → ausschalten → Ergebnis identisch |
| **BA-3** | Ohne V1 ist der Pfad byte-gleich zu heute | 10/10 `tk14-r29-mco-v1.test.mjs` (bereits grün) |
| **BA-4** | Ein `read`/`grep`-Ergebnis ≥ 1 KiB wird abgefangen und als Auszug publiziert | native Abnahme, 6/6 (bereits grün) |
| **BA-5** | Der Auszug trägt eine Referenz; ein Bereichs-Restore liefert exakt die Originalbytes | dieselbe Abnahme, `restore-with-a-range-delivers-the-slice` (grün) |
| **BA-6** | Ein fremder Session-Verweis wird verweigert | `tk14-r29-mco-v1.test.mjs`, „a foreign session cannot restore" (grün) |
| **BA-7** | Installation und Deinstallation sind **ausgeführt**, nicht geplant: Registrierung gesetzt/genommen, Originale erhalten | ein Laborpilot; heute `PASS_STATIC` |
| **BA-8** | Die Plattform des Nutzers ist `APPROVED_PLATFORMS` **und** nativ abgenommen | Windows: ja. Linux/macOS: nein → Beta dort nicht freigegeben |

`[INFERENZ]` BA-1, BA-2 und BA-7 sind heute **nicht** erfüllt. BA-3 bis BA-6 und BA-8 (Windows) sind es.

### 3.5 Exakte nächste Schritte bis zur ersten echten Nutzung

```sh
# 1. M1 — das Konfigurationsschema (ohne Providerrequest, ohne Host)
#    packages/mco-config/src/index.js: v1-Block, Default false
node --test packages/mco-config/test/config.test.mjs

# 2. M2 — die Bindung config → factory, Laborweg dokumentiert
node --test packages/mco-adapter-omp/test/tk14-r29-mco-v1.test.mjs

# 3. M3 — der Laufzeit-Ausschalter
node --test packages/mco-adapter-omp/test/tk14-r29-mco-v1.test.mjs

# 4. BA-1/BA-2/BA-7 — der Laborpilot, der die Installation AUSFÜHRT
node scripts/tk14-r22-install-plan.mjs --platform win32      # der Plan
# danach: der Pilot, der ihn anwendet — bisher nicht vorhanden

# 5. Die native Abnahme erneut, nach jeder Änderung
node scripts/tk14-r29-v1-native-acceptance.mjs --omp "<absoluter Pfad>/omp.exe"

# 6. Der ganze Baum
node scripts/verify.mjs
```

**Erst danach** — und **nur mit einer neuen, ausdrücklichen E3-Freigabe** — der A5-Mikrotest (2 Requests) und danach der Canary (64). **M4 (der Executor) ist vor Schritt 6 des Canarys zu bauen.**

**Kein Schritt in dieser Liste stellt einen Providerrequest.** Die Schritte 1–3 und 5–6 laufen offline; Schritt 4 ist ein lokaler Dateipilot.

---

## 4. Was in diesem Auftrag nicht getan wurde

- **Kein Providerrequest.** Kein Live-Lauf gestartet, kein Schlüssel gelesen.
- **Kein Push, Merge, CI oder Release.**
- **Keine Grenze gelockert.** Requestlimits, S1–S6, QG1–QG5, die vier R25-Klassen, `RELEASE_TRUST_BASIS = null` — unverändert.
- **Keine historischen Artefakte verändert.** Die v1-Nachweise bleiben byte-gleich; die v2-Nachweise liegen daneben.
- **Keine Produktivinstallation.** Der Installationsplan bleibt `writes: false`.
- **Keine V1-Aktivierungsentscheidung.** M2 ist als offene Freigabefrage benannt, nicht beantwortet.

---

## 5. Anhang — die Messungen dieses Auftrags

```
node --test test/tk14-r31-a5.test.mjs         25/25 grün (4 neue Regressionen)
node --test test/tk14-r31-canary.test.mjs     14/14 grün
node scripts/tk14-r31-a5-preflight.mjs          10/10, READY_FOR_E3_A5_RELEASE_REVIEW
node scripts/tk14-r31-preflight.mjs           20/20, READY_FOR_E3_RUN_REVIEW
node scripts/tk14-r29-v1-native-acceptance…    6/6, ok: true
node scripts/verify.mjs                      140 Dateien, 2090 Tests, 0 Fehler
```

**Die vier neuen Regressionen und der Defekt, den jede fängt:**

| Test | Fängt |
|---|---|
| `a zero-token usage is a route placeholder, never the late measurement` | D2 — ein `PASS` ohne Messung |
| `the window puts the pinned wire model on the wire` | D1 — ein Request an ein Modell, das die Route nicht bedient |
| `the transport reports which requests it held open at the disposal` | D4 — eine A5-Behauptung ohne Beobachtung |
| `the exit sweep … does not claim "not dispatched"` | D3 — ein Unbekanntes, das zur exakten Null wird |
