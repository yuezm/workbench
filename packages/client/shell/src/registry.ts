import type { AppPlugin } from './types'
import { aiWorkflowApp } from '@workbench/client-app-ai-workflow'

/** 顺序即顶部栏顺序和外壳默认选中项（Workbench 取 apps[0]）。 */
export const appPlugins: AppPlugin[] = [aiWorkflowApp]
