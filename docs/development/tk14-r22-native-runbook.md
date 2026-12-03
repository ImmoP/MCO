# TK-14 / R22 — Native Testanleitungen je Plattform

**Datum:** 18.11.2026 · **Basis-Commit:** `d5680f6`

Die vollständige Begründung steht in
[`tk14-r22-cross-platform-readiness.md`](./tk14-r22-cross-platform-readiness.md).
Dieses Dokument ist die **Anleitung**: was ein Operator auf einem nativen
Host ausführt und was eraraus ablegt.

---

## 0. Die gemeinsamen Regeln

1. **Nativ heißt nativ.** Kein WSL, kein Docker, keine virtuelle Maschine,
   keine Remote-Umgebung. Ein Lauf in einer Linux-Kompatibilitätsschicht
   unter Windows ist **kein** Linux-Nachweis.
2. **Die Laufzeit ist gepinnt.** Node **22.23.4** oder **24.22.2**; jede
   andere Version ist kein Nachweis der gepinnten Runtime.
3. **Kein Provider.** Der einzige Endpunkt ist die Loopback-Schnittstelle
   (`127.0.0.1`). Der Einstiegspunkt braucht keine Zugangsdaten.
4. **Nichts installieren.** Die Läufe schreiben ausschließlich in temporäre
   Verzeichnisse.
5. **Ein Ergebnis ist ein Nachweis oder keiner.** `NOT_EXECUTED` ist ein
   ehrlicher Zustand; `PASS` ohne Ausführung ist es nicht.

---

## 1. Windows (nativ)

Voraussetzungen: Windows 10/11 x64, Node 22.23.4 oder 24.22.2, ein
**nativ** installiertes OMP der qualifizierten Version
(`18.20.2`, `18.20.3`, `18.22.0`).

```powershell
cd <repo>

npm ci
npm run guard
npm run verify

# Der eine Einstiegspunkt: zehn Prüfungen, kein Providerzugriff.
node scripts/tk14-r22-native-acceptance.mjs
node scripts/tk14-r22-native-acceptance.mjs --json

# Die OMP-Hooks (benötigen das installierte OMP).
node scripts/tk14-r22-native-acceptance.mjs --omp "$env:LOCALAPPDATA\omp\omp.exe"
node scripts/tk12-omp-host-integration.mjs --omp "$env:LOCALAPPDATA\omp\omp.exe"
node scripts/tk12-omp-native-contracts.mjs --omp "$env:LOCALAPPDATA\omp\omp.exe"
node scripts/tk12-omp-native-restore.mjs   --omp "$env:LOCALAPPDATA\omp\omp.exe"
node scripts/tk12-omp-native-pilot.mjs     --omp "$env:LOCALAPPDATA\omp\omp.exe"
node scripts/tk11-omp-native-pilot.mjs     --omp "$env:LOCALAPPDATA\omp\omp.exe"

# Der Installationsplan (schreibt nichts).
node scripts/tk14-r22-install-plan.mjs
```

**Was der Lauf ablegt:** die Ausgabe des Einstiegspunkts (maschinenlesbar
mit `--json`) ist der Ausführungsnachweis der Zelle. Sie trägt
`platform`, `arch`, `node` und `at` — ohne diese Felder ist der Nachweis
nicht zuordenbar und wird von der Matrix **nicht** akzeptiert.

**Zustand auf dem Windows-Host dieses Auftrags:** neun Prüfungen `PASS`,
die zehnte `NOT_EXECUTED` (kein `--omp` angegeben) bzw. `BLOCKED`
(installiertes OMP ist `18.22.1`, nicht qualifiziert). Der Host lief auf
Node v24.18.0 — **nicht** auf einer gepinnten Linie.

---

## 2. Linux (nativ)

Voraussetzungen: Linux x64 (glibc ≥ 2.34), Node 22.23.4 oder 24.22.2, ein
**nativ** installiertes OMP der qualifizierten Version.

```bash
cd <repo>

npm ci
npm run guard
npm run verify

node scripts/tk14-r22-native-acceptance.mjs
node scripts/tk14-r22-native-acceptance.mjs --json

node scripts/tk14-r22-native-acceptance.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-host-integration.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-native-contracts.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-native-restore.mjs   --omp /pfad/zu/omp
node scripts/tk12-omp-native-pilot.mjs     --omp /pfad/zu/omp
node scripts/tk11-omp-native-pilot.mjs     --omp /pfad/zu/omp

node scripts/tk14-r22-install-plan.mjs --platform linux
```

**Was auf Linux besonders zu beachten ist:**

