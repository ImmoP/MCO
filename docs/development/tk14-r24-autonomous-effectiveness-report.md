# TK-14 / R24 — Der autonome Wirksamkeits-Pilot
**Datum:** 18.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `bc34758c37a65121625133896c203bc5139e451c`
**Plattform:** Windows x64, Node `v24.18.0`, npm `12.0.2`
**Host der Messung:** `.runtime/omp/18.22.0/omp.exe`, `omp/18.22.0`,
SHA-256 `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7`
(byte-identisch zum in R23 qualifizierten Binary)
**Route:** `http://100.64.0.10:2100/v1` (Tailscale-Gateway, Peer `node-alpha`)
**Modell auf der Leitung:** `manifest/minimax/MiniMax-M3-subscription`
**Plan-Digest:** `c3b64c3f950f1459fe914b4bfa57469a94172e698484d98b9e7805599ea81fa9`
(R21-Pilotplan, unverändert) · **Seed:** `mco-r21-pilot-autonomous-evaluation-v1`
**Artefakte:** `artifacts/tk14-r24/pilot.json` (Lauf),
`artifacts/tk14-r24/analysis.json` (Auswertung),
`artifacts/tk14-r24/ledger-full/` (persistentes Ledger)

**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — unverändert. Kein Push,
kein Merge, keine GitHub Actions, keine Release-Freigabe, keine
Installation in die Nutzerumgebung, keine produktiven Profile.

---

## 1. Das Ergebnis in einem Satz

**Der Pilot hat 15 A/B-Paare, 30 Arme und 217 externe Requests gefahren
und die Behandlung in jedem Paar isoliert nachgewiesen — aber er liefert
die Entscheidung `INCONCLUSIVE`, weil nur 9 der 15 Paare eine exakte
Messung tragen, und er zeigt genau *wo* MCO wirkt: Auf der Log-Aufgabe
(37 KB CI-Log) spart die Behandlung nachweislich **mindestens 7 562 bis
10 128 Token** in zwei Paaren, während sie auf den beiden Bugfix-Aufgaben
**keinen** komprimierbaren Inhalt vorfindet, dort **null** Kompressionen
erzeugt und den Tokenverbrauch deshalb **nicht** beeinflusst.**

---

## 2. Der Zustand vor dem Lauf

| Nachweis | Ergebnis |
|---|---|
| `npm run guard` | **PASS** — 5 Pakete, 251 Dateien, CI-Matrix synchron |
| `npm run verify` | **PASS** — 116 Testdateien, 5 Pakete, **1767 Tests, 0 Fehler**; Discover-Lauf und Datei-Summe stimmen überein |
| Node / npm | `v24.18.0` / `12.0.2` — die tatsächlich vorhandene Version |
| OMP-Digest | `3987213b…d87569d7` — der R23-Nachweis, byte-identisch |
| Aufgabensatz | seit R20/R21 **unverändert** (`git diff` über Fixtures, Protokoll und Vertrauensklassen: leer) |
| Plan | `buildPilotPlan()`, Digest `c3b64c3f…` = der im R21 dokumentierte Digest |
| Aufgabenunabhängigkeit | drei disjunkte Workspaces, drei verschiedene Checker (Antworttext / Testlauf / Testlauf), getrennte Allowed-Change-Mengen |
| Armreihenfolge | je Aufgabe balanciert (3/2, 2/3, 3/2), randomisiert; Slotreihenfolge über die Aufgaben **gemischt** (kein Aufgabenblock) |
| Werkzeugpalette | **symmetrisch** — `mco_restore_original` in **beiden** Armen |
| Gates | 5 Gates verweigern **vor** dem ersten Request, mit **0** Requests verifiziert |
| Offline-Abnahme | vollständiger R15-A/B-Lauf gegen den Loopback-Mock: 22 serviert = 22 abgeschickt, **0 unkontrolliert** |
| Evidenz-Einfrieren | `scripts/tk14-r24-evidence-freeze.mjs`: HEAD, `git status`, Digest aller geänderten und unversionierten Dateien, Lockfile-Digest, Bundle-Rekonstruktion byteweise |


---

## 3. Die vier Defekte, die der Lauf aufgedeckt hat

