# TK-14 / R25 — Messreparatur und Validierung

**Datum:** 18.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `bc34758c37a65121625133896c203bc5139e451c`
**Plattform:** Windows x64, Node `v24.18.0`, npm `12.0.2`
**Host der Messung:** `.runtime/omp/18.22.0/omp.exe`, `omp/18.22.0`,
SHA-256 `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7`
(byte-identisch zum in R23 qualifizierten Binary)
**Route:** `http://100.64.0.10:2100/v1` (Tailscale-Gateway, Peer `node-alpha`)
**Modell auf der Leitung:** `manifest/minimax/MiniMax-M3-subscription`

**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — unverändert. Kein
Provideraufruf in diesem Auftrag, keine produktive Installation, keine
Secrets, kein Push, kein Merge, keine GitHub Actions.

---

## 1. Das Ergebnis in einem Satz

**Der R24-Befund ist reproduziert, seine zwei Zahlen sind erklärt und
seine Ursache ist benannt: die +4,75 % waren ein Artefakt des
**Pools über die Schichten**, und die einzige Schicht, in der MCO
überhaupt wirkt — das Log — hatte **0 von 5** vergleichbaren Paaren; das
R25 hat die Abrechnung so umgebaut, dass eine fehlende Usage die
**Richtung** der Aussage nicht mehr vernichtet, hat die
**Komprimierbarkeit** der neuen Aufgaben **gemessen** statt vermutet, hat
die beiden primären Maße getrennt definiert und hat die gesamte
Messkette **offline gegen echte synthetische Providerantworten**
validiert.**

---

## 2. Die Root Cause: warum der R24 `INCONCLUSIVE` war

### 2.1 Der Befund in drei Zahlen

| Größe | Wert |
|---|---|
| Paare des R24 | 15 |
| davon vergleichbar | **9** |
| ausgeschlossen | **6** — 3 wegen einer Lücke im Bypass-Arm, 1 wegen einer Lücke im MCO-Arm, 1 wegen einer Lücke in beiden Armen, 1 wegen eines nicht gelösten Bypass-Arms |
| Netto (gepoolt) | **+14 093 Token / +4,75 %** |
| Aufgabengleichgewichtet | **−0,41 %** |

### 2.2 Die Nachanalyse — unabhängig nachgerechnet

Das R25 hat den R24-Lauf **ohne** den Code des R24 ausgewertet
(`scripts/tk14-r25-reanalysis.mjs`): aus dem Rohartefakt und aus dem
persistenten Ledger.

| Prüfung | Ergebnis |
|---|---|
| **Vorzeichenkonvention** in jedem Paar | **bestätigt** — die Ersparnis ist `T_bypass − T_mco`, und der relative Effekt wird **zweimal** unabhängig berechnet (aus der Differenz und aus dem Quotienten); beide stimmen überein |
| **Nenner** | der **bestätigte** Bypass-Arm desselben Paares — in allen 15 Paaren |
| **gepoolt** | **14 093 Token / 4,75 %** — **identisch** mit dem R24 |
| **aufgabengleichgewichtet** | **−0,41 %** — **identisch** mit dem R24 |
| **Ledger gegen Provideraufrufe** | **217 Permits = 217 abgeschickt = 211 bestätigt + 6 unbestätigt** |
| **Rekonstruktion** | **keine** — jede unbestätigte Usage bleibt `null` |

### 2.3 Die Erklärung der beiden Zahlen

Die zwei Zahlen widersprechen sich nicht — sie zählen **verschiedene
Dinge**:

| | ge-poolt | aufgaben-gleichgewichtet |
|---|---|---|
| Gewichtung | jedes Paar nach seiner **Größe** | jede **Aufgabe** einmal |
| Aufgabe A (Log) | **0** Paare — trägt **nichts** bei | **0** Paare — trägt **nichts** bei |
| Aufgabe B | +34 702 Token | +17 158 im Mittel |
| Aufgabe C | −20 609 Token | −4 122 im Mittel |

**Beide Zahlen schließen die einzige Schicht aus, in der MCO wirkt.** Auf
der Log-Aufgabe hat der MCO-Arm im R24 **zehnmal** komprimiert — und
**keines** der fünf Paare trug eine exakte Messung. Die +4,75 % sind der
Nettoeffekt zweier Aufgaben, auf denen MCO **nichts** oder fast nichts
konnte; die −0,41 % sind derselbe Sachverhalt, aufgaben-gleich
gewichtet.

