# TK-12 — Persistenter OriginalStore und Lifecycle

Issue [#25](https://github.com/mco-research/mco/issues/25) / [#24](https://github.com/mco-research/mco/issues/24);
Branch `feat/tk12-durable-store-lifecycle`, lokal auf `170f936`.

**Status: Quellmodule und Integrationstests verifiziert auf nativem Windows,
Node 24.18.0. Keine Produktiv-Extension installiert, keine C1–C11-Abnahme
beansprucht, das Release-Gate bleibt GESCHLOSSEN. Kein Push, kein Merge.**

Die abschließenden Lifecycle-Korrekturen aus dem unabhängigen Code-Review
sind in §3.6 dokumentiert; die zugehörigen Regressionstests in §4.1.

---

## 1. Bestandsaufnahme — was bereits existierte

Die zentrale Feststellung dieser Tranche: **der persistente Store war bereits
implementiert.** Es fehlte die Verdrahtung, nicht die Fähigkeit.

| Baustein | Ort | Zustand vor dieser Tranche |
| --- | --- | --- |
| Store-Seam (Persistenz, Journal, Verlust-Erkennung) | `packages/mco-core/src/store/seam.js` | vorhanden, aus TK-05 |
| Dauerhaftes Journal (Refs, TTL, ausstehende Löschungen) | `packages/mco-core/src/store/journal.js` | vorhanden, aus TK-05 |
| Single-Writer-Sperre | `packages/mco-core/src/store/lock.js` | vorhanden, aus TK-05 |
| Session-Isolation (`deriveStorageId`, Authority) | `packages/mco-core/src/store/ref.js` | vorhanden, aus TK-05 |
| TK-03-Backends (Datei, SQLite) | `packages/mco-core/src/store-backends.js` | vorhanden, aus TK-03 |
| Binding-Adapter (TK-03-Vokabular → Seam-Vokabular) | `packages/mco-core/src/store/backends/tk03.js` | vorhanden, aus TK-05 |
| Redigierte Store-Fabrik | `packages/mco-core/src/integration.js` | vorhanden, aus TK-05 |
| **Verdrahtung eines persistenten Backends in den OMP-Adapter** | — | **fehlte** |
| **`start()` (Wiederanlauf) im Adapterpfad** | — | **fehlte** |
| **`close()` (Backend-Freigabe) im Adapterpfad** | — | **fehlte** |

Die Verifikation dieser Bestandsaufnahme erfolgte **nicht** durch Lesen allein,
sondern durch Ausführung: der Seam über dem Datei-Backend wurde real
ausgeführt, ein Original geschrieben, der Prozess beendet und ein **neuer
Prozess** gestartet, der die Referenz wiederherstellte.

### Warum das TK-03-Backend überhaupt zum Seam passt

Der Seam speichert zwei Arten von Einträgen: den Inhalt unter einem
**sessiongebundenen Namespaceschlüssel** (`deriveStorageId(contentId, sessionId)`)
und sein Journal unter der **reservierten ID**
`sha256("mco:originals:journal:v1")`. Ein content-adressierendes Backend kann
beides nicht von sich aus annehmen. Der Adapter
`createTk03BackendAdapter(legacy, { supportsExplicitId: true })` übersetzt
genau diese drei erlaubten ID-Klassen und lehnt jede andere ab. Die
Backend-Implementierung (`entryId()` in `store-backends.js`) verlangt dafür
zwei unabhängige Erklärungen — die Prädikat-Claim *und* die deklarierte
Content-ID —, damit eine wohlgeformte ID niemals ein Weg wird, beliebige
Bytes zu schreiben.

---

## 2. Implementierung

### 2.1 `packages/mco-adapter-omp/src/tk12-durable-store.js` (neu)

**Keine parallele Store-Architektur.** Das Modul baut nichts nach: es
komponiert die vorhandenen Teile.

- `createDurableStore({ directory?, preference? })` liefert einen **Handle**
  `{ store, close() }`.
  - Das Backend wird über `createBackendSelector()` aus dem Core bezogen — die
    Auswahlregel aus Spec §5.7 (`node:sqlite` → `better-sqlite3` → Datei)
    liegt damit **nur** an einer Stelle.
  - `createTk03BackendAdapter(legacy, { supportsExplicitId: true })` legt das
    Binding-Contract-Interface über das TK-03-Backend.
  - `createRedactedStore({ backend, mode: 'apply' })` hängt den echten
    Redaktor und den echten Metadaten-Sanitizer an.
  - **Kein Fallback auf den In-Memory-Double.** Ein Apply-Store ohne
    explizites Backend ist laut Spec §5.8 gar nicht konstruierbar; ein
    stiller Fallback würde jede Write-Bestätigung erfüllen und alle
    Originale beim Prozessende verlieren.
- `createDurableStoreLifecycle({ store?, handle?, closeBackend? })` liefert den
  Lebenszyklus:
  - `open()` — führt den Wiederanlauf des Seams aus (erneute Löschversuche,
    Abschluss unterbrochener Löschungen, Sweep verwaister Inhalteinträge).
    Ein **unlesbarer oder beschädigter Journal** ist eine Ablehnung, kein
    leerer Store: `MCO_OMP_STORE_RECOVERY_FAILED`.
  - `purgeSession(sessionId)` — meldet die Antwort des Seams. Eine fehlgeschlagene
    Löschung ist `ok: false` / `MCO_OMP_PURGE_NOT_CONFIRMED` und damit
    **dauerhafte Arbeit**, die der nächste `open()` erneut versucht. Sie wird
    nie als bestätigte Löschung gemeldet.
  - `close()` — gibt das Backend frei (SQLite-Handle, Dateisperre), idempotent,
    der Finalizer läuft höchstens einmal.

### 2.2 `packages/mco-adapter-omp/src/tk12-reference-adapter.js` (geändert)

`createOmpReferenceAdapter({ store, gate, registry?, lifecycle? })` hat zwei
Methoden und einen Purge-Pfad erhalten:

- `open()` — führt die Wiederanlage aus, **bevor** der erste Write passiert.
  Schlägt sie fehl, wird `disabled = true` gesetzt: der Adapter bleibt im
  Bypass und nimmt keine Write an. Ein Store, dessen Journal nicht
  abgestimmt werden konnte, darf keine neuen Referenzen veröffentlichen.
- `close()` — gibt das Backend frei. Ein Backend, das sich nicht freigeben
  lässt, wird als **nicht freigegeben** gemeldet, nie als sauberes
  Herunterfahren.
- `purgeSession(ctx)` nutzt den Lifecycle als **einzigen** Purge-Pfad, wenn
  einer verdrahtet ist. Die bestehende Fail-closed-Semantik (Purge-Fehler
  sperrt den Adapter dauerhaft) bleibt unverändert.

Der Adapter bleibt ein **Quellmodul**: er ist weiterhin nicht aus `index.js`
exportiert, und die synthetische TK-11-Attestierung liegt weiterhin
ausschließlich in `fixtures/tk12-omp-native-probe.ts` — dem ausdrücklich
gekennzeichneten Labor-Fixture.

### 2.3 `packages/mco-core/src/index.js` (geändert)

`FileOriginalStore`, `SqliteOriginalStore`, `createBackendSelector`,
`defaultOriginalStoreDirectory` und `retryFileOperation` sind jetzt Teil der
**Paketoberfläche** von `@mco/core`.

Das ist eine bewusste Entscheidung und keine Nebenwirkung: `docs/development/tk-05-backend-contract.md`
§1 hält fest, dass diese Exporte *damals* bewusst nicht im Paket-Barrel
lagen, weil „das Verbreitern der veröffentlichten Oberfläche eine Entscheidung
ist, die dem Ticket gehört, das den Vertrag beginnt zu nutzen". Dieses Ticket
ist es. Ohne die Exporte gäbe es nur einen Deep-Import in den Quellbaum des
Pakets — der die `exports`-Map umgeht und kein unterstützter Einstiegspunkt
ist. Die Modulrichtung aus Spec §4.2 bleibt unverändert: der Seam importiert
`store-backends.js` **nicht**.

Die Paketoberfläche ist in `packages/mco-core/test/core.test.mjs` per
Exakt-Abgleich gepinnt; die Liste wurde dort entsprechend mitgeführt.

---

## 3. Gefundene Fehler — Root Cause

### 3.1 Der SQLite-Handle wurde nie freigegeben (Windows-spezifisch, real)

**Symptom.** Der Integrationstest über dem SQLite-Backend schlug mit
`EBUSY: resource busy or locked, unlink '…/originals.sqlite'` fehl. Das
Verzeichnis des Stores ließ sich nicht entfernen.

**Root Cause.** `createDurableStore` gab nur das Store-Seam zurück. Das
Backend hinter `createTk03BackendAdapter()` hat zwar ein `close()`, das an
`legacy.close()` weiterreicht — aber es gab **keinen Weg**, dieses `close()`
zu erreichen. Der Seam selbst hat kein `close()`: er hält die Sperre nur
*pro Operation* (`withWriter` → `finally { release() }`), nicht für die
Lebensdauer des Stores. Die SQLite-Verbindung blieb deshalb dauerhaft offen.

**Fix.** `createDurableStore()` liefert einen Handle mit `close()`, und der
Lifecycle gibt ihn weiter. Auf Windows kann eine geöffnete SQLite-Datei
nicht gelöscht werden; ein Store, der nie geschlossen wird, macht sein
Verzeichnis unlöschbar. Der Test prüft das jetzt explizit.

**Relevanz für den Auftrag.** Genau die hier geforderte Bedingung „kein
verwaistes Originaleintrag darf unbemerkt dauerhaft bestehen bleiben" hat
eine Entsprechung auf Betriebsseite: ein nicht freigegebenes Backend hält
Daten und Sperren fest.

### 3.2 Die Annahme „ein zweiter Schreiber wird immer abgelehnt" war falsch

**Symptom.** Der erste Entwurf des Parallelitätstests erwartete, dass ein
Kindprozess, der auf dasselbe Store-Verzeichnis schreibt, immer mit
`MCO_STORE_LOCKED` abgelehnt wird. Tatsächlich wurde der Schreibvorgang
zugelassen.

**Root Cause.** Die Single-Writer-Sperre gilt **pro Operation**, nicht pro
Store-Lebensdauer: `acquireWriterLock` nimmt die Sperre, `withWriter` gibt
sie am Ende der Operation wieder frei. Ein Schreiber, der *danach* kommt,
darf schreiben — zu Recht, denn diekritische Sektion (Journal lesen →
mutieren → schreiben) war abgeschlossen.

**Korrektur des Tests.** Der Test prüft jetzt das, was die Spec §5.7
verlangt: ein Schreiber, der **überlappt** (die Sperre des anderen hält),
wird abgelehnt; ein nachfolgender Schreiber darf schreiben; und bei
überlappenden Schreibvorgängen geht **keine Referenz verloren** (Lost-Update).

### 3.3 Die verwaiste Datei im Test war ein Testfehler, kein Produktfehler

**Symptom.** Der Test „Crash zwischen Content-Write und Journal-Write"
sah keine verwaiste Datei.

**Root Cause.** Der Seam entfernt den gerade geschriebenen Inhalt **wieder**,
wenn der Journal-Write fehlschlägt (`put()` → `catch` → `backend.remove()`,
mit `unrecordedContent` als Rückfallnetz). Der verwaiste Eintrag, den der
Sweep in `start()` fängt, entsteht nur durch einen **echten Prozessabbruch**
zwischen den beiden Writes.

**Korrektur des Tests.** Der Test erzeugt den Zustand jetzt so, wie ein
Prozessabbruch ihn erzeugt: der Inhalt existiert, das Journal kennt ihn
nicht. Zusätzlich gibt es einen zweiten Test, der das in-Prozess-Verhalten
prüft (fehlschlagender Journal-Write → Inhalt wird wieder entfernt). Beide
Fälle sind jetzt abgedeckt.

### 3.4 Der Adapter meldete eine fehlgeschlagene Backend-Freigabe als Erfolg

**Symptom.** Im Review des eigenen Codes fiel auf, dass
`createOmpReferenceAdapter().close()` immer `ok: true` meldete, solange der
Lifecycle keinen **Fehler geworfen** hatte.

**Root Cause.** Der Lifecycle meldet eine fehlgeschlagene Freigabe als
**Ergebnis** (`{ ok: false, code: 'MCO_OMP_STORE_CLOSE_FAILED' }`), nicht als
Ausnahme. Der Adapter prüfte nur den `catch`-Zweig und übernahm das Ergebnis
des Lifecycle nicht.

**Fix.** Der Adapter wertet jetzt das Ergebnis aus. Der Fall ist durch einen
eigenen Test abgedeckt.

**Relevanz.** Ein „sauberes Herunterfahren", das keines ist, ist eine
Behauptung, die ein Betrieb nicht prüfen kann — genau die Art stiller
Erfolgsbehauptung, die Spec §5.8 für den Store verbietet.


### 3.5 Security-Fix: fail-closed Lifecycle und verpflichtende Recovery

Die unabhängige Prüfung beanstandete drei zusammenhängende Lücken:

- `createDurableStore().close()` verschluckte einen Backend-Fehler als
  `false`, der Lifecycle wertete den Rückgabewert jedoch nicht aus. Jetzt
  gilt: ein geworfener Fehler **oder** ein explizites `false` bedeutet
  `MCO_OMP_STORE_CLOSE_FAILED`; der Lifecycle gibt `ok: false` weiter, der
  OMP-Adapter ebenso. Wiederholte `close()`-Aufrufe liefern dasselbe
  fehlgeschlagene Ergebnis und starten den Finalizer nicht erneut.
- Mit verdrahtetem Lifecycle ist Recovery vor jeder Mutation Pflicht. Der
  Adapterzustand ist `new -> opening -> open`; Mutation und Restore sind vor
  erfolgreich bestätigtem `open()` abgewiesen. Ein fehlgeschlagenes `open()`
  endet dauerhaft in `failed`. Der bewusst gekennzeichnete Memory-Labormodus
  ohne Lifecycle bleibt unverändert.
- `adapter.close()` schließt die Admission sofort, wartet auf bereits
  laufende Store-Operationen und gibt danach erst das Backend frei. Ein
  fehlgeschlagener Close lässt die Instanz gesperrt.

Der direkte Zugriff auf `handle.store` bleibt als dokumentierter Bypass der
Adapter-Admission möglich, wenn ein Aufrufer den Handle behält. Der Adapter
bindet `purge` vor der Übergabe; der Seam selbst serialisiert direkte
Mutationen über den Writer-Lock. Produktivverdrahtung darf den Handle nicht
an untrusted Code weitergeben.

Der Crash-Nachweis unterscheidet nun drei Fälle: der bestätigte Write mit
anschließendem echten `SIGKILL` des Kindprozesses, der synthetische
Abbruch zwischen Content-Write und Journal-Write (Journal-Write schlägt fehl
und der Inhalt wird entfernt) sowie der synthetisch erzeugte verwaiste
Eintrag, den der Recovery-Sweep entfernt.

### 3.6 Abschließende Lifecycle-Korrekturen (unabhängiges Code-Review)

Ein unabhängiges Code-Review des **tatsächlichen Patches** beanstandete vier
Fehler, die §3.5 nicht abgedeckt hatte. Alle vier sind behoben; die
Grundursachen waren jeweils dieselbe Grundregel: **ein Zustand, der nicht
bestätigt ist, darf nicht als Erfolg gemeldet werden.**

#### 3.6.1 Close nach fehlgeschlagener Recovery (`closed` war zu optimistisch)

**Symptom.** `createDurableStoreLifecycle().close()` lieferte im Zustand
`failed` **ohne vorheriges `closing`-Promise `undefined`**: der Zustand
`failed` wurde vom alten `close()` als Endzustand behandelt, der
Backend-Finalizer lief nie. Ein nach einem fehlgeschlagenen `open()`
verlorener Store behielt damit seinen SQLite-Handle und seine Dateisperre.

**Ursache.** Die Verzweigung `if (state === 'closing' || state === 'closed' ||
state === 'failed') return closing;` verwechselte *fehlgeschlagene
Wiederanlauf* mit *bereits freigegebenem Backend*. Der Fehler der
Wiederanlauf und der Fehler der Freigabe sind zwei verschiedene Dinge.

**Fix.** Der Zustand `failed` beendet den Lifecycle **nicht** mehr: `close()`
gibt das Backend auch nach einem fehlgeschlagenen `open()` frei — genau
einmal. Ein fehlgeschlagener Close wird **nicht** zum Erfolg aufgewertet:

- `closed` ist jetzt **nur** `true`, wenn das Backend tatsächlich freigegeben
  wurde (`state === 'closed'`). Vorher galt auch `state === 'failed'` als
  „geschlossen" — eine gescheiterte Backend-Freigabe wurde als bestätigtes
  Schließen dargestellt.
- Ein fehlgeschlagener Close liefert weiterhin `ok: false` /
  `MCO_OMP_STORE_CLOSE_FAILED`, und jeder spätere `close()` liefert
  dasselbe Ergebnis. Der Finalizer startet kein zweites Mal.

#### 3.6.2 Purge war vor der Recovery erlaubt

**Symptom.** `purgeSession()` rief `seam.purge()` auch im Zustand `new` und
`opening` auf — also **vor** dem Wiederanlauf und **während** des
Wiederanlaufs.

**Ursache.** Die Zustandsprüfung kannte nur `failed`, `closing` und `closed`.
`new` und `opening` fielen durch.

**Fix.** Nur der **vollständig geöffnete** Store darf eine Purge-Operation
beginnen. In `new` und `opening` antwortet der Lifecycle fail-closed mit
`MCO_OMP_STORE_NOT_OPEN` (ein noch nicht geöffneter Store ist ein anderer
Sachverhalt als ein geschlossener — dieser meldet `MCO_OMP_STORE_CLOSED`);
`seam.purge()` wird in beiden Fällen nicht aufgerufen. Das ist nicht nur
Vorsicht: der Wiederanlauf sweept verwaiste Inhalteinträge und bearbeitet
ausstehende Löschungen — eine Löschung, die parallel dazu läuft, konkurriert
mit dem Sweep und kann eine ausstehende Löschung zurückholen.

#### 3.6.3 `close()` meldete Erfolg, während `seam.purge()` noch lief

**Symptom.** Reproduziert: `close()` gab `ok: true` zurück, obwohl
`seam.purge()` noch lief. Das Backend wurde freigegeben, während eine
Löschung noch auf es zugriff.

**Ursache.** Der Lifecycle hatte **keine Admission-Sperre und keinen Drain**.
`close()` kannte die laufenden Operationen nicht.

**Fix.** Zwei zusammengehörige Mechanismen, auf beiden Ebenen:

- **Admission-Sperre.** Sobald der Shutdown beginnt, ist die Admission
  geschlossen: es darf **keine neue** Store-Operation mehr starten. Im
  Lifecycle betrifft das `purgeSession()`; im Adapter zusätzlich Restore
  und Write.
- **Operation-Drain.** Jede angenommene Operation wird gezählt. `close()`
  wartet auf den Drain, **bevor** das Backend freigegeben wird. Eine
  angenommene Purge-Operation läuft also zu Ende, bevor die Freigabe
  beginnt — sie wird weder abgebrochen noch als ausstehende Löschung
  erfunden.

Der Adapter zählt zusätzlich die laufenden Operationen über einen
sessionunabhängigen Satz (`operations`), damit auch ein Restore den Shutdown
 blockiert. Ein Restore, der nach dem Shutdown beginnt, wird verweigert
(`MCO_OMP_RESTORE_DENIED`) — nicht halb ausgeführt.

#### 3.6.4 Lifecycle-Konfiguration wurde stillschweigend degradiert

**Symptom.** Ein **übergebenes, aber unvollständiges** Lifecycle-Objekt wurde
wie „kein Lifecycle" behandelt — der Adapter fiel in den Memory-Labormodus
zurück und meldete einen sauberen Purge, den er nie ausgeführt hatte.

**Ursache.** Die Prüfung war `typeof lifecycle?.open === 'function'`. Ein
Objekt mit `open`, aber ohne `purgeSession` oder `close`, galt damit als
„kein Lifecycle".

**Fix.** Die Vertragsprüfung ist jetzt explizit: ein **übergebenes**
Lifecycle muss `open`, `purgeSession` und `close` anbieten, sonst wirft der
Adapter einen `TypeError`. **Nicht übergeben** (`undefined`) bleibt
zulässig — das ist die ausdrücklich isolierte Memory-Labor-Fixture, und
nur diese.

Zusätzlich meldet der Adapter **keinen erfolgreichen `open()` mehr, nachdem
`close()` begonnen hat**:

- `open()` nach einem begonnenen Shutdown: `ok: false`,
  `MCO_OMP_STORE_CLOSED`. Der Store wird nicht reaktiviert.
- Ein `open()`, dessen Wiederanlauf **während** des Shutdowns fertig wird,
  meldet ebenfalls `MCO_OMP_STORE_CLOSED` — die Freigabe hat Vorrang.
- `gateStatus()` bildet den tatsächlichen Zustand ab: ein Store mit verdrahtetem
  Lifecycle, der nicht recovered ist, meldet `MCO_OMP_STORE_NOT_OPEN` und
  nicht `MCO_OMP_SOURCE_GATE_OPEN`. Der Memory-Labormodus ohne Lifecycle ist
  davon **nicht** betroffen — er hat keinen Recovery-Zustand.

Die `gateStatus()`-Änderung ist eine **Verschärfung**, keine Lockerung: der
Status war vorher nur eine Aussage über die TK-11-Attestierung und blendete
den Recovery- und Shutdown-Zustand aus.

#### 3.6.5 `lifecycle: null` wurde als „kein Lifecycle" akzeptiert

**Symptom.** `createOmpReferenceAdapter({ store, gate, lifecycle: null })`
wurde ohne Fehler angenommen und fiel in den **Memory-Labormodus** zurück:
kein Wiederanlauf, keine Backend-Freigabe, und der Adapter meldete einen
sauberen Purge, den er nie ausgeführt hatte. Ein `null` war damit eine
zweite, undokumentierte Tür in denselben stillschweigenden Degradationspfad,
den §3.6.4 für unvollständige Lifecycle-Objekte geschlossen hat.

**Ursache.** Die Prüfung war
`const requiresRecovery = lifecycle !== undefined && lifecycle !== null;`.
Der Wert `null` wurde als „nicht übergeben" gewertet. Der Adapter konnte
aber nicht unterscheiden zwischen *nicht übergeben* (`undefined` — die
ausdrücklich isolierte Memory-Labor-Fixture) und *explizit als `null`
übergeben* (ein Caller, der einen dauerhaften Store verdrahten wollte und
das falsch getan hat).

**Fix.** Nur ein **nicht übergebenes** Lifecycle (`undefined`) aktiviert den
Memory-Labormodus. Ein explizites `null` ist ein **übergebener** Wert und
wird wie jedes andere unvollständige Lifecycle fail-closed behandelt: der
Adapter wirft einen `TypeError`. Die Labormodus-Funktion bleibt damit
eindeutig: nur die *Abwesenheit* der Option erlaubt sie.

#### 3.6.6 `open()` nach `close()` meldete im Memory-Labormodus Erfolg

**Symptom.** Im Memory-Labormodus lieferte `adapter.open()` **nach** einem
begonnenen `adapter.close()` `ok: true` / `MCO_OMP_STORE_OPENED`. Ein
geschlossenener Store meldete sich selbst als geöffnet.

**Ursache.** Die Reihenfolge der Prüfungen in `open()`. Der
Memory-Labormodus wurde **zuerst** geprüft und lieferte bedingungslos
`ok: true`; die Shutdown-Prüfung (`if (!admitting)`) stand dahinter und
wurde im Labormodus nie erreicht. Der Kommentar in `close()` behauptete
gleichwohl, die Admission schließe sich auch im Labormodus — sie tat es,
aber `open()` prüfte sie nicht.

**Fix.** Die Shutdown-Prüfung steht jetzt **vor** der Labormodus-Prüfung
und gilt für beide Modi. `open()` nach einem begonnenen `close()` meldet
`ok: false` / `MCO_OMP_STORE_CLOSED`, und ein späterer `open()` wird nicht
zum Erfolg aufgewertet. Der native OMP-18.20.0-Pilot bleibt unberührt: die
Labor-Fixture übergibt **kein** Lifecycle (also `undefined`) und ruft
`open()`/`close()` ohnehin nicht auf.

---

## 4. Testresultate

### 4.1 Neue Integrationstests

`packages/mco-adapter-omp/test/tk12-durable-store.test.mjs` — 33 Tests,
ausgeführt auf **nativem Windows, Node 24.18.0**. Sie starten **echte
Kindprozesse** (`node --input-type=module -e`), um die Prozessgrenze zu
überschreiten; ein zweiter Store im selben Prozess würde den Modulzustand des
ersten mitbenutzen und damit nichts beweisen.

Die neun **Lifecycle-Regressionstests** am Dateiende arbeiten mit
**kontrollierten Promises** (Deferred-Resolver statt Timer): der Test
entscheidet exakt, wann ein Schritt abschließt. Kein Test hängt von einem
Timer oder von einem Scheduling-Zufall ab.

| Test | Beweist |
| --- | --- |
| a confirmed write survives a process abort … | Persistenz über die Prozessgrenze; der Kindprozess stellt aus dem Store allein wieder her |
| a StoreRef is never restorable for another session | Session-Isolation (L3), auch im frischen Prozess |
| after a confirmed purge the originals are gone for good | Purge: die physischen Bytes sind weg, nicht nur unadressierbar |
| a failed deletion is reported as pending and retried … | Fehlgeschlagene Löschung ist erkennbar (`pending`) und wird beim nächsten Start bearbeitet |
| an orphan left by a process abort is swept … | Verwaiste Originaleinträge bleiben nicht unbemerkt bestehen |
| a failed journal write removes the content it had just written | Kein verwaistes Original im Fehlerfall |
| a writer that overlaps another writer is refused … | Single-Writer-Sperre, und der erste Schreiber bleibt intakt |
| two writers that overlap cannot lose each other's references | Kein Lost Update im Journal |
| a corrupt journal refuses the store … | Fail-closed statt „leerer Store" |
| the lifecycle refuses to purge a closed store … | `close()` ist idempotent, ein geschlossener Store purgt nicht |
| the lifecycle reports an unconfirmed purge … | Kein „erfolgreich gelöscht" bei unbestätigter Löschung |
| the SQLite backend behaves like the file backend … | Gleiches Verhalten über `node:sqlite` |
| the adapter opens and closes the durable store | Adapter-verdrahtetes `open()`/`close()` |
| an adapter whose backend cannot be released … | Eine nicht mögliche Freigabe wird nicht als sauberes Herunterfahren gemeldet |
| a failed recovery locks the adapter … | Ein nicht abstimmbarer Store nimmt keine Write an |
| an adapter without a lifecycle stays usable … | Der In-Memory-Laboraufbau bleibt unverändert nutzbar |
| a backend close that returns false stays failed … | `false` bleibt `ok: false` bis zum Adapter |
| a backend close that throws stays failed … | Geworfene Backend-Fehler werden nicht zu Erfolg |
| durable adapter refuses mutation and restore before recovery | Recovery-Gate vor Mutation und Restore |
| failed recovery permanently locks durable adapter mutations | Fehlgeschlagenes `open()` sperrt dauerhaft |
| concurrent open and close settle deterministically | Zustandsmaschine bei Überlappung |
| a confirmed write survives an actual child-process abort | Echter `SIGKILL` nach bestätigtem Write |
| a failed recovery still releases the backend exactly once | Close nach gescheiterter Recovery gibt das Backend frei — genau einmal |
| a failed close is not confirmed as closed | Eine gescheiterte Freigabe ist **kein** bestätigtes Schließen (`closed` bleibt `false`) |
| a purge before a successful recovery mutates nothing | Purge in `new` und `opening` ruft `seam.purge()` **nicht** auf |
| a running purge is drained before the backend is released | `close()` wartet auf die laufende Purge, bevor das Backend verschwindet |
| a purge which starts after the shutdown is refused | Nach dem Shutdown beginnt keine neue Purge; die angenommene läuft zu Ende |
| a running restore is drained before the backend is released | Ein laufender Restore blockiert die Backend-Freigabe; ein neuer wird verweigert |
| an open which overlaps a close does not reactivate the store | Überlappendes `open()`/`close()` reaktiviert den Store nicht |
| an incomplete lifecycle fails closed instead of degrading to memory mode | Ein unvollständiges Lifecycle wirft; nur ein **fehlendes** Lifecycle ist der Memory-Labormodus |
| the adapter reports the store state in its gate status | `gateStatus()` bildet Recovery- und Shutdown-Zustand korrekt ab |
| an explicit null lifecycle fails closed instead of enabling the memory-lab mode | Ein explizites `lifecycle: null` wirft; nur ein **nicht übergebenes** Lifecycle ist der Memory-Labormodus |
| an open after a close is refused in the memory-lab mode too | Ein `open()` nach `close()` meldet auch im Memory-Labormodus `MCO_OMP_STORE_CLOSED` |

### 4.2 Bestehende Regressionen und Gates

| Prüfung | Ergebnis |
| --- | --- |
| `npm run verify` | **[verify] OK on Node v24.18.0: 53 Testdateien, 825 Tests, 0 fehlgeschlagen** |
| `node --test packages/mco-adapter-omp/test/tk12-durable-store.test.mjs packages/mco-adapter-omp/test/tk12-reference-adapter.test.mjs packages/mco-adapter-omp/test/tk12-native-pilot.test.mjs` | **76 Tests bestanden, 0 fehlgeschlagen** |
| `npm run guard` | `[deps] OK`, `[toolchain] OK` (113 Dateien), `[ci] in sync` |
| `node scripts/tk12-omp-native-pilot.mjs --omp <omp.exe>` | **`TK-12 OMP NATIVE PASS: REAL_CORE_R_RESTORE_C5_C6_C8_VERIFIED`** |

Die zehn Lifecycle-Regressionstests wurden **gegen den ungefixten
Quellcode** aus `170f936` geprüft: mit diesem Quellcode fallen **alle zehn**
der lifecyclebezogenen Tests durch (die 9 neuen plus der um die
Drain-Reihenfolge erweiterte `concurrent open and close settle
deterministically`). Die Tests beweisen damit, dass sie die Fehler
tatsächlich erkennen, und nicht nur, dass sie grün sind.

Die beiden neuen Tests aus §3.6.5 und §3.6.6 wurden gegen den
ungefixten Quellcode aus `47d137b` geprüft: mit diesem Quellcode fallen
**beide** durch (der `null`-Fall mit `actual: undefined, expected:
/lifecycle/`, der `open()`-nach-`close()`-Fall mit `true !== false`). Sie
erkennen die Fehler also tatsächlich und sind nicht nur grün.

Der native Pilot lief gegen das installierte **OMP 18.20.0**
(`C:\Users\researcher\AppData\Local\omp\omp.exe`, `omp/18.20.0`) mit dem
Loopback-Mock. Der Pilot benutzt weiterhin den **ephemeren Speicher-Backend**
und die **synthetische** TK-11-Attestierung — beides ausschließlich in der
gekennzeichneten Labor-Fixture. Der Pilot beweist damit **nicht** die
dauerhafte Ablage; die dafür gedeckten Nachweise sind die Integrationstests
in §4.1.

### 4.3 Plattformnachweise — was tatsächlich gelaufen ist

| Plattform | Nachweis | Status |
| --- | --- | --- |
| **Windows 10.0.26200 (x64), Node 24.18.0** | Store-Integrationstests mit echten Kindprozessen, nativer OMP-18.20.0-Lauf (Datei-Backend), `guard`, `verify` | **ausgeführt und bestanden** |
| **Linux** | — | **NOT_EXECUTED.** Die Tests sind plattformneutral, aber auf diesem Host nicht ausgeführt. |
| **macOS** | — | **NOT_EXECUTED.** Wie Linux: nicht ausgeführt. |
| **Bun** | OMP 18.20.0 (Bun) auf Windows | **ausgeführt**: der Datei-Backend ist der belegte Pfad; `node:sqlite` ist auf Bun nicht belegt. |

**Was für Linux/macOS noch fehlt, konkret:**

1. Ein Lauf von `npm run guard` und `npm run verify` auf einem nativen
   Linux- und einem nativen macOS-Host. Die Tests nutzen `process.execPath`
   und `mkdtemp(os.tmpdir())` — plattformneutral —, sind aber auf diesen
   Hosts **nicht** gelaufen.
2. Der `node:sqlite`-Zweig (`preference: 'node-sqlite'`) ist auf Linux und
   macOS **nicht** gelaufen. Auf Bun (dem OMP-Host) ist `node:sqlite` **nicht
   belegt verfügbar** — der Datei-Backend ist dort der garantierte Pfad
   (Spec §5.7). Diese Einschränkung ist **unverändert**.
3. Ein nativer OMP-Lauf auf Linux/macOS ist **nicht** ausgeführt worden. Die
   Windows-Sperren des Runners sind entfernt; der Messhost für Linux/macOS
   steht aber nicht zur Verfügung. Die Anleitungen stehen in
   `docs/development/tk12-native-platform-runbook.md`.

---

## 5. Sicherheitsrisiken und offene Punkte

| Risiko | Bewertung |
| --- | --- |
| Ein **beschädigter Journal** blockiert den Store vollständig | Gewollt (fail-closed). Der Journal ist die einzige Wahrheitsquelle; ein Reparaturlauf, der ihn als leer behandelte, würde ausstehende Löschungen stillschweigend vergessen. **Betriebsfolgen:** der Store ist bis zu einem manuellen Eingriff unbenutzbar — das ist derzeit **nicht** operativ geregelt. |
| Zwei Prozesse auf **demselben** Store-Verzeichnis | Der zweite wird fail-closed abgelehnt (`MCO_STORE_LOCKED`) und verliert seine Write. Das ist Spec-konform, aber **nicht** freundlich: es gibt keinen Retry-Pfad und keine Nutzerdiagnose. |
| Der **Writer-Lock** lebt nur pro Operation | Kein Sicherheitsrisiko (die kritische Sektion ist vollständig geschützt), aber die Fehlermeldung „another store writer holds the store" kann irreführend sein, wenn kein anderer Writer existiert, sondern nur ein zeitlich versetzter Schreibvorgang. |
| `node:sqlite` im OMP-Host (Bun) | **Nicht belegt.** Nicht durch diese Tranche aufgelöst. Auf Bun ist der Datei-Backend der belegte Pfad. |
| Keine Produktivaktivierung | Der neue Code ist ein **Quellmodul**, nicht aus `index.js` exportiert. Die synthetische TK-11-Attestierung liegt unverändert ausschließlich in `fixtures/tk12-omp-native-probe.ts`. |
| Direkter Zugriff auf `handle.store` | Dokumentierter Bypass der Adapter-Admission, wenn der Handle beim Aufrufer bleibt. Der Lifecycle besitzt weiterhin Recovery und Close; der Seam serialisiert direkte Mutationen per Writer-Lock. Produktivverdrahtung darf den Handle nicht weitergeben. |
| **Vollständige C1–C11-Abnahme** | **fehlt.** Der native Pilot deckt nur C5/C6/C8 im Offline-Labor mit Memory-Backend und synthetischer Attestierung ab. |

---

## 6. Was ausdrücklich **nicht** getan wurde

- Kein Push, kein Merge, kein Release des Produktionsgates.
- Keine neuen Abhängigkeiten. `@mco/core` und `@mco/config` bleiben
  abhängigkeitsfrei (`guard` R2).
- Keine E5-pflichtigen Bundle-Schritte.
- Keine echten Nutzer-Sessions, keine echten Provider, kein echtes
  Agentenverzeichnis: alle Tests laufen gegen ephemere temporäre Verzeichnisse.
- Die bestehende synthetische TK-11-Attestierung wurde **nicht** in eine
  produktiv ladbare Extension übernommen.
- Der Native Pilot wurde **nicht** umgestellt: er benutzt weiterhin den
  ephemeren Speicher-Backend. Die Umstellung auf einen persistenten Backend
  wäre eine Aussage über den **Produktivpfad** des OMP-Hosts und gehört in
  das Ticket, das die Extension ausliefert.

### 6.1 Die eingecheckte generierte Datei `tk12-security-fix.diff`

Die in `170f936` eingecheckte Datei `tk12-security-fix.diff` wurde
**entfernt**. Sie war ein generierter Snapshot desselben Quellcode- und
Dokumentationsstandes, der bereits in `3b93685` committet war — eine
zweite, maschinell erzeugte Kopie derselben Änderung. Sie wird von **keiner
produktiven Funktion** abhängt: eine Suche über alle Skripte, Tests,
Dokumente und Workflows findet keinen Verweis auf sie. Die eigentlichen
Quellcode-Änderungen und die Dokumentation bleiben vollständig erhalten;
entfernt wurde nur die redundante Kopie.

---

## 7. Dateien dieser Tranche

| Datei | Änderung |
| --- | --- |
| `packages/mco-adapter-omp/src/tk12-durable-store.js` | neu — persistenter Store + Lifecycle; später: Admission-Sperre, Operation-Drain, fail-closed `closed` |
| `packages/mco-adapter-omp/src/tk12-reference-adapter.js` | `open()`/`close()`, Purge über den Lifecycle; später: Lifecycle-Vertragsprüfung, Admission-Sperre, `gateStatus()`-Zustand, Ablehnung von `lifecycle: null`, Shutdown-Prüfung vor der Labormodus-Prüfung in `open()` |
| `packages/mco-adapter-omp/test/tk12-durable-store.test.mjs` | neu — 33 Integrationstests (9 davon Lifecycle-Regressionstests mit kontrollierten Promises, dazu 3 weitere lifecyclebezogene) |
| `packages/mco-core/src/index.js` | TK-03-Backends auf der Paketoberfläche |
| `packages/mco-core/test/core.test.mjs` | gepinnte Exportliste mitgeführt |
