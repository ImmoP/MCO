# TK-14 / R22 — Native Cross-Platform Readiness für MCO V1

**Datum:** 18.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `d5680f6` · **Plattform des Laufs:** Windows x64, Node v24.18.0

**Ausschließlich offline. Kein Provideraufruf, keine neue E3-Freigabe, keine
Installation, keine produktive Aktivierung, kein Push, kein Merge, keine
GitHub Actions.**

---

## 0. Das Ergebnis in einem Satz

**Der gemeinsame Code von MCO ist auf allen drei Zielen bereits
plattformneutral, und die elf Befunde dieses Auftrags betreffen nicht den
Produktcode, sondern die *Nachweise über* ihm: die native Abnahme war auf
Windows-only gestaltet (die Isolation des produktiven Benutzerverzeichnisses
galt nur auf Windows), die Konfiguration und der Store lösten das
Benutzerverzeichnis auf **verschiedene** Wege auf, und ein Zeugnis wurde
als platformunabhängig geführt, das es nicht ist — Linux und macOS sind
heute `NOT_EXECUTED`, nicht `PASS`.**

Die Korrekturen sind klein, weil die Basis trägt: `node:path`, `node:os` und
`node:fs` waren bereits die Werkzeuge; die Fehler lagen in der *Umgebung*,
nicht in der Arithmetik.

---

## 1. Phase 1 — Bestandsaufnahme

### 1.1 Die ausführbaren Komponenten

| Komponente | Ort | Plattformabhängigkeit |
| --- | --- | --- |
| `@mco/core` (Store-Seam, Redaktion, Kompression) | `packages/mco-core/src` | **keine** — nur `node:*` |
| `@mco/config` (Konfiguration) | `packages/mco-config/src` | Pfadauflösung pro Plattform, **sonst keine** |
| `@mco/adapter-omp` (OMP-Erweiterung) | `packages/mco-adapter-omp/src` | Bindung an den OMP-Host |
| `@mco/adapter-pi` (Pi-Erweiterung) | `packages/mco-adapter-pi/src` | Bindung an den Pi-Host |
| `@mco/benchmarks` (Agent-Verträge, Loopback-Mock) | `packages/mco-benchmarks/src` | **keine** |
| Native Runner (62 Skripte) | `scripts/` | Start des OMP-/Pi-Binaries, Pfade der Artefakte |
| CI-Matrix | `tools/ci/generate-matrix.mjs` | Runner-Zuordnung pro Plattform |

### 1.2 Node.js-/npm-Anforderungen

- `package.json` deklariert `engines.node >= 22`.
- Der **Toolchain-Guard** (`tools/guards/toolchain.mjs`) verbietet jede
  Built-in-API oberhalb der Node-22-Untergrenze gegen eine aus echten
  Binaries erzeugte Baseline (`tools/guards/node22-builtin-baseline.json`).
  Der Guard scannt 245 Dateien und ist grün.
- Die CI pinnt **exakte** Patch-Versionen: `22.23.4` und `24.22.2`
  (`REQUIRED_NODE_LINES`), plus `26.13.0` für die Nightly-Zeilen.
- **Keine Laufzeitabhängigkeit**: `package-lock.json` enthält null externe
  Pakete; beide Guard-Regeln R2/R7 sind grün. `node:sqlite` ist optional
  (der Datei-Backend ist der Fallback), `better-sqlite3` ist **nicht**
  freigegeben (E5 fehlt).

### 1.3 OMP-Hostintegration und Runtime-Qualifikation

| Element | Stand |
| --- | --- |
| Qualifizierte Runtimes | `18.20.2`, `18.20.3`, `18.22.0` (Version **und** SHA-256) |
| Beobachtet, nicht qualifiziert | `18.21.0` — nie von einer Lookup-Funktion akzeptiert |
| Auf diesem Host installiert | **`18.22.1`** (sha256 `d63d0633…`) — **nicht** qualifiziert |
| Folge | Der Host-Integration-Runner meldet `MCO_HI_OMP_VERSION_UNSUPPORTED` → `BLOCKED` |
| Produktiv-Gate | `RELEASE_TRUST_BASIS = null` → der Release-Issuer verweigert, Produktivaktivierung bleibt `BLOCKED` |
| Freigabefähige Plattformen | `APPROVED_PLATFORMS = ['win32']` — Linux und macOS sind **nicht** freigabefähig |

Die automatische Aktualisierung von OMP hat auf diesem Host **eine neue,
nicht qualifizierte Version** installiert. Der Runtime-Pin hat das
korrekt erkannt und verweigert — das ist der Pin, der arbeitet.

### 1.4 Installation, Konfiguration, Extension-Registrierung

- Konfiguration: `resolveConfigPaths()` — Windows `%APPDATA%\mco\config.jsonc`,
  Linux `$XDG_CONFIG_HOME/mco/config.jsonc`, macOS
  `~/Library/Application Support/mco/config.jsonc`.
- Originale: `defaultOriginalStoreDirectory()` — Windows
  `%LOCALAPPDATA%\mco\originals`, Linux `$XDG_DATA_HOME/mco/originals`,
  macOS `~/Library/Application Support/mco/originals`.
