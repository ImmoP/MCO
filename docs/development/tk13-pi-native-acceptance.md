# TK-13 / Issue #26 — Native Pi-Adapter V1: Abnahme

**Status:** umgesetzt und nativ abgenommen gegen die **installierte**
Pi-Version **0.85.1** (`C:/Users/researcher/AppData/Roaming/npm/pi.cmd`,
Paket `@earendil-works/pi-coding-agent`).

**Läufe:**

```
node scripts/tk13-pi-native-contracts.mjs --pi <absoluter Pfad zu pi.cmd>
node scripts/tk13-pi-host-integration.mjs  --pi <absoluter Pfad zu pi.cmd>
```

Beide Läufe sind vollständig offline gegen einen Loopback-Mock auf
`127.0.0.1`. Kein Provider, keine Zugangsdaten, keine Installation, keine
Änderung an `~/.pi/agent` oder am produktiven MCO-Store.

**Ergebnis:**

| Lauf | Ergebnis |
| --- | --- |
| Gemeinsame C1–C11-Contract-Suite (Pi) | **PASS — 11 PASS, 0 FAIL, 0 BLOCKED** |
| Native Recovery-Armen (Crash/Restart/Lost) | **PASS — 3 PASS, 0 FAIL, 0 BLOCKED** |
| Native Host-Integration (echter Pi-Host) | **PASS — 9 PASS, 0 FAIL, 0 BLOCKED** |
| Pi-Adapter-Tests (Unit/Negativ + native) | **PASS — 37 Tests** |
| `npm run guard` | **PASS** |
| `npm run verify` | **PASS — 74 Testdateien, 1158 Tests, 0 FAIL** |
| OMP 18.20.2 Regression (C1–C11 + Durable) | **PASS — 11 PASS, 0 FAIL, 0 BLOCKED** |
| OMP 18.20.2 Host-Integration | **PASS — 18/18** |

Der bekannte intermittierende C4/C8-Harness-Fehler aus TK-12 trat in
diesen Läufen **nicht** auf. Der Pi-Harness lief dreimal in Folge
deterministisch mit identischem Ergebnis (`11 PASS, 0 FAIL, 0 BLOCKED`).

---

## 1. Umgesetzter Umfang

- `packages/mco-adapter-pi` — native Pi-Extension über `tool_result`,
  gemeinsamer MCO-Dispatcher und bestehende Store-Seam
  (`createCoreE2E`, `createRedactedStore`, `createTk03BackendAdapter`,
  `createBackendSelector`). **Keine** neue Kompressionsarchitektur, **keine**
  neuen Kompressoren, **keine** Neuimplementierung des OriginalStore.
- Registriertes `mco_restore_original` mit lokaler, sessiongebundener
  Auflösung: der Verweis trägt die Session-Id, und ein fremder Verweis wird
  verweigert.
- Fail-closed-Bypass: ohne geöffneten Store, ohne **bewiesene**
  Tool-Registrierung (Pi-eigener Katalog `getAllTools()`) oder ohne
  nachweisbare Hauptsession bleibt das Werkzeugergebnis unverändert
  (`undefined`).
- Optionaler `usage` und fehlendes/null `details` werden korrekt behandelt:
  der Patch enthält **ausschließlich** `content`.
- Kein Request-Body- und keine Header-Mutation: der Adapter registriert
  überhaupt keinen `before_provider_request`/`before_provider_headers`-Hook.
- Node ≥ 22.19.0; beide Paketauflösungen (`import` und `require`) liefern
  dieselbe Oberfläche (`require('@mco/adapter-pi').default` ist die
  Extension-Factory).

## 2. Vergleich OMP ↔ Pi

| Contract | OMP 18.20.2 | Pi 0.85.1 |
| --- | :---: | :---: |
| C1 Call-ID-Paarung | PASS | PASS |
| C2 Rollenfolge | PASS | PASS |
| C3 MCO-Marker, < 500 B | PASS | PASS |
| C4 Bypass unverändert, Secret vorhanden | PASS | PASS |
| C5 Session mutiert, secretfrei | PASS | PASS |
| C6 Wire secretfrei | PASS | PASS |
| C7 unbekanntes Werkzeug → „not found“ | PASS | PASS |
| C8 Bypass byteidentisch zum Baseline-Body | PASS | PASS |
| C9 Mutation verändert den Body | PASS | PASS |
| C10 Restore durch den echten Host | PASS | PASS |
| C11 verlorenes Original → expliziter Fehler | PASS | PASS |
| Session-Isolation | PASS | PASS |
| Purge bei Session-Ende | PASS | PASS |
| Crash-Recovery über Prozessgrenze | PASS | PASS |

**Unterschiede, die kein Contract betreffen:**

