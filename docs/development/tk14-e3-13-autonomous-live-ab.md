# TK-14 / E3 Nr. 13 — Die autonome Replikation

**Datum:** 17.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Commit:** `72bf7938cf5287b06ed95f0e06ebcd8117d08130`
**Plattform:** Windows x64, Node v24.18.0
**Route:** `http://100.64.0.10:2100/v1` (Tailscale-Gateway)
**Modell auf der Leitung:** `minimax/MiniMax-M3-subscription`

**Kein Push, kein Merge, keine GitHub Actions, keine Installation.**
Der Lauf hat **0 externe Requests** gegen die freigegebene Route
gesendet: **0** in Arm A, **0** in Arm B — **0 von 24** erlaubten
Requests, **kein** Refusal, **kein** Fallback, **kein** Redirect, **keine**
zusätzliche Provider-Probe.

---

## 1. Das Ergebnis in einem Satz

**Der Lauf ist vor dem ersten externen Request blockiert: der
qualifizierte Host `omp/18.20.3` existiert auf diesem Rechner nicht
mehr — der OMP-Auto-Updater hat ihn am 16.11.2026 durch die Version
18.22.0 ersetzt. Der Offline-Preflight ist vollständig gefahren und
**10 von 11** Gates sind grün; nur das Host-Gate ist rot.**

Der Grund ist **nicht** die Infrastruktur und **nicht** die Behandlung:
die Isolation der Behandlung, die Verweigerung eines kontaminierten
Arms, die Budgets, die Route und die Identitätsbindung zwischen Runner
und Provider sind **alle** bewiesen. Es fehlt **eine Datei**.

Damit liegt **kein** A/B-Vergleich vor. Es gibt **keine** Verbrauchsbilanz
aus einem Lauf, **keine** Tokenänderung und **keine** Klassifikation im
Sinne der vier Klassen aus §6 — es wurde **kein** Paar gefahren.

---

## 2. Die Freigabe und die Identität des Experiments

| Größe | Wert |
|---|---|
| Freigabetoken | `e3-2026-11-17-autonomous-live-replication-ab` |
| Freigabe-Digest (sha256) | `03d622a927b80e6b387e87398f3c035f5aff6e74140642538ad58ca74742e58e` |
| Experiment-Identifier | `e3-2026-11-17-autonomous-live-replication-ab` |
| Ablage des persistenten Ledgers | `artifacts/tk14-e3-13/egress-ledger` |
| Limit **des Experiments** | **24** externe Requests |
| Limit **je Arm** | **12** externe Requests — **je Arm durchgesetzt** |
| Aufgabe | `tk14-r14-a-log-diagnosis` (R14 Task A) |
| Flag | `--no-skills`, symmetrisch über beide Arme |
| Freigabedokument | `docs/planning/external-approvals.md` § „Die dreizehnte E3-Freigabe vom 17.11.2026 — Autonome Replikation" |

Die Grenzen hängen an **einer** Freigabe und **einer**
Experimentidentität: das Ledger schreibt sie vor dem ersten Request als
Policy (`limit`, `armLimits`, `experimentId`, `approvalSha256`) auf die
Platte und weist jeden Prozess ab, der eine andere Policy vorlegt. Die
verbrauchten Ledgers von **E3 Nr. 11**
(`artifacts/tk14-r15/egress-ledger`) und **E3 Nr. 12**
(`artifacts/tk14-e3-12/egress-ledger`) wurden mit der E3-13-Identität
**abgewiesen** (`MCO_R11_EGRESS_LEDGER_MISMATCH`) — sie wurden **nicht**
weitergeschrieben.

---

## 3. Der Offline-Preflight: 10 von 11 Gates

Das Preflight (`scripts/tk14-e3-13-preflight.mjs`) läuft **vollständig
offline**: das Modell ist der lokale Mock, der Transport ist der
MCO-eigene, und **kein** Socket verlässt das Loopback-Interface. Es
erzeugt die **neuen** persistenten Budgets der Freigabe und beweist jede
Grenze, die vor dem ersten externen Request gelten muss.

