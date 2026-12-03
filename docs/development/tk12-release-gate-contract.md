# TK-12 — Release-Gate-Provenienz: Bedrohungsmodell und Freigabevertrag

Issue #24 / #25. Branch `feat/tk12-host-integration`.

**Status: Produktionsgate GESCHLOSSEN (`BLOCKED`).** Der Quellcode enthält
eine echte OMP-Extension und einen prozessgebundenen Freigabemechanismus.
Der Mechanismus beweist die Bindung an den *laufenden* OMP-Prozess, die
Session, die Runtime-Version und die Plattform. Er beweist **nicht**, dass die
Binary das geprüfte Release-Artefakt ist, und er ersetzt die unabhängige
Sicherheitsfreigabe nicht.

Zwei Voraussetzungen für die produktive Aktivierung fehlen **heute** und
werden nicht simuliert:

1. die **externe Release-Freigabe** (eine signierte Attestierung über das
   geprüfte Release-Artefakt) — der Aussteller dafür existiert nicht;
2. die **Binärvertrauensbasis** — der laufende OMP-Prozess kann seine eigene
   Version nicht belegen (`process.versions.omp` ist in OMP 18.20.2 nicht
   gesetzt, der Host läuft auf Bun).

Ohne beide bleibt die produktive Aktivierung `BLOCKED`. Der isolierte
Laborbetrieb ist technisch getrennt und wird unten beschrieben.

---

## 1. Bedrohungsmodell