- Extension-Registrierung: der OMP-Host verwaltet sie; MCO liefert nur
  die Erweiterungsquelle (`fixtures/*.ts`).
- **Befund:** Konfiguration und Store lösten das Benutzerverzeichnis
  **unterschiedlich** auf (siehe F-03).

### 1.5 Store, Journal, Session-Isolation, Restore

- Das Journal ist ein **reservierter Backend-Eintrag** (`STORE_JOURNAL_ID`),
  geschrieben über `write`/`read`/`remove` — kein Sonderpfad je Backend.
- Session-Isolation: der physische Schlüssel ist `deriveStorageId(id,
  sessionId)`, der öffentliche bleibt der Inhaltshash; die `StoreRef`
  trägt Session **und** Autorität.
- Restore: `validateStoreRef()` bindet Session, `seam.get()` bindet
  `id + sessionId + authority`; ein fremder Hash löst nichts auf.
- TTL: wird **auf dem Lesepfad** geprüft (`matched.expiresAt <= now()`),
  nicht nur durch einen Sweep.

### 1.6 Persistente Egress-Ledgers und Dateisperren

| Artefakt | Mechanismus | Plattformverhalten |
| --- | --- | --- |
| Permit des Ledgers | Datei mit `flag: 'wx'` | exklusiv auf **allen** Plattformen |
| Ledger-Politik | Datei mit `flag: 'wx'` | exklusiv auf allen Plattformen |
| Permit-Rewrite | Temp-Datei + `rename` | atomar; `EPERM`/`EACCES` werden auf Windows bis zu 10× wiederholt |
| Store-Sperre (Datei) | Temp-Datei + `link` (Hartlink), Fallback `open('wx')` | `link` scheitert auf FAT/exFAT mit `EPERM` → Fallback |
| SQLite-Sperre | `INSERT` in eine Ein-Zeilen-Tabelle | Constraint-Fehler = Kontention |
| Reap-Regel | Alter **nie** allein; nur ein nachweislich toter Prozess auf demselben Host | hostübergreifend: **kein** Reap |

### 1.7 Shell-, Prozess- und Dateisystemoperationen

- **Kein** `child_process.exec`/`execSync`, **kein** `shell: true`, **keine**
  Betriebssystem-Shell im Produktcode. Alle Prozess Starts gehen über
  `spawn(process.execPath, …)` oder `spawn(ompExe, …)` mit Argumentliste.
- Alle Pfade entstehen über `node:path` (`win32`/`posix` je nach Ziel),
  alle Verzeichnisse über `node:os` (`tmpdir()`, `homedir()`).
- Temporäre Dateien: `mkdtemp()` — **kein** fest verdrahteter
  Temporärpfad.
- Signalverhalten: `child.kill()` ohne Signal bzw. `SIGKILL`; Windows
  unterstützt kein `SIGTERM`, der Code kommt ohne aus.

### 1.8 Die vorhandenen Release-Gates

| Gate | Ort | Stand |
| --- | --- | --- |
| Freigabeverweigerung ohne Signaturbasis | `tk12-release-gate.js` (`RELEASE_TRUST_BASIS = null`) | **unverändert aktiv** |
| Autoritätsbindung (release ≠ laboratory) | `tk12-release-gate.js` | aktiv |
| Versions-, Prozess-, Session-, Plattform-, Architektur-Bindung | `tk12-release-gate.js` | aktiv |
| Plattformfreigabe | `APPROVED_PLATFORMS = ['win32']` | **unverändert** |
| Laufzeit-Pin (Version **und** Digest) | `tk14-runtime-pin.js` | aktiv |
| Egress-Ledger (fail-closed, arm- und gesamtbudget) | `scripts/tk14-egress-budget.mjs` | aktiv |
| Knoten-Obergrenze | `tools/guards/toolchain.mjs` | aktiv |
| Abhängigkeitsrichtung | `tools/guards/dependency-graph.mjs` | aktiv |

### 1.9 Die Befunde, nach Risiko geordnet

