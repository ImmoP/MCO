# TK-14-R9 — Native OMP 18.20.3 Qualification

**Date:** 16.11.2026  
**Branch:** `feat/tk13-pi-adapter`  
**Base commit:** `fee7316`  
**Platform:** Windows x64, Node v24.18.0  
**Installed OMP:** `C:/Users/researcher/AppData/Local/omp/omp.exe`, `omp/18.20.3`  
**SHA-256:** `753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`

## 1. Ergebnis

**GO für OMP 18.20.3 unter Windows.** Die native Qualifikation gegen die
bereits installierte OMP 18.20.3 besteht. Das Release-Gate akzeptiert
18.20.2 und 18.20.3 ausdrücklich; alle anderen Versionen bleiben
fail-closed abgewiesen.

Die Aussage gilt **nur für Windows x64**. Linux und macOS bleiben
`NOT_EXECUTED`.

## 2. Relevante Unterschiede 18.20.2 → 18.20.3

Die OMP-Binary enthält den eingebetteten Changelog `## [18.20.3] - 2026-11-16`.
Der Vorherige Build liegt als `omp.exe.1794821490383.23360.0.bak` vor und
meldet `omp/18.20.2`.

Für MCO relevante Verhaltensänderungen wurden **keine** gefunden:

| Fläche | Befund |
| --- | --- |
| `tool_result` | Hook-Ereignis und Patchform unverändert |
| Hook-/Tool-Registrierung | `api.on`, `api.registerTool`, `api.getAllTools` unverändert |
| Session-Bindung | `ctx.sessionManager.getSessionId()` unverändert |
| Tool-Result-Patching | `content`, `details`, `isError` unverändert |
| Restore-Tool | `mco_restore_original` unverändert |
| Readiness | identischer Platzhalter bei überwachtem Dienst mit `ready`-Block |
| Wall-Time-Notice | `\n\nWall time: N.NN seconds` unverändert |
| Host-Kompaktierung | keine MCO-Änderung; MCO greift nicht in `session.compacting` ein |

Der Changelog nennt unter anderem Browser-Koordinaten, `bash.patterns`,
`bash.allowedEnvVars`, Subagent-Pinning, `--offline` und den Wegfall von
`seance`. Diese Bereiche berühren den MCO-Vertrag nicht.

Die Aussage basiert auf dem eingebetteten Changelog, der installierten
18.20.3-Dokumentation und den nativen Abnahmeläufen. Ein Quellcode-Diff der
beiden OMP-Versionen war nicht verfügbar.

## 3. Native Ergebnisse gegen OMP 18.20.3

Alle Läufe nutzten den echten installierten OMP-Host, einen Loopback-Mock
auf `127.0.0.1`, isolierte Agent-Heims und isolierte Stores. Es gab keine
Provider-Aufrufe, keine Neuinstallation und keine neue E3-Freigabe.

| Prüfung | Ergebnis |
| --- | --- |
| Native Hostintegration | **PASS** — 18/18 Checks, `OVERALL PASS` |
| Native Restore-Abnahme | **PASS** — 16 PASS, 0 FAIL, 0 BLOCKED |
| Native Contracts C1–C11 | **PASS** — 11 PASS, 0 FAIL, 0 BLOCKED |
| Durable-Checks | **PASS** — 11/11 PASS |
| Native Multi-Original-Abnahme | **PASS** — 7/7 Checks; 5 Originale, 3 Referenzen, bytegenau |
| Multi-Original-Regressionen | **PASS** — 14/14 Tests |
| R3-Offline-Abnahme | **PASS** — 3/3 Arme |
| R4-Offline-Abnahme | **PASS** — alle Checks |
| Kontrollierte Vergleichbarkeit | **PASS** — 11/11 Checks; 39 325 → 6 476 Byte (−83,53 %) |
| Readiness-Reproduktion | **PASS** — Platzhalter nur mit `ready`-Block |
| Tool-Call-Stabilität | **PASS** — Readiness-Zustand `starting`, Timeout wie erwartet |
| Wall-Time-Verhalten | **PASS** — keine Notice in den gemessenen Runs; Notice-Logik unverändert |