| Bedrohung | Fail-closed-Verhalten jetzt |
| --- | --- |
| Synthetische Evidenz (`gate.attest(evidence)`) | Das Produktionsgate akzeptiert ausschließlich eine Capability aus `tk12-release-gate.js`. Der TK-11-Inhalts-Gate ist nur mit `mode:'laboratory'` benutzbar und wird vom Produktionspfad nicht erreicht. |
| Öffentliche Capability-Ausstellung | Die Extension exportiert **keine** Minting-Funktion. Eine Capability entsteht nur durch einen markierten Aussteller. Der Release-Aussteller verweigert (keine externe Freigabe), der Labor-Aussteller nur in der markierten Laborumgebung. |
| Ungebundene Freigabe | Das Freigabeobjekt wird **geprüft**: Policy, gepinnte Version, bekannte Autorität und genau eine der beiden Formen (fertige Capability oder Session-Bindung). Eine ungebundene Freigabe wird mit `MCO_OMP_RELEASE_APPROVAL_INVALID` abgelehnt. |
| Wiederverwendung aus einem anderen Lauf | Die Capability ist an `processId`, `sessionId`, `ompVersion`, `platform`, `arch` und eine zufällige `nonce` gebunden. Die Nonce ist **einmalig**: sie wird beim Öffnen verbraucht. |
| Nachweis aus einer anderen OMP-Version | Exakte Labor-Pin-Version `18.20.2`; Abweichung → `MCO_OMP_RELEASE_RUNTIME_MISMATCH`. |
| Beliebige OMP-Version ohne Nachweis | Der laufende Prozess muss die Version **belegen** können. Ohne Beleg → `MCO_OMP_RELEASE_RUNTIME_UNPROVEN`. Es wird nie eine Version *angenommen*. |
| Falsche Plattform / Architektur | Nicht geprüft | Nur `win32` ist freigegeben; alles andere → `MCO_OMP_RELEASE_PLATFORM_UNSUPPORTED`. |
| Strukturierte Nachahmung der Capability | `WeakSet`-Brand des TK-11-Gates beweist nur Factory-Herkunft | Capabilities sind in einer `WeakSet` des Release-Gates registriert; eine Kopie ist keine Capability. |
| Fehlende Evidenz | `EVIDENCE_MISSING` / `EVIDENCE_INVALID` | Das Produktionsgate startet `UNVERIFIED` und bleibt geschlossen. |
| Erneutes `admit()` nach `revoke()` | Der Widerruf war endgültig: ein zweites `admit()` öffnet das Gate **nicht** wieder (`MCO_OMP_RELEASE_REVOKED`). |
| Fremde Autorität am Gate | Eine Labor-Capability öffnet ein Release-Gate **nicht**: `MCO_OMP_RELEASE_AUTHORITY_MISMATCH`. |
| Capability in einer zweiten Instanz | Die Nonce ist verbraucht: `MCO_OMP_RELEASE_CAPABILITY_REUSED`. Eine zweite Capability für dasselbe Gate: `MCO_OMP_RELEASE_INSTANCE_MISMATCH`. |
| Sessionwechsel im selben Prozess | Nicht erkannt | `check(sessionId)` wird **pro Tool-Result** ausgewertet; eine andere Session widerruft. |
| Subagent übernimmt den Hauptagenten | `ctx.agent.kind` war nur Adapter-Filter | Der Extension-Factory verweigert die Zulassung eines Subagenten (`MCO_OMP_SUBAGENT_NOT_ADMITTED`); kein Store wird geöffnet. |
| `session_shutdown` wird nicht zugestellt | Cleanup galt als garantiert | Der Shutdown-Pfad ist best effort; der Wiederanlauf über `lifecycle.open()` ist der kompensierende Mechanismus. |
| **Synthetische Laborumgebung** (`env`/`marker` als Parameter) | Der Aussteller nahm ein beliebiges `env`-Objekt entgegen | `createOmpLaboratoryIssuer()` nimmt **keine Optionen** mehr. Die Umgebung wird ausschließlich aus `process.env` des laufenden OMP-Prozesses gelesen. Ein übergebenes `env` wird ignoriert: `MCO_OMP_LAB_NOT_ISOLATED`. |
| **Nur vorhandene Umgebungsvariable** (keine echte Isolation) | Marker plus Name genügten | Das isolierte Laborheim muss ein **existierendes Verzeichnis** sein und darf nicht der produktive Standard-Store sein. `validateIsolatedLaboratoryStore()` prüft den Store-Pfad gegen den produktiven Standard-Store: `MCO_OMP_LAB_STORE_IS_PRODUCTIVE`. |
| **Produktiver Standard-Store unter Laborautorität** | Die Extension nutzte den Plattform-Default | Die Laborautorität verlangt einen **expliziten, validierten** isolierten Store (`options.storeDirectory` **und** `options.createStore`). Ohne ihn: `MCO_OMP_LAB_STORE_REQUIRED`. |
| **Race zwischen Initialisierung und Shutdown** | Der Store konnte nach dem Shutdown geöffnet werden | Die Extension hat eine Zustandsmaschine (`idle → initializing → open → closing → closed`) mit einer **Barriere**: der Shutdown schließt sie synchron, wartet auf eine laufende Initialisierung und lässt deren Backend sofort wieder freigeben. Kein Store wird nach dem Shutdown geöffnet: `MCO_OMP_INIT_CLOSED`. |
| **Live-Versionsmarker widerspricht der Freigabe** | `18.99.1` unter Pin `18.20.2` öffnete das Labor-Gate | Ein vorhandener Live-Marker muss **exakt** der gepinnten Version entsprechen — für **beide** Autoritäten. Nur ein *fehlender* Marker darf im isolierten Labor über die dokumentierte Labor-Assertion verfügen. `MCO_OMP_RELEASE_RUNTIME_MISMATCH`. |
| **Unbestätigte Werkzeugregistrierung** | Ein fehlendes oder werfendes `getAllTools()` galt als bestätigt | Der **Host-Katalog** ist der einzige akzeptierte Nachweis. Ein fehlender, nicht lesbarer oder kein Werkzeug enthaltender Katalog lässt die Registrierung **unbestätigt** und den Mutationspfad im Bypass: `MCO_OMP_RESTORE_TOOL_NOT_REGISTERED`. |
| **Store-Isolation nur über die Lock-Datei** | Ein kurzzeitig geöffneter Store hinterließ keine `.mco.lock` | Der native Runner vergleicht den **realen Inhalt** eines vorab angelegten Benutzer-Stores vor und nach dem gesamten Test **und** beobachtet ihn live, während die Kinder laufen. `host.store-isolation` und `host.store-isolation-live`. |
| **Deklarierter Store und geöffneter Store waren unabhängig** | `options.storeDirectory` wurde textuell geprüft, die injizierte `createStore`-Factory wählte ihr **eigenes** Verzeichnis. Eine Factory, die den Pfad ignorierte und den produktiven Standard-Store öffnete, bestand jede Prüfung. | Die Extension **bindet** beide aneinander: sie validiert den Pfad **kanonisch** (Junction und symbolischer Link werden aufgelöst), übergibt **diesen** kanonischen Pfad an die Factory und prüft anschließend das Verzeichnis, das der zurückgegebene Handle **tatsächlich** geöffnet hat. Ein abweichender oder unbenannter Store wird freigegeben und verweigert: `MCO_OMP_LAB_STORE_NOT_ISOLATED`. |
| **Zwei gleichzeitige `session_shutdown`-Ereignisse** | Jeder Shutdown-Handler löste die Settlement sofort auf — auch der zweite, während der erste noch lief. `report.settled` antwortete, **während** die Initialisierungs-/Cleanup-Barriere noch abgearbeitet wurde. | Die Settlement deckt die **ganze Barriere** ab: sie wird erst aufgelöst, wenn die laufende Initialisierung beendet und die Spülung sowie die Freigabe versucht wurden. Ein gleichzeitiger zweiter Shutdown **wartet** auf den laufenden, statt die Settlement aufzulösen. |

