# TK-14 — Post-E3: Restore und Compression Effectiveness

**Status:** **beide Ursachen behoben und offline belegt.** Der
Restore-Parser akzeptiert die Referenz jetzt **mit und ohne** die
äußeren eckigen Klammern; die native Restore-Abnahme gegen den
**installierten OMP-Host** besteht **16 von 16** Prüfungen. Die
Compression-Effektivität ist analysiert, gezählt und als Diagnose
**neben** der End-to-End-Metrik ausgewiesen.

**Datum:** 15.11.2026 · **Route (des Laufs):**
`manifest/minimax/MiniMax-M3-subscription` · **Host:** OMP 18.20.2

**Quellen:** `docs/development/e3-live-ab-run.md` (der Lauf und sein
Ergebnis), `docs/planning/external-approvals.md` (die eingeschränkte
E3-Freigabe), das **Sessionprotokoll des Laufs** und der **überlebende
Store des Laufs** (beide liegen jetzt als Fixtures im Repository).

**Artefakte:** `packages/mco-adapter-omp/src/tk12-reference-adapter.js`
(Parser), `scripts/tk12-omp-native-restore.mjs` (native Abnahme),
`scripts/tk14-effectiveness-analysis.mjs` (Analyse),
`scripts/real-model-pilot.mjs` (Diagnose pro Arm),
`packages/mco-adapter-omp/test/tk14-restore-reference.test.mjs` (11
Tests), `packages/mco-adapter-omp/test/tk14-effectiveness-analysis.test.mjs`
(19 Tests), `packages/mco-adapter-omp/test/tk14-live-pilot-gate.test.mjs`
(2 neue Tests für die Diagnose), `fixtures/tk14/e3-*` (die redigierte
Evidenz des Laufs).

---

## 1. Kurzbericht in vier Sätzen

1. **Ursache des Restore-Fehlers:** das **Modell** übermittelte die
   Referenz **sechsmal** ohne ihre äußeren eckigen Klammern; der
   Parser verlangte sie, also wurde jede Referenz abgelehnt — obwohl der
   Store das Original und das Journal die passende Autorität hielten.
2. **Korrektur:** der Parser normalisiert die Referenz **vor** jeder
   Prüfung in die kanonische Form; **keine** Session-, Berechtigungs-
   oder TTL-Prüfung wurde geändert.
3. **Ursache der Mehrkosten:** der Agent brauchte die **exakten Bytes**
   für seine Byte-Ersetzung; die Kompression hatte ihm alles für das
   **Verstehen** geliefert (Multiplikator und Signatur waren
   enthalten), aber eine verlustbehaftete Zusammenfassung kann keine
   Bytes liefern — dafür ist genau das Restore-Werkzeug da, und das war
   defekt.
4. **Wirkung:** die sechs erneuten Zugriffe sind keine Informations-
   lücke, sondern der **Umweg** um ein defektes Werkzeug. Die
   End-to-End-Metrik des Laufs bleibt **unverändert negativ**
   (+78,9 %); die Analyse steht **neben** ihr, nicht statt ihrer.

---

## 2. TK-14-R1 — Die Restore-Referenz

### 2.1 Die Reproduktion

Der Lauf ist vollständig erhalten: sein Sessionprotokoll, sein
überlebender Store, das Original. Aus dem Protokoll, alle **sechs**
Restore-Aufrufe — **zeichengleich**, nur ohne Klammern:

```
mco-ref:4a0d4947…:tool-result:1125:0f0f0f0f-…:946d9479…
```

| Feld | Wert (aus dem Journal des überlebenden Stores) |
| --- | --- |
| `contentId` | `4a0d494728571a48b81fda433d2fbef182ff022cd238dbc17fd7076016f89871` |
| `kind` | `tool-result` |
| `sizeBytes` | `1125` |
| `sessionId` | `0f0f0f00-0000-4000-8000-f99b2f84bf21` |
| `authority` | `946d947904800e93e613c73163d3f95d09abc9afe815d9e7f123017608c63bf9` |
| `expiresAt` | `null` |

Alle fünf Felder stimmen also; **nur** die Klammern fehlten. Die
Reproduktion ist **exakt**: mit dem Kompressorsatz des Laufs (Set A + Set B)
erzeugt das Original `fixtures/tk14/e3-add100-listing.txt` dieselbe
Inhalts-ID `4a0d4947…` und dieselben 1 125 Bytes — die Referenz des
Laufs, bit für bit.

### 2.2 Die Korrektur

`parseOmpStoreRef()` (`packages/mco-adapter-omp/src/tk12-reference-adapter.js`)
normalisiert die Referenz **vor** jeder Prüfung:

```js
const canonical = value.startsWith(BARE_REF_PREFIX) ? `[${value}]` : value;
```

Der kanonische Präfix kommt aus dem Kern
(`STORE_REF_TOKEN_PREFIX`), die nackte Form wird daraus **abgeleitet**,
nicht ein zweites Mal erfunden. Danach gilt **genau eine** Prüfkette:
Vollständigkeit, Session, `validateStoreRef()`, Rücklauf über
`formatStoreRef()`.

**Was nicht geändert wurde:**

| Prüfung | Ort | Stand |
| --- | --- | --- |
| Session-Bindung | `validateStoreRef()` / Store-Naht `seam.js:571` | unverändert |
| Autorität (opak, store-issued) | Store-Naht `seam.js:571` | unverändert |
| TTL / Ablauf | Store-Naht `seam.js:600` | unverändert |
| Löschung beim Session-Ende | Store-Naht | unverändert |

Der Parser ist ein **Dekoder**, kein Autorisierer. Eine Referenz der
richtigen Form, aber mit fremder Autorität, wird vom Parser
*angenommen* und vom Store **abgelehnt** (`L3`) — genau wie vorher.

### 2.3 Die Abnahme

**Negative Regressionstests** (`tk14-restore-reference.test.mjs`, 11 Tests):

| Fall | Erwartung | Befund |
| --- | --- | --- |
| nackige Referenz des Laufs | angenommen | ✅ |
| kanonische Referenz | angenommen | ✅ |
| beide Formen → **dieselbe** Referenz | identisch | ✅ |
| unvollständig (Feld fehlt, abgeschnitten) | abgelehnt | ✅ |
| manipulierte Autorität | abgelehnt (`L3`) | ✅ |
| manipulierte Größe | abgelehnt | ✅ |
| manipulierte Inhalts-ID | abgelehnt | ✅ |
| fremde Session | abgelehnt | ✅ |
| **abgelaufen** (TTL 1 s) | abgelehnt | ✅ |
| falsche Form (`mco://`, ` `, `\n`, Zusatzzeichen, leer) | abgelehnt | ✅ |

Der TTL-Fall wird in **beiden** Formen geprüft — der Beweis, dass die
nackige Form die Ablaufprüfung nicht entschärft hat.

**Der echte OMP-Hostpfad.** `scripts/tk12-omp-native-restore.mjs`
treibt den **installierten** OMP-Host (`omp.exe`) mit einem
Loopback-Mock auf `127.0.0.1` — kein Provider, keine Zugangsdaten:

```
node scripts/tk12-omp-native-restore.mjs --omp "C:\Users\researcher\AppData\Local\omp\omp.exe"
→ 16 PASS, 0 FAIL, 0 BLOCKED
```

Die neue Prüfung
`restore.b-reference-without-brackets-still-resolvable` fährt den
**echten Host** mit der **nackigen** Referenz und prüft, dass die
zurückgegebenen Bytes **exakt** die persistierten sind.

### 2.4 Was dabei auffiel (und nicht im Auftrag stand)

Der native Abnahmelauf musste umgebaut werden: die beiden
Restore-Prüfungen laufen jetzt gegen **eigene Kopien** des Stores und
gegen **eigene Kopien** des Agenten-Heims. Grund: der Restore-Arm
nimmt die Session B wieder auf, und deren **Shutdown löscht** B's
Original. Die beiden Prüfungen waren sich vorher gegenseitig
die Grundlage. Das ist eine Eigenschaft des Ablaufs, kein Fehler — und
jetzt benannt.

---

## 3. TK-14-R2 — Compression Effectiveness

### 3.1 Die Analyse

`scripts/tk14-effectiveness-analysis.mjs` liest das **echte**
Sessionprotokoll des Laufs und zählt. Keine Schätzung, keine
Rekonstruktion:

```bash
node scripts/tk14-effectiveness-analysis.mjs \
  --transcript=fixtures/tk14/e3-mco-arm-session.jsonl
```

**Die Zugriffe, nach Art getrennt:**

| Art | Anzahl | Bedeutung |
| --- | --- | --- |
| `first` | **1** | der erste Inhaltszugriff (`cat -n add100.ts`) |
| `repeat` | **5** | weitere Lesezugriffe auf **dasselbe** Original |
| `restore` | **6** | **legitime** Restore-Aufrufe — alle 6 abgelehnt |
| `new` | **3** | neue Operationen (Datei suchen, Edit, Verifikation) |

Die Trennung ist belegt, nicht behauptet: der Aufruf, der die Datei nur
**findet** (`ls -la; find …`), ist kein Lesezugriff; der Aufruf, der
die Datei **schreibt** (der Edit), ist kein Lesezugriff des Originals,
sondern die geforderte Änderung.

