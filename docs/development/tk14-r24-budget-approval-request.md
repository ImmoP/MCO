# TK-14 / R24 — Freigabeantrag: begrenztes Providerbudget für den autonomen Wirksamkeits-Pilot

**Datum:** 18.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `bc34758c37a65121625133896c203bc5139e451c`
**Plattform:** Windows x64, Node `v24.18.0`, npm `12.0.2`
**Host:** `omp/18.22.0`, SHA-256 `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7`

**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — unverändert. Dieser
Antrag erteilt **keine** Release-Freigabe, keine Installation, kein
Merge, kein Push, keine GitHub Actions.

---

## 1. Worum es geht

Die vierzehnte E3-Freigabe vom 17.11.2026 ist **verbraucht**; sie deckte
genau ein Paar. Das R21 hat den **Pilotplan** festgelegt (drei Aufgaben,
fünf Wiederholungen, 15 A/B-Paare, 30 Arme, hartes Request-Maximum 360).
Das R24 soll diesen Plan **fahren** und den tatsächlichen Netto-Nutzen
von MCO messen.

Der Antrag betrifft ausschließlich das **Providerbudget**. Alles andere
(Plan, Metrik, Aggregation, Isolationsgates, Ledger, Stoppbedingungen) ist
bereits implementiert, getestet und offline verifiziert.

---

## 2. Das Budget, das beantragt wird

| Größe | Wert | Herkunft |
|---|---|---|
| **Request je Arm** | **12** | 2 × beobachteter Höchstwert eines Arms (6) über die zwei echten Live-Läufe E3 Nr. 12 und E3 Nr. 14 |
| **Arm-Budgets** | A: 12, B: 12 | persistent, im Ledger durchgesetzt |
| **Gesamtbudget** | **360** | 30 Arme × 12; `overheadRequests = 0` |
| **Erwarteter Verbrauch** | **~135** (~9 je Slot) | beobachtete Rate der zwei echten Läufe — **Prognose, kein Limit** |
| **Reserve** | ~225 (63 %) | |
| **Echte Provideraufrufe** | **maximal 360**, in zwei Stufen: Rauchtest zuerst (2 Paare, ≤ 48), dann der volle Pilot | |

### 2.1 Die drei Zahlen sind getrennt

- **360** ist die harte Grenze, die das Ledger **fail-closed** durchsetzt.
  Der Request, der sie überschreiten würde, wird **vor dem Socket**
  verweigert und **nicht** gesendet.
- **~135** ist die Prognose auf Basis der beobachteten Rate. Sie wird
  **nicht** als Limit verwendet.
- Die **Dollarbeträge** sind keine Kostenaussage: die Route ist eine
  Subscription-Route und meldet innerhalb des Kontingents strukturell `0`;
  oberhalb wäre sie nutzungsabhängig (`FLAT_RATE_GAP`, vom Kontoinhaber am
  16.11.2026 ausdrücklich akzeptiertes Restrisiko).

Zum Größenvergleich, auf Basis der beobachteten Rate:

| Größe | Tokens | Preisliste (0,3 / 1,2 USD je Mio.) |
|---|---|---|
| Erwarteter Verbrauch (30 Arme) | ~495 810 | ~0,44 USD |
| Maximalkonsum (30 × 12 Requests, höchste beobachtete Tokenrate) | ~1 591 830 | ~1,43 USD |

Diese Zahlen beschreiben die **Größe** des Risikos, nicht eine
Kostenaussage.

### 2.2 Was tatsächlich verbraucht wurde

Der Antrag wurde am 18.11.2026 für den **vollen** Umfang freigegeben
(Rauchtest **und** voller Pilot). Der Lauf endete regulär:

| Größe | Wert |
|---|---|
| **Verbraucht** | **217** Requests (15 Paare × 2 Arme) |
| Abgeschickt | **217** — jeder Permit ging auf die Leitung |
| Blockiert | **0** |
| Unkontrolliert | **0** |
| Reserve | 143 Requests (40 % des Budgets) |
| Stoppbedingungen ausgelöst | **keine** |

Die Arm-Budgets sind **je Slot** vergeben (30 × 12 = 360) — siehe §3.2
des Berichts: das Ledger berechnet ein Arm-Budget kumulativ, ein einzelnes
Paar von Arm-Ids hätte das Budget nach dem ersten Slot erschöpft.

---

## 3. Was vorher verifiziert ist (ohne Provideraufruf)

