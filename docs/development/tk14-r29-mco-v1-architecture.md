# TK-14 / R29 — MCO-V1: die Architekturspezifikation

**Datum:** 19.11.2026
**Basis:** `docs/development/tk14-r28-context-mode-architecture-comparison.md` (§5, §7 M1),
Commit `bc34758c37a65121625133896c203bc5139e451c`, Arbeitskopie `/work/mco-tk12-windows`
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**.

**Belegregel.** `[QUELLE]` = im Quelltext nachgelesen (Pfad:Zeile) · `[MESS]` = im
Lauf dieses Auftrags gemessen · `[RECHNER]` = aus belegten Zahlen berechnet ·
`[INFERENZ]` = Schlussfolgerung, als solche markiert · `[UNBEKANNT]` = nicht belegbar.

---

## 1. Die sieben Schritte des Auftrags — und wo sie im Code liegen

| # | Schritt | Ort | Status |
|---|---|---|---|
| 1 | Tool-Ausgabe abfangen | `api.on('tool_result')`, `packages/mco-adapter-omp/src/tk12-omp-extension.js:708` | vorhanden, **werkzeugneutral** unter V1 |
| 2 | Vollständiges Original isoliert speichern | `core.persistOriginal(...)`, `packages/mco-core/src/core-e2e.js:166` | neu |
| 3 | Original in deterministische Chunks aufteilen | `chunkBytes(...)`, `packages/mco-core/src/selection/chunker.js:115` | neu |
| 4 | Relevante Chunks anhand der verfügbaren Intention auswählen | `selectChunks(...)`, `packages/mco-core/src/selection/selector.js:224` | neu |
| 5 | Ausgewählte Originalpassagen im Tool-Ergebnis bereitstellen | `createV1Selection(...).render(...)`, `packages/mco-core/src/selection/index.js:194` | neu |
| 6 | Stabile Referenz auf das vollständige Original | Store-Ref in der Fußzeile des Rahmens, `renderV1Footer`, `packages/mco-core/src/selection/index.js:107` | vorhanden (V0-Token), jetzt im Rahmen |
| 7 | Gezielt nach Bereich, Chunk-ID oder Zeilenbereich wiederherstellen | `resolveV1Slice(...)`, `packages/mco-core/src/selection/index.js:222` | neu |

**Kein zusätzlicher LLM-Aufruf.** Die Auswahl ist eine reine Funktion der
gespeicherten Bytes und der Absicht. `[QUELLE]` `packages/mco-core/src/selection/selector.js`
importiert **kein** Netzwerk-, kein Modell- und kein Clock-Modul.

---

## 2. Die entscheidende Vorfrage: welche Intention ist verfügbar?

Der Auftrag verlangt, dies **ausdrücklich** zu prüfen. Die Antwort wurde
**gemessen**, nicht angenommen: der gepinnte OMP 18.22.0 wurde gegen einen
Loopback-Mock gestartet und eine Sonde hat die Form der Ereignisse
protokolliert (`fixtures/tk14-r29-intent-probe.ts`,
`scripts/tk14-r29-intent-probe.mjs`).

### 2.1 Das Messergebnis

| Beobachtung | Wert | Beleg |
|---|---|---|
| `before_agent_start`-Ereignisse je Lauf | **1** | `[MESS]` `beforeAgentStartCount: 1` |
| Grund des Ereignisses | `prompt` | `[MESS]` `beforeAgentStartReasons: ["prompt"]` |
| Länge des Prompttexts | 55 Zeichen (der synthetische Auftragstext) | `[MESS]` `promptLength: 55` |
| Prompttext im Ereignis enthalten | **ja**, als Klartext | `[MESS]` `promptPrefix: "Run the bash tool once on probe-fixture.mjs and finish."` |
| Ereignis vor dem ersten `tool_result` | **ja** | `[MESS]` `promptCarriesBeforeFirstToolResult: true` |
| Schlüssel des `tool_result`-Ereignisses | `content, details, input, isError, toolCallId, toolName, type` | `[MESS]` |
| Schlüssel des `tool_result`-`input` | `command` (Werkzeugargumente) | `[MESS]` `toolInputKeys: ["command"]` |
| Länge des `command`-Werts | 22 Zeichen | `[MESS]` |
| `ctx` (Erweiterungskontext) | `agent`, `sessionManager` u. a. **über Prototyp-Getter** | `[MESS]` `ctxAgentKind: "main"`, `ctxSessionManager: "string:36"` |
| `api.zod` des Hosts | `string`, `number`, `object`, `optional()` vorhanden | `[MESS]` |