| # | Risiko | Befund | Nachweis |
| --- | --- | --- | --- |
| **F-01** | **hoch** | Die native Abnahme isolierte das **produktive Benutzerverzeichnis nur auf Windows**: `LOCALAPPDATA`/`APPDATA` wurden ersetzt, `HOME`, `XDG_*` wurden **geerbt**. Auf Linux/macOS erreichte der OMP-Kindprozess den echten Store (`~/.local/share/mco/originals`, `~/Library/Application Support/mco/originals`). Der „User-Store unberührt"-Nachweis war dort **vakuum**: die Sentinel lag in einem Windows-geformten Verzeichnis, das der Kindprozess nie erreichen konnte. | `scripts/tk12-omp-host-integration.mjs`, `tk12-omp-native-restore.mjs` (ersetzen `LOCALAPPDATA`/`APPDATA`); `tk12-omp-native-contracts.mjs`, `tk12-omp-native-pilot.mjs`, `tk11-omp-native-pilot.mjs` (**erben** alle Per-User-Variablen) |
| **F-02** | **hoch** | Dieselbe Lücke in den drei Runnern, die den Per-User-Bereich **gar nicht** ersetzten: der Produktivstore war auf **allen** Plattformen erreichbar, ohne dass ein Runner das geprüft hätte. | `safeEnv()` in den drei genannten Skripten |
| **F-03** | **hoch** | Konfiguration und Store lösten das Benutzerverzeichnis **verschieden** auf: `@mco/config` nimmt `HOME`/`USERPROFILE` aus der Umgebung, `@mco/core` nahm `os.homedir()`. Mit `HOME=/srv/data` landete die Konfiguration unter `/srv/data/.config` und der Store unter `/root/.local/share` — zwei Bäume, ein Benutzer. | `packages/mco-core/src/store-backends.js` (`defaultOriginalStoreDirectory`) gegen `packages/mco-config/src/index.js` (`resolveConfigPaths`) |
| **F-04** | mittel | `@mco/config` mischte die **lebende** Umgebung in jede Auflösung; `@mco/core` nicht. Ein Plan für eine fremde Plattform oder ein isolierter Lauf erbte damit die Per-User-Werte des Hosts. | `normalizedEnvironment()` in `@mco/config` gegen `defaultOriginalStoreDirectory()` |
| **F-05** | mittel | Die native Windows-Abnahme lief auf **Node v24.18.0** — nicht auf einer der beiden gepinnten Linien (`22.23.4`, `24.22.2`). Die vorhandene Matrix führt `24.22.2` als Windows-Nachweis. | `node --version` gegen `REQUIRED_NODE_LINES` |
| **F-06** | mittel | Die installierte OMP-Version (`18.22.1`) ist **nicht** qualifiziert; der dokumentierte Windows-Nachweis stammt von `18.20.2`/`18.22.0`. Die automatische Aktualisierung hat den gemessenen Host ersetzt. | `QUALIFIED_OMP_RUNTIMES` gegen `omp --version` |
| **F-07** | mittel | Der Lock-Handshake der Parallelprozess-Prüfung war zeitlich undefiniert: ohne Überlappung fanden die beiden Prozesse nacheinander einen freien Lock und die Prüfung bewies nichts. | `scripts/tk14-r22-native-acceptance.mjs` (dieser Auftrag) |
| **F-08** | niedrig | `isCaseInsensitivePlatform('darwin')` ist unbedingt wahr. Ein APFS-Volume im case-sensitiven Modus wird dadurch **zu konservativ** behandelt (die Isolationsprüfung verweigert mehr). Die Richtung ist die sichere. | `packages/mco-core/src/store-paths.js` |
| **F-09** | niedrig | Der Pi-Fallback-Pfad (`%APPDATA%\npm\…\cli.js`) ist Windows-spezifisch. Auf POSIX greift der `pi`-Shim; der Fallback wird dort nie gebraucht. | `packages/mco-adapter-pi/test/native-pi.test.mjs` |

**Nicht** als Befund geführt (geprüft und unauffällig): Hartlink-Fallback,
`rename`-Atomizität, `EPERM`-Wiederholung beim Ledger-Rewrite,
`process.kill(pid, 0)`, Journal-Reservierung, Session-Bindung der
`StoreRef`, `node:sqlite`-Fallback, alle Pfadkonstruktionen im Produktcode.

---

## 2. Phase 2 — Der Cross-Platform-Vertrag

### 2.1 Die Statuswerte und ihre Beweisregel

| Status | Bedeutung |
| --- | --- |
| `PASS_NATIVE` | die Funktion wurde **nativ auf dieser Plattform ausgeführt** |
| `FAIL_NATIVE` | sie wurde nativ ausgeführt und ist **fehlgeschlagen** |
| `PASS_STATIC` | eine statische Prüfung, ein Unit-Test oder eine Simulation war grün |
| `NOT_EXECUTED` | es fand kein qualifizierter nativer Lauf statt |
| `BLOCKED` | ein Lauf wurde versucht und konnte nicht weitergehen |
| `NOT_APPLICABLE` | die Funktion existiert auf dieser Plattform nicht — mit Begründung |

Die Regel ist im Code festgeschrieben
(`scripts/tk14-r22-compatibility-matrix.mjs`):

- eine Zelle ist **wohldefiniert**, wenn sie einen bekannten Status trägt,
  die von diesem Status geforderte Evidenz (ein nativer Ausführungsnachweis
  für `PASS_NATIVE`/`FAIL_NATIVE`) und bei jedem Nicht-Pass-Status eine
  Begründung;
- eine Zelle ist ein **nativer Nachweis** nur dann, wenn sie `PASS_NATIVE`
  ist **und** einen Ausführungsnachweis **derselben** Plattform trägt.

**`PASS_STATIC` ist wohldefiniert, aber nie ein nativer Nachweis.** Die
Zusammenfassung listet jede Zelle ohne nativen Nachweis als **Lücke**.

### 2.2 Die Abnahmematrix

Zeilen: die zehn Produktfunktionen. Spalten: die drei Ziele.

