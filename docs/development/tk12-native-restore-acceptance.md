# TK-12 / Issue #40 — Native Restore-Abnahme

**Status:** umgesetzt. Der Abnahmelauf gegen die **installierte**
OMP-Binary besteht **15 von 15** Prüfungen, vollständig offline gegen
einen Loopback-Mock auf `127.0.0.1`. Kein Provider, keine Zugangsdaten,
keine Produktivinstallation.

**Lauf:** `node scripts/tk12-omp-native-restore.mjs --omp <absoluter Pfad>`

**Quelle:** Issue #40. Die Kette, die §5.7/§5.8 der Spezifikation
verlangen: Original **vor** der Kompression persistieren, einen
auflösbaren Verweis veröffentlichen, das Original zurückgeben können, es
beim Session-Ende löschen — und **nur** das eigene.

---

## 1. Was der Lauf beweist — und was nicht

Die Prüfungen beziehen sich auf **beobachtete** Tatsachen:

- die **Bytes, die der Store wirklich geschrieben hat**, gelesen aus dem
  Envelope im Store-Verzeichnis — nicht aus einer Nachrechnung dessen,
  was dort stehen sollte. Eine Nachrechnung kann nur mit sich selbst
  übereinstimmen; sie würde auch dann bestehen, wenn der Store etwas
  völlig anderes geschrieben hätte;
- das **Werkzeugergebnis, das der Host produziert hat**, aus dem vom Host
  gesendeten Request. Der Mock ist das *Modell*: er antwortet mit einer
  Assistentennachricht oder einem Werkzeug**aufruf**, **niemals** mit
  einem Werkzeugergebnis. Jedes Werkzeugergebnis im erfassten Request
  stammt damit vom OMP-Host;
- der **Store-Journalzustand**, der die einzige Wahrheit über die
  Zugehörigkeit einer Referenz zu ihrer Session ist.

**Ein Mock-Ergebnis ist nie ein Beweis.** Der Restore wird nicht
behauptet, sondern vom Host ausgeführt und am Ergebnis gelesen.

---

## 2. Die Prüfungen

| # | Prüfung | Ergebnis |
| --- | --- | :---: |
| 1 | `restore.session-a-wrote` — Session A komprimiert ein Werkzeugergebnis, der Host trägt einen sessiongebundenen Verweis | **PASS** |
| 2 | `restore.session-b-wrote` — Session B komprimiert ein Werkzeugergebnis **im selben Store** | **PASS** |
| 3 | `restore.two-sessions-two-storage-ids` — die zwei Sessions besitzen **zwei verschiedene** Speicher-Ids | **PASS** |
| 4 | `restore.byte-exact-against-stored` — der Host gibt **exakt** die Bytes zurück, die der Store persistiert hat | **PASS** |
| 5 | `restore.session-a-purged` — Session A endet, der Store **bestätigt** den Purge | **PASS** |
| 6 | `restore.a-original-deleted` — As Originaldatei von A ist **weg** aus dem Store-Verzeichnis | **PASS** |
| 7 | `restore.b-original-untouched` — Bs Originaldatei ist **noch da** nach As Purge | **PASS** |
| 8 | `restore.a-reference-dropped` — das Journal hält As Verweis **nicht mehr** | **PASS** |
| 9 | `restore.b-reference-kept` — das Journal hält Bs Verweis **weiterhin** | **PASS** |
| 10 | `restore.a-reference-not-resolvable` — As Verweis löst **nicht mehr** auf und wird **explizit verweigert** | **PASS** |
| 11 | `restore.b-reference-still-resolvable` — Bs Verweis löst **weiterhin** auf und liefert **seine eigenen** Bytes | **PASS** |
| 12 | `restore.failed-purge-is-not-confirmed` — ein Purge, der nicht löschen kann, meldet den **Fehler**, nie eine bestätigte Löschung | **PASS** |
| 13 | `restore.failed-purge-records-the-obligation` — das Journal trägt die **ausstehende Löschung** über die Prozessgrenze | **PASS** |
| 14 | `restore.pending-purge-is-retried` — der **Folgeprozess** wiederholt die unbestätigte Löschung | **PASS** |
| 15 | `restore.retry-clears-the-obligation` — nach dem Wiederholen bleibt **nichts** ausstehend | **PASS** |

**Gesamtstatus: PASS — 15 PASS, 0 FAIL, 0 BLOCKED.**