### 2.2 Was daraus folgt

1. **Der User-Prompt ist verfügbar.** Der Host liefert ihn **einmal je
   Agentenlauf** über `before_agent_start`, **vor** dem ersten `tool_result`
   desselben Laufs. `[QUELLE]` Der Host sendet das Ereignis in
   `emitBeforeAgentStart(s, a, x.systemPrompt)` unmittelbar vor dem Bau der
   Systemnachricht des Turns (omp 18.22.0, `cli-…js`, Treffer `before_agent_start`).
   Es kostet **keinen** Providerrequest und **keine** Prompt-Injektion.
2. **Die Werkzeugabsicht ist verfügbar.** `event.input` trägt die Argumente
   des Werkzeugaufrufs — im Beispiel `{ command: "…" }`.
3. **Der Prompt ist nicht im `tool_result`-Ereignis.** Wer den Hook
   `tool_result` allein betrachtet, hat die Absicht des Laufs **nicht** vor
   sich; er muss sie aus `before_agent_start` mitnehmen. Genau das tut die
   Erweiterung (`tk12-omp-extension.js:699` → `adapter.v1.capturePrompt`).
4. **Es gibt keine dritte, zuverlässigere Quelle.** Der Kontext (`ctx`)
   trägt `agent.kind` und `sessionManager`, aber **keinen** Aufgabentext.

### 2.3 Die Grenze

`[INFERENZ]` Der Prompt gilt für **den ganzen Agentenlauf**. Ein Werkzeugaufruf
aus einem früheren Lauf (z. B. ein Subagenten-Tool mit eigenem Prompt) trägt
die Absicht des **aktuellen** Laufs. Das ist eine bewusste Vereinfachung: die
Alternative — eine Absicht pro Werkzeugaufruf — gibt der Host nicht her.

---

## 3. Die konservative Auswahlstrategie

### 3.1 Zwei Signale, zwei Budgets

| Signal | Bedeutung | Negierbar? |
|---|---|---|
| **Salienz** | eine Zeile, die eine Tatsache trägt, die der Agent nicht verlieren darf | **nein** |
| **Intention** | Übereinstimmung der Absichtsterme mit dem Chunk | ja, additiv |

**Salienz** ist die Summe zweier deterministischer Regeln:

- **Diagnose.** Die Zeile trägt einen geschützten Signalmarker (Stackframe,
  Fehlermeldung, `file:line`, Diff-Hunk) **und** ist nach der gemeinsamen
  Routine-Klassifikation (`routineClassOf`) **kein** Routine-Fall. Ohne diese
  Verfeinerung wäre jede Zeile eines grünen Testlaufs salient, weil ein
  Testname „reports the syntax error" das Wort „error" enthält.
  `[QUELLE]` `packages/mco-core/src/selection/salience.js:74`
- **Numerischer Ausreißer.** In einer Tabelle ist die Zeile salient, deren
  Wert in **seiner** Spalte nicht aufträgt (Tukey's Zaun, `Q3 + 3·IQR`; bei
  `IQR = 0` jeder vom Median abweichende Wert).
  `[QUELLE]` `packages/mco-core/src/selection/salience.js:124`

**Warum die zweite Regel nötig ist.** Die Aufgabe der Tabellen-Fixture lautet
„finde jede Zeile, deren ERROR_RATE über 2 Prozent liegt". Keine lexikalische
Übereinstimmung findet diese Zeile: sie enthält weder „error rate" noch die
Zahl 2. Sie findet sich über ihren **Wert**. Die Regel liest das Dokument,
nicht die Aufgabe: sie erfindt keine Suchanfrage und nennt keine Schwelle des
Benutzers.

