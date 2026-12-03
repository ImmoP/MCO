# TK-14 / R22 — Priorisierte V1-Release-Blockerliste

**Datum:** 18.11.2026 · **Basis-Commit:** `d5680f6`

Die vollständige Begründung steht in
[`tk14-r22-cross-platform-readiness.md`](./tk14-r22-cross-platform-readiness.md).

**Keiner** dieser Blocker wurde in R22 aufgelöst, umgangen oder als
aufgelöst dargestellt. Keine ausstehende Autorisierung wurde als erteilt
behandelt, keine neue E3-Freigabe wurde angenommen, und keine bestehende
Freigabegrenze wurde erweitert.

---

## 1. Die Liste

| # | Blocker | Art | Auswirkung | Wer löst ihn auf |
| --- | --- | --- | --- | --- |
| **B-01** | **Keine native Abnahme auf Linux.** Zehn von zehn Zellen `NOT_EXECUTED`. | technisch | Das Produktziel „nativ unter Linux" ist unbelegt. | Ein Linux-Host (x64, glibc ≥ 2.34) mit Node 22.23.4 oder 24.22.2 und einem qualifizierten OMP. |
| **B-02** | **Keine native Abnahme auf macOS.** Zehn von zehn Zellen `NOT_EXECUTED`. | technisch | Das Produktziel „nativ unter macOS" ist unbelegt. | Ein macOS-Host (13.5+, arm64 bevorzugt) mit derselben Ausstattung. |
| **B-03** | **Die installierte OMP-Version ist nicht qualifiziert.** Der Host trägt `omp/18.22.1`; qualifiziert sind `18.20.2`, `18.20.3`, `18.22.0`. | technisch | Die Zeile „OMP-Hooks" ist `BLOCKED` — auf **keiner** Plattform gibt es einen OMP-Nachweis aus diesem Lauf. | Die qualifizierte Runtime installieren oder `18.22.1` nach dem R17-Verfahren (Version **und** Digest) qualifizieren. |
| **B-04** | **Der Windows-Nachweis lief auf einer nicht gepinnten Node-Linie** (v24.18.0 statt 22.23.4/24.22.2). | technisch | Der Nachweis gilt dem Host dieses Laufs, nicht der gepinnten Runtime. | Die Abnahme auf einer gepinnten Linie wiederholen. |
| **B-05** | **Die Signaturbasis der externen Freigabe existiert nicht** (`RELEASE_TRUST_BASIS = null`). | organisatorisch | Der Release-Issuer verweigert; die Produktivaktivierung bleibt `BLOCKED`. | Der externe Freigabeprozess. |
| **B-06** | **Die Installation ist nie ausgeführt worden.** Der Vertrag ist geplant und geprüft, nicht erprobt. | technisch | Die Zeilen „Installation" und „Deinstallation" sind `PASS_STATIC` — ein Nachweis über die Planung, nicht über eine Ausführung. | Ein Pilot in einer Laborumgebung. |
| **B-07** | **`APPROVED_PLATFORMS` steht auf `['win32']`.** | organisatorisch | Selbst nach B-01/B-02 wären Linux und macOS nicht freigabefähig. | Die Freigabeentscheidung — **nach** B-01 und B-02. |
| **B-08** | **Signatur- und Notarisierungspflichten** sind ungelöst: Windows Authenticode mit einem Schlüssel im Hardwaremodul, macOS Developer ID mit Notarisierung. | organisatorisch | Die Lieferform eines installierbaren Artefakts ist ungeklärt. | Die Release-Organisation. |
| **B-09** | **E5 bleibt offen** (`better-sqlite3`, gebündeltes Artefakt). | organisatorisch | Der Datei-Backend ist der einzige qualifizierte Backend; der SQLite-Zweig ist nicht freigegeben. | Die E5-Entscheidung. |

---

## 2. Die Reihenfolge

```
B-01 ─┐
      ├─► B-07 ──► (Freigabeentscheidung)
B-02 ─┘
B-03 ──► B-04 ──► (Windows-Nachweis auf gepinnter Runtime)
B-05 ──► (Produktivaktivierung)
B-06 ──► (Installationsnachweis)
B-08 ──► (Lieferform)
B-09 ──► (Backend-Auswahl)
```

**B-03 und B-04 sind die billigsten:** sie brauchen keinen neuen Host,
sondern nur die richtige Runtime auf dem vorhandenen. Sie sind zugleich die
Voraussetzung dafür, dass der Windows-Nachweis überhaupt zählt.

**B-01 und B-02 sind die teuersten und die wichtigsten:** ohne sie ist das
Produktziel „nativ auf Windows, Linux und macOS" nicht erreicht — und
**nicht** durch einen Test, eine Simulation oder eine CI-Matrix ersetzbar.

---

## 3. Die Grenzen, die unverändert bleiben

| Grenze | Stand in R22 |
| --- | --- |
| `RELEASE_TRUST_BASIS = null` | unverändert — Release-Blocker |
| `APPROVED_PLATFORMS = ['win32']` | unverändert |
| E5 (Native-Add-on, gebündeltes Artefakt) | unverändert offen |
| E7 | unverändert |
| `NOT_EXECUTED` wird nie zu `PASS` | durch das Matrixmodell erzwiesen |

Die Datei `packages/mco-adapter-omp/src/tk12-release-gate.js` ist in diesem
Commit **unverändert** (`git diff` leer). Das Release-Gate wurde in R22
weder geöffnet noch erweitert.

---

## 4. Die Aussage

**NO-GO für die V1-Produktivfreigabe.**

**GO für die nächste Phase** — die Portabilitätsarbeit ist abgeschlossen,
die Messinstrumente sind vorhanden und laufen auf jedem Ziel ohne
Providerzugriff. Die nächsten Schritte sind **messtechnisch**: zwei native
Hosts beschaffen, dort die Abnahme auf den gepinnten Versionen ausführen,
die Matrix mit den Ausführungsnachweisen füllen — und **erst dann** die
Freigabeentscheidung treffen.