---

## 2. Freigabevertrag

### 2.1 Vertrauenswürdige Runtime- und Versionsinformationen

* **Vertrauenswürdig:** die Runtime-Identität des *laufenden* Prozesses:
  `process.pid`, `process.platform`, `process.arch` und — wenn der Host sie
  meldet — `process.versions.omp`.
* **Belegpflichtig:** die Versionsangabe des laufenden Prozesses. In OMP
  18.20.2 (Bun) meldet der Host **keine** Version; `ompRuntimeVersionProof()`
  liefert dann `proven: false`. Der Release-Aussteller verweigert in diesem
  Zustand. Der Labor-Aussteller trägt stattdessen eine
  `laboratory-assertion`; ein *widersprechender* Live-Marker widerruft auch
  sie.
* **Pinned:** exakt `omp/18.20.2`. Kein Bereich, kein `18.20.x`, kein `>=`.
  Ein OMP-Update invalidiert die Freigabe, bis sie neu geprüft wurde. Die
  vorherige Laborversion `18.20.1` wird **nicht** mitzugelassen: ihre
  Capability wird mit `MCO_OMP_RELEASE_RUNTIME_MISMATCH` abgewiesen.
* **Nicht vertrauenswürdig:** eine separat gestartete `omp --version`-Abfrage.
  Sie belegt die installierte Binary, nicht den laufenden Prozess. Der
  native Runner verwendet sie nur als Vorfilter; die Extension selbst
  vergleicht die Fähigkeit mit der **laufenden** Runtime.

### 2.2 Die zwei Autoritäten

| Autorität | Aussteller | Reich | Status |
| --- | --- | --- | --- |
| `release` | `createOmpReleaseIssuer()` | nur mit externer Release-Freigabe | **verweigert** (`MCO_OMP_RELEASE_APPROVAL_UNAVAILABLE`) |
| `laboratory` | `createOmpLaboratoryIssuer()` | nur in der markierten Laborumgebung | aktiv, öffnet ausschließlich Labor-Gates |

* Die **Release-Freigabe** braucht eine Vertrauensbasis
  (`RELEASE_TRUST_BASIS`), die in diesem Repository `null` ist. Der
  Aussteller verweigert deshalb jede Ausstellung. Der Release-Prozess
  liefert die Vertrauensbasis nach; er bekommt keinen Umweg.
* Die **Labor-Autorität** ist der ausdrücklich gekennzeichnete, isolierte
  Offline-Betrieb. Ihr Aussteller prüft Marker (`MCO_TK12_LAB_ALLOW`) und
  isoliertes Laborheim (`PI_CODING_AGENT_DIR`) **im Trust-Boundary**, nicht
  im Aufrufer. Sie ist damit keine allgemeine Produktionsfreigabe-API:
  eine Labor-Capability öffnet ein Release-Gate nie.

### 2.3 Bindung an den tatsächlich aktiven OMP-Prozess

| Feld | Quelle im Erzeuger | Prüfung im Verbraucher |
| --- | --- | --- |
| `processId` | `process.pid` des OMP-Prozesses | gegen `process.pid` des laufenden Prozesses |
| `sessionId` | `ctx.sessionManager.getSessionId()` | gegen die Session des aktuellen `tool_result`/`execute`-Kontextes |
| `ompVersion` | gepinnte Laborversion `18.20.2` | gegen die gepinnte Version **und** gegen den Live-Marker, falls vorhanden |
| `platform` / `arch` | `process.platform` / `process.arch` | gegen den laufenden Prozess |
| `nonce` | `randomBytes(16)` je Ausstellung | Einmalverwendung: die Nonce wird beim Öffnen verbraucht und ist danach für **jedes** Gate dieses Prozesses gesperrt |
| `authority` | Aussteller | gegen die Autorität des Gates |

### 2.4 Invalidierende Änderungen

Die Freigabe wird widerrufen, wenn:

* die OMP-Version von der gepinnten Version abweicht,
* die laufende Runtime ihre Version nicht mehr belegen kann (Release-Autorität),
* die Plattform oder Architektur nicht freigegeben ist,
* die Session wechselt,
* der Prozess nicht mehr derselbe ist,
* die Capability eine unbekannte Policy-Version trägt,
* die Capability eine fremde Autorität trägt,
* die Capability bereits verbraucht ist,
* die Store-Recovery fehlschlägt,
* der Purge nicht bestätigt werden kann,
* `close()` beginnt (der Shutdown schließt das Gate),
* ein Aufrufer `revoke()` aufruft.

Ein Widerruf ist **endgültig**: `admit()` öffnet das Gate danach nicht
wieder.

### 2.5 Abwehr gegen manipulierte oder fehlende Nachweise

* **Fehlend:** `UNVERIFIED` → geschlossen.
* **Manipuliert / strukturell:** `CAPABILITY_INVALID` → geschlossen.
* **Falsche Version:** `RUNTIME_VERSION_MISMATCH` → geschlossen.
* **Version nicht belegbar:** `RUNTIME_UNPROVEN` → geschlossen.
* **Falsche Plattform:** `PLATFORM_UNSUPPORTED` → geschlossen.
* **Falscher Prozess:** `PROCESS_MISMATCH` → geschlossen.
* **Falsche Session:** `SESSION_MISMATCH` → geschlossen.
* **Unbekannte Policy:** `POLICY_VERSION_MISMATCH` → geschlossen.
* **Fremde Autorität:** `AUTHORITY_MISMATCH` → geschlossen.
* **Verbrauchte Capability:** `CAPABILITY_REUSED` → geschlossen.
* **Fremde Instanz:** `INSTANCE_MISMATCH` → geschlossen.
* **Nach Widerruf:** `REVOKED` → geschlossen.

Es gibt keinen Pfad, auf dem ein Fehler als `PASS` interpretiert wird.

---

## 3. Was dieses Gate **nicht** beweist

1. **Keine Binär-Attestierung.** Die Fähigkeit beweist nicht, dass
   `omp.exe` das geprüfte Release-Artefakt ist. Ein Digest-Pinning der
   Binary ist eine offene Maßnahme des Release-Prozesses.
2. **Keine kryptografische Signatur.** Es existiert kein Schlüssel und keine
   Signaturprüfung; die Bindung ist prozess- und sessionlokal.
3. **Kein Ersatz für die native Abnahme.** C1–C11 und die Durable-Checks
   bleiben eigenständige Nachweise.
4. **Kein Ersatz für die menschliche Freigabe.** Der Code stellt den
   Mechanismus bereit; die Entscheidung bleibt außerhalb des Repositories.
5. **Linux/macOS bleiben `NOT_EXECUTED`.** Die Plattform-Allowlist enthält
   nur `win32`.

---

## 4. Implementierung und Negativtests

| Datei | Rolle |
| --- | --- |
| `packages/mco-adapter-omp/src/tk12-release-gate.js` | Autoritäten, Capability, Gate-Lifecycle, Revocation |
| `packages/mco-adapter-omp/src/tk12-laboratory-authority.js` | Labor-Aussteller und Labor-Freigabeobjekte (keine Produktionsfreigabe) |
| `packages/mco-adapter-omp/src/tk12-omp-extension.js` | Produktions-Extension-Factory, Freigabeprüfung, Toolregistrierung, `tool_result`, Shutdown |
| `packages/mco-adapter-omp/src/tk12-reference-adapter.js` | Adapter mit Produktions-/Labor-Trennung, Freigabe- und Patch-Trennung |
| `packages/mco-adapter-omp/src/tk11-safe-mode.js` | TK-11-Patch-Produzent (`content`/`details`) |
| `packages/mco-adapter-omp/test/tk12-release-gate.test.mjs` | Negativtests des Gates |
| `packages/mco-adapter-omp/test/tk12-laboratory-authority.test.mjs` | Trennung Testbefugnis / Release-Befugnis |
| `packages/mco-adapter-omp/test/tk12-omp-extension.test.mjs` | Host-Integrationsvertrag der Extension |
| `packages/mco-adapter-omp/test/tk12-store-isolation.test.mjs` | Sentinel-Nachweis: kein Benutzer-Store wird geöffnet |
| `packages/mco-adapter-omp/test/tk12-omp-host-integration.test.mjs` | Fail-closed-Verhalten und Evidenzregeln des nativen Runners |
| `scripts/tk12-omp-host-integration.mjs` | native Host-Integrationsprüfung (OMP 18.20.2, Windows-Labor) |
| `packages/mco-adapter-omp/test/tk12-final-gate-lifecycle.test.mjs` | die fünf Negativnachweise der Abschluss-Tranche (Labor-Autorität, Shutdown-Race, Versionsprüfung, Werkzeugregistrierung, Store-Isolation) |

