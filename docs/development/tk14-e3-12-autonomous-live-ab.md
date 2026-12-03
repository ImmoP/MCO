# TK-14 / E3 Nr. 12 — Der autonome Live-A/B mit isolierter Behandlung

**Datum:** 16.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Plattform:** Windows x64, Node v24.18.0
**OMP-Host der Messung:** `omp/18.20.3`, sha256
`753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`
(benutzt wurde ausschließlich die Datei
`omp.exe.1794843271560.15032.0.bak` im OMP-Verzeichnis)
**Installierter Host:** `omp/18.21.0` — **nicht benutzt, nicht verändert.**
**Route:** `http://100.64.0.10:2100/v1` (Tailscale-Gateway, Peer `node-alpha`,
aktiv, Ping 20 ms)
**Modell auf der Leitung:** `minimax/MiniMax-M3-subscription`

**Kein Push, kein Merge, keine GitHub Actions, keine Installation.**
Der Lauf hat **8 externe Requests** gegen die freigegebene Route
gesendet: **6** in Arm A und **2** in Arm B — **8 von 24** erlaubten
Requests, **kein** Refusal, **kein** Fallback, **kein** Redirect, **keine**
zusätzliche Provider-Probe.

---

## 1. Das Ergebnis in einem Satz

**Die Behandlung war zum ersten Mal isoliert — und der isolierte Arm
verbrauchte deutlich weniger Tokens; der Vergleich ist trotzdem
technisch ungültig, weil ein Request des Bypass-Arms keine Usage
gemeldet hat und sein Verbrauch damit UNKNOWN bleibt.**

Die Klassifikation ist daher **Klasse 4 — technisch ungültiger
Vergleich** (`live-4-ungueltiger-vergleich`). Der Grund ist **nicht** die
Behandlung: sie war isoliert und im MCO-Arm nachweisbar angewandt. Der
Grund ist die **unvollständige Provider-Usage** in Arm A — ein Request
wurde vom Host abgebrochen, bevor die Antwort eintraf, und für diesen
Request meldete der Provider **keine** Usage.

Die gemeldeten Summen sind damit **untere Schranken**, keine
Verbrauchszahlen: Arm A verbrauchte **mindestens** 22 749 Tokens, Arm B
**6 509**. Es wurde **nichts bereinigt**.

---

## 2. Die Freigabe und die Identität des Experiments

| Größe | Wert |
|---|---|
| Freigabetoken | `e3-2026-11-16-autonomous-live-isolated-ab` |
| Freigabe-Digest (sha256) | `eb19713a3e37462b2b2ac99860cc13e541cf3d2089bb7f330e154b04c0c76263` |
| Experiment-Identifier | `e3-2026-11-16-autonomous-live-isolated-ab` |
| Ablage des persistenten Ledgers | `artifacts/tk14-e3-12/egress-ledger` |
| Limit **des Experiments** | **24** externe Requests |
| Limit **je Arm** | **12** externe Requests — **je Arm durchgesetzt** |
| Aufgabe | `tk14-r14-a-log-diagnosis` (R14 Task A) |
| Flag | `--no-skills`, symmetrisch über beide Arme |
| Freigabedokument | `docs/planning/external-approvals.md` § „Die zwölfte E3-Freigabe vom 16.11.2026" |

Die Grenzen hängen an **einer** Freigabe und **einer**
Experimentidentität: das Ledger schreibt sie vor dem ersten Request als
Policy (`limit`, `armLimits`, `experimentId`, `approvalSha256`) auf die
Platte und weist jeden Prozess ab, der eine andere Policy vorlegt. Das
**verbrauchte** Ledger der elften Freigabe
(`artifacts/tk14-r15/egress-ledger`) wurde mit der neuen Identität
**abgewiesen** (`MCO_R11_EGRESS_LEDGER_MISMATCH`) — es wurde **nicht**
weitergeschrieben.

---

## 3. Der kritische Offline-Preflight: Treatment-Isolation