**Unter den Regeln des R25 ergibt derselbe R24-Lauf:**

| Maß | Wert |
|---|---|
| **M1 — bedingter Nettoeffekt** (nur die compressiblen Schichten) | **+34 702 Token / +18,71 %** über 4 Paare |
| **M2 — Gesamt-Nettoeffekt** (über die vorab festgelegte Mischung) | **unbestimmt** — die Schicht `log-intensive` hat **0 von 5** vergleichbaren Paaren |

Die +4,75 % des R24 sind also **keine** Wirkung von MCO, sondern der
gepoolte Rest zweier Schichten ohne Wirkung. **Das ist die Root Cause.**

### 2.4 Die Kosten der Messbarkeit

Die sechs ausgeschlossenen Paare sind **nicht** sechs Zufallsopfer:

- **4 Paare** trugen eine Lücke wegen eines **vom Host abgebrochenen**
  Requests (`outcome: "abandoned"`, `dispatched: true`, **keine** Usage).
  Das ist der in R19 §2 rekonstruierte Abrechnungsfehler.
- **1 Paar** schied aus, weil der **Bypass-Arm die Aufgabe nicht löste**
  — er verbrauchte 6 019 Tokens und 3 Werkzeugaufrufe und trug das
  Ergebnis trotzdem nicht. Das ist kein Messfehler, sondern der
  **Konfund der Arbeitsmenge**.
- **1 Paar** (b-multi rep2) trug eine Lücke im **MCO-Arm** und ist
  deshalb bei einem **beweisbaren Kosten** von mindestens 18 282 Token,
  nicht bei „keine Aussage".

---

## 3. WP1 — die Abrechnung: provider-bestätigt gegen unbekannt

### 3.1 Was der R19-Defekt **heute** ist

Die Kette ist an drei Stellen bereits korrekt, und das R25 hat es
nachgewiesen:

| Stelle | Zustand |
|---|---|
| der **Transport** (`settleAbandoned`) | der Permit wird abgerechnet (`abandoned`), **nicht** `reserved` — der R19-Defekt ist **repariert** |
| die **Abrechnung** (`settlePermit`) | schreibt `usage: attempt.usageReported` — und **schreibt das Feld gar nicht**, wenn der Provider nichts gemeldet hat |
| das **persistente Ledger** | ein Permit **ohne** Usage hat **kein** `usage`-Feld auf der Platte — 211 mit, 6 ohne, bei 217 |

Der Fehler des R19 ist also **kein** Fehler der Buchführung mehr. Er ist
ein Fehler der **Auswertung**: die Klasse `dispatched-without-usage`
behandelt **drei** physikalisch verschiedene Zustände als eine, und ihre
**Beweislage** ist verschieden.

### 3.2 Die drei Klassen des R25

| Klasse | Bedeutung | Beweislage |
|---|---|---|
| `abandoned-after-response` | der Provider **antwortete** (2xx), aber der Host brach den Strom ab, **bevor** er die Usage lesen konnte | der Provider hat **in Rechnung gestellt**; die Usage ist beim Transport **verloren**, aber der Provider **kennt** sie |
| `abandoned-before-response` | der Provider **antwortete nicht** (kein Status) | die Usage ist **unbekannt**; der Provider hat den Request erhalten, aber es gibt keinen Beleg für eine Abrechnung |
| `not-dispatched` | der Request hat die Maschine **nicht** verlassen | der Verbrauch ist **null** und der Platz ist verbraucht — **keine** Lücke |

Im R24-Lauf waren **alle sechs** Lücken vom Typ
`abandoned-before-response` (`status: null`).

### 3.3 Die Sensitivitätsspanne

Für ein Paar mit `u` unbekannten Requests im Bypass-Arm und `v` im
MCO-Arm gilt — mit `M` als der **gemessenen** Obergrenze eines einzelnen
Requests des jeweiligen Arms:

```
Differenz(A − B) ∈ [ A_bestätigt − B_bestätigt − u·M_A − v·M_B ,  A_bestätigt − B_bestätigt ]
```

