import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import playwright from 'eslint-plugin-playwright'
import vitest from '@vitest/eslint-plugin'
import prettier from 'eslint-config-prettier'

export default tseslint.config(
  {
    // `.scratch/` 是一次性运行日志与临时脚本（AGENTS「一次性运行日志放 .scratch」）：
    // 里面的 .mjs 是排查用的冒烟脚本，不是产品代码，不参与 lint 门禁。
    ignores: [
      'node_modules/**',
      'out/**',
      'dist/**',
      'coverage/**',
      'scripts/**',
      '.scratch/**',
      // Stryker 变异测试的沙箱目录（源码副本）；中断的运行会留下残留，不能参与 lint 门禁
      '.stryker-tmp/**',
      // `.agents/skills/` 的第三方 skill 自带脚本与 tsconfig、按上游原样维护，不适用本仓库 lint。
      '.agents/**',
      // `.claude/skills/` 是 `.agents/skills/` 的镜像，同样按上游原样维护，不参与 lint 门禁。
      '.claude/skills/**',
      // 只排除扫描期间可能被并发删除的 `tests/**/tmp-*`，避免 ENOENT 拖垮门禁。
      'tests/**/tmp-*',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      eqeqeq: ['error', 'smart'],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  reactHooks.configs.flat.recommended,
  // 架构边界（CONSTRAINTS.md「架构边界」维度）：renderer 是浏览器代码，只能走 `window.workbench`
  // 桥接，不得碰 Node 内置，也不得 import 服务端实现。依赖方向 renderer → protocol/shared 单向。
  // 测试目录与源码同构，tests/ 下对应层的用例同样受约束（门禁强度不因搬家而下降）。
  {
    files: [
      'packages/client/*/src/**/*.{ts,tsx}',
      'apps/web/src/**/*.{ts,tsx}',
      'tests/renderer/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // 只按 `node:` 前缀判内置，避免误伤 `protocol/http` 这类同名的跨层契约模块。
              group: ['node:*'],
              message: '前端包禁止使用 Node 内置能力，请走 shell 暴露的桥接。',
            },
            {
              group: [
                '@workbench/server',
                '@workbench/api-http',
                '@workbench/bundle-base',
                '@workbench/bundle-web',
                '@workbench/host',
                '@workbench/host-store',
              ],
              message: '前端包不得 import 服务端模块（依赖方向 client → protocol/contract 单向）。',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'apps/server/src/**/*.{ts,tsx}',
      'packages/api/http/src/**/*.{ts,tsx}',
      'tests/server/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@workbench/client-*'],
              message: '服务端包不得 import 前端包（依赖方向单向）。',
            },
            {
              group: ['@workbench/executor-*', '@workbench/source-*', '@workbench/channel-*'],
              message: 'server 只通过插件注册表取插件，不直接 import 具体插件实现。',
            },
          ],
        },
      ],
    },
  },
  // 架构边界（CAPABILITY-MAP「边界决定」/ SPEC-host「宿主职责」）：host 是宿主层，允许依赖
  // protocol / kernel 类型 / sdk（能力面）与 plugins/registry（只经注册表取插件）；
  // 具体插件实现（executors/sources/channels/apps）由装配根 server 组装，host 不得直接 import。
  // 窗口/HTTP 同样在 server，host 不反向 import（host 本来就与传输无关）。
  {
    files: ['packages/host/*/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@workbench/executor-*', '@workbench/source-*', '@workbench/channel-*'],
              message:
                'host 只通过插件注册表取插件，不直接 import 具体插件实现（依赖方向 host → 注册表）。',
            },
            {
              group: [
                '@workbench/server',
                '@workbench/api-http',
                '@workbench/bundle-base',
                '@workbench/bundle-web',
                '@workbench/host-frontend-static',
              ],
              message: 'host 不得 import 服务端装配层（依赖方向 server → host 单向）。',
            },
            { group: ['@workbench/client-*'], message: '宿主不得 import 前端包。' },
          ],
        },
      ],
    },
  },
  // 架构边界（CAPABILITY-MAP「边界决定」/ SPEC-plugins-模型与注册「目录与注册」）：插件只依赖 sdk 与 protocol，
  // 副作用一律经 sdk 注入；不得碰 Node 内置、宿主内部实现、装配层、渲染层与派生契约类型。
  // 插件之间禁止互相 import 用相对路径表达不了（specifier 里没有 plugins 段），由
  // tests/plugins/boundary.test.ts 的源码扫描兜住；tests/ 与 src/ 同构，强度一致。
  {
    files: ['packages/plugins/*/src/**/*.{ts,tsx}', 'tests/plugins/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'node:*',
                'fs',
                'fs/*',
                'path',
                'os',
                'child_process',
                'crypto',
                'net',
                'dns',
                'http',
                'https',
              ],
              message: '插件禁用 Node 内置能力：副作用一律经 sdk 注入。',
            },
            {
              group: [
                '@workbench/kernel',
                '@workbench/host',
                '@workbench/host-store',
                '@workbench/api-http',
                '@workbench/server',
                '@workbench/bundle-*',
                '@workbench/client-*',
                '@workbench/contract-api',
              ],
              message:
                '插件只允许依赖 @workbench/protocol、@workbench/capabilities 与 @workbench/plugins-kit。',
            },
          ],
        },
      ],
    },
  },
  // 边界/注册表用例需读盘扫描源码，只放开 fs/path，其余副作用仍禁止。
  {
    files: ['tests/plugins/boundary.test.ts', 'tests/plugins/registry.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'node:child_process',
                'node:crypto',
                'node:net',
                'node:http',
                'node:https',
                'child_process',
                'crypto',
                'net',
                'http',
                'https',
              ],
              message: '插件测试只允许读盘扫描（fs/path），其余副作用仍走 sdk。',
            },
            {
              group: [
                '@workbench/kernel',
                '@workbench/host',
                '@workbench/host-store',
                '@workbench/api-http',
                '@workbench/server',
                '@workbench/bundle-*',
                '@workbench/client-*',
                '@workbench/contract-api',
              ],
              message: '插件测试只允许依赖插件包、@workbench/capabilities 与 @workbench/protocol。',
            },
          ],
        },
      ],
    },
  },
  // detect 用例需在真实 fs 上断言后缀优先级与可执行位，只放开 fs/os/path 与可执行文件解析。
  {
    files: ['tests/plugins/executors/**/detect.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'node:child_process',
                'child_process',
                'node:crypto',
                'crypto',
                'node:net',
                'net',
                'node:http',
                'node:https',
                'http',
                'https',
              ],
              message: '插件 detect 测试不得启动进程或发起网络请求。',
            },
            {
              group: [
                '@workbench/server',
                '@workbench/api-http',
                '@workbench/client-*',
                '@workbench/contract-api',
              ],
              message: '插件 detect 测试只允许依赖插件、sdk、protocol 与宿主可执行文件解析能力。',
            },
          ],
        },
      ],
    },
  },
  // 架构边界（CAPABILITY-MAP「边界决定」/ ARCHITECTURE-内核与分层「分层」）：sdk 是插件能力面，只依赖 protocol 的契约类型；
  // 能力原件（子进程、可执行文件解析、时钟）由宿主注入，所以 sdk 不直接碰 Node。
  // 与 kernel 段不同，这里不限制 Date.now：sdk 的时钟本来就是宿主注入的。
  {
    files: ['packages/sdk/capabilities/src/**/*.{ts,tsx}', 'tests/sdk/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'node:*',
                'fs',
                'fs/*',
                'path',
                'os',
                'child_process',
                'crypto',
                'net',
                'dns',
                'http',
                'https',
              ],
              message: 'sdk 不直接使用 Node 能力：原件由宿主注入。',
            },
            {
              group: [
                '@workbench/kernel',
                '@workbench/host',
                '@workbench/host-store',
                '@workbench/api-http',
                '@workbench/server',
                '@workbench/bundle-*',
                '@workbench/client-*',
                '@workbench/contract-api',
                '@workbench/plugins-*',
                '@workbench/executor-*',
                '@workbench/channel-*',
                '@workbench/source-*',
              ],
              message: 'sdk 只允许依赖 @workbench/protocol（依赖方向 sdk → protocol）。',
            },
          ],
        },
      ],
    },
  },
  // 架构边界（CAPABILITY-MAP「边界决定」第 2 条）：kernel 是纯模块，只依赖 @workbench/protocol（类型、常量与纯函数）；
  // 时间、ID、随机数由宿主在边界传入，所以连 Date.now / Math.random 也禁。
  {
    files: ['packages/core/kernel/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'node:*',
                'fs',
                'fs/*',
                'path',
                'os',
                'child_process',
                'crypto',
                'net',
                'dns',
                'http',
                'https',
              ],
              message: 'kernel 禁止使用宿主/Node 能力：时间与 ID 由宿主在边界传入。',
            },
            {
              group: [
                '@workbench/kernel',
                '@workbench/host',
                '@workbench/host-store',
                '@workbench/api-http',
                '@workbench/server',
                '@workbench/bundle-*',
                '@workbench/client-*',
                '@workbench/contract-api',
                '@workbench/capabilities',
                '@workbench/plugins-*',
                '@workbench/executor-*',
                '@workbench/channel-*',
                '@workbench/source-*',
              ],
              message: 'kernel 只允许依赖 @workbench/protocol（类型、常量与纯函数）。',
            },
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'kernel 不读时钟：now 由宿主传入。' },
        { object: 'Math', property: 'random', message: 'kernel 不取随机数：ID 由宿主生成。' },
      ],
      'no-restricted-globals': ['error', { name: 'fetch', message: 'kernel 不发起网络请求。' }],
    },
  },
  {
    files: ['packages/core/kernel/src/core/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@workbench/kernel/scopes/*', '**/scopes/**'],
              message: 'kernel/core 不得依赖 kernel/scopes：依赖方向只有 scopes → core。',
            },
          ],
        },
      ],
    },
  }, // kernel 的纯度测试要读盘扫描源码，测试文件放开上面三条限制。
  {
    files: ['tests/kernel/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': 'off',
      'no-restricted-properties': 'off',
      'no-restricted-globals': 'off',
    },
  },
  // 独立子进程脚本是 CommonJS 而非 TS 模块，require/module/process 是合法写法。
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        require: 'readonly',
        module: 'writable',
        process: 'readonly',
        __dirname: 'readonly',
        console: 'readonly',
      },
    },
    rules: {
      'no-undef': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      'no-restricted-imports': 'off',
    },
  },
  // 回执工具契约测试需真起 MCP stdio 子进程，仅放开起进程内置，网络与跨层 import 仍禁止。
  {
    files: ['tests/plugins/shared/receipt-mcp-server.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'node:crypto',
                'node:net',
                'node:http',
                'node:https',
                'crypto',
                'net',
                'http',
                'https',
              ],
              message: '回执 server 契约测试只允许起本地子进程，不得发起网络请求。',
            },
            {
              group: [
                '@workbench/kernel',
                '@workbench/host',
                '@workbench/host-store',
                '@workbench/api-http',
                '@workbench/server',
                '@workbench/bundle-*',
                '@workbench/client-*',
                '@workbench/contract-api',
              ],
              message: '回执 server 契约测试只依赖插件包与 @workbench/protocol。',
            },
          ],
        },
      ],
    },
  },
  // HTTP/SSE 契约测试需真实回环连接（node:http/node:net/fetch 可用），但仍禁 import 前端包与具体插件实现。
  {
    files: ['tests/server/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@workbench/client-*'],
              message: '服务端测试不得 import 前端包（依赖方向单向）。',
            },
            {
              group: ['@workbench/executor-*', '@workbench/source-*', '@workbench/channel-*'],
              message: '服务端测试不得直接 import 具体插件实现，只经注册表与宿主入口。',
            },
          ],
        },
      ],
    },
  },
  // 用 playwright/vitest 插件拦截空断言、漏 await、跳过及条件断言，expect-expect 提到 error 防无断言假绿。
  {
    files: ['tests/e2e/**/*.spec.ts'],
    ...playwright.configs['flat/recommended'],
    rules: {
      ...playwright.configs['flat/recommended'].rules,
      'playwright/expect-expect': 'error',
    },
  },
  {
    files: ['tests/**/*.test.{ts,tsx}'],
    ...vitest.configs.recommended,
    rules: {
      ...vitest.configs.recommended.rules,
      // 本仓用 expect(value, message) 标注具体键或规则，放开 maxArgs=2 避免上游默认值误报。
      'vitest/valid-expect': ['error', { maxArgs: 2, minArgs: 1 }],
      // 性质与表驱动用例按生成物分支断言，条件断言降为 warn；空转用例仍由 expect-expect 拦截。
      'vitest/no-conditional-expect': 'warn',
      // 除 expect 外还认包装断言 expectDispatched 与类型级 expectTypeOf，避免漏判。
      'vitest/expect-expect': [
        'error',
        { assertFunctionNames: ['expect', 'expectDispatched', 'expectTypeOf'] },
      ],
    },
  },
  // 末位关闭所有格式类规则，交给 Prettier
  prettier,
)
