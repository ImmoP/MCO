# TK-14 / R22 — Installations-, Update-, Rollback- und Deinstallationskonzept

**Datum:** 18.11.2026 · **Basis-Commit:** `d5680f6`

Die vollständige Begründung steht in
[`tk14-r22-cross-platform-readiness.md`](./tk14-r22-cross-platform-readiness.md).
Dieses Dokument ist der **Vertrag**: was eine Installation tun soll, was sie
niemals tun darf, und wie man sie zurücknimmt.

---

## 1. Der Vertrag in einer Tabelle

| Aspekt | Regel | Begründung |
| --- | --- | --- |
| Laufzeit | Node **22.23.4** oder **24.22.2** | gepinnte Patch-Versionen; eine abweichende Version ist kein Nachweis |
| OMP | **18.20.2**, **18.20.3** oder **18.22.0** — Version **und** Digest | der Runtime-Pin prüft beide |
| Konfiguration | `…/mco/config.jsonc` | JSONC, tolerant gegenüber Kommentaren |
| Originale | `…/mco/originals` | der Store legt sie beim ersten Schreiben an |
| Projektkonfiguration | `<Projekt>/.mco/config.jsonc` | überschreibt die Benutzerkonfiguration |
| Registrierung | `…/.omp/extensions.json` | die Registrierung des Hosts |
| Berechtigungen | `0700` für Store und Konfiguration unter POSIX | die Originale gehören nur dem Benutzer |
| Versionsprüfung | zur **Laufzeit**, nicht zur Installationszeit | eine zur Installationszeit geprüfte Version ist bis zum nächsten Update hinüber |
| Update | eine automatische Aktualisierung darf eine qualifizierte Runtime **nicht** unbemerkt ersetzen | OMP aktualisiert sich selbst im Hintergrund; der Messlauf schaltet die Update-Prüfung ab |
| Rollback | additiv: Konfiguration und Registrierung zurück, **Originale behalten** | die Originale sind Benutzerdaten |
| Deinstallation | Originale **behalten**; ein Löschschritt ist getrennt und ausdrücklich | Benutzerdaten verschwinden nie nebenbei |

---

## 2. Die Verzeichnisstruktur

| Zweck | Windows | Linux | macOS |
| --- | --- | --- | --- |
| Konfiguration (Benutzer) | `%APPDATA%\mco\config.jsonc` | `$XDG_CONFIG_HOME/mco/config.jsonc` | `~/Library/Application Support/mco/config.jsonc` |
| Konfiguration (Projekt) | `<Projekt>\.mco\config.jsonc` | `<Projekt>/.mco/config.jsonc` | `<Projekt>/.mco/config.jsonc` |
| Originale | `%LOCALAPPDATA%\mco\originals` | `$XDG_DATA_HOME/mco/originals` | `~/Library/Application Support/mco/originals` |
| Extension-Registrierung | `%APPDATA%\.omp\extensions.json` | `~/.omp/extensions.json` | `~/.omp/extensions.json` |

**Die Auflösung ist eine Regel, keine Vermutung:** ein expliziter Wert
gewinnt, sonst die Umgebung der Plattform (`USERPROFILE` unter Windows,
`HOME` unter Linux und macOS), sonst das Betriebssystem. Konfiguration und
Originale benutzen **dieselbe** Regel — sie liegen deshalb immer im
selben Baum.

---

## 3. Der Dry-Run

```bash
node scripts/tk14-r22-install-plan.mjs                         # der Host
node scripts/tk14-r22-install-plan.mjs --platform linux        # ein anderes Ziel
node scripts/tk14-r22-install-plan.mjs --mode update            # Update
node scripts/tk14-r22-install-plan.mjs --mode rollback          # Rollback
node scripts/tk14-r22-install-plan.mjs --mode uninstall         # Deinstallation
node scripts/tk14-r22-install-plan.mjs --json                   # maschinenlesbar
```

**Der Plan schreibt nichts.** Es gibt kein `--apply`, und es gibt keinen
Codepfad, der schreiben könnte. Die Ausgabe trägt `writes: false`.

