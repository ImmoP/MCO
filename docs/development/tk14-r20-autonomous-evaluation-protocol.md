# TK-14 / R20 — Das autonome Evaluationsprotokoll

**Datum:** 17.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `a377723`
**Plattform:** Windows x64, Node v24.18.0

**Ausschließlich offline. Kein Provideraufruf, keine neue E3-Freigabe,
keine Installation, kein Push, kein Merge, keine GitHub Actions.**

---

## 1. Das Ergebnis in einem Satz

**Das R20 macht aus dem bisherigen „ein Paar je Arm" ein
**vorab festgelegtes, gepaartes Experiment mit 60 Slots über drei
Aufgaben, randomisierter und balancierter Armreihenfolge,
verbrauchsbasierter Primärmetrik, R19-Vertrauensklassen für jede
unvollständige Messung und einem gepaarten Bootstrap-Intervall — und die
Offline-Abnahme beweist, dass dieses Verfahren funktioniert, **nicht**
dass MCO Tokens spart.**

Die entscheidende Änderung ist **nicht** die Zahl der Wiederholungen,
sondern die **Trennschärfe**: das Protokoll unterscheidet erstens die
**Varianz innerhalb einer Aufgabe** (die Wiederholungen derselben Aufgabe
mit demselben Arm) von zweitens den **Unterschieden zwischen den
Aufgaben** (drei Aufgaben mit systematisch verschiedener Arbeitsmenge), und
es verlangt für jede Nutzenbehauptung, dass **alle** geplanten Slots eine
exakte Messung tragen.

---

## 2. Der Befund, auf den das Design antwortet

R19 hat den Verbrauch und das Verhalten der beiden historischen Läufe
gemessen und daraus zwei Sätze abgeleitet, die das Design bestimmen:

| # | Befund (R19) | Folge für das Design |
|---|---|---|
| B1 | Der MCO-Arm brauchte in E3 Nr. 14 **6 Turns und 10 Werkzeugaufrufe**, der Bypass-Arm **3 und 3**. | Die Turn-Zahl ist **keine** Verbrauchsmetrik, sondern eine Eigenschaft der Arbeitsmenge. Sie wird als **sekundäre** Metrik geführt. |
| B2 | In E3 Nr. 12 war es **umgekehrt** (MCO 2 Turns, Bypass 5). | Ein einzelnes Paar kann die Richtung nicht bestimmen. |
| B3 | **Derselbe** Arm brauchte in E3 Nr. 12 **8** und in E3 Nr. 14 **3** Werkzeugaufrufe. | Die Streuung **innerhalb** eines Arms ist so groß wie der Unterschied **zwischen** den Armen. Eine Wirkung ist ohne Wiederholungen nicht bestimmbar. |
| B4 | Der Provider-Cache trug den größten Teil beider Summen (16 189 von 17 687 gegen 13 676 von 19 162). | Die Primärmetrik muss den Cache **einschließen**; eine Metrik über „neue" Eingangstoken würde den Cache als Wirksamkeit zählen. |
| B5 | Beide historischen Permits waren Klasse 4 (`unknown-request-history`). | Fehlende Usage darf **nie** zu null werden; die Vertrauensklassen des R19 werden in die Auswertung übernommen. |

**Was daraus nicht folgt:** aus zwei autonomen Paaren lässt sich **keine
statistische Signifikanz** ableiten. Die Richtung des Unterschieds war
selbst zwischen zwei Läufen derselben Aufgabe nicht stabil. Das R20
behandelt die beiden Läufe deshalb als **Anhaltspunkte für die
Streuungsannahme**, nicht als Messwerte.

---

## 3. Das finale Versuchsdesign

### 3.1 Das Gerüst

| Merkmal | Festlegung | Wo |
|---|---|---|
| **Design** | gepaart, zwei Arme je Slot, ein Slot = (Aufgabe, Wiederholung) | `buildPlan` |
| **Aufgabensatz** | 3 Aufgaben, **vorab festgelegt** (R14-Fixtures, unverändert) | `R20_DEFAULTS.tasks` |
| **Wiederholungen** | 20 je Aufgabe → **60 Slots**, **120 Arme** | `R20_DEFAULTS.repetitions` |
| **Armreihenfolge** | je Aufgabe 10× Bypass-zuerst und 10× MCO-zuerst, **zufällig** gemischt | `counterbalancedOrders` |
| **Slotreihenfolge** | über alle Aufgaben gemischt (kein Aufgabenblock) | `buildPlan` |
| **Reproduzierbarkeit** | der Plan ist eine Funktion des Saatwerts; sein `digest` ist seine Identität | `buildPlan` |
| **Abbruchregel** | feste Slotzahl, **kein Ersetzen** eines ausgefallenen Slots, **kein Blick** auf die Wirksamkeit während des Laufs | `plan.stop` |
| **Request-Budget** | fail-closed, 40 Anfragen je Arm, 4 800 Anfragen insgesamt | `plan.budget` |

Der **Seed** (`mco-r20-autonomous-evaluation-v1`) und der **Digest**
(`daad98d72efef427b9f5b09fd83a3f2e2d17ef446012852cfa2c302198df6adb`)
stehen im Plan, im Artefakt und in diesem Dokument. Ein Lauf mit einem
anderen Digest ist **ein anderes Experiment** und wird nicht mit diesem
verglichen.

### 3.2 Was in beiden Armen identisch ist

Der Bypass-Arm ist **derselbe Host, dasselbe Binary, dieselbe
Modellroute** — ohne MCO. Identisch sind:

| | |
|---|---|
| Aufgabe, Prompt | gleicher Prompt, gleiche Fixture, gleicher Snapshot-Digest (`manifestSha256`) |
| Modell | dieselbe Route, dieselben Parameter, `stream: false` |
| Werkzeugpalette | **identisch**, einschließlich `mco_restore_original` — der Restore-Werkzeug-Eintrag steht in **beiden** Armen im Schemasatz |
| Berechtigungen | identisch (kein Arm erhält ein Werkzeug, das der andere nicht hat) |
| Limits | identisch (`maxToolCalls`, `maxTurns`, `maxWallClockMs`, `maxOutputBytes`) |
| Session, Workspace, Store | je Arm **frisch** und **disjunkt** (Agenten-Heim, Workspace, Store, `LOCALAPPDATA`) |