Der Preflight (`scripts/tk14-e3-12-isolation-preflight.mjs`) fährt den
**echten, qualifizierten Host** gegen den **lokalen Mock** und prüft an
**tatsächlich geladenen Extensions** und deren **Laufzeitwirkung** — nicht
an Umgebungsvariablen. Drei unabhängige Quellen tragen den Befund: der
**Lebenszyklusbericht** der Erweiterung, die **Sitzung** des Agenten und
der **Store** des Arms.

### 3.1 Arm A (`bypass`) — die Behandlung ist abwesend

| Prüfung | Ergebnis |
|---|---|
| R15-Provider-Transport geladen | **ja** — `transport.granted: 3`, 3 Requests auf der Leitung, nur `mco-r15-model` |
| MCO-Kompressions-Extension installiert | **nein** — `registered: false`, Code `MCO_R15_TREATMENT_NOT_ENABLED` |
| MCO-Tool-Result-Hook aktiv | **nein** — der Hook hat **0** Werkzeugergebnisse gesehen (`toolResultsObserved: 0`) |
| MCO-Kompressionsmarker | **keine** — 0 Summary-Marker, 0 Referenz-Marker in der Sitzung |
| MCO-Store-Schreibvorgänge | **keine** — 0 bestätigte Schreibvorgänge, **0** Dateien im Store |

### 3.2 Arm B (`mco`) — die Behandlung ist wirksam

| Prüfung | Ergebnis |
|---|---|
| R15-Provider-Transport geladen | **ja** — `transport.granted: 2`, 2 Requests auf der Leitung, nur `mco-r15-model` |
| MCO-Kompressions-Extension installiert | **ja** — `registered: true`, `admitted: true`, `opened: true`, Autorität `laboratory` |
| MCO-Tool-Result-Hook aktiv | **ja** — `toolResultsObserved: 2`, `coverage.allObserved: true` |
| Werkzeugausgabe tatsächlich komprimiert | **ja** — `compressionEligible: 1`, `compressionAttempted: 1`, `compressionApplied: 1`, Strategie `log` |
| Store-Schreibvorgang nachweisbar | **ja** — `storeWritesConfirmed: 1`, **2** Dateien im Store |
| Referenz veröffentlicht | **ja** — `referencesPublished: 1`, Marker `[mco-ref:fcc52afe…]` in der Sitzung |
| Bypass-Gründe | `MCO_DIAG_BELOW_MINIMUM_SIZE: 1` — das kleine Ergebnis (325 Byte) wurde erwartungsgemäß nicht komprimiert |
| Restore-Aufrufe | **0** — der Restore wurde nicht ausgelöst |

**Die Kompression im Arm B, gemessen an der Sitzung:** das Ergebnis von
`cat test-run.log` (36 571 Byte, 576 Zeilen) wurde dem Agenten als
**8 907 Byte** gegeben — `[mco-log-summary:v1 lines=576 kept=141
omitted=435]` plus die Referenz. Das sind **24,3 %** der ursprünglichen
Größe.

### 3.3 Der Negativtest: ein kontaminierter Bypass-Arm

Der Preflight fährt einen **absichtlich kontaminierten** Bypass-Arm
(dieselbe Arm-Konfiguration, Behandlung eingeschaltet) und legt dessen
Befund dem **Start-Gate des Live-Laufs** vor:

| Prüfung | Ergebnis |
|---|---|
| Kontamination sichtbar | **ja** — Extension installiert, 1 Kompression, Marker in der Sitzung |
| Start verweigert | **ja** — `MCO_R15_TREATMENT_CONTAMINATED` |
| Externe Requests vor der Verweigerung | **0** — das Ledger der verweigerten Ausführung hat **kein** Permit |

Der Negativtest lief mit dem **echten** Endpunkt der Freigabe, damit die
Verweigerung **nicht** von einem fehlenden Key, einer unerreichbaren
Route oder einem unqualifizierten Host stammen kann.

### 3.4 Der Sicherheits-Preflight

`scripts/tk14-e3-12-safety-preflight.mjs` — **10 von 10** Gates grün:

