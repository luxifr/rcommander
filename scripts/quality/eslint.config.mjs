import hooks from "eslint-plugin-react-hooks";
import sonarjs from "eslint-plugin-sonarjs";
import ts from "typescript-eslint";

export default [
  {
    files: ["src/**/*.{ts,tsx}"],
    // Exceptions belong in the baseline, where they show up in review.
    linterOptions: { noInlineConfig: true },
    languageOptions: {
      parser: ts.parser,
      parserOptions: { project: "./tsconfig.json", tsconfigRootDir: process.cwd() },
    },
    plugins: { "@typescript-eslint": ts.plugin, sonarjs, "react-hooks": hooks },
    rules: {
      complexity: ["error", 10],
      "sonarjs/cognitive-complexity": ["error", 15],
      "max-lines-per-function": ["error", 80],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
];
