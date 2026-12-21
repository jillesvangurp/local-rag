import { fileURLToPath } from 'node:url'
import { readerPort } from '../server/port.ts'

const bridge = fileURLToPath(new URL('../server/stdio.ts', import.meta.url))
console.log(
  JSON.stringify(
    {
      mcpServers: {
        daybook: {
          command: process.execPath,
          args: [bridge],
          env: { PORT: readerPort },
        },
      },
    },
    null,
    2,
  ),
)