| # | Gate | Ergebnis |
|---|---|---|
| 1 | Der Host ist der qualifizierte | **PASS** — `753c705d…` |
| 2 | Eine Route außerhalb der Allowlist wird verweigert | **PASS** — `MCO_R15_TRANSPORT_NON_LOOPBACK_ROUTE`, **0** Versuche, **kein** Socket |
| 3 | Kein Redirect wird verfolgt | **PASS** — der `302` endet als `MCO_R15_TRANSPORT_REQUEST_FAILED`, **kein** zweiter Socket |
| 4 | Beide Permits vor dem Socket | **PASS** — ein Aufrufer ohne Arm-Permit wird mit `MCO_R11_EGRESS_ARM_NOT_IN_POLICY` verweigert, **0** Requests auf der Leitung |
| 5 | Der 13. Request eines Arms | **PASS** — `MCO_R11_EGRESS_ARM_LIMIT_REACHED`, 12 Requests auf der Leitung |
| 6 | Der 25. Request des Experiments | **PASS** — `MCO_R11_EGRESS_LIMIT_REACHED`, 24 Requests auf der Leitung |
| 7 | Eine Identität in allen Ledgers | **PASS** — gleicher `approvalSha256`, gleiche `experimentId`, gleiche Arm-Limits; eine fremde Freigabe und ein fremdes Limit werden mit `LEDGER_MISMATCH` abgewiesen |
| 8 | Keine Wiederverwendung des E3-Nr.-11-Ledgers | **PASS** — das verbrauchte Ledger wird mit `LEDGER_MISMATCH` abgewiesen |
| 9 | Die Arme sind vergleichbar | **PASS** — identische Fixture (SHA-256), identischer Prompt, identisches Modell, `--no-skills` in **beiden** Armen, Werkzeugpalette abweichend um genau `mco_restore_original` |
| 10 | Keine Probe auf dem Ledger | **PASS** — 0 Probes |

### 3.5 Die Gates des Repositorys

| Prüfung | Ergebnis |
|---|---|
| `npm run guard` | **PASS** — 5 Pakete, keine API oberhalb Node v22.23.4, CI-Matrix synchron |
| `npm run verify` | **PASS** — 102 Testdateien, 1598 Tests, 0 Fehler |
| Native Hostintegration (`tk12-omp-host-integration.mjs`) | **PASS** — 18 Prüfungen, `OVERALL PASS` |
| Native Restore-Abnahme (`tk12-omp-native-restore.mjs`) | **PASS** — **16 von 16** |
| Egress-Abdeckung (`tk14-r15-egress-coverage.mjs`) | **GO** — alle neun Pfade |
| Native Providerprüfung (`tk14-r15-native-provider.mjs`) | **GO** — der Host hat den registrierten Transport **gerufen** |
| Arm-Budget-Abnahme (`tk14-e3-11-arm-budget-acceptance.mjs`) | **PASS** — alle **14** Gates, einschließlich „the treatment is isolated" |

---

## 4. Der Live-Lauf

### 4.1 Arm A (`bypass`)

| Größe | Wert |
|---|---|
| Externe Requests | **6** — 5 `agent-turn` mit HTTP 200, **1** abgebrochen |
| Agenten-Turns | 5 |
| Werkzeugaufrufe | 8 (alle `bash`) |
| Wiederholte Dateizugriffe | 0 |
| Host-Kompaktierung | 0 |
| Latenz | 13 008 ms |
| Qualität | **gelöst** — alle **vier** Fehlerorte **und** alle **vier** Meldungen (8 von 8 Prüfungen) |
| Route | gültig, `resolvedModelIsFallback: false`, kein Fallback |
| MCO-Aktivität | **keine** — die Erweiterung war nicht installiert, 0 Marker, 0 Store-Dateien |

**Die Strategie des Modells im Bypass-Arm:** der Agent las das Log
**iterativ** — `wc -l`/`ls`, `head -100`, `grep -n -A 20 "FAIL"`,
`tail -n 40`, `grep -n "FAIL "`, `grep -n -E "ERR_|AssertionError|…"`,
`sed -n '70,90p;195,215p;…'`, `grep -n "FAIL\|Error\|…"`. Acht
Werkzeugaufrufe, fünf Turns, ein wachsender Kontext.