**Angewandte Kompression:** von **9** Bash-Ergebnissen wurde **1**
komprimiert (`[mco-dense-summary:v1 …]`, 1 125 → 422 Bytes). Die
übrigen acht blieben unverändert — sie waren keine Zusammenfassungen
(Register, Verzeichnislisting, Byte-Ausdrucke).

### 3.2 Welche Information fehlte — und welche nicht

**Es fehlte keine Information, die ein Mangel der Zusammenfassung war.**
Die verdichteten 24 Zeilen waren reine Boilerplate
(`export const ROUTINE_N = N;`). Das, was die Aufgabe brauchte, stand
**vollerständig** im komprimierten Ergebnis:

```
    3 |   return (a + b) * 1;                                   ← der zu ändernde Multiplikator
    2 | export function add100(a: number, b: number): number { ← die Signatur
```

Der Agent wusste also **was** zu ändern war. Was er nicht hatte, waren
die **exakten Bytes**: sein Edit war ein Byte-Ersetzen
(`open(p,'rb')` → `d.replace(old,new)` → `open(p,'wb')`). Eine
verlustbehaftete Zusammenfassung kann keine Bytes liefern.

**Genau dafür ist das Restore-Werkzeug da.** Der Agent hat es **sechsmal**
gerufen — **nachdem** er die komprimierte Fassung bereits in der Hand
hatte. Die Reihenfolge im Protokoll ist der Beleg:

```
cat -n          → 1 342 B   (unkomprimiert)
cat -A | sed    →   445 B   (unkomprimiert)
sed -n '1,40p'  →   517 B   (KOMPRIMIERT, mit Referenz)
mco_restore_original → 48 B  (abgelehnt)   ← hier hätte das Original kommen sollen
awk             → 1 209 B   (erneuter Zugriff)
python (bytes)  →   629 B   (erneuter Zugriff)
...
```

### 3.3 Die Offline-A/B

| Arm | Nutzlast | Bytes der erneuten Zugriffe | Summe |
| --- | --- | --- | --- |
| **bypass** (Original unverändert) | 1 125 | 3 039 | 4 164 |
| **current** (heutige Verdichtung) | 422 | 3 039 | 3 461 |
| **candidate** (Verdichtung + eine Notiz) | 574 | 3 039 | 3 613 |

**Ergebnis der A/B:**

- Ein **selektiver Bypass** hätte die erneuten Zugriffe **nicht**
  verhindert. Gemessen: in einem Lauf, in dem die Nutzlast das
  **vollständige Original** war, las der Agent dasselbe Original
  **noch fünfmal**. Der Grund war nicht fehlender Inhalt, sondern der
  Bedarf an exakten Bytes.
- Eine **bessere strukturierte Darstellung** (Kandidaten-Notiz, 152
  Bytes) kostet **mehr**, als sie im Payload spart. Sie ist deshalb
  **nicht** eingeführt worden.
- Was die erneuten Zugriffe beendet, ist der **Restore**: eine
  funktionierende Wiederherstellung kostet **1 125 Bytes** einmal
  statt **3 039 Bytes** fünfmal — **1 914 Bytes** Unterschied, eine
  Differenz zweier **gezählter** Größen.

**Konsequenz:** Es wurde **kein neuer Kompressor** eingeführt. Der
Befund rechtfertigt keinen: der Kern hat gearbeitet, die Verdichtung
war korrekt, und das Werkzeug, das die Bytes liefert, war defekt — und
ist es nicht mehr.

### 3.4 Die Diagnose neben der Metrik

`scripts/real-model-pilot.mjs` weist jetzt **pro Arm** aus:

```json
"effectiveness": {
  "bashCalls": 9, "compressedResults": 1,
  "firstReads": 1, "repeatAccesses": 5,
  "restoreCalls": 6, "successfulRestores": 0,
  "compressionUsed": false,
  "compressionUnused": true,
  "note": "a diagnostic beside the end-to-end metric; it never reduces it"
}
```

`compressionUnused: true` ist die **ausdrückliche Markierung** einer
angewandten, aber **nicht genutzten** Kompression.

**Diese Diagnose verändert die End-to-End-Metrik nicht.** Sie steht
**neben** `usage`, `tokenStructure` und `agentTurns`; sie zieht nichts
ab und zählt nichts als Ersparnis. Der Lauf bleibt, was er war:

| Feld | Wert |
| --- | --- |
| Arm B Gesamt-Tokens | 52 075 |
| Arm A Gesamt-Tokens | 29 113 |
| **Differenz** | **+22 962 (+78,9 %)** |
| **Status** | **negatives End-to-End-Ergebnis, unverändert** |

