import { writeFileSync } from 'node:fs';

export default function dump(pi: any) {
  const write = (why: string) => {
    try {
      const all = pi.getAllTools();
      const active = pi.getActiveTools();
      writeFileSync(process.env.TK21_DUMP || 'dump.json', JSON.stringify({
        why, active, tools: all,
      }, null, 1));
    } catch (error) {
      writeFileSync(process.env.TK21_DUMP || 'dump.json', JSON.stringify({ why, error: String(error) }));
    }
  };
  pi.on('session_start', async () => { write('session_start'); });
}