| # | Gate | Ergebnis |
|---|---|---|
| 1 | der qualifizierte Host ist vorhanden | **FAIL** — `MCO_E3_13_OMP_NOT_QUALIFIED` |
| 2 | das Ledger der dreizehnten Freigabe ist neu | **PASS** — 0 Permits, 0 Proben, Policy der E3-13-Identität |
| 3 | die Ledgers der elften und zwölften Freigabe werden abgewiesen | **PASS** — beide `MCO_R11_EGRESS_LEDGER_MISMATCH` |
| 4 | das Arm-Budget ist zwölf | **PASS** — der 13. Request wird mit `MCO_R11_EGRESS_ARM_LIMIT_REACHED` verweigert, 12 Requests auf der Leitung |
| 5 | das Experiment-Budget ist vierundzwanzig | **PASS** — der 25. Request wird mit `MCO_R11_EGRESS_LIMIT_REACHED` verweigert, 24 Requests auf der Leitung |
| 6 | ein Request ohne Arm-Permit wird verweigert | **PASS** — `MCO_R11_EGRESS_ARM_NOT_IN_POLICY`, **0** Requests auf der Leitung |
| 7 | die Route außerhalb der Allowlist wird verweigert | **PASS** — `MCO_R15_TRANSPORT_NON_LOOPBACK_ROUTE`, **0** Versuche, **kein** Socket |
| 8 | kein Redirect wird verfolgt | **PASS** — der `302` endet als `MCO_R15_TRANSPORT_REQUEST_FAILED`, **kein** zweiter Socket |
| 9 | Runner und Provider tragen **eine** Identität | **PASS** — siehe §3.3 |
| 10 | die Behandlung ist isoliert | **PASS** — siehe §3.2 |
| 11 | ein kontaminierter Arm wird vor jedem externen Request verweigert | **PASS** — `MCO_R15_TREATMENT_CONTAMINATED`, **0** Permits |

### 3.1 Der rote Gate: der qualifizierte Host

Die Freigabe nennt **einen** Host: `omp/18.20.3` mit dem SHA-256
`753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`.
Genau diese Datei wurde in den Läufen der elften und zwölften Freigabe
verwendet (`omp.exe.1794843271560.15032.0.bak` im OMP-Verzeichnis).

**Auf diesem Rechner ist sie nicht mehr vorhanden.** Das Update-Log von
OMP (`~/.omp/update/auto-update.log`) belegt den Vorgang:

```
Current version: 18.21.0
New version available: 18.22.0
Downloading patch from 18.21.0 (38.1MB)…
Patched and verified sha256:3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7
Installing update...
✔ Updated to 18.22.0 at C:\Users\researcher\AppData\Local\omp\omp.exe
```

Das Update hat die installierte Binary am **16.11.2026 um 23:35** durch
18.22.0 ersetzt **und** die Sicherung der alten Datei mitgedreht — der
Updater behält nur die zuletzt zwei Sicherungen. Der Bestand im
OMP-Verzeichnis ist heute:

| Datei | Version | SHA-256 | Rolle |
|---|---|---|---|
| `omp.exe` | **18.22.0** | `3987213b…d87569d7` | installiert, **nicht** qualifiziert |
| `omp.exe.1794868528518.28036.0.bak` | **18.21.0** | `2880d63e…9a67ec314` | Sicherung — laut Auftrag **ausgeschlossen** |
| `omp.exe.1794821490383.23360.0.bak` | **18.20.2** | `6dbb8ac3…abfb90` | Sicherung — anderer Digest, **nicht** der freigegebene |

**Keine** der drei Dateien trägt den freigegebenen Digest. Eine
systemweite Suche (`fd omp.exe` über `C:/`, `~/.omp`, `%TEMP%`,
`Downloads`, alle MCO-Checkouts) findet **keine** weitere Kopie. Der
Auftrag schließt 18.21.0 ausdrücklich aus und verbietet jede
Installation; das Herunterladen einer anderen Version wäre eine
Installation und **nicht** vom Auftrag gedeckt. Die Rechnung des
Preflights gegen den freigegebenen Digest ist damit eindeutig:

