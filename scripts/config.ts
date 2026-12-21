import { fileURLToPath } from 'node:url'
const bridge = fileURLToPath(new URL('../server/stdio.ts', import.meta.url))
console.log(
  JSON.stringify(
    {
      mcpServers: {
        daybook: {
          command: process.execPath,
          args: [bridge],
          env: { PORT: process.env.PORT || '4317' },
        },
      },
    },
    null,
    2,
  ),
)