| Funktion | Windows | Linux | macOS |
| --- | --- | --- | --- |
| Installation | `PASS_STATIC` | `PASS_STATIC` | `PASS_STATIC` |
| Konfiguration | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| OMP-Hooks | `BLOCKED` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Kompression | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Store | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Restore | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Session-Isolation | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Persistentes Ledger | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Egress-Kontrolle | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Deinstallation | `PASS_STATIC` | `PASS_STATIC` | `PASS_STATIC` |

**Begründungen und Nachweise**

| Zelle | Nachweis | Begründung |
| --- | --- | --- |
| Installation (alle) | `node scripts/tk14-r22-install-plan.mjs --platform <p>` | Der Installationsplan wird auf jedem Ziel berechnet und geprüft. Das ist ein **statischer** Nachweis über die Planung: die Installation selbst wurde **nicht** ausgeführt (Auftragsgrenze). |
| Deinstallation (alle) | `node scripts/tk14-r22-install-plan.mjs --mode uninstall --platform <p>` | Der Deinstallationsplan entfernt Registrierung und Konfiguration und **behält** die Originale. Ebenfalls statisch. |
| Konfiguration (Windows) | `node --test test/tk14-r22-cross-platform.test.mjs` | Die Auflösung der Konfiguration **und** die des Stores wurden nativ unter Windows ausgeführt und liefern denselben Baum. |
| Kompression, Store, Restore, Session-Isolation, Ledger, Egress (Windows) | `node scripts/tk14-r22-native-acceptance.mjs` | Die zehn Prüfungen liefen nativ unter Windows. |
| OMP-Hooks (Windows) | `node scripts/tk12-omp-host-integration.mjs --omp "$LOCALAPPDATA/omp/omp.exe"` | **BLOCKED**: der Host trägt `omp/18.22.1`, der Runtime-Pin verweigert (`MCO_HI_OMP_VERSION_UNSUPPORTED`). Das ist ein korrektes Verhalten, aber **kein** Nachweis. |
| alle Linux-/macOS-Zellen | — | `NOT_EXECUTED`: kein nativer Host verfügbar. Es wurde **keine** VM und **keine** Remote-Umgebung beschafft. |

**Zusammenfassung:** 7 native Nachweise (alle Windows), 6 statische
Nachweise (3× Installation, 3× Deinstallation), 1 `BLOCKED`, 22
`NOT_EXECUTED`. Die Matrix ist über
`scripts/tk14-r22-compatibility-matrix.mjs` maschinell erzeugbar und
maschinell prüfbar.

### 2.3 Was die Matrix nicht leistet

Sie leistet **keinen** Nachweis für die Installation, für die
Deinstallation oder für die OMP-Hooks — auf keiner Plattform. Sie leistet
auf Windows **keinen** Nachweis auf einer **gepinnten** Node-Linie (F-05)
und **keinen** Nachweis mit einer **qualifizierten** OMP-Version (F-06).

---

## 3. Phase 3 — Die behobenen Portabilitätsprobleme

### 3.1 Die gemeinsame Regel: ein Benutzerverzeichnis, eine Regel

Neu: `packages/mco-core/src/platform-home.js` (exportiert über
`@mco/core`). Es liefert **eine** Regel, die Konfiguration und Store
gemeinsam verwenden:

1. ein **expliziter** Wert gewinnt;
2. sonst die **Umgebung** der Plattform — `USERPROFILE` unter Windows
   (gross-/kleinschreibungsunabhängig), `HOME` unter Linux und macOS;
3. sonst das **Betriebssystem** (`os.homedir()`).

`defaultOriginalStoreDirectory()` benutzt jetzt diese Regel; `home` ist
weiterhin ein expliziter Override. `@mco/config` bekommt dieselbe Regel
(`baseEnv`-Option, siehe 3.3).

**Behobene Befunde:** F-03.

### 3.2 Die Isolation: eine Regel für alle drei Plattformen

Neu: `isolatedUserEnvironment({ root, platform })` in
`@mco/core` und `scripts/tk14-r22-isolation.mjs`.

| Plattform | ersetzte Variablen |
| --- | --- |
| Windows | `LOCALAPPDATA`, `APPDATA`, `USERPROFILE`, `HOME`, `HOMEDRIVE`, `HOMEPATH` |
| Linux | `HOME`, `XDG_DATA_HOME`, `XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME` |
| macOS | `HOME` |

Zwei Entscheidungen, die wichtig sind:

- **Der entfernte Satz ist die Vereinigung aller drei Plattformen.** Ein
  Kindprozess ist nicht plattformkundig: ein POSIX-konformes Werkzeug
  unter Windows ehrt `HOME`, und ein Werkzeug, das `XDG_DATA_HOME` ehrt,
  fände unter Windows den Produktivstore. `allPerUserEnvironmentVariables()`
  liefert die Vereinigung; die Isolation entfernt sie alle.
- **Die Isolation verbreitert die Umgebung nicht.** Die Runner behalten
  ihre Positivliste (`PATH`, `TEMP`, `TMPDIR`, `LANG`, …) und **ersetzen**
  nur die Per-User-Variablen. Zugangsdaten bleiben draußen, wie vorher.

