# TK-14 / R23 — Native Platform Qualification

**Datum:** 18.11.2026  
**Ausgangscommit:** `08bded63e990d0b39dd78a06c97b9513fc126670`  
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` unverändert

## Ergebnis

| Plattform | Native Ergebnis | Host | Node / npm | OMP |
| --- | --- | --- | --- | --- |
| Windows | **10 PASS_NATIVE, 0 FAIL_NATIVE, 0 BLOCKED** mit qualifiziertem OMP 18.22.0 | Windows 11 Pro `10.0.26200`, x64 | `v24.18.0` / `12.0.2` | `18.22.0`, SHA-256 `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7` |
| Linux | **NOT_EXECUTED** | kein nativer Linux-Host verfügbar | nicht erhoben | nicht erhoben |
| macOS | **NOT_EXECUTED** | kein nativer macOS-Host verfügbar | nicht erhoben | nicht erhoben |

Kein WSL-, Container- oder VM-Ergebnis wurde als Plattformnachweis verwendet.

## Reproduzierbarer Quellstand

Der R23-Einstiegspunkt `scripts/tk14-r23-native-qualification.mjs` erfasst:

- den vollständigen Commit `08bded63e990d0b39dd78a06c97b9513fc126670` und das
  Feld `baseCommitMatched`;
- SHA-256 über jeden geänderten und unversionierten Arbeitsbaum-Dateiinhalt
  (normalisierte Pfade, Inhaltsgrenzen);
- `package-lock.json`: 1.612 Bytes, SHA-256 `3224ad3402636c0dd51bd45e3a226a31718f8122e95939c59a1212545262c8f7`;
- optional ein lokales Git-Bundle samt vollständigem SHA-256; das Bundle wird
  mit `git bundle verify` geprüft und muss denselben Commit transportieren.

Der geprüfte Lauf enthielt die R23-Arbeitsänderungen und war deshalb korrekt als
`clean: false` gekennzeichnet.

Der R23-Commit ist die Fortschreibung des Ausgangscommits `08bded6`; nach
dem Commit ist `baseCommitMatched` erwartungsgemäß `false`. Das lokale
Git-Bundle `artifacts/mco-r23-r23.bundle` transportiert den R23-Commit; sein
SHA-256 wird im Manifest geführt und mit `git bundle verify` geprüft. Der
Manifest-Commit ist die jeweils aktuelle `HEAD` und deshalb im Bericht nicht
als feste Zahl eingetragen.

## Sandbox- und Pfadnachweis

Jeder Kindprozess erhält ein explizites temporäres Benutzerverzeichnis.
`HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `HOMEDRIVE`, `HOMEPATH` und
alle XDG-Per-User-Pfade werden aus der Elternumgebung entfernt und auf die
Sandbox gelegt. Pi verwendet jetzt denselben Mechanismus wie OMP.

Der Windows-Lauf protokollierte diese effektiven Pfadarten unter einem
`%TEMP%\mco-r23-*`-Root:

| Ziel | Effektive Form |
| --- | --- |

| Home | `<root>\user\UserProfile` |
| Config | `<root>\user\AppData\Roaming` |
| Store | `<root>\user\AppData\Local\mco\originals` |
| Ledger | `<root>\ledger` |
| Projekt | `<root>\project` |

Der OMP-Host- und Egress-Preflight lief **vor** der Produkt-Abnahme:
Host-Runtime nach **Version und Digest** qualifiziert, Provider-Transport
ausschließlich `127.0.0.1`, keine vererbten Provider-Zugangsdaten,
`RELEASE_TRUST_BASIS = null`.

`assertSandboxPaths()` löst den tiefsten existierenden Vorfahren mit
`realpathSync.native()` auf. Symlink- und Windows-Junction-Aliase außerhalb
der Sandbox werden vor Schreibzugriffen mit `MCO_R23_SANDBOX_ESCAPE`
verweigert. Die Junction-Prüfung lief auf Windows nativ PASS.

Die Sandbox wird nach dem Lauf rekursiv entfernt; die protokollierten Pfade
belegen deshalb die **effektiven** Schreibziele des Laufs, nicht einen
aufbewahrten Artefaktbaum. Das aufbewahrte Artefakt ist das JSON-Ergebnis.

## Zehn native Funktionsnachweise

| # | Prüfung | Windows |
| ---: | --- | --- |
| 1 | Kompression und Bypass | `PASS_NATIVE` |
| 2 | Byte-identisches Restore | `PASS_NATIVE` |
| 3 | Session- und Authority-Isolation | `PASS_NATIVE` |
| 4 | Store und Journal | `PASS_NATIVE` |
| 5 | Paralleler Ledger-Zugriff | `PASS_NATIVE` |
| 6 | Cancellation und Abort | `PASS_NATIVE` |
| 7 | Konfigurationsauflösung | `PASS_NATIVE` |
| 8 | Sicheres Schreiben und Rollback | `PASS_NATIVE` |
| 9 | OMP-Hooks und Provider-Transport | `PASS_NATIVE` mit OMP 18.22.0 |
| 10 | Multi-Original-Restore | `PASS_NATIVE` |

