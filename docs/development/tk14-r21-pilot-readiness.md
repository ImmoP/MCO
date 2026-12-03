# TK-14 / R21 — Pilotvorbereitung und V1-Priorisierung

**Datum:** 17.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `9b88846`
**Plattform:** Windows x64, Node v24.18.0

**Ausschließlich offline. Kein Provideraufruf, keine neue E3-Freigabe,
keine Installation, kein Push, kein Merge, keine GitHub Actions.**

---

## 1. Das Ergebnis in einem Satz

**Der R21 legt einen kleinen autonomen Pilot fest — drei Aufgaben, fünf
Wiederholungen, 15 A/B-Paare, 30 Arme, ein hartes Request-Maximum von
**360** —, leitet dessen Budget aus dem **beobachteten** Verbrauch der
zwei echten Läufe ab statt es vom R20 herunterzurechnen, benennt den
**Cachezustand je Arm als nicht beobachtbar** (der Provider-Cache ist
global und über Läufe hinweg persistent), verhindert damit die
Wirksamkeitsentscheidung aus Pilotdaten ausdrücklich und priorisiert die
V1-Restarbeiten in sieben Bereichen — mit der Klarstellung, dass das
Produktionsgate heute **geschlossen** ist und die Linux- und macOS-
Abnahme **nicht** stattgefunden hat.**

Der zentrale Befund des Auftrags ist **nicht** die Planung, sondern eine
**Lücke in der Beobachtbarkeit**: das R20 verlangt in §9.2 Bedingung B
einen *verifizierten Cachezustand je Arm*. Diese Bedingung ist mit den
heutigen Werkzeugen **nicht erfüllbar**, und sie war es auch in den
beiden historischen Live-Läufen nicht — sie wurden trotzdem als
auswertbar behandelt.

---

## 2. Der Befund, auf den alles Weitere antwortet

### 2.1 Der Provider-Cache ist global, nicht armgebunden

Die drei Beobachtungen, die diesen Auftrag tragen, stammen aus den
Artefakten der beiden einzigen echten autonomen Live-Läufe.

**(a) Ein Lauf beginnt nicht mit einem kalten Cache.** Beide Läufe
fuhren **dieselbe** Aufgabe (`tk14-r14-a-log-diagnosis`), und der
**erste** Request des Bypass-Arms las bereits Cache-Token:

| Lauf | erster Request, Arm A | `cacheReadTokens` |
|---|---|---|
| E3 Nr. 12 | `inputTokens: 1130` | **128** |
| E3 Nr. 14 | `inputTokens: 1142` | **159** |

Ein **null**-Cache-Read im ersten Request eines Arms wäre das Signal
eines frischen Providerzustands. Beide Läufe zeigen einen kleinen
**von null verschiedenen** Wert: der Provider kannte einen Präfix, bevor
der Lauf begann.

**(b) Der Cache überlebt den Lauf — und die Session-Isolation erreicht ihn
nicht.** Innerhalb eines Arms liest der Cache fast den **eigenen**
Kettenzustand: in E3 Nr. 12 las der dritte Request **3 456** Cache-Token
— das ist der Input des **vorherigen** Requests (3 464, abzüglich der neu
erzeugten Ausgabe). Aber der **erste** Request des Arms las bereits
**128** Cache-Token, und der **zweite** las wieder **128**: ein
**stabiler Systempräfix**, den der Provider **vor** dem gemessenen Arm
schon kannte. Der **letzte** Request des Bypass-Arms las **7 040**
Cache-Token bei einem `inputTokens` von **7 170** — mehr, als die Kette
**innerhalb** des Laufs hergeben konnte. In E3 Nr. 14 ist es der
**vierte** Request des Bypass-Arms: **14 888** Cache-Token bei
`inputTokens: 14 891` — bei einem Kontext, der größer war als jeder
frühere Input **desselben** Arms.

**Die Ursache ist im Artefakt belegbar.** Der **Preflight** desselben
Laufs fährt **gegen dieselbe Live-Route** (`http://100.64.0.10:2100/v1/chat/completions`)
und macht dabei **5 Wire-Requests** (3 im Bypass-Arm, 2 im MCO-Arm, siehe
`artifacts/tk14-e3-14/preflight.json`), **bevor** der gemessene Arm
beginnt. Diese Requests wärmen den Providerpräfix. Der Preflight ist ein
**Teil desselben Experiments** — seine Requests laufen gegen dieselbe
Route, mit demselben Modell und demselben Systemprompt.

Die Folge ist präzise: **der erste Request eines Arms beginnt nie bei
einem Cache-Read von null**, weil die eigene Vorbereitung ihn bereits
gewärmt hat. Das ist keine Provideranomalie und kein Fehler des
Preflights — es ist die **Reihenfolge** des Laufs. Sie ist aber genau das,
was die Forderung nach einem „frischen Cachezustand je Arm" unerfüllbar
macht: **die Frische lässt sich nur herstellen, indem man auf die
wärmenden Requests verzichtet.**

**(c) Die Session-Isolation wirkt nicht auf den Provider-Cache.** Die
Isolation, die das R20 herstellt, betrifft Agenten-Heim, Workspace,
Store, `LOCALAPPDATA` und Session. Sie betrifft **nicht** den
Provider-seitigen Cache: der Provider kennt keinen Sitzungs- oder
Armbegriff. Ein „frischer Arm" ist lokal frisch und provider-seitig
warm.

### 2.2 Was daraus folgt