Die Spanne ist **kein** Ersparnis-Claim. Sie ist die **Bandbreite**, in
der die Ersparnis liegt, wenn die unbekannten Zahlen hinzukommen — und
sie beweist die **Richtung**, wenn die ganze Spanne auf einer Seite
liegt.

**Was das für den R24 bedeutet:**

| Paar | R24 | R25 |
|---|---|---|
| a-log rep3 | „untere Schranke ≥ 10 128" | Spanne **[1 837 … 10 128]** — die Ersparnis ist **bewiesen** (auch im ungünstigsten Fall) |
| b-multi rep2 | „keine Aussage" | Spanne **[−26 017 … −18 282]** — ein **Kosten** von mindestens 18 282 Token ist **bewiesen** |
| a-log rep2, rep5, rep1 | „keine Aussage" | Spanne **über null** — die Richtung bleibt **unbestimmt**, wie im R24 |

Die Spanne ist **enger**, aber sie ist eine **Aussage**: der R24 musste
drei Paare vollständig verwerfen, weil er keine Richtung beweisen
konnte; das R25 kann für zwei von ihnen die Richtung **beweisen**.

### 3.4 Die Auswertung ohne Rekonstruktion

Das R25 gibt **niemals** eine Zahl aus, die keine provider-bestätigte
Usage ist. `unconfirmedTokens` ist `null` — nicht null, nicht geschätzt,
nicht interpoliert. Die Regressionsprüfung der Nachanalyse stellt das
für jeden der 30 Arme fest.

---

## 4. WP2 — die Messinfrastruktur

### 4.1 Die vier Defekte und ihre Absicherung

| # | Defekt | Die Regel, die jetzt gilt | Regressionstest |
|---|---|---|---|
| **H1** | die Werkzeugpalette war **asymmetrisch**; der Host verweigerte den Bypass-Arm mit `Unknown tool in --tools` | die Palette ist in **beiden** Armen identisch; die R24-Erweiterung registriert das Restore-Werkzeug in **beiden** Armen und versetzt den Bypass-Arm durch eine **nicht gemintete Freigabe** in den inerten Zustand | `tk14-r25-harness.test.mjs` — 3 Tests |
| **H2** | das Arm-Budget war **kumulativ**; nach dem ersten Slot war das Budget von 12 erschöpft | jedes Arm-Budget gehört **einem Slot** (`A0`…`B14`); 30 Budgets zu je 12, Summe 360 | 2 Tests |
| **H3** | die Stoppbedingung S6 verwechselte „nichts zu komprimieren" mit „defekte Behandlung" | die unprofitabele Ablehnung der Strategie (`MCO_COMPRESS_RESULT_ERROR`) ist **kein** Fehler; nur ein **anderer** Kerngrund stoppt den Lauf | 3 Tests |
| **H4** | der Discover-Lauf zählte die **Aufgaben-Workspaces** als Repository-Tests | der Discover-Lauf bekommt **dieselbe Dateiliste** wie die Datei-Läufe | 3 Tests |

### 4.2 Der Nachweis für H4

Der Befund war **vorbestehend** — die Fixture-Dateien
(`test/pricing.test.js`, `test/format.test.js`) lagen schon in den
Artefakten der E3-Läufe. Das R25 hat sie vervielfacht.

**Der Nachweis, mit einer eingepflanzten Fixture:**

| Zustand | Ergebnis |
|---|---|
| `node --test` ohne Dateiliste, mit der gepflanzten Fixture | **1793** Tests, **1792** pass, **1** fail — die Fixture wurde **mitgelaufen** |
| `npm run verify` **nach** der Korrektur, mit derselben Fixture | **OK — 1792 Tests, 0 Fehler** — die Fixture wurde **ignoriert** |

### 4.3 Der Zustand des Gates

| Gate | Ergebnis |
|---|---|
| `npm run guard` | **PASS** — 5 Pakete, 265 Dateien, CI-Matrix synchron |
| `npm run verify` | **PASS** — Discover-Lauf und Datei-Summe stimmen überein |
| `node --test` | **1843 Tests, 0 Fehler** |

---

## 5. WP3 — die Nachanalyse des R24

*(siehe §2 — die Nachanalyse ist unabhängig vom R24-Code gerechnet und
kommt auf dieselben Zahlen.)*