Jede geplante Änderung nennt Pfad, Art und die Kennzeichnung, ob
**Benutzerdaten** betroffen sind. Die Regel des Plans: **eine Änderung, die
Benutzerdaten entfernt, wird nie als Nebeneffekt einer anderen Änderung
ausgeführt.**

### Beispielausgabe (Linux)

```
## MCO V1 — install plan for linux

**Home:** `/home/mco`

| path | change | user data | note |
| --- | --- | --- | --- |
| `/home/mco/.config/mco/config.jsonc` | create | no | the user configuration |
| `/home/mco/.local/share/mco/originals` | create | yes | the originals directory |
| `/home/mco/.omp/extensions.json` | register | no | the OMP extension registration |

**Runtime:** Node 22.23.4 / 24.22.2, OMP 18.20.2 / 18.20.3 / 18.22.0.
**Permissions:** the store and the configuration directory are private to the user.
**This plan writes nothing** (`writes: false`).
```

Für ein fremdes Ziel verwendet der Plan ein **repräsentatives**
Benutzerverzeichnis (`/home/mco`, `/Users/mco`, `C:\Users\mco`): ein Plan,
der ein Windows-Verzeichnis mit POSIX-Pfaden mischt, wäre schlimmer als
kein Plan.

---

## 4. Update

| Punkt | Regel |
| --- | --- |
| Konfiguration | wird aktualisiert; die Originale bleiben unberührt |
| Registrierung | wird gesetzt (die Quelle der Erweiterung ist versioniert) |
| Laufzeit | eine qualifizierte Runtime wird **nicht** ersetzt |
| OMP-Aktualisierung | OMP aktualisiert sich selbst; für einen **Messlauf** wird die Update-Prüfung über `PI_CONFIG_FILES` (→ `fixtures/tk14-r17-update-suppression.yml`) abgeschaltet. Für eine **Installation** ist die Entscheidung des Betreibers — MCO ersetzt keine Runtime von sich aus. |

Der Runtime-Pin ist die eigentliche Kontrolle: Ein selbst aktualisiertes
OMP (auf diesem Host `18.22.1`) wird **verweigert**, mit
`MCO_OMP_RELEASE_RUNTIME_VERSION_MISMATCH` bzw.
`MCO_HI_OMP_VERSION_UNSUPPORTED`.

---

## 5. Rollback

Der Rollback ist **additiv rückgängig**:

1. die vorherige Konfiguration wird wiederhergestellt;
2. die Extension-Registrierung wird genommen;
3. die **Originale bleiben** — sie sind Benutzerdaten und werden von einem
   Versionswechsel nicht berührt.

Ein Rollback, der die Originale löscht, ist kein Rollback, sondern ein
Datenverlust.

---

## 6. Deinstallation

| Punkt | Regel |
| --- | --- |
| Registrierung | wird genommen |
| Konfiguration | wird entfernt |
| **Originale** | **bleiben** |
| Löschen der Originale | ein **getrennter**, ausdrücklicher Schritt — nicht Teil der Deinstallation |

Nach der Deinstallation bleibt der Benutzer in der Lage, seinen
Originalbestand wieder zu finden, zu sichern oder bewusst zu löschen.

---

## 7. Was die Installation **nicht** tut

- Sie installiert **keine** Binärdatei in ein systemweites Verzeichnis.
- Sie schreibt **keine** `PATH`-Einträge und **keine** Registrierungen
  außerhalb des Benutzerverzeichnisses.
- Sie legt **keine** Telemetrie, **keinen** Autostart und **keinen**
  Hintergrunddienst an.
- Sie ersetzt **keine** qualifizierte Runtime.
- Sie löscht **niemals** Benutzerdaten als Nebeneffekt.

---

## 8. Der Stand der Dinge

Der Installationsvertrag ist **geplant und geprüft**, aber **nicht
ausgeführt**: der Auftrag verbietet jede Installation, und der Dry-Run ist
ein statischer Nachweis über die Planung, kein Nachweis über eine
Installation. Das ist der Blocker **B-06** in der Blockerliste.