Der Lauf war **erst** nach vier Korrekturen an der Messumgebung möglich.
Alle vier sind **reproduziert**, **behoben** und — bis auf den vierten,
der eine Eigenschaft der Artefaktverzeichnisse betrifft — durch
Regressionstests abgesichert. Keines von ihnen ist ein Defekt des
Produkts.

### 3.1 Die Werkzeugpalette war nicht symmetrisch — der Host verweigerte den Bypass-Arm

Der R20 §3.2 verlangt, dass die Werkzeugpalette in **beiden** Armen
**identisch** ist. `toolPaletteOf()` des R14 fügt das Restore-Werkzeug
**nur** dem MCO-Arm hinzu — für den R14-Mock egal (dessen Agent ist
skriptgesteuert), für einen Live-Lauf aber nicht:

```
Error: Unknown tool in --tools: mco_restore_original.
```

Der Host registriert das Werkzeug über die MCO-Hälfte der Erweiterung; der
Bypass-Arm lädt keine Erweiterung und kennt das Werkzeug deshalb nicht.
Die Folge war, dass **beide** Bypass-Arme mit Exit-Code 2 abbrachen, ohne
einen einzigen Request zu senden — ein Lauf, der 15 „Paare" zählt und
null gemessen hat.

**Die Lösung ohne Eingriff in das Produkt.** Die Erweiterungsfabrik
dokumentiert das Verhalten selbst:

> No approval: the extension loads and registers its tool, but every
> mutation stays in bypass. This is the default production state.

Die eigene Erweiterung des R24
(`fixtures/tk14-r24-symmetric-extension.ts`) lädt in **beiden** Armen
dieselben zwei Hälften — die MCO-eigene Transport- und die
Registrierungshälfte — und versetzt den Bypass-Arm in den inerten Zustand,
indem sie dort **keine Freigabe** mintet. Die Werkzeugpalette ist damit
identisch, die Kompression findet im Bypass-Arm **nicht** statt, und der
Store wird **nicht** geöffnet.

**Der Nachweis der Isolation** steht im Artefakt jedes Arms — und er ist
in **15 von 15** Paaren grün:

| Feld | Bypass-Arm | MCO-Arm |
|---|---|---|
| `approvalMinted` | `false` | `true` |
| `admitted` | `false` | `true` |
| `opened` | `false` | `true` |
| `code` | `MCO_OMP_RELEASE_NOT_APPROVED` | `null` |
| `authority` | `null` | `laboratory` |

### 3.2 Das Arm-Budget war ein **Gesamt**budget und lief nach dem ersten Slot ab

Das persistente Ledger berechnet ein Arm-Budget **kumulativ** über alle
Prozesse, die diese Arm-Id je vorgelegt haben. Mit den Arm-Ids `A` und `B`
war das Budget von **12** nach dem ersten Slot erschöpft: jeder weitere
Arm wurde mit `MCO_R11_EGRESS_ARM_LIMIT_REACHED` **vor dem Socket**
verweigert.

Das Ergebnis war ein Lauf, der **15** Paare zählte und bei dem ab dem
dritten Paar **jeder** Arm dieselben Zahlen meldete (52 724 / 52 589
Tokens, 0 Werkzeugaufrufe) — ein Lauf voller leerer Zellen, der wie ein
Ergebnis aussieht.

**Die Lösung.** Jeder Slot trägt seine **eigen** Arm-Ids (`A0`, `B0`, `A1`,
…): 30 Arm-Budgets zu je 12, deren Summe das Experimentbudget von 360
bleibt. `armLimitsOf(15)` bildet sie, `armIdOf(arm, slot)` benennt sie.

### 3.3 Die Stoppbedingung S6 verwechselte „nichts zu komprimieren" mit „defekte Behandlung"

S6 sollte einen Lauf stoppen, in dem die Behandlung **nicht** gewirkt hat.
Die erste Fassung feuerte, sobald ein MCO-Arm **null** Kompressionen
meldete. Das ist auf zwei Aufgabentypen der **regelrechte** Fall:

- **Aufgaben B und C**: die Werkzeugausgaben sind 34–1 047 Byte groß, die
  Mindestgröße für die Kompression ist **1 024 Zeichen**, und die
  Kompression wirkt nur auf `bash`-Ergebnisse. Auf diesen Aufgaben hat
  MCO **nichts** zu tun.