| Aspekt | OMP | Pi |
| --- | --- | --- |
| Agent-Kennung | `ctx.agent.kind` vorhanden | **fehlt**; Pi liefert keine Agent-Art |
| Subagent-Erkennung | direkt | konservativ über den Session-Header (`parentSession` ⇒ `sub`, Wurzel-Session ⇒ `main`, alles andere ⇒ `unknown` ⇒ nicht zugelassen) |
| `details` nach Mutation | OMP-spezifische Trace-Struktur wird redigiert gekürzt | Pi liefert `details: null`; es gibt keinen Leak-Pfad und keinen Patch dafür |
| Header-Hook | nicht vorhanden | `before_provider_headers` existiert, wird vom Adapter **nicht** benutzt |
| Persistierte Rolle | `toolResult` | `toolResult` (nicht `tool_result`) |
| Tool-Schema | OMP `api.zod` | Pi: TypeBox-kompatibles JSON-Schema (gegen Pi 0.85.1 `Value.Check` und `validateToolArguments` verifiziert) |
| Persistenz des Originals nach Session-Ende | Purge löscht Original + Journal | Purge löscht Original + Journal — identisches Verhalten |

## 3. Native Pi-Abnahme im Detail

### 3.1 Gemeinsame Contract-Suite

Der Mock ist ausschließlich das **Modell**: er antwortet mit einer
Assistentennachricht oder einem Werkzeug**aufruf**, nie mit einem
Werkzeugergebnis. Jedes Werkzeugergebnis im erfassten Request stammt damit
vom echten Pi-Host. Der gemeinsame Verifier
`verifyAgentContract()` aus `@mco/benchmarks` entscheidet jeden Contract;
der Runner entscheidet nur, ob die Evidenz beobachtet wurde — fehlende
Evidenz ist **BLOCKED**, nie PASS.

### 3.2 Host-Integration (neun Checks)

| Check | Ergebnis |
| --- | :---: |
| `host.extension.loaded` — Pi lädt die echte Extension | PASS |
| `host.restore.advertised` — Restore-Werkzeug im Modell-Request angeboten | PASS |
| `host.tool_result.shortened` — Werkzeugergebnis verkürzt | PASS |
| `host.original.stored_first` — Original **vor** der Mutation persistiert | PASS |
| `host.restore.executed` — echter Pi-Host führt das Restore-Werkzeug aus | PASS |
| `host.restore.bytes` — Restore liefert exakt die persistierten Bytes | PASS |
| `host.session.secret_free` — Session-JSONL ohne Secret | PASS |
| `host.store.purged` — Session-Purge bestätigt | PASS |
| `host.store.released` — Backend freigegeben | PASS |

### 3.3 Recovery

- **Crash:** Der Originaldatensatz überlebt den abrupten Prozessabbruch
  (kein Shutdown-Callback).
- **Restart:** Der Folgeprozess öffnet denselben Store, stellt die
  gespeicherten Bytes wieder her und bestätigt Purge und Freigabe.
- **Lost Original:** Ein hinter dem Adapter entferntes Original erzeugt eine
  **explizite** Verweigerung, keine Rekonstruktion.

## 4. Lifecycle-Einschränkungen (dokumentiert, nicht erfunden)

1. **Store-Purge bei `session_shutdown`.** Pi liefert `session_shutdown` mit
   den Gründen `quit | reload | new | resume | fork`. Der Adapter purgt dort
   die Session. Das persistierte Original ist deshalb **nur während der
   laufenden Session** beobachtbar; die Abnahme liest einen Snapshot, den die
   Extension im `tool_result`-Handler erstellt. Das ist eine **Beobachtungs-,
   keine Lebenszyklus-Einschränkung** des Kernels — der Purge ist gewollt.
2. **Kein Header-Hook benutzt.** Pi besitzt `before_provider_headers`; der
   Adapter registriert ihn nicht. Bypass und Mutation zeigen identische
   Header.
3. **Keine Agent-Art in Pi.** Pi 0.85.1 kennt keinen Subagent-Marker. Die
   V1-Regel ist konservativ: nur eine Wurzel-Session wird zugelassen, eine
   Session mit `parentSession` gilt als `sub`, alles Unklare wird verweigert.
   Ein Pi-Subagent, der als **eigener Prozess mit eigener Session** läuft,
   besitzt einen eigenen Store-Namespace und wird daher nicht mit der
   Hauptsession verwechselt; ein Subagent **innerhalb derselben Session**
   ist von Pi aus nicht unterscheidbar — das ist eine echte, dokumentierte
   Lücke der Host-API, keine des Adapters.
4. **Kein Referenz-Token nach einem Crash.** Zwischen Store-Write und dem
   nächsten Provider-Request erreicht der Verweis weder das Wire noch die
   Session-Datei. Die Lab-Extension schreibt ihn deshalb in eine
   Sidecar-Datei; das ist Messinstrument, kein Produktverhalten.