**Der einzige Unterschied** ist die Behandlung: der MCO-Arm komprimiert
die Werkzeugausgaben, der Bypass-Arm nicht.

**Warum die Werkzeugpalette identisch ist:** in E3 Nr. 14 hatte der
MCO-Arm ein zusätzliches Werkzeug (`mco_restore_original`). Ein
Werkzeugunterschied ist ein **Konfund** — er verändert die Wahl des
Modells, unabhängig von der Kompression. Deshalb steht das
Restore-Werkzeug in **beiden** Arms im Schemasatz; im Bypass-Arm ist es
funktionslos (kein Original, das wiederherzustellen wäre), damit die
Palette identisch ist und die Behandlung die einzige Variable bleibt.

### 3.3 Der Aufgabensatz und die Trennung der beiden Varianzquellen

Die drei Aufgaben unterscheiden sich in **Art** und **Umfang** der
Arbeit:

| Aufgabe | Art | Umfang | Charakter |
|---|---|---|---|
| `tk14-r14-a-log-diagnosis` | Log-Diagnose | 37 305 Byte Log, 574 Zeilen, vier Fehler in vier Dateien | **groß, unstrukturiert** — der Fall, in dem die Kompression überhaupt greift |
| `tk14-r14-b-multi-file-bugfix` | Reparatur | vier Quelldateien, ein Testsatz | **mittel** |
| `tk14-r14-c-small-bugfix` | Reparatur | eine Quelldatei | **klein** |

Die **Varianz innerhalb einer Aufgabe** ist die Streuung der 20
Wiederholungen derselben Aufgabe. Sie trägt das Unsicherheitsintervall.

Die **Varianz zwischen den Aufgaben** ist die Streuung der drei
Aufgabenmittelwerte. Sie wird **getrennt** ausgewiesen
(`betweenTaskSd`) und **nicht** in das Intervall eingerechnet: das
Intervall beantwortet die Frage *„würde der Effekt bei mehr
Wiederholungen dieser Aufgaben bestehen?"*, nicht die Frage *„über alle
möglichen Aufgaben hinweg"*. Beide Fragen werden berichtet, aber nicht
vermischt.

Die **Aggregation** ist deshalb zweistufig und **gleich gewichtet**:
erst der Mittelwert je Aufgabe, dann der Mittelwert der Aufgabenmittel.
Eine Aufgabe mit vielen Wiederholungen kann eine andere nicht überstimmen.

### 3.4 Die Kontrolle der Provider-Cache-Effekte

Der Cache ist der größte bekannte Störeinfluss: er macht die zweite
Position eines Slots billiger und die erste teurer (E3 Nr. 14: 14 888
Cache-Token in einem Request, dessen Kontext größer war als jeder frühere
Input desselben Arms).