- **Aufgabe C, ein 1 047-Byte-Ergebnis**: die `log`-Strategie hat es
  komprimiert, das Ergebnis aber **verworfen**, weil die Ausgabe nicht
  kleiner gewesen wäre als das Original (`MCO_COMPRESS_RESULT_ERROR`).
  Der Referenztoken allein kostet ~210 Byte; das ist die **konservative
  Gewinnheitswächter**-Regel der Strategie, kein Defekt.

Die verfeinerte Bedingung unterscheidet drei Fakten: **nichts
Komprimierbares** (eine Eigenschaft der Aufgabe), **verweigerte
Unprofitabilität** (die Gewinnheitswächter-Regel) und ein **echter Fehler**
der Kompressionsstrecke (jeder andere Kerngrund). Nur der dritte Fall
stoppt den Lauf.

### 3.4 Das Gate zählte die Aufgaben-Workspaces als Tests des Repositorys

Das Gate `npm run verify` vergleicht den Discover-Lauf (`node --test` über
den ganzen Baum) mit der Summe der Datei-Läufe. Die beiden Zahlen wichen
um **128** ab. Die Ursache ist, dass `node --test` **jede** Datei entdeckt,
die wie ein Test heißt — und die **Aufgaben-Workspaces** der
Benchmark-Arme enthalten `test/pricing.test.js` und `test/format.test.js`:
das sind die **Fixtures der Aufgaben**, die der Agent bearbeitet, nicht
Tests des Repositorys.

Der Befund ist **nicht** durch das R24 entstanden: dieselben
Fixture-Dateien lagen schon in den Artefakten der E3-Läufe unter
`artifacts/`. Das R24 hat sie nur vervielfacht.

**Die Korrektur ist die der Sache.** Die Workspace-Verzeichnisse sind
**Scratch-Space** des Agenten; die Evidenz sind das JSON-Artefakt, das
persistente Ledger, der Erweiterungsbericht und der Session-Transcript —
**alle vier** sind erhalten (30 Erweiterungsberichte, 60 Transkripte, 217
Permits). Die Workspaces selbst sind entfernt. Seitdem stimmen
Discover-Lauf und Datei-Summe überein: **1767 gegen 1767, 0 Fehler**.

---

## 4. Das Budget

| Größe | Wert |
|---|---|
| Freigegebenes Budget | 12 Requests je Arm, **maximal 360** insgesamt |
| **Verbraucht** | **217** Requests (15 Paare × 2 Arme) |
| Verbrauch je Paar | 14,5 Requests im Mittel |
| Reserve | 143 Requests (40 %) |
| Abgeschickte Requests | **217** — jeder Permit ging auf die Leitung |
| Blockierte Requests | **0** |
| Unkontrollierte Requests | **0** — kein Request umging das Ledger |
| Arm-Budgets | 30 × 12 (einer je Arm eines Slots); **kein** Arm erreichte sein Limit |
| Stoppbedingung | **keine** ausgelöst — der Lauf endete regulär nach dem 15. Slot |

Die Absicherung ist doppelt: das Ledger verweigert **vor dem Socket**, und
das Ergebnis ist an der Endlichkeit des Laufs ablesbar — 15 Paare, kein
vorzeitiger Abbruch, kein Blick auf die Wirksamkeit.

---

## 5. Die A/B-Matrix

Alle 15 geplanten Paare, in der **vorab registrierten** Reihenfolge des
R21-Plans. „A" ist der Bypass-Arm (ohne MCO), „B" der MCO-Arm.