5. **`tool_result` liefert `details`/`usage` nicht im Patch.** Pi behält
   seine eigenen Werte, wenn der Patch sie nicht enthält — so bleiben
   `details: null` und ein fehlendes `usage` korrekt erhalten.

## 5. Offene technische Risiken

### 5.1 Linux und macOS — **NOT_EXECUTED**

Alle nativen Belege stammen von **Windows 11 x64, Node v24.18.0, Pi
0.85.1**. Für Linux und macOS wurde **kein** nativer Lauf ausgeführt. Die
folgenden Punkte sind daher offen, nicht bestätigt:

- Pi-Start auf POSIX-Systemen (Pfadauflösung, Shell-Nutzung des
  `bash`-Werkzeugs, `PI_CODING_AGENT_DIR`-Semantik).
- Der Store-Backend-Pfad `node:sqlite` unter den Node-Linien 22.19 und
  22.23.4 — der Abnahmelauf nutzte das File-Backend.
- `SIGKILL`-Semantik und-Prozessgrenzen-Verhalten unter Linux/macOS.
- Fallunterschiede und Pfadkanonisierung (macOS ist case-insensitiv).
- Die npm-Installation von Pi unter POSIX (Shim vs. direkt aufrufbares
  Skript).

### 5.2 Weitere Risiken

- **Pi-Versionsbindung.** Der Adapter ist gegen Pi **0.85.1** verifiziert.
  Ein Pi-Update kann `tool_result`, die Session-Struktur oder den
  Katalogzugriff ändern. Die native Abnahme muss bei jedem Pi-Upgrade
  wiederholt werden; es gibt bewusst **keine** Versions-Toleranz.
- **Subagent innerhalb derselben Session** (siehe 4.3) bleibt eine
  Lücke der Host-API.
- **Store-Purge bei `session_shutdown`** bedeutet: ein Restore ist nach dem
  regulären Session-Ende nicht mehr möglich. Das entspricht TK-12/OMP, ist
  aber eine bewusste Betriebsentscheidung und kein Defekt.
- **Produktivaktivierung bleibt gesperrt.** Die TK-13-Implementierung
  arbeitet im Laborbetrieb mit explizit isoliertem Store. Es gibt **keine**
  Release-Autorität und **keinen** produktiven Freigabepfad; die
  Lab-Autorität ist an einen isolierten `PI_CODING_AGENT_DIR` und einen
  expliziten Store-Verzeichnispfad gebunden.
- **Header-Mutation** bleibt in Pi möglich, ist aber absichtlich
  ungenutzt: ein Header könnte Session-Cache-Keying beeinflussen und wird
  deshalb nicht angefasst.

## 6. Entscheidung

**Pi ist für einen isolierten Laborpilot bereit.**

Begründung: alle elf gemeinsamen Contracts, die neun nativen
Host-Checks, die drei Recovery-Checks, die Pi-Negativtests und die
gesamte Repository-Verifikation sind grün; die OMP-18.20.2-Regressionen
bleiben unverändert grün. Die Umsetzung nutzt den gemeinsamen MCO-Kern
und die bestehende Store-Seam ohne neue Architektur.

**Nicht bereit** für einen Produktiv- oder Team-Pilot: die
Release-Autorität existiert nicht, Linux/macOS sind nicht nativ belegt,
und Pi bietet keine Agent-Art zur Subagent-Erkennung.

## 7. Reproduktion

```
# gemeinsame C1–C11 + Recovery
node scripts/tk13-pi-native-contracts.mjs --pi C:/Users/researcher/AppData/Roaming/npm/pi.cmd

# native Host-Integration
node scripts/tk13-pi-host-integration.mjs --pi C:/Users/researcher/AppData/Roaming/npm/pi.cmd

# Adapter-Tests (Unit/Negativ/native)
node --test packages/mco-adapter-pi/test/adapter-pi.test.mjs packages/mco-adapter-pi/test/native-pi.test.mjs

# Harness-Helfer-Tests
node --test test/tk13-pi-harness.test.mjs

# Repository-Gates
npm run guard
npm run verify

# OMP-Regression
node scripts/tk12-omp-native-contracts.mjs --omp C:/Users/researcher/AppData/Local/omp/omp.exe
node scripts/tk12-omp-host-integration.mjs  --omp C:/Users/researcher/AppData/Local/omp/omp.exe
```

Artefakte bleiben nur mit `MCO_TK13_PNC_KEEP=1` bzw.
`MCO_TK13_PHI_KEEP=1` erhalten; standardmäßig werden die temporären
Verzeichnisse entfernt. Die Kindprozesse erhalten eine Allowlist-Umgebung,
`PI_CODING_AGENT_DIR` zeigt auf das isolierte Verzeichnis des Laufs, und
der Store liegt in einem eigenen Verzeichnis desselben Laufs.
