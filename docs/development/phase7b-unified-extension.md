# Phase 7b — gemeinsamer MCO-Extension-Einstiegspunkt

## Einstiegspunkt

OMP lädt genau diese Factory:

```text
packages/mco-adapter-omp/src/mco-extension.js
```

Sie installiert ausschließlich TK16, TK17, TK18, die eigenständige
Testlog-Kompression und zwei weitere befehlssensitive Formate (erfolgreiche
Buildlogs, menschenlesbarer `git status`). Referenzkompression, Aggregation,
Store, Restore-Tool, Local-Beta-Authority und historische Release-Pfade werden
nicht geladen.

## Empfohlene vollständige JSONC-Konfiguration

Alle Optimierungen sind standardmäßig aus. Für den freigegebenen gemeinsamen
Pfad:

```jsonc
{
  "v1": {
    // Für diesen Extension-Pfad ohne Wirkung; bleibt aus.
    "enabled": false,
    "mode": "laboratory",
    "betaStoreDir": null,
    "selective": { "minBytes": 4096 },
    "aggregate": { "enabled": false },

    // Einzeln aktivierbar:
    "optimizer": { "enabled": true },
    "router": { "enabled": true },
    "readGuard": { "enabled": true },
    "testLog": { "enabled": true },
    // Phase 8, unabhängig voneinander und standardmäßig aus:
    "buildLog": { "enabled": true },
    "gitStatus": { "enabled": true }
  }
}
```

Ablage für ein Projekt: `<Projekt>/.mco/config.jsonc`. Eine produktive
Konfiguration wird durch die Extension nicht verändert.

## PowerShell-Start

```powershell
omp --extension="E:\MCO-tk12-windows\packages\mco-adapter-omp\src\mco-extension.js"
```

## Policy-Reihenfolge

1. **TK16** beobachtet `tool_call` und `tool_result`; keine Host-Antwort.
2. **TK17** liest denselben TK16-Zustand und zeichnet Routingentscheidungen auf;
   keine Host-Antwort.
3. **TK18** prüft `tool_call`; ausschließlich native `read`-Aufrufe mit
   `offset` oder `limit` werden blockiert.
4. **Testlog-Kompression** prüft `tool_result`; ausschließlich vollständige,
   erfolgreiche Node-Spec-Ausgaben mit verfügbarem Aufgabenbezug werden mit
   `createLogBuildStrategy()` komprimiert.
5. **Buildlog-Kompression** (`v1.buildLog.enabled`) nutzt dieselbe Strategie,
   aber mit eigenem Erfolgs-Gate: nur ein erfolgreicher `bash`-Lauf mit
   null Exit-Status und einem geschlossenen Erfolgsbanner (cargo, Gradle,
   Maven, MSBuild, Webpack, CMake, Python-Build) wird komprimiert. Fehler,
   Warnungen und native Truncation bleiben unverändert.
6. **Git-Status-Kompression** (`v1.gitStatus.enabled`) entfernt ausschließlich
   die Hinweiszeilen `  (use "git …")` aus dem menschenlesbaren `git status`.
   Alle Pfade, Abschnittsüberschriften und Zustände bleiben zeichengleich;
   `--porcelain`, Diffs und fremde Ausgaben werden nicht erkannt.

Beide Befehls-Pfade binden an den **tatsächlichen Aufruf**, nicht an das
Ausgabeformat: das Gate liest `event.input.command` und akzeptiert nur einen
Build-Aufruf (`cargo build`, `go build`, `npm run build`, `cd … && make`) bzw.
`git status`. `cat build.log`, `echo`, `git log --stat` und `git diff` erzeugen
byte-identische Ausgaben, werden aber nicht komprimiert; `cd <dir> && …` wird
zuerst entfernt. Paketmanager zählen nur mit einem Build-Skript
(`npm run build`, `pnpm build`); `npm install`/`npm ci` zählen nicht.
`cargo test` gehört zum Testlog-Pfad.

Der Buildlog-Pfad markiert ausgelassene Zeilen, erfolgreichen Prozessstatus und
ausdrücklich, dass kein Original gespeichert wurde; der Git-Pfad nennt die Zahl
der entfernten Hinweiszeilen und ebenfalls `store=none`. Beide enthalten keine
`StoreRef`-Provenienz.

## Messdatensatz je Sitzung

Am Sitzungsende schreibt die Extension höchstens einen Datensatz als
`custom`-Eintrag mit `customType` `mco.session-metrics/1` (Schema-Feld
`schema`). Er enthält ausschließlich Zähler und Provenienz:

```jsonc
{
  "schema": "mco.session-metrics/1",
  "build": { "name": "mco-omp", "version": "0.0.0-<commit>" }, // null, wenn kein Manifest lesbar
  "policy": { "enabled": false, "testLog": true, "buildLog": true, "gitStatus": true,
              "optimizer": true, "router": true, "readGuard": true, "mode": "laboratory" },
  "strategies": {
    "testLog":  { "observed": 0, "compressed": 0, "passed": 0, "patchRejected": 0,
                  "originalBytes": 0, "transmittedBytes": 0, "active": true },
    "buildLog": { /* gleiche Felder */ },
    "gitStatus": { /* gleiche Felder */ }
  },
  "blockedReads": 0
}
```

`policy` ist eine geschlossene Schlüsselmenge aus validierten Booleans und dem
Modus; konfigurierte Pfade (`betaStoreDir`) werden nicht übernommen. Die
Strategiezähler zählen jedes beobachtete Ergebnis (`observed`), akzeptierte
Patches (`compressed`), unveränderte Durchläufe (`passed`) und Gate-Ablehnungen
(`patchRejected`). `originalBytes` und `transmittedBytes` sind UTF-8-Byte-Längen
und werden **nur** über akzeptierte Patches summiert; unveränderte Ergebnisse
tragen null bei. Ein `savedBytes`-Feld gibt es bewusst nicht. Pfade, Prompts,
Werkzeuginhalt und Marker werden nie aufgezeichnet.

## Lifecycle-Einschränkungen des Messdatensatzes

- Der Datensatz entsteht nur in `session_shutdown` über `appendEntry`.
  `session_shutdown` ist reine Benachrichtigung mit 2-Sekunden-Budget; der
  synchrone Aufruf passt hinein, ein Fehler beim Schreiben wird verschluckt und
  bricht das Schließen nie ab.
- Eine Sitzung ohne einziges beobachtetes Ergebnis und ohne blockierten Read
  schreibt nichts. Ein fehlender Datensatz bedeutet „nichts gemessen“, nicht
  „null gespart“.
- `session_switch` und `session_branch` setzen die Zähler zurück, weil im selben
  Prozess eine andere Sitzung beginnt; ein Datensatz überspannt daher nie zwei
  Sitzungen. Ein Fork beginnt ebenfalls bei null.
- Erzwungene Schließungen (fatale Workspace-Fehler, `ctx.shutdown()`,
  Betriebssystemsignale, Neustart, RPC/ACP/Print/SDK/Subagent-Disposal) lösen
  `session_shutdown` nicht aus; für diese Sitzungen fehlt der Datensatz.
- Der Datensatz ist ein undurchsichtiger `custom`-Eintrag. Die
  Sitzungskontext-Rekonstruktion (`buildSessionContext`) macht daraus keine
  Modellnachricht: er bleibt außerhalb des Modellkontexts, auch nach Resume,
  Kompaktion und Branch-Zusammenfassungen.
- Es gibt kein Store- und kein Restore-Tool für Messdaten; die Zähler sind nicht
  rekonstruierbar und ersetzen keine Provider-Tokenabrechnung.

## Konkrete Einschränkungen

- Der Format-Gate erkennt nur native Node.js-Spec-Ausgabe mit vollständigem,
  intern konsistentem Summary.
- Fehler, Warnungen, unvollständige oder unbekannte Formate und Anforderungen an
  Einzeltestergebnisse bleiben unverändert.
- Ohne nichtleeren Aufgaben-Prompt bleibt das Ergebnis unverändert.
- Die kontrolliert verlustbehaftete Testlog-, Buildlog- und Git-Kompression
  bieten keinen Restore.
- Der Buildlog-Pfad gewinnt ab etwa 264 Byte Ausgabe, weil die Marker auf rund
  170 Byte geschrumpft sind; die Schwelle hängt weiter von der Zeilenlänge ab.
  Gemessen: 1502 Byte Buildlog → 243 Byte (davon 171 Byte Marker), 411 Byte
  Git-Status → 216 Byte (davon 55 Byte Marker), 216 Byte Buildlog ohne
  Kompression. Kürzere Logs bleiben unverändert.
- TK16 und TK17 messen bzw. klassifizieren nur; sie sparen selbst keine
  Werkzeugaufrufe oder Modelltoken.
- TK18 kennt absichtlich nur `offset` und `limit` als nachgewiesen ungültige
  native Read-Argumente.
