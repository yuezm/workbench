/** 阶段闸门的组成单一来源：键对应 package.json 的 gate:<阶段>，步骤是并行执行的完整命令。 */
const EDIT_STEPS = [
  'pnpm run check:types',
  'pnpm run check:lint',
  'pnpm run check:guards',
  'pnpm run check:test',
]

export const STAGES = {
  edit: EDIT_STEPS,
  'pre-commit': ['pnpm run check:guards', 'pnpm run check:types'],
  'pre-push': EDIT_STEPS,
  pr: [
    'pnpm run check:types',
    'pnpm run check:lint',
    'pnpm run check:guards',
    'pnpm run check:coverage',
    'pnpm audit --prod --registry=https://registry.npmjs.org/ --audit-level=high',
    'pnpm run check:e2e',
  ],
  merge: ['pnpm run check:mutation'],
}