```
6dbb8ac3…  ≠  753c705d…     (18.20.2)
2880d63e…  ≠  753c705d…     (18.21.0)
3987213b…  ≠  753c705d…     (18.22.0)
```

Nach Bedingung 3 und Bedingung 4 der Freigabe folgt daraus zwingend:
**kein** externer Request, **kein** Paar. Der Preflight endet mit
`BLOCKED — MCO_E3_13_OMP_NOT_QUALIFIED`, und das Start-Gate des
Live-Laufs verweigert den Start aus demselben Grund.

**Wichtig:** Der Bypass-Arm und der MCO-Arm der Isolation wurden
trotzdem **beide** vollständig gefahren — gegen den lokalen Mock, mit
dem Host 18.20.2, der dem Release-Gate des Repositories entspricht
(`APPROVED_OMP_VERSIONS = ['18.20.2', '18.20.3']`) und dessen native
Hostintegration (18 von 18), native Restore-Abnahme (16 von 16) und
native Providerprüfung (**GO**) bestehen. Das belegt, dass die
Infrastruktur trägt; es macht den Digest des Messhosts nicht zum
freigegebenen.

### 3.2 Die Isolation der Behandlung

Gemessen an den **tatsächlich geladenen Extensions** und deren
**Laufzeitwirkung** — nicht an Umgebungsvariablen:

| Prüfung | Arm A (`bypass`) | Arm B (`mco`) |
|---|---|---|
| R15-Provider-Transport geladen | **ja** — 3 Requests auf der Leitung | **ja** — 2 Requests auf der Leitung |
| MCO-Kompressions-Extension installiert | **nein** | **ja** |
| MCO-Tool-Result-Hook beobachtet | **0** | **1** |
| Kompression versucht / angewandt | **0** / **0** | **1** / **1** |
| Store-Schreibvorgänge | **0** | **1** |
| Veröffentlichte Referenzen | **0** | **1** |
| MCO-Marker in der Sitzung | **0** | **2** (1 Summary, 1 Referenz) |
| Dateien im Store | **0** | **2** |
| Restore-Aufrufe | — | **0** |
| Werkzeugpalette | `bash` | `bash` |

Der **Negativtest** ist Teil des Befunds: ein **absichtlich
kontaminierter** Bypass-Arm (derselbe Arm, Behandlung eingeschaltet)
wurde erkannt (`detected: true`), und das **Start-Gate des
Live-Laufs** verweigerte den Start mit dem eindeutigen Code
`MCO_R15_TREATMENT_CONTAMINATED` — **0** externe Requests, **0** Permits
im Ledger der verweigerten Ausführung.

### 3.3 Identität und Route in Runner und Provider

Die Extension des Benchmarks wurde **im Prozess** gegen den lokalen Mock
gefahren und zweimal registriert: einmal mit der **gepinnten** Route der
Freigabe, einmal mit der Mock-Route, um ein Permit zu nehmen.

| Größe | Wert |
|---|---|
| Registrierter API-Name | `mco-r15-benchmark` |
| Registriertes Modell | `mco-r15-model` |
| Registrierte Route | `http://100.64.0.10:2100/v1/chat/completions` |
| Gepinnte Route | `http://100.64.0.10:2100/v1/chat/completions` — **identisch** |
| Endpunkt auf der Allowlist | **ja** — genau **eine** Adresse |
| Modell auf der Leitung | `manifest/minimax/MiniMax-M3-subscription` |
| Ledger des Providers | Limit **24**, Arm-Limits **A: 12 / B: 12**, `experimentId` = E3-13, `approvalSha256` = `03d622a9…42e58e` |

Der Permit wurde vom **Transport des Providers selbst** genommen, also
aus dem Ledger dieser Freigabe — Runner und Provider tragen damit
**eine** Identität und **eine** Route.

---

## 4. Die persistenten Budgets der Freigabe

Das Ledger der dreizehnten Freigabe liegt unter
`artifacts/tk14-e3-13/egress-ledger` und trägt die Policy:

| Größe | Wert |
|---|---|
| Limit des Experiments | **24** |
| Limit Arm A | **12** (verbraucht: **0**) |
| Limit Arm B | **12** (verbraucht: **0**) |
| `experimentId` | `e3-2026-11-17-autonomous-live-replication-ab` |
| `approvalSha256` | `03d622a9…42e58e` |
| Permits auf der Platte | **0** |
| Route-Probes | **0** |

Die **beiden** verbrauchten Ledgers der früheren Freigaben wurden mit
dieser Identität **abgewiesen** (`MCO_R11_EGRESS_LEDGER_MISMATCH`) und
**nicht** weiterverwendet. Das persistente Ledger ist für die
Request-Zählung maßgeblich, und es zählt **0**.

---

## 5. Das Live-Paar: nicht gefahren

Arm A und Arm B wurden **nicht** gestartet. Der Grund ist die Reihenfolge
der Gates: Der Preflight endet rot, also endet der Auftrag dort. Es
wurde **keine** Arm-Session gegen die freigegebene Route geöffnet, **kein**
Antworttext des Modells gelesen, **keine** Provider-Usage empfangen.

**Was daraus folgt:**

| Größe | Arm A (`bypass`) | Arm B (`mco`) |
|---|---|---|
| Externe Requests | **0** | **0** |
| Provider-Usage je Request | keine | keine |
| Input-/Output-/Cache-Token | keine | keine |
| Gesamttokens inklusive Cache | **keine Messung** | **keine Messung** |
| Nicht gecachte Tokens | **keine Messung** | **keine Messung** |
| Agenten-Turns | **0** | **0** |
| Werkzeugaufrufe | **0** | **0** |
| Kompressionsanwendungen | **0** | **0** |
| Restore-Aufrufe | **0** | **0** |
| Host-Kompaktierungen | **0** | **0** |
| Latenz | **keine Messung** | **keine Messung** |
| Aufgabenqualität | **nicht geprüft** | **nicht geprüft** |
| Usage-Vollständigkeit | **n/a — keine Usage** | **n/a — keine Usage** |

**Die Tokenänderung ist UNKNOWN.** Es liegt keine Messung vor, also
gibt es weder eine absolute noch eine prozentuale Änderung. Eine
**konservative Untergrenze** lässt sich **nicht** berechnen: eine
Untergrenze setzt gemessene Summen voraus, und hier sind **keine**
Summen vorhanden — der Abstand zwischen zwei nicht gemessenen Armen ist
nicht „mindestens 0", sondern **nicht bestimmt**. Die Felder bleiben
deshalb **leer** und werden nicht mit `0` gefüllt.

**Es wurde nichts bereinigt.** Das Ledger enthält **0** Permits; es
gab keinen Request, der hätte entfernt werden können. Die Abwesenheit
von Zahlen ist **keine** Nullverbrauchs-Aussage: sie bedeutet
„nicht gemessen", nicht „gemessen und null".

---

## 6. Die Klassifikation

| Klasse | Bedeutung | Befund |
|---|---|---|
| 1 | gültiger autonomer A/B-Vergleich mit Einsparung | — |
| 2 | gültiger autonomer A/B-Vergleich ohne Einsparung | — |
| 3 | Qualitätsunterschied | — |
| **4** | **technisch ungültiger Vergleich** | **zutreffend, aus einem anderen Grund als in E3 Nr. 12** |

**Klasse 4 ist die zutreffende Klasse**, aber sie hat hier eine
**andere Ursache** als in der zwölften Freigabe:

- In **E3 Nr. 12** wurden **beide** Arme gefahren, die Behandlung war
  isoliert, und der Vergleich wurde **allein** durch die unvollständige
  Provider-Usage ungültig (ein Request ohne Usage → exakte Änderung
  UNKNOWN, untere Schranke −16 240 Token).
- In **E3 Nr. 13** wurde **kein** Arm gefahren. Es gibt keine
  Vergleichsgröße, deren Gültigkeit zu prüfen wäre. Der Vergleich
  **entstand nicht**, weil die **Vorbedingung** — der qualifizierte
  Host — fehlte.