| # | Befund | Folge |
|---|---|---|
| C1 | Der Cachezustand eines Arms ist **nicht beobachtbar** | Das R20 §9.2 Bedingung B („verifizierter Cachezustand je Arm") ist **nicht erfüllbar**. |
| C2 | Ein Cache-Read ist ein **Zustandsindikator**, kein Verbrauch | Der Cache-Read belegt, dass ein Präfix beim Provider **war** — nicht, dass er **berechnet** wurde (R19 §8.4). |
| C3 | Die Primärmetrik bleibt gültig | Weil sie die Cache-Token **einschließt**, ist sie gegenüber dem Cachezustand **invariant** (R20 §5.3). |
| C4 | Der **Cache-Anteil** und die **Kosten** bleiben unproven | Sie hängen am Cachezustand. Sie werden als Kovariate gemessen, nicht behauptet. |
| C5 | Der Mock bildet das **falsch** ab | Der Mock-Harness leert den Cache **je Zelle** (`route.state.prefixes.clear()`), der echte Provider nicht. Der Mock unterstellt eine Isolation, die live **nicht** existiert. |

**Der Mock-Befund ist der gefährlichste**, weil er die Lücke unsichtbar
macht: der Harness „beweist" eine Cache-Isolation je Zelle, die es live
nicht gibt. Er beweist damit die **Verdrahtung**, nicht die **Wirklichkeit**
— die genaue Umkehrung der Warnung, die das R20 §7.3 für die Mockzahlen
selbst formuliert.

### 2.3 Warum das die Wirksamkeitsentscheidung nicht kippt

Die Sorge liegt nahe: wenn der Cache zwischen den Armen übergeht, ist
der Vergleich verzerrt. Die Antwort des R20 steht, und sie hält:

1. Die Primärmetrik **schließt** die Cache-Token ein. Der Provider
   zählt einen gecachten Präfix **in** den Eingangstokens. Ein warmer
   Präfix ändert die **Kosten**, nicht die **Tokenzahl**.
2. Die Reihenfolge ist je Aufgabe **balanciert und randomisiert**, die
   Slotreihenfolge über die Aufgaben **gemischt**. Ein systematischer
   Vorteil kann sich nicht in eine Richtung auflösen.
3. Der verbleibende Reihenfolgeeffekt wird als **Kovariate** gemessen
   (`orderEffect`), nicht weggdefiniert.

Der Cache ist also ein **Kosten- und Diagnostikthema**, kein
Wirksamkeitsthema. Er wird genau deshalb im Pilot gemessen und genau
deshalb als **UNKNOWN** ausgewiesen, wenn er nicht belegbar ist.

---

## 3. Der Pilotumfang

### 3.1 Das Gerüst

| Merkmal | Festlegung | Herkunft |
|---|---|---|
| **Design** | gepaart, zwei Arme je Slot, ein Slot = (Aufgabe, Wiederholung) | `buildPilotPlan()` |
| **Aufgabensatz** | die **drei** R20-Aufgaben, unverändert | `R21_SCOPE.tasks` |
| **Wiederholungen** | **5** je Aufgabe → **15 Slots**, **30 Arme**, **15 Paare** | `R21_SCOPE.repetitions` |
| **Armreihenfolge** | je Aufgabe balanciert (3/2 oder 2/3) und **randomisiert** | `armOrderBalance()` |
| **Slotreihenfolge** | über alle drei Aufgaben **gemischt** | `buildPlan()` des R20 |
| **Reproduzierbarkeit** | der Plan ist eine Funktion des Saatwerts; sein `digest` ist seine Identität | `buildPilotPlan()` |
| **Abbruchregel** | feste Slotzahl, **kein Ersetzen**, **kein Blick** auf die Wirksamkeit | `plan.stop` |
| **Seed** | `mco-r21-pilot-autonomous-evaluation-v1` | `R21_SEED` |
| **Digest** | `c3b64c3f950f1459fe914b4bfa57469a94172e698484d98b9e7805599ea81fa9` | `buildPilotPlan()` |

**Die Abweichung vom R20 ist genau eine:** die Wiederholungszahl. Nicht
die Metrik, nicht die Effektgröße, nicht die Aggregation, nicht das
Intervall, nicht das Qualitätskriterium, nicht die Vertrauensklassen.
Der Pilot ist derselbe Versuch auf fünfzehn statt sechzig Slots.

**Der Digest des Pilots ist ein eigener.** Der Digest des vollständigen
R20-Plans (`daad98d7…`) gilt **nicht** für den Piloten: fünfzehn Slots
sind ein anderes Experiment als sechzig. Ein Pilotlauf wird **nie** mit
einem R20-Lauf verglichen.

### 3.2 Was in beiden Armen identisch ist

Unverändert gegenüber dem R20:

| | |
|---|---|
| Aufgabe, Prompt | gleicher Prompt, gleiche Fixture, gleicher Snapshot-Digest |
| Modell | dieselbe Route, dieselben Parameter, `stream: false` |
| Werkzeugpalette | **identisch**, einschließlich `mco_restore_original` — im Bypass-Arm funktionslos, damit die Behandlung die einzige Variable bleibt |
| Limits | identisch (`maxToolCalls`, `maxTurns`, `maxWallClockMs`, `maxOutputBytes`) |
| Kompressionsstrategie | **unverändert** — die Log-Strategie von `@mco/core` |
| Session, Workspace, Store | je Arm **frisch** und **disjunkt** |

**Frisch und disjunkt je Arm** sind: der Agenten-Heim, der Workspace,
der Store, das `LOCALAPPDATA`, die Session. **Nicht** frisch und **nicht**
beeinflussbar ist der Provider-Cache (§2.1) — er wird gemessen, nicht
behauptet.

### 3.3 Was der Pilot **nicht** entscheidet

> **Aus fünf Wiederholungen je Aufgabe entsteht kein Wirksamkeitsclaim.**

| | Pilot | Belastbarer Claim |
|---|---|---|
| Wiederholungen je Aufgabe | **5** | **20** (bei 15 % angenommener gepaarter Streuung) |
| Geforderte Zahl (10 % Effekt, 15 % Streuung) | 5 | **18** |
| Fehlbetrag | **13** | — |

Die fehlenden dreizehn Wiederholungen sind eine **Lücke**, die benannt
wird, kein Detail, das wegdefiniert wird. Der Pilot meldet die
Messung **und ihre Grenze**; die Wirksamkeitsentscheidung aus
Pilotdaten ist ausgeschlossen — im Plan (`pilot.efficacyClaimAllowed =
false`), im Bericht (`claim.efficacyClaimAllowed = false`) und im
Protokoll selbst (`plan.stop` verbietet den Blick auf die Wirksamkeit
während des Laufs).

---

## 4. Das Request-Budget

### 4.1 Die Herleitung der 4 800

Die 4 800 des R20 sind **120 × 40**:

```
120 Arme  =  3 Aufgaben × 20 Wiederholungen × 2 Arme
 40 je Arm = requestsPerArm, ein fail-closed Limit
4 800     =  120 × 40
```

`budget.overheadRequests = 0`: es gibt **keine** Nachlade-, Wiederholungs-
oder Sondierungsanfragen. Die 40 sind ein **Limit**, keine Prognose — der
R20 hat sie ausdrücklich „auf dem oberen Rand, nicht als Ziel" bezeichnet.

### 4.2 Der beobachtete Verbrauch je Arm

Die beiden Zahlen stammen aus den Artefakten der echten Läufe, nicht aus
einer Schätzung:

| Lauf | Arm A (Bypass) | Arm B (MCO) | Summe je Slot | Quelle |
|---|---|---|---|---|
| E3 Nr. 12 | **6** (5 beantwortet, 1 ohne Usage) | **2** (2 beantwortet) | 8 | `artifacts/tk14-e3-12/live-evaluation.json` |
| E3 Nr. 14 | **4** (3 beantwortet, 1 ohne Usage) | **6** (6 beantwortet) | 10 | `artifacts/tk14-e3-14/live-evaluation.json` |

| Größe | Wert |
|---|---|
| **Beobachteter Höchstwert je Arm** | **6** (E3 Nr. 14, Arm B) |
| Beobachteter niedrigster Wert je Arm | 2 (E3 Nr. 12, Arm B) |
| Beobachteter Mittelwert je Arm | 4,5 |
| Beobachtete Spanne | **2 … 6** (Faktor 3) |

**Die Spanne ist der eigentliche Befund.** Der Verbrauch eines Arms
schwankt um den Faktor drei — zwischen zwei Läufen, in zwei Armen, auf
derselben Aufgabe. Genau diese Instabilität ist der Grund, warum das
R20 überhaupt Wiederholungen verlangt. **Eine Zahl, die den Verbrauch
eines Arms vorhersagt, gibt es nicht**; es gibt nur einen beobachteten
Bereich.

**Was in diesen Zahlen enthalten ist:** die Permits, die als `reserved`
**ohne** Usage endeten (in beiden Läufen genau eines, im Bypass-Arm).
Sie zählen **mit**, weil sie die Maschine verlassen **konnten**. Ein
Verbrauch, der solche Permits weglässt, wäre zu niedrig.

### 4.3 Das conservative Limit des Pilots

```
Limit je Arm   =  2 × beobachteter Höchstwert je Arm
                =  2 × 6
                =  12 Anfragen je Arm

Hartes Maximum  =  30 Arme × 12
                =  360 Anfragen
```

Die Regel ist eine **Verdopplung**, nicht eine Schätzung: sie lässt einen
Arm **drei** Anfragen mehr, als der beobachtete Höchstwert brauchte, und
sie stoppt einen Arm, der mehr als das Doppelte des Höchstwerts braucht.
Der sparsamste beobachtete Arm brauchte **2** Anfragen — das Limit lässt
ihm also das **Sechsfache**. Das ist die beabsichtigte Asymmetrie: die
beiden Läufe zeigen, dass **ein** Arm **2** und ein **anderer** **6**
brauchen, und das Limit muss den oberen Fall tragen, ohne den unteren
zu verschwenden.

**Zwei unabhängige Gründe für dieselbe Zahl.** Das R18 empfiehlt
unabhängig eine harte Grenze von **12 je Arm** (§6), hergeleitet aus dem
eigenen Offline-Messwert von 4 je Arm (×3). Der Pilot leitet 12 aus dem
Live-Höchstwert von 6 (×2) ab. Die Wege sind verschieden, die Figur
gleich — das ist ein Kreuzvergleich zweier Herleitungen, kein Zirkel.

**Das harte Maximum ist nicht die Erwartung.** Die Erwartung liegt
deutlich darunter:

| Größe | Wert |
|---|---|
| **Hartes Maximum** (das Ledger verweigert darüber) | **360** Anfragen |
| **Erwarteter Verbrauch** (beobachtete Rate × 15 Slots) | **~135** Anfragen (~9 je Slot) |
| Reserve | ~225 Anfragen (63 %) |

### 4.4 Die drei Zahlen getrennt

| Größe | Wert | Was sie ist |
|---|---|---|
| **Hartes Request-Maximum** | **360** | Die Grenze, die das Ledger **fail-closed** durchsetzt. Der Request, der sie überschreiten würde, wird **vor** dem Socket verweigert und **nicht** gesendet. |
| **Erwarteter Verbrauch** | **~135** (~9 je Slot) | Die Prognose auf Basis der beobachteten Rate. Sie ist **keine** Zusage und wird **nicht** als Limit verwendet. |
| **Mögliche Kosten** | siehe §4.5 | **Nicht** in Dollar. Die Route ist eine Subscription-Route. |

### 4.5 Das Kostenrisiko

Die freigegebene Route ist `manifest/minimax/MiniMax-M3-subscription`:

| | |
|---|---|
| Innerhalb des Plan-Kontingents | Die Route meldet strukturell **`0`** — es ist eine Flatrate. |
| Oberhalb des Kontingents | **nutzungsabhängig** abgerechnet: `0,3 / 1,2` USD je Mio. Input-/Output-Token. |
| Durchsetzung | **beim Anbieterkontingent**. |

**Der Pilot kann dieses Risiko nicht begrenzen.** Auf einer Flatrate-Route
gibt es keinen Dollarwert, gegen den eine Grenze geprüft werden könnte
(`FLAT_RATE_GAP`). Das Risiko ist real und es ist **bereits akzeptiert** —
im Kontoinhaber-Risiko der bestehenden E3-Freigaben. Die Grenze des
Pilots ist deshalb **zweifach**: das harte Request-Maximum (360) **und**
das Kontingent des Anbieters.

**Zur Größenordnung** — ausdrücklich **keine** Kostenaussage: der
erwartete Verbrauch von ~135 Anfragen liegt bei rund **16 500 Token je
Arm** im Mittel der beobachteten Läufe. Über 30 Arme sind das rund
**0,5 Mio. Token**. Selbst wenn die **gesamte** Menge als Eingangstoken
zu `0,3` USD je Mio. abgerechnet würde, ergäbe das etwa **0,15 USD** —
das ist die **reine Größenordnung** zur Abschätzung des Risikos, **keine**
Kostenaussage. Innerhalb des Kontingents meldet die Route ohnehin `0`.

**Der Grenzfall liegt anders.** Das Risiko entsteht nicht beim
erwarteten Verbrauch, sondern beim **harten Maximum**: 360 Anfragen sind
das **Dreifache** des Erwartungswerts, und ein Arm am Limit (12) trägt
im Verhältnis seines Anteils mehr Tokens als ein Arm im Mittel. Der
**Maximalfall** — jeder Arm am Limit von 12 Anfragen, fortgeschrieben
mit der **höchsten** beobachteten Tokenrate je Anfrage (22 749 Token bei
6 Anfragen, der Bypass-Arm des Laufs vom 12. November) — liegt bei rund
**53 100 Token je Arm** und damit bei rund **1,59 Mio. Token** über 30
Arme, was etwa **0,48 USD** entspräche. Auch dieser Maximalfall liegt
**innerhalb** eines Kontingents — **ohne** Kontingent wäre er eine
metered Abrechnung.

> **Was hier nicht gesagt wird:** keine Aussage über tatsächliche Kosten,
> keine `actual`-Klasse, keine Verifikation von H-15. `E1` (Zugang zu den
> Abrechnungsdaten) fehlt bis heute.

### 4.6 Keine Übertragung früherer E3-Freigaben

Die bestehenden Freigaben galten **je einem** Paar mit **12/24**
Anfragen (die zwölfte und die vierzehnte E3-Freigabe vom 16./17.11.2026).
Sie werden auf dieses Budget **nicht** übertragen:

* Der Umfang ist **anders**: ein Paar gegen 15 Paare.
* Das Budget ist **anders**: 24 gegen 360 Anfragen.
* Der Auftrag ist **anders**: ein Wirksamkeitsvergleich gegen eine
  Plausibilitäts- und Kostenstudie.
* Die Freigabe war **an eine Route, eine Aufgabe und ein Paar** gebunden.

`budget.priorApprovals.transferred = false` — im Code festgeschrieben und
durch einen Regressionstest gesichert.

---

## 5. Cache- und Abbruchdiagnostik

### 5.1 Der tatsächlich beobachtbare Cachezustand

Die ehrliche Antwort auf die Frage des Auftrags:

| Ebene | beobachtbar? | was der Pilot meldet |
|---|---|---|
| Cache-Read-Token je Request | **ja** | die Zahl, wie sie der Provider meldet |
| Cache-Creation-Token je Request | **ja** | die Zahl, wie sie der Provider meldet |
| Cache-Anteil je Arm | **ja** (als Kovariate) | die Summe über die Requests des Arms |
| **Cachezustand je Arm (frisch/warm)** | **nein** | **UNKNOWN** — mit Begründung |
| Provider-Receipt je Request | **nein** | nur die lokale Sicht des Transports |

Der Pilot erfindet **keine** Cache-Sonde. Eine Sonde wäre ein Request,
der im Ledger stünde und die Verbrauchsbilanz verschlechterte — genau
das, was das R20 §8.5 als „nicht zu tun" führt.

**Was der Pilot stattdessen tut:** er erfasst den Cachezustand **als
Kovariate**, soweit die Provider-Usage ihn preisgibt, und er kennzeichnet
ihn als **UNKNOWN**, soweit sie es nicht tut. Der Pilot **behauptet
nicht**, einen Cachezustand je Arm verifiziert zu haben.

**Und er benennt die eine Stelle, an der Frische herstellbar wäre.** Die
wärmenden Requests sind die **des Preflights**: er fährt gegen dieselbe
Route, bevor der gemessene Arm beginnt. Wer einen kalten Start je Arm
wollte, müsste den Preflight **aus** dem Cachepfad nehmen — etwa gegen
eine **eigene** Route, gegen einen anderen Providerpräfix oder **vor**
dem Lauf. Das ist eine **Entscheidung über den Aufbau des Laufs**, keine
Messfrage; das R20 schreibt sie nicht fest, und der Pilot trifft sie
**nicht** — er protokolliert sie als offene Entscheidung, weil jede der
drei Varianten eigene Kosten hat (ein eigener Providerpräfix ist nicht
freigegeben, und ein Preflight ohne Cachepfad verliert die Gates, die
er überhaupt liefert).

### 5.2 Die Übernahme der R19-Vertrauensklassen

Der Pilot rechnet **nicht** selbst: er ruft `usageConfidenceOf` aus
`scripts/tk14-r19-usage-confidence.mjs` auf. Die fünf Klassen bleiben
unverändert:

| Klasse | Bedeutung | Die Summe des Arms |
|---|---|---|
| `exact-complete-usage` | jede Anfrage hat ihre Usage gemeldet | **exakt** |
| `not-dispatched` | die Anfrage ist **nachweislich** nicht abgefahren | **exakt** (Verbrauch null, keine Lücke) |
| `dispatched-without-usage` | abgefahren, aber keine Usage gemeldet | **untere Schranke** |
| `mathematical-lower-bound` | die Summe ist eine untere Schranke | **untere Schranke** |
| `unknown-request-history` | der Zustand ist **nicht rekonstruierbar** | **keine** Aussage |

Die vier Fälle einer Zelle und ihre Folgen bleiben ebenfalls unverändert:
Lücke im **Bypass**-Arm → die Ersparnis ist **mindestens** die gemessene
Differenz (bewiesen); Lücke im **MCO**-Arm → die Ersparnis kann nur
**kleiner** sein (**nichts** bewiesen); Lücke in **beiden** → keine
Richtung; unbekannte Historie → **keine** Schranke.

### 5.3 Abgebrochene und beantwortete Requests, getrennt

Die Trennung ist im Ledger bereits angelegt und wird im Pilot als
Berichtspflicht geführt:

| Größe | Quelle | Bedeutung |
|---|---|---|
| `requests.reserved` | Ledger | alle Versuche des Arms |
| `requests.dispatched` | Ledger | die Versuche, die die Maschine verlassen **haben** |
| `requests.withoutUsage` | Ledger | abgefahren, aber ohne Usage — die **Lücke** |
| `requests.aborted` | Ledger | `aborted` oder `abandoned` — der Host hat aufgegeben |
| `requests.notDispatched` | Ledger | **nachweislich** nie abgefahren |
| `requests.unknownHistory` | Ledger | der Zustand ist nicht rekonstruierbar |

**Die Zählung ist disjunkt, nicht überlappend.** Ein abgebrochener
Request, der abgefahren wurde, zählt **einmal**: in `dispatched` und in
`aborted`. Er zählt **nicht** in `answered`. Und er wird **nicht** in die
Token-Summe aufgenommen, weil er keine Usage trägt — er ist die Lücke,
nicht eine Null.

### 5.4 Keine Imputation

> **Ein fehlender Token wird nicht geschätzt, nicht ergänzt und nicht als
> null gezählt.**

| Fehlender Wert | Was der Pilot meldet |
|---|---|
| Usage einer abgefahrenen Anfrage | die Arm-Summe ist eine **untere Schranke**; der Slot ist aus der Effektschätzung ausgeschlossen |
| Historie eines Permits | die Arm-Summe ist **keine** Schranke; der Slot trägt **keine** Aussage |
| Cachezustand eines Arms | **UNKNOWN** — ausgewiesen, nicht gefüllt |
| Token eines gescheiterten Arms | **fehlend** — der Arm bleibt in der Verbrauchsbilanz, aber ohne Token |

Ein gescheiterter Arm wird **nicht** aus der Verbrauchsbilanz entfernt:
die Bilanz zählt **jeden** Arm **jedes** Slots, auch die abgebrochenen.

### 5.5 Die technischen Stoppbedingungen

Alle sieben Bedingungen sind **technisch**: sie beobachten den **Zustand
des Laufs**, nicht sein Ergebnis. Keine sieht die Wirksamkeit — das ist
durch einen Regressionstest gesichert, der prüft, dass keine Bedingung
auf einem gemessenen Unterschied zwischen den Armen feuert.

| # | Bedingung | Sie feuert, wenn | Handlung |
|---|---|---|---|
| **S1** | `missing-usage-streak` | **drei aufeinanderfolgende** Arms eines Slots melden **gar keine** Usage | Pilot stoppen; der Lauf wird als Lauf **ohne Messungen** berichtet |
| **S2** | `missing-usage-share` | der Anteil der Requests **ohne** Usage über 20 % der bisherigen Requests des Laufs steigt | Pilot stoppen; die Tokenbilanz ist eine Schranke, keine Messung |
| **S3** | `route-drift` | eine Response trägt ein **anderes** Modell als das gepinnte | Pilot stoppen; der Vergleich wäre nicht der geplante |
| **S4** | `host-abort-streak` | **zwei aufeinanderfolgende** Slots in einem abgebrochenen Arm enden | Pilot stoppen; der Host ist instabil, die restlichen Slots würden die Instabilität messen |
| **S5** | `arm-limit-reached` | das Ledger bei 12 Anfragen je Arm **verweigert** | Pilot stoppen; der Arm brauchte mehr als das Doppelte des beobachteten Höchstwerts |
| **S6** | `treatment-not-applied` | ein MCO-Arm endet **ohne eine einzige** Kompression | Pilot stoppen; die Behandlung war nicht wirksam, das Paar vergleicht zwei Bypass-Arme |
| **S7** | `quality-criterion` | der Checker der Aufgabe im Arm des **zweiten aufeinanderfolgenden** Slots nicht besteht | Pilot stoppen; die Aufgaben sind zwischen den Armen nicht mehr vergleichbar |

**S1 und S2 sind die geforderte „technische Stoppbedingung bei wiederholt
fehlender Provider-Usage"** — S1 greift früh und lokal (drei
aufeinanderfolgende Arms), S2 später und proportional (über den ganzen
Lauf). **S5** ist die Grenze des fail-closed Budgets. **S4** ist die
Antwort auf den historischen Befund: in beiden echten Läufen endete ein
Arm mit einem `reserved`-Permit.