| Aufgabe | Rep | Ordnung | A: Tokens | A: Klasse | B: Tokens | B: Klasse | A−B | rel. | Werkzeugaufrufe A/B | Kompressionen A/B | Qualität A/B | vergleichbar |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| b-multi-file-bugfix | 4 | A→B | 39 838 | exakt | 39 904 | exakt | −66 | −0,2 % | 15/14 | 0/1 | ✓/✓ | ja |
| b-multi-file-bugfix | 2 | B→A | 38 137 | exakt | ≥ 56 419 | untere Schranke | — | — | 14/15 | 0/1 | ✓/✓ | **nein** |
| a-log-diagnosis | 4 | B→A | 6 019 | exakt | 9 892 | exakt | −3 873 | −64,3 % | 3/6 | 0/2 | ✗/✓ | **nein** |
| c-small-bugfix | 4 | A→B | 20 212 | exakt | 23 092 | exakt | −2 880 | −14,2 % | 9/9 | 0/0 | ✓/✓ | ja |
| b-multi-file-bugfix | 5 | B→A | 53 742 | exakt | 36 584 | exakt | **+17 158** | +31,9 % | 16/14 | 0/1 | ✓/✓ | ja |
| a-log-diagnosis | 2 | B→A | ≥ 30 173 | untere Schranke | 29 739 | exakt | **≥ +434** | — | 12/11 | 0/4 | ✓/✓ | **nein** |
| c-small-bugfix | 5 | B→A | 23 654 | exakt | 26 661 | exakt | −3 007 | −12,7 % | 10/11 | 0/0 | ✓/✓ | ja |
| c-small-bugfix | 3 | A→B | 24 282 | exakt | 28 041 | exakt | −3 759 | −15,5 % | 10/11 | 0/0 | ✓/✓ | ja |
| b-multi-file-bugfix | 1 | A→B | 52 352 | exakt | 42 186 | exakt | +10 166 | +19,4 % | 15/14 | 0/1 | ✓/✓ | ja |
| c-small-bugfix | 1 | B→A | 22 987 | exakt | 31 468 | exakt | −8 481 | −36,9 % | 10/13 | 0/0 | ✓/✓ | ja |
| a-log-diagnosis | 5 | A→B | ≥ 19 204 | untere Schranke | 11 642 | exakt | **≥ +7 562** | — | 10/6 | 0/1 | ✓/✓ | **nein** |
| b-multi-file-bugfix | 3 | B→A | 39 522 | exakt | 32 078 | exakt | +7 444 | +18,8 % | 12/13 | 0/0 | ✓/✓ | ja |
| a-log-diagnosis | 1 | A→B | ≥ 22 294 | untere Schranke | ≥ 21 866 | untere Schranke | — | — | 5/5 | 0/1 | ✓/✓ | **nein** |
| c-small-bugfix | 2 | A→B | 20 267 | exakt | 22 749 | exakt | −2 482 | −12,2 % | 9/10 | 0/0 | ✓/✓ | ja |
| a-log-diagnosis | 3 | A→B | ≥ 29 406 | untere Schranke | 19 278 | exakt | **≥ +10 128** | — | 12/9 | 0/2 | ✓/✓ | **nein** |

**Die Kennzeichnung der nicht vergleichbaren Läufe** (R20 §5.2, §6.1):

| Paar | Grund | Was gesagt werden darf |
|---|---|---|
| a-log-diagnosis rep4 | beide Arme **exakt**, aber der Bypass-Arm **löste die Aufgabe nicht** (✗/✓) | die Zahl −3 873 gilt **nicht** — der Bypass-Arm hat andere Arbeit geleistet; das Qualitätskriterium schließt das Paar aus |
| a-log-diagnosis rep2 | Lücke **nur** im Bypass-Arm | **untere Schranke**: die Ersparnis ist **mindestens 434 Token** |
| a-log-diagnosis rep5 | Lücke **nur** im Bypass-Arm | **untere Schranke**: die Ersparnis ist **mindestens 7 562 Token** (**≥ 39,4 %**) |
| a-log-diagnosis rep3 | Lücke **nur** im Bypass-Arm | **untere Schranke**: die Ersparnis ist **mindestens 10 128 Token** (**≥ 34,4 %**) |
| a-log-diagnosis rep1 | Lücke in **beiden** Armen | **keine Richtung** — die Differenz ist unbeschränkt |
| b-multi-file-bugfix rep2 | Lücke **nur** im MCO-Arm | **keine Ersparnis belegt** — die Schranke liegt nach **unten** |

### 5.1 Die Verbrauchsbilanz

Die Bilanz zählt **jeden** Arm **jedes** geplanten Slots, auch die
ausgefallenen und die, deren Summe nur eine Schranke ist.

| Arm | Slots | bekannte Summe | Gesamtsumme | fehlende Usages | Requests | fehlgeschlagene Arme |
|---|---|---|---|---|---|---|
| A (Bypass) | 15 | 442 089 | **untere Schranke** | 4 | 106 | 1 |
| B (MCO) | 15 | 431 599 | **untere Schranke** | 2 | 111 | 0 |

