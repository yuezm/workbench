import type { ReactElement, ReactNode } from 'react'

interface IconProps {
  className?: string
}

function Glyph({ className, children }: IconProps & { children: ReactNode }): ReactElement {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  )
}

export function EditIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
    </Glyph>
  )
}

export function ThreadIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <rect x="3" y="4" width="7" height="5" rx="1.5" />
      <rect x="14" y="15" width="7" height="5" rx="1.5" />
      <path d="M10 6.5h4a2 2 0 0 1 2 2v6.5" />
    </Glyph>
  )
}

export function TestIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2" />
      <path d="M6.453 15h11.094" />
      <path d="M8.5 2h7" />
    </Glyph>
  )
}

export function AgentIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <rect x="4" y="8" width="16" height="12" rx="3" />
      <path d="M12 8V4.5" />
      <path d="M9 14h.01M15 14h.01" />
      <path d="M9.5 17.5h5" />
    </Glyph>
  )
}

export function RuntimeIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <path d="M4 6.5 9 11l-5 4.5" />
      <path d="M12.5 16.5H20" />
    </Glyph>
  )
}

export function WorkflowIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="6" cy="18" r="2.2" />
      <circle cx="18" cy="12" r="2.2" />
      <path d="M6 8.2v7.6" />
      <path d="M8.2 6h3.3a3.9 3.9 0 0 1 4.3 3.9" />
    </Glyph>
  )
}

export function RuleIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <path d="M13 3 5 13h5l-1 8 8-11h-5z" />
    </Glyph>
  )
}

export function ScheduleIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Glyph>
  )
}

export function UsageIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <path d="M4 19V9M10 19V5M16 19v-7M22 19H2" />
    </Glyph>
  )
}

export function PluginIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <path d="M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0zM12 16v5" />
    </Glyph>
  )
}

export function ServiceIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <path d="M4 7h16v4H4zM4 14h16v4H4zM7 9h.01M7 16h.01" />
    </Glyph>
  )
}

export function GeneralIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <path d="M4 7h8M17 7h3M4 12h3M12 12h8M4 17h8M17 17h3" />
      <circle cx="14.5" cy="7" r="2.2" />
      <circle cx="9.5" cy="12" r="2.2" />
      <circle cx="14.5" cy="17" r="2.2" />
    </Glyph>
  )
}

export function AppearanceIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </Glyph>
  )
}

export function NotificationIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </Glyph>
  )
}

export function DependencyIcon({ className }: IconProps): ReactElement {
  return (
    <Glyph className={className}>
      <path d="m12 3 9 5v8l-9 5-9-5V8z" />
      <path d="m3 8 9 5 9-5M12 13v8" />
    </Glyph>
  )
}
