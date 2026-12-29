// ESLint 9 flat config used for the Slice House secure code review.
// Install once in a scratch folder:  npm install eslint@9 eslint-plugin-security@3
// Copy the target's server/src and client/src into a scratch "src/" folder
// (ESLint 9 refuses to lint files outside the config's base path), then:
//   npx eslint --no-config-lookup --config eslint.config.mjs src -f json -o eslint_security.json
import security from "eslint-plugin-security";

export default [
  {
    files: ["**/*.js", "**/*.jsx", "**/*.mjs"],
    plugins: { security },
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } }
    },
    linterOptions: { reportUnusedDisableDirectives: false },
    rules: {
      ...security.configs.recommended.rules,
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      "no-unused-vars": "off",
      "no-undef": "off"
    }
  }
];