| Nachweis | Ergebnis |
|---|---|
| `npm run guard` | **PASS** — 5 Pakete, 250 Dateien, CI-Matrix synchron |
| `npm run verify` | **PASS** — 115 Testdateien, 5 Pakete, **1749 Tests, 0 Fehler** |
| Node / npm | `v24.18.0` / `12.0.2` — die tatsächlich vorhandene Version |
| OMP-Digest | `3987213b…d87569d7` = der in R23 qualifizierte Digest, byte-identisch |
| Aufgabensatz | seit R20/R21 **unverändert** (`git diff` über Fixtures, Protokoll und Vertrauensklassen: leer) |
| Aufgabenunabhängigkeit | drei disjunkte Workspaces, drei verschiedene Checker (Antworttext / Testlauf / Testlauf), getrennte Allowed-Change-Mengen |
| Plan-Digest | `c3b64c3f950f1459fe914b4bfa57469a94172e698484d98b9e7805599ea81fa9` = der im R21 dokumentierte Digest |
| Armreihenfolge | je Aufgabe balanciert (3/2, 2/3, 3/2), randomisiert; Slotreihenfolge über die Aufgaben gemischt |
| Werkzeugpalette | **symmetrisch** — `mco_restore_original` in **beiden** Armen (R20 §3.2) |
| Gates | 5 Gates verweigern **vor** dem ersten Request (`MCO_R24_OMP_NOT_QUALIFIED`, `…ENDPOINT_NOT_ALLOWED`, `…TAILSCALE_UNVERIFIED`, `…API_KEY_MISSING`, `…LEDGER_ALREADY_SPENT`) — mit **0** Requests verifiziert |
| Offline-Durchlauf | der vollständige R15-A/B-Lauf gegen den Loopback-Mock auf diesem Quellstand: 22 serviert = 22 abgeschickt, **0 unkontrolliert**, Ledger 23 Permits (1 verbraucht ohne Request, 1 verweigert) |
| Evidenz-Einfrieren | `scripts/tk14-r24-evidence-freeze.mjs`: HEAD, `git status`, Digest aller geänderten und unversionierten Dateien, Lockfile-Digest `3224ad34…`, Bundle-Rekonstruktion byteweise |
| Regressionstests | 13 neue Tests in `test/tk14-r24-pilot.test.mjs`, **alle grün** |

---

## 4. Die Bedingungen des Laufs

| # | Bedingung |
|---|---|
| 1 | **Qualifizierter Host.** Version `18.22.0` **und** Digest `3987213b…d87569d7`; jedes andere Binary wird vor dem ersten Request verweigert. |
| 2 | **Nur die Allowlist-Route.** `http://100.64.0.10:2100/v1`, als ganzen String gematcht; der Tailscale-Peer `node-alpha` wird vor dem ersten Byte geprüft. |
| 3 | **Das Ledger ist die Grenze.** Jede externe Modellanfrage passiert das persistente Ledger unmittelbar vor dem Socket. Arm-Limit 12, Experiment-Limit 360. Beide Grenzen hängen an **einer** Freigabe und **einer** Experimentidentität. |
| 4 | **Keine Installation.** Kein `npm ci`, kein OMP-Update, keine Abhängigkeitsinstallation. |
| 5 | **Keine Umgehung.** Keine HTTP-Retries, kein Modell-Fallback, keine Redirects, keine zusätzlichen Provider-Probes, keine manuelle Abfrage über `curl` oder `node -e`. |
| 6 | **Fester Slotumfang.** 15 Slots, **kein Ersetzen** eines ausgefallenen Slots, **kein Blick** auf die Wirksamkeit während des Laufs. |
| 7 | **Keine Imputation.** Ein Request ohne Usage bleibt eine Lücke; die Arm-Summe ist eine untere Schranke und sagt es. |
| 8 | **Stoppbedingungen.** Sieben technische Bedingungen; jede sieht den **Zustand** des Laufs an, nie sein Ergebnis. |
| 9 | **Keine Geheimnisse in Artefakten.** Der Schlüssel wird über seine Variable benannt, nie geschrieben. |
| 10 | **Keine Nebenwirkungen.** Kein Merge, kein Push, keine GitHub Actions, keine Release-Freigabe, keine Installation in die Nutzerumgebung, keine produktiven Profile. |

---

## 5. Was der Pilot **nicht** behauptet

Fünf Wiederholungen je Aufgabe tragen **keinen** Wirksamkeitsclaim. Das R20
verlangt **zwanzig** (bei 15 % angenommener gepaarter Streuung und 10 %
Mindesteffekt: 18). Der Pilot ist um **13** Wiederholungen je Aufgabe
unterdimensioniert — das ist eine **Lücke**, die benannt wird, kein
Detail.

Die Entscheidung POSITIVE / NEGATIVE / INCONCLUSIVE des R24 ist deshalb
eine Entscheidung **über diesen Pilot**: sie sagt aus, was dieser Lauf
trägt. Sie ist **keine** Freigabe des Produkts.

---

## 6. Was nach dem Lauf berichtet wird

- die **A/B-Matrix** je Aufgabenpaar (30 Arme, jeder mit Provider-Input-,
  Output-, Cache-Token, Gesamttokens, Kosten, Tool-Calls, Restores,
  Laufzeit, Fehlern, Abbrüchen und unabhängiger Aufgabenqualität);
- die **aggregierten** absoluten und relativen Nettoeinsparung, getrennt
  nach Aufgabentyp;
- die **Qualitätsänderung** je Arm;
- die **zusätzlichen Agentenschritte** und die **Restore-Kosten**;
- die ausdrückliche **Kennzeichnung** jedes unvollständigen oder nicht
  vergleichbaren Laufs;
- die Ableitung, ob MCO bereits einen messbaren Nutzen hat und welche
  **minimale Änderung** gegebenenfalls erforderlich wäre.

**Eine Einsparungsbehauptung ohne vollständige Provider-Messung wird nicht
gemacht.** Wo eine Arm-Summe eine untere Schranke ist, wird die Richtung
der Schranke genannt und nicht die Zahl als Messwert.
