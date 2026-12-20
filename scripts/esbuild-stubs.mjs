// tedious (the SQL Server driver) loads Azure sign-in libraries at start-up, which are only used for Azure account logins.
// G-Producer uses a plain SQL account, so those libraries are replaced by an empty stand-in in the bundles: the program
// stays small and the Azure code is never shipped. A login type that needs them fails with a clear message instead.
export const azureStub = {
  name: 'azure-stub',
  setup(build) {
    build.onResolve({ filter: /^@azure\/(identity|keyvault-keys|core-auth)$/ }, (args) => ({ path: args.path, namespace: 'azure-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'azure-stub' }, () => ({
      loader: 'js',
      contents: `
        const unsupported = () => { throw new Error('Azure sign-in is not part of G-Producer: use a SQL Server account'); };
        module.exports = new Proxy({}, { get: (_t, name) => (name === '__esModule' ? false : class { constructor() { unsupported(); } }) });
      `,
    }));
  },
};
