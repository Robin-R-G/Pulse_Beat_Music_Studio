// Storage in this browser (IndexedDB).
//
// This object is also the contract for a future cloud store. A replacement needs the same
// methods, each returning a promise, and is switched on with useStore() in storage.js:
//
//   kind                          'local' or 'cloud'; shown to the user as the place songs are kept
//   listProjects()                all project records
//   getProject(id)                one record, or undefined
//   putProject(project)           saves one record, replacing the old one completely or not at all
//   deleteProject(id)
//   getAudio(id) / putAudio(entry) / deleteAudio(id)
//       entry: { id, name, bytes } for imported files, or { id, name, sampleRate, channels } for
//       sound made in the studio. Entries never change once saved.
//   getSetting(key) / putSetting(key, value)
//   putPart(part) / listParts() / deleteParts(take)
//       pieces of a recording in progress, kept until the finished take is saved

let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('pulsar-studio', 2);
    req.onupgradeneeded = () => {
      const db = req.result, has = n => db.objectStoreNames.contains(n);
      if (!has('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!has('audio')) db.createObjectStore('audio', { keyPath: 'id' });
      if (!has('settings')) db.createObjectStore('settings');
      if (!has('parts')) db.createObjectStore('parts', { keyPath: ['take', 'n'] });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Lets a newer version of the app in another tab upgrade, and reconnects after a forced close.
      db.onversionchange = () => { db.close(); opening = null; };
      db.onclose = () => { opening = null; };
      resolve(db);
    };
    req.onerror = () => { opening = null; reject(req.error); };
    req.onblocked = () => { opening = null; reject(new Error('Pulse Beat is open in another tab with an older version. Close that tab and reload.')); };
  });
  return opening;
}

async function run(store, mode, fn) {
  const tx = (await open()).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? req.error);
  });
}

const read = (store, fn) => run(store, 'readonly', fn), write = (store, fn) => run(store, 'readwrite', fn);

export const localStore = {
  kind: 'local',
  listProjects: () => read('projects', s => s.getAll()),
  getProject: id => read('projects', s => s.get(id)),
  putProject: p => write('projects', s => s.put(p)),
  deleteProject: id => write('projects', s => s.delete(id)),
  getAudio: id => read('audio', s => s.get(id)),
  putAudio: e => write('audio', s => s.put(e)),
  deleteAudio: id => write('audio', s => s.delete(id)),
  getSetting: key => read('settings', s => s.get(key)),
  putSetting: (key, value) => write('settings', s => s.put(value, key)),
  putPart: part => write('parts', s => s.put(part)),
  listParts: () => read('parts', s => s.getAll()),
  deleteParts: take => write('parts', s => s.delete(IDBKeyRange.bound([take, 0], [take, Infinity]))),
};
