import { registerHooks } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(process.cwd());
const srcRoot = path.join(projectRoot, "src");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    if (specifier === "server-only") {
      return nextResolve("next/dist/compiled/server-only/empty.js", context);
    }
    if (specifier.startsWith("@/")) {
      const relativePath = specifier.slice(2);
      const basePath = path.join(srcRoot, relativePath);
      const candidates = [
        basePath,
        `${basePath}.ts`,
        `${basePath}.tsx`,
        `${basePath}.js`,
        path.join(basePath, "index.ts"),
        path.join(basePath, "index.tsx"),
      ];
      const resolvedPath = candidates.find((candidate) => fs.existsSync(candidate));
      if (!resolvedPath) {
        return nextResolve(specifier, context);
      }
      const sourceUrl = pathToFileURL(resolvedPath).href;
      return {
        url: sourceUrl,
        shortCircuit: true,
      };
    }
    if (specifier.startsWith(".") && context?.parentURL) {
      const parentPath = path.dirname(fileURLToPath(context.parentURL));
      const basePath = path.resolve(parentPath, specifier);
      const candidates = [
        basePath,
        `${basePath}.ts`,
        `${basePath}.tsx`,
        `${basePath}.js`,
        path.join(basePath, "index.ts"),
        path.join(basePath, "index.tsx"),
      ];
      const resolvedPath = candidates.find((candidate) => fs.existsSync(candidate));
      if (resolvedPath) {
        return {
          url: pathToFileURL(resolvedPath).href,
          shortCircuit: true,
        };
      }
    }
    return nextResolve(specifier, context);
  },
});