### 4.2 Arm B (`mco`)

| Größe | Wert |
|---|---|
| Externe Requests | **2** — beide `agent-turn` mit HTTP 200 |
| Agenten-Turns | 2 |
| Werkzeugaufrufe | 2 (alle `bash`) |
| Wiederholte Dateizugriffe | 0 |
| Host-Kompaktierung | 0 |
| Latenz | 5 994 ms |
| Qualität | **gelöst** — alle **vier** Fehlerorte **und** alle **vier** Meldungen (8 von 8 Prüfungen) |
| Route | gültig, `resolvedModelIsFallback: false`, kein Fallback |
| MCO-Aktivität | **1** Kompression (`log`), **1** Store-Schreibvorgang bestätigt, **1** Referenz veröffentlicht, 0 Restore-Aufrufe |

**Die Strategie des Modells im MCO-Arm:** der Agent las das Log in
**einem** Zug — `ls -la && wc -l test-run.log`, dann `cat test-run.log`.
Das Ergebnis war die **komprimierte** Zusammenfassung; der Agent fand
die vier Fehlerstellen darin und antwortete.

### 4.3 Die Isolation im Live-Lauf selbst

Die Sitzungen der beiden live gefahrenen Arme sind der stärkste Beleg,
weil sie zeigen, **was der Agent tatsächlich bekommen hat**:

| Sitzung | Summary-Marker | Referenz-Marker |
|---|---|---|
| Arm A (`bypass`) | **0** | **0** |
| Arm B (`mco`) | **1** (`[mco-log-summary:v1 lines=576 kept=141 omitted=435]`) | **1** (`[mco-ref:fcc52afe…]`) |

---

## 5. Die Verbrauchsbilanz

Rekonstruiert aus dem **persistenten Ledger** und den vom Provider
gemeldeten Usage-Werten. Ein nicht gemeldeter Wert bleibt **UNKNOWN** und
wird **nicht** geschätzt und **nicht** als `0` geführt.

| Größe | Arm A (`bypass`) | Arm B (`mco`) | Differenz |
|---|---|---|---|
| Externe Requests | **6** | **2** | −4 |
| davon mit gemeldeter Usage | **5** | **2** | −3 |
| davon **ohne** Usage (UNKNOWN) | **1** | **0** | −1 |
| Input-Token | 22 135 | 6 072 | — |
| Output-Token | 614 | 437 | — |
| Cache-Read-Token | 15 744 | 1 358 | — |
| Cache-Creation-Token | 0 | 0 | — |
| **Gesamttokens einschließlich Cache** | **22 749** *(untere Schranke)* | **6 509** | **−16 240** *(untere Schranke der Ersparnis)* |
| Nicht gecachte Input-Token | 6 391 | 4 714 | −1 677 *(untere Schranke)* |
| Agenten-Turns | 5 | 2 | −3 |
| Werkzeugaufrufe | 8 | 2 | −6 |
| Wiederholte Dateizugriffe | 0 | 0 | 0 |
| Host-Kompaktierung | 0 | 0 | 0 |
| Interne Hilfsaufrufe | 0 | 0 | 0 |
| Restore-Aufrufe | 0 | 0 | 0 |
| Latenz | 13 008 ms | 5 994 ms | −7 014 ms |
| Qualität | gelöst (8/8) | gelöst (8/8) | gleich |

**Die Gesamtsumme des Experiments:**

| Größe | Wert |
|---|---|
| Requests | **8** von 24 (Arm A 6/12, Arm B 2/12) |
| Verweigerungen | **0** |
| Requests ohne Usage | **1** (Arm A) |
| Input-Token | 28 207 |
| Output-Token | 1 051 |
| Cache-Read-Token | 17 102 |
| Cache-Creation-Token | 0 |
| **Gesamttokens (gemeldet)** | **29 258** — **untere Schranke**, ein Request ist unbilanziert |