**S6 und S7 sind die gefährlichsten, weil sie am leichtesten
übersehen werden.** Ein MCO-Arm, der nicht komprimiert, oder ein Arm,
der die Aufgabe nicht löst, verfälscht den Vergleich **stillschweigend** —
der Slot sieht vollständig aus und trägt nur nichts. Ohne S6 und S7
würde der Pilot ein Paar als gemessen zählen, das **gar nichts**
verglichen hat.

---

## 6. Die V1-Produktpriorisierung

Die sieben Bereiche des Auftrags. **Nachgewiesen** = heute belegt und
abgenommen. **Abnahme offen** = vorhanden, aber ohne den erforderlichen
Nachweis. Die Reihenfolge ist die **Priorität** für V1.

**Ein Querschnitts-Befund vorab:** MCO hat **zwei** Adapter — OMP und
Pi. Beide sind nativ abgenommen (OMP: C1–C11, Restore 16/16, Host-
Integration 18/18; Pi: gemeinsame C1–C11-Suite 11 PASS, native Recovery-
Armen 3 PASS, native Host-Integration 9 PASS, 37 Adaptertests). Der
**Live**-Nachweis des Piloten betrifft **nur OMP** — der Pilot fährt den
qualifizierten OMP-Host. Für Pi existiert **kein** Live-Nachweis; das
ist eine eigene, noch offene Frage und **kein** Teil des Piloten.

