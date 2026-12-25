import { join, resolve } from 'node:path'

// The ZIP launcher sets READER_DATA_DIR. Source installs keep their existing library.
export const dataDir = resolve(process.env.READER_DATA_DIR || 'data')
export const audioDir = join(dataDir, 'audio')