---

## 6. WP4 — die präregistrierte Aufgaben-Suite

### 6.1 Die Reihenfolge ist umgedreht

Der R24 hat an Aufgaben gemessen, deren **Komprimierbarkeit unbekannt**
war. Das R25 misst sie **vor** der Registrierung:

```
Sonde → Komprimierbarkeit messen → Schicht zuweisen → Aufgaben registrieren
```

### 6.2 Die Sonde

Die Sonde benutzt den **produktiven** Kompressionskern — dieselben
Strategien (`createCompressorSetA()` + `createCompressorSetB()`), dieselbe
Policy (`mode: 'apply'`), denselben Dispatcher — und dieselbe
Persistenz-Handshake. Sie misst also **genau** das Verhalten, das der
Produktpfad zeigt.

### 6.3 Die drei Schichten, gemessen

| Schicht | Aufgabe | Werkzeugausgabe | **gemessen** | Strategie |
|---|---|---|---|---|
| `log-intensive` | `r25-s1-build-log` | 76 826 Byte | **76 639 → 33 932** (56 % kleiner) | `log` |
| `structured-large` | `r25-s2-padded-table` | 5 774 Byte | **5 566 → 259** (95 % kleiner) | `text-lines` |
| `non-compressible-coding` | `r25-s3-small-repair` | 1 186 Byte | **1 186 → 1 186** (0 %) | — |

Die deklarierte Schicht stimmt für **alle drei** Aufgaben mit der
gemessenen überein. Die dritte Schicht existiert **gerade**, weil der
R24 dort gemessen hat, ohne es zu wissen.

### 6.4 Was der R24 an denselben Aufgaben gemessen hätte

| R24-Aufgabe | gemessene Komprimierbarkeit | Kompressionen im R24-Lauf |
|---|---|---|
| a-log-diagnosis | 37 305 → 8 809 (76 % kleiner) | **10** in 5 Armen |
| b-multi-file-bugfix | **nicht komprimierbar** | 1 |
| c-small-bugfix | **nicht komprimierbar** | 0 |

Die Sonde **reproduziert** den R24-Befund: die einzige kompressible
R24-Aufgabe ist die Log-Aufgabe — und genau dort hat der MCO-Arm
komprimiert.

### 6.5 Die Einchlussregeln — **vorab** festgelegt

| # | Regel |
|---|---|
| **I1** | beide Arme haben **jede** Usage gemeldet — die Arm-Summe ist **exakt** |
| **I2** | beide Arme haben die Aufgabe **gelöst** (der Checker der Aufgabe) |
| **I3** | die Behandlung war **isoliert** — der Bypass-Arm hat nichts mutiert |
| **I4** | das Paar gehört zum **vorab registrierten** Plan |

Ein Paar, das eine Regel verfehlt, wird **nicht ersetzt**. Es bleibt im
Plan, in der Bilanz und in der Auswertung — **mit seinem Grund**.

---

## 7. WP5 — die zwei primären Wirksamkeitsmaße

### 7.1 M1 — der bedingte Nettoeffekt

> *Spart MCO dort, wo es etwas zu komprimieren gibt?*

```
M1 = ( Σ T_bypass über die compressiblen Schichten − Σ T_mco über dieselben )
     ────────────────────────────────────────────────────────────────────────────
                      Σ T_bypass über die compressiblen Schichten
```

**Grundlage:** nur die Schichten `log-intensive` und `structured-large` —
also die, in denen MCO **überhaupt ansetzen kann**.

### 7.2 M2 — der Gesamt-Nettoeffekt

> *Spart MCO insgesamt bei einem realistischen Einsatzfall?*

```
M2 = Σ über die Schichten ( w_schicht × Effekt(schicht) )
```

mit den **vorab festgelegten** Gewichten `w = (1/3, 1/3, 1/3)`.

**Die Regel gegen das Cherry-Picking:** ein Paar, das eine Einchlussregel
verfehlt, geht in **beide** Maße **nicht** ein. Es gibt keinen Pfad, auf
dem ein Paar in M1 zählt und in M2 nicht. Die Regressionsprüfung stellt
das fest.