Die native Hostintegration umfasst unter anderem Extension-Ladung,
Restore-Tool-Registrierung und -Angebot, Session-Aufnahme, Store-Öffnung,
Tool-Result-Mutation, Secret-Freiheit, Restore-Ausführung und
-Integrität, Purge-Bestätigung, Backend-Release, Crash-Recovery sowie
Store-Isolation.

## 4. Release-Gate

Vorher:

```js
export const APPROVED_OMP_VERSION = '18.20.2';
```

Nachher:

```js
export const APPROVED_OMP_VERSIONS = Object.freeze(['18.20.2', '18.20.3']);
```

- 18.20.2 bleibt unterstützt.
- 18.20.3 ist zusätzlich unterstützt.
- Kein Wildcard, kein `18.20.x`-Range.
- `18.20.0`, `18.20.1`, `18.20.4` und andere Versionen werden mit
  `MCO_OMP_RELEASE_RUNTIME_MISMATCH` abgewiesen.
- Der native Runner verwendet dieselbe explizite Liste.
- Die Laborfreigabe nennt die Version ausdrücklich; der Host-Runner reicht
  die von ihm geprüfte Version an das Fixture weiter.

## 5. Regressionen

| Lauf | Ergebnis |
| --- | --- |
| `npm run guard` | **PASS** — 5 Pakete, 187 Dateien, CI-Matrix synchron |
| `npm run verify` | **PASS** — 93 Testdateien, 1 434 Tests, 0 Fehlschläge |
| Gate-/Authority-/Extension-/Runner-Tests | **PASS** — 71/71 |

## 6. Verbleibende Risiken

- **Linux/macOS:** nicht getestet. Die Windows-Evidenz ist kein
  Linux-/macOS-Nachweis. Die Plattform-Allowlist bleibt `win32`.
- **Kein Binär-Digest-Pinning im Gate:** das Gate bindet weiterhin an
  Runtime, Prozess, Session, Plattform und Architektur, beweist aber nicht,
  dass die laufende Binary das geprüfte Release-Artefakt ist.
- **Release-Autorität bleibt geschlossen:** `RELEASE_TRUST_BASIS` ist weiterhin
  `null`; die produktive Aktivierung bleibt `BLOCKED`.
- **Host-Kompaktierung:** MCO registriert keinen Eingriff in
  `session.compacting`; Schwellenwerte und Kontextgrößen bleiben für den Host
  undurchsichtig.
- **Wall-Time-Notice:** hostabhängig und zeitabhängig. Der Round-Trip bleibt
  bytegenau; der Payload-Vergleich führt eine Notice als benannten Zustand.
- **OMP-18.20.3-Changelog statt Quellcode-Diff:** nicht verifizierbare
  interne Änderungen ohne beobachtete Verhaltensabweichung sind nicht
  ausgeschlossen.

## 7. Reproduktion

```powershell
$omp = "$env:LOCALAPPDATA\omp\omp.exe"
& $omp --version

npm run guard
npm run verify

node scripts/tk12-omp-host-integration.mjs --omp $omp
node scripts/tk12-omp-native-restore.mjs --omp $omp
node scripts/tk12-omp-native-contracts.mjs --omp $omp --verbose
node scripts/tk14-r8-native-multi-original.mjs --omp $omp
node --test packages/mco-adapter-omp/test/tk14-multi-original-restore.test.mjs
node scripts/tk14-r3-offline-acceptance.mjs --omp=$omp
node scripts/tk14-r4-offline-acceptance.mjs --omp=$omp
node scripts/tk14-r8-controlled-comparability.mjs --omp=$omp
node scripts/tk14-r5-readiness-repro.mjs --omp $omp
node scripts/tk14-r6-tool-call-probe.mjs --omp $omp
```

Kein Push, kein Merge, keine GitHub Actions, keine Neuinstallation.
