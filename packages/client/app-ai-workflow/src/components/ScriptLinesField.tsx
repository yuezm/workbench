import { useState, type ReactElement } from 'react'
import { Textarea } from '@workbench/client-ui-primitives/textarea'

/** 多行输入保留原文：半截内容解析成空会把用户刚敲的字擦掉。 */
export function ScriptLinesField({
  label,
  placeholder,
  rows,
  initial,
  parse,
  onCommit,
}: {
  label: string
  placeholder: string
  rows: number
  initial: string
  parse: (text: string) => unknown
  onCommit: (parsed: unknown) => void
}): ReactElement {
  const [text, setText] = useState(initial)
  return (
    <Textarea
      aria-label={label}
      rows={rows}
      value={text}
      placeholder={placeholder}
      onChange={(event) => {
        setText(event.target.value)
        onCommit(parse(event.target.value))
      }}
    />
  )
}