**Intention** ist eine IDF-gewichtete Termüberdeckung über die Chunks
**dieses** Dokuments, plus ein Bonus für ein Literal, das die Werkzeugargumente
zitieren. Sie wirkt **nur**, wenn sie **diskriminiert**: matchen mehr als die
Hälfte der Chunks, sagt die Rangfolge nichts, und es wird nichts veröffentlicht.

### 3.2 Die Budgets

| Budget | Wert | Bedeutung |
|---|---|---|
| Zielbudget | 1 024 B | die Größe, die der Auszug normalerweise kostet |
| harte Grenze | 8 192 B | die Größe, die er kosten **darf**, wenn die Salienz mehr verlangt |
| Chunk-Ziel | 256 B | die Zielgröße eines Chunks |
| Chunk-Maximum | 1 024 B | die maximale Größe eines Chunks |

**Ein Fakt, der keine Bytes schont.** Die salienten Chunks werden
**immer** veröffentlicht, auch wenn sie das Zielbudget überschreiten — bis zur
harten Grenze. Darüber hinaus (mehr als 8 KiB Salienz) wird **nichts**
geschnitten: das Original bleibt. `[QUELLE]`
`packages/mco-core/src/selection/selector.js:253`

### 3.3 Die Rückfallrichtungen — jede ist nachvollziehbar und informationssicher

| Code | Bedeutung | Wirkung |
|---|---|---|
| `MCO_V1_NO_CHUNKS` | das Dokument ist leer | Original bleibt |
| `MCO_V1_SALIENCE_OVERFLOW` | die Salienz passt nicht in die harte Grenze | Original bleibt |
| `MCO_V1_NO_SELECTION` | nichts ist salient **und** die Intention diskriminiert nicht | Original bleibt |
| `MCO_V1_NOTHING_OMITTED` | der Auszug wäre das ganze Original | Original bleibt |
| `MCO_V1_NOT_SMALLER` | der Auszug **mit** Rahmen wäre größer als das Original | Original bleibt |
| `MCO_V1_SECRET_REFUSED` | die Redaktion verweigerte den Text | Original bleibt |
| `MCO_V1_PERSIST_FAILED` | der Store hat nicht bestätigt | Original bleibt |
| `MCO_V1_DISABLED` | das Feature-Flag ist aus | Original bleibt |
| `MCO_V1_BELOW_MINIMUM_SIZE` / `MCO_V1_ABOVE_MAXIMUM_SIZE` | 1 KiB … 2 MiB | Original bleibt |

Jeder Rückfall ist eine **Entscheidung, das Original stehen zu lassen**. Kein
Rückfall verändert eine Fehlermeldung, und keiner schreibt ein Geheimnis in
den Agententext.

---

## 4. Der veröffentlichte Rahmen

```text
[mco-v1 chunks=c0,c2,c5,c7 lines=1-7,15-21,36-42,50-56 bytes=916/1994
<die gewählten Passagen, byteweise wie gespeichert>
[mco-v1 full=[mco-ref:…]]
```

| Teil | Herkunft | Bedeutung |
|---|---|---|
| Kopf | MCO-V1 | welche Chunks, welche Zeilen, wie viele Bytes von wie vielen |
| Passagen | **gespeicherte Bytes** | eine Kopie, keine Umformung |
| Fuß | MCO-V1 | die Referenz auf das vollständige Original |

Der Kopf ist **selbstbeschreibend**: ein Leser sieht immer, dass Zeilen
fehlen. Die **Rahmenbytes** (Kopf, Fuß, zwei Zeilenumbrüche) gehören MCO, nicht
dem Original — die Bytes **innerhalb** einer Passage gehören dem Original.