### 6.1 Native Windows-Unterstützung

| | |
|---|---|
| **Nachgewiesen** | Pfadauflösung, Store-Pfade, case-insensitive-Vergleich, `EPERM`-/`MAX_PATH`-Fälle: implementiert **plattformrein** (injizierbares `platform`), unit-getestet für `win32`, `linux`, `darwin`. Native OMP-Abnahme auf dem Windows-Laborhost: **PASS** (C1–C11, Restore 16/16, Store-Isolation live beobachtet). Der Release-Gate prüft `process.platform` und verweigert alles außer `win32` (`MCO_OMP_RELEASE_PLATFORM_UNSUPPORTED`). |
| **Abnahme offen** | Die **manuelle Windows-Client-Matrix** (M2) ist **nicht** ausgeführt: Format, Umfang, Rhythmus und Ort sind entschieden, der **Prüfer ist nicht benannt** — das ist die externe Freigabe **E7**, Status *nicht erteilt*. Ein Windows-Server-Runner ist **kein** Nachweis für Windows-10/11-Clients. `windows-latest` ist Server 2025 mit deaktiviertem UAC. |
| **Priorität V1** | **Hoch** — aber **nicht technisch**: die Arbeit ist eine Benennung, keine Entwicklung. Ohne E7 darf kein Release „Windows 10/11 unterstützt" behaupten. |
| **Risiko** | Ein Release-Ausspruch ohne die Matrix wäre eine unbelegte Behauptung. Die ehrliche Alternative ist die dokumentierte Abdeckungslücke (M4). |