- Die Per-User-Isolation des Laufs ersetzt `HOME` **und** alle vier
  `XDG_*`-Variablen. Ein übrig gebliebenes `XDG_DATA_HOME` würde den
  Kindprozess auf den produktiven Store zeigen — der Runner entfernt es
  deshalb, nicht nur `HOME`.
- `node:sqlite` steht unter Node 22.23.4 **nicht** ohne Flag zur Verfügung.
  Der Datei-Backend ist der qualifizierte Pfad; der SQLite-Zweig ist eine
  eigene Dimension des Plattformnachweises.

**Zustand:** **nicht ausgeführt** — auf dem Host dieses Auftrags war kein
Linux verfügbar. Die Linux-Zellen der Matrix sind `NOT_EXECUTED`.

---

## 3. macOS (nativ)

Voraussetzungen: macOS 13.5 oder neuer, Node 22.23.4 oder 24.22.2, ein
**nativ** installiertes OMP der qualifizierten Version.

```bash
cd <repo>

npm ci
npm run guard
npm run verify

node scripts/tk14-r22-native-acceptance.mjs
node scripts/tk14-r22-native-acceptance.mjs --json

node scripts/tk14-r22-native-acceptance.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-host-integration.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-native-contracts.mjs --omp /pfad/zu/omp
node scripts/tk12-omp-native-restore.mjs   --omp /pfad/zu/omp
node scripts/tk12-omp-native-pilot.mjs     --omp /pfad/zu/omp
node scripts/tk11-omp-native-pilot.mjs     --omp /pfad/zu/omp

node scripts/tk14-r22-install-plan.mjs --platform darwin
```

**Was auf macOS besonders zu beachten ist:**

- `~/Library/Application Support` ist der Ablageort der Konfiguration
  **und** der Originale. Die Isolation ersetzt `HOME` — damit sind beide
  Wege abgeschnitten.
- macOS x64 ist im Node-Projekt eine **Experimentierstufe**; macOS
  arm64 ist Tier 1. Ein x64-Nachweis ist ein Nachweis eines
  experimentellen Ziels.

**Zustand:** **nicht ausgeführt** — auf dem Host dieses Auftrags war kein
macOS verfügbar. Die macOS-Zellen der Matrix sind `NOT_EXECUTED`.

---

## 4. Was der Einstiegspunkt prüft

| # | Prüfung | Behauptung |
| --- | --- | --- |
| 1 | `compression-and-bypass` | ein klassifizierbares Payload wird komprimiert, ein unklassisifiziertes kommt **byteweise unverändert** zurück |
| 2 | `original-byte-identity` | der Restore liefert die persistierten Bytes — Länge und SHA-256 stimmen |
| 3 | `store-session-isolation` | zwei Sessions sehen einander nicht; ein Purge bleibt in seiner Session |
| 4 | `multi-original-restore` | drei Originale stellen sich unabhängig wieder her |
| 5 | `authority-and-ttl` | fremde Autorität, fremde Session und abgelaufene Frist werden verweigert |
| 6 | `persistent-budgets` | Armbudget und Gesamtbudget überleben einen Neustart |
| 7 | `parallel-processes` | von zwei Prozessen gewinnt genau einer die Schreibersperre |
| 8 | `abort-and-cancellation` | sechs Abbruchszenarien halten das Budget fail-closed und beenden jeden Generator |
| 9 | `provider-transport` | eine Anfrage ohne Erlaubnis öffnet keinen Socket |
| 10 | `omp-host-integration` | die echte OMP-Erweiterung lädt und stellt wieder her |

---

## 5. Wenn ein Lauf scheitert

| Symptom | Bedeutung | nächster Schritt |
| --- | --- | --- |
| `MCO_HI_OMP_VERSION_UNSUPPORTED` | die installierte OMP-Version ist nicht qualifiziert | die qualifizierte Runtime installieren; **nicht** die Prüfung abschwächen |
| `MCO_R22_OMP_EXE_REQUIRED` | `--omp` fehlt oder ist nicht absolut | absoluten Pfad angeben |
| `NOT_EXECUTED` | der Host kann die Prüfung nicht ausführen | fehlende Abhängigkeit beschaffen; **nicht** simulieren |
| `MCO_R22_LOCK_NOT_EXCLUSIVE` | zwei Prozesse kamen beide in die Sperre | das ist ein echter Befund: der Sperrmechanismus ist zu prüfen |
| `MCO_R22_BUDGET_NOT_PERSISTENT` | das Ledger vergaß eine Ausgabe | das ist ein echter Befund: die Persistenz des Ledgers ist zu prüfen |