Die Negativtests decken ab: strukturelle Nachahmung, falsche Session,
falscher Prozess, falsche Version, unapproved Plattform, unbekannte Policy,
fehlende Versionsidentität, fremde Autorität, verbrauchte Capability, fremde
Instanz, erneutes `admit()` nach Widerruf, abweichende Session zur Laufzeit,
expliziter Widerruf, fehlende oder ungebundene Toolregistrierung, fehlender
Patch-Mechanismus, Subagent-Zulassung, fehlende Session-ID, Store-Open-Fehler,
unbestätigter Purge und Fehler beim Backend-Release.

Die fünf Negativnachweise der Abschluss-Tranche (Finding 1–5 des
unabhängigen Security-Reviews des Patches `057d6a8..978c4ff`) stehen in
`packages/mco-adapter-omp/test/tk12-final-gate-lifecycle.test.mjs`:

| # | Befund | Nachweis |
| --- | --- | --- |
| 1 | Labor-Autorität absichern | eine synthetisch übergebene `env`-Umgebung stellt **keine** Capability aus; das Laborheim muss ein existierendes Verzeichnis sein; der produktive Standard-Store wird als Labor-Store verweigert (`MCO_OMP_LAB_STORE_IS_PRODUCTIVE`) |
| 2 | Shutdown-/Initialisierungs-Race | ein verzögertes `createStore()` mit konkurrierendem `session_shutdown`: keine nachträgliche Zulassung (`MCO_OMP_INIT_CLOSED`), kein wieder geöffneter Store, die spät gelieferte Backend-Ressource wird freigegeben |
| 3 | Versionsprüfung vor Admission | eine Live-Version `18.99.1` bei erwartetem OMP `18.20.2` verweigert die Zulassung sofort (`MCO_OMP_RELEASE_RUNTIME_MISMATCH`) und öffnet keinen Store |
| 4 | Werkzeugregistrierung streng nachweisen | ein fehlender, werfender oder das Werkzeug nicht enthaltender `getAllTools()`-Katalog lässt die Registrierung unbestätigt und den Mutationspfad im Bypass |
| 5 | Store-Isolation belastbar prüfen | der vorab angelegte Benutzer-Store wird vor und nach dem gesamten Test **und** live während des Laufs verglichen; ein nur kurzzeitig geöffneter oder veränderter Benutzer-Store wird erkannt |

### 4.1 Was die Abschluss-Tranche **nicht** ändert

* Die **fehlende Garantie des nativen OMP-Shutdown-Callbacks** bleibt
  dokumentiert: `session_shutdown` ist eine Notification ohne Zusage. Der
  Shutdown-Pfad ist best effort.
* Der **Crash-Recovery-Pfad** ist nicht abgeschwächt: `lifecycle.open()`
  führt den Recovery-Pass weiterhin vor der ersten Schreiboperation aus,
  und die Barriere der Abschluss-Tranche beendet nur die *race* zwischen
  Initialisierung und Shutdown — nicht die Wiederaufnahme nach einem
  abrupten Prozessende.
* Die **produktive Aktivierung bleibt `BLOCKED`**: der Release-Aussteller
  verweigert weiterhin, weil die externe Release-Freigabe und die
  Binärvertrauensbasis fehlen.

### 4.2 Wirksamkeitsnachweis der fünf Korrekturen

`scripts/tk12-final-gate-effectiveness.mjs` nimmt **jede** der fünf
Korrekturen einzeln zurück (Reverse-Patch im Arbeitsbaum) und führt
danach den gezielten Negativnachweis aus. Der Nachweis **muss** dann
fehlschlagen: ein Negativnachweis, der die Rücknahme seiner Korrektur
übersteht, beweist nichts. Das Skript stellt den Arbeitsbaum danach
wieder her und committet nichts.

```bash
node scripts/tk12-final-gate-effectiveness.mjs
```

Erwartete Ausgabe:

```text
finding-1        CAUGHT       the negative proof failed without the fix (...)
finding-2        CAUGHT       the negative proof failed without the fix (...)
finding-3        CAUGHT       the negative proof failed without the fix (...)
finding-4        CAUGHT       the negative proof failed without the fix (...)
finding-5        CAUGHT       the negative proof failed without the fix (...)
finding-5-native CAUGHT       the negative proof failed without the fix (...)
EFFECTIVENESS PASS
```