### 6.2 Native Linux-Unterstützung

| | |
|---|---|
| **Nachgewiesen** | Die plattformspezifischen Codepfade (`linux`) sind implementiert und **unit-getestet**: `resolveConfigPaths` (XDG mit Fallback auf `~/.config`), `defaultOriginalStoreDirectory` (`~/.local/share`), case-sensitiver Vergleich. Die CI-Matrix führt `ubuntu-24.04` als **release-blockierende** Zeile mit beiden gepinnten Node-Linien. |
| **Abnahme offen** | **Alles** auf der nativen Dimension ist `NOT_EXECUTED`: der native OMP, der `node:sqlite`-Zweig des Node-Hosts, das OMP-Dateibackend. Die grüne CI-Zeile ist eine **Quell- und Unit-Abnahme**, keine native Abnahme — `NOT_EXECUTED` wird nie zu `PASS` umgedeutet. |
| **Priorität V1** | **Hoch.** Ein Linux-Nutzer bekommt heute eine Quell- und Unit-Abnahme, keinen nativen Nachweis. Das ist der größte Abstand zwischen dem, was das README behauptet, und dem, was belegt ist. |
| **Risiko** | Die drei Linux-Fallen aus Spec §11.7 (WAL-Pragma-Rückgabewert, synchronisierte Ordner, `libatomic` ab Node 25) sind **spezifiziert**, aber **nicht** auf Linux erprobt. |

