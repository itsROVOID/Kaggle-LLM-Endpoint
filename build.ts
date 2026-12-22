import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";

const root = path.dirname(fileURLToPath(import.meta.url));
const uiEntry = path.join(root, "src/ui/app.ts");
const templatePath = path.join(root, "src/ui/index.html");
const stylesPath = path.join(root, "src/ui/styles.css");
const faviconSvgPath = path.join(root, "assets/logo/kle-icon.svg");
const faviconIcoPath = path.join(root, "assets/logo/favicon.ico");
const workerEntry = path.join(root, "src/worker.ts");
const servingRuntimeEntry = path.join(root, "src/serving/runtime.ts");
const buildCacheRuntimeEntry = path.join(root, "src/kaggle/build-cache.ts");
const setupEntry = path.join(root, "scripts/setup.ts");
const outfile = path.join(root, "dist/worker.js");

function virtualModules(modules: Record<string, string>): Plugin {
  return {
    name: "virtual-modules",
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^virtual:/ }, (args) => {
        if (!(args.path in modules)) return null;
        return {
          path: args.path.slice("virtual:".length),
          namespace: "virtual",
        };
      });
      pluginBuild.onLoad({ filter: /.*/, namespace: "virtual" }, (args) => {
        const key = `virtual:${args.path}`;
        return {
          contents: `export default ${JSON.stringify(modules[key])};`,
          loader: "js",
        };
      });
    },
  };
}

async function bundleNodeText(entry: string): Promise<string> {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node18",
    write: false,
    logLevel: "silent",
  });
  return result.outputFiles[0].text;
}

const uiResult = await build({
  entryPoints: [uiEntry],
  bundle: true,
  format: "iife",
  target: "es2020",
  write: false,
  logLevel: "silent",
});

const [
  appScript,
  servingRuntime,
  buildCacheRuntime,
  template,
  styles,
  faviconSvg,
  faviconIco,
] = await Promise.all([
  Promise.resolve(uiResult.outputFiles[0].text),
  bundleNodeText(servingRuntimeEntry),
  bundleNodeText(buildCacheRuntimeEntry),
  readFile(templatePath, "utf8"),
  readFile(stylesPath, "utf8"),
  readFile(faviconSvgPath, "utf8"),
  readFile(faviconIcoPath),
]);

const html = template
  .replace("/*__STYLES__*/", () => styles)
  .replace("/*__SCRIPT__*/", () => appScript);

await mkdir(path.join(root, "dist"), { recursive: true });

await build({
  entryPoints: [workerEntry],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile,
  logLevel: "info",
  plugins: [
    virtualModules({
      "virtual:ui-page": html,
      "virtual:serving-runtime": servingRuntime,
      "virtual:favicon-svg": faviconSvg,
      "virtual:favicon-ico-b64": faviconIco.toString("base64"),
    }),
  ],
});

await build({
  entryPoints: [setupEntry],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node18",
  outfile: path.join(root, "dist/setup.js"),
  logLevel: "info",
  plugins: [
    virtualModules({
      "virtual:build-cache-runtime": buildCacheRuntime,
    }),
  ],
});