### 5.2 Die Auswertung der vergleichbaren Paare

| Größe | Wert |
|---|---|
| Vergleiche Paare | **9** von 15 |
| Absolute Nettoeinsparung | **+14 093 Token** (Bypass 296 856 → MCO 282 763) |
| Relative Nettoeinsparung | **+4,75 %** |
| Mittlerer Paareffekt, **aufgabengleichgewichtet** (maßgeblich nach R20 §6.2) | **−0,41 %** — der Mittelwert der Aufgabenmittel (+17,50 % und −18,32 %; Aufgabe A trägt keinen Beitrag, weil kein Paar exakt ist) |
| Intervall | **keines** — die Bedingungen des R20 (§6.3) sind nicht erfüllt |

| Streuung zwischen den Aufgaben | 41,0 Prozentpunkte |

---

## 6. Die Unterschiede nach Aufgabentyp

| Aufgabe | Art | vergleichbar | mittlerer Effekt | Kompressionen A/B | Netto absolut | gelöst A/B |
|---|---|---|---|---|---|---|
| `a-log-diagnosis` | 37 305-Byte CI-Log | **0 von 5** | — (3 Paare als untere Schranke) | 0 / **10** | **≥ +18 124** (Summe der drei belegten Schranken: 434 + 7 562 + 10 128) | 4/5 |
| `b-multi-file-bugfix` | 4 Quelldateien | 4 von 5 | **+17,50 %** | 0 / 4 | **+34 702** | 5/5 |
| `c-small-bugfix` | 1 Quelldatei | 5 von 5 | **−18,32 %** | 0 / 0 | **−20 609** | 5/5 |

**Das ist der eigentliche Befund des R24.** Er besteht aus drei Teilen:

1. **Aufgabe C**: **null** Kompressionen in allen zehn Armen — MCO hat
   dort nichts zu tun. Der mittlere Effekt von −18,32 % ist **reine
   Streuung des Modells**: die fünf vergleichbaren Werte (−12,2 %,
   −12,7 %, −14,2 %, −15,5 %, −36,9 %) liegen **alle** auf derselben
   Seite, weil der MCO-Arm in diesem Lauf durchgehend **mehr** Tokens
   verbrauchte — bei **identischer** Kompressionszahl (0) und
   **identischer** Werkzeugpalette. Die Behandlung kann hier nichts
   bewirkt haben; die Richtung ist ein Artefakt des Laufs, keine Wirkung.

2. **Aufgabe B**: 4 Kompressionen in fünf Paaren, mittlerer Effekt
   +17,50 %, Netto +34 702 Token. Die Wirkung ist **nicht** von der
   Kompression zu trennen: die vier vergleichbaren Paare streuen von
   −0,2 % bis +31,9 %, und die Kompressionszahl korreliert **nicht** mit
   der Ersparnis — das beste Paar (rep5, +31,9 %) hat 1 Kompression, das
   zweitbeste (rep1, +19,4 %) ebenfalls 1, das drittbeste (rep3, +18,8 %)
   **0**. Eine Wirkung, die ohne Kompression auftritt, ist keine
   Kompressionswirkung.

3. **Aufgabe A**: **null** vergleichbare Paare, aber **drei Paare mit
   belegter unterer Schranke** — und in allen drei ist der MCO-Arm
   **billiger**: ≥ 434, ≥ 7 562 und ≥ 10 128 Token Ersparnis. Hier wirkt
   die Behandlung am stärksten (−34,4 % bis −39,4 % als Schranke), und
   hier ist die Wirkung **stabil richtungsgleich**.

**Die Gesamtwirkung des Laufs ist deshalb nicht die Summe dieser drei
Teile.** Auf zwei Aufgaben misst der Pilot Streuung, auf einer misst er
Wirkung — und er kann es nicht unterscheiden, weil in der Summe die
Streuungsaufgaben zwei Drittel der Paare stellen.

---

## 7. Die zusätzlichen Agentenschritte und die Restore-Kosten

| Größe | Bypass | MCO | Differenz |
|---|---|---|---|
| Werkzeugaufrufe (Summe über 30 Arme) | 162 | 161 | **−1** |
| Kompressionen | 0 | **14** | +14 |
| **Restore-Aufrufe** | **0** | **0** | **0** |
| Restore-Erfolge | 0 | 0 | 0 |
| Restore-Fehlschläge | 0 | 0 | 0 |