### 6.3 Native macOS-Unterstützung

| | |
|---|---|
| **Nachgewiesen** | Die macOS-Pfade sind implementiert und unit-getestet: `~/Library/Application Support/mco/config.jsonc`, `~/Library/Application Support/mco/originals`, case-insensitiver Vergleich. Die CI-Matrix führt `macos-latest` (arm64) **und** `macos-15-intel` (x64) als release-blockierend — die Experimental-Tier von Node wird durch die eigene Matrix abgesichert. |
| **Abnahme offen** | Native OMP, `node:sqlite`, OMP-Dateibackend: **alle** `NOT_EXECUTED`, auf **beiden** Architekturen. |
| **Priorität V1** | **Hoch**, wegen des Time-Window-Risikos: macOS 26 ist die letzte Intel-Version, macOS 27 die letzte mit Rosetta. Native `arm64`-Builds sind Pflicht, `arm64` unter Rosetta ersetzt das macOS-x64-Ziel **nicht**. |
| **Risiko** | Der einzige Pfad, bei dem sich die Nicht-Abnahme **zeitlich** verschärft. Gatekeeper-/SmartScreen-Nachfragen sind erwartetes Verhalten (kein Signing im MVP, E4 *nicht erteilt*). |

### 6.4 Installation und Konfiguration

| | |
|---|---|
| **Nachgewiesen** | `@mco/config` löst die Pfade **plattformrein** auf (globaler Pfad, projektlokaler Pfad, Prioritätsregel, XDG-Fallback) und **testet** alle drei Plattformen. Der Parser ist JSONC mit strikter Schema-Validierung. `npm ci` installiert fünf Workspace-Links und **null** Fremdpakete; kein Build-Schritt, kein Bundler — ein Klon ist sofort lauffähig. |
| **Abnahme offen** | **Kein Installer.** Der Build der gebündelten OMP-Extension braucht `typescript` und `esbuild` — beide unter der externen Freigabe **E5**, Status *nicht erteilt*. Damit ist der **Produktpfad** der OMP-Extension derzeit **nicht** baubar; der Kern bleibt mit TypeScript + `node:test` allein baubar. |
| **Priorität V1** | **Mittel.** Die Installation ist bewusst dependency-frei — das ist ein Vorteil, kein Mangel. Die Lücke ist die **Bündelung**, nicht die Installation. |
| **Risiko** | E5 ist eine **Ausführungsfreigabe**, keine Kostenfrage. Sie ist mit einem Satz erteilt. |

### 6.5 Session-Isolation und Restore-Sicherheit

| | |
|---|---|
| **Nachgewiesen** | Das ist der **am besten belegte** Bereich. Native Restore-Abnahme: **16 von 16** Prüfungen gegen die installierte OMP-Binary, vollständig offline. Sessiongebundene Auflösung: der Verweis trägt die Session-Id, ein fremder Verweis wird verweigert; die Storage-Id wird aus Inhalt **und** Session abgeleitet, sodass zwei Sessions denselben Inhalt besitzen können, ohne ihn zu besitzen. Purge-Semantik: ein Purge, der nicht löschen kann, meldet den **Fehler** und nie eine bestätigte Löschung; die ausstehende Löschung überlebt die Prozessgrenze und wird beim Folgeprozess wiederholt. Store-Isolation: deklarierter und **tatsächlich geöffneter** Store werden aneinander gebunden (kanonischer Pfad, Junction/Symlink aufgelöst) — eine Factory, die den Pfad ignoriert, wird freigegeben **und** verweigert. Race zwischen Initialisierung und Shutdown ist durch eine Zustandsmaschine mit Barriere geschlossen. |
| **Abnahme offen** | Für den **Live**-Betrieb: die Abnahme lief gegen den installierten Host auf **Windows**. Auf Linux/macOS ist die Kette **nicht** nativ abgenommen (dieselbe Lücke wie in 6.2/6.3). |
| **Priorität V1** | **Niedrig für die Technik, hoch für die Abdeckung.** Die Implementierung ist fertig und belegt; was fehlt, ist die native Abnahme auf den beiden anderen Plattformen — dieselbe Arbeit wie in 6.2/6.3, in einem Durchgang. |
| **Risiko** | Gering. Die schwächste Stelle ist der `session_shutdown`-Pfad: er ist **best effort**, und der kompensierende Mechanismus ist der Wiederanlauf über `lifecycle.open()` — dokumentiert, nicht getestet. |