Die Verbrauchsbilanz der zwölften Freigabe bleibt **unberührt**: sie
enthält 8 Requests, davon **1** ohne Usage. Diese **1** wird **nicht**
geschätzt und **nicht** aus der Bilanz entfernt.

---

## 7. Der Vergleich von E3 Nr. 12 und E3 Nr. 13

| Größe | E3 Nr. 12 (16.11.2026) | E3 Nr. 13 (17.11.2026) |
|---|---|---|
| Treatment isoliert | **ja** | **ja** (im Preflight, offline) |
| Kontaminierter Arm verweigert | **ja**, vor jedem Request | **ja**, vor jedem Request |
| Externe Requests | **8** (A: 6, B: 2) | **0** |
| Requests mit Usage | **7** | **0** |
| Requests **ohne** Usage | **1** (Arm A) | **0** |
| Input-Token | 22 135 | **keine Messung** |
| Output-Token | 614 | **keine Messung** |
| Cache-Read-Token | 15 744 | **keine Messung** |
| Cache-Creation-Token | 0 | **keine Messung** |
| Gesamttokens inkl. Cache | 22 749 *(untere Schranke)* / 6 509 | **keine Messung** |
| Nicht gecachte Input-Token | 6 391 *(untere Schranke)* / 4 714 | **keine Messung** |
| Agenten-Turns | 5 / 2 | **0** / **0** |
| Werkzeugaufrufe | 8 / 2 | **0** / **0** |
| Latenz | 13 008 ms / 5 994 ms | **keine Messung** |
| Qualität | gelöst (8/8) / gelöst (8/8) | **nicht geprüft** |
| Klassifikation | **4** (unvollständige Usage) | **4** (kein Paar) |
| Exakte Tokenänderung | **UNKNOWN** | **UNKNOWN** |
| Konservative Untergrenze | 16 240 Token (71,387753 %) | **nicht berechenbar** |

**Was der Vergleich zeigt:** Der **positive Befund** der zwölften
Freigabe — die Richtung der Einsparung — ist **nicht repliziert**. Die
zwölfte Freigabe lieferte eine **untere Schranke** von −16 240 Token
(71,39 %), und diese Zahl beruht auf **7** vollständig abgerechneten
Requests; der achte Request des Bypass-Arms blieb ohne Usage. Die
dreizehnte Freigabe fügt **keine** Messung hinzu, weil sie vor dem
ersten Request endete.

**Ausdrücklich nicht geschätzt:** Die fehlende Usage des einen Requests
der zwölften Freigabe wird **nicht** imputiert. Die 22 749 Token des
Bypass-Arms bleiben eine **untere Schranke**, und die 16 240 Token
bleiben eine **untere Schranke** der Ersparnis. Der Abstand zwischen
den Armen der zwölften Freigabe kann **nur größer** sein als 16 240
Token, niemals kleiner — genau das ist der Grund, weshalb die zwölfte
Freigabe trotz der Lücke eine Richtung erkennen lässt. Die dreizehnte
Freigabe liefert **keine** Richtung, weil sie **keine** Zahlen hat.

---

## 8. Die Entscheidung: GO/NO-GO für R14 Task B

### **NO-GO** für R14 Task B als Live-Wirksamkeitsmessung.

| # | Frage | Antwort |
|---|---|---|
| 1 | Ist die **Infrastruktur** für einen autonomen Live-Lauf bereit? | **JA** — 10 von 11 Preflight-Gates grün; Budgets, Route, Identität, Isolation und Negativtest sind bewiesen |
| 2 | Ist die **Wirkung von MCO** gemessen? | **NEIN** — es wurde kein Paar gefahren; die Verbrauchsbilanz ist leer |
| 3 | Darf unter dieser Freigabe **noch** gelaufen werden? | **NEIN** — die Freigabe deckt genau **ein** Paar; der Versuch ist mit dem Preflight beendet |
| 4 | Was ist für eine gültige Messung nötig? | Ein Rechner mit dem **qualifizierten** Host `omp/18.20.3` (SHA-256 `753c705d…`) und eine **neue** E3-Freigabe für **ein** Paar |
| 5 | Ist R14 **Task B** als nächstes autonomes Ziel freigegeben? | **NEIN** — solange die gültige Wirkungsmessung von Task A aussteht, wäre Task B eine zweite Messung auf unbewiesener Grundlage |