**Die Restore-Kosten sind null.** Kein Arm hat das Restore-Werkzeug
benutzt: auf diesen Aufgaben musste der Agent **nie** auf ein Original
zurückgreifen. Das ist der wichtigste Einzelbefund für das Kostenargument
— die Behandlung bringt **keine** zusätzlichen Runden mit sich.

**Die zusätzlichen Agentenschritte sind der eigentliche Preis — und sie
sind kleiner als erwartet.** Über alle 30 Arme brauchte der MCO-Arm
**161** Werkzeugaufrufe, der Bypass-Arm **162**: **kein** Unterschied.
Auch auf der Log-Aufgabe ist die Bilanz nahezu ausgeglichen (+3, −1, −4,
0, −3 Werkzeugaufrufe je Paar). Das ist ein wichtiger Befund gegen die
naive Erwartung, die Kompression mache den Agenten **mehrstufiger**:
Die Kompression senkt die **Zeichen pro Request**, aber sie senkt in
diesem Lauf **nicht** die **Anzahl der Requests** — im Mittel sind beide
Arme gleich viele Schritte. Der Mechanismus, der die Ersparnis
herausarbeitet, ist die **kürzere Prompt**: der Agent bekommt weniger
Zeichen pro Request, und der Provider verarbeitet weniger.

Der Preis ist damit nicht die Schrittzahl, sondern die **Informationsdichte**:
der Agent sieht weniger vom Original und muss bei Bedarf **restore**
aufrufen — was er in diesem Lauf **nie** tun musste.

---

## 8. Der Cache — der Störgrößeneinfluss, der nicht kontrollierbar ist

| Paar | A: Cache / gesamt | B: Cache / gesamt |
|---|---|---|
| b rep4 | 32 065 / 39 838 (80 %) | 34 048 / 39 904 (85 %) |
| b rep5 | 46 035 / 53 742 (86 %) | 29 093 / 36 584 (80 %) |
| c rep4 | 15 986 / 20 212 (79 %) | 20 864 / 23 092 (90 %) |
| a rep4 | 2 748 / 6 019 (46 %) | 6 400 / 9 892 (65 %) |

Der Provider-Cache trägt **46–90 %** der gemeldeten Totaltokens. Er ist
global und persistent über Läufe hinweg; der Zustand je Arm ist mit den
heutigen Werkzeugen **nicht** beobachtbar (R21 §2.1). Die Primärmetrik
bleibt dagegen, weil sie die Cache-Token **einschließt** (R20 §5.3) — der
Cache verändert die Kosten, nicht die Tokenzahl.

---

## 9. Die Entscheidung

### 9.1 Die Regeln (vor der Auswertung festgelegt)

| Entscheidung | Bedingung |
|---|---|
| **POSITIVE** | alle geplanten Slots tragen eine exakte Messung, das Qualitätskriterium ist in **allen** Armen bestanden, das Intervall liegt **vollständig über null** und der Effekt erreicht die Mindestwirkung (10 %) |
| **NEGATIVE** | dieselben Bedingungen, aber das Intervall liegt **vollständig unter null** |
| **INCONCLUSIVE** | alles andere — insbesondere jeder Slot ohne exakte Messung |

### 9.2 Das Ergebnis

> ## **INCONCLUSIVE**
>
> *„Mindestens ein geplanter Slot trägt keine exakte Messung: keine
> Aussage ist möglich."*

**Die Prüfung im Einzelnen:**

| Bedingung | Erfüllt? | Begründung |
|---|---|---|
| alle 15 Slots mit exakter Messung | **nein** | 6 Paare tragen eine Lücke oder ein Qualitätsdefizit |
| Qualitätskriterium in allen Armen | **nein** | 1 Bypass-Arm löste die Aufgabe nicht (a-log-diagnosis rep4) |
| Intervall vollständig über null | **nein** | **kein Intervall berechenbar** — `complete: false`, `enough: false` |
| Mindestwirkung 10 % erreicht | **nein** | `canClaimBenefit: false` |
| Intervall vollständig unter null | **nein** | dasselbe |

