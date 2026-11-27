import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outDir = path.resolve(repoRoot, 'apps/web/dist-vendor');
const webNodeModules = path.resolve(repoRoot, 'apps/web/node_modules');
const req = createRequire(path.resolve(repoRoot, 'apps/web/package.json'));

const VENDOR_ENTRIES = [
  {
    specifier: 'react',
    baseName: 'react',
    entryPoint: path.resolve(webNodeModules, 'react/index.js'),
    external: [],
    isCjs: true,
  },
  {
    specifier: 'react/jsx-runtime',
    baseName: 'react-jsx-runtime',
    entryPoint: path.resolve(webNodeModules, 'react/jsx-runtime.js'),
    external: ['react'],
    isCjs: true,
  },
  {
    specifier: 'react-dom',
    baseName: 'react-dom',
    entryPoint: path.resolve(webNodeModules, 'react-dom/index.js'),
    external: ['react'],
    isCjs: true,
  },
  {
    specifier: 'react-dom/client',
    baseName: 'react-dom-client',
    entryPoint: path.resolve(webNodeModules, 'react-dom/client.js'),
    external: ['react', 'react-dom'],
    isCjs: true,
  },
  {
    specifier: '@moiradi/theme-sdk',
    baseName: 'theme-sdk',
    entryPoint: path.resolve(repoRoot, 'packages/theme-sdk/dist/index.js'),
    external: [],
    isCjs: false,
  },
];

/**
 * Rewrites CJS `require('react')` / `require('react-dom')` inside externalized
 * vendor bundles into real ESM `import` statements resolved by the browser's importmap.
 */
function externalCjsToEsmPlugin(externals) {
  const extSet = new Set(externals);
  return {
    name: 'external-cjs-to-esm',
    setup(build) {
      if (extSet.size === 0) return;
      build.onResolve({ filter: /^[^./]/ }, (args) => {
        if (extSet.has(args.path)) {
          if (args.namespace === 'esm-import-shim') {
            return { path: args.path, external: true };
          }
          return { path: args.path, namespace: 'esm-import-shim' };
        }
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: 'esm-import-shim' }, (args) => ({
        contents: `export * from ${JSON.stringify(args.path)}; export { default } from ${JSON.stringify(args.path)};`,
        loader: 'js',
      }));
    },
  };
}

function buildCjsWrapperSource(entryPoint) {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const mod = req(entryPoint);
  process.env.NODE_ENV = prevEnv;

  const namedKeys = Object.keys(mod).filter(
    (k) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) && k !== 'default',
  );
  const exportLines = namedKeys.map((k) => `export const ${k} = __mod.${k};`).join('\n');
  return `import __mod from ${JSON.stringify(entryPoint)};\nexport default __mod;\n${exportLines}\n`;
}

async function buildVendor() {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const manifest = {};

  for (const entry of VENDOR_ENTRIES) {
    const tmpOut = path.resolve(outDir, `${entry.baseName}.tmp.js`);
    const commonConfig = {
      outfile: tmpOut,
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: ['es2022'],
      minify: true,
      define: {
        'process.env.NODE_ENV': '"production"',
      },
      external: [...entry.external],
      plugins: [externalCjsToEsmPlugin(entry.external)],
    };

    if (entry.isCjs) {
      await esbuild.build({
        ...commonConfig,
        stdin: {
          contents: buildCjsWrapperSource(entry.entryPoint),
          resolveDir: webNodeModules,
          loader: 'js',
        },
      });
    } else {
      await esbuild.build({
        ...commonConfig,
        entryPoints: [entry.entryPoint],
      });
    }

    const content = await readFile(tmpOut);
    const hash = createHash('sha256').update(content).digest('hex').slice(0, 10);
    const finalName = `${entry.baseName}.${hash}.js`;
    await writeFile(path.resolve(outDir, finalName), content);
    await rm(tmpOut, { force: true });

    manifest[entry.specifier] = `/assets/vendor/${finalName}`;
  }

  await writeFile(
    path.resolve(outDir, 'vendor-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  console.log('Built shared ESM vendor bundles:', manifest);
}

await buildVendor();