**Overhead.** Die Referenz ist der Token des Stores: 193 Zeichen für eine
36-stellige Session-ID und eine vierstellige Größe (`[MESS]`
`referenceLengthOf(...) = 193`). `[QUELLE]`
`packages/mco-core/src/store/ref.js` / `packages/mco-core/src/compression/contracts.js:293`

---

## 5. Die Wiederherstellung

`mco_restore_original` bekommt **optionale** Parameter. Ohne sie liefert das
Werkzeug **das ganze Original** — das Verhalten von heute, byteweise.

| Parameter | Wirkung | Grenze |
|---|---|---|
| `chunkId` | genau ein Chunk (`c0`, `c1`, …) | nur existierende Chunks |
| `startLine` / `endLine` | ein Zeilenbereich (1-basiert, inklusive) | nur innerhalb des Inhalts |
| `offset` / `limit` | ein Bytebereich | nur innerhalb des Inhalts |

**Kein Pfad wird aufgelöst.** Die Anfrage benennt einen Bereich **innerhalb**
des Inhalts, den die Referenz bereits bezeichnet; die Sitzungs- und
Autoritätsprüfung des Stores entscheidet, **ob** der Inhalt gelesen werden
darf. `[QUELLE]` `packages/mco-core/src/selection/index.js:222`

---

## 6. Die Abschaltbarkeit

| Schalter | Standard | Wirkung |
|---|---|---|
| `options.v1.enabled` | **false** | V1 ist vollständig abwesend |
| `options.v1.laboratory` | **false** | V1 läuft nur, wenn **beide** Schalter gesetzt sind |

`[QUELLE]` `packages/mco-adapter-omp/src/tk12-reference-adapter.js`:
`enabled: v1?.enabled === true && (mode === 'laboratory' || v1?.laboratory === true)`

Die Erweiterung setzt den zweiten Schalter **nur** für die Laborautorität:
`[QUELLE]` `packages/mco-adapter-omp/src/tk12-omp-extension.js`:
`const v1Enabled = options.v1?.enabled === true
  && active?.authority === TK12_RELEASE_AUTHORITY.LABORATORY;`

**Begründung.** Der Produktivpfad hängt am Freigabe-Gate, dessen
Vertrauensgrundlage nicht existiert (`RELEASE_TRUST_BASIS = null`). Ein
Prototyp darf von diesem Pfad nicht erreichbar sein — auch nicht über einen
Schalter, den ein Aufrufer setzen könnte. Die zwei Schalter trennen die
**Absicht** („ich will V1“) von der **Berechtigung** („ich bin im Labor“);
das Labor allein entscheidet über die Berechtigung, und der Adapter kann sie
nicht selbst erteilen.

**Der Schalter ändert den Werkzeugkatalog.** Ist V1 an, kennt das
Restore-Werkzeug zusätzlich die Bereichsparameter; die Beschreibungen und das
Schema werden dann größer. Das ist **Teil der Behandlung** und wird in der
A/B/C/D-Auswertung als eigene Größe ausgewiesen, nicht als Störgröße
versteckt.

---

## 7. Die Sicherheitseigenschaften

| Eigenschaft | Wie sie entsteht | Beleg |
|---|---|---|
| **Verlustfrei** | der Auszug ist eine Kopie **gespeicherter Bytes**; das Original liegt byteweise im Store | `[QUELLE]` `packages/mco-core/src/selection/chunker.js:115` |
| **Geheimnisse erreichen den Agenten nie** | die Redaktion läuft **vor** der Auswahl; `persistOriginal` redigiert ein zweites Mal (idempotent) | `[QUELLE]` `packages/mco-core/src/core-e2e.js:166` |
| **Sitzungs- und Workspace-Isolation** | unveränderte `deriveStorageId`, Authority-Tripel, Sitzungsprüfung des Stores | `[QUELLE]` `packages/mco-core/src/store/seam.js:541` |
| **Kein unberechtigter Dateizugriff** | V1 löst **keinen** Pfad auf; es kennt nur Chunks des bereits autorisierten Inhalts | `[QUELLE]` `packages/mco-core/src/selection/index.js:222` |
| **Fehlermeldungen bleiben unverändert** | `isError === true` wird nie angefasst (`tk12-reference-adapter.js:532`) | `[QUELLE]` |
| **Kleine Ergebnisse bleiben unangetastet** | unter 1 KiB: `MCO_V1_BELOW_MINIMUM_SIZE` | `[QUELLE]` |
| **Der Bypass-Pfad ist byteidentisch** | ohne das Flag ändert sich **kein** Byte; der Adapter nimmt denselben Zweig wie heute | `[MESS]` `packages/mco-adapter-omp/test/tk14-r29-mco-v1.test.mjs` |

