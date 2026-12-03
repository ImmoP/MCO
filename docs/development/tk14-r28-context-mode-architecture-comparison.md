# TK-14 / R28 — Architekturvergleich: MCO vs. context-mode, und das Minimaldesign MCO-V1

**Datum:** 19.11.2026
**Basis-Commit:** `bc34758c37a65121625133896c203bc5139e451c`
**Arbeitskopie:** `/work/mco-tk12-windows`, Branch `feat/tk13-pi-adapter`
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**.

**Grenzen dieses Auftrags:** Nur Analyse und Dokumentation. Keine
Produktcodeänderung, keine Installation von context-mode in die qualifizierte
OMP-Umgebung, kein Providerrequest, kein Live-Test, kein Push/Merge/Release,
keine Veränderung historischer Artefakte.

**Belegregel.** Jede Aussage trägt eine Marke:
`[QUELLE]` = im Quelltext nachgelesen (Pfad:Zeile) ·
`[DOK]` = in einem Repo-Dokument nachgelesen ·
`[RECHNER]` = aus belegten Zahlen berechnet ·
`[INFERENZ]` = Schlussfolgerung, ausdrücklich als solche markiert ·
`[UNBEKANNT]` = aus den verfügbaren Quellen **nicht** belegbar.

---

## 1. Das Ergebnis in einem Satz

**Context Mode ist unter OMP technisch gleichwertig testbar, löst aber
genau das Problem nicht, das MCO blockiert:** es senkt die *Bytes*, die das
Modell bei großen Ausgaben liest (im eigenen Benchmark −84 % Tool-Result-Bytes),
erhöht aber die *Session-Tokens* im Median (im eigenen Benchmark **+8,0 %**
bei großen Aufgaben, **+5,6 %** bei kleinen), weil ein fester Schema-Overhead
von neun Werkzeugen (~1 200 Token pro Request) und der von den eigenen
Autoren benannte „extra turn on `ctx_*` calls"-Effekt die Byte-Ersparnis
überkompensieren; **das übernehmbare Konzept ist deshalb nicht der
Kompressionsmechanismus, sondern die Sofortbereitstellung des relevanten
Ausschnitts im selben Tool-Ergebnis** — und genau dieses Konzept fehlt MCO
heute, weil MCO strukturell komprimiert statt inhaltlich auszuwählen.

---

## 2. Das eine Bild

```mermaid
flowchart LR
  subgraph CM["context-mode (OMP-Pfad, ADR-0026)"]
    A1["tool_result > 4096 B"] --> A2["ganzer Text chunken + in SQLite/FTS5 schreiben"]
    A2 --> A3["lokales BM25-Ranking<br/>(Intent + letzter User-Prompt)"]
    A3 --> A4["Agent sieht: ausgewählte Chunks (~96 B)<br/>+ Handle + ctx_search-Zeiger"]
  end
  subgraph MCO["MCO heute"]
    B1["tool_result: nur bash, 1 KiB–2 MiB"] --> B2["Dispatcher: Strategie nach Konfidenz"]
    B2 --> B3["Original (redigiert) in Datei-Store legen"]
    B3 --> B4["Agent sieht: strukturell verdichteter Text<br/>+ 145-Zeichen-Ref-Token"]
    B4 --> B5["mco_restore_original<br/>liefert das GANZE Original"]
  end
  MCO -.->|"fehlender Baustein"| CM
```

**Der fehlende Baustein in MCO ist der mittlere Kasten:** die Auswahl *was
relevant ist* — nicht die Verdichtung *wie man kompakter schreibt*.

---

## 3. Phase A — Das Referenzprojekt

### 3.1 Quellenlage

| Größe | Wert | Beleg |
|---|---|---|
| Repository | `https://github.com/mksglu/context-mode` | Auftrag |
| Commit | **`c78022e3e6374f982f3959c8014b49bb1add02f1`** | `git log -1` im Klon |
| Commit-Datum | 2026-11-19T03:26:38Z | `git log -1` |
| Paketversion | `2.2.1` | `package.json:3` |
| Lizenz | Elastic-2.0 | `package.json:6` |
| Quelltextumfang | 139 Dateien unter `src/` | `git ls-files src` |
| Unterstützte Hosts | 11 | `src/core/contracts/agents.ts:2` |
| Node-Anforderung (npm-Paket) | `>=24.15.0` | `package.json:59-61` |

Der Klon lag **außerhalb** des Repositorys (`C:/tmp-mco/context-mode`) und
wurde **nicht** verändert. Es wurde nichts installiert, kein Skript des
Projekts ausgeführt, kein Provider kontaktiert.

### 3.2 Die Aufgabenannahme `src/adapters/omp/plugin.ts` ist falsch — und der Quelltext verbietet sie

`[QUELLE]` `src/adapters/` enthält **kein** `omp`-Verzeichnis. Die Dateien
sind: `claude-code.ts`, `codex.ts`, `copilot-cli.ts`, `gemini.ts`, `kiro.ts`,
`opencode.ts`, `pi.ts`, `qwen.ts`, `table.ts`, `vscode.ts`, `zcode.ts`.

`[QUELLE]` Mehr noch: das Projekt **sperrt** den Pfad aktiv.
`build/check-removed.mjs:70` führt `{ kind: "dir", path: "src/adapters/omp/" }`
in `REMOVED_PATHS`; `build/check-removed.mjs:57` sperrt `configs/omp/`.
`[DOK]` ADR-0026 §6, Kontext Punkt 6: *„v1 had an MCP-only OMP adapter with
no hooks (v1.0.169 `src/adapters/omp/index.ts:4-19`) … v2 removed it; `build/check-removed.mjs:57,70` guards
`configs/omp/` and `src/adapters/omp/`."*

**Wo OMP stattdessen lebt:**

| Rolle | Ort | Beleg |
|---|---|---|
| Agent-Id (11. von 11) | `src/core/contracts/agents.ts:2` | `[QUELLE]` |
| Adapter-**Zeile** (kein eigener Adapter) | `src/adapters/table.ts:116-136` | `[QUELLE]` |
| Decode-Shim | `src/adapters/pi.ts:45-48` (`decodeOmp`) | `[QUELLE]` |
| Einstiegspunkt (5 Zeilen) | `plugins/claude-code/omp/index.js:1-4` | `[QUELLE]` |
| In-Prozess-Erweiterung | `src/entries/pi.ts:141-298` (`hostExtension(pi, "omp")`) | `[QUELLE]` |
| Manifest-Schlüssel | `build/manifests.ts:257` → `omp: { extensions: ["./omp/index.js"] }` | `[QUELLE]` |
| Installationsweg | `omp plugin install context-mode` | `[QUELLE]` `src/setup/registry.ts:250` |
| Adapter-Design-Begründung | `src/adapters/table.ts:116-117` | `[QUELLE]` |

`[QUELLE]` `src/adapters/table.ts:116-117`: *„ADR-0026 (D-OMP-ROW-1): OMP runs
the Pi extension API in-process, so the row reuses the Pi decode, encode and
permission check; tool names stay bare. Only the entry path and the skills
folder are its own."*

`[QUELLE]` Der OMP-Eintieg ist wörtlich:

```js
// plugins/claude-code/omp/index.js
import { hostExtension } from "../pi/index.js";
export default function ompExtension(pi) {
  hostExtension(pi, "omp");
}
```

**Bewertung für MCO:** Die Aufgabenannahme war nicht nur ungenau, sie
beschreibt einen Zustand, den das Projekt **absichtlich abgeschafft** hat.
Ein Architekturvergleich, der auf `src/adapters/omp/plugin.ts` zeigt, vergleicht
die falschen Dateien.

### 3.3 Was unter OMP nachweislich aktiv ist

Der OMP-Pfad ist **kein** Adapter, sondern eine **In-Prozess-Erweiterung**, die
OMP als Plugin aus seinem eigenen Store lädt. Verwendete Events
`[QUELLE]` `src/entries/pi.ts`:

| Event | Was context-mode damit tut | Beleg |
|---|---|---|
| `tool_result` | **ersetzt den Tool-Result-Inhalt** durch Chunks + Handle + Zeiger | `src/entries/pi.ts:269-280` |
| `tool_call` | kann den Aufruf blockieren (`{block, reason}`) | `src/entries/pi.ts:260-264` |
| `before_agent_start` | hängt den eigenen Payload an den System-Prompt an (Array-Form ab OMP ≥ 14.7.0) | `src/entries/pi.ts:222-249`, ADR-0026 Entscheidung 2 |
| `input` | schreibt die Prompt-Zeile ins Journal | `src/entries/pi.ts:252-257` |
| `session_compact` | setzt das Compaction-Flag | `src/entries/pi.ts:283-287` |
| `agent_end` | beendet den offenen Turn | `src/entries/pi.ts:290-293` |
| `pi.registerTool` | registriert **9** `ctx_*`-Werkzeuge mit `loadMode: "essential"` | `src/entries/pi.ts:200-219`, `:296-298` |

**Das Ersetzen des Tool-Ergebnisses ist der Kern und er ist belegt:**

`[QUELLE]` `src/entries/pi.ts:269-280`:

```ts
pi.on("tool_result", async (event, ctx) => {
  ...
  const out = await hook({ type: "tool_result", ... }, turn);
  if (out.stdout === "") return undefined;
  const patch: PiResultPatch = { content: [{ type: "text", text: out.stdout }] };
  ...
  return patch;
});
```