### 6.6 Stabilität und Fehlerbehandlung

| | |
|---|---|
| **Nachgewiesen** | Die Fehlerbehandlung ist **fail-closed** an jeder Stelle, die eine Lücke erzeugen könnte: ohne geöffneten Store, ohne **bewiesene** Werkzeugregistrierung oder ohne nachweisbare Hauptsession bleibt das Werkzeugergebnis unverändert. Ein Subagent wird nicht zugelassen. Die Abrechnung eines Permits hängt **nicht** mehr an der Fortsetzung des Async-Generators — der historische `reserved`-Buchführungsfehler ist behoben und lokal deterministisch reproduziert. Die fünf Abortklassen sind durch Regressionstests festgeschrieben; die **sieben** Abbruchpunkte laufen offline nach (54 Zusicherungen, je neun je Szenario, Verdict **GO**). Das fail-closed Budget verweigert **vor** dem Socket. `uncontrolled` wird gezählt und der Start-Gate verweigert, sobald die Zahl ungleich null ist. |
| **Abnahme offen** | Die **intermittierende** Flakiness der Harness-Zeilen (C4/C8) ist **nicht** als Produktfehler, aber auch **nicht** als beseitigt geführt — sie trat im TK-13-Lauf dreimal in Folge **nicht** auf, was ein Hinweis, kein Beweis ist. Die Erklärung ist der dokumentierte Grund (der Host hängt `Wall time: N.NN seconds` an eigene Bash-Ergebnisse; die Abnahme vergleicht Round-Trip und Payload getrennt). |
| **Priorität V1** | **Hoch** — und die höchste Priorität, weil sie **den Pilot selbst** betrifft: die historischen Läufe zeigen, dass der Host abbrechen und die Richtung der Armreihenfolge wechseln kann. |
| **Risiko** | **Das Risiko ist nicht die Häufigkeit, sondern die Stille.** Ein abgebrochener Arm, der keine Usage meldet, sieht in einer Tokenliste wie ein Arm mit wenig Verbrauch aus. Ohne die Trennung von §5.3 ist das ein Fehler, der **nicht** auffällt. |

### 6.7 Release-Autorität und Produktionsfreigabe

| | |
|---|---|
| **Nachgewiesen** | Das Produktionsgate ist **geschlossen von Konstruktion**: es gibt keine Umgebungsvariable, keinen Config-Schlüssel und kein `enabled: true`, das es öffnen könnte. Nur eine Capability von einem markierten Aussteller öffnet es, gebunden an `processId`, `sessionId`, `ompVersion`, `platform`, `arch` und eine einmalige `nonce`. Die beiden Autoritäten sind technisch getrennt: eine Labor-Capability öffnet **nie** ein Release-Gate (`MCO_OMP_RELEASE_AUTHORITY_MISMATCH`). Revoke ist endgültig. Das Labor nimmt **keine** Optionen mehr entgegen und liest die Umgebung ausschließlich aus `process.env`; ein übergebenes `env` wird ignoriert (`MCO_OMP_LAB_NOT_ISOLATED`). Der Labor-Store muss ein **existierendes**, isoliertes Verzeichnis sein und darf nicht der produktive Standard-Store sein (`MCO_OMP_LAB_STORE_IS_PRODUCTIVE`). |
| **Abnahme offen** | **Zwei Voraussetzungen fehlen und werden nicht simuliert:** (1) die **externe Release-Freigabe** — eine signierte Attestierung über das geprüfte Release-Artefakt; der Aussteller existiert nicht; (2) die **Binärvertrauensbasis** — `process.versions.omp` ist in OMP 18.20.2 **nicht** gesetzt (der Host läuft auf Bun), der laufende Prozess kann seine eigene Version **nicht belegen**. Ohne beide bleibt die produktive Aktivierung `BLOCKED` (`MCO_OMP_RELEASE_RUNTIME_UNPROVEN`). |
| **Priorität V1** | **Hoch** — dies ist der **einzige** Bereich, der ein Release **formal** verhindert. Die anderen sieben Punkte sind Belegfragen; dieser ist eine Autoritätsfrage. |
| **Risiko** | **Die Binärprovenienz ist je Lauf verschieden, und der Pilot muss sie prüfen.** E3 Nr. 12 lief gegen die installierte Sicherung `…/omp.exe.1794843271560.15032.0.bak` (Digest `753c705d…`, Host-Version 18.20.3) — **nicht** gegen eine versionierte Kopie. E3 Nr. 14 lief gegen `.runtime/omp/18.22.0/omp.exe` (Digest `3987213b…`, Host-Version 18.22.0), und der Digest **stimmt** mit der Registry überein. Die Registry führt **drei** Digests; jeder Lauf nennt seinen eigenen, und der Preflight prüft ihn gegen die Liste. Der Pilot muss deshalb **explizit** die versionierte Kopie und deren Digest prüfen (Bedingung B) — der Digest der installierten Binary ist **nicht** a priori der des Releases. |
| **Offene Freigaben** | **E1** (Abrechnungsdaten), **E2** (Gateway-Aufzeichnung), **E4** (Signing), **E5** (Installation), **E6** (Recht), **E7** (Windows-Prüfer), **E8** (npm-Scope): **alle nicht erteilt**. **E3** ist 14-mal **eingeschränkt** erteilt — je ein Paar, 12/24 Anfragen. Keine dieser Freigaben deckt den Piloten. |

---

## 7. Die Entscheidung

### 7.1 GO/NO-GO für eine gesonderte Pilot-Freigabe

