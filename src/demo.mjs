const completed = '463e96a1-c219-41d5-bfb1-3af2d20000ae';
const pending = '463e96a1-c219-41d5-bfb1-3af2d20000af';
const locked = '463e96a1-c219-41d5-bfb1-3af2d20000b0';

export function demoClient() {
  return {
    list: async () => [
      { id: pending, status: 'running', targetUrl: 'https://pending.example' },
      { id: completed, status: 'completed', targetUrl: 'https://demo.example/account' },
      { id: locked, status: 'completed', targetUrl: 'https://locked.example' },
    ],
    status: async id => {
      if (id === pending) return { scanId: id, status: 'running' };
      if (id === locked) return { scanId: id, status: 'completed', isUnlocked: false, locked: true };
      if (id !== completed) return null;
      return {
        scanId: id, status: 'completed', isUnlocked: true,
        scannerStatuses: [
          { name: 'Response headers', status: 'completed' },
          { name: 'Signed-in pages', status: 'skipped', coverageIncomplete: true },
        ],
        findings: [
          { name: 'Missing browser security header', severity: 'medium', isSuppressed: false,
            description: 'The synthetic report shows a response without a Referrer-Policy header.',
            remediation: 'Choose a Referrer-Policy appropriate for your application. Add a unit test for the expected response header.',
            url: 'https://demo.example/account?not-shared=demo' },
        ],
      };
    },
  };
}
