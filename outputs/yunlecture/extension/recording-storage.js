const CHECKPOINT_SIZE = 8;
let file = null;
let checkpoints = null;
let offset = 0;
let journalEnd = 0;

async function recordingDirectory() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle("recordings", { create: true });
}

function closeFiles() {
  try {
    file?.close();
  } finally {
    file = null;
    try {
      checkpoints?.close();
    } finally {
      checkpoints = null;
    }
  }
}

async function openFiles(name) {
  const directory = await recordingDirectory();
  try {
    const checkpointFile = await directory.getFileHandle(name + ".checkpoints", { create: true });
    checkpoints = await checkpointFile.createSyncAccessHandle();
    const recording = await directory.getFileHandle(name);
    file = await recording.createSyncAccessHandle();
  } catch (error) {
    closeFiles();
    throw error;
  }
}

function append(buffer) {
  if (file.write(buffer, { at: offset }) !== buffer.byteLength) {
    throw new Error("录像片段未完整写入");
  }
  file.flush();
  const size = offset + buffer.byteLength;
  const entry = new DataView(new ArrayBuffer(CHECKPOINT_SIZE));
  entry.setBigUint64(0, BigInt(size));
  if (checkpoints.write(entry, { at: journalEnd }) !== CHECKPOINT_SIZE) {
    throw new Error("录像保存进度未完整写入");
  }
  checkpoints.flush();
  offset = size;
  journalEnd += CHECKPOINT_SIZE;
}

async function recover(name) {
  await openFiles(name);
  try {
    const size = file.getSize();
    const entry = new DataView(new ArrayBuffer(CHECKPOINT_SIZE));
    const journalSize = checkpoints.getSize();
    let committed = 0;
    for (let at = 0; at + CHECKPOINT_SIZE <= journalSize; at += CHECKPOINT_SIZE) {
      if (checkpoints.read(entry, { at }) !== CHECKPOINT_SIZE) break;
      const position = Number(entry.getBigUint64(0));
      if (!Number.isSafeInteger(position) || position <= committed || position > size) break;
      committed = position;
    }
    if (committed !== size) {
      file.truncate(committed);
      file.flush();
    }
    return committed;
  } finally {
    closeFiles();
  }
}

self.onmessage = async ({ data }) => {
  try {
    const operations = {
      open: () => openFiles(data.name),
      append: () => append(data.buffer),
      close: closeFiles,
      recover: () => recover(data.name),
    };
    const result = await operations[data.type]();
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