**Drei Vorbehalte, die den Zahlen beigegeben werden müssen:**

1. **Die Usage von Arm A ist unvollständig.** Permit 4 (Purpose
   `agent-turn`) hat den Outcome `reserved`: der Host hat den Request
   **abgebrochen**, bevor die Antwort eintraf (der Transport hat den
   Abbruch protokolliert: `outcome: aborted`, 0 Byte Antwort, keine
   Usage). Der Permit bleibt **verbraucht** — der Slot wurde bei der
   Erteilung verbraucht. Ob der Provider diesen Request abgerechnet
   hat, ist **UNKNOWN**. Die Summe 22 749 ist deshalb eine **untere
   Schranke**, und der Abstand zwischen den Armen kann **nur größer**
   sein als die 16 240 Token, niemals kleiner.
2. **Der Unterschied wird von der Anzahl der Turns getragen.** Arm A
   brauchte 5 Turns und 8 Werkzeugaufrufe, Arm B 2 Turns und 2
   Werkzeugaufrufe. Der Kompressions-Effekt ist **nicht** allein
   „weniger Bytes pro Werkzeugergebnis": die verdichtete Zusammenfassung
   enthielt die Fehlerstellen bereits, der Agent musste deshalb nicht
   zusätzlich grep-en. Der Tokenunterschied misst die **Wirkung der
   Behandlung auf die ganze Schleife** — Behandlungswirkung **und**
   Modellverhalten in einem Wert. Ein einzelnes Paar kann beides nicht
   trennen.
3. **Der Provider-Cache trägt zwei Drittel der Summe von Arm A**
   (15 744 von 22 749). Die **nicht gecachten** Input-Token liegen bei
   6 391 (Arm A) gegen 4 714 (Arm B) — auch hier ist der Abstand eine
   untere Schranke, aber er fällt deutlich kleiner aus als der
   Gesamtabstand.


---

## 5.1 Die bedingte Untergrenzenanalyse

Die Auswertung trennt die **exakte Tokenänderung** von den
**mathematischen Untergrenzen**. Die exakte Tokenänderung bleibt
**UNKNOWN**, weil Permit 4 des Arms A keine Provider-Usage gemeldet
hat. Die Untergrenzen ergänzen diese Lücke nicht: Sie leiten sich
ausschließlich aus den bereits gemeldeten Usage-Werten ab.

### 5.1.1 Nachgewiesene Messwerte

| Größe | Arm A (`bypass`) | Arm B (`mco`) |
|---|---:|---:|
| Verbrauchte Permits | 6 | 2 |
| Permits mit Provider-Usage | 5 | 2 |
| Permits ohne Provider-Usage | **1** (`reserved`) | **0** |
| Gemessene Gesamttokens einschließlich Cache | **22 749** | **6 509** |
| Gemessene Input-Tokens | 22 135 | 6 072 |
| Gemessene Output-Tokens | 614 | 437 |
| Gemessene Cache-Read-Tokens | 15 744 | 1 358 |
| Gemessene Cache-Creation-Tokens | 0 | 0 |
| **Exakte Tokenänderung** | **UNKNOWN** | **UNKNOWN** |

Die acht Permits wurden einzeln gegen das Ledger und die
Provider-Usage abgeglichen:

| Permit | Arm | Purpose | Outcome | Status | Verbraucht | Usage |
|---:|:---:|---|---|---:|:---:|---:|
| 0000 | A | `agent-turn` | `ok` | 200 | ja | 1 228 |
| 0001 | A | `agent-turn` | `ok` | 200 | ja | 3 565 |
| 0002 | A | `agent-turn` | `ok` | 200 | ja | 5 104 |
| 0003 | A | `agent-turn` | `ok` | 200 | ja | 5 490 |
| 0004 | A | `agent-turn` | **`reserved`** | — | **ja** | **UNKNOWN** |
| 0005 | A | `agent-turn` | `ok` | 200 | ja | 7 362 |
| 0006 | B | `agent-turn` | `ok` | 200 | ja | 1 326 |
| 0007 | B | `agent-turn` | `ok` | 200 | ja | 5 183 |