Es hat **keine** nachträgliche Umklassifikation gegeben: die Messung
bleibt eine Mehrbelastung, und die Analyse erklärt sie.

---

## 4. Abnahme

| # | Abnahme | Ergebnis |
| --- | --- | --- |
| 1 | Negative Regressionstests für den Restore-Fehler | ✅ 11 Tests |
| 2 | Native OMP-Hostintegration und Restore-Lifecycle | ✅ **16/16**, `omp.exe` 18.20.2, Loopback-Mock |
| 3 | Reproduzierbare Offline-A/B-Auswertung | ✅ `scripts/tk14-effectiveness-analysis.mjs`, 19 Tests |
| 4 | `npm run guard` | ✅ deps OK · toolchain OK · CI-Matrix in Sync |
| 5 | `npm run verify` | ✅ **79 Testdateien, 1 284 Tests, 0 Fehler** |

**Kein Provideraufruf, keine weiteren E3-Aufgaben, keine GitHub
Actions, kein Push, kein Merge.**

---

## 5. Verbleibende Einschränkungen

1. **Der Live-Nachweis steht aus — auch nach dem zweiten Lauf.** Die
   Korrektur ist **offline** gegen den installierten Host und den
   überlebenden Store des Laufs bewiesen. Ein erneuter echter A/B-Lauf ist
   am 15.11.2026 **erfolgt** — unter der erweiterten E3-Freigabe, genau
   **ein** Paar — und er hat den Restore-Pfad **nicht** ausgelöst: es wurde
   **nichts** komprimiert, **keine** Referenz veröffentlicht und **kein**
   Restore ausgeführt. Die gemessene Wirkung der Korrektur auf die
   Tokenzahl ist deshalb **weiterhin unbelegt**. Beleg:
   `docs/development/e3-live-ab-run.md`, §9–§17.
2. **Das Modell ist ein Modell.** Die Kandidaten-Notiz wurde über eine
   **behaviourale Annahme** gerechnet, nicht gemessen, und ist deshalb
   als Modell ausgewiesen — und **nicht** eingeführt.
3. **Ein A/B-Paar ist keine Statistik.** Alle Zahlen stammen aus
   **einem** Lauf, **einer** Aufgabe, **einer** Datei. Sie beschreiben
   diesen Fall; sie sind keine Aussage über andere Aufgaben.
4. **Die Aufgabe selbst war ungeeignet.** Das synthetische Listing ist
   kein Träger für einen Kompressionsvergleich: der Agent musste die
   Bytes ändern, nicht den Inhalt lesen. Die Lehre bleibt, dass der
   Pilot eine Aufgabe braucht, bei der das komprimierte Ergebnis
   **ausreicht** — sonst misst er den Umweg.
5. **Die Diagnose kennt den Dateinamen nicht.** Die Zugriffsart wird
   über das Zielargument bestimmt (`add100.ts`). Eine andere Datei
   brauchte einen anderen Zielnamen; der Mechanismus ist allgemein,
   die Konfiguration nicht.
6. **Die native Abnahme braucht den installierten Host.** Ohne
   `omp.exe` läuft sie nicht; sie ist damit an eine lokale Installation
   gebunden und **nicht** Teil von `npm test`.

---

## 6. Nachtrag vom 15.11.2026 — TK-14 / R3

Die oben genannten Einschränkungen **1**, **4** und **5** sind in
**TK-14 / R3** behandelt:

- **Die Ursache** des zweiten Live-Laufs ist jetzt **belegt** und nicht
  mehr vermutet: der `tabular-config`-Kompressor lehnt ab, weil das
  Ergebnis **mit der eingebetteten 193-Byte-Restore-Referenz** nicht
  kleiner ist als das Original. Die Reproduktion ist offline und
  exakt.
- **Die Aufgabe** ist ersetzt: zwei synthetische, aber realistische
  Aufgaben — eine, deren **Information** erhalten bleiben muss, und
  eine, deren **Bytes** erhalten bleiben müssen. Beide sind gegen den
  **installierten OMP-Host** wirksam nachgewiesen.
- **Die Diagnose** kennt den Dateinamen nicht mehr: sie zählt **jedes**
  Werkzeugergebnis und **nennt den Code**, warum es nicht komprimiert
  wurde. Zusammen mit dem Gate `PILOT_COMPRESSION_UNUSED` kann ein
  künftiger Lauf die Frage „welche Form hatte die Ausgabe?" von selbst
  beantworten — ohne den Arm-Transkript zu verlieren.

**Die Live-Messung bleibt unverändert.** Sie ist weiterhin ein
negatives Ergebnis, und sie ist **nicht** aus den aggregierten
Tokenkosten ausgeschlossen worden.

Beleg: `docs/development/tk14-r3-compression-activation.md`.