| # | Maßnahme | Wirkung |
|---|---|---|
| C1 | **Balancierte Reihenfolge**: je Aufgabe 10× Bypass-zuerst, 10× MCO-zuerst | Der Reihenfolgeeffekt kann den Arm nicht **systematisch** begünstigen. |
| C2 | **Zufällige** Reihenfolge innerhalb der Balance | Kein degeneriertes Muster („immer dieselbe Aufgabe zuerst"). |
| C3 | **Gemischte Slotreihenfolge** über die Aufgaben | Ein Aufgabenblock erzeugt keinen scheinbaren Taskeffekt. |
| C4 | **Cache-Status je Arm gemessen** (`cacheRead`, `cacheCreation`, plus ein Kennzeichen „warmer Präfix") | Der Cache-Zustand wird **Kovariate**, nicht Begründung. |
| C5 | **Live: Cache-Zustand je Arm verifizieren** (eigener Präfix je Arm oder Ablauf vor dem Arm) | Der Plan trägt das als `cachePolicy`; der Live-Lauf muss es belegen, sonst ist der Slot nicht verwertbar. |
| C6 | **Reihenfolgeeffekt als eigene Größe** (`orderEffect`) | Die verbleibende Reihenfolgewirkung wird **gemessen** und berichtet, nicht wegdefiniert. |

**Die Primärmetrik schließt den Cache ein** (§4.1). Das ist der
secondäre Grund, warum C1–C6 allein nicht genügen wären: eine Metrik über
nur „neue" Eingangstoken würde den Cache als Ersparnis zählen, während er
in Wahrheit eine Eigenschaft des Kontexts ist.

### 3.5 Das Stopp- und Auswertungsverfahren

Vor dem Lauf festgelegt (`plan.stop`):

1. **Feste Slotzahl.** 60 Slots. Jeder Slot wird **einmal** gefahren.
2. **Kein Ersetzen.** Ein ausgefallener Slot (Abbruch, fehlende Usage,
   Qualitätsabweichung) wird **nicht** durch einen neuen Lauf ersetzt.
   Er bleibt im Plan, in der Bilanz und in der Auswertung.
3. **Kein Blick auf die Wirksamkeit.** Der Lauf endet nach dem 60. Slot;
   es gibt keine vorzeitige Beendigung „der Effekt ist schon klar".
4. **Auswertung nach dem Lauf** über genau diese Regeln: §5 (Klassen),
   §6 (Statistik), §6.5 (Qualitätskriterium).
5. **Ein Ergebnis, drei Ausgaben**: der **exakte** Wert (nur wenn jede
   Messung exakt ist), die **mathematische Schranke** (mit Richtung), und
   der **Verbrauch** (alle Arme, auch die gescheiterten).

### 3.6 Das Request-Budget

| Größe | Wert | Herkunft |
|---|---|---|
| Slots | 60 | 3 Aufgaben × 20 Wiederholungen |
| Arme | 120 | 2 je Slot |
| Anfragen je Arm | **40** | `requestsPerArm` — der obere Rand, kein Ziel |
| Anfragen gesamt (roh) | 4 800 | 120 × 40 |
| **Maximalbudget** | **4 800** | `budget.overheadRequests = 0`: es gibt **keine** Nachlade-, Wiederholungs- oder Sondierungsanfragen |
| Reserve je Arm | 40 − (Turns + 1 Kompactionsanfrage) | fail-closed, nicht ausgeschöpft |

Die **4 800** sind die Zahl, die eine spätere Freigabe decken müsste. Die
Zahl ist eine **Obergrenze**, keine Prognose: E3 Nr. 14 verbrauchte 4
Permits im Bypass-Arm und 6 im MCO-Arm, also rund 10 je Slot statt der
40 erlaubten. Der Puffer ist Absicht — ein Budget, das den letzten
erlaubten Request exakt trifft, ist bei einem Abbruch kein Budget mehr,
sondern eine Wette.

---

## 4. Die Messgrößen

### 4.1 Die Primärmetrik

> **`provider-reported-total-tokens-including-cache`** — die Summe der vom
> Provider **gemeldeten** Totals aller abgerechneten Requests des Arms,
> **einschließlich** der Cache-Token.

| | |
|---|---|
| **Einheit** | Token |
| **Aggregation** | Summe über die abgerechneten Requests des Arms |
| **Richtung** | kleiner ist besser für den MCO-Arm |
| **Quelle** | die `usage` des Providers, **nicht** eine Schätzung aus der Drahtgröße |
| **Cache** | **enthalten** — der Cache-Read ist Teil der gemeldeten Eingangstoken |

Die Metrik spricht **einen** Dialekt: das gemeldete Total ist die Summe
aus Eingang und Ausgang, und die Cache-Angaben sind **Teilmengen** des
Eingangs, niemals Addende. Eine Usage, die nicht in diese Form passt,
ist **keine** Usage: sie wird zu `null` und macht die Arm-Summe zur
Schranke (R19-Klasse `dispatched-without-usage`). „Fast richtig" gibt es
nicht — eine fast richtige Zahl ist eine Zahl, die niemand verteidigen
kann.

**Warum nicht „neue" Eingangstoken?** Der Cache-Read ist in E3 Nr. 14 der
größte Teil der Summe. Eine Metrik, die ihn abzieht, misst die
Cache-Wirkung des Kontexts und nicht die Wirkung der Kompression. Sie
würde einem Arm belohnen, den Provider mehr cachen zu lassen.

### 4.2 Die sekundären Metriken

| Metrik | Einheit | Quelle |
|---|---|---|
| `agentTurns` | Turns | Transkript des Arms |
| `modelRequests` | Anfragen | Draht (Mock/Route-Zähler) und Ledger |
| `toolCalls` | Aufrufe | Transkript |
| `compressions` | Ereignisse | Kompressionsdiagnose |
| `originalBytes` / `compressedBytes` | Byte | Kompressionsdiagnose |
| `restoreCalls` | Aufrufe | Restore-Werkzeug |
| `durationMs` | Millisekunden | Wanduhr des Arms |
| `quality` | Status | der **eigene** Checker der Aufgabe |
| `cacheRead` / `cacheCreation` | Token | Provider-Usage |
| `missingUsage` | Anfragen | Ledger (R19) |
| `abortedRequests` / `abortedArms` | Anfragen / Arme | Ledger (R19) |

**Keine** sekundäre Metrik ersetzt die Primärmetrik, und keine wird in
sie eingerechnet. Die Arbeitsmenge (Turns, Werkzeugaufrufe) wird **neben**
dem Verbrauch ausgewiesen — nach R19 §9.1 gehört sie **in** den Vergleich,
nicht in eine Fußnote.

### 4.3 Was die Metriken nicht sind

Die Primärmetrik ist **keine** Kostenmetrik und **keine**
Qualitätsmetrik. Die Qualität entscheidet der Checker der Aufgabe
(Tests laufen, Dateien geändert, Fundstellen genannt) — **unabhängig**
von jeder Tokenzahl, und die Tokenzahl liest die Qualität nicht.

---

## 5. Der Umgang mit Cache und fehlender Usage

### 5.1 Die Übernahme der R19-Vertrauensklassen

Das Protokoll rechnet **nicht** selbst: es ruft
`usageConfidenceOf` aus `scripts/tk14-r19-usage-confidence.mjs` auf. Die
fünf Klassen bleiben unverändert:

| Klasse | Bedeutung | Die Summe des Arms |
|---|---|---|
| `exact-complete-usage` | jede Anfrage hat ihre Usage gemeldet | **exakt** |
| `not-dispatched` | die Anfrage ist **nachweislich** nicht abgefahren | **exakt** (Verbrauch null, keine Lücke) |
| `dispatched-without-usage` | abgefahren, aber keine Usage gemeldet | **untere Schranke** |
| `mathematical-lower-bound` | die Summe ist eine untere Schranke | **untere Schranke** |
| `unknown-request-history` | der Zustand ist **nicht rekonstruierbar** | **keine** Aussage |

### 5.2 Die vier Fälle einer Zelle

Das Protokoll unterscheidet **pro Slot**, welche Aussage zulässig ist:

| Die Lücke sitzt in | Differenz A − B | Was gesagt werden darf |
|---|---|---|
| nirgends | **exakt** | der gemessene Unterschied |
| im **Bypass**-Arm | **untere** Schranke (`+∞` als Obergrenze) | die Ersparnis ist **mindestens** die gemessene Differenz — die Schranke ist **bewiesen** |
| im **MCO**-Arm | **obere** Schranke (`−∞` als Untergrenze) | die Ersparnis kann nur **kleiner** sein — **nichts** ist bewiesen |
| in **beiden** Armen | **unbeschränkt** | keine Richtung |
| **unbekannte Historie** | **keine** Schranke | **keine** Aussage |

### 5.3 Die drei Verbote

1. **Keine Imputation.** Ein fehlender Token wird nicht geschätzt, nicht
   ergänzt und nicht als null gezählt. Fehlt eine Usage, ist die
   Arm-Summe `null` und der Slot aus der Effektschätzung ausgeschlossen.
2. **Kein Ausschluss gescheiterter Arme aus der Verbrauchsbilanz.** Die
   Bilanz zählt **jeden** Arm **jedes** Slots, auch die abgebrochenen und
   die, deren Summe nur eine Schranke ist. Ein gescheiterter Arm ist Teil
   der Bilanz, keine Ausnahme von ihr.
3. **Keine stillschweigende Bewertung unvollständiger Läufe als
   Ersparnis.** Der Nutzen-Claim ist an **alle** Bedingungen gebunden:
   jede geplante Slotmessung exakt, die Wiederholungszahl erreicht, das
   Qualitätskriterium bestanden und das Intervall **vollständig über null**.
   Fehlt etwas, lautet das Ergebnis *„keine Aussage"* — nicht „schätzungsweise
   eine Ersparnis".


Der **Vollständigkeitsfall** wird getrennt ausgewiesen: Wenn ein Slot
ausfällt, bleiben die Effekte der übrigen Slots **deskriptiv**
(`completeCase.descriptiveOnly = true`). Sie stehen im Bericht, mit dem
Warnhinweis auf mögliche Auswahlverzerrung — sie tragen **keine**
Wirksamkeitsaussage.

**Eine Folge, die in der bisherigen Methodik übersehen wurde:** Weil die
Primärmetrik die Cache-Token **einschließt**, ist sie gegenüber dem
Cache-Zustand **invariant**. Ein gecachter Präfix verändert die
**Kosten**, nicht die **Tokenzahl**: der Provider zählt die gecachten
Token in den Eingangstoken mit. Die Reihenfolge der Arme wirkt deshalb
nicht auf die Primärmetrik, sondern auf den **Cache-Anteil** und die
Kosten — beides **sekundäre** Größen, die der Plan ausweist. Die
Primärmetrik ist damit genau die Wahl, welche die Reihenfolge als
Störgröße am wenigsten aufwiegt.

---

## 6. Die Statistik

### 6.1 Die primäre Effektgröße

> **Effekt eines Slots** = `(T_bypass − T_mco) / T_bypass`

Der Nenner ist der Bypass-Arm, weil dieser die Referenz ohne Behandlung
ist. Ein **positiver** Effekt bedeutet: der MCO-Arm verbrauchte weniger
Token. Die Größe ist **relativ**, damit sie über Aufgaben mit
verschiedenem Umfang vergleichbar bleibt.

Ein Slot trägt einen Effekt nur, wenn **beide** Arme
(a) jede Usage gemeldet haben und (b) die Aufgabe **gelöst** haben
(Qualitätskriterium, §6.5). Sonst wird der Slot **mit Grund**
ausgeschlossen (`excluded` mit `code` und `reason`).

### 6.2 Die Aggregation

| Stufe | Regel | Begründung |
|---|---|---|
| Slot | ein Effekt je Slot | die Einheit der Messung |
| Aufgabe | **Mittelwert** der Effekte der Aufgabe | die Wiederholungen sind die unabhängigen Einheiten |
| Experiment | **Mittelwert der drei Aufgabenmittel** (gleich gewichtet) | eine Aufgabe mit vielen Wiederholungen darf eine andere nicht überstimmen |

### 6.3 Das Unsicherheitsintervall

**Gepaartes Percentile-Bootstrap, stratifiziert nach Aufgabe und
Reihenfolge-Allokation** (4 000 Resamples, 95 %):

1. Innerhalb einer Aufgabe werden die Effekte **jeder Reihenfolgegruppe**
   (Bypass-zuerst, MCO-zuerst) mit Ersetzung resampelt. Die Gruppengröße
   bleibt dabei unverändert — die randomisierte Allokation wird also
   **nicht** gebrochen.
2. Der Aufgabenmittelwert wird neu gebildet, danach der Mittelwert über
   die Aufgaben.
3. Das 2,5 %- und das 97,5 %-Quantil der Verteilung bilden das Intervall.

**Warum stratifiziert und nicht naiv?** Der Slot-Effekt hängt an der
Position im Slot. Wer über alle Slots eines Tasks poolt, mischt den
Reihenfolgeeffekt in die Streuung und **verbreitert** das Intervall
künstlich. Wer über die Slots poolt, ohne die Aufgabe zu berücksichtigen,
ignoriert die Heterogenität zwischen den Aufgaben. Die Stratifizierung
behandelt beides.

Der Seed des Bootstraps ist fest (`mco-r20-autonomous-evaluation-v1`), das
Intervall damit **reproduzierbar**.

### 6.4 Der Umgang mit unvollständigen Messungen

| Situation | Ergebnis der Auswertung |
|---|---|
| alle Slots exakt, Qualität erfüllt | Schätzung + Intervall; Nutzen-Claim **möglich** |
| ein Slot ohne exakte Messung | `estimate = null`, `interval = null`, `canClaimBenefit = false`; die übrigen Slots **deskriptiv** |
| ein Slot mit unbekannter Historie | wie oben; zusätzlich **keine** Schranke für diesen Slot |
| ein Slot mit Qualitätsabweichung | Slot ausgeschlossen; die **Tokens bleiben in der Bilanz** |
| Arm mit Hole im MCO-Arm | der Slot liefert eine **obere** Schranke; er **beweist** nichts |
| Reihenfolge eines Slots weicht vom Plan ab | **Abbruch der Auswertung** (Ausnahme), nicht stillschweigende Übernahme |

### 6.5 Das Qualitätskriterium

**Ein Slot besteht das Qualitätskriterium, wenn beide Arme die Aufgabe
gelöst haben** — geprüft durch den **eigenen Checker der Aufgabe**
(Testsuite im Workspace, geänderte Dateien, genannte Fundstellen), ohne
Blick auf eine einzige Tokenzahl.

Ein Slot, in dem **nur ein** Arm gelöst hat, ist **kein** Vergleich: die
Tokendifferenz zweier Arme, die verschiedene Arbeit geleistet haben, ist
kein Behandlungseffekt. Solche Slots werden ausgeschlossen **und** in der
Bilanz gezählt.

**Der Gate für das Experiment** verlangt zusätzlich, dass **alle** Slots
des Experiments das Kriterium bestehen. Ein einziger Qualitätsunterschied
zwischen den Armen stoppt die Nutzenbehauptung für das **ganze**
Experiment.

### 6.6 Die Anzahl der Wiederholungen

Die Regel ist die gepaarte Standardregel; die unabhängige Einheit ist die
**Wiederholung**, die Streuung trägt die **gepaarte Differenz**:

```
n = ((z_{1-α/2} + z_{power}) · sd / effect)²        α = 0.05, power = 0.80
```

`sd` ist die Standardabweichung der gepaarten Differenzen, `effect` der
kleinste noch lohnende Effekt. Die Regel setzt **10 %** als kleinsten
Effect an (unterhalb davon ist eine Einsparung für dieses Produkt keine
Aussage) und eine angenommene Streuung der gepaarten Differenz von
**15 %** des Bypass-Mittels (18 000 Token → sd = 2 700).

**Die daraus folgende Plangröße: 20 Wiederholungen je Aufgabe** (60
Slots, 120 Arme). Die Tabelle, falls die Streuung anders ausfällt:

| Streuung der gepaarten Differenz | 5 % Effekt | **10 % Effekt** | 15 % Effekt | 20 % Effekt |
|---|---|---|---|---|
| 10 % | 32 | **8** | 4 | 2 |
| **15 % (Annahme)** | 71 | **18** | 8 | 5 |
| 20 % | 126 | **32** | 14 | 8 |
| 25 % | 197 | **50** | 22 | 13 |
| 30 % | 283 | **71** | 32 | 18 |

Bei der Annahme von 15 % erreicht n = 20 eine **Macht von 85 %**; die
**kleinste erkennbare Wirkung** liegt bei **1 691 Token** (9,4 % des
Bypass-Mittels). Fällt die gemessene Streuung höher aus (25 %), sinkt die
Macht auf 43 % — dann gilt die **vorab festgelegte** Regel: die
Wiederholungszahl steigt auf **50 je Aufgabe** (150 Slots, 300 Arme, 12 000
Anfragen). Diese Anpassung ist **im Voraus** festgelegt; sie wird nicht
nach dem Blick auf die Daten entschieden, sondern nach der Streuung des
**ersten Blocks** (5 Wiederholungen je Aufgabe), der allein zur
Schätzung der Streuung dient.

**Die Mindestzahl für eine erste belastbare Aussage ist damit: 20
gültige Wiederholungen je Aufgabe bei einer angenommenen gepaarten
Streuung von 15 %** — bzw. die daraus mit dem ersten Block berechnete
größere Zahl, falls die Streuung größer ausfällt. **Weniger als 20 (bei
15 % Annahme) trägt keine belastbare Aussage.**

### 6.7 Was aus den beiden historischen Paaren nicht folgt

| Frage | Antwort |
|---|---|
| Ist MCO tokenwirksam? | **Unbekannt.** Zwei Paare, kein stabiles Vorzeichen, keine Signifikanz. |
| Wie groß ist die Streuung? | **Unbekannt.** B3 zeigt sie in der Größenordnung des Armunterschieds. |
| Welche Richtung hat der Effekt? | **Unbekannt.** B1 und B2 widersprechen sich. |

Diese drei Zeilen sind der Grund für das Design — und der Grund, warum
das R20 **keine** Aussage aus den historischen Lägen ableitet.

---

## 7. Die Offline-Abnahme

### 7.1 Das Harness

`scripts/tk14-r20-harness.mjs` fährt den **echten** R19-Transport gegen
eine **lokale** Skript-Route auf `127.0.0.1` und gegen das **echte**
persistente Ledger (`PersistentEgressBudget`). Es startet **keinen** OMP,
ruft **keinen** Provider und installiert **nichts**.

| Baustein | Herkunft | Warum |
|---|---|---|
| Transport | `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` | Der **echte** Abrechnungsweg, nicht eine Nachbildung |
| Ledger | `scripts/tk14-egress-budget.mjs` | Die **echte** fail-closed Buchführung |
| Vertrauensklassen | `scripts/tk14-r19-usage-confidence.mjs` | Die **echten** Klassen des R19 |
| Fixtures, Checker | `scripts/tk14-r14-task-fixtures.mjs` | Die **echten** Aufgaben und der **echte** Qualitätsrichter |
| Protokoll | `scripts/tk14-r20-protocol.mjs` | Plan, Metrik, Statistik |

Der Harness schreibt ein **fortlaufendes Ereignisjournal** (`events.jsonl`)
mit monotoner Zeit, Slot-, Arm-, Session- und Permit-Bezug; das Journal
ist die Rohdatenspur, aus der die Auswertung ihre Zahlen zieht.

**Der Mock wendet die Behandlung an.** Der Bypass-Arm liest die
Werkzeugausgabe unverändert; der MCO-Arm komprimiert sie mit der
**echten Log-Strategie** von `@mco/core` (37 305 Byte → 8 748 Byte auf
der Logaufgabe). Die **Usage** der Route wird aus der **Größe der
Anfrage** abgeleitet (vier Byte je Token) und der **Cache-Read** aus dem
längsten bekannten Präfix — eine Route mit konstanter Zahl würde jede
Differenz zu null machen und nichts über die Messung beweisen. Beide
Arme eines Slots führen **dieselbe** Zahl zusätzlicher Lesezugriffe aus;
die Zahl variiert mit dem **Slot-Seed**, damit die Wiederholungen einer
Aufgabe in der Arbeitsmenge streuen — das ist eine **Annahme** über die
Streuung, kein Befund.

### 7.2 Die sechs Prüfungen

`node scripts/tk14-r20-offline-acceptance.mjs` führt sie aus und
protokolliert sie. Der Lauf vom 17.11.2026 (2 Wiederholungen je Aufgabe,
6 Slots, 12 Arme):

| # | Prüfung | Was sie beweist | Ergebnis |
|---|---|---|---|
| 1 | **Randomisierung** | Der Plan ist eine Funktion des Saatwerts; die Reihenfolge ist je Aufgabe balanciert; der Digest ist reproduzierbar; der Harness fährt die Slots **in der Planreihenfolge**. | **ok** |
| 2 | **Arm-Isolation** | Je Arm existieren **eigene** Verzeichnisse (Workspace, Session, Heim, Store, AppData); die Pfade sind disjunkt; beide Arme starten aus **demselben** Fixture-Digest. | **ok** |
| 3 | **Request-Budgetierung** | Das Ledger verweigert die Anfrage **vor** dem Socket; der Mock sieht sie **nicht**; das Budget **überlebt** das Wiederöffnen (kein Neustart-Fresser). | **ok** |
| 4 | **Reproduzierbare Fixtures** | `manifestSha256` und `promptSha256` sind je Arm identisch und über Läufe hinweg stabil. | **ok** |
| 5 | **Vollständige Event-Erfassung** | Jeder Versuch erscheint **einmal** im Journal (42 von 42); Journal, Ledger und Mock-Zähler stimmen überein (12 = 12 = 12); die passive Diagnostik erzeugt **keinen** zusätzlichen Request. | **ok** |
| 6 | **Abbruchbehandlung** | Die fünf Fehlerzustände enden in der **richtigen** R19-Klasse; keine Lücke wird zu null. | **ok** |

Die **Fehlerzustände** und ihre Klassen (gemessen):

| Zustand | R19-Klasse | Summe des Arms |
|---|---|---|
| `no-dispatch` — die Anfrage verließ die Maschine nie | `exact-complete-usage` | **exakt 0** — der Verbrauch ist null, **keine** Lücke |
| `no-response` — abgefahren, keine Usage | `mathematical-lower-bound` | **untere** Schranke |
| `missing-usage` — Usage ohne Total | `mathematical-lower-bound` | **untere** Schranke |
| `host-cancellation` — der Host stoppte das Lesen | `mathematical-lower-bound` | **untere** Schranke |
| `budget-exhausted` — das Ledger verweigert | `exact-complete-usage` | **exakt** — die verweigerte Anfrage hat nichts verbraucht |

Zusätzlich wird die **statistische Auswertung** mit synthetischen Daten
geprüft (`test/tk14-r20-protocol.test.mjs`): vollständige Läufe liefern
Schätzung und Intervall, ein fehlender Slot liefert **keine** Schätzung
und **keine** Imputation, eine Qualitätsabweichung verhindert den Claim,
eine abweichende Reihenfolge wird **abgewiesen**.

**Was der Mock zusätzlich kann — und was nicht.** Weil er die Behandlung
anwendet, liefert er **verschiedene** Tokenzahlen für die beiden Arme,
einen **echten** Kompressionsfaktor und eine **nicht entartete**
Streuung zwischen den Wiederholungen; die Auswertung läuft damit auf
Daten, deren Struktur der der historischen Läufe ähnelt. Diese Zahlen
sind **Simulationsausgaben**: sie sind der **Eingang** der Auswertung,
kein Ergebnis über ein Modell. Der Mock bildet **nicht** ab:

* das **Nachleseverhalten** eines echten Modells nach einer
  informationsverlustbehafteten Kompression (in E3 Nr. 14 las der MCO-Arm
  fünfmal nach, weil die Zusammenfassung die Detailzeilen verworfen
  hatte) — im Mock liest **beide** Arme gleich oft;
* den **Turn**-Verlauf eines echten Agenten — der Mock führt **einen**
  Turn je Arm aus;
* das **Verhalten** des echten Hosts (Capability-Sonden, Retry,
  Abbruchmotive).

Der Live-Lauf muss diese drei Lücken schließen; sie sind keine
Kleinigkeiten, sondern der Grund, warum die Mock-Zahlen **keine**
Aussage tragen.

### 7.3 Was die Mocks beweisen — und was nicht

| Sie beweisen | Sie beweisen **nicht** |
|---|---|
| dass das Verfahren messen kann | dass MCO Tokens spart |
| dass die Arme isoliert sind | dass ein echtes Modell stabil arbeitet |
| dass das Budget fail-closed ist | dass ein echter Provider so antwortet |
| dass unvollständige Messungen als UNKNOWN enden | dass ein echter Host nicht abbricht |
| dass die Statistik rechnet | dass die Wirkung **statistisch** signifikant ist |

Die Mocks sind ein **Werkzeug**, kein Beweis. Der Satz aus R14 gilt
unverändert: *„Ein skriptgesteuerter Agent beweist die Verdrahtung — den
Snapshot, die Isolation, die Werkzeugpalette, die Kompression, die Metrik,
den Checker — und beweist **nichts** über die Qualität eines echten
Modells."*

---

## 8. Die Untersuchung: lokale Transport- und Gateway-Diagnostik

Die Frage des Auftrags: *Kann zusätzliche lokale Transport- oder
Gateway-Diagnostik die Ursache künftiger Host-Abbrüche besser beobachtbar
machen, ohne neue externe Requests auszulösen?*

### 8.1 Was der Transport heute aufzeichnet

Der R19-Transport (`tk15-benchmark-transport.js`) schreibt je Versuch:
`outcome`, `dispatched`, `status`, `bytes`, `usage`/`usageReported`,
`error`, `bodySha256` (der **Request**-Digest), `arm`, `purpose`. Die
Abrechnung hängt nicht mehr am Generator: AbortSignal und `close()`
rechnen ab (R19 §5).

### 8.2 Die Lücken, die die Untersuchung gefunden hat

| # | Lücke | Folge |
|---|---|---|
| L1 | **keine Request-ID** (`attempt.index` ist ein Permit-Slot, kein HTTP-Identitätsmerkmal) | ein Versuch lässt sich nur über den Slot identifizieren |
| L2 | **keine monotonen Lebenszyklus-Zeiten** | Reihenfolge und Überlappung zweier Anfragen sind nicht messbar |
| L3 | **keine Request-Header**, **keine Response-Header** | die Gateway-Evidenz (`X-Manifest-*`) geht verloren |
| L4 | **keine Body-Grenze** | ein abgeschnittener Body wird als „0 Byte" geführt; „unvollständig" und „leer" sind nicht unterscheidbar |
| L5 | **kein Response-Digest** | nur der Request-Digest existiert |
| L6 | **keine Überlappungsbeobachtung** | die Hypothese „der Host bricht ab, weil ein zweiter Request lief" (R19 H2) ist nicht prüfbar |
| L7 | **`error` ist unklassifiziert** | der Text ist nicht normalisiert und nicht datenschutzbegrenzt |
| L8 | **`dispatched` wird vor `fetch` gesetzt** | es bedeutet „der lokale Dispatch-Pfad wurde betreten", **nicht** „der Peer hat angenommen" |

### 8.3 Was passiv beobachtbar ist

Alle folgenden Größen entstehen **neben** dem ohnehin laufenden Verkehr.
Sie erzeugen **keinen** zusätzlichen Request, keinen zusätzlichen
Socket und keine Sondierung des Gateways.

| Größe | Quelle | Was sie klärt |
|---|---|---|
| lokale Request-ID + Permit-Index | Zähler neben `fetchImpl` | die Zuordnung Request ↔ Permit ↔ Turn |
| Request-Body-Digest + -Bytezahl | der Digest existiert bereits | **Doppel-Dispatch** desselben serialisierten Kontexts (R19: der Host sandte denselben Request zweimal) |
| monotone Phasenzeitpunkte | `before`/`headers`/`body`/`error`/`abort` | Reihenfolge, Latenz, **Überlappung** zweier Anfragen |
| Response-Header (Allowlist) | `content-type`, `content-length`, `content-encoding`, `X-Manifest-*` | die **Gateway-Route** der einzelnen Antwort |
| Body-Grenze | Bytes gelesen / deklarierte Länge / Ende erreicht | „Body unvollständig" gegen „Body leer" |
| Response-Digest | Hash des gelesenen Bodies | gleiche Antwort zweier Anfragen |
| Abort-Klasse | Signalzustand, Fehlername, Phase | **wo** der Abbruch stattfand: vor dem Fetch, vor den Headern, im Body, danach |
| aktive Requests beim Abbruch | eigener Zähler | R19 H2: lief ein zweiter Request gleichzeitig? |

Die Klassifikation des Abruchs wird **statisch** geführt
(`abortPhase`, `abortKind`), nicht als Rohtext: Stacks, URLs, Prompts,
Werkzeugargumente und Sessiontexte werden **nicht** persistiert.

### 8.4 Was damit beweisbar ist — und was nicht

| Beweisbar (lokal, offline) | **Nicht** beweisbar |
|---|---|
| welche lokalen Requests die Transportgrenze überschritten haben | **warum** der Host abgebrochen hat |
| welcher Permit zu welcher Anfrage gehörte | dass das Gateway die Anfrage **empfangen** hat |
| dass zwei Anfragen denselben Kontext trugen | dass der Provider sie **berechnet** hat |
| ob Headern ankamen, ob der Body vollständig war | welchen **Verbrauch** der Provider verbucht hat |
| ob sich zwei Anfragen überlappten | dass das Gateway den Abbruch verursacht hat |
| welche Gateway-Route die Antwort trug | eine **stabile** Provider-Identität aus einer lokalen ID |

Die Cache-Inference des R19 bleibt eine **Inference**: die 14 888
Cache-Token belegen, dass ein Request mit diesem Präfix **beim Provider
war** — nicht, dass er **berechnet** wurde. Passive Diagnostik ändert
daran nichts; sie macht den Beleg aber **umfangreicher und prüfbar**.

### 8.5 Die Empfehlung

1. **Der passive Wrapper ist umsetzbar und lohnt sich.** Er nutzt den
   bereits vorhandenen Einstiegspunkt `fetchImpl` des Transports und
   verändert weder Route noch Body noch Signalverhalten. Die
   Offline-Abnahme des R20 **weist nach**, dass er **keinen** zusätzlichen
   Request erzeugt.
2. **Die Reihenfolge der Priorität:** (a) Abort-Klasse und Phase, (b)
   monotone Zeiten, (c) Response-Header-Allowlist, (d) Response-Digest und
   Body-Grenze, (e) Überlappungszähler, (f) lokale Request-ID.
3. **Die Grenze ist explizit zu ziehen:** die Diagnostik belegt
   **lokale Observierbarkeit**, nie die **Ursache** des Abbruchs. Jede
   Formulierung, die mehr behauptet, ist falsch.
4. **Nicht** zu tun: keine zusätzlichen HEAD-/OPTIONS-Sondierungen, keine
   „Reachability"-Proben, kein zweiter Request, um eine Antwort zu prüfen.
   Jede solche Sonde erzeugt einen Request, der im Ledger stehen müsste,
   und würde die Aussage der Verbrauchsbilanz verschlechtern.

---

## 9. Die Entscheidung: GO/NO-GO

### 9.1 Die Fragen und ihre Antworten

| # | Frage | Antwort |
|---|---|---|
| 1 | Ist das Design **vorab** festgelegt? | **JA** — Seed, Aufgabensatz, Wiederholungszahl, Reihenfolge, Metrik, Effektgröße, Aggregation, Intervall, Qualitätskriterium und Stichprobengröße stehen im Code (`tk14-r20-protocol.mjs`) und im Plan-Digest. |
| 2 | Trennt das Design die Varianz **innerhalb** einer Aufgabe von den Unterschieden **zwischen** Aufgaben? | **JA** — Wiederholungen je Aufgabe (innerhalb) gegen drei Aufgabenmittel (zwischen); die Heterogenität wird getrennt berichtet. |
| 3 | Wird der **Cache** kontrolliert? | **JA** — Reihenfolge balanciert und randomisiert, Cache-Status gemessen, Reihenfolgeeffekt als Kovariate. Weil die Primärmetrik den Cache **einschließt**, ist sie gegenüber dem Cache-Zustand **invariant** (§5.3); die **verifizierte Cache-Isolation je Arm** bleibt die Bedingung für die **Kosten**- und Cache-Anteils-Auswertung (§9.2, B). |
| 4 | Bleibt eine fehlende Usage **UNKNOWN**? | **JA** — R19-Klassen, keine Imputation, keine stillschweigende Null, Schranken mit Richtung. |
| 5 | Bleibt ein gescheiterter Arm in der Verbrauchsbilanz? | **JA** — jeder Arm jedes Slots wird gezählt. |
| 6 | Ist die **Statistik** vorab definiert? | **JA** — gepaartes Percentile-Bootstrap, 4 000 Resamples, 95 %, stratifiziert nach Aufgabe und Reihenfolge; der Seed ist fest. |
| 7 | Wie viele **unabhängige** Live-Wiederholungen? | **20 je Aufgabe** (60 Slots, 120 Arme) bei einer angenommenen gepaarten Streuung von 15 %; **50 je Aufgabe**, falls der erste Block eine Streuung von 25 % zeigt (§6.6). |
| 8 | Wie hoch ist das **maximale** Request-Budget? | **4 800 Anfragen** (120 Arme × 40), ohne Nachlade- oder Wiederholungsanfragen; 12 000 bei der erhöhten Wiederholungszahl. |
| 9 | Besteht die **Offline-Abnahme**? | **JA** — §7.2, sechs Prüfungen grün; das Harness ist ausführbar (`node scripts/tk14-r20-offline-acceptance.mjs`). |
| 10 | Beweist die Abnahme die **Tokenwirksamkeit**? | **NEIN** — und sie behauptet es auch nicht (§7.3). |
| 11 | Ist aus den zwei historischen Paaren **Signifikanz** abzuleiten? | **NEIN** — die Richtung war zwischen den Läufen nicht stabil (§2, §6.7). |

### 9.2 GO/NO-GO für eine spätere, gesondert genehmigte Live-Evaluation

> ### **GO — unter den Bedingungen A bis D.**
>
> **Das Protokoll trägt eine spätere Live-Evaluation.** Es ist
> vorab festgelegt, offline abgenommen und rechnet die unvollständigen
> Fälle korrekt. **Die Freigabe ist damit aber nicht erteilt**: es
> braucht eine **gesonderte** Freigabe über das Budget aus §3.6, und die
> Bedingungen A bis D müssen vor dem Lauf erfüllt und **belegt** sein.

| # | Bedingung | Beleg, den der Live-Lauf liefern muss |
|---|---|---|
| **A** | **Eigener E3-Freigabe** für genau dieses Budget (4 800 Anfragen, 120 Arme, 3 Aufgaben, 20 Wiederholungen, Seed `mco-r20-autonomous-evaluation-v1`, Digest `daad98d…`) | das Ledger der Live-Evaluation |
| **B** | **Verifizierter Cache-Zustand je Arm** (Frischzustand oder eigener Präfix je Arm) — die Primärmetrik ist gegenüber dem Cache invariant, der **Cache-Anteil** und die **Kosten** sind es nicht | der gemeldete Cache-Status je Arm; ohne ihn ist die Cache-Auswertung des Slots nicht verwertbar |
| **C** | **Realer Host** (OMP 18.22.0, byte-identische Kopie) mit **identischer** Werkzeugpalette in beiden Armen, identischem Prompt, identischen Limits | das Overlay und die Palette im Artefakt, der Snapshot-Digest je Arm |
| **D** | **Erster Block** (5 Wiederholungen je Aufgabe) als **Streuungsschätzung**; die Gesamtrepetitionszahl folgt danach aus §6.6 — **vor** der Wirksamkeitsauswertung | die Streuung des ersten Blocks, getrennt vom Rest |

**Was ein Live-Lauf unter diesen Bedingungen liefert** (und was nicht):

| | |
|---|---|
| eine **gemessene** Tokenersparnis **oder** das belegte Ergebnis, dass es keine gibt | eine belastbare Aussage braucht **alle** 60 Slots exakt — ein einziger Abbruch genügt, und der Slot wird **nicht** ersetzt |
| einen **gemessenen** Reihenfolgeeffekt und einen gemessenen Cache-Anteil | **keine** Aussage über die *Ursache* eines Host-Abbruchs (R19 §2.6) |
| eine Auswertung, die einen unvollständigen Lauf als unvollständig ausweist | **keine** Kosten- oder Preisbehauptung |

### 9.3 Was ausdrücklich **nicht** behauptet wird

1. **Keine** Aussage über die Tokenwirksamkeit von MCO aus den bisherigen
   Läufen oder aus dem Mock.
2. **Keine** Signifikanz aus zwei Paaren.
3. **Keine** Ursache für den Host-Abbruch; die Diagnostik macht ihn
   **beobachtbar**, nicht **erklärt**.
4. **Keine** Änderung an den Kompressionsstrategien, an der
   Referenz-/Restore-Logik, an den Aufgaben-Fixtures, an den
   Modellparametern, an der OMP-Installation oder an den bestehenden
   E3-Freigaben.

---

## 10. Die Änderungen dieses Auftrags

**Neu**

* `scripts/tk14-r20-protocol.mjs` — der Plan (Randomisierung, Balance,
  Budget), die Messung einer Arme (R19-Klassen), die Grenzen einer
  unvollständigen Messung, die Verbrauchsbilanz, die Effektgröße, die
  Aggregation, das Bootstrap-Intervall, die Stichprobengröße.
* `scripts/tk14-r20-harness.mjs` — das ausführbare Harness: echter
  Transport, echtes Ledger, lokale Skript-Route mit **großengetriebener**
  Usage und Cache, die **echte** Kompression als Behandlung,
  fortlaufendes Ereignisjournal, passive Diagnostik, fünf Fehlerzustände.
* `scripts/tk14-r20-offline-acceptance.mjs` — die ausführbare
  Offline-Abnahme mit den sechs Prüfungen.
* `test/tk14-r20-protocol.test.mjs` — die Regressionstests des
  Protokolls (Plan, Messung, Schranken, Bilanz, Statistik).
* `test/tk14-r20-harness.test.mjs` — die Regressionstests des Harness
  (Reihenfolge, Isolation, Budget, Journal, Szenarien).
* `docs/development/tk14-r20-autonomous-evaluation-protocol.md` — dieses
  Dokument.

**Unverändert:** die Artefakte der Läufe E3 Nr. 12 und E3 Nr. 14, die
Kompressionsstrategien, die Referenz-, Session-, Authority- und
TTL-Prüfungen, die Zeitlimits, die globale OMP-Konfiguration, die
installierte OMP-Binärdatei, die produktive Release-Autorität, die
bestehenden E3-Freigaben.

Kein Push, kein Merge, keine GitHub Actions, keine Installation, kein
Provideraufruf.

---

## 11. Die Verifikation

| Prüfung | Ergebnis |
|---|---|
| `npm run guard` | **grün** — 5 Pakete, 237 Dateien, CI-Matrix in Sync |
| `npm run verify` | **grün** — 112 Testdateien über 5 Pakete, **1 707 Tests**, 0 Fehler (1 672 vor diesem Auftrag, **+35** durch die zwei neuen Testdateien) |
| `node --test test/tk14-r20-protocol.test.mjs` | **grün** — 23 Tests (Plan, Messung, Schranken, Bilanz, Aggregation, Intervall, Statistik) |
| `node --test test/tk14-r20-harness.test.mjs` | **grün** — 12 Tests (Reihenfolge, Isolation, Fixture-Identität, Journal, Diagnostik, Behandlung, Arm-Zuordnung, Cache, Budget, Fehlerfälle, Szenarien, CLI) |
| `node scripts/tk14-r20-offline-acceptance.mjs` | **GO** — sechs Prüfungen grün, fünf Fehlerzustände in ihrer R19-Klasse |

**Es ging kein Request an einen Provider.** Die Route des Mock hört
ausschließlich auf `127.0.0.1`, und die passive Diagnostik hat keinen
zusätzlichen Request erzeugt (12 Abrufe, 12 servierte Antworten).