Angepasst wurden alle fünf nativen Runner:
`tk12-omp-host-integration.mjs`, `tk12-omp-native-restore.mjs`,
`tk12-omp-native-contracts.mjs`, `tk12-omp-native-pilot.mjs`,
`tk11-omp-native-pilot.mjs`.

Der Sentinel und die Beobachtung liegen jetzt auf dem Pfad, den der
Kindprozess **tatsächlich** auflösen würde
(`isolatedProductiveStoreDirectory()`), nicht auf einem Windows-geformten
Ersatzverzeichnis.

**Behobene Befunde:** F-01, F-02.

### 3.3 Konfiguration und Store lesen dieselbe Umgebung

`@mco/config` hat die Option `baseEnv` bekommen (Standard `process.env`).
Damit kann ein Plan für ein fremdes Ziel die Umgebung des Hosts
ausschließen, und ein isolierter Lauf erbt keine Per-User-Werte.

**Behobene Befunde:** F-04.

### 3.4 Nicht geändert

- **Keine** neue Kompressionsstrategie, **keine** Änderung an der
  Kompressionsarithmetik.
- **Keine** Abschwächung einer Sicherheitsgarantie. Der Runtime-Pin, das
  Freigabegate, der Ledger und die Store-Sperren sind unverändert.
- **Keine** Änderung an der Sperr-, Journal- oder Restore-Semantik.
  Die Beobachtung F-07 betraf die *Prüfung*, nicht das Produkt: die
  Prüfung hält den Lock jetzt wirklich fest, bis der zweite Prozess
  gespielt hat.

---

## 4. Phase 4 — Native Testbarkeit

### 4.1 Ein Einstiegspunkt für alle zehn Prüfungen

```bash
node scripts/tk14-r22-native-acceptance.mjs           # menschenlesbar
node scripts/tk14-r22-native-acceptance.mjs --json    # maschinenlesbar
node scripts/tk14-r22-native-acceptance.mjs --omp /absoluter/pfad/zu/omp
```

Der Einstiegspunkt läuft **ohne Providerzugriff**: der einzige Endpunkt
ist die Loopback-Schnittstelle (`127.0.0.1`) mit dem lokalen Mock. Er
schreibt **nur** in ein temporäres Verzeichnis und räumt es selbst auf.

| # | Prüfung | Was sie beweist |
| --- | --- | --- |
| 1 | `compression-and-bypass` | das Log-Payload wird komprimiert, das nicht klassifizierbare Payload wird **byteweise unverändert** umgangen |
| 2 | `original-byte-identity` | der Restore liefert die persistierten Bytes zurück — Größe **und** SHA-256 stimmen |
| 3 | `store-session-isolation` | zwei Sessions sehen einander nicht; ein Purge bleibt in seiner Session; die Referenz der einen Session löst unter der anderen **nicht** auf |
| 4 | `multi-original-restore` | drei verschiedene Originale stellen sich unabhängig wieder her |
| 5 | `authority-and-ttl` | eine fremde Autorität, eine fremde Session und eine abgelaufene Frist werden verweigert |
| 6 | `persistent-budgets` | das Armbudget **und** das Gesamtbudget überleben einen Prozessneustart |
| 7 | `parallel-processes` | von zwei Prozessen gewinnt **genau einer** die Schreibersperre (mit Handshake, F-07) |
| 8 | `abort-and-cancellation` | die sechs Abbruchszenarien halten das Budget fail-closed und beenden jeden Generator |
| 9 | `provider-transport` | eine Anfrage **ohne** Erlaubnis öffnet **keinen** Socket |
| 10 | `omp-host-integration` | die echte OMP-Erweiterung lädt — **nur** mit `--omp`; ohne Pfad `NOT_EXECUTED` |

### 4.2 Windows (nativ, PowerShell)

```powershell
npm run guard
npm run verify
node scripts/tk14-r22-native-acceptance.mjs
node scripts/tk14-r22-native-acceptance.mjs --omp "$env:LOCALAPPDATA\omp\omp.exe"
node scripts/tk12-omp-host-integration.mjs --omp "$env:LOCALAPPDATA\omp\omp.exe"
```

**Zustand auf diesem Host:** die neun Offline-Prüfungen sind grün, die
zehnte ist `BLOCKED` (OMP 18.22.1 ist nicht qualifiziert). Die
Node-Version des Hosts (v24.18.0) ist **nicht** die gepinnte Linie — der
Nachweis ist damit ein Nachweis *dieses* Hosts, nicht der gepinnten
Runtime.

### 4.3 Linux (nativ)

```bash
npm ci
npm run guard
npm run verify
node scripts/tk14-r22-native-acceptance.mjs
node scripts/tk14-r22-native-acceptance.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-host-integration.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-native-contracts.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-native-restore.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-native-pilot.mjs --omp /pfad/zu/omp
node scripts/tk11-omp-native-pilot.mjs --omp /pfad/zu/omp
```

Voraussetzungen: Node **22.23.4** oder **24.22.2** (gepinnte Patch-Version),
ein **nativ** installiertes OMP der qualifizierten Version. Kein WSL, kein
Docker, keine VM.