Permit 0004 bleibt **verbraucht**. Sein Slot wurde bei der Erteilung
verbraucht; der Verbrauch des Providers bleibt **UNKNOWN**. Er wird
weder geschätzt noch als `0` gezählt. Jede Usage wurde genau einmal
gezählt: die fünf gemeldeten Usage-Werte des Arms A ergeben 22 749
Tokens, die beiden des Arms B ergeben 6 509 Tokens. Arm B besitzt für
**beide** Permits eine vollständige Usage.

### 5.1.2 Mathematische Untergrenzen

Sei $T_A$ der wahre Gesamttokenverbrauch von Arm A und $T_B$ der
gemessene Verbrauch von Arm B. Für Permit 0004 sei $u \geq 0$ der
unbekannte Verbrauch. Ohne Imputation folgt:

$$
T_A = 22\,749 + u,\qquad T_B = 6\,509,\qquad u \geq 0.
$$

Damit gilt für die absolute Tokenersparnis:

$$
T_A - T_B = 16\,240 + u \geq 16\,240.
$$

Und für die relative Tokenersparnis:

$$
\frac{T_A - T_B}{T_A}
= \frac{16\,240 + u}{22\,749 + u}
\geq \frac{16\,240}{22\,749}
= 71{,}387753\ldots\,\%.
$$

| Größe | Wert |
|---|---:|
| Konservative Untergrenze der absoluten Tokenersparnis | **16 240 Tokens** |
| Konservative Untergrenze der relativen Tokenersparnis | **71,387753… %** |
| Exakte Tokenänderung | **UNKNOWN** |

Die Analyse steht im Ergebnisartefakt
`artifacts/tk14-e3-12/live-evaluation.json` unter `lowerBounds`.

### 5.1.3 Voraussetzungen für die Gültigkeit

Die beiden Grenzen gelten nur, wenn **alle** folgenden Bedingungen
zutreffen:

1. Die provider-gemeldeten Tokenzahlen sind nichtnegativ und
   schließen die Cache-Tokens ein.
2. Der gemessene Gesamttokenverbrauch von Arm A ist positiv.
3. Die fehlende Usage gehört ausschließlich zum Bypass-Arm. Deshalb
   kann der unbekannte Verbrauch die absolute und die relative
   Ersparnis nur vergrößern, nicht verkleinern.
4. Die gemessenen Summen beziehen sich auf dieselbe Aufgabe, Route,
   dasselbe Modell und dieselben im Artefakt dokumentierten
   Behandlungsbedingungen.
5. Die Permit-Zählung und die Usage-Zuordnung des persistenten
   Ledgers bleiben unverändert.

### 5.1.4 Methodisch offene Kausalität

Die Grenzen sind **keine kausale Wirkung der Kompression allein**.
Der Bypass-Arm benötigte 5 Turns und 8 Werkzeugaufrufe, der MCO-Arm
2 Turns und 2 Werkzeugaufrufe. Die verdichtete Zusammenfassung
enthielt die Fehlerstellen bereits; dadurch änderte sich auch das
Modellverhalten. Ein einzelnes Paar trennt deshalb weder
Kompressionswirkung noch Modellstreuung vollständig. Ebenso trägt
der Provider-Cache 15 744 der 22 749 gemessenen Tokens in Arm A; die
absolute Grenzung über alle Tokens und eine getrennte Betrachtung der
ungecachten Input-Tokens sind unterschiedliche Aussagen.

### 5.1.5 Noch nicht untersuchte Reproduzierbarkeit

Ob der Abstand bei wiederholten Paaren stabil bleibt, ob die
Turn-Differenz erneut auftritt und welchen Anteil Cache- und
Modellstreuung tragen, wurde **nicht untersucht**. Der vorliegende
Lauf ist ein einzelnes Paar. Er begründet keine allgemeine
Einsparquote und keine Kausalitätsaussage über die Kompression.