Der Gesamtstatus ist nur dann PASS, wenn **alle** fünfzehn Nachweise
erbracht sind; ein FAIL kann nicht durch einen anderen PASS ersetzt werden.

---

## 3. Der Ablauf

### 3.1 Warum die Sessions **nacheinander** laufen

Der Store ist **Ein-Schreiber-pro-Backend** (§5.7). Zwei OMP-Prozesse
können **nicht** gleichzeitig in denselben Store schreiben: das Backend
lehnt den zweiten Schreiber mit `MCO_STORE_LOCKED` ab. Die beiden
Sessions laufen deshalb **nacheinander**, und die Reihenfolge ist der
Beleg:

1. **Session A schreibt** und stirbt **abrupt** (`SIGKILL`). Kein
   Shutdown-Callback läuft, also wird **nichts** gelöscht — As Datensatz
   überlebt im Journal.
2. **Session B schreibt** in denselben Store. Bs Schreibvorgang landet
   **neben** As Datensatz, nicht auf ihm: das Journal hält jetzt **beide**.
3. **Session A wird fortgesetzt** (`--resume`) und beendet. Der Shutdown
   purgt Session A.
4. Danach wird geprüft, was übrig ist.

Die Reihenfolge ist zwingend. Ein gleichzeitiger Lauf wäre kein stärkerer
Beleg, sondern ein **Verstoß** gegen §5.7.

### 3.2 Warum die Sessions **verschiedene Speicher-Ids** besitzen

Die Speicher-Id wird aus der **Inhalts-Id und der Session-Id** abgeleitet
(`deriveStorageId(contentId, sessionId)`, `packages/mco-core/src/store/ref.js`).
Zwei Sessions können deshalb **nie** dieselbe Datei teilen — auch nicht
bei byteidentischem Inhalt. As Purge kann Bs Datei strukturell nicht
berühren.

Das ist der Grund, warum Prüfung 7 überhaupt Aussagekraft hat: sie
prüft nicht nur, dass Bs Datei *noch da* ist, sondern dass sie **nie**
hätte verschwinden können.

### 3.3 Der Purge, der nicht löschen kann

Der Fehlerfall wird **ehrlich** erzeugt: während der Host läuft, wird die
gespeicherte Originaldatei durch ein **Verzeichnis mit demselben Namen**
ersetzt. Das Backend kann diesen Pfad nicht mehr entfernen.

Der Store ist **fail-closed** (§5.8):

- der Purge meldet `MCO_OMP_PURGE_NOT_CONFIRMED` — **nie** eine bestätigte
  Löschung;
- die ausstehende Löschung steht im Journal (`pendingDeletions`) und
  überlebt den Prozess;
- der **Folgeprozess** wiederholt die Löschung beim `start()` und meldet
  es in seinem `open`-Ergebnis (`retried: 1`, `stillPending: 0`).

Die Wiederholung ist damit **beobachtet**, nicht behauptet.

---

## 4. Die Prüfungen sind lastungsbehaftend

Ein Test, der auch gegen eine kaputte Umsetzung besteht, beweist nichts.
Deshalb wurde die Umsetzung **probeweise geschwächt** und die
Wirkung gemessen.

**Schwächung:** `seam.purge({ sessionId })` → `seam.purge({ all: true })`
in `packages/mco-adapter-omp/src/tk12-durable-store.js`. Der Purge löscht
damit **alles**, nicht nur die eigene Session.

| Prüfung | mit der Schwächung |
| --- | :---: |
| `restore.b-original-untouched` | **FAIL** |
| `restore.b-reference-kept` | **FAIL** |
| `restore.b-reference-still-resolvable` | **FAIL** |
| alle übrigen | PASS |

**Genau die drei Prüfungen, die die Session-Isolation betreffen, schlagen
fehl.** Die Schwächung wurde zurückgenommen; die Quelle ist unverändert.

---

## 5. Der Pilot bricht bei einem fehlgeschlagenen Restore **wirklich** ab

§6 des Runbooks behauptet, ein fehlgeschlagener Restore sei ein „harter
Abbruch". Das ist jetzt **zwei** Ebenen:

1. **`inspectRestore(storeDir, agentDir)`** prüft den Store: jede Datei
   muss lesbar sein **und** ein Original enthalten. Eine Datei ohne
   `content` im Envelope hält **kein** Original — das ist jetzt ein
   Fehler und nicht ein stillschweigender Erfolg.