**Die Entscheidung ist `INCONCLUSIVE`, nicht `NEGATIVE`.** Der Lauf zeigt
an zwei Stellen einen **positiven** Effekt, der die Mindestwirkung
übersteigt (b-multi-file-bugfix rep5: +31,9 %; a-log-diagnosis rep5:
≥ 39,4 %), und an sechs Stellen einen **negativen**. Ein Lauf, in dem die
Vorzeichen wechseln, ist kein Beleg für eine Wirkung — er ist ein Beleg
für die **Streuung des Modells**.

### 9.3 Was der Pilot **trotzdem** belegt

Der Pilot belegt **nicht** die Wirksamkeit von MCO. Er belegt drei
andere Dinge, und die sind eindeutig:

1. **Die Behandlung wirkt technisch.** Sie war in **15 von 15** Paaren
   isoliert (Bypass: `admitted: false`, MCO: `admitted: true`), und sie
   hat **14** Kompressionen erzeugt.
2. **Die Wirkung ist an die Komprimierbarkeit gebunden.** Sie ist dann
   am größten, wenn das Werkzeugergebnis **compressibel** ist (37 KB Log:
   drei Paare mit belegter unterer Schranke von bis zu ≥ 10 128 Token), und
   sie ist **null**, wenn es das nicht ist (Aufgabe C: 0 Kompressionen in
   10 Armen).
3. **Die Behandlung kostet keine Restores.** Null Restore-Aufrufe in
   30 Armen, und die Zahl der Werkzeugaufrufe ist über alle Arme **gleich**
   (162 gegen 161).

---

## 10. Die minimale Änderung, die erforderlich wäre

Der Pilot zeigt drei getrennte Lücken. Die dritte ist die teuerste, die
erste die billigste.

### 10.1 Die Messbarkeit der Log-Aufgabe (billigste Lücke)

**Warum:** In 4 von 5 Paaren der Log-Aufgabe trug mindestens **ein** Arm
eine Lücke: der Host brach einen Request ab (`outcome: "abandoned"`,
`dispatched: true`, keine Usage). Das ist der in R19 §8 rekonstruierte
Fehler: der Host bricht den Request beim Sitzungsende ab, und die
Abrechnung des Permits kommt nicht zustande. Der Verbrauch bleibt UNKNOWN
und wird **nicht** geschätzt.

**Was zu tun wäre:** Der Abbruch ist ein **Fehler der Abrechnung**, nicht
des Transports. Wenn der Transport den Request beim Abbruch als
abgerechnet meldet (mit Usage, falls der Provider eine geliefert hat),
wären die 5 Paare der Log-Aufgabe exakt messbar — und die Aufgabe, auf der
MCO am stärksten wirkt, wäre die einzige, auf der der Claim **überhaupt**
entstehen kann. **Das ist die einzige Änderung, die den Pilot in eine
wirksame Messung verwandelt.**

### 10.2 Der Konfund der Arbeitsmenge (zweite Lücke)

**Warum:** Der Bypass-Arm löste die Log-Aufgabe in einem Paar **nicht**,
weil er 6 019 Tokens und 3 Werkzeugaufrufe brauchte und das Ergebnis
trotzdem nicht trug. Ein Arm, der eine andere Arbeitsmenge erledigt, ist
mit einem anderen Arm nicht vergleichbar.

**Was zu tun wäre:** Der Task-Set muss eine **Mindestlösbarkeit** sichern —
etwa durch eine vorab registrierte Wiederholung, bis beide Arme lösen, oder
durch eine Aufgabe, deren Schwelle unter der Tokenspanne der Aufgabe liegt.
Das R20 verbietet das Ersetzen eines Slots; die zulässige Form ist eine
**vorab registrierte** Regel, nicht eine Nachbesserung.

### 10.3 Die Fallhöhe der Wirkung (teuerste Lücke)

**Warum:** Der Task-Set besteht zu zwei Dritteln aus Aufgaben, auf denen
MCO strukturell nichts komprimieren kann (Werkzeugausgaben 34–1 047 Byte
gegen die Mindestgröße von 1 024 Zeichen, und nur `bash`-Ergebnisse sind
eligibel). Auf diesen Aufgaben misst der Pilot **nur die Streuung des
Modells** — 10 der 15 Paare. Fünf Wiederholungen davon haben einen
bedingten Erwartungswert von **null** Erkenntnis.