Provider-Transport verwendete ausschließlich `127.0.0.1`. Ohne Budgetpermit
wurde kein Socket geöffnet. Der OMP-Hostlauf prüfte Extension-Laden,
Store-Persistenz, Recovery, Restore, Purge, Lockfreigabe und die live
beobachtete Unversehrtheit des isolierten Default-Stores.

## OMP-Runtime-Qualifikation

| Plattform | Binary | Version | SHA-256 | Host-/Egress-Ergebnis | Qualifikation |
| --- | --- | --- | --- | --- | --- |
| Windows | `.runtime/omp/18.22.0/omp.exe` | `18.22.0` | `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7` | PASS | **qualifiziert** |
| Windows | `%LOCALAPPDATA%\omp\omp.exe.*.bak` | `18.22.1` | `d63d0633e1f30e8ec2c0ec5ee7b89ffb81380229595f5c5fda0b668feee22b88` | `BLOCKED` — `MCO_RUNTIME_VERSION_NOT_QUALIFIED` | **nicht qualifiziert** |
| Windows | `%LOCALAPPDATA%\omp\omp.exe` | `18.22.2` | `bab49acf7e0bca6fc98213b1f9f21bc7bfdb5070afa52eb494ec400337395848` | `BLOCKED` — `MCO_RUNTIME_VERSION_NOT_QUALIFIED` | **nicht qualifiziert** |
| Linux | — | — | — | `NOT_EXECUTED` | nicht qualifiziert |
| macOS | — | — | — | `NOT_EXECUTED` | nicht qualifiziert |

OMP 18.22.1 wurde ausdrücklich separat geprüft. Der Preflight verweigert sie
**vor** dem Hostlauf, weil die Runtime-Allowlist nur `18.20.2`, `18.20.3` und
`18.22.0` kennt; R23 erweitert die Freigabeautorität oder Runtime-Registry
nicht. OMP 18.22.2 war auf dem Host vorhanden, aber ebenfalls nicht
qualifiziert. Keine Installation und kein Update wurde ausgelöst.

## Node-Kompatibilitätsmatrix

| Plattform | Node | npm | native R23 checks | OMP-Kombination |
| --- | --- | --- | --- | --- |
| Windows x64 | `24.18.0` | `12.0.2` | 10/10 PASS mit OMP 18.22.0 | **qualifiziert für diesen R23-Lauf**, aber nicht die in R22 gepinnte Linie 24.22.2 |
| Linux | — | — | `NOT_EXECUTED` | — |
| macOS | — | — | `NOT_EXECUTED` | — |

Es wurde genau die tatsächlich vorhandene Node-Version eingetragen. R23
behauptet keinen Nachweis für Node 22.23.4 oder 24.22.2.

## Gezielte Portabilitätskorrekturen

1. Kanonische Root-Containment-Prüfung mit Symlink-/Junction-Erkennung.
2. Explizite Home-/Config-/Store-/Ledger-Protokollierung im JSON-Artefakt.
3. Pi-Kindprozesse verwenden dieselbe vollständige Per-User-Isolation wie OMP.
4. Der parallele Ledger-/Lock-Kindprozess erbt die isolierte Umgebung statt
   der produktiven Benutzerumgebung.
5. Plattformneutraler R23-Einstiegspunkt und OS-spezifische Befehle im Runbook.
6. Commit-, Lockfile-, Node- und OMP-Digests sowie lokales Git-Bundle.

## Fehlende Abhängigkeiten und Installationsrisiken

- Es fehlen native Linux- und macOS-Hosts; das ist kein installierbares
  Repository-Problem und bleibt `NOT_EXECUTED`.
- Auf Windows ist nur Node 24.18.0 verfügbar; die R22-Pins 22.23.4/24.22.2
  wurden nicht eigenständig installiert.
- Das produktiv installierte OMP 18.22.2 ist nicht freigegeben. Auto-Update
  kann einen qualifizierten Host ersetzen; für Nachweise ist deshalb die
  versionierte, digest-geprüfte 18.22.0-Kopie verwendet worden.
- `npm ci`, OMP-Installation und Runtime-Updates wurden nicht ausgeführt.
- Installation und Deinstallation bleiben Plan-Nachweise (`PASS_STATIC`),
  weil R23 keine produktive Installation verändern durfte.

## Verbleibende V1-Blocker

1. Native Linux-Matrix: zehn `NOT_EXECUTED`.
2. Native macOS-Matrix: zehn `NOT_EXECUTED`.
3. Gepinnte Node-Linien 22.23.4 und 24.22.2 nicht tatsächlich getestet.
4. OMP 18.22.1 und 18.22.2 nicht qualifiziert; Runtime-Registry unverändert.
5. Installation und Rollback/Deinstallation nicht in einer dedizierten
   Laborinstallation ausgeführt.
6. `RELEASE_TRUST_BASIS = null`; produktive Freigabe bleibt geschlossen.
