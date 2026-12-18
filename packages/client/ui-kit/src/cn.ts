import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** 原生字号与语义文字色分属不同组，twMerge 不会互相覆盖。 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