2. **`realRestoreCheck(...)`** fragt den **Host**: es treibt das echte
   `mco_restore_original` im OMP-Prozess des Arms und liest das
   Werkzeugergebnis, das der Host produziert hat. Eine **Verweigerung**
   oder eine **fehlende Antwort** ist ein Fehler.

Die Verweigerung ist **explizit** und die fehlende Antwort ist **kein**
Erfolg: `classifyRestoreResult` kennt genau drei Ausgänge — `restored`,
`refused`, `not_observed` — und `not_observed` ist **nie** ein `restored`.

**Der Abbruch ist total.** Die Prüfung bricht die Arm-Schleife, der
Abbruch trägt Code **und** Grund, und der Usage-Ledger meldet **nichts**
als abgeschlossene Messung: ein gebrochener Lauf kann nicht für einen
erfolgreichen gehalten werden.

### Ein Nebenbefund, der dabei auffiel

Die Referenzprüfung des Pilots suchte die **Inhalts-Id** im **Dateinamen**.
Der Dateiname ist aber die **speicher-Id** — eine andere Hash, weil die
Session-Id mit eingeht. Der Vergleich hätte **nie** angeschlagen, und ein
gesunder Store wäre wie ein verlorenes Original ausgesehen. Die Prüfung
liest jetzt den `contentId` aus dem Envelope.

---

## 6. Die Isolierung

| Was | Wie |
| --- | --- |
| Store | ein explizites temporäres Verzeichnis je Arm; der produktive Benutzer-Store wird **nie** benannt |
| Agentenverzeichnis | ein temporäres `PI_CODING_AGENT_DIR` je Session |
| `LOCALAPPDATA`/`APPDATA` | auf ein temporäres Verzeichnis **ersetzt** — der Kindprozess kann den Benutzer-Store nicht einmal versehentlich erreichen |
| Zugangsdaten | die Allow-Liste reicht nur ausgewählte Variablen weiter; `OPENAI_API_KEY` & Co. stehen **nicht** darauf |
| Endpoint | ausschließlich `127.0.0.1`, durch `assertLoopbackUrl()` geprüft |
| Secrets | zwei synthetische, katalogerkannte Marker; sie werden redigiert und dürfen weder in der Session noch im Store erscheinen |

Der Restore-Versuch, der As Verweis nach dem Purge anbietet, läuft in
**As eigener** Session (fortgesetzt, nicht neu). Das ist keine
Formalität: der Restore-Werkzeug verweigert **vor** dem Storezugriff,
wenn die Session nicht zugelassen wurde. Ein Versuch in einer fremden
Session würde die *falsche* Verweigerung messen.

---

## 7. Grenzen dieser Abnahme

- **Ein Host.** Nur Windows x64 mit Node 24.18.0 und der installierten
  OMP-Binary. Linux und macOS bleiben `NOT_EXECUTED` — es liegt dort kein
  nativer Messhost vor.
- **Die Modellqualität ist nicht gemessen.** Die Abnahme beweist, dass
  das Original **zurückkommt**. Sie sagt nichts darüber, ob das Modell
  mit der kürzeren Fassung bessere Antworten gibt. Das bleibt eine
  Live-Frage (L5) und braucht E3.
- **Der echte Restore-Pfad über den Produktiv-Adapter** ist hier nicht
  abgenommen: der Lauf benutzt das Lab-Fixture
  (`fixtures/tk12-omp-native-contracts-probe.ts`) mit Labor-Autorität. Die
  Produktiv-Autorität ist dauerhaft gesperrt; ihre Abnahme ist eine
  eigene Entscheidung.
- **Der Pilot bricht jetzt ab**, aber er ist weiterhin **gesperrt**: ohne
  E3 stellt der Pilot keinen Provider-Aufruf.

---

## 8. Reproduktion

```powershell
npm run guard
npm run verify

node scripts/tk12-omp-native-restore.mjs --omp "$env:LOCALAPPDATA\omp\omp.exe"
node --test packages/mco-adapter-omp/test/tk12-restore-probe.test.mjs
node --test packages/mco-adapter-omp/test/tk12-restore-abort.test.mjs
```

Der Lauf endet mit `{"ok": true, …, "summary": {"pass": 15, "fail": 0,
"blocked": 0}}` und Exitcode `0`.

**Kein Test dieses Satzes ruft einen Provider.** Der Zweck des
Piloten ist, dass der Standardzustand der sichere ist.