---

## 6. Die Klassifikation

| Klasse | Bedeutung | Befund |
|---|---|---|
| 1 | beide Arme erfolgreich, MCO spart Tokens | — |
| 2 | beide Arme erfolgreich, MCO verbraucht mehr oder gleich viele | — |
| 3 | unterschiedliche Aufgabenqualität | — |
| **4** | **technisch ungültiger Vergleich** | **zutreffend** |

**Begründung:** beide Arme haben die Aufgabe gelöst (8 von 8 Prüfungen je
Arm), die Behandlung war isoliert, MCO wurde angewandt, die Route war
gepinnt, das Ledger war konsistent — **aber** die Provider-Usage von
Arm A ist **unvollständig**: einer von sechs Requests hat keine Usage
gemeldet, sein Verbrauch bleibt UNKNOWN. Die Bedingung „vollständige
Usage" der Klasse 1 ist damit **nicht** erfüllt, und die Auswertung
weist **keine** Tokenänderung aus. Die Auswertung nennt den Grund
selbst: *„the measurement data of the arms is not complete: 1 request(s)
of arm A and 0 of arm B reported no usage — their consumption stays
UNKNOWN, the token change is not computed and the reported sums are
lower bounds"*.

**Es wurde nichts bereinigt.** Der Bypass-Arm mit dem unbekannten
Request bleibt vollständig in der Bilanz, und die Zahl −16 240 Token
steht in diesem Bericht, obwohl sie für MCO spricht — sie ist als
untere Schranke markiert und **keine** Messung.

**Ein einzelnes Paar bleibt ein explorativer Befund, keine allgemeine
Einsparquote.**

---

## 7. Was der Lauf trotzdem belegt

| # | Eigenschaft | Beleg |
|---|---|---|
| 1 | **Die Behandlung war isoliert** — zum ersten Mal | Bypass-Arm: keine Extension, kein Hook, 0 Marker, 0 Store-Dateien. MCO-Arm: Extension, Hook, 1 Kompression, 1 Store-Schreibvorgang, 1 Referenz. Bestätigt im Preflight **und** in den Live-Sitzungen |
| 2 | **Ein kontaminierter Arm verweigert den Start** | der Negativtest: `MCO_R15_TREATMENT_CONTAMINATED` **vor** jedem externen Request, 0 Permits |
| 3 | **Jeder** externe Request passiert das Ledger unmittelbar vor dem Socket | 8 Permits, 8 Requests, 0 unkontrollierte, 0 blockierte Versuche |
| 4 | Die **Arm-Budgets** werden je Arm durchgesetzt | Arm A 6/12, Arm B 2/12, kein Arm über der Grenze |
| 5 | Die Gesamtgrenze wird durchgesetzt | 8 von 24, 0 Verweigerungen |
| 6 | Das Ledger ist **persistent** und überlebt den Prozess | die Permits beider Arme liegen in **einem** Verzeichnis, die Indizes laufen durch (0–5 Arm A, 6–7 Arm B) |
| 7 | Der Transport besitzt den Socket | genau **ein** Modell auf der Leitung, `purpose: agent-turn` für alle 8 Requests, **null** Hilfsaufrufe außerhalb des Transports |
| 8 | Die Route ist die gepinnte | `resolvedModelIsFallback: false`, direkte Route, **kein** Fallback, **kein** Redirect |
| 9 | `--no-skills` wirkt | **null** Hilfsaufrufe in beiden Armen |
| 10 | Die Aufgabe ist lösbar und wird gelöst | beide Arme nennen alle vier Fehlerorte **und** alle vier Meldungen |
| 11 | MCO komprimiert, schreibt und veröffentlicht | Arm B: 1 Kompression, 1 Store-Schreibvorgang bestätigt, 1 Referenz veröffentlicht, 0 Restore-Aufrufe |
| 12 | **Kein** verbrauchtes Ledger wurde weiterverwendet | das Ledger der elften Freigabe wurde mit der neuen Identität abgewiesen |

---