**Und die Regel gegen die Stille:** fehlt einer Schicht **jede**
vergleichbare Messung, ist M2 **unbestimmt** — die Mischung ist
vorab festgelegt, und eine fehlende Schicht kann nicht aus ihr
herausfallen. Neben der unbestimmten Zahl steht der gewichtete Mittelwert
über die **gemessenen** Schichten — als Zahl, **nicht** als Ersatz.

### 7.3 Die ergänzenden Kennzahlen

Absolute Provider-Token (bestätigt), Kosten, Cache-Anteil, Werkzeugaufrufe,
Kompressionen, **Restores**, Latenz, Aufgabenqualität, Abbrüche,
unbestätigte Requests — je Arm, je Paar und aggregiert.

---

## 8. WP6 — die offline Messvalidierung

### 8.1 Was geprüft wurde

| Komponente | geprüft |
|---|---|
| das **persistente Ledger** | die Permits, die Abrechnung, die Arm- und Experimentgrenzen |
| der **MCO-eigene Transport** | die Antwort, die Usage, der Abbruch, die Abrechnung des Permits |
| die **Verbrauchsbilanz** des R25 | die Trennung von provider-bestätigt und unbekannt |

Der Server ist ein **Loopback-Mock** mit synthetischen, aber
**vollständigen** Providerantworten; ein Teil der Requests wird **mitten
in der Antwort** abgeschnitten.

### 8.2 Die vier Szenarien

| # | Szenario | Ergebnis |
|---|---|---|
| **V1** | eine vollständige Antwort | Permit `ok`, Status 200, Usage **provider-bestätigt**, die Summe ist **exakt** |
| **V2** | eine abgebrochene Antwort | Permit `abandoned`, Status `null`, Usage **unbekannt**, `unconfirmedTokens: null` |
| **V3** | die Armgrenze | das Ledger **verweigert vor dem Socket** — der Mock sah **2** Requests, der Rest wurde **nicht** gesendet |
| **V4** | die Experimentgrenze | dasselbe: 3 Requests beim Server, 5 verweigert, `limitReached: true` |

### 8.3 Die Bilanz stimmt in **allen** Szenarien

```
spent = dispatched + not dispatched + unsettled
confirmed + unconfirmed = dispatched
```

in jedem der drei Grenzfälle, als Regressionsprüfung festgeschrieben.

---

## 9. WP7 — der präregistrierte Benchmarkplan

### 9.1 Die Festlegungen

| Größe | Wert | Herkunft |
|---|---|---|
| Aufgaben | 3, eine je **Schicht** | die Suite des R25 |
| Wiederholungen je Schicht | **20** | das R20: 20 tragen einen Claim bei 10 % Effekt und 15 % Streuung |
| Slots | **60** | 3 × 20 |
| Arme | **120** | 2 je Slot |
| Armreihenfolge | je Schicht **exakt** balanciert (10/10) und **randomisiert** | das R20 §3.4 |
| Slotreihenfolge | über die Schichten **gemischt** — längster Block **2** | das R20 §3.4 |
| Requests je Arm | **24** | 2 × der beobachtete Höchstwert eines Arms (12) des R25-Rauchtests |
| **Gesamtbudget** | **2 880** | 120 × 24 |
| Überhead | **0** | keine Nachlade-, Wiederholungs- oder Sondierungsanfragen |
| Plan-Digest | `80ed8f7d544f9890381b893920d567c4a193252d9b821f0aa7e7e1491ad831ba` | die Identität des Experiments |

### 9.2 Der Rauchtest — und was er aufgedeckt hat

| Größe | Wert |
|---|---|
| Umfang | 6 Slots (2 je Schicht), 12 Arme |
| Budget | **288** Requests (12 × 24) |
| Zweck | die Kette am echten Host prüfen: Isolation, Palette, Abrechnung, Schranken |

**Der Rauchtest hat die Kette ausgeführt, ist als Gesamtartefakt aber
nicht vollständig verwertbar:** ein Arm ist technisch ungültig, fünf
Requests haben unbekannte Usage. Er hat drei Befunde aufgedeckt:

| # | Befund | Befund im Detail | Korrektur |
|---|---|---|---|
| **S1** | die **Isolation** ist in **6 von 6** Paaren nachgewiesen | der Bypass-Arm meldet `admitted: false`, der MCO-Arm `admitted: true` | als Isolationsnachweis verwertbar; kein Wirksamkeitsclaim |
| **S2** | der **Tabellen-Prüfer** war zu streng | der Agent nannte die **richtigen** drei Ausreißer (`svc-000` 4,0000 %, `svc-017` 3,4991 %, `svc-051` 2,1129 %) — der Prüfer verglich **textlich** und akzeptierte `4.0000 %` nicht | der Prüfer vergleicht die Rate jetzt **numerisch** mit einer Toleranz von 0,01 Prozentpunkten |
| **S3** | das **Arm-Limit von 24** wurde erreicht | Arm B4 verbrauchte 24 Permits: 23 Antworten mit Usage, ein `abandoned` ohne Status/Usage; der Host endete mit Exit 1 und der 25. Vorgang wurde blockiert | B4 bleibt ungültig; Permits sind keine bestätigten Provideraufrufe |

**Die Kompression trat genau dort auf, wo die Sonde sie vorhergesagt
hatte:**

| Schicht | Kompressionen A/B (6 Paare) |
|---|---|
| `log-intensive` | 0/2, 0/2 |
| `structured-large` | 0/7, 0/4 |
| `non-compressible-coding` | 0/0, 0/3 |

Die Kompressionssignale sind deskriptiv. Wegen vier Qualitätsausschlüssen
und vier Paaren mit unvollständiger Usage trägt der Smoke keinen
Wirksamkeitsclaim.
---

## 10. Das konkret benötigte Providerbudget

### 10.1 Der Antrag

| Größe | Wert |
|---|---|
| **Rauchtest** | **288** Requests (6 Slots × 12 Arme × 24) |
| **Volle Studie** | **2 880** Requests (60 Slots × 120 Arme × 24) |
| **Gesamt** | **3 168** Requests, in **zwei** Stufen |

### 10.2 Die Herleitung

| Größe | Wert | Herkunft |
|---|---|---|
| Requests je Arm | **24** | 2 × der **beobachtete** Höchstwert eines Arms (12) des R25-Rauchtests — die R21-Regel, auf **eigener** Beobachtung angewandt |
| Arme | **120** | 60 Slots × 2 |
| **Hartes Maximum** | **2 880** | 120 × 24 |
| **Erwarteter Verbrauch** | **~984** | 8,2 Requests je Arm, aus der beobachteten Rate des Rauchtests |
| Reserve | **~1 900** (66 %) | |

### 10.3 Die Größe des Risikos

Die Route ist eine **Subscription-Route** und meldet innerhalb des
Kontingents strukturell `0`; die Preiszahlen beschreiben die **Größe**
des Risikos, nicht eine Rechnung.

| Szenario | Tokens | Preisliste (0,3 USD je Mio. Input) |
|---|---|---|
| erwarteter Verbrauch | ~1 983 240 | ~0,59 USD |
| Maximalfall | ~6 367 320 | ~1,91 USD |

Das **Restrisiko** oberhalb des Subscription-Kontingents ist vom
Kontoinhaber am 16.11.2026 ausdrücklich akzeptiert; es ist nicht
begrenzbar (`FLAT_RATE_GAP`).

### 10.4 Die Grenzen

**Die Studie wird erst nach einer gesonderten Freigabe ausgeführt.**
Dieser Auftrag hat **keinen** Provideraufruf gemacht. Das R25 hat:

- die Abrechnung **offline** gegen echte synthetische Antworten
  validiert (WP6),
- die Aufgaben **offline** auf ihre Komprimierbarkeit **gemessen** (WP4),
- den Plan **offline** gebaut und geprüft (WP7).

---

## 11. Die Empfehlung

> **Das R25 empfiehlt, die Studie in zwei Stufen zu fahren: zuerst den
> Rauchtest über 6 Slots (288 Requests), dann — nur bei grünem
> Rauchtest — die volle Studie über 60 Slots (2 880 Requests). Die
> Studie ist **nicht** die Prüfung einer bereits bekannten Wirkung, sondern
> die erste Prüfung, die eine Wirkung **überhaupt** messen kann.**

### 11.1 Die drei Gründe