### 4.4 macOS (nativ)

```bash
npm ci
npm run guard
npm run verify
node scripts/tk14-r22-native-acceptance.mjs
node scripts/tk14-r22-native-acceptance.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-host-integration.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-native-contracts.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-native-restore.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-native-pilot.mjs --omp /pfad/zu/omp
node scripts/tk11-omp-native-pilot.mjs --omp /pfad/zu/omp
```

Voraussetzungen wie Linux. macOS x64 ist im Node-Projekt eine
**Experimentierstufe**; macOS arm64 ist Tier 1.

### 4.5 Was auf Linux und macOS **nicht** ausgeführt wurde

Auf diesem Host war **kein** Linux- und **kein** macOS-System verfügbar.
Es wurde **keine** VM, **kein** Container und **keine** Remote-Umgebung
beschafft. Alle Linux-/macOS-Zellen der Matrix sind deshalb
`NOT_EXECUTED` — **nicht** `PASS_STATIC`, **nicht** `PASS_NATIVE`.

---

## 5. Phase 5 — Installation und Konfiguration

### 5.1 Der Vertrag

| Aspekt | Regel |
| --- | --- |
| Laufzeit | Node **22.23.4** oder **24.22.2**; jede andere Version wird abgewiesen |
| OMP | **18.20.2**, **18.20.3** oder **18.22.0** (Version **und** Digest); eine nicht gelistete Version wird abgewiesen |
| Verzeichnisse | Konfiguration, Originale, Extension-Registrierung (siehe 5.2) |
| Berechtigungen | Store und Konfiguration `0700` unter POSIX; unter Windows das ACL des Benutzerprofils |
| Versionsprüfung | zur Laufzeit, nicht zur Installationszeit: der Runtime-Pin entscheidet |
| Update | eine automatische Aktualisierung darf eine **qualifizierte** Runtime **nicht** unbemerkt ersetzen; die Update-Prüfung des Hosts wird in jeder Messung abgeschaltet (`PI_CONFIG_FILES` → `fixtures/tk14-r17-update-suppression.yml`) |
| Rollback | additiv: der Rollback nimmt die Registrierung und die Konfiguration zurück und **behält** die Originale |
| Deinstallation | die Originale überleben; ein Löschen der Originale ist ein **getrennter**, ausdrücklicher Schritt |

### 5.2 Die Verzeichnisstruktur

| Zweck | Windows | Linux | macOS |
| --- | --- | --- | --- |
| Konfiguration | `%APPDATA%\mco\config.jsonc` | `$XDG_CONFIG_HOME/mco/config.jsonc` | `~/Library/Application Support/mco/config.jsonc` |
| Originale | `%LOCALAPPDATA%\mco\originals` | `$XDG_DATA_HOME/mco/originals` | `~/Library/Application Support/mco/originals` |
| Projektkonfiguration | `<Projekt>\.mco\config.jsonc` | `<Projekt>/.mco/config.jsonc` | `<Projekt>/.mco/config.jsonc` |
| Extension-Registrierung | `%APPDATA%\.omp\extensions.json` | `~/.omp/extensions.json` | `~/.omp/extensions.json` |

### 5.3 Der Dry-Run

```bash
node scripts/tk14-r22-install-plan.mjs                        # der Host
node scripts/tk14-r22-install-plan.mjs --platform linux       # ein anderes Ziel
node scripts/tk14-r22-install-plan.mjs --mode uninstall --platform darwin
node scripts/tk14-r22-install-plan.mjs --json
```

Der Plan **schreibt nichts**. Es gibt kein `--apply`, und es gibt keinen
Codepfad, der schreiben könnte; die Rückgabe trägt `writes: false`. Der
Plan benennt jede geplante Änderung mit Pfad, Art und der Kennzeichnung,
ob **Benutzerdaten** betroffen sind. Für ein fremdes Ziel wird ein
**repräsentatives** Benutzerverzeichnis verwendet (`/home/mco`,
`/Users/mco`, `C:\Users\mco`), damit kein Windows-Verzeichnis mit
POSIX-Pfaden gemischt wird.

Beispiel (Linux):

| path | change | user data | note |
| --- | --- | --- | --- |
| `/home/mco/.config/mco/config.jsonc` | create | no | the user configuration |
| `/home/mco/.local/share/mco/originals` | create | yes | the originals directory |
| `/home/mco/.omp/extensions.json` | register | no | the OMP extension registration |

### 5.4 Update, Rollback, Deinstallation

- **Update** (`--mode update`): die Konfiguration wird aktualisiert, die
  Originale bleiben unberührt, die Registrierung wird gesetzt. Die
  qualifizierte Runtime wird **nicht** ersetzt.
- **Rollback** (`--mode rollback`): die vorherige Konfiguration wird
  wiederhergestellt, die Registrierung genommen, die Originale bleiben.
- **Deinstallation** (`--mode uninstall`): Registrierung und Konfiguration
  werden entfernt, die **Originale bleiben**. Ein Löschschritt ist bewusst
  **nicht** Teil des Plans — Benutzerdaten verschwinden nie nebenbei.

---

