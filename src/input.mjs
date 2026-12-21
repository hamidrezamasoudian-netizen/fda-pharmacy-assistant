import readline from 'readline';

// Compatible with Node 12/13 (no readline/promises).
export function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      try {
        rl.close();
      } catch {}
      resolve(String(val == null ? '' : val).trim());
    };
    rl.on('close', () => finish(''));
    rl.question(question, (answer) => finish(answer));
  });
}

export async function waitEnter(message) {
  await ask('\n⏸ ' + (message || 'Enter بزن') + ' ');
}