`[QUELLE]` OMP ist in der Menge der Hosts, die überhaupt ersetzen dürfen:
`src/adapters/table.ts:135` — `REPLACE_ROWS = ["claude-code","gemini","copilot-cli","pi","opencode","omp"]`
(Kommentar: *„omp: the Pi tool_result rewrite (ADR-0026)"*).

**Diese Mechanik ist strukturell identisch zu MCO.** MCO hängt an
`api.on('tool_result')` (`packages/mco-adapter-omp/src/tk12-omp-extension.js:655-663`),
context-mode an `pi.on("tool_result")` (`src/entries/pi.ts:269`). Beide
ersetzen `content` des Tool-Ergebnisses. **Der Integrationspunkt ist nicht
der Unterschied.**

### 3.4 Was nur unter Claude Code oder anderen Hosts läuft

| Funktion | OMP | Beleg |
|---|---|---|
| MCP-Server-Eintrag | **nein** — OMP braucht keinen MCP-Eintrag, die Werkzeuge kommen aus dem Plugin | `[QUELLE]` `src/core/ops/host-write.ts:36` (`case "omp": return null`), `src/core/contracts/constants.ts:779` (`omp: null`) |
| Hook-Datei | **nein** — In-Prozess, keine Datei | `[QUELLE]` `src/core/contracts/constants.ts:779` |
| `input`-Event (Prompt-Journal) | **nur im RPC- und TUI-Modus**, nie im Print-Modus | `[DOK]` `docs/install/omp.md`, „Known limits"; `[DOK]` ADR-0026 §13 |
| Recall nach Compaction (Zeilen-Injektion) | **nein** für omp und opencode | `[QUELLE]` `src/adapters/table.ts:154` |
| Sandbox-Shell | **ja**, aber unter Windows **Git Bash** aus der Git-Installation | `[QUELLE]` `src/core/sandbox/runtimes.ts:118-139` (`NO_GIT_BASH`) |
| `ctx_upgrade` schreibt nichts unter `~/.pi` | omp-Pfad | `[DOK]` ADR-0026 Entscheidung 8 |
| Skills (`/skill:ctx-doctor`) | ja, aus `<pluginRoot>/skills/*/SKILL.md` | `[DOK]` ADR-0026 Entscheidung 9 |

**Konsequenz für den Testaufbau (Phase D):** Der R27-Harness startet OMP im
**Print-Modus** (`scripts/real-model-pilot.mjs:386` — `'-p'`). Im Print-Modus
fehlt das `input`-Event, also fehlt context-mode die Prompt-Zeile im Journal
— und damit der zweite Teil seiner Ranking-Query (`intent + letzter
User-Prompt`). **Die drei Testarme müssen im selben Modus laufen**, sonst
ist Arm B strukturell benachteiligt. Empfehlung: RPC-Modus für alle drei
Arme, oder den Print-Modus für alle drei und die daraus folgende
Asymmetrie explizit im Protokoll festhalten.

### 3.5 Kompatibilität mit unserer qualifizierten OMP-Version 18.22.0

| Prüfpunkt | Befund | Beleg |
|---|---|---|
| Unterstützter OMP-Boden | `14.7.0` | `[QUELLE]` `src/core/contracts/constants.ts:903` (`OMP_MIN_VERSION = "14.7.0"`) |
| Vom Projekt verifiziert | **18.20.0** (macOS arm64, temporäres HOME) | `[DOK]` `docs/install/omp.md`, Tabelle „Verified" |
| Von context-mode an OMP-Verhalten angepasst | ja — Fix für „read with a line range in the path" verweist explizit auf **OMP 18.21.0** | `[DOK]` Commit `bd9f76ed` (`D-1392-OMP-RANGE-1`), `src/core/hooks/dispatch.ts:598-603` |
| Unsere qualifizierte Runtime | `.runtime/omp/18.22.0/omp.exe`, **SHA-256 `3987213b…d87569d7`** — heute erneut geprüft, **identisch** | `[QUELLE]` lokale Messung; `[DOK]` `docs/development/tk14-r17-omp-18220-qualification.md:8,40` |
| Global installierter Host | **19.0.0** — auto-aktualisiert, **nicht** der qualifizierte Host | `[QUELLE]` `omp.exe --version` |
| Node im Host | v24.18.0 (Qualifikationslinie des R17) | `[DOK]` R17 §2 |
| `node:sqlite` im context-mode-Pfad | ab Node ≥ 22.5 vorhanden; context-mode fordert ≥ 24.15.0, degradiert stillschweigend darunter | `[QUELLE]` `src/entries/server.ts:63-70`, `src/core/contracts/constants.ts:203` |

**Bewertung.** `[INFERENZ]` Die OMP 18.22.0 liegt **über** dem tested floor
(14.7.0) und **oberhalb** der von context-mode verifizierten Version
(18.20.0), in einem Bereich, für den das Projekt bereits eine
versionsspezifische Anpassung trägt (18.21.0-Verhalten). Ein Vergleichsarm B
ist damit **technisch herstellbar**. Nicht belegt ist:
`[UNBEKANNT]` ob context-mode 2.2.1 auf **18.22.0** fehlerfrei läuft — das
Projekt hat 18.22.0 nie gefahren, und wir haben es (Auftragsgrenze) nicht
gefahren. Der Nachweis muss **im Laborarm** erbracht werden, bevor Variant B
als Vergleichsbedingung gewertet wird.

**Zusätzlich zu beachten:** Die context-mode-Installation schreibt in
`~/.omp/plugins` (`omp-plugins.lock.json`, `package.json`) — also in den
**globalen** OMP-Zustand. Das ist der Grund, warum die Laborbedingung ein
**eigenes HOME je Arm** verlangt (§6).

### 3.6 Die Mechanik von context-mode in Zahlen

Alle Werte `[QUELLE]` `src/core/contracts/constants.ts`, sofern nicht anders
vermerkt.

| Konstante | Wert | Bedeutung |
|---|---|---|
| `REPLACE_TRIGGER_BYTES_DEFAULT` | **4096** | ab dieser Tool-Result-Größe wird ersetzt (env `CTX_REPLACE_TRIGGER_BYTES`) |
| `REPLACE_RETURN_BYTES` | **96** | Budget für die ausgewählten Chunks **im Tool-Ergebnis** |
| `REPLACE_CHUNK_BYTES` | **48** | Chunkgröße auf diesem Pfad |
| `OUTPUT_CAP` | 16 384 | Antwort-Obergrenze aller Werkzeuge |
| `SYNC_INDEX_MAX_BYTES` | 65 536 | oberhalb: Indexierung läuft detached |
| `MAX_CHUNK_BYTES` | 4096 | Standard-Chunkgröße |
| `SNIPPET_MAX_BYTES` | 800 | Treffer-Auszug in `ctx_search` |
| `RECALL_MIN_SCORE` | **5** | BM25-Floor für Recall (Konstantenkommentar: die gefragte Zeile scort 6,49–10,58, fremde Prompts maximal 4,08) |
| `POINTER_MIN` | 640 | Zeilenlänge, ab der eine Zeile zum Zeiger wird |

**Was der Agent tatsächlich sieht** — `[QUELLE]` `src/core/hooks/dispatch.ts:564-577`:
ausgewählte Chunks + eine Handle-Zeile. Die Handle-Zeile nennt den **exakten
Aufruf**, der den Rest erreicht (`src/core/contracts/constants.ts:58-63`):

```ts
return prefix + "ctx_search({queries:[" + ... + "], source:" + JSON.stringify(handle) + "}) searches the whole output (" + bytes + " B).";
```

Es ist **kein** Head+Tail. Es ist: **relevante Chunks + Zeiger auf den Rest**.

**Die Retrieval-Mechanik ist deterministisch und lokal — kein LLM-Aufruf.**
`[QUELLE]` Ein grep über `src/` nach `fetch(`, `https://`, `api.anthropic`,
`openai`, `axios` findet ausschließlich: den URL-Abruf für `ctx_index`, das
npm-Dist-Tag-Lesen im Doctor und Stringkonstanten. **Keine
Modellinferenz, kein Embedding, kein Reranker.**

`[QUELLE]` Die Bewertungsfunktion ist BM25 über FTS5 mit dem Store-eigenen
Tokenizer (`src/core/store/fts.ts:614-641`):

```ts
export function rankTexts(texts: string[], q: string, mode: "all" | "any" = "all"): number[] {
  ...
  const mem = new sqlite.DatabaseSync(":memory:");
  mem.exec(RANK_DDL);   // CREATE VIRTUAL TABLE r USING fts5(body, <porter unicode61>, content='')
  ...
  for (const r of mem.prepare(RANK_QUERY).all(match)) { scores[Number(r.id) - 1] = -r.bm; }
```

`[QUELLE]` Die Query ist **Intent + letzter User-Prompt**
(`src/core/hooks/dispatch.ts:530`, `:555-556`):

```ts
const intent = [tool.input.description, tool.input.command, tool.input.file_path, tool.input.pattern, tool.input.url, tool.name]
  .map(str).find((v) => v.trim() !== "") ?? tool.canonicalName;
...
const prompt = await lastPrompt(project, ev.sessionId);
const rankQuery = prompt.trim() === "" ? undefined : intent + " " + prompt;
```

`[QUELLE]` Die Auswahl arbeitet ausschließlich mit **ganzen Chunks** im
Byte-Budget, Gleichstand → neuerer Chunk zuerst, danach wird in
Lesereihenfolge zurückgegeben (`src/core/index/select.ts:37`).

### 3.7 Fail-safe-Verhalten von context-mode

`[QUELLE]` `src/core/hooks/dispatch.ts:4-6`: *„One path per event. Every
failure fails open: allow, one stderr line. Never block the host."*

Das ist **fail-open auf Host-Ebene** — aber **fail-closed auf Werkzeugebene**:

`[QUELLE]` `src/core/hooks/fallback.ts:177` — bei internem Fehler:
eigene `ctx_*`-Werkzeuge und nicht flutende Werkzeuge **erlaubt**; Shell,
große Reads, Grep und Fetch **verweigert** mit einer Umleitungszeile, die den
`ctx_*`-Ersatz nennt (`src/core/contracts/constants.ts:319-324`). Der Fehler
geht nach `<data root>/hook-errors.log`, „never only to stderr".

`[QUELLE]` Ein Fehler **innerhalb** des Replace-Pfades verwirft nichts: der
Write wird bei `SQLITE_BUSY` in eine Spool-Datei gelegt und vom nächsten
Hook-Write angewendet (`src/core/hooks/spool.ts:113-133`); der Kommentar sagt:
*„No journal row and no indexed output is dropped."*

### 3.8 Token- und Kostenmessung in context-mode

`[QUELLE]` Ein grep über `src/` nach `input_tokens|output_tokens|cache_creation|
cache_read|total_cost|usd|inputTokens|outputTokens|prompt_tokens` ergibt
**null Treffer**. Es gibt **keinen Tokenzähler und keine
Provider-Usage-Erfassung** im Plugin.

Das, was context-mode zählt, sind **Bytes**: `sandbox_bytes` (erzeugt) gegen
`returned_bytes` (an den Chat gesendet) in der `events`-Tabelle
(`src/core/store/schema.ts:51-52`). Tokenzahlen sind eine **Schätzung
bytes/4** (`src/core/contracts/constants.ts:465` — `STATS_BYTES_PER_TOKEN = 4`;
`src/core/tools/stats.ts:335-341` — *„Tokens are bytes / STATS_BYTES_PER_TOKEN,
so the line says 'about'"*).

`[QUELLE]` Die `cost`-Zeilen im Journal entstehen **ausschließlich** aus
OpenCodes `step-finish`-Usage-Event (`src/core/hooks/dispatch.ts:753-763`);
der Adapter dekodiert daraus **kein einziges Tokenfeld**
(`src/adapters/opencode.ts:44-49`).

**Für OMP heißt das:** context-mode kann unter OMP **keine** Provider-Usage
sehen. Jede Tokenzahl in seinem Benchmark stammt aus dem **Host**
(Claude Code `stream-json`), nicht aus dem Plugin — `[DOK]`
`bench/RESULTS.md:169`: *„Tokens come from the stream-json `result` usage."*

### 3.9 Die eigene Messlage von context-mode — und ihre Widersprüche

`[DOK]` `bench/RESULTS.md` (Zusammenfassung 2026-10-21, v2-Design `980272a5`;
Agent Claude Code 2.1.303, Modell `claude-sonnet-5-5`, effort low,
`--max-budget-usd 0.25` je Session).

| Maß | off | v1 | v2 | Quelle |
|---|---|---|---|---|
| Große Aufgaben: **mittlere Session-Tokens** | 55 897 | 65 599 | **60 389,5** | `[QUELLE]` `bench/live/results/ab-final2.json`, `.groups.large` |
| Große Aufgaben: **mittlere Tool-Result-Bytes** | 4 694,5 | 2 436,5 | **734,5** | ebenda |
| Große Aufgaben: **Kosten** (Listenpreis, provider-gemeldet) | $0,6065 | $0,7535 | **$0,3913** | ebenda |
| Kleine Aufgaben: mittlere Session-Tokens | 36 184 | 42 493 | **38 210** | ebenda, `.groups.small` |
| Kleine Aufgaben: Kosten | $0,3298 | $0,5370 | $0,3594 | ebenda |

`[RECHNER]` Daraus folgt:
- **Tool-Result-Bytes: −84,4 %** (4 694,5 → 734,5) — die Byte-Ersparnis ist real.
- **Kosten: −35,5 %** ($0,6065 → $0,3913).
- **Session-Tokens: +8,04 %** (55 897 → 60 389,5) bzw. **+5,60 %**
  (36 184 → 38 210) — **MCO-V1 muss diese Größenordnung als Rivalen-Maßstab
  schlagen, nicht die Byte-Zahl.**

**Ein Widerspruch muss hier ausdrücklich benannt werden.** Die
`RESULTS.md`-Summenzeile behauptet für die großen Aufgaben
*„v2 −19,6 % vs off, −2,7 % vs v1"* (`bench/RESULTS.md:11`), während die in
derselben Zeile stehenden Mediane (+8,04 % bzw. −7,94 %) das Gegenteil
ergeben. Die JSON-Datei trägt `savingPct.v2VsOff = -19.6` und
`savingPct.v2VsV1 = -2.7` — diese Werte lassen sich aus den
committed Medians **nicht** nachrechnen. `[DOK]` Das Projekt selbst räumt das
ein: `bench/RESULTS.md:172-173` — *„Routing raw rows are not in the repo, so
those tables cannot be recomputed from committed files."*

**Die Klartext-Lesart desselben Dokuments ist eindeutig** und deckt sich mit
der Arithmetik — `bench/RESULTS.md:16`:

> *„v2 does not yet cut session tokens. On small tasks it costs a fixed 5.7 %
> more than no plugin (about 2,000 tokens of tool schemas and hooks; v1 costs
> about 6,300). On large tasks big-tests saves 28 % tokens, but multi-1 (+29 %)
> and big-json (+74 %) use more, because the model spends extra turns on
> `ctx_*` calls. These two are not tuned yet."*

`[DOK]` Die Ursache des festen Overheads ist namentlich benannt
(`bench/RESULTS.md:154`): *„v2 adds about 1200 tokens to the prefix. The cause
is the 9 context-mode tools (36 vs 27 tools in init)."*

`[DOK]` Zwei weitere Belege derselben Richtung:
- `bench/evidence/gateway/ab.json` (Opus 5.5, 186 Sessions, $14,83 Listenpreis):
  v1 **+34,6 %**, v2 **+2,2 %** Kosten gegenüber „plain"; v2 in 23 von 48 Paaren
  günstiger; je Aufgabe „less" **nur** bei grep, sonst „same"
  (`bench/evidence/gateway/README.md:22-30`).
- `bench/evidence/try-it/ab.json` (168 Sessions, $26,98): v1 +33,1 %, v2
  **+15,5 %** gegenüber plain.
- `[DOK]` `bench/evidence/try-it/ab.json:172-200` markiert mehrere
  README-Zahlen als **DIFFERS** (62 KB → 32,7 KB; 94 % gespart → −33,2 %).

**Und der positive Byte-Nachweis, auf den sich das Projekt beruft** —
`bench/evidence/hooks-saving/README.md:3`: bei einem `cat` auf ein ~200-KB-Log
schneidet der v2-Hook **99,7 % bis 99,9 %** der Bytes, die das Modell sieht,
auf **allen 10 Agenten**. `[DOK]` Aber: **eine OMP-Zeile fehlt in dieser
Tabelle** (`:20-31`, 10 Agenten ohne omp), und `[DOK]` die Methode ist
ausdrücklich synthetisch: *„No live model session ran. The bytes are what the
docs say the host passes to the model, not bytes read from a real transcript."*

`[DOK]` Der **Live**-Nachweis der Sofortbereitstellung existiert:
`bench/RESULTS.md:9` — 8 893 / 19 998 / 28 003 / 60 090 Bytes Rohausgabe →
das Modell sah **152 / 187 / 182 / 190 Zeichen**, Antwort in **16 von 16**
Fällen korrekt. `[DOK]` `bench/evidence/data/replace-live-proof.json:10-20`
bestätigt 8 893 B → 152 Zeichen, 19 998 B → 187, 60 090 B → 190, 2/2 korrekt.
`[DOK]` `bench/RESULTS.md:188-200` dokumentiert außerdem den **Reparaturverlauf**:
zuerst sah das Modell bei 8 893/19 998/28 003 B die *volle* Ausgabe
(*„the main-agent replace did NOT reach the model at these sizes"*), erst nach
dem Fix.

---

## 4. Phase B — Komponentenvergleich

**Legende:** `✔ vorhanden` · `≠ anders` · `▲ ineffizient` · `○ für V1 entbehrlich` ·
`★ übernehmbares Konzept`

| # | Komponente | MCO | context-mode | Bewertung |
|---|---|---|---|---|
| **1** | **Integration in OMP** | OMP-Erweiterung, In-Prozess: `api.on('tool_result')` + `api.registerTool('mco_restore_original')` + `api.on('session_start'/'session_shutdown')`. **Eine** Werkzeugregistrierung. Kein System-Prompt-Eingriff. `[QUELLE]` `packages/mco-adapter-omp/src/tk12-omp-extension.js:424,463,655,665` | OMP-Plugin, In-Prozess, über den OMP-Plugin-Store; **9** Werkzeuge mit `loadMode:"essential"`; **ein** System-Prompt-Payload je Turn; keine MCP-Einträge. `[QUELLE]` `src/entries/pi.ts:200-249,297`; `src/adapters/table.ts:116-136` | `≠` — **gleicher Integrationspunkt** (`tool_result`-Ersetzung), sehr unterschiedlicher Overhead. MCO: 1 Werkzeug, 0 Prompt-Bytes. context-mode: 9 Werkzeuge, ≈ +1 200 Token Prefix je Request `[DOK] bench/RESULTS.md:154`, ≈ +8 177 B Werkzeugarray `[DOK] ADR-0026:78` |
| **2** | **Abfangen großer Tool-Ausgaben** | Nur `bash`, nur 1 KiB–2 MiB, nur bei erkannter Form. `[QUELLE]` `packages/mco-adapter-omp/src/tk12-reference-adapter.js:487,525,529` | Jedes Tool-Ergebnis > 4096 B; ausgenommen begrenzte/bereichsweise Reads, eigene Dateien, Skills, MCP-Ergebnisse mit Nicht-Textblock. `[QUELLE]` `src/core/hooks/dispatch.ts:498-506` | `✔/≠` — MCO ist **viel enger**, context-mode **viel breiter**. Für V1: die Breite ist der wirksamere Hebel, aber sie vergrößert die Wirkfläche |
| **3** | **Entscheidung über die Kompression** | **Deterministisch, lokal**: Dispatcher wählt eine von **6** Strategien nach Konfidenz ≥ 0,5; der OMP-Pfad registriert davon nur **Set A** (`json-array`, `diff`, `log`); keine Strategie → `MCO_COMPRESS_UNCLASSIFIED` → Original bleibt. `[QUELLE]` `packages/mco-core/src/compression/dispatcher.js:40`, `packages/mco-adapter-omp/src/tk12-reference-adapter.js:333`, `packages/mco-core/src/compression/strategies/index.js:63-68` | **Deterministisch, lokal**: reine Größenregel (4096 B). Die *Inhalts*auswahl passiert danach über BM25. Kein LLM, kein Dispatcher. `[QUELLE]` `src/core/contracts/constants.ts:33`, `src/core/store/fts.ts:614-641` | `≠` — context-mode hat **keine** Form-Erkennung; MCO hat **keine** Inhaltsauswahl. `★` **Die Größenregel ist die richtige V1-Entscheidung**: sie ist trivial, vorhersehbar und braucht keine Strategien |
| **4** | **Speicherung und Wiederherstellung** | Datei-Backend im OMP-Produktpfad (`preference:'files'`); SQLite-Zweig existiert, ist aber nicht freigegeben (B-09). **[QUELLE]** `packages/mco-adapter-omp/src/tk12-omp-extension.js:380`; `[DOK]` `docs/development/tk14-r22-release-blockers.md:25`. **Kein Index, keine Chunk-Suche.** Restore nur über die Referenz-ID, liefert das **ganze Original**. `[QUELLE]` `packages/mco-adapter-omp/src/tk12-reference-adapter.js:649-659` | SQLite `node:sqlite` mit **vier** FTS5-Tabellen (`chunks` mit Porter-Tokening, `chunks_tri` Trigram, `chunks_vocab`, `line_units`), WAL, `BEGIN IMMEDIATE`, Busy-Timeout, Spool bei `SQLITE_BUSY`, DB pro Projekt, Retention 30 Tage / 500 MB. `[QUELLE]` `src/core/store/schema.ts:28-141`, `src/core/store/db.ts:196`, `src/core/hooks/spool.ts:113-133` | `≠` — MCO hat **Speicher ohne Index**. Das ist der Kernunterschied. `★` **Der Index ist der übernehmbare Baustein**; die konkrete Technik (FTS5) steht in MCO unter dem Node-22-Boden-Guard (`tools/guards/toolchain.mjs`) und der E5-Entscheidung → siehe §5.3 |
| **5** | **Retrieval** | **Nicht vorhanden.** Kein FTS, kein BM25, kein Embedding, kein LLM-Routing; kein Listen-/Such-Interface für den Agenten. Der Agent kann nur eine bereits besessene Referenz auflösen. `[QUELLE]` grep über `packages/` nach `embedding\|FTS\|fts5\|vector\|bm25\|lexical` → keine Treffer | BM25 über FTS5, Query = **Intent + letzter User-Prompt**, Modus `any`; Auswahl ganzer Chunks im Byte-Budget; `scope` session/worktree/project; Snippet-Cap 800 B; Recall-Floor 5. `[QUELLE]` `src/core/store/fts.ts:614-641`, `src/core/hooks/dispatch.ts:530,555-556`, `src/core/index/select.ts:37` | `○` in MCO → **`★` höchste Übernahmepriorität.** Das ist genau der Baustein, der MCOs „Agent muss extra nachfragen" beseitigt |
| **6** | **Informationsverlust und Fallback** | **Verlustfrei konstruktiv:** Original wird vor der Verdichtung persistiert und nach dem Schreiben noch einmal gelesen und byteweise verglichen; nur Klasse `R` wird veröffentlicht; `compress()` wirft nie und liefert immer entweder das Original oder eine verifizierte Form. `[QUELLE]` `packages/mco-core/src/compression/orchestration.js:8-14,641-681`; `packages/mco-adapter-omp/src/tk12-reference-adapter.js:583-590` | **Verlustfrei per Regel:** „a reply may be bounded only when the full content is stored first (indexed) and the reply tells the agent how to get the rest" — mit maschinell geprüfter Registry (jede `capBytes`-Stelle hat eine Zeile). `[QUELLE]` `docs/architecture/NO-LOSSY-CUT.md` (Tabelle + `tests/repo/no-truncate.test.mjs`). Fallback fail-open auf Host-Ebene, fail-closed auf Werkzeugebene (Umleitung), Spool verliert nichts. | `✔` in MCO — **MCO ist hier stärker**: die Nicht-Verfügbarkeit des Originals ist ein *Fehler mit Code* (L1–L4), bei context-mode eine *Regel im Quelltext*. Beides ist haltbar; MCOs Form ist maschinenprüfbarer |
| **7** | **Kontext- und Token-Overhead** | **1** Werkzeug (`mco_restore_original`, ein String-Parameter), **kein** System-Prompt-Eingriff. Overhead: das Ref-Token im Agententext — **mindestens 145 Zeichen** (`[mco-ref:` + 64 Hex + `:` + Typ + `:` + Größe + `:` + Session-ID + `:` + 64 Hex + `]`). `[QUELLE]` `packages/mco-core/src/compression/contracts.js:283,293` | **9** Werkzeuge (Schemas aus `src/prompt/tools/*.md`), **1** System-Prompt-Block je Turn, ≈ +1 200 Token Prefix, ≈ +8 177 B Werkzeugarray. `[DOK]` `bench/RESULTS.md:154`; `[DOK]` ADR-0026:78 | `✔` MCO ist hier **klar besser**. `★` **Die Lehre für V1:** ein Kontextoptimierer kostet *pro Request* einen festen Betrag. MCO-V1 muss diesen Betrag explizit messen und in der A/B/C-Auswertung als eigene Größe führen |
| **8** | **Fehlerbehandlung** | Jeder Fehler im `tool_result`-Handler → `return undefined` → das Host-Ergebnis bleibt **byte-identisch**. `[QUELLE]` `packages/mco-adapter-omp/src/tk12-reference-adapter.js:616-618`; `[DOK]` Vertrag C8 | Hook wirft nie; Host-Ebene fail-open; Werkzeugebene fail-closed mit Umleitungszeile; Fehler in `hook-errors.log`; Schreibfehler werden gespoolt, nicht verworfen. `[QUELLE]` `src/core/hooks/dispatch.ts:4-6`, `src/core/hooks/fallback.ts:177`, `src/core/hooks/spool.ts:113-133` | `≠` — **beide** sind fail-safe, aber mit **verschiedener Richtung**: MCO = *unsichtbar* (Agent sieht das Original, Token-Kosten bleiben); context-mode = *sichtbar* (Agent wird umgeleitet, Token-Kosten bleiben kontrolliert). Für MCO-V1 ist ein **Zwischenweg** richtig: fail-open **für die ursprüngliche Ausgabe**, aber **mit** einem Marker, dass die Optimierung ausgefallen ist — damit der Test die Ausfälle zählen kann, ohne den Agenten zu bestrafen |
| **9** | **Native Plattformunterstützung** | Datei-Backend, plattformneutrale Pfadregeln, **kein** WSL/Docker/VM nötig; Windows/Linux/macOS-Pfadbehandlung vorhanden. `[QUELLE]` `packages/mco-core/src/platform-home.js`, `packages/mco-core/src/store-backends.js:309-327` | Windows nativ, **kein** WSL/Docker/VM; CI-Job auf `windows-latest`. **Aber:** die Shell-Sandbox läuft unter Windows in **Git Bash** (`NO_GIT_BASH`), und `node:sqlite` ist Pflicht (Node ≥ 24.15.0, sonst degradiert der Server auf `ctx_doctor`). `[QUELLE]` `src/core/sandbox/runtimes.ts:118-139`, `src/entries/server.ts:63-70` | `✔` MCO braucht **keine** Sandbox für seine Kernfunktion → MCO-V1 ist **weniger** plattformabhängig als context-mode. Das ist ein Argument, den context-mode-Werkzeugkatalog **nicht** zu übernehmen |

### 4.1 Die eine Frage aus Phase B, die Phase B beantworten muss

> *„Prüfe besonders, ob Context Mode einen Mechanismus verwendet, mit dem der
> Agent seltener zusätzliche Tool-Aufrufe oder Modellrequests benötigt."*

**Antwort: nein — und das ist der wichtigste Befund dieses Vergleichs.**

`[QUELLE]` context-mode **senkt die Bytes pro Tool-Ergebnis** dramatisch und
**liefert den relevanten Ausschnitt sofort** — das ist der Teil, der
Agentenschritte *spart*. Aber es **braucht** für den Rest in der Regel einen
zusätzlichen `ctx_search`-Aufruf, und es trägt einen festen Schema-Overhead
von ≈ 1 200 Token je Request.

`[DOK]` Die Autoren selbst benennen den Mechanismus als Verursacher der
Mehrkosten: *„multi-1 (+29 %) and big-json (+74 %) use more, because the model
spends extra turns on `ctx_*` calls. These two are not tuned yet."*
(`bench/RESULTS.md:16`).

**Das ist exakt dasselbe Fehlermuster, das MCO im R27-QF1 zeigt** (Agent
braucht einen zusätzlichen Schritt, Gesamttokens steigen). `[UNBEKANNT]` Die
Ursache der R27-QF1-Mehrkosten ist nicht abschließend geklärt
(`[DOK]` `docs/development/tk14-r19-request-abort-forensics.md:410-419`: die
Turn-Zahl ist zwischen zwei Läufen derselben Aufgabe nicht stabil).

**Was daraus folgt — der entscheidende Designpunkt:**

> **Der übernehmbare Baustein ist nicht die Kompression, sondern die
> Sofortbereitstellung.** Wenn das ersetzte Tool-Ergebnis bereits den
> relevanten Ausschnitt enthält, braucht der Agent **keinen** zusätzlichen
> Aufruf, um weiterzuarbeiten. context-mode liefert diesen Ausschnitt mit
> ≈ 96 Byte im selben Tool-Ergebnis — und der eigene Live-Nachweis zeigt,
> dass das Modell bei 60 KB Rohausgabe mit 190 Zeichen weiterarbeitet und
> 16/16 korrekt antwortet.

MCO liefert heute statt dessen eine **strukturelle Verdichtung** plus ein
145-Zeichen-Token, das auf einen **zusätzlichen** Werkzeugaufruf verweist.
`[DOK]` Und dieser Aufruf fand im R24 nie statt: *„Die Restore-Kosten sind
null. Kein Arm hat das Restore-Werkzeug benutzt"* (`docs/development/tk14-r24-autonomous-effectiveness-report.md:346-352`) — der Agent nutzte die Verdichtung, aber **nicht** die Wiederherstellung; die
Information, die er brauchte, war im verdichteten Text entweder vorhanden
oder nicht.

---

## 5. Phase C — Minimaldesign MCO-V1

### 5.1 Das Zielbild in einem Satz

> **Große Tool-Ausgaben abfangen → vollständig und isoliert speichern →
> den relevanten Ausschnitt sofort mitgeben → auf Wunsch gezielt
> zurückholen.**

### 5.2 Der zentrale Entwurfsentscheid — und was er wegnimmt

MCO-V1 **verzichtet auf strukturelle Kompression** und ersetzt sie durch
**Speichern + Auswählen**.

**Begründung.** Die gesamte Strategie-Schicht in MCO
(`dispatcher.js`, `registry.js`, `contracts.js` mit Klassen `L`/`R`/`I`,
`orchestration.js` mit Guard→Dispatch→Persist→Verify, `strategies/*` mit **sechs**
Verdichtungen) existiert aus **einem** Grund: eine **verlustbehaftete
Umformung** reversibel zu machen. `[QUELLE]`
`packages/mco-core/src/compression/contracts.js:26` — `ALLOWED_REVERSIBILITY = ['L','R']`;
Klasse `I` ist bei Registry-Aufnahme verboten (`registry.js:75`), Klasse `L`
muss einen `decode` liefern und wird byteweise gegen die persistierte Form
geprüft (`orchestration.js:641-656`).

Wenn V1 **nicht transformiert, sondern nur auswählt**, ist die
Verlustfreiheit **konstruktiv**: das Original liegt byteweise im Store, und
der Auszug ist eine Kopie gespeicherter Bytes. Die Klassen `L`/`R`, der
`decode`-Nachweis, der Round-Trip-Vergleich und der Dispatcher werden
überflüssig.

**Das ist die größte Vereinfachung, die der Vergleich nahelegt — und sie geht
in die Gegenrichtung des R24-Befunds.** `[DOK]` R24 hat die Wirksamkeit an
der `log`-Strategie gezeigt (≥ 7 562 bis 10 128 Token Ersparnis in zwei
Paaren). `[INFERENZ]` Ob der Auswahl-Mechanismus mindestens so viel einspart,
ist **nicht belegt** und ist **die zentrale Messfrage des A/B/C-Tests**. Der
Entwurf darf diesen Verlust nicht stillschweigend in Kauf nehmen; er muss ihn
**im Test sichtbar machen**. Deshalb: die Strategien nicht löschen, sondern
**abschalten** (`compress.compressorIds` auf leer bzw. den Strategiepfad
deaktivieren) und **parallel messbar halten**.

### 5.3 Bausteine: behalten, vereinfachen, abschalten

| Baustein | Entscheidung | Begründung |
|---|---|---|
| Store-Seam, Journal, `ref`/`authority`, Verlust-L1–L4, Sperre, Pfad-Kanonisierung | **behalten** | Trägt Session-/Workspace-Isolation, Aufbewahrung, Wiederherstellbarkeit. Unverzichtbar laut Auftrag. `[QUELLE]` `packages/mco-core/src/store/*` |
| Redaktion (Muster, PEM-Scanner, Meta-Sanitizer) | **behalten** | „Schutz vertraulicher Informationen" ist unverzichtbar. Die Redaktion **vor** dem Schreiben ist die Voraussetzung dafür, dass ein Chunk-Index überhaupt zulässig ist. `[QUELLE]` `packages/mco-core/src/redaction/*` |
| Fail-safe-Kern (`compress()` wirft nie; jeder Fehler → Original) | **behalten, vereinfacht** | Der Vertrag „nie werfen, immer Original" bleibt. Die 20 Fehler-Diagnosen des Kompressionspfades werden auf die wenigen des Speicherpfades reduziert |
| Release-Gate, Authority, Labor-Aussteller | **behalten** | `RELEASE_TRUST_BASIS = null` bleibt; die Produktivaktivierung bleibt `BLOCKED`. Ein V1-Labor darf daran nichts ändern |
| OMP-Bindung (`tool_result`, `registerTool`, `session_start`, `session_shutdown`) | **behalten** | Der Integrationspunkt ist korrekt und bereits qualifiziert |
| `mco_restore_original` | **behalten, erweitern** | Neu: optionale Bereichs-/Query-Parameter; Voreinstellung liefert **einen Slice**, nicht das ganze Original |
| Strategie-Registry, Dispatcher, 6 Strategien, Klassen `L`/`R` | **abschalten** (nicht löschen) | Siehe §5.2. Der OMP-Adapter registriert heute hart `createCompressorSetA()` (`json-array`, `diff`, `log`) und die Policy `{ mode: 'apply' }` `[QUELLE]` `packages/mco-adapter-omp/src/tk12-reference-adapter.js:333`, `packages/mco-core/src/compression/strategies/index.js:63-68`; das Abschalten erfolgt an dieser Stelle (leere Registry). Die Config-Schalter `compress.compressorIds` / `compress.allowedReversibility` werden erst mit der Verdrahtung von `@mco/config` (M1) wirksam |
| **Neu:** Chunk-Speicher + lokale Auswahl | **neu bauen** | Der fehlende Baustein. Siehe §5.4 |
| **Neu:** kurzer Handle statt 145-Zeichen-Token | **neu bauen** | Tokenersparnis im Agententext; die Autorität bleibt serverseitig |
| Pi-Adapter (`mco-adapter-pi`) | **abschalten** | Zweiter Host verdoppelt die Abnahmefläche, während B-01/B-02 offen sind |
| `@mco/config` | **verdrahten** | Heute dokumentiert, getestet und **unverdrahtet** — kein anderer Paket konsumiert es. `[QUELLE]` grep über `packages/` nach `@mco/config` → nur die eigene Manifestzeile und zwei Negativtests |
| `tk15-benchmark-transport` | **behalten** (Messung) | Das ist der einzige Weg, MCO-seitig Provider-Usage je Request zu sehen. Kein Produktcode, aber ohne sie ist kein belastbarer A/B/C-Claim möglich |
| `README.md` | **aktualisieren** | `[QUELLE]` Die README beschreibt den Stand von TK-01/05/06 — „no concrete compressor, no concrete store backend, no adapter and no configuration parser yet" — bei vorhandenen **sechs** Strategien (Set A: `json-array`, `diff`, `log`; Set B: `search`, `tabular-config`, `text-lines`), zwei Backends, zwei Adaptern. |
| Sandbox / `ctx_execute`-Äquivalent | **nicht bauen** | Nicht Teil des Auftrags; context-mode braucht dafür unter Windows Git Bash `[QUELLE]` `src/core/sandbox/runtimes.ts:118-139`; MCO-V1 braucht es nicht |

**Neu zu bauen, im Detail (zwei Varianten zur Entscheidung):**

| Teil | Variante **V1-a (boring)** | Variante **V1-b (SQLite/FTS5)** |
|---|---|---|
| Chunk-Speicher | JSONL-Datei je Session im Store-Verzeichnis, eine Zeile je Chunk | `chunks`-Tabelle in der bestehenden SQLite-Variante |
| Auswahl | deterministische JS-Auswertung (Termüberdeckung, IDF über die Session-Chunks), ganzer Chunk im Byte-Budget | BM25 über FTS5, wie context-mode |
| Abhängigkeiten | **keine** | `node:sqlite` — steht unter dem Node-22-Boden-Guard (`tools/guards/toolchain.mjs`) und B-09 |
| Aufwand | gering | mittler (Guard-Ausnahme, Node-Boden-Entscheidung, E5) |
| Skalierung | O(Chunks) je Abfrage — für eine Session (< ~1 000 Chunks) unkritisch | O(log n) |
| Empfehlung | **V1-a** | M2 |

`[INFERENZ]` **Empfehlung V1-a.** Das Repo-Guard `tools/guards/toolchain.mjs:1-30`
verbietet `node:sqlite` ausdrücklich auf der Node-22-Untergrenze, und B-09
hält den SQLite-Zweig für nicht freigegeben. V1-a kommt mit **keiner** neuen
Laufzeitabhängigkeit aus und bleibt auf dem **einzigen qualifizierten
Backend** (Datei). Der Aufwand für V1-b ist eine eigene Entscheidung mit
eigenem Nachweis — sie gehört nicht in eine „bewusst kleine V1".

### 5.4 Der Datenfluss von MCO-V1

```mermaid
sequenceDiagram
  participant Host as OMP
  participant Ext as MCO-Erweiterung
  participant Store als Session-Store
  participant Ag as Agent

  Host->>Ext: tool_result (bash/read/grep, > Schwelle)
  Ext->>Ext: Eligibility (Größe, Textblock, kein Fehler, main-Agent)
  Ext->>Store: Original (redigiert) schreiben + Chunks ablegen
  Store-->>Ext: bestätigt (Byte-Identität geprüft)
  Ext->>Ext: Auswahl: Score(Chunks, Intent + letzter Prompt) im Byte-Budget
  Ext-->>Host: content = Auszug + Handle + Restore-Hinweis
  Host->>Ag: Tool-Ergebnis (relevant, klein)
  Ag->>Ext: mco_restore_original(handle, offset/limit | query)
  Ext->>Store: Slice lesen (Bereich oder Query)
  Ext-->>Ag: Slice (begrenzt) — Vollzugriff über Pagination
```

**Die sechs Schritte im Detail:**

1. **Abfangen.** `api.on('tool_result')`. Eligibility: Tool-Ergebnis ist ein
   einzelner Textblock, kein Fehler, `ctx.agent.kind === 'main'`, Größe
   > Schwelle (Vorschlag 4 KiB, analog `REPLACE_TRIGGER_BYTES`) und
   ≤ Obergrenze (Vorschlag 2 MiB, analog `DIAGNOSIS_MAX_TEXT_LENGTH`).
   **Neu gegenüber heute:** nicht mehr auf `bash` beschränkt — die
   größten Ausgaben kommen aus `read`/`grep`.
2. **Speichern.** Das **redigierte** Original wird geschrieben; die
   Bestätigung wird byteweise geprüft (bestehende `verifyEnvelope` +
   `readOriginal`-Integrität). Zusätzlich werden Chunks (Zeilen-aligned,
   Markdown-Überschriften nie zerschnitten) abgelegt — `[QUELLE]` dieselbe
   Chunk-Regel wie context-mode: `src/core/index/chunk.ts:26`.
   Der Chunk-Index ist **Teil derselben Sitzung** und wird beim Purge mit
   gelöscht (die Pflicht `pendingDeletions`/`deletedIds` im Journal gilt
   unverändert).
3. **Auswählen.** Score = deterministische Termüberdeckung der Query
   (Intent aus dem Werkzeugaufruf + letzter User-Prompt) über die Chunks
   der Sitzung; Auswahl **ganzer Chunks** im Byte-Budget; Gleichstand →
   neuerer Chunk zuerst; Ergebnis in Lesereihenfolge.
   **Kein LLM-Aufruf, keine Provider-Request.** Genau wie context-mode.
4. **Veröffentlichen.** Das Tool-Ergebnis trägt den **Auszug** plus einen
   **kurzen Handle** plus einen Restore-Hinweis. Der Handle ist serverseitig
   an `(sessionId, contentId)` gebunden; die Autorität bleibt intern —
   die Isolation hängt an der Session-ID und der `main`-Agent-Regel, nicht
   an einem 64-Hex-Token im Agententext.
5. **Wiederherstellen.** `mco_restore_original` bekommt optionale Parameter:
   `handle` (Pflicht), `offset`/`limit` **oder** `query` **oder**
   `full: true`. **Voreinstellung:** ein begrenzter Slice. Das **volle**
   Original bleibt über Pagination erreichbar — die Forderung
   „verlustfreier Zugriff auf gespeicherte Originaldaten" bleibt erfüllt.
   Der Restore-Aufwand wird **gemessen** (`restoreCall`, `restoreSuccess`,
   `restoreFailure` — die Zähler existieren bereits).
6. **Sichern.** Jeder Fehlerpfad liefert das Original (bestehende
   `return undefined`-Semantik). Neu: ein **Ausfallzähler**, damit die
   A/B/C-Auswertung die Ausfälle sieht, ohne den Agenten zu bestrafen.

### 5.5 Was MCO-V1 unverzichtbar behält (Abgleich mit den Auftragsvorgaben)

| Vorgabe | Erfüllt durch |
|---|---|
| Native Windows/Linux/macOS, ohne WSL/Docker/VM | Datei-Backend + `platform-home.js` + `store-paths.js`; **keine** Sandbox, **kein** `node:sqlite` nötig (V1-a) |
| Session- und Workspace-Isolation | bestehende `deriveStorageId(contentId, sessionId)`, Authority-Tripel, `validateIsolatedStoreDirectory`, kanonische Pfade — **unverändert** |
| Schutz vertraulicher Informationen | Redaktionskatalog + „vor dem Schreiben" + Meta-Allowlist + erneute Geheimnisprüfung der Ausgabe — **unverändert** |
| Verlustfreier Zugriff auf gespeicherte Originaldaten | Original byteweise im Store; Auszug ist eine Kopie; Vollzugriff über `full`/Pagination; Verlust L1–L4 explizit |
| Fail-safe bei Kompressionsfehlern | `compress()`-Vertrag „nie werfen, immer Original" wird auf den Speicherpfad übertragen; jeder Fehler → unverändertes Ergebnis |
| Nachvollziehbare Provider-Usage | `tk15-benchmark-transport` + Ledger; provider-gemeldet, **nie geschätzt**, unbestätigte Usage bleibt `null` |
| Kompatibilität mit OMP und der Manifest-Integration | `api.on('tool_result')` + `api.registerTool` + `api.getAllTools()`-Nachweis bleiben; OMP 18.22.0 gepinnt und digest-geprüft |

### 5.6 Bewusst nicht weiterentwickeln

1. **Keine neuen Kompressionsstrategien.** Der Strategiepfad wird abgeschaltet,
   nicht erweitert. `[INFERENZ]` Jede neue Strategie vergrößert die
   Wirkfläche, ohne die eine offene Frage (Auswahl vs. Verdichtung) zu
   beantworten.
2. **Keine Embeddings, kein Vektorindex, kein LLM-Routing.** context-mode
   kommt ohne sie aus `[QUELLE]` (§3.6); MCO-V1 braucht sie nicht.
3. **Kein Sandbox-Äquivalent zu `ctx_execute`.** Nicht Teil des Auftrags;
   unter Windows zusätzlich Git-Bash-Abhängigkeit.
4. **Keine Skills, kein Slash-Kommando, kein Doctor-Dienstprogramm.**
5. **Kein Ausbau des Benchmark-Harnesses** (Auftrag: „erweitern nicht den
   bisherigen Benchmark-Harness"). Wird §6 gebraucht, wird die **A/B/C-Studie
   ein neuer, eigener Läufer** mit eigenem Protokoll-Digest.
6. **Kein zweiter Host.** Der Pi-Adapter bleibt stehen, bis B-01/B-02
   geschlossen sind.
7. **Keine Änderung an `RELEASE_TRUST_BASIS`, am Release-Gate oder an den
   Stop-Regeln S1–S6 / QG1–QG5.** Die Messregeln werden **zeichengleich**
   weiterverwendet — so wie es der R27 verlangt `[DOK]`
   `docs/development/tk14-r27-readiness-report.md:449-470`.

---

## 6. Phase D — Minimaler Wirksamkeitstest (A/B/C)

### 6.1 Vorbedingungen — sie sind hart, nicht weich

| # | Vorbedingung | Warum | Nachweis, der vor dem Lauf vorliegen muss |
|---|---|---|---|
| **V1** | **S2-Umgang geklärt:** der Umgang mit parallel laufenden Requests und mit unbekannter Usage muss hinreichend geklärt sein | Der Auftrag bindet den Live-Test ausdrücklich an diese Klärung | (a) Der Transport rechnet **jeden** Permit genau einmal ab — bei Antwort, bei `AbortSignal` **oder** bei `close()` `[DOK]` `docs/development/tk14-r19-request-abort-forensics.md:511`; (b) die Disposal-Phase **draint** offene Permits, bevor die Sitzung endet; (c) die drei Klassen `abandoned-after-response` / `abandoned-before-response` / `not-dispatched` bleiben getrennt `[DOK]` `docs/development/tk14-r25-measurement-repair-report.md:128-133`; (d) **kein stilles Wiederholen** eines unterbrochenen Arms |
| **V2** | **Isolierter Zustand je Arm** | context-mode schreibt in den OMP-Plugin-Store; MCO in den Benutzer-Store | je Arm eigenes `HOME`/`PI_CODING_AGENT_DIR`, eigener Store, eigener Workspace — **außerhalb** des Repositorys `[DOK]` `docs/development/tk14-r25-recovery-report.md:4.1` (`validateStudyPaths`) |
| **V3** | **Gepinnte Runtime** | der global installierte Host ist inzwischen 19.0.0 | `.runtime/omp/18.22.0/omp.exe`, Digest `3987213b…d87569d7`, **vor und nach** jedem Lauf geprüft `[DOK]` R17 §2, §3 |
| **V4** | **Route und Modell fixiert** | ein Lauf mit zwei Modellen misst das Modell | `manifest/minimax/MiniMax-M3-subscription`, `flat_rate`, Allowlist auf **eine** Route, kein Fallback `[DOK]` `docs/development/e3-live-ab-run.md:1403-1406` |
| **V5** | **Gleicher Host-Modus in allen drei Armen** | context-mode hat im Print-Modus kein `input`-Event → keine Prompt-Zeile → schwächeres Ranking | Arme A/B/C starten OMP mit **denselben** Argumenten; Modus wird protokolliert |
| **V6** | **context-mode-Installation nur im Labor-HOME** | Auftragsgrenze: keine Installation in die qualifizierte OMP-Umgebung | `omp plugin install context-mode` läuft **ausschließlich** gegen das HOME des Laborarms B; der globale `~/.omp/plugins` bleibt unverändert (Digest vorher/nachher). **`[UNBEKANNT]`** ob der OMP-Plugin-Store dem `HOME` oder `PI_CODING_AGENT_DIR` folgt — der Store liegt laut ADR-0026 unter `~/.omp/plugins` (`[DOK]` ADR-0026 Entscheidung 6), die Auflösung der Pfade ist aber eine Host-Eigenschaft, die wir nicht aus dem context-mode-Quelltext belegen können. **Vorbedingung:** im Dry-Run von Arm B wird **gemessen**, wohin der Plugin-Store schreibt; schreibt er in den globalen Zustand, wird Arm B **nicht** gefahren |
| **V7** | **Kein MCP-Doppelimport** | sonst lädt context-mode zweimal | `disabledServers` in `<HOME>/.omp/agent/mcp.json` bzw. `enabledProviders` ohne `claude` `[DOK]` `src/core/ops/omp-import.ts:1-5` |
| **V8** | **Vorregistriertes Protokoll mit Digest** | „eine Zahl, die nur in einem Dokument steht, ist eine Absicht, keine Grenze" | Protokoll-Digest **vor** dem Lauf geschrieben `[DOK]` `docs/development/tk14-r27-readiness-report.md:88-90` |
| **V9** | **Qualitätsprüfer V1–V3 erfüllt** | der QF1-Befund war ein Prüferfehler | Prüfer-Set `r27-task-checkers-v2-qf1`, Digest `94ee3da4…6c489` unverändert `[DOK]` `docs/development/tk14-r27-qf1-readiness-report.md:120` |

### 6.2 Die drei Varianten

| | **A — ohne Optimierung** | **B — context-mode** | **C — MCO-V1** |
|---|---|---|---|
| OMP | gepinnt 18.22.0 | gepinnt 18.22.0 | gepinnt 18.22.0 |
| Erweiterung | **keine** (MCO im Bypass, nicht geladen) | context-mode 2.2.1 als OMP-Plugin (`omp plugin install context-mode`) im Labor-HOME | MCO-V1-Erweiterung im Labor-HOME |
| Modell / Route | fest | fest | fest |
| Aufgaben, Prompt, Task-Set | identisch | identisch | identisch |
| Reihenfolge | randomisiert, deterministischer PRNG mit dokumentiertem Seed | | |
| Wiederholungen je Aufgabe | ≥ 3 Paare (R27-Niveau), **für einen Richtungsclaim mehr** | | |
| Werkzeugkatalog | OMP-Standard | 9 `ctx_*` **zusätzlich** | 1 `mco_restore_original` **zusätzlich** |
| System-Prompt | unverändert | context-mode-Payload **angehängt** (append-only) | unverändert |
| Store | — | `<HOME>/.context-mode` | Labor-Store, session-isoliert |

**Der Overhead von Arm B gehört zu Arm B.** Die ≈ +1 200 Token Prefix
(`[DOK] bench/RESULTS.md:154`) und der angehängte System-Prompt-Block sind
**Teil der Behandlung**, kein zu eliminierender Confounder. Ein Test, der
Arm B „ fairstellen" würde, würde genau die Eigenschaft messen, die wir
prüfen wollen.

### 6.3 Ist Arm B eine technisch gleichwertige Vergleichsbedingung?

**Ja, mit einer dokumentierten Einschränkung.**

- **Gleichwertigkeit erreichbar:** gleiche Runtime (V3), gleiches Modell und
  gleiche Route (V4), gleicher Modus (V5), gleiche Aufgaben und gleiches
  Protokoll, gleiche Request-Obergrenze je Arm, gleiche Messkette
  (MCO-eigener Transport für alle drei Arme — sonst ist die Usage nicht
  vergleichbar).
- **Einschränkung 1 (Faktenlage):** context-mode hat OMP **18.20.0**
  verifiziert, nicht 18.22.0 `[DOK] docs/install/omp.md`. Der Boden 14.7.0
  ist erfüllt `[QUELLE] constants.ts:903`. **`[UNBEKANNT]`** ob 2.2.1 auf
  18.22.0 fehlerfrei läuft. → **Vorbedingung:** ein **Dry-Run** von Arm B
  (ein Arm, wenige Requests) muss zeigen, dass der Replace-Pfad den Host
  erreicht (Erkennungsmerkmal: die Handle-Zeile erscheint im Tool-Ergebnis,
  `ctx_search` ist im Werkzeugkatalog sichtbar, `context.db` wächst).
  Schlägt er fehl, ist Arm B **nicht** verwertbar und die Studie wird
  **nicht** gefahren — dann gilt die in §6.5 genannte Alternative.
- **Einschränkung 2 (Bedingungs-Asymmetrie):** context-mode ist ein
  **Fremdprojekt** (Elastic-2.0). Es wird **nicht** in MCO eingebaut und
  **nicht** in die qualifizierte OMP-Umgebung installiert; es ist ein
  **Vergleichsarm im Labor**.
- **Einschränkung 3 (Messbarkeit):** context-mode selbst erfasst unter OMP
  **keine** Provider-Usage `[QUELLE]` (§3.8). Für Arm B muss die Usage daher
  **von außen** (gemeinsame Messkette) kommen — für alle drei Arme gleich.

### 6.4 Metriken

| Rolle | Metrik | Quelle | Anmerkung |
|---|---|---|---|
| **Primär** | **abgerechnete Gesamttokens** (input + output + cacheRead) bei **erfolgreich gelösten** Aufgaben | provider-gemeldet über den MCO-eigenen Transport | eine nicht gemeldete Größe bleibt `null`, **nie** 0 und **nie** geschätzt `[DOK]` `docs/development/tk14-r25-measurement-repair-report.md:135` |
| Sekundär | **effektive Kosten** | Listenpreis der Route | bei `flat_rate` strukturell 0 → Kostenklasse `unverifiable_flat_rate`; **ersatzweise** token-gewichtete Kosten ausweisen `[DOK]` `docs/development/e3-live-ab-run.md:1411` |
| Sekundär | **nicht gecachte Tokens** (input + output) | ebenda | trennt „weniger Kontext" von „mehr Cache-Treffer" |
| Sekundär | **Modellrequests** | Drahtzählung des Transports; Transkriptzahl nur als Untergrenze | die Kompaktierungsanfrage des Hosts hinterlässt keine Assistanten-Nachricht und wird nur am Draht gezählt `[DOK]` `docs/development/tk14-r14-autonomous-e2e-plan.md` / `tk14-r25-measurement-repair-report.md` §4 |
| Sekundär | **Tool-Aufrufe** | Session-Transkript | inklusive `ctx_*` bzw. `mco_*`-Aufrufe |
| Sekundär | **Laufzeit** (Wall-Clock je Arm) | Harness | |
| Sekundär | **Fehlerquote** | Diagnosezähler + Harness | inklusive der **neuen** Ausfallzähler „Optimierung ausgefallen" |
| Sekundär | **Restore-Aufwand** | `restoreCall` / `restoreSuccess` / `restoreFailure` | die zentrale Größe: wie oft der Agent **nachfragen musste** |
| Sekundär | **Anteil gelöster Aufgaben** | Aufgabenprüfer | der Gating-Wert; ohne ihn ist der Tokenvergleich bedeutungslos |

### 6.5 Kontrolle der Agentenvariabilität

1. **Paarung:** Arm A und Arm B laufen am selben Task-Set im selben Slot;
   die Auswertung ist **paarweise** (Differenz je Slot), nicht als
   Pool-Mittel über alle Arme.
2. **Reihenfolge:** randomisiert über einen deterministischen PRNG mit
   **dokumentiertem Seed**; die Seed-Zahl steht im Protokoll-Digest
   `[CODE] scripts/tk14-r27-protocol.mjs:225-242`.
3. **Wiederholung:** ≥ 3 Paare je Task-Set (R27-Niveau). `[DOK]` Der R27
   selbst sagt: *„Drei Paare sind keine Statistik"* (§13). Für einen
   Richtungsclaim ist `n` **vor** dem Lauf zu bestimmen und zu
   registrieren; ein nachträgliches „bei n=2 war es signifikant" ist
   unzulässig.
4. **Stratifizierung:** die zwei vorregistrierten Metriken des R25 bleiben:
   **M1** = Nettoeffekt über die **komprimierbaren** Schichten, **M2** =
   Nettoeffekt über die vorregistrierte Mischung `w = (1/3,1/3,1/3)`
   `[DOK]` `docs/development/tk14-r25-measurement-repair-report.md` §7.
5. **Feste Störgrößen:** Modell, Route, Effort, System-Prompt des Hosts,
   Task-Set, Prompt, Request-Budget je Arm, Parallelität 1, Timeout je Arm.
6. **Cache-Begrenzung:** der Provider-Cache trug in R24 **46–90 %** der
   gemeldeten Totaltokens und ist über Läufe hinweg global und persistent;
   je Arm ist sein Zustand **nicht beobachtbar** `[DOK]`
   `docs/development/tk14-r24-autonomous-effectiveness-report.md:8`.
   **Konsequenz:** „nicht gecachte Tokens" ist die **primäre**
   cache-robuste Größe — und genau die Größe, die im R27-QF1 zugunsten von
   MCO sprach (MCO −784), während die Gesamttokens dagegenstanden
   (MCO +3 445). **Die Studie muss beide Größen berichten.**

**Gültige Alternative, falls Arm B technisch nicht herstellbar ist**
(V1-Einschränkung oben): Arm B wird durch **„MCO-V0"** ersetzt — also den
heutigen, unveränderten MCO-Stand. Diese Variante ist **ohnehin
notwendig**, weil nur sie den kausalen Beitrag der *neuen* Auswahl-Logik
gegenüber dem *alten* Kompressionspfad isoliert. Sie wird deshalb **nicht
als Notlösung, sondern als vierter Arm D** geführt:

> **A** ohne Optimierung · **B** context-mode · **C** MCO-V1 ·
> **D** MCO heute (unverändert)

`[INFERENZ]` Diese Vier-Arm-Studie beantwortet beide Fragen in einem Lauf:
*C vs. A* = Wirksamkeit von MCO-V1, *C vs. D* = Wert der Auswahl-Logik,
*B vs. A* = Marktmaßstab, *D vs. A* = heutiger MCO-Stand als Kontrollgruppe.
Der Auftrag verlangt drei Varianten; die vierte ist **zusätzliche
Information aus demselben Lauf**, kein zusätzlicher Aufwand je Paar, wenn
das Budget entsprechend angehoben und **vor** dem Lauf registriert wird.

### 6.6 Auswertungsregeln (vorregistriert)

- Ein Arm zählt nur, wenn **alle** Qualitätsgates QG1–QG5 erfüllt sind
  `[CODE] scripts/tk14-r27-protocol.mjs:117-155`.
- **S1–S6 bleiben zeichengleich.** `[CODE] scripts/tk14-r27-protocol.mjs:164-207`.
  S2 (`request-interrupted`) ist die Vorbedingung V1: ein unterbrochener
  Request macht das Paar **unbrauchbar**, und der Arm wird **nicht**
  still neu geschickt.
- Ein Paar mit unbekannter Usage liefert eine **untere Schranke**, keine
  Zahl `[DOK]` `docs/development/tk14-r27-readiness-report.md:489-497`.
- Die Auswertung nennt **immer** die Spanne
  `Differenz ∈ [A_bestätigt − B_bestätigt − u·M_A − v·M_B, A_bestätigt − B_bestätigt]`
  `[DOK]` `docs/development/tk14-r25-measurement-repair-report.md` §3.3.
- Die **+4,75 %** aus R24 dürfen **nicht** zitiert werden `[DOK]`
  `docs/development/tk14-r25-measurement-repair-report.md` §11.3.
- Die Stop-Regel S6 („bypass compressed") muss **stumm** bleiben: der
  Bypass-Arm darf nicht komprimieren `[CODE]` `scripts/tk14-r27-protocol.mjs:200-206`.

---

## 7. Implementierungsplan — höchstens drei Meilensteine

### M1 — „Speichern und auswählen" (offline, ohne Provider)

**Inhalt.** Chunk-Speicher (V1-a) im Store; determininistischer Auswahl-Score;
Bereichs-/Query-Parameter am Restore-Werkzeug; kurzer Handle; Strategiepfad
abgeschaltet; `@mco/config` verdrahtet (Schwellen, Chunkgröße, Auswahlbudget).

**Abnahme (ohne Provider, deterministisch).**
- Store → Auszug → Restore ist **byteweise identisch** mit dem Original.
- Der Auszug besteht **ausschließlich** aus Kopien gespeicherter Bytes.
- Verlust L1–L4 verhalten sich unverändert; ein verlorenes Original ist ein
  Fehler, **keine** Rekonstruktion.
- Der Bypass-Pfad ist **byte-identisch** (Vertrag C8).
- Session-/Authority-Isolation unverändert; ein Handle aus Arm A ist in
  Arm B nicht auflösbar.
- Die Redaktion greift **vor** dem Schreiben; ein Chunksatz enthält kein
  Secret.
- **Neu:** ein Test, der beweist, dass der Auszug bei einem 200-KB-Log
  ≤ 1 KiB groß ist **und** die gefragte Zeile enthält (Kriterium analog
  context-modes `RECALL_MIN_SCORE`-Schwelle, aber mit eigener, im Repo
  festgeschriebener Kennzahl).

**Ergebnis.** Ein `docs/development/tk14-r29-v1-core-report.md` mit den
Messreihen der Auswahl (offline, deterministisch) — **ausdrücklich keine
Wirksamkeitsaussage**, weil sie ohne Provider keine ist.

### M2 — OMP-Bindung und Messbarkeit (weiterhin ohne Provider)

**Inhalt.** MCO-V1 in die bestehende OMP-Erweiterung einhängen; Eligibility
von `bash` auf alle Text-Tool-Ergebnisse erweitern; Ausfallzähler;
Restore-Aufwand-Zähler in die Arm-Auswertung; Kosten- und
Kontext-Overhead-Größen (Werkzeugschema-Bytes, Prompt-Bytes) explizit
erfassen.

**Abnahme.** Die bestehenden nativen Abnahmeskripte
(`tk12-omp-host-integration`, `tk12-omp-native-restore`, `tk14-r8-multi-original-restore`)
laufen **unverändert** gegen die gepinnte Runtime 18.22.0 und bleiben grün;
**neu** ein Abnahmefall „Auszug enthält die gefragte Zeile" und ein
Abnahmefall „Restore mit Bereich liefert den Slice, `full` liefert alles".
Der Release-Gate-Code (`RELEASE_TRUST_BASIS = null`) wird **nicht** berührt.

### M3 — A/B/C/D-Laborstudie (erst nach neuer menschlicher E3-Freigabe)

**Inhalt.** Vorregistriertes Protokoll (§6) mit Digest; Dry-Run von Arm B;
die Studie; der Wirksamkeitsbericht mit der Entscheidung
**GO/NO-GO für die weitere Entwicklung**.

**Abnahme.** QG1–QG5 und S1–S6 werden unverändert angewendet; der Bericht
nennt beide Tokengrößen (mit und ohne Cache), die Spanne, die
qualitätsgewichtete Auswertung und ausdrücklich, was **nicht** behauptet
wird. Kein Push, kein Merge, kein Release.

**Reihenfolge:** M1 → M2 → M3. **M3 startet nicht, bevor V1 (S2-Umgang),
V3 (gepinnte Runtime) und V9 (Prüfer) vorliegen und eine neue menschliche
E3-Freigabe erteilt ist.**

---

## 8. GO/NO-GO-Empfehlung

### 8.1 GO

| # | Gegenstand | Begründung |
|---|---|---|
| **G1** | **MCO-V1 nach dem Design in §5 umsetzen (M1, M2).** | Das Design ist **kleiner** als der heutige Stand: Es entfallen die Strategie-Registry, der Dispatcher, die Klassen `L`/`R` mit Round-Trip-Nachweis und der strukturelle Verdichtungspfad — **ersetzt** durch Speichern + Auswählen, das ist verlustfrei *konstruktiv*. Der fehlende Baustein (Auswahl) ist exakt der, der den Agenten vom Nachfragen abhält — und context-modes eigener Live-Nachweis zeigt, dass dieses Muster funktioniert (`[DOK] bench/RESULTS.md:9`: 60 090 B → 190 Zeichen, 16/16 korrekt). |
| **G2** | **Den context-mode-Mechanismus als Konzept übernehmen — den Code nicht.** | Lizenz Elastic-2.0 `[QUELLE] package.json:6`; andere Architektur; eigener Werkzeugkatalog mit Plattformabhängigkeiten (Git Bash). Übernommen wird: die **Sofortbereitstellung** des relevanten Ausschnitts im selben Tool-Ergebnis, der **deterministische lokale** Score ohne LLM, die **verlustfreie Konstruktion** (erst speichern, dann kürzen) und das **maschinell geprüfte** Verlustfreiheitsregister. |
| **G3** | **Arm B als Vergleichsarm im Labor führen.** | Technisch herstellbar (Boden 14.7.0 erfüllt, OMP-Verhalten ab 18.21.0 im Projekt berücksichtigt `[DOK] Commit bd9f76ed`); die Studie gewinnt einen Marktmaßstab und einen unabhängigen Beleg dafür, ob „Auswahl statt Verdichtung" trägt. |

### 8.2 NO-GO

| # | Gegenstand | Begründung |
|---|---|---|
| **N1** | **Kein Live-Test vor der S2-Klärung.** | Der Auftrag bindet den Test daran; `abandoned` ohne Usage bleibt eine offene Ursache `[DOK] docs/development/tk14-r19-request-abort-forensics.md:9`. Ein Test darüber liefert **untere Schranken**, keine Zahlen. |
| **N2** | **Keine Produktivfreigabe.** | `RELEASE_TRUST_BASIS = null` bleibt (B-05); B-01 (Linux), B-02 (macOS), B-03/B-04 (Runtime/Node), B-06 (Installation), B-07 (`APPROVED_PLATFORMS = ['win32']`), B-08 (Signatur/Notarisierung), B-09 (SQLite-Zweig) sind offen `[DOK] docs/development/tk14-r22-release-blockers.md:11-21`. Ein V1 kann **vollständig** sein und dennoch **nicht freigabefähig** sein. |
| **N3** | **context-mode nicht in die qualifizierte OMP-Umgebung installieren; keinen Code übernehmen.** | Auftragsgrenze; Lizenz; Fremdarchitektur. |
| **N4** | **Die Strategie-Schicht nicht erweitern, sondern abschalten.** | Jede neue Strategie vergrößert die Wirkfläche, ohne die offene Frage zu beantworten. |
| **N5** | **Keine Wirksamkeitsaussage vor M3.** | Der R27 hat für drei Paare ausdrücklich **keinen** Wirksamkeitsnachweis beansprucht `[DOK] `docs/development/tk14-r27-readiness-report.md:13`. M1/M2 sind offline; ihre Zahlen sind **Bytes**, keine abgerechneten Tokens. |

### 8.3 Die eine Bedingung, an der die ganze Empfehlung hängt

`[INFERENZ]` Der Erfolg von MCO-V1 hängt an einer einzigen, bisher
**unbelegten** Annahme: dass **Auswählen** dem Agenten so viel Arbeit
abnimmt, dass er **keinen** zusätzlichen Schritt braucht — und dass der
feste Overhead (ein Werkzeug, keine Prompt-Injektion) klein genug ist, um
den Rest zu überwiegen.

context-mode liefert **drei** Warnsignale, alle gegen diese Annahme:
1. Der eigene Benchmark zeigt im Median **+8,0 %** Session-Tokens trotz
   −84 % Tool-Result-Bytes `[RECHNER]` aus `bench/live/results/ab-final2.json`.
2. Die Autoren nennen den Mechanismus selbst: *„the model spends extra
   turns on `ctx_*` calls"* `[DOK] bench/RESULTS.md:16`.
3. Der feste Schema-Overhead von ≈ 1 200 Token je Request ist bei kleinen
   Aufgaben **größer** als die Ersparnis `[DOK] bench/RESULTS.md:16,154`.

**MCO-V1 hat gegenüber context-mode zwei strukturelle Vorteile, die genau
diese Warnsignale adressieren:** nur **ein** Werkzeug statt neun (kein
≈ 1 200-Token-Prefix) und **keine** System-Prompt-Injektion. **Ob das
reicht, ist die Messfrage von M3** — und der Test muss sie so stellen, dass
sie beantwortbar ist, nicht so, dass sie bestätigt wird.

---

## 9. Anhang

### 9.1 Belegverzeichnis (Kurzform)

**context-mode** (`c78022e3e6374f982f3959c8014b49bb1add02f1`, v2.2.1) —
`src/core/contracts/agents.ts:2` · `src/core/contracts/constants.ts:5,15,18,22,25,33,34,40,49,51,52,58-63,87,92,105,109-114,147,150,153,159-161,173-177,203,415-419,465,502,510,557,658,703,707,779,866,900-909,903,1135` ·
`src/adapters/table.ts:116-117,118,135,144,154` ·
`src/adapters/pi.ts:45-48,88-91` · `src/entries/pi.ts:139-146,200-219,222-249,252-257,260-264,269-280,283-287,290-293,297` ·
`src/core/hooks/dispatch.ts:4-6,262,498-506,530,555-556,564-577,662,670-672,753-763` ·
`src/core/hooks/fallback.ts:1-7,70-85,117-124,177` ·
`src/core/hooks/spool.ts:1-4,43-47,56-68,113-133,135-160` ·
`src/core/store/schema.ts:12-17,28-141` · `src/core/store/db.ts:110-137,196-231` ·
`src/core/store/fts.ts:37-56,129-140,614-641` · `src/core/index/select.ts:37` ·
`src/core/index/chunk.ts:26` · `src/core/compaction/score.ts:15-25` ·
`src/core/compaction/recall.ts:87-99` · `src/core/sandbox/runtimes.ts:118-139` ·
`src/core/ops/omp-import.ts:1-5` · `src/core/ops/host-write.ts:36` ·
`src/setup/registry.ts:194-196,250` · `build/manifests.ts:232,257` ·
`build/check-removed.mjs:57,70` · `plugins/claude-code/omp/index.js:1-4` ·
`plugins/claude-code/package.json:61-65` · `docs/architecture/adr/0026-omp-host.md` ·
`docs/architecture/NO-LOSSY-CUT.md` · `docs/install/omp.md` · `bench/RESULTS.md:5,9-18,16,154,169,172-173,188-200` ·
`bench/live/results/ab-final2.json` · `bench/evidence/gateway/ab.json` ·
`bench/evidence/try-it/ab.json:172-200` · `bench/evidence/hooks-saving/README.md:3,7-8,20-31` ·
`bench/evidence/data/replace-live-proof.json:10-20` · `package.json:3,6,59-61`

**MCO** (`bc34758`) —
`packages/mco-core/src/compression/dispatcher.js:40` · `.../compression/contracts.js:23,26,59,87,283,293` ·
`.../compression/registry.js:75,80` · `.../compression/orchestration.js:8-14,20,25,284-288,322-336,363-373,387-405,518-541,610-618,641-681,694-741,769-776` ·
`.../compression/strategies/log-build.js:49,52,225-243,266-280,288-291` ·
`.../compression/strategies/line-rules.js:34` · `.../store/seam.js:200-243,413-419,430-472,474-486,542-620,967` ·
`.../store/ref.js:30-37,78-92` · `.../store/loss.js:28-33` · `.../store/journal.js:29-34,63,71` ·
`.../store/contract.js:64-93` · `.../store-backends.js:100-110,145-175,298-327,349-352,357,376,387,503-519,556,667,673-710` ·
`.../store-paths.js:24-48,63-72,76-104` · `.../redaction/patterns.js:29-56,78-145,168-207` ·
`.../integration.js:76-92` · `.../core-e2e.js:26-33,113-140,141-176,150-159,264-275` ·
`.../platform-home.js:40-263` ·
`packages/mco-adapter-omp/src/tk12-omp-extension.js:1-60,149,195-203,303-321,380,399-404,424,434-459,463,479-484,497,526,587-596,655-663,665-749,799,812` ·
`.../tk12-reference-adapter.js:56-63,66,99,133-162,163-174,214-247,274,322,335-339,387-459,487,491,495,501,505-529,542-568,571,583-590,594-596,616-618,621-666` ·
`.../tk11-safe-mode.js:202-238` · `.../tk12-release-gate.js:1-15,97-203,525-527` ·
`.../tk12-laboratory-authority.js:40-84` · `.../tk12-durable-store.js:96,224` ·
`.../tk14-runtime-pin.js:58-183` · `.../tk14-compression-diagnosis.js:26-40,120,125,61-391` ·
`.../tk14-tool-result-bytes.js:59-149` · `.../tk14-restore-binding.js:14-40,84-224` ·
`.../tk15-benchmark-transport.js:14,22-25,303-354,349-352,362-404` ·
`packages/mco-config/src/index.js:6-38,143-166,243-289` · `packages/mco-adapter-pi/src/index.js:29-743` ·
`tools/guards/dependency-graph.mjs:6-24,44-58` · `tools/guards/toolchain.mjs:1-30` ·
`scripts/tk14-r27-protocol.mjs:117-155,164-207,212,220,225-242` ·
`scripts/tk14-r27-budget.mjs` · `scripts/real-model-pilot.mjs:386,3660-3674` ·
`scripts/tk14-egress-budget.mjs:664-680` · `scripts/tk14-r27-runner.mjs:262-285`

**Dokumente** — `docs/development/tk14-r17-omp-18220-qualification.md` ·
`tk14-r22-release-blockers.md` · `tk14-r22-acceptance-matrix.md` ·
`tk12-release-gate-contract.md` · `tk12-native-restore-acceptance.md` ·
`tk14-r8-multi-original-restore.md` · `tk14-r19-request-abort-forensics.md` ·
`tk14-r24-autonomous-effectiveness-report.md` · `tk14-r25-measurement-repair-report.md` ·
`tk14-r25-recovery-report.md` · `tk14-r26-quality-audit-report.md` ·
`tk14-r27-readiness-report.md` · `tk14-r27-qf1-readiness-report.md` ·
`tk14-r27-qf1-ts1-tailscale-gate-report.md` · `tk14-r23-native-qualification-report.md` ·
`e3-live-ab-run.md` · `docs/spec/mco-mvp-spec.md` §5.3/§5.8/§8.3/§8.4/§9.3/§10.1

### 9.2 Was **nicht** belegt ist

1. `[UNBEKANNT]` Ob context-mode 2.2.1 unter **OMP 18.22.0** fehlerfrei
   läuft — verifiziert wurde 18.20.0; wir haben es nicht gefahren
   (Auftragsgrenze).
2. `[UNBEKANNT]` Ob die R27-QF1-Zahlen (11 956 / 15 401) einem Artefakt in
   diesem Repository entsprechen: die Zahlen stehen in **keinem** Repo-Dokument
   und **nicht** in `/work/mco-R27-results/smoke.json` — dort ist **nur Arm A**
   (14 456 Tokens, 5 Requests, 7 Tool-Calls) dokumentiert, abgebrochen auf
   **S5**. Die Zahlen der Aufgabenstellung sind als **Vorgabe** behandelt und
   **nicht** nachgerechnet. **Empfehlung:** das QF1-Paar-0-Artefakt ablegen,
   bevor M3 startet.
3. `[UNBEKANNT]` Ob die context-mode-Zahlen zu Arm B auf OMP 18.22.0
   übertragbar sind — die Bench-Zeilen laufen auf **Claude Code 2.1.303**,
   nicht auf OMP.
4. `[UNBEKANNT]` Ob MCO-V1s Auswahl-Mechanismus mindestens so viel spart wie
   die heutige Verdichtung. Das ist die Messfrage von M3.
5. `[UNBEKANNT]` Die Ursache des R27-QF1-Abbruchs von Request 14 während der
   Disposal-Phase — die Vorbedingung V1.
6. `[UNBEKANNT]` Ob der Provider den abgerufenen, aber unbeantworteten
   Request abgerechnet hat `[DOK] tk14-r19-request-abort-forensics.md:9`.

### 9.3 Nicht durch den Quelltext gedeckte Behauptungen des Referenzprojekts

`[DOK]` Die folgenden Behauptungen aus der context-mode-README sind entweder
widersprüchlich oder nicht nachrechenbar. Sie werden in diesem Bericht
**nicht** als Belege verwendet:

| Behauptung | Befund |
|---|---|
| „99,4 % der Output-Bytes gespart" | Median über 36 ausgewählte Bench-Zeilen (≥ 10 KB Rohausgabe), Build `2.0.0-next.23`, macOS arm64 — **kein** session- oder tokenweiter Wert `[DOK] README.md:398-409` |
| „70K → 817 Tokens (Schätzung 4 B/Token)" | reine Byte/4-Schätzung; **kein** Tokenizer im Projekt `[DOK] bench/run.mjs:98` |
| „Ein großer 666-KB-Log brachte 3 380 B in den Kontext" | **synthetische** Bench-Zeile (`synthetic: true`) `[DOK] bench/d-externalize/index.mjs:16` |
| „Läuft in 10/11 Coding-Agenten" | Code: 11 `[QUELLE] agents.ts:2`; Bench-Hook-Latenz-Suite: 10, **ohne omp** `[DOK] bench/suite/lib.mjs:145-156`; die per-Agent-Byte-Tabelle: 10, **ohne omp** |
| „Jeder Agent bekommt MCP-Server, Hooks und Skills" | Für OMP gilt das **nicht**: kein MCP-Eintrag, keine Hook-Datei `[QUELLE] host-write.ts:36`, `constants.ts:779` |
| „Session-Tokens −19,6 %" | Die committed Mediane ergeben **+8,04 %**; die Prozentwerte in der Summenzeile sind aus den Dateien **nicht** nachrechenbar `[RECHNER]`, `[DOK] bench/RESULTS.md:172-173` |

### 9.4 Was in diesem Auftrag **nicht** getan wurde

- Keine Produktcodeänderung (nur dieses eine neue Dokument).
- Keine Installation von context-mode — weder global noch in ein Labor-HOME.
- Kein Providerrequest, kein Live-Test, kein Benchmarklauf.
- Kein Push, kein Merge, kein Release, keine GitHub Actions.
- Keine Veränderung historischer Artefakte; `artifacts/tk14-r27/` ist
  unangetastet, `/work/mco-R27-results/` wurde nur gelesen.
- `RELEASE_TRUST_BASIS = null` — unverändert.