## 8. Die verbleibenden Risiken

| # | Risiko | Bewertung | Gegenmaßnahme |
|---|---|---|---|
| 1 | **Die Wirkung von MCO ist weiterhin ungemessen.** Der Lauf hat die Richtung gezeigt, aber keine gültige Tokenmessung geliefert. | **hoch** | Ein weiterer Lauf braucht eine **neue** E3-Freigabe; die unvollständige Usage muss **vor** dem Lauf behoben sein |
| 2 | Ein Request des Bypass-Arms endete **ohne Usage**, weil der Host ihn abbrach. | **hoch** für jede Tokenaussage | Der Abbruch muss **begründet** werden (Host-Shutdown, Zeitgrenze, Aufgabenabbruch); die Ursache ist offen |
| 3 | Der Tokenunterschied wird von der **Turn-Anzahl** getragen (5 gegen 2). | **hoch** | Erst **mehrere** Paare trennen Behandlung und Modellstreuung — ein Paar kann es nicht |
| 4 | Der **Provider-Cache** trägt zwei Drittel der Summe von Arm A. | **hoch** für jede Tokenaussage | Die nicht gecachten Tokens werden getrennt ausgewiesen; die Cache-Quote steht im Bericht |
| 5 | Der **Restore-Pfad** wurde im Live-Lauf nicht ausgelöst (0 Restore-Aufrufe in beiden Armen). | mittel | Die native Restore-Abnahme besteht **16 von 16**; ein Restore im Live-Betrieb ist ungemessen |
| 6 | Ein Arm kann durch eine Gedenkschleife mehr Turns als der andere brauchen. | mittel | Das Arm-Budget (**12**) schneidet den Fehlerfall ab; der Slot bleibt verbraucht |
| 7 | Ein Operator, der `curl` in einer Shell benutzt. | **Verfahrens-, kein technischer Mangel** | liegt außerhalb jeder Kontrolle dieses Repositories |

---

## 9. Die Änderungen dieses Auftrags

| Datei | Änderung |
|---|---|
| `scripts/tk14-e3-12-isolation-preflight.mjs` | **neu** — der Isolation-Preflight: Arm A, Arm B, der kontaminierte Bypass-Arm und der Negativtest am Start-Gate |
| `scripts/tk14-e3-12-safety-preflight.mjs` | **neu** — die zehn Sicherheits-Gates: Route, Redirect, Permits, Budgets, Identität, Ledger-Wiederverwendung, Vergleichbarkeit, Probes |
| `scripts/tk14-r15-controlled-run.mjs` | **geändert** — das **Start-Gate** `isolationGate` (fail-closed, vor dem Host-, Route- und Key-Check), der Pflichtbericht `--isolation`, der Ausgabepfad `--out`, `spentWithoutUsage` im Arm-Erfolg |
| `scripts/tk14-e3-11-budget-preflight.mjs` | **geändert** — der Arm-Runner liefert Agentenheim, Sitzung und Kommandozeile; die Behandlung des Arms ist **erzwingbar** (für den kontaminierten Negativ-Arm) |
| `scripts/tk14-e3-11-live-evaluation.mjs` | **geändert** — die Usage-Vollständigkeit je Arm, die Tokenänderung wird **nur** bei vollständiger Usage gerechnet, der Freigabetoken und der Ausgabepfad sind parametrisierbar |
| `test/tk14-e3-12-isolation-and-usage.test.mjs` | **neu** — 11 Regressionstests: das Start-Gate (fehlend, fremder Host, kontaminierter Arm, Marker, keine Kompression, Negativtest) und die Usage-Vollständigkeit |
| `docs/planning/external-approvals.md` | **geändert** — die zwölfte E3-Freigabe als eigener Eintrag; Kopfzeile, Stand und die Zeilen E3 und „Jede Live-Aussage" nachgezogen |
| `docs/development/tk14-e3-12-autonomous-live-ab.md` | **neu** — dieser Bericht |

Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
Änderung an den Kompressionsstrategien, keine Änderung an der OMP-Binary.