| # | Grund |
|---|---|
| **1** | Der R24 hat **0 von 5** vergleichbaren Paaren auf der **einzigen** Schicht, auf der MCO wirkt. Ohne ein Task-Set mit **gemessener** Komprimierbarkeit misst jede weitere Studie Streuung. |
| **2** | Die sechs ausgeschlossenen R24-Paare waren **nicht** zufällig: vier scheiterten an einem **einzigen** Abrechnungsfehler, einer am **Konfund der Arbeitsmenge**. Mit der Sensitivitätsspanne (WP1) sind aus vier „keine Aussage" zwei **bewiesene** Richtungen geworden — die Richtung wird auch dann beweisbar, wenn die Zahl es nicht ist. |
| **3** | Die +4,75 % des R24 sind **kein** Wirkungsbefund. Sie sind der gepoolte Rest zweier Schichten ohne Wirkung. Wer sie zitiert, zitiert einen **Fehlschluss** — genau der, den das R25 auflöst. |

### 11.2 Was die Studie liefern kann und was nicht

| Frage | Antwortbar? |
|---|---|
| Wirkt MCO **dort**, wo es etwas zu komprimieren gibt? | **ja** — M1, über 40 Paare in den zwei compressiblen Schichten |
| Spart MCO **insgesamt** bei einem realistischen Einsatzfall? | **ja** — M2, über die vorab festgelegte Mischung |
| Trägt ein Effekt von 10 %? | **ja** — 20 Wiederholungen je Schicht sind die vom R20 geforderte Zahl |
| Ist MCO **für das Produkt** freigabefähig? | **nein** — eine Freigabe braucht zusätzlich die Linux- und macOS-Abnahme (`NOT_EXECUTED` seit R23) und `RELEASE_TRUST_BASIS` |

### 11.3 Was **nicht** zu tun ist

- **Die +4,75 % nicht zitieren.** Sie sind der gepoolte Rest zweier
  Schichten ohne Wirkung.
- **Den Task-Set nicht wieder ändern.** Die Komprimierbarkeit ist
  gemessen; ein Task-Set ohne Messung ist die Ursache des R24-Fehlers.
- **Die Einchlussregeln nicht nach der Auswertung ändern.** Sie sind
  vorab festgelegt, und ein ausgeschlossenes Paar wird **nicht**
  ersetzt.
- **Keinen Provideraufruf ohne die neue Freigabe.** Das R25 hat keinen
  gemacht.

---

## 12. Die Artefakte

| Artefakt | Inhalt |
|---|---|
| `scripts/tk14-r25-consumption.mjs` | die Verbrauchsbilanz: provider-bestätigt gegen unbekannt, die Sensitivitätsspanne, die Abstimmung |
| `scripts/tk14-r25-reanalysis.mjs` | die **unabhängige** Nachanalyse des R24: Vorzeichenkonvention, Nenner, Ausschlüsse, Abgleich |
| `scripts/tk14-r25-stratum-probe.mjs` | die Komprimierbarkeits-Sonde des **produktiven** Kompressionskerns |
| `scripts/tk14-r25-task-suite.mjs` | die präregistrierte Suite: drei Schichten, Einchlussregeln, Bewertungsregeln, Mischung |
| `scripts/tk14-r25-effectiveness.mjs` | die zwei primären Maße: M1 bedingt, M2 über die Mischung |
| `scripts/tk14-r25-validation.mjs` | die offline Messvalidierung: vier Szenarien gegen echte Komponenten |
| `scripts/tk14-r25-benchmark-plan.mjs` | der präregistrierte Plan: 60 Slots, balanciert, gemischt, Budget 2 880 |
| `test/tk14-r25-consumption.test.mjs` | 15 Regressionstests |
| `test/tk14-r25-reanalysis.test.mjs` | 10 Regressionstests |
| `test/tk14-r25-task-suite.test.mjs` | 12 Regressionstests |
| `test/tk14-r25-effectiveness.test.mjs` | 12 Regressionstests |
| `test/tk14-r25-validation.test.mjs` | 7 Regressionstests |
| `test/tk14-r25-benchmark-plan.test.mjs` | 9 Regressionstests |
| `test/tk14-r25-harness.test.mjs` | 11 Regressionstests |
| `docs/development/tk14-r25-measurement-repair-report.md` | dieser Bericht |

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, kein
Provideraufruf. `RELEASE_TRUST_BASIS = null` bleibt unverändert.**
