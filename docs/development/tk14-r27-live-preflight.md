# TK-14 / R27 — Live-Smoke-Preflight

**Status:** **PASS — bereit für eine separate menschliche E3-Freigabe.**

**Freigabegrenze:** Noch **kein** Provideraufruf. Kein Push, Merge, keine
GitHub Actions, keine produktive Installation. `RELEASE_TRUST_BASIS = null`.

## 1. Pfadisolation

Der bisher dokumentierte Aufbau `--root /work/mco-R27-state/smoke/workspaces`
unter `--state /work/mco-R27-state/smoke` wird vom vorhandenen Pfadgate zwar
korrekt akzeptiert: Ledger, Checkpoints und Ergebnis liegen **nicht unter**
dem Workspace-Root und bleiben damit bei einem Workspace-Lifecycle erhalten.
Das gemeinsame Elternverzeichnis ist jedoch unnötig missverständlich und
koppelt die vier Lebenszyklen operativ.

Für den Live-Smoke werden deshalb **paarweise disjunkte** Verzeichnisse
verwendet:

| Zweck | Pfad |
|---|---|
| ephemere Arm-Workspaces | `/work/mco-R27-workspaces/smoke` |
| persistente Checkpoints | `/work/mco-R27-state/smoke/checkpoints` |
| persistentes Ledger | `/work/mco-R27-ledger/smoke` |
| finales Ergebnis | `/work/mco-R27-results/smoke.json` |

Offline verifiziert: `validateStudyPaths()` meldet `ok: true`; keine zwei
Pfade sind gleich oder ineinander verschachtelt. Der Regressionstest
`TK-14-R27: live workspaces, checkpoints, ledger and result are disjoint`
ist grün.

## 2. Eingefrorene Ausführung

| Prüfung | Erwartet | Beobachtet | Status |
|---|---|---|---|
| Plan-Digest | `ccf93dd…b020c` | `ccf93dd1e2c086ff97347e247c63f3448af94deb5f3ba8ff869581fde38b020c` | **PASS** |
| Freeze-Digest | `ce9e119…7f30d` | `ce9e1198563b763f90efb24f6da194361015904a54cdbf970db0e719f7a7f30d` | **PASS** |
| OMP-Version | `18.22.0` | `18.22.0` | **PASS** |
| OMP-SHA-256 | registrierter Digest | `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7` | **PASS** |
| Modell | `manifest/minimax/MiniMax-M3-subscription` | identisch, Runner verweigert Abweichung | **PASS** |
| Endpoint | `http://100.64.0.10:2100/v1` | Allowlist-Eintrag für Peer `100.64.0.10` | **PASS (offline)** |
| Chat-Route | `…/v1/chat/completions` | `http://100.64.0.10:2100/v1/chat/completions` | **PASS (offline)** |
| Requests je Arm | `20` | alle sechs Arm-Limits = `20` | **PASS** |
| Gesamtbudget | `120` | Summe der Arm-Limits = `120` | **PASS** |
| Overhead | `0` | `0` | **PASS** |

Der Netzwerk-/Tailnet-Beleg und der Provider-Key bleiben absichtlich Teil
des Live-Runner-Gates nach E3-Freigabe; im Preflight wurde **keine**
Providerroute kontaktiert.

Eingefrorene Slotreihenfolge:

1. `r27-s2-padded-table`: A → B
2. `r27-s1-build-log`: B → A
3. `r27-s3-small-repair`: A → B

## 3. Eignung der 20-Request-Armgrenze

Beobachtete R25-Smoke-Verbräuche derselben drei Aufgabenformen:

| Aufgabe | Arme | Mittel | Maximum | Unter 20 |
|---|---|---:|---:|---:|
| Build-Log | 8, 7, 7, 9 | 7,75 | 9 | 4/4 |
| Tabelle | 9, 6, 4, 17 | 9,00 | 17 | 4/4 |
| Small Repair | 8, 6, 12, 24 | 12,50 | 24 | 3/4 |

Bewertung:

- Build-Log und Tabelle haben vollständig beobachtete Reserve bis 20.
- Beim Small Repair lag ein Arm bei 24, war aber abgeschnitten,
  technisch ungültig und ist kein Nachweis eines erforderlichen Budgets
  oberhalb 20. Drei weitere Arme beendeten die Aufgabe mit 6–12 Requests.
- Die R27-Aufgaben- und Qualitätskriterien bleiben unverändert. Es gibt
  **keine** nachträgliche Erweiterung, Wiederholung oder Ersatzmessung.
- Erreicht ein Arm 20, löst S1 aus und der Smoke stoppt fail-closed. Das
  ist ein Ergebnis „Limit zu knapp“, kein Anlass, das Budget im Lauf zu
  erhöhen.
- Unterbrochene Arme werden bei `--resume` übersprungen; abgeschlossene
  Arme werden wiederverwendet. Kein stilles Wiederholen.

**Urteil:** 20 Requests je Arm sind für einen Smoke realistisch, aber nicht
garantiert. Genau dieses Restrisiko wird durch S1 messbar und fail-closed
behandelt.

## 4. Teststatus

- R27-Preflight-/Readiness-Suite: **45/45 PASS**.
- Letzter gemeinsamer R18/R24/R26/R27-Gate-Lauf vor dieser Pfadprüfung:
  **97/97 PASS**; die abschließende R27-Suite danach: **45/45 PASS**.
- `npm run guard`: **PASS**, 5 Pakete, 290 Dateien, CI-Matrix synchron.
- Vollständiger Repository-Discovery-Lauf: **nicht abgeschlossen**. Er
  erreichte 1.713 grüne Tests und 0 Fehler, wurde aber durch das Zeitlimit
  beendet. Daraus wird ausdrücklich **kein Gesamt-PASS** abgeleitet.

## 5. Exakter Live-Befehl

Erst nach ausdrücklicher menschlicher E3-Freigabe ausführen:

```bash
node scripts/tk14-r27-runner.mjs \
  --omp "/work/mco-tk12-windows/.runtime/omp/18.22.0/omp.exe" \
  --root "/work/mco-R27-workspaces/smoke" \
  --state "/work/mco-R27-state/smoke/checkpoints" \
  --ledger "/work/mco-R27-ledger/smoke" \
  --output "/work/mco-R27-results/smoke.json" \
  --approved
```

Kein `--resume` beim ersten Start. `--resume` ausschließlich nach einem
Prozessabbruch und mit denselben Pfaden, Digests, Modell- und Budgetwerten.

## 6. Freigabegrenze

Beantragt wird ausschließlich dieser eingefrorene Smoke-Test mit maximal
120 Requests. Keine Ausweitung auf 2.880 Requests. Der Runner verweigert
ohne `--approved`, bei anderem Modell, inkonsistentem Budget,
unqualifiziertem OMP oder abweichender Ledger-Policy vor dem ersten
Providerrequest.