**Für die Offline-Arbeit an R14 Task B ändert sich nichts.** Der
R14-Plan (`docs/development/tk14-r14-autonomous-e2e-plan.md` §9.2) gibt
die Offline-Vorbereitung frei; die **Live-Auswertung** bleibt nach
§9.1 NO-GO, und Task B schließt sich dieser Sperre an, bis ein
gültiger autonomer Vergleich vorliegt.

---

## 9. Die verbleibenden Risiken

| # | Risiko | Bewertung | Gegenmaßnahme |
|---|---|---|---|
| 1 | Der qualifizierte Host ist **nicht mehr vorhanden** und lässt sich ohne Installation nicht beschaffen. | **hoch — blockierend** | Der Host muss vom Anbieter bezogen und mit dem Digest `753c705d…` verifiziert werden; die Datei `omp.exe.1794843271560.15032.0.bak` aus den Läufen der elften und zwölften Freigabe wäre die exakte passende Binary. |
| 2 | Der Auto-Updater kann den qualifizierten Host **erneut** ersetzen. | **hoch** | Für die Dauer eines Laufs muss der Auto-Update abgeschaltet oder der qualifizierte Host außerhalb des Update-Pfads gehalten werden. Der Auftrag verbietet jede Installation — die Wiederherstellung der Datei ist eine **Entscheidung des Projektinhabers**. |
| 3 | Der Abbruch eines Requests ohne Usage (der Defekt der zwölften Freigabe) ist **ungeklärt**. | **hoch** für jede Tokenaussage | Die Ursache ist die **Host-Version**: der Abbruch trat unter 18.20.3 auf. Sie ist mit einem Lauf gegen den qualifizierten Host zu beobachten, nicht zu vermuten. |
| 4 | Der Unterschied wird von der **Turn-Anzahl** getragen (in E3 Nr. 12: 5 gegen 2). | **hoch** für jede Kausalitätsaussage | Ein einzelnes Paar trennt Behandlung und Modellstreuung nicht; die Aussage bleibt ein **explorativer Befund**. |
| 5 | Der **Provider-Cache** trug zwei Drittel der Summe des Bypass-Arms (15 744 von 22 749). | **hoch** für jede Tokenaussage | Die nicht gecachten Tokens werden getrennt ausgewiesen; die Cache-Quote steht im Bericht. |
| 6 | Das **Zusatzkostenrisiko** oberhalb des Subscription-Kontingents. | **ausdrücklich akzeptiert** | MiniMax M3 trägt als einzige der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token). Der Lauf kann es nicht begrenzen (`FLAT_RATE_GAP`); die Durchsetzung liegt beim Anbieterkontingent. **In diesem Lauf wurde kein Cent verbraucht.** |

---

## 10. Die Änderungen dieses Auftrags

| Datei | Art |
|---|---|
| `scripts/tk14-e3-13-preflight.mjs` | **neu** — der Offline-Preflight der dreizehnten Freigabe: die elf Gates, die Identitätsbindung in Runner und Provider, die neuen persistenten Budgets |
| `test/tk14-e3-13-preflight.test.mjs` | **neu** — fünf Regressionstests: die Identität der Freigabe, die Policy des Ledgers, die Verweigerung einer fremden Freigabe und die Codes der Gates |
| `docs/planning/external-approvals.md` | **geändert** — die dreizehnte E3-Freigabe als eigener Eintrag; Kopfzeile, Stand, E3-Zeile und die Zeile „Jede Live-Aussage" nachgezogen |
| `docs/development/tk14-e3-13-autonomous-live-ab.md` | **neu** — dieser Bericht |

**Die Artefakte des Laufs** (laufzeitbedingt, nicht committet):
`artifacts/tk14-e3-13/preflight.json` (der Preflight) und
`artifacts/tk14-e3-13/egress-ledger/` (die neuen Budgets: 0 Permits,
0 Proben).

Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
Änderung an Kompressionsstrategien, keine Änderung an der OMP-Binary.