> ### **GO — für einen Pilot unter den Bedingungen A bis E.**
>
> **Der Pilot ist vorab festgelegt, offline abgenommen, budgetiert und
> mit einem harten Maximum versehen.** Die Freigabe ist damit **nicht
> erteilt**: der Pilot braucht eine **eigene** Freigabe über genau sein
> Budget, und die Bedingungen A bis E müssen **vor** dem Lauf erfüllt und
> **belegt** sein.

| # | Bedingung | Der Beleg, den der Pilot liefern muss |
|---|---|---|
| **A** | **Eigene E3-Freigabe** für genau dieses Budget: 360 Anfragen, 30 Arme, 15 Paare, 3 Aufgaben, 5 Wiederholungen, Seed `mco-r21-pilot-autonomous-evaluation-v1`, Digest `c3b64c3f…` | das Ledger des Piloten |
| **B** | **Route und Capability** wie in E3 Nr. 14: `manifest/minimax/MiniMax-M3-subscription` mit **deklarierter** Capability, die versionierte Kopie `.runtime/omp/18.22.0/omp.exe` mit **geprüftem** Digest | das Preflight-Artefakt; ohne die Deklaration wären die 7 Sonden je Arm schon 14 der 12 erlaubten Anfragen |
| **C** | **Cachezustand als Kovariate, nicht als Bedingung** — der Pilot **behauptet** keinen verifizierten Cachezustand und misst den Cacheanteil je Arm als Kovariate | der gemeldete Cacheanteil je Arm, mit der Kennzeichnung `cacheState: UNKNOWN` |
| **D** | **Erster Block** (5 Wiederholungen je Aufgabe) als Streuungsschätzung; die Wirksamkeitsauswertung folgt **getrennt** und **später** | die Streuung des ersten Blocks, getrennt vom Rest |
| **E** | **Kein Wirksamkeitsclaim aus dem Pilot.** Fünf Wiederholungen tragen keinen Claim (18 erforderlich) | die Auswertung meldet `efficacyClaimAllowed: false` |

### 7.2 Was ein Pilot unter diesen Bedingungen liefert

| | |
|---|---|
| einen **gemessenen** Verbrauch je Slot, je Arm und im ganzen Lauf | **keine** Aussage über die Tokenwirksamkeit von MCO |
| einen **belegten** Nachweis, dass die Kette (Ablauf, Isolation, Abrechnung, Diagnostik, Auswertung) an einem echten Host trägt | **keine** Signifikanz, **keine** Verallgemeinerung |
| eine **gemessene** Größe des Cacheanteils je Arm — als **Kovariate** | **keine** Ursache für den Host-Abbruch |
| eine Auswertung, die einen unvollständigen Lauf als **unvollständig** ausweist | **keine** Kosten- oder Preisbehauptung |
| eine **belastbare** Grundlage für die **nächste** Freigabeentscheidung | **keinen** Ersatz für die 20 Wiederholungen |

### 7.3 Was ausdrücklich **nicht** behauptet wird

1. **Keine** Aussage über die Tokenwirksamkeit von MCO — weder aus dem
   Pilot noch aus den Mockzahlen noch aus den zwei historischen Paaren.
2. **Keine** Signifikanz aus fünfzehn Paaren. Der Pilot trägt keine.
3. **Keine** Behauptung, einen Cachezustand je Arm verifiziert zu haben.
   Der Pilot führt ihn als **UNKNOWN**.
4. **Keine** Kostenaussage. Die Route meldet strukturell `0`; `actual`
   bleibt unerreichbar (E1 fehlt).
5. **Keine** Änderung an den Kompressionsstrategien, an der Referenz- und
   Restore-Logik, an den Aufgaben-Fixtures, an den Modellparametern, an
   der OMP-Installation oder an den bestehenden E3-Freigaben.

---

## 8. Die Änderungen dieses Auftrags

**Neu**

* `scripts/tk14-r21-pilot-plan.mjs` — der **Pilotplan**: der Umfang, die
  aus dem **beobachteten** Verbrauch abgeleitete Budgetherleitung, die
  getrennten Kosten- und Verbrauchsgrößen, die Diagnostik, die sieben
  technischen Stoppbedingungen, die Balancerechnung der Armreihenfolge
  und die Machtrechnung. Rein offline, deterministisch, kein Provider.
* `test/tk14-r21-pilot-plan.test.mjs` — 17 Regressionstests: Umfang,
  Balance, Randomisierbarkeit, Budgetherleitung, Stoppbedingungen,
  Diagnostik, Claim-Verbot, Freigabe-Übergang.
* `docs/development/tk14-r21-pilot-readiness.md` — dieses Dokument.

**Unverändert:** die Artefakte der Läufe E3 Nr. 12 und E3 Nr. 14, das
R20-Protokoll, die R19-Vertrauensklassen, die Kompressionsstrategien, die
Referenz-, Session-, Authority- und TTL-Prüfungen, die Zeitlimits, die
globale OMP-Konfiguration, die installierte OMP-Binärdatei, die produktive
Release-Autorität, die bestehenden E3-Freigaben.

Kein Push, kein Merge, keine GitHub Actions, keine Installation, kein
Provideraufruf.

---

## 9. Die Verifikation

| Prüfung | Ergebnis |
|---|---|
| `npm run guard` | **grün** — 5 Pakete, 239 Dateien, CI-Matrix in Sync |
| `npm run verify` | **grün** — 113 Testdateien über 5 Pakete, **1 724 Tests**, 0 Fehler (1 707 vor diesem Auftrag, **+17** durch die neue Testdatei) |
| `node --test test/tk14-r21-pilot-plan.test.mjs` | **grün** — 17 Tests (Umfang, Balance, Randomisierung, Budget, Stoppbedingungen, Diagnostik, Claim, Freigabe, Kostengrößen) |
| `node scripts/tk14-r21-pilot-plan.mjs` | **grün** — Plan, Budget, Stoppbedingungen; Ausgabe: 15 Paare, 30 Arme, 360 Anfragen hart, ~135 erwartet, Balance **ja**, Claim **nein** |

**Es ging kein Request an einen Provider.** Der Plan ist eine reine
Offline-Rechnung über die Artefakte der beiden vergangenen Läufe.