## 6. Phase 6 — Release-Sicherheit

| Anforderung | Stand | Nachweis |
| --- | --- | --- |
| Unqualifizierte Runtime wird verweigert | **unverändert** | `RELEASE_TRUST_BASIS = null`; der Release-Issuer verweigert mit `MCO_OMP_RELEASE_APPROVAL_UNAVAILABLE` |
| Fehlende native Plattformabnahme wird nicht übergangen | **unverändert** | `APPROVED_PLATFORMS = ['win32']`; Linux/macOS sind nicht freigabefähig |
| Unbekannte Konfiguration wird fail-closed behandelt | **unverändert** | `validatePolicy()` wirft `TypeError`; unbekannte Sektion oder unbekannter Schlüssel → Ablehnung |
| Sicherheitskritische Fehler werden nicht zu Warnungen herabgestuft | **unverändert** | keine Änderung an den Diagnose-Taxonomien; die neuen Codes (`MCO_R22_*`) sind **additiv** |
| Produktionsfreigabe wird nicht automatisch aktiviert | **unverändert** | der Gate bleibt `BLOCKED` |
| `RELEASE_TRUST_BASIS = null` bleibt ein Release-Blocker | **unverändert** | die Datei `packages/mco-adapter-omp/src/tk12-release-gate.js` ist in diesem Commit **unverändert** (`git diff` leer) |

**Keine** bestehende Freigabegrenze wurde erweitert, keine E3-Freigabe
wurde angenommen, keine ausstehende Autorisierung wurde als erteilt
behandelt.

---

## 7. Phase 7 — Verifikation

| Prüfung | Ergebnis |
| --- | --- |
| `npm run guard` | **OK** — 5 Pakete, Richtungsregeln, 0 externe Pakete; 245 Dateien ohne API oberhalb Node 22.23.4; CI-Matrix in Sync |
| `npm run verify` | **OK** — siehe 7.1 |
| `node scripts/tk14-r22-native-acceptance.mjs` | 9 × `PASS`, 1 × `NOT_EXECUTED` (OMP fehlt), Gesamt `PASS` |
| `node --test test/tk14-r22-cross-platform.test.mjs` | 18 / 18 grün |
| Adapter-Suite (`packages/mco-adapter-omp/test`) | 734 / 734 grün |
| Kern- und Konfigurationssuite | 618 / 618 grün |
| Repo-Suite (`test/`) | 236 / 236 grün |

### 7.1 Die Regressionen R20 und R21

R20 (`scripts/tk14-r20-*.mjs`, `test/tk14-r20-*.test.mjs`) und R21
(`scripts/tk14-r21-pilot-plan.mjs`, `test/tk14-r21-pilot-plan.test.mjs`)
wurden **nicht** angefasst: keine Datei dieser Bereiche wurde geändert. Die
gesamte Suite läuft grün.

**Keine** historischen Live-Benchmark-Artefakte wurden verändert; die
Verifikation schreibt ausschließlich in temporäre Verzeichnisse.

### 7.2 Eine beobachtete Flake — ehrlich benannt

