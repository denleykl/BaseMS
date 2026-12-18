import next from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";
import tseslint from "typescript-eslint";

const noProcessEnv = {
  selector: "MemberExpression[object.name='process'][property.name='env']",
  message: "Read configuration through src/config/env.ts.",
};

const noErrorInstanceof = {
  selector:
    "BinaryExpression[operator='instanceof'][right.name=/^(AppError|ValidationError|UnauthenticatedError|ForbiddenError|NotFoundError|ConflictError|UniqueConstraintError|ForeignKeyError|TransactionConflictError)$/]",
  message: "Use isAppError / isUniqueConstraintError: Next.js can load two copies of these classes.",
};

const config = [
  { ignores: [".next/**", "node_modules/**", "src/generated/**", "next-env.d.ts", "coverage/**"] },
  ...next,
  ...typescript,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { parser: tseslint.parser, parserOptions: { projectService: true } },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/only-throw-error": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-empty": ["error", { allowEmptyCatch: false }],
      "no-restricted-syntax": ["error", noProcessEnv, noErrorInstanceof],
    },
  },
  { files: ["src/config/env.ts", "tests/**", "vitest*.config.ts"], rules: { "no-restricted-syntax": "off" } },
  {
    // The browser bundle must not be able to reach the server.
    files: ["src/components/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["@/server/*", "@/db/*", "@/config/*", "@/generated/*"], message: "Pass data in as props.", allowTypeImports: true }] },
      ],
    },
  },
  {
    // Services depend on the Store interface, never on Prisma or Next.js.
    files: ["src/server/services/**", "src/domain/**", "src/server/entitlements/**", "src/server/workers/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: ["@/generated/*", "@/db/prisma/*", "@prisma/*", "next", "next/*"], message: "Keep business logic free of Prisma and Next.js." }] }],
    },
  },
];

export default config;
