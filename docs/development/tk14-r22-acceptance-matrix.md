# TK-14 / R22 — Abnahmematrix Windows / Linux / macOS

**Datum:** 18.11.2026 · **Basis-Commit:** `d5680f6`

Die vollständige Begründung und die Methodik stehen in
[`tk14-r22-cross-platform-readiness.md`](./tk14-r22-cross-platform-readiness.md).
Dieses Dokument ist der **extrakt**: die Matrix, die Nachweise und die
Lücken.

---

## 1. Die Statuswerte

| Status | Bedeutung |
| --- | --- |
| `PASS_NATIVE` | nativ **auf dieser Plattform** ausgeführt |
| `FAIL_NATIVE` | nativ ausgeführt und fehlgeschlagen |
| `PASS_STATIC` | statisch geprüft — **kein** nativer Nachweis |
| `NOT_EXECUTED` | kein qualifizierter nativer Lauf |
| `BLOCKED` | ein Lauf wurde versucht und kam nicht weiter |
| `NOT_APPLICABLE` | existiert auf dieser Plattform nicht — mit Begründung |

`PASS_STATIC` wird **nie** zu `PASS_NATIVE`. Das ist im Code erzwungen
(`scripts/tk14-r22-compatibility-matrix.mjs`): eine Zelle trägt nur dann
einen nativen Nachweis, wenn sie `PASS_NATIVE` ist **und** einen
Ausführungsnachweis derselben Plattform mitführt.

---

## 2. Die Matrix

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

| Kennzahl | Wert |
| --- | --- |
| native Nachweise | 7 (alle Windows) |
| statische Nachweise | 6 (3× Installation, 3× Deinstallation) |
| `BLOCKED` | 1 (OMP-Hooks, Windows) |
| `NOT_EXECUTED` | 22 (alle Linux- und macOS-Zellen) |

---

## 3. Die Nachweise je Zelle

| Zelle | Nachweis | Ausführung |
| --- | --- | --- |
| Installation (Windows) | `node scripts/tk14-r22-install-plan.mjs --platform win32` | 18.11.2026, `win32/x64` |
| Installation (Linux) | `node scripts/tk14-r22-install-plan.mjs --platform linux` | 18.11.2026, `win32/x64` (Plan, nicht Ausführung) |
| Installation (macOS) | `node scripts/tk14-r22-install-plan.mjs --platform darwin` | 18.11.2026, `win32/x64` (Plan, nicht Ausführung) |
| Deinstallation (alle) | `node scripts/tk14-r22-install-plan.mjs --mode uninstall --platform <p>` | 18.11.2026, `win32/x64` (Plan, nicht Ausführung) |
| Konfiguration (Windows) | `node --test test/tk14-r22-cross-platform.test.mjs` | 18.11.2026, `win32/x64`, Node v24.18.0 |
| Kompression / Store / Restore / Session-Isolation / Ledger / Egress (Windows) | `node scripts/tk14-r22-native-acceptance.mjs` | 18.11.2026, `win32/x64`, Node v24.18.0 |
| OMP-Hooks (Windows) | `node scripts/tk12-omp-host-integration.mjs --omp "$LOCALAPPDATA\omp\omp.exe"` | 18.11.2026 → `BLOCKED` (`MCO_HI_OMP_VERSION_UNSUPPORTED`) |
| alle Linux-/macOS-Zellen | — | kein nativer Host verfügbar; **keine** VM, **kein** Container, **keine** Remote-Umgebung beschafft |

---

## 4. Die Lücken

| Lücke | Ursache | Auflösung |
| --- | --- | --- |
| 10 Linux-Zellen `NOT_EXECUTED` | kein nativer Linux-Host | ein Linux-Host mit Node 22.23.4 oder 24.22.2 |
| 10 macOS-Zellen `NOT_EXECUTED` | kein nativer macOS-Host | ein macOS-Host (arm64 bevorzugt) |
| OMP-Hooks `BLOCKED` | der Host trägt `omp/18.22.1`; qualifiziert sind `18.20.2`, `18.20.3`, `18.22.0` | die qualifizierte Runtime installieren oder `18.22.1` nach dem R17-Verfahren qualifizieren |
| Installation / Deinstallation nur `PASS_STATIC` | die Installation wurde nicht ausgeführt (Auftragsgrenze) | ein Pilot in einer Laborumgebung |
| Der Windows-Nachweis lief auf Node v24.18.0 | nicht auf einer gepinnten Linie | die Abnahme auf 22.23.4 oder 24.22.2 wiederholen |

---

## 5. Die Matrix ist maschinell erzeugbar

```bash
node --input-type=module -e "
  import { buildMatrix, renderMatrixMarkdown, summarizeMatrix } from './scripts/tk14-r22-compatibility-matrix.mjs';
  const matrix = buildMatrix([]);
  console.log(renderMatrixMarkdown(matrix));
  console.log(JSON.stringify(summarizeMatrix(matrix), null, 2));
"
```

Eine Zelle mit einem Ausführungsnachweis:

```js
createCell({
  platform: 'linux',
  function: 'store',
  status: 'PASS_NATIVE',
  evidence: { kind: 'native-execution', command: 'node scripts/tk14-r22-native-acceptance.mjs', platform: 'linux' },
});
```

---

## 6. R23-Nachtrag — tatsächliche native Nachweise

R23 ersetzt die historischen R22-Behauptungen nicht rückwirkend. Es ergänzt
die Matrix um einen neuen nativen Windows-Lauf auf demselben Ausgangscommit
`08bded63e990d0b39dd78a06c97b9513fc126670`. Linux und macOS wurden auf
diesem Rechner nicht nativ ausgeführt und bleiben `NOT_EXECUTED`.

| R23-Prüfung | Windows | Linux | macOS |
| --- | --- | --- | --- |
| Kompression und Bypass | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Byte-identisches Restore | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Session- und Authority-Isolation | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Store und Journal | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Paralleler Ledger-Zugriff | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Cancellation und Abort | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Konfigurationsauflösung | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Sicheres Schreiben und Rollback | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |
| OMP-Hooks und Provider-Transport | `PASS_NATIVE` mit OMP 18.22.0; `BLOCKED` mit 18.22.1/18.22.2 | `NOT_EXECUTED` | `NOT_EXECUTED` |
| Multi-Original-Restore | `PASS_NATIVE` | `NOT_EXECUTED` | `NOT_EXECUTED` |

Windows-Evidenz: `artifacts/tk14-r23-windows-native.json` (lokales,
gitignoriertes Laufartefakt), Node `v24.18.0`, npm `12.0.2`, Windows 11 x64,
OMP `18.22.0`, SHA-256
`3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7`.
Der Lauf ergab **10 `PASS_NATIVE`, 0 `FAIL_NATIVE`, 0 `BLOCKED`**.

Die vollständige R23-Einordnung steht in
[`tk14-r23-native-qualification-report.md`](./tk14-r23-native-qualification-report.md).