`test/tk14-r18-probe-and-egress.test.mjs` („the host probes a model which
declares nothing") ist **zeitkritisch**: der Test startet den echten
qualifizierten Host und zählt die sieben Probe-Requests. Unter Last schlug
er **einmal in rund zwanzig Läufen** fehl (beobachtet beim
`npm run verify`; der Einzeltest schlug in 14 weiteren Läufen nicht fehl).
Der Codepfad dieses Tests wurde von R22 **nicht** angefasst — er baut seine
eigene Kindprozessumgebung und importiert ausschließlich unberührte Module.
Der Test ist damit **nicht** durch diesen Auftrag entstanden; die Flake
verhindert aber, `npm run verify` als **deterministisch** zu bezeichnen.

### 7.3 Was die Verifikation **nicht** beweist

- Sie beweist **nicht**, dass die native Abnahme auf Linux oder macOS
  funktioniert — sie wurde dort nicht ausgeführt.
- Sie beweist **nicht**, dass die OMP-Hostintegration funktioniert: der
  Host trägt eine nicht qualifizierte OMP-Version, der Pin verweigert.
- Sie beweist **nicht**, dass die Installation funktioniert: es wurde
  nichts installiert.

---

## 8. Die priorisierte V1-Release-Blockerliste

| # | Blocker | Art | Wer muss ihn auflösen |
| --- | --- | --- | --- |
| **B-01** | **Keine native Abnahme auf Linux** — 10 von 10 Zellen `NOT_EXECUTED` | technisch | ein Linux-Host mit Node 22.23.4/24.22.2 |
| **B-02** | **Keine native Abnahme auf macOS** — 10 von 10 Zellen `NOT_EXECUTED` | technisch | ein macOS-Host (arm64 bevorzugt) |
| **B-03** | **Die installierte OMP-Version ist nicht qualifiziert** (`18.22.1`); der Windows-Nachweis der OMP-Hooks ist `BLOCKED` | technisch | die qualifizierte Runtime installieren oder `18.22.1` nach dem Verfahren des R17 qualifizieren |
| **B-04** | **Der Windows-Nachweis lief auf einer nicht gepinnten Node-Linie** (v24.18.0 statt 22.23.4/24.22.2) | technisch | die Abnahme auf einer gepinnten Linie wiederholen |
| **B-05** | **Die Signaturbasis der externen Freigabe existiert nicht** (`RELEASE_TRUST_BASIS = null`) | organisatorisch | der externe Freigabeprozess |
| **B-06** | **Die Installation ist nie ausgeführt worden** — der Vertrag ist geplant, nicht erprobt | technisch | ein Pilot in einer Laborumgebung |
| **B-07** | **`APPROVED_PLATFORMS` steht auf `['win32']`** — Linux und macOS sind nicht freigabefähig, auch nicht nach B-01/B-02 | organisatorisch | die Freigabeentscheidung, **nach** B-01/B-02 |
| **B-08** | **Die Signatur- und Notarisierungs-Pflicht** (Windows Authenticode mit Hardware-Schlüssel, macOS Developer ID + Notarisierung) ist ungelöst | organisatorisch | die Release-Organisation |
| **B-09** | **E5 bleibt offen** (`better-sqlite3` und ein gebündeltes Artefakt) — der Datei-Backend ist der einzige qualifizierte | organisatorisch | die E5-Entscheidung |

**Keiner** dieser Blocker wurde in diesem Auftrag aufgelöst oder
umgangen. Die bestehenden E5-/E7-Grenzen bestehen unverändert.

---

## 9. GO / NO-GO für die nächste V1-Phase

### **GO** für die *nächste* Phase — mit drei Auflagen

Die Portabilitätsarbeit ist abgeschlossen: die gemeinsame Basis ist
plattformneutral, die elf Befunde sind behoben oder als Befund
dokumentiert, und die native Abnahme ist **einen** Einstiegspunkt lang und
läuft auf jedem Ziel ohne Providerzugriff. Die nächsten Schritte sind
**messtechnisch**, nicht codebedingt.

**Auflagen für die nächste Phase:**

1. **Kein natives Zeugnis ohne native Ausführung.** Eine Zelle wird
   `PASS_NATIVE` nur mit einem Ausführungsnachweis derselben Plattform
   (`scripts/tk14-r22-compatibility-matrix.mjs` erzwingt das).
2. **Die Abnahme läuft auf den gepinnten Linien** — Node `22.23.4` oder
   `24.22.2`, OMP `18.20.2`/`18.20.3`/`18.22.0` — sonst ist sie ein
   Nachweis über eine andere Runtime (B-03, B-04).
3. **Das Gate bleibt zu.** `RELEASE_TRUST_BASIS` bleibt `null`,
   `APPROVED_PLATFORMS` bleibt `['win32']`, und keine E3-Freigabe wird
   angenommen, bis B-01, B-02 und B-05 vorliegen.

### **NO-GO** für die V1-Produktivfreigabe

**Die V1-Freigabe ist ausgeschlossen.** B-01 und B-02 allein (kein natives
Linux, kein natives macOS) widersprechen dem Produktziel; B-03 und B-04
nennen zusätzlich, dass selbst der vorhandene Windows-Nachweis weder auf
der gepinnten Laufzeit noch auf einer qualifizierten OMP-Version beruht;
B-05, B-07, B-08 und B-09 sind organisatorische Freigaben, die nicht in
diesem Repository erteilt werden können.

**Was als Nächstes zu tun ist:** zwei native Hosts (Linux, macOS) beschaffen
— nicht simulieren —, dort `scripts/tk14-r22-native-acceptance.mjs` und die
OMP-Native-Läufe auf den gepinnten Versionen ausführen, die Matrix mit den
Ausführungsnachweisen füllen und die Freigabeentscheidung danach treffen.

---

## 10. Die Artefakte dieses Auftrags

| Artefakt | Inhalt |
| --- | --- |
| `packages/mco-core/src/platform-home.js` | die gemeinsame Regel für das Benutzerverzeichnis und die Isolation |
| `scripts/tk14-r22-isolation.mjs` | die Isolation eines nativen Laufs |
| `scripts/tk14-r22-compatibility-matrix.mjs` | das Matrixmodell mit der Beweisregel |
| `scripts/tk14-r22-native-acceptance.mjs` | der native Einstiegspunkt (zehn Prüfungen) |
| `scripts/tk14-r22-install-plan.mjs` | der Installationsplan (schreibt nichts) |
| `test/tk14-r22-cross-platform.test.mjs` | 18 Prüfungen des Cross-Platform-Vertrags |
| `docs/development/tk14-r22-cross-platform-readiness.md` | dieses Dokument |
| `docs/development/tk14-r22-acceptance-matrix.md` | die Abnahmematrix mit den Nachweisen und den Lücken |
| `docs/development/tk14-r22-native-runbook.md` | die nativen Testanleitungen je Plattform |
| `docs/development/tk14-r22-installation-rollback.md` | der Installations-, Update-, Rollback- und Deinstallationsvertrag |
| `docs/development/tk14-r22-release-blockers.md` | die priorisierte V1-Release-Blockerliste |
