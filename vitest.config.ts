import path from "node:path";
import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  resolve: {
    alias: {
      "@smartcart/contracts": path.resolve(__dirname, "packages/contracts/src/index.ts"),
      "@smartcart/retailer-core/walmart-cart-extraction": path.resolve(
        __dirname,
        "packages/retailer-core/src/walmart/walmartCartExtraction.ts",
      ),
      "@smartcart/retailer-core/walmart-search-extraction": path.resolve(
        __dirname,
        "packages/retailer-core/src/walmart/walmartSearchExtraction.ts",
      ),
      "@smartcart/retailer-core/walmart-batch-shopping": path.resolve(
        __dirname,
        "packages/retailer-core/src/walmart/walmartBatchShopping.ts",
      ),
      "@smartcart/retailer-core": path.resolve(__dirname, "packages/retailer-core/src/index.ts"),
      "@smartcart/test-fixtures": path.resolve(__dirname, "packages/test-fixtures/src/index.ts"),
      jsdom: path.resolve(__dirname, "packages/retailer-core/node_modules/jsdom"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "packages/**/*.test.ts", "apps/**/*.test.ts"],
    exclude: ["**/dist/**", "**/node_modules/**"],
  },
});
