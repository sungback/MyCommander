import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["e2e/artifacts/"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // react-hooks v7 권장 설정은 React Compiler 규칙까지 켜므로 기본 두 규칙만 사용한다.
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // 이름이 _로 시작하면 의도적으로 버리는 값이다.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      // ANSI 이스케이프와 BOM을 다루는 정규식이 있다.
      "no-control-regex": "off",
      "no-irregular-whitespace": ["error", { skipRegExps: true }],
    },
  },
  {
    // useFileSystem()은 React 훅이 아닌 facade라서 일반 함수에서 호출해도 된다.
    files: ["src/components/dialogs/preview/**/*.ts", "src/**/*.test.tsx"],
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
);
