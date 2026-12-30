// IndexedDB storage. Every change is one transaction that reads the current
// rows, applies a rule and writes the rows that differ, so a change is
// either saved whole or not at all, and never based on stale data.
import { hasOwnRows } from "./backup.js";
import { EmptyData } from "./model.js";
import { nowLocal } from "./time.js";
const Name = "logline";
// Step N takes the database from version N to N + 1. Never edit a step that
// has been published; add a new one. This is the only code that may change
// existing data on an update. The requests of the steps are mixed when
// several run at once: a step that reads rows may get them as they were
// before the earlier steps.
const Migrations = [
    db => {
        db.createObjectStore("intervals", { keyPath: "id" });
        db.createObjectStore("projects", { keyPath: "id" });
        db.createObjectStore("allocations", { keyPath: "id" });
        db.createObjectStore("meta");
        db.createObjectStore("snapshot"); // what the last restore replaced
    },
    // 0.3.0: tasks text and the remote flag. What was logged before is office
    // work, also in the data kept for undoing a restore.
    (db, tx) => {
        db.createObjectStore("days", { keyPath: "id" });
        const rows = tx.objectStore("intervals").openCursor();
        rows.onsuccess = () => {
            const cursor = rows.result;
            if (!cursor)
                return;
            cursor.update({ ...cursor.value, remote: false });
            cursor.continue();
        };
        const snapshot = tx.objectStore("snapshot");
        const last = snapshot.get("last");
        last.onsuccess = () => {
            if (!last.result)
                return;
            const { data, ...rest } = last.result;
            const intervals = data.intervals.map((w) => ({ ...w, remote: false }));
            snapshot.put({ ...rest, data: { ...data, intervals, days: [] } }, "last");
        };
    },
    // 0.5.0: contracts and days off. The data kept for undoing a restore gets
    // them when it is read (undoRestore): changing it here would undo what the
    // step above does to it when both run at once.
    db => {
        db.createObjectStore("contracts", { keyPath: "id" });
        db.createObjectStore("daysOff", { keyPath: "id" });
        db.createObjectStore("adjustments", { keyPath: "id" });
    },
    // 0.7.0: MyHour. No contract had it before; those kept for undoing a
    // restore are completed when they are read, as above.
    (db, tx) => {
        db.createObjectStore("myHours", { keyPath: "id" });
        const rows = tx.objectStore("contracts").openCursor();
        rows.onsuccess = () => {
            const cursor = rows.result;
            if (!cursor)
                return;
            cursor.update({ ...cursor.value, myHour: false });
            cursor.continue();
        };
    },
];
const Tables = Object.keys(EmptyData);
const MetaKeys = ["lastBackupAt", "lastChangeAt", "snapshotAt"];
const Stores = [...Tables, "meta", "snapshot"];
let connection = null;
function open() {
    connection ??= new Promise((resolve, reject) => {
        const req = indexedDB.open(Name, Migrations.length);
        req.onupgradeneeded = e => {
            for (let v = e.oldVersion; v < Migrations.length; ++v)
                Migrations[v](req.result, req.transaction);
        };
        req.onsuccess = () => {
            const db = req.result;
            // iOS can drop the connection while the app is in the background.
            db.onclose = () => { connection = null; };
            db.onversionchange = () => { db.close(); connection = null; };
            resolve(db);
        };
        req.onerror = () => reject(req.error?.name === "VersionError"
            ? new Error("The hours were saved by a newer version of Logline. Close the app and open it again while online.")
            : req.error);
    });
    connection.catch(() => { connection = null; });
    return connection;
}
// Runs body in one transaction and resolves with its result once it is saved.
async function transact(mode, body) {
    const attempt = async () => {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(Stores, mode, { durability: "strict" });
            let result;
            let failure = null;
            tx.oncomplete = () => resolve(result);
            tx.onabort = () => reject(failure ?? tx.error ?? new Error("Saving failed"));
            const guard = (f) => {
                try {
                    f();
                }
                catch (e) {
                    failure = e;
                    tx.abort();
                }
            };
            guard(() => body(tx, r => { result = r; }));
            // Rules run in request callbacks; an exception there aborts too, and
            // this hands it on.
            guards.set(tx, guard);
        });
    };
    try {
        return await attempt();
    }
    catch (e) {
        // A lost connection: nothing was saved, so try once with a new one.
        if (!(e instanceof DOMException) || !["InvalidStateError", "UnknownError"].includes(e.name))
            throw e;
        connection = null;
        return attempt();
    }
}
const guards = new WeakMap();
function readState(tx, then) {
    const rows = Tables.map(t => tx.objectStore(t).getAll());
    const meta = MetaKeys.map(k => tx.objectStore("meta").get(k));
    const all = [...rows, ...meta];
    // Requests finish in the order they were made.
    all.at(-1).onsuccess = () => guards.get(tx)(() => {
        const [lastBackupAt, lastChangeAt, snapshotAt] = meta.map(r => r.result ?? null);
        then({
            data: Object.fromEntries(Tables.map((t, i) => [t, rows[i].result])),
            lastBackupAt: lastBackupAt, lastChangeAt: lastChangeAt, snapshotAt: snapshotAt,
        });
    });
}
function writeState(tx, old, next) {
    for (const t of Tables) {
        if (old.data[t] === next.data[t])
            continue;
        const store = tx.objectStore(t);
        const before = new Map(old.data[t].map(r => [r.id, r]));
        for (const row of next.data[t]) {
            if (before.get(row.id) !== row)
                store.put(row);
            before.delete(row.id);
        }
        for (const id of before.keys())
            store.delete(id);
    }
    for (const k of MetaKeys) {
        if (old[k] !== next[k])
            tx.objectStore("meta").put(next[k], k);
    }
}
export const load = () => transact("readonly", (tx, done) => readState(tx, done));
// Applies a rule to the stored data. If it throws, nothing is saved.
export const change = (rule) => transact("readwrite", (tx, done) => readState(tx, old => {
    const data = rule(old.data);
    const next = data === old.data ? old : { ...old, data, lastChangeAt: nowLocal() };
    writeState(tx, old, next);
    done(next);
}));
export const markBackedUp = (at) => transact("readwrite", (tx, done) => readState(tx, old => {
    const next = { ...old, lastBackupAt: at };
    writeState(tx, old, next);
    done(next);
}));
function replace(tx, old, data, lastBackupAt, keep = true) {
    const now = nowLocal();
    if (keep) {
        const kept = { data: old.data, lastBackupAt: old.lastBackupAt };
        tx.objectStore("snapshot").put(kept, "last");
    }
    // Restored from a file that still exists: as if just backed up then.
    const next = { data, lastBackupAt, lastChangeAt: lastBackupAt ?? now, snapshotAt: keep ? now : old.snapshotAt };
    writeState(tx, old, next);
    return next;
}
// Replaces everything. The replaced data is kept for undoRestore(), but an
// empty app or the example data does not take the place of the user's own.
const replaceAll = (data, lastBackupAt) => transact("readwrite", (tx, done) => readState(tx, old => {
    const req = tx.objectStore("snapshot").get("last");
    req.onsuccess = () => guards.get(tx)(() => {
        const s = req.result;
        done(replace(tx, old, data, lastBackupAt, hasOwnRows(old.data) || !s || !hasOwnRows(s.data)));
    });
}));
export const restore = (data, exportedAt) => replaceAll(data, exportedAt);
export const deleteAll = () => replaceAll(EmptyData, null);
// Swaps back what was last replaced or deleted (so undoing twice redoes it).
export const undoRestore = () => transact("readwrite", (tx, done) => readState(tx, old => {
    const req = tx.objectStore("snapshot").get("last");
    req.onsuccess = () => guards.get(tx)(() => {
        const s = req.result;
        if (!s)
            throw new Error("There is nothing to undo");
        const data = { ...EmptyData, ...s.data };
        const contracts = data.contracts.map(c => ({ ...c, myHour: c.myHour ?? false }));
        const next = replace(tx, old, { ...data, contracts }, s.lastBackupAt);
        // Unlike a file, these hours may never have been backed up.
        const marked = { ...next, lastChangeAt: nowLocal() };
        writeState(tx, next, marked);
        done(marked);
    });
}));