---

## 8. Abhängigkeiten

**Keine neue Abhängigkeit.** Der Prototyp benutzt ausschließlich
Node-Builtins (`node:crypto`, `node:fs`, `node:path`) und die vorhandenen
Pakete `@mco/core` und `@mco/adapter-omp`.

| Kandidat | Entscheidung | Begründung |
|---|---|---|
| `node:sqlite` + FTS5 (context-modes Weg) | **nein** | `[QUELLE]` `tools/guards/toolchain.mjs` verbietet `node:sqlite` unter dem Node-22-Boden; B-09 hält den SQLite-Zweig nicht frei |
| ein BM25-Index | **nein** | die Auswahl liest **ein** Dokument; ein Index über eine Sitzung wäre eine zweite Wahrheit |
| Embeddings / ein Reranker | **nein** | `[QUELLE]` context-mode kommt ohne sie aus (`src/core/store/fts.ts:614-641`); die Intention ist eine Absicht, kein Dokumentvektor |
| eine Suchmaschine (BM25 über FTS5) | **nein** | der Auftrag: „V1 soll keine vollständige semantische Suchmaschine benötigen" |
| ein Netzwerkdienst | **nein** | die Auswahl ist lokal und deterministisch |

**Der Preis dieser Entscheidung** ist im Bericht benannt: die Auswahl kennt
**eine** Absicht und **ein** Dokument; sie ist keine Suche.

---

## 9. Was V1 **nicht** ist

1. **Keine Kompression.** V1 verdichtet nichts. Es speichert und wählt aus.
   Die Kompressionsschicht bleibt **abgeschaltet** (nicht entfernt) und
   messbar.
2. **Keine semantische Suche.** Es gibt keinen Index, kein BM25, keine
   Vektoren, keinen Query über mehrere Dokumente.
3. **Kein zweiter Host.** Der Pi-Adapter bleibt stehen.
4. **Kein Ersatz für das Restore-Werkzeug.** V1 liefert den relevanten
   Ausschnitt **sofort**; der Rest bleibt über die Referenz erreichbar.
5. **Kein Wirksamkeitsnachweis.** Alle Zahlen dieses Auftrags sind **Bytes**
   und **Fakten**. Eine Token- oder Kostenaussage ist ohne Provider nicht
   belegbar — und wird nicht behauptet.

---

## 10. Der Datenfluss

```mermaid
sequenceDiagram
  participant Host as OMP
  participant Ext as MCO-Erweiterung
  participant Store as Session-Store
  participant Ag as Agent

  Host->>Ext: before_agent_start (Prompt des Laufs)
  Ext->>Ext: capturePrompt(prompt)
  Host->>Ext: tool_result (beliebiges Textwerkzeug)
  Ext->>Ext: Eligibility (Textblock, kein Fehler, 1 KiB…2 MiB)
  Ext->>Store: persistOriginal(redigiert) → Ref
  Store-->>Ext: bestätigt (Bytes identisch)
  Ext->>Ext: Auswahl: Salienz (Pflicht) + Intention (additiv)
  Ext-->>Host: content = Rahmen + Passagen + Referenz
  Host->>Ag: Tool-Ergebnis (klein, relevant, verweisend)
  Ag->>Ext: mco_restore_original(ref | ref+chunkId | ref+startLine/endLine)
  Ext->>Store: Slice lesen
  Ext-->>Ag: Slice (begrenzt) — Vollzugriff über Pagination
```