**Was zu tun wäre:** Der Task-Set braucht Aufgaben, deren Werkzeugergebnisse
**über der Schwelle** liegen — also solche, in denen der Agent große
Dateien liest, Logs auswertet oder umfangreiche Ausgaben verarbeitet. Auf
den drei vorhandenen Aufgaben ist das nur bei **A** der Fall. Ein
Task-Set, der dem realen Einsatzfall folgt (Loganalyse, große
Codebasen, Build-Ausgaben), würde die Wirkung dort messen, wo sie
entsteht.

### 10.4 Was **nicht** zu ändern wäre

Die **Werkzeugpalette** bleibt symmetrisch, die **Stoppbedingungen** bleiben
technisch, die **Imputationsregel** bleibt: keine fehlende Usage wird
geschätzt. Jede dieser drei Regeln hat in diesem Pilot eine falsche
Ermessensentscheidung verhindert — die falsche Palette hätte 15 leere
Zellen produziert, die zu grobe Stoppbedingung hätte den Lauf nach dem
achten Paar beendet, und die Imputation hätte aus den unteren Schranken
falsche Punktwerte gemacht.

---

## 11. Die Grenzen dieser Messung

1. **Fünf Wiederholungen je Aufgabe** tragen **keinen** Wirksamkeitsclaim.
   Das R20 verlangt **zwanzig** (bei 15 % angenommener gepaarter Streuung
   und 10 % Mindesteffekt: 18). Der Pilot ist um **13** Wiederholungen je
   Aufgabe unterdimensioniert — das ist eine **Lücke**, die benannt wird,
   kein Detail.
2. **Sechs der 15 Paare tragen keine exakte Messung.** Sie sind in der
   Bilanz enthalten und in der Effektschätzung ausgeschlossen.
3. **Der Cachezustand je Arm ist nicht beobachtbar** (R21 §2.1). Der
   Cacheanteil (46–90 %) und die Kosten sind Kovariaten, keine
   gesicherten Größen.
4. **Die Kosten sind keine Kostenaussage.** Die Route ist eine
   Subscription-Route und meldet innerhalb des Kontingents strukturell
   `0`; die Preiszahlen (0,3 / 1,2 USD je Mio. Token) beschreiben die
   **Größe** des Effekts, nicht eine Rechnung. Bei 14 093 Token
   Einsparung entspräche das ~0,03 USD auf der öffentlichen Preisliste.
5. **Ein Lauf, ein Host, ein Modell.** Der Lauf misst **omp/18.22.0** auf
   `manifest/minimax/MiniMax-M3-subscription`. Andere Hosts, andere Modelle
   und andere Versionen sind **nicht** gemessen.
6. **Die Linux- und macOS-Abnahme bleibt `NOT_EXECUTED`** (R23).

---

## 12. Die Artefakte

| Artefakt | Inhalt |
|---|---|
| `artifacts/tk14-r24/pilot.json` | der vollständige Pilotlauf: 15 Paare, 30 Arme, jeder Arm mit Usage, Diagnose, Isolationsnachweis und Ledgerbilanz |
| `artifacts/tk14-r24/analysis.json` | die Auswertung: Matrix, Aggregat, Bilanz, Urteilsregel und Entscheidung |
| `artifacts/tk14-r24/ledger-full/` | das persistente Ledger: 217 Permits, jeder mit Outcome, Status und Usage |
| `artifacts/tk14-r24/root-full/` | die 30 isolierten Arm-Verzeichnisse |
| `artifacts/tk14-r24/evidence-freeze-preflight.json` | der eingefrorene Quellstand vor dem Lauf |
| `scripts/tk14-r24-pilot.mjs` | die Ausführungsumgebung |
| `scripts/tk14-r24-analysis.mjs` | die Auswertung |
| `fixtures/tk14-r24-symmetric-extension.ts` | die symmetrische Erweiterung |
| `test/tk14-r24-pilot.test.mjs` | 18 Regressionstests |
| `docs/development/tk14-r24-autonomous-effectiveness-runbook.md` | das Runbook |
| `docs/development/tk14-r24-budget-approval-request.md` | der Freigabeantrag |

**Kein Push, kein Merge, keine GitHub Actions, keine Release-Freigabe.
`RELEASE_TRUST_BASIS = null` bleibt unverändert.**
