// @ts-check
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        // Fora do lint type-checked: o próprio flat config, os configs de
        // RN na raiz e os rigs de dev em tools/ (Node CJS, fora do
        // tsconfig — o projectService do typescript-eslint não os
        // resolve). O app (src/ + index.js) segue lintado normalmente.
        ignores: [
            'eslint.config.mjs',
            'babel.config.js',
            'metro.config.js',
            'react-native.config.js',
            'tools/**',
            // Artefatos de build do gradle (report.js dos testes Java).
            'android/app/build/**',
            // docs/dev é interno e git-ignored; os .cjs do rig são Node
            // CJS fora do tsconfig, como tools/.
            'docs/dev/**',
        ],
    },
    eslint.configs.recommended,
    ...tseslint.configs.recommendedTypeChecked,
    {
        languageOptions: {
            globals: {
                ...globals.node,
                ...globals.jest,
            },
            sourceType: 'commonjs',
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
            },
        },
    },
    {
        rules: {
            // Disable ALL indentation rules BEFORE applying prettier config
            indent: 'off',
            '@typescript-eslint/indent': 'off',
            // Hardening fase 5 — religadas GLOBALMENTE (pegam bug em
            // produção e teste; poucas violações, todas corrigidas):
            '@typescript-eslint/no-explicit-any': 'error',
            '@typescript-eslint/no-floating-promises': 'error',
            '@typescript-eslint/only-throw-error': 'error',
            // no-unsafe-* seguem OFF global (muitos casts de fronteira
            // nativa/JSON fora do tef) — religadas por diretório abaixo,
            // começando pelo tef (código de dinheiro). Ratchet: expandir o
            // glob conforme cada camada for saneada.
            '@typescript-eslint/no-unsafe-argument': 'off',
            '@typescript-eslint/no-unsafe-member-access': 'off',
            '@typescript-eslint/no-unsafe-return': 'off',
            '@typescript-eslint/no-unsafe-assignment': 'off',
            '@typescript-eslint/no-unsafe-call': 'off',
            '@typescript-eslint/unbound-method': 'off',
            // Adapted from your old config
            'class-methods-use-this': 'off',
            'no-param-reassign': 'off',
            camelcase: 'off',
            '@typescript-eslint/no-unused-vars': [
                'error',
                // `_` prefixado = descarte intencional (convenção dos
                // fakes de teste: assinatura preservada, arg ignorado).
                { argsIgnorePattern: '^_|next' },
            ],
            'no-return-await': 'off',
            // No multiple empty lines (Prettier handles some of this, but this adds extra control)
            'no-multiple-empty-lines': [
                'error',
                { max: 1, maxEOF: 0, maxBOF: 0 },
            ],
            // Require blank lines between class methods
            // 'lines-between-class-members': [
            //   'error',
            //   'always',
            //   { exceptAfterSingleLine: false },
            // ],
            // No trailing spaces (Prettier also handles this)
            'no-trailing-spaces': 'error',
        },
    },
    // src/tef (código de dinheiro) — no-unsafe-* + unbound estritos.
    {
        files: ['src/tef/**/*.ts'],
        ignores: ['src/tef/**/__tests__/**'],
        rules: {
            '@typescript-eslint/no-unsafe-argument': 'error',
            '@typescript-eslint/no-unsafe-member-access': 'error',
            '@typescript-eslint/no-unsafe-return': 'error',
            '@typescript-eslint/no-unsafe-assignment': 'error',
            '@typescript-eslint/no-unsafe-call': 'error',
            '@typescript-eslint/unbound-method': 'error',
        },
    },
    // Testes: casts deliberados de mock/fixture + require() do jest — as
    // regras estritas de tipo não se aplicam (o valor está no código de
    // produção, não nos fakes).
    {
        files: [
            '**/__tests__/**',
            '**/__mocks__/**',
            '**/__testkit__/**',
            'src/test-utils/**',
        ],
        rules: {
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-require-imports': 'off',
            '@typescript-eslint/no-unsafe-argument': 'off',
            '@typescript-eslint/no-unsafe-member-access': 'off',
            '@typescript-eslint/no-unsafe-return': 'off',
            '@typescript-eslint/no-unsafe-assignment': 'off',
            '@typescript-eslint/no-unsafe-call': 'off',
            '@typescript-eslint/unbound-method': 'off',
            // `await act(async () => {...})` precisa do async SEM await
            // (flush de microtasks do react-test-renderer) — require-await
            // é falso positivo estrutural em teste.
            '@typescript-eslint/require-await': 'off',
            // Fixtures rejeitam com valores crus de propósito (testam o
            // narrowing do código de produção).
            '@typescript-eslint/prefer-promise-reject-errors': 'off',
        },
    },
    // Apply prettier config LAST to override any conflicting rules
    eslintPluginPrettierRecommended,
    {
        rules: {
            // Override specific prettier rules that are causing conflicts
            'prettier/prettier': [
                'error',
                {
                    arrowParens: 'always',
                },
            ],
        },
    }
);